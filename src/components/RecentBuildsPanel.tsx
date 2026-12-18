import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Download,
  Hammer,
  LogIn,
  Package,
  Pencil,
  RefreshCw,
  Server,
  Smartphone,
} from 'lucide-react';
import {
  getHostAuthHeaders,
  isHostAuthenticated,
  signInHostWithGoogleSmart,
  subscribeHostSession,
} from '../lib/hostAuth';
import { downloadVerifiedApk } from '../lib/apkDownload';
import { BuildHistoryRow } from '../types/studio';

interface RecentBuildsPanelProps {
  user: User | null;
  authReady: boolean;
  onSwitchToBuilder: () => void;
  onEditBuild: (buildId: string, destinationTab: 'builder' | 'virtual') => Promise<void>;
  onImportBuildToConsole: (buildId: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function RecentBuildsPanel({
  user,
  authReady,
  onSwitchToBuilder,
  onEditBuild,
  onImportBuildToConsole,
}: RecentBuildsPanelProps) {
  const [builds, setBuilds] = useState<BuildHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [readyApk, setReadyApk] = useState<{
    downloadUrl: string;
    blobUrl?: string;
    filename: string;
    sizeBytes: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (readyApk?.blobUrl && readyApk.blobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(readyApk.blobUrl);
      }
    };
  }, [readyApk]);

  const [, setHostSessionTick] = useState(0);
  useEffect(() => subscribeHostSession(() => setHostSessionTick((n) => n + 1)), []);

  const isHost = isHostAuthenticated(user);

  const loadBuilds = async () => {
    if (!isHost) {
      setBuilds([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const headers = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/builds', {
        credentials: 'include',
        headers,
      });
      if (resp.ok) {
        const data = await resp.json();
        setBuilds(Array.isArray(data.builds) ? data.builds : []);
      }
    } catch {
      // ignore network glitches
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBuilds();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost]);

  const ensureHostSignedIn = async (): Promise<boolean> => {
    if (isHost) return true;
    setActionError(null);
    try {
      const result = await signInHostWithGoogleSmart();
      if (result === 'opened_mobile_modal') {
        return false;
      }
      return true;
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Sign in with your Host Google account first.'
      );
      return false;
    }
  };

  const handleDownloadBuildApk = async (buildId: string) => {
    const headers = await getHostAuthHeaders();
    const resp = await fetch(`/api/studio/builds/${encodeURIComponent(buildId)}/download-apk`, {
      method: 'POST',
      credentials: 'include',
      headers,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.downloadUrl) {
      throw new Error(data.error || 'Unable to prepare APK download.');
    }
    const dlUrl = String(data.downloadUrl);
    const filename = String(data.filename || 'app.apk');
    const dl = await downloadVerifiedApk(dlUrl, filename);
    setReadyApk((prev) => {
      if (prev?.blobUrl && prev.blobUrl.startsWith('blob:') && prev.blobUrl !== dl.blobUrl) {
        URL.revokeObjectURL(prev.blobUrl);
      }
      return {
        downloadUrl: dlUrl,
        blobUrl: dl.blobUrl,
        filename: dl.filename,
        sizeBytes: dl.sizeBytes || Number(data.sizeBytes || 0),
      };
    });
  };

  const runRowAction = async (
    key: string,
    fn: () => Promise<void>
  ) => {
    setActionError(null);
    const ok = await ensureHostSignedIn();
    if (!ok) return;
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const filtered = builds.filter((b) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      b.appName.toLowerCase().includes(q) ||
      b.sourceFilename.toLowerCase().includes(q) ||
      b.buildId.toLowerCase().includes(q) ||
      (b.origin || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-slate-100">
          Recent Builds
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {authReady && !isHost && (
            <button
              type="button"
              onClick={() => void ensureHostSignedIn()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Host Sign-In to Edit
            </button>
          )}
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search app, file, or origin…"
            className="px-3 py-2 text-xs bg-[#111827] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
          <button
            type="button"
            onClick={() => void loadBuilds()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-800 bg-[#111827] text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {actionError && (
        <div className="bg-red-950/40 border border-red-800/60 rounded-xl px-4 py-2.5 text-xs text-red-200">
          {actionError}
        </div>
      )}

      {readyApk && (
        <div className="bg-emerald-950/40 border border-emerald-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-emerald-200">
            {readyApk.filename} ({formatBytes(readyApk.sizeBytes)})
          </span>
          <button
            type="button"
            onClick={() =>
              void downloadVerifiedApk(
                readyApk.downloadUrl,
                readyApk.filename,
                readyApk.blobUrl
              ).catch((err) =>
                setActionError(err instanceof Error ? err.message : 'APK download failed.')
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download APK
          </button>
        </div>
      )}

      <div className="studio-surface border border-slate-800/90 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-400">Loading build records…</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Package className="w-8 h-8 text-sky-400 mx-auto" />
            <p className="text-sm font-medium text-slate-200">No builds yet</p>
            <button
              type="button"
              onClick={onSwitchToBuilder}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
            >
              <Hammer className="w-3.5 h-3.5" />
              Open APK Builder
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-medium">App Name</th>
                  <th className="px-5 py-3 font-medium">Origin</th>
                  <th className="px-5 py-3 font-medium">Source File</th>
                  <th className="px-5 py-3 font-medium text-right">APK Size</th>
                  <th className="px-5 py-3 font-medium text-right">Built At</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.map((b) => {
                  const dlKey = `dl-${b.buildId}`;
                  const editKey = `edit-${b.buildId}`;
                  const phoneKey = `phone-${b.buildId}`;
                  const otaKey = `ota-${b.buildId}`;
                  return (
                    <tr key={b.buildId} className="hover:bg-slate-800/30 h-12">
                      <td className="px-5 py-2 font-medium text-slate-100">{b.appName}</td>
                      <td className="px-5 py-2 text-slate-400">
                        {b.origin || 'Web Studio'}
                      </td>
                      <td className="px-5 py-2 font-mono text-slate-300 truncate max-w-[220px]">
                        {b.sourceFilename}
                        {b.sourceSize ? (
                          <span className="text-slate-500"> · {formatBytes(b.sourceSize)}</span>
                        ) : null}
                      </td>
                      <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-200">
                        {formatBytes(b.apkSize)}
                      </td>
                      <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-400">
                        {b.createdAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-5 py-2 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runRowAction(dlKey, () => handleDownloadBuildApk(b.buildId))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            {busyAction === dlKey ? 'Building…' : 'Download APK'}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runRowAction(editKey, () => onEditBuild(b.buildId, 'builder'))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3 text-sky-400" />
                            {busyAction === editKey ? 'Loading…' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runRowAction(phoneKey, () => onEditBuild(b.buildId, 'virtual'))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Smartphone className="w-3 h-3 text-sky-400" />
                            {busyAction === phoneKey ? 'Opening…' : 'Phone'}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runRowAction(otaKey, () => onImportBuildToConsole(b.buildId))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-sky-500/15 border border-sky-500/50 text-sky-300 hover:bg-sky-500/25 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Server className="w-3 h-3" />
                            {busyAction === otaKey ? 'Importing…' : 'Manage OTA'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
