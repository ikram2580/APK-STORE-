import React, { useRef, useState } from 'react';
import { Upload, Download, FileSearch } from 'lucide-react';
import { getHostAuthHeaders } from '../lib/hostAuth';
import { ApkInspectionResult } from '../types/studio';

export function ApkInspectorPanel() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filename, setFilename] = useState('');
  const [result, setResult] = useState<ApkInspectionResult | null>(null);

  const handleFile = async (file: File) => {
    setError(null);
    setLoading(true);
    setProgress(0);
    setFilename(file.name);
    try {
      const formData = new FormData();
      formData.append('file', file, file.name);
      const headers = await getHostAuthHeaders();
      const data = await new Promise<ApkInspectionResult>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/studio/inspect-apk');
        xhr.withCredentials = true;
        if (headers.Authorization) {
          xhr.setRequestHeader('Authorization', headers.Authorization);
        }
        xhr.responseType = 'json';
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            setProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.upload.onload = () => setProgress(100);
        xhr.onload = () => {
          const payload =
            xhr.response && typeof xhr.response === 'object'
              ? xhr.response
              : (() => {
                  try {
                    return JSON.parse(xhr.responseText || '{}');
                  } catch {
                    return {};
                  }
                })();
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(payload as ApkInspectionResult);
          } else {
            reject(new Error(payload?.error || 'Inspection failed.'));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading package.'));
        xhr.send(formData);
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect APK.');
      setResult(null);
    } finally {
      setLoading(false);
      setProgress(null);
    }
  };

  const downloadReport = () => {
    if (!result) return;
    const blob = new Blob([result.reportText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(filename || 'apk').replace(/\.[^.]+$/, '')}_analysis.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="studio-surface border border-slate-800/90 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <h2 className="font-display text-lg font-semibold text-slate-100">
          APK / XAPK / AAB Inspector
        </h2>
        <div className="flex items-center gap-3 shrink-0">
          <input
            ref={inputRef}
            type="file"
            accept=".apk,.xapk,.apks,.apkm,.aab,.zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-[#0EA5E9] text-[#04101E] hover:bg-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            {loading
              ? progress !== null && progress < 100
                ? `Uploading ${progress}%…`
                : 'Analyzing…'
              : 'Upload APK Package'}
          </button>
          {result && (
            <button
              type="button"
              onClick={downloadReport}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Save Report
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-red-950/40 border border-red-800/60 rounded-xl p-4 text-sm text-red-200">
          {error}
        </div>
      )}

      {!result && !loading && (
        <div className="studio-surface border border-slate-800/90 rounded-xl p-10 text-center space-y-2.5">
          <FileSearch className="w-8 h-8 text-sky-400 mx-auto" />
          <p className="text-sm font-medium text-slate-200">Upload APK, XAPK, or AAB to inspect</p>
        </div>
      )}

      {result && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="studio-surface border border-slate-800/90 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Package ID</div>
              <div className="font-mono text-xs text-slate-100 truncate" title={result.manifest.packageName}>
                {result.manifest.packageName}
              </div>
            </div>
            <div className="studio-surface border border-slate-800/90 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Version &amp; SDK</div>
              <div className="font-mono text-xs tabular-nums text-slate-100">
                v{result.manifest.versionName} · Min {result.manifest.minSdk} / Target {result.manifest.targetSdk}
              </div>
            </div>
            <div className="studio-surface border border-slate-800/90 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Security Flags</div>
              <div className="text-xs font-medium text-slate-100">
                {result.manifest.debuggable ? 'Debuggable: Yes' : 'Debuggable: No'} ·{' '}
                {result.manifest.usesCleartextTraffic ? 'Cleartext: Allowed' : 'TLS Enforced'}
              </div>
            </div>
            <div className="studio-surface border border-slate-800/90 rounded-xl p-4 space-y-1">
              <div className="text-xs text-slate-400">Assets &amp; Stack</div>
              <div className="text-xs tabular-nums text-slate-100 truncate">
                {result.assetStats.totalFiles} files · {result.frameworkStack.slice(0, 2).join(', ') || result.archiveFormat}
              </div>
            </div>
          </div>

          <div className="studio-surface border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Declared Permissions ({result.manifest.permissions.length})
              </h3>
              <span className="text-xs text-slate-400 tabular-nums">
                Signatures: {result.signingInfo.hasV2OrV3Block ? 'v2/v3 Verified' : result.signingInfo.hasV1Signature ? 'v1 JAR' : 'Unsigned'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">Permission</th>
                    <th className="px-5 py-3 font-medium text-right">Risk Level</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {result.manifest.permissions.length === 0 ? (
                    <tr>
                      <td colSpan={2} className="px-5 py-4 text-slate-400">
                        No uses-permission declarations found.
                      </td>
                    </tr>
                  ) : (
                    result.manifest.permissions.map((p) => (
                      <tr key={p.name} className="hover:bg-slate-800/30">
                        <td className="px-5 py-2.5 font-mono text-slate-200">{p.name}</td>
                        <td
                          className={`px-5 py-2.5 text-right font-medium ${
                            p.risk === 'HIGH'
                              ? 'text-amber-400'
                              : p.risk === 'MEDIUM'
                                ? 'text-sky-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {p.risk}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
