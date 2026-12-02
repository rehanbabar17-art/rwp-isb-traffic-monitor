#!/usr/bin/env node
/**
 * Twin Cities Traffic Monitor (Rawalpindi & Islamabad) — Bidirectional & Free-Tier Optimized
 *
 * 100% standalone Node.js 22 script — ZERO npm dependencies and ZERO dependency on Google AI Studio.
 * Designed to run automatically on GitHub Actions every 15 minutes or locally via `node scripts/monitor.mjs`.
 *
 * Bidirectional Coverage (Both Carriageways on all 8 Corridors):
 *  - Evaluates BOTH directions (Inbound & Outbound) on every road so directional VIP blocks,
 *    checkpoint bottlenecks (e.g. Faizabad -> Koral vs Koral -> Faizabad), and one-way container
 *    closures are never missed.
 *
 * Free-Tier Optimization (Option 2 + Hybrid):
 *  1. Open Pakistan RSS & Advisory Feeds (Google News PK for CAOTG / ITP / CTP / Twin Cities,
 *     Dawn, Geo News, Express Tribune + CUSTOM_RSS_FEEDS): Runs 24/7 every 15 mins (100% free).
 *  2. TomTom Traffic Flow & Incidents API (set TOMTOM_API_KEY): Checks both carriageways on all 8
 *     corridors + Twin Cities incident bounding box every 15 mins 24/7 (~1,632 req/day, safely inside
 *     TomTom's 2,500 free req/day limit).
 *  3. Google Maps Routes API v2 (set GOOGLE_MAPS_API_KEY):
 *     - Uses `TRAFFIC_AWARE` (Pro tier: 5,000 free calls/month instead of 1,000).
 *     - Automatically runs during Pakistan active commute windows (07:30–11:30 & 16:00–20:00 PKT,
 *       every 30 minutes -> 16 runs/day × 8 bidirectional probes = 128 calls/day ≈ 3,840 calls/month),
 *       staying 100% inside the 5,000/month Google Maps free tier while checking both directions!
 *     - Override anytime with `FORCE_GOOGLE_PROBE=true` to force an immediate Google Routes probe.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env
  }
}

loadLocalEnv();

function cleanSecret(val) {
  const s = (val || '').trim();
  return s.startsWith('REPLACE_WITH_') ? '' : s;
}

const STATE_FILE = path.resolve(process.cwd(), '.monitor-state.json');
const NTFY_SERVER = (cleanSecret(process.env.NTFY_SERVER) || 'https://ntfy.sh').replace(/\/+$/, '');
const NTFY_TOPIC = cleanSecret(process.env.NTFY_TOPIC);
const NTFY_TOKEN = cleanSecret(process.env.NTFY_TOKEN);
const TOMTOM_API_KEY = cleanSecret(process.env.TOMTOM_API_KEY);
const GOOGLE_MAPS_API_KEY = cleanSecret(process.env.GOOGLE_MAPS_API_KEY);
const CUSTOM_RSS_FEEDS = cleanSecret(process.env.CUSTOM_RSS_FEEDS);
const DELAY_THRESHOLD_PCT = Number(process.env.DELAY_THRESHOLD_PCT || 10);
const ALERT_MAX_AGE_HOURS = Number(process.env.ALERT_MAX_AGE_HOURS || 12);
const DRY_RUN = process.env.DRY_RUN === 'true';
const SEND_TEST = process.env.SEND_TEST === 'true';
const FORCE_GOOGLE_PROBE = process.env.FORCE_GOOGLE_PROBE === 'true';
const FORCE_LATEST_TWEET = process.env.FORCE_LATEST_TWEET === 'true';
const X_TARGET_USER = (cleanSecret(process.env.X_TARGET_USER) || 'shaheryarhassan').replace(/^@/, '');
const XTF_NITTER = cleanSecret(process.env.XTF_NITTER || process.env.NITTER_URL);
const XTF_USER_AGENT = 'x-tweet-fetcher/3.1.0';
const XTF_CACHE_MAX = 500;

const CORRIDORS = [
  {
    id: 'old-airport-road',
    name: 'Old Airport Road',
    city: 'Rawalpindi',
    forwardLabel: 'Chaklala Scheme III -> Koral Chowk',
    reverseLabel: 'Koral Chowk -> Chaklala Scheme III',
    originCoords: { lat: 33.5978, lng: 73.0846 },
    destinationCoords: { lat: 33.6114, lng: 73.1337 },
    originAddress: 'Chaklala Scheme 3, Old Airport Road, Rawalpindi, Pakistan',
    destinationAddress: 'Koral Chowk, Islamabad Expressway, Islamabad, Pakistan',
    alternate: 'Chaklala Cantt inner link via Airport Link Road or Gulzar-e-Quaid service lane',
    keywords: ['old airport road', 'chaklala', 'nur khan', 'amma chowk', 'scheme 3', 'scheme iii'],
  },
  {
    id: 'gulberg-avenue',
    name: 'Gulberg Avenue',
    city: 'Islamabad',
    forwardLabel: 'Gulberg Greens -> Expressway Interchange',
    reverseLabel: 'Expressway Interchange -> Gulberg Greens',
    originCoords: { lat: 33.5889, lng: 73.1674 },
    destinationCoords: { lat: 33.6085, lng: 73.1449 },
    originAddress: 'Gulberg Greens, Islamabad, Pakistan',
    destinationAddress: 'Gulberg Interchange, Islamabad Expressway, Islamabad, Pakistan',
    alternate: 'Koral Service Road or PWD / Naval Anchorage link roads',
    keywords: ['gulberg avenue', 'gulberg greens', 'gulberg interchange', 'gulberg expressway'],
  },
  {
    id: 'islamabad-highway',
    name: 'Islamabad Highway',
    city: 'Twin Cities',
    forwardLabel: 'Faizabad -> Koral Chowk',
    reverseLabel: 'Koral Chowk -> Faizabad',
    originCoords: { lat: 33.6632, lng: 73.0842 },
    destinationCoords: { lat: 33.6114, lng: 73.1337 },
    originAddress: 'Faizabad Interchange, Islamabad, Pakistan',
    destinationAddress: 'Koral Chowk, Islamabad Expressway, Islamabad, Pakistan',
    alternate: 'Lehtrar Road, Park Road, or 9th Avenue -> IJP Road bypass',
    keywords: ['islamabad highway', 'islamabad expressway', 'faizabad', 'khanna pul', 'koral chowk', 'sohan', 't-chowk', 'zero point'],
  },
  {
    id: '9th-avenue',
    name: '9th Avenue',
    city: 'Islamabad',
    forwardLabel: 'IJP Road -> Sector F-8 / Jinnah Ave',
    reverseLabel: 'Sector F-8 / Jinnah Ave -> IJP Road',
    originCoords: { lat: 33.6534, lng: 73.0309 },
    destinationCoords: { lat: 33.7042, lng: 73.0598 },
    originAddress: '9th Avenue and IJP Road, Islamabad, Pakistan',
    destinationAddress: '9th Avenue and Jinnah Avenue, Sector F-8, Islamabad, Pakistan',
    alternate: '10th Avenue / Sector G-9-G-10 service roads or 7th Avenue',
    keywords: ['9th avenue', 'ninth avenue', 'agha shahi avenue', 'ijp road', 'faqir aipee', 'peshawar mor'],
  },
  {
    id: 'murree-road',
    name: 'Murree Road',
    city: 'Rawalpindi',
    forwardLabel: 'Committee Chowk -> Faizabad',
    reverseLabel: 'Faizabad -> Committee Chowk',
    originCoords: { lat: 33.6063, lng: 73.0658 },
    destinationCoords: { lat: 33.6621, lng: 73.0825 },
    originAddress: 'Committee Chowk, Murree Road, Rawalpindi, Pakistan',
    destinationAddress: 'Faizabad Interchange, Rawalpindi, Pakistan',
    alternate: 'Rawal Road, Saidpur Road, or IJP Road to bypass Chandni Chowk / Shamsabad',
    keywords: ['murree road', 'committee chowk', 'chandni chowk', 'shamsabad', '6th road', 'sixth road', 'liaquat bagh', 'marir chowk'],
  },
  {
    id: 'club-road',
    name: 'Club Road',
    city: 'Islamabad',
    forwardLabel: 'Rawal Dam Chowk -> Serena / Kashmir Chowk',
    reverseLabel: 'Serena / Kashmir Chowk -> Rawal Dam Chowk',
    originCoords: { lat: 33.6889, lng: 73.1135 },
    destinationCoords: { lat: 33.7115, lng: 73.1008 },
    originAddress: 'Rawal Dam Chowk, Park Road, Islamabad, Pakistan',
    destinationAddress: 'Serena Hotel, Club Road, Islamabad, Pakistan',
    alternate: 'Park Road -> Chak Shahzad link or 7th Avenue -> Margalla Road',
    keywords: ['club road', 'rawal dam chowk', 'kashmir chowk', 'sports complex', 'aabpara'],
  },
  {
    id: 'srinagar-highway',
    name: 'Srinagar Highway',
    city: 'Islamabad',
    forwardLabel: 'Serena Chowk -> Sector G-13 / Motorway',
    reverseLabel: 'Sector G-13 / Motorway -> Serena Chowk',
    originCoords: { lat: 33.7112, lng: 73.0992 },
    destinationCoords: { lat: 33.6494, lng: 72.9718 },
    originAddress: 'Serena Chowk, Srinagar Highway, Islamabad, Pakistan',
    destinationAddress: 'Sector G-13, Srinagar Highway, Islamabad, Pakistan',
    alternate: 'Margalla Road (north) or IJP Road / Service Road South (G-10/G-11)',
    keywords: ['srinagar highway', 'kashmir highway', 'serena chowk', 'zero point', 'g-11', 'g-13', 'chungi 26', '26 number'],
  },
  {
    id: 'jinnah-avenue',
    name: 'Jinnah Avenue',
    city: 'Islamabad',
    forwardLabel: 'D-Chowk / Blue Area -> F-8 / F-10 Markaz',
    reverseLabel: 'F-8 / F-10 Markaz -> D-Chowk / Blue Area',
    originCoords: { lat: 33.7165, lng: 73.0688 },
    destinationCoords: { lat: 33.7042, lng: 73.0598 },
    originAddress: 'D-Chowk, Jinnah Avenue, Islamabad, Pakistan',
    destinationAddress: 'F-10 Markaz, Jinnah Avenue, Islamabad, Pakistan',
    alternate: 'Margalla Road (parallel north) or Nazim-ud-Din Road / Ibn-e-Sina Road',
    keywords: ['jinnah avenue', 'blue area', 'd-chowk', 'd chowk', 'centaurus', 'red zone', 'express chowk', 'nadra chowk', 'constitution avenue'],
  },
];

const PUBLIC_RSS_FEEDS = [
  {
    label: 'Google News PK (Twin Cities Closures & VIP)',
    url: 'https://news.google.com/rss/search?q=(%22Islamabad%22+OR+%22Rawalpindi%22)+(%22road+block%22+OR+%22roads+closed%22+OR+%22traffic+jam%22+OR+%22traffic+plan%22+OR+%22VIP+movement%22+OR+%22container%22+OR+%22diversion%22+OR+%22Red+Zone%22)+when:1d&hl=en-PK&gl=PK&ceid=PK:en',
  },
  {
    label: 'Google News PK (8 Priority Corridors)',
    url: 'https://news.google.com/rss/search?q=(%22Srinagar+Highway%22+OR+%22Islamabad+Expressway%22+OR+%22Murree+Road%22+OR+%22Jinnah+Avenue%22+OR+%229th+Avenue%22+OR+%22Club+Road%22+OR+%22Old+Airport+Road%22+OR+%22Gulberg%22+OR+%22Faizabad%22)+(%22traffic%22+OR+%22blocked%22+OR+%22closed%22+OR+%22protest%22+OR+%22VIP%22)+when:1d&hl=en-PK&gl=PK&ceid=PK:en',
  },
  {
    label: 'Google News PK (ITP / CTP / CAOTG)',
    url: 'https://news.google.com/rss/search?q=(%22Islamabad+Traffic+Police%22+OR+%22City+Traffic+Police+Rawalpindi%22+OR+%22CAOTG%22+OR+%22Champ+Alerts%22)+(%22traffic%22+OR+%22road%22+OR+%22closed%22+OR+%22diversion%22)+when:1d&hl=en-PK&gl=PK&ceid=PK:en',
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

const VIP_TERMS = [
  'vip movement', 'vvip', 'protocol route', 'foreign dignitary', 'foreign delegation',
  'state visit', 'prime minister convoy', 'president movement', 'motorcade',
  'cricket team route', 'team movement', 'security route',
];

const BLOCK_TERMS = [
  'road block', 'roadblock', 'roads closed', 'road closed', 'sealed', 'container',
  'containers placed', 'blockade', 'sit-in', 'dharna', 'protest blocks',
  'entry closed', 'shut down', 'closure',
];

const DIVERSION_TERMS = [
  'diversion', 'traffic plan', 'alternate route', 'alternative route',
  'detour', 'rerouted', 'traffic advisory',
];

const SLOW_TERMS = [
  'traffic jam', 'gridlock', 'heavy traffic', 'slow traffic', 'massive jam',
  'choked', 'long queues', 'snarl', 'congestion', 'bumper-to-bumper', 'accident blocks',
];

function decodeXmlEntities(str) {
  return String(str || '')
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

function parseRssXml(xml, fallbackSource) {
  const items = [];
  const itemMatches = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];

  for (const block of itemMatches) {
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const linkHrefMatch = /<link[^>]+href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
    const linkTextMatch = /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const pubMatch = /<(pubDate|published|updated)[^>]*>([\s\S]*?)<\/\1>/i.exec(block);
    const descMatch = /<(description|summary|content)[^>]*>([\s\S]*?)<\/\1>/i.exec(block);
    const sourceMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(block);

    const title = decodeXmlEntities(titleMatch?.[1] || '');
    const link = decodeXmlEntities(linkHrefMatch?.[1] || linkTextMatch?.[1] || '');
    const description = decodeXmlEntities(descMatch?.[1] || '');
    const source = decodeXmlEntities(sourceMatch?.[1] || '') || fallbackSource;
    const pubRaw = decodeXmlEntities(pubMatch?.[2] || '');
    const publishedMs = pubRaw ? Date.parse(pubRaw) : NaN;

    if (title) {
      items.push({
        title,
        link: /^https?:\/\//i.test(link) ? link : '',
        description,
        source,
        publishedAt: Number.isFinite(publishedMs) ? new Date(publishedMs).toISOString() : null,
        publishedMs: Number.isFinite(publishedMs) ? publishedMs : null,
      });
    }
  }
  return items;
}

function validatePublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(h) ||
      h.includes(':')
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function classifyRssItem(item) {
  const haystack = `${item.title} ${item.description}`.toLowerCase();
  if (!TWIN_CITIES_TERMS.some((term) => haystack.includes(term))) return null;

  const isVip = VIP_TERMS.some((t) => haystack.includes(t));
  const isBlock = BLOCK_TERMS.some((t) => haystack.includes(t));
  const isDiversion = DIVERSION_TERMS.some((t) => haystack.includes(t));
  const isSlow = SLOW_TERMS.some((t) => haystack.includes(t));

  if (!isVip && !isBlock && !isDiversion && !isSlow) return null;

  if (item.publishedMs !== null) {
    const cutoff = Date.now() - ALERT_MAX_AGE_HOURS * 60 * 60 * 1000;
    if (item.publishedMs < cutoff) return null;
  }

  let matchedCorridor = null;
  for (const c of CORRIDORS) {
    if (haystack.includes(c.name.toLowerCase()) || c.keywords.some((kw) => haystack.includes(kw))) {
      matchedCorridor = c;
      break;
    }
  }

  const category = isVip
    ? 'VIP MOVEMENT'
    : isBlock
      ? 'ROAD BLOCK'
      : isDiversion
        ? 'DIVERSION'
        : 'SLOW TRAFFIC';

  return {
    category,
    urgent: isVip || isBlock,
    corridorName: matchedCorridor ? matchedCorridor.name : 'Rawalpindi / Islamabad',
    alternate: matchedCorridor
      ? matchedCorridor.alternate
      : 'Check ITP FM 92.4 / CTP Rawalpindi RASTA FM 88.6 for diversions',
    title: item.title,
    source: item.source,
    link: item.link,
    publishedAt: item.publishedAt,
  };
}

async function scanOpenRssFeeds() {
  const feeds = [...PUBLIC_RSS_FEEDS];
  if (CUSTOM_RSS_FEEDS) {
    for (const raw of CUSTOM_RSS_FEEDS.split(',')) {
      const safe = validatePublicHttpsUrl(raw);
      if (safe) {
        feeds.push({ label: new URL(safe).hostname, url: safe });
      }
    }
  }

  const seenTitles = new Set();
  const matchedAlerts = [];

  await Promise.all(
    feeds.map(async (feed) => {
      try {
        const res = await fetch(feed.url, {
          headers: {
            'User-Agent': 'rwp-isb-traffic-monitor/1.0 (+https://github.com/rehanbabar17-art/rwp-isb-traffic-monitor)',
            Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const items = parseRssXml(xml, feed.label);
        for (const item of items) {
          const normKey = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 72);
          if (seenTitles.has(normKey)) continue;
          const classified = classifyRssItem(item);
          if (classified) {
            seenTitles.add(normKey);
            matchedAlerts.push(classified);
          }
        }
      } catch (err) {
        console.warn(`[RSS] Failed fetching ${feed.label}:`, err.message);
      }
    })
  );

  matchedAlerts.sort((a, b) => {
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    const tA = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tB = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tB - tA;
  });

  console.log(`[RSS] Checked ${feeds.length} open feeds -> ${matchedAlerts.length} recent Twin Cities alerts.`);
  return matchedAlerts.slice(0, 6);
}

/**
 * TomTom Bidirectional Routing API v1 (`calculateRoute` with `traffic=true` & `computeTravelTimeFor=all`)
 * Runs on EVERY 15-minute cycle (24/7):
 * Uses a single round-trip request (`Origin -> Destination -> Origin`) per corridor to inspect BOTH directions:
 *   - `routes[0].legs[0].summary`: Outbound A -> B (`travelTimeInSeconds` vs `noTrafficTravelTimeInSeconds`)
 *   - `routes[0].legs[1].summary`: Inbound B -> A (`travelTimeInSeconds` vs `noTrafficTravelTimeInSeconds`)
 * Consumes only 8 calls/run × 96 runs/day (every 15 mins 24/7) = 768 calls/day, well inside TomTom's 2,500/day free tier.
 */
async function probeTomTomBidirectional() {
  if (!TOMTOM_API_KEY) return { findings: [], legMetrics: {} };

  const findings = [];
  const legMetrics = {};

  for (const corridor of CORRIDORS) {
    try {
      const o = corridor.originCoords;
      const d = corridor.destinationCoords;
      const locations = `${o.lat},${o.lng}:${d.lat},${d.lng}:${o.lat},${o.lng}`;
      const url = `https://api.tomtom.com/routing/1/calculateRoute/${locations}/json?traffic=true&computeTravelTimeFor=all&routeType=fastest&travelMode=car&key=${encodeURIComponent(TOMTOM_API_KEY)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) {
        const errBody = (await res.text()).slice(0, 160);
        console.warn(`[TomTom Route] ${corridor.name} HTTP ${res.status}: ${errBody}`);
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          return { findings, legMetrics };
        }
        continue;
      }
      const data = await res.json();
      const legs = data?.routes?.[0]?.legs || [];
      if (legs.length === 0) continue;

      const directions = [
        { key: `${corridor.id}::forward`, label: corridor.forwardLabel, leg: legs[0] },
        { key: `${corridor.id}::reverse`, label: corridor.reverseLabel, leg: legs[1] },
      ];

      for (const dir of directions) {
        const s = dir.leg?.summary;
        if (!s) continue;
        const liveSec = Number(s.travelTimeInSeconds || 0);
        const baseSec = Number(
          s.noTrafficTravelTimeInSeconds || s.historicTrafficTravelTimeInSeconds || liveSec
        );
        const delaySec = Math.max(0, Number(s.trafficDelayInSeconds || liveSec - baseSec));
        const delayPct =
          baseSec > 0 ? Math.max(0, Math.round(((liveSec - baseSec) / baseSec) * 100)) : 0;
        const liveMin = Math.max(1, Math.round(liveSec / 60));
        const baseMin = Math.max(1, Math.round(baseSec / 60));

        console.log(
          `[TomTom Route] ${corridor.name} [${dir.label}]: ${liveMin}m live vs ${baseMin}m free-flow (+${delayPct}%, delay=${delaySec}s)`
        );

        legMetrics[dir.key] = {
          key: dir.key,
          corridorId: corridor.id,
          corridorName: corridor.name,
          directionLabel: dir.label,
          delayPct,
          delaySec,
          liveMin,
          baseMin,
          closed: false,
          source: 'TomTom',
          alternate: corridor.alternate,
        };

        if (delayPct > DELAY_THRESHOLD_PCT) {
          findings.push({
            key: dir.key,
            corridor: `${corridor.name} (${dir.label})`,
            urgent: delayPct >= 35,
            severity:
              delayPct >= 50
                ? 'SEVERE CONGESTION'
                : delayPct >= 20
                  ? 'HEAVY TRAFFIC'
                  : 'MODERATE DELAY',
            detail: `${liveMin} min live vs ${baseMin} min normal (+${delayPct}% delay via TomTom). Alt: ${corridor.alternate}`,
          });
        }
      }
    } catch (err) {
      console.warn(`[TomTom Route] Error on ${corridor.name}:`, err.message);
    }
    // Pace at ~3.5 req/sec to stay below TomTom Free Tier's 5 QPS burst rate limit
    await new Promise((r) => setTimeout(r, 260));
  }

  return { findings, legMetrics };
}

function parseSeconds(str) {
  if (!str) return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(String(str).trim());
  return m ? Math.round(Number(m[1])) : null;
}

/**
 * 24/7 Free-Tier Google Maps Routes API v2 Single-Call Multi-Waypoint Batching:
 * - Google's `Routes: Compute Routes Pro` (`TRAFFIC_AWARE`) allows up to 25 intermediate waypoints
 *   in a SINGLE `computeRoutes` request and includes 5,000 FREE requests per month.
 * - By chaining all 8 bidirectional corridors into 1 single multi-waypoint request
 *   (1 origin + 22 intermediate stopovers + 1 destination = 23 legs total):
 *     For each corridor i (0..7):
 *       - `legs[i * 3]`     = Corridor i Outbound (A -> B)
 *       - `legs[i * 3 + 1]` = Corridor i Inbound  (B -> A)
 *       - `legs[i * 3 + 2]` = Transition hop to Corridor i+1 (ignored)
 * - This checks ALL 8 CORRIDORS IN BOTH DIRECTIONS (16 directional legs) in just 1 API call per run!
 * - Even running 24/7 every 15 minutes (peak AND off-peak, 96 runs/day):
 *     96 runs/day × 1 call/run × 30 days = 2,880 calls/month (only 57% of the 5,000/month free tier!).
 */
function recordGoogleLegMetric(corridor, dirKey, dirLabel, leg, legMetrics, findings) {
  if (!leg) return;
  const liveSec = parseSeconds(leg.duration);
  const staticSec = parseSeconds(leg.staticDuration);
  if (!liveSec || !staticSec || staticSec <= 0) return;

  const delaySec = Math.max(0, liveSec - staticSec);
  const delayPct = Math.round((delaySec / staticSec) * 100);
  const liveMin = Math.max(1, Math.round(liveSec / 60));
  const staticMin = Math.max(1, Math.round(staticSec / 60));

  console.log(
    `[Google Routes] ${corridor.name} [${dirLabel}]: ${liveMin}m live vs ${staticMin}m normal (+${delayPct}%)`
  );

  legMetrics[dirKey] = {
    key: dirKey,
    corridorId: corridor.id,
    corridorName: corridor.name,
    directionLabel: dirLabel,
    delayPct,
    delaySec,
    liveMin,
    baseMin: staticMin,
    closed: false,
    source: 'Google Routes',
    alternate: corridor.alternate,
  };

  if (delayPct > DELAY_THRESHOLD_PCT) {
    findings.push({
      key: dirKey,
      corridor: `${corridor.name} (${dirLabel})`,
      urgent: delayPct >= 35,
      severity:
        delayPct >= 50
          ? 'SEVERE DELAY / BLOCKED'
          : delayPct >= 20
            ? 'HEAVY TRAFFIC'
            : 'MODERATE DELAY',
      detail: `${liveMin} min live (normal ${staticMin} min, +${delayPct}% delay via Google). Alt: ${corridor.alternate}`,
    });
  }
}

async function probeGoogleRoutesBidirectional() {
  if (!GOOGLE_MAPS_API_KEY) return { findings: [], legMetrics: {} };

  const findings = [];
  const legMetrics = {};

  // Build 1 single batched request covering all 8 corridors in both directions (22 intermediates <= 25 limit)
  const originWaypoint = {
    location: {
      latLng: {
        latitude: CORRIDORS[0].originCoords.lat,
        longitude: CORRIDORS[0].originCoords.lng,
      },
    },
  };

  const intermediates = [];
  for (let i = 0; i < CORRIDORS.length; i++) {
    const c = CORRIDORS[i];
    // 1. Outbound target (A_i -> B_i is legs[i * 3])
    intermediates.push({
      location: {
        latLng: {
          latitude: c.destinationCoords.lat,
          longitude: c.destinationCoords.lng,
        },
      },
      vehicleStopover: true,
    });
    // 2. Inbound return to A_i (B_i -> A_i is legs[i * 3 + 1]), except for the last corridor where A_7 is destination
    if (i < CORRIDORS.length - 1) {
      intermediates.push({
        location: {
          latLng: {
            latitude: c.originCoords.lat,
            longitude: c.originCoords.lng,
          },
        },
        vehicleStopover: true,
      });
      // 3. Hop to next corridor's origin A_{i+1} (legs[i * 3 + 2], ignored)
      const nextC = CORRIDORS[i + 1];
      intermediates.push({
        location: {
          latLng: {
            latitude: nextC.originCoords.lat,
            longitude: nextC.originCoords.lng,
          },
        },
        vehicleStopover: true,
      });
    }
  }

  const lastCorridor = CORRIDORS[CORRIDORS.length - 1];
  const destinationWaypoint = {
    location: {
      latLng: {
        latitude: lastCorridor.originCoords.lat,
        longitude: lastCorridor.originCoords.lng,
      },
    },
  };

  console.log(
    `[Google Routes] Running 24/7 single-call batched probe (1 API call for all ${CORRIDORS.length} corridors × 2 directions = 16 legs; 2,880 calls/mo < 5,000 free cap)`
  );

  try {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
        'X-Goog-FieldMask':
          'routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters',
      },
      body: JSON.stringify({
        origin: originWaypoint,
        intermediates,
        destination: destinationWaypoint,
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
        languageCode: 'en-US',
        regionCode: 'PK',
        units: 'METRIC',
      }),
      signal: AbortSignal.timeout(15000),
    });

    const data = await res.json();
    const legs = data?.routes?.[0]?.legs || [];

    if (res.ok && legs.length >= CORRIDORS.length * 3 - 1) {
      for (let i = 0; i < CORRIDORS.length; i++) {
        const corridor = CORRIDORS[i];
        const forwardLeg = legs[i * 3];
        const reverseLeg = legs[i * 3 + 1];

        recordGoogleLegMetric(
          corridor,
          `${corridor.id}::forward`,
          corridor.forwardLabel,
          forwardLeg,
          legMetrics,
          findings
        );
        recordGoogleLegMetric(
          corridor,
          `${corridor.id}::reverse`,
          corridor.reverseLabel,
          reverseLeg,
          legMetrics,
          findings
        );
      }
      return { findings, legMetrics };
    }

    console.warn(
      `[Google Routes] Batched probe returned HTTP ${res.status} (legs=${legs.length}): ${data?.error?.message || 'falling back to per-corridor probe to isolate any road closure'}`
    );
    if (res.status === 429 || data?.error?.status === 'RESOURCE_EXHAUSTED') {
      return { findings, legMetrics };
    }
  } catch (err) {
    console.warn('[Google Routes] Batched probe error, falling back to per-corridor:', err.message);
  }

  // Fallback: probe corridors individually only if the batched chain failed (e.g. hard road closure on one corridor)
  for (const corridor of CORRIDORS) {
    try {
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
          'X-Goog-FieldMask':
            'routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters',
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: {
                latitude: corridor.originCoords.lat,
                longitude: corridor.originCoords.lng,
              },
            },
          },
          intermediates: [
            {
              location: {
                latLng: {
                  latitude: corridor.destinationCoords.lat,
                  longitude: corridor.destinationCoords.lng,
                },
              },
              vehicleStopover: true,
            },
          ],
          destination: {
            location: {
              latLng: {
                latitude: corridor.originCoords.lat,
                longitude: corridor.originCoords.lng,
              },
            },
          },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          languageCode: 'en-US',
          regionCode: 'PK',
          units: 'METRIC',
        }),
        signal: AbortSignal.timeout(12000),
      });

      const data = await res.json();
      if (!res.ok) continue;

      const route = data.routes?.[0];
      const legs = route?.legs || [];
      if (!route || legs.length === 0) {
        const key = `${corridor.id}::forward`;
        legMetrics[key] = {
          key,
          corridorId: corridor.id,
          corridorName: corridor.name,
          directionLabel: 'Both Directions',
          delayPct: 100,
          delaySec: 1800,
          liveMin: 0,
          baseMin: 0,
          closed: true,
          source: 'Google Routes',
          alternate: corridor.alternate,
        };
        findings.push({
          key,
          corridor: `${corridor.name} (Both Directions)`,
          urgent: true,
          severity: 'POSSIBLE CLOSURE',
          detail: `No drivable route returned. Alt: ${corridor.alternate}`,
        });
        continue;
      }

      recordGoogleLegMetric(
        corridor,
        `${corridor.id}::forward`,
        corridor.forwardLabel,
        legs[0],
        legMetrics,
        findings
      );
      recordGoogleLegMetric(
        corridor,
        `${corridor.id}::reverse`,
        corridor.reverseLabel,
        legs[1],
        legMetrics,
        findings
      );
    } catch (err) {
      console.warn(`[Google Routes] Error on ${corridor.name}:`, err.message);
    }
  }
  return { findings, legMetrics };
}

/**
 * x-tweet-fetcher (https://github.com/ythx-101/x-tweet-fetcher) Methodology Port
 * Multi-backend router (Nitter -> Browser Snapshot -> FxTwitter API hydration)
 * Fetches timeline tweets for @shaheryarhassan without X API keys or login,
 * normalizes to the unified x-tweet-fetcher schema, and sends each new tweet via ntfy.
 */
async function discoverTweetIdsFromNitter(username) {
  const rawInstances = XTF_NITTER
    ? XTF_NITTER.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const instances = rawInstances
    .map((u) => (u.startsWith('http://') || u.startsWith('https://') ? u.replace(/\/+$/, '') : `https://${u.replace(/\/+$/, '')}`))
    .filter((u) => validatePublicHttpsUrl(u));

  const discovered = new Set();
  const browserUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  for (const inst of instances) {
    for (const pathSuffix of [
      `/search?f=tweets&q=${encodeURIComponent(`from:${username}`)}`,
      `/${encodeURIComponent(username)}`,
    ]) {
      try {
        const res = await fetch(`${inst}${pathSuffix}`, {
          headers: {
            'User-Agent': browserUa,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) continue;
        const html = await res.text();
        const re = new RegExp(`/${username}/status/(\\d{15,20})`, 'gi');
        for (const m of html.matchAll(re)) {
          discovered.add(m[1]);
        }
        if (discovered.size > 0) {
          console.log(`[xtf:nitter] Discovered ${discovered.size} tweet IDs from ${inst}`);
          return [...discovered];
        }
      } catch {
        // Try next Nitter instance
      }
    }
  }
  return [...discovered];
}

async function discoverTweetIdsFromSnapshot(username) {
  const discovered = new Set();
  const snapshotSources = [
    {
      name: 'x-profile-snapshot',
      url: `https://r.jina.ai/https://x.com/${encodeURIComponent(username)}`,
    },
    {
      name: 'x-Timeline-lang-en',
      url: `https://r.jina.ai/https://x.com/${encodeURIComponent(username)}?lang=en`,
    },
  ];

  for (const src of snapshotSources) {
    try {
      const res = await fetch(src.url, {
        headers: {
          'User-Agent': XTF_USER_AGENT,
          Accept: 'text/plain, text/markdown, text/html;q=0.9, */*;q=0.8',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const snapshotText = await res.text();
      const userStatusRe = new RegExp(`${username}/status/(\\d{15,20})`, 'gi');
      for (const m of snapshotText.matchAll(userStatusRe)) {
        discovered.add(m[1]);
      }
      if (discovered.size === 0) {
        for (const m of snapshotText.matchAll(/\/status\/(\d{15,20})/g)) {
          discovered.add(m[1]);
        }
      }
      if (discovered.size > 0) {
        console.log(`[xtf:snapshot] Discovered ${discovered.size} tweet IDs via ${src.name}`);
        break;
      }
    } catch (err) {
      console.warn(`[xtf:snapshot] ${src.name} failed:`, err.message);
    }
  }
  return [...discovered];
}

async function hydrateTweetViaFxTwitter(username, tweetId) {
  const url = `https://api.fxtwitter.com/${encodeURIComponent(username)}/status/${encodeURIComponent(tweetId)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': XTF_USER_AGENT,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const tw = data?.tweet;
  if (!tw || !tw.id) return null;

  const authorHandle = tw.author?.screen_name || username;
  if (authorHandle.toLowerCase() !== username.toLowerCase()) {
    return null;
  }

  const mediaList = (tw.media?.all || [])
    .map((m) => m.url || m.thumbnail_url)
    .filter(Boolean);

  let quotedTweet = null;
  if (tw.quote && tw.quote.id) {
    quotedTweet = {
      author: `@${tw.quote.author?.screen_name || ''}`,
      author_name: tw.quote.author?.name || '',
      text: tw.quote.text || '',
      tweet_id: String(tw.quote.id),
      url: `https://x.com/${tw.quote.author?.screen_name || 'i'}/status/${tw.quote.id}`,
    };
  }

  const createdTimestamp = Number(tw.created_timestamp) || (tw.created_at ? Math.floor(Date.parse(tw.created_at) / 1000) : 0);

  return {
    tweet_id: String(tw.id),
    author: `@${authorHandle}`,
    author_name: tw.author?.name || username,
    text: tw.text || '',
    created_at: tw.created_at || '',
    created_timestamp: createdTimestamp,
    likes: Number(tw.likes || 0),
    retweets: Number(tw.retweets || 0),
    replies: Number(tw.replies || 0),
    views: Number(tw.views || 0),
    media: mediaList,
    quoted_tweet: quotedTweet,
    url: `https://x.com/${authorHandle}/status/${tw.id}`,
  };
}

async function fetchUserTimelineXtf(username = X_TARGET_USER) {
  // 1. Try Nitter backend first (if XTF_NITTER configured), then Browser Snapshot fallback
  const nitterIds = await discoverTweetIdsFromNitter(username);
  const snapshotIds = await discoverTweetIdsFromSnapshot(username);
  const allIds = [...new Set([...nitterIds, ...snapshotIds])];

  if (allIds.length === 0) {
    console.log(`[xtf] No tweet IDs discovered for @${username} on this cycle.`);
    return [];
  }

  // 2. Hydrate each discovered tweet ID via FxTwitter API (x-tweet-fetcher unified schema)
  const hydrated = [];
  for (const id of allIds.slice(0, 12)) {
    try {
      const tw = await hydrateTweetViaFxTwitter(username, id);
      if (tw && tw.text) {
        hydrated.push(tw);
      }
    } catch (err) {
      console.warn(`[xtf:fxtwitter] Failed hydrating tweet ${id}:`, err.message);
    }
  }

  // Sort chronologically oldest -> newest by tweet_id (BigInt)
  hydrated.sort((a, b) => {
    try {
      const idA = BigInt(a.tweet_id);
      const idB = BigInt(b.tweet_id);
      return idA < idB ? -1 : idA > idB ? 1 : 0;
    } catch {
      return a.created_timestamp - b.created_timestamp;
    }
  });

  console.log(`[xtf] Hydrated ${hydrated.length} tweets for @${username} via FxTwitter.`);
  return hydrated;
}

function formatPktTime(epochSeconds) {
  if (!epochSeconds) return '';
  const pktDate = new Date((epochSeconds + 5 * 3600) * 1000);
  const yyyy = pktDate.getUTCFullYear();
  const mm = String(pktDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(pktDate.getUTCDate()).padStart(2, '0');
  const hh = String(pktDate.getUTCHours()).padStart(2, '0');
  const min = String(pktDate.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} PKT`;
}

async function processUserTweetsAndNotify(state, username = X_TARGET_USER) {
  const tweets = await fetchUserTimelineXtf(username);
  if (tweets.length === 0) return 0;

  const seenList = Array.isArray(state.seenTweetIds) ? [...state.seenTweetIds] : [];
  const seenSet = new Set(seenList);
  const isFirstBaseline = seenSet.size === 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const recentWindowSec = isFirstBaseline ? 24 * 3600 : 48 * 3600;

  const tweetsToSend = [];

  for (const tw of tweets) {
    const ageSec = tw.created_timestamp > 0 ? Math.max(0, nowSec - tw.created_timestamp) : 0;
    const isOldPinned = tw.created_timestamp > 0 && ageSec > recentWindowSec;

    if (seenSet.has(tw.tweet_id)) {
      continue;
    }

    // Always mark discovered IDs as seen so old pinned tweets are never re-processed
    seenSet.add(tw.tweet_id);
    seenList.push(tw.tweet_id);

    if (isOldPinned) {
      console.log(`[xtf] Skipping old pinned tweet ${tw.tweet_id} from ${tw.created_at}`);
      continue;
    }

    tweetsToSend.push(tw);
  }

  // If user requested FORCE_LATEST_TWEET=true and no unseen tweets were queued, send the newest tweet
  if (FORCE_LATEST_TWEET && tweetsToSend.length === 0 && tweets.length > 0) {
    tweetsToSend.push(tweets[tweets.length - 1]);
  }

  let sentCount = 0;
  for (const tw of tweetsToSend) {
    const lower = tw.text.toLowerCase();
    const isUrgentTraffic =
      lower.includes('accident') ||
      lower.includes('block') ||
      lower.includes('closed') ||
      lower.includes('vip') ||
      lower.includes('jam') ||
      lower.includes('alert') ||
      lower.includes('expressway') ||
      lower.includes('srinagar') ||
      lower.includes('murree') ||
      lower.includes('ijp');

    const pktStr = formatPktTime(tw.created_timestamp);
    const bodyLines = [tw.text.trim()];
    if (tw.quoted_tweet && tw.quoted_tweet.text) {
      bodyLines.push('');
      bodyLines.push(`Quoting ${tw.quoted_tweet.author}: "${tw.quoted_tweet.text.slice(0, 220)}"`);
    }
    if (tw.media && tw.media.length > 0) {
      bodyLines.push('');
      bodyLines.push(`Media: ${tw.media[0]}`);
    }
    bodyLines.push('');
    bodyLines.push(
      `Posted: ${pktStr || tw.created_at} · ❤️ ${tw.likes} · 🔁 ${tw.retweets} · 👁 ${tw.views}`
    );
    bodyLines.push(`Link: ${tw.url}`);

    const title = isUrgentTraffic
      ? `X Alert ${tw.author} (${tw.author_name})`
      : `New Post from ${tw.author} (${tw.author_name})`;

    await publishNtfy({
      title,
      message: bodyLines.join('\n'),
      priority: isUrgentTraffic ? 5 : 4,
      tags: isUrgentTraffic ? ['rotating_light', 'bird'] : ['bird', 'bell'],
      clickUrl: tw.url,
    });
    sentCount += 1;
    console.log(`[xtf -> ntfy] Sent tweet ${tw.tweet_id} (${pktStr}): ${tw.text.replace(/\s+/g, ' ').slice(0, 100)}`);
  }

  state.seenTweetIds = seenList.slice(-XTF_CACHE_MAX);
  state.lastTweetSyncAt = new Date().toISOString();
  saveState(state);
  return sentCount;
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      return {
        lastHash: parsed.lastHash || '',
        lastDispatchedAt: parsed.lastDispatchedAt || null,
        seenTweetIds: Array.isArray(parsed.seenTweetIds) ? parsed.seenTweetIds : [],
        seenRssIds: Array.isArray(parsed.seenRssIds) ? parsed.seenRssIds : [],
        lastTweetSyncAt: parsed.lastTweetSyncAt || null,
        activeCongestions:
          parsed.activeCongestions && typeof parsed.activeCongestions === 'object'
            ? parsed.activeCongestions
            : {},
      };
    }
  } catch {
    // Ignore corrupt state
  }
  return {
    lastHash: '',
    lastDispatchedAt: null,
    seenTweetIds: [],
    seenRssIds: [],
    lastTweetSyncAt: null,
    activeCongestions: {},
  };
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

async function publishNtfy({ title, message, priority = 4, tags = ['rotating_light', 'car'], clickUrl = '' }) {
  if (!NTFY_TOPIC) {
    console.log('[ntfy] NTFY_TOPIC secret is not configured — skipping push notification.');
    return;
  }
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(NTFY_TOPIC)) {
    throw new Error('Invalid NTFY_TOPIC format.');
  }
  const safeServer = validatePublicHttpsUrl(NTFY_SERVER);
  if (!safeServer) {
    throw new Error('NTFY_SERVER must be a valid public HTTPS URL.');
  }

  if (DRY_RUN) {
    console.log('[ntfy DRY_RUN] Would publish to', `${safeServer}/${NTFY_TOPIC}`);
    console.log('Title:', title);
    console.log('Priority:', priority);
    console.log('Message:\n' + message);
    return;
  }

  const headers = {
    Title: title.replace(/[\r\n]+/g, ' ').slice(0, 140),
    Priority: String(priority),
    Tags: tags.join(','),
    'Content-Type': 'text/plain; charset=utf-8',
  };
  if (clickUrl && /^https?:\/\//i.test(clickUrl)) {
    headers.Click = clickUrl.replace(/[\r\n]+/g, '').slice(0, 500);
  }
  if (NTFY_TOKEN) {
    headers.Authorization = `Bearer ${NTFY_TOKEN}`;
  }

  const res = await fetch(`${safeServer}/${encodeURIComponent(NTFY_TOPIC)}`, {
    method: 'POST',
    headers,
    body: message.slice(0, 3500),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`ntfy dispatch failed with HTTP ${res.status}`);
  }
  console.log(`[ntfy] Alert dispatched to ${safeServer}/${NTFY_TOPIC}: "${headers.Title}"`);
}

async function main() {
  console.log(
    `=== Twin Cities 24/7 Bidirectional Traffic & X (@${X_TARGET_USER}) Monitor @ ${new Date().toISOString()} ===`
  );
  console.log(
    `Providers active: Google Routes 24/7 Single-Call Batched (${GOOGLE_MAPS_API_KEY ? 'ON — 1 call/run = 2,880/mo < 5,000 free cap' : 'OFF'}), x-tweet-fetcher @${X_TARGET_USER} (ON), Open RSS/News Feeds (ON) | Delay Alert Threshold: >${DELAY_THRESHOLD_PCT}% (separate per-route notifications)`
  );

  const prev = loadState();
  if (!fs.existsSync(STATE_FILE)) {
    saveState(prev);
  }

  if (SEND_TEST) {
    await publishNtfy({
      title: 'Twin Cities Traffic & @shaheryarhassan X Watch — Active',
      message: `Test alert from your standalone GitHub Actions monitor (checking @shaheryarhassan tweets + 24/7 single-call batched Google Routes across all 8 Rawalpindi/Islamabad corridors in both directions with >${DELAY_THRESHOLD_PCT}% delay & separate per-route ntfy notifications).`,
      priority: 3,
      tags: ['white_check_mark', 'car'],
    });
    return;
  }

  const [tweetSentCount, rssAlerts, googleResult] = await Promise.all([
    processUserTweetsAndNotify(prev, X_TARGET_USER),
    scanOpenRssFeeds(),
    probeGoogleRoutesBidirectional(),
  ]);

  const combinedLegMetrics = { ...googleResult.legMetrics };

  const activeCongestions = prev.activeCongestions || {};
  const newlyOrWorsenedCongested = [];
  const currentlyCongestedAll = [];
  const clearedCongestions = [];
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  for (const [legKey, metric] of Object.entries(combinedLegMetrics)) {
    const isCongested = metric.closed || metric.delayPct > DELAY_THRESHOLD_PCT;
    const prevRecord = activeCongestions[legKey];

    if (isCongested) {
      const severity = metric.closed
        ? 'ROAD CLOSED'
        : metric.delayPct >= 40
          ? 'SEVERE CONGESTION'
          : metric.delayPct >= 20
            ? 'HEAVY TRAFFIC'
            : 'TRAFFIC DELAY';

      const detail = metric.closed
        ? `No drivable route returned (${metric.source}). Alt: ${metric.alternate}`
        : `${metric.liveMin} min live vs ${metric.baseMin} min normal (+${metric.delayPct}% expected delay via ${metric.source}). Alt: ${metric.alternate}`;

      const item = {
        key: legKey,
        corridorName: metric.corridorName,
        directionLabel: metric.directionLabel,
        corridor: `${metric.corridorName} (${metric.directionLabel})`,
        urgent: metric.closed || metric.delayPct >= 25,
        closed: Boolean(metric.closed),
        severity,
        detail,
        delayPct: metric.delayPct,
        liveMin: metric.liveMin,
        baseMin: metric.baseMin,
        alternate: metric.alternate,
        source: metric.source,
      };
      currentlyCongestedAll.push(item);

      const lastNotifiedMs = prevRecord?.lastNotifiedAt ? Date.parse(prevRecord.lastNotifiedAt) : 0;
      const minutesSinceNotified = (nowMs - lastNotifiedMs) / 60000;
      const worsenedSignificantly =
        prevRecord && metric.delayPct - (prevRecord.lastNotifiedDelayPct || prevRecord.delayPct || 0) >= 10;

      if (!prevRecord || worsenedSignificantly || minutesSinceNotified >= 60) {
        newlyOrWorsenedCongested.push(item);
        activeCongestions[legKey] = {
          corridorName: metric.corridorName,
          directionLabel: metric.directionLabel,
          delayPct: metric.delayPct,
          lastNotifiedDelayPct: metric.delayPct,
          liveMin: metric.liveMin,
          baseMin: metric.baseMin,
          source: metric.source,
          detectedAt: prevRecord?.detectedAt || nowIso,
          lastNotifiedAt: nowIso,
        };
      } else {
        activeCongestions[legKey] = {
          ...prevRecord,
          delayPct: metric.delayPct,
          liveMin: metric.liveMin,
          baseMin: metric.baseMin,
          source: metric.source,
        };
      }
    } else if (prevRecord) {
      if (prevRecord.source === 'Google Routes' && metric.source !== 'Google Routes') {
        continue;
      }
      // Only send a CLEARED notification if this route previously exceeded the current threshold (>10%)
      const prevPeakPct = Math.max(prevRecord.delayPct || 0, prevRecord.lastNotifiedDelayPct || 0);
      if (prevPeakPct > DELAY_THRESHOLD_PCT) {
        clearedCongestions.push({
          key: legKey,
          corridorName: metric.corridorName,
          directionLabel: metric.directionLabel,
          corridor: `${metric.corridorName} (${metric.directionLabel})`,
          liveMin: metric.liveMin,
          baseMin: metric.baseMin,
          prevDelayPct: prevRecord.delayPct,
          delayPct: metric.delayPct,
          source: metric.source,
          detail: `Traffic flowing normally at ${metric.liveMin} min (delay dropped from +${prevRecord.delayPct}% down to +${metric.delayPct}% via ${metric.source}).`,
        });
      }
      delete activeCongestions[legKey];
    }
  }

  prev.activeCongestions = activeCongestions;

  // 1. Send a SEPARATE ntfy notification for each route where congestion has cleared (<= 10%)
  for (const c of clearedCongestions) {
    const clearBody = [
      `Route: ${c.corridorName}`,
      `Direction: ${c.directionLabel}`,
      `Status: Congestion Cleared (now +${c.delayPct}%, <= ${DELAY_THRESHOLD_PCT}% threshold)`,
      `Travel Time: ${c.liveMin} min live vs ${c.baseMin} min normal (down from +${c.prevDelayPct}%)`,
      `Source: ${c.source}`,
    ].join('\n');

    await publishNtfy({
      title: `CLEARED: ${c.corridorName} (${c.directionLabel})`,
      message: clearBody,
      priority: 3,
      tags: ['green_circle', 'car'],
    });
    console.log(`[ntfy] Sent separate congestion-cleared alert for ${c.corridor}`);
  }

  // 2. Send a SEPARATE ntfy notification for each route experiencing >10% delay (or road closure)
  for (const f of newlyOrWorsenedCongested) {
    const delayLabel = f.closed ? 'ROAD CLOSED' : `+${f.delayPct}% Delay`;
    const routeBody = [
      `Route: ${f.corridorName}`,
      `Direction: ${f.directionLabel}`,
      `Status: ${f.severity} (${delayLabel}, >${DELAY_THRESHOLD_PCT}% threshold)`,
      f.closed
        ? `Condition: No drivable route returned by ${f.source}`
        : `Travel Time: ${f.liveMin} min live vs ${f.baseMin} min normal (+${f.delayPct}% expected delay)`,
      `Suggested Alternate: ${f.alternate}`,
      `Source: ${f.source}`,
    ].join('\n');

    await publishNtfy({
      title: `[${f.severity}] ${f.corridorName} (${delayLabel})`,
      message: routeBody,
      priority: f.urgent ? 5 : 4,
      tags: f.urgent ? ['rotating_light', 'no_entry'] : ['warning', 'car'],
    });
    console.log(`[ntfy] Sent separate route congestion alert for ${f.corridor} (+${f.delayPct}%)`);
  }

  // 3. Send a SEPARATE ntfy notification for any new RSS roadblock / traffic police advisory
  const seenRssSet = new Set(Array.isArray(prev.seenRssIds) ? prev.seenRssIds : []);
  let rssSentCount = 0;
  for (const a of rssAlerts) {
    const rssKey = crypto.createHash('sha1').update(`${a.corridorId}:${a.title}`).digest('hex').slice(0, 16);
    if (seenRssSet.has(rssKey)) continue;
    seenRssSet.add(rssKey);

    const rssBody = [
      `Route: ${a.corridorName}`,
      `Category: ${a.category}`,
      `Advisory: ${a.title}`,
      `Source: ${a.source}`,
      a.link ? `Link: ${a.link}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await publishNtfy({
      title: `[${a.category}] ${a.corridorName} — Traffic Advisory`,
      message: rssBody,
      priority: a.urgent ? 5 : 4,
      tags: a.urgent ? ['rotating_light', 'no_entry'] : ['warning', 'newspaper'],
      clickUrl: a.link || '',
    });
    rssSentCount += 1;
    console.log(`[ntfy] Sent separate RSS advisory alert for ${a.corridorName}: ${a.title}`);
  }
  prev.seenRssIds = Array.from(seenRssSet).slice(-300);

  if (newlyOrWorsenedCongested.length > 0 || clearedCongestions.length > 0 || rssSentCount > 0) {
    prev.lastDispatchedAt = nowIso;
  }

  saveState(prev);
  console.log(
    `Run complete: ${newlyOrWorsenedCongested.length} separate route delay alert(s) sent, ${clearedCongestions.length} separate route cleared alert(s) sent, ${rssSentCount} RSS advisory alert(s) sent, ${tweetSentCount} @${X_TARGET_USER} tweet(s) sent (active congested legs >${DELAY_THRESHOLD_PCT}%: ${currentlyCongestedAll.length}).`
  );
}

main().catch((err) => {
  console.error('Monitor execution failed:', err);
  process.exit(1);
});
