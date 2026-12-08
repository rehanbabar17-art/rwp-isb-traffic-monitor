import { useState } from 'react';
import { RefreshCw } from 'lucide-react';

type CheckpointLeg = {
  id: string;
  segmentName: string;
  directionLabel?: string;
  liveSec: number;
  staticSec: number;
  delaySec: number;
  delayPct: number;
};

type CheckpointLoop = {
  id: string;
  name: string;
  error?: string;
  legs: CheckpointLeg[];
};

function minutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

function trafficLabel(delayPct: number): { label: string; classes: string } {
  if (delayPct >= 40) return { label: 'Heavy', classes: 'bg-red-100 text-red-800' };
  if (delayPct > 10) return { label: 'Slow', classes: 'bg-amber-100 text-amber-800' };
  return { label: 'Clear', classes: 'bg-emerald-100 text-emerald-800' };
}

export function CheckpointTrafficPanel() {
  const [loops, setLoops] = useState<CheckpointLoop[]>([]);
  const [probedAt, setProbedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshTraffic() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/loops/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Unable to fetch checkpoint traffic.');
      setLoops(Array.isArray(data.loops) ? data.loops : []);
      setProbedAt(typeof data.probedAt === 'string' ? data.probedAt : new Date().toISOString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch checkpoint traffic.');
    } finally {
      setLoading(false);
    }
  }

  const totalLegs = loops.reduce((count, loop) => count + loop.legs.length, 0);

  return (
    <section className="border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-950">Checkpoint-to-checkpoint travel times</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Live Google Routes estimates across the monitored Rawalpindi–Islamabad loops.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {probedAt && (
            <span className="text-[11px] text-slate-500">
              Updated {new Intl.DateTimeFormat('en-PK', {
                timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit',
              }).format(new Date(probedAt))} PKT
            </span>
          )}
          <button
            type="button"
            onClick={refreshTraffic}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            title="Fetch current travel times for the two tracked loops"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Checking…' : loops.length ? 'Refresh route times' : 'Get route times'}
          </button>
        </div>
      </div>

      <div className="px-4 py-3">
        {!loops.length && !loading && !error && (
          <p className="text-xs text-slate-500">
            Tap “Get route times” to request current estimates for each checkpoint leg. This makes two Routes API calls and does not run automatically.
          </p>
        )}
        {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        {loops.length > 0 && (
          <div className="space-y-4">
            {loops.map((loop) => (
              <div key={loop.id}>
                <h3 className="mb-2 text-xs font-semibold text-slate-800">{loop.name}</h3>
                {loop.error ? (
                  <p className="text-xs text-red-700">{loop.error}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wide text-slate-500">
                        <tr className="border-b border-slate-200">
                          <th className="py-2 pr-3 font-medium">Checkpoint segment</th>
                          <th className="py-2 px-2 font-medium">Traffic</th>
                          <th className="py-2 px-2 text-right font-medium">Live</th>
                          <th className="py-2 px-2 text-right font-medium">Normal</th>
                          <th className="py-2 pl-2 text-right font-medium">Delay</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loop.legs.map((leg) => {
                          const traffic = trafficLabel(leg.delayPct);
                          return (
                            <tr key={leg.id} className="border-b border-slate-100 last:border-0">
                              <td className="py-2 pr-3 text-slate-800">
                                {leg.directionLabel || leg.segmentName}
                                {leg.directionLabel && (
                                  <span className="ml-1 text-slate-500">· {leg.segmentName}</span>
                                )}
                              </td>
                              <td className="py-2 px-2">
                                <span className={`rounded-full px-2 py-0.5 font-medium ${traffic.classes}`}>
                                  {traffic.label}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-900">{minutes(leg.liveSec)}</td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600">{minutes(leg.staticSec)}</td>
                              <td className="py-2 pl-2 text-right font-mono tabular-nums text-slate-700">
                                +{Math.round(leg.delaySec / 60)}m · +{leg.delayPct}%
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
            <p className="text-[11px] text-slate-500">
              {totalLegs} checkpoint segments returned. “Normal” is Google Routes’ traffic-free baseline; estimates can vary with live conditions.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
