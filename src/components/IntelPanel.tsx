import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  TrafficCone,
} from 'lucide-react';
import type { IncidentCategory, IntelAlert, IntelScanResult } from '../shared/corridors';

interface IntelPanelProps {
  intel: IntelScanResult | null;
  scanning: boolean;
  error: string | null;
  onRunScan: () => void;
  onDraftNtfyFromAlert: (alert: IntelAlert) => void;
}

const CATEGORY_LABELS: Record<IncidentCategory, string> = {
  vip_movement: 'VIP Movement',
  road_block: 'Road Block / Closure',
  slow_traffic: 'Slow Traffic',
  diversion: 'Traffic Diversion',
  clear: 'Clear / Normal',
};

const FILTER_OPTIONS: Array<{ id: 'all' | IncidentCategory; label: string }> = [
  { id: 'all', label: 'All Advisories' },
  { id: 'vip_movement', label: 'VIP Movements' },
  { id: 'road_block', label: 'Road Blocks' },
  { id: 'slow_traffic', label: 'Slow Traffic' },
  { id: 'diversion', label: 'Diversions' },
];

function SeverityIcon({ category, severity }: { category: IncidentCategory; severity: IntelAlert['severity'] }) {
  if (category === 'vip_movement') {
    return <ShieldAlert className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />;
  }
  if (category === 'road_block' || severity === 'critical') {
    return <AlertTriangle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />;
  }
  return <TrafficCone className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />;
}

export function IntelPanel({
  intel,
  scanning,
  error,
  onRunScan,
  onDraftNtfyFromAlert,
}: IntelPanelProps) {
  const [filter, setFilter] = useState<'all' | IncidentCategory>('all');

  const filteredAlerts = useMemo(() => {
    if (!intel) return [];
    if (filter === 'all') return intel.alerts;
    return intel.alerts.filter((a) => a.category === filter);
  }, [intel, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Open Traffic Police, CAOTG & News Feed Scanner
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Zero-key live RSS aggregator monitoring Google News Pakistan queries (CAOTG, ITP FM 92.4,
            CTP Rawalpindi RASTA FM 88.6), Dawn, Geo News, Express Tribune, and any custom RSS bridges.
          </p>
        </div>
        <button
          type="button"
          onClick={onRunScan}
          disabled={scanning}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scanning Live Sources...' : 'Scan CAOTG, X & ITP/CTP'}
        </button>
      </div>

      {error && (
        <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filter === opt.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {intel?.scannedAt && (
          <div className="font-mono text-xs text-slate-500 tabular-nums">
            Last scan: {new Date(intel.scannedAt).toLocaleTimeString()}
          </div>
        )}
      </div>

      {scanning && !intel ? (
        <div className="space-y-3 border border-slate-200 bg-white p-6">
          <div className="h-4 w-2/3 animate-pulse bg-slate-200" />
          <div className="h-3 w-full animate-pulse bg-slate-100" />
          <div className="h-3 w-5/6 animate-pulse bg-slate-100" />
        </div>
      ) : !intel ? (
        <div className="border border-slate-200 bg-white p-10 text-center">
          <Radio className="mx-auto h-7 w-7 text-slate-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">
            No live intelligence scan executed yet
          </h3>
          <p className="mx-auto mt-1.5 max-w-lg text-sm text-slate-600">
            Run a live grounded search to pull current Rawalpindi and Islamabad roadblock, protest,
            and VIP convoy advisories from CAOTG, ITP FM 92.4, CTP Rawalpindi, X, Facebook, and local news.
          </p>
          <button
            type="button"
            onClick={onRunScan}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Run First Live Scan
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold text-slate-500">Twin Cities Situation Brief</div>
              <p className="mt-2 text-sm leading-relaxed text-slate-800">{intel.summary}</p>
            </div>

            <div className="border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Corridor Advisories ({filteredAlerts.length})
                </h3>
                <span className="text-xs text-slate-500">
                  Click Draft Alert to dispatch to ntfy commuters
                </span>
              </div>

              {filteredAlerts.length === 0 ? (
                <div className="px-5 py-8 text-sm text-slate-600">
                  No advisories match this category from the latest live search.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {filteredAlerts.map((alert) => (
                    <div key={alert.id} className="p-5 transition-colors hover:bg-slate-50/70">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <div className="mt-0.5">
                            <SeverityIcon category={alert.category} severity={alert.severity} />
                          </div>
                          <div>
                            <h4 className="text-sm font-semibold text-slate-900">
                              {alert.headline}
                            </h4>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="font-medium text-slate-700">{alert.corridorName}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  alert.category === 'vip_movement' || alert.category === 'road_block'
                                    ? 'font-medium text-red-700'
                                    : alert.category === 'clear'
                                      ? 'font-medium text-emerald-700'
                                      : 'font-medium text-amber-700'
                                }
                              >
                                {CATEGORY_LABELS[alert.category]}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{alert.sourceLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px]">{alert.reportedWindow}</span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onDraftNtfyFromAlert(alert)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                        >
                          <Send className="h-3 w-3" />
                          Draft ntfy Alert
                        </button>
                      </div>

                      <p className="mt-2.5 text-sm leading-relaxed text-slate-700">
                        {alert.details}
                      </p>

                      {alert.alternateSuggestion && (
                        <div className="mt-2.5 text-xs text-slate-600">
                          <span className="font-semibold text-slate-800">Suggested Bypass: </span>
                          {alert.alternateSuggestion}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Verified Search Sources ({intel.sources.length})
                </h3>
              </div>
              {intel.sources.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  No external web citations returned for this query window.
                </div>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {intel.sources.map((src) => (
                    <li key={src.uri} className="px-5 py-3">
                      <a
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex items-start justify-between gap-2 text-xs text-slate-700 hover:text-slate-950"
                      >
                        <span className="line-clamp-2 font-medium group-hover:underline">
                          {src.title}
                        </span>
                        <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-slate-700" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-semibold text-slate-900">Monitored Local Channels</h3>
              <dl className="mt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <dt className="font-medium text-slate-800">CAOTG (Champ Alerts On The Go)</dt>
                  <dd className="text-slate-500">Facebook / X Community</dd>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <dt className="font-medium text-slate-800">Islamabad Traffic Police</dt>
                  <dd className="font-mono text-slate-500">FM 92.4 / ICT Police</dd>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <dt className="font-medium text-slate-800">City Traffic Police Rawalpindi</dt>
                  <dd className="font-mono text-slate-500">RASTA FM 88.6</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="font-medium text-slate-800">National News Desks</dt>
                  <dd className="text-slate-500">Dawn / Geo / ARY / Tribune</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
