import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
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
  Search,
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
import {
  arrayBufferToBase64,
  BreakdownCard,
  formatBytes,
  formatFailureStage,
  HostAuthGate,
  readLocalConsoleCache,
  writeLocalConsoleCache,
} from './console/ConsoleShared';
import {
  AppsDirectoryGrid,
  GlobalPushHistoryItem,
  ServerOverviewStrip,
  ServerTechAndStudioSection,
} from './console/ConsoleServerSections';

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

type ServerSectionTab = 'directory' | 'notifications' | 'studio_fix' | 'tech_engine';
type AppDashboardTab = 'analytics' | 'editor' | 'releases' | 'logs' | 'settings';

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

  const [viewLevel, setViewLevel] = useState<'server' | 'app'>(() =>
    selectedAppIdFromBuild ? 'app' : 'server'
  );
  const [serverSection, setServerSection] = useState<ServerSectionTab>('directory');
  const [appTab, setAppTab] = useState<AppDashboardTab>('analytics');

  const [selectedAppId, setSelectedAppId] = useState<string>(() => {
    if (selectedAppIdFromBuild) return selectedAppIdFromBuild;
    const cached = readLocalConsoleCache();
    return cached?.apps?.[0]?.appId || '';
  });
  const [detail, setDetail] = useState<ManagedAppDetail | null>(() => {
    const cached = readLocalConsoleCache();
    const targetId = selectedAppIdFromBuild || cached?.apps?.[0]?.appId;
    return targetId ? cached?.detailsByAppId?.[targetId] || null : null;
  });

  const [dataFreshnessMode, setDataFreshnessMode] = useState<'live' | 'cache'>(() =>
    readLocalConsoleCache() ? 'cache' : 'live'
  );
  const [lastCacheSavedAt, setLastCacheSavedAt] = useState<string>(
    () => readLocalConsoleCache()?.savedAt || ''
  );

  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [purgingLegacy, setPurgingLegacy] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [rebuildingApk, setRebuildingApk] = useState(false);
  const [creatingApp, setCreatingApp] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [newAppName, setNewAppName] = useState('');
  const [newUpdateMode, setNewUpdateMode] = useState<OtaUpdateMode>('prompt');

  const [codeDraft, setCodeDraft] = useState('');
  const [previewHtml, setPreviewHtml] = useState('');
  const [releaseNotesDraft, setReleaseNotesDraft] = useState('Bug fixes and feature improvements');
  const [bumpKind, setBumpKind] = useState<'patch' | 'minor' | 'major'>('patch');
  const [updateModeDraft, setUpdateModeDraft] = useState<OtaUpdateMode>('prompt');
  const [updateKindDraft, setUpdateKindDraft] = useState<OtaUpdateKind>('fix_update');
  const [purgePreviousCodeDraft, setPurgePreviousCodeDraft] = useState(true);
  const [requiresApkReinstallDraft, setRequiresApkReinstallDraft] = useState(false);
  const [autoRebuildApkOnPublish, setAutoRebuildApkOnPublish] = useState(false);
  const [appTechModulesDraft, setAppTechModulesDraft] = useState<string[]>([]);

  const [techModules, setTechModules] = useState<TechModuleSpec[]>([]);
  const [togglingTechId, setTogglingTechId] = useState<string | null>(null);
  const [newTechName, setNewTechName] = useState('');
  const [newTechCategory, setNewTechCategory] = useState<TechModuleCategory>('security');
  const [newTechVersion, setNewTechVersion] = useState('1.0.0');
  const [newTechDesc, setNewTechDesc] = useState('');
  const [newTechScript, setNewTechScript] = useState('w.__VX_CUSTOM_READY=true;');
  const [savingNewTech, setSavingNewTech] = useState(false);

  const [studioFixKind, setStudioFixKind] = useState<OtaUpdateKind>('fix_update');
  const [studioFixNotes, setStudioFixNotes] = useState(
    'Full replacement upgrade with enhanced security shield and atomic purge'
  );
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
  const [deviceSearch, setDeviceSearch] = useState('');
  const [deviceVerifyFilter, setDeviceVerifyFilter] = useState<
    'all' | 'verified' | 'failed' | 'pending'
  >('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pushTitle, setPushTitle] = useState('');
  const [pushBody, setPushBody] = useState('');
  const [pushActionUrl, setPushActionUrl] = useState('');
  const [pushPriority, setPushPriority] = useState<'normal' | 'urgent'>('normal');
  const [sendingPush, setSendingPush] = useState(false);

  const [broadcastTargetAll, setBroadcastTargetAll] = useState(true);
  const [broadcastSelectedAppIds, setBroadcastSelectedAppIds] = useState<string[]>([]);
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastActionUrl, setBroadcastActionUrl] = useState('');
  const [broadcastPriority, setBroadcastPriority] = useState<'normal' | 'urgent'>('normal');
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastHistory, setBroadcastHistory] = useState<GlobalPushHistoryItem[]>([]);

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
        fetch('/api/studio/apps', { headers, credentials: 'include' }),
        fetch('/api/studio/apps/server-overview', { headers, credentials: 'include' }),
        fetch('/api/studio/builds', { headers, credentials: 'include' }),
        fetch('/api/studio/apps/tech-modules', { headers, credentials: 'include' }),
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
        const resp = await fetch(`/api/studio/apps/${encodeURIComponent(appId)}`, {
          headers,
          credentials: 'include',
        });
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
        setUpdateKindDraft(loaded.app.updateKind || 'fix_update');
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
    if (selectedAppIdFromBuild) {
      setSelectedAppId(selectedAppIdFromBuild);
      setViewLevel('app');
    }
  }, [selectedAppIdFromBuild]);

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
      if (!targetName) throw new Error('Enter an App Name first.');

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
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not create managed app.');

      setShowCreateForm(false);
      setNewAppName('');
      await loadAppsList();
      setSelectedAppId(data.appId);
      setViewLevel('app');
      setAppTab('analytics');
      setStatusMsg(`Registered ${targetName} in Server Console (v1.0.0).`);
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
        credentials: 'include',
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
        releaseNotes: releaseNotesDraft.trim() || 'Bug fixes and updated code',
        updateMode: updateKindDraft === 'fix_update' ? 'force' : updateModeDraft,
        updateKind: updateKindDraft,
        purgeOldCache: updateKindDraft === 'fix_update' || purgePreviousCodeDraft,
        purgePreviousCode: purgePreviousCodeDraft,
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
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to publish live update.');

      await loadAppsList();
      await loadAppDetail(detail.app.appId, false);
      const detailResp = await fetch(`/api/studio/apps/${encodeURIComponent(detail.app.appId)}`, {
        headers: await authHeaders(),
        credentials: 'include',
      });
      if (detailResp.ok) {
        const freshDetail = (await detailResp.json()) as ManagedAppDetail;
        setDetail(freshDetail);
        await syncManagedAppToFirestore({
          detail: freshDetail,
          sourceTextForCloud: data.sourceTextForCloud,
        }).catch((cloudErr) => console.warn('[AppConsole] Cloud sync warning:', cloudErr));
      }

      setStatusMsg(
        updateKindDraft === 'fix_update'
          ? `Pushed Fix Update v${data.app.currentVersionName} · Device cache & old server code purged cleanly${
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

  const handlePurgeLegacyReleases = async (releaseId?: string) => {
    if (!detail) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setPurgingLegacy(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/purge-legacy`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(releaseId ? { releaseId } : {}),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not purge legacy release code.');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, false);
      setStatusMsg(
        data.purgedCount > 0
          ? `Permanently shredded ${data.purgedCount} old release snapshot(s). Legacy clients can no longer fetch removed code.`
          : 'Old release snapshots already purged; minimum supported version locked to latest.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to purge legacy release code.');
    } finally {
      setPurgingLegacy(false);
    }
  };

  const handleToggleGlobalTechModule = async (moduleId: string, nextEnabled: boolean) => {
    setErrorMsg(null);
    setTogglingTechId(moduleId);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/apps/tech-modules', {
        method: 'POST',
        credentials: 'include',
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
        credentials: 'include',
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
      setStatusMsg(`Added technology module "${data.module?.name}". Ready to inject via Fix Update.`);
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
        credentials: 'include',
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
        credentials: 'include',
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
        { method: 'POST', credentials: 'include', headers }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'APK rebuild failed.');
      await loadAppDetail(detail.app.appId, true);
      setStatusMsg(`Rebuilt hosted APK (${formatBytes(data.apkSize)}) cleanly.`);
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
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ releaseId }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Rollback failed.');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, true);
      setStatusMsg(`Rolled back to v${versionName} as release v${data.currentVersionName}.`);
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
        credentials: 'include',
        headers,
      });
      if (!resp.ok) throw new Error('Delete failed.');
      setStatusMsg(`Removed ${detail.app.appName} from Server Console.`);
      setSelectedAppId('');
      setViewLevel('server');
      await loadAppsList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete app.');
    }
  };

  const handleTestCheckin = async () => {
    if (!detail) return;
    setErrorMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/studio/apps/${encodeURIComponent(detail.app.appId)}/test-checkin`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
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
        setStatusMsg('Simulated device check-in recorded (GPS + hardware telemetry).');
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
        { headers, credentials: 'include' }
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
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            title: pushTitle.trim(),
            body: pushBody.trim(),
            actionUrl: pushActionUrl.trim() || undefined,
            priority: pushPriority,
          }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not send push notification.');
      setPushTitle('');
      setPushBody('');
      setPushActionUrl('');
      setPushPriority('normal');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, false);
      setStatusMsg(`Queued remote push "${data.notification?.title}" for all active devices.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send push notification.');
    } finally {
      setSendingPush(false);
    }
  };

  const handleBroadcastPush = async () => {
    if (!broadcastTitle.trim() || !broadcastBody.trim()) {
      setErrorMsg('Enter both Broadcast Title and Message Body.');
      return;
    }
    if (!broadcastTargetAll && broadcastSelectedAppIds.length === 0) {
      setErrorMsg('Select at least one app channel or switch to All Apps.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setBroadcastSending(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/apps/broadcast-push', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          appIds: broadcastTargetAll ? undefined : broadcastSelectedAppIds,
          title: broadcastTitle.trim(),
          body: broadcastBody.trim(),
          actionUrl: broadcastActionUrl.trim() || undefined,
          priority: broadcastPriority,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        deliveredAppsCount?: number;
        results?: Array<{ appId: string; appName: string }>;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to broadcast push notification.');
      }
      const sentTargets = Array.isArray(data.results) ? data.results : [];
      setBroadcastHistory((prev) => [
        {
          id: `bcast_${Date.now()}`,
          title: broadcastTitle.trim(),
          body: broadcastBody.trim(),
          actionUrl: broadcastActionUrl.trim() || undefined,
          priority: broadcastPriority,
          targetsCount: data.deliveredAppsCount ?? sentTargets.length,
          targetNames: sentTargets.map((r) => r.appName),
          createdAt: new Date().toISOString(),
        },
        ...prev.slice(0, 14),
      ]);
      setBroadcastTitle('');
      setBroadcastBody('');
      setBroadcastActionUrl('');
      await loadAppsList();
      if (detail) await loadAppDetail(detail.app.appId, false);
      setStatusMsg(
        `Broadcast push queued across ${data.deliveredAppsCount ?? sentTargets.length} app channel(s).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send global push.');
    } finally {
      setBroadcastSending(false);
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
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            appName: settingsNameDraft.trim() || detail.app.appName,
            updateMode: settingsModeDraft,
            releaseNotes: settingsNotesDraft.trim(),
            capabilities: capabilitiesDraft,
            enabledTechModules: appTechModulesDraft,
          }),
        }
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to save app settings.');
      await loadAppsList();
      await loadAppDetail(detail.app.appId, true);
      setStatusMsg('Updated server app settings, Android permissions & tech modules.');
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
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ otaOrigin: window.location.origin }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not import build.');
      setShowImportBuilds(false);
      await loadAppsList();
      setSelectedAppId(data.appId);
      setViewLevel('app');
      setAppTab('analytics');
      setStatusMsg(`Imported ${data.app?.appName || 'built app'} into Server Console.`);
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
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/publish-preview', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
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
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/github-pages-zip', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ appName: detail.app.appName, html }),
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

  const filteredDevices = useMemo(() => {
    if (!detail) return [];
    const q = deviceSearch.trim().toLowerCase();
    return detail.analytics.devices.filter((d) => {
      if (deviceVerifyFilter !== 'all') {
        const status = d.verificationStatus || 'pending';
        if (status !== deviceVerifyFilter) return false;
      }
      if (!q) return true;
      return (
        d.deviceModel.toLowerCase().includes(q) ||
        d.country.toLowerCase().includes(q) ||
        d.district.toLowerCase().includes(q) ||
        d.area.toLowerCase().includes(q) ||
        d.versionName.toLowerCase().includes(q)
      );
    });
  }, [detail, deviceSearch, deviceVerifyFilter]);

  if (!authReady) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center text-sm text-slate-400">
        Checking host authentication…
      </div>
    );
  }

  if (!isHost) {
    return (
      <HostAuthGate
        user={user}
        errorMsg={errorMsg}
        onSignIn={() => void handleGoogleSignIn()}
        onSignOut={() => void clearHostSession()}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Action & Sync Toolbar */}
      <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-lg shadow-black/25">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New App
          </button>
          <button
            type="button"
            onClick={() => setShowImportBuilds((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <Server className="w-3.5 h-3.5 text-sky-400" />
            Import APK Build ({recentBuilds.length})
          </button>
          {activeStudioProject && (
            <button
              type="button"
              onClick={() => void handleRegisterApp(true)}
              disabled={creatingApp}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-800 bg-[#0B111E] text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span className={dataFreshnessMode === 'cache' ? 'text-amber-300' : 'text-emerald-400'}>
            {dataFreshnessMode === 'cache'
              ? `Offline Cache${lastCacheSavedAt ? ` (${lastCacheSavedAt.slice(11, 19)})` : ''}`
              : 'Live Server Sync'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate max-w-[200px]">{activeHostEmail}</span>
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

      {/* Expandable Create & Import Drawers */}
      {showImportBuilds && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Import Built APK Into Server Console
              </h3>
              <p className="text-xs text-slate-400">
                Manage OTA updates, destructive Fix Updates, and device analytics for any compiled build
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
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row items-end gap-3">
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
              <option value="auto">Silent Auto-Apply</option>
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

      {/* LEVEL 1: SERVER WORKSPACE (Overview + App Directory + Studio Fix Update + Tech Engine) */}
      {(viewLevel === 'server' || !detail) && (
        <div className="space-y-5">
          {serverOverview && <ServerOverviewStrip overview={serverOverview} />}

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0F1623] border border-slate-700/75 rounded-xl">
              {(
                [
                  ['directory', `All App Dashboards (${apps.length})`, Layers],
                  ['notifications', 'Push Broadcast', Bell],
                  ['studio_fix', 'Studio Fix Update', ShieldCheck],
                  ['tech_engine', `Tech & Security (${techModules.filter((m) => m.enabled).length})`, Cpu],
                ] as const
              ).map(([id, label, IconComp]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setServerSection(id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    serverSection === id
                      ? 'bg-[#22D3EE] text-[#04101E] font-semibold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                  }`}
                >
                  <IconComp className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
            {detail && (
              <button
                type="button"
                onClick={() => setViewLevel('app')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                Resume {detail.app.appName} Dashboard
              </button>
            )}
          </div>

          {serverSection === 'directory' && (
            <AppsDirectoryGrid
              apps={apps}
              selectedAppId={selectedAppId}
              recentBuildsCount={recentBuilds.length}
              onShowNewApp={() => setShowCreateForm(true)}
              onToggleImportBuilds={() => setShowImportBuilds((v) => !v)}
              onOpenDashboard={(id) => {
                setSelectedAppId(id);
                setViewLevel('app');
                setAppTab('analytics');
              }}
              onOpenEditor={(id) => {
                setSelectedAppId(id);
                setViewLevel('app');
                setAppTab('editor');
              }}
            />
          )}

          {(serverSection === 'studio_fix' ||
            serverSection === 'tech_engine' ||
            serverSection === 'notifications') && (
            <ServerTechAndStudioSection
              mode={serverSection}
              apps={apps}
              serverOverview={serverOverview}
              techModules={techModules}
              togglingTechId={togglingTechId}
              onToggleTech={(id, next) => void handleToggleGlobalTechModule(id, next)}
              newTechName={newTechName}
              setNewTechName={setNewTechName}
              newTechCategory={newTechCategory}
              setNewTechCategory={setNewTechCategory}
              newTechVersion={newTechVersion}
              setNewTechVersion={setNewTechVersion}
              newTechDesc={newTechDesc}
              setNewTechDesc={setNewTechDesc}
              newTechScript={newTechScript}
              setNewTechScript={setNewTechScript}
              savingNewTech={savingNewTech}
              onRegisterCustomTech={() => void handleRegisterCustomTech()}
              onDeleteCustomTech={(id) => void handleDeleteCustomTech(id)}
              studioFixKind={studioFixKind}
              setStudioFixKind={setStudioFixKind}
              studioFixNotes={studioFixNotes}
              setStudioFixNotes={setStudioFixNotes}
              studioFixRebuildApk={studioFixRebuildApk}
              setStudioFixRebuildApk={setStudioFixRebuildApk}
              studioFixReinstallApk={studioFixReinstallApk}
              setStudioFixReinstallApk={setStudioFixReinstallApk}
              pushingStudioFix={pushingStudioFix}
              onPushStudioFix={() => void handlePushStudioFixUpdate()}
              broadcastTargetAll={broadcastTargetAll}
              setBroadcastTargetAll={setBroadcastTargetAll}
              broadcastSelectedAppIds={broadcastSelectedAppIds}
              onToggleBroadcastApp={(id) =>
                setBroadcastSelectedAppIds((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                )
              }
              broadcastTitle={broadcastTitle}
              setBroadcastTitle={setBroadcastTitle}
              broadcastBody={broadcastBody}
              setBroadcastBody={setBroadcastBody}
              broadcastActionUrl={broadcastActionUrl}
              setBroadcastActionUrl={setBroadcastActionUrl}
              broadcastPriority={broadcastPriority}
              setBroadcastPriority={setBroadcastPriority}
              broadcastSending={broadcastSending}
              onBroadcastPush={() => void handleBroadcastPush()}
              broadcastHistory={broadcastHistory}
            />
          )}
        </div>
      )}

      {/* LEVEL 2: DEDICATED INDIVIDUAL APP DASHBOARD */}
      {viewLevel === 'app' && detail && (
        <div className="space-y-5">
          {/* Clean Top Breadcrumb + App Switcher + Primary Actions */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setViewLevel('server')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                All Apps
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base font-semibold text-slate-100 truncate">
                    {detail.app.appName}
                  </h2>
                  <span className="font-mono text-xs text-sky-400">
                    v{detail.app.currentVersionName} (#{detail.app.currentVersionCode})
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-400 truncate">
                  {detail.app.packageName} · Min Supported v{detail.app.minSupportedVersionCode || 1}
                </div>
              </div>
              {apps.length > 1 && (
                <select
                  aria-label="Switch app dashboard"
                  value={selectedAppId}
                  onChange={(e) => setSelectedAppId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-sky-500"
                >
                  {apps.map((a) => (
                    <option key={a.appId} value={a.appId}>
                      {a.appName} (v{a.currentVersionName})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
              {onLoadManagedAppToStudio && (
                <>
                  <button
                    type="button"
                    onClick={() => onLoadManagedAppToStudio(detail, 'builder')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-sky-400" />
                    Builder
                  </button>
                  <button
                    type="button"
                    onClick={() => onLoadManagedAppToStudio(detail, 'virtual')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                    Virtual Phone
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/50 text-sky-300 hover:bg-sky-500/10 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  APK
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleTestCheckin()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0EA5E9] text-[#04101E] font-semibold hover:bg-[#38BDF8] cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Test Check-In
              </button>
            </div>
          </div>

          {/* Single App-Scoped 4-KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3.5 space-y-1">
              <div className="text-xs text-slate-400">Downloads &amp; Devices</div>
              <div className="text-xl font-display font-bold font-mono tabular-nums text-slate-100">
                {detail.analytics.totalDownloads} DL · {detail.analytics.uniqueDevices}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-400">
                {detail.analytics.active24h} active last 24h
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3.5 space-y-1">
              <div className="text-xs text-slate-400">Rollout &amp; Old Models</div>
              <div className="text-xl font-display font-bold font-mono tabular-nums text-sky-400">
                {detail.analytics.onLatestCount} latest · {detail.analytics.outdatedVersionCount} old
              </div>
              <div className="text-[11px] font-mono tabular-nums text-amber-300">
                {detail.analytics.legacyModelCount} legacy hardware · {detail.analytics.adoptionPercent}% adopted
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3.5 space-y-1">
              <div className="text-xs text-slate-400">Feature Self-Verification</div>
              <div className="text-xl font-display font-bold font-mono tabular-nums text-emerald-400">
                {detail.analytics.verifiedCount} ok ·{' '}
                <span className={detail.analytics.failedCount > 0 ? 'text-red-400' : 'text-slate-400'}>
                  {detail.analytics.failedCount} fail
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-400">
                {detail.analytics.failureReports.length} recorded failure events
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3.5 space-y-1">
              <div className="text-xs text-slate-400">Top Location &amp; Model</div>
              <div className="text-sm font-display font-semibold text-slate-100 truncate pt-0.5">
                {[
                  detail.analytics.areas?.[0]?.name,
                  detail.analytics.districts?.[0]?.name,
                  detail.analytics.locations?.[0]?.name,
                ]
                  .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
                  .join(' · ') || 'No Geo Yet'}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {detail.analytics.models?.[0]?.name || 'No device hardware yet'}
              </div>
            </div>
          </div>

          {/* Dedicated App Sub-Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-xl">
              {(
                [
                  ['analytics', 'Devices, Geo & Verify', BarChart3],
                  ['editor', 'Code & Fix Update', Code],
                  ['releases', `Releases & Purge (${detail.releases.length})`, History],
                  ['logs', 'Push & Event Logs', Terminal],
                  ['settings', 'Settings & Permissions', SlidersHorizontal],
                ] as const
              ).map(([id, label, SubIcon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAppTab(id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    appTab === id
                      ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                  }`}
                >
                  <SubIcon className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
            {loadingDetail && (
              <span className="text-xs text-slate-400 font-mono">Refreshing app metrics…</span>
            )}
          </div>

          {/* TAB 1: DEVICES, EXACT GEO, VERIFICATION & FAILURE STAGES */}
          {appTab === 'analytics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <BreakdownCard
                  title="Countries"
                  rows={detail.analytics.locations}
                  emptyLabel="No country telemetry yet."
                />
                <BreakdownCard
                  title="Districts & Cities"
                  rows={detail.analytics.districts || []}
                  emptyLabel="District telemetry appears on device check-in."
                />
                <BreakdownCard
                  title="Areas & Localities"
                  rows={detail.analytics.areas || []}
                  emptyLabel="Area / GPS locality appears when device checks in."
                />
                <BreakdownCard
                  title="Phone Models"
                  rows={detail.analytics.models || []}
                  emptyLabel="No phone models recorded yet."
                />
                <BreakdownCard
                  title="Device Brands"
                  rows={detail.analytics.brands}
                  emptyLabel="No brands recorded yet."
                />
                <BreakdownCard
                  title="OS & App Versions"
                  rows={[...detail.analytics.osVersions, ...detail.analytics.appVersions]}
                  emptyLabel="No OS or version telemetry yet."
                />
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Update Verification &amp; Failure Stage Diagnostics (
                      {detail.analytics.failureReports.length})
                    </h3>
                  </div>
                  <span className="text-xs text-slate-400">
                    Pinpoints failed fetch, SHA-256, cache purge, DOM mount, or feature check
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
                            <span className="font-mono text-[11px] text-red-300">
                              [{formatFailureStage(rep.stage)}]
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

              <div className="bg-[#0F1623] border border-slate-700/75 rounded-xl overflow-hidden shadow-lg shadow-black/25">
                <div className="px-5 py-3.5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Active Devices Registry ({filteredDevices.length}/{detail.analytics.devices.length})
                    </h3>
                    <span className="text-xs text-slate-400">
                      Hardware, Country · District · Area, GPS, Downloaded &amp; Days Active
                    </span>
                  </div>
                  {detail.analytics.devices.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={deviceSearch}
                          onChange={(e) => setDeviceSearch(e.target.value)}
                          placeholder="Model, district, country…"
                          className="pl-7 pr-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 w-44"
                        />
                      </div>
                      <div className="flex items-center gap-1 p-0.5 bg-[#070B12] border border-slate-800 rounded-lg">
                        {(
                          [
                            ['all', 'All'],
                            ['verified', 'Verified'],
                            ['failed', 'Failed'],
                            ['pending', 'Pending'],
                          ] as const
                        ).map(([fid, flabel]) => (
                          <button
                            key={fid}
                            type="button"
                            onClick={() => setDeviceVerifyFilter(fid)}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                              deviceVerifyFilter === fid
                                ? 'bg-[#22D3EE] text-[#04101E] font-semibold'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {flabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                {detail.analytics.devices.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Smartphone className="w-7 h-7 text-slate-500 mx-auto" />
                    <p className="text-xs text-slate-400">
                      Device models, District/Area/GPS, download date, days active, and update
                      verification appear automatically when users open this APK.
                    </p>
                  </div>
                ) : filteredDevices.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No devices match the active search or verification filter.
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
                        {filteredDevices.map((d) => (
                          <tr key={d.deviceId} className="hover:bg-slate-800/30">
                            <td className="px-5 py-3 align-top space-y-0.5">
                              <div className="font-medium text-slate-100">
                                {d.deviceModel}
                                {d.isLegacyModel ? (
                                  <span className="ml-2 font-mono text-[10px] text-amber-300">
                                    [Old Model]
                                  </span>
                                ) : null}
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

          {/* TAB 2: CODE EDITOR & DESTRUCTIVE FIX UPDATE */}
          {appTab === 'editor' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-100">
                        Source Code &amp; Fix Update Publisher
                      </h3>
                      <p className="text-xs text-slate-400">
                        Replace app code cleanly; Fix Updates shred previous versions on both devices and server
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
                        Preview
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
                      rows={15}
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
                            setPurgePreviousCodeDraft(true);
                          }}
                          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                            updateKindDraft === 'fix_update'
                              ? 'bg-amber-400 border-amber-400 text-[#04101E]'
                              : 'bg-[#0B111E] border-slate-800 text-slate-300'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Fix Update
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
                    <div className="p-3.5 rounded-lg bg-[#0B111E] border border-amber-500/40 space-y-2.5">
                      <div className="text-xs font-medium text-amber-300">
                        Destructive Play-Store Replacement Policy
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Wipes all device Service Workers, Cache API, app storage &amp; old JS bundles cleanly so removed code never executes or stays extractable.
                      </p>
                      <div className="flex flex-wrap gap-4 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={purgePreviousCodeDraft}
                            onChange={(e) => setPurgePreviousCodeDraft(e.target.checked)}
                            className="rounded border-slate-700 bg-[#111827] text-amber-400"
                          />
                          <span>Shred &amp; delete old release files on server</span>
                        </label>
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
                          <span>Prompt APK reinstall</span>
                        </label>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 pt-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={purgePreviousCodeDraft}
                          onChange={(e) => setPurgePreviousCodeDraft(e.target.checked)}
                          className="rounded border-slate-700 bg-[#0B111E] text-sky-400"
                        />
                        <span>Also shred old release code on server</span>
                      </label>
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
                      placeholder="Removed deprecated module and updated UI..."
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
                      {rebuildingApk ? 'Compiling APK…' : 'Rebuild Hosted APK'}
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
                        ? 'Pushing Update…'
                        : updateKindDraft === 'fix_update'
                          ? 'Push Fix Update & Wipe Old Code'
                          : 'Save & Push Live Update'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Mobile Phone Preview */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-slate-100">
                        Live Phone Preview
                      </h3>
                      <p className="text-xs text-slate-400">
                        Test edits or export web / GitHub ZIP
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

                  <div className="mx-auto w-full max-w-[350px] rounded-[34px] bg-[#070B14] border-2 border-slate-700/80 p-2.5 shadow-2xl">
                    <div className="flex items-center justify-between px-4 py-1.5 text-[11px] font-mono text-slate-300 bg-[#0B111E] rounded-t-[24px] border-b border-slate-800">
                      <span>12:30</span>
                      <div className="w-3 h-3 rounded-full bg-[#02050B] border border-slate-700" />
                      <span>v{detail.app.currentVersionName}</span>
                    </div>
                    <div className="relative h-[500px] bg-white overflow-hidden rounded-b-[24px]">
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
                              updateKindDraft === 'fix_update' ? 'border-amber-500/60' : 'border-slate-700'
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
                                ? `${detail.app.appName} requires full replacement. Old version code & cache will be deleted.`
                                : `${detail.app.appName} has a new verified release ready.`}
                            </p>
                            <div className="p-2.5 rounded-lg bg-[#0B111E] border border-slate-800 text-xs text-slate-200">
                              {releaseNotesDraft || detail.app.releaseNotes}
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setSimulateUpdateSheet(false)}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] cursor-pointer"
                              >
                                <ArrowUpCircle className="w-3.5 h-3.5" />
                                {updateKindDraft === 'fix_update' ? 'Replace & Update Now' : 'Update Now'}
                              </button>
                              {updateKindDraft !== 'fix_update' && updateModeDraft !== 'force' && (
                                <button
                                  type="button"
                                  onClick={() => setSimulateUpdateSheet(false)}
                                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
                                >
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

          {/* TAB 3: RELEASES, SHRED LEGACY CODE & ROLLBACK */}
          {appTab === 'releases' && (
            <div className="space-y-5">
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs text-slate-400">Public OTA Delivery Endpoint</div>
                  <div className="font-mono text-xs text-slate-200 truncate">
                    {window.location.origin}/api/ota/bundle/{detail.app.appId}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={purgingLegacy}
                    onClick={() => void handlePurgeLegacyReleases()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-500/50 text-amber-300 hover:bg-amber-500/10 disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {purgingLegacy ? 'Shredding…' : 'Purge All Old Releases'}
                  </button>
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
                    Copy URL
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteApp()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-900/60 text-red-300 hover:bg-red-950/40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete App
                  </button>
                </div>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    Release Versions ({detail.releases.length})
                  </h3>
                  <span className="text-xs text-slate-400">
                    Purged versions are shredded on disk and return 410 Gone to old clients
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="px-5 py-3 font-medium">Version</th>
                        <th className="px-5 py-3 font-medium">Notes</th>
                        <th className="px-5 py-3 font-medium">Mode &amp; Digest</th>
                        <th className="px-5 py-3 font-medium text-right">Size</th>
                        <th className="px-5 py-3 font-medium text-right">Published</th>
                        <th className="px-5 py-3 font-medium text-right">Actions</th>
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
                            {rel.updateKind === 'fix_update' ? 'Fix Update' : rel.updateMode}
                            {rel.bundleSha256 ? ` · ${rel.bundleSha256.slice(0, 8)}` : ''}
                          </td>
                          <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-300">
                            {formatBytes(rel.codeSizeBytes)}
                          </td>
                          <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-400">
                            {rel.createdAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="px-5 py-2 text-right">
                            {rel.purged ? (
                              <span className="font-mono text-[11px] text-amber-400">
                                Purged / Shredded
                              </span>
                            ) : (
                              <div className="inline-flex items-center gap-3">
                                <button
                                  type="button"
                                  disabled={loadingReleaseSource === rel.releaseId}
                                  onClick={() => void handleViewReleaseSource(rel.releaseId)}
                                  className="inline-flex items-center gap-1 text-slate-200 hover:text-sky-300 cursor-pointer disabled:opacity-50"
                                >
                                  <Code className="w-3 h-3" />
                                  {loadingReleaseSource === rel.releaseId ? 'Loading…' : 'View'}
                                </button>
                                {idx === 0 ? (
                                  <span className="text-slate-500 font-mono">Active</span>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleRollback(rel.releaseId, rel.versionName)}
                                      className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 cursor-pointer"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handlePurgeLegacyReleases(rel.releaseId)}
                                      className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      Shred
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: PUSH NOTIFICATIONS & EVENT STREAM */}
          {appTab === 'logs' && (
            <div className="space-y-6">
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-sky-400" />
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Remote Push Notification Broadcast
                    </h3>
                  </div>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {(detail.analytics.notifications || []).length} sent
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    maxLength={80}
                    value={pushTitle}
                    onChange={(e) => setPushTitle(e.target.value)}
                    placeholder="Notification Title"
                    className="px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
                  />
                  <input
                    type="url"
                    maxLength={240}
                    value={pushActionUrl}
                    onChange={(e) => setPushActionUrl(e.target.value)}
                    placeholder="Optional Action URL (https://...)"
                    className="px-3 py-2 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPushPriority('normal')}
                      className={`px-2.5 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                        pushPriority === 'normal'
                          ? 'bg-[#22D3EE] border-[#22D3EE] text-[#04101E] font-semibold'
                          : 'bg-[#070B12] border-slate-800 text-slate-300'
                      }`}
                    >
                      Normal
                    </button>
                    <button
                      type="button"
                      onClick={() => setPushPriority('urgent')}
                      className={`px-2.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                        pushPriority === 'urgent'
                          ? 'bg-amber-400 border-amber-400 text-[#04101E]'
                          : 'bg-[#070B12] border-slate-800 text-slate-300'
                      }`}
                    >
                      Urgent
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  maxLength={260}
                  value={pushBody}
                  onChange={(e) => setPushBody(e.target.value)}
                  placeholder="Write push alert message..."
                  className="w-full p-3 text-xs bg-[#070B12] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={sendingPush || !pushTitle.trim() || !pushBody.trim()}
                    onClick={() => void handleSendPushNotification()}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${
                      pushPriority === 'urgent'
                        ? 'bg-amber-400 text-[#04101E] hover:bg-amber-300'
                        : 'bg-[#22D3EE] text-[#04101E] hover:bg-cyan-300'
                    }`}
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingPush ? 'Sending…' : 'Send Push Notification'}
                  </button>
                </div>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-sky-400" />
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Device Event Stream
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B111E] border border-slate-800 rounded-lg">
                    {(
                      [
                        ['all', 'All'],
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
                    No events recorded under this filter yet.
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
            </div>
          )}

          {/* TAB 5: SETTINGS, PERMISSIONS & PER-APP TECH MODULES */}
          {appTab === 'settings' && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-100">
                    App Policy, Permissions &amp; Security Modules
                  </h3>
                  <p className="text-xs text-slate-400">
                    Runtime permissions prompt only when invoked; selected modules embed into next release
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveServerSettings()}
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingSettings ? 'Saving…' : 'Save Settings'}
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
                  <label className="block text-xs text-slate-400 mb-1">Default OTA Rollout Mode</label>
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
                <label className="block text-xs text-slate-400 mb-1">Release Notes</label>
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
                  Just-in-Time Android Permissions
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

              {techModules.length > 0 && (
                <div>
                  <label className="block text-xs text-slate-400 mb-2">
                    Security &amp; Runtime Tech Modules Embedded Into This App
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {techModules.map((mod) => {
                      const active = appTechModulesDraft.includes(mod.id);
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          onClick={() =>
                            setAppTechModulesDraft((prev) =>
                              prev.includes(mod.id)
                                ? prev.filter((id) => id !== mod.id)
                                : [...prev, mod.id]
                            )
                          }
                          className={`p-3 rounded-lg border text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                            active
                              ? 'border-sky-500/80 bg-sky-500/10 text-slate-100'
                              : 'border-slate-800 bg-[#0B111E] text-slate-400 hover:border-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate">{mod.name}</div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {mod.category} · v{mod.version}
                            </div>
                          </div>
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
              )}
            </div>
          )}

          {/* Release Code Snapshot Modal */}
          {viewingRelease && (
            <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="w-full max-w-4xl bg-[#111827] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
                <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Release Snapshot · v{viewingRelease.release.versionName} (#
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
                  <span className="text-xs text-slate-400">{viewingRelease.release.releaseNotes}</span>
                  <div className="flex items-center gap-2">
                    {!viewingRelease.isZip && (
                      <button
                        type="button"
                        onClick={() => {
                          setCodeDraft(viewingRelease.codeText);
                          setPreviewHtml(viewingRelease.codeText);
                          setPendingZipUpload(null);
                          setViewingRelease(null);
                          setAppTab('editor');
                          setStatusMsg(
                            `Loaded v${viewingRelease.release.versionName} code into editor.`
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
                      Restore Version
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
