import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  GitBranch,
  Info,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CHECKPOINT_LOOPS,
  FOCUS_CORRIDORS,
  formatThresholdRuleLabel,
  type DelayEvalMode,
  type DelayThresholdConfig,
} from '../shared/corridors';

interface RepoPanelProps {
  githubRepoUrl: string;
  ntfyTopic: string;
  thresholdConfig: DelayThresholdConfig;
  githubLiveVars: Record<string, { value: string; updatedAt: string }>;
  lastGithubSyncAt: string | null;
  syncingThreshold: boolean;
  syncStatus: { type: 'success' | 'error'; text: string } | null;
  onSyncThreshold: (nextConfig: DelayThresholdConfig, triggerRun: boolean) => Promise<void>;
}

const PCT_PRESETS = [5, 10, 15, 20, 25, 35];
const MIN_PRESETS = [2, 3, 5, 8, 10, 15];

const EVAL_MODES: Array<{
  id: DelayEvalMode;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    id: 'percent',
    title: 'Only % Delay',
    badge: 'PERCENT ONLY',
    description: 'Triggers alert when route delay percentage exceeds your % threshold (ignores minutes).',
  },
  {
    id: 'minutes',
    title: 'Only Minutes Delay',
    badge: 'MINUTES ONLY',
    description: 'Triggers alert when added travel time reaches your minutes threshold (ignores %).',
  },
  {
    id: 'both',
    title: 'Both (% AND Minutes)',
    badge: 'BOTH REQUIRED',
    description:
      'Triggers alert only when a route exceeds BOTH the % threshold AND the minutes threshold (prevents false alerts on very short roads).',
  },
  {
    id: 'either',
    title: 'Either (% OR Minutes)',
    badge: 'EITHER TRIGGERS',
    description:
      'Triggers alert whenever a route exceeds EITHER the % threshold OR the minutes threshold.',
  },
];

export function RepoPanel({
  githubRepoUrl,
  ntfyTopic,
  thresholdConfig,
  githubLiveVars,
  lastGithubSyncAt,
  syncingThreshold,
  syncStatus,
  onSyncThreshold,
}: RepoPanelProps) {
  const [copiedSecret, setCopiedSecret] = useState<string | null>(null);
  const [draftPct, setDraftPct] = useState<number>(thresholdConfig.delayThresholdPct);
  const [draftMin, setDraftMin] = useState<number>(thresholdConfig.delayThresholdMin);
  const [draftMode, setDraftMode] = useState<DelayEvalMode>(thresholdConfig.delayEvalMode);

  useEffect(() => {
    setDraftPct(thresholdConfig.delayThresholdPct);
    setDraftMin(thresholdConfig.delayThresholdMin);
    setDraftMode(thresholdConfig.delayEvalMode);
  }, [thresholdConfig]);

  const draftConfig: DelayThresholdConfig = {
    delayThresholdPct: draftPct,
    delayThresholdMin: draftMin,
    delayEvalMode: draftMode,
  };

  const activeRuleText = formatThresholdRuleLabel(thresholdConfig);
  const draftRuleText = formatThresholdRuleLabel(draftConfig);

  const secretsChecklist = [
    {
      name: 'NTFY_TOPIC',
      required: 'Configured Secret',
      purpose: 'Private pseudorandom ntfy topic kept strictly in GitHub Secrets.',
    },
    {
      name: 'GOOGLE_MAPS_API_KEY',
      required: 'Configured Secret',
      purpose:
        `Probes 2 Regional Checkpoint Loops (2 calls/run covering ${CHECKPOINT_LOOPS.reduce((a, l) => a + l.legs.length, 0)} bidirectional road segments) every 15 mins from 07:00 AM to 12:00 AM PKT (<=4,278 calls/mo < 5,000 free cap).`,
    },
    {
      name: 'DELAY_THRESHOLD_PCT',
      required: `Live GitHub Variable (${githubLiveVars.DELAY_THRESHOLD_PCT?.value ?? thresholdConfig.delayThresholdPct}%)`,
      purpose: 'Expected delay percentage threshold synced live from this app via GitHub Actions REST API.',
    },
    {
      name: 'DELAY_THRESHOLD_MIN',
      required: `Live GitHub Variable (${githubLiveVars.DELAY_THRESHOLD_MIN?.value ?? thresholdConfig.delayThresholdMin} min)`,
      purpose: 'Expected delay minutes threshold synced live from this app via GitHub Actions REST API.',
    },
    {
      name: 'DELAY_EVAL_MODE',
      required: `Live GitHub Variable (${githubLiveVars.DELAY_EVAL_MODE?.value ?? thresholdConfig.delayEvalMode})`,
      purpose:
        'Evaluation rule mode ("percent", "minutes", "both", or "either") synced live from this app.',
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
            GitHub Repository &amp; Scheduled Automation
          </div>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">
            rwp-isb-traffic-monitor
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Automated GitHub Actions workflow runs{' '}
            <code className="font-mono text-xs text-slate-800">scripts/monitor.mjs</code> every 15
            minutes across all {FOCUS_CORRIDORS.length} corridors ({FOCUS_CORRIDORS.length * 2} directional legs) +{' '}
            <code className="font-mono text-xs text-slate-800">@shaheryarhassan</code> X updates,
            sending separate per-route alerts to your ntfy topic.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <a
            href={`${githubRepoUrl}/settings/variables/actions`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            View Live Variables on GitHub
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href={githubRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            Open GitHub Repository
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Interactive Delay Threshold & Evaluation Mode Builder */}
      <div className="border border-slate-200 bg-white p-6">
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              <Sliders className="h-3.5 w-3.5" />
              Live GitHub Actions Rule Sync (
              <code className="font-mono">DELAY_EVAL_MODE</code> ·{' '}
              <code className="font-mono">DELAY_THRESHOLD_PCT</code> ·{' '}
              <code className="font-mono">DELAY_THRESHOLD_MIN</code>)
            </div>
            <h3 className="mt-1 text-base font-semibold text-slate-900">
              Configure Delay Thresholds (% Delay, Minutes Delay, or Both) &amp; Sync Live to GitHub
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Draft Rule: <strong className="font-mono text-slate-900">{draftRuleText}</strong> —
              Routes matching this rule dispatch a separate per-route congestion alert to ntfy, and
              a separate cleared alert once traffic drops back below the threshold.
            </p>
          </div>

          <div className="text-left sm:text-right shrink-0">
            <div className="text-[11px] font-medium text-slate-500">Active Rule on GitHub</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-950 tabular-nums">
              {activeRuleText}
            </div>
            {lastGithubSyncAt && (
              <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                Synced {new Date(lastGithubSyncAt).toLocaleTimeString()}
              </div>
            )}
          </div>
        </div>

        {/* Step 1: Choose Evaluation Mode (Only %, Only Minutes, Both, Either) */}
        <div className="mt-5">
          <div className="text-xs font-semibold text-slate-800">
            1. Select Which Threshold Condition to Consider:
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {EVAL_MODES.map((m) => {
              const isSelected = draftMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDraftMode(m.id)}
                  className={`flex flex-col justify-between border p-3.5 text-left transition-colors ${
                    isSelected
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50/60 text-slate-800 hover:border-slate-400 hover:bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{m.title}</span>
                      <span
                        className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 ${
                          isSelected
                            ? 'bg-white/15 text-white'
                            : 'bg-slate-200/80 text-slate-700'
                        }`}
                      >
                        {m.badge}
                      </span>
                    </div>
                    <p
                      className={`mt-1.5 text-[11px] leading-relaxed ${
                        isSelected ? 'text-slate-200' : 'text-slate-600'
                      }`}
                    >
                      {m.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Adjust % Delay and Minutes Delay */}
        <div className="mt-6 grid grid-cols-1 gap-6 border-t border-slate-200 pt-5 lg:grid-cols-2">
          {/* Percentage Delay Control */}
          <div
            className={`space-y-3 border p-4 transition-opacity ${
              draftMode === 'minutes'
                ? 'border-slate-200 bg-slate-50 opacity-60'
                : 'border-slate-300 bg-white'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="repo-threshold-pct-slider" className="text-xs font-semibold text-slate-800">
                2A. Percentage Delay Threshold (&gt;+{draftPct}%)
                {draftMode === 'minutes' && (
                  <span className="ml-1.5 font-normal text-slate-500">(Ignored in Only Minutes mode)</span>
                )}
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {PCT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDraftPct(preset)}
                    className={`rounded border px-2 py-0.5 font-mono text-xs font-medium transition-colors ${
                      draftPct === preset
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
                id="repo-threshold-pct-slider"
                type="range"
                min={1}
                max={100}
                step={1}
                value={Math.min(100, draftPct)}
                onChange={(e) => setDraftPct(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-slate-900"
              />
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={draftPct}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setDraftPct(Math.min(200, Math.max(1, Math.round(val))));
                    }
                  }}
                  aria-label="Delay threshold percentage"
                  className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-sm font-semibold text-slate-950 focus:border-slate-900 focus:outline-none tabular-nums"
                />
                <span className="font-mono text-sm font-semibold text-slate-700">%</span>
              </div>
            </div>
          </div>

          {/* Minutes Delay Control */}
          <div
            className={`space-y-3 border p-4 transition-opacity ${
              draftMode === 'percent'
                ? 'border-slate-200 bg-slate-50 opacity-60'
                : 'border-slate-300 bg-white'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="repo-threshold-min-slider" className="text-xs font-semibold text-slate-800">
                2B. Minutes Delay Threshold (&ge;+{draftMin} min)
                {draftMode === 'percent' && (
                  <span className="ml-1.5 font-normal text-slate-500">(Ignored in Only % mode)</span>
                )}
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {MIN_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDraftMin(preset)}
                    className={`rounded border px-2 py-0.5 font-mono text-xs font-medium transition-colors ${
                      draftMin === preset
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset}m
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <input
                id="repo-threshold-min-slider"
                type="range"
                min={1}
                max={45}
                step={1}
                value={Math.min(45, draftMin)}
                onChange={(e) => setDraftMin(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-slate-900"
              />
              <div className="flex items-center gap-1 shrink-0">
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={draftMin}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setDraftMin(Math.min(120, Math.max(1, Math.round(val))));
                    }
                  }}
                  aria-label="Delay threshold minutes"
                  className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-sm font-semibold text-slate-950 focus:border-slate-900 focus:outline-none tabular-nums"
                />
                <span className="font-mono text-xs font-semibold text-slate-700">min</span>
              </div>
            </div>
          </div>
        </div>

        {/* Step 3: Sync Buttons */}
        <div className="mt-5 flex flex-col justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center">
          <div className="text-xs text-slate-600">
            Ready to sync: <span className="font-mono font-semibold text-slate-900">{draftRuleText}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onSyncThreshold(draftConfig, false)}
              disabled={syncingThreshold}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingThreshold ? 'animate-spin' : ''}`} />
              {syncingThreshold ? 'Syncing with GitHub...' : 'Sync Rule to GitHub'}
            </button>

            <button
              type="button"
              onClick={() => onSyncThreshold(draftConfig, true)}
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

      {/* Clear Architecture Explanation: How Live GitHub Sync Works */}
      <div className="border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
          <Info className="h-4 w-4 text-slate-700" />
          Architecture Clarity
        </div>
        <h3 className="mt-1 text-base font-semibold text-slate-900">
          How Live GitHub Actions Sync Works Behind the Scenes
        </h3>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
          <div className="border border-slate-200 bg-slate-50 p-4">
            <div className="font-mono text-[11px] font-semibold text-slate-500">STEP 1 · IN-APP ACTION</div>
            <div className="mt-1 font-semibold text-slate-900">Tap &ldquo;Sync Rule to GitHub&rdquo;</div>
            <p className="mt-1.5 leading-relaxed text-slate-600">
              Your browser or installed Chrome Mobile PWA sends your chosen{' '}
              <code className="font-mono">% Delay</code>,{' '}
              <code className="font-mono">Minutes Delay</code>, and{' '}
              <code className="font-mono">Evaluation Mode</code> to this app&apos;s backend endpoint (
              <code className="font-mono">POST /api/github/sync-threshold</code>).
            </p>
          </div>

          <div className="border border-slate-200 bg-slate-50 p-4">
            <div className="font-mono text-[11px] font-semibold text-slate-500">STEP 2 · GITHUB REST API</div>
            <div className="mt-1 font-semibold text-slate-900">
              Updates GitHub Actions Variables Instantly
            </div>
            <p className="mt-1.5 leading-relaxed text-slate-600">
              The server authenticates with GitHub&apos;s official REST API (
              <code className="font-mono">PATCH /repos/.../actions/variables/*</code>) and updates{' '}
              <code className="font-mono">DELAY_THRESHOLD_PCT</code>,{' '}
              <code className="font-mono">DELAY_THRESHOLD_MIN</code>, and{' '}
              <code className="font-mono">DELAY_EVAL_MODE</code> directly on your GitHub repository. No
              code commit or rebuild is needed.
            </p>
          </div>

          <div className="border border-slate-200 bg-slate-50 p-4">
            <div className="font-mono text-[11px] font-semibold text-slate-500">STEP 3 · 15-MIN RUNNER</div>
            <div className="mt-1 font-semibold text-slate-900">
              Injected Into Every GitHub Actions Run
            </div>
            <p className="mt-1.5 leading-relaxed text-slate-600">
              Every 15 minutes (or immediately when you tap{' '}
              <strong>Sync &amp; Run GitHub Monitor Now</strong>),{' '}
              <code className="font-mono">traffic-monitor.yml</code> reads{' '}
              <code className="font-mono">${'{{ vars.DELAY_* }}'}</code> from GitHub and passes them
              into <code className="font-mono">scripts/monitor.mjs</code>.
            </p>
          </div>
        </div>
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
            Executes 24/7 for <span className="font-mono">@shaheryarhassan</span> X alerts, plus 2
            Regional Checkpoint Loop Google Routes calls every 15 mins from 07:00 AM to 12:00 AM
            PKT (calls between 12:01 AM &ndash; 06:45 AM PKT are automatically ignored; &le;4,278
            calls/mo &lt; 5,000 free cap).
          </p>
        </div>

        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <ShieldCheck className="h-4 w-4 text-slate-500" />
            Per-Segment ntfy Dispatch
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {CHECKPOINT_LOOPS.reduce((a, l) => a + l.legs.length, 0)} Segments (2 Loops)
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Dispatches a separate <span className="font-mono">ntfy</span> notification naming the
            exact choked checkpoint segment (e.g. Koral &rarr; Khanna Pul) when congested or
            cleared, plus every new <span className="font-mono">@shaheryarhassan</span> X post.
          </p>
        </div>

        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <KeyRound className="h-4 w-4 text-slate-500" />
            Synced Trigger Rule
          </div>
          <div className="mt-2 font-mono text-base font-semibold text-slate-900 tabular-nums">
            {activeRuleText}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Synced directly to GitHub Actions Variables so every scheduled 15-minute run uses your
            exact percentage and/or minutes rule.
          </p>
        </div>
      </div>

      <div className="border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            GitHub Actions Secrets &amp; Live Synced Variables
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Stored on GitHub under Repository → Settings → Secrets and variables → Actions.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Live GitHub Status</th>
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
                  <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                    {item.required}
                  </td>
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
            2-Loop Checkpoint Coverage ({CHECKPOINT_LOOPS.reduce((a, l) => a + l.legs.length, 0)}{' '}
            Choke-Point Segments · 2 API Calls/Run · 07:00 AM – 12:00 AM PKT)
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Every scheduled 15-minute run breaks both journeys into individual checkpoint-to-checkpoint
            segments so you get alerted on the exact congested stretch.
          </p>
        </div>
        <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-y-0">
          {CHECKPOINT_LOOPS.map((loop) => (
            <div key={loop.id} className="p-5 lg:first:border-r lg:border-slate-200">
              <div className="text-sm font-semibold text-slate-900">{loop.name}</div>
              <p className="mt-1 text-xs text-slate-600">{loop.description}</p>
              <ol className="mt-3 space-y-1.5 text-xs">
                {loop.legs.map((leg, i) => (
                  <li
                    key={leg.id}
                    className="flex items-start justify-between gap-3 border-b border-slate-100 pb-1.5 last:border-b-0"
                  >
                    <span className="text-slate-800">
                      <span className="mr-1.5 font-mono text-[11px] font-semibold text-slate-500">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="font-medium">{leg.corridorName}:</span> {leg.segmentName}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </div>

      <div className="border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Dashboard Focus Corridors ({FOCUS_CORRIDORS.length} Roads)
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
