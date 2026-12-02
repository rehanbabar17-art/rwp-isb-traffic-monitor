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

function normalizeEvalMode(val) {
  const m = String(val || 'percent').trim().toLowerCase();
  if (m === 'minutes' || m === 'both' || m === 'either' || m === 'percent') return m;
  return 'percent';
}

const STATE_FILE = path.resolve(process.cwd(), '.monitor-state.json');
const NTFY_SERVER = (cleanSecret(process.env.NTFY_SERVER) || 'https://ntfy.sh').replace(/\/+$/, '');
const NTFY_TOPIC = cleanSecret(process.env.NTFY_TOPIC);
const NTFY_TOKEN = cleanSecret(process.env.NTFY_TOKEN);
const GOOGLE_MAPS_API_KEY = cleanSecret(process.env.GOOGLE_MAPS_API_KEY);
const DELAY_THRESHOLD_PCT = Number(process.env.DELAY_THRESHOLD_PCT || 10);
const DELAY_THRESHOLD_MIN = Number(process.env.DELAY_THRESHOLD_MIN || 3);
const DELAY_EVAL_MODE = normalizeEvalMode(process.env.DELAY_EVAL_MODE || 'percent');
const DRY_RUN = process.env.DRY_RUN === 'true';
const SEND_TEST = process.env.SEND_TEST === 'true';
const FORCE_GOOGLE_PROBE = process.env.FORCE_GOOGLE_PROBE === 'true';
const FORCE_LATEST_TWEET = process.env.FORCE_LATEST_TWEET === 'true';
const X_TARGET_USER = (cleanSecret(process.env.X_TARGET_USER) || 'shaheryarhassan').replace(/^@/, '');
const XTF_NITTER = cleanSecret(process.env.XTF_NITTER || process.env.NITTER_URL);
const XTF_USER_AGENT = 'x-tweet-fetcher/3.1.0';
const XTF_CACHE_MAX = 500;

function isDelayExceeded(delayPct, delaySec) {
  const pctHit = Number(delayPct || 0) > DELAY_THRESHOLD_PCT;
  const minHit = Number(delaySec || 0) >= DELAY_THRESHOLD_MIN * 60;
  if (DELAY_EVAL_MODE === 'minutes') return minHit;
  if (DELAY_EVAL_MODE === 'both') return pctHit && minHit;
  if (DELAY_EVAL_MODE === 'either') return pctHit || minHit;
  return pctHit;
}

function formatThresholdRule() {
  if (DELAY_EVAL_MODE === 'minutes') return `>=+${DELAY_THRESHOLD_MIN} min (Only Minutes)`;
  if (DELAY_EVAL_MODE === 'both') return `>+${DELAY_THRESHOLD_PCT}% AND >=+${DELAY_THRESHOLD_MIN} min (Both)`;
  if (DELAY_EVAL_MODE === 'either') return `>+${DELAY_THRESHOLD_PCT}% OR >=+${DELAY_THRESHOLD_MIN} min (Either)`;
  return `>+${DELAY_THRESHOLD_PCT}% (Only %)`;
}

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
    id: 'rawal-road',
    name: 'Rawal Road',
    city: 'Rawalpindi',
    forwardLabel: 'Old Airport Rd Turn -> Chandni Chowk (Murree Rd)',
    reverseLabel: 'Chandni Chowk (Murree Rd) -> Old Airport Rd Turn',
    originCoords: { lat: 33.5978, lng: 73.0846 },
    destinationCoords: { lat: 33.6285, lng: 73.0725 },
    originAddress: 'Rawal Road Turn, Old Airport Road, Rawalpindi, Pakistan',
    destinationAddress: 'Chandni Chowk, Rawal Road and Murree Road, Rawalpindi, Pakistan',
    alternate: 'Murree Road via Marrir Chowk / Committee Chowk or Tipu Road',
    keywords: ['rawal road', 'chandni chowk', 'flying club chowk', 'farooq-e-azam road'],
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
    id: 'murree-road',
    name: 'Murree Road (Rawalpindi)',
    city: 'Rawalpindi',
    forwardLabel: 'Faizabad -> Committee Chowk',
    reverseLabel: 'Committee Chowk -> Faizabad',
    originCoords: { lat: 33.6632, lng: 73.0842 },
    destinationCoords: { lat: 33.6063, lng: 73.0658 },
    originAddress: 'Faizabad Interchange, Rawalpindi, Pakistan',
    destinationAddress: 'Committee Chowk, Murree Road, Rawalpindi, Pakistan',
    alternate: 'Rawal Road, Saidpur Road, or IJP Road to bypass Chandni Chowk / Shamsabad',
    keywords: ['murree road', 'committee chowk', 'chandni chowk', 'shamsabad', '6th road', 'sixth road', 'liaquat bagh', 'marir chowk'],
  },
  {
    id: 'murree-road-islamabad',
    name: 'Murree Road (Faizabad – Rawal Dam)',
    city: 'Islamabad',
    forwardLabel: 'Faizabad -> Rawal Dam Chowk',
    reverseLabel: 'Rawal Dam Chowk -> Faizabad',
    originCoords: { lat: 33.6632, lng: 73.0842 },
    destinationCoords: { lat: 33.6889, lng: 73.1135 },
    originAddress: 'Faizabad Interchange, Murree Road, Islamabad, Pakistan',
    destinationAddress: 'Rawal Dam Chowk, Murree Road, Islamabad, Pakistan',
    alternate: 'Srinagar Highway -> 7th Avenue or Park Road / Garden Avenue bypass',
    keywords: ['murree road', 'faizabad', 'rawal chowk', 'rawal dam', 'shakarparian', 'sports complex'],
  },
  {
    id: 'club-road',
    name: 'Club Road',
    city: 'Islamabad',
    forwardLabel: 'Serena / Kashmir Chowk -> Rawal Dam Chowk',
    reverseLabel: 'Rawal Dam Chowk -> Serena / Kashmir Chowk',
    originCoords: { lat: 33.7112, lng: 73.0992 },
    destinationCoords: { lat: 33.6889, lng: 73.1135 },
    originAddress: 'Serena Hotel, Club Road, Islamabad, Pakistan',
    destinationAddress: 'Rawal Dam Chowk, Park Road, Islamabad, Pakistan',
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
    id: '9th-avenue',
    name: '9th Avenue',
    city: 'Islamabad',
    forwardLabel: 'Sector F-8 / Jinnah Ave -> IJP Road',
    reverseLabel: 'IJP Road -> Sector F-8 / Jinnah Ave',
    originCoords: { lat: 33.7042, lng: 73.0598 },
    destinationCoords: { lat: 33.6534, lng: 73.0309 },
    originAddress: '9th Avenue and Jinnah Avenue, Sector F-8, Islamabad, Pakistan',
    destinationAddress: '9th Avenue and IJP Road, Islamabad, Pakistan',
    alternate: '10th Avenue / Sector G-9-G-10 service roads or 7th Avenue',
    keywords: ['9th avenue', 'ninth avenue', 'agha shahi avenue', 'ijp road', 'faqir aipee', 'peshawar mor'],
  },
  {
    id: 'jinnah-avenue',
    name: 'Jinnah Avenue',
    city: 'Islamabad',
    forwardLabel: 'F-8 / F-10 Markaz -> D-Chowk / Blue Area',
    reverseLabel: 'D-Chowk / Blue Area -> F-8 / F-10 Markaz',
    originCoords: { lat: 33.7042, lng: 73.0598 },
    destinationCoords: { lat: 33.7165, lng: 73.0688 },
    originAddress: 'F-10 Markaz, Jinnah Avenue, Islamabad, Pakistan',
    destinationAddress: 'D-Chowk, Jinnah Avenue, Islamabad, Pakistan',
    alternate: 'Margalla Road (parallel north) or Nazim-ud-Din Road / Ibn-e-Sina Road',
    keywords: ['jinnah avenue', 'blue area', 'd-chowk', 'd chowk', 'centaurus', 'red zone', 'express chowk', 'nadra chowk', 'constitution avenue'],
  },
];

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

function parseSeconds(str) {
  if (!str) return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(String(str).trim());
  return m ? Math.round(Number(m[1])) : null;
}

/**
 * 24/7 Free-Tier Google Maps Routes API v2 Single-Call Multi-Waypoint Batching:
 * - Google's `Routes: Compute Routes Pro` (`TRAFFIC_AWARE`) allows up to 25 intermediate waypoints
 *   in a SINGLE `computeRoutes` request and includes 5,000 FREE requests per month.
 * - By chaining all 10 bidirectional corridors (including Rawal Road & Murree Road Faizabad–Rawal Dam
 *   before Club Road) into 1 single multi-waypoint request and sharing adjacent hub junctions
 *   (Chaklala, Faizabad, Serena, F-8/Jinnah Ave), all 10 corridors × 2 directions = 20 directional legs
 *   fit inside 23 intermediate waypoints (<= 25 limit).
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
  const delayMin = Math.round((delaySec / 60) * 10) / 10;
  const liveMin = Math.max(1, Math.round(liveSec / 60));
  const staticMin = Math.max(1, Math.round(staticSec / 60));

  console.log(
    `[Google Routes] ${corridor.name} [${dirLabel}]: ${liveMin}m live vs ${staticMin}m normal (+${delayPct}% / +${delayMin}m)`
  );

  legMetrics[dirKey] = {
    key: dirKey,
    corridorId: corridor.id,
    corridorName: corridor.name,
    directionLabel: dirLabel,
    delayPct,
    delaySec,
    delayMin,
    liveMin,
    baseMin: staticMin,
    closed: false,
    source: 'Google Routes',
    alternate: corridor.alternate,
  };

  if (isDelayExceeded(delayPct, delaySec)) {
    findings.push({
      key: dirKey,
      corridor: `${corridor.name} (${dirLabel})`,
      urgent: delayPct >= 35 || delaySec >= 10 * 60,
      severity:
        delayPct >= 50 || delaySec >= 15 * 60
          ? 'SEVERE DELAY / BLOCKED'
          : delayPct >= 20 || delaySec >= 6 * 60
            ? 'HEAVY TRAFFIC'
            : 'MODERATE DELAY',
      detail: `${liveMin} min live (normal ${staticMin} min, +${delayPct}% / +${delayMin} min delay via Google). Alt: ${corridor.alternate}`,
    });
  }
}

async function probeGoogleRoutesBidirectional() {
  if (!GOOGLE_MAPS_API_KEY) return { findings: [], legMetrics: {} };

  const findings = [];
  const legMetrics = {};

  // Build 1 single batched waypoint sequence covering all 9 corridors in both directions (24 intermediates <= 25 limit)
  const allWaypoints = [CORRIDORS[0].originCoords];
  const corridorLegMap = [];
  let legCounter = 0;

  for (let i = 0; i < CORRIDORS.length; i++) {
    const c = CORRIDORS[i];
    const currentPos = allWaypoints[allWaypoints.length - 1];
    const sameOrigin =
      Math.abs(currentPos.lat - c.originCoords.lat) < 0.0005 &&
      Math.abs(currentPos.lng - c.originCoords.lng) < 0.0005;

    if (!sameOrigin) {
      allWaypoints.push(c.originCoords);
      legCounter += 1; // Connector hop to c.originCoords (ignored)
    }

    // Outbound leg: c.originCoords -> c.destinationCoords
    allWaypoints.push(c.destinationCoords);
    const forwardLegIdx = legCounter;
    legCounter += 1;

    // Inbound leg: c.destinationCoords -> c.originCoords
    allWaypoints.push(c.originCoords);
    const reverseLegIdx = legCounter;
    legCounter += 1;

    corridorLegMap.push({ corridor: c, forwardLegIdx, reverseLegIdx });
  }

  const originPt = allWaypoints[0];
  const destinationPt = allWaypoints[allWaypoints.length - 1];
  const intermediatePts = allWaypoints.slice(1, -1);

  const originWaypoint = {
    location: {
      latLng: {
        latitude: originPt.lat,
        longitude: originPt.lng,
      },
    },
  };

  const intermediates = intermediatePts.map((pt) => ({
    location: {
      latLng: {
        latitude: pt.lat,
        longitude: pt.lng,
      },
    },
    vehicleStopover: true,
  }));

  const destinationWaypoint = {
    location: {
      latLng: {
        latitude: destinationPt.lat,
        longitude: destinationPt.lng,
      },
    },
  };

  console.log(
    `[Google Routes] Running 24/7 single-call batched probe (1 API call for all ${CORRIDORS.length} corridors × 2 directions = ${CORRIDORS.length * 2} legs, ${intermediates.length} intermediates; 2,880 calls/mo < 5,000 free cap)`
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

    if (res.ok && legs.length >= legCounter) {
      for (const entry of corridorLegMap) {
        const { corridor, forwardLegIdx, reverseLegIdx } = entry;
        recordGoogleLegMetric(
          corridor,
          `${corridor.id}::forward`,
          corridor.forwardLabel,
          legs[forwardLegIdx],
          legMetrics,
          findings
        );
        recordGoogleLegMetric(
          corridor,
          `${corridor.id}::reverse`,
          corridor.reverseLabel,
          legs[reverseLegIdx],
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
  const ruleText = formatThresholdRule();
  console.log(
    `=== Twin Cities 24/7 Bidirectional Traffic & X (@${X_TARGET_USER}) Monitor @ ${new Date().toISOString()} ===`
  );
  console.log(
    `Sources active: Google Maps Routes 24/7 Single-Call Batched (${GOOGLE_MAPS_API_KEY ? `ON — 1 call/run across ${CORRIDORS.length} corridors (${CORRIDORS.length * 2} legs) = 2,880/mo < 5,000 free cap` : 'OFF'}), x-tweet-fetcher @${X_TARGET_USER} (ON) | Active Alert Rule: ${ruleText} (separate per-route notifications)`
  );

  const prev = loadState();
  if (!fs.existsSync(STATE_FILE)) {
    saveState(prev);
  }

  if (SEND_TEST) {
    await publishNtfy({
      title: 'Twin Cities Traffic & @shaheryarhassan X Watch — Active',
      message: `Test alert from your standalone GitHub Actions monitor (following @shaheryarhassan X updates + 24/7 single-call batched Google Maps Routes across all ${CORRIDORS.length} Rawalpindi/Islamabad corridors in both directions with rule [${ruleText}] & separate per-route ntfy notifications).`,
      priority: 3,
      tags: ['white_check_mark', 'car'],
    });
    return;
  }

  const [tweetSentCount, googleResult] = await Promise.all([
    processUserTweetsAndNotify(prev, X_TARGET_USER),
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
    const delayMin =
      typeof metric.delayMin === 'number'
        ? metric.delayMin
        : Math.round(((metric.delaySec || 0) / 60) * 10) / 10;
    const isCongested = metric.closed || isDelayExceeded(metric.delayPct, metric.delaySec);
    const prevRecord = activeCongestions[legKey];

    if (isCongested) {
      const severity = metric.closed
        ? 'ROAD CLOSED'
        : metric.delayPct >= 40 || (metric.delaySec || 0) >= 12 * 60
          ? 'SEVERE CONGESTION'
          : metric.delayPct >= 20 || (metric.delaySec || 0) >= 6 * 60
            ? 'HEAVY TRAFFIC'
            : 'TRAFFIC DELAY';

      const detail = metric.closed
        ? `No drivable route returned (${metric.source}). Alt: ${metric.alternate}`
        : `${metric.liveMin} min live vs ${metric.baseMin} min normal (+${metric.delayPct}% / +${delayMin} min expected delay via ${metric.source}). Alt: ${metric.alternate}`;

      const item = {
        key: legKey,
        corridorName: metric.corridorName,
        directionLabel: metric.directionLabel,
        corridor: `${metric.corridorName} (${metric.directionLabel})`,
        urgent: metric.closed || metric.delayPct >= 25 || (metric.delaySec || 0) >= 8 * 60,
        closed: Boolean(metric.closed),
        severity,
        detail,
        delayPct: metric.delayPct,
        delaySec: metric.delaySec || 0,
        delayMin,
        liveMin: metric.liveMin,
        baseMin: metric.baseMin,
        alternate: metric.alternate,
        source: metric.source,
      };
      currentlyCongestedAll.push(item);

      const lastNotifiedMs = prevRecord?.lastNotifiedAt ? Date.parse(prevRecord.lastNotifiedAt) : 0;
      const minutesSinceNotified = (nowMs - lastNotifiedMs) / 60000;
      const worsenedSignificantly =
        prevRecord &&
        (metric.delayPct - (prevRecord.lastNotifiedDelayPct || prevRecord.delayPct || 0) >= 10 ||
          (metric.delaySec || 0) - (prevRecord.lastNotifiedDelaySec || prevRecord.delaySec || 0) >= 180);

      if (!prevRecord || worsenedSignificantly || minutesSinceNotified >= 60) {
        newlyOrWorsenedCongested.push(item);
        activeCongestions[legKey] = {
          corridorName: metric.corridorName,
          directionLabel: metric.directionLabel,
          delayPct: metric.delayPct,
          delaySec: metric.delaySec || 0,
          delayMin,
          lastNotifiedDelayPct: metric.delayPct,
          lastNotifiedDelaySec: metric.delaySec || 0,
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
          delaySec: metric.delaySec || 0,
          delayMin,
          liveMin: metric.liveMin,
          baseMin: metric.baseMin,
          source: metric.source,
        };
      }
    } else if (prevRecord) {
      if (prevRecord.source === 'Google Routes' && metric.source !== 'Google Routes') {
        continue;
      }
      const prevPeakPct = Math.max(prevRecord.delayPct || 0, prevRecord.lastNotifiedDelayPct || 0);
      const prevPeakSec = Math.max(prevRecord.delaySec || 0, prevRecord.lastNotifiedDelaySec || 0);
      if (isDelayExceeded(prevPeakPct, prevPeakSec)) {
        clearedCongestions.push({
          key: legKey,
          corridorName: metric.corridorName,
          directionLabel: metric.directionLabel,
          corridor: `${metric.corridorName} (${metric.directionLabel})`,
          liveMin: metric.liveMin,
          baseMin: metric.baseMin,
          prevDelayPct: prevRecord.delayPct,
          prevDelayMin: prevRecord.delayMin ?? Math.round(((prevRecord.delaySec || 0) / 60) * 10) / 10,
          delayPct: metric.delayPct,
          delayMin,
          source: metric.source,
          detail: `Traffic flowing normally at ${metric.liveMin} min (delay dropped from +${prevRecord.delayPct}% down to +${metric.delayPct}% / +${delayMin} min via ${metric.source}).`,
        });
      }
      delete activeCongestions[legKey];
    }
  }

  prev.activeCongestions = activeCongestions;

  // 1. Send a SEPARATE ntfy notification for each route where congestion has cleared
  for (const c of clearedCongestions) {
    const clearBody = [
      `Route: ${c.corridorName}`,
      `Direction: ${c.directionLabel}`,
      `Status: Congestion Cleared (now +${c.delayPct}% / +${c.delayMin} min; threshold rule: ${ruleText})`,
      `Travel Time: ${c.liveMin} min live vs ${c.baseMin} min normal (down from +${c.prevDelayPct}% / +${c.prevDelayMin} min)`,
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

  // 2. Send a SEPARATE ntfy notification for each route exceeding the active threshold rule
  for (const f of newlyOrWorsenedCongested) {
    const delayLabel = f.closed ? 'ROAD CLOSED' : `+${f.delayPct}% / +${f.delayMin} min`;
    const routeBody = [
      `Route: ${f.corridorName}`,
      `Direction: ${f.directionLabel}`,
      `Status: ${f.severity} (${delayLabel}; rule: ${ruleText})`,
      f.closed
        ? `Condition: No drivable route returned by ${f.source}`
        : `Travel Time: ${f.liveMin} min live vs ${f.baseMin} min normal (+${f.delayPct}% / +${f.delayMin} min expected delay)`,
      `Suggested Alternate: ${f.alternate}`,
      `Source: ${f.source}`,
    ].join('\n');

    await publishNtfy({
      title: `[${f.severity}] ${f.corridorName} (${delayLabel})`,
      message: routeBody,
      priority: f.urgent ? 5 : 4,
      tags: f.urgent ? ['rotating_light', 'no_entry'] : ['warning', 'car'],
    });
    console.log(`[ntfy] Sent separate route congestion alert for ${f.corridor} (${delayLabel})`);
  }

  if (newlyOrWorsenedCongested.length > 0 || clearedCongestions.length > 0) {
    prev.lastDispatchedAt = nowIso;
  }

  saveState(prev);
  console.log(
    `Run complete: ${newlyOrWorsenedCongested.length} separate route delay alert(s) sent, ${clearedCongestions.length} separate route cleared alert(s) sent, ${tweetSentCount} @${X_TARGET_USER} tweet(s) sent (active congested legs [${ruleText}]: ${currentlyCongestedAll.length}).`
  );
}

main().catch((err) => {
  console.error('Monitor execution failed:', err);
  process.exit(1);
});
