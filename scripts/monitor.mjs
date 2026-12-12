#!/usr/bin/env node
/**
 * Twin Cities Traffic Monitor (Rawalpindi & Islamabad) — 2-Loop Checkpoint & Free-Tier Optimized
 *
 * 100% standalone Node.js 22 script — ZERO npm dependencies and ZERO dependency on Google AI Studio.
 * Designed to run automatically on GitHub Actions every 15 minutes or locally via `node scripts/monitor.mjs`.
 *
 * 2-Loop Checkpoint Coverage (26 Bidirectional Road Segments across Twin Cities Corridors):
 *  - Loop 1 (14 segments): Telenor 345 HQ (Gulberg) -> Gulberg Interchange -> Koral -> Khanna Pul ->
 *    Faizabad -> Zero Point -> Faisal Ave -> Blue Area (Centaurus <-> D-Chowk) -> return via Faisal Ave & Expressway to Telenor HQ.
 *  - Loop 2 (12 segments): Chaklala Scheme 3 -> Old Airport Rd -> Rawal Rd -> Murree Rd (RWP) ->
 *    Faizabad -> IJP / 9th Ave -> Srinagar Hwy (G-13 <-> Zero Point) -> return to Rawal Rd Turn.
 *
 * Free-Tier & Quota Math (100% inside Google Maps Routes Pro 5,000 FREE calls/month cap):
 *  1. x-tweet-fetcher (@shaheryarhassan X monitor): Runs 24/7 every 15 minutes (100% free).
 *  2. Google Maps Routes API v2 (2 calls/run × 69 15-min slots between 07:00 AM and 12:00 AM PKT):
 *     138 calls/day × 31 days = 4,278 calls/month (< 5,000 free cap).
 *     Override anytime with `FORCE_GOOGLE_PROBE=true`.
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

const CHECKPOINT_LOOPS = [
  {
    id: 'loop-1-expressway-blue-area',
    name: 'Loop 1 · Gulberg (Telenor HQ) ↔ Islamabad Expressway ↔ Zero Point ↔ Blue Area',
    origin: {
      label: 'Telenor 345 HQ (Gulberg Greens)',
      address: '345 Telenor Campus, Gulberg Greens, Islamabad, Pakistan',
    },
    stops: [
      { label: 'Gulberg Interchange (Inbound)', latLng: { lat: 33.5983, lng: 73.1365 }, heading: 322 },
      { label: 'Koral Chowk (Inbound)', latLng: { lat: 33.6115, lng: 73.1266 }, heading: 322 },
      { label: 'Khanna Pul (Inbound)', latLng: { lat: 33.6363, lng: 73.1077 }, heading: 322 },
      { label: 'Faizabad Interchange (Expressway Inbound)', latLng: { lat: 33.6680, lng: 73.0844 }, heading: 322 },
      { label: 'Zero Point / Faisal Ave (Inbound)', latLng: { lat: 33.6942, lng: 73.0646 }, heading: 325 },
      { label: 'Blue Area West / Centaurus (Jinnah Ave Eastbound)', latLng: { lat: 33.7120, lng: 73.0596 }, heading: 62 },
      { label: 'D-Chowk / Blue Area East (Jinnah Ave)', latLng: { lat: 33.7233, lng: 73.0818 }, heading: 242 },
      { label: 'Blue Area / Centaurus Return (Faisal Ave Southbound)', latLng: { lat: 33.7040, lng: 73.0577 }, heading: 145 },
      { label: 'Zero Point Interchange (Expressway Outbound)', latLng: { lat: 33.6855, lng: 73.0717 }, heading: 142 },
      { label: 'Faizabad Interchange (Expressway Outbound)', latLng: { lat: 33.6580, lng: 73.0928 }, heading: 145 },
      { label: 'Khanna Pul (Outbound)', latLng: { lat: 33.6290, lng: 73.1138 }, heading: 142 },
      { label: 'Koral Chowk (Outbound)', latLng: { lat: 33.6075, lng: 73.1299 }, heading: 145 },
      { label: 'Gulberg Interchange (Outbound)', latLng: { lat: 33.5996, lng: 73.1358 }, heading: 145 },
    ],
    destination: {
      label: 'Telenor 345 HQ (Gulberg Greens)',
      address: '345 Telenor Campus, Gulberg Greens, Islamabad, Pakistan',
    },
    legs: [
      {
        id: 'loop1-gulberg-ave-in',
        corridorId: 'gulberg-avenue',
        corridorName: 'Gulberg Avenue',
        segmentName: 'Telenor HQ (Gulberg Greens) -> Gulberg Interchange',
        alternate: 'Use Koral Service Road or PWD / Naval Anchorage link roads',
      },
      {
        id: 'loop1-hwy-gulberg-koral',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Gulberg Interchange -> Koral Chowk',
        alternate: 'Use Koral Service Road or Lehtrar Rd via Tramri',
      },
      {
        id: 'loop1-hwy-koral-khanna',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Koral Chowk -> Khanna Pul',
        alternate: 'Use Lehtrar Road -> Park Road -> Rawal Chowk bypass',
      },
      {
        id: 'loop1-hwy-khanna-faizabad',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Khanna Pul -> Faizabad Interchange',
        alternate: 'Use Park Road -> Rawal Dam or IJP Road -> 9th Avenue',
      },
      {
        id: 'loop1-hwy-faizabad-zeropoint',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Faizabad -> Zero Point Interchange',
        alternate: 'Use 9th Avenue -> Jinnah Ave or Murree Rd -> Club Rd -> Serena',
      },
      {
        id: 'loop1-faisal-zeropoint-bluearea',
        corridorId: 'jinnah-avenue',
        corridorName: 'Blue Area / Faisal Avenue',
        segmentName: 'Zero Point -> Blue Area / Centaurus',
        alternate: 'Use 7th Avenue -> Blue Area or 9th Avenue -> Jinnah Ave',
      },
      {
        id: 'loop1-jinnah-east',
        corridorId: 'jinnah-avenue',
        corridorName: 'Jinnah Avenue',
        segmentName: 'Centaurus -> D-Chowk / Blue Area',
        alternate: 'Use Margalla Road or Nazim-ud-Din Road',
      },
      {
        id: 'loop1-jinnah-west',
        corridorId: 'jinnah-avenue',
        corridorName: 'Jinnah Avenue',
        segmentName: 'D-Chowk / Blue Area -> Centaurus (Westbound)',
        alternate: 'Use Margalla Road or Nazim-ud-Din Road',
      },
      {
        id: 'loop1-faisal-bluearea-zeropoint',
        corridorId: 'jinnah-avenue',
        corridorName: 'Blue Area / Faisal Avenue',
        segmentName: 'Centaurus -> Zero Point Interchange',
        alternate: 'Use 7th Avenue -> Srinagar Hwy or Margalla Rd -> 9th Ave',
      },
      {
        id: 'loop1-hwy-zeropoint-faizabad',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Zero Point -> Faizabad Interchange',
        alternate: 'Use Srinagar Hwy -> Rawal Dam -> Murree Rd or IJP Road',
      },
      {
        id: 'loop1-hwy-faizabad-khanna',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Faizabad Interchange -> Khanna Pul',
        alternate: 'Use Park Road -> Lehtrar Road or IJP -> Old Airport Rd',
      },
      {
        id: 'loop1-hwy-khanna-koral',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Khanna Pul -> Koral Chowk',
        alternate: 'Use Airport Link / Chaklala Scheme III service roads',
      },
      {
        id: 'loop1-hwy-koral-gulberg',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Koral Chowk -> Gulberg Interchange',
        alternate: 'Use Koral Service Road or PWD link road',
      },
      {
        id: 'loop1-gulberg-ave-out',
        corridorId: 'gulberg-avenue',
        corridorName: 'Gulberg Avenue',
        segmentName: 'Gulberg Interchange -> Telenor HQ (Gulberg Greens)',
        alternate: 'Use Koral Service Road / Gulberg back entrance',
      },
    ],
  },
  {
    id: 'loop-2-rwp-srinagar-9th',
    name: 'Loop 2 · Old Airport Rd <-> Rawal Rd <-> Murree Rd (RWP) <-> 9th Ave <-> Srinagar Hwy',
    origin: {
      label: 'Chaklala Scheme 3 (Old Airport Rd)',
      address: 'Chaklala Scheme 3, Old Airport Road, Rawalpindi, Pakistan',
    },
    stops: [
      { label: 'Koral Chowk (Old Airport Rd East)', latLng: { lat: 33.6085, lng: 73.1180 }, heading: 75 },
      { label: 'Rawal Road Turn (Amma Chowk)', latLng: { lat: 33.5991, lng: 73.0816 }, heading: 340 },
      { label: 'Chandni Chowk (Murree Rd)', latLng: { lat: 33.6281, lng: 73.0707 }, heading: 200 },
      { label: 'Committee Chowk (Murree Rd)', latLng: { lat: 33.6132, lng: 73.0650 }, heading: 20 },
      { label: 'Faizabad (Murree Rd Northbound)', latLng: { lat: 33.6585, lng: 73.0821 }, heading: 30 },
      { label: '9th Avenue & IJP Road (Northbound)', latLng: { lat: 33.6660, lng: 73.0585 }, heading: 325 },
      { label: '9th Avenue & Jinnah Ave (F-8)', latLng: { lat: 33.6905, lng: 73.0430 }, heading: 325 },
      { label: 'Sector G-13 (Srinagar Hwy West)', latLng: { lat: 33.6455, lng: 72.9725 }, heading: 60 },
      { label: 'Zero Point / Peshawar Mor (Eastbound)', latLng: { lat: 33.6816, lng: 73.0500 }, heading: 145 },
      { label: '9th Avenue & IJP Road (Southbound)', latLng: { lat: 33.6650, lng: 73.0615 }, heading: 120 },
      { label: 'Chandni Chowk (Southbound)', latLng: { lat: 33.6279, lng: 73.0703 }, heading: 200 },
    ],
    destination: {
      label: 'Rawal Road Turn (Amma Chowk)',
      latLng: { lat: 33.5991, lng: 73.0816 },
    },
    legs: [
      {
        id: 'loop2-old-airport-east',
        corridorId: 'old-airport-road',
        corridorName: 'Old Airport Road',
        segmentName: 'Chaklala Scheme III -> Koral Chowk',
        alternate: 'Use Airport Link Road or Gulzar-e-Quaid service lane',
      },
      {
        id: 'loop2-old-airport-west',
        corridorId: 'old-airport-road',
        corridorName: 'Old Airport Road',
        segmentName: 'Koral Chowk -> Rawal Road Turn / Chaklala',
        alternate: 'Use Islamabad Expressway -> Faizabad -> Murree Rd',
      },
      {
        id: 'loop2-rawal-north',
        corridorId: 'rawal-road',
        corridorName: 'Rawal Road',
        segmentName: 'Old Airport Rd Turn -> Chandni Chowk',
        alternate: 'Use Murree Road via Marrir Chowk / Committee Chowk',
      },
      {
        id: 'loop2-murree-rwp-south',
        corridorId: 'murree-road',
        corridorName: 'Murree Road (Rawalpindi)',
        segmentName: 'Chandni Chowk -> Committee Chowk',
        alternate: 'Use Rawal Road or Tipu Road -> Liaquat Bagh',
      },
      {
        id: 'loop2-murree-rwp-north',
        corridorId: 'murree-road',
        corridorName: 'Murree Road (Rawalpindi)',
        segmentName: 'Committee Chowk -> Chandni Chowk -> Faizabad',
        alternate: 'Use Rawal Road, Saidpur Road, or IJP Road bypass',
      },
      {
        id: 'loop2-ijp-approach',
        corridorId: '9th-avenue',
        corridorName: '9th Avenue',
        segmentName: 'Faizabad -> IJP Road -> 9th Avenue',
        alternate: 'Use Srinagar Highway -> Zero Point -> 9th Avenue',
      },
      {
        id: 'loop2-9th-north',
        corridorId: '9th-avenue',
        corridorName: '9th Avenue',
        segmentName: '9th Ave & IJP Rd -> Sector F-8 / Jinnah Ave',
        alternate: 'Use 10th Avenue (G-9/G-10) or 7th Avenue',
      },
      {
        id: 'loop2-srinagar-west',
        corridorId: 'srinagar-highway',
        corridorName: 'Srinagar Highway',
        segmentName: 'F-8 / Peshawar Mor -> Sector G-13 / Motorway',
        alternate: 'Use Margalla Road (north) or Sector G-10/G-11 Service Rd',
      },
      {
        id: 'loop2-srinagar-east',
        corridorId: 'srinagar-highway',
        corridorName: 'Srinagar Highway',
        segmentName: 'Sector G-13 -> Peshawar Mor / Zero Point',
        alternate: 'Use Margalla Road or IJP Road',
      },
      {
        id: 'loop2-9th-south',
        corridorId: '9th-avenue',
        corridorName: '9th Avenue',
        segmentName: 'Peshawar Mor / 9th Ave -> IJP Road',
        alternate: 'Use 10th Avenue or Srinagar Highway -> Faizabad',
      },
      {
        id: 'loop2-murree-rwp-faizabad-chandni',
        corridorId: 'murree-road',
        corridorName: 'Murree Road (Rawalpindi)',
        segmentName: 'IJP / Faizabad -> Chandni Chowk',
        alternate: 'Use Islamabad Expressway -> Koral -> Old Airport Rd',
      },
      {
        id: 'loop2-rawal-south',
        corridorId: 'rawal-road',
        corridorName: 'Rawal Road',
        segmentName: 'Chandni Chowk -> Old Airport Rd Turn',
        alternate: 'Use Murree Road -> Marrir Chowk -> Tipu Road',
      },
    ],
  },
];

const CORRIDOR_ROLLUPS = [
  {
    id: 'rollup-hwy-outbound',
    corridorId: 'islamabad-highway',
    corridorName: 'Islamabad Highway',
    directionLabel: 'Zero Point -> Faizabad -> Khanna -> Koral -> Gulberg (Outbound Corridor)',
    legIds: [
      'loop1-hwy-zeropoint-faizabad',
      'loop1-hwy-faizabad-khanna',
      'loop1-hwy-khanna-koral',
      'loop1-hwy-koral-gulberg',
    ],
    supersededByRollupIds: [],
    alternate: 'Use Srinagar Hwy -> Rawal Dam -> Murree Rd / Park Rd -> Lehtrar Rd or IJP -> Old Airport Rd',
  },
  {
    id: 'rollup-hwy-inbound',
    corridorId: 'islamabad-highway',
    corridorName: 'Islamabad Highway',
    directionLabel: 'Gulberg -> Koral -> Khanna -> Faizabad -> Zero Point (Inbound Corridor)',
    legIds: [
      'loop1-hwy-gulberg-koral',
      'loop1-hwy-koral-khanna',
      'loop1-hwy-khanna-faizabad',
      'loop1-hwy-faizabad-zeropoint',
    ],
    supersededByRollupIds: [],
    alternate: 'Use Koral -> Old Airport Rd -> Rawal Rd or Lehtrar Rd -> Park Rd -> Murree Rd',
  },
  {
    id: 'rollup-blue-area-to-gulberg',
    corridorId: 'islamabad-highway',
    corridorName: 'Blue Area -> Gulberg Route',
    directionLabel: 'Blue Area / D-Chowk -> Faisal Ave -> Zero Point -> Islamabad Expy -> Gulberg',
    legIds: [
      'loop1-jinnah-west',
      'loop1-faisal-bluearea-zeropoint',
      'loop1-hwy-zeropoint-faizabad',
      'loop1-hwy-faizabad-khanna',
      'loop1-hwy-khanna-koral',
      'loop1-hwy-koral-gulberg',
      'loop1-gulberg-ave-out',
    ],
    supersededByRollupIds: ['rollup-hwy-outbound'],
    alternate: 'Use 7th Ave -> Srinagar Hwy -> Rawal Dam -> Murree Rd / Park Rd or 9th Ave -> IJP -> Old Airport Rd -> Koral',
  },
  {
    id: 'rollup-gulberg-to-blue-area',
    corridorId: 'islamabad-highway',
    corridorName: 'Gulberg -> Blue Area Route',
    directionLabel: 'Telenor HQ / Gulberg -> Islamabad Expy -> Zero Point -> Faisal Ave -> Blue Area',
    legIds: [
      'loop1-gulberg-ave-in',
      'loop1-hwy-gulberg-koral',
      'loop1-hwy-koral-khanna',
      'loop1-hwy-khanna-faizabad',
      'loop1-hwy-faizabad-zeropoint',
      'loop1-faisal-zeropoint-bluearea',
      'loop1-jinnah-east',
    ],
    supersededByRollupIds: ['rollup-hwy-inbound'],
    alternate: 'Use Lehtrar Rd -> Park Rd -> Rawal Dam -> Club Rd -> Serena or IJP -> 9th Ave -> Jinnah Ave',
  },
  {
    id: 'rollup-murree-rwp-south',
    corridorId: 'murree-road',
    corridorName: 'Murree Road (Rawalpindi)',
    directionLabel: 'Faizabad -> Chandni Chowk -> Committee Chowk (Southbound Corridor)',
    legIds: ['loop2-murree-rwp-faizabad-chandni', 'loop2-murree-rwp-south'],
    supersededByRollupIds: [],
    alternate: 'Use Islamabad Expressway -> Old Airport Rd or IJP Rd -> 9th Ave',
  },
  {
    id: 'rollup-ijp-9th-north',
    corridorId: '9th-avenue',
    corridorName: '9th Avenue',
    directionLabel: 'Faizabad -> IJP Road -> 9th Avenue -> Sector F-8 (Northbound Corridor)',
    legIds: ['loop2-ijp-approach', 'loop2-9th-north'],
    supersededByRollupIds: [],
    alternate: 'Use Srinagar Highway -> Zero Point -> Jinnah Avenue',
  },
];

const VALID_LEG_KEYS = new Set([
  ...CHECKPOINT_LOOPS.flatMap((l) => l.legs.map((leg) => leg.id)),
  ...CORRIDOR_ROLLUPS.map((r) => r.id),
]);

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
    return u.toString().replace(/\/+$/, '');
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
 * 2-Loop Checkpoint Scheduler (UTC+5 / PKT):
 *  - Active Google Routes window: 07:00 AM to 12:00 AM (Midnight) PKT every 15 minutes
 *    (69 slots/day × 2 API calls = 138 calls/day <= 4,278 calls/month < 5,000 free cap).
 *  - Late-night quiet hours (12:01 AM to 06:45 AM PKT): Any 24/7 cron or workflow_dispatch
 *    call arriving during 00:01–06:45 PKT is strictly ignored for Google Maps Routes to
 *    preserve the 5,000/mo free tier while @shaheryarhassan X monitoring keeps running 24/7.
 *  - Override anytime with `FORCE_GOOGLE_PROBE=true`.
 */
function getRoundedPktSlot(nowMs = Date.now()) {
  const pktDate = new Date(nowMs + 5 * 3600 * 1000);
  const rawHHNum = pktDate.getUTCHours();
  const rawMMNum = pktDate.getUTCMinutes();
  const rawTotalMin = rawHHNum * 60 + rawMMNum;
  const rawTime = `${String(rawHHNum).padStart(2, '0')}:${String(rawMMNum).padStart(2, '0')}`;

  const roundedTotalMin = Math.round(rawTotalMin / 15) * 15;
  const slotDate = new Date(pktDate.getTime() + (roundedTotalMin - rawTotalMin) * 60000);
  const hhNum = slotDate.getUTCHours();
  const hh = String(hhNum).padStart(2, '0');
  const mm = String(slotDate.getUTCMinutes()).padStart(2, '0');
  const yyyy = slotDate.getUTCFullYear();
  const mo = String(slotDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(slotDate.getUTCDate()).padStart(2, '0');
  return {
    rawTotalMin,
    rawTime,
    hhNum,
    slotTime: `${hh}:${mm}`,
    slotKey: `${yyyy}-${mo}-${dd} ${hh}:${mm}`,
  };
}

function isLateNightQuietPkt(rawTotalMin) {
  // Strictly ignore 12:01 AM (00:01 = 1) through 06:45 AM (06:45 = 405) PKT
  return rawTotalMin >= 1 && rawTotalMin <= 6 * 60 + 45;
}

function isWithinPktDaytimeWindow(hhNum, slotTime) {
  // 07:00 through 23:45 plus 00:00 midnight boundary = 69 15-min slots/day
  return slotTime === '00:00' || (hhNum >= 7 && hhNum <= 23);
}

function shouldRunGoogleProbe(state, nowMs = Date.now()) {
  if (!GOOGLE_MAPS_API_KEY) return { run: false, reason: 'GOOGLE_MAPS_API_KEY missing', slotKey: '' };
  const { rawTotalMin, rawTime, hhNum, slotTime, slotKey } = getRoundedPktSlot(nowMs);
  if (FORCE_GOOGLE_PROBE) {
    return { run: true, reason: `FORCE_GOOGLE_PROBE=true (${rawTime} PKT)`, slotKey };
  }
  if (isLateNightQuietPkt(rawTotalMin)) {
    return {
      run: false,
      reason: `Ignored late-night call (${rawTime} PKT falls inside 12:01 AM - 06:45 AM PKT quiet hours)`,
      slotKey,
    };
  }
  if (!isWithinPktDaytimeWindow(hhNum, slotTime)) {
    return {
      run: false,
      reason: `Outside active window (${rawTime} PKT -> slot ${slotTime}; active 07:00 AM - 12:00 AM PKT)`,
      slotKey,
    };
  }
  if (state.lastGoogleProbeSlot === slotKey) {
    return {
      run: false,
      reason: `PKT slot ${slotTime} (${slotKey}) already probed`,
      slotKey,
    };
  }
  return { run: true, reason: `PKT 07:00-00:00 slot ${slotTime} matched (at ${rawTime} PKT)`, slotKey };
}

function buildGoogleWaypoint(stop) {
  return stop.latLng
    ? {
        location: {
          latLng: { latitude: stop.latLng.lat, longitude: stop.latLng.lng },
          ...(typeof stop.heading === 'number' ? { heading: stop.heading } : {}),
        },
      }
    : { address: stop.address };
}

function buildRotatedLoopSpec(loop, startOffset) {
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

function recordGoogleLegMetric(spec, leg, legMetrics) {
  if (!leg || !spec) return;
  const liveSec = parseSeconds(leg.duration);
  const staticSec = parseSeconds(leg.staticDuration);
  if (!liveSec || !staticSec || staticSec <= 0) return;

  const delaySec = Math.max(0, liveSec - staticSec);
  const delayPct = Math.round((delaySec / staticSec) * 100);
  const delayMin = Math.round((delaySec / 60) * 10) / 10;
  const liveMin = Math.max(1, Math.round(liveSec / 60));
  const staticMin = Math.max(1, Math.round(staticSec / 60));

  console.log(
    `[Google Routes] ${spec.corridorName} [${spec.segmentName}]: ${liveMin}m live vs ${staticMin}m normal (+${delayPct}% / +${delayMin}m)`
  );

  legMetrics[spec.id] = {
    key: spec.id,
    corridorId: spec.corridorId,
    corridorName: spec.corridorName,
    directionLabel: spec.segmentName,
    delayPct,
    delaySec,
    delayMin,
    liveSec,
    staticSec,
    liveMin,
    baseMin: staticMin,
    closed: false,
    source: 'Google Routes',
    alternate: spec.alternate,
  };
}

async function probeGoogleCheckpointLoops(state) {
  const decision = shouldRunGoogleProbe(state);
  if (!decision.run) {
    console.log(`[Google Routes] Skipped (${decision.reason}). @shaheryarhassan X monitor still running.`);
    return {
      legMetrics: {},
      skipped: true,
      quietHours: decision.reason.includes('quiet hours'),
    };
  }

  const slotInfo = getRoundedPktSlot();
  // Alternate start direction every 15m slot (:00/:30 inbound-first; :15/:45 return-first)
  // so Blue Area -> Gulberg & Srinagar Hwy get live T+0 probes with zero extra API calls.
  const isOutboundFirstSlot = slotInfo.slotTime.endsWith(':15') || slotInfo.slotTime.endsWith(':45');

  const legMetrics = {};
  const totalLegs = CHECKPOINT_LOOPS.reduce((acc, l) => acc + l.legs.length, 0);

  console.log(
    `[Google Routes] Running ${CHECKPOINT_LOOPS.length}-Loop Checkpoint Probe (${CHECKPOINT_LOOPS.length} API calls covering ${totalLegs} segments; order: ${isOutboundFirstSlot ? 'Return/Blue Area -> Gulberg FIRST (T+0)' : 'Inbound/Gulberg -> Blue Area FIRST (T+0)'}; reason: ${decision.reason})`
  );

  const probeResults = await Promise.all(
    CHECKPOINT_LOOPS.map(async (loop) => {
      const startOffset =
        isOutboundFirstSlot && loop.id === 'loop-1-expressway-blue-area'
          ? 7
          : isOutboundFirstSlot && loop.id === 'loop-2-rwp-srinagar-9th'
            ? 6
            : 0;
      const specLoop = buildRotatedLoopSpec(loop, startOffset);

      try {
        const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
            'X-Goog-FieldMask':
              'routes.duration,routes.staticDuration,routes.distanceMeters,routes.legs.duration,routes.legs.staticDuration,routes.legs.distanceMeters',
          },
          body: JSON.stringify({
            origin: buildGoogleWaypoint(specLoop.origin),
            intermediates: specLoop.stops.map((s) => buildGoogleWaypoint(s)),
            destination: buildGoogleWaypoint(specLoop.destination),
            travelMode: 'DRIVE',
            routingPreference: 'TRAFFIC_AWARE',
            languageCode: 'en-US',
            regionCode: 'PK',
            units: 'METRIC',
          }),
          signal: AbortSignal.timeout(15000),
        });

        const data = await res.json();
        if (!res.ok) {
          console.warn(
            `[Google Routes] HTTP ${res.status} on ${loop.name}: ${data?.error?.message || 'request failed'}`
          );
          return null;
        }
        return { loop, legOffset: specLoop.legOffset, route: data.routes?.[0] || null };
      } catch (err) {
        console.warn(`[Google Routes] Error on ${loop.name}:`, err.message);
        return null;
      }
    })
  );

  let anySuccess = false;
  for (const item of probeResults) {
    if (!item) continue;
    anySuccess = true;
    const { loop, legOffset, route } = item;
    const legs = route?.legs || [];
    if (!route || legs.length === 0) {
      const firstLeg = loop.legs[0];
      const key = loop.id;
      legMetrics[key] = {
        key,
        corridorId: firstLeg?.corridorId || loop.id,
        corridorName: loop.name,
        directionLabel: 'Entire Loop Unavailable',
        delayPct: 100,
        delaySec: 1800,
        delayMin: 30,
        liveSec: 0,
        staticSec: 0,
        liveMin: 0,
        baseMin: 0,
        closed: true,
        source: 'Google Routes',
        alternate: firstLeg?.alternate || 'Use alternate Twin Cities links',
      };
      continue;
    }

    const totalLiveMin = Math.round((parseSeconds(route.duration) || 0) / 60);
    const totalNormMin = Math.round((parseSeconds(route.staticDuration) || 0) / 60);
    console.log(
      `[Google Routes] ${loop.name} total: ${totalLiveMin}m live vs ${totalNormMin}m normal across ${legs.length} segments`
    );

    for (let i = 0; i < Math.min(legs.length, loop.legs.length); i++) {
      const specIndex = (i + legOffset) % loop.legs.length;
      recordGoogleLegMetric(loop.legs[specIndex], legs[i], legMetrics);
    }
  }

  if (anySuccess && decision.slotKey) {
    state.lastGoogleProbeSlot = decision.slotKey;
  }

  return { legMetrics, skipped: false };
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
        lastGoogleProbeSlot:
          typeof parsed.lastGoogleProbeSlot === 'string' ? parsed.lastGoogleProbeSlot : null,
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
    lastGoogleProbeSlot: null,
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
  const totalSegments = CHECKPOINT_LOOPS.reduce((acc, l) => acc + l.legs.length, 0);
  console.log(
    `=== Twin Cities 2-Loop Checkpoint Traffic & X (@${X_TARGET_USER}) Monitor @ ${new Date().toISOString()} ===`
  );
  console.log(
    `Sources active: Google Maps Routes 2-Loop Checkpoints (${GOOGLE_MAPS_API_KEY ? `ON — ${CHECKPOINT_LOOPS.length} calls/run across ${totalSegments} segments, 07:00 AM - 12:00 AM PKT at 15m interval <= 4,278/mo < 5,000 free cap` : 'OFF'}), x-tweet-fetcher @${X_TARGET_USER} (24/7 ON) | Active Alert Rule: ${ruleText} (separate per-segment notifications)`
  );

  const prev = loadState();
  if (!fs.existsSync(STATE_FILE)) {
    saveState(prev);
  }

  if (SEND_TEST) {
    await publishNtfy({
      title: 'Twin Cities 2-Loop Checkpoint & @shaheryarhassan X Watch — Active',
      message: `Test alert from your standalone GitHub Actions monitor (24/7 @shaheryarhassan X updates + 2-Loop Google Maps Routes across ${totalSegments} checkpoint segments from 07:00 AM to 12:00 AM PKT every 15 mins with rule [${ruleText}] & separate per-segment ntfy notifications).`,
      priority: 3,
      tags: ['white_check_mark', 'car'],
    });
    return;
  }

  const [tweetSentCount, googleResult] = await Promise.all([
    processUserTweetsAndNotify(prev, X_TARGET_USER),
    probeGoogleCheckpointLoops(prev),
  ]);

  const combinedLegMetrics = { ...googleResult.legMetrics };

  // Build directional corridor rollups so cumulative delays across short highway segments
  // still trigger alerts under minute-based or combined rules (e.g. >+20% AND >=+10 min).
  const singleLegCongestedKeys = new Set();
  for (const [legKey, metric] of Object.entries(googleResult.legMetrics)) {
    if (metric.closed || isDelayExceeded(metric.delayPct, metric.delaySec)) {
      singleLegCongestedKeys.add(legKey);
    }
  }

  const rollupSupersededKeys = new Set();
  const activeRollupKeys = new Set();
  const rollupMetaById = {};

  for (const rollup of CORRIDOR_ROLLUPS) {
    rollupMetaById[rollup.id] = rollup;
    const members = rollup.legIds.map((id) => googleResult.legMetrics[id]).filter(Boolean);
    if (members.length < rollup.legIds.length) continue;

    const sumLiveSec = members.reduce((acc, m) => acc + (m.liveSec || 0), 0);
    const sumStaticSec = members.reduce((acc, m) => acc + (m.staticSec || 0), 0);
    const sumDelaySec = members.reduce((acc, m) => acc + (m.delaySec || 0), 0);
    if (sumStaticSec <= 0) continue;

    const delayPct = Math.round((sumDelaySec / sumStaticSec) * 100);
    const delayMin = Math.round((sumDelaySec / 60) * 10) / 10;
    const liveMin = Math.max(1, Math.round(sumLiveSec / 60));
    const staticMin = Math.max(1, Math.round(sumStaticSec / 60));

    const anyChildSingle = rollup.legIds.some((id) => singleLegCongestedKeys.has(id));
    const anySupersededRollup = (rollup.supersededByRollupIds || []).some((rid) =>
      activeRollupKeys.has(rid)
    );
    const thresholdHit = isDelayExceeded(delayPct, sumDelaySec);

    if (thresholdHit && (anyChildSingle || anySupersededRollup)) {
      rollupSupersededKeys.add(rollup.id);
    }

    const slowLegs = members
      .filter((m) => (m.delaySec || 0) >= 60 || m.delayPct >= 15)
      .sort((a, b) => (b.delaySec || 0) - (a.delaySec || 0))
      .slice(0, 4)
      .map((m) => `${m.directionLabel} (+${m.delayMin}m / +${m.delayPct}%)`);

    if (!anyChildSingle && !anySupersededRollup) {
      if (thresholdHit) {
        activeRollupKeys.add(rollup.id);
      }
      console.log(
        `[Corridor Rollup] ${rollup.corridorName} [${rollup.directionLabel}]: ${liveMin}m live vs ${staticMin}m normal (+${delayPct}% / +${delayMin}m)`
      );
      combinedLegMetrics[rollup.id] = {
        key: rollup.id,
        corridorId: rollup.corridorId,
        corridorName: rollup.corridorName,
        directionLabel: rollup.directionLabel,
        delayPct,
        delaySec: sumDelaySec,
        delayMin,
        liveSec: sumLiveSec,
        staticSec: sumStaticSec,
        liveMin,
        baseMin: staticMin,
        closed: false,
        isRollup: true,
        breakdown: slowLegs.join('; '),
        source: 'Google Routes',
        alternate: rollup.alternate,
      };
    }
  }

  const activeCongestions = prev.activeCongestions || {};
  for (const staleKey of Object.keys(activeCongestions)) {
    if (!VALID_LEG_KEYS.has(staleKey) && !combinedLegMetrics[staleKey]) {
      delete activeCongestions[staleKey];
    }
  }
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
        corridor: `${metric.corridorName}: ${metric.directionLabel}`,
        urgent: metric.closed || metric.delayPct >= 25 || (metric.delaySec || 0) >= 8 * 60,
        closed: Boolean(metric.closed),
        severity,
        detail,
        breakdown: metric.breakdown || '',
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
          corridor: `${metric.corridorName}: ${metric.directionLabel}`,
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

  // Silently retire any previous rollup congestion superseded by a narrower single-leg or highway alert
  for (const supKey of rollupSupersededKeys) {
    if (activeCongestions[supKey]) {
      delete activeCongestions[supKey];
    }
  }

  prev.activeCongestions = activeCongestions;

  // 1. Send a SEPARATE ntfy notification for each checkpoint segment where congestion has cleared
  for (const c of clearedCongestions) {
    const clearBody = [
      `Route: ${c.corridorName}`,
      `Segment: ${c.directionLabel}`,
      `Status: Congestion Cleared (now +${c.delayPct}% / +${c.delayMin} min; threshold rule: ${ruleText})`,
      `Travel Time: ${c.liveMin} min live vs ${c.baseMin} min normal (down from +${c.prevDelayPct}% / +${c.prevDelayMin} min)`,
      `Source: ${c.source}`,
    ].join('\n');

    await publishNtfy({
      title: `CLEARED: ${c.corridorName}: ${c.directionLabel}`,
      message: clearBody,
      priority: 3,
      tags: ['green_circle', 'car'],
    });
    console.log(`[ntfy] Sent separate congestion-cleared alert for ${c.corridor}`);
  }

  // 2. Send a SEPARATE ntfy notification for each checkpoint segment or corridor rollup exceeding the active rule
  for (const f of newlyOrWorsenedCongested) {
    const delayLabel = f.closed ? 'ROAD CLOSED' : `+${f.delayPct}% / +${f.delayMin} min`;
    const routeBody = [
      `Route: ${f.corridorName}`,
      `Segment: ${f.directionLabel}`,
      `Status: ${f.severity} (${delayLabel}; rule: ${ruleText})`,
      f.closed
        ? `Condition: No drivable route returned by ${f.source}`
        : `Travel Time: ${f.liveMin} min live vs ${f.baseMin} min normal (+${f.delayPct}% / +${f.delayMin} min expected delay)`,
      ...(f.breakdown ? [`Choke Breakdown: ${f.breakdown}`] : []),
      `Suggested Alternate: ${f.alternate}`,
      `Source: ${f.source}`,
    ].join('\n');

    await publishNtfy({
      title: `[${f.severity}] ${f.corridorName}: ${f.directionLabel} (${delayLabel})`,
      message: routeBody,
      priority: f.urgent ? 5 : 4,
      tags: f.urgent ? ['rotating_light', 'no_entry'] : ['warning', 'car'],
    });
    console.log(`[ntfy] Sent separate segment congestion alert for ${f.corridor} (${delayLabel})`);
  }

  if (newlyOrWorsenedCongested.length > 0 || clearedCongestions.length > 0) {
    prev.lastDispatchedAt = nowIso;
  }

  // 3. After ANY ntfy notification sent in this run, send a separate summary notification
  //    listing every currently congested route so the user can see the current status at a glance.
  const totalPrimaryNtfySent =
    clearedCongestions.length + newlyOrWorsenedCongested.length + tweetSentCount;

  if (totalPrimaryNtfySent > 0) {
    // Brief delay so ntfy orders this summary strictly as the newest notification on top
    await new Promise((resolve) => setTimeout(resolve, 800));

    const activeList = Object.entries(activeCongestions)
      .map(([key, rec]) => ({ key, ...rec }))
      .sort((a, b) => {
        if ((b.delayPct || 0) !== (a.delayPct || 0)) return (b.delayPct || 0) - (a.delayPct || 0);
        return (b.delaySec || 0) - (a.delaySec || 0);
      });

    if (activeList.length === 0) {
      await publishNtfy({
        title: 'Congested Routes Right Now: All Clear (0)',
        message: [
          `All monitored Twin Cities routes are clear right now (rule: ${ruleText}).`,
          ...(googleResult.quietHours
            ? ['Note: Google Routes quiet hours active (12:01 AM - 06:45 AM PKT).']
            : []),
        ].join('\n'),
        priority: 3,
        tags: ['white_check_mark', 'clipboard'],
      });
    } else {
      const hasSevere = activeList.some(
        (r) => (r.delayPct || 0) >= 25 || (r.delaySec || 0) >= 8 * 60
      );
      const lines = activeList.map((r, idx) => {
        const dMin =
          typeof r.delayMin === 'number'
            ? r.delayMin
            : Math.round(((r.delaySec || 0) / 60) * 10) / 10;
        const timing =
          r.liveMin && r.baseMin ? ` · ${r.liveMin}m vs ${r.baseMin}m normal` : '';
        return `${idx + 1}. ${r.corridorName}: ${r.directionLabel} (+${r.delayPct || 0}% / +${dMin} min${timing})`;
      });
      if (googleResult.quietHours) {
        lines.push('');
        lines.push('Note: Google Routes quiet hours (12:01 AM - 06:45 AM PKT); showing last active status.');
      }

      await publishNtfy({
        title: `Congested Routes Right Now (${activeList.length})`,
        message: lines.join('\n'),
        priority: hasSevere ? 4 : 3,
        tags: ['clipboard', 'traffic_light'],
      });
    }
    console.log(
      `[ntfy] Sent separate congested-routes-right-now summary (${activeList.length} active).`
    );
  }

  saveState(prev);
  console.log(
    `Run complete: ${newlyOrWorsenedCongested.length} separate segment delay alert(s) sent, ${clearedCongestions.length} separate segment cleared alert(s) sent, ${tweetSentCount} @${X_TARGET_USER} tweet(s) sent (active congested segments [${ruleText}]: ${Object.keys(activeCongestions).length}).`
  );
}

main().catch((err) => {
  console.error('Monitor execution failed:', err);
  process.exit(1);
});
