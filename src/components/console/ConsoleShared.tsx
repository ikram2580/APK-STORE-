import React from 'react';
import { KeyRound, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { HOST_EMAIL } from '../../lib/firebase';
import { AnalyticsBreakdownRow, ManagedAppDetail, ManagedAppSummary, ServerOverviewMetrics } from '../../types/studio';
import { User } from 'firebase/auth';

export const LOCAL_CONSOLE_CACHE_KEY = 'vexo_console_local_cache_v1';

export interface LocalConsoleCacheSnapshot {
  savedAt: string;
  apps: ManagedAppSummary[];
  serverOverview: ServerOverviewMetrics | null;
  detailsByAppId: Record<string, ManagedAppDetail>;
}

export function readLocalConsoleCache(): LocalConsoleCacheSnapshot | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_CONSOLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalConsoleCacheSnapshot>;
    if (!Array.isArray(parsed.apps)) return null;
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      apps: parsed.apps,
      serverOverview: parsed.serverOverview || null,
      detailsByAppId:
        parsed.detailsByAppId && typeof parsed.detailsByAppId === 'object'
          ? parsed.detailsByAppId
          : {},
    };
  } catch {
    return null;
  }
}

export function writeLocalConsoleCache(patch: {
  apps?: ManagedAppSummary[];
  serverOverview?: ServerOverviewMetrics | null;
  detail?: ManagedAppDetail;
}) {
  try {
    const prev = readLocalConsoleCache() || {
      savedAt: new Date().toISOString(),
      apps: [],
      serverOverview: null,
      detailsByAppId: {},
    };
    const nextDetails = { ...prev.detailsByAppId };
    if (patch.detail) {
      nextDetails[patch.detail.app.appId] = patch.detail;
    }
    const snapshot: LocalConsoleCacheSnapshot = {
      savedAt: new Date().toISOString(),
      apps: patch.apps ?? prev.apps,
      serverOverview: patch.serverOverview !== undefined ? patch.serverOverview : prev.serverOverview,
      detailsByAppId: nextDetails,
    };
    window.localStorage.setItem(LOCAL_CONSOLE_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export const FAILURE_STAGE_LABELS: Record<string, string> = {
  network_download: 'Network Bundle Fetch',
  sha256_integrity: 'SHA-256 Integrity Check',
  storage_purge: 'Old Version Cache Wipe',
  version_match: 'Version Code Match',
  dom_mount: 'App Root DOM Mount',
  feature_check: 'New Feature Self-Verification',
  js_runtime: 'JavaScript Runtime Execution',
};

export function formatFailureStage(stage?: string): string {
  if (!stage) return 'Unknown Stage';
  return FAILURE_STAGE_LABELS[stage] || stage;
}

export function formatUptime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function BreakdownCard({
  title,
  rows,
  emptyLabel,
}: {
  title: string;
  rows: AnalyticsBreakdownRow[];
  emptyLabel: string;
}) {
  return (
    <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl p-5 space-y-3 shadow-lg shadow-black/25">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-slate-100">{title}</h3>
        {rows.length > 0 && (
          <span className="font-mono tabular-nums text-[11px] text-cyan-300">
            {rows.reduce((acc, r) => acc + r.count, 0)}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400 py-4">{emptyLabel}</p>
      ) : (
        <div className="space-y-2.5">
          {rows.slice(0, 6).map((row) => (
            <div key={row.name} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-200 truncate pr-2">{row.name}</span>
                <span className="font-mono tabular-nums text-slate-300 shrink-0">
                  {row.count} · {row.percent}%
                </span>
              </div>
              <div className="h-1.5 w-full bg-[#070B12] rounded-sm overflow-hidden border border-slate-800/80">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-sky-400 rounded-sm transition-all"
                  style={{ width: `${Math.max(4, row.percent)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function HostAuthGate({
  user,
  errorMsg,
  onSignIn,
  onSignOut,
  onOpenMobilePairing,
  isStandaloneMobile,
}: {
  user: User | null;
  errorMsg: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenMobilePairing?: () => void;
  isStandaloneMobile?: boolean;
}) {
  return (
    <div className="max-w-xl mx-auto mt-6 bg-[#0F1623] border border-slate-700/80 rounded-2xl p-8 space-y-6 text-center shadow-2xl shadow-black/50">
      <div className="w-14 h-14 rounded-2xl bg-cyan-500/12 border border-cyan-400/40 text-cyan-300 flex items-center justify-center mx-auto">
        <ShieldCheck className="w-7 h-7" />
      </div>
      <div className="space-y-2">
        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-100">
          Vexo Studio · Exclusive Owner Access
        </h2>
        <p className="text-sm text-slate-300 leading-relaxed max-w-md mx-auto">
          Server routes, APK builder tools, and live app channels are strictly locked to{' '}
          <span className="font-mono text-cyan-300">{HOST_EMAIL}</span>. Sign in with your verified
          Host Google account to continue.
        </p>
      </div>

      {user && (
        <div className="bg-rose-950/45 border border-rose-500/50 rounded-xl px-4 py-3 text-xs text-rose-200 leading-relaxed">
          Access denied for <span className="font-mono font-semibold">{user.email}</span>. Only{' '}
          <span className="font-mono">{HOST_EMAIL}</span> is authorized to view or operate Vexo Studio.
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-950/45 border border-rose-500/50 rounded-xl px-4 py-2.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        {user ? (
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Switch Google Account
          </button>
        ) : null}
        <button
          type="button"
          onClick={onSignIn}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-gradient-to-r from-[#22D3EE] to-[#0EA5E9] text-[#04101E] hover:brightness-110 shadow-lg shadow-cyan-500/20 cursor-pointer"
        >
          <LogIn className="w-4 h-4" />
          Sign in with Google
        </button>
        {onOpenMobilePairing && (
          <button
            type="button"
            onClick={onOpenMobilePairing}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-cyan-500/45 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            {isStandaloneMobile ? 'Enter 6-Digit Pairing Code' : 'Mobile 6-Digit Pairing'}
          </button>
        )}
      </div>

      <div className="pt-4 border-t border-slate-800/90 grid grid-cols-3 gap-2 text-[11px] text-slate-400">
        <div className="bg-[#080D16] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="font-semibold text-slate-200">Single-Gmail Lock</div>
          <div className="text-slate-400 mt-0.5">Zero 3rd-party access</div>
        </div>
        <div className="bg-[#080D16] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="font-semibold text-slate-200">Per-App HMAC Keys</div>
          <div className="text-slate-400 mt-0.5">Isolated APK channels</div>
        </div>
        <div className="bg-[#080D16] border border-slate-800 rounded-lg px-2.5 py-2">
          <div className="font-semibold text-slate-200">Fail-Closed Server</div>
          <div className="text-slate-400 mt-0.5">Rate &amp; tamper shield</div>
        </div>
      </div>
    </div>
  );
}
