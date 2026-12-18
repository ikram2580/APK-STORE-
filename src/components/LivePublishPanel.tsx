import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  GitBranch,
  Globe,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react';
import { getHostAuthHeaders } from '../lib/hostAuth';
import { PublishedPreviewMeta } from '../types/studio';

interface LivePublishPanelProps {
  appName: string;
  sourceFilename: string;
  htmlContent: string;
  iconBase64?: string;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function LivePublishPanel({
  appName,
  sourceFilename,
  htmlContent,
  iconBase64,
}: LivePublishPanelProps) {
  const [previews, setPreviews] = useState<PublishedPreviewMeta[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [publishingLive, setPublishingLive] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [pushingGithub, setPushingGithub] = useState(false);
  const [serverTokenReady, setServerTokenReady] = useState(false);

  const [ownerRepo, setOwnerRepo] = useState('');
  const [branch, setBranch] = useState('gh-pages');

  const [latestLiveUrl, setLatestLiveUrl] = useState<string | null>(null);
  const [latestGithubPagesUrl, setLatestGithubPagesUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    setLoadingList(true);
    try {
      const headers = await getHostAuthHeaders();
      const [prevResp, ghResp] = await Promise.all([
        fetch('/api/studio/previews', { credentials: 'include', headers }),
        fetch('/api/studio/github-status', { credentials: 'include', headers }),
      ]);
      if (prevResp.ok) {
        const data = (await prevResp.json()) as { previews?: PublishedPreviewMeta[] };
        setPreviews(Array.isArray(data.previews) ? data.previews : []);
      }
      if (ghResp.ok) {
        const ghData = (await ghResp.json()) as { serverTokenConfigured?: boolean };
        setServerTokenReady(Boolean(ghData.serverTokenConfigured));
      }
    } catch {
      // ignore network hiccups
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const copyUrl = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handlePublishLivePreview = async () => {
    if (!htmlContent.trim()) {
      setError('Load an HTML/ZIP project, Website URL, or Sample App before publishing.');
      return;
    }
    setError(null);
    setNotice(null);
    setPublishingLive(true);
    try {
      const authHeaders = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/publish-preview', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          appName: appName.trim() || 'Vexo Preview',
          sourceFilename: sourceFilename || 'index.html',
          html: htmlContent,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        previewPath?: string;
        preview?: PublishedPreviewMeta;
      };
      if (!resp.ok || !data.previewPath) {
        throw new Error(data.error || 'Unable to publish live preview.');
      }
      const absUrl = new URL(data.previewPath, window.location.origin).toString();
      setLatestLiveUrl(absUrl);
      setNotice(`Published live web preview for ${data.preview?.appName || appName}.`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish live preview.');
    } finally {
      setPublishingLive(false);
    }
  };

  const handleDownloadGitHubPagesZip = async () => {
    if (!htmlContent.trim()) {
      setError('Load an HTML/ZIP project or Website URL before exporting GitHub Pages ZIP.');
      return;
    }
    setError(null);
    setNotice(null);
    setDownloadingZip(true);
    try {
      const authHeaders = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/github-pages-zip', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          appName: appName.trim() || 'Vexo App',
          html: htmlContent,
          iconBase64: iconBase64 || undefined,
        }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Unable to package GitHub Pages ZIP.');
      }
      const blob = await resp.blob();
      const fname =
        resp.headers.get('X-Filename') ||
        `${(appName || 'vexo-app').toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-github-pages.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`Downloaded ${fname} (.nojekyll + index.html + 404.html ready for GitHub Pages).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to package GitHub Pages ZIP.');
    } finally {
      setDownloadingZip(false);
    }
  };

  const handlePushToGitHubRepo = async () => {
    if (!htmlContent.trim()) {
      setError('Load a project before pushing to GitHub.');
      return;
    }
    if (!ownerRepo.trim()) {
      setError('Enter your repository in owner/repo format (e.g. username/my-app).');
      return;
    }
    setError(null);
    setNotice(null);
    setPushingGithub(true);
    try {
      const authHeaders = await getHostAuthHeaders();
      const resp = await fetch('/api/studio/publish-github', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          ownerRepo: ownerRepo.trim(),
          branch: branch.trim() || 'gh-pages',
          appName: appName.trim() || 'Vexo App',
          html: htmlContent,
          iconBase64: iconBase64 || undefined,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        code?: string;
        pagesUrl?: string;
        branchUrl?: string;
      };
      if (!resp.ok) {
        if (data.code === 'GITHUB_TOKEN_MISSING') {
          throw new Error(
            'GITHUB_TOKEN is not set in server Secrets yet. Use "Download GitHub Pages ZIP" or "Publish Live Preview" right now—both work without any token.'
          );
        }
        throw new Error(data.error || 'GitHub publish failed.');
      }
      if (data.pagesUrl) setLatestGithubPagesUrl(data.pagesUrl);
      setNotice(`Pushed index.html + .nojekyll + 404.html to ${ownerRepo.trim()} (${branch}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub push failed.');
    } finally {
      setPushingGithub(false);
    }
  };

  const handleDeletePreview = async (previewId: string) => {
    try {
      const headers = await getHostAuthHeaders();
      const resp = await fetch(`/api/studio/previews/${encodeURIComponent(previewId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers,
      });
      if (resp.ok) {
        await refreshAll();
      }
    } catch {
      // ignore delete errors
    }
  };

  return (
    <div className="space-y-4">
      <div className="studio-surface border border-slate-800/90 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-emerald-300 flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Live Web Preview &amp; GitHub Pages Publisher
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                GitHub pages show blank if raw TSX files or missing .nojekyll/.html relative paths are uploaded. Publish an instant live preview link here or export a ready-to-host GitHub Pages package.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloadingZip || !htmlContent.trim()}
              onClick={() => void handleDownloadGitHubPagesZip()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <FolderArchive className="w-3.5 h-3.5 text-sky-400" />
              {downloadingZip ? 'Packing ZIP…' : 'GitHub Pages ZIP'}
            </button>
            <button
              type="button"
              disabled={publishingLive || !htmlContent.trim()}
              onClick={() => void handlePublishLivePreview()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              {publishingLive ? 'Publishing…' : 'Publish Live Preview'}
            </button>
          </div>
        </div>

        {error && (
          <div className="bg-red-950/40 border border-red-800/60 rounded-xl px-3.5 py-2.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {notice && (
          <div className="bg-sky-950/40 border border-sky-800/60 rounded-xl px-3.5 py-2.5 text-xs text-sky-200">
            {notice}
          </div>
        )}

        {latestLiveUrl && (
          <div className="bg-emerald-950/35 border border-emerald-500/45 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-emerald-300">Live Public Preview Ready</div>
              <div className="font-mono text-xs text-emerald-100 truncate">{latestLiveUrl}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => copyUrl('latest', latestLiveUrl)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/15 cursor-pointer"
              >
                {copiedId === 'latest' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'latest' ? 'Copied' : 'Copy URL'}
              </button>
              <a
                href={latestLiveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-400 text-[#04101E]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Preview
              </a>
            </div>
          </div>
        )}

        {latestGithubPagesUrl && (
          <div className="bg-sky-950/35 border border-sky-500/45 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-sky-300">GitHub Pages URL</div>
              <div className="font-mono text-xs text-sky-100 truncate">{latestGithubPagesUrl}</div>
            </div>
            <a
              href={latestGithubPagesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0EA5E9] text-[#04101E]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open GitHub Pages
            </a>
          </div>
        )}

        {/* Direct GitHub Repo Push (via server GITHUB_TOKEN Secret when configured) */}
        <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-5">
            <label className="block text-[11px] text-slate-400 mb-1">
              GitHub Repository (owner/repo)
            </label>
            <input
              type="text"
              value={ownerRepo}
              onChange={(e) => setOwnerRepo(e.target.value)}
              placeholder="username/my-web-app"
              className="w-full px-3 py-2 text-xs font-mono bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-slate-400 mb-1">Target Branch</label>
            <input
              type="text"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="gh-pages"
              className="w-full px-3 py-2 text-xs font-mono bg-[#0B111E] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="md:col-span-4 flex items-center gap-2">
            <button
              type="button"
              disabled={pushingGithub || !htmlContent.trim()}
              onClick={() => void handlePushToGitHubRepo()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-sky-500/50 bg-sky-500/12 text-sky-200 hover:bg-sky-500/20 disabled:opacity-45 cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" />
              {pushingGithub
                ? 'Pushing to GitHub…'
                : serverTokenReady
                  ? 'Push to GitHub Repo'
                  : 'Push (Needs GITHUB_TOKEN)'}
            </button>
          </div>
        </div>
      </div>

      {/* Published Live Previews List */}
      <div className="studio-surface border border-slate-800/90 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-400" />
            <h4 className="font-display text-sm font-semibold text-slate-100">
              Published Live Previews ({previews.length})
            </h4>
          </div>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {previews.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No live previews published yet. Click Publish Live Preview above to create a permanent link.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {previews.slice(0, 8).map((p) => {
              const fullUrl =
                typeof window !== 'undefined'
                  ? new URL(`/p/${p.previewId}`, window.location.origin).toString()
                  : `/p/${p.previewId}`;
              return (
                <div
                  key={p.previewId}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-slate-100 truncate">{p.appName}</div>
                    <div className="font-mono text-[11px] text-slate-400 truncate">
                      /p/{p.previewId} · {formatBytes(p.sizeBytes)} · {p.updatedAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyUrl(p.previewId, fullUrl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      {copiedId === p.previewId ? <Check className="w-3 h-3 text-sky-400" /> : <Copy className="w-3 h-3" />}
                      {copiedId === p.previewId ? 'Copied' : 'Copy'}
                    </button>
                    <a
                      href={`/p/${p.previewId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-sky-500/15 border border-sky-500/40 text-sky-200 hover:bg-sky-500/25"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open
                    </a>
                    <button
                      type="button"
                      title="Download GitHub Pages ZIP"
                      onClick={() => void handleDownloadGitHubPagesZip()}
                      className="p-1.5 rounded-md border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Remove preview"
                      onClick={() => void handleDeletePreview(p.previewId)}
                      className="p-1.5 rounded-md border border-slate-800 text-slate-400 hover:text-red-400 hover:border-red-900/60 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
