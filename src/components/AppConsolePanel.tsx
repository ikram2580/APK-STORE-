import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowUpCircle,
  BarChart3,
  Bell,
  Camera,
  Check,
  Code,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FolderArchive,
  Globe,
  HardDriveUpload,
  History,
  Layers,
  LogIn,
  LogOut,
  MapPin,
  Mic,
  Monitor,
  Package,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Server,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Terminal,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { HOST_EMAIL } from '../lib/firebase';
import {
  clearHostSession,
  getActiveHostEmail,
  getHostAuthHeaders,
  isHostAuthenticated,
  signInHostWithGoogleSmart,
  subscribeHostSession,
} from '../lib/hostAuth';
import { downloadVerifiedApk, sanitizeApkFilename } from '../lib/apkDownload';
import { syncManagedAppToFirestore } from '../lib/otaFirestoreSync';
import {
  AnalyticsBreakdownRow,
  AppCapabilitiesConfig,
  BuildHistoryRow,
  CapabilityKey,
  LoadedProjectSource,
  ManagedAppDetail,
  ManagedAppSummary,
  OtaReleaseRow,
  OtaUpdateKind,
  OtaUpdateMode,
  ServerOverviewMetrics,
  TechModuleCategory,
  TechModuleSpec,
} from '../types/studio';

interface AppConsolePanelProps {
  user: User | null;
  authReady: boolean;
  activeStudioProject: LoadedProjectSource | null;
  activeStudioAppName: string;
  selectedAppIdFromBuild: string | null;
  onLoadManagedAppToStudio?: (
    detail: ManagedAppDetail,
    destinationTab: 'builder' | 'virtual'
  ) => void;
}

type ConsoleSubTab = 'posts' | 'editor' | 'analytics' | 'releases' | 'tech' | 'settings' | 'logs';

const LOCAL_CONSOLE_CACHE_KEY = 'vexo_console_local_cache_v1';

interface LocalConsoleCacheSnapshot {
  savedAt: string;
  apps: ManagedAppSummary[];
  serverOverview: ServerOverviewMetrics | null;
  detailsByAppId: Record<string, ManagedAppDetail>;
}

function readLocalConsoleCache(): LocalConsoleCacheSnapshot | null {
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

function writeLocalConsoleCache(patch: {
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

const FAILURE_STAGE_LABELS: Record<string, string> = {
  network_download: 'Network Bundle Fetch',
  sha256_integrity: 'SHA-256 Integrity Check',
  storage_purge: 'Old Version Cache Wipe',
  version_match: 'Version Code Match',
  dom_mount: 'App Root DOM Mount',
  feature_check: 'New Feature Self-Verification',
  js_runtime: 'JavaScript Runtime Execution',
};

function formatFailureStage(stage?: string): string {
  if (!stage) return 'Unknown Stage';
  return FAILURE_STAGE_LABELS[stage] || stage;
}

function formatUptime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function BreakdownCard({
  title,
  rows,
  emptyLabel,
}: {
  title: string;
  rows: AnalyticsBreakdownRow[];
  emptyLabel: string;
}) {
  return (
    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
      <h3 className="font-display text-sm font-semibold text-slate-100">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400 py-4">{emptyLabel}</p>
      ) : (
        <div className="space-y-2.5">
          {rows.slice(0, 6).map((row) => (
            <div key={row.name} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-200 truncate pr-2">{row.name}</span>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">
                  {row.count} · {row.percent}%
                </span>
              </div>
              <div className="h-1.5 w-full bg-[#0B111E] rounded-sm overflow-hidden">
                <div
                  className="h-full bg-[#0EA5E9] rounded-sm transition-all"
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

const STARTER_APP_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Live Service App</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #0B111E; color: #F1F5F9; padding: 20px; }
    .card { background: #111827; border: 1px solid #1E293B; border-radius: 12px; padding: 16px; }
    h1 { font-size: 18px; color: #38BDF8; margin: 0 0 8px; }
    p { font-size: 13px; color: #94A3B8; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>App Console Live Demo</h1>
    <p>Edit this HTML code in the server console and push an update to change installed apps immediately.</p>
  </div>
</body>
</html>`;

export function AppConsolePanel({
  user,
  authReady,
  activeStudioProject,
  activeStudioAppName,
  selectedAppIdFromBuild,
  onLoadManagedAppToStudio,
}: AppConsolePanelProps) {
  const [apps, setApps] = useState<ManagedAppSummary[]>(() => readLocalConsoleCache()?.apps || []);
  const [serverOverview, setServerOverview] = useState<ServerOverviewMetrics | null>(
    () => readLocalConsoleCache()?.serverOverview || null
  );
  const [recentBuilds, setRecentBuilds] = useState<BuildHistoryRow[]>([]);
  const [showImportBuilds, setShowImportBuilds] = useState(false);
  const [importingBuildId, setImportingBuildId] = useState<string | null>(null);

  const [selectedAppId, setSelectedAppId] = useState<string>(() => {
    const cached = readLocalConsoleCache();
    return cached?.apps?.[0]?.appId || '';
  });
  const [detail, setDetail] = useState<ManagedAppDetail | null>(() => {
    const cached = readLocalConsoleCache();
    const firstId = cached?.apps?.[0]?.appId;
    return firstId ? cached?.detailsByAppId?.[firstId] || null : null;
  });
  const [subTab, setSubTab] = useState<ConsoleSubTab>('posts');
  const [dataFreshnessMode, setDataFreshnessMode] = useState<'live' | 'cache'>(() =>
    readLocalConsoleCache() ? 'cache' : 'live'
  );
  const [lastCacheSavedAt, setLastCacheSavedAt] = useState<string>(
    () => readLocalConsoleCache()?.savedAt || ''
  );

  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [rebuildingApk, setRebuildingApk] = useState(false);
  const [creatingApp, setCreatingApp] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [newAppName, setNewAppName] = useState('');
  const [newUpdateMode, setNewUpdateMode] = useState<OtaUpdateMode>('prompt');

  const [codeDraft, setCodeDraft] = useState('');
  const [previewHtml, setPreviewHtml] = useState('');
  const [releaseNotesDraft, setReleaseNotesDraft] = useState('Bug fixes and performance improvements');
  const [bumpKind, setBumpKind] = useState<'patch' | 'minor' | 'major'>('patch');
  const [updateModeDraft, setUpdateModeDraft] = useState<OtaUpdateMode>('prompt');
  const [updateKindDraft, setUpdateKindDraft] = useState<OtaUpdateKind>('patch');
  const [requiresApkReinstallDraft, setRequiresApkReinstallDraft] = useState(false);
  const [autoRebuildApkOnPublish, setAutoRebuildApkOnPublish] = useState(false);
  const [appTechModulesDraft, setAppTechModulesDraft] = useState<string[]>([]);

  const [techModules, setTechModules] = useState<TechModuleSpec[]>([]);
  const [togglingTechId, setTogglingTechId] = useState<string | null>(null);
  const [newTechName, setNewTechName] = useState('');
  const [newTechCategory, setNewTechCategory] = useState<TechModuleCategory>('security');
  const [newTechVersion, setNewTechVersion] = useState('1.0.0');
  const [newTechDesc, setNewTechDesc] = useState('');
  const [newTechScript, setNewTechScript] = useState("w.__VX_CUSTOM_READY=true;");
  const [savingNewTech, setSavingNewTech] = useState(false);

  const [studioFixKind, setStudioFixKind] = useState<OtaUpdateKind>('fix_update');
  const [studioFixNotes, setStudioFixNotes] = useState('Full replacement upgrade with enhanced security shield and modular engine');
  const [studioFixReinstallApk, setStudioFixReinstallApk] = useState(false);
  const [studioFixRebuildApk, setStudioFixRebuildApk] = useState(false);
  const [pushingStudioFix, setPushingStudioFix] = useState(false);

  const [settingsNameDraft, setSettingsNameDraft] = useState('');
  const [settingsNotesDraft, setSettingsNotesDraft] = useState('');
  const [settingsModeDraft, setSettingsModeDraft] = useState<OtaUpdateMode>('prompt');
  const [capabilitiesDraft, setCapabilitiesDraft] = useState<AppCapabilitiesConfig>({
    mic: false,
    camera: false,
    files: true,
    screen: false,
    floating: false,
    background: false,
    location: false,
    notifications: false,
  });
  const [pendingZipUpload, setPendingZipUpload] = useState<{
    filename: string;
    base64: string;
  } | null>(null);

  const [simulateUpdateSheet, setSimulateUpdateSheet] = useState(false);
  const [logFilter, setLogFilter] = useState<
    'all' | 'runtime_error' | 'update_failed' | 'feature_verified' | 'update_installed' | 'push_sent'
  >('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pushTitle, setPushTitle] = useState('');
  const [pushBody, setPushBody] = useState('');
  const [pushActionUrl, setPushActionUrl] = useState('');
  const [sendingPush, setSendingPush] = useState(false);

  const [loadingReleaseSource, setLoadingReleaseSource] = useState<string | null>(null);
  const [viewingRelease, setViewingRelease] = useState<{
    release: OtaReleaseRow;
    isZip: boolean;
    codeText: string;
  } | null>(null);
  const [consolePublishedUrl, setConsolePublishedUrl] = useState<string | null>(null);
  const [publishingConsolePreview, setPublishingConsolePreview] = useState(false);

  const bundleReplaceInputRef = useRef<HTMLInputElement>(null);

  const [, setHostSessionTick] = useState(0);
  useEffect(() => subscribeHostSession(() => setHostSessionTick((n) => n + 1)), []);

  const isHost = isHostAuthenticated(user);
  const activeHostEmail = getActiveHostEmail(user) || HOST_EMAIL;

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    return getHostAuthHeaders();
  }, []);

  const loadAppsList = useCallback(async () => {
    if (!isHost) return;
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const headers = await authHeaders();
      const [appsResp, overviewResp, buildsResp, techResp] = await Promise.all([
        fetch('/api/studio/apps', { headers }),
        fetch('/api/studio/apps/server-overview', { headers }),
        fetch('/api/studio/builds'),
        fetch('/api/studio/apps/tech-modules', { headers }),
      ]);
      const data = await appsResp.json();
      if (!appsResp.ok) throw new Error(data.error || 'Could not load managed apps.');
      const list = Array.isArray(data.apps) ? (data.apps as ManagedAppSummary[]) : [];
      setApps(list);
      let nextOverview: ServerOverviewMetrics | null = null;
      if (overviewResp.ok) {
        nextOverview = (await overviewResp.json()) as ServerOverviewMetrics;
        setServerOverview(nextOverview);
      }
      writeLocalConsoleCache({ apps: list, serverOverview: nextOverview ?? undefined });
      setDataFreshnessMode('live');
      setLastCacheSavedAt(new Date().toISOString());
      if (buildsResp.ok) {
        const bData = await buildsResp.json();
        setRecentBuilds(Array.isArray(bData.builds) ? (bData.builds as BuildHistoryRow[]) : []);
      }
      if (techResp.ok) {
        const tData = await techResp.json();
        if (Array.isArray(tData.modules)) {
          setTechModules(tData.modules as TechModuleSpec[]);
        }
      }
      setSelectedAppId((prev) => {
        if (selectedAppIdFromBuild && list.some((a) => a.appId === selectedAppIdFromBuild)) {
          return selectedAppIdFromBuild;
        }
        if (prev && list.some((a) => a.appId === prev)) return prev;
        return list[0]?.appId || '';
      });
    } catch (err) {
      const cached = readLocalConsoleCache();
      if (cached && cached.apps.length > 0) {
        setApps(cached.apps);
        if (cached.serverOverview) setServerOverview(cached.serverOverview);
        setDataFreshnessMode('cache');
        setLastCacheSavedAt(cached.savedAt);
        setStatusMsg('Showing offline local cache snapshot while live server sync is unreachable.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch managed apps.');
      }
    } finally {
      setLoadingList(false);
    }
  }, [authHeaders, isHost, selectedAppIdFromBuild]);

  const loadAppDetail = useCallback(
    async (appId: string, syncCloud = false) => {
      if (!isHost || !appId) return;
      setLoadingDetail(true);
      setErrorMsg(null);
      try {
        const headers = await authHeaders();
        const resp = await fetch(`/api/studio/apps/${encodeURIComponent(appId)}`, { headers });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Could not load app details.');
        const loaded = data as ManagedAppDetail;
        setDetail(loaded);
        writeLocalConsoleCache({ detail: loaded });
        setDataFreshnessMode('live');
        setLastCacheSavedAt(new Date().toISOString());
        setCodeDraft(loaded.editableSource.codeText || '');
        setPreviewHtml(loaded.editableSource.previewHtml || loaded.editableSource.codeText || '');
        setUpdateModeDraft(loaded.app.updateMode);
        setUpdateKindDraft(loaded.app.updateKind || 'patch');
        setRequiresApkReinstallDraft(Boolean(loaded.app.requiresApkReinstall));
        setAppTechModulesDraft(loaded.app.enabledTechModules || []);
        setSettingsNameDraft(loaded.app.appName);
        setSettingsNotesDraft(loaded.app.releaseNotes);
        setSettingsModeDraft(loaded.app.updateMode);
        if (loaded.app.capabilities) {
          setCapabilitiesDraft(loaded.app.capabilities);
        }
        setPendingZipUpload(null);

        if (syncCloud) {
          void syncManagedAppToFirestore({ detail: loaded }).catch((cloudErr) => {
            console.warn('[AppConsole] Cloud sync warning:', cloudErr);
          });
        }
      } catch (err) {
        const cached = readLocalConsoleCache()?.detailsByAppId?.[appId];
        if (cached) {
          setDetail(cached);
          setCodeDraft(cached.editableSource.codeText || '');
          setPreviewHtml(cached.editableSource.previewHtml || cached.editableSource.codeText || '');
          setUpdateModeDraft(cached.app.updateMode);
          setSettingsNameDraft(cached.app.appName);
          setSettingsNotesDraft(cached.app.releaseNotes);
          setSettingsModeDraft(cached.app.updateMode);
          setDataFreshnessMode('cache');
          setStatusMsg(`Loaded local cached report for ${cached.app.appName}.`);
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load app channel.');
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [authHeaders, isHost]
  );

  useEffect(() => {
    if (isHost) {
      void loadAppsList();
    }
  }, [isHost, loadAppsList]);

  useEffect(() => {
    if (isHost && selectedAppId) {
      void loadAppDetail(selectedAppId, true);
    } else if (!selectedAppId) {
      setDetail(null);
    }
  }, [isHost, selectedAppId, loadAppDetail]);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    try {
      await signInHostWithGoogleSmart();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Sign-In cancelled or blocked.');
    }
  };

  const handleRegisterApp = async (fromStudioProject: boolean) => {
    if (!isHost) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setCreatingApp(true);
    try {
      const headers = await authHeaders();
      const targetName = fromStudioProject
        ? activeStudioAppName.trim() || 'Studio App'
        : newAppName.trim();
      if (!targetName) {
        throw new Error('Enter an App Name first.');
      }

      const payload: Record<string, unknown> = {
        appName: targetName,
        updateMode: fromStudioProject ? 'prompt' : newUpdateMode,
        releaseNotes: 'Initial Play Console release',
        otaOrigin: window.location.origin,
      };

      if (fromStudioProject && activeStudioProject) {
        payload.filename = activeStudioProject.filename;
        payload.sourceBase64 = activeStudioProject.base64;
      } else {
        payload.filename = 'index.html';
        payload.codeText = STARTER_APP_HTML.replace(
          'App Console Live Demo',
          targetName.replace(/[<>&]/g, '')
        );
      }

      const resp = await fetch('/api/studio/apps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not create managed app.');

      setShowCreateForm(false);
      setNewAppName('');
      await loadAppsList();
      setSelectedAppId(data.appId);
      setStatusMsg(`Registered ${targetName} in Play Console (v1.0.0).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create managed app.');
    } finally {
      setCreatingApp(false);
    }
  };

  const handlePreviewEditedCode = async () => {
    if (!detail) return;
    setErrorMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/studio/apps/${encodeURIComponent(detail.app.appId)}/preview-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ codeText: codeDraft }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Preview check failed.');
      setPreviewHtml(data.previewHtml || codeDraft);
      setStatusMsg('Updated live phone preview with your edited code.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to preview code.');
    }
  };

  const handlePublishUpdate = async () => {
    if (!detail) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setPublishing(true);
    try {
      const headers = await authHeaders();
      const payload: Record<string, unknown> = {
        bumpKind,
        releaseNotes: releaseNotesDraft.trim() || 'Bug fixes and new features',
        updateMode: updateKindDraft === 'fix_update' ? 'force' : updateModeDraft,
        updateKind: updateKindDraft,
        purgeOldCache: updateKindDraft === 'fix_update',
        requiresApkReinstall: updateKindDraft === 'fix_update' && requiresApkReinstallDraft,
        autoRebuildApk: updateKindDraft === 'fix_update' && autoRebuildApkOnPublish,
        techModules: appTechModulesDraft.length > 0 ? appTechModulesDraft : undefined,
        otaOrigin: window.location.origin,
      };
      if (pendingZipUpload) {
        payload.filename = pendingZipUpload.filename;
        payload.sourceBase64 = pendingZipUpload.base64;
      } else {
        payload.codeText = codeDraft;
      }

      const resp = await fetch(`/api/studio/apps/${encodeURIComponent(detail.app.appId)}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to publish live update.');

      await loadAppsList();
      await loadAppDetail(detail.app.appId, false);
      const detailResp = await fetch(`/api/studio/apps/${encodeURIComponent(detail.app.appId)}`, {
        headers: await authHeaders(),
      });
      if (detailResp.ok) {
        const freshDetail = (await detailResp.json()) as ManagedAppDetail;
        setDetail(freshDetail);
        await syncManagedAppToFirestore({
          detail: freshDetail,
          sourceTextForCloud: data.sourceTextForCloud,
        });
      }

      setStatusMsg(
        updateKindDraft === 'fix_update'
          ? `Pushed Play-Store Fix Update v${data.app.currentVersionName} · Old cached builds will wipe & replace atomically${
              data.apkRebuilt ? ' (replacement APK compiled)' : ''
            }.`
          : `Published v${data.app.currentVersionName} live. All installed APKs will receive this update.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to publish OTA update.');
    } finally {
      setPublishing(false);
    }
  };

  const handleToggleGlobalTechModule = async (moduleId: string, nextEnabled: boolean) => {
    setErrorMsg(null);
    setTogglingTechId(moduleId);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/apps/tech-modules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ action: 'toggle', moduleId, enabled: nextEnabled }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Unable to update module.');
      if (Array.isArray(data.modules)) setTechModules(data.modules as TechModuleSpec[]);
      setStatusMsg(`Technology module "${moduleId}" ${nextEnabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to toggle technology module.');
    } finally {
      setTogglingTechId(null);
    }
  };

  const handleRegisterCustomTech = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setSavingNewTech(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/apps/tech-modules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          action: 'register',
          name: newTechName,
          category: newTechCategory,
          version: newTechVersion,
          description: newTechDesc,
          scriptBody: newTechScript,
          enabled: true,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not register custom technology.');
      if (Array.isArray(data.modules)) setTechModules(data.modules as TechModuleSpec[]);
      setNewTechName('');
      setNewTechDesc('');
      setStatusMsg(`Added new technology module "${data.module?.name}". Ready to push via Fix Update or OTA.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register custom technology module.');
    } finally {
      setSavingNewTech(false);
    }
  };

  const handleDeleteCustomTech = async (moduleId: string) => {
    setErrorMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/studio/apps/tech-modules/${encodeURIComponent(moduleId)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Unable to remove module.');
      if (Array.isArray(data.modules)) setTechModules(data.modules as TechModuleSpec[]);
      setStatusMsg('Removed custom technology module.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove technology module.');
    }
  };

  const handlePushStudioFixUpdate = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setPushingStudioFix(true);
    try {
      const headers = await authHeaders();
      const activeIds = techModules.filter((m) => m.enabled).map((m) => m.id);
      const resp = await fetch('/api/studio/apps/studio-fix-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          updateKind: studioFixKind,
          releaseNotes: studioFixNotes.trim() || 'Play Store Fix Update',
          requiresApkReinstall: studioFixKind === 'fix_update' && studioFixReinstallApk,
          purgeOldCache: studioFixKind === 'fix_update',
          enabledTechModules: activeIds,
          rebuildStudioApk: studioFixRebuildApk,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not push Vexo Studio Fix Update.');
      await loadAppsList();
      setStatusMsg(
        `Vexo Studio Fix Update #${data.studioRelease?.fixSeq} pushed live (${
          studioFixKind === 'fix_update' ? 'Full Replace + Cache Wipe' : 'Hot Patch'
        })${data.apkRebuilt ? ` · Rebuilt Vexo.apk (${formatBytes(data.apkSizeBytes)})` : ''}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to push Studio Fix Update.');
    } finally {
      setPushingStudioFix(false);
    }
  };

  const handleRebuildApk = async () => {
    if (!detail) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setRebuildingApk(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/rebuild-apk`,
        { method: 'POST', headers }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'APK rebuild failed.');
      await loadAppDetail(detail.app.appId, true);
      setStatusMsg(`Rebuilt hosted APK (${formatBytes(data.apkSize)}) for direct Play download.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to rebuild APK.');
    } finally {
      setRebuildingApk(false);
    }
  };

  const handleRollback = async (releaseId: string, versionName: string) => {
    if (!detail) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/rollback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ releaseId }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Rollback failed.');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, true);
      setStatusMsg(`Rolled back to v${versionName} as new live release v${data.currentVersionName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to roll back.');
    }
  };

  const handleDeleteApp = async () => {
    if (!detail) return;
    setErrorMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/studio/apps/${encodeURIComponent(detail.app.appId)}`, {
        method: 'DELETE',
        headers,
      });
      if (!resp.ok) throw new Error('Delete failed.');
      setStatusMsg(`Removed ${detail.app.appName} from Play Console.`);
      setSelectedAppId('');
      await loadAppsList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete app.');
    }
  };

  const handleTestCheckin = async () => {
    if (!detail) return;
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/ota/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: detail.app.appId,
          deviceId: 'dev_console_simulator',
          versionCode: Math.max(1, detail.app.currentVersionCode - 1),
          versionName: '1.0.0',
          userAgent: navigator.userAgent,
          platform: 'Android',
          screen: '390x844',
          language: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Dhaka',
          latitude: 23.8103,
          longitude: 90.4125,
          accuracyM: 22,
          ramGb: 6,
          cpuCores: 8,
          networkType: '4g',
        }),
      });
      if (resp.ok) {
        setSimulateUpdateSheet(true);
        await loadAppDetail(detail.app.appId, true);
        setStatusMsg('Simulated device check-in recorded (GPS + hardware telemetry) and Play Update prompt opened.');
      }
    } catch {
      setErrorMsg('Test check-in request failed.');
    }
  };

  const handleViewReleaseSource = async (releaseId: string) => {
    if (!detail) return;
    setErrorMsg(null);
    setLoadingReleaseSource(releaseId);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/releases/${encodeURIComponent(releaseId)}/source`,
        { headers }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not load historical source code.');
      setViewingRelease({
        release: data.release as OtaReleaseRow,
        isZip: Boolean(data.isZip),
        codeText: String(data.codeText || ''),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch release source code.');
    } finally {
      setLoadingReleaseSource(null);
    }
  };

  const handleSendPushNotification = async () => {
    if (!detail) return;
    if (!pushTitle.trim() || !pushBody.trim()) {
      setErrorMsg('Enter both Notification Title and Message Body.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setSendingPush(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/push-notification`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            title: pushTitle.trim(),
            body: pushBody.trim(),
            actionUrl: pushActionUrl.trim() || undefined,
          }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not send push notification.');
      setPushTitle('');
      setPushBody('');
      setPushActionUrl('');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, false);
      setStatusMsg(`Queued remote push notification "${data.notification?.title}" for all active devices.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send push notification.');
    } finally {
      setSendingPush(false);
    }
  };

  const handleSaveServerSettings = async () => {
    if (!detail) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setSavingSettings(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/patch-settings`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            appName: settingsNameDraft.trim() || detail.app.appName,
            updateMode: settingsModeDraft,
            releaseNotes: settingsNotesDraft.trim(),
            capabilities: capabilitiesDraft,
          }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to save app settings.');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, true);
      setStatusMsg('Updated server app settings and Android permission policy.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save server settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleImportBuildById = async (buildId: string) => {
    if (!isHost) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setImportingBuildId(buildId);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/studio/apps/import-build/${encodeURIComponent(buildId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ otaOrigin: window.location.origin }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not import build.');
      setShowImportBuilds(false);
      await loadAppsList();
      setSelectedAppId(data.appId);
      setStatusMsg(`Imported ${data.app?.appName || 'built app'} into Server OTA management.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import build.');
    } finally {
      setImportingBuildId(null);
    }
  };

  const copyText = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handlePublishConsoleLivePreview = async () => {
    const html = (previewHtml || codeDraft).trim();
    if (!detail || !html) {
      setErrorMsg('Open an app with HTML code before publishing a live preview.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setPublishingConsolePreview(true);
    try {
      const resp = await fetch('/api/studio/publish-preview', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appName: detail.app.appName,
          sourceFilename: detail.app.sourceFilename || 'index.html',
          html,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        previewPath?: string;
      };
      if (!resp.ok || !data.previewPath) {
        throw new Error(data.error || 'Unable to publish live preview.');
      }
      const absUrl = new URL(data.previewPath, window.location.origin).toString();
      setConsolePublishedUrl(absUrl);
      setStatusMsg(`Published live preview for ${detail.app.appName} at ${data.previewPath}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to publish live preview.');
    } finally {
      setPublishingConsolePreview(false);
    }
  };

  const handleDownloadConsoleGitHubZip = async () => {
    const html = (previewHtml || codeDraft).trim();
    if (!detail || !html) {
      setErrorMsg('Open an app with HTML code before exporting GitHub Pages ZIP.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/studio/github-pages-zip', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appName: detail.app.appName,
          html,
        }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Unable to export GitHub Pages ZIP.');
      }
      const blob = await resp.blob();
      const fname =
        resp.headers.get('X-Filename') ||
        `${detail.app.appName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-github-pages.zip`;
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);
      setStatusMsg(`Exported ${fname} (.nojekyll + index.html + 404.html) for GitHub Pages.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to export GitHub Pages ZIP.');
    }
  };

  const filteredEvents = useMemo(() => {
    if (!detail) return [];
    if (logFilter === 'all') return detail.analytics.events;
    return detail.analytics.events.filter((e) => e.type === logFilter);
  }, [detail, logFilter]);

  if (!authReady) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center text-sm text-slate-400">
        Checking host authentication…
      </div>
    );
  }

  if (!isHost) {
    return (
      <div className="max-w-xl mx-auto bg-[#111827] border border-slate-800 rounded-xl p-8 space-y-5 text-center">
        <div className="w-12 h-12 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-400 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-display text-xl font-semibold text-slate-100">
            Host Play Console &amp; Live OTA Manager
          </h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Sign in with your Host Google account ({HOST_EMAIL}) to edit deployed app code, push
            Play-style live updates, and monitor device downloads, countries, and diagnostics.
          </p>
        </div>

        {user && !isHost && (
          <div className="bg-amber-950/40 border border-amber-800/60 rounded-lg px-4 py-3 text-xs text-amber-200">
            Signed in as {user.email}. Only {HOST_EMAIL} can modify server app releases.
          </div>
        )}

        {errorMsg && (
          <div className="bg-red-950/40 border border-red-800/60 rounded-lg px-4 py-2.5 text-xs text-red-200">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-center gap-3">
          {user ? (
            <button
              type="button"
              onClick={() => void clearHostSession()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Switch Google Account
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Server Infrastructure Overview Banner */}
      {serverOverview && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Total Server APKs Built</div>
            <div className="text-2xl font-display font-bold tabular-nums text-slate-100">
              {serverOverview.totalApksBuilt}
            </div>
            <div className="text-[11px] text-slate-400">
              Web Studio + {serverOverview.totalBotUsers} Bot Users
            </div>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Managed OTA Channels</div>
            <div className="text-2xl font-display font-bold tabular-nums text-sky-400">
              {serverOverview.managedAppCount}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {serverOverview.totalDownloads} total hosted downloads
            </div>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Global Active Devices</div>
            <div className="text-2xl font-display font-bold tabular-nums text-slate-100">
              {serverOverview.totalDevices}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {serverOverview.active24h} active 24h · {serverOverview.totalErrors} errors
            </div>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Server Shield &amp; Hardening</div>
            <div className="text-2xl font-display font-bold tabular-nums text-emerald-400">
              {formatUptime(serverOverview.uptimeSeconds)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
              {serverOverview.hardening?.rssMb ?? 0} MB RAM · {serverOverview.hardening?.rateLimitBlocked ?? 0} blocked · {serverOverview.hardening?.verifiedReleasesSigned ?? 0} signed
            </div>
          </div>
        </div>
      )}

      {/* Top App Selector & Host Controls */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[240px]">
            <label className="block text-[11px] text-slate-400 mb-1">Managed App Channel</label>
            <select
              value={selectedAppId}
              onChange={(e) => setSelectedAppId(e.target.value)}
              disabled={loadingList || apps.length === 0}
              className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            >
              {apps.length === 0 ? (
                <option value="">No managed apps yet</option>
              ) : (
                apps.map((a) => (
                  <option key={a.appId} value={a.appId}>
                    {a.appName} (v{a.currentVersionName} · {a.totalDownloads} DL · {a.uniqueDevices} devices)
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex flex-wrap items-end gap-2 pt-4">
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New App
            </button>
            <button
              type="button"
              onClick={() => setShowImportBuilds((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Server className="w-3.5 h-3.5 text-sky-400" />
              Import Built APK ({recentBuilds.length})
            </button>
            {activeStudioProject && (
              <button
                type="button"
                onClick={() => void handleRegisterApp(true)}
                disabled={creatingApp}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <HardDriveUpload className="w-3.5 h-3.5" />
                Import Builder Project
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void loadAppsList();
                if (selectedAppId) void loadAppDetail(selectedAppId, true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-800 bg-[#0B111E] text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span className={dataFreshnessMode === 'cache' ? 'text-amber-300' : 'text-emerald-400'}>
            {dataFreshnessMode === 'cache'
              ? `Offline Cache${lastCacheSavedAt ? ` (${lastCacheSavedAt.slice(11, 19)})` : ''}`
              : 'Live Synced'}
          </span>
          <span aria-hidden="true">·</span>
          <span>Host: {activeHostEmail}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => void clearHostSession()}
            className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {showImportBuilds && (
        <div className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Import Any Built Application Into Server OTA
              </h3>
              <p className="text-xs text-slate-400">
                Select any Web Studio or Telegram Bot build to edit its code, push live updates, and track devices
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImportBuilds(false)}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Close
            </button>
          </div>
          {recentBuilds.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">No recent builds found on disk yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {recentBuilds.slice(0, 9).map((b) => (
                <div
                  key={b.buildId}
                  className="p-3 rounded-lg bg-[#0B111E] border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">{b.appName}</div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      {b.origin || 'Web Studio'} · {b.sourceFilename}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={importingBuildId !== null}
                    onClick={() => void handleImportBuildById(b.buildId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    {importingBuildId === b.buildId ? 'Importing…' : 'Import'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showCreateForm && (
        <div className="studio-surface border border-slate-800/90 rounded-xl p-5 flex flex-col sm:flex-row items-end gap-3">
          <div className="flex-1 w-full">
            <label className="block text-xs text-slate-400 mb-1">App Display Name</label>
            <input
              type="text"
              maxLength={60}
              value={newAppName}
              onChange={(e) => setNewAppName(e.target.value)}
              placeholder="My Live Android App"
              className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="w-full sm:w-48">
            <label className="block text-xs text-slate-400 mb-1">Update Behavior</label>
            <select
              value={newUpdateMode}
              onChange={(e) => setNewUpdateMode(e.target.value as OtaUpdateMode)}
              className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="prompt">Play Store Prompt</option>
              <option value="force">Force Required</option>
              <option value="auto">Auto-Apply Silently</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => void handleRegisterApp(false)}
            disabled={creatingApp}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {creatingApp ? 'Creating…' : 'Create App Channel'}
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-950/40 border border-red-800/60 rounded-xl px-4 py-3 text-sm text-red-200">
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div className="bg-sky-950/40 border border-sky-800/60 rounded-xl px-4 py-3 text-sm text-sky-200">
          {statusMsg}
        </div>
      )}

      {!detail && !loadingDetail && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-12 text-center space-y-3">
          <Package className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">No app channels created yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Build an APK in the APK Builder tab (it auto-registers here) or click New App above to
            manage live code updates, downloads, locations, and device analytics.
          </p>
        </div>
      )}

      {detail && (
        <>
          {/* 4-Card KPI Telemetry Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Total APK Downloads</div>
              <div className="text-2xl font-display font-bold tabular-nums text-slate-100">
                {detail.analytics.totalDownloads}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {detail.app.hasApk ? 'Hosted APK ready' : 'OTA bundle live'}
              </div>
            </div>
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Connected Devices</div>
              <div className="text-2xl font-display font-bold tabular-nums text-slate-100">
                {detail.analytics.uniqueDevices}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {detail.analytics.active24h} active in last 24h
              </div>
            </div>
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Live Release Version</div>
              <div className="text-2xl font-display font-bold tabular-nums text-sky-400">
                v{detail.app.currentVersionName}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                Build #{detail.app.currentVersionCode} · {detail.analytics.adoptionPercent}% adopted
              </div>
            </div>
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Service Diagnostics</div>
              <div className="text-2xl font-display font-bold tabular-nums text-slate-100">
                {detail.analytics.errorCount} Errors
              </div>
              <div className="text-[11px] text-slate-400">
                Mode: {detail.app.updateMode === 'force' ? 'Force Update' : detail.app.updateMode === 'auto' ? 'Auto Silent' : 'Play Prompt'}
              </div>
            </div>
          </div>

          {/* Sub-Navigation Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-xl">
              {(
                [
                  ['posts', `App Posts (${apps.length})`, Layers],
                  ['editor', 'Code & Fix Update', Code],
                  ['analytics', 'Devices, Geo & Verify', BarChart3],
                  ['releases', 'Releases & Code', History],
                  ['tech', 'Tech Engine & Studio OTA', Cpu],
                  ['settings', 'Settings & Push', SlidersHorizontal],
                  ['logs', 'Diagnostics & Logs', Terminal],
                ] as const
              ).map(([id, label, SubIcon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSubTab(id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    subTab === id
                      ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                  }`}
                >
                  <SubIcon className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {onLoadManagedAppToStudio && (
                <>
                  <button
                    type="button"
                    onClick={() => onLoadManagedAppToStudio(detail, 'builder')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-sky-400" />
                    Edit in Builder
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoadManagedAppToStudio(detail, 'virtual')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                    Run in Virtual Phone
                  </button>
                </>
              )}
              {detail.app.hasApk && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    const targetUrl = `/api/ota/apk/${encodeURIComponent(detail.app.appId)}`;
                    const targetName = sanitizeApkFilename(
                      `${detail.app.appName}_v${detail.app.currentVersionName}`
                    );
                    void downloadVerifiedApk(targetUrl, targetName).catch((err) =>
                      setErrorMsg(err instanceof Error ? err.message : 'Unable to download APK.')
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/50 text-sky-300 hover:bg-sky-500/10 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download v{detail.app.currentVersionName} APK
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleTestCheckin()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Test Device Update
              </button>
            </div>
          </div>

          {/* Sub-Tab 0: Dedicated Per-App Posts Feed */}
          {subTab === 'posts' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-100">
                    Individual App Status Posts ({apps.length})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Every app tracks live downloads, installed vs updated vs old hardware counts, Country · District · Area, and post-update verification. Stored locally in browser cache for instant offline inspection.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {apps.map((item) => {
                  const ps = item.postStats;
                  const isSelected = item.appId === selectedAppId;
                  return (
                    <article
                      key={item.appId}
                      className={`bg-[#111827] border rounded-xl p-5 space-y-4 transition-colors ${
                        isSelected ? 'border-sky-500/70' : 'border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-display text-base font-semibold text-slate-100 truncate">
                              {item.appName}
                            </h4>
                            <span className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-[#0B111E] border border-slate-800 text-sky-400">
                              v{item.currentVersionName} (#{item.currentVersionCode})
                            </span>
                            <span className="px-2 py-0.5 text-[11px] font-mono rounded-md bg-[#0B111E] border border-slate-800 text-slate-300">
                              {item.updateKind === 'fix_update' ? 'Fix Update' : item.updateMode}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate">
                            {item.packageName} · App ID: {item.appId}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                          {item.updatedAt.slice(0, 10)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="p-2.5 rounded-lg bg-[#0B111E] border border-slate-800/80">
                          <div className="text-[11px] text-slate-400">Downloads / Active</div>
                          <div className="font-display text-sm font-bold tabular-nums text-slate-100">
                            {item.totalDownloads} DL · {ps?.installedDevices ?? item.uniqueDevices}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#0B111E] border border-slate-800/80">
                          <div className="text-[11px] text-slate-400">Updated / Old Ver</div>
                          <div className="font-display text-sm font-bold tabular-nums text-sky-400">
                            {ps?.updatedDevices ?? 0} latest · {ps?.oldVersionDevices ?? 0} old
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#0B111E] border border-slate-800/80">
                          <div className="text-[11px] text-slate-400">Legacy Phone Models</div>
                          <div className="font-display text-sm font-bold tabular-nums text-amber-300">
                            {ps?.legacyModelDevices ?? 0} devices
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#0B111E] border border-slate-800/80">
                          <div className="text-[11px] text-slate-400">Update Verify / Fail</div>
                          <div className="font-display text-sm font-bold tabular-nums text-emerald-400">
                            {ps?.verifiedDevices ?? 0} ok ·{' '}
                            <span className={(ps?.failedDevices ?? 0) > 0 ? 'text-red-400' : 'text-slate-400'}>
                              {ps?.failedDevices ?? 0} fail
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                        <div className="space-y-1">
                          <div className="text-[11px] text-slate-400 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-sky-400" />
                            Country · District · Area
                          </div>
                          <div className="text-slate-200 truncate">
                            {ps?.topCountries?.length
                              ? ps.topCountries
                                  .slice(0, 2)
                                  .map((c) => `${c.name} (${c.count})`)
                                  .join(', ')
                              : 'No countries yet'}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            Districts:{' '}
                            {ps?.topDistricts?.length
                              ? ps.topDistricts
                                  .slice(0, 2)
                                  .map((d) => `${d.name} (${d.count})`)
                                  .join(', ')
                              : '—'}{' '}
                            · Areas:{' '}
                            {ps?.topAreas?.length
                              ? ps.topAreas
                                  .slice(0, 2)
                                  .map((a) => `${a.name} (${a.count})`)
                                  .join(', ')
                              : '—'}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="text-[11px] text-slate-400 flex items-center gap-1">
                            <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                            Top Mobiles &amp; Alerts
                          </div>
                          <div className="text-slate-200 truncate">
                            {ps?.topModels?.length
                              ? ps.topModels
                                  .slice(0, 2)
                                  .map((m) => `${m.name} (${m.count})`)
                                  .join(', ')
                              : 'Awaiting device hardware telemetry'}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {ps?.adoptionPercent ?? 100}% adopted · {ps?.errorCount ?? 0} errors ·{' '}
                            {ps?.notificationsSent ?? 0} pushes
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800/80">
                        <span className="text-[11px] text-slate-400 truncate max-w-[240px]">
                          {item.releaseNotes}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAppId(item.appId);
                              setSubTab('analytics');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Inspect Post
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAppId(item.appId);
                              setSubTab('editor');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                          >
                            <Code className="w-3.5 h-3.5" />
                            Edit Code
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAppId(item.appId);
                              setSubTab('settings');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                          >
                            <Bell className="w-3.5 h-3.5" />
                            Push Alert
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sub-Tab 1: Live Code Editor & Release Publisher */}
          {subTab === 'editor' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-100">
                        Server Source Code Editor
                      </h3>
                      <p className="text-xs text-slate-400">
                        Edit HTML/CSS/JS or upload an updated ZIP/HTML bundle, then push live to all installed apps
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={bundleReplaceInputRef}
                        type="file"
                        accept=".zip,.html,.htm"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const buf = await f.arrayBuffer();
                          if (/\.zip$/i.test(f.name)) {
                            setPendingZipUpload({
                              filename: f.name,
                              base64: arrayBufferToBase64(buf),
                            });
                            setStatusMsg(`Attached ${f.name} for next release publish.`);
                          } else {
                            const txt = new TextDecoder().decode(buf);
                            setPendingZipUpload(null);
                            setCodeDraft(txt);
                            setPreviewHtml(txt);
                            setStatusMsg(`Loaded ${f.name} into code editor.`);
                          }
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => bundleReplaceInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Replace File
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePreviewEditedCode()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-800 text-slate-100 hover:bg-slate-700 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Preview Edits
                      </button>
                    </div>
                  </div>

                  {pendingZipUpload ? (
                    <div className="p-4 rounded-lg bg-[#0B111E] border border-sky-500/40 flex items-center justify-between text-xs">
                      <span className="text-sky-300 font-mono">
                        Staged replacement archive: {pendingZipUpload.filename}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPendingZipUpload(null)}
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel Archive
                      </button>
                    </div>
                  ) : (
                    <textarea
                      value={codeDraft}
                      onChange={(e) => setCodeDraft(e.target.value)}
                      spellCheck={false}
                      rows={16}
                      className="w-full p-3.5 font-mono text-xs leading-relaxed bg-[#0B111E] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-sky-500 resize-y"
                    />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Update Release Type</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setUpdateKindDraft('patch')}
                          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                            updateKindDraft === 'patch'
                              ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#04101E]'
                              : 'bg-[#0B111E] border-slate-800 text-slate-300'
                          }`}
                        >
                          <Zap className="w-3.5 h-3.5" />
                          Hot Patch
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUpdateKindDraft('fix_update');
                            setUpdateModeDraft('force');
                          }}
                          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                            updateKindDraft === 'fix_update'
                              ? 'bg-amber-400 border-amber-400 text-[#04101E] font-semibold'
                              : 'bg-[#0B111E] border-slate-800 text-slate-300'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Play-Store Fix Update
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Version Increment</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['patch', 'minor', 'major'] as const).map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setBumpKind(k)}
                            className={`px-2 py-1.5 text-xs font-medium rounded-md border capitalize cursor-pointer ${
                              bumpKind === k
                                ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#04101E]'
                                : 'bg-[#0B111E] border-slate-800 text-slate-300'
                            }`}
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {updateKindDraft === 'fix_update' ? (
                    <div className="p-3 rounded-lg bg-[#0B111E] border border-amber-500/40 space-y-2.5">
                      <div className="text-xs font-medium text-amber-300">
                        Play-Store Full Replacement Policy
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Wipes the previous cached version cleanly and installs the verified replacement package across all connected devices.
                      </p>
                      <div className="flex flex-wrap gap-4 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={autoRebuildApkOnPublish}
                            onChange={(e) => setAutoRebuildApkOnPublish(e.target.checked)}
                            className="rounded border-slate-700 bg-[#111827] text-amber-400"
                          />
                          <span>Auto-compile new replacement APK</span>
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={requiresApkReinstallDraft}
                            onChange={(e) => setRequiresApkReinstallDraft(e.target.checked)}
                            className="rounded border-slate-700 bg-[#111827] text-amber-400"
                          />
                          <span>Require full APK reinstall prompt</span>
                        </label>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Device Update Mode</label>
                      <select
                        value={updateModeDraft}
                        onChange={(e) => setUpdateModeDraft(e.target.value as OtaUpdateMode)}
                        className="w-full px-3 py-1.5 text-xs bg-[#0B111E] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-sky-500"
                      >
                        <option value="prompt">Play Store Dialog (Ask User)</option>
                        <option value="force">Force Required Update</option>
                        <option value="auto">Silent Auto-Apply on Launch</option>
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Release Notes (Shown inside Play Update Sheet)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={releaseNotesDraft}
                      onChange={(e) => setReleaseNotesDraft(e.target.value)}
                      placeholder="Fixed UI issue and added new features..."
                      className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => void handleRebuildApk()}
                      disabled={rebuildingApk}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Package className="w-3.5 h-3.5" />
                      {rebuildingApk ? 'Compiling APK…' : 'Rebuild Hosted APK Binary'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handlePublishUpdate()}
                      disabled={publishing}
                      className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${
                        updateKindDraft === 'fix_update'
                          ? 'bg-amber-400 text-[#04101E] hover:bg-amber-300'
                          : 'bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8]'
                      }`}
                    >
                      <Save className="w-4 h-4" />
                      {publishing
                        ? 'Publishing Update…'
                        : updateKindDraft === 'fix_update'
                          ? 'Push Play-Store Fix Update'
                          : 'Save & Push Live Update'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Column: Live Draft Preview & Simulated Play Update Sheet */}
              <div className="lg:col-span-5 space-y-4">
                <div className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-slate-100">
                        Live Update Preview
                      </h3>
                      <p className="text-xs text-slate-400">
                        Verify UI, publish web preview, or export GitHub ZIP
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={publishingConsolePreview}
                        onClick={() => void handlePublishConsoleLivePreview()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-500/15 border border-emerald-500/45 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        <Share2 className="w-3 h-3" />
                        {publishingConsolePreview ? 'Publishing…' : 'Publish'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadConsoleGitHubZip()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <FolderArchive className="w-3 h-3 text-sky-400" />
                        GitHub ZIP
                      </button>
                      <button
                        type="button"
                        onClick={() => setSimulateUpdateSheet((v) => !v)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-sky-400 hover:text-sky-300 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        {simulateUpdateSheet ? 'Hide Sheet' : 'Prompt'}
                      </button>
                    </div>
                  </div>

                  {consolePublishedUrl && (
                    <div className="bg-emerald-950/35 border border-emerald-500/40 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-emerald-200 truncate">{consolePublishedUrl}</span>
                      <a
                        href={consolePublishedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-400 text-[#04101E] font-semibold shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Open
                      </a>
                    </div>
                  )}

                  <div className="mx-auto w-full max-w-[360px] rounded-[34px] bg-[#070B14] border-2 border-slate-700/80 p-2.5 shadow-2xl">
                    <div className="flex items-center justify-between px-4 py-1.5 text-[11px] font-mono text-slate-300 bg-[#0B111E] rounded-t-[24px] border-b border-slate-800">
                      <span>12:30</span>
                      <div className="w-3 h-3 rounded-full bg-[#02050B] border border-slate-700" />
                      <span>v{detail.app.currentVersionName}</span>
                    </div>
                    <div className="relative h-[530px] bg-white overflow-hidden rounded-b-[24px]">
                      <iframe
                        key={`${detail.app.appId}-${previewHtml.length}`}
                        srcDoc={previewHtml}
                        sandbox="allow-scripts allow-forms allow-modals allow-same-origin"
                        title="Console Code Preview"
                        className="w-full h-full border-0"
                      />

                      {simulateUpdateSheet && (
                        <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-xs flex items-end p-3 z-20">
                          <div
                            className={`w-full bg-[#111827] border rounded-2xl p-4 space-y-2.5 text-slate-100 shadow-2xl ${
                              updateKindDraft === 'fix_update'
                                ? 'border-amber-500/60'
                                : 'border-slate-700'
                            }`}
                          >
                            <div
                              className={`flex items-center gap-2 text-sm font-semibold ${
                                updateKindDraft === 'fix_update' ? 'text-amber-400' : 'text-sky-400'
                              }`}
                            >
                              <ArrowUpCircle className="w-4 h-4" />
                              {updateKindDraft === 'fix_update'
                                ? `Play Fix Update Required · v${detail.app.currentVersionName}`
                                : `Update Available · v${detail.app.currentVersionName}`}
                            </div>
                            <p className="text-xs text-slate-400">
                              {updateKindDraft === 'fix_update'
                                ? `${detail.app.appName} requires a full replacement update. Previous cached version will be removed.`
                                : `${detail.app.appName} has a new verified release ready.`}
                            </p>
                            <div className="text-[11px] font-mono text-emerald-400">
                              SHA-256 Verified · {(detail.app.bundleSha256 || 'hmac-signed').slice(0, 14)}…
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#0B111E] border border-slate-800 text-xs text-slate-200">
                              {releaseNotesDraft || detail.app.releaseNotes}
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                              {updateKindDraft === 'fix_update' && requiresApkReinstallDraft && (
                                <button
                                  type="button"
                                  onClick={() => setSimulateUpdateSheet(false)}
                                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg bg-amber-400 text-[#04101E] cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Install New APK
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSimulateUpdateSheet(false)}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] cursor-pointer"
                              >
                                <ArrowUpCircle className="w-3.5 h-3.5" />
                                {updateKindDraft === 'fix_update'
                                  ? 'Replace & Update Now'
                                  : 'Update Now'}
                              </button>
                              {updateKindDraft !== 'fix_update' && updateModeDraft !== 'force' && (
                                <button
                                  type="button"
                                  onClick={() => setSimulateUpdateSheet(false)}
                                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Later
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Tab 2: Devices, Exact Geo, Verification & Failure Diagnostics */}
          {subTab === 'analytics' && (
            <div className="space-y-6">
              {/* Feature Update Verification & Legacy Hardware Overview */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-400">Updated to Latest</div>
                  <div className="text-2xl font-display font-bold tabular-nums text-sky-400">
                    {detail.analytics.onLatestCount}
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {detail.analytics.outdatedVersionCount} still on older version
                  </div>
                </div>
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-400">Legacy / Old Models</div>
                  <div className="text-2xl font-display font-bold tabular-nums text-amber-300">
                    {detail.analytics.legacyModelCount}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Old OS, outdated build, or &le;3 GB RAM
                  </div>
                </div>
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-400">Feature Self-Verified</div>
                  <div className="text-2xl font-display font-bold tabular-nums text-emerald-400">
                    {detail.analytics.verifiedCount}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    DOM, version &amp; new features verified cleanly
                  </div>
                </div>
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-400">Failed Update Stages</div>
                  <div className="text-2xl font-display font-bold tabular-nums text-red-400">
                    {detail.analytics.failedCount}
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {detail.analytics.failureReports.length} recorded failure events
                  </div>
                </div>
              </div>

              {/* Exact Geo & Hardware Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <BreakdownCard
                  title="Countries"
                  rows={detail.analytics.locations}
                  emptyLabel="No country telemetry yet."
                />
                <BreakdownCard
                  title="Districts &amp; Cities"
                  rows={detail.analytics.districts || []}
                  emptyLabel="District / city telemetry appears on device check-in."
                />
                <BreakdownCard
                  title="Areas &amp; Localities"
                  rows={detail.analytics.areas || []}
                  emptyLabel="Area / GPS locality appears when device shares location."
                />
                <BreakdownCard
                  title="Phone Models"
                  rows={detail.analytics.models || []}
                  emptyLabel="No phone models recorded yet."
                />
                <BreakdownCard
                  title="Device Brands"
                  rows={detail.analytics.brands}
                  emptyLabel="No devices recorded yet."
                />
                <BreakdownCard
                  title="OS &amp; App Versions"
                  rows={[
                    ...detail.analytics.osVersions,
                    ...detail.analytics.appVersions,
                  ]}
                  emptyLabel="No OS or version check-ins yet."
                />
              </div>

              {/* Exact Failure Stage Diagnostics */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Update Verification &amp; Failure Stage Diagnostics ({detail.analytics.failureReports.length})
                    </h3>
                  </div>
                  <span className="text-xs text-slate-400">
                    Pinpoints exact failed stage across bundle fetch, SHA-256, cache purge, DOM mount, or features
                  </span>
                </div>
                {detail.analytics.failureReports.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-400">
                    All verified updates mounted cleanly with zero failed feature checks.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/70">
                    {detail.analytics.failureReports.map((rep) => (
                      <div
                        key={rep.id}
                        className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 font-mono text-[11px] rounded-md bg-red-950/50 border border-red-800/70 text-red-300">
                              {formatFailureStage(rep.stage)}
                            </span>
                            <span className="font-medium text-slate-100">
                              {rep.deviceModel || 'Device'} · v{rep.versionName || '?'}
                            </span>
                            {(rep.country || rep.district || rep.area) && (
                              <span className="text-slate-400">
                                ({[rep.area, rep.district, rep.country].filter(Boolean).join(', ')})
                              </span>
                            )}
                          </div>
                          <div className="text-slate-300 break-words">{rep.detail}</div>
                        </div>
                        <div className="font-mono tabular-nums text-slate-400 shrink-0">
                          {rep.createdAt.slice(0, 19).replace('T', ' ')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Active Devices Registry Table */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    Active Devices Registry ({detail.analytics.devices.length})
                  </h3>
                  <span className="text-xs text-slate-400">
                    Hardware, Country · District · Area, GPS, Downloaded &amp; Days Active
                  </span>
                </div>
                {detail.analytics.devices.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Smartphone className="w-7 h-7 text-slate-500 mx-auto" />
                    <p className="text-xs text-slate-400">
                      When users open your compiled APK, their phone model, District/Area/GPS, Android OS,
                      download timestamp, and update verification status appear here automatically.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="px-5 py-3 font-medium">Device &amp; Specs</th>
                          <th className="px-5 py-3 font-medium">Country · District · Area &amp; GPS</th>
                          <th className="px-5 py-3 font-medium">Version &amp; Verify</th>
                          <th className="px-5 py-3 font-medium text-right">Downloaded · Days · Updated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {detail.analytics.devices.map((d) => (
                          <tr key={d.deviceId} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3 align-top space-y-0.5">
                              <div className="font-medium text-slate-100">
                                {d.deviceModel}
                                {d.isLegacyModel && (
                                  <span className="ml-2 px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-950/60 border border-amber-700/60 text-amber-300">
                                    Old Model
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-slate-400">
                                {d.osVersion} · {d.screen || '—'}
                                {d.ramGb ? ` · ${d.ramGb}GB RAM` : ''}
                                {d.cpuCores ? ` · ${d.cpuCores}c` : ''}
                                {d.networkType ? ` · ${d.networkType.toUpperCase()}` : ''}
                              </div>
                            </td>
                            <td className="px-5 py-3 align-top space-y-0.5 text-slate-300">
                              <div className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                                <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                {[d.area, d.district, d.country].filter((v) => v && v !== 'Unknown').join(' · ') ||
                                  d.regionLabel}
                              </div>
                              {typeof d.latitude === 'number' && typeof d.longitude === 'number' && (
                                <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  GPS {d.latitude.toFixed(4)}, {d.longitude.toFixed(4)}
                                  {d.locationAccuracyM ? ` (±${Math.round(d.locationAccuracyM)}m)` : ''}
                                  {d.locationSource ? ` · ${d.locationSource.toUpperCase()}` : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-5 py-3 align-top space-y-0.5">
                              <div className="flex items-center gap-1.5 font-mono">
                                <span className={d.isOnLatest ? 'text-sky-400 font-semibold' : 'text-amber-300'}>
                                  v{d.versionName}
                                </span>
                                <span className="text-slate-500">
                                  ({d.isOnLatest ? 'Latest' : 'Outdated'})
                                </span>
                              </div>
                              <div className="text-[11px]">
                                {d.verificationStatus === 'verified' ? (
                                  <span className="text-emerald-400">Features Verified</span>
                                ) : d.verificationStatus === 'failed' ? (
                                  <span className="text-red-400">
                                    Failed: {formatFailureStage(d.failedStage)}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">Verification Pending</span>
                                )}
                              </div>
                            </td>
                            <td className="px-5 py-3 align-top text-right font-mono tabular-nums space-y-0.5">
                              <div className="text-slate-200">
                                DL {(d.downloadedAt || d.firstSeenAt).slice(0, 10)} · {d.daysActive}d active
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {d.lastUpdatedAt
                                  ? `Upd ${d.lastUpdatedAt.slice(0, 16).replace('T', ' ')}`
                                  : 'No OTA update yet'}{' '}
                                · {d.checkinsCount} hits
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Sub-Tab 3: Release History, Historical Code Viewer, Rollback & API Endpoints */}
          {subTab === 'releases' && (
            <div className="space-y-6">
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs text-slate-400">Public OTA Channel &amp; Package</div>
                  <div className="font-mono text-xs text-slate-200 truncate">
                    App ID: {detail.app.appId} · Package: {detail.app.packageName}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'ota',
                        `${window.location.origin}/api/ota/bundle/${detail.app.appId}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    {copiedKey === 'ota' ? (
                      <Check className="w-3.5 h-3.5 text-sky-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    Copy Bundle URL
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteApp()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-900/60 text-red-300 hover:bg-red-950/40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Channel
                  </button>
                </div>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    Published Releases ({detail.releases.length})
                  </h3>
                  <span className="text-xs text-slate-400">
                    Inspect historical release code or roll back cleanly
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="px-5 py-3 font-medium">Version</th>
                        <th className="px-5 py-3 font-medium">Release Notes</th>
                        <th className="px-5 py-3 font-medium">Mode</th>
                        <th className="px-5 py-3 font-medium text-right">Size</th>
                        <th className="px-5 py-3 font-medium text-right">Published</th>
                        <th className="px-5 py-3 font-medium text-right">Source &amp; Rollback</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {detail.releases.map((rel, idx) => (
                        <tr key={rel.releaseId} className="hover:bg-slate-800/30 h-11">
                          <td className="px-5 py-2 font-mono font-semibold text-sky-400">
                            v{rel.versionName} (#{rel.versionCode})
                          </td>
                          <td className="px-5 py-2 text-slate-200 max-w-xs truncate">
                            {rel.releaseNotes}
                          </td>
                          <td className="px-5 py-2 text-slate-300 font-mono">
                            {rel.updateKind === 'fix_update' ? 'Fix Update (Replace)' : rel.updateMode}
                            {rel.bundleSha256 ? ` · ${rel.bundleSha256.slice(0, 8)}` : ''}
                          </td>
                          <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-300">
                            {formatBytes(rel.codeSizeBytes)}
                          </td>
                          <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-400">
                            {rel.createdAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="px-5 py-2 text-right">
                            <div className="inline-flex items-center gap-3">
                              <button
                                type="button"
                                disabled={loadingReleaseSource === rel.releaseId}
                                onClick={() => void handleViewReleaseSource(rel.releaseId)}
                                className="inline-flex items-center gap-1 text-slate-200 hover:text-sky-300 cursor-pointer disabled:opacity-50"
                              >
                                <Code className="w-3 h-3" />
                                {loadingReleaseSource === rel.releaseId ? 'Loading…' : 'View Code'}
                              </button>
                              {idx === 0 ? (
                                <span className="text-slate-500">Current</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleRollback(rel.releaseId, rel.versionName)}
                                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Restore
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Tab 3B: Modular Tech Engine & Vexo Studio Play-Store Fix Update */}
          {subTab === 'tech' && (
            <div className="space-y-6">
              {/* Studio Self Play-Store Fix Update Publisher */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-100">
                        Vexo Studio Mobile App — Play-Store Fix Update
                      </h3>
                      <p className="text-xs text-slate-400">
                        Push a full replacement update to Vexo.apk devices: old cached versions wipe automatically and load the new version.
                      </p>
                    </div>
                  </div>
                  <div className="font-mono text-xs text-slate-300 tabular-nums">
                    Seq #{serverOverview?.studioRelease?.fixSeq ?? 1} · {serverOverview?.studioRelease?.updateKind === 'fix_update' ? 'Fix Update' : 'Hot Patch'}
                    {serverOverview?.studioRelease?.hasStudioApk ? ` · Vexo.apk ${formatBytes(serverOverview.studioRelease.studioApkSizeBytes)}` : ''}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Studio Rollout Kind</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setStudioFixKind('patch')}
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                          studioFixKind === 'patch'
                            ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#04101E]'
                            : 'bg-[#0B111E] border-slate-800 text-slate-300'
                        }`}
                      >
                        <Zap className="w-3.5 h-3.5" />
                        Standard OTA Patch
                      </button>
                      <button
                        type="button"
                        onClick={() => setStudioFixKind('fix_update')}
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                          studioFixKind === 'fix_update'
                            ? 'bg-amber-400 border-amber-400 text-[#04101E]'
                            : 'bg-[#0B111E] border-slate-800 text-slate-300'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Play-Store Fix Update
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Fix Update Release Notes</label>
                    <input
                      type="text"
                      maxLength={300}
                      value={studioFixNotes}
                      onChange={(e) => setStudioFixNotes(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={studioFixRebuildApk}
                        onChange={(e) => setStudioFixRebuildApk(e.target.checked)}
                        className="rounded border-slate-700 bg-[#0B111E] text-amber-400"
                      />
                      <span>Compile fresh Vexo.apk replacement binary</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={studioFixReinstallApk}
                        onChange={(e) => setStudioFixReinstallApk(e.target.checked)}
                        className="rounded border-slate-700 bg-[#0B111E] text-amber-400"
                      />
                      <span>Prompt APK reinstall on incompatible shells</span>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={pushingStudioFix}
                    onClick={() => void handlePushStudioFixUpdate()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-400 text-[#04101E] hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
                  >
                    <ArrowUpCircle className="w-4 h-4" />
                    {pushingStudioFix ? 'Deploying Fix Update…' : 'Push Vexo Studio Fix Update'}
                  </button>
                </div>
              </div>

              {/* Modular Technology Registry */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Cpu className="w-5 h-5 text-sky-400 shrink-0" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-100">
                        Extensible Technology &amp; Security Modules ({techModules.filter((m) => m.enabled).length}/{techModules.length} active)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Modular capabilities injected into every Fix Update &amp; new APK build. Add new technologies here anytime.
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs text-slate-400">
                    {serverOverview?.hardening?.shieldGrade || 'Triple-Cascade · HMAC-SHA256'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {techModules.map((mod) => (
                    <div
                      key={mod.id}
                      className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                        mod.enabled
                          ? 'bg-[#0B111E] border-sky-500/40'
                          : 'bg-[#0B111E]/60 border-slate-800'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-100">{mod.name}</span>
                          <div className="flex items-center gap-2">
                            {!mod.builtin && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteCustomTech(mod.id)}
                                title="Remove custom module"
                                className="text-slate-400 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={togglingTechId === mod.id}
                              onClick={() => void handleToggleGlobalTechModule(mod.id, !mod.enabled)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                                mod.enabled
                                  ? 'bg-[#0EA5E9] text-[#04101E]'
                                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                              }`}
                            >
                              {mod.enabled ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                              {mod.enabled ? 'Active' : 'Enable'}
                            </button>
                          </div>
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {mod.category} · v{mod.version} · {mod.builtin ? 'Core' : 'Custom Plugin'}
                          {mod.requiresNativeShell ? ' · APK Reinstall Recommended' : ''}
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">{mod.description}</p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Add Future Technology Module Form */}
                <div className="pt-4 border-t border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-slate-200">
                    Register Future Technology Module (No Server Restart Required)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      maxLength={60}
                      value={newTechName}
                      onChange={(e) => setNewTechName(e.target.value)}
                      placeholder="Module Name (e.g. Offline Sync v3)"
                      className="px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                    <select
                      value={newTechCategory}
                      onChange={(e) => setNewTechCategory(e.target.value as TechModuleCategory)}
                      className="px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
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
                      className="px-3 py-2 text-xs font-mono bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <input
                    type="text"
                    maxLength={220}
                    value={newTechDesc}
                    onChange={(e) => setNewTechDesc(e.target.value)}
                    placeholder="Short description of what this future technology adds..."
                    className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                  <textarea
                    rows={3}
                    spellCheck={false}
                    value={newTechScript}
                    onChange={(e) => setNewTechScript(e.target.value)}
                    placeholder="JavaScript plugin code executed inside protected runtime (w=window, d=document)"
                    className="w-full p-3 font-mono text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-sky-500 resize-y"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingNewTech || !newTechName.trim()}
                      onClick={() => void handleRegisterCustomTech()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {savingNewTech ? 'Saving Module…' : 'Add Technology Module'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Tab 4: Server App Settings, Contextual Permissions & Remote Push Notifications */}
          {subTab === 'settings' && (
            <div className="space-y-6">
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-100">
                        Server App Configuration &amp; Just-in-Time Permissions
                      </h3>
                      <p className="text-xs text-slate-400">
                        Permissions prompt only when the user actually opens that feature inside the app
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveServerSettings()}
                    disabled={savingSettings}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingSettings ? 'Saving…' : 'Save Server Settings'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">App Display Name</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={settingsNameDraft}
                      onChange={(e) => setSettingsNameDraft(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">OTA Rollout Mode</label>
                    <select
                      value={settingsModeDraft}
                      onChange={(e) => setSettingsModeDraft(e.target.value as OtaUpdateMode)}
                      className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    >
                      <option value="prompt">Play Store Prompt (Ask User)</option>
                      <option value="force">Force Required Update</option>
                      <option value="auto">Silent Auto-Apply</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Live Release Notes</label>
                  <input
                    type="text"
                    maxLength={300}
                    value={settingsNotesDraft}
                    onChange={(e) => setSettingsNotesDraft(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-2">
                    Android Runtime Permissions Policy
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        ['mic', 'Microphone', Mic],
                        ['camera', 'Camera', Camera],
                        ['files', 'File Access', FolderArchive],
                        ['screen', 'Screen Share', Monitor],
                        ['floating', 'Floating PiP', PictureInPicture2],
                        ['background', 'Background', Radio],
                        ['location', 'Location GPS', MapPin],
                        ['notifications', 'Notifications', Bell],
                      ] as Array<[CapabilityKey, string, typeof Mic]>
                    ).map(([key, label, CapIcon]) => {
                      const active = capabilitiesDraft[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setCapabilitiesDraft((prev) => ({ ...prev, [key]: !prev[key] }))
                          }
                          className={`p-3 rounded-lg border text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer ${
                            active
                              ? 'border-sky-500/80 bg-sky-500/10 text-slate-100'
                              : 'border-slate-800 bg-[#0B111E] text-slate-400 hover:border-slate-700'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                            <CapIcon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-sky-400' : 'text-slate-500'}`} />
                            <span className="truncate">{label}</span>
                          </span>
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                              active ? 'bg-[#0EA5E9] text-[#04101E]' : 'bg-slate-800 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <span className="font-mono">
                    Package: {detail.app.packageName} · App ID: {detail.app.appId}
                  </span>
                  <span>
                    Updated: {detail.app.updatedAt.slice(0, 19).replace('T', ' ')}
                  </span>
                </div>
              </div>

              {/* Remote Push Notification Broadcast */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-sky-400" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-100">
                        Remote Push Notification Broadcast
                      </h3>
                      <p className="text-xs text-slate-400">
                        Send live notifications (system tray + heads-up banner + sound) to all devices running {detail.app.appName}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {(detail.analytics.notifications || []).length} sent
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Notification Title</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={pushTitle}
                      onChange={(e) => setPushTitle(e.target.value)}
                      placeholder="New Feature Live Now"
                      className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Optional Action URL
                    </label>
                    <input
                      type="url"
                      maxLength={240}
                      value={pushActionUrl}
                      onChange={(e) => setPushActionUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Notification Message</label>
                  <textarea
                    rows={2}
                    maxLength={260}
                    value={pushBody}
                    onChange={(e) => setPushBody(e.target.value)}
                    placeholder="Write the push notification alert text for users..."
                    className="w-full p-3 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={sendingPush || !pushTitle.trim() || !pushBody.trim()}
                    onClick={() => void handleSendPushNotification()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingPush ? 'Sending Push…' : 'Send Push Notification'}
                  </button>
                </div>

                {(detail.analytics.notifications || []).length > 0 && (
                  <div className="pt-3 border-t border-slate-800 space-y-2">
                    <div className="text-xs font-medium text-slate-300">Recent Push Campaigns</div>
                    <div className="divide-y divide-slate-800/70">
                      {(detail.analytics.notifications || []).slice(0, 8).map((n) => (
                        <div
                          key={n.id}
                          className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-100">{n.title}</span>
                            <span className="text-slate-400"> — {n.body}</span>
                          </div>
                          <div className="font-mono tabular-nums text-slate-400 shrink-0">
                            {n.deliveredCount} delivered · {n.createdAt.slice(0, 16).replace('T', ' ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Sub-Tab 5: Service Diagnostics, Verification & Crash Events */}
          {subTab === 'logs' && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-sky-400" />
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    Service Diagnostics &amp; Device Event Stream
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B111E] border border-slate-800 rounded-lg">
                  {(
                    [
                      ['all', 'All Events'],
                      ['update_failed', 'Failed Stages'],
                      ['feature_verified', 'Verified'],
                      ['runtime_error', 'Errors'],
                      ['update_installed', 'Updates'],
                      ['push_sent', 'Pushes'],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setLogFilter(id)}
                      className={`px-2.5 py-1 text-xs rounded-md cursor-pointer ${
                        logFilter === id
                          ? 'bg-slate-800 text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {filteredEvents.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-400">
                  No service events recorded under this filter yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-800/70">
                  {filteredEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {ev.type === 'runtime_error' || ev.type === 'update_failed' ? (
                          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                        ) : ev.type === 'feature_verified' ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <ArrowUpCircle className="w-4 h-4 text-sky-400 shrink-0" />
                        )}
                        <span className="font-mono text-slate-400 shrink-0">
                          {ev.type}
                          {ev.stage ? ` (${ev.stage})` : ''}
                        </span>
                        <span className="text-slate-200 truncate">{ev.detail}</span>
                      </div>
                      <div className="font-mono tabular-nums text-slate-400 shrink-0">
                        {ev.deviceModel ? `${ev.deviceModel} · ` : ''}
                        {[ev.area, ev.district, ev.country].filter(Boolean).join(', ')}
                        {ev.country || ev.district || ev.area ? ' · ' : ''}
                        {ev.createdAt.slice(0, 19).replace('T', ' ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Historical Release Code Viewer Modal */}
          {viewingRelease && (
            <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="w-full max-w-4xl bg-[#111827] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
                <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Release Code Snapshot · v{viewingRelease.release.versionName} (#
                      {viewingRelease.release.versionCode})
                    </h3>
                    <p className="font-mono text-[11px] text-slate-400">
                      Published {viewingRelease.release.createdAt.slice(0, 19).replace('T', ' ')}
                      {viewingRelease.release.bundleSha256
                        ? ` · SHA-256 ${viewingRelease.release.bundleSha256.slice(0, 16)}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewingRelease(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-4 flex-1 overflow-auto bg-[#0B111E]">
                  <textarea
                    readOnly
                    value={viewingRelease.codeText}
                    spellCheck={false}
                    rows={18}
                    className="w-full h-full min-h-[340px] p-3.5 font-mono text-xs leading-relaxed bg-[#070B14] border border-slate-800 rounded-lg text-slate-200 focus:outline-none"
                  />
                </div>

                <div className="px-5 py-3.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-400">
                    {viewingRelease.release.releaseNotes}
                  </span>
                  <div className="flex items-center gap-2">
                    {!viewingRelease.isZip && (
                      <button
                        type="button"
                        onClick={() => {
                          setCodeDraft(viewingRelease.codeText);
                          setPreviewHtml(viewingRelease.codeText);
                          setPendingZipUpload(null);
                          setViewingRelease(null);
                          setSubTab('editor');
                          setStatusMsg(
                            `Loaded v${viewingRelease.release.versionName} code into editor for review or publishing.`
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <Code className="w-3.5 h-3.5 text-sky-400" />
                        Load Into Editor
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const rel = viewingRelease.release;
                        setViewingRelease(null);
                        void handleRollback(rel.releaseId, rel.versionName);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore This Version
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
