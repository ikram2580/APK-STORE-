import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpCircle,
  Check,
  Download,
  Home,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  AdPresetSpec,
  AppCapabilitiesConfig,
  BrandAdSettings,
  CapabilityItem,
  CapabilityKey,
  LoadedProjectSource,
  OtaUpdateMode,
} from '../types/studio';

interface VirtualPhoneWorkspaceProps {
  appName: string;
  iconDataUrl: string;
  project: LoadedProjectSource | null;
  adSettings: BrandAdSettings;
  adPresets: AdPresetSpec[];
  capabilities: AppCapabilitiesConfig;
  capabilityItems: CapabilityItem[];
  otaUpdateMode: OtaUpdateMode;
  fullscreenTrigger?: number;
  onLoadSampleApp: () => void;
  onUploadProjectFiles?: (files: FileList | File[]) => void;
  onSelectPreviewEntry?: (index: number) => void;
}

type PhoneScreenMode = 'app' | 'launcher';

function resolveMonogram(logoText: string, label: string): string {
  const custom = (logoText || '').replace(/[<>&"'\\\s]+/g, '').trim();
  if (custom) return Array.from(custom).slice(0, 3).join('').toUpperCase();
  const clean = (label || 'VX').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return Array.from(words[0] || 'VX').slice(0, 2).join('').toUpperCase();
}

function formatClock(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function VirtualPhoneWorkspace({
  appName,
  iconDataUrl,
  project,
  adSettings,
  adPresets,
  capabilities,
  capabilityItems,
  otaUpdateMode,
  fullscreenTrigger = 0,
  onLoadSampleApp,
  onUploadProjectFiles,
  onSelectPreviewEntry,
}: VirtualPhoneWorkspaceProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [screenMode, setScreenMode] = useState<PhoneScreenMode>('app');
  const [networkOnline, setNetworkOnline] = useState(true);
  const [frameKey, setFrameKey] = useState(0);
  const [clockTime, setClockTime] = useState(() => formatClock());

  const [permissionPromptKey, setPermissionPromptKey] = useState<CapabilityKey | null>(null);
  const [showUpdatePrompt, setShowUpdatePrompt] = useState(false);

  const [adDismissed, setAdDismissed] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragPosRef = useRef<{ x: number; y: number } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, originX: 0, originY: 0 });

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (fullscreenTrigger > 0) {
      setScreenMode('app');
      setIsFullscreen(true);
    }
  }, [fullscreenTrigger]);

  useEffect(() => {
    const id = setInterval(() => setClockTime(formatClock()), 20_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setAdDismissed(false);
    setDragPos(null);
  }, [adSettings.style, adSettings.position, adSettings.enabled, isFullscreen]);

  const activePreset = useMemo(
    () => adPresets.find((p) => p.id === adSettings.preset) || adPresets[0],
    [adPresets, adSettings.preset]
  );

  const monogram = useMemo(
    () => resolveMonogram(adSettings.logoText, adSettings.label),
    [adSettings.logoText, adSettings.label]
  );

  const enabledCaps = useMemo(
    () => capabilityItems.filter((item) => capabilities[item.key]),
    [capabilityItems, capabilities]
  );

  const isWebsiteEmbed =
    project?.kind === 'website' && project.websiteMode !== 'redirect' && Boolean(project.websiteUrl);
  const previewEntries = project?.previewEntries || [];
  const activeEntryIdx = project?.activeEntryIndex ?? 0;

  const startDrag = (clientX: number, clientY: number) => {
    const vp = viewportRef.current;
    const badge = badgeRef.current;
    if (!vp || !badge) return;
    const vpRect = vp.getBoundingClientRect();
    const bRect = badge.getBoundingClientRect();
    dragStateRef.current = {
      active: true,
      moved: false,
      startX: clientX,
      startY: clientY,
      originX: bRect.left - vpRect.left,
      originY: bRect.top - vpRect.top,
    };
  };

  const moveDrag = (clientX: number, clientY: number) => {
    const st = dragStateRef.current;
    if (!st.active) return;
    const dx = clientX - st.startX;
    const dy = clientY - st.startY;
    if (!st.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    st.moved = true;
    const vp = viewportRef.current;
    const badge = badgeRef.current;
    if (!vp || !badge) return;
    const maxX = Math.max(8, vp.clientWidth - badge.offsetWidth - 8);
    const maxY = Math.max(8, vp.clientHeight - badge.offsetHeight - 8);
    pendingDragPosRef.current = {
      x: Math.max(8, Math.min(maxX, Math.round(st.originX + dx))),
      y: Math.max(8, Math.min(maxY, Math.round(st.originY + dy))),
    };
    if (dragRafRef.current === null) {
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = null;
        if (pendingDragPosRef.current) {
          setDragPos(pendingDragPosRef.current);
        }
      });
    }
  };

  const endDrag = () => {
    dragStateRef.current.active = false;
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    if (pendingDragPosRef.current) {
      setDragPos(pendingDragPosRef.current);
      pendingDragPosRef.current = null;
    }
  };

  const cornerRadiusCss =
    adSettings.corner === 'rounded'
      ? '14px'
      : adSettings.corner === 'soft'
        ? '8px'
        : adSettings.style === 'mini_logo'
          ? '50%'
          : '999px';

  const hasCustomMark = Boolean(adSettings.logoDataUrl || adSettings.logoText.trim());
  const activePromptItem = permissionPromptKey
    ? capabilityItems.find((c) => c.key === permissionPromptKey) || null
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main Realistic Android Phone Stage */}
      <div className="lg:col-span-7 studio-surface border border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-slate-100 truncate">
            {appName || 'App Preview'}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onUploadProjectFiles && (
              <>
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  accept=".zip,.html,.htm,.css,.js,.json,.png,.jpg,.jpeg,.webp,.svg"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      onUploadProjectFiles(e.target.files);
                      setScreenMode('app');
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700/80 bg-[#0D1526] text-slate-200 hover:border-sky-500/60 hover:text-white transition-all cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-sky-400" />
                  Upload
                </button>
              </>
            )}

            <div className="flex items-center p-0.5 bg-[#090E1A] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setScreenMode('app')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  screenMode === 'app' ? 'bg-[#0EA5E9] text-[#04101E]' : 'text-slate-400'
                }`}
              >
                App
              </button>
              <button
                type="button"
                onClick={() => setScreenMode('launcher')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  screenMode === 'launcher' ? 'bg-[#0EA5E9] text-[#04101E]' : 'text-slate-400'
                }`}
              >
                Home
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setScreenMode('app');
                setFrameKey((k) => k + 1);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700/80 text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setScreenMode('app');
                setIsFullscreen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#0EA5E9] to-[#38BDF8] text-[#04101E] shadow-md shadow-sky-500/20 hover:brightness-110 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              Fullscreen
            </button>
          </div>
        </div>

        {/* Multiple Detected Apps / Screens Mini Phones */}
        {previewEntries.length > 1 && (
          <div className="bg-[#090E1A] border border-slate-800 rounded-xl p-3 space-y-2.5">
            <div className="text-xs font-semibold text-sky-300">
              {previewEntries.length} Apps Detected
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {previewEntries.map((entry, idx) => {
                const selected = idx === activeEntryIdx;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      onSelectPreviewEntry?.(idx);
                      setScreenMode('app');
                    }}
                    className={`flex flex-col items-center p-2 rounded-xl border transition-all cursor-pointer ${
                      selected
                        ? 'border-sky-400 bg-sky-500/10 ring-1 ring-sky-400/40'
                        : 'border-slate-800 bg-[#111827] hover:border-slate-600'
                    }`}
                  >
                    <div className="w-[108px] rounded-[18px] bg-[#1E293B] p-[2px] shadow-lg">
                      <div className="rounded-[16px] bg-[#050811] p-1">
                        <div className="h-3 bg-[#0B111E] rounded-t-[11px] flex items-center justify-center">
                          <div className="w-1.5 h-1.5 rounded-full bg-black border border-slate-700" />
                        </div>
                        <div className="relative w-[96px] h-[168px] overflow-hidden bg-white rounded-b-[11px]">
                          <iframe
                            srcDoc={entry.previewHtml}
                            sandbox={selected ? 'allow-scripts allow-same-origin' : ''}
                            loading="lazy"
                            title={entry.label}
                            tabIndex={-1}
                            className="w-[320px] h-[560px] border-0 origin-top-left pointer-events-none"
                            style={{ transform: 'scale(0.3)' }}
                          />
                          {selected && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#0EA5E9] text-[#04101E] flex items-center justify-center shadow">
                              <Check className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`mt-1.5 text-[11px] font-medium truncate max-w-[110px] ${
                        selected ? 'text-sky-300' : 'text-slate-300'
                      }`}
                    >
                      {entry.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Compact Balanced Android Phone */}
        <div className="flex justify-center py-1">
          <div className="w-full max-w-[310px] sm:max-w-[320px]">
            <div className="rounded-[36px] bg-gradient-to-b from-[#2A3955] via-[#121A2B] to-[#0B111E] p-[3px] shadow-[0_18px_45px_rgba(14,165,233,0.14)]">
              <div className="rounded-[33px] bg-[#050811] border border-slate-800 p-2">
                {/* Status Bar & Punch-Hole Camera */}
                <div className="bg-[#0B111E] rounded-t-[24px] border-b border-slate-800/80 px-4 py-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-200">
                  <span>{clockTime}</span>
                  <div className="w-2.5 h-2.5 rounded-full bg-black border border-slate-700" />
                  <button
                    type="button"
                    onClick={() => setNetworkOnline((v) => !v)}
                    className="inline-flex items-center gap-1 hover:text-sky-400 cursor-pointer"
                  >
                    {networkOnline ? (
                      <Wifi className="w-3 h-3 text-sky-400" />
                    ) : (
                      <WifiOff className="w-3 h-3 text-amber-400" />
                    )}
                    <span>{networkOnline ? '5G' : 'Offline'}</span>
                  </button>
                </div>

                {/* Screen Viewport (Compact Realistic Ratio) */}
                <div
                  ref={viewportRef}
                  onPointerMove={(e) => moveDrag(e.clientX, e.clientY)}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  className="relative w-full h-[530px] sm:h-[545px] max-h-[65vh] bg-[#091021] overflow-hidden select-none"
                >
                  {screenMode === 'launcher' && (
                    <div className="h-full flex flex-col justify-between p-5 bg-gradient-to-b from-[#0F1B33] via-[#0B1325] to-[#080E1B]">
                      <div className="text-center pt-4 space-y-1">
                        <div className="text-4xl font-display font-semibold tabular-nums text-slate-100">
                          {clockTime}
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-3 my-auto">
                        <button
                          type="button"
                          onClick={() => setScreenMode('app')}
                          className="flex flex-col items-center gap-1.5 group cursor-pointer"
                        >
                          <div className="w-13 h-13 rounded-2xl overflow-hidden border border-sky-400/70 bg-slate-900 flex items-center justify-center group-hover:scale-105 transition-transform">
                            {iconDataUrl ? (
                              <img
                                src={iconDataUrl}
                                alt={appName || 'App Icon'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="font-display font-bold text-base text-sky-400">
                                {(appName || 'VX').slice(0, 2).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] font-medium text-slate-100 truncate max-w-[66px]">
                            {appName || 'My App'}
                          </span>
                        </button>

                        {['Files', 'Browser', 'Gallery', 'Camera', 'Clock', 'Messages', 'Settings'].map(
                          (lbl) => (
                            <div key={lbl} className="flex flex-col items-center gap-1.5 opacity-60">
                              <div className="w-13 h-13 rounded-2xl border border-slate-700/60 bg-slate-800/80 flex items-center justify-center text-xs font-semibold text-slate-300">
                                {lbl.slice(0, 2)}
                              </div>
                              <span className="text-[11px] text-slate-400 truncate max-w-[64px]">
                                {lbl}
                              </span>
                            </div>
                          )
                        )}
                      </div>

                      <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-2.5 flex items-center justify-around">
                        {['Phone', 'Chat', 'Chrome', 'Camera'].map((dock) => (
                          <div
                            key={dock}
                            className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/60 flex items-center justify-center text-[10px] font-medium text-slate-300"
                          >
                            {dock.slice(0, 2)}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {screenMode === 'app' && (
                    <>
                      {!networkOnline && project?.kind === 'website' ? (
                        <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3 bg-[#0B111E]">
                          <WifiOff className="w-8 h-8 text-amber-400" />
                          <p className="text-sm font-medium text-slate-200">Device Offline</p>
                          <button
                            type="button"
                            onClick={() => setNetworkOnline(true)}
                            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] cursor-pointer"
                          >
                            Reconnect 5G
                          </button>
                        </div>
                      ) : project ? (
                        isWebsiteEmbed ? (
                          <iframe
                            key={`vp-web-${frameKey}-${project.websiteUrl}`}
                            src={project.websiteUrl}
                            title={`${appName || 'App'} Phone`}
                            className="w-full h-full border-0 bg-white"
                            allow="microphone; camera; geolocation; fullscreen; clipboard-write"
                          />
                        ) : (
                          <iframe
                            key={`vp-src-${frameKey}-${project.filename}`}
                            srcDoc={project.previewHtml}
                            title={`${appName || 'App'} Phone`}
                            sandbox="allow-scripts allow-forms allow-modals allow-same-origin allow-popups"
                            className="w-full h-full border-0 bg-white"
                          />
                        )
                      ) : (
                        <div className="h-full flex flex-col items-center justify-center px-6 text-center space-y-4 bg-[#0D1526]">
                          <Smartphone className="w-9 h-9 text-sky-400" />
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {onUploadProjectFiles && (
                              <button
                                type="button"
                                onClick={() => uploadInputRef.current?.click()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                Upload Code
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={onLoadSampleApp}
                              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              Demo App
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Draggable Ad Widget */}
                      {adSettings.enabled && !adDismissed && activePreset && project && (
                        <div
                          ref={badgeRef}
                          onPointerDown={(e) => {
                            if ((e.target as HTMLElement).closest('button')) return;
                            startDrag(e.clientX, e.clientY);
                          }}
                          style={{
                            position: 'absolute',
                            zIndex: 20,
                            ...(dragPos
                              ? { left: `${dragPos.x}px`, top: `${dragPos.y}px` }
                              : adSettings.style === 'banner'
                                ? { left: '10px', right: '10px', bottom: '12px' }
                                : adSettings.position === 'bottom-left'
                                  ? { left: '12px', bottom: '12px' }
                                  : { right: '12px', bottom: '12px' }),
                            ...(adSettings.style === 'mini_logo'
                              ? {
                                  width: '44px',
                                  height: '44px',
                                  borderRadius: cornerRadiusCss,
                                  background: `linear-gradient(135deg, ${activePreset.accent1}, ${activePreset.accent2})`,
                                  border: `1.5px solid ${activePreset.borderSvg}`,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  boxShadow: '0 8px 20px rgba(0,0,0,0.45)',
                                }
                              : {
                                  borderRadius: cornerRadiusCss,
                                  background: activePreset.bgSvg,
                                  border: `1px solid ${activePreset.borderSvg}`,
                                  color: activePreset.textColor,
                                  padding: '6px 10px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '8px',
                                  boxShadow: '0 6px 18px rgba(0,0,0,0.42)',
                                }),
                            cursor: 'grab',
                            touchAction: 'none',
                          }}
                        >
                          {adSettings.style === 'mini_logo' ? (
                            <>
                              {adSettings.logoDataUrl ? (
                                <img
                                  src={adSettings.logoDataUrl}
                                  alt={adSettings.label || 'Ad icon'}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover pointer-events-none"
                                  style={{ borderRadius: 'inherit' }}
                                />
                              ) : (
                                <span className="font-black text-white text-sm pointer-events-none">
                                  {monogram}
                                </span>
                              )}
                              <button
                                type="button"
                                aria-label="Close Ad"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAdDismissed(true);
                                }}
                                style={{
                                  background: activePreset.bgSvg,
                                  border: `1px solid ${activePreset.borderSvg}`,
                                  color: activePreset.textColor,
                                }}
                                className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-4 h-4 rounded shrink-0 flex items-center justify-center text-[9px] font-black text-white overflow-hidden"
                                  style={{
                                    background: `linear-gradient(135deg, ${activePreset.accent1}, ${activePreset.accent2})`,
                                  }}
                                >
                                  {adSettings.logoDataUrl ? (
                                    <img
                                      src={adSettings.logoDataUrl}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : hasCustomMark ? (
                                    monogram
                                  ) : (
                                    'V'
                                  )}
                                </span>
                                <span className="text-[11px] font-bold truncate max-w-[140px]">
                                  {adSettings.label || 'VEXO STUDIO'}
                                </span>
                              </div>
                              <button
                                type="button"
                                aria-label="Close Ad"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAdDismissed(true);
                                }}
                                style={{
                                  background: activePreset.closeBgCss,
                                  color: activePreset.closeColor,
                                }}
                                className="w-4 h-4 rounded-full flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* Android Runtime Permission Dialog */}
                  {activePromptItem && (
                    <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-center justify-center p-5">
                      <div className="w-full max-w-[280px] rounded-2xl bg-[#111827] border border-slate-700 p-5 space-y-4 text-center shadow-2xl">
                        <ShieldCheck className="w-7 h-7 text-sky-400 mx-auto" />
                        <div className="text-sm font-semibold text-slate-100">
                          Allow {appName || 'App'} to access {activePromptItem.shortLabel}?
                        </div>
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => setPermissionPromptKey(null)}
                            className="w-full py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] cursor-pointer"
                          >
                            While using the app
                          </button>
                          <button
                            type="button"
                            onClick={() => setPermissionPromptKey(null)}
                            className="w-full py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 cursor-pointer"
                          >
                            Don&apos;t allow
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Play OTA Update Bottom Sheet */}
                  {showUpdatePrompt && (
                    <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-end p-4">
                      <div className="w-full rounded-2xl bg-[#111827] border border-slate-700 p-4 space-y-3 shadow-2xl">
                        <div className="flex items-center gap-2 text-sky-400 text-sm font-semibold">
                          <ArrowUpCircle className="w-4 h-4" />
                          Update Available
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setShowUpdatePrompt(false);
                              setFrameKey((k) => k + 1);
                            }}
                            className="flex-1 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] cursor-pointer"
                          >
                            Install Update
                          </button>
                          {otaUpdateMode !== 'force' && (
                            <button
                              type="button"
                              onClick={() => setShowUpdatePrompt(false)}
                              className="px-3 py-2 text-xs rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
                            >
                              Later
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Android Navigation Bar */}
                <div className="bg-[#0B111E] rounded-b-[26px] border-t border-slate-800/80 px-8 py-2 flex items-center justify-between text-slate-400">
                  <button
                    type="button"
                    title="Back"
                    onClick={() => setScreenMode('launcher')}
                    className="p-1.5 hover:text-slate-100 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    title="Home"
                    onClick={() => setScreenMode('launcher')}
                    className="p-1.5 hover:text-slate-100 cursor-pointer"
                  >
                    <Home className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    title="Reload App"
                    onClick={() => {
                      setScreenMode('app');
                      setFrameKey((k) => k + 1);
                    }}
                    className="p-1.5 hover:text-slate-100 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Streamlined Device & Permissions Controls */}
      <div className="lg:col-span-5 space-y-4">
        <div className="studio-surface border border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium">Device Connection</span>
            <button
              type="button"
              onClick={() => setNetworkOnline((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                networkOnline
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                  : 'border-amber-600/60 bg-amber-950/40 text-amber-300'
              }`}
            >
              {networkOnline ? '5G Online' : 'Offline'}
            </button>
          </div>

          {(adDismissed || dragPos) && (
            <button
              type="button"
              onClick={() => {
                setAdDismissed(false);
                setDragPos(null);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-sky-400 hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Ad Widget
            </button>
          )}
        </div>

        <div className="studio-surface border border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-100">Permissions &amp; OTA</span>
            <button
              type="button"
              onClick={() => {
                setScreenMode('app');
                setShowUpdatePrompt(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-500/50 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Test Update
            </button>
          </div>

          {enabledCaps.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {enabledCaps.map((cap) => (
                <button
                  key={cap.key}
                  type="button"
                  onClick={() => {
                    setScreenMode('app');
                    setPermissionPromptKey(cap.key);
                  }}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-800 bg-[#090E1A] text-slate-200 hover:border-sky-500/60 text-left cursor-pointer truncate"
                >
                  {cap.shortLabel}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* True Fullscreen App Preview */}
      {isFullscreen && (
        <div className="fixed inset-0 z-50 bg-[#050811] flex flex-col">
          <div className="h-12 bg-[#0B111E] border-b border-slate-800 px-3 sm:px-5 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
              {appName || 'App Preview'}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setFrameKey((k) => k + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reload
              </button>
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                Exit Fullscreen
              </button>
            </div>
          </div>

          <div className="relative flex-1 w-full bg-[#091021] overflow-hidden">
            {project ? (
              isWebsiteEmbed ? (
                <iframe
                  key={`fs-web-${frameKey}-${project.websiteUrl}`}
                  src={project.websiteUrl}
                  title={`${appName || 'App'} Fullscreen`}
                  className="w-full h-full border-0 bg-white"
                  allow="microphone; camera; geolocation; fullscreen; clipboard-write"
                />
              ) : (
                <iframe
                  key={`fs-src-${frameKey}-${project.filename}`}
                  srcDoc={project.previewHtml}
                  title={`${appName || 'App'} Fullscreen`}
                  sandbox="allow-scripts allow-forms allow-modals allow-same-origin allow-popups"
                  className="w-full h-full border-0 bg-white"
                />
              )
            ) : (
              <div className="h-full flex flex-col items-center justify-center px-6 text-center space-y-4">
                <Smartphone className="w-10 h-10 text-sky-400" />
                <button
                  type="button"
                  onClick={onLoadSampleApp}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] cursor-pointer"
                >
                  Load Demo App
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
