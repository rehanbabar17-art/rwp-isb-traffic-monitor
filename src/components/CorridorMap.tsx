import { useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Layers, LocateFixed, Navigation } from 'lucide-react';
import {
  FOCUS_CORRIDORS,
  TWIN_CITIES_CENTER,
  type CorridorDefinition,
  type CorridorTelemetry,
  type IntelAlert,
  type TrafficSeverity,
} from '../shared/corridors';

interface CorridorMapProps {
  selectedCorridorId: string | null;
  onSelectCorridor: (corridorId: string) => void;
  telemetryById: Record<string, CorridorTelemetry>;
  intelAlerts: IntelAlert[];
  onProbeCorridor: (corridorId: string) => void;
  onComposeAlert: (corridor: CorridorDefinition) => void;
  probingId: string | null;
}

const SEVERITY_COLORS: Record<TrafficSeverity, string> = {
  clear: '#16A34A',
  moderate: '#D97706',
  heavy: '#EA580C',
  blocked: '#DC2626',
  unknown: '#334155',
};

const SEVERITY_LABELS: Record<TrafficSeverity, string> = {
  clear: 'Clear flow',
  moderate: 'Moderate delay',
  heavy: 'Slow / Heavy traffic',
  blocked: 'Blocked / Severe',
  unknown: 'Live traffic layer',
};

function TrafficLayerOverlay({ enabled }: { enabled: boolean }) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');

  useEffect(() => {
    if (!map || !mapsLib) return;
    const trafficLayer = new mapsLib.TrafficLayer();
    if (enabled) {
      trafficLayer.setMap(map);
    }
    return () => {
      trafficLayer.setMap(null);
    };
  }, [map, mapsLib, enabled]);

  return null;
}

function CorridorPolylines({
  telemetryById,
  selectedCorridorId,
  onSelectCorridor,
}: {
  telemetryById: Record<string, CorridorTelemetry>;
  selectedCorridorId: string | null;
  onSelectCorridor: (id: string) => void;
}) {
  const map = useMap();
  const geometryLib = useMapsLibrary('geometry');
  const mapsLib = useMapsLibrary('maps');

  useEffect(() => {
    if (!map || !geometryLib || !mapsLib) return;

    const polylines: Array<InstanceType<typeof mapsLib.Polyline>> = [];

    for (const corridor of FOCUS_CORRIDORS) {
      const telemetry = telemetryById[corridor.id];
      if (!telemetry?.encodedPolyline) continue;

      const path = geometryLib.encoding.decodePath(telemetry.encodedPolyline);
      const isSelected = corridor.id === selectedCorridorId;
      const strokeColor = SEVERITY_COLORS[telemetry.status] || '#334155';

      const polyline = new mapsLib.Polyline({
        path,
        geodesic: true,
        strokeColor,
        strokeOpacity: isSelected ? 0.95 : 0.72,
        strokeWeight: isSelected ? 7 : 5,
        zIndex: isSelected ? 20 : 10,
        map,
      });

      polyline.addListener('click', () => {
        onSelectCorridor(corridor.id);
      });

      polylines.push(polyline);
    }

    return () => {
      for (const poly of polylines) {
        poly.setMap(null);
      }
    };
  }, [map, geometryLib, mapsLib, telemetryById, selectedCorridorId, onSelectCorridor]);

  return null;
}

function CameraController({
  selectedCorridorId,
  telemetryById,
  resetNonce,
}: {
  selectedCorridorId: string | null;
  telemetryById: Record<string, CorridorTelemetry>;
  resetNonce: number;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    if (!selectedCorridorId) {
      map.panTo(TWIN_CITIES_CENTER);
      map.setZoom(12);
      return;
    }
    const corridor = FOCUS_CORRIDORS.find((c) => c.id === selectedCorridorId);
    if (!corridor) return;

    const telemetry = telemetryById[corridor.id];
    if (telemetry?.startLocation && telemetry?.endLocation) {
      const midLat = (telemetry.startLocation.lat + telemetry.endLocation.lat) / 2;
      const midLng = (telemetry.startLocation.lng + telemetry.endLocation.lng) / 2;
      map.panTo({ lat: midLat, lng: midLng });
      map.setZoom(13);
    } else {
      map.panTo(corridor.focusCenter);
      map.setZoom(corridor.focusZoom);
    }
  }, [map, selectedCorridorId, telemetryById, resetNonce]);

  return null;
}

export function CorridorMap({
  selectedCorridorId,
  onSelectCorridor,
  telemetryById,
  intelAlerts,
  onProbeCorridor,
  onComposeAlert,
  probingId,
}: CorridorMapProps) {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [showTrafficLayer, setShowTrafficLayer] = useState(true);
  const [infoCorridorId, setInfoCorridorId] = useState<string | null>(null);
  const [resetNonce, setResetNonce] = useState(0);

  const alertsByCorridor = useMemo(() => {
    const grouped: Record<string, IntelAlert[]> = {};
    for (const alert of intelAlerts) {
      if (!alert.corridorId) continue;
      if (!grouped[alert.corridorId]) grouped[alert.corridorId] = [];
      grouped[alert.corridorId].push(alert);
    }
    return grouped;
  }, [intelAlerts]);

  const activeInfoCorridor = useMemo(
    () => FOCUS_CORRIDORS.find((c) => c.id === infoCorridorId) ?? null,
    [infoCorridorId]
  );

  if (!apiKey) {
    return (
      <div className="flex h-[560px] w-full flex-col items-center justify-center border border-slate-200 bg-white p-8 text-center">
        <Navigation className="mb-3 h-7 w-7 text-slate-400" />
        <h3 className="text-base font-semibold text-slate-900">
          Google Maps API key required
        </h3>
        <p className="mt-1.5 max-w-md text-sm text-slate-600">
          Enable Google Maps Platform or configure VITE_GOOGLE_MAPS_API_KEY in environment secrets
          to display live Rawalpindi and Islamabad road traffic.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span className="font-semibold text-slate-900">Rawalpindi – Islamabad Live Traffic Map</span>
          <span aria-hidden="true">·</span>
          <span>8 Priority Corridors</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTrafficLayer((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showTrafficLayer
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {showTrafficLayer ? 'Live Traffic Layer: On' : 'Live Traffic Layer: Off'}
          </button>

          <button
            type="button"
            onClick={() => {
              setInfoCorridorId(null);
              setResetNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            Recenter Twin Cities
          </button>
        </div>
      </div>

      <div className="relative h-[540px] w-full lg:h-[600px]">
        <APIProvider apiKey={apiKey} language="en" region="PK" libraries={['maps', 'marker', 'geometry']}>
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={TWIN_CITIES_CENTER}
            defaultZoom={12}
            gestureHandling="greedy"
            disableDefaultUI={false}
            streetViewControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <TrafficLayerOverlay enabled={showTrafficLayer} />
            <CorridorPolylines
              telemetryById={telemetryById}
              selectedCorridorId={selectedCorridorId}
              onSelectCorridor={(id) => {
                onSelectCorridor(id);
                setInfoCorridorId(id);
              }}
            />
            <CameraController
              selectedCorridorId={selectedCorridorId}
              telemetryById={telemetryById}
              resetNonce={resetNonce}
            />

            {FOCUS_CORRIDORS.map((corridor, idx) => {
              const telemetry = telemetryById[corridor.id];
              const corridorAlerts = alertsByCorridor[corridor.id] ?? [];
              const hasCriticalAlert = corridorAlerts.some(
                (a) =>
                  a.category === 'vip_movement' ||
                  a.category === 'road_block' ||
                  a.severity === 'critical'
              );
              const severity: TrafficSeverity = hasCriticalAlert
                ? 'blocked'
                : telemetry?.status ?? 'unknown';
              const isSelected = corridor.id === selectedCorridorId;
              const position = telemetry?.startLocation
                ? {
                    lat:
                      (telemetry.startLocation.lat +
                        (telemetry.endLocation?.lat ?? telemetry.startLocation.lat)) /
                      2,
                    lng:
                      (telemetry.startLocation.lng +
                        (telemetry.endLocation?.lng ?? telemetry.startLocation.lng)) /
                      2,
                  }
                : corridor.focusCenter;

              return (
                <AdvancedMarker
                  key={corridor.id}
                  position={position}
                  title={corridor.name}
                  zIndex={isSelected ? 30 : hasCriticalAlert ? 25 : 10}
                  onClick={() => {
                    onSelectCorridor(corridor.id);
                    setInfoCorridorId(corridor.id);
                  }}
                >
                  <Pin
                    background={SEVERITY_COLORS[severity]}
                    borderColor={isSelected ? '#0F172A' : '#FFFFFF'}
                    glyphColor="#FFFFFF"
                    glyph={String(idx + 1)}
                    scale={isSelected ? 1.15 : 0.95}
                  />
                </AdvancedMarker>
              );
            })}

            {activeInfoCorridor && (
              <InfoWindow
                position={
                  telemetryById[activeInfoCorridor.id]?.startLocation
                    ? {
                        lat:
                          (telemetryById[activeInfoCorridor.id].startLocation!.lat +
                            (telemetryById[activeInfoCorridor.id].endLocation?.lat ??
                              telemetryById[activeInfoCorridor.id].startLocation!.lat)) /
                          2,
                        lng:
                          (telemetryById[activeInfoCorridor.id].startLocation!.lng +
                            (telemetryById[activeInfoCorridor.id].endLocation?.lng ??
                              telemetryById[activeInfoCorridor.id].startLocation!.lng)) /
                          2,
                      }
                    : activeInfoCorridor.focusCenter
                }
                onCloseClick={() => setInfoCorridorId(null)}
              >
                <div className="min-w-[230px] max-w-[280px] p-1 text-slate-900">
                  <div className="text-sm font-semibold text-slate-950">
                    {activeInfoCorridor.name}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600">
                    {activeInfoCorridor.segmentLabel}
                  </div>

                  {(() => {
                    const t = telemetryById[activeInfoCorridor.id];
                    const alerts = alertsByCorridor[activeInfoCorridor.id] ?? [];
                    return (
                      <div className="mt-2.5 space-y-2 border-t border-slate-200 pt-2 text-xs">
                        {t && t.liveDurationSeconds !== null ? (
                          <div className="flex items-center justify-between font-mono tabular-nums">
                            <span className="text-slate-600">
                              {SEVERITY_LABELS[t.status]}
                            </span>
                            <span className="font-semibold text-slate-900">
                              {Math.round(t.liveDurationSeconds / 60)}m live
                              {t.delayPercent !== null && t.delayPercent > 0
                                ? ` (+${t.delayPercent}%)`
                                : ''}
                            </span>
                          </div>
                        ) : (
                          <div className="text-slate-500">
                            Probe corridor for exact Routes API travel delay.
                          </div>
                        )}

                        {alerts.length > 0 && (
                          <div className="border-t border-slate-100 pt-1.5 text-red-700">
                            {alerts[0].headline}
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onProbeCorridor(activeInfoCorridor.id)}
                            disabled={probingId === activeInfoCorridor.id}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {probingId === activeInfoCorridor.id ? 'Probing...' : 'Probe Route'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onComposeAlert(activeInfoCorridor)}
                            className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            Alert via ntfy
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </InfoWindow>
            )}
          </GoogleMap>
        </APIProvider>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-medium text-slate-700">Route Status Legend:</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-4 rounded-xs bg-emerald-600" aria-hidden="true" />
            Clear (&lt;15% delay)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-4 rounded-xs bg-amber-600" aria-hidden="true" />
            Moderate (15–39%)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-4 rounded-xs bg-orange-600" aria-hidden="true" />
            Heavy (40–84%)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-4 rounded-xs bg-red-600" aria-hidden="true" />
            Blocked / VIP Alert
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          Google Maps TrafficLayer + Routes API v2
        </span>
      </div>
    </div>
  );
}
