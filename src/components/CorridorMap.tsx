import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Check,
  Copy,
  Crosshair,
  Layers,
  Loader2,
  LocateFixed,
  Navigation,
  X,
} from 'lucide-react';
import {
  FOCUS_CORRIDORS,
  TWIN_CITIES_CENTER,
  getEffectiveCorridorSeverity,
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

interface UserGpsLocation {
  lat: number;
  lng: number;
  accuracy: number;
  updatedAt: number;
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

function formatTimePkt(timestampMs: number): string {
  try {
    return new Intl.DateTimeFormat('en-PK', {
      timeZone: 'Asia/Karachi',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toLocaleTimeString();
  }
}

function detectInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function formatGeolocationError(
  err: GeolocationPositionError,
  inIframe: boolean
): { message: string; isIframePolicyBlock: boolean } {
  const raw = (err.message || '').toLowerCase();
  const isPolicyBlock =
    raw.includes('permissions policy') ||
    raw.includes('feature policy') ||
    (inIframe && err.code === err.PERMISSION_DENIED);

  if (isPolicyBlock) {
    return {
      message:
        'Live GPS is blocked inside this embedded preview/share frame. Open the direct app URL in Google Chrome or Safari (or your installed app) to enable Find My Location.',
      isIframePolicyBlock: true,
    };
  }

  switch (err.code) {
    case err.PERMISSION_DENIED:
      return {
        message:
          'Location permission denied. Allow location access in your browser site settings to show your position on the map.',
        isIframePolicyBlock: false,
      };
    case err.POSITION_UNAVAILABLE:
      return {
        message:
          'GPS position unavailable right now. Check that device location services are turned on.',
        isIframePolicyBlock: false,
      };
    case err.TIMEOUT:
      return {
        message:
          'Timed out while acquiring an accurate GPS fix. Try again near a window or with mobile GPS enabled.',
        isIframePolicyBlock: false,
      };
    default:
      return {
        message: err.message || 'Unable to retrieve your current location.',
        isIframePolicyBlock: false,
      };
  }
}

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

function AccuracyCircleOverlay({ location }: { location: UserGpsLocation | null }) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const circleRef = useRef<InstanceType<NonNullable<typeof mapsLib>['Circle']> | null>(null);

  useEffect(() => {
    if (!map || !mapsLib || !location) {
      if (circleRef.current) {
        circleRef.current.setMap(null);
      }
      return;
    }

    if (!circleRef.current) {
      circleRef.current = new mapsLib.Circle({
        clickable: false,
        strokeColor: '#2563EB',
        strokeOpacity: 0.45,
        strokeWeight: 1.5,
        fillColor: '#3B82F6',
        fillOpacity: 0.12,
        zIndex: 5,
      });
    }

    circleRef.current.setCenter({ lat: location.lat, lng: location.lng });
    circleRef.current.setRadius(Math.max(location.accuracy, 8));
    circleRef.current.setMap(map);
  }, [map, mapsLib, location]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  return null;
}

function UserLocationMarker({
  location,
  infoOpen,
  onOpenInfo,
  onCloseInfo,
  onCenterHere,
  onStopTracking,
}: {
  location: UserGpsLocation;
  infoOpen: boolean;
  onOpenInfo: () => void;
  onCloseInfo: () => void;
  onCenterHere: () => void;
  onStopTracking: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: location.lat, lng: location.lng }}
        anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
        title={`Your current location (±${Math.round(location.accuracy)}m)`}
        zIndex={50}
        onClick={onOpenInfo}
      >
        <div className="relative flex h-8 w-8 items-center justify-center">
          <span
            className="absolute h-8 w-8 rounded-full bg-blue-500/25"
            aria-hidden="true"
          />
          <span
            className="relative h-4 w-4 rounded-full border-[2.5px] border-white bg-blue-600 shadow-md ring-1 ring-blue-700/30"
            aria-label="Your current GPS position"
          />
        </div>
      </AdvancedMarker>

      {infoOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={onCloseInfo}>
          <div className="min-w-[210px] p-1 text-slate-900">
            <div className="text-sm font-semibold text-slate-950">Your Current Location</div>
            <div className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums">
              {location.lat.toFixed(6)}, {location.lng.toFixed(6)}
            </div>
            <div className="mt-1 flex items-center justify-between text-xs text-slate-600">
              <span>GPS accuracy: ±{Math.round(location.accuracy)} m</span>
              <span className="font-mono text-[11px] text-slate-500">
                {formatTimePkt(location.updatedAt)}
              </span>
            </div>
            <div className="mt-2.5 flex items-center gap-2 border-t border-slate-200 pt-2">
              <button
                type="button"
                onClick={onCenterHere}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                Zoom Here
              </button>
              <button
                type="button"
                onClick={onStopTracking}
                className="rounded border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200"
              >
                Stop GPS
              </button>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function CameraController({
  selectedCorridorId,
  telemetryById,
  resetNonce,
  userLocation,
  userPanNonce,
}: {
  selectedCorridorId: string | null;
  telemetryById: Record<string, CorridorTelemetry>;
  resetNonce: number;
  userLocation: UserGpsLocation | null;
  userPanNonce: number;
}) {
  const map = useMap();
  const lastHandledRef = useRef<{
    selectedCorridorId: string | null;
    resetNonce: number;
    userPanNonce: number;
  }>({
    selectedCorridorId: null,
    resetNonce: 0,
    userPanNonce: 0,
  });

  useEffect(() => {
    if (!map) return;

    const prev = lastHandledRef.current;

    if (userPanNonce !== prev.userPanNonce && userLocation) {
      lastHandledRef.current = { selectedCorridorId, resetNonce, userPanNonce };
      map.panTo({ lat: userLocation.lat, lng: userLocation.lng });
      map.setZoom(15);
      return;
    }

    if (resetNonce !== prev.resetNonce) {
      lastHandledRef.current = { selectedCorridorId, resetNonce, userPanNonce };
      map.panTo(TWIN_CITIES_CENTER);
      map.setZoom(12);
      return;
    }

    if (selectedCorridorId !== prev.selectedCorridorId) {
      lastHandledRef.current = { selectedCorridorId, resetNonce, userPanNonce };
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
    }
  }, [map, selectedCorridorId, telemetryById, resetNonce, userLocation, userPanNonce]);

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

  const [isTrackingGps, setIsTrackingGps] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [userLocation, setUserLocation] = useState<UserGpsLocation | null>(null);
  const [userInfoOpen, setUserInfoOpen] = useState(false);
  const [userPanNonce, setUserPanNonce] = useState(0);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [iframePolicyBlocked, setIframePolicyBlocked] = useState(false);
  const [copiedDirectUrl, setCopiedDirectUrl] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const trackStartTimeRef = useRef<number>(0);
  const bestAccuracyRef = useRef<number>(Infinity);
  const hasCenteredInitialFixRef = useRef<boolean>(false);

  const stopGpsTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTrackingGps(false);
    setIsLocating(false);
    setUserLocation(null);
    setUserInfoOpen(false);
    bestAccuracyRef.current = Infinity;
    hasCenteredInitialFixRef.current = false;
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const handleCopyDirectUrl = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedDirectUrl(true);
      setTimeout(() => setCopiedDirectUrl(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  }, []);

  const handleMyLocation = useCallback(() => {
    setLocationError(null);
    setIframePolicyBlocked(false);
    setInfoCorridorId(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Geolocation is not supported by this browser.');
      return;
    }

    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setLocationError('Live GPS location requires a secure HTTPS connection.');
      return;
    }

    if (isTrackingGps && userLocation) {
      setUserPanNonce((n) => n + 1);
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    setIsTrackingGps(true);
    setIsLocating(true);
    trackStartTimeRef.current = Date.now();
    bestAccuracyRef.current = Infinity;
    hasCenteredInitialFixRef.current = false;

    const inIframe = detectInIframe();

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        const now = Date.now();
        const isFirstFix = !hasCenteredInitialFixRef.current;
        const improvedSignificantly =
          now - trackStartTimeRef.current < 8000 &&
          accuracy < bestAccuracyRef.current * 0.55;

        // Avoid snapping backwards to a much noisier cell/IP fix right after locking GPS
        if (
          !isFirstFix &&
          accuracy > bestAccuracyRef.current * 2.5 &&
          accuracy > 150 &&
          now - trackStartTimeRef.current < 15000
        ) {
          setIsLocating(false);
          return;
        }

        if (accuracy < bestAccuracyRef.current) {
          bestAccuracyRef.current = accuracy;
        }

        setUserLocation({
          lat: latitude,
          lng: longitude,
          accuracy,
          updatedAt: position.timestamp || now,
        });
        setIsLocating(false);
        setLocationError(null);
        setIframePolicyBlocked(false);

        if (isFirstFix || improvedSignificantly) {
          hasCenteredInitialFixRef.current = true;
          setUserPanNonce((n) => n + 1);
        }
      },
      (err) => {
        setIsLocating(false);
        const formatted = formatGeolocationError(err, inIframe);
        setLocationError(formatted.message);
        setIframePolicyBlocked(formatted.isIframePolicyBlock);
        if (err.code === err.PERMISSION_DENIED) {
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
          setIsTrackingGps(false);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, [isTrackingGps, userLocation]);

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
          <span>{FOCUS_CORRIDORS.length} Priority Corridors</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center">
            <button
              type="button"
              onClick={handleMyLocation}
              className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                userLocation
                  ? 'rounded-l-md border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                  : isTrackingGps
                    ? 'rounded-l-md border-blue-300 bg-blue-50 text-blue-800'
                    : 'rounded-md border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              title={userLocation ? 'Center map on your current GPS position' : 'Show your accurate GPS location on the map'}
            >
              {isLocating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Crosshair className="h-3.5 w-3.5" />
              )}
              {isLocating && !userLocation
                ? 'Locating GPS...'
                : userLocation
                  ? `Find My Location (±${Math.round(userLocation.accuracy)}m)`
                  : 'Find My Location'}
            </button>

            {isTrackingGps && (
              <button
                type="button"
                onClick={stopGpsTracking}
                className={`inline-flex items-center justify-center rounded-r-md border border-l-0 px-2 py-1.5 text-xs transition-colors ${
                  userLocation
                    ? 'border-blue-600 bg-blue-700 text-white hover:bg-blue-800'
                    : 'border-blue-300 bg-blue-100 text-blue-800 hover:bg-blue-200'
                }`}
                title="Stop live GPS location tracking"
                aria-label="Stop live GPS location tracking"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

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
              setUserInfoOpen(false);
              setResetNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            Recenter Twin Cities
          </button>
        </div>
      </div>

      {locationError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900"
        >
          <span className="flex-1">{locationError}</span>
          <div className="flex items-center gap-3 shrink-0">
            {iframePolicyBlocked && (
              <button
                type="button"
                onClick={handleCopyDirectUrl}
                className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-950 hover:bg-amber-100"
              >
                {copiedDirectUrl ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-700" />
                    Copied Direct URL
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy Direct App Link
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setLocationError(null);
                setIframePolicyBlocked(false);
              }}
              className="font-medium text-amber-900 underline hover:text-amber-700"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="relative h-[540px] w-full lg:h-[600px]">
        <APIProvider apiKey={apiKey} language="en" region="PK" libraries={['maps', 'marker']}>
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
            <AccuracyCircleOverlay location={userLocation} />
            <CameraController
              selectedCorridorId={selectedCorridorId}
              telemetryById={telemetryById}
              resetNonce={resetNonce}
              userLocation={userLocation}
              userPanNonce={userPanNonce}
            />

            {userLocation && (
              <UserLocationMarker
                location={userLocation}
                infoOpen={userInfoOpen}
                onOpenInfo={() => {
                  setInfoCorridorId(null);
                  setUserInfoOpen(true);
                }}
                onCloseInfo={() => setUserInfoOpen(false)}
                onCenterHere={() => setUserPanNonce((n) => n + 1)}
                onStopTracking={stopGpsTracking}
              />
            )}

            {FOCUS_CORRIDORS.map((corridor, idx) => {
              const telemetry = telemetryById[corridor.id];
              const corridorAlerts = alertsByCorridor[corridor.id] ?? [];
              const { status: severity, hasCriticalAlert } = getEffectiveCorridorSeverity(
                telemetry,
                corridorAlerts
              );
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
                    setUserInfoOpen(false);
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
                    const effective = getEffectiveCorridorSeverity(t, alerts);
                    return (
                      <div className="mt-2.5 space-y-2 border-t border-slate-200 pt-2 text-xs">
                        {t && t.liveDurationSeconds !== null ? (
                          <div className="flex items-center justify-between font-mono tabular-nums">
                            <span className="text-slate-600">
                              {SEVERITY_LABELS[effective.status]}
                            </span>
                            <span className="font-semibold text-slate-900">
                              {Math.round(t.liveDurationSeconds / 60)}m live
                              {t.delayPercent !== null && t.delayPercent > 0
                                ? ` (+${t.delayPercent}%)`
                                : ''}
                            </span>
                          </div>
                        ) : effective.hasCriticalAlert ? (
                          <div className="font-medium text-red-700">
                            Blocked / VIP Advisory active
                          </div>
                        ) : (
                          <div className="text-slate-500">
                            Probe corridor for exact Routes API travel delay.
                          </div>
                        )}

                        {effective.criticalAlert && (
                          <div className="border-t border-slate-100 pt-1.5 text-red-700">
                            {effective.criticalAlert.headline}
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

        <button
          type="button"
          onClick={handleMyLocation}
          className={`absolute bottom-6 left-3 z-10 inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-semibold shadow-md transition-colors ${
            userLocation
              ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
              : 'border-slate-300 bg-white/95 text-slate-800 hover:bg-white'
          }`}
          title={userLocation ? 'Center map on your current GPS position' : 'Find My Location on map'}
        >
          {isLocating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Crosshair className={`h-3.5 w-3.5 ${userLocation ? 'text-white' : 'text-blue-600'}`} />
          )}
          <span>
            {isLocating && !userLocation
              ? 'Locating...'
              : userLocation
                ? `GPS ±${Math.round(userLocation.accuracy)}m`
                : 'Find My Location'}
          </span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-medium text-slate-700">Corridor Pin Legend:</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
            Clear
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-600" aria-hidden="true" />
            Moderate
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-orange-600" aria-hidden="true" />
            Heavy
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden="true" />
            Blocked / VIP Alert
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full border border-white bg-blue-600 ring-1 ring-blue-500/40"
              aria-hidden="true"
            />
            Your GPS Location
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          Google Built-in TrafficLayer (roads) + Routes API v2
        </span>
      </div>
    </div>
  );
}
