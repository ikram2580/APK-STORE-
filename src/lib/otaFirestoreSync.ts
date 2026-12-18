import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ManagedAppDetail, OtaDeviceRow, OtaReleaseRow, OtaUpdateMode } from '../types/studio';

function sanitizeId(raw: string): string {
  const clean = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || 'item_0';
}

function clampString(raw: unknown, fallback: string, minLen: number, maxLen: number): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (str.length < minLen) return fallback.slice(0, maxLen);
  return str.slice(0, maxLen);
}

function normalizeUpdateMode(raw: unknown): OtaUpdateMode {
  return raw === 'force' || raw === 'auto' || raw === 'prompt' ? raw : 'prompt';
}

const MANAGED_APP_ALLOWED_KEYS = new Set([
  'ownerUid',
  'appName',
  'packageName',
  'currentVersionCode',
  'currentVersionName',
  'updateMode',
  'totalDownloads',
  'totalDevices',
  'releaseNotes',
  'createdAt',
  'updatedAt',
]);

/**
 * Synchronizes a managed app, its latest release snapshot, and recent device telemetry
 * into Firestore (`managedApps/{appId}`) under the signed-in host account.
 */
export async function syncManagedAppToFirestore(params: {
  detail: ManagedAppDetail;
  sourceTextForCloud?: string;
}): Promise<void> {
  if (!db || !auth) return;
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const { detail, sourceTextForCloud } = params;
  const appId = sanitizeId(detail.app.appId);
  const appPath = `managedApps/${appId}`;
  const appRef = doc(db, 'managedApps', appId);

  let existingSnap;
  try {
    existingSnap = await getDoc(appRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, appPath);
  }

  const mutableFields = {
    appName: clampString(detail.app.appName, 'App', 1, 80),
    currentVersionCode: Math.max(
      1,
      Math.min(100_000, Math.trunc(Number(detail.app.currentVersionCode) || 1))
    ),
    currentVersionName: clampString(detail.app.currentVersionName, '1.0.0', 1, 32),
    updateMode: normalizeUpdateMode(detail.app.updateMode),
    totalDownloads: Math.max(0, Math.trunc(Number(detail.analytics.totalDownloads) || 0)),
    totalDevices: Math.max(0, Math.trunc(Number(detail.analytics.uniqueDevices) || 0)),
    releaseNotes: String(detail.app.releaseNotes ?? '').slice(0, 600),
    updatedAt: serverTimestamp(),
  };

  try {
    const existingData = existingSnap.exists() ? existingSnap.data() : null;
    const hasLegacyShape =
      !!existingData &&
      (existingData.ownerUid !== user.uid ||
        !existingData.createdAt ||
        typeof existingData.packageName !== 'string' ||
        Object.keys(existingData).some((k) => !MANAGED_APP_ALLOWED_KEYS.has(k)));

    if (hasLegacyShape) {
      await deleteDoc(appRef);
    }

    if (!existingSnap.exists() || hasLegacyShape) {
      await setDoc(appRef, {
        ownerUid: user.uid,
        packageName: clampString(detail.app.packageName, 'com.vexo.app', 3, 140),
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(appRef, mutableFields);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, appPath);
  }

  // Sync latest release record metadata (up to 350KB source snapshot)
  const latestRel: OtaReleaseRow | undefined = detail.releases[0];
  if (latestRel) {
    const relId = sanitizeId(latestRel.releaseId);
    const relPath = `managedApps/${appId}/releases/${relId}`;
    const relRef = doc(db, 'managedApps', appId, 'releases', relId);

    let snap;
    try {
      snap = await getDoc(relRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, relPath);
    }

    if (!snap.exists()) {
      try {
        const snapshotCode = String(
          sourceTextForCloud ?? detail.editableSource.codeText ?? ''
        ).slice(0, 345_000);
        await setDoc(relRef, {
          appId,
          ownerUid: user.uid,
          versionCode: Math.max(
            1,
            Math.min(100_000, Math.floor(Number(latestRel.versionCode) || 1))
          ),
          versionName: clampString(latestRel.versionName, '1.0.0', 1, 32),
          releaseNotes: String(latestRel.releaseNotes ?? '').slice(0, 600),
          sourceFilename: clampString(latestRel.sourceFilename, 'index.html', 1, 120),
          codeSizeBytes: Math.max(0, Math.floor(Number(latestRel.codeSizeBytes) || 0)),
          sourceCode: snapshotCode,
          updateMode: normalizeUpdateMode(latestRel.updateMode),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, relPath);
      }
    }
  }

  // Sync up to 12 most recent active devices cleanly into subcollection
  const topDevices: OtaDeviceRow[] = detail.analytics.devices.slice(0, 12);
  for (const dev of topDevices) {
    const dId = sanitizeId(dev.deviceId);
    const devPath = `managedApps/${appId}/devices/${dId}`;
    try {
      await setDoc(doc(db, 'managedApps', appId, 'devices', dId), {
        appId,
        ownerUid: user.uid,
        deviceId: dId,
        deviceModel: clampString(dev.deviceModel, 'Android Device', 1, 100),
        osVersion: clampString(dev.osVersion, 'Android', 1, 60),
        country: clampString(dev.country, 'Unknown', 1, 80),
        timezone: clampString(dev.timezone, 'UTC', 1, 80),
        versionCode: Math.max(1, Math.min(100_000, Math.floor(Number(dev.versionCode) || 1))),
        versionName: clampString(dev.versionName, '1.0.0', 1, 32),
        screen: String(dev.screen ?? '').slice(0, 32),
        lastSeenAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, devPath);
    }
  }
}
