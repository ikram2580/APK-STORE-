import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Home, Maximize2, RefreshCw, RotateCcw, Smartphone, X } from 'lucide-react';
import {
  AdPresetSpec,
  AppCapabilitiesConfig,
  BrandAdSettings,
  LoadedProjectSource,
} from '../types/studio';

interface PhonePreviewSimulatorProps {
  appName: string;
  iconDataUrl: string;
  project: LoadedProjectSource | null;
  adSettings: BrandAdSettings;
  adPresets: AdPresetSpec[];
  capabilities: AppCapabilitiesConfig;
  homeRenderBase64?: string | null;
  insideRenderBase64?: string | null;
  renderingCards?: boolean;
  onRefreshRenderedCards?: () => void;
  onSelectPreviewEntry?: (index: number) => void;
  onOpenVirtualPhone?: () => void;
  onOpenFullscreen?: () => void;
}

type PhoneTab = 'interactive' | 'homescreen';

function resolveMonogram(logoText: string, label: string): string {
  const custom = (logoText || '').replace(/[<>&"'\\\s]+/g, '').trim();
  if (custom) return Array.from(custom).slice(0, 3).join('').toUpperCase();
  const clean = (label || 'DV').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return Array.from(words[0] || 'DV').slice(0, 2).join('').toUpperCase();
}

export function PhonePreviewSimulator({
  appName,
  iconDataUrl,
  project,
  adSettings,
  adPresets,
  capabilities,
  onSelectPreviewEntry,
  onOpenVirtualPhone,
  onOpenFullscreen,
}: PhonePreviewSimulatorProps) {
  const [phoneTab, setPhoneTab] = useState<PhoneTab>('interactive');
  const [adDismissed, setAdDismissed] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragPosRef = useRef<{ x: number; y: number } | null>(null);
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
    setAdDismissed(false);
    setDragPos(null);
  }, [adSettings.style, adSettings.position, adSettings.enabled]);

  const activePreset = useMemo(
    () => adPresets.find((p) => p.id === adSettings.preset) || adPresets[0],
    [adPresets, adSettings.preset]
  );

  const monogram = useMemo(
    () => resolveMonogram(adSettings.logoText, adSettings.label),
    [adSettings.logoText, adSettings.label]
  );

  const activeCapCount = useMemo(
    () => Object.values(capabilities).filter(Boolean).length,
    [capabilities]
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

  return (
    <div className="studio-surface border border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center p-0.5 bg-[#0B111E] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setPhoneTab('interactive')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
              phoneTab === 'interactive' ? 'bg-[#0EA5E9] text-[#04101E]' : 'text-slate-400'
            }`}
          >
            App
          </button>
          <button
            type="button"
            onClick={() => setPhoneTab('homescreen')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
              phoneTab === 'homescreen' ? 'bg-[#0EA5E9] text-[#04101E]' : 'text-slate-400'
            }`}
          >
            Home
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {onOpenVirtualPhone && (
            <button
              type="button"
              onClick={onOpenVirtualPhone}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 text-sky-400" />
              Phone
            </button>
          )}
          {onOpenFullscreen && (
            <button
              type="button"
              onClick={onOpenFullscreen}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              Fullscreen
            </button>
          )}
        </div>
      </div>

      {/* Automatic Multi-File / Multi-Screen Mini Phone Previews */}
      {previewEntries.length > 1 && (
        <div className="bg-[#0B111E] border border-slate-800 rounded-xl p-3 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">
              {previewEntries.length} Apps Detected · Tap to open big screen
            </span>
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
                    setPhoneTab('interactive');
                  }}
                  className={`group flex flex-col items-center p-2 rounded-xl border transition-all cursor-pointer ${
                    selected
                      ? 'border-sky-400 bg-sky-500/10 ring-1 ring-sky-400/40'
                      : 'border-slate-800 bg-[#111827] hover:border-slate-600'
                  }`}
                >
                  {/* Mini Phone Chassis */}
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

      {/* Compact Realistic Android Device Frame */}
      <div className="mx-auto w-full max-w-[305px]">
        <div className="rounded-[34px] bg-gradient-to-b from-[#2A3955] to-[#0B111E] p-[3px] shadow-[0_18px_45px_rgba(14,165,233,0.12)]">
          <div className="rounded-[31px] bg-[#060913] border border-slate-800 p-2">
            <div className="bg-[#0B111E] rounded-t-[23px] border-b border-slate-800/70 px-4 py-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
              <span>12:30</span>
              <div className="w-2.5 h-2.5 rounded-full bg-black border border-slate-700" />
              <span>5G · 94%</span>
            </div>

            <div
              ref={viewportRef}
              onPointerMove={(e) => moveDrag(e.clientX, e.clientY)}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="relative w-full h-[520px] max-h-[60vh] bg-[#091021] overflow-hidden select-none"
            >
              {phoneTab === 'interactive' && (
                <>
                  {project ? (
                    isWebsiteEmbed ? (
                      <iframe
                        key={`web-${frameKey}-${project.websiteUrl}`}
                        src={project.websiteUrl}
                        title={`${appName || 'App'} Live Preview`}
                        className="w-full h-full border-0 bg-white"
                        allow="microphone; camera; geolocation; fullscreen; clipboard-write"
                      />
                    ) : (
                      <iframe
                        key={`src-${frameKey}-${project.filename}-${activeEntryIdx}`}
                        srcDoc={project.previewHtml}
                        title={`${appName || 'App'} Preview`}
                        sandbox="allow-scripts allow-forms allow-modals allow-same-origin allow-popups"
                        className="w-full h-full border-0 bg-white"
                      />
                    )
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center px-6 text-center space-y-2 bg-[#0D1526]">
                      <Smartphone className="w-8 h-8 text-sky-400" />
                      <p className="text-xs font-medium text-slate-300">Upload Code to Preview</p>
                    </div>
                  )}

                  {adSettings.enabled && !adDismissed && activePreset && (
                    <div
                      ref={badgeRef}
                      onPointerDown={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        startDrag(e.clientX, e.clientY);
                      }}
                      style={{
                        position: 'absolute',
                        zIndex: 30,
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
                              padding: '6px 9px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '7px',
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
                            <span className="font-black text-white pointer-events-none text-sm">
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
                              className="w-4 h-4 rounded shrink-0 flex items-center justify-center overflow-hidden text-[9px] font-black text-white"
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
                            className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}

              {phoneTab === 'homescreen' && (
                <div className="h-full flex flex-col justify-between p-5 bg-gradient-to-b from-[#0F1B33] via-[#0B1325] to-[#080E1B]">
                  <div className="text-center pt-4">
                    <div className="text-3xl font-display font-semibold tabular-nums text-slate-100">
                      12:30
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-3 my-auto">
                    <button
                      type="button"
                      onClick={() => setPhoneTab('interactive')}
                      className="flex flex-col items-center gap-1.5 group cursor-pointer"
                    >
                      <div className="w-12 h-12 rounded-2xl overflow-hidden border border-sky-400/60 bg-slate-900 flex items-center justify-center group-hover:scale-105 transition-transform">
                        {iconDataUrl ? (
                          <img
                            src={iconDataUrl}
                            alt={appName || 'App Icon'}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="font-display font-bold text-base text-sky-400">
                            {(appName || 'A').slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <span className="text-[10.5px] font-medium text-slate-100 truncate max-w-[64px]">
                        {appName || 'My App'}
                      </span>
                    </button>

                    {['Files', 'Browser', 'Gallery', 'Camera', 'Clock', 'Messages', 'Settings'].map(
                      (lbl) => (
                        <div key={lbl} className="flex flex-col items-center gap-1.5 opacity-60">
                          <div className="w-12 h-12 rounded-2xl border border-slate-700/60 bg-slate-800/80 flex items-center justify-center text-xs font-semibold text-slate-300">
                            {lbl.slice(0, 2)}
                          </div>
                          <span className="text-[10.5px] text-slate-400 truncate max-w-[62px]">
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
            </div>

            <div className="flex items-center justify-around px-6 py-2 bg-[#0B111E] rounded-b-[26px] border-t border-slate-800/70 text-slate-400">
              <button
                type="button"
                onClick={() => setPhoneTab('homescreen')}
                className="p-1.5 hover:text-slate-100 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPhoneTab('homescreen')}
                className="p-1.5 hover:text-slate-100 cursor-pointer"
              >
                <Home className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPhoneTab('interactive');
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

      <div className="flex items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
        <span>
          {project?.fileCount ?? 0} files · {activeCapCount} permissions
        </span>
        {(adDismissed || dragPos) && (
          <button
            type="button"
            onClick={() => {
              setAdDismissed(false);
              setDragPos(null);
            }}
            className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset Ad
          </button>
        )}
      </div>
    </div>
  );
}
