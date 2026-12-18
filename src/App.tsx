import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Camera,
  Check,
  CheckCheck,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Globe,
  Hammer,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Link2,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Megaphone,
  Mic,
  Monitor,
  PictureInPicture2,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  Share2,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { onAuthStateChanged, User } from 'firebase/auth';
import vexoBrandLogo from './assets/images/vexo_brand_logo_1796826151853.jpg';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HostAuthGate } from './components/console/ConsoleShared';
import { LivePublishPanel } from './components/LivePublishPanel';
import { PhonePreviewSimulator } from './components/PhonePreviewSimulator';
import { WorkspaceHeader } from './components/WorkspaceHeader';
import { auth, HOST_EMAIL, testConnection } from './lib/firebase';
import {
  downloadVerifiedApk,
  sanitizeApkFilename,
  saveVerifiedApkBuffer,
  shareApkViaNativeSheet,
} from './lib/apkDownload';
import {
  analyzeFilesLocally,
  applyPendingStudioLiveUpdate,
  buildWebsiteWrapperHtml,
  compileApkDirectViaWorker,
  generateLocalFallbackIconBase64,
  getConfiguredStudioOrigin,
  getMobileAppRuntime,
  getPendingStudioOtaInfo,
  isMobileStandaloneApp,
  setConfiguredStudioOrigin,
  StudioPendingOtaInfo,
  triggerStudioLiveUpdateCheck,
} from './lib/mobileStandaloneBridge';
import {
  bootstrapMobileHostSession,
  clearHostSession,
  createHostPairingCodeFromBrowser,
  getActiveHostEmail,
  getHostAuthHeaders,
  isHostAuthenticated,
  OPEN_HOST_SIGNIN_EVENT,
  redeemHostPairingCodeInMobile,
  revokeAllPrivateApkHostSessions,
  signInHostWithGoogleSmart,
  subscribeHostSession,
} from './lib/hostAuth';

const ApkInspectorPanel = lazy(() =>
  import('./components/ApkInspectorPanel').then((m) => ({ default: m.ApkInspectorPanel }))
);
const AppConsolePanel = lazy(() =>
  import('./components/AppConsolePanel').then((m) => ({ default: m.AppConsolePanel }))
);
const CodeEditorWorkspace = lazy(() =>
  import('./components/CodeEditorWorkspace').then((m) => ({ default: m.CodeEditorWorkspace }))
);
const RecentBuildsPanel = lazy(() =>
  import('./components/RecentBuildsPanel').then((m) => ({ default: m.RecentBuildsPanel }))
);
const VirtualPhoneWorkspace = lazy(() =>
  import('./components/VirtualPhoneWorkspace').then((m) => ({ default: m.VirtualPhoneWorkspace }))
);
import {
  AdPresetSpec,
  AppCapabilitiesConfig,
  BrandAdCorner,
  BrandAdPosition,
  BrandAdPreset,
  BrandAdSettings,
  BrandAdStyle,
  CapabilityItem,
  CapabilityKey,
  LoadBuildResponse,
  LoadedProjectSource,
  ManagedAppDetail,
  OtaUpdateMode,
} from './types/studio';

type StudioTab = 'builder' | 'editor' | 'virtual' | 'console' | 'tools';
type ToolsSubTab = 'builds' | 'inspector' | 'publish' | 'telegram';
type BuilderSection = 'source' | 'identity' | 'permissions' | 'ad' | 'build' | 'all';
type SourceInputMode = 'file' | 'website';

interface BotRuntimeInfo {
  configured: boolean;
  active: boolean;
  mode: string;
  botUsername: string | null;
  lastActivatedAt?: string | null;
}

const DRAFT_STORAGE_KEY = 'vexo_studio_draft_v1';

const DEFAULT_CAPABILITIES: AppCapabilitiesConfig = {
  mic: false,
  camera: false,
  files: true,
  screen: false,
  floating: false,
  background: false,
  location: false,
  notifications: false,
};

const DEFAULT_CAPABILITY_ITEMS: CapabilityItem[] = [
  { key: 'mic', icon: 'Mic', label: 'Microphone Access', shortLabel: 'Microphone' },
  { key: 'camera', icon: 'Cam', label: 'Camera Capture', shortLabel: 'Camera' },
  { key: 'files', icon: 'Files', label: 'File Upload & Storage', shortLabel: 'Files' },
  { key: 'screen', icon: 'Screen', label: 'Screen Capture', shortLabel: 'Screen Share' },
  { key: 'floating', icon: 'PiP', label: 'Floating / Overlay Window', shortLabel: 'Floating' },
  { key: 'background', icon: 'BG', label: 'Background Audio & Keep-Alive', shortLabel: 'Background' },
  { key: 'location', icon: 'GPS', label: 'Location Services', shortLabel: 'Location' },
  { key: 'notifications', icon: 'Push', label: 'Notifications', shortLabel: 'Notifications' },
];

const FALLBACK_PRESETS: AdPresetSpec[] = [
  {
    id: 'obsidian_pill',
    num: 1,
    name: 'Obsidian Slate',
    shortTag: 'Dark',
    bgCss: 'rgba(13, 19, 34, 0.94)',
    bgSvg: 'rgba(13, 19, 34, 0.95)',
    borderCss: 'rgba(148, 163, 184, 0.35)',
    borderSvg: '#475569',
    textColor: '#F8FAFC',
    accent1: '#0EA5E9',
    accent2: '#2563EB',
    closeBgCss: 'rgba(255,255,255,0.12)',
    closeColor: '#CBD5E1',
  },
  {
    id: 'neon_cyan',
    num: 2,
    name: 'Neon Cyan',
    shortTag: 'Cyan',
    bgCss: 'rgba(6, 28, 43, 0.94)',
    bgSvg: 'rgba(6, 28, 43, 0.95)',
    borderCss: 'rgba(34, 211, 238, 0.45)',
    borderSvg: '#22D3EE',
    textColor: '#ECFEFF',
    accent1: '#06B6D4',
    accent2: '#0284C7',
    closeBgCss: 'rgba(34,211,238,0.18)',
    closeColor: '#A5F3FC',
  },
  {
    id: 'gold_ribbon',
    num: 3,
    name: 'Amber Gold',
    shortTag: 'Gold',
    bgCss: 'rgba(36, 24, 6, 0.95)',
    bgSvg: 'rgba(36, 24, 6, 0.96)',
    borderCss: 'rgba(245, 158, 11, 0.48)',
    borderSvg: '#F59E0B',
    textColor: '#FEF3C7',
    accent1: '#F59E0B',
    accent2: '#D97706',
    closeBgCss: 'rgba(245,158,11,0.2)',
    closeColor: '#FDE68A',
  },
  {
    id: 'emerald_mint',
    num: 4,
    name: 'Emerald Mint',
    shortTag: 'Mint',
    bgCss: 'rgba(6, 33, 24, 0.94)',
    bgSvg: 'rgba(6, 33, 24, 0.95)',
    borderCss: 'rgba(16, 185, 129, 0.45)',
    borderSvg: '#10B981',
    textColor: '#ECFDF5',
    accent1: '#10B981',
    accent2: '#059669',
    closeBgCss: 'rgba(16,185,129,0.2)',
    closeColor: '#A7F3D0',
  },
  {
    id: 'violet_chip',
    num: 5,
    name: 'Violet Pulse',
    shortTag: 'Violet',
    bgCss: 'rgba(28, 16, 46, 0.94)',
    bgSvg: 'rgba(28, 16, 46, 0.95)',
    borderCss: 'rgba(167, 139, 250, 0.45)',
    borderSvg: '#A78BFA',
    textColor: '#F5F3FF',
    accent1: '#8B5CF6',
    accent2: '#6D28D9',
    closeBgCss: 'rgba(167,139,250,0.2)',
    closeColor: '#DDD6FE',
  },
  {
    id: 'frosted_light',
    num: 6,
    name: 'Frosted Light',
    shortTag: 'Light',
    bgCss: 'rgba(248, 250, 252, 0.96)',
    bgSvg: 'rgba(248, 250, 252, 0.96)',
    borderCss: 'rgba(148, 163, 184, 0.55)',
    borderSvg: '#CBD5E1',
    textColor: '#0F172A',
    accent1: '#0284C7',
    accent2: '#0EA5E9',
    closeBgCss: 'rgba(15,23,42,0.1)',
    closeColor: '#334155',
  },
];

const DEFAULT_AD_SETTINGS: BrandAdSettings = {
  enabled: true,
  url: 'https://vexo-hab.lovable.app/',
  label: 'Vexo',
  style: 'mini_logo',
  preset: 'obsidian_pill',
  position: 'bottom-right',
  corner: 'pill',
  logoText: 'V',
  logoDataUrl: '',
};

const SAMPLE_HTML_APP = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#0EA5E9" />
  <title>Pulse Note Pro</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
    body { background: #0B111E; color: #F1F5F9; min-height: 100vh; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .hdr { display: flex; align-items: center; justify-content: space-between; padding-bottom: 12px; border-bottom: 1px solid #1E293B; }
    .hdr h1 { font-size: 18px; font-weight: 700; color: #38BDF8; }
    .hdr span { font-size: 11px; color: #94A3B8; }
    .card { background: #111827; border: 1px solid #1E293B; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
    .row { display: flex; gap: 8px; }
    input { flex: 1; background: #0B111E; border: 1px solid #334155; color: #F8FAFC; border-radius: 8px; padding: 9px 10px; font-size: 13px; }
    button { background: #0EA5E9; color: #04101E; border: 0; border-radius: 8px; padding: 9px 14px; font-weight: 700; font-size: 13px; cursor: pointer; }
    button.sec { background: #1E293B; color: #E2E8F0; }
    ul { list-style: none; display: flex; flex-direction: column; gap: 8px; }
    li { display: flex; align-items: center; justify-content: space-between; background: #0B111E; border: 1px solid #1E293B; border-radius: 8px; padding: 9px 10px; font-size: 13px; }
    li.done span { text-decoration: line-through; color: #64748B; }
    .tools { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .status { font-size: 11px; color: #94A3B8; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>Pulse Note Pro</h1>
      <span>Offline Android Utility Demo</span>
    </div>
    <span id="countLabel">2 tasks</span>
  </div>

  <div class="card">
    <div class="row">
      <input id="taskInput" type="text" placeholder="Add a quick note or task..." />
      <button id="addBtn" type="button">Add</button>
    </div>
    <ul id="taskList"></ul>
  </div>

  <div class="card">
    <div class="tools">
      <button id="micBtn" class="sec" type="button">Test Microphone</button>
      <button id="fileBtn" class="sec" type="button">Attach File</button>
    </div>
    <input id="filePick" type="file" style="display:none" />
    <div id="toolStatus" class="status">Ready · Try adding tasks or dragging the ad badge.</div>
  </div>

  <script>
    var tasks = [
      { id: 1, text: 'Verify offline APK bundle', done: false },
      { id: 2, text: 'Test draggable floating brand icon', done: true }
    ];
    var listEl = document.getElementById('taskList');
    var inputEl = document.getElementById('taskInput');
    var countEl = document.getElementById('countLabel');
    var statusEl = document.getElementById('toolStatus');

    function render() {
      listEl.innerHTML = '';
      tasks.forEach(function (t) {
        var li = document.createElement('li');
        if (t.done) li.className = 'done';
        var span = document.createElement('span');
        span.textContent = t.text;
        span.style.cursor = 'pointer';
        span.onclick = function () { t.done = !t.done; render(); };
        var del = document.createElement('button');
        del.className = 'sec';
        del.textContent = '×';
        del.style.padding = '2px 8px';
        del.onclick = function () { tasks = tasks.filter(function (x) { return x.id !== t.id; }); render(); };
        li.appendChild(span);
        li.appendChild(del);
        listEl.appendChild(li);
      });
      countEl.textContent = tasks.length + (tasks.length === 1 ? ' task' : ' tasks');
    }

    document.getElementById('addBtn').onclick = function () {
      var val = (inputEl.value || '').trim();
      if (!val) return;
      tasks.unshift({ id: Date.now(), text: val, done: false });
      inputEl.value = '';
      render();
    };
    inputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('addBtn').click();
    });
    document.getElementById('micBtn').onclick = function () {
      statusEl.textContent = 'Microphone request active inside native Android WebView.';
    };
    document.getElementById('fileBtn').onclick = function () {
      document.getElementById('filePick').click();
    };
    document.getElementById('filePick').onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) statusEl.textContent = 'Selected file: ' + f.name;
    };
    render();
  </script>
</body>
</html>`;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('builder');
  const [toolsSubTab, setToolsSubTab] = useState<ToolsSubTab>('builds');
  const [builderSection, setBuilderSection] = useState<BuilderSection>('all');
  const [fullscreenTrigger, setFullscreenTrigger] = useState(0);
  const [sourceMode, setSourceMode] = useState<SourceInputMode>('file');

  const [adPresets, setAdPresets] = useState<AdPresetSpec[]>(FALLBACK_PRESETS);
  const [capabilityItems, setCapabilityItems] = useState<CapabilityItem[]>(DEFAULT_CAPABILITY_ITEMS);
  const [telegramBotUsername, setTelegramBotUsername] = useState<string>('apk_creator20_bot');
  const [botRuntime, setBotRuntime] = useState<BotRuntimeInfo | null>(null);

  const [project, setProject] = useState<LoadedProjectSource | null>(null);
  const [detectedCapabilities, setDetectedCapabilities] = useState<AppCapabilitiesConfig | null>(null);
  const [websiteUrlInput, setWebsiteUrlInput] = useState('');
  const [analyzingSource, setAnalyzingSource] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const [appName, setAppName] = useState('My Android App');
  const [logoCustomText, setLogoCustomText] = useState('');
  const [iconBase64, setIconBase64] = useState('');
  const [iconFilename, setIconFilename] = useState('icon.png');
  const [generatingLogo, setGeneratingLogo] = useState(false);

  const [capabilities, setCapabilities] = useState<AppCapabilitiesConfig>(DEFAULT_CAPABILITIES);
  const [adSettings, setAdSettings] = useState<BrandAdSettings>(DEFAULT_AD_SETTINGS);
  const [uploadingAdLogo, setUploadingAdLogo] = useState(false);

  const [homeRenderBase64, setHomeRenderBase64] = useState<string | null>(null);
  const [insideRenderBase64, setInsideRenderBase64] = useState<string | null>(null);
  const [renderingCards, setRenderingCards] = useState(false);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [otaEnabled, setOtaEnabled] = useState(true);
  const [otaUpdateMode, setOtaUpdateMode] = useState<OtaUpdateMode>('prompt');
  const [lastBuiltOtaAppId, setLastBuiltOtaAppId] = useState<string | null>(null);

  const [buildingApk, setBuildingApk] = useState(false);
  const [builtApkResult, setBuiltApkResult] = useState<{
    downloadUrl: string;
    blobUrl?: string;
    filename: string;
    sizeBytes: number;
    packageName: string;
    otaAppId?: string | null;
  } | null>(null);

  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [publishingPreview, setPublishingPreview] = useState(false);
  const [publishedPreviewResult, setPublishedPreviewResult] = useState<{
    url: string;
    appName: string;
    previewId: string;
  } | null>(null);
  const [copiedPreviewUrl, setCopiedPreviewUrl] = useState(false);

  const sourceFileInputRef = useRef<HTMLInputElement>(null);
  const appIconInputRef = useRef<HTMLInputElement>(null);
  const adLogoInputRef = useRef<HTMLInputElement>(null);
  const lastUploadedFilesRef = useRef<File[] | null>(null);
  const draftLoadedRef = useRef(false);

  const isStandaloneMobile = isMobileStandaloneApp();
  const [brandLogoFailed, setBrandLogoFailed] = useState(false);
  const [selfStudioUrl, setSelfStudioUrl] = useState(() => getConfiguredStudioOrigin());
  const [buildingSelfApk, setBuildingSelfApk] = useState(false);
  const [pendingStudioOtaVersion, setPendingStudioOtaVersion] = useState<string | null>(
    () => getMobileAppRuntime()?.pendingUpdateVersion || null
  );
  const [pendingStudioOtaInfo, setPendingStudioOtaInfo] = useState<StudioPendingOtaInfo | null>(
    () => getPendingStudioOtaInfo()
  );
  const [checkingStudioOta, setCheckingStudioOta] = useState(false);
  const [mobileServerSyncState, setMobileServerSyncState] = useState<
    'idle' | 'connected' | 'cookie_gate' | 'offline'
  >('idle');

  const [, setHostSessionTick] = useState(0);
  useEffect(() => subscribeHostSession(() => setHostSessionTick((n) => n + 1)), []);
  const isHost = isHostAuthenticated(firebaseUser);
  const activeHostEmail = getActiveHostEmail(firebaseUser);

  const [includePrivateAdminInApk, setIncludePrivateAdminInApk] = useState(true);
  const [showHostAuthModal, setShowHostAuthModal] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('pair') === 'mobile';
  });
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [browserPairingCode, setBrowserPairingCode] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingModalError, setPairingModalError] = useState<string | null>(null);
  const [copiedPairingCode, setCopiedPairingCode] = useState(false);

  const activateTelegramBot = useCallback(async (quiet = true) => {
    try {
      const authHdrs = await getHostAuthHeaders();
      if (!authHdrs.Authorization) return;
      const resp = await fetch('/api/telegram/activate', {
        method: 'POST',
        credentials: 'include',
        headers: authHdrs,
        cache: 'no-store',
      });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || resp.status === 401) {
        const maybeJson = ct.includes('application/json')
          ? ((await resp.json().catch(() => ({}))) as { cookieGate?: boolean })
          : { cookieGate: true };
        if (maybeJson.cookieGate || ct.includes('text/html')) {
          setMobileServerSyncState('cookie_gate');
          if (!quiet) {
            setStatusNotice(
              'Server URL requires browser sign-in or a public Cloud Run URL for remote bot sync. You can still build HTML/ZIP/Website APKs directly or open @' +
                telegramBotUsername +
                ' in Telegram.'
            );
          }
          return;
        }
      }
      if (resp.ok && ct.includes('application/json')) {
        const bData = (await resp.json()) as BotRuntimeInfo;
        setBotRuntime(bData);
        setMobileServerSyncState('connected');
        if (!quiet) {
          setStatusNotice(
            bData.active
              ? `Telegram Bot @${bData.botUsername || telegramBotUsername} is active (${bData.mode}).`
              : `Telegram Bot checked (${bData.mode}).`
          );
        }
      }
    } catch {
      if (isStandaloneMobile) {
        setMobileServerSyncState('offline');
      }
    }
  }, [isStandaloneMobile, telegramBotUsername]);

  useEffect(() => {
    void testConnection();
    void bootstrapMobileHostSession();
    let unsub: (() => void) | null = null;
    if (auth) {
      unsub = onAuthStateChanged(auth, (nextUser) => {
        setFirebaseUser(nextUser);
        setAuthReady(true);
      });
    } else {
      setAuthReady(true);
    }
    const onOtaReady = (ev: Event) => {
      const detail = (ev as CustomEvent<StudioPendingOtaInfo>).detail;
      if (detail?.version) {
        setPendingStudioOtaVersion(detail.version);
        setPendingStudioOtaInfo(detail);
      }
    };
    const onOpenHostSignIn = () => {
      setPairingModalError(null);
      setShowHostAuthModal(true);
    };
    window.addEventListener('vexo-studio-ota-ready', onOtaReady as EventListener);
    window.addEventListener(OPEN_HOST_SIGNIN_EVENT, onOpenHostSignIn);
    return () => {
      if (unsub) unsub();
      window.removeEventListener('vexo-studio-ota-ready', onOtaReady as EventListener);
      window.removeEventListener(OPEN_HOST_SIGNIN_EVENT, onOpenHostSignIn);
    };
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          appName?: string;
          websiteUrlInput?: string;
          logoCustomText?: string;
          capabilities?: Partial<AppCapabilitiesConfig>;
          adSettings?: Partial<BrandAdSettings>;
        };
        if (parsed.appName) setAppName(parsed.appName);
        if (parsed.websiteUrlInput) setWebsiteUrlInput(parsed.websiteUrlInput);
        if (parsed.logoCustomText) setLogoCustomText(parsed.logoCustomText);
        if (parsed.capabilities) {
          setCapabilities((prev) => ({ ...prev, ...parsed.capabilities }));
        }
        if (parsed.adSettings) {
          setAdSettings((prev) => ({ ...prev, ...parsed.adSettings }));
        }
        draftLoadedRef.current = true;
      }
    } catch {
      // ignore corrupted draft
    }
  }, []);

  useEffect(() => {
    if (!isHost) return;
    let cancelled = false;
    void (async () => {
      try {
        const runtime = getMobileAppRuntime();
        if (runtime?.botUsername) {
          setTelegramBotUsername(runtime.botUsername);
        }
        const authHdrs = await getHostAuthHeaders();
        if (!authHdrs.Authorization || cancelled) return;
        const [cfgResp, botResp] = await Promise.all([
          fetch('/api/studio/config', { credentials: 'include', headers: authHdrs }),
          fetch('/api/telegram/activate', {
            method: 'POST',
            credentials: 'include',
            headers: authHdrs,
            cache: 'no-store',
          }),
        ]);
        if (cancelled) return;
        const cfgCt = (cfgResp.headers.get('content-type') || '').toLowerCase();
        if (cfgResp.ok && cfgCt.includes('application/json')) {
          const cfg = await cfgResp.json();
          if (Array.isArray(cfg.adPresets) && cfg.adPresets.length > 0) {
            setAdPresets(cfg.adPresets);
          }
          if (Array.isArray(cfg.capabilityItems) && cfg.capabilityItems.length > 0) {
            setCapabilityItems(cfg.capabilityItems);
          }
          if (cfg.telegramBotUsername) {
            setTelegramBotUsername(cfg.telegramBotUsername);
          }
          if (!draftLoadedRef.current && cfg.defaultBrandAd) {
            setAdSettings((prev) => ({ ...prev, ...cfg.defaultBrandAd }));
          }
        }
        const botCt = (botResp.headers.get('content-type') || '').toLowerCase();
        if (botResp.ok && botCt.includes('application/json')) {
          const bData = (await botResp.json()) as BotRuntimeInfo;
          setBotRuntime(bData);
          setMobileServerSyncState('connected');
        } else if (botCt.includes('text/html') || botResp.status === 401) {
          setMobileServerSyncState('cookie_gate');
        }
      } catch {
        if (isStandaloneMobile) {
          setMobileServerSyncState('offline');
        }
      }
    })();

    const onVisibility = () => {
      if (!document.hidden) {
        void activateTelegramBot(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    const keepAliveTimer = window.setInterval(() => {
      if (!document.hidden) {
        void activateTelegramBot(true);
      }
    }, 240_000);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(keepAliveTimer);
    };
  }, [isHost, isStandaloneMobile, activateTelegramBot]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            appName,
            websiteUrlInput,
            logoCustomText,
            capabilities,
            adSettings,
          })
        );
      } catch {
        // ignore quota errors
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [appName, websiteUrlInput, logoCustomText, capabilities, adSettings]);

  useEffect(() => {
    return () => {
      if (builtApkResult?.blobUrl && builtApkResult.blobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(builtApkResult.blobUrl);
      }
    };
  }, [builtApkResult]);

  const iconDataUrl = iconBase64 ? `data:image/png;base64,${iconBase64}` : '';

  const applyAnalyzeResponse = useCallback((data: Record<string, unknown>, fallbackBase64 = '') => {
    const entries = Array.isArray(data.previewEntries) ? data.previewEntries : undefined;
    const loaded: LoadedProjectSource = {
      kind: 'file',
      filename: String(data.filename || 'index.html'),
      base64: typeof data.combinedBase64 === 'string' ? data.combinedBase64 : fallbackBase64,
      uploadId: typeof data.uploadId === 'string' ? data.uploadId : undefined,
      sourceSizeBytes:
        typeof data.sourceSizeBytes === 'number' ? data.sourceSizeBytes : undefined,
      previewHtml: String(data.previewHtml || ''),
      previewEntries: entries,
      activeEntryIndex: 0,
      fileCount: Number(data.fileCount || 1),
      entryFiles: Array.isArray(data.entryFiles) ? (data.entryFiles as string[]) : [],
      summary: data.summary as LoadedProjectSource['summary'],
    };
    setProject(loaded);
    if (typeof data.suggestedAppName === 'string' && data.suggestedAppName) {
      setAppName(data.suggestedAppName);
    }
    if (data.capabilities && typeof data.capabilities === 'object') {
      const caps = data.capabilities as AppCapabilitiesConfig;
      setCapabilities(caps);
      setDetectedCapabilities(caps);
    }
    setHomeRenderBase64(null);
    setInsideRenderBase64(null);
    const appCountMsg =
      entries && entries.length > 1 ? ` · ${entries.length} apps/screens ready` : '';
    setStatusNotice(`Loaded ${loaded.filename} (${loaded.fileCount} files${appCountMsg}).`);
  }, []);

  const uploadBinaryAnalyze = useCallback(
    async (formData: FormData, fallbackBase64 = '') => {
      const authHdrs = await getHostAuthHeaders();
      return new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/studio/analyze');
        xhr.withCredentials = true;
        if (authHdrs.Authorization) {
          xhr.setRequestHeader('Authorization', authHdrs.Authorization);
        }
        xhr.responseType = 'json';

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
            setUploadProgress(pct);
          }
        };
        xhr.upload.onload = () => {
          setUploadProgress(100);
        };

        xhr.onload = () => {
          const payload =
            xhr.response && typeof xhr.response === 'object'
              ? (xhr.response as Record<string, unknown>)
              : (() => {
                  try {
                    return JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
                  } catch {
                    return {};
                  }
                })();
          if (xhr.status >= 200 && xhr.status < 300) {
            applyAnalyzeResponse(payload, fallbackBase64);
            resolve();
          } else {
            reject(
              new Error(
                typeof payload.error === 'string'
                  ? payload.error
                  : 'Could not inspect uploaded file.'
              )
            );
          }
        };

        xhr.onerror = () => reject(new Error('Network error while uploading project files.'));
        xhr.send(formData);
      });
    },
    [applyAnalyzeResponse]
  );

  const handleUploadProjectFiles = async (fileList: FileList | File[]) => {
    const picked = Array.from(fileList);
    if (picked.length === 0) return;

    lastUploadedFilesRef.current = picked;
    setErrorBanner(null);
    setStatusNotice(null);
    setAnalyzingSource(true);
    setUploadProgress(0);

    try {
      const formData = new FormData();
      for (const file of picked) {
        formData.append('files', file, file.name);
      }
      await uploadBinaryAnalyze(formData);
    } catch (err) {
      if (isStandaloneMobile) {
        try {
          const localProj = await analyzeFilesLocally(picked);
          setProject(localProj);
          if (localProj.suggestedAppName) {
            setAppName(localProj.suggestedAppName);
          }
          setStatusNotice(`Loaded ${localProj.filename} in mobile offline mode.`);
          return;
        } catch (localErr) {
          setErrorBanner(localErr instanceof Error ? localErr.message : 'Failed to load project file.');
          return;
        }
      }
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load project file.');
    } finally {
      setAnalyzingSource(false);
      setUploadProgress(null);
    }
  };

  const handleLoadSampleApp = async () => {
    setSourceMode('file');
    lastUploadedFilesRef.current = null;
    setErrorBanner(null);
    setStatusNotice(null);
    setAnalyzingSource(true);
    setUploadProgress(null);
    try {
      const formData = new FormData();
      formData.append(
        'files',
        new Blob([SAMPLE_HTML_APP], { type: 'text/html' }),
        'pulse-note-demo.html'
      );
      await uploadBinaryAnalyze(formData, utf8ToBase64(SAMPLE_HTML_APP));
    } catch (err) {
      if (isStandaloneMobile) {
        const sampleFile = new File([SAMPLE_HTML_APP], 'pulse-note-demo.html', {
          type: 'text/html',
        });
        const localProj = await analyzeFilesLocally([sampleFile]);
        setProject(localProj);
        setAppName(localProj.suggestedAppName || 'PulseNote Demo');
        setStatusNotice('Loaded Sample App locally in mobile mode.');
        return;
      }
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load sample app.');
    } finally {
      setAnalyzingSource(false);
      setUploadProgress(null);
    }
  };

  const handleProbeWebsite = async () => {
    const trimmed = websiteUrlInput.trim();
    if (!trimmed) {
      setErrorBanner('Enter a valid https:// website URL first.');
      return;
    }
    setErrorBanner(null);
    setStatusNotice(null);
    setAnalyzingSource(true);
    try {
      const authHdrs = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/probe-website', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHdrs },
        body: JSON.stringify({ url: trimmed, appName }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.cookieGate) {
        throw new Error(data.error || 'Could not inspect website URL.');
      }
      const loaded: LoadedProjectSource = {
        kind: 'website',
        filename: data.bundleFilename || 'website-app.html',
        base64: data.bundleBase64,
        websiteUrl: data.url,
        websiteMode: data.mode === 'redirect' ? 'redirect' : 'embed',
        renderInlineHtml: Boolean(data.renderInlineHtml),
        githubWarning:
          typeof data.githubWarning === 'string' && data.githubWarning
            ? data.githubWarning
            : undefined,
        previewHtml: data.previewHtml,
        fileCount: 1,
        entryFiles: [data.bundleFilename || 'website-app.html'],
        summary: data.summary,
      };
      setProject(loaded);
      if (data.siteTitle && appName === 'My Android App') {
        setAppName(String(data.siteTitle).slice(0, 40));
      }
      if (data.capabilities) {
        setCapabilities(data.capabilities);
        setDetectedCapabilities(data.capabilities);
      }
      setHomeRenderBase64(null);
      setInsideRenderBase64(null);
      setStatusNotice(
        data.renderInlineHtml
          ? `Fetched live GitHub preview from ${data.hostname}.`
          : `Connected ${data.hostname} (${data.mode === 'redirect' ? 'External Launch' : 'Live WebView'}).`
      );
    } catch (err) {
      if (isStandaloneMobile) {
        try {
          const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
          const parsed = new URL(normalizedUrl);
          const wrapper = buildWebsiteWrapperHtml(parsed.toString(), appName, adSettings);
          setProject({
            kind: 'website',
            filename: 'website-app.html',
            base64: utf8ToBase64(wrapper),
            websiteUrl: parsed.toString(),
            websiteMode: 'embed',
            previewHtml: wrapper,
            fileCount: 1,
            entryFiles: ['website-app.html'],
            summary: {
              title: parsed.hostname,
              description: parsed.toString(),
              headings: [],
              themeColor: '#0EA5E9',
              textExcerpt: parsed.toString(),
              fileCount: 1,
              detectedFeatures: ['Website Wrapper'],
              detectedPalette: ['#0EA5E9', '#0B111E'],
            },
          });
          setStatusNotice(`Connected ${parsed.hostname} in mobile standalone mode.`);
          return;
        } catch {
          // fall through to normal error
        }
      }
      setErrorBanner(err instanceof Error ? err.message : 'Unable to probe website URL.');
    } finally {
      setAnalyzingSource(false);
    }
  };

  const handleGenerateAiLogo = async () => {
    setErrorBanner(null);
    setStatusNotice(null);
    setGeneratingLogo(true);
    try {
      const authHdrs = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/generate-logo', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHdrs },
        body: JSON.stringify({
          appName: appName.trim() || 'Mobile App',
          filename: project?.filename || 'index.html',
          uploadId: project?.uploadId,
          sourceBase64: project?.base64 || undefined,
          websiteUrl: project?.websiteUrl || undefined,
          logoText: logoCustomText.trim() || undefined,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.iconBase64) {
        throw new Error(data.error || 'AI logo generation failed.');
      }
      setIconBase64(data.iconBase64);
      setIconFilename('ai-icon.png');
      setHomeRenderBase64(null);
      setStatusNotice(`Generated AI launcher icon${data.category ? ` (${data.category})` : ''}.`);
    } catch (err) {
      if (isStandaloneMobile) {
        try {
          const fallbackB64 = await generateLocalFallbackIconBase64(appName.trim() || 'Vexo');
          setIconBase64(fallbackB64);
          setIconFilename('vexo-icon.png');
          setHomeRenderBase64(null);
          setStatusNotice('Generated custom app icon locally.');
          return;
        } catch {
          // fall through
        }
      }
      setErrorBanner(err instanceof Error ? err.message : 'Unable to generate AI logo.');
    } finally {
      setGeneratingLogo(false);
    }
  };

  const handleUploadAppIcon = async (file: File) => {
    setErrorBanner(null);
    if (!/\.(?:png|jpe?g|webp)$/i.test(file.name)) {
      setErrorBanner('App icon must be PNG, JPEG, or WebP.');
      return;
    }
    const buf = await file.arrayBuffer();
    setIconBase64(arrayBufferToBase64(buf));
    setIconFilename(file.name);
    setHomeRenderBase64(null);
    setStatusNotice(`Loaded custom app icon (${file.name}).`);
  };

  const handleUploadAdLogo = async (file: File) => {
    setErrorBanner(null);
    if (!/\.(?:png|jpe?g|webp)$/i.test(file.name)) {
      setErrorBanner('Ad icon image must be PNG, JPEG, or WebP.');
      return;
    }
    setUploadingAdLogo(true);
    try {
      const buf = await file.arrayBuffer();
      const authHdrs = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/compress-ad-logo', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHdrs },
        body: JSON.stringify({ imageBase64: arrayBufferToBase64(buf) }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to process ad logo.');
      }
      setAdSettings((prev) => ({ ...prev, logoDataUrl: data.logoDataUrl }));
      setStatusNotice('Updated floating ad mini icon.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to upload ad icon.');
    } finally {
      setUploadingAdLogo(false);
    }
  };

  const handleRefreshRenderedCards = useCallback(async () => {
    if (!isHost) return;
    setRenderingCards(true);
    try {
      const authHdrs = await getHostAuthHeaders();
      if (!authHdrs.Authorization) return;
      const resp = await fetch('/api/studio/render-previews', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHdrs },
        body: JSON.stringify({
          appName: appName.trim() || 'Mobile App',
          iconBase64: iconBase64 || undefined,
          filename: project?.filename || 'index.html',
          sourceBase64: project?.base64 || undefined,
          websiteUrl: project?.websiteUrl || undefined,
          websiteMode: project?.websiteMode || undefined,
          adBanner: adSettings,
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        setHomeRenderBase64(data.homePreviewBase64 || null);
        setInsideRenderBase64(data.insidePreviewBase64 || null);
      }
    } catch {
      // ignore transient render failures
    } finally {
      setRenderingCards(false);
    }
  }, [isHost, appName, iconBase64, project, adSettings]);

  const [copiedApkLink, setCopiedApkLink] = useState(false);

  const handleVerifiedApkTrigger = useCallback(
    async (
      url: string,
      filename: string,
      existingBlobUrl?: string | null
    ): Promise<void> => {
      try {
        const res = await downloadVerifiedApk(url, filename, existingBlobUrl);
        setBuiltApkResult((prev) => {
          if (!prev) return prev;
          if (prev.blobUrl && prev.blobUrl.startsWith('blob:') && prev.blobUrl !== res.blobUrl) {
            URL.revokeObjectURL(prev.blobUrl);
          }
          return {
            ...prev,
            blobUrl: res.blobUrl,
          };
        });
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to download APK file.');
      }
    },
    []
  );

  const handleBuildApk = async () => {
    setErrorBanner(null);
    setStatusNotice(null);

    const typedWebsite = websiteUrlInput.trim();
    if (!project && !typedWebsite) {
      setActiveTab('builder');
      setBuilderSection('source');
      setErrorBanner(
        'Upload an .html/.zip file, enter a Website URL, or tap "Try Sample App" first to build an APK.'
      );
      return;
    }
    if (!appName.trim()) {
      setErrorBanner('Enter an App Name before compiling your APK.');
      return;
    }

    setBuildingApk(true);
    try {
      const targetFilename = project?.filename || 'website-app.html';
      const targetWebsiteUrl =
        project?.websiteUrl || (!project && typedWebsite ? typedWebsite : undefined);
      const safeOrigin = /^https?:$/i.test(window.location.protocol)
        ? window.location.origin
        : getConfiguredStudioOrigin();

      const authHdrs = await getHostAuthHeaders();
      const buildViaBinary = async () =>
        fetch('/api/studio/build-apk', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...authHdrs },
          body: JSON.stringify({
            appName: appName.trim(),
            filename: targetFilename,
            uploadId: project?.uploadId,
            sourceBase64: project?.base64 || undefined,
            websiteUrl: targetWebsiteUrl,
            iconBase64: iconBase64 || undefined,
            iconFilename,
            capabilities,
            brandAd: adSettings,
            otaEnabled,
            otaUpdateMode,
            otaOrigin: safeOrigin || undefined,
          }),
        });

      let resp = await buildViaBinary();

      // Seamless automatic binary retry if server upload session expired
      if (resp.status === 410 && lastUploadedFilesRef.current?.length && project) {
        if (lastUploadedFilesRef.current.length === 1) {
          const fd = new FormData();
          fd.append('sourceFile', lastUploadedFilesRef.current[0], project.filename);
          fd.append('appName', appName.trim());
          fd.append('filename', project.filename);
          if (iconBase64) fd.append('iconBase64', iconBase64);
          fd.append('iconFilename', iconFilename);
          fd.append('capabilities', JSON.stringify(capabilities));
          fd.append('brandAd', JSON.stringify(adSettings));
          fd.append('otaEnabled', String(otaEnabled));
          fd.append('otaUpdateMode', otaUpdateMode);
          if (safeOrigin) fd.append('otaOrigin', safeOrigin);
          resp = await fetch('/api/studio/build-apk', {
            method: 'POST',
            credentials: 'include',
            headers: authHdrs,
            body: fd,
          });
        } else {
          const reBundleFd = new FormData();
          for (const f of lastUploadedFilesRef.current) {
            reBundleFd.append('files', f, f.name);
          }
          const reAnalyze = await fetch('/api/studio/analyze', {
            method: 'POST',
            credentials: 'include',
            headers: authHdrs,
            body: reBundleFd,
          });
          if (reAnalyze.ok) {
            const reData = await reAnalyze.json();
            if (reData.uploadId) {
              setProject((prev) => (prev ? { ...prev, uploadId: reData.uploadId } : prev));
              resp = await fetch('/api/studio/build-apk', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json', ...authHdrs },
                body: JSON.stringify({
                  appName: appName.trim(),
                  filename: project.filename,
                  uploadId: reData.uploadId,
                  websiteUrl: project.websiteUrl,
                  iconBase64: iconBase64 || undefined,
                  iconFilename,
                  capabilities,
                  brandAd: adSettings,
                  otaEnabled,
                  otaUpdateMode,
                  otaOrigin: safeOrigin || undefined,
                }),
              });
            }
          }
        }
      }

      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('application/vnd.android.package-archive') && resp.ok) {
        const ab = await resp.arrayBuffer();
        const packageName = resp.headers.get('X-Package-Name') || 'com.vexo.app';
        const otaAppIdHeader = resp.headers.get('X-Ota-App-Id');
        const safeName = sanitizeApkFilename(appName.trim());
        const serverUrl = resp.headers.get('X-Download-Url') || '';
        const saved = await saveVerifiedApkBuffer(ab, safeName, contentType);

        setBuiltApkResult((prev) => {
          if (prev?.blobUrl && prev.blobUrl.startsWith('blob:')) URL.revokeObjectURL(prev.blobUrl);
          return {
            downloadUrl: serverUrl || saved.blobUrl,
            blobUrl: saved.blobUrl,
            filename: saved.filename,
            sizeBytes: saved.sizeBytes,
            packageName,
            otaAppId: otaAppIdHeader,
          };
        });
        if (otaAppIdHeader) setLastBuiltOtaAppId(otaAppIdHeader);
        setStatusNotice(
          `Compiled & downloaded ${saved.filename} (${formatSize(saved.sizeBytes)}) · Package ${packageName}${
            otaAppIdHeader ? ` · OTA ID ${otaAppIdHeader}` : ''
          }`
        );
        return;
      }

      const payload = await resp.json().catch(() => ({})) as Record<string, unknown>;
      if (isStandaloneMobile && (payload.cookieGate || !resp.ok || !payload.downloadUrl)) {
        const direct = await compileApkDirectViaWorker({
          appName: appName.trim(),
          htmlContent:
            project?.kind === 'file' && !targetFilename.toLowerCase().endsWith('.zip')
              ? project.previewHtml
              : undefined,
          sourceBase64: project?.base64,
          filename: targetFilename,
          websiteUrl: targetWebsiteUrl,
          iconBase64: iconBase64 || undefined,
          capabilities,
          brandAd: adSettings,
        });
        setBuiltApkResult((prev) => {
          if (prev?.blobUrl && prev.blobUrl.startsWith('blob:')) URL.revokeObjectURL(prev.blobUrl);
          return {
            downloadUrl: direct.blobUrl,
            blobUrl: direct.blobUrl,
            filename: direct.filename,
            sizeBytes: direct.sizeBytes,
            packageName: direct.packageName,
            otaAppId: null,
          };
        });
        setStatusNotice(
          `Compiled & downloaded ${direct.filename} (${formatSize(direct.sizeBytes)}) directly on mobile.`
        );
        return;
      }

      if (!resp.ok || !payload.downloadUrl) {
        throw new Error(
          typeof payload.error === 'string'
            ? payload.error
            : `APK build failed with status ${resp.status}.`
        );
      }

      const safeName = sanitizeApkFilename(
        typeof payload.filename === 'string' ? payload.filename : appName.trim()
      );
      const packageName = String(payload.packageName || 'com.vexo.app');
      const otaAppIdHeader = typeof payload.otaAppId === 'string' ? payload.otaAppId : null;
      const downloadUrl = String(payload.downloadUrl);
      const verified = await downloadVerifiedApk(downloadUrl, safeName);

      setBuiltApkResult((prev) => {
        if (prev?.blobUrl && prev.blobUrl.startsWith('blob:')) URL.revokeObjectURL(prev.blobUrl);
        return {
          downloadUrl,
          blobUrl: verified.blobUrl,
          filename: verified.filename,
          sizeBytes: verified.sizeBytes || Number(payload.sizeBytes || 0),
          packageName,
          otaAppId: otaAppIdHeader,
        };
      });
      if (otaAppIdHeader) {
        setLastBuiltOtaAppId(otaAppIdHeader);
      }

      setStatusNotice(
        `APK downloaded: ${verified.filename} (${formatSize(
          verified.sizeBytes || Number(payload.sizeBytes || 0)
        )}) · Package ${packageName}${otaAppIdHeader ? ` · OTA ID ${otaAppIdHeader}` : ''}`
      );
    } catch (err) {
      if (isStandaloneMobile) {
        try {
          const fallbackTargetName = project?.filename || 'website-app.html';
          const direct = await compileApkDirectViaWorker({
            appName: appName.trim(),
            htmlContent:
              project?.kind === 'file' && !fallbackTargetName.toLowerCase().endsWith('.zip')
                ? project.previewHtml
                : undefined,
            sourceBase64: project?.base64,
            filename: fallbackTargetName,
            websiteUrl: project?.websiteUrl || (!project && typedWebsite ? typedWebsite : undefined),
            iconBase64: iconBase64 || undefined,
            capabilities,
            brandAd: adSettings,
          });
          setBuiltApkResult((prev) => {
            if (prev?.blobUrl && prev.blobUrl.startsWith('blob:')) URL.revokeObjectURL(prev.blobUrl);
            return {
              downloadUrl: direct.blobUrl,
              blobUrl: direct.blobUrl,
              filename: direct.filename,
              sizeBytes: direct.sizeBytes,
              packageName: direct.packageName,
              otaAppId: null,
            };
          });
          setStatusNotice(
            `Compiled & downloaded ${direct.filename} (${formatSize(direct.sizeBytes)}) directly on mobile.`
          );
          return;
        } catch (directErr) {
          setErrorBanner(
            directErr instanceof Error ? directErr.message : 'Unable to compile Android APK.'
          );
          return;
        }
      }
      setErrorBanner(err instanceof Error ? err.message : 'Unable to compile Android APK.');
    } finally {
      setBuildingApk(false);
    }
  };

  const handleBuildSelfStudioApk = async () => {
    setErrorBanner(null);
    setStatusNotice(null);
    setBuildingSelfApk(true);
    try {
      const configuredUrl = selfStudioUrl.trim() || getConfiguredStudioOrigin();
      const authHeaders = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/build-self-apk', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          appName: 'Vexo',
          studioUrl: configuredUrl,
          includeAdminSession: isHost && includePrivateAdminInApk,
        }),
      });

      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/vnd.android.package-archive')) {
        const ab = await resp.arrayBuffer();
        const safeName = sanitizeApkFilename(
          resp.headers.get('X-Filename') || 'Vexo.apk',
          'Vexo.apk'
        );
        const packageName = resp.headers.get('X-Package-Name') || 'app.vexo';
        const serverUrl = resp.headers.get('X-Download-Url') || '';
        const botUsername = resp.headers.get('X-Bot-Username') || telegramBotUsername;
        const botActive = resp.headers.get('X-Bot-Active') === 'true';
        const presigned = resp.headers.get('X-Host-Presigned') === 'true';
        const saved = await saveVerifiedApkBuffer(ab, safeName, ct);

        setBuiltApkResult((prev) => {
          if (prev?.blobUrl && prev.blobUrl.startsWith('blob:')) URL.revokeObjectURL(prev.blobUrl);
          return {
            downloadUrl: serverUrl || saved.blobUrl,
            blobUrl: saved.blobUrl,
            filename: saved.filename,
            sizeBytes: saved.sizeBytes,
            packageName,
            otaAppId: null,
          };
        });
        setBotRuntime((prev) => (prev ? { ...prev, active: botActive || prev.active } : prev));
        setStatusNotice(
          `Vexo Mobile APK ready (${formatSize(saved.sizeBytes)}) · Auto-syncs with @${botUsername}${
            presigned ? ` · Private Admin (${HOST_EMAIL}) Pre-Signed` : ''
          }.`
        );
        return;
      }

      const payload = await resp.json().catch(() => ({})) as Record<string, unknown>;
      if (!resp.ok || !payload.downloadUrl) {
        throw new Error(
          typeof payload.error === 'string'
            ? payload.error
            : 'Could not compile Vexo Mobile APK.'
        );
      }

      const safeName = sanitizeApkFilename(
        typeof payload.filename === 'string' ? payload.filename : 'Vexo.apk',
        'Vexo.apk'
      );
      const downloadUrl = String(payload.downloadUrl);
      const packageName = String(payload.packageName || 'app.vexo');
      const verified = await downloadVerifiedApk(downloadUrl, safeName);

      setBuiltApkResult((prev) => {
        if (prev?.blobUrl && prev.blobUrl.startsWith('blob:')) URL.revokeObjectURL(prev.blobUrl);
        return {
          downloadUrl,
          blobUrl: verified.blobUrl,
          filename: verified.filename,
          sizeBytes: verified.sizeBytes || Number(payload.sizeBytes || 0),
          packageName,
          otaAppId: null,
        };
      });
      setBotRuntime((prev) =>
        prev
          ? { ...prev, active: Boolean(payload.botActive ?? prev.active) }
          : prev
      );
      setStatusNotice(
        `Vexo Mobile APK ready (${formatSize(
          verified.sizeBytes || Number(payload.sizeBytes || 0)
        )}) · Auto-syncs with @${
          typeof payload.botUsername === 'string' ? payload.botUsername : telegramBotUsername
        }.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to build Vexo Mobile APK.');
    } finally {
      setBuildingSelfApk(false);
    }
  };

  const handleResetDraft = () => {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    setProject(null);
    setDetectedCapabilities(null);
    setWebsiteUrlInput('');
    setAppName('My Android App');
    setLogoCustomText('');
    setIconBase64('');
    setCapabilities(DEFAULT_CAPABILITIES);
    setAdSettings(DEFAULT_AD_SETTINGS);
    setHomeRenderBase64(null);
    setInsideRenderBase64(null);
    setBuiltApkResult(null);
    setErrorBanner(null);
    setStatusNotice('Studio settings reset to default.');
  };

  const toggleCapability = (key: CapabilityKey) => {
    setCapabilities((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllCapabilities = (enabled: boolean) => {
    setCapabilities({
      mic: enabled,
      camera: enabled,
      files: enabled,
      screen: enabled,
      floating: enabled,
      background: enabled,
      location: enabled,
      notifications: enabled,
    });
  };

  const handleLoadBuildForEditing = useCallback(
    async (buildId: string, destinationTab: 'builder' | 'virtual') => {
      setErrorBanner(null);
      setStatusNotice(null);
      const headers = await getHostAuthHeaders();
      if (!headers.Authorization) {
        throw new Error(`Sign in with Host Google account (${HOST_EMAIL}) to edit saved builds.`);
      }
      const resp = await fetch(`/api/studio/apps/load-build/${encodeURIComponent(buildId)}`, {
        credentials: 'include',
        headers,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not load built app archive.');
      }
      const loaded = data as LoadBuildResponse;
      setSourceMode('file');
      setProject({
        kind: 'file',
        filename: loaded.filename,
        base64: loaded.sourceBase64,
        previewHtml: loaded.previewHtml,
        fileCount: loaded.fileCount,
        entryFiles: loaded.entryFiles,
        summary: loaded.summary,
      });
      setAppName(loaded.appName || 'My Android App');
      if (loaded.iconBase64) {
        setIconBase64(loaded.iconBase64);
        setIconFilename(loaded.iconFilename || 'icon.png');
      }
      if (loaded.capabilities) {
        setCapabilities(loaded.capabilities);
        setDetectedCapabilities(loaded.capabilities);
      }
      setHomeRenderBase64(null);
      setInsideRenderBase64(null);
      setActiveTab(destinationTab);
      setStatusNotice(
        `Loaded "${loaded.appName}" (${loaded.filename}) into ${
          destinationTab === 'virtual' ? 'Virtual Android Device' : 'APK Builder'
        }.`
      );
    },
    []
  );

  const handleImportBuildToConsole = useCallback(async (buildId: string) => {
    setErrorBanner(null);
    setStatusNotice(null);
    const headers = await getHostAuthHeaders();
    if (!headers.Authorization) {
      throw new Error(`Sign in with Host Google account (${HOST_EMAIL}) to manage server OTA.`);
    }
    const resp = await fetch(`/api/studio/apps/import-build/${encodeURIComponent(buildId)}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ otaOrigin: window.location.origin }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || 'Unable to import build to App Console.');
    }
    setLastBuiltOtaAppId(data.appId);
    setActiveTab('console');
    setStatusNotice(`Connected "${data.app?.appName || 'App'}" to Play Console Live OTA.`);
  }, []);

  const handleLoadManagedAppToStudio = useCallback(
    (detail: ManagedAppDetail, destinationTab: 'builder' | 'virtual') => {
      const codeFallback = detail.editableSource.codeText || detail.editableSource.previewHtml || '';
      const base64 = detail.editableSource.sourceBase64 || utf8ToBase64(codeFallback);
      const previewHtml =
        detail.editableSource.previewHtml || detail.editableSource.codeText || SAMPLE_HTML_APP;

      setSourceMode('file');
      setProject({
        kind: 'file',
        filename: detail.editableSource.filename || detail.app.sourceFilename || 'index.html',
        base64,
        previewHtml,
        fileCount: 1,
        entryFiles: [detail.editableSource.filename || 'index.html'],
        summary: {
          title: detail.app.appName,
          description: detail.app.releaseNotes,
          headings: [],
          themeColor: '#0EA5E9',
          textExcerpt: '',
          fileCount: 1,
          detectedFeatures: [],
          detectedPalette: ['#0EA5E9', '#0B111E'],
        },
      });
      setAppName(detail.app.appName);
      if (detail.app.capabilities) {
        setCapabilities(detail.app.capabilities);
        setDetectedCapabilities(detail.app.capabilities);
      }
      if (detail.app.brandAd) {
        setAdSettings((prev) => ({
          ...prev,
          enabled: detail.app.brandAd?.enabled ?? prev.enabled,
          url: detail.app.brandAd?.url || prev.url,
          label: detail.app.brandAd?.label || prev.label,
          style: detail.app.brandAd?.style || prev.style,
          preset: detail.app.brandAd?.preset || prev.preset,
          position: detail.app.brandAd?.position || prev.position,
          corner: detail.app.brandAd?.corner || prev.corner,
          logoText: detail.app.brandAd?.logoText ?? prev.logoText,
          logoDataUrl: detail.app.brandAd?.logoDataUrl ?? prev.logoDataUrl,
        }));
      }
      setLastBuiltOtaAppId(detail.app.appId);
      setHomeRenderBase64(null);
      setInsideRenderBase64(null);
      setActiveTab(destinationTab);
      setStatusNotice(
        `Loaded "${detail.app.appName}" (v${detail.app.currentVersionName}) into ${
          destinationTab === 'virtual' ? 'Virtual Phone' : 'APK Builder'
        }.`
      );
    },
    []
  );

  const handleOpenVirtualPhone = useCallback((fullscreen = false) => {
    setActiveTab('virtual');
    if (fullscreen) {
      setFullscreenTrigger((n) => n + 1);
    }
  }, []);

  const handleSelectPreviewEntry = useCallback((index: number) => {
    setProject((prev) => {
      if (!prev?.previewEntries || !prev.previewEntries[index]) return prev;
      const entry = prev.previewEntries[index];
      return {
        ...prev,
        activeEntryIndex: index,
        previewHtml: entry.previewHtml,
      };
    });
  }, []);

  const handleApplyCodeToStudio = useCallback(
    (nextCode: string, filename?: string, nextAppName?: string) => {
      const targetName = nextAppName?.trim();
      if (targetName) {
        setAppName(targetName);
      }
      const cleanFile = (filename || project?.filename || 'index.html').replace(/\.zip$/i, '.html');
      setSourceMode('file');
      setProject((prev) => {
        const updatedEntries = prev?.previewEntries
          ? prev.previewEntries.map((item, i) =>
              i === (prev.activeEntryIndex ?? 0) ? { ...item, previewHtml: nextCode } : item
            )
          : undefined;
        return {
          kind: 'file',
          filename: cleanFile,
          base64: utf8ToBase64(nextCode),
          uploadId: undefined,
          sourceSizeBytes: nextCode.length,
          previewHtml: nextCode,
          previewEntries: updatedEntries,
          activeEntryIndex: prev?.activeEntryIndex ?? 0,
          fileCount: prev?.fileCount ?? 1,
          entryFiles: [cleanFile],
          summary: prev?.summary || {
            title: targetName || appName,
            description: 'Edited in VEXO Code Editor',
            headings: [],
            themeColor: '#0EA5E9',
            textExcerpt: '',
            fileCount: 1,
            detectedFeatures: [],
            detectedPalette: ['#0EA5E9', '#0B111E'],
          },
        };
      });
      setHomeRenderBase64(null);
      setInsideRenderBase64(null);
    },
    [appName, project?.filename]
  );

  const handlePublishLivePreview = useCallback(async () => {
    const html = project?.previewHtml?.trim();
    if (!html) {
      setActiveTab('builder');
      setBuilderSection('source');
      setErrorBanner('Load an HTML/ZIP file, GitHub/Website URL, or Sample App before publishing a live preview.');
      return;
    }
    setErrorBanner(null);
    setStatusNotice(null);
    setPublishingPreview(true);
    try {
      const authHdrs = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/publish-preview', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHdrs },
        body: JSON.stringify({
          appName: appName.trim() || 'Vexo Live Preview',
          sourceFilename: project?.filename || 'index.html',
          html,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        previewPath?: string;
        preview?: { previewId: string; appName: string };
      };
      if (!resp.ok || !data.previewPath || !data.preview) {
        throw new Error(data.error || 'Unable to publish live preview.');
      }
      const absUrl = new URL(data.previewPath, window.location.origin).toString();
      setPublishedPreviewResult({
        url: absUrl,
        appName: data.preview.appName,
        previewId: data.preview.previewId,
      });
      setStatusNotice(`Live web preview published at ${data.previewPath}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to publish live preview.');
    } finally {
      setPublishingPreview(false);
    }
  }, [appName, project]);

  const handleDownloadGitHubZip = useCallback(async () => {
    const html = project?.previewHtml?.trim();
    if (!html) {
      setActiveTab('builder');
      setBuilderSection('source');
      setErrorBanner('Load an HTML/ZIP file, GitHub/Website URL, or Sample App before exporting GitHub Pages ZIP.');
      return;
    }
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      const authHdrs = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/github-pages-zip', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHdrs },
        body: JSON.stringify({
          appName: appName.trim() || 'Vexo App',
          html,
          iconBase64: iconBase64 || undefined,
        }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not package GitHub Pages ZIP.');
      }
      const blob = await resp.blob();
      const fname =
        resp.headers.get('X-Filename') ||
        `${(appName || 'vexo-app').toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-github-pages.zip`;
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);
      setStatusNotice(`Downloaded ${fname} (.nojekyll + index.html + 404.html ready for GitHub Pages).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to export GitHub Pages ZIP.');
    }
  }, [appName, iconBase64, project]);

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#070B12] text-slate-100 flex flex-col">
        {/* Clean 3-Zone Top Bar (Desktop Links + Compact Mobile Header) */}
        <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-[#070B12] lg:bg-[#070B12]/95 lg:backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-13 lg:h-16 flex items-center justify-between gap-4 sm:gap-8">
            {/* Zone 1: Brand Wordmark */}
            <button
              type="button"
              onClick={() => {
                if (isHost) setActiveTab('builder');
              }}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {brandLogoFailed ? (
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#22D3EE] to-[#0F172A] border border-cyan-400/40 text-cyan-100 flex items-center justify-center">
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 5l8 14L20 5" />
                  </svg>
                </div>
              ) : (
                <img
                  src={vexoBrandLogo}
                  alt="Vexo"
                  referrerPolicy="no-referrer"
                  onError={() => setBrandLogoFailed(true)}
                  className="w-8 h-8 rounded-lg object-cover border border-slate-700/80 shadow-sm shrink-0"
                />
              )}
              <span className="font-display font-bold text-lg tracking-tight text-slate-100">
                Vexo
              </span>
            </button>

            {/* Zone 2: Desktop Navigation Links (Strictly Host-Locked) */}
            {isHost && (
              <nav className="hidden lg:flex items-center gap-1.5">
                {(
                  [
                    ['builder', 'APK Builder', Hammer],
                    ['editor', 'Code & Publish', Code2],
                    ['virtual', 'Virtual Phone', Smartphone],
                    ['console', 'Play Console', Server],
                    ['tools', 'Tools', Wrench],
                  ] as const
                ).map(([tabId, label, NavIcon]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setActiveTab(tabId)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeTab === tabId
                        ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-400/45'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                    }`}
                  >
                    <NavIcon className={`w-3.5 h-3.5 ${activeTab === tabId ? 'text-cyan-300' : 'text-slate-400'}`} />
                    {label}
                  </button>
                ))}
              </nav>
            )}

            {/* Zone 3: Quick Telegram Bot & Primary Build Action (or Exclusive Owner Lock Status) */}
            {isHost ? (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('tools');
                    setToolsSubTab('telegram');
                  }}
                  title="Open Telegram Bot & Studio APK"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0F1623] text-slate-200 hover:border-cyan-500/60 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Radio
                    className={`w-3.5 h-3.5 ${
                      botRuntime?.active ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  />
                  <Send className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="hidden sm:inline">Telegram Bot</span>
                  <span className="sm:hidden">Bot</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (project || websiteUrlInput.trim()) {
                      void handleBuildApk();
                    } else {
                      setActiveTab('builder');
                      setBuilderSection('source');
                      setErrorBanner(
                        'Upload an .html/.zip file, enter a Website URL, or tap "Try Sample App" first to build an APK.'
                      );
                    }
                  }}
                  disabled={buildingApk}
                  className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-gradient-to-r from-[#22D3EE] to-[#0EA5E9] text-[#04101E] shadow-md shadow-cyan-500/20 hover:brightness-110 transition-all disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  {buildingApk ? 'Building…' : 'Build APK'}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-700/80 bg-[#0F1623] text-cyan-300">
                  <Lock className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{HOST_EMAIL}</span>
                  <span className="sm:hidden">Owner Locked</span>
                </div>
                {firebaseUser && (
                  <button
                    type="button"
                    onClick={() => void clearHostSession()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-600 text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 lg:py-8">
          {!authReady ? (
            <div className="max-w-xl mx-auto mt-8 bg-[#0F1623] border border-slate-700/80 rounded-2xl p-10 text-center text-sm text-slate-300 shadow-xl">
              Verifying exclusive Host Google authentication…
            </div>
          ) : !isHost ? (
            <HostAuthGate
              user={firebaseUser}
              errorMsg={errorBanner}
              isStandaloneMobile={isStandaloneMobile}
              onSignIn={() => {
                setErrorBanner(null);
                void signInHostWithGoogleSmart().catch((err) =>
                  setErrorBanner(
                    err instanceof Error ? err.message : 'Google Sign-In cancelled or blocked.'
                  )
                );
              }}
              onSignOut={() => void clearHostSession()}
              onOpenMobilePairing={() => {
                setPairingModalError(null);
                setShowHostAuthModal(true);
              }}
            />
          ) : (
            <>
          {pendingStudioOtaVersion && pendingStudioOtaInfo?.fixUpdateRequired ? (
            <div className="mb-5 bg-[#0F1623] border border-amber-500/60 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-semibold text-amber-400">
                    Play Fix Update Ready · {pendingStudioOtaVersion}
                    {pendingStudioOtaInfo.fixSeq ? ` (Fix #${pendingStudioOtaInfo.fixSeq})` : ''}
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Full replacement update: removes old cached version cleanly and installs the verified package.
                  </p>
                  {pendingStudioOtaInfo.bundleSha256 && (
                    <div className="text-[11px] font-mono text-emerald-400">
                      SHA-256 Verified · {pendingStudioOtaInfo.bundleSha256.slice(0, 16)}…
                      {pendingStudioOtaInfo.techModulesCount
                        ? ` · ${pendingStudioOtaInfo.techModulesCount} modules`
                        : ''}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {pendingStudioOtaInfo.requiresApkReinstall && pendingStudioOtaInfo.studioApkUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleVerifiedApkTrigger(
                          pendingStudioOtaInfo.studioApkUrl!,
                          'Vexo.apk'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-amber-400/60 text-amber-200 hover:bg-amber-500/10 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Install New APK
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => applyPendingStudioLiveUpdate()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-400 text-[#04101E] hover:bg-amber-300 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Replace &amp; Update Now
                  </button>
                </div>
              </div>
              {pendingStudioOtaInfo.releaseNotes && (
                <div className="p-3 rounded-lg bg-[#0B111E] border border-slate-800 text-xs text-slate-200">
                  {pendingStudioOtaInfo.releaseNotes}
                </div>
              )}
            </div>
          ) : pendingStudioOtaVersion ? (
            <div className="mb-5 bg-sky-950/50 border border-sky-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-sky-100 truncate">
                  New Studio Server Features Ready ({pendingStudioOtaVersion})
                </div>
                <div className="text-[11px] text-sky-300/80">
                  Apply now to load latest Studio updates live without reinstalling APK.
                </div>
              </div>
              <button
                type="button"
                onClick={() => applyPendingStudioLiveUpdate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Apply Live Update
              </button>
            </div>
          ) : null}
          {builtApkResult && (
            <div className="mb-5 bg-emerald-950/45 border border-emerald-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-emerald-200 truncate">
                  {builtApkResult.filename} ({formatSize(builtApkResult.sizeBytes)})
                </div>
                <div className="text-[11px] font-mono text-emerald-300/80 truncate">
                  {builtApkResult.packageName}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void handleVerifiedApkTrigger(
                      builtApkResult.downloadUrl,
                      builtApkResult.filename,
                      builtApkResult.blobUrl
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download APK
                </button>
                {builtApkResult.blobUrl && typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      void shareApkViaNativeSheet(
                        builtApkResult.blobUrl!,
                        builtApkResult.filename
                      );
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share / Install
                  </button>
                )}
                {!builtApkResult.downloadUrl.startsWith('blob:') && (
                  <button
                    type="button"
                    onClick={() => {
                      const base = /^https?:$/i.test(window.location.protocol)
                        ? window.location.origin
                        : getConfiguredStudioOrigin() || 'https://vexo.studio';
                      const abs = new URL(builtApkResult.downloadUrl, base).toString();
                      void navigator.clipboard.writeText(abs).then(() => {
                        setCopiedApkLink(true);
                        setTimeout(() => setCopiedApkLink(false), 1800);
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedApkLink ? 'Copied' : 'Copy Link'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setBuiltApkResult(null)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {errorBanner && (
            <div className="mb-5 bg-red-950/40 border border-red-800/60 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-red-200">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {statusNotice && (
            <div className="mb-5 bg-sky-950/40 border border-sky-800/60 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-sky-200">
              <span>{statusNotice}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-sky-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {publishedPreviewResult && (
            <div className="mb-5 bg-emerald-950/40 border border-emerald-500/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-emerald-200 truncate">
                  Live Web Preview Published · {publishedPreviewResult.appName}
                </div>
                <div className="text-[11px] font-mono text-emerald-300/85 truncate">
                  {publishedPreviewResult.url}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(publishedPreviewResult.url).then(() => {
                      setCopiedPreviewUrl(true);
                      setTimeout(() => setCopiedPreviewUrl(false), 1600);
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-500/50 text-emerald-200 hover:bg-emerald-500/15 cursor-pointer"
                >
                  {copiedPreviewUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedPreviewUrl ? 'Copied Link' : 'Copy Link'}
                </button>
                <a
                  href={publishedPreviewResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-400 text-[#04101E] hover:bg-emerald-300"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Preview
                </a>
                <button
                  type="button"
                  onClick={() => setPublishedPreviewResult(null)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'builder' && (
            <WorkspaceHeader
              icon={Hammer}
              title="APK Builder Studio"
              metaText={project ? `${project.fileCount} files · ${project.filename}` : 'No source loaded'}
              subtitle="Load HTML/ZIP files or any Website / GitHub Repo URL, customize app icon, permissions, floating brand widget, and compile verified Android APKs."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('editor')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5 text-sky-400" />
                    Code &amp; Publish
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('virtual')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                    Virtual Phone
                  </button>
                </>
              }
            />
          )}

          {activeTab === 'editor' && (
            <WorkspaceHeader
              icon={Code2}
              title="Code Editor & Live Web Publisher"
              metaText={project?.filename || 'index.html'}
              subtitle="Edit HTML/CSS/JS with syntax coloring, export GitHub Pages ZIP (.nojekyll + relative assets), publish permanent /p/ web previews, or push live OTA updates."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('builder')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Hammer className="w-3.5 h-3.5 text-sky-400" />
                    APK Builder
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('virtual')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                    Virtual Phone
                  </button>
                </>
              }
            />
          )}

          {activeTab === 'virtual' && (
            <WorkspaceHeader
              icon={Smartphone}
              title="Virtual Android Phone Simulator"
              metaText={appName || 'Android Preview'}
              subtitle="Interactive phone hardware shell with working system apps, 3-state runtime permission prompts, draggable brand ad sheet, and Play OTA update testing."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('builder')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Hammer className="w-3.5 h-3.5 text-sky-400" />
                    APK Builder
                  </button>
                  <button
                    type="button"
                    disabled={publishingPreview}
                    onClick={() => void handlePublishLivePreview()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    {publishingPreview ? 'Publishing…' : 'Publish Preview Link'}
                  </button>
                </>
              }
            />
          )}

          {activeTab === 'console' && (
            <WorkspaceHeader
              icon={Server}
              title="Play Console & Live OTA Manager"
              metaText={isHost ? activeHostEmail || HOST_EMAIL : 'Host Sign-In'}
              subtitle="Monitor per-app device counts, GPS Districts & Areas, legacy hardware models, feature self-verification, Play-Store Fix Updates, and remote push campaigns."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('builder')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Hammer className="w-3.5 h-3.5 text-sky-400" />
                    APK Builder
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('tools')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5 text-emerald-400" />
                    Tools &amp; GitHub
                  </button>
                </>
              }
            />
          )}

          {activeTab === 'tools' && (
            <WorkspaceHeader
              icon={Wrench}
              title="Studio Tools, Builds & GitHub Publishing"
              metaText={botRuntime?.active ? `@${botRuntime.botUsername || telegramBotUsername} Active` : `@${telegramBotUsername}`}
              subtitle="Reopen past compiled APKs, inspect package manifests, publish live web previews or GitHub Pages packages, and manage Studio Mobile APK."
              actions={
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('builder')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Hammer className="w-3.5 h-3.5 text-sky-400" />
                    APK Builder
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('console')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700/90 bg-[#0B111E] text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5 text-emerald-400" />
                    Play Console
                  </button>
                </>
              }
            />
          )}

          {activeTab === 'builder' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Clean Separated Builder Sections */}
              <div className="lg:col-span-7 space-y-5">
                {/* Section Switcher Bar */}
                <div className="studio-surface border border-slate-800/90 rounded-xl p-1 grid grid-cols-3 sm:grid-cols-6 gap-1">
                  {(
                    [
                      ['source', 'Source', FolderArchive],
                      ['identity', 'Icon', ImageIcon],
                      ['permissions', 'Access', ShieldCheck],
                      ['ad', 'Ad', Megaphone],
                      ['build', 'Build', Hammer],
                      ['all', 'All', LayoutGrid],
                    ] as const
                  ).map(([sec, lbl, SecIcon]) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setBuilderSection(sec)}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap truncate cursor-pointer ${
                        builderSection === sec
                          ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                      }`}
                    >
                      <SecIcon className="w-3.5 h-3.5 shrink-0" />
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Source Project */}
                {(builderSection === 'source' || builderSection === 'all') && (
                <section className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-base font-semibold text-slate-100">
                      Source Project
                    </h2>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleLoadSampleApp()}
                        disabled={analyzingSource}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                        Try Sample App
                      </button>
                      <div className="flex items-center p-1 bg-[#0B111E] border border-slate-800 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setSourceMode('file')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                            sourceMode === 'file'
                              ? 'bg-[#0EA5E9] text-[#04101E]'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          <FolderArchive className="w-3.5 h-3.5" />
                          ZIP / HTML
                        </button>
                        <button
                          type="button"
                          onClick={() => setSourceMode('website')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                            sourceMode === 'website'
                              ? 'bg-[#0EA5E9] text-[#04101E]'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          <Globe className="w-3.5 h-3.5" />
                          Website URL
                        </button>
                      </div>
                    </div>
                  </div>

                  {sourceMode === 'file' ? (
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (e.dataTransfer.files?.length) {
                          void handleUploadProjectFiles(e.dataTransfer.files);
                        }
                      }}
                      className="border border-dashed border-slate-700 rounded-xl p-6 text-center bg-[#0B111E] space-y-3"
                    >
                      <input
                        ref={sourceFileInputRef}
                        type="file"
                        multiple
                        accept=".zip,.html,.htm,.css,.js,.json,.png,.jpg,.jpeg,.webp,.svg"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            void handleUploadProjectFiles(e.target.files);
                          }
                          e.target.value = '';
                        }}
                      />
                      <Upload className="w-6 h-6 text-sky-400 mx-auto" />
                      <p className="text-sm font-medium text-slate-200">
                        Upload ZIP / HTML / Web Files
                      </p>
                      <button
                        type="button"
                        onClick={() => sourceFileInputRef.current?.click()}
                        disabled={analyzingSource}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-sky-400" />
                        {analyzingSource
                          ? uploadProgress !== null && uploadProgress < 100
                            ? `Uploading ${uploadProgress}%…`
                            : 'Processing…'
                          : 'Choose Files / ZIP'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="url"
                          value={websiteUrlInput}
                          onChange={(e) => setWebsiteUrlInput(e.target.value)}
                          placeholder="https://example.com or https://github.com/owner/repo"
                          className="flex-1 px-3.5 py-2.5 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => void handleProbeWebsite()}
                          disabled={analyzingSource}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          {analyzingSource ? 'Scanning URL…' : 'Load Website'}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Paste any live website URL or GitHub repo link (github.com/owner/repo or Pages URL) to resolve and preview cleanly.
                      </p>
                    </div>
                  )}

                  {project?.githubWarning && (
                    <div className="bg-amber-950/35 border border-amber-500/45 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-200">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <span>{project.githubWarning}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDownloadGitHubZip()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 text-[#04101E] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FolderArchive className="w-3.5 h-3.5" />
                        Export Fixed GitHub ZIP
                      </button>
                    </div>
                  )}

                  {project && (
                    <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                      <div className="truncate">
                        <span className="font-mono text-slate-200">{project.filename}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">{project.fileCount} files</span>
                        {project.summary.detectedFeatures.length > 0 && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>{project.summary.detectedFeatures.slice(0, 3).join(', ')}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handlePublishLivePreview()}
                          disabled={publishingPreview}
                          className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 whitespace-nowrap cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          {publishingPreview ? 'Publishing…' : 'Publish Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('editor')}
                          className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 whitespace-nowrap cursor-pointer"
                        >
                          <Code2 className="w-3.5 h-3.5" />
                          Edit Code
                        </button>
                        <button
                          type="button"
                          onClick={() => setProject(null)}
                          className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 whitespace-nowrap cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 text-xs text-slate-300">
                      <Radio
                        className={`w-3.5 h-3.5 shrink-0 ${
                          botRuntime?.active ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      />
                      <span className="truncate">
                        @{botRuntime?.botUsername || telegramBotUsername} ·{' '}
                        <span className={botRuntime?.active ? 'text-emerald-400' : 'text-slate-400'}>
                          {botRuntime?.active ? 'Active' : 'Ready'}
                        </span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`https://t.me/${botRuntime?.botUsername || telegramBotUsername}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800"
                      >
                        <Send className="w-3 h-3 text-sky-400" />
                        Open Bot
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleBuildSelfStudioApk()}
                        disabled={buildingSelfApk}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-500/15 border border-sky-500/50 text-sky-300 hover:bg-sky-500/25 disabled:opacity-50 cursor-pointer"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        {buildingSelfApk ? 'Packaging…' : 'Studio Mobile APK'}
                      </button>
                    </div>
                  </div>

                  {builderSection === 'source' && (
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setBuilderSection('identity')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-slate-100 hover:bg-slate-700 cursor-pointer"
                      >
                        Next: Icon &amp; Name
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </section>
                )}

                {/* App Identity & Logo */}
                {(builderSection === 'identity' || builderSection === 'all') && (
                <section className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-4">
                  <h2 className="font-display text-base font-semibold text-slate-100">
                    App Name &amp; Icon
                  </h2>

                  <div className="flex flex-col sm:flex-row gap-4 items-start">
                    {/* Icon Thumbnail */}
                    <div className="w-16 h-16 rounded-2xl bg-[#0B111E] border border-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                      {iconDataUrl ? (
                        <img
                          src={iconDataUrl}
                          alt={appName || 'App Icon'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="font-display font-bold text-lg text-sky-400">
                          {(appName || 'VX').slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>

                    <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">App Name</label>
                        <input
                          type="text"
                          maxLength={48}
                          value={appName}
                          onChange={(e) => setAppName(e.target.value)}
                          placeholder="My Android App"
                          className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          Icon Text (Optional for AI Logo)
                        </label>
                        <input
                          type="text"
                          maxLength={22}
                          value={logoCustomText}
                          onChange={(e) => setLogoCustomText(e.target.value)}
                          placeholder="Leave blank for clean symbol"
                          className="w-full px-3 py-2 text-sm bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <input
                      ref={appIconInputRef}
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadAppIcon(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleGenerateAiLogo()}
                      disabled={generatingLogo}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {generatingLogo ? 'Generating AI Logo…' : 'Generate AI Logo'}
                    </button>
                    <button
                      type="button"
                      onClick={() => appIconInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      Upload PNG / JPEG
                    </button>
                    {iconBase64 && (
                      <button
                        type="button"
                        onClick={() => setIconBase64('')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Icon
                      </button>
                    )}
                  </div>
                  {builderSection === 'identity' && (
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setBuilderSection('permissions')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-slate-100 hover:bg-slate-700 cursor-pointer"
                      >
                        Next: Permissions
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </section>
                )}

                {/* Permissions */}
                {(builderSection === 'permissions' || builderSection === 'all') && (
                <section className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-100">
                        Permissions
                      </h2>
                      <p className="text-xs text-slate-400">
                        Granted capabilities prompt only when the user opens that feature inside the app
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs">
                      {detectedCapabilities && (
                        <button
                          type="button"
                          onClick={() => setCapabilities(detectedCapabilities)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          <Wand2 className="w-3 h-3 text-sky-400" />
                          Auto-Detect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setAllCapabilities(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <CheckCheck className="w-3 h-3 text-emerald-400" />
                        Enable All
                      </button>
                      <button
                        type="button"
                        onClick={() => setCapabilities(DEFAULT_CAPABILITIES)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {capabilityItems.map((item) => {
                      const active = capabilities[item.key];
                      const CapIcon =
                        item.key === 'mic'
                          ? Mic
                          : item.key === 'camera'
                            ? Camera
                            : item.key === 'files'
                              ? FolderArchive
                              : item.key === 'screen'
                                ? Monitor
                                : item.key === 'floating'
                                  ? PictureInPicture2
                                  : item.key === 'background'
                                    ? Radio
                                    : item.key === 'location'
                                      ? MapPin
                                      : Bell;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => toggleCapability(item.key)}
                          className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-sky-500/80 bg-sky-500/10 text-slate-100'
                              : 'border-slate-800 bg-[#0B111E] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <CapIcon className={`w-4 h-4 ${active ? 'text-sky-400' : 'text-slate-500'}`} />
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center ${
                                active ? 'bg-[#0EA5E9] text-[#04101E]' : 'bg-slate-800 text-transparent'
                              }`}
                            >
                              <Check className="w-3 h-3" />
                            </span>
                          </div>
                          <div className="text-xs font-medium truncate">{item.shortLabel}</div>
                        </button>
                      );
                    })}
                  </div>
                  {builderSection === 'permissions' && (
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setBuilderSection('ad')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-slate-100 hover:bg-slate-700 cursor-pointer"
                      >
                        Next: Ad Studio
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </section>
                )}

                {/* Ad Widget */}
                {(builderSection === 'ad' || builderSection === 'all') && (
                <section className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-display text-base font-semibold text-slate-100">
                      Ad Widget
                    </h2>
                    <button
                      type="button"
                      onClick={() => setAdSettings((prev) => ({ ...prev, enabled: !prev.enabled }))}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                        adSettings.enabled
                          ? 'bg-sky-500/15 border-sky-500/70 text-sky-300'
                          : 'bg-[#0B111E] border-slate-700 text-slate-400'
                      }`}
                    >
                      {adSettings.enabled ? <Megaphone className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
                      {adSettings.enabled ? 'Widget ON' : 'Widget OFF'}
                    </button>
                  </div>

                  {adSettings.enabled && (
                    <div className="space-y-4 pt-1">
                      {/* Style & Position & Corner */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Widget Mode</label>
                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                ['mini_logo', 'Mini Icon'],
                                ['corner', 'Corner'],
                                ['wide', 'Wide Pill'],
                                ['banner', 'Bottom Bar'],
                              ] as Array<[BrandAdStyle, string]>
                            ).map(([id, lbl]) => (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setAdSettings((prev) => ({ ...prev, style: id }))}
                                className={`px-2 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                                  adSettings.style === id
                                    ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#04101E]'
                                    : 'bg-[#0B111E] border-slate-800 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Corner Radius</label>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                ['pill', 'Pill'],
                                ['rounded', 'Round'],
                                ['soft', 'Soft'],
                              ] as Array<[BrandAdCorner, string]>
                            ).map(([id, lbl]) => (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setAdSettings((prev) => ({ ...prev, corner: id }))}
                                className={`px-2 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                                  adSettings.corner === id
                                    ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#04101E]'
                                    : 'bg-[#0B111E] border-slate-800 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1.5">Position</label>
                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                ['bottom-right', 'Right'],
                                ['bottom-left', 'Left'],
                              ] as Array<[BrandAdPosition, string]>
                            ).map(([id, lbl]) => (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setAdSettings((prev) => ({ ...prev, position: id }))}
                                className={`px-2 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                                  adSettings.position === id
                                    ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#04101E]'
                                    : 'bg-[#0B111E] border-slate-800 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* 6 Designer Theme Presets */}
                      <div>
                        <label className="block text-xs text-slate-400 mb-1.5">Theme Preset</label>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {adPresets.map((preset) => {
                            const selected = adSettings.preset === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() =>
                                  setAdSettings((prev) => ({
                                    ...prev,
                                    preset: preset.id as BrandAdPreset,
                                  }))
                                }
                                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                                  selected
                                    ? 'border-sky-500 bg-sky-500/10 text-slate-100'
                                    : 'border-slate-800 bg-[#0B111E] text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                <span
                                  className="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/20"
                                  style={{
                                    background: `linear-gradient(135deg, ${preset.accent1}, ${preset.accent2})`,
                                  }}
                                />
                                <span className="truncate">{preset.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Text, URL, Monogram, Custom Image */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Ad Label</label>
                          <input
                            type="text"
                            maxLength={28}
                            value={adSettings.label}
                            onChange={(e) =>
                              setAdSettings((prev) => ({ ...prev, label: e.target.value }))
                            }
                            placeholder="Vexo"
                            className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Target URL</label>
                          <input
                            type="url"
                            value={adSettings.url}
                            onChange={(e) =>
                              setAdSettings((prev) => ({ ...prev, url: e.target.value }))
                            }
                            placeholder="https://vexo-hab.lovable.app/"
                            className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            Mini Logo Text (DV / VX)
                          </label>
                          <input
                            type="text"
                            maxLength={4}
                            value={adSettings.logoText}
                            onChange={(e) =>
                              setAdSettings((prev) => ({ ...prev, logoText: e.target.value }))
                            }
                            placeholder="VX"
                            className="w-full px-3 py-2 text-xs font-mono uppercase bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          ref={adLogoInputRef}
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadAdLogo(f);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => adLogoInputRef.current?.click()}
                          disabled={uploadingAdLogo}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          {uploadingAdLogo ? 'Compressing…' : 'Upload Ad Icon (96×96)'}
                        </button>
                        {adSettings.logoDataUrl && (
                          <button
                            type="button"
                            onClick={() => setAdSettings((prev) => ({ ...prev, logoDataUrl: '' }))}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Use Monogram Instead
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {builderSection === 'ad' && (
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setBuilderSection('build')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-slate-100 hover:bg-slate-700 cursor-pointer"
                      >
                        Next: Build &amp; OTA
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </section>
                )}

                {/* Live OTA & Build */}
                {(builderSection === 'build' || builderSection === 'all') && (
                <section className="studio-surface border border-slate-800/90 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-base font-semibold text-slate-100">
                      Live Updates &amp; OTA
                    </h2>
                    <button
                      type="button"
                      onClick={() => setOtaEnabled((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                        otaEnabled
                          ? 'bg-sky-500/15 border-sky-500/70 text-sky-300'
                          : 'bg-[#0B111E] border-slate-700 text-slate-400'
                      }`}
                    >
                      {otaEnabled ? <Radio className="w-3.5 h-3.5 text-emerald-400" /> : <Power className="w-3.5 h-3.5" />}
                      {otaEnabled ? 'OTA ON' : 'OTA OFF'}
                    </button>
                  </div>

                  {otaEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          Update Mode
                        </label>
                        <select
                          value={otaUpdateMode}
                          onChange={(e) => setOtaUpdateMode(e.target.value as OtaUpdateMode)}
                          className="w-full px-3 py-2 text-xs bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                        >
                          <option value="prompt">Play Prompt</option>
                          <option value="force">Force Update</option>
                          <option value="auto">Silent Auto</option>
                        </select>
                      </div>
                      <div className="flex items-end">
                        <button
                          type="button"
                          onClick={() => setActiveTab('editor')}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          <Code2 className="w-3.5 h-3.5 text-sky-400" />
                          Open Code Editor
                        </button>
                      </div>
                    </div>
                  )}
                </section>
                )}

                {/* Primary Build & Download Bar */}
                {(builderSection === 'build' || builderSection === 'all') && (
                <section className="studio-surface border border-slate-800/90 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    Build &amp; Download APK
                  </h3>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleResetDraft}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset
                    </button>
                    {builtApkResult && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleVerifiedApkTrigger(
                            builtApkResult.downloadUrl,
                            builtApkResult.filename,
                            builtApkResult.blobUrl
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-sky-500/60 text-sky-300 hover:bg-sky-500/10 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download {builtApkResult.filename} ({formatSize(builtApkResult.sizeBytes)})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('virtual')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                      Virtual Phone
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePublishLivePreview()}
                      disabled={publishingPreview}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                      {publishingPreview ? 'Publishing…' : 'Publish Preview'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadGitHubZip()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <FolderArchive className="w-3.5 h-3.5 text-sky-400" />
                      GitHub ZIP
                    </button>
                    {builtApkResult?.otaAppId && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('console')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Server className="w-3.5 h-3.5 text-sky-400" />
                        Manage in Console
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleBuildSelfStudioApk()}
                      disabled={buildingSelfApk}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      {buildingSelfApk ? 'Packaging Vexo…' : 'Vexo Mobile APK'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBuildApk()}
                      disabled={buildingApk}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      {buildingApk ? 'Compiling APK…' : 'Build & Download APK'}
                    </button>
                  </div>
                </section>
                )}
              </div>

              {/* Right Column: Sticky Live Interactive Android Phone Preview */}
              <div className="lg:col-span-5 lg:sticky lg:top-22">
                <PhonePreviewSimulator
                  appName={appName}
                  iconDataUrl={iconDataUrl}
                  project={project}
                  adSettings={adSettings}
                  adPresets={adPresets}
                  capabilities={capabilities}
                  homeRenderBase64={homeRenderBase64}
                  insideRenderBase64={insideRenderBase64}
                  renderingCards={renderingCards}
                  onRefreshRenderedCards={() => void handleRefreshRenderedCards()}
                  onSelectPreviewEntry={handleSelectPreviewEntry}
                  onOpenVirtualPhone={() => handleOpenVirtualPhone(false)}
                  onOpenFullscreen={() => handleOpenVirtualPhone(true)}
                  onPublishPreview={() => void handlePublishLivePreview()}
                />
              </div>
            </div>
          )}

          <Suspense
            fallback={
              <div className="studio-surface border border-slate-800/90 rounded-xl p-10 flex items-center justify-center text-xs text-slate-400">
                Loading workspace…
              </div>
            }
          >
            {activeTab === 'editor' && (
              <CodeEditorWorkspace
                user={firebaseUser}
                authReady={authReady}
                appName={appName}
                project={project}
                selectedOtaAppId={lastBuiltOtaAppId}
                onSelectOtaAppId={(id) => setLastBuiltOtaAppId(id)}
                onSelectPreviewEntry={handleSelectPreviewEntry}
                onApplyCodeToStudio={handleApplyCodeToStudio}
                onLoadSampleApp={() => void handleLoadSampleApp()}
                onOpenPreview={() => setActiveTab('virtual')}
                onBuildUpdatedApk={() => void handleBuildApk()}
                buildingApk={buildingApk}
              />
            )}

            {activeTab === 'virtual' && (
              <VirtualPhoneWorkspace
                appName={appName}
                iconDataUrl={iconDataUrl}
                project={project}
                adSettings={adSettings}
                adPresets={adPresets}
                capabilities={capabilities}
                capabilityItems={capabilityItems}
                otaUpdateMode={otaUpdateMode}
                fullscreenTrigger={fullscreenTrigger}
                onLoadSampleApp={() => void handleLoadSampleApp()}
                onUploadProjectFiles={(files) => void handleUploadProjectFiles(files)}
                onSelectPreviewEntry={handleSelectPreviewEntry}
                onPublishLivePreview={() => void handlePublishLivePreview()}
                onDownloadGitHubZip={() => void handleDownloadGitHubZip()}
                publishingPreview={publishingPreview}
              />
            )}

            {activeTab === 'console' && (
              <AppConsolePanel
                user={firebaseUser}
                authReady={authReady}
                activeStudioProject={project}
                activeStudioAppName={appName}
                selectedAppIdFromBuild={lastBuiltOtaAppId}
                onLoadManagedAppToStudio={handleLoadManagedAppToStudio}
              />
            )}

            {activeTab === 'tools' && (
              <div className="space-y-6">
                {/* Dedicated Sub-Page Switcher inside Tools */}
                <div className="studio-surface border border-slate-800/90 rounded-2xl p-1.5 grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-w-2xl">
                  <button
                    type="button"
                    onClick={() => setToolsSubTab('builds')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-medium rounded-xl transition-colors cursor-pointer ${
                      toolsSubTab === 'builds'
                        ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                    }`}
                  >
                    <FolderArchive className="w-4 h-4 shrink-0" />
                    <span className="truncate">Builds</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setToolsSubTab('publish')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-medium rounded-xl transition-colors cursor-pointer ${
                      toolsSubTab === 'publish'
                        ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                    }`}
                  >
                    <Globe className="w-4 h-4 shrink-0" />
                    <span className="truncate">Live &amp; GitHub</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setToolsSubTab('inspector')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-medium rounded-xl transition-colors cursor-pointer ${
                      toolsSubTab === 'inspector'
                        ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span className="truncate">Inspector</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setToolsSubTab('telegram')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 sm:px-3 text-xs sm:text-sm font-medium rounded-xl transition-colors cursor-pointer ${
                      toolsSubTab === 'telegram'
                        ? 'bg-[#0EA5E9] text-[#04101E] font-semibold'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                    }`}
                  >
                    <Send className="w-4 h-4 shrink-0" />
                    <span className="truncate">Telegram Bot</span>
                  </button>
                </div>

                {toolsSubTab === 'builds' && (
                  <RecentBuildsPanel
                    user={firebaseUser}
                    authReady={authReady}
                    onSwitchToBuilder={() => setActiveTab('builder')}
                    onEditBuild={handleLoadBuildForEditing}
                    onImportBuildToConsole={handleImportBuildToConsole}
                  />
                )}

                {toolsSubTab === 'publish' && (
                  <LivePublishPanel
                    appName={appName}
                    sourceFilename={project?.filename || 'index.html'}
                    htmlContent={project?.previewHtml || ''}
                    iconBase64={iconBase64 || undefined}
                  />
                )}

                {toolsSubTab === 'inspector' && <ApkInspectorPanel />}

                {toolsSubTab === 'telegram' && (
                  <div className="max-w-3xl space-y-5">
                    <div className="studio-surface border border-slate-800/90 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h2 className="font-display text-lg font-semibold text-slate-100">
                          Telegram APK Bot
                        </h2>
                        <p className="text-xs text-slate-400">
                          @{botRuntime?.botUsername || telegramBotUsername} ·{' '}
                          <span
                            className={
                              botRuntime?.active
                                ? 'text-emerald-400 font-medium'
                                : mobileServerSyncState === 'cookie_gate'
                                  ? 'text-sky-300 font-medium'
                                  : 'text-amber-300'
                            }
                          >
                            {botRuntime?.active
                              ? `Active (${botRuntime.mode})`
                              : mobileServerSyncState === 'cookie_gate'
                                ? 'Offline Mobile Mode (Needs Public Server URL for remote wake)'
                                : 'Auto-wakes on open'}
                          </span>
                        </p>
                        <p className="text-xs text-slate-400">
                          Official Developer:{' '}
                          <a
                            href="https://t.me/PAPA_X_20"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-300 hover:text-sky-200 font-semibold font-mono"
                          >
                            @PAPA_X_20
                          </a>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void activateTelegramBot(false)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          <Radio className="w-3.5 h-3.5 text-emerald-400" />
                          Activate Bot
                        </button>
                        <a
                          href={`https://t.me/${botRuntime?.botUsername || telegramBotUsername}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] whitespace-nowrap shrink-0"
                        >
                          Open Bot in Telegram
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      </div>
                    </div>

                    <div className="studio-surface border border-sky-500/35 rounded-xl p-6 space-y-4">
                      <div className="space-y-1">
                        <h3 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                          <Smartphone className="w-4 h-4 text-sky-400" />
                          Vexo Mobile App (APK + Live OTA)
                        </h3>
                        <p className="text-xs text-slate-400">
                          Full Android APK with live server update push (OTA), full mobile panels &amp; permissions, and automatic Telegram Bot sync when opened.
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="url"
                          value={selfStudioUrl}
                          onChange={(e) => setSelfStudioUrl(e.target.value)}
                          placeholder="https://..."
                          className="flex-1 px-3 py-2 text-xs font-mono bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                        />
                        {isStandaloneMobile ? (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const saved = setConfiguredStudioOrigin(selfStudioUrl);
                                setSelfStudioUrl(saved);
                                void activateTelegramBot(false);
                              }}
                              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              Save URL &amp; Sync Bot
                            </button>
                            <button
                              type="button"
                              disabled={checkingStudioOta}
                              onClick={() => {
                                setCheckingStudioOta(true);
                                void triggerStudioLiveUpdateCheck(true)
                                  .then((res) => {
                                    if (!res.ok) {
                                      setStatusNotice(
                                        'Unable to reach server live update endpoint right now.'
                                      );
                                    } else if (!res.updated) {
                                      setStatusNotice(
                                        `Vexo Mobile App is already up to date (${res.version || 'latest'}).`
                                      );
                                    }
                                  })
                                  .finally(() => setCheckingStudioOta(false));
                              }}
                              className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold rounded-lg border border-sky-500/60 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${checkingStudioOta ? 'animate-spin' : ''}`} />
                              {checkingStudioOta ? 'Checking OTA…' : 'Pull Live Update'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleBuildSelfStudioApk()}
                            disabled={buildingSelfApk}
                            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg bg-gradient-to-r from-[#0EA5E9] to-[#38BDF8] text-[#04101E] hover:brightness-110 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                            {buildingSelfApk ? 'Packaging Vexo APK…' : 'Download Vexo APK'}
                          </button>
                        )}
                      </div>

                      {/* Private Host Admin Pre-Login Controls (Host ikramxtm@gmail.com Only) */}
                      <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                        {isHost ? (
                          <>
                            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={includePrivateAdminInApk}
                                onChange={(e) => setIncludePrivateAdminInApk(e.target.checked)}
                                className="rounded border-slate-600 bg-[#0B111E] text-sky-500 focus:ring-sky-500"
                              />
                              <span>
                                Pre-sign Private Admin ({activeHostEmail || HOST_EMAIL}) in downloaded APK
                              </span>
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setPairingModalError(null);
                                  setShowHostAuthModal(true);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Link Mobile App
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void revokeAllPrivateApkHostSessions()
                                    .then((n) =>
                                      setStatusNotice(
                                        `Revoked ${n} private APK session${n === 1 ? '' : 's'}.`
                                      )
                                    )
                                    .catch((err) =>
                                      setErrorBanner(
                                        err instanceof Error ? err.message : 'Unable to revoke sessions.'
                                      )
                                    );
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-400 hover:text-red-300 cursor-pointer"
                              >
                                <ShieldOff className="w-3.5 h-3.5" />
                                Revoke APK Sessions
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <span className="text-xs text-slate-400">
                              Sign in as {HOST_EMAIL} to embed your private admin access or link mobile app
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setPairingModalError(null);
                                setShowHostAuthModal(true);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              <LogIn className="w-3.5 h-3.5 text-sky-400" />
                              Admin Google Sign-In
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Suspense>
            </>
          )}

          {showHostAuthModal && (
            <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="w-full max-w-md bg-[#111827] border border-slate-700 rounded-2xl p-6 space-y-4 shadow-2xl">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-100">
                      {isStandaloneMobile ? 'Sign in with Google on Mobile' : 'Admin Google Sign-In & Mobile Link'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Host account: {HOST_EMAIL}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHostAuthModal(false)}
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {pairingModalError && (
                  <div className="bg-red-950/40 border border-red-800/60 rounded-lg px-3 py-2 text-xs text-red-200">
                    {pairingModalError}
                  </div>
                )}

                {isStandaloneMobile ? (
                  isHost ? (
                    <div className="space-y-3">
                      <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-lg p-3 text-xs text-emerald-200">
                        Signed in privately as {activeHostEmail || HOST_EMAIL}.
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void clearHostSession();
                          setShowHostAuthModal(false);
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Sign Out from This Device
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="bg-[#0B111E] border border-slate-800 rounded-xl p-3.5 space-y-2.5 text-xs text-slate-300">
                        <div>
                          1. Open Chrome on your phone to sign in with Google safely:
                        </div>
                        <a
                          href={`${(selfStudioUrl.trim() || getConfiguredStudioOrigin()).replace(/\/+$/, '')}/?pair=mobile`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Open Google Sign-In in Chrome
                        </a>
                      </div>

                      <div className="space-y-2">
                        <label className="block text-xs text-slate-300">
                          2. Enter 6-Digit Pairing Code from Chrome:
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={pairingCodeInput}
                            onChange={(e) => setPairingCodeInput(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                            placeholder="123456"
                            className="flex-1 px-3 py-2 text-center font-mono text-base tracking-[0.25em] bg-[#0B111E] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            disabled={pairingBusy || pairingCodeInput.length !== 6}
                            onClick={() => {
                              setPairingModalError(null);
                              setPairingBusy(true);
                              void redeemHostPairingCodeInMobile(pairingCodeInput)
                                .then((sess) => {
                                  setPairingCodeInput('');
                                  setShowHostAuthModal(false);
                                  setStatusNotice(`Signed in privately as ${sess.email}.`);
                                })
                                .catch((err) => {
                                  setPairingModalError(
                                    err instanceof Error ? err.message : 'Unable to link mobile app.'
                                  );
                                })
                                .finally(() => setPairingBusy(false));
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#04101E] hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            {pairingBusy ? 'Verifying…' : 'Connect'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    {!isHost ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPairingModalError(null);
                          void signInHostWithGoogleSmart().catch((err) =>
                            setPairingModalError(
                              err instanceof Error ? err.message : 'Google Sign-In blocked.'
                            )
                          );
                        }}
                        className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
                      >
                        <LogIn className="w-4 h-4" />
                        Sign in with Google ({HOST_EMAIL})
                      </button>
                    ) : (
                      <div className="space-y-3">
                        <div className="bg-emerald-950/35 border border-emerald-500/40 rounded-lg px-3 py-2 text-xs text-emerald-200">
                          Signed in as {activeHostEmail || HOST_EMAIL}
                        </div>
                        {browserPairingCode ? (
                          <div className="bg-[#0B111E] border border-sky-500/40 rounded-xl p-4 text-center space-y-2">
                            <div className="text-[11px] text-slate-400">
                              Enter this one-time code inside Vexo Mobile App (valid 5 min):
                            </div>
                            <div className="font-mono text-3xl font-bold tracking-[0.25em] text-sky-300">
                              {browserPairingCode}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(browserPairingCode).then(() => {
                                  setCopiedPairingCode(true);
                                  setTimeout(() => setCopiedPairingCode(false), 1600);
                                });
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              {copiedPairingCode ? 'Copied Code' : 'Copy Code'}
                            </button>
                          </div>
                        ) : null}
                        <button
                          type="button"
                          disabled={pairingBusy}
                          onClick={() => {
                            setPairingModalError(null);
                            setPairingBusy(true);
                            void createHostPairingCodeFromBrowser()
                              .then((res) => setBrowserPairingCode(res.code))
                              .catch((err) =>
                                setPairingModalError(
                                  err instanceof Error ? err.message : 'Unable to create code.'
                                )
                              )
                              .finally(() => setPairingBusy(false));
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          {pairingBusy
                            ? 'Generating Code…'
                            : browserPairingCode
                              ? 'Generate New 6-Digit Code'
                              : 'Generate 6-Digit Mobile Login Code'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>

        {/* Thumb-Friendly Bottom Icon Navigation Bar (Mobile & Tablet, Host-Locked) */}
        {isHost && (
          <nav
            aria-label="Primary Workspace Navigation"
            className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#070B12] border-t border-slate-800"
          >
            <div className="grid grid-cols-5 h-[62px] max-w-xl mx-auto">
              {(
                [
                  ['builder', 'Builder', Hammer],
                  ['editor', 'Editor', Code2],
                  ['virtual', 'Preview', Smartphone],
                  ['console', 'Console', Server],
                  ['tools', 'Tools', LayoutGrid],
                ] as const
              ).map(([tabId, label, Icon]) => {
                const active = activeTab === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setActiveTab(tabId)}
                    className={`relative min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      active ? 'text-[#22D3EE]' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {active && (
                      <span className="absolute top-0 w-8 h-0.5 rounded-full bg-[#22D3EE]" />
                    )}
                    <Icon className="w-5 h-5" />
                    <span className="tracking-tight leading-none">{label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </div>
    </ErrorBoundary>
  );
}

export default App;
