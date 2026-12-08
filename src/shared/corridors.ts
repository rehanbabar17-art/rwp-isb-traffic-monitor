export type TrafficSeverity = 'clear' | 'moderate' | 'heavy' | 'blocked' | 'unknown';

export type DelayEvalMode = 'percent' | 'minutes' | 'both' | 'either';

export interface DelayThresholdConfig {
  delayThresholdPct: number;
  delayThresholdMin: number;
  delayEvalMode: DelayEvalMode;
}

export function isDelayThresholdExceeded(
  delayPercent: number,
  delaySeconds: number,
  cfg: DelayThresholdConfig
): boolean {
  const pctExceeded = delayPercent > cfg.delayThresholdPct;
  const minExceeded = delaySeconds >= cfg.delayThresholdMin * 60;
  switch (cfg.delayEvalMode) {
    case 'percent':
      return pctExceeded;
    case 'minutes':
      return minExceeded;
    case 'both':
      return pctExceeded && minExceeded;
    case 'either':
      return pctExceeded || minExceeded;
    default:
      return pctExceeded;
  }
}

export function formatThresholdRuleLabel(cfg: DelayThresholdConfig): string {
  switch (cfg.delayEvalMode) {
    case 'percent':
      return `>+${cfg.delayThresholdPct}% delay (Only %)`;
    case 'minutes':
      return `>=+${cfg.delayThresholdMin} min delay (Only Min)`;
    case 'both':
      return `>+${cfg.delayThresholdPct}% AND >=+${cfg.delayThresholdMin} min (Both)`;
    case 'either':
      return `>+${cfg.delayThresholdPct}% OR >=+${cfg.delayThresholdMin} min (Either)`;
    default:
      return `>+${cfg.delayThresholdPct}%`;
  }
}

export type IncidentCategory =
  | 'vip_movement'
  | 'road_block'
  | 'slow_traffic'
  | 'diversion'
  | 'clear';

export interface CorridorDefinition {
  id: string;
  name: string;
  shortName: string;
  city: 'Rawalpindi' | 'Islamabad' | 'Twin Cities';
  segmentLabel: string;
  originAddress: string;
  destinationAddress: string;
  alternateRoute: string;
  watchKeywords: string[];
  /** Approximate map focus center for camera navigation before a route polyline is loaded */
  focusCenter: { lat: number; lng: number };
  focusZoom: number;
}

export interface CorridorTelemetry {
  corridorId: string;
  status: TrafficSeverity;
  distanceMeters: number | null;
  liveDurationSeconds: number | null;
  staticDurationSeconds: number | null;
  delaySeconds: number | null;
  delayPercent: number | null;
  encodedPolyline: string | null;
  startLocation: { lat: number; lng: number } | null;
  endLocation: { lat: number; lng: number } | null;
  speedSummary: string | null;
  probedAt: string | null;
  error?: string;
}

export interface IntelAlert {
  id: string;
  corridorId: string | null;
  corridorName: string;
  category: IncidentCategory;
  severity: 'low' | 'medium' | 'high' | 'critical';
  headline: string;
  details: string;
  sourceLabel: string;
  reportedWindow: string;
  alternateSuggestion: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface IntelScanResult {
  scannedAt: string;
  summary: string;
  alerts: IntelAlert[];
  sources: GroundingSource[];
}

export interface NtfyDispatchRecord {
  id: string;
  sentAt: string;
  server: string;
  topic: string;
  title: string;
  message: string;
  priority: number;
  tags: string[];
  corridorId?: string;
  ok: boolean;
  statusCode: number;
  error?: string;
}

export interface EffectiveCorridorState {
  status: TrafficSeverity;
  hasCriticalAlert: boolean;
  criticalAlert: IntelAlert | null;
  isDisrupted: boolean;
}

export function getEffectiveCorridorSeverity(
  telemetry?: CorridorTelemetry,
  corridorAlerts: IntelAlert[] = []
): EffectiveCorridorState {
  const criticalAlert =
    corridorAlerts.find(
      (a) =>
        a.severity === 'critical' &&
        (a.category === 'vip_movement' || a.category === 'road_block')
    ) ?? null;
  const hasCriticalAlert = criticalAlert !== null;
  const baseStatus: TrafficSeverity = telemetry?.status ?? 'unknown';
  const status: TrafficSeverity = hasCriticalAlert ? 'blocked' : baseStatus;
  const isDisrupted = status === 'moderate' || status === 'heavy' || status === 'blocked';

  return {
    status,
    hasCriticalAlert,
    criticalAlert,
    isDisrupted,
  };
}

export const TWIN_CITIES_CENTER = { lat: 33.664, lng: 73.068 };

export const FOCUS_CORRIDORS: CorridorDefinition[] = [
  {
    id: 'old-airport-road',
    name: 'Old Airport Road',
    shortName: 'Old Airport Rd',
    city: 'Rawalpindi',
    segmentLabel: 'Chaklala Scheme III / Nur Khan Base — Koral Chowk',
    originAddress: 'Chaklala Scheme 3, Old Airport Road, Rawalpindi, Pakistan',
    destinationAddress: 'Koral Chowk, Islamabad Expressway, Islamabad, Pakistan',
    alternateRoute: 'Use Chaklala Cantt inner link via Airport Link Road or Gulzar-e-Quaid service lane',
    watchKeywords: ['Old Airport Road', 'Chaklala', 'Nur Khan', 'Koral', 'Amma Chowk', 'Scheme 3'],
    focusCenter: { lat: 33.606, lng: 73.112 },
    focusZoom: 13,
  },
  {
    id: 'rawal-road',
    name: 'Rawal Road',
    shortName: 'Rawal Road',
    city: 'Rawalpindi',
    segmentLabel: 'Old Airport Rd Turn (Chaklala) — Chandni Chowk (Murree Rd)',
    originAddress: 'Rawal Road Turn, Old Airport Road, Rawalpindi, Pakistan',
    destinationAddress: 'Chandni Chowk, Rawal Road and Murree Road, Rawalpindi, Pakistan',
    alternateRoute: 'Use Murree Road via Marrir Chowk / Committee Chowk or Tipu Road',
    watchKeywords: ['Rawal Road', 'Chandni Chowk', 'Flying Club Chowk', 'Farooq-e-Azam Road'],
    focusCenter: { lat: 33.613, lng: 73.078 },
    focusZoom: 14,
  },
  {
    id: 'gulberg-avenue',
    name: 'Gulberg Avenue',
    shortName: 'Gulberg Ave',
    city: 'Islamabad',
    segmentLabel: 'Gulberg Greens Gate — Gulberg Interchange (Expressway Link)',
    originAddress: 'Gulberg Greens, Islamabad, Pakistan',
    destinationAddress: 'Gulberg Interchange, Islamabad Expressway, Islamabad, Pakistan',
    alternateRoute: 'Use Koral Service Road or PWD / Naval Anchorage link roads',
    watchKeywords: ['Gulberg Avenue', 'Gulberg Greens', 'Gulberg Expressway', 'Gulberg Interchange'],
    focusCenter: { lat: 33.604, lng: 73.153 },
    focusZoom: 13,
  },
  {
    id: 'islamabad-highway',
    name: 'Islamabad Highway',
    shortName: 'Islamabad Hwy',
    city: 'Twin Cities',
    segmentLabel: 'Gulberg Interchange — Koral — Khanna Pul — Faizabad',
    originAddress: 'Gulberg Interchange, Islamabad Expressway, Islamabad, Pakistan',
    destinationAddress: 'Faizabad Interchange, Islamabad, Pakistan',
    alternateRoute: 'Use Lehtrar Road, Park Road, or 9th Avenue -> IJP Road bypass',
    watchKeywords: ['Islamabad Highway', 'Islamabad Expressway', 'Gulberg', 'Faizabad', 'Khanna Pul', 'Koral', 'Sohan', 'Zero Point'],
    focusCenter: { lat: 33.636, lng: 73.112 },
    focusZoom: 12,
  },
  {
    id: '9th-avenue',
    name: '9th Avenue',
    shortName: '9th Avenue',
    city: 'Islamabad',
    segmentLabel: 'IJP Road / Faqir Aipee Rd — F-8 / Margalla Link',
    originAddress: '9th Avenue and IJP Road, Islamabad, Pakistan',
    destinationAddress: '9th Avenue and Jinnah Avenue, Sector F-8, Islamabad, Pakistan',
    alternateRoute: 'Use 10th Avenue / Sector G-9-G-10 service roads or 7th Avenue',
    watchKeywords: ['9th Avenue', 'Agha Shahi Avenue', 'IJP Road', 'Peshawar Mor', 'G-9', 'F-8'],
    focusCenter: { lat: 33.681, lng: 73.046 },
    focusZoom: 13,
  },
  {
    id: 'murree-road',
    name: 'Murree Road (Rawalpindi)',
    shortName: 'Murree Rd (RWP)',
    city: 'Rawalpindi',
    segmentLabel: 'Committee Chowk — Chandni Chowk — Faizabad',
    originAddress: 'Committee Chowk, Murree Road, Rawalpindi, Pakistan',
    destinationAddress: 'Faizabad Interchange, Rawalpindi, Pakistan',
    alternateRoute: 'Use Rawal Road, Saidpur Road, or IJP Road to bypass Chandni Chowk / Shamsabad',
    watchKeywords: ['Murree Road', 'Committee Chowk', 'Chandni Chowk', 'Shamsabad', '6th Road', 'Liaquat Bagh', 'Faizabad'],
    focusCenter: { lat: 33.635, lng: 73.072 },
    focusZoom: 13,
  },
  {
    id: 'murree-road-islamabad',
    name: 'Murree Road (Faizabad – Rawal Dam)',
    shortName: 'Murree Rd (ISB)',
    city: 'Islamabad',
    segmentLabel: 'Faizabad Interchange — Rawal Chowk — Rawal Dam Chowk (before Club Rd)',
    originAddress: 'Faizabad Interchange, Islamabad, Pakistan',
    destinationAddress: 'Rawal Lake View Park, Murree Road, Islamabad, Pakistan',
    alternateRoute: 'Use Srinagar Highway -> 7th Avenue or Park Road / Garden Avenue bypass',
    watchKeywords: ['Murree Road', 'Faizabad', 'Rawal Chowk', 'Rawal Dam', 'Shakarparian', 'Sports Complex'],
    focusCenter: { lat: 33.676, lng: 73.099 },
    focusZoom: 13,
  },
  {
    id: 'club-road',
    name: 'Club Road',
    shortName: 'Club Road',
    city: 'Islamabad',
    segmentLabel: 'Rawal Dam Chowk — Kashmir Chowk — Serena',
    originAddress: 'Rawal Lake View Park, Murree Road, Islamabad, Pakistan',
    destinationAddress: 'Serena Hotel, Club Road, Islamabad, Pakistan',
    alternateRoute: 'Use Park Road -> Chak Shahzad link or 7th Avenue -> Margalla Road',
    watchKeywords: ['Club Road', 'Rawal Dam Chowk', 'Kashmir Chowk', 'Sports Complex', 'Aabpara'],
    focusCenter: { lat: 33.702, lng: 73.106 },
    focusZoom: 13,
  },
  {
    id: 'srinagar-highway',
    name: 'Srinagar Highway',
    shortName: 'Srinagar Hwy',
    city: 'Islamabad',
    segmentLabel: 'Serena / Kashmir Chowk — Zero Point — G-11 / M-1 Link',
    originAddress: 'Serena Chowk, Srinagar Highway, Islamabad, Pakistan',
    destinationAddress: 'Sector G-13, Srinagar Highway, Islamabad, Pakistan',
    alternateRoute: 'Use Margalla Road (north) or IJP Road / Service Road South (G-10/G-11)',
    watchKeywords: ['Srinagar Highway', 'Kashmir Highway', 'Zero Point', 'Serena', 'G-11', 'G-13', 'Peshawar Mor'],
    focusCenter: { lat: 33.686, lng: 73.041 },
    focusZoom: 12,
  },
  {
    id: 'jinnah-avenue',
    name: 'Jinnah Avenue',
    shortName: 'Jinnah Ave',
    city: 'Islamabad',
    segmentLabel: 'D-Chowk / Blue Area — Centaurus — F-10 Markaz',
    originAddress: 'D-Chowk, Jinnah Avenue, Islamabad, Pakistan',
    destinationAddress: 'F-10 Markaz, Jinnah Avenue, Islamabad, Pakistan',
    alternateRoute: 'Use Margalla Road (parallel north) or Nazim-ud-Din Road / Ibn-e-Sina Road',
    watchKeywords: ['Jinnah Avenue', 'Blue Area', 'D-Chowk', 'Centaurus', 'Red Zone', 'Express Chowk', 'F-7', 'F-10'],
    focusCenter: { lat: 33.711, lng: 73.058 },
    focusZoom: 13,
  },
];

export interface CheckpointStopSpec {
  label: string;
  address?: string;
  latLng?: { lat: number; lng: number };
  heading?: number;
}

export interface CheckpointLegSpec {
  id: string;
  corridorId: string;
  corridorName: string;
  segmentName: string;
  directionLabel: string;
  alternateRoute: string;
}

export interface CheckpointLoopDefinition {
  id: string;
  name: string;
  description: string;
  origin: CheckpointStopSpec;
  stops: CheckpointStopSpec[];
  destination: CheckpointStopSpec;
  legs: CheckpointLegSpec[];
}

export const CHECKPOINT_LOOPS: CheckpointLoopDefinition[] = [
  {
    id: 'loop-1-expressway-blue-area',
    name: 'Loop 1 · Gulberg (Telenor HQ) ↔ Expressway ↔ Club Rd ↔ Blue Area',
    description:
      'Breaks Gulberg Avenue, Islamabad Expressway (Gulberg ↔ Koral ↔ Khanna ↔ Faizabad), Murree Rd (ISB), Club Rd, and Blue Area / Jinnah Ave into exact bidirectional choke-point legs.',
    origin: {
      label: 'Telenor 345 HQ (Gulberg Greens)',
      address: '345 Telenor Campus, Gulberg Greens, Islamabad, Pakistan',
    },
    stops: [
      {
        label: 'Gulberg Interchange (Inbound)',
        latLng: { lat: 33.5983, lng: 73.1365 },
        heading: 322,
      },
      {
        label: 'Koral Chowk (Inbound)',
        latLng: { lat: 33.6086, lng: 73.1281 },
        heading: 330,
      },
      {
        label: 'Khanna Pul (Inbound)',
        latLng: { lat: 33.6363, lng: 73.1077 },
        heading: 322,
      },
      {
        label: 'Faizabad (Murree Rd Northbound)',
        latLng: { lat: 33.6660, lng: 73.0878 },
        heading: 42,
      },
      {
        label: 'Rawal Dam Chowk (Northbound)',
        latLng: { lat: 33.6982, lng: 73.1104 },
        heading: 350,
      },
      {
        label: 'Serena Chowk (Club Rd Inbound)',
        latLng: { lat: 33.7128, lng: 73.1000 },
        heading: 295,
      },
      {
        label: 'D-Chowk / Blue Area East (Jinnah Ave)',
        latLng: { lat: 33.7219, lng: 73.0813 },
        heading: 242,
      },
      {
        label: 'The Centaurus (Jinnah Ave / F-8)',
        latLng: { lat: 33.7085, lng: 73.0539 },
        heading: 62,
      },
      {
        label: 'Serena Chowk (Club Rd Return)',
        latLng: { lat: 33.7139, lng: 73.1029 },
        heading: 155,
      },
      {
        label: 'Rawal Dam Chowk (Southbound)',
        latLng: { lat: 33.6853, lng: 73.1067 },
        heading: 225,
      },
      {
        label: 'Faizabad (Expressway Outbound)',
        latLng: { lat: 33.6580, lng: 73.0928 },
        heading: 145,
      },
      {
        label: 'Khanna Pul (Outbound)',
        latLng: { lat: 33.6290, lng: 73.1138 },
        heading: 142,
      },
      {
        label: 'Koral Chowk (Outbound)',
        latLng: { lat: 33.6075, lng: 73.1299 },
        heading: 145,
      },
      {
        label: 'Gulberg Interchange (Outbound)',
        latLng: { lat: 33.5996, lng: 73.1358 },
        heading: 145,
      },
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
        directionLabel: 'Telenor HQ -> Expressway',
        alternateRoute: 'Use Koral Service Road or PWD / Naval Anchorage link roads',
      },
      {
        id: 'loop1-hwy-gulberg-koral',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Gulberg Interchange -> Koral Chowk',
        directionLabel: 'Gulberg -> Koral (Inbound)',
        alternateRoute: 'Use Koral Service Road or Lehtrar Rd via Tramri',
      },
      {
        id: 'loop1-hwy-koral-khanna',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Koral Chowk -> Khanna Pul',
        directionLabel: 'Koral -> Khanna Pul (Inbound)',
        alternateRoute: 'Use Lehtrar Road -> Park Road -> Rawal Chowk bypass',
      },
      {
        id: 'loop1-hwy-khanna-faizabad',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Khanna Pul -> Faizabad Interchange',
        directionLabel: 'Khanna Pul -> Faizabad (Inbound)',
        alternateRoute: 'Use Park Road -> Rawal Dam or IJP Road -> 9th Avenue',
      },
      {
        id: 'loop1-murree-isb-in',
        corridorId: 'murree-road-islamabad',
        corridorName: 'Murree Road (Faizabad – Rawal Dam)',
        segmentName: 'Faizabad -> Rawal Dam Chowk',
        directionLabel: 'Faizabad -> Rawal Dam',
        alternateRoute: 'Use Srinagar Highway -> 7th Avenue bypass',
      },
      {
        id: 'loop1-club-in',
        corridorId: 'club-road',
        corridorName: 'Club Road',
        segmentName: 'Rawal Dam Chowk -> Serena Hotel',
        directionLabel: 'Rawal Dam -> Serena',
        alternateRoute: 'Use 7th Avenue -> Margalla Road or Srinagar Highway',
      },
      {
        id: 'loop1-serena-dchowk',
        corridorId: 'jinnah-avenue',
        corridorName: 'Jinnah Avenue',
        segmentName: 'Serena Hotel -> D-Chowk / Blue Area',
        directionLabel: 'Serena -> D-Chowk',
        alternateRoute: 'Use Margalla Road or Khayaban-e-Suharwardy',
      },
      {
        id: 'loop1-jinnah-west',
        corridorId: 'jinnah-avenue',
        corridorName: 'Jinnah Avenue',
        segmentName: 'D-Chowk / Blue Area -> Centaurus / F-8',
        directionLabel: 'Blue Area -> Centaurus (Westbound)',
        alternateRoute: 'Use Margalla Road (parallel north) or Nazim-ud-Din Road',
      },
      {
        id: 'loop1-jinnah-east',
        corridorId: 'jinnah-avenue',
        corridorName: 'Jinnah Avenue',
        segmentName: 'Centaurus / Blue Area -> D-Chowk -> Serena Hotel',
        directionLabel: 'Centaurus -> Serena (Eastbound)',
        alternateRoute: 'Use Margalla Road or Srinagar Highway via Zero Point',
      },
      {
        id: 'loop1-club-out',
        corridorId: 'club-road',
        corridorName: 'Club Road',
        segmentName: 'Serena Hotel -> Rawal Dam Chowk',
        directionLabel: 'Serena -> Rawal Dam',
        alternateRoute: 'Use Srinagar Highway -> Zero Point -> Faizabad',
      },
      {
        id: 'loop1-murree-isb-out',
        corridorId: 'murree-road-islamabad',
        corridorName: 'Murree Road (Faizabad – Rawal Dam)',
        segmentName: 'Rawal Dam Chowk -> Faizabad',
        directionLabel: 'Rawal Dam -> Faizabad',
        alternateRoute: 'Use Park Road -> Khanna Pul or Srinagar Hwy -> Zero Point',
      },
      {
        id: 'loop1-hwy-faizabad-khanna',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Faizabad Interchange -> Khanna Pul',
        directionLabel: 'Faizabad -> Khanna Pul (Outbound)',
        alternateRoute: 'Use Park Road -> Lehtrar Road or IJP -> Old Airport Rd',
      },
      {
        id: 'loop1-hwy-khanna-koral',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Khanna Pul -> Koral Chowk',
        directionLabel: 'Khanna Pul -> Koral (Outbound)',
        alternateRoute: 'Use Airport Link / Chaklala Scheme III service roads',
      },
      {
        id: 'loop1-hwy-koral-gulberg',
        corridorId: 'islamabad-highway',
        corridorName: 'Islamabad Highway',
        segmentName: 'Koral Chowk -> Gulberg Interchange',
        directionLabel: 'Koral -> Gulberg (Outbound)',
        alternateRoute: 'Use Koral Service Road or PWD link road',
      },
      {
        id: 'loop1-gulberg-ave-out',
        corridorId: 'gulberg-avenue',
        corridorName: 'Gulberg Avenue',
        segmentName: 'Gulberg Interchange -> Telenor HQ (Gulberg Greens)',
        directionLabel: 'Expressway -> Telenor HQ',
        alternateRoute: 'Use Koral Service Road / Gulberg back entrance',
      },
    ],
  },
  {
    id: 'loop-2-rwp-srinagar-9th',
    name: 'Loop 2 · Old Airport Rd ↔ Rawal Rd ↔ Murree Rd (RWP) ↔ 9th Ave ↔ Srinagar Hwy',
    description:
      'Covers Old Airport Rd, Rawal Rd, Murree Rd (Rawalpindi), 9th Avenue, and Srinagar Highway in both directions.',
    origin: {
      label: 'Chaklala Scheme 3 (Old Airport Rd)',
      address: 'Chaklala Scheme 3, Old Airport Road, Rawalpindi, Pakistan',
    },
    stops: [
      {
        label: 'Koral Chowk (Old Airport Rd East)',
        latLng: { lat: 33.6085, lng: 73.1180 },
        heading: 75,
      },
      {
        label: 'Rawal Road Turn (Amma Chowk)',
        latLng: { lat: 33.5991, lng: 73.0816 },
        heading: 340,
      },
      {
        label: 'Chandni Chowk (Murree Rd)',
        latLng: { lat: 33.6281, lng: 73.0707 },
        heading: 200,
      },
      {
        label: 'Committee Chowk (Murree Rd)',
        latLng: { lat: 33.6132, lng: 73.0650 },
        heading: 20,
      },
      {
        label: 'Faizabad (Murree Rd Northbound)',
        latLng: { lat: 33.6585, lng: 73.0821 },
        heading: 30,
      },
      {
        label: '9th Avenue & IJP Road (Northbound)',
        latLng: { lat: 33.6660, lng: 73.0585 },
        heading: 325,
      },
      {
        label: '9th Avenue & Jinnah Ave (F-8)',
        latLng: { lat: 33.6905, lng: 73.0430 },
        heading: 325,
      },
      {
        label: 'Sector G-13 (Srinagar Hwy West)',
        latLng: { lat: 33.6455, lng: 72.9725 },
        heading: 60,
      },
      {
        label: 'Zero Point / Peshawar Mor (Eastbound)',
        latLng: { lat: 33.6816, lng: 73.0500 },
        heading: 145,
      },
      {
        label: '9th Avenue & IJP Road (Southbound)',
        latLng: { lat: 33.6650, lng: 73.0615 },
        heading: 120,
      },
      {
        label: 'Chandni Chowk (Southbound)',
        latLng: { lat: 33.6279, lng: 73.0703 },
        heading: 200,
      },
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
        directionLabel: 'Chaklala -> Koral (Eastbound)',
        alternateRoute: 'Use Airport Link Road or Gulzar-e-Quaid service lane',
      },
      {
        id: 'loop2-old-airport-west',
        corridorId: 'old-airport-road',
        corridorName: 'Old Airport Road',
        segmentName: 'Koral Chowk -> Rawal Road Turn / Chaklala',
        directionLabel: 'Koral -> Chaklala (Westbound)',
        alternateRoute: 'Use Islamabad Expressway -> Faizabad -> Murree Rd',
      },
      {
        id: 'loop2-rawal-north',
        corridorId: 'rawal-road',
        corridorName: 'Rawal Road',
        segmentName: 'Old Airport Rd Turn -> Chandni Chowk',
        directionLabel: 'Old Airport -> Chandni Chowk (Northbound)',
        alternateRoute: 'Use Murree Road via Marrir Chowk / Committee Chowk',
      },
      {
        id: 'loop2-murree-rwp-south',
        corridorId: 'murree-road',
        corridorName: 'Murree Road (Rawalpindi)',
        segmentName: 'Chandni Chowk -> Committee Chowk',
        directionLabel: 'Chandni Chowk -> Committee Chowk (Southbound)',
        alternateRoute: 'Use Rawal Road or Tipu Road -> Liaquat Bagh',
      },
      {
        id: 'loop2-murree-rwp-north',
        corridorId: 'murree-road',
        corridorName: 'Murree Road (Rawalpindi)',
        segmentName: 'Committee Chowk -> Chandni Chowk -> Faizabad',
        directionLabel: 'Committee Chowk -> Faizabad (Northbound)',
        alternateRoute: 'Use Rawal Road, Saidpur Road, or IJP Road bypass',
      },
      {
        id: 'loop2-ijp-approach',
        corridorId: '9th-avenue',
        corridorName: '9th Avenue',
        segmentName: 'Faizabad -> IJP Road -> 9th Avenue',
        directionLabel: 'Faizabad -> 9th Ave / IJP',
        alternateRoute: 'Use Srinagar Highway -> Zero Point -> 9th Avenue',
      },
      {
        id: 'loop2-9th-north',
        corridorId: '9th-avenue',
        corridorName: '9th Avenue',
        segmentName: '9th Ave & IJP Rd -> Sector F-8 / Jinnah Ave',
        directionLabel: 'IJP -> F-8 (Northbound)',
        alternateRoute: 'Use 10th Avenue (G-9/G-10) or 7th Avenue',
      },
      {
        id: 'loop2-srinagar-west',
        corridorId: 'srinagar-highway',
        corridorName: 'Srinagar Highway',
        segmentName: 'F-8 / Peshawar Mor -> Sector G-13 / Motorway',
        directionLabel: 'F-8 -> G-13 (Westbound)',
        alternateRoute: 'Use Margalla Road (north) or Sector G-10/G-11 Service Rd',
      },
      {
        id: 'loop2-srinagar-east',
        corridorId: 'srinagar-highway',
        corridorName: 'Srinagar Highway',
        segmentName: 'Sector G-13 -> Peshawar Mor / Zero Point',
        directionLabel: 'G-13 -> Zero Point (Eastbound)',
        alternateRoute: 'Use Margalla Road or IJP Road',
      },
      {
        id: 'loop2-9th-south',
        corridorId: '9th-avenue',
        corridorName: '9th Avenue',
        segmentName: 'Peshawar Mor / 9th Ave -> IJP Road',
        directionLabel: 'F-8/G-9 -> IJP (Southbound)',
        alternateRoute: 'Use 10th Avenue or Srinagar Highway -> Faizabad',
      },
      {
        id: 'loop2-murree-rwp-faizabad-chandni',
        corridorId: 'murree-road',
        corridorName: 'Murree Road (Rawalpindi)',
        segmentName: 'IJP / Faizabad -> Chandni Chowk',
        directionLabel: 'Faizabad -> Chandni Chowk (Southbound)',
        alternateRoute: 'Use Islamabad Expressway -> Koral -> Old Airport Rd',
      },
      {
        id: 'loop2-rawal-south',
        corridorId: 'rawal-road',
        corridorName: 'Rawal Road',
        segmentName: 'Chandni Chowk -> Old Airport Rd Turn',
        directionLabel: 'Chandni Chowk -> Old Airport (Southbound)',
        alternateRoute: 'Use Murree Road -> Marrir Chowk -> Tipu Road',
      },
    ],
  },
];

