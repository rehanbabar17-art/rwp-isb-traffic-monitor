import { Check, Clock, Copy, ExternalLink, GitBranch, KeyRound, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { FOCUS_CORRIDORS } from '../shared/corridors';

interface RepoPanelProps {
  githubRepoUrl: string;
  ntfyTopic: string;
  delayThresholdPct: number;
}

export function RepoPanel({ githubRepoUrl, ntfyTopic, delayThresholdPct }: RepoPanelProps) {
  const [copiedSecret, setCopiedSecret] = useState<string | null>(null);

  const secretsChecklist = [
    {
      name: 'NTFY_TOPIC',
      required: 'Configured Secret',
      exampleValue: 'Stored securely in GitHub Actions Secrets',
      purpose: 'Private pseudorandom ntfy topic kept strictly in GitHub Secrets (removed from public README/code).',
    },
    {
      name: 'GOOGLE_MAPS_API_KEY',
      required: 'Recommended',
      exampleValue: 'Direct Google Cloud API key (Routes API)',
      purpose: 'Enables live Google Maps Routes API v2 traffic & road-closure checks across all 8 corridors.',
    },
    {
      name: 'TOMTOM_API_KEY',
      required: 'Optional (Free)',
      exampleValue: 'TomTom Developer API key (2,500 req/day free)',
      purpose: 'Optional free-tier traffic speed & incident checks across all 8 corridors.',
    },
    {
      name: 'CUSTOM_RSS_FEEDS',
      required: 'Optional Var',
      exampleValue: 'Comma-separated HTTPS RSS/Atom URLs',
      purpose: 'Plug in RSS bridges for CAOTG Facebook, @ICT_Police, or @ctprwp alongside built-in Pakistan RSS feeds.',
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
            Automated GitHub Actions workflow runs <code className="font-mono text-xs text-slate-800">scripts/monitor.mjs</code> every 15 minutes, deduplicates active incidents, and dispatches priority alerts to your ntfy topic.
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
            Executes every 15 minutes via <span className="font-mono">.github/workflows/traffic-monitor.yml</span> plus manual on-demand runs with optional dry-run mode.
          </p>
        </div>

        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <ShieldCheck className="h-4 w-4 text-slate-500" />
            Alert Deduplication
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            2 hr window
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Hashes active roadblock and delay signatures in <span className="font-mono">.monitor-state.json</span> via Actions Cache so commuters are alerted immediately on change without spam.
          </p>
        </div>

        <div className="border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            <KeyRound className="h-4 w-4 text-slate-500" />
            Trigger Threshold
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            +{delayThresholdPct}% delay
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Triggers immediately on any confirmed VIP movement or roadblock, or whenever live travel time exceeds normal duration by {delayThresholdPct}% or more.
          </p>
        </div>
      </div>

      <div className="border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Required GitHub Actions Secrets
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Add these under GitHub Repository → Settings → Secrets and variables → Actions. No API keys or personal access tokens are stored in code.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Secret Name</th>
                <th className="px-4 py-2.5 font-semibold">Requirement</th>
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
                          {item.name === 'NTFY_TOPIC' ? 'Copy Topic' : 'Copy Key Name'}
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
            Automated Corridor Coverage ({FOCUS_CORRIDORS.length} Focus Roads)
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
