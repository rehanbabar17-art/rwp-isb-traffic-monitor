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
