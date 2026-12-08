import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHECKPOINT_LOOPS,
  FOCUS_CORRIDORS,
  isDelayThresholdExceeded,
  type CheckpointStopSpec,
  type CorridorDefinition,
  type CorridorTelemetry,
  type DelayEvalMode,
  type DelayThresholdConfig,
  type GroundingSource,
  type IncidentCategory,
  type IntelAlert,
  type IntelScanResult,
  type NtfyDispatchRecord,
  type TrafficSeverity,
} from './src/shared/corridors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const INTEL_CACHE_TTL_MS = 5 * 60 * 1000;
const GITHUB_REPO_URL = 'https://github.com/rehanbabar17-art/rwp-isb-traffic-monitor';

const DEFAULT_NTFY_SERVER = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
const DEFAULT_NTFY_TOPIC = (process.env.NTFY_TOPIC || '').trim();
const DEFAULT_GITHUB_REPO = (
  process.env.GITHUB_REPO || 'rehanbabar17-art/rwp-isb-traffic-monitor'
).trim();

function parseEvalMode(raw?: string): DelayEvalMode {
  const m = String(raw || 'percent').trim().toLowerCase();
  if (m === 'minutes' || m === 'both' || m === 'either' || m === 'percent') return m;
  return 'percent';
}

let activeDelayThresholdPct = Math.min(
  200,
  Math.max(1, Math.round(Number(process.env.DELAY_THRESHOLD_PCT || 10) || 10))
);
let activeDelayThresholdMin = Math.min(
  120,
  Math.max(1, Math.round(Number(process.env.DELAY_THRESHOLD_MIN || 3) || 3))
);
let activeDelayEvalMode: DelayEvalMode = parseEvalMode(process.env.DELAY_EVAL_MODE);
let lastGithubSyncAt: string | null = null;

const telemetryCache: Record<string, { data: CorridorTelemetry; expiresAt: number }> = {};
let latestIntelScan: { data: IntelScanResult; expiresAt: number } | null = null;
const dispatchHistory: NtfyDispatchRecord[] = [];

const VIP_TERMS = ['vip movement', 'vvip', 'protocol route', 'foreign dignitary', 'foreign delegation', 'state visit', 'motorcade', 'cricket team route', 'team movement', 'security route'];
const BLOCK_TERMS = ['road block', 'roadblock', 'roads closed', 'road closed', 'sealed', 'container', 'blockade', 'sit-in', 'dharna', 'closure', 'entry closed'];
const DIVERSION_TERMS = ['diversion', 'traffic plan', 'alternate route', 'alternative route', 'detour', 'rerouted', 'traffic advisory'];
const SLOW_TERMS = ['slow traffic', 'heavy traffic', 'traffic jam', 'jammed', 'gridlock', 'congestion', 'choked', 'stuck', 'bumper to bumper', 'long queue', 'accident', 'breakdown'];
const CLEAR_TERMS = ['traffic clear', 'roads clear', 'road clear', 'now clear', 'all clear', 'traffic normal', 'smooth flow', 'flowing smoothly', 'opened for traffic', 'open for traffic', 'reopened', 'blockade lifted', 'diversion lifted'];

function readLocalEnvFallback(key: string): string {
  const fromEnv = (process.env[key] || '').trim();
  if (fromEnv) return fromEnv;
  const envPath = path.join(__dirname, '.env');
  try {
    if (!fs.existsSync(envPath)) return '';
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      if (line.slice(0, eq).trim() !== key) continue;
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      return val.trim();
    }
  } catch {
    // Ignore unreadable .env
  }
  return '';
}

function getMapsApiKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

function getTomTomApiKey(): string {
  return (process.env.TOMTOM_API_KEY || '').trim();
}

function getGithubToken(): string {
  return readLocalEnvFallback('GITHUB_TOKEN') || readLocalEnvFallback('GH_TOKEN');
}

function getGithubRepoSlug(): string {
  return /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(DEFAULT_GITHUB_REPO)
    ? DEFAULT_GITHUB_REPO
    : 'rehanbabar17-art/rwp-isb-traffic-monitor';
}

function parseDurationSeconds(durationStr?: string): number | null {
  if (!durationStr) return null;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(durationStr.trim());
  return match ? Math.round(Number(match[1])) : null;
}

function classifyDelay(liveSec: number | null, staticSec: number | null): {
  delaySeconds: number | null;
  delayPercent: number | null;
  status: TrafficSeverity;
} {
  if (liveSec === null || staticSec === null || staticSec <= 0) {
    return { delaySeconds: null, delayPercent: null, status: 'unknown' };
  }
  const delaySeconds = Math.max(0, liveSec - staticSec);
  const delayPercent = Math.round((delaySeconds / staticSec) * 100);

  const cfg: DelayThresholdConfig = {
    delayThresholdPct: activeDelayThresholdPct,
    delayThresholdMin: activeDelayThresholdMin,
    delayEvalMode: activeDelayEvalMode,
  };
  const thresholdExceeded = isDelayThresholdExceeded(delayPercent, delaySeconds, cfg);

  const heavyPctCutoff = Math.max(activeDelayThresholdPct + 10, 20);
  const blockedPctCutoff = Math.max(activeDelayThresholdPct + 30, 40);
  const heavySecCutoff = Math.max((activeDelayThresholdMin + 3) * 60, 300);
  const blockedSecCutoff = Math.max((activeDelayThresholdMin + 10) * 60, 900);

  let status: TrafficSeverity = 'clear';
  if (!thresholdExceeded) {
    status = 'clear';
  } else if (delayPercent >= blockedPctCutoff || delaySeconds >= blockedSecCutoff) {
    status = 'blocked';
  } else if (delayPercent >= heavyPctCutoff || delaySeconds >= heavySecCutoff) {
    status = 'heavy';
  } else {
    status = 'moderate';
  }
  return { delaySeconds, delayPercent, status };
}

function summarizeSpeedIntervals(
  intervals?: Array<{ speed?: string }>
): string | null {
  if (!intervals || intervals.length === 0) return null;
  let jamCount = 0;
  let slowCount = 0;
  for (const seg of intervals) {
    if (seg.speed === 'TRAFFIC_JAM') jamCount += 1;
    else if (seg.speed === 'SLOW') slowCount += 1;
  }
  if (jamCount > 0) return `${jamCount} traffic jam segment${jamCount > 1 ? 's' : ''} detected`;
  if (slowCount > 0) return `${slowCount} slow-moving segment${slowCount > 1 ? 's' : ''} detected`;
  return 'Normal flow across corridor segments';
}

async function probeCorridorTomTom(corridor: CorridorDefinition): Promise<CorridorTelemetry | null> {
  const key = getTomTomApiKey();
  if (!key) return null;

  try {
    const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${corridor.focusCenter.lat},${corridor.focusCenter.lng}&unit=KMPH&key=${encodeURIComponent(key)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      flowSegmentData?: {
        currentSpeed?: number;
        freeFlowSpeed?: number;
        currentTravelTime?: number;
        freeFlowTravelTime?: number;
        roadClosure?: boolean;
      };
    };
    const seg = data.flowSegmentData;
    if (!seg) return null;

    const liveSec = seg.currentTravelTime ?? null;
    const staticSec = seg.freeFlowTravelTime ?? null;
    const classified = classifyDelay(liveSec, staticSec);
    const status: TrafficSeverity = seg.roadClosure ? 'blocked' : classified.status;

    return {
      corridorId: corridor.id,
      status,
      distanceMeters: null,
      liveDurationSeconds: liveSec,
      staticDurationSeconds: staticSec,
      delaySeconds: classified.delaySeconds,
      delayPercent: classified.delayPercent,
      encodedPolyline: null,
      startLocation: corridor.focusCenter,
      endLocation: corridor.focusCenter,
      speedSummary: seg.roadClosure
        ? 'Road closure flagged by TomTom Flow'
        : `TomTom Flow: ${seg.currentSpeed ?? '?'} km/h vs ${seg.freeFlowSpeed ?? '?'} km/h free-flow`,
      probedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function probeSingleCorridor(
  corridor: CorridorDefinition,
  forceRefresh = false
): Promise<{ telemetry: CorridorTelemetry; quotaExceeded: boolean }> {
  const cached = telemetryCache[corridor.id];
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return { telemetry: cached.data, quotaExceeded: false };
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    const tomtomFallback = await probeCorridorTomTom(corridor);
    if (tomtomFallback) {
      telemetryCache[corridor.id] = {
        data: tomtomFallback,
        expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
      };
      return { telemetry: tomtomFallback, quotaExceeded: false };
    }
    return {
      quotaExceeded: false,
      telemetry: {
        corridorId: corridor.id,
        status: 'unknown',
        distanceMeters: null,
        liveDurationSeconds: null,
        staticDurationSeconds: null,
        delaySeconds: null,
        delayPercent: null,
        encodedPolyline: null,
        startLocation: null,
        endLocation: null,
        speedSummary: null,
        probedAt: new Date().toISOString(),
        error: 'Configure GOOGLE_MAPS_API_KEY or TOMTOM_API_KEY for live route delay telemetry.',
      },
    };
  }

  const endpoint = 'https://routes.googleapis.com/directions/v2:computeRoutes';
  const body = {
    origin: { address: corridor.originAddress },
    intermediates: [
      {
        address: corridor.destinationAddress,
        vehicleStopover: true,
      },
    ],
    destination: { address: corridor.originAddress },
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_AWARE',
    extraComputations: ['TRAFFIC_ON_POLYLINE'],
    languageCode: 'en-US',
    regionCode: 'PK',
    units: 'METRIC',
  };

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters,routes.legs.startLocation,routes.legs.endLocation,routes.travelAdvisory.speedReadingIntervals',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
      body: JSON.stringify(body),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      error?: { status?: string; message?: string; code?: number };
      routes?: Array<{
        duration?: string;
        staticDuration?: string;
        distanceMeters?: number;
        polyline?: { encodedPolyline?: string };
        legs?: Array<{
          duration?: string;
          staticDuration?: string;
          distanceMeters?: number;
          startLocation?: { latLng?: { latitude: number; longitude: number } };
          endLocation?: { latLng?: { latitude: number; longitude: number } };
        }>;
        travelAdvisory?: {
          speedReadingIntervals?: Array<{ speed?: string }>;
        };
      }>;
    };

    if (!response.ok) {
      const isQuota =
        response.status === 429 ||
        payload?.error?.status === 'RESOURCE_EXHAUSTED' ||
        (payload?.error?.message || '').toLowerCase().includes('quota');

      return {
        quotaExceeded: isQuota,
        telemetry: {
          corridorId: corridor.id,
          status: 'unknown',
          distanceMeters: null,
          liveDurationSeconds: null,
          staticDurationSeconds: null,
          delaySeconds: null,
          delayPercent: null,
          encodedPolyline: null,
          startLocation: null,
          endLocation: null,
          speedSummary: null,
          probedAt: new Date().toISOString(),
          error: payload?.error?.message || `Routes API error (${response.status})`,
        },
      };
    }

    const route = payload.routes?.[0];
    if (!route) {
      const telemetry: CorridorTelemetry = {
        corridorId: corridor.id,
        status: 'blocked',
        distanceMeters: null,
        liveDurationSeconds: null,
        staticDurationSeconds: null,
        delaySeconds: null,
        delayPercent: null,
        encodedPolyline: null,
        startLocation: null,
        endLocation: null,
        speedSummary: 'No drivable route returned — possible full road closure',
        probedAt: new Date().toISOString(),
      };
      telemetryCache[corridor.id] = { data: telemetry, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS };
      return { telemetry, quotaExceeded: false };
    }

    const fwdLeg = route.legs?.[0];
    const revLeg = route.legs?.[1];
    const fwdLive = parseDurationSeconds(fwdLeg?.duration ?? route.duration);
    const fwdStatic = parseDurationSeconds(fwdLeg?.staticDuration ?? route.staticDuration);
    const revLive = parseDurationSeconds(revLeg?.duration);
    const revStatic = parseDurationSeconds(revLeg?.staticDuration);

    const fwdClass = classifyDelay(fwdLive, fwdStatic);
    const revClass = classifyDelay(revLive, revStatic);

    // Report the worse direction so one-way closures/jams are immediately highlighted
    const useReverse =
      (revClass.delayPercent ?? -1) > (fwdClass.delayPercent ?? -1);
    const liveDurationSeconds = useReverse ? revLive : fwdLive;
    const staticDurationSeconds = useReverse ? revStatic : fwdStatic;
    const { delaySeconds, delayPercent, status } = useReverse ? revClass : fwdClass;

    const startLatLng = fwdLeg?.startLocation?.latLng;
    const endLatLng = fwdLeg?.endLocation?.latLng;
    const dirNote =
      fwdClass.delayPercent !== null && revClass.delayPercent !== null
        ? `Outbound +${fwdClass.delayPercent}% · Inbound +${revClass.delayPercent}%`
        : summarizeSpeedIntervals(route.travelAdvisory?.speedReadingIntervals);

    const telemetry: CorridorTelemetry = {
      corridorId: corridor.id,
      status,
      distanceMeters: fwdLeg?.distanceMeters ?? route.distanceMeters ?? null,
      liveDurationSeconds,
      staticDurationSeconds,
      delaySeconds,
      delayPercent,
      encodedPolyline: route.polyline?.encodedPolyline ?? null,
      startLocation: startLatLng
        ? { lat: startLatLng.latitude, lng: startLatLng.longitude }
        : null,
      endLocation: endLatLng ? { lat: endLatLng.latitude, lng: endLatLng.longitude } : null,
      speedSummary: dirNote,
      probedAt: new Date().toISOString(),
    };

    telemetryCache[corridor.id] = { data: telemetry, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS };
    return { telemetry, quotaExceeded: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error contacting Routes API';
    return {
      quotaExceeded: false,
      telemetry: {
        corridorId: corridor.id,
        status: 'unknown',
        distanceMeters: null,
        liveDurationSeconds: null,
        staticDurationSeconds: null,
        delaySeconds: null,
        delayPercent: null,
        encodedPolyline: null,
        startLocation: null,
        endLocation: null,
        speedSummary: null,
        probedAt: new Date().toISOString(),
        error: message,
      },
    };
  }
}

function validatePublicHttpsUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  const isPrivateOrLocal =
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':');

  if (isPrivateOrLocal) {
    throw new Error('Private, loopback, and raw IP hosts are blocked for security.');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function sanitizeHeaderValue(value: string, maxLen = 180): string {
  return value.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatRelativeAge(publishedMs: number | null): string {
  if (publishedMs === null) return 'Recent';
  const diffMin = Math.max(1, Math.round((Date.now() - publishedMs) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return new Date(publishedMs).toLocaleDateString();
}

interface XtfHydratedTweet {
  tweet_id: string;
  author: string;
  author_name: string;
  text: string;
  created_at: string;
  created_timestamp: number;
  likes: number;
  retweets: number;
  replies: number;
  views: number;
  url: string;
}

async function fetchShaheryarHassanTweetsXtf(username = 'shaheryarhassan'): Promise<XtfHydratedTweet[]> {
  const discovered = new Set<string>();

  try {
    const snapRes = await fetch(`https://r.jina.ai/https://x.com/${encodeURIComponent(username)}`, {
      headers: {
        'User-Agent': 'x-tweet-fetcher/3.1.0',
        Accept: 'text/plain, text/markdown, text/html;q=0.9, */*;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (snapRes.ok) {
      const snapText = await snapRes.text();
      const re = new RegExp(`${username}/status/(\\d{15,20})`, 'gi');
      for (const m of snapText.matchAll(re)) {
        discovered.add(m[1]);
      }
      if (discovered.size === 0) {
        for (const m of snapText.matchAll(/\/status\/(\d{15,20})/g)) {
          discovered.add(m[1]);
        }
      }
    }
  } catch {
    // Fallback gracefully if snapshot endpoint times out
  }

  const tweets: XtfHydratedTweet[] = [];
  for (const id of [...discovered].slice(0, 8)) {
    try {
      const fxRes = await fetch(
        `https://api.fxtwitter.com/${encodeURIComponent(username)}/status/${encodeURIComponent(id)}`,
        {
          headers: { 'User-Agent': 'x-tweet-fetcher/3.1.0', Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!fxRes.ok) continue;
      const payload = (await fxRes.json()) as {
        tweet?: {
          id?: string;
          text?: string;
          created_at?: string;
          created_timestamp?: number;
          likes?: number;
          retweets?: number;
          replies?: number;
          views?: number;
          author?: { screen_name?: string; name?: string };
        };
      };
      const tw = payload.tweet;
      if (!tw || !tw.id || !tw.text) continue;
      const handle = tw.author?.screen_name || username;
      if (handle.toLowerCase() !== username.toLowerCase()) continue;

      const createdTs =
        Number(tw.created_timestamp) ||
        (tw.created_at ? Math.floor(Date.parse(tw.created_at) / 1000) : 0);

      tweets.push({
        tweet_id: String(tw.id),
        author: `@${handle}`,
        author_name: tw.author?.name || 'Shaheryar Hassan',
        text: tw.text,
        created_at: tw.created_at || '',
        created_timestamp: createdTs,
        likes: Number(tw.likes || 0),
        retweets: Number(tw.retweets || 0),
        replies: Number(tw.replies || 0),
        views: Number(tw.views || 0),
        url: `https://x.com/${handle}/status/${tw.id}`,
      });
    } catch {
      // Continue hydrating remaining IDs
    }
  }

  tweets.sort((a, b) => b.created_timestamp - a.created_timestamp);
  return tweets;
}

async function runOpenIntelligenceScan(forceRefresh = false): Promise<IntelScanResult> {
  if (!forceRefresh && latestIntelScan && latestIntelScan.expiresAt > Date.now()) {
    return latestIntelScan.data;
  }

  const alerts: IntelAlert[] = [];
  const sources: GroundingSource[] = [];
  const seenUris = new Set<string>();

  // Fetch live @shaheryarhassan (CAOTG) tweets via x-tweet-fetcher methodology
  const xtfTweets = await fetchShaheryarHassanTweetsXtf('shaheryarhassan');
  const nowSec = Math.floor(Date.now() / 1000);
  const twoDaysAgoSec = nowSec - 48 * 3600;
  const sixHoursAgoSec = nowSec - 6 * 3600;

  for (const tw of xtfTweets) {
    if (tw.created_timestamp > 0 && tw.created_timestamp < twoDaysAgoSec) continue;
    const lower = tw.text.toLowerCase();
    const matchedCorridor = FOCUS_CORRIDORS.find(
      (c) =>
        lower.includes(c.name.toLowerCase()) ||
        c.watchKeywords.some((kw) => lower.includes(kw.toLowerCase()))
    );
    const isClear = CLEAR_TERMS.some((t) => lower.includes(t)) && !lower.includes('not clear');
    const isVip = !isClear && VIP_TERMS.some((t) => lower.includes(t));
    const isBlock = !isClear && BLOCK_TERMS.some((t) => lower.includes(t));
    const isDiversion = !isClear && DIVERSION_TERMS.some((t) => lower.includes(t));
    const isSlow = !isClear && SLOW_TERMS.some((t) => lower.includes(t));

    // Skip unrelated non-traffic posts so they don't count as traffic disruptions
    if (!isClear && !isVip && !isBlock && !isDiversion && !isSlow) continue;

    const category: IncidentCategory = isClear
      ? 'clear'
      : isVip
        ? 'vip_movement'
        : isBlock
          ? 'road_block'
          : isDiversion
            ? 'diversion'
            : 'slow_traffic';

    const isFreshCritical =
      (isVip || isBlock) && (tw.created_timestamp === 0 || tw.created_timestamp >= sixHoursAgoSec);

    const firstLine = tw.text.replace(/\s+/g, ' ').trim().slice(0, 120);
    alerts.push({
      id: `xtf-${tw.tweet_id}`,
      corridorId: matchedCorridor?.id ?? null,
      corridorName: matchedCorridor?.name ?? 'CAOTG (@shaheryarhassan)',
      category,
      severity: isClear ? 'low' : isFreshCritical ? 'critical' : 'high',
      headline: `${tw.author}: ${firstLine}`,
      details: `${tw.text} (❤️ ${tw.likes} · 🔁 ${tw.retweets} · 👁 ${tw.views})`,
      sourceLabel: 'X @shaheryarhassan (x-tweet-fetcher)',
      reportedWindow: formatRelativeAge(tw.created_timestamp ? tw.created_timestamp * 1000 : null),
      alternateSuggestion:
        matchedCorridor?.alternateRoute ||
        'Champ Alerts On The Go (#CAOTG) live X feed update.',
    });
    if (!seenUris.has(tw.url)) {
      seenUris.add(tw.url);
      sources.push({
        title: `@shaheryarhassan: ${firstLine}`,
        uri: tw.url,
      });
    }
  }

  const summary =
    alerts.length > 0
      ? `Live @shaheryarhassan (Champ Alerts On The Go / #CAOTG) X timeline scan returned ${alerts.length} recent update${alerts.length > 1 ? 's' : ''} via x-tweet-fetcher.`
      : `Scanned @shaheryarhassan (Champ Alerts On The Go / #CAOTG) X timeline via x-tweet-fetcher — no new posts in the last 48 hours.`;

  const result: IntelScanResult = {
    scannedAt: new Date().toISOString(),
    summary,
    alerts: alerts.slice(0, 15),
    sources: sources.slice(0, 15),
  };

  latestIntelScan = { data: result, expiresAt: Date.now() + INTEL_CACHE_TTL_MS };
  return result;
}

function upsertEnvKey(content: string, key: string, val: string): string {
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(content)) {
    return content.replace(re, `${key}="${val}"`);
  }
  return `${content.trim()}\n${key}="${val}"\n`;
}

function updateLocalThresholdFiles(cfg: DelayThresholdConfig) {
  process.env.DELAY_THRESHOLD_PCT = String(cfg.delayThresholdPct);
  process.env.DELAY_THRESHOLD_MIN = String(cfg.delayThresholdMin);
  process.env.DELAY_EVAL_MODE = cfg.delayEvalMode;

  // Update local .env if present (gitignored)
  const envPath = path.join(__dirname, '.env');
  try {
    if (fs.existsSync(envPath)) {
      let content = fs.readFileSync(envPath, 'utf8');
      content = upsertEnvKey(content, 'DELAY_THRESHOLD_PCT', String(cfg.delayThresholdPct));
      content = upsertEnvKey(content, 'DELAY_THRESHOLD_MIN', String(cfg.delayThresholdMin));
      content = upsertEnvKey(content, 'DELAY_EVAL_MODE', cfg.delayEvalMode);
      fs.writeFileSync(envPath, content, 'utf8');
    }
  } catch {
    // Non-fatal
  }

  // Update local scripts/monitor.mjs defaults
  const monitorPath = path.join(__dirname, 'scripts', 'monitor.mjs');
  try {
    if (fs.existsSync(monitorPath)) {
      let content = fs.readFileSync(monitorPath, 'utf8');
      content = content
        .replace(
          /const DELAY_THRESHOLD_PCT = Number\(process\.env\.DELAY_THRESHOLD_PCT \|\| \d+\);/,
          `const DELAY_THRESHOLD_PCT = Number(process.env.DELAY_THRESHOLD_PCT || ${cfg.delayThresholdPct});`
        )
        .replace(
          /const DELAY_THRESHOLD_MIN = Number\(process\.env\.DELAY_THRESHOLD_MIN \|\| \d+\);/,
          `const DELAY_THRESHOLD_MIN = Number(process.env.DELAY_THRESHOLD_MIN || ${cfg.delayThresholdMin});`
        )
        .replace(
          /const DELAY_EVAL_MODE = normalizeEvalMode\(process\.env\.DELAY_EVAL_MODE \|\| '[a-z]+'\);/,
          `const DELAY_EVAL_MODE = normalizeEvalMode(process.env.DELAY_EVAL_MODE || '${cfg.delayEvalMode}');`
        );
      fs.writeFileSync(monitorPath, content, 'utf8');
    }
  } catch {
    // Non-fatal
  }

  // Update local .github/workflows/traffic-monitor.yml defaults
  const wfPath = path.join(__dirname, '.github', 'workflows', 'traffic-monitor.yml');
  try {
    if (fs.existsSync(wfPath)) {
      let content = fs.readFileSync(wfPath, 'utf8');
      content = content
        .replace(
          /DELAY_THRESHOLD_PCT: \$\{\{ vars\.DELAY_THRESHOLD_PCT \|\| '\d+' \}\}/,
          `DELAY_THRESHOLD_PCT: \${{ vars.DELAY_THRESHOLD_PCT || '${cfg.delayThresholdPct}' }}`
        )
        .replace(
          /DELAY_THRESHOLD_MIN: \$\{\{ vars\.DELAY_THRESHOLD_MIN \|\| '\d+' \}\}/,
          `DELAY_THRESHOLD_MIN: \${{ vars.DELAY_THRESHOLD_MIN || '${cfg.delayThresholdMin}' }}`
        )
        .replace(
          /DELAY_EVAL_MODE: \$\{\{ vars\.DELAY_EVAL_MODE \|\| '[a-z]+' \}\}/,
          `DELAY_EVAL_MODE: \${{ vars.DELAY_EVAL_MODE || '${cfg.delayEvalMode}' }}`
        );
      fs.writeFileSync(wfPath, content, 'utf8');
    }
  } catch {
    // Non-fatal
  }
}

async function upsertGithubActionsVariable(
  repoSlug: string,
  token: string,
  name: string,
  value: string
): Promise<void> {
  const patchRes = await fetch(
    `https://api.github.com/repos/${repoSlug}/actions/variables/${encodeURIComponent(name)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'rwp-isb-traffic-monitor',
      },
      body: JSON.stringify({ name, value }),
      signal: AbortSignal.timeout(10000),
    }
  );

  if (patchRes.status === 404) {
    const postRes = await fetch(
      `https://api.github.com/repos/${repoSlug}/actions/variables`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'rwp-isb-traffic-monitor',
        },
        body: JSON.stringify({ name, value }),
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!postRes.ok) {
      const errBody = await postRes.text();
      throw new Error(
        `GitHub Actions Variable ${name} creation failed (HTTP ${postRes.status}): ${errBody.slice(0, 160)}`
      );
    }
  } else if (!patchRes.ok) {
    const errBody = await patchRes.text();
    throw new Error(
      `GitHub Actions Variable ${name} update failed (HTTP ${patchRes.status}): ${errBody.slice(0, 160)}`
    );
  }
}

function reclassifyCachedTelemetry() {
  for (const entry of Object.values(telemetryCache)) {
    const t = entry.data;
    if (t.liveDurationSeconds !== null && t.staticDurationSeconds !== null) {
      const classified = classifyDelay(t.liveDurationSeconds, t.staticDurationSeconds);
      t.status = classified.status;
      t.delayPercent = classified.delayPercent;
      t.delaySeconds = classified.delaySeconds;
    }
  }
}

const app = express();
app.use(express.json({ limit: '256kb' }));

app.get('/api/config', async (_req, res) => {
  const token = getGithubToken();
  const repoSlug = getGithubRepoSlug();
  const githubLiveVars: Record<string, { value: string; updatedAt: string }> = {};

  // Pull live DELAY_THRESHOLD_PCT, DELAY_THRESHOLD_MIN, DELAY_EVAL_MODE variables from GitHub Actions
  if (token) {
    try {
      const ghRes = await fetch(
        `https://api.github.com/repos/${repoSlug}/actions/variables?per_page=30`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'rwp-isb-traffic-monitor',
          },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (ghRes.ok) {
        const payload = (await ghRes.json()) as {
          variables?: Array<{ name?: string; value?: string; updated_at?: string }>;
        };
        let newestSyncTime = lastGithubSyncAt;
        for (const v of payload.variables || []) {
          if (!v.name || typeof v.value !== 'string') continue;
          githubLiveVars[v.name] = {
            value: v.value,
            updatedAt: v.updated_at || '',
          };
          if (v.name === 'DELAY_THRESHOLD_PCT') {
            const parsedPct = Number(v.value);
            if (Number.isFinite(parsedPct) && parsedPct >= 1 && parsedPct <= 200) {
              activeDelayThresholdPct = Math.round(parsedPct);
            }
          } else if (v.name === 'DELAY_THRESHOLD_MIN') {
            const parsedMin = Number(v.value);
            if (Number.isFinite(parsedMin) && parsedMin >= 1 && parsedMin <= 120) {
              activeDelayThresholdMin = Math.round(parsedMin);
            }
          } else if (v.name === 'DELAY_EVAL_MODE') {
            activeDelayEvalMode = parseEvalMode(v.value);
          }
          if (v.updated_at && (!newestSyncTime || v.updated_at > newestSyncTime)) {
            newestSyncTime = v.updated_at;
          }
        }
        if (newestSyncTime) {
          lastGithubSyncAt = newestSyncTime;
        }
      }
    } catch {
      // Fall back to current active values if GitHub API is unreachable
    }
  }

  res.json({
    defaultNtfyServer: DEFAULT_NTFY_SERVER,
    defaultNtfyTopic: DEFAULT_NTFY_TOPIC,
    delayThresholdPct: activeDelayThresholdPct,
    delayThresholdMin: activeDelayThresholdMin,
    delayEvalMode: activeDelayEvalMode,
    githubLiveVars,
    githubRepoUrl: GITHUB_REPO_URL,
    githubRepoSlug: repoSlug,
    githubSyncConfigured: Boolean(token),
    lastGithubSyncAt,
    capabilities: {
      mapsConfigured: Boolean(getMapsApiKey()),
      tomtomConfigured: Boolean(getTomTomApiKey()),
      openRssEnabled: true,
      githubSyncConfigured: Boolean(token),
    },
  });
});

app.post('/api/github/sync-threshold', async (req, res) => {
  try {
    const rawPct =
      req.body?.delayThresholdPct !== undefined
        ? Number(req.body.delayThresholdPct)
        : activeDelayThresholdPct;
    const rawMin =
      req.body?.delayThresholdMin !== undefined
        ? Number(req.body.delayThresholdMin)
        : activeDelayThresholdMin;
    const rawMode =
      req.body?.delayEvalMode !== undefined
        ? parseEvalMode(req.body.delayEvalMode)
        : activeDelayEvalMode;
    const triggerRun = Boolean(req.body?.triggerRun);

    if (!Number.isFinite(rawPct) || rawPct < 1 || rawPct > 200) {
      res.status(400).json({
        error: 'Percentage delay threshold must be between 1% and 200%.',
      });
      return;
    }
    if (!Number.isFinite(rawMin) || rawMin < 1 || rawMin > 120) {
      res.status(400).json({
        error: 'Minutes delay threshold must be between 1 and 120 minutes.',
      });
      return;
    }

    const nextPct = Math.round(rawPct);
    const nextMin = Math.round(rawMin);
    const nextMode = rawMode;

    activeDelayThresholdPct = nextPct;
    activeDelayThresholdMin = nextMin;
    activeDelayEvalMode = nextMode;

    updateLocalThresholdFiles({
      delayThresholdPct: nextPct,
      delayThresholdMin: nextMin,
      delayEvalMode: nextMode,
    });
    reclassifyCachedTelemetry();

    const token = getGithubToken();
    const repoSlug = getGithubRepoSlug();

    if (!token) {
      res.status(400).json({
        error:
          'GITHUB_TOKEN is not set in this deployed server environment. Add GITHUB_TOKEN in AI Studio Settings → Secrets / Environment Variables so the Shared/Mobile PWA can sync directly with GitHub Actions.',
        delayThresholdPct: nextPct,
        delayThresholdMin: nextMin,
        delayEvalMode: nextMode,
        githubSynced: false,
      });
      return;
    }

    // 1. Live-sync all 3 variables to GitHub Actions Repository Variables
    await Promise.all([
      upsertGithubActionsVariable(repoSlug, token, 'DELAY_THRESHOLD_PCT', String(nextPct)),
      upsertGithubActionsVariable(repoSlug, token, 'DELAY_THRESHOLD_MIN', String(nextMin)),
      upsertGithubActionsVariable(repoSlug, token, 'DELAY_EVAL_MODE', nextMode),
    ]);

    // 2. Optionally trigger an immediate GitHub Actions workflow run with the newly synced variables
    let workflowDispatched = false;
    if (triggerRun) {
      const dispRes = await fetch(
        `https://api.github.com/repos/${repoSlug}/actions/workflows/traffic-monitor.yml/dispatches`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'rwp-isb-traffic-monitor',
          },
          body: JSON.stringify({
            ref: 'main',
            inputs: {
              send_test: 'false',
              dry_run: 'false',
              force_google_probe: 'true',
            },
          }),
          signal: AbortSignal.timeout(10000),
        }
      );
      workflowDispatched = dispRes.ok;
    }

    lastGithubSyncAt = new Date().toISOString();

    res.json({
      ok: true,
      delayThresholdPct: nextPct,
      delayThresholdMin: nextMin,
      delayEvalMode: nextMode,
      githubSynced: true,
      githubRepoSlug: repoSlug,
      workflowDispatched,
      syncedAt: lastGithubSyncAt,
      githubLiveVars: {
        DELAY_THRESHOLD_PCT: { value: String(nextPct), updatedAt: lastGithubSyncAt },
        DELAY_THRESHOLD_MIN: { value: String(nextMin), updatedAt: lastGithubSyncAt },
        DELAY_EVAL_MODE: { value: nextMode, updatedAt: lastGithubSyncAt },
      },
      telemetry: Object.fromEntries(
        Object.entries(telemetryCache).map(([id, item]) => [id, item.data])
      ),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to sync threshold with GitHub.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/corridors', (_req, res) => {
  const telemetry: Record<string, CorridorTelemetry> = {};
  for (const corridor of FOCUS_CORRIDORS) {
    if (telemetryCache[corridor.id]) {
      telemetry[corridor.id] = telemetryCache[corridor.id].data;
    }
  }
  res.json({
    corridors: FOCUS_CORRIDORS,
    telemetry,
    latestIntel: latestIntelScan?.data ?? null,
  });
});

app.post('/api/corridors/probe', async (req, res) => {
  try {
    const corridorId = typeof req.body?.corridorId === 'string' ? req.body.corridorId.trim() : '';
    const force = Boolean(req.body?.force);

    const targets = corridorId
      ? FOCUS_CORRIDORS.filter((c) => c.id === corridorId)
      : FOCUS_CORRIDORS;

    if (targets.length === 0) {
      res.status(400).json({ error: 'Unknown corridorId specified.' });
      return;
    }

    const results: Record<string, CorridorTelemetry> = {};
    let quotaExceeded = false;

    for (const corridor of targets) {
      const outcome = await probeSingleCorridor(corridor, force);
      results[corridor.id] = outcome.telemetry;
      if (outcome.quotaExceeded) {
        quotaExceeded = true;
        break;
      }
    }

    res.status(quotaExceeded ? 429 : 200).json({
      probedAt: new Date().toISOString(),
      quotaExceeded,
      telemetry: results,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to probe corridors';
    res.status(500).json({ error: message });
  }
});

function buildGoogleWaypoint(stop: CheckpointStopSpec, _isIntermediate = false) {
  return stop.latLng
    ? {
        location: {
          latLng: { latitude: stop.latLng.lat, longitude: stop.latLng.lng },
          ...(typeof stop.heading === 'number' ? { heading: stop.heading } : {}),
        },
      }
    : { address: stop.address };
}

function buildRotatedLoopSpec(loop: (typeof CHECKPOINT_LOOPS)[number], startOffset: number) {
  if (!startOffset || startOffset <= 0 || loop.stops.length === 0) {
    return {
      origin: loop.origin,
      stops: loop.stops,
      destination: loop.destination,
      legOffset: 0,
    };
  }
  const ring = [loop.origin, ...loop.stops];
  const n = ring.length;
  const idx = startOffset % n;
  const rotatedOrigin = ring[idx];
  const rotatedStops = [...ring.slice(idx + 1), ...ring.slice(0, idx)];
  return {
    origin: rotatedOrigin,
    stops: rotatedStops,
    destination: rotatedOrigin,
    legOffset: idx,
  };
}

app.post('/api/loops/probe', async (req, res) => {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.status(400).json({ error: 'GOOGLE_MAPS_API_KEY not configured on server.' });
    return;
  }

  const targetLoopId = typeof req.body?.loopId === 'string' ? req.body.loopId.trim() : '';
  const includeSteps = req.body?.includeSteps === true;
  const rotateLoop1 = req.body?.rotateLoop1 === true;
  const targetLoops = targetLoopId
    ? CHECKPOINT_LOOPS.filter((l) => l.id === targetLoopId)
    : CHECKPOINT_LOOPS;

  const fieldMask = includeSteps
    ? 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters,routes.legs.startLocation,routes.legs.endLocation,routes.legs.polyline.encodedPolyline,routes.legs.steps.navigationInstruction,routes.legs.steps.distanceMeters,routes.legs.steps.startLocation'
    : 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters,routes.legs.startLocation,routes.legs.endLocation';

  try {
    const loopsOut = [];
    for (const loop of targetLoops) {
      const startOffset = rotateLoop1
        ? loop.id === 'loop-1-expressway-blue-area'
          ? 8
          : loop.id === 'loop-2-rwp-srinagar-9th'
            ? 6
            : 0
        : 0;
      const specLoop = buildRotatedLoopSpec(loop, startOffset);
      const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': fieldMask,
        },
        body: JSON.stringify({
          origin: buildGoogleWaypoint(specLoop.origin, false),
          intermediates: specLoop.stops.map((s) => buildGoogleWaypoint(s, true)),
          destination: buildGoogleWaypoint(specLoop.destination, false),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          languageCode: 'en-US',
          regionCode: 'PK',
          units: 'METRIC',
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
        routes?: Array<{
          duration?: string;
          staticDuration?: string;
          distanceMeters?: number;
          legs?: Array<{
            duration?: string;
            staticDuration?: string;
            distanceMeters?: number;
            startLocation?: { latLng?: { latitude: number; longitude: number } };
            endLocation?: { latLng?: { latitude: number; longitude: number } };
            polyline?: { encodedPolyline?: string };
            steps?: Array<{
              distanceMeters?: number;
              startLocation?: { latLng?: { latitude: number; longitude: number } };
              navigationInstruction?: { maneuver?: string; instructions?: string };
            }>;
          }>;
        }>;
      };

      if (!response.ok) {
        loopsOut.push({
          id: loop.id,
          name: loop.name,
          error: payload?.error?.message || `HTTP ${response.status}`,
          legs: [],
        });
        continue;
      }

      const route = payload.routes?.[0];
      const legs = (route?.legs || []).map((leg, i) => {
        const specIndex = (i + specLoop.legOffset) % loop.legs.length;
        const spec = loop.legs[specIndex];
        const liveSec = parseDurationSeconds(leg.duration) ?? 0;
        const staticSec = parseDurationSeconds(leg.staticDuration) ?? 0;
        const delaySec = Math.max(0, liveSec - staticSec);
        const delayPct = staticSec > 0 ? Math.round((delaySec / staticSec) * 100) : 0;
        return {
          index: i,
          id: spec?.id || `leg-${i}`,
          segmentName: spec?.segmentName || `Leg ${i + 1}`,
          directionLabel: spec?.directionLabel || '',
          distanceMeters: leg.distanceMeters ?? 0,
          liveSec,
          staticSec,
          delaySec,
          delayPct,
          startLocation: leg.startLocation?.latLng || null,
          endLocation: leg.endLocation?.latLng || null,
          ...(includeSteps
            ? {
                encodedPolyline: leg.polyline?.encodedPolyline || null,
                steps: (leg.steps || []).map((s) => ({
                  distanceMeters: s.distanceMeters ?? 0,
                  maneuver: s.navigationInstruction?.maneuver || '',
                  instructions: (s.navigationInstruction?.instructions || '').replace(/\s+/g, ' '),
                  startLocation: s.startLocation?.latLng || null,
                })),
              }
            : {}),
        };
      });

      loopsOut.push({
        id: loop.id,
        name: loop.name,
        totalDistanceMeters: route?.distanceMeters ?? 0,
        totalLiveSec: parseDurationSeconds(route?.duration) ?? 0,
        totalStaticSec: parseDurationSeconds(route?.staticDuration) ?? 0,
        legs,
      });
    }

    res.json({ probedAt: new Date().toISOString(), loops: loopsOut });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to probe checkpoint loops';
    res.status(500).json({ error: message });
  }
});

app.post('/api/intel/scan', async (req, res) => {
  try {
    const force = Boolean(req.body?.force);
    const data = await runOpenIntelligenceScan(force);
    res.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to scan open traffic feeds';
    res.status(500).json({ error: message });
  }
});

app.post('/api/ntfy/send', async (req, res) => {
  try {
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : DEFAULT_NTFY_TOPIC;
    const rawServer =
      typeof req.body?.server === 'string' && req.body.server.trim()
        ? req.body.server.trim()
        : DEFAULT_NTFY_SERVER;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const corridorId =
      typeof req.body?.corridorId === 'string' ? req.body.corridorId.trim() : undefined;
    const rawPriority = Number(req.body?.priority ?? 4);
    const priority = Number.isFinite(rawPriority)
      ? Math.min(5, Math.max(1, Math.round(rawPriority)))
      : 4;
    const tags: string[] = Array.isArray(req.body?.tags)
      ? req.body.tags
          .filter((t: unknown): t is string => typeof t === 'string')
          .map((t: string) => t.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24))
          .filter(Boolean)
          .slice(0, 5)
      : ['rotating_light', 'car'];

    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(topic)) {
      res.status(400).json({
        error: 'Topic must be 3–64 characters using only letters, numbers, hyphens, or underscores.',
      });
      return;
    }
    if (!title || !message) {
      res.status(400).json({ error: 'Alert title and message body are required.' });
      return;
    }

    let serverBase: string;
    try {
      serverBase = validatePublicHttpsUrl(rawServer);
    } catch (validationErr) {
      res.status(400).json({
        error: validationErr instanceof Error ? validationErr.message : 'Invalid ntfy server.',
      });
      return;
    }

    const targetUrl = `${serverBase}/${encodeURIComponent(topic)}`;
    const headers: Record<string, string> = {
      Title: sanitizeHeaderValue(title, 140),
      Priority: String(priority),
      Tags: sanitizeHeaderValue(tags.join(','), 120),
      'Content-Type': 'text/plain; charset=utf-8',
    };

    const ntfyToken = (process.env.NTFY_TOKEN || '').trim();
    if (ntfyToken) {
      headers.Authorization = `Bearer ${ntfyToken}`;
    }

    const ntfyRes = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: message.slice(0, 2000),
    });

    const record: NtfyDispatchRecord = {
      id: `ntfy-${Date.now()}`,
      sentAt: new Date().toISOString(),
      server: serverBase,
      topic,
      title: sanitizeHeaderValue(title, 140),
      message: message.slice(0, 2000),
      priority,
      tags,
      corridorId,
      ok: ntfyRes.ok,
      statusCode: ntfyRes.status,
      error: ntfyRes.ok ? undefined : `ntfy returned HTTP ${ntfyRes.status}`,
    };

    dispatchHistory.unshift(record);
    if (dispatchHistory.length > 50) dispatchHistory.pop();

    if (!ntfyRes.ok) {
      res.status(502).json({ error: record.error, record });
      return;
    }

    res.json({ ok: true, record });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send ntfy alert';
    res.status(500).json({ error: message });
  }
});

app.get('/api/alerts/history', (_req, res) => {
  res.json({ history: dispatchHistory });
});

async function startServer() {
  const { createServer: createHttpServer } = await import('node:http');
  const httpServer = createHttpServer(app);

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use((_req, res, next) => {
      res.setHeader('Permissions-Policy', 'geolocation=*');
      next();
    });
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Twin Cities Traffic Watch running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
