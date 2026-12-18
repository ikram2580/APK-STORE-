import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpCircle,
  Bell,
  Check,
  Code,
  Cpu,
  LayoutDashboard,
  Lock,
  MapPin,
  Package,
  Plus,
  Search,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  Zap,
} from 'lucide-react';
import { HOST_EMAIL } from '../../lib/firebase';
import {
  ManagedAppSummary,
  OtaUpdateKind,
  ServerOverviewMetrics,
  TechModuleCategory,
  TechModuleSpec,
} from '../../types/studio';
import { formatBytes, formatUptime } from './ConsoleShared';

export interface GlobalPushHistoryItem {
  id: string;
  title: string;
  body: string;
  actionUrl?: string;
  priority: 'normal' | 'urgent';
  targetsCount: number;
  targetNames: string[];
  createdAt: string;
}

export function ServerOverviewStrip({ overview }: { overview: ServerOverviewMetrics }) {
  const blockedTotal =
    (overview.hardening?.unauthorizedBlocked ?? 0) + (overview.hardening?.rateLimitBlocked ?? 0);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl px-4 py-3.5 space-y-1.5 shadow-md shadow-black/20">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">Compiled APKs</span>
            <Package className="w-4 h-4 text-cyan-400/80 shrink-0" />
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-slate-100">
            {overview.totalApksBuilt}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400">
            Studio + {overview.totalBotUsers} bot users
          </div>
        </div>

        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl px-4 py-3.5 space-y-1.5 shadow-md shadow-black/20">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">Managed App Channels</span>
            <Server className="w-4 h-4 text-sky-400/80 shrink-0" />
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-cyan-300">
            {overview.managedAppCount}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400">
            {overview.totalDownloads} total downloads
          </div>
        </div>

        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl px-4 py-3.5 space-y-1.5 shadow-md shadow-black/20">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">Connected Devices</span>
            <Smartphone className="w-4 h-4 text-sky-400/80 shrink-0" />
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-slate-100">
            {overview.totalDevices}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400">
            {overview.active24h} active 24h · {overview.totalErrors} failed/err
          </div>
        </div>

        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl px-4 py-3.5 space-y-1.5 shadow-md shadow-black/20">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">Server Shield &amp; Uptime</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400/90 shrink-0" />
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-emerald-400">
            {formatUptime(overview.uptimeSeconds)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
            {overview.hardening?.rssMb ?? 0} MB · {overview.hardening?.verifiedReleasesSigned ?? 0}{' '}
            signed · {overview.hardening?.releasesPurged ?? 0} purged
          </div>
        </div>
      </div>

      {/* Zero-Trust Isolation & Intrusion Shield Matrix */}
      <div className="bg-[#0B111C] border border-slate-700/75 rounded-xl px-4 py-3 grid grid-cols-2 lg:grid-cols-4 gap-3 items-center">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/35 text-emerald-300 flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400">Single-Gmail Lock</div>
            <div className="font-mono text-xs font-semibold text-emerald-300 truncate">
              {HOST_EMAIL}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/10 border border-cyan-500/35 text-cyan-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400">Client Channel Isolation</div>
            <div className="font-mono text-xs font-semibold text-cyan-300 truncate">
              Per-App HMAC-SHA256
            </div>
          </div>
        </div>

        <div className="min-w-0">
          <div className="text-[11px] text-slate-400">Verified App Channels</div>
          <div className="font-mono tabular-nums text-xs font-semibold text-slate-100">
            {overview.hardening?.appTokensVerified ?? 0} verified ·{' '}
            <span className="text-slate-400">
              {overview.hardening?.fixUpdatesPublished ?? 0} fix pushes
            </span>
          </div>
        </div>

        <div className="min-w-0">
          <div className="text-[11px] text-slate-400">Blocked Intrusions</div>
          <div className="font-mono tabular-nums text-xs font-semibold">
            <span className={blockedTotal > 0 ? 'text-amber-300' : 'text-emerald-400'}>
              {blockedTotal} blocked
            </span>
            <span className="text-slate-500">
              {' '}
              ({overview.hardening?.unauthorizedBlocked ?? 0} auth ·{' '}
              {overview.hardening?.rateLimitBlocked ?? 0} rate)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AppsDirectoryGrid({
  apps,
  selectedAppId,
  onOpenDashboard,
  onOpenEditor,
  onShowNewApp,
  onToggleImportBuilds,
  recentBuildsCount,
}: {
  apps: ManagedAppSummary[];
  selectedAppId: string;
  onOpenDashboard: (appId: string) => void;
  onOpenEditor: (appId: string) => void;
  onShowNewApp: () => void;
  onToggleImportBuilds: () => void;
  recentBuildsCount: number;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'fix_update' | 'alerts'>('all');

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return apps.filter((item) => {
      if (statusFilter === 'fix_update' && item.updateKind !== 'fix_update') {
        return false;
      }
      if (
        statusFilter === 'alerts' &&
        (item.postStats?.failedDevices ?? 0) === 0 &&
        (item.postStats?.errorCount ?? 0) === 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.appName.toLowerCase().includes(q) ||
        item.packageName.toLowerCase().includes(q) ||
        item.appId.toLowerCase().includes(q)
      );
    });
  }, [apps, searchQuery, statusFilter]);

  if (apps.length === 0) {
    return (
      <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl p-10 text-center space-y-4">
        <Package className="w-8 h-8 text-cyan-400 mx-auto" />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-slate-200">No managed apps on this server yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Create a managed app channel, import any existing APK build, or compile a new APK in APK
            Builder to unlock its dedicated device analytics and Fix Update dashboard.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onShowNewApp}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#22D3EE] text-[#04101E] hover:bg-cyan-300 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create First App
          </button>
          {recentBuildsCount > 0 && (
            <button
              type="button"
              onClick={onToggleImportBuilds}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Import Built APK ({recentBuildsCount})
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Search & Filter Bar */}
      <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search app name or package ID…"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#070B12] border border-slate-800 rounded-lg self-start sm:self-auto">
          {(
            [
              ['all', `All (${apps.length})`],
              ['fix_update', 'Fix Updates'],
              ['alerts', 'With Alerts'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatusFilter(id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                statusFilter === id
                  ? 'bg-[#22D3EE] text-[#04101E] font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filteredApps.length === 0 ? (
        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl p-8 text-center text-xs text-slate-400">
          No apps match your search or filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredApps.map((item) => {
            const ps = item.postStats;
            const isCurrent = item.appId === selectedAppId;
            const geoParts = [
              ps?.topAreas?.[0]?.name,
              ps?.topDistricts?.[0]?.name,
              ps?.topCountries?.[0]?.name,
            ].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);

            return (
              <article
                key={item.appId}
                className={`bg-[#0F1623] border rounded-xl p-5 space-y-4 transition-colors shadow-lg shadow-black/25 ${
                  isCurrent
                    ? 'border-cyan-400/75 ring-1 ring-cyan-500/20'
                    : 'border-slate-700/75 hover:border-slate-600'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display text-base font-semibold text-slate-100 truncate">
                        {item.appName}
                      </h4>
                      <span className="font-mono text-xs text-cyan-300">
                        v{item.currentVersionName} (#{item.currentVersionCode})
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 truncate">
                      {item.packageName} ·{' '}
                      <span
                        className={
                          item.updateKind === 'fix_update' ? 'text-amber-300' : 'text-slate-400'
                        }
                      >
                        {item.updateKind === 'fix_update' ? 'Fix Update' : item.updateMode}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                    {item.updatedAt.slice(0, 10)}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-2 pt-2 pb-2.5 border-y border-slate-800/90 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">Downloads</div>
                    <div className="font-mono font-semibold tabular-nums text-slate-100">
                      {item.totalDownloads} DL
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Installed / Latest</div>
                    <div className="font-mono font-semibold tabular-nums text-cyan-300">
                      {ps?.installedDevices ?? item.uniqueDevices} / {ps?.updatedDevices ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Old Ver / Model</div>
                    <div className="font-mono font-semibold tabular-nums text-amber-300">
                      {ps?.oldVersionDevices ?? 0}v · {ps?.legacyModelDevices ?? 0}m
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-400">Verified / Fail</div>
                    <div className="font-mono font-semibold tabular-nums">
                      <span className="text-emerald-400">{ps?.verifiedDevices ?? 0}</span>
                      <span className="text-slate-500"> / </span>
                      <span
                        className={(ps?.failedDevices ?? 0) > 0 ? 'text-rose-400' : 'text-slate-400'}
                      >
                        {ps?.failedDevices ?? 0}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-300 truncate">
                    <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="truncate">
                      {geoParts.length > 0 ? geoParts.join(' · ') : 'Awaiting geo telemetry'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-300 truncate">
                    <Smartphone className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="truncate">
                      {ps?.topModels?.[0]
                        ? `${ps.topModels[0].name} (${ps.topModels[0].count})`
                        : 'No device hardware yet'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400 truncate max-w-[220px]">
                    {item.releaseNotes}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenEditor(item.appId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      <Code className="w-3.5 h-3.5 text-cyan-300" />
                      Code
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDashboard(item.appId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#22D3EE] text-[#04101E] hover:bg-cyan-300 cursor-pointer"
                    >
                      <LayoutDashboard className="w-3.5 h-3.5" />
                      Open Dashboard
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ServerTechAndStudioSection({
  mode,
  apps,
  serverOverview,
  techModules,
  togglingTechId,
  onToggleTech,
  newTechName,
  setNewTechName,
  newTechCategory,
  setNewTechCategory,
  newTechVersion,
  setNewTechVersion,
  newTechDesc,
  setNewTechDesc,
  newTechScript,
  setNewTechScript,
  savingNewTech,
  onRegisterCustomTech,
  onDeleteCustomTech,
  studioFixKind,
  setStudioFixKind,
  studioFixNotes,
  setStudioFixNotes,
  studioFixRebuildApk,
  setStudioFixRebuildApk,
  studioFixReinstallApk,
  setStudioFixReinstallApk,
  pushingStudioFix,
  onPushStudioFix,
  broadcastTargetAll,
  setBroadcastTargetAll,
  broadcastSelectedAppIds,
  onToggleBroadcastApp,
  broadcastTitle,
  setBroadcastTitle,
  broadcastBody,
  setBroadcastBody,
  broadcastActionUrl,
  setBroadcastActionUrl,
  broadcastPriority,
  setBroadcastPriority,
  broadcastSending,
  onBroadcastPush,
  broadcastHistory,
}: {
  mode: 'studio_fix' | 'tech_engine' | 'notifications';
  apps: ManagedAppSummary[];
  serverOverview: ServerOverviewMetrics | null;
  techModules: TechModuleSpec[];
  togglingTechId: string | null;
  onToggleTech: (moduleId: string, nextEnabled: boolean) => void;
  newTechName: string;
  setNewTechName: (v: string) => void;
  newTechCategory: TechModuleCategory;
  setNewTechCategory: (v: TechModuleCategory) => void;
  newTechVersion: string;
  setNewTechVersion: (v: string) => void;
  newTechDesc: string;
  setNewTechDesc: (v: string) => void;
  newTechScript: string;
  setNewTechScript: (v: string) => void;
  savingNewTech: boolean;
  onRegisterCustomTech: () => void;
  onDeleteCustomTech: (moduleId: string) => void;
  studioFixKind: OtaUpdateKind;
  setStudioFixKind: (k: OtaUpdateKind) => void;
  studioFixNotes: string;
  setStudioFixNotes: (v: string) => void;
  studioFixRebuildApk: boolean;
  setStudioFixRebuildApk: (v: boolean) => void;
  studioFixReinstallApk: boolean;
  setStudioFixReinstallApk: (v: boolean) => void;
  pushingStudioFix: boolean;
  onPushStudioFix: () => void;
  broadcastTargetAll: boolean;
  setBroadcastTargetAll: (v: boolean) => void;
  broadcastSelectedAppIds: string[];
  onToggleBroadcastApp: (appId: string) => void;
  broadcastTitle: string;
  setBroadcastTitle: (v: string) => void;
  broadcastBody: string;
  setBroadcastBody: (v: string) => void;
  broadcastActionUrl: string;
  setBroadcastActionUrl: (v: string) => void;
  broadcastPriority: 'normal' | 'urgent';
  setBroadcastPriority: (p: 'normal' | 'urgent') => void;
  broadcastSending: boolean;
  onBroadcastPush: () => void;
  broadcastHistory: GlobalPushHistoryItem[];
}) {
  if (mode === 'notifications') {
    const selectedCount = broadcastTargetAll ? apps.length : broadcastSelectedAppIds.length;
    return (
      <div className="space-y-5">
        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl p-6 space-y-5 shadow-lg shadow-black/25">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Bell className="w-5 h-5 text-cyan-400 shrink-0" />
              <div>
                <h3 className="font-display text-base font-semibold text-slate-100">
                  Global Push Notifications Hub
                </h3>
                <p className="text-xs text-slate-400">
                  Send remote heads-up alerts to all managed APKs or selected app channels at once.
                </p>
              </div>
            </div>
            <span className="font-mono tabular-nums text-xs text-cyan-300">
              Targeting {selectedCount} / {apps.length} apps
            </span>
          </div>

          {/* Target Apps Selector */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-300">Target App Channels</label>
              <div className="flex items-center gap-1.5 p-1 bg-[#070B12] border border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setBroadcastTargetAll(true)}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    broadcastTargetAll
                      ? 'bg-[#22D3EE] text-[#04101E] font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All Apps ({apps.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBroadcastTargetAll(false)}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    !broadcastTargetAll
                      ? 'bg-[#22D3EE] text-[#04101E] font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Select Specific ({broadcastSelectedAppIds.length})
                </button>
              </div>
            </div>

            {!broadcastTargetAll && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {apps.length === 0 ? (
                  <p className="text-xs text-slate-400 col-span-full py-2">
                    No managed apps available to select.
                  </p>
                ) : (
                  apps.map((app) => {
                    const checked = broadcastSelectedAppIds.includes(app.appId);
                    return (
                      <button
                        key={app.appId}
                        type="button"
                        onClick={() => onToggleBroadcastApp(app.appId)}
                        className={`p-2.5 rounded-lg border text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                          checked
                            ? 'bg-cyan-500/12 border-cyan-400/70 text-slate-100'
                            : 'bg-[#070B12] border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{app.appName}</div>
                          <div className="font-mono text-[10px] text-slate-400 truncate">
                            v{app.currentVersionName} · {app.uniqueDevices} devices
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                            checked ? 'bg-[#22D3EE] text-[#04101E]' : 'bg-slate-800 text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-7 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Alert Priority</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setBroadcastPriority('normal')}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                        broadcastPriority === 'normal'
                          ? 'bg-[#22D3EE] border-[#22D3EE] text-[#04101E] font-semibold'
                          : 'bg-[#070B12] border-slate-800 text-slate-300'
                      }`}
                    >
                      <Bell className="w-3.5 h-3.5" />
                      Normal
                    </button>
                    <button
                      type="button"
                      onClick={() => setBroadcastPriority('urgent')}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                        broadcastPriority === 'urgent'
                          ? 'bg-amber-400 border-amber-400 text-[#04101E]'
                          : 'bg-[#070B12] border-slate-800 text-slate-300'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Urgent
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Optional Action URL
                  </label>
                  <input
                    type="url"
                    maxLength={240}
                    value={broadcastActionUrl}
                    onChange={(e) => setBroadcastActionUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Notification Title</label>
                <input
                  type="text"
                  maxLength={80}
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  placeholder="Important Update or Announcement"
                  className="w-full px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Message Body</label>
                <textarea
                  rows={3}
                  maxLength={260}
                  value={broadcastBody}
                  onChange={(e) => setBroadcastBody(e.target.value)}
                  placeholder="Write the notification text shown on user devices..."
                  className="w-full p-3 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={
                    broadcastSending ||
                    selectedCount === 0 ||
                    !broadcastTitle.trim() ||
                    !broadcastBody.trim()
                  }
                  onClick={onBroadcastPush}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-45 cursor-pointer ${
                    broadcastPriority === 'urgent'
                      ? 'bg-amber-400 text-[#04101E] hover:bg-amber-300'
                      : 'bg-[#22D3EE] text-[#04101E] hover:bg-cyan-300'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  {broadcastSending
                    ? 'Broadcasting…'
                    : `Broadcast to ${selectedCount} App${selectedCount === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>

            {/* Live Device Heads-Up Preview */}
            <div className="lg:col-span-5 bg-[#070B12] border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider">
                Device Heads-Up Preview
              </div>
              <div
                className={`rounded-xl border p-3.5 space-y-1.5 shadow-xl ${
                  broadcastPriority === 'urgent'
                    ? 'bg-[#19130D] border-amber-500/60'
                    : 'bg-[#0F172A] border-cyan-500/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold truncate ${
                      broadcastPriority === 'urgent' ? 'text-amber-300' : 'text-cyan-300'
                    }`}
                  >
                    {broadcastTitle.trim() || 'Notification Title Preview'}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0">
                    {broadcastPriority === 'urgent' ? 'URGENT' : 'NOW'}
                  </span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed break-words">
                  {broadcastBody.trim() || 'Your remote push alert message appears cleanly above the app screen.'}
                </p>
                {broadcastActionUrl.trim() && (
                  <div className="pt-1 font-mono text-[11px] text-cyan-300 truncate">
                    Open → {broadcastActionUrl.trim()}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Broadcast History */}
        <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <h4 className="font-display text-sm font-semibold text-slate-100">
              Recent Cross-App Broadcasts ({broadcastHistory.length})
            </h4>
            <span className="text-xs text-slate-400">Delivered via per-app isolated queues</span>
          </div>
          {broadcastHistory.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No global broadcasts sent in this session yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {broadcastHistory.map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono text-[11px] uppercase ${
                          item.priority === 'urgent' ? 'text-amber-300' : 'text-cyan-300'
                        }`}
                      >
                        [{item.priority}]
                      </span>
                      <span className="font-semibold text-slate-100 truncate">{item.title}</span>
                    </div>
                    <div className="text-slate-300 truncate">{item.body}</div>
                  </div>
                  <div className="font-mono tabular-nums text-slate-400 shrink-0">
                    {item.targetsCount} apps · {item.createdAt.slice(0, 19).replace('T', ' ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'studio_fix') {
    return (
      <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl p-6 space-y-5 shadow-lg shadow-black/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Vexo Mobile App — Play-Store Fix Update
              </h3>
              <p className="text-xs text-slate-400">
                Pushes a full replacement release to installed Vexo.apk shells and shreds old cached
                code.
              </p>
            </div>
          </div>
          <div className="font-mono text-xs text-slate-300 tabular-nums">
            Seq #{serverOverview?.studioRelease?.fixSeq ?? 1} ·{' '}
            {serverOverview?.studioRelease?.updateKind === 'fix_update' ? 'Fix Update' : 'Hot Patch'}
            {serverOverview?.studioRelease?.hasStudioApk
              ? ` · Vexo.apk ${formatBytes(serverOverview.studioRelease.studioApkSizeBytes)}`
              : ''}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Rollout Strategy</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStudioFixKind('patch')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                  studioFixKind === 'patch'
                    ? 'bg-[#22D3EE] border-[#22D3EE] text-[#04101E] font-semibold'
                    : 'bg-[#070B12] border-slate-800 text-slate-300'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                Hot Patch
              </button>
              <button
                type="button"
                onClick={() => setStudioFixKind('fix_update')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                  studioFixKind === 'fix_update'
                    ? 'bg-amber-400 border-amber-400 text-[#04101E]'
                    : 'bg-[#070B12] border-slate-800 text-slate-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Play Fix Update
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Changelog Shown to Devices</label>
            <input
              type="text"
              maxLength={300}
              value={studioFixNotes}
              onChange={(e) => setStudioFixNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={studioFixRebuildApk}
                onChange={(e) => setStudioFixRebuildApk(e.target.checked)}
                className="rounded border-slate-700 bg-[#070B12] text-amber-400"
              />
              <span>Compile fresh Vexo.apk binary</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={studioFixReinstallApk}
                onChange={(e) => setStudioFixReinstallApk(e.target.checked)}
                className="rounded border-slate-700 bg-[#070B12] text-amber-400"
              />
              <span>Prompt APK reinstall if needed</span>
            </label>
          </div>

          <button
            type="button"
            disabled={pushingStudioFix}
            onClick={onPushStudioFix}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-400 text-[#04101E] hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
          >
            <ArrowUpCircle className="w-4 h-4" />
            {pushingStudioFix ? 'Deploying Fix Update…' : 'Push Vexo Studio Fix Update'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl p-6 space-y-5 shadow-lg shadow-black/25">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Cpu className="w-5 h-5 text-cyan-400 shrink-0" />
          <div>
            <h3 className="font-display text-base font-semibold text-slate-100">
              Modular Technology &amp; Security Engine (
              {techModules.filter((m) => m.enabled).length}/{techModules.length} active)
            </h3>
            <p className="text-xs text-slate-400">
              Active shields &amp; runtime tech injected automatically into new builds and Fix Updates.
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-slate-300">
          {serverOverview?.hardening?.shieldGrade || 'Triple-Cascade · HMAC-SHA256'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {techModules.map((mod) => (
          <div
            key={mod.id}
            className={`p-4 rounded-xl border space-y-1.5 ${
              mod.enabled ? 'bg-[#070B12] border-cyan-500/45' : 'bg-[#070B12]/70 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-100">{mod.name}</span>
              <div className="flex items-center gap-2">
                {!mod.builtin && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustomTech(mod.id)}
                    title="Remove custom module"
                    className="text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={togglingTechId === mod.id}
                  onClick={() => onToggleTech(mod.id, !mod.enabled)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                    mod.enabled
                      ? 'bg-[#22D3EE] text-[#04101E]'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {mod.enabled ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                  {mod.enabled ? 'Active' : 'Enable'}
                </button>
              </div>
            </div>
            <div className="font-mono text-[11px] text-slate-400">
              {mod.category} · v{mod.version} · {mod.builtin ? 'Core' : 'Custom'}
              {mod.requiresNativeShell ? ' · APK Reinstall Recommended' : ''}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{mod.description}</p>
          </div>
        ))}
      </div>

      <div className="pt-4 border-t border-slate-800 space-y-3">
        <div className="text-xs font-semibold text-slate-200">
          Add Custom Runtime Technology Module
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            maxLength={60}
            value={newTechName}
            onChange={(e) => setNewTechName(e.target.value)}
            placeholder="Module Name (e.g. Memory Guard v3)"
            className="px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
          />
          <select
            value={newTechCategory}
            onChange={(e) => setNewTechCategory(e.target.value as TechModuleCategory)}
            className="px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
          >
            <option value="security">Security Guard</option>
            <option value="runtime">Runtime Capability</option>
            <option value="network">Network Shield</option>
            <option value="storage">Offline Storage</option>
          </select>
          <input
            type="text"
            maxLength={20}
            value={newTechVersion}
            onChange={(e) => setNewTechVersion(e.target.value)}
            placeholder="Version (1.0.0)"
            className="px-3 py-2 text-xs font-mono bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
          />
        </div>
        <input
          type="text"
          maxLength={220}
          value={newTechDesc}
          onChange={(e) => setNewTechDesc(e.target.value)}
          placeholder="Short description of what this module adds..."
          className="w-full px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
        />
        <textarea
          rows={3}
          spellCheck={false}
          value={newTechScript}
          onChange={(e) => setNewTechScript(e.target.value)}
          placeholder="JavaScript plugin code (w=window, d=document)"
          className="w-full p-3 font-mono text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-200 focus:outline-none focus:border-cyan-400 resize-y"
        />
        <div className="flex justify-end">
          <button
            type="button"
            disabled={savingNewTech || !newTechName.trim()}
            onClick={onRegisterCustomTech}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#22D3EE] text-[#04101E] hover:bg-cyan-300 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {savingNewTech ? 'Saving…' : 'Register Technology Module'}
          </button>
        </div>
      </div>
    </div>
  );
}
