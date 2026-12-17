import { signInWithPopup, signOut, User } from 'firebase/auth';
import { auth, googleProvider, HOST_EMAIL } from './firebase';
import { isMobileStandaloneApp } from './mobileStandaloneBridge';

export interface HostSessionMemory {
  email: string;
  token: string;
  source: 'apk_bundle' | 'pairing_code';
}

export const OPEN_HOST_SIGNIN_EVENT = 'vexo-open-host-signin';

let memoryHostSession: HostSessionMemory | null = null;
const sessionListeners = new Set<() => void>();

function notifySessionChange(): void {
  for (const fn of sessionListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeHostSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function getInMemoryHostSession(): HostSessionMemory | null {
  return memoryHostSession;
}

export function setInMemoryHostSession(session: HostSessionMemory | null): void {
  memoryHostSession = session;
  notifySessionChange();
}

export function isFirebaseHostUser(firebaseUser: User | null): boolean {
  return (
    Boolean(firebaseUser?.emailVerified) &&
    (firebaseUser?.email || '').toLowerCase() === HOST_EMAIL.toLowerCase()
  );
}

export function isHostAuthenticated(firebaseUser: User | null): boolean {
  if (isFirebaseHostUser(firebaseUser)) return true;
  if (
    memoryHostSession &&
    memoryHostSession.token.startsWith('vxs_') &&
    memoryHostSession.email.toLowerCase() === HOST_EMAIL.toLowerCase()
  ) {
    return true;
  }
  return false;
}

export function getActiveHostEmail(firebaseUser: User | null): string | null {
  if (isFirebaseHostUser(firebaseUser)) {
    return firebaseUser?.email || HOST_EMAIL;
  }
  if (memoryHostSession?.token) {
    return memoryHostSession.email;
  }
  return null;
}

export async function getHostAuthHeaders(): Promise<Record<string, string>> {
  try {
    if (
      auth?.currentUser?.emailVerified &&
      (auth.currentUser.email || '').toLowerCase() === HOST_EMAIL.toLowerCase()
    ) {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) {
        return { Authorization: `Bearer ${idToken}` };
      }
    }
  } catch {
    // fall back to in-memory private APK host session
  }

  if (memoryHostSession?.token) {
    return { Authorization: `Bearer ${memoryHostSession.token}` };
  }
  return {};
}

export async function bootstrapMobileHostSession(): Promise<boolean> {
  if (!isMobileStandaloneApp()) return false;
  if (memoryHostSession?.token) return true;

  try {
    const resp = await fetch('./host-session.json', { cache: 'no-store' });
    if (!resp.ok) return false;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    const data = (await resp.json().catch(() => null)) as {
      email?: string;
      token?: string;
    } | null;
    if (
      data &&
      typeof data.token === 'string' &&
      data.token.startsWith('vxs_') &&
      typeof data.email === 'string' &&
      data.email.toLowerCase() === HOST_EMAIL.toLowerCase()
    ) {
      setInMemoryHostSession({
        email: HOST_EMAIL,
        token: data.token,
        source: 'apk_bundle',
      });

      // Quietly verify against server when reachable; ignore offline / Cookie Check errors
      void fetch('/api/studio/host-auth/status', {
        method: 'GET',
        credentials: 'include',
        headers: { Authorization: `Bearer ${data.token}` },
        cache: 'no-store',
      })
        .then(async (statusResp) => {
          if (!statusResp.ok) return;
          const statusCt = (statusResp.headers.get('content-type') || '').toLowerCase();
          if (!statusCt.includes('application/json')) return;
          const statusJson = (await statusResp.json().catch(() => null)) as {
            authenticated?: boolean;
          } | null;
          if (statusJson && statusJson.authenticated === false) {
            setInMemoryHostSession(null);
          }
        })
        .catch(() => undefined);

      return true;
    }
  } catch {
    // public Vexo APK has no embedded host-session.json
  }
  return false;
}

export async function clearHostSession(): Promise<void> {
  setInMemoryHostSession(null);
  try {
    if (auth?.currentUser) {
      await signOut(auth);
    }
  } catch {
    // ignore signout error in restricted WebViews
  }
}

export function triggerMobileHostSignInModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_HOST_SIGNIN_EVENT));
  }
}

export async function signInHostWithGoogleSmart(): Promise<'signed_in' | 'opened_mobile_modal'> {
  if (isMobileStandaloneApp()) {
    triggerMobileHostSignInModal();
    return 'opened_mobile_modal';
  }

  const cred = await signInWithPopup(auth, googleProvider);
  if ((cred.user.email || '').toLowerCase() !== HOST_EMAIL.toLowerCase()) {
    throw new Error(`Signed in as ${cred.user.email || 'another account'}. Please use ${HOST_EMAIL}.`);
  }
  return 'signed_in';
}

export async function createHostPairingCodeFromBrowser(): Promise<{
  code: string;
  expiresInSeconds: number;
  email: string;
}> {
  const headers = await getHostAuthHeaders();
  if (!headers.Authorization) {
    throw new Error(`Sign in with ${HOST_EMAIL} first.`);
  }
  const resp = await fetch('/api/studio/host-auth/pairing-code', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ label: 'Vexo Mobile App' }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    expiresInSeconds?: number;
    email?: string;
    error?: string;
  };
  if (!resp.ok || !data.code) {
    throw new Error(data.error || 'Could not generate pairing code.');
  }
  return {
    code: data.code,
    expiresInSeconds: data.expiresInSeconds || 300,
    email: data.email || HOST_EMAIL,
  };
}

export async function redeemHostPairingCodeInMobile(code: string): Promise<HostSessionMemory> {
  const cleaned = code.replace(/\D+/g, '').trim();
  if (cleaned.length !== 6) {
    throw new Error('Enter the 6-digit code generated from your browser.');
  }
  const resp = await fetch('/api/studio/host-auth/exchange-code', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: cleaned }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    email?: string;
    token?: string;
    error?: string;
  };
  if (!resp.ok || !data.ok || !data.token || !data.email) {
    throw new Error(data.error || 'Invalid or expired pairing code.');
  }
  const session: HostSessionMemory = {
    email: data.email,
    token: data.token,
    source: 'pairing_code',
  };
  setInMemoryHostSession(session);
  return session;
}

export async function revokeAllPrivateApkHostSessions(): Promise<number> {
  const headers = await getHostAuthHeaders();
  if (!headers.Authorization) {
    throw new Error(`Sign in with ${HOST_EMAIL} first.`);
  }
  const resp = await fetch('/api/studio/host-auth/revoke-all', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    revokedCount?: number;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'Could not revoke mobile sessions.');
  }
  return Number(data.revokedCount || 0);
}
