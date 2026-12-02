import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
        title="Install Twin Cities Traffic Watch directly on your device"
      >
        <Download className="h-3.5 w-3.5" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
        title="Install on Chrome Mobile or iOS Home Screen"
      >
        <Smartphone className="h-3.5 w-3.5 text-slate-700" />
        <span>{isIOS ? 'Install on iOS' : 'Install Mobile App'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Progressive Web App (PWA)
                </div>
                <h3 className="mt-0.5 text-base font-semibold text-slate-950">
                  Install via Chrome Mobile Browser
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close install instructions"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs text-slate-700">
              {isInIframe && (
                <div className="border border-amber-200 bg-amber-50 p-3 text-amber-950">
                  <div className="font-semibold">Open Direct URL in Chrome Mobile First</div>
                  <p className="mt-1 leading-relaxed">
                    Chrome mobile blocks PWA installation while inside a preview frame. Copy the direct app link below and open it in <strong>Google Chrome on your phone</strong>.
                  </p>
                </div>
              )}

              <div>
                <div className="font-semibold text-slate-900">
                  1.Direct App URL for Chrome Mobile:
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={appUrl}
                    className="w-full rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 shrink-0"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Link
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <div className="font-semibold text-slate-900">
                  2. Chrome on Android Installation Steps:
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-slate-700 leading-relaxed">
                  <li>
                    Open the copied link in <strong>Google Chrome</strong> on your Android phone.
                  </li>
                  <li>
                    Tap the <strong>Install App</strong> button in the top bar, OR tap the Chrome{' '}
                    <strong>⋮ (three-dot menu)</strong> in the top-right corner.
                  </li>
                  <li>
                    Tap <strong>Install app</strong> (or <strong>Add to Home screen → Install</strong>).
                  </li>
                </ol>
              </div>

              <div className="border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="font-semibold text-slate-900">
                  iPhone / iPad (Safari or Chrome iOS):
                </div>
                <p className="text-slate-700 leading-relaxed">
                  Tap the <strong>Share</strong> icon in the address/bottom bar, scroll down, and tap{' '}
                  <strong>Add to Home Screen</strong>.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
