import { useState } from 'react';
import { Bell, Check, Copy, ExternalLink, RefreshCw, Send } from 'lucide-react';
import { FOCUS_CORRIDORS, type NtfyDispatchRecord } from '../shared/corridors';

export interface NtfyDraft {
  corridorId: string;
  title: string;
  message: string;
  priority: number;
  tags: string;
}

interface NtfyPanelProps {
  ntfyServer: string;
  ntfyTopic: string;
  onServerChange: (server: string) => void;
  onTopicChange: (topic: string) => void;
  draft: NtfyDraft;
  onDraftChange: (next: NtfyDraft) => void;
  history: NtfyDispatchRecord[];
  sending: boolean;
  sendStatus: { type: 'success' | 'error'; text: string } | null;
  onSend: () => void;
}

const PRIORITY_OPTIONS = [
  { value: 5, label: '5 — Urgent (VIP Closure / Full Block)' },
  { value: 4, label: '4 — High (Heavy Delay / Diversion)' },
  { value: 3, label: '3 — Default (Moderate Slowdown)' },
  { value: 2, label: '2 — Low (Route Reopened / Clear)' },
];

function generatePseudorandomTopic(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `rwp-isb-traffic-${suffix}`;
}

export function NtfyPanel({
  ntfyServer,
  ntfyTopic,
  onServerChange,
  onTopicChange,
  draft,
  onDraftChange,
  history,
  sending,
  sendStatus,
  onSend,
}: NtfyPanelProps) {
  const [copiedField, setCopiedField] = useState<'topic' | 'url' | 'curl' | null>(null);

  const subscribeUrl = `${ntfyServer.replace(/\/+$/, '')}/${ntfyTopic}`;
  const curlSnippet = `curl -H "Title: RWP/ISB Traffic Test" -H "Priority: 4" -d "Test commuter alert for Srinagar Highway." ${subscribeUrl}`;

  async function copyValue(value: string, field: 'topic' | 'url' | 'curl') {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="space-y-5 border border-slate-200 bg-white p-6 lg:col-span-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Dispatch Commuter Alert via ntfy</h2>
            <p className="mt-1 text-sm text-slate-600">
              Publish real-time roadblock, VIP movement, and diversion alerts directly to subscribed
              Rawalpindi and Islamabad commuters on Android, iOS, and desktop.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ntfy-topic" className="block text-xs font-semibold text-slate-700">
                Pseudorandom ntfy Topic
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="ntfy-topic"
                  type="text"
                  value={ntfyTopic}
                  onChange={(e) => onTopicChange(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  placeholder="rwp-isb-traffic-xxxxxxxxxxxx"
                />
                <button
                  type="button"
                  onClick={() => onTopicChange(generatePseudorandomTopic())}
                  title="Generate new pseudorandom topic"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  New
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="ntfy-server" className="block text-xs font-semibold text-slate-700">
                ntfy Server (HTTPS)
              </label>
              <input
                id="ntfy-server"
                type="url"
                value={ntfyServer}
                onChange={(e) => onServerChange(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                placeholder="https://ntfy.sh"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="alert-corridor" className="block text-xs font-semibold text-slate-700">
                Focus Corridor
              </label>
              <select
                id="alert-corridor"
                value={draft.corridorId}
                onChange={(e) => {
                  const id = e.target.value;
                  const found = FOCUS_CORRIDORS.find((c) => c.id === id);
                  onDraftChange({
                    ...draft,
                    corridorId: id,
                    title: found ? `${found.name} Traffic Advisory` : draft.title,
                  });
                }}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="">Twin Cities General</option>
                {FOCUS_CORRIDORS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.city})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="alert-priority" className="block text-xs font-semibold text-slate-700">
                Notification Priority
              </label>
              <select
                id="alert-priority"
                value={draft.priority}
                onChange={(e) => onDraftChange({ ...draft, priority: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="alert-title" className="block text-xs font-semibold text-slate-700">
              Alert Title
            </label>
            <input
              id="alert-title"
              type="text"
              value={draft.title}
              onChange={(e) => onDraftChange({ ...draft, title: e.target.value })}
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              placeholder="e.g., VIP Movement Alert: Srinagar Highway / Zero Point"
            />
          </div>

          <div>
            <label htmlFor="alert-message" className="block text-xs font-semibold text-slate-700">
              Commuter Message Body
            </label>
            <textarea
              id="alert-message"
              rows={4}
              value={draft.message}
              onChange={(e) => onDraftChange({ ...draft, message: e.target.value })}
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              placeholder="Describe blocked chowks, expected delay, and suggested bypass road..."
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-slate-500">
              Target endpoint:{' '}
              <span className="font-mono text-slate-800">{subscribeUrl}</span>
            </div>
            <button
              type="button"
              onClick={onSend}
              disabled={sending || !draft.title.trim() || !draft.message.trim() || !ntfyTopic.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? 'Publishing to ntfy...' : 'Send Live Alert to Commuters'}
            </button>
          </div>

          {sendStatus && (
            <div
              className={`border px-4 py-3 text-xs ${
                sendStatus.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {sendStatus.text}
            </div>
          )}
        </div>

        <div className="space-y-5 lg:col-span-2">
          <div className="border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Commuter Subscription Details</h3>
              <a
                href={subscribeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950 hover:underline"
              >
                Open Topic
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              This pseudorandom topic uses 60 bits of random entropy so outsiders cannot guess or
              subscribe accidentally. Share only with intended Twin Cities commuters.
            </p>

            <div className="mt-4 space-y-3">
              <div className="border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>Topic Name (for ntfy Android / iOS app)</span>
                  <button
                    type="button"
                    onClick={() => copyValue(ntfyTopic, 'topic')}
                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950"
                  >
                    {copiedField === 'topic' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="mt-1 break-all font-mono text-xs font-semibold text-slate-900">
                  {ntfyTopic}
                </div>
              </div>

              <div className="border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>Direct Web Subscribe URL</span>
                  <button
                    type="button"
                    onClick={() => copyValue(subscribeUrl, 'url')}
                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950"
                  >
                    {copiedField === 'url' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="mt-1 break-all font-mono text-xs text-slate-800">{subscribeUrl}</div>
              </div>

              <div className="border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>CLI Test Command</span>
                  <button
                    type="button"
                    onClick={() => copyValue(curlSnippet, 'curl')}
                    className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950"
                  >
                    {copiedField === 'curl' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="mt-1 overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-700">
                  {curlSnippet}
                </pre>
              </div>
            </div>
          </div>

          <div className="border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Bell className="h-3.5 w-3.5 text-slate-500" />
              Mobile Push Preview
            </div>
            <div className="mt-3 border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-mono">{ntfyTopic}</span>
                <span className="font-mono">Priority {draft.priority}/5</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-900">
                {draft.title || 'Untitled Traffic Advisory'}
              </div>
              <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-slate-700">
                {draft.message || 'Your commuter advisory message will appear here.'}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Session Dispatch Log ({history.length})
          </h3>
          <span className="text-xs text-slate-500">Real HTTP deliveries sent via ntfy</span>
        </div>

        {history.length === 0 ? (
          <div className="px-5 py-8 text-sm text-slate-600">
            No alerts dispatched in this session yet. Send a test or live corridor advisory above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-5 py-2.5 font-semibold">Timestamp</th>
                  <th className="px-4 py-2.5 font-semibold">Topic</th>
                  <th className="px-4 py-2.5 font-semibold">Title</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Priority</th>
                  <th className="px-5 py-2.5 font-semibold text-right">HTTP Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {new Date(item.sentAt).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-800 whitespace-nowrap">
                      {item.topic}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{item.title}</td>
                    <td className="px-4 py-3 font-mono text-right text-slate-700 tabular-nums">
                      P{item.priority}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className={item.ok ? 'text-emerald-700' : 'text-red-700'}>
                        {item.ok ? `Delivered (${item.statusCode})` : `Failed (${item.statusCode})`}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
