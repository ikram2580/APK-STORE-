import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ManagedAppDetail, OtaDeviceRow, OtaReleaseRow } from '../types/studio';

function sanitizeId(raw: string): string {
  const clean = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || 'item_0';
}

/**
 * Synchronizes a managed app, its latest release snapshot, and recent device telemetry
 * into Firestore (`managedApps/{appId}`) under the signed-in host account.
 */
export async function syncManagedAppToFirestore(params: {
  detail: ManagedAppDetail;
  sourceTextForCloud?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const { detail, sourceTextForCloud } = params;
  const appId = sanitizeId(detail.app.appId);
  const appPath = `managedApps/${appId}`;
  const appRef = doc(db, 'managedApps', appId);

  try {
    const existingSnap = await getDoc(appRef);
    const mutableFields = {
      appName: (detail.app.appName || 'App').slice(0, 80),
      currentVersionCode: Math.max(1, Math.min(100_000, Math.floor(detail.app.currentVersionCode || 1))),
      currentVersionName: (detail.app.currentVersionName || '1.0.0').slice(0, 32),
      updateMode: detail.app.updateMode,
      totalDownloads: Math.max(0, Math.floor(detail.analytics.totalDownloads || 0)),
      totalDevices: Math.max(0, Math.floor(detail.analytics.uniqueDevices || 0)),
      releaseNotes: (detail.app.releaseNotes || '').slice(0, 600),
      updatedAt: serverTimestamp(),
    };

    if (!existingSnap.exists()) {
      await setDoc(appRef, {
        ownerUid: user.uid,
        packageName: (detail.app.packageName || 'com.vexo.app').slice(0, 140),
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
    try {
      const snap = await getDoc(relRef);
      if (!snap.exists()) {
        const snapshotCode = (sourceTextForCloud ?? detail.editableSource.codeText ?? '').slice(
          0,
          345_000
        );
        await setDoc(relRef, {
          appId,
          ownerUid: user.uid,
          versionCode: Math.max(1, Math.min(100_000, Math.floor(latestRel.versionCode))),
          versionName: (latestRel.versionName || '1.0.0').slice(0, 32),
          releaseNotes: (latestRel.releaseNotes || '').slice(0, 600),
          sourceFilename: (latestRel.sourceFilename || 'index.html').slice(0, 120),
          codeSizeBytes: Math.max(0, Math.floor(latestRel.codeSizeBytes || 0)),
          sourceCode: snapshotCode,
          updateMode: latestRel.updateMode,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, relPath);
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
        deviceModel: (dev.deviceModel || 'Android Device').slice(0, 100),
        osVersion: (dev.osVersion || 'Android').slice(0, 60),
        country: (dev.country || 'Unknown').slice(0, 80),
        timezone: (dev.timezone || 'UTC').slice(0, 80),
        versionCode: Math.max(1, Math.min(100_000, Math.floor(dev.versionCode || 1))),
        versionName: (dev.versionName || '1.0.0').slice(0, 32),
        screen: (dev.screen || '').slice(0, 32),
        lastSeenAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, devPath);
    }
  }
}
