#!/usr/bin/env node
/**
 * Twin Cities Traffic Monitor (Rawalpindi & Islamabad)
 *
 * 100% standalone Node.js 22 script — ZERO npm dependencies and ZERO dependency on Google AI Studio.
 * Designed to run automatically on GitHub Actions every 15 minutes or locally via `node scripts/monitor.mjs`.
 *
 * Signal Sources:
 *  1. Free public real-time RSS & advisory feeds (works immediately with ZERO API keys):
 *     - Google News Pakistan live search RSS (CAOTG / ITP / CTP / Twin Cities roadblocks & VIP plans)
 *     - Dawn, Geo News, and Express Tribune Pakistan RSS feeds
 *     - Optional custom RSS/Atom feeds via CUSTOM_RSS_FEEDS (e.g. RSS bridges for CAOTG Facebook, @ICT_Police, @ctprwp)
 *  2. Optional TomTom Traffic Flow & Incidents API (free 2,500 req/day developer tier — set TOMTOM_API_KEY)
 *  3. Optional Google Maps Routes API v2 (direct Google Cloud key — set GOOGLE_MAPS_API_KEY)
 *
 * Commuter Notifications:
 *  - Pushes deduplicated alerts directly to your pseudorandom ntfy.sh topic.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Load local .env if present (without needing dotenv package)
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
const DELAY_THRESHOLD_PCT = Number(process.env.DELAY_THRESHOLD_PCT || 35);
const ALERT_MAX_AGE_HOURS = Number(process.env.ALERT_MAX_AGE_HOURS || 12);
const DRY_RUN = process.env.DRY_RUN === 'true';
const SEND_TEST = process.env.SEND_TEST === 'true';

const CORRIDORS = [
  {
    id: 'old-airport-road',
    name: 'Old Airport Road',
    city: 'Rawalpindi',
    point: { lat: 33.6062, lng: 73.1118 },
    originAddress: 'Chaklala Scheme 3, Old Airport Road, Rawalpindi, Pakistan',
    destinationAddress: 'Koral Chowk, Islamabad Expressway, Islamabad, Pakistan',
    alternate: 'Chaklala Cantt inner link via Airport Link Road or Gulzar-e-Quaid service lane',
    keywords: ['old airport road', 'chaklala', 'nur khan', 'amma chowk', 'scheme 3', 'scheme iii'],
  },
  {
    id: 'gulberg-avenue',
    name: 'Gulberg Avenue',
    city: 'Islamabad',
    point: { lat: 33.6041, lng: 73.1532 },
    originAddress: 'Gulberg Greens, Islamabad, Pakistan',
    destinationAddress: 'Gulberg Interchange, Islamabad Expressway, Islamabad, Pakistan',
    alternate: 'Koral Service Road or PWD / Naval Anchorage link roads',
    keywords: ['gulberg avenue', 'gulberg greens', 'gulberg interchange', 'gulberg expressway'],
  },
  {
    id: 'islamabad-highway',
    name: 'Islamabad Highway',
    city: 'Twin Cities',
    point: { lat: 33.6358, lng: 73.1014 },
    originAddress: 'Faizabad Interchange, Islamabad, Pakistan',
    destinationAddress: 'Koral Chowk, Islamabad Expressway, Islamabad, Pakistan',
    alternate: 'Lehtrar Road, Park Road, or 9th Avenue -> IJP Road bypass',
    keywords: ['islamabad highway', 'islamabad expressway', 'faizabad', 'khanna pul', 'koral chowk', 'sohan', 't-chowk', 'zero point'],
  },
  {
    id: '9th-avenue',
    name: '9th Avenue',
    city: 'Islamabad',
    point: { lat: 33.6812, lng: 73.0462 },
    originAddress: '9th Avenue and IJP Road, Islamabad, Pakistan',
    destinationAddress: '9th Avenue and Jinnah Avenue, Sector F-8, Islamabad, Pakistan',
    alternate: '10th Avenue / Sector G-9-G-10 service roads or 7th Avenue',
    keywords: ['9th avenue', 'ninth avenue', 'agha shahi avenue', 'ijp road', 'faqir aipee', 'peshawar mor'],
  },
  {
    id: 'murree-road',
    name: 'Murree Road',
    city: 'Rawalpindi',
    point: { lat: 33.6354, lng: 73.0718 },
    originAddress: 'Committee Chowk, Murree Road, Rawalpindi, Pakistan',
    destinationAddress: 'Faizabad Interchange, Rawalpindi, Pakistan',
    alternate: 'Rawal Road, Saidpur Road, or IJP Road to bypass Chandni Chowk / Shamsabad',
    keywords: ['murree road', 'committee chowk', 'chandni chowk', 'shamsabad', '6th road', 'sixth road', 'liaquat bagh', 'marir chowk'],
  },
  {
    id: 'club-road',
    name: 'Club Road',
    city: 'Islamabad',
    point: { lat: 33.7018, lng: 73.1058 },
    originAddress: 'Rawal Dam Chowk, Club Road, Islamabad, Pakistan',
    destinationAddress: 'Kashmir Chowk, Islamabad, Pakistan',
    alternate: 'Park Road -> Chak Shahzad link or 7th Avenue -> Margalla Road',
    keywords: ['club road', 'rawal dam chowk', 'kashmir chowk', 'sports complex', 'aabpara'],
  },
  {
    id: 'srinagar-highway',
    name: 'Srinagar Highway',
    city: 'Islamabad',
    point: { lat: 33.6861, lng: 73.0412 },
    originAddress: 'Serena Chowk, Srinagar Highway, Islamabad, Pakistan',
    destinationAddress: 'Sector G-13, Srinagar Highway, Islamabad, Pakistan',
    alternate: 'Margalla Road (north) or IJP Road / Service Road South (G-10/G-11)',
    keywords: ['srinagar highway', 'kashmir highway', 'serena chowk', 'zero point', 'g-11', 'g-13', 'chungi 26', '26 number'],
  },
  {
    id: 'jinnah-avenue',
    name: 'Jinnah Avenue',
    city: 'Islamabad',
    point: { lat: 33.7111, lng: 73.0581 },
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
  'islamabad',
  'rawalpindi',
  'twin cities',
  'faizabad',
  'zero point',
  'red zone',
  'd-chowk',
  'd chowk',
  'murree road',
  'srinagar highway',
  'islamabad expressway',
  'islamabad highway',
  'jinnah avenue',
  '9th avenue',
  'club road',
  'old airport road',
  'gulberg',
  'caotg',
  'champ alerts',
  'itp',
  'ctp rawalpindi',
  'serena chowk',
  'rawal dam',
  'koral',
  'chandni chowk',
  'committee chowk',
  'blue area',
];

const VIP_TERMS = [
  'vip movement',
  'vvip',
  'protocol route',
  'foreign dignitary',
  'foreign delegation',
  'state visit',
  'prime minister convoy',
  'president movement',
  'motorcade',
  'cricket team route',
  'team movement',
  'security route',
];

const BLOCK_TERMS = [
  'road block',
  'roadblock',
  'roads closed',
  'road closed',
  'sealed',
  'container',
  'containers placed',
  'blockade',
  'sit-in',
  'dharna',
  'protest blocks',
  'entry closed',
  'shut down',
  'closure',
];

const DIVERSION_TERMS = [
  'diversion',
  'traffic plan',
  'alternate route',
  'alternative route',
  'detour',
  'rerouted',
  'traffic advisory',
];

const SLOW_TERMS = [
  'traffic jam',
  'gridlock',
  'heavy traffic',
  'slow traffic',
  'massive jam',
  'choked',
  'long queues',
  'snarl',
  'congestion',
  'bumper-to-bumper',
  'accident blocks',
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
    const pubMatch =
      /<(pubDate|published|updated)[^>]*>([\s\S]*?)<\/\1>/i.exec(block);
    const descMatch =
      /<(description|summary|content)[^>]*>([\s\S]*?)<\/\1>/i.exec(block);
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

  const matchesCity = TWIN_CITIES_TERMS.some((term) => haystack.includes(term));
  if (!matchesCity) return null;

  const isVip = VIP_TERMS.some((t) => haystack.includes(t));
  const isBlock = BLOCK_TERMS.some((t) => haystack.includes(t));
  const isDiversion = DIVERSION_TERMS.some((t) => haystack.includes(t));
  const isSlow = SLOW_TERMS.some((t) => haystack.includes(t));

  if (!isVip && !isBlock && !isDiversion && !isSlow) return null;

  // Enforce recency cutoff so stale news never triggers alerts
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

  const urgent = isVip || isBlock;

  return {
    category,
    urgent,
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
        if (!res.ok) {
          console.warn(`[RSS] ${feed.label} returned HTTP ${res.status}`);
          return;
        }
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

  // Sort urgent first, then newest first
  matchedAlerts.sort((a, b) => {
    if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    const tA = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tB = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tB - tA;
  });

  console.log(`[RSS] Checked ${feeds.length} open feeds -> ${matchedAlerts.length} recent Twin Cities alerts.`);
  return matchedAlerts.slice(0, 6);
}

async function probeTomTomTraffic() {
  if (!TOMTOM_API_KEY) {
    return [];
  }

  const findings = [];

  // 1. TomTom Flow Segment Data for all 8 focus corridors
  for (const corridor of CORRIDORS) {
    try {
      const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${corridor.point.lat},${corridor.point.lng}&unit=KMPH&key=${encodeURIComponent(TOMTOM_API_KEY)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        console.warn(`[TomTom Flow] ${corridor.name} HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      const seg = data?.flowSegmentData;
      if (!seg) continue;

      const currentSpeed = Number(seg.currentSpeed || 0);
      const freeFlowSpeed = Number(seg.freeFlowSpeed || 0);
      const roadClosure = Boolean(seg.roadClosure);
      const delayPct =
        freeFlowSpeed > 0 && currentSpeed > 0
          ? Math.max(0, Math.round(((freeFlowSpeed - currentSpeed) / freeFlowSpeed) * 100))
          : 0;

      console.log(
        `[TomTom Flow] ${corridor.name}: ${currentSpeed} km/h vs ${freeFlowSpeed} km/h free-flow (closure=${roadClosure}, drop=${delayPct}%)`
      );

      if (roadClosure || delayPct >= DELAY_THRESHOLD_PCT) {
        findings.push({
          corridor: corridor.name,
          urgent: roadClosure || delayPct >= 75,
          severity: roadClosure ? 'ROAD CLOSED' : delayPct >= 75 ? 'SEVERE JAM' : 'SLOW TRAFFIC',
          detail: roadClosure
            ? `Road closure detected on TomTom Traffic. Alt: ${corridor.alternate}`
            : `Speed dropped to ${currentSpeed} km/h (normal ${freeFlowSpeed} km/h, -${delayPct}%). Alt: ${corridor.alternate}`,
        });
      }
    } catch (err) {
      console.warn(`[TomTom Flow] Error on ${corridor.name}:`, err.message);
    }
  }

  // 2. TomTom Traffic Incidents bounding box covering Rawalpindi & Islamabad
  try {
    const bbox = '72.92,33.53,73.20,33.76';
    const fields = encodeURIComponent(
      '{incidents{properties{iconCategory,magnitudeOfDelay,events{description},from,to,roadNumbers}}}'
    );
    const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${bbox}&fields=${fields}&language=en-GB&categoryFilter=1,6,7,8,9,14&key=${encodeURIComponent(TOMTOM_API_KEY)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const data = await res.json();
      const incidents = Array.isArray(data?.incidents) ? data.incidents : [];
      for (const inc of incidents.slice(0, 5)) {
        const p = inc?.properties || {};
        const mag = Number(p.magnitudeOfDelay || 0);
        if (mag < 2 && p.iconCategory !== 8) continue; // Only moderate/major delays or closures
        const desc = p.events?.[0]?.description || 'Traffic disruption';
        const loc = [p.from, p.to].filter(Boolean).join(' -> ') || 'Twin Cities';
        findings.push({
          corridor: loc,
          urgent: p.iconCategory === 8 || mag >= 3,
          severity: p.iconCategory === 8 ? 'ROAD CLOSED' : 'TRAFFIC INCIDENT',
          detail: `${desc} (TomTom Live Incident)`,
        });
      }
    }
  } catch (err) {
    console.warn('[TomTom Incidents] Failed:', err.message);
  }

  return findings;
}

function parseSeconds(str) {
  if (!str) return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(String(str).trim());
  return m ? Math.round(Number(m[1])) : null;
}

async function probeGoogleRoutesDirect() {
  if (!GOOGLE_MAPS_API_KEY) {
    return [];
  }

  const findings = [];
  for (const corridor of CORRIDORS) {
    try {
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
          'X-Goog-FieldMask': 'routes.duration,routes.staticDuration,routes.distanceMeters',
        },
        body: JSON.stringify({
          origin: { address: corridor.originAddress },
          destination: { address: corridor.destinationAddress },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE_OPTIMAL',
          languageCode: 'en-US',
          regionCode: 'PK',
          units: 'METRIC',
        }),
        signal: AbortSignal.timeout(10000),
      });

      const data = await res.json();
      if (!res.ok) {
        console.warn(`[Google Routes] ${corridor.name} HTTP ${res.status}:`, data?.error?.message);
        if (res.status === 429 || data?.error?.status === 'RESOURCE_EXHAUSTED') break;
        continue;
      }

      const route = data.routes?.[0];
      if (!route) {
        findings.push({
          corridor: corridor.name,
          urgent: true,
          severity: 'POSSIBLE CLOSURE',
          detail: `No drivable route returned. Alt: ${corridor.alternate}`,
        });
        continue;
      }

      const liveSec = parseSeconds(route.duration);
      const staticSec = parseSeconds(route.staticDuration);
      if (liveSec && staticSec && staticSec > 0) {
        const delaySec = Math.max(0, liveSec - staticSec);
        const delayPct = Math.round((delaySec / staticSec) * 100);
        const liveMin = Math.round(liveSec / 60);
        const staticMin = Math.round(staticSec / 60);

        console.log(
          `[Google Routes] ${corridor.name}: ${liveMin}m live vs ${staticMin}m normal (+${delayPct}%)`
        );

        if (delayPct >= DELAY_THRESHOLD_PCT) {
          findings.push({
            corridor: corridor.name,
            urgent: delayPct >= 85,
            severity: delayPct >= 85 ? 'SEVERE DELAY / BLOCKED' : 'HEAVY TRAFFIC',
            detail: `${liveMin} min live (normal ${staticMin} min, +${delayPct}% delay). Alt: ${corridor.alternate}`,
          });
        }
      }
    } catch (err) {
      console.warn(`[Google Routes] Error on ${corridor.name}:`, err.message);
    }
  }
  return findings;
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }
  } catch {
    // Ignore corrupt state
  }
  return { lastHash: '', lastDispatchedAt: null };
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
  console.log(`[ntfy] Alert dispatched to ${safeServer}/${NTFY_TOPIC}`);
}

async function main() {
  console.log(`=== Twin Cities Traffic Monitor (Standalone) @ ${new Date().toISOString()} ===`);
  console.log(
    `Providers active: Open RSS/News Feeds (ON), TomTom Traffic (${TOMTOM_API_KEY ? 'ON' : 'OFF'}), Google Routes (${GOOGLE_MAPS_API_KEY ? 'ON' : 'OFF'})`
  );

  if (SEND_TEST) {
    await publishNtfy({
      title: 'Twin Cities Traffic Watch — GitHub Actions Active',
      message:
        'Test alert from your standalone GitHub Actions monitor (zero AI Studio dependency).\nMonitoring: Old Airport Rd, Gulberg Ave, Islamabad Hwy, 9th Ave, Murree Rd, Club Rd, Srinagar Hwy, and Jinnah Ave.',
      priority: 3,
      tags: ['white_check_mark', 'car'],
    });
    return;
  }

  const [rssAlerts, tomtomFindings, googleFindings] = await Promise.all([
    scanOpenRssFeeds(),
    probeTomTomTraffic(),
    probeGoogleRoutesDirect(),
  ]);

  const liveTrafficFindings = [...tomtomFindings, ...googleFindings];

  if (rssAlerts.length === 0 && liveTrafficFindings.length === 0) {
    console.log('No active roadblocks, VIP closures, or heavy delays detected. All clear.');
    return;
  }

  const lines = [];
  if (liveTrafficFindings.length > 0) {
    lines.push('Live Road Traffic & Closures:');
    for (const f of liveTrafficFindings.slice(0, 6)) {
      lines.push(`• [${f.severity}] ${f.corridor}: ${f.detail}`);
    }
  }

  if (rssAlerts.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('Roadblock, VIP & Traffic Police Advisories:');
    for (const a of rssAlerts.slice(0, 5)) {
      lines.push(`• [${a.category}] ${a.corridorName}: ${a.title} (${a.source})`);
    }
  }

  const message = lines.join('\n');
  const hash = crypto.createHash('sha256').update(message).digest('hex');
  const prev = loadState();
  const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
  const lastTime = prev.lastDispatchedAt ? Date.parse(prev.lastDispatchedAt) : 0;

  if (prev.lastHash === hash && lastTime > twoHoursAgo) {
    console.log('Duplicate alert signature within 2-hour window — suppressing resend.');
    return;
  }

  const hasUrgent =
    rssAlerts.some((a) => a.urgent) || liveTrafficFindings.some((f) => f.urgent);

  const title = hasUrgent
    ? 'RWP/ISB Roadblock or VIP Movement Alert'
    : 'RWP/ISB Heavy Traffic Delay Update';

  await publishNtfy({
    title,
    message,
    priority: hasUrgent ? 5 : 4,
    tags: hasUrgent ? ['rotating_light', 'no_entry'] : ['warning', 'car'],
    clickUrl: rssAlerts[0]?.link || '',
  });

  saveState({ lastHash: hash, lastDispatchedAt: new Date().toISOString() });
}

main().catch((err) => {
  console.error('Monitor execution failed:', err);
  process.exit(1);
});
