import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(<App />);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || 'Startup error');
    rootEl.innerHTML =
      '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#0B111E;color:#F1F5F9;font-family:system-ui,sans-serif">' +
      '<div style="max-width:420px;width:100%;background:#111827;border:1px solid #1E293B;border-radius:16px;padding:24px">' +
      '<h1 style="margin:0 0 8px;font-size:18px;font-weight:700">Vexo Startup Error</h1>' +
      '<p style="margin:0 0 16px;font-size:13px;color:#94A3B8;line-height:1.5;word-break:break-word"></p>' +
      '<button type="button" onclick="window.location.reload()" style="padding:10px 16px;border-radius:10px;border:0;background:#0EA5E9;color:#04101E;font-weight:600;font-size:13px;cursor:pointer">Reload</button>' +
      '</div></div>';
    const p = rootEl.querySelector('p');
    if (p) p.textContent = msg;
  }
}
