import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  GitBranch,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { FOCUS_CORRIDORS } from '../shared/corridors';

interface RepoPanelProps {
  githubRepoUrl: string;
  ntfyTopic: string;
  delayThresholdPct: number;
  lastGithubSyncAt: string | null;
  syncingThreshold: boolean;
  syncStatus: { type: 'success' | 'error'; text: string } | null;
  onSyncThreshold: (nextThreshold: number, triggerRun: boolean) => Promise<void>;
}

const THRESHOLD_PRESETS = [5, 10, 15, 20, 25, 35];

export function RepoPanel({
  githubRepoUrl,
  ntfyTopic,
  delayThresholdPct,
  lastGithubSyncAt,
  syncingThreshold,
  syncStatus,
  onSyncThreshold,
}: RepoPanelProps) {
  const [copiedSecret, setCopiedSecret] = useState<string | null>(null);
  const [draftThreshold, setDraftThreshold] = useState<number>(delayThresholdPct);

  useEffect(() => {
    setDraftThreshold(delayThresholdPct);
  }, [delayThresholdPct]);

  const secretsChecklist = [
    {
      name: 'NTFY_TOPIC',
      required: 'Configured Secret',
      purpose: 'Private pseudorandom ntfy topic kept strictly in GitHub Secrets.',
    },
    {
      name: 'GOOGLE_MAPS_API_KEY',
      required: 'Configured Secret',
      purpose: 'Enables 24/7 single-call batched Google Maps Routes API v2 traffic checks across all 9 corridors (18 directional legs).',
    },
    {
      name: 'DELAY_THRESHOLD_PCT',
      required: `Synced Variable (${delayThresholdPct}%)`,
      purpose: `GitHub Actions Repository Variable synced directly from this console (> ${delayThresholdPct}% triggers alert; <= ${delayThresholdPct}% triggers cleared alert).`,
    },
  ];

  async function handleCopy(name: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSecret(name);
      setTimeout(() => setCopiedSecret(null), 1600);
    } catch {
      // Ignore clipboard error
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border border-slate-200 bg-white p-6 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <GitBranch className="h-3.5 w-3.5" />
            GitHub Repository & Scheduled Automation
          </div>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">
            rwp-isb-traffic-monitor
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Automated GitHub Actions workflow runs <code className="font-mono text-xs text-slate-800">scripts/monitor.mjs</code> every 15 minutes across all {FOCUS_CORRIDORS.length} corridors (18 directional legs) + <code className="font-mono text-xs text-slate-800">@shaheryarhassan</code> X updates, sending separate per-route alerts to your ntfy topic.
          </p>
        </div>

        <a
          href={githubRepoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          Open GitHub Repository
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {/* Interactive Delay Threshold & GitHub Sync Panel */}
      <div className="border border-slate-200 bg-white p-6">
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              <Sliders className="h-3.5 w-3.5" />
              Live GitHub Actions Variable Sync (<code className="font-mono">vars.DELAY_THRESHOLD_PCT</code>)
            </div>
            <h3 className="mt-1 text-base font-semibold text-slate-900">
              Adjust Expected Delay Alert Threshold & Sync with GitHub
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Routes with expected delay above <strong>+{draftThreshold}%</strong> send a separate congestion notification to ntfy; routes dropping back to <strong>&le;+{draftThreshold}%</strong> send a separate congestion-cleared notification.
            </p>
          </div>

          <div className="text-right">
            <div className="text-[11px] font-medium text-slate-500">Currently Active on GitHub</div>
            <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">
              &gt;{delayThresholdPct}%
            </div>
            {lastGithubSyncAt && (
              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                Synced {new Date(lastGithubSyncAt).toLocaleTimeString()}
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
          <div className="space-y-3 lg:col-span-7">
            <div className="flex items-center justify-between">
              <label htmlFor="repo-threshold-slider" className="text-xs font-semibold text-slate-700">
                Delay Margin Percentage ({draftThreshold}%)
              </label>
              <div className="flex items-center gap-1.5">
                {THRESHOLD_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDraftThreshold(preset)}
                    className={`rounded border px-2 py-1 font-mono text-xs font-medium transition-colors ${
                      draftThreshold === preset
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset}%
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <input
                id="repo-threshold-slider"
                type="range"
                min={1}
                max={100}
                step={1}
                value={Math.min(100, draftThreshold)}
                onChange={(e) => setDraftThreshold(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-slate-900"
              />
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={draftThreshold}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setDraftThreshold(Math.min(200, Math.max(1, Math.round(val))));
                    }
                  }}
                  aria-label="Delay threshold percentage"
                  className="w-16 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-sm font-semibold text-slate-950 focus:border-slate-900 focus:outline-none tabular-nums"
                />
                <span className="font-mono text-sm font-semibold text-slate-700">%</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 lg:col-span-5">
            <button
              type="button"
              onClick={() => onSyncThreshold(draftThreshold, false)}
              disabled={syncingThreshold}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingThreshold ? 'animate-spin' : ''}`} />
              {syncingThreshold ? 'Syncing with GitHub...' : `Sync +${draftThreshold}% to GitHub`}
            </button>

            <button
              type="button"
              onClick={() => onSyncThreshold(draftThreshold, true)}
              disabled={syncingThreshold}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Sync &amp; Run GitHub Monitor Now
            </button>
          </div>
        </div>

        {syncStatus && (
          <div
            className={`mt-4 border px-4 py-3 text-xs ${
              syncStatus.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {syncStatus.text}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <Clock className="h-4 w-4 text-slate-500" />
            Workflow Schedule
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            */15 * * * *
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Executes every 15 minutes 24/7 via <span className="font-mono">.github/workflows/traffic-monitor.yml</span> using 1 batched Google Maps Routes API call per run (2,880 calls/mo &lt; 5,000 free cap).
          </p>
        </div>

        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <ShieldCheck className="h-4 w-4 text-slate-500" />
            Per-Route ntfy Dispatch
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            18 Legs (9 Roads)
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Dispatches a separate <span className="font-mono">ntfy</span> notification for each congested route and each cleared route, plus every new <span className="font-mono">@shaheryarhassan</span> X post.
          </p>
        </div>

        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <KeyRound className="h-4 w-4 text-slate-500" />
            Synced Trigger Threshold
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            &gt;+{delayThresholdPct}% delay
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Synced directly to GitHub Actions Variable <span className="font-mono">DELAY_THRESHOLD_PCT</span> so every scheduled run uses your exact margin.
          </p>
        </div>
      </div>

      <div className="border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            GitHub Actions Secrets &amp; Synced Variables
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Configured under GitHub Repository → Settings → Secrets and variables → Actions.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Purpose</th>
                <th className="px-5 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {secretsChecklist.map((item) => (
                <tr key={item.name} className="hover:bg-slate-50">
                  <td className="px-5 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {item.name}
                  </td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{item.required}</td>
                  <td className="px-4 py-3 text-slate-600">{item.purpose}</td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          item.name,
                          item.name === 'NTFY_TOPIC' ? ntfyTopic : item.name
                        )
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950"
                    >
                      {copiedSecret === item.name ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          {item.name === 'NTFY_TOPIC' ? 'Copy Topic' : 'Copy Name'}
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Automated Corridor Coverage ({FOCUS_CORRIDORS.length} Focus Roads × 2 Directions = {FOCUS_CORRIDORS.length * 2} Legs)
          </h3>
        </div>
        <div className="grid grid-cols-1 divide-y divide-slate-200 md:grid-cols-2 md:divide-y-0">
          {FOCUS_CORRIDORS.map((corridor, idx) => (
            <div
              key={corridor.id}
              className="border-b border-slate-200 p-4 md:odd:border-r"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">
                  {String(idx + 1).padStart(2, '0')}. {corridor.name}
                </span>
                <span className="text-xs text-slate-500">{corridor.city}</span>
              </div>
              <div className="mt-1 text-xs text-slate-600">{corridor.segmentLabel}</div>
              <div className="mt-1.5 text-[11px] text-slate-500">
                Bypass: {corridor.alternateRoute}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
