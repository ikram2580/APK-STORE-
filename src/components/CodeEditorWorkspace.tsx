import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Globe,
  Hammer,
  Redo2,
  Replace,
  Save,
  Search,
  Share2,
  Sparkles,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { HOST_EMAIL } from '../lib/firebase';
import {
  getHostAuthHeaders,
  isHostAuthenticated,
  signInHostWithGoogleSmart,
  subscribeHostSession,
} from '../lib/hostAuth';
import { syncManagedAppToFirestore } from '../lib/otaFirestoreSync';
import { LivePublishPanel } from './LivePublishPanel';
import {
  LoadedProjectSource,
  ManagedAppDetail,
  ManagedAppSummary,
  OtaUpdateMode,
} from '../types/studio';

interface CodeEditorWorkspaceProps {
  user: User | null;
  authReady: boolean;
  appName: string;
  project: LoadedProjectSource | null;
  selectedOtaAppId: string | null;
  onSelectOtaAppId: (appId: string) => void;
  onSelectPreviewEntry?: (index: number) => void;
  onApplyCodeToStudio: (nextCode: string, filename?: string, nextAppName?: string) => void;
  onLoadSampleApp: () => void;
  onOpenPreview: () => void;
  onBuildUpdatedApk: () => void;
  buildingApk: boolean;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Lightweight deterministic HTML/CSS/JS syntax tokenizer producing colored React spans.
 * Preserves exact monospace character positions so overlay highlights match <textarea> caret 1:1.
 */
function highlightCodeLine(line: string): React.ReactNode {
  if (!line) return '\u00A0';

  const tokenRegex =
    /(<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|<\/?[a-zA-Z0-9:-]+|\b(?:const|let|var|function|return|if|else|for|while|async|await|import|export|from|new|true|false|null|undefined|document|window)\b|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s)?\b)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const tok = match[0];
    let cls = 'text-slate-100';
    if (tok.startsWith('<!--') || tok.startsWith('/*') || tok.startsWith('//')) {
      cls = 'text-slate-500 italic';
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      cls = 'text-emerald-300';
    } else if (tok.startsWith('<')) {
      cls = 'text-sky-400';
    } else if (tok.startsWith('#') || /^\d/.test(tok)) {
      cls = 'text-rose-300';
    } else {
      cls = 'text-violet-300';
    }
    nodes.push(
      <span key={keyIdx++} className={cls}>
        {tok}
      </span>
    );
    lastIndex = match.index + tok.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes;
}

export function CodeEditorWorkspace({
  user,
  authReady,
  appName,
  project,
  selectedOtaAppId,
  onSelectOtaAppId,
  onSelectPreviewEntry,
  onApplyCodeToStudio,
  onLoadSampleApp,
  onOpenPreview,
  onBuildUpdatedApk,
  buildingApk,
}: CodeEditorWorkspaceProps) {
  const [codeDraft, setCodeDraft] = useState('');
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [appTitleDraft, setAppTitleDraft] = useState(appName);

  const [fontSizePx, setFontSizePx] = useState(13);
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1 });
  const [copied, setCopied] = useState(false);

  const [showPublishBar, setShowPublishBar] = useState(false);
  const [showLivePublish, setShowLivePublish] = useState(false);
  const [managedApps, setManagedApps] = useState<ManagedAppSummary[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [bumpKind, setBumpKind] = useState<'patch' | 'minor' | 'major'>('patch');
  const [updateMode, setUpdateMode] = useState<OtaUpdateMode>('prompt');
  const [releaseNotes, setReleaseNotes] = useState('Updated UI & features');
  const [publishing, setPublishing] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const livePublishSectionRef = useRef<HTMLDivElement>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightLayerRef = useRef<HTMLDivElement>(null);
  const lastUndoPushRef = useRef<number>(0);
  const scrollRafRef = useRef<number | null>(null);

  const [, setHostSessionTick] = useState(0);
  useEffect(() => subscribeHostSession(() => setHostSessionTick((n) => n + 1)), []);

  const isHost = isHostAuthenticated(user);

  useEffect(() => {
    setAppTitleDraft(appName);
  }, [appName]);

  useEffect(() => {
    if (project?.previewHtml) {
      setCodeDraft(project.previewHtml);
      setUndoStack([]);
      setRedoStack([]);
      lastUndoPushRef.current = 0;
    }
  }, [project?.filename, project?.previewHtml]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const applyEdit = useCallback(
    (nextValue: string, immediate = false) => {
      if (nextValue === codeDraft) return;
      const now = Date.now();
      const largeDelta = Math.abs(nextValue.length - codeDraft.length) > 16;
      if (immediate || largeDelta || now - lastUndoPushRef.current > 450) {
        setUndoStack((prev) => [...prev.slice(-49), codeDraft]);
        lastUndoPushRef.current = now;
      }
      setRedoStack([]);
      setCodeDraft(nextValue);
    },
    [codeDraft]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r, codeDraft]);
      setCodeDraft(previous);
      return prev.slice(0, -1);
    });
  }, [codeDraft]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, codeDraft]);
      setCodeDraft(next);
      return prev.slice(0, -1);
    });
  }, [codeDraft]);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    return getHostAuthHeaders();
  }, []);

  const fetchManagedApps = useCallback(async () => {
    if (!isHost) return;
    setLoadingApps(true);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/studio/apps', { headers });
      if (resp.ok) {
        const data = await resp.json();
        const list = Array.isArray(data.apps) ? (data.apps as ManagedAppSummary[]) : [];
        setManagedApps(list);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingApps(false);
    }
  }, [authHeaders, isHost]);

  useEffect(() => {
    void fetchManagedApps();
  }, [fetchManagedApps]);

  const handleLoadFromManagedApp = async (appId: string) => {
    if (!appId || !isHost) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/studio/apps/${encodeURIComponent(appId)}`, { headers });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not load app source.');
      const detail = data as ManagedAppDetail;
      const loadedCode = detail.editableSource.codeText || detail.editableSource.previewHtml || '';
      setCodeDraft(loadedCode);
      setUndoStack([]);
      setRedoStack([]);
      setAppTitleDraft(detail.app.appName);
      setUpdateMode(detail.app.updateMode);
      onSelectOtaAppId(detail.app.appId);
      onApplyCodeToStudio(loadedCode, detail.app.sourceFilename || 'index.html', detail.app.appName);
      setStatusMsg(`Loaded ${detail.app.appName} (v${detail.app.currentVersionName})`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load app.');
    }
  };

  const handleUploadCodeFile = async (file: File) => {
    setErrorMsg(null);
    if (!/\.(?:html?|txt|css|js)$/i.test(file.name)) {
      setErrorMsg('Upload an .html, .htm, .js, .css, or .txt file.');
      return;
    }
    const txt = await file.text();
    applyEdit(txt, true);
    onApplyCodeToStudio(txt, file.name, appTitleDraft.trim() || appName);
    setStatusMsg(`Loaded ${file.name}`);
  };

  const handleSaveDraft = () => {
    if (!codeDraft.trim()) {
      setErrorMsg('Editor is empty.');
      return;
    }
    setErrorMsg(null);
    onApplyCodeToStudio(
      codeDraft,
      project?.filename || 'index.html',
      appTitleDraft.trim() || appName
    );
    setStatusMsg('Saved code.');
  };

  const handleDownloadHtml = () => {
    if (!codeDraft.trim()) {
      setErrorMsg('Editor is empty.');
      return;
    }
    const cleanFile = (project?.filename || 'index.html').replace(/\.zip$/i, '.html');
    const finalName = /\.html?$/i.test(cleanFile) ? cleanFile : `${cleanFile}.html`;
    const blob = new Blob([codeDraft], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = finalName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMsg(`Downloaded ${finalName}`);
  };

  const handleOpenSeparatePreview = () => {
    if (codeDraft.trim()) {
      onApplyCodeToStudio(
        codeDraft,
        project?.filename || 'index.html',
        appTitleDraft.trim() || appName
      );
    }
    onOpenPreview();
  };

  const handleToggleLivePublish = () => {
    if (codeDraft.trim()) {
      onApplyCodeToStudio(
        codeDraft,
        project?.filename || 'index.html',
        appTitleDraft.trim() || appName
      );
    }
    setShowLivePublish((prev) => {
      const next = !prev;
      if (next) {
        setTimeout(() => {
          livePublishSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 60);
      }
      return next;
    });
  };

  const handleSaveAndPushUpdate = async () => {
    if (!codeDraft.trim()) {
      setErrorMsg('Editor is empty.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);

    if (!isHost) {
      try {
        const result = await signInHostWithGoogleSmart();
        if (result === 'opened_mobile_modal') {
          setErrorMsg('Complete Google sign-in via your phone browser code popup.');
          return;
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Google Sign-In required.');
        return;
      }
    }

    setPublishing(true);
    try {
      onApplyCodeToStudio(
        codeDraft,
        project?.filename || 'index.html',
        appTitleDraft.trim() || appName
      );
      const headers = await authHeaders();
      let targetAppId = selectedOtaAppId;

      if (!targetAppId) {
        const createResp = await fetch('/api/studio/apps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            appName: appTitleDraft.trim() || appName || 'Live App',
            filename: 'index.html',
            codeText: codeDraft,
            updateMode,
            releaseNotes: releaseNotes.trim() || 'Initial live release',
            otaOrigin: window.location.origin,
          }),
        });
        const createData = await createResp.json();
        if (!createResp.ok) {
          throw new Error(createData.error || 'Failed to save app to server.');
        }
        targetAppId = createData.appId as string;
        onSelectOtaAppId(targetAppId);
        await fetchManagedApps();
        setShowPublishBar(false);
        setStatusMsg(`Saved & pushed ${appTitleDraft.trim() || appName} v1.0.0.`);
        return;
      }

      const publishResp = await fetch(
        `/api/studio/apps/${encodeURIComponent(targetAppId)}/publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            appName: appTitleDraft.trim() || appName,
            codeText: codeDraft,
            filename: 'index.html',
            bumpKind,
            updateMode,
            releaseNotes: releaseNotes.trim() || 'Updated features and fixes',
            otaOrigin: window.location.origin,
          }),
        }
      );
      const publishData = await publishResp.json();
      if (!publishResp.ok) {
        throw new Error(publishData.error || 'Failed to publish live update.');
      }

      const detailResp = await fetch(`/api/studio/apps/${encodeURIComponent(targetAppId)}`, {
        headers,
      });
      if (detailResp.ok) {
        const freshDetail = (await detailResp.json()) as ManagedAppDetail;
        await syncManagedAppToFirestore({
          detail: freshDetail,
          sourceTextForCloud: publishData.sourceTextForCloud,
        });
      }

      await fetchManagedApps();
      setShowPublishBar(false);
      setStatusMsg(`Live update v${publishData.app.currentVersionName} saved & pushed.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to push update.');
    } finally {
      setPublishing(false);
    }
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    applyEdit(codeDraft.split(findQuery).join(replaceQuery), true);
    setStatusMsg('Replaced matching text.');
  };

  const handleCopyCode = async () => {
    if (!codeDraft) return;
    try {
      await navigator.clipboard.writeText(codeDraft);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleEditorScroll = () => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const ta = textareaRef.current;
      if (!ta) return;
      if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
      if (highlightLayerRef.current) {
        highlightLayerRef.current.scrollTop = ta.scrollTop;
        highlightLayerRef.current.scrollLeft = ta.scrollLeft;
      }
    });
  };

  const updateCursorInfo = () => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart || 0;
    const before = el.value.slice(0, pos);
    const split = before.split('\n');
    setCursorInfo({
      line: split.length,
      col: (split[split.length - 1]?.length || 0) + 1,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = codeDraft.slice(0, start) + '  ' + codeDraft.slice(end);
      applyEdit(next, true);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const deferredCode = useDeferredValue(codeDraft);
  const lines = useMemo(() => (deferredCode ? deferredCode.split('\n') : ['']), [deferredCode]);
  const lineCount = lines.length;
  const byteSize = useMemo(() => new TextEncoder().encode(deferredCode).length, [deferredCode]);
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q || !deferredCode) return 0;
    return deferredCode.toLowerCase().split(q).length - 1;
  }, [deferredCode, findQuery]);

  const highlightedLines = useMemo(() => {
    // Cap per-line regex tokenization at 2000 lines for fluid typing on Android devices
    if (lines.length > 2000) return null;
    return lines.map((ln) => highlightCodeLine(ln));
  }, [lines]);

  const lineHeightPx = Math.round(fontSizePx * 1.7);
  const previewEntries = project?.previewEntries || [];
  const activeEntryIdx = project?.activeEntryIndex ?? 0;

  return (
    <div className="space-y-3">
      {/* Top Toolbar: Source + Save + Separate Preview Trigger */}
      <div className="studio-surface border border-slate-800/90 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isHost && managedApps.length > 0 && (
            <select
              value={selectedOtaAppId || ''}
              onChange={(e) => {
                if (e.target.value) void handleLoadFromManagedApp(e.target.value);
              }}
              disabled={loadingApps}
              className="px-2.5 py-1.5 text-xs bg-[#090E1A] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 max-w-[175px]"
            >
              <option value="">Server Apps…</option>
              {managedApps.map((a) => (
                <option key={a.appId} value={a.appId}>
                  {a.appName} (v{a.currentVersionName})
                </option>
              ))}
            </select>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".html,.htm,.txt,.css,.js"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadCodeFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700/80 bg-[#0D1526] text-slate-200 hover:border-sky-500/60 hover:text-white transition-all cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-sky-400" />
            Upload Code
          </button>
          <button
            type="button"
            onClick={onLoadSampleApp}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700/80 bg-[#0D1526] text-slate-200 hover:border-slate-500 transition-all cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-400" />
            Sample
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveDraft}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700/80 bg-[#0D1526] text-slate-100 hover:border-emerald-400/60 transition-all cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            Save
          </button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700/80 bg-[#0D1526] text-slate-200 hover:border-slate-500 transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" />
            HTML
          </button>
          <button
            type="button"
            onClick={handleOpenSeparatePreview}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-sky-400/70 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-all cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            Preview
          </button>
          <button
            type="button"
            onClick={handleToggleLivePublish}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
              showLivePublish
                ? 'border-emerald-400 bg-emerald-500/18 text-emerald-200'
                : 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Publish / GitHub
          </button>
          <button
            type="button"
            onClick={() => setShowPublishBar((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-gradient-to-r from-[#0EA5E9] to-[#38BDF8] text-[#04101E] shadow-md shadow-sky-500/20 hover:brightness-110 transition-all cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save &amp; Update
          </button>
        </div>
      </div>

      {/* Multi-file HTML tab strip when uploaded ZIP has multiple files */}
      {previewEntries.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {previewEntries.map((entry, idx) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => onSelectPreviewEntry?.(idx)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                idx === activeEntryIdx
                  ? 'border-sky-400 bg-sky-500/15 text-sky-200'
                  : 'border-slate-800 bg-[#0D1526] text-slate-400 hover:text-slate-200'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      )}

      {/* Collapsible Push Update Controls */}
      {showPublishBar && (
        <div className="studio-surface border border-sky-500/40 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-100">
              Push App Update {selectedOtaAppId ? `· ${selectedOtaAppId}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setShowPublishBar(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              maxLength={60}
              value={appTitleDraft}
              onChange={(e) => setAppTitleDraft(e.target.value)}
              placeholder="App Name"
              className="px-3 py-2 text-xs bg-[#090E1A] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <select
              value={bumpKind}
              onChange={(e) => setBumpKind(e.target.value as 'patch' | 'minor' | 'major')}
              className="px-3 py-2 text-xs bg-[#090E1A] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="patch">Patch (0.0.+1)</option>
              <option value="minor">Minor (0.+1.0)</option>
              <option value="major">Major (+1.0.0)</option>
            </select>
            <select
              value={updateMode}
              onChange={(e) => setUpdateMode(e.target.value as OtaUpdateMode)}
              className="px-3 py-2 text-xs bg-[#090E1A] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="prompt">Play Prompt</option>
              <option value="force">Force Update</option>
              <option value="auto">Auto Silent</option>
            </select>
            <input
              type="text"
              maxLength={240}
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              placeholder="Release notes…"
              className="px-3 py-2 text-xs bg-[#090E1A] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {!isHost && authReady ? (
              <span className="text-[11px] text-amber-300">
                Sign in with {HOST_EMAIL} to push live update
              </span>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBuildUpdatedApk}
                disabled={buildingApk}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Hammer className="w-3.5 h-3.5 text-sky-400" />
                {buildingApk ? 'Building…' : 'Build APK'}
              </button>
              <button
                type="button"
                onClick={() => void handleSaveAndPushUpdate()}
                disabled={publishing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {publishing ? 'Updating…' : 'Push Live Update'}
              </button>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-950/40 border border-red-800/60 rounded-lg px-3.5 py-2 text-xs text-red-200 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="bg-sky-950/40 border border-sky-800/60 rounded-lg px-3.5 py-2 text-xs text-sky-200 flex items-center justify-between">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full-Width Colorful Syntax-Highlighted Code Editor */}
      <div className="studio-surface border border-slate-800/90 rounded-xl overflow-hidden flex flex-col">
        {/* Editor Controls Bar (Line/Col, Undo/Redo, Find/Replace, Font Size, Copy) */}
        <div className="px-3 py-2 bg-[#0F172A]/95 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-300">
            <Code2 className="w-3.5 h-3.5 text-sky-400" />
            <span className="text-sky-200 font-medium">{project?.filename || 'index.html'}</span>
            <span className="text-slate-600">·</span>
            <span className="text-emerald-300">Ln {cursorInfo.line}, Col {cursorInfo.col}</span>
            <span className="text-slate-600 hidden sm:inline">·</span>
            <span className="text-slate-400 hidden sm:inline">{lineCount} lines</span>
            <span className="text-slate-600 hidden sm:inline">·</span>
            <span className="text-slate-400 hidden sm:inline">{formatBytes(byteSize)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Undo change"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-slate-700/80 text-slate-200 hover:bg-slate-800 disabled:opacity-35 transition-colors cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5 text-amber-300" />
              Undo
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Redo change"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-slate-700/80 text-slate-200 hover:bg-slate-800 disabled:opacity-35 transition-colors cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5 text-sky-300" />
              Redo
            </button>
            <button
              type="button"
              onClick={() => setShowFindReplace((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                showFindReplace
                  ? 'border-sky-500 text-sky-300 bg-sky-500/15'
                  : 'border-slate-700/80 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              Find
            </button>
            <div className="flex items-center border border-slate-700/80 rounded-md overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setFontSizePx((s) => Math.max(11, s - 1))}
                className="px-2 py-1 text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setFontSizePx((s) => Math.min(18, s + 1))}
                className="px-2 py-1 text-slate-300 hover:bg-slate-800 border-l border-slate-700/80 cursor-pointer"
              >
                A+
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-slate-700/80 text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        {/* Find & Replace Strip */}
        {showFindReplace && (
          <div className="px-3 py-2 bg-[#090E1A] border-b border-slate-800 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 flex-1 min-w-[140px] bg-[#111827] border border-slate-800 rounded-md px-2.5 py-1.5">
              <Search className="w-3 h-3 text-slate-400 shrink-0" />
              <input
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Find text…"
                className="w-full bg-transparent text-xs text-slate-100 focus:outline-none"
              />
              {findQuery && (
                <span className="text-[11px] font-mono text-sky-400 shrink-0">
                  {findMatches}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 flex-1 min-w-[140px] bg-[#111827] border border-slate-800 rounded-md px-2.5 py-1.5">
              <Replace className="w-3 h-3 text-slate-400 shrink-0" />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Replace with…"
                className="w-full bg-transparent text-xs text-slate-100 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleReplaceAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-sky-500/20 border border-sky-500/40 text-sky-200 hover:bg-sky-500/30 cursor-pointer"
            >
              <Replace className="w-3.5 h-3.5" />
              Replace All
            </button>
          </div>
        )}

        {/* Line Numbers Gutter + Synchronized Syntax Color Highlight Layer + Transparent Textarea */}
        <div className="relative flex h-[68vh] min-h-[480px] bg-[#070B14]">
          {/* Line Numbers */}
          <div
            ref={gutterRef}
            aria-hidden="true"
            className="relative w-12 sm:w-14 shrink-0 bg-[#0B1120] border-r border-slate-800/90 py-3 pr-2.5 text-right font-mono tabular-nums select-none overflow-hidden text-slate-500"
            style={{ fontSize: `${fontSizePx}px`, lineHeight: `${lineHeightPx}px` }}
          >
            <div
              className="pointer-events-none absolute inset-x-0 top-3 bg-sky-500/15"
              style={{
                height: `${lineHeightPx}px`,
                transform: `translateY(${(cursorInfo.line - 1) * lineHeightPx}px)`,
              }}
            />
            <div className="relative">
              {lines.map((_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
          </div>

          {/* Highlighted Overlay + Transparent Editor */}
          <div className="relative flex-1 overflow-hidden">
            {highlightedLines && (
              <div
                ref={highlightLayerRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden p-3 font-mono whitespace-pre select-none"
                style={{
                  fontSize: `${fontSizePx}px`,
                  lineHeight: `${lineHeightPx}px`,
                  tabSize: 2,
                }}
              >
                <div className="relative min-w-full w-max">
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 bg-sky-500/12 rounded-xs"
                    style={{
                      height: `${lineHeightPx}px`,
                      transform: `translateY(${(cursorInfo.line - 1) * lineHeightPx}px)`,
                    }}
                  />
                  {highlightedLines.map((renderedLine, idx) => (
                    <div key={idx}>{renderedLine}</div>
                  ))}
                </div>
              </div>
            )}

            <textarea
              ref={textareaRef}
              value={codeDraft}
              onChange={(e) => {
                applyEdit(e.target.value);
                updateCursorInfo();
              }}
              onScroll={handleEditorScroll}
              onClick={updateCursorInfo}
              onKeyUp={updateCursorInfo}
              onKeyDown={handleKeyDown}
              spellCheck={false}
              wrap="off"
              placeholder="Upload a file or click Sample to edit code…"
              className={`relative z-10 w-full h-full bg-transparent p-3 font-mono whitespace-pre overflow-auto focus:outline-none resize-none caret-sky-400 selection:bg-sky-500/30 ${
                highlightedLines ? 'text-transparent' : 'text-slate-100'
              }`}
              style={{
                fontSize: `${fontSizePx}px`,
                lineHeight: `${lineHeightPx}px`,
                tabSize: 2,
              }}
            />
          </div>
        </div>
      </div>

      {/* Live Preview & GitHub Pages Publisher */}
      <div ref={livePublishSectionRef} className="space-y-3">
        {!showLivePublish ? (
          <div className="studio-surface border border-slate-800/90 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Globe className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Ready to publish this code as a live web preview link or export a GitHub Pages ZIP?
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleLivePublish}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-500/50 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              Open Live &amp; GitHub Publisher
            </button>
          </div>
        ) : (
          <LivePublishPanel
            appName={appTitleDraft.trim() || appName}
            sourceFilename={project?.filename || 'index.html'}
            htmlContent={codeDraft}
          />
        )}
      </div>
    </div>
  );
}
