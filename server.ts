import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FOCUS_CORRIDORS,
  type CorridorDefinition,
  type CorridorTelemetry,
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

const telemetryCache: Record<string, { data: CorridorTelemetry; expiresAt: number }> = {};
let latestIntelScan: { data: IntelScanResult; expiresAt: number } | null = null;
const dispatchHistory: NtfyDispatchRecord[] = [];

const PUBLIC_RSS_FEEDS = [
  {
    label: 'Google News PK (Closures & VIP)',
    url: 'https://news.google.com/rss/search?q=(%22Islamabad%22+OR+%22Rawalpindi%22)+(%22road+block%22+OR+%22roads+closed%22+OR+%22traffic+jam%22+OR+%22traffic+plan%22+OR+%22VIP+movement%22+OR+%22container%22+OR+%22diversion%22+OR+%22Red+Zone%22)+when:2d&hl=en-PK&gl=PK&ceid=PK:en',
  },
  {
    label: 'Google News PK (8 Priority Corridors)',
    url: 'https://news.google.com/rss/search?q=(%22Srinagar+Highway%22+OR+%22Islamabad+Expressway%22+OR+%22Murree+Road%22+OR+%22Jinnah+Avenue%22+OR+%229th+Avenue%22+OR+%22Club+Road%22+OR+%22Old+Airport+Road%22+OR+%22Gulberg%22+OR+%22Faizabad%22)+(%22traffic%22+OR+%22blocked%22+OR+%22closed%22+OR+%22protest%22+OR+%22VIP%22)+when:2d&hl=en-PK&gl=PK&ceid=PK:en',
  },
  {
    label: 'Google News PK (ITP / CTP / CAOTG)',
    url: 'https://news.google.com/rss/search?q=(%22Islamabad+Traffic+Police%22+OR+%22City+Traffic+Police+Rawalpindi%22+OR+%22CAOTG%22+OR+%22Champ+Alerts%22)+(%22traffic%22+OR+%22road%22+OR+%22closed%22+OR+%22diversion%22)+when:2d&hl=en-PK&gl=PK&ceid=PK:en',
  },
  {
    label: 'Dawn Pakistan',
    url: 'https://www.dawn.com/feeds/home',
  },
  {
    label: 'Geo News Pakistan',
    url: 'https://www.geo.tv/rss/1/1',
  },
  {
    label: 'Express Tribune Pakistan',
    url: 'https://tribune.com.pk/feed/pakistan',
  },
];

const TWIN_CITIES_TERMS = [
  'islamabad', 'rawalpindi', 'twin cities', 'faizabad', 'zero point', 'red zone',
  'd-chowk', 'd chowk', 'murree road', 'srinagar highway', 'islamabad expressway',
  'islamabad highway', 'jinnah avenue', '9th avenue', 'club road', 'old airport road',
  'gulberg', 'caotg', 'champ alerts', 'itp', 'ctp rawalpindi', 'serena chowk',
  'rawal dam', 'koral', 'chandni chowk', 'committee chowk', 'blue area',
];
const VIP_TERMS = ['vip movement', 'vvip', 'protocol route', 'foreign dignitary', 'foreign delegation', 'state visit', 'motorcade', 'cricket team route', 'team movement', 'security route'];
const BLOCK_TERMS = ['road block', 'roadblock', 'roads closed', 'road closed', 'sealed', 'container', 'blockade', 'sit-in', 'dharna', 'closure', 'entry closed'];
const DIVERSION_TERMS = ['diversion', 'traffic plan', 'alternate route', 'alternative route', 'detour', 'rerouted', 'traffic advisory'];
const SLOW_TERMS = ['traffic jam', 'gridlock', 'heavy traffic', 'slow traffic', 'massive jam', 'choked', 'long queues', 'snarl', 'congestion', 'bumper-to-bumper'];

function getMapsApiKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

function getTomTomApiKey(): string {
  return (process.env.TOMTOM_API_KEY || '').trim();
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

  let status: TrafficSeverity = 'clear';
  if (delayPercent >= 85 || delaySeconds >= 1200) {
    status = 'blocked';
  } else if (delayPercent >= 40 || delaySeconds >= 480) {
    status = 'heavy';
  } else if (delayPercent >= 15 || delaySeconds >= 180) {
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

  const feeds = [...PUBLIC_RSS_FEEDS];
  const customRaw = (process.env.CUSTOM_RSS_FEEDS || '').trim();
  if (customRaw) {
    for (const entry of customRaw.split(',')) {
      try {
        validatePublicHttpsUrl(entry);
        feeds.push({ label: new URL(entry.trim()).hostname, url: entry.trim() });
      } catch {
        // Ignore invalid custom feed URL
      }
    }
  }

  const seenTitles = new Set<string>();
  const alerts: IntelAlert[] = [];
  const sources: GroundingSource[] = [];
  const seenUris = new Set<string>();

  // 1. Fetch live @shaheryarhassan (CAOTG) tweets via x-tweet-fetcher methodology
  const xtfTweets = await fetchShaheryarHassanTweetsXtf('shaheryarhassan');
  const twoDaysAgoSec = Math.floor(Date.now() / 1000) - 48 * 3600;
  for (const tw of xtfTweets) {
    if (tw.created_timestamp > 0 && tw.created_timestamp < twoDaysAgoSec) continue;
    const lower = tw.text.toLowerCase();
    const matchedCorridor = FOCUS_CORRIDORS.find(
      (c) =>
        lower.includes(c.name.toLowerCase()) ||
        c.watchKeywords.some((kw) => lower.includes(kw.toLowerCase()))
    );
    const isVip = VIP_TERMS.some((t) => lower.includes(t));
    const isBlock = BLOCK_TERMS.some((t) => lower.includes(t)) || lower.includes('accident');
    const isDiversion = DIVERSION_TERMS.some((t) => lower.includes(t));
    const category: IncidentCategory = isVip
      ? 'vip_movement'
      : isBlock
        ? 'road_block'
        : isDiversion
          ? 'diversion'
          : 'slow_traffic';

    const firstLine = tw.text.replace(/\s+/g, ' ').trim().slice(0, 120);
    alerts.push({
      id: `xtf-${tw.tweet_id}`,
      corridorId: matchedCorridor?.id ?? null,
      corridorName: matchedCorridor?.name ?? 'CAOTG (@shaheryarhassan)',
      category,
      severity: isVip || isBlock ? 'critical' : 'high',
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

  await Promise.all(
    feeds.map(async (feed) => {
      try {
        const res = await fetch(feed.url, {
          headers: {
            'User-Agent': 'rwp-isb-traffic-monitor/1.0',
            Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];

        for (const block of blocks) {
          const title = decodeXmlEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1] || '');
          if (!title) continue;

          const linkHref = /<link[^>]+href=["']([^"']+)["'][^>]*\/?>/i.exec(block)?.[1] || '';
          const linkText = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block)?.[1] || '';
          const link = decodeXmlEntities(linkHref || linkText);
          const desc = decodeXmlEntities(/<(description|summary|content)[^>]*>([\s\S]*?)<\/\1>/i.exec(block)?.[1] || '');
          const srcLabel =
            decodeXmlEntities(/<source[^>]*>([\s\S]*?)<\/source>/i.exec(block)?.[1] || '') ||
            feed.label;
          const pubRaw = decodeXmlEntities(
            /<(pubDate|published|updated)[^>]*>([\s\S]*?)<\/\1>/i.exec(block)?.[2] || ''
          );
          const publishedMs = pubRaw ? Date.parse(pubRaw) : NaN;
          const validMs = Number.isFinite(publishedMs) ? publishedMs : null;

          const haystack = `${title} ${desc}`.toLowerCase();
          if (!TWIN_CITIES_TERMS.some((t) => haystack.includes(t))) continue;

          const isVip = VIP_TERMS.some((t) => haystack.includes(t));
          const isBlock = BLOCK_TERMS.some((t) => haystack.includes(t));
          const isDiversion = DIVERSION_TERMS.some((t) => haystack.includes(t));
          const isSlow = SLOW_TERMS.some((t) => haystack.includes(t));
          if (!isVip && !isBlock && !isDiversion && !isSlow) continue;

          const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 72);
          if (seenTitles.has(normTitle)) continue;
          seenTitles.add(normTitle);

          const matchedCorridor = FOCUS_CORRIDORS.find(
            (c) =>
              haystack.includes(c.name.toLowerCase()) ||
              c.watchKeywords.some((kw) => haystack.includes(kw.toLowerCase()))
          );

          const category: IncidentCategory = isVip
            ? 'vip_movement'
            : isBlock
              ? 'road_block'
              : isDiversion
                ? 'diversion'
                : 'slow_traffic';

          alerts.push({
            id: `rss-${Date.now()}-${alerts.length}`,
            corridorId: matchedCorridor?.id ?? null,
            corridorName: matchedCorridor?.name ?? 'Rawalpindi / Islamabad',
            category,
            severity: isVip || isBlock ? 'critical' : isDiversion ? 'high' : 'medium',
            headline: title,
            details: desc && desc !== title ? desc.slice(0, 320) : `Reported via ${srcLabel}.`,
            sourceLabel: srcLabel,
            reportedWindow: formatRelativeAge(validMs),
            alternateSuggestion:
              matchedCorridor?.alternateRoute ||
              'Follow ITP FM 92.4 / CTP Rawalpindi RASTA FM 88.6 for active diversions.',
          });

          if (link && /^https?:\/\//i.test(link) && !seenUris.has(link)) {
            seenUris.add(link);
            sources.push({ title, uri: link });
          }
        }
      } catch {
        // Continue scanning remaining feeds
      }
    })
  );

  const summary =
    alerts.length > 0
      ? `Open RSS & Pakistan traffic feed scan found ${alerts.length} recent Twin Cities traffic, roadblock, or VIP advisory item${alerts.length > 1 ? 's' : ''} across ${feeds.length} public sources (zero AI Studio dependency).`
      : `Scanned ${feeds.length} open public news and traffic advisory feeds for Rawalpindi & Islamabad — no recent roadblock, VIP closure, or major traffic jam notices reported in the last 48 hours.`;

  const result: IntelScanResult = {
    scannedAt: new Date().toISOString(),
    summary,
    alerts: alerts.slice(0, 15),
    sources: sources.slice(0, 15),
  };

  latestIntelScan = { data: result, expiresAt: Date.now() + INTEL_CACHE_TTL_MS };
  return result;
}

const app = express();
app.use(express.json({ limit: '256kb' }));

app.get('/api/config', (_req, res) => {
  res.json({
    defaultNtfyServer: DEFAULT_NTFY_SERVER,
    defaultNtfyTopic: DEFAULT_NTFY_TOPIC,
    delayThresholdPct: Number(process.env.DELAY_THRESHOLD_PCT || 35),
    githubRepoUrl: GITHUB_REPO_URL,
    capabilities: {
      mapsConfigured: Boolean(getMapsApiKey()),
      tomtomConfigured: Boolean(getTomTomApiKey()),
      openRssEnabled: true,
    },
  });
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
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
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
