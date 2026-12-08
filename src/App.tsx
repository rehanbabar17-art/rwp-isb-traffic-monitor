import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  GitBranch,
  Map as MapIcon,
  Menu,
  Radio,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { CorridorMap } from './components/CorridorMap';
import { CheckpointTrafficPanel } from './components/CheckpointTrafficPanel';
import { IntelPanel } from './components/IntelPanel';
import { NtfyPanel, type NtfyDraft } from './components/NtfyPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RepoPanel } from './components/RepoPanel';
import {
  FOCUS_CORRIDORS,
  formatThresholdRuleLabel,
  getEffectiveCorridorSeverity,
  type CorridorDefinition,
  type CorridorTelemetry,
  type DelayEvalMode,
  type DelayThresholdConfig,
  type IntelAlert,
  type IntelScanResult,
  type NtfyDispatchRecord,
  type TrafficSeverity,
} from './shared/corridors';

type WorkspaceTab = 'map' | 'intel' | 'ntfy' | 'github';

const TAB_META: Array<{ id: WorkspaceTab; label: string; breadcrumb: string }> = [
  { id: 'map', label: `Live Map & Corridors (${FOCUS_CORRIDORS.length})`, breadcrumb: 'Live Map & Corridors' },
  { id: 'intel', label: '@shaheryarhassan X Feed', breadcrumb: '@shaheryarhassan (#CAOTG) X Feed' },
  { id: 'ntfy', label: 'ntfy Commuter Alerts', breadcrumb: 'ntfy Commuter Alerts' },
  { id: 'github', label: 'GitHub Automation', breadcrumb: 'GitHub Actions Repo' },
];

const SEVERITY_TEXT: Record<TrafficSeverity, { label: string; className: string }> = {
  clear: { label: 'Clear', className: 'text-emerald-700' },
  moderate: { label: 'Moderate', className: 'text-amber-700' },
  heavy: { label: 'Heavy', className: 'text-orange-700' },
  blocked: { label: 'Blocked', className: 'text-red-700' },
  unknown: { label: 'Not probed', className: 'text-slate-500' },
};

function formatDurationMinutes(seconds: number | null): string {
  if (seconds === null) return '—';
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

function formatDelayImpact(t?: CorridorTelemetry): string {
  if (!t || t.delayPercent === null) return '—';
  const delayMin =
    t.delaySeconds !== null ? Math.round((t.delaySeconds / 60) * 10) / 10 : null;
  if (delayMin !== null && delayMin > 0) {
    return `+${t.delayPercent}% (+${delayMin}m)`;
  }
  return `+${t.delayPercent}%`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('map');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const [selectedCorridorId, setSelectedCorridorId] = useState<string | null>(
    'islamabad-highway'
  );
  const [telemetryById, setTelemetryById] = useState<Record<string, CorridorTelemetry>>({});
  const [probingAll, setProbingAll] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [intel, setIntel] = useState<IntelScanResult | null>(null);
  const [scanningIntel, setScanningIntel] = useState(false);
  const [intelError, setIntelError] = useState<string | null>(null);

  const [ntfyServer, setNtfyServer] = useState('https://ntfy.sh');
  const [ntfyTopic, setNtfyTopic] = useState('');

  const [thresholdConfig, setThresholdConfig] = useState<DelayThresholdConfig>({
    delayThresholdPct: 10,
    delayThresholdMin: 3,
    delayEvalMode: 'percent',
  });
  const [quickPctInput, setQuickPctInput] = useState(10);
  const [quickMinInput, setQuickMinInput] = useState(3);
  const [quickModeInput, setQuickModeInput] = useState<DelayEvalMode>('percent');
  const [githubLiveVars, setGithubLiveVars] = useState<
    Record<string, { value: string; updatedAt: string }>
  >({});
  const [lastGithubSyncAt, setLastGithubSyncAt] = useState<string | null>(null);
  const [syncingThreshold, setSyncingThreshold] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [githubRepoUrl, setGithubRepoUrl] = useState(
    'https://github.com/rehanbabar17-art/rwp-isb-traffic-monitor'
  );
  const [history, setHistory] = useState<NtfyDispatchRecord[]>([]);
  const [sendingNtfy, setSendingNtfy] = useState(false);
  const [sendStatus, setSendStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [draft, setDraft] = useState<NtfyDraft>({
    corridorId: 'islamabad-highway',
    title: 'Twin Cities Traffic Update: Islamabad Highway',
    message:
      'Commuter advisory for Islamabad Highway (Faizabad — Koral Chowk). Check live conditions before departing. Alternate: Lehtrar Road or 9th Avenue -> IJP Road.',
    priority: 4,
    tags: 'rotating_light,car',
  });

  // Listen for Tier 1 & Tier 2 Google Maps Demo Key quota exhaustion events
  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  // Load initial server config, cached telemetry, and dispatch log
  useEffect(() => {
    let active = true;
    async function loadInitial() {
      try {
        const [cfgRes, corrRes, histRes] = await Promise.all([
          fetch('/api/config'),
          fetch('/api/corridors'),
          fetch('/api/alerts/history'),
        ]);
        if (!active) return;

        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          if (cfg.defaultNtfyServer) setNtfyServer(cfg.defaultNtfyServer);
          if (cfg.defaultNtfyTopic) setNtfyTopic(cfg.defaultNtfyTopic);

          const nextPct =
            typeof cfg.delayThresholdPct === 'number' ? cfg.delayThresholdPct : 10;
          const nextMin =
            typeof cfg.delayThresholdMin === 'number' ? cfg.delayThresholdMin : 3;
          const nextMode: DelayEvalMode =
            cfg.delayEvalMode === 'minutes' ||
            cfg.delayEvalMode === 'both' ||
            cfg.delayEvalMode === 'either' ||
            cfg.delayEvalMode === 'percent'
              ? cfg.delayEvalMode
              : 'percent';

          setThresholdConfig({
            delayThresholdPct: nextPct,
            delayThresholdMin: nextMin,
            delayEvalMode: nextMode,
          });
          setQuickPctInput(nextPct);
          setQuickMinInput(nextMin);
          setQuickModeInput(nextMode);

          if (cfg.githubLiveVars) setGithubLiveVars(cfg.githubLiveVars);
          if (cfg.lastGithubSyncAt) setLastGithubSyncAt(cfg.lastGithubSyncAt);
          if (cfg.githubRepoUrl) setGithubRepoUrl(cfg.githubRepoUrl);
        }
        if (corrRes.ok) {
          const corrData = await corrRes.json();
          if (corrData.telemetry) setTelemetryById(corrData.telemetry);
          if (corrData.latestIntel) setIntel(corrData.latestIntel);
        }
        if (histRes.ok) {
          const histData = await histRes.json();
          if (Array.isArray(histData.history)) setHistory(histData.history);
        }
      } catch {
        // Non-blocking initial load
      }
    }
    loadInitial();
    return () => {
      active = false;
    };
  }, []);

  const handleProbeCorridor = useCallback(async (corridorId: string, force = true) => {
    setProbingId(corridorId);
    setProbeError(null);
    try {
      const res = await fetch('/api/corridors/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ corridorId, force }),
      });
      const data = await res.json();
      if (res.status === 429 || data?.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (data?.telemetry) {
        setTelemetryById((prev) => ({ ...prev, ...data.telemetry }));
      }
      if (!res.ok && data?.error) {
        setProbeError(data.error);
      }
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : 'Unable to probe route delay.');
    } finally {
      setProbingId(null);
    }
  }, []);

  const handleRunIntelScan = useCallback(async (force = true) => {
    setScanningIntel(true);
    setIntelError(null);
    try {
      const res = await fetch('/api/intel/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Intelligence scan failed.');
      }
      setIntel(data);
    } catch (err) {
      setIntelError(err instanceof Error ? err.message : 'Failed to scan public traffic sources.');
    } finally {
      setScanningIntel(false);
    }
  }, []);

  const handleRunFullScan = useCallback(async () => {
    setProbingAll(true);
    setProbeError(null);

    const routePromise = fetch('/api/corridors/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: false }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (res.status === 429 || data?.quotaExceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        if (data?.telemetry) {
          setTelemetryById((prev) => ({ ...prev, ...data.telemetry }));
        }
        if (!res.ok && data?.error) {
          setProbeError(data.error);
        }
      })
      .catch((err) => {
        setProbeError(err instanceof Error ? err.message : 'Unable to probe corridors.');
      });

    await Promise.all([routePromise, handleRunIntelScan(true)]);
    setProbingAll(false);
  }, [handleRunIntelScan]);

  const handleComposeFromCorridor = useCallback(
    (corridor: CorridorDefinition) => {
      const t = telemetryById[corridor.id];
      const liveText =
        t && t.liveDurationSeconds !== null
          ? `Live travel time: ${formatDurationMinutes(t.liveDurationSeconds)} (normal: ${formatDurationMinutes(t.staticDurationSeconds)}${t.delayPercent ? `, +${t.delayPercent}% delay` : ''}).`
          : `Segment: ${corridor.segmentLabel}.`;

      setDraft({
        corridorId: corridor.id,
        title: `${corridor.name}: ${t?.status === 'blocked' ? 'Roadblock / Severe Delay' : 'Traffic Advisory'}`,
        message: `${liveText}\n${t?.speedSummary ? `${t.speedSummary}.\n` : ''}Suggested bypass: ${corridor.alternateRoute}`,
        priority: t?.status === 'blocked' ? 5 : t?.status === 'heavy' ? 4 : 3,
        tags: t?.status === 'blocked' ? 'rotating_light,no_entry' : 'warning,car',
      });
      setSendStatus(null);
      setActiveTab('ntfy');
    },
    [telemetryById]
  );

  const handleDraftFromIntelAlert = useCallback((alert: IntelAlert) => {
    const isUrgent = alert.category === 'vip_movement' || alert.category === 'road_block';
    setDraft({
      corridorId: alert.corridorId ?? '',
      title: `${isUrgent ? 'URGENT: ' : ''}${alert.corridorName} — ${alert.headline}`.slice(0, 120),
      message: `${alert.details}\nSource: ${alert.sourceLabel} (${alert.reportedWindow})\nBypass: ${alert.alternateSuggestion}`,
      priority: isUrgent ? 5 : 4,
      tags: isUrgent ? 'rotating_light,no_entry' : 'warning,car',
    });
    setSendStatus(null);
    setActiveTab('ntfy');
  }, []);

  const handleSendNtfy = useCallback(async () => {
    setSendingNtfy(true);
    setSendStatus(null);
    try {
      const res = await fetch('/api/ntfy/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          server: ntfyServer,
          topic: ntfyTopic,
          title: draft.title,
          message: draft.message,
          priority: draft.priority,
          corridorId: draft.corridorId || undefined,
          tags: draft.tags
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (data?.record) {
        setHistory((prev) => [data.record, ...prev].slice(0, 50));
      }
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to deliver ntfy alert.');
      }
      setSendStatus({
        type: 'success',
        text: `Alert delivered to ${ntfyServer.replace(/\/+$/, '')}/${ntfyTopic} (HTTP ${data.record.statusCode}).`,
      });
    } catch (err) {
      setSendStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to send ntfy notification.',
      });
    } finally {
      setSendingNtfy(false);
    }
  }, [ntfyServer, ntfyTopic, draft]);

  const handleSyncThreshold = useCallback(
    async (nextConfig: DelayThresholdConfig, triggerRun = false) => {
      setSyncingThreshold(true);
      setSyncStatus(null);
      try {
        const res = await fetch('/api/github/sync-threshold', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            delayThresholdPct: nextConfig.delayThresholdPct,
            delayThresholdMin: nextConfig.delayThresholdMin,
            delayEvalMode: nextConfig.delayEvalMode,
            triggerRun,
          }),
        });
        const data = await res.json();
        const syncedCfg: DelayThresholdConfig = {
          delayThresholdPct:
            typeof data?.delayThresholdPct === 'number'
              ? data.delayThresholdPct
              : nextConfig.delayThresholdPct,
          delayThresholdMin:
            typeof data?.delayThresholdMin === 'number'
              ? data.delayThresholdMin
              : nextConfig.delayThresholdMin,
          delayEvalMode:
            data?.delayEvalMode === 'minutes' ||
            data?.delayEvalMode === 'both' ||
            data?.delayEvalMode === 'either' ||
            data?.delayEvalMode === 'percent'
              ? data.delayEvalMode
              : nextConfig.delayEvalMode,
        };
        setThresholdConfig(syncedCfg);
        setQuickPctInput(syncedCfg.delayThresholdPct);
        setQuickMinInput(syncedCfg.delayThresholdMin);
        setQuickModeInput(syncedCfg.delayEvalMode);

        if (data?.githubLiveVars) {
          setGithubLiveVars((prev) => ({ ...prev, ...data.githubLiveVars }));
        }
        if (data?.telemetry) {
          setTelemetryById((prev) => ({ ...prev, ...data.telemetry }));
        }
        if (data?.syncedAt) {
          setLastGithubSyncAt(data.syncedAt);
        }
        if (!res.ok) {
          throw new Error(data?.error || 'Failed to sync threshold rule with GitHub.');
        }
        const ruleSummary = formatThresholdRuleLabel(syncedCfg);
        setSyncStatus({
          type: 'success',
          text: `Live-synced [${ruleSummary}] to GitHub Actions Variables (${data.githubRepoSlug})${
            data.workflowDispatched ? ' and triggered a live GitHub Actions monitor run!' : '.'
          }`,
        });
      } catch (err) {
        setSyncStatus({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to sync threshold with GitHub.',
        });
      } finally {
        setSyncingThreshold(false);
      }
    },
    []
  );

  const alertsByCorridor = useMemo(() => {
    const grouped: Record<string, IntelAlert[]> = {};
    for (const alert of intel?.alerts ?? []) {
      if (!alert.corridorId) continue;
      if (!grouped[alert.corridorId]) grouped[alert.corridorId] = [];
      grouped[alert.corridorId].push(alert);
    }
    return grouped;
  }, [intel]);

  const metrics = useMemo(() => {
    let probedCount = 0;
    let activeDisruptions = 0;
    let delaySum = 0;
    let delayCount = 0;

    for (const corridor of FOCUS_CORRIDORS) {
      const t = telemetryById[corridor.id];
      const hasTelemetry = Boolean(t && !t.error && t.status !== 'unknown');
      if (hasTelemetry) {
        probedCount += 1;
      }
      if (t && !t.error && t.delayPercent !== null) {
        delaySum += t.delayPercent;
        delayCount += 1;
      }

      const effective = getEffectiveCorridorSeverity(t, alertsByCorridor[corridor.id] ?? []);
      if (effective.isDisrupted) {
        activeDisruptions += 1;
      }
    }

    const avgDelayPct = delayCount > 0 ? Math.round(delaySum / delayCount) : null;

    return {
      probedCount,
      activeDisruptions,
      avgDelayPct,
      dispatchedCount: history.filter((h) => h.ok).length,
    };
  }, [telemetryById, alertsByCorridor, history]);

  const selectedCorridor = useMemo(
    () => FOCUS_CORRIDORS.find((c) => c.id === selectedCorridorId) ?? FOCUS_CORRIDORS[0],
    [selectedCorridorId]
  );

  const currentTabMeta = TAB_META.find((t) => t.id === activeTab) ?? TAB_META[0];
  const activeRuleSummary = formatThresholdRuleLabel(thresholdConfig);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <OfflineIndicator />

      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Desktop Sidebar Rail */}
        <aside className="hidden w-[260px] shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="flex h-14 items-center border-b border-slate-200 px-5">
            <span className="font-display text-base font-bold tracking-tight text-slate-950 whitespace-nowrap">
              Twin Cities Traffic
            </span>
          </div>

          <nav className="space-y-1 border-b border-slate-200 p-3">
            {TAB_META.map((item) => {
              const Icon =
                item.id === 'map'
                  ? MapIcon
                  : item.id === 'intel'
                    ? Radio
                    : item.id === 'ntfy'
                      ? Bell
                      : GitBranch;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto p-3">
            <div className="px-2 py-1.5 text-[11px] font-semibold text-slate-500">
              Focus Corridors ({FOCUS_CORRIDORS.length})
            </div>
            <div className="mt-1 space-y-0.5">
              {FOCUS_CORRIDORS.map((corridor) => {
                const t = telemetryById[corridor.id];
                const effective = getEffectiveCorridorSeverity(
                  t,
                  alertsByCorridor[corridor.id] ?? []
                );
                const isSelected = selectedCorridorId === corridor.id && activeTab === 'map';
                return (
                  <button
                    key={corridor.id}
                    type="button"
                    onClick={() => {
                      setSelectedCorridorId(corridor.id);
                      setActiveTab('map');
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-slate-100 font-semibold text-slate-950'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate pr-2">{corridor.shortName}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums shrink-0 ${
                        effective.status !== 'unknown'
                          ? SEVERITY_TEXT[effective.status].className
                          : 'text-slate-400'
                      }`}
                    >
                      {effective.hasCriticalAlert
                        ? 'BLOCKED'
                        : t && t.delayPercent !== null
                          ? `+${t.delayPercent}%`
                          : effective.status === 'blocked'
                            ? 'BLOCKED'
                            : '—'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-200 p-4 text-xs text-slate-600">
            <div className="font-medium text-slate-800">Active ntfy Topic</div>
            <div
              className="mt-1 truncate font-mono text-[11px] text-slate-500"
              title={ntfyTopic || 'Configured via GitHub Secret'}
            >
              {ntfyTopic || 'Enter or generate in ntfy tab'}
            </div>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative z-10 flex w-72 max-w-full flex-col bg-white shadow-xl">
              <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
                <span className="font-display text-base font-bold text-slate-950">
                  Twin Cities Traffic
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                  aria-label="Close navigation"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="space-y-1 p-3">
                {TAB_META.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`block w-full rounded-md px-3 py-2.5 text-left text-sm font-medium ${
                      activeTab === item.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
              <div className="border-t border-slate-200 p-3">
                <PWAInstallButton />
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500">
                <span className="hidden sm:inline whitespace-nowrap">Rawalpindi – Islamabad</span>
                <span className="hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <h1 className="truncate text-sm font-semibold text-slate-950">
                  {currentTabMeta.breadcrumb}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Quick Inline Delay Threshold Mode, % & Minutes GitHub Sync Control */}
              <div className="hidden xl:flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
                <select
                  aria-label="Delay threshold evaluation mode"
                  value={quickModeInput}
                  onChange={(e) => setQuickModeInput(e.target.value as DelayEvalMode)}
                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-800 focus:border-slate-900 focus:outline-none"
                >
                  <option value="percent">Only % Delay</option>
                  <option value="minutes">Only Min Delay</option>
                  <option value="both">Both (% AND Min)</option>
                  <option value="either">Either (% OR Min)</option>
                </select>

                {quickModeInput !== 'minutes' && (
                  <div className="flex items-center gap-0.5">
                    <span className="text-[11px] text-slate-500">&gt;</span>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={quickPctInput}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          setQuickPctInput(Math.min(200, Math.max(1, Math.round(v))));
                        }
                      }}
                      aria-label="Quick percentage delay threshold"
                      className="w-11 rounded border border-slate-300 bg-white px-1 py-0.5 text-right font-mono text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none tabular-nums"
                    />
                    <span className="font-mono text-xs font-semibold text-slate-700">%</span>
                  </div>
                )}

                {quickModeInput !== 'percent' && (
                  <div className="flex items-center gap-0.5">
                    <span className="text-[11px] text-slate-500">&ge;</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={quickMinInput}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          setQuickMinInput(Math.min(120, Math.max(1, Math.round(v))));
                        }
                      }}
                      aria-label="Quick minutes delay threshold"
                      className="w-11 rounded border border-slate-300 bg-white px-1 py-0.5 text-right font-mono text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none tabular-nums"
                    />
                    <span className="font-mono text-[11px] font-semibold text-slate-700">m</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    handleSyncThreshold(
                      {
                        delayThresholdPct: quickPctInput,
                        delayThresholdMin: quickMinInput,
                        delayEvalMode: quickModeInput,
                      },
                      false
                    )
                  }
                  disabled={syncingThreshold}
                  className="ml-1 inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  title="Sync % Delay, Minutes Delay, and Evaluation Mode live to GitHub Actions"
                >
                  <GitBranch className={`h-3 w-3 ${syncingThreshold ? 'animate-spin' : ''}`} />
                  {syncingThreshold ? 'Syncing...' : 'Sync GitHub'}
                </button>
              </div>

              <PWAInstallButton />

              <button
                type="button"
                onClick={() => setActiveTab('ntfy')}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Bell className="h-3.5 w-3.5" />
                Dispatch ntfy
              </button>

              <button
                type="button"
                onClick={handleRunFullScan}
                disabled={probingAll || scanningIntel}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${probingAll || scanningIntel ? 'animate-spin' : ''}`}
                />
                {probingAll || scanningIntel ? 'Scanning...' : 'Run Live Scan'}
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 p-4 lg:p-6">
            {syncStatus && activeTab !== 'github' && (
              <div
                className={`flex items-center justify-between gap-3 border px-4 py-2.5 text-xs ${
                  syncStatus.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                <span>{syncStatus.text}</span>
                <button
                  type="button"
                  onClick={() => setSyncStatus(null)}
                  className="font-medium underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Summary Metrics Strip */}
            <section className="grid grid-cols-2 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="p-4">
                <div className="text-xs text-slate-500">Monitored Corridors</div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-950 tabular-nums">
                  {FOCUS_CORRIDORS.length}
                </div>
                <div className="mt-1 text-xs text-slate-500 tabular-nums">
                  {metrics.probedCount} probed via Routes API
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs text-slate-500">Active Disruptions</div>
                <div
                  className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                    metrics.activeDisruptions > 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {metrics.activeDisruptions}
                </div>
                <div className="mt-1 truncate text-xs text-slate-500" title={activeRuleSummary}>
                  {metrics.activeDisruptions > 0
                    ? `${metrics.activeDisruptions} of ${FOCUS_CORRIDORS.length} corridors delayed / blocked`
                    : metrics.probedCount > 0
                      ? `All ${metrics.probedCount} probed corridors clear`
                      : `0 of ${FOCUS_CORRIDORS.length} corridors disrupted`}
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs text-slate-500">Mean Corridor Delay</div>
                <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-950 tabular-nums">
                  {metrics.avgDelayPct !== null ? `+${metrics.avgDelayPct}%` : '—'}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Live ETA vs historical baseline
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">GitHub Alert Rule</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('github')}
                    className="text-[11px] font-medium text-slate-700 underline hover:text-slate-950"
                  >
                    Configure % / Min
                  </button>
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold text-slate-950 tabular-nums truncate">
                  {activeRuleSummary}
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-500">
                  {lastGithubSyncAt
                    ? `Live on GitHub · ${new Date(lastGithubSyncAt).toLocaleTimeString()}`
                    : 'Live-synced with GitHub Actions'}
                </div>
              </div>
            </section>

            {probeError && activeTab === 'map' && (
              <div className="flex items-center justify-between gap-3 border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
                <span>Routes API Notice: {probeError}</span>
                <button
                  type="button"
                  onClick={() => setProbeError(null)}
                  className="font-medium underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {activeTab === 'map' && (
              <div className="space-y-6">
                <CheckpointTrafficPanel />
                <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                  <div className="xl:col-span-7">
                    <CorridorMap
                      selectedCorridorId={selectedCorridorId}
                      onSelectCorridor={(id) => setSelectedCorridorId(id)}
                      telemetryById={telemetryById}
                      intelAlerts={intel?.alerts ?? []}
                      onProbeCorridor={(id) => handleProbeCorridor(id, true)}
                      onComposeAlert={handleComposeFromCorridor}
                      probingId={probingId}
                    />
                  </div>

                  <div className="flex flex-col gap-6 xl:col-span-5">
                  {/* Selected Corridor Detail Inspector */}
                  <div className="border border-slate-200 bg-white p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs text-slate-500">
                          {selectedCorridor.city} · Selected Focus Corridor
                        </div>
                        <h2 className="mt-0.5 text-base font-semibold text-slate-950">
                          {selectedCorridor.name}
                        </h2>
                        <p className="mt-1 text-xs text-slate-600">
                          {selectedCorridor.segmentLabel}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleComposeFromCorridor(selectedCorridor)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3 w-3" />
                        Alert Commuters
                      </button>
                    </div>

                    {(() => {
                      const t = telemetryById[selectedCorridor.id];
                      const effective = getEffectiveCorridorSeverity(
                        t,
                        alertsByCorridor[selectedCorridor.id] ?? []
                      );
                      return (
                        <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                          <div className="grid grid-cols-3 gap-3 text-xs">
                            <div>
                              <div className="text-slate-500">Live ETA</div>
                              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-950 tabular-nums">
                                {formatDurationMinutes(t?.liveDurationSeconds ?? null)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Normal ETA</div>
                              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-700 tabular-nums">
                                {formatDurationMinutes(t?.staticDurationSeconds ?? null)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Delay (% / Min)</div>
                              <div
                                className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                                  SEVERITY_TEXT[effective.status].className
                                }`}
                              >
                                {effective.hasCriticalAlert
                                  ? 'Blocked (X Alert)'
                                  : t && t.delayPercent !== null
                                    ? formatDelayImpact(t)
                                    : SEVERITY_TEXT[effective.status].label}
                              </div>
                            </div>
                          </div>

                          {effective.criticalAlert && (
                            <div className="border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                              <span className="font-semibold">Live X Alert: </span>
                              {effective.criticalAlert.headline}
                            </div>
                          )}

                          {t?.speedSummary && (
                            <div className="text-xs text-slate-700">
                              <span className="font-semibold text-slate-900">Telemetry: </span>
                              {t.speedSummary}
                            </div>
                          )}

                          {t?.error && (
                            <div className="text-xs text-red-700">Probe notice: {t.error}</div>
                          )}

                          <div className="text-xs text-slate-600">
                            <span className="font-semibold text-slate-800">Bypass Route: </span>
                            {selectedCorridor.alternateRoute}
                          </div>

                          <div className="flex items-center justify-between pt-1">
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {t?.probedAt
                                ? `Probed ${new Date(t.probedAt).toLocaleTimeString()}`
                                : 'Click Probe to query Google Routes API'}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleProbeCorridor(selectedCorridor.id, true)}
                              disabled={probingId === selectedCorridor.id}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${probingId === selectedCorridor.id ? 'animate-spin' : ''}`}
                              />
                              {probingId === selectedCorridor.id ? 'Probing...' : 'Probe Corridor'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* All Priority Corridors Status Table */}
                  <div className="flex-1 border border-slate-200 bg-white">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Priority Roads Telemetry ({FOCUS_CORRIDORS.length})
                      </h3>
                      <span className="text-xs text-slate-500">Click row to focus</span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-4 py-2.5 font-semibold">Corridor</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Live</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Delay (% / Min)</th>
                            <th className="px-4 py-2.5 font-semibold text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {FOCUS_CORRIDORS.map((corridor) => {
                            const t = telemetryById[corridor.id];
                            const effective = getEffectiveCorridorSeverity(
                              t,
                              alertsByCorridor[corridor.id] ?? []
                            );
                            const isSelected = selectedCorridor.id === corridor.id;
                            const statusMeta = SEVERITY_TEXT[effective.status];

                            return (
                              <tr
                                key={corridor.id}
                                onClick={() => setSelectedCorridorId(corridor.id)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="px-4 py-2.5">
                                  <div className="font-medium text-slate-900">{corridor.name}</div>
                                  <div className="text-[11px] text-slate-500">{corridor.city}</div>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-slate-800 tabular-nums whitespace-nowrap">
                                  {formatDurationMinutes(t?.liveDurationSeconds ?? null)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                  {formatDelayImpact(t)}
                                </td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center gap-1 font-medium ${statusMeta.className}`}
                                  >
                                    {effective.status === 'blocked' || effective.status === 'heavy' ? (
                                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                    ) : effective.status === 'clear' ? (
                                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                    ) : null}
                                    {statusMeta.label}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'intel' && (
              <IntelPanel
                intel={intel}
                scanning={scanningIntel}
                error={intelError}
                onRunScan={() => handleRunIntelScan(true)}
                onDraftNtfyFromAlert={handleDraftFromIntelAlert}
              />
            )}

            {activeTab === 'ntfy' && (
              <NtfyPanel
                ntfyServer={ntfyServer}
                ntfyTopic={ntfyTopic}
                onServerChange={setNtfyServer}
                onTopicChange={setNtfyTopic}
                draft={draft}
                onDraftChange={setDraft}
                history={history}
                sending={sendingNtfy}
                sendStatus={sendStatus}
                onSend={handleSendNtfy}
              />
            )}

            {activeTab === 'github' && (
              <RepoPanel
                githubRepoUrl={githubRepoUrl}
                ntfyTopic={ntfyTopic}
                thresholdConfig={thresholdConfig}
                githubLiveVars={githubLiveVars}
                lastGithubSyncAt={lastGithubSyncAt}
                syncingThreshold={syncingThreshold}
                syncStatus={syncStatus}
                onSyncThreshold={handleSyncThreshold}
              />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
