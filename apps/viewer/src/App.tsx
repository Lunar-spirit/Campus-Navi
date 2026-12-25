// App.tsx — the viewer: reads the URL (scanned sticker, shared link, navigation), keeps the
// (lazy-loaded) map underneath, and shows the right sheet on top of it.
import { Suspense, lazy, type ComponentType, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  achievements,
  activeClosures,
  activeEvents,
  allStickers,
  availableTours,
  exitsShown,
  exploreTour,
  floorsBetween,
  highlightedClass,
  newAchievements,
  OUTDOOR_ID,
  routeFloors,
  todaysClasses,
  floorName,
  isExamDay,
  nextClosureChange,
  tourProgress,
  tourStops,
  untilText,
  voiceText,
  defaultPresets,
  distanceToStepEnd,
  findSticker,
  gpsGuideFix,
  gpsLink,
  guidanceForFloor,
  headingFacingSticker,
  StraightWalk,
  type CameraFix,
  type CorridorSnap,
  nodeKey,
  planJourney,
  pointAtDistance,
  presetRooms,
  stepAtDistance,
  type Preset,
  type QrRecord,
  type Room,
} from '@campus-nav/core';
import type { CameraMode, MapViewHandle } from './map/MapView';
import DevPanel from './components/DevPanel';
import { CompassButton, GpsButton, LostButton, MoreButton, ScaleBar, ThreeDButton, ViewButton } from './components/MapButtons';
import type { NavProps } from './components/navParts';
import Notices, { hasNotices, type NoticesProps } from './components/Notices';
import type { MoreItem } from './components/MoreSheet';
import PickStart from './screens/PickStart';
import Message from './screens/Message';
import { CalendarIcon, DisplayIcon, ExitIcon, GpsIcon, LayersIcon, OverviewIcon, ReportIcon, ScanIcon, SeatIcon, ShareIcon, SpeakerIcon, StarIcon, StepFreeIcon, ToursIcon, TrophyIcon } from './screens/icons';
import { useLayout } from './layouts';
import type { MorePart } from './layouts/types';
import { useInterface } from './data/viewerInterface';
import { KIOSK_FROM, LINK_PREFIX } from './data/campusLink';
import { useSearchState } from './data/searchState';
import { readSection } from './data/section';
import { forgetExplore, loadExplore, rememberArrival } from './data/explore';
import { morphTo } from './effects/morph';
import { MapLoading } from './effects/skeleton';
import { splashShown, takeSplash } from './effects/splashDue';
import type { Sound } from './effects/sounds';
import type { NextClass } from './layouts/types';
import { useControlsFade } from './hooks/useControlsFade';
import { campus, features, getMapStatus, mapSource, pickableRooms, roomFloor, roomTitle, subscribeMapStatus, timetable } from './data/floor';
import { cloudConfigured } from './data/storage';
import { ExamScreen, ReportScreen, TimetableScreen } from './screens/Student';
import { sceneFor } from './map/scene';
import FloorChip, { FloorList } from './components/FloorPicker';
import { useGpsDot } from './nav/gpsDot';
import { useTheme } from './theme/useTheme';
import { PREVIEW, PREVIEW_3D } from './preview';
import { addRecent, loadFavourites, loadRecents, toggleFavourite } from './data/saved';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { useStickerLookup } from './hooks/useStickerLookup';
import { useNavEngine } from './nav/useNavEngine';
import { useDeviceHeading } from './nav/useDeviceHeading';
import { motionNeedsPermission, requestMotionPermission, useAutoTracking } from './nav/useAutoTracking';
import { isArSupported, isCameraSupported, loadNavMode, saveNavMode, type NavMode } from './nav/modes';
import { usePhoneTilt } from './nav/usePhoneTilt';
import { loadArView, startArSession, type XRSessionLike } from './nav/ar';
import { navigate, pathFor, useScreen } from './router';
import { logEvent } from './data/events';
import { RepeatFilter } from '@campus-nav/core';
import { keyboardOpen, subscribeKeyboard } from './data/keyboard';
import { ExitsScreen, TourScreen, ToursScreen } from './screens/Extras';
import { getDisplay, setDisplay, subscribeDisplay } from './data/display';
import { dismissThemeNote, getDisplayRules, getPickedTheme, getThemeNote, subscribeViewerTheme } from './data/viewerTheme';
import { useVoices } from './hooks/useVoices';
import { spokenStep, type NavUi } from './nav/stepText';

// The same sticker scan, route or arrival twice in ten minutes (a refresh, a re-route) counts once.
const repeats = new RepeatFilter();

const MapView = lazy(() => import('./map/MapView')); // MapLibre is only downloaded when the map shows
const DisplaySettings = lazy(() => import('./components/DisplaySettings'));
const MoreSheet = lazy(() => import('./components/MoreSheet'));
const ModeSwitch = lazy(() => import('./components/navParts').then((m) => ({ default: m.ModeSwitch })));
const StepList = lazy(() => import('./components/navParts').then((m) => ({ default: m.StepList })));
const Scanner = lazy(() => import('./screens/Scanner')); // the QR library is only downloaded when scanning
const DevStickers = lazy(() => import('./screens/DevStickers'));
const DevRecord = lazy(() => import('./screens/DevRecord'));
const DevInfo = lazy(() => import('./screens/DevInfo'));
const MapMissing = lazy(() => import('./screens/MapMissing')); // a campus is set but its map is not published / not reachable
const Survey = lazy(() => import('./ar/Survey')); // AR + three.js: only downloaded when opened
const FloorStack = lazy(() => import('./effects/FloorStack')); // the floor change and X-ray pictures: only where the campus uses them
const Xray = lazy(() => import('./effects/Xray'));
const CameraGuide = lazy(() => import('./camera/CameraGuide')); // the Camera guide + QR reading: only when used

/** AR lines up at the sticker you scanned while you're still this close to it (meters along the route). */
const AR_AT_STICKER_M = 3;

const CAMERA_KEY = 'campus-nav:camera';
const STEP_FREE_KEY = 'campus-nav:step-free';
const ARRIVED_BUZZ_MS = [30, 70, 50]; // a gentle double tap
const ACHIEVEMENT_MS = 4000;
const KIOSK_RELOAD_MS = 3_600_000; // starting over after this long also loads the newest map and app
const DEMO_STOP_MS = 1200; // the preview waits this long at stairs before "tapping" on
const DEMO_SPEED = 2; // the Design Studio preview walks the demo route at 2×
const DEMO_PAUSE_MS = 2500; // ...and waits this long at the destination before starting again

/** Rooms whose name appears in a sentence, e.g. "Room 214" or "Restroom". */
function roomsNamedIn(text: string | undefined, rooms: Room[]): string[] {
  if (!text) return [];
  return rooms
    .filter((r) => new RegExp(`\\bRoom ${r.label}\\b`).test(text) || (r.name !== undefined && text.includes(r.name)))
    .map((r) => r.id);
}

function loadCamera(): { mode: CameraMode; threeD: boolean } {
  if (PREVIEW) return { mode: 'heading', threeD: PREVIEW_3D }; // no phone sensors in the Studio
  try {
    const v = JSON.parse(localStorage.getItem(CAMERA_KEY) ?? '{}');
    const modes: CameraMode[] = ['facing', 'north', 'heading', 'free'];
    // Facing is the default; it falls back to Route-up by itself when the phone has no sensors.
    return { mode: modes.includes(v.mode) ? v.mode : 'facing', threeD: v.threeD === true };
  } catch {
    return { mode: 'facing', threeD: false };
  }
}

/** A start: "qr:<shortId>" (a sticker) or a room id. Null when unknown. */
function resolveStart(ref: string | null) {
  if (!ref) return null;
  if (ref.startsWith('qr:')) {
    const qr = findSticker(campus, ref.slice(3));
    return qr ? { kind: 'qr' as const, qr, floorId: qr.floorId, key: nodeKey(qr.floorId, qr.nodeId), facing: headingFacingSticker(qr.bearing) } : null;
  }
  const room = findPickable(ref);
  const floorId = room && roomFloor.get(room.id);
  return room && floorId ? { kind: 'room' as const, room, floorId, key: nodeKey(floorId, room.doorNodes[0]), facing: null } : null;
}

/** A room people can pick, anywhere on the campus. */
function findPickable(id: string | null): Room | null {
  return id ? (pickableRooms.find((r) => r.id === id) ?? null) : null;
}

/** The campus key of a room's (first) door. */
function roomKey(room: Room): string {
  return nodeKey(roomFloor.get(room.id)!, room.doorNodes[0]);
}

/** The room with the quickest way there (any floor or building); the first one when "here" is unknown. */
function nearestCampusRoom(rooms: Room[], fromKey: string | null, stepFreeOnly: boolean): Room | null {
  if (!rooms.length) return null;
  if (!fromKey) return rooms[0];
  let best: { room: Room; timeS: number } | null = null;
  for (const room of rooms) {
    const j = planJourney(campus, fromKey, roomKey(room), { stepFreeOnly });
    if (j && (!best || j.route.timeS < best.timeS)) best = { room, timeS: j.route.timeS };
  }
  return best?.room ?? null;
}

function loadStepFree(): boolean {
  try {
    return localStorage.getItem(STEP_FREE_KEY) === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const screen = useScreen();
  if (screen.name === 'dev-info') {
    return (
      <Suspense fallback={null}>
        <DevInfo />
      </Suspense>
    );
  }
  if (mapSource === 'missing' && screen.name !== 'dev-qr') {
    return (
      <Suspense fallback={null}>
        <MapMissing />
      </Suspense>
    );
  }
  if (screen.name === 'dev-qr') {
    return (
      <Suspense fallback={null}>
        <DevStickers />
      </Suspense>
    );
  }
  if (screen.name === 'survey') {
    return (
      <Suspense fallback={null}>
        <Survey />
      </Suspense>
    );
  }
  if (screen.name === 'dev-record') {
    return (
      <Suspense fallback={null}>
        <DevRecord />
      </Suspense>
    );
  }
  return <Viewer />;
}

function Viewer() {
  const screen = useScreen();
  const [mode, setMode] = useState<NavMode>(loadNavMode);
  const [arSupported, setArSupported] = useState(false);
  const [camera, setCamera] = useState(loadCamera);
  const [pxPerMeter, setPxPerMeter] = useState(0); // for the scale bar
  const compassRef = useRef<HTMLButtonElement>(null);
  const onBearing = useCallback((deg: number) => compassRef.current?.style.setProperty('--bearing', `${-deg}deg`), []); // every frame: no React
  const turnedBefore = useRef<CameraMode>('facing'); // what the compass goes back to after north up
  const look = useInterface(); // layout, density and which elements show
  const layout = useLayout(look.layout);
  const fx = look.effects;
  const kiosk = look.layout === 'kiosk';
  const search = useSearchState();
  const [mapReady, setMapReady] = useState(false);
  const [Splash, setSplash] = useState(() => takeSplash());
  const [attractFloor, setAttractFloor] = useState<string | null>(null); // a kiosk nobody uses: this floor, turning
  const [stackChange, setStackChange] = useState<{ from: string; to: string } | null>(null);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [sheetLeft, setSheetLeft] = useState(0); // the sheet is a panel at the left this wide (kiosk)
  const [explored, setExplored] = useState(loadExplore);
  const [achieved, setAchieved] = useState<string | null>(null);
  const [visit, setVisit] = useState(0); // a kiosk's next visitor gets a fresh home screen
  const ringRef = useRef<HTMLSpanElement>(null);
  const [speed, setSpeed] = useState(1);
  const [following, setFollowing] = useState(true);
  const [sheetHeight, setSheetHeight] = useState(300);
  const [ui, setUi] = useState<NavUi>({ stepIndex: 0, toStepEnd: 0, remaining: 0, arrived: false, atStart: true });
  const [favourites, setFavourites] = useState(() => loadFavourites());
  const [recents, setRecents] = useState(() => loadRecents());
  const [scanFor, setScanFor] = useState<null | 'start' | 'lost' | 'ar'>(null);
  const [ar, setAr] = useState<{ session: XRSessionLike; anchor: QrRecord } | null>(null);
  const [ArView, setArView] = useState<ComponentType<Parameters<typeof import('./ar/ArExperience').default>[0]> | null>(null);
  const [arStarting, setArStarting] = useState(false);
  const [arLost, setArLost] = useState(false); // AR tracking lost: the Camera guide stands in until it's back
  const [arLostWithMap, setArLostWithMap] = useState(false); // …with the tilt-down mini map up
  const [fullMap, setFullMap] = useState(false); // Camera guide: "Map" tapped (the full 2D map) until "Show camera"
  const arRootRef = useRef<HTMLDivElement>(null);
  const scanAfterAr = useRef(false);
  const arUnavailable = useRef(false); // AR ended because the next floor has it off
  const [toast, setToast] = useState<string | null>(null);
  const [stepFree, setStepFree] = useState(loadStepFree);
  const [viewFloor, setViewFloor] = useState<string | null>(null); // a floor picked by hand
  const [youFloor, setYouFloor] = useState<string | null>(null); // the marker's floor while navigating
  const [gpsOn, setGpsOn] = useState(false);
  const mapStatus = useSyncExternalStore(subscribeMapStatus, getMapStatus);
  const display = useSyncExternalStore(subscribeDisplay, getDisplay);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const themeNote = useSyncExternalStore(subscribeViewerTheme, getThemeNote); // a picked look or option this map no longer offers
  const displayRules = useSyncExternalStore(subscribeViewerTheme, getDisplayRules); // the campus may hide Display & accessibility
  const voices = useVoices(campus.manifest.language);
  const phoneReducesMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);

  // The time that decides closures, today's events and exam days; moves on when a closure starts or ends
  // (and at midnight), so routes re-plan on time.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const now = Date.now();
    const midnight = new Date(now).setHours(24, 0, 0, 0);
    const next = Math.min(nextClosureChange(campus.manifest, now) ?? Infinity, midnight);
    const t = window.setTimeout(() => setClock(Date.now()), Math.min(Math.max(next - now + 50, 1000), 2 ** 31 - 1));
    return () => window.clearTimeout(t);
  }, [clock]);
  const closuresNow = useMemo(() => activeClosures(campus.manifest, clock), [clock]);
  const closureKey = closuresNow.map((c) => c.id).join(',');
  const eventsNow = useMemo(() => (PREVIEW ? [] : activeEvents(campus.manifest, clock)), [clock]);
  const examToday = !PREVIEW && isExamDay(campus.manifest, clock);
  // Explore mode on a campus without tours of its own: one past its main places.
  const ownTour = useMemo(() => (fx.explore && !campus.manifest.tours.length ? exploreTour(campus, pickableRooms) : null), [fx.explore]);
  const toursNow = useMemo(() => (ownTour ? [ownTour] : availableTours(campus.manifest, clock)), [clock, ownTour]);
  const exitsAvailable = exitsShown(campus.manifest) && [...campus.floors.values()].some((f) => f.exits.length > 0);
  const reducedMotion = usePrefersReducedMotion();
  const theme = useTheme();
  const playSound = (sound: Sound) => {
    if (fx.sounds && getDisplay().sounds && !PREVIEW) void import('./effects/sounds').then((m) => m.play(sound, theme.effects.soundVolume));
  };
  const playRef = useRef(playSound);
  playRef.current = playSound;

  const mapRef = useRef<MapViewHandle>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const scrubberRef = useRef<HTMLInputElement>(null);
  const scrubbing = useRef(false);

  // What the URL says: where you are (start) and where you're going (to).
  const fromRef = screen.name === 'nav' ? screen.from : screen.name === 'sticker' ? `qr:${screen.shortId}` : screen.name === 'home' ? screen.from : null;
  const toId = screen.name === 'nav' ? screen.to : screen.name === 'to' ? screen.roomId : null;
  const start = resolveStart(fromRef);
  const dest = findPickable(toId);
  const stickerUnknown = !!fromRef?.startsWith('qr:') && !start;
  const stickerLookup = useStickerLookup(stickerUnknown ? fromRef!.slice(3) : null);
  const roomUnknown = !!toId && !dest;

  // Anonymous counts: a sticker scanned (also one this map doesn't know, once no other college claims it).
  const scannedId = fromRef?.startsWith('qr:') ? fromRef.slice(3).toLowerCase() : null;
  useEffect(() => {
    if (!scannedId || (stickerUnknown && stickerLookup)) return;
    if (repeats.fresh(`scan:${scannedId}`, Date.now())) logEvent({ kind: 'scan', sticker: scannedId, ...(start ? { floor: start.floorId } : {}) });
  }, [scannedId, stickerUnknown, stickerLookup]); // eslint-disable-line react-hooks/exhaustive-deps

  // Route → steps (first step relative to the sticker you face) → track.
  // The route anywhere on the campus: across floors, buildings and outdoor paths.
  const nav = useMemo(() => {
    if (screen.name !== 'nav' || !start || !dest) return null;
    return planJourney(campus, start.key, roomKey(dest), { ...(start.facing !== null ? { startFacingDeg: start.facing } : {}), stepFreeOnly: stepFree, now: clock });
  }, [screen.name, fromRef, toId, stepFree, closureKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A tour being followed: /nav?…&tour=<id>&stop=<n> walks to stop n.
  const tourId = screen.name === 'nav' ? screen.tour : screen.name === 'tour' ? screen.id : undefined;
  const tour = tourId ? [...campus.manifest.tours, ...(ownTour ? [ownTour] : [])].find((t) => t.id === tourId) : undefined;
  const stops = useMemo(() => (tour ? tourStops(tour, pickableRooms) : []), [tour]);
  const tourStop = screen.name === 'nav' ? screen.stop : undefined;
  // Only offer "Step-free" where it changes something (a campus with stairs or steps).
  const hasSteps = useMemo(() => campus.manifest.connections.some((c) => !c.stepFree) || [...campus.floors.values()].some((f) => f.edges.some((e) => !e.stepFree)), []);
  const noStepFreeRoute = screen.name === 'nav' && !nav && stepFree && !!start && !!dest && !!planJourney(campus, start.key, roomKey(dest));
  const track = nav?.track ?? null;
  useEffect(() => {
    if (track && fx.sounds && getDisplay().sounds && !PREVIEW) void import('./effects/sounds').then((m) => m.warmUp());
  }, [track, fx.sounds]);
  // Anonymous counts: routes started and finished, per destination (a re-route after a scan is the same trip).
  useEffect(() => {
    if (nav && toId && start && repeats.fresh(`start:${toId}`, Date.now())) logEvent({ kind: 'route_start', room: toId, floor: start.floorId });
  }, [nav]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ui.arrived && toId && nav && repeats.fresh(`arrive:${toId}`, Date.now())) logEvent({ kind: 'arrive', room: toId, floor: roomFloor.get(toId) });
  }, [ui.arrived]); // eslint-disable-line react-hooks/exhaustive-deps
  const engine = useNavEngine(track, reducedMotion);

  // "You are here" before a route exists (after a scan, or a room you said you're at).
  const here = useMemo(() => {
    if (track || !start) return null;
    const node = campus.floors.get(start.floorId)!.nodes.find((n) => `${start.floorId}|${n.id}` === start.key)!;
    return { point: { x: node.x, y: node.y }, headingDeg: start.facing ?? 0, floorId: start.floorId };
  }, [track, fromRef]); // eslint-disable-line react-hooks/exhaustive-deps

  // Which floor the map shows: one picked by hand, else where you are, else the destination's.
  useEffect(() => {
    setYouFloor(track ? track.floorId : null);
    setViewFloor(null);
    lastYouFloor.current = track ? track.floorId : null; // a new route starting elsewhere is no floor change
    setStackChange(null);
    setXrayOpen(false);
  }, [track]);
  const lastYouFloor = useRef<string | null>(null);
  const stackWanted = useRef(false);
  stackWanted.current = fx.floorStack && !reducedMotion;
  useEffect(() => {
    return engine.subscribe(({ distance }) => {
      const t = engine.state.track;
      if (!t) return;
      const f = pointAtDistance(t, distance).floorId;
      if (f === lastYouFloor.current) return;
      const before = lastYouFloor.current;
      lastYouFloor.current = f;
      if (before && !scrubbing.current) {
        if (stackWanted.current && floorsBetween(campus, before, f).length) setStackChange({ from: before, to: f });
        playRef.current('floor');
      }
      setYouFloor(f);
      setViewFloor(null); // reaching a new floor shows it
    });
  }, [engine]);
  const destFloor = dest ? roomFloor.get(dest.id) : undefined;
  const exitsFloor = screen.name === 'exits' ? campus.order.find((id) => (campus.floors.get(id)?.exits.length ?? 0) > 0) : undefined;
  const previewId = fx.searchPreview && !reducedMotion ? search.roomId : null; // the result being looked at in the search
  const heroOn = fx.hero && !reducedMotion && screen.name === 'home' && !start && !viewFloor && !kiosk;
  const heroFloor = heroOn ? (campus.floors.has(OUTDOOR_ID) ? OUTDOOR_ID : campus.order[0]) : undefined;
  const shownFloorId: string = attractFloor || (previewId && roomFloor.get(previewId)) || viewFloor || youFloor || here?.floorId || destFloor || exitsFloor || heroFloor || campus.order[0];
  const rising = fx.arrival && ui.arrived && !!nav && !reducedMotion;
  const orbit = reducedMotion ? null : attractFloor ? 'forever' : heroOn && !search.open ? 'awhile' : null;
  const threeD = (camera.threeD && look.show.threeD) || look.layout === 'immersive' || kiosk || heroOn || !!previewId || rising;
  const marginM = theme.map.floorMarginM;
  const showExits = screen.name === 'exits' && exitsAvailable;
  const tourStopIds = screen.name === 'tour' || tourStop !== undefined ? stops.map((x) => x.roomId) : undefined;
  const scene = useMemo(
    () => sceneFor(campus, shownFloorId, theme, { closures: closuresNow, exits: showExits, events: eventsNow, ...(tourStopIds ? { tourStops: tourStopIds } : {}) }),
    [shownFloorId, marginM, closureKey, showExits, eventsNow, tourStopIds?.join(), theme.extras], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const outdoorShown = scene.outdoor;
  const gps = useGpsDot(campus.manifest.gps?.controlPoints, gpsOn && outdoorShown && !PREVIEW);

  // Facing mode: phone sensors (only running while Facing is chosen).
  const sensors = useDeviceHeading(camera.mode === 'facing' || mode === 'camera' || arLost);
  const facingAvailable = sensors.status !== 'unsupported' && sensors.status !== 'denied' && sensors.status !== 'no-data';
  const effectiveCamera: CameraMode = camera.mode === 'facing' && sensors.status !== 'active' ? 'heading' : camera.mode; // fallback: Route-up

  // Asked for from a tap and not available: say so once (More keeps saying it).
  const askedSensors = useRef(false);
  useEffect(() => {
    if (!askedSensors.current || (sensors.status !== 'denied' && sensors.status !== 'no-data')) return;
    askedSensors.current = false;
    setToast(sensors.status === 'denied' ? 'Motion access is off, so the map follows the route instead' : 'This phone sends no motion data, so the map follows the route instead');
  }, [sensors.status]);

  /** A sticker scan: you're facing its wall, so the facing direction is known exactly. */
  const anchorToSticker = useCallback(
    (shortId: string) => {
      const qr = findSticker(campus, shortId);
      if (qr) sensors.filter.anchorToSticker(qr.bearing);
    },
    [sensors.filter],
  );
  // Opening a sticker link (camera app or in-app scan) anchors the facing direction once.
  const stickerId = start?.kind === 'qr' ? start.qr.shortId : null;
  useEffect(() => {
    if (stickerId) anchorToSticker(stickerId);
  }, [stickerId, anchorToSticker]);

  // No sticker yet: assume the phone faces along the route until a scan says otherwise.
  useEffect(() => {
    if (track) sensors.filter.assumeRouteDirection(pointAtDistance(track, 0).headingDeg);
  }, [track, sensors.filter]);

  // Walking straight along a known corridor straightens out gyro drift (Facing, Camera guide, AR fallback).
  const straight = useMemo(() => new StraightWalk(), []);
  useEffect(() => {
    return engine.subscribe(({ distance, dt, now }) => {
      const t = engine.state.track;
      if (!t || (camera.mode !== 'facing' && mode !== 'camera' && !arLost) || sensors.status !== 'active') return;
      if (sensors.filter.heading !== null) straight.add(now / 1000, sensors.filter.heading);
      // Through the camera people look around while they walk: correct only while the phone holds steady.
      const guiding = mode === 'camera' || arLost;
      if (!sensors.isWalking() || (guiding && !straight.isStraight(now / 1000))) return;
      sensors.filter.alignToCorridor(pointAtDistance(t, distance).headingDeg, dt);
    });
  }, [engine, camera.mode, mode, arLost, sensors, straight]);

  useEffect(() => {
    engine.state.speedFactor = PREVIEW ? DEMO_SPEED : speed;
  }, [engine, speed]);

  // Design Studio preview: walk the demo route on a loop.
  useEffect(() => {
    if (!PREVIEW || !track) return;
    let arrivedAt: number | null = null;
    engine.state.startHold(1);
    let stoppedAt: number | null = null;
    const stop = engine.subscribe(({ distance, now }) => {
      if (engine.state.atStop && !engine.state.moving) {
        stoppedAt ??= now; // at the stairs: "tap" after a moment, then keep walking
        if (now - stoppedAt < DEMO_STOP_MS) return;
        stoppedAt = null;
        engine.state.next(now);
        return;
      }
      if (!engine.state.moving && distance < track.length - 0.01 && !engine.state.atStop) engine.state.startHold(1);
      if (distance < track.length - 0.01) return;
      arrivedAt ??= now;
      if (now - arrivedAt < DEMO_PAUSE_MS) return;
      arrivedAt = null;
      engine.state.setDistance(0);
      engine.state.startHold(1);
    });
    return () => {
      stop();
      engine.state.stopHold();
    };
  }, [engine, track]);

  useEffect(() => {
    let alive = true;
    isArSupported().then((ok) => alive && setArSupported(ok));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Which camera guidance the floor you're on offers (set in the Studio; older maps: none).
  const guideFloorId = youFloor ?? here?.floorId ?? start?.floorId ?? shownFloorId;
  const floorGuidance = useMemo(() => guidanceForFloor(campus.manifest, guideFloorId), [guideFloorId]);
  const cameraSupported = useMemo(() => isCameraSupported(), []);
  const arAvailable = arSupported && floorGuidance.ar && !PREVIEW;
  const cameraAvailable = cameraSupported && floorGuidance.camera && !PREVIEW;
  // AR remembered from a phone that supports it, opened on one that doesn't (or a floor without it) → Walk.
  // The campus hides the mode switch: everybody walks with the Walk buttons.
  // A kiosk stays where it is: people look through the steps there.
  const activeMode: NavMode = kiosk ? 'steps' : !look.show.modeSwitch || (mode === 'ar' && !arAvailable) || (mode === 'camera' && !cameraAvailable) ? 'walk' : mode;

  // Walking onto a floor where the Camera guide is off: back to the map (Auto keeps counting steps), saying why.
  const guideFloorBefore = useRef<string | null>(null);
  useEffect(() => {
    const before = guideFloorBefore.current;
    guideFloorBefore.current = guideFloorId;
    if (!nav || before === null || before === guideFloorId) return;
    if (mode === 'camera' && cameraSupported && !floorGuidance.camera) {
      setMode('auto');
      setToast('Camera guidance isn’t available on this floor');
    }
  }, [guideFloorId]); // eslint-disable-line react-hooks/exhaustive-deps

  // AR: download the AR view (three.js) as soon as AR is chosen, so it's ready by the tap on Start.
  useEffect(() => {
    if (activeMode === 'ar' && !PREVIEW) void loadArView().catch(() => {});
  }, [activeMode]);

  // Start AR from the tap. It lines up at the sticker you scanned; walked on since? Scan one first.
  const startAr = () => {
    const anchor = start?.kind === 'qr' && engine.state.distance < AR_AT_STICKER_M ? start.qr : null;
    const root = arRootRef.current;
    if (!anchor) return setScanFor('ar');
    if (!root || !track) return;
    engine.state.stopHold();
    root.style.display = 'block';
    setArStarting(true);
    const sessionP = startArSession(root);
    Promise.all([sessionP, loadArView()])
      .then(([session, mod]) => {
        const onEnd = () => {
          session.removeEventListener('end', onEnd);
          root.style.display = 'none';
          setAr(null);
          setArLost(false);
          if (arUnavailable.current) {
            arUnavailable.current = false;
            setMode('auto');
            setToast('AR isn’t available on this floor');
          }
          if (scanAfterAr.current) {
            scanAfterAr.current = false;
            setScanFor('lost');
          }
        };
        session.addEventListener('end', onEnd);
        setArView(() => mod.default);
        setAr({ session, anchor });
      })
      .catch((e: unknown) => {
        sessionP.then((x) => x.end()).catch(() => {});
        root.style.display = 'none';
        setToast(navigator.onLine === false ? 'AR needs an internet connection' : `AR couldn’t start: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => setArStarting(false));
  };

  // Auto: the motion sensors move the marker (only while Auto is chosen; AR would track itself).
  const auto = useAutoTracking((activeMode === 'auto' || activeMode === 'camera' || arLost) && !PREVIEW && (!ar || arLost), engine, track);

  // Camera guide: the camera with the path (and the tilt-down mini map); the "Map" button shows the full 2D map.
  const cameraMode = activeMode === 'camera' && !!nav && !PREVIEW;
  const tilt = usePhoneTilt(cameraMode || arLost);
  useEffect(() => setFullMap(false), [cameraMode]);
  const cameraShown = cameraMode && !fullMap;
  const lastReroute = useRef(0);
  /** A sticker in view corrected the position: jump Auto's tracker there (it learns the step length) and set the heading. */
  const onCameraFix = useCallback(
    (fix: CameraFix, snap: CorridorSnap) => {
      auto.scannedAt(snap.distance);
      sensors.filter.anchorToHeading(fix.headingDeg, 0.8);
    },
    [auto, sensors.filter],
  );
  // Outdoors with GPS points: GPS and the compass place the Camera guide roughly; the entrance sticker locks it.
  const guideOutdoors = cameraMode && guideFloorId === 'outdoor' && !!campus.manifest.gps;
  const guideGps = useGpsDot(campus.manifest.gps?.controlPoints, guideOutdoors);
  const gpsNorth = useMemo(() => {
    const r = campus.manifest.gps ? gpsLink(campus.manifest.gps.controlPoints) : null;
    return r?.ok ? r.link.northDeg : 0;
  }, []);
  useEffect(() => {
    if (!guideOutdoors || guideGps.status !== 'on' || !track) return;
    const fix = gpsGuideFix(track, engine.state.distance, guideGps, sensors.filter.compassDeg, gpsNorth);
    if (!fix) return;
    if (Math.abs(fix.distance - engine.state.distance) > 0.01) engine.state.setDistance(fix.distance);
    if (fix.headingDeg !== null && sensors.filter.source !== 'sticker') sensors.filter.anchorToHeading(fix.headingDeg, 0.3);
  }, [guideGps]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeMode = (m: NavMode) => {
    engine.state.stopHold();
    const use = (mm: NavMode) => (setMode(mm), saveNavMode(mm));
    if ((m === 'auto' || m === 'camera') && motionNeedsPermission()) {
      // iPhone: ask from this tap; no → Steps.
      void requestMotionPermission().then((ok) => {
        if (ok) return use(m);
        use('steps');
        setToast('Motion sensors are off for this site, so Steps is on instead');
      });
      return;
    }
    use(m);
  };

  // No motion data (no sensors, or access refused) → back to Steps, saying why.
  useEffect(() => {
    if ((activeMode !== 'auto' && activeMode !== 'camera') || (auto.status !== 'denied' && auto.status !== 'no-data')) return;
    setMode('steps');
    saveNavMode('steps');
    const what = activeMode === 'camera' ? 'the Camera guide' : 'Auto';
    setToast(auto.status === 'denied' ? 'Motion sensors are off for this site, so Steps is on instead' : `This phone has no motion sensors for ${what}, so Steps is on instead`);
  }, [activeMode, auto.status]);

  const changeCamera = (next: { mode: CameraMode; threeD: boolean }) => {
    setCamera(next);
    if (PREVIEW) return;
    try {
      localStorage.setItem(CAMERA_KEY, JSON.stringify(next));
    } catch {
      /* not remembered */
    }
  };

  // The map's buttons step back while walking (never with high contrast: they must stay easy to see).
  const highContrast = display.contrast || getPickedTheme().id.startsWith('high-contrast');
  const faded = useControlsFade(engine, look.fadeControls && !!nav && !ui.arrived && !moreOpen && !displayOpen && !highContrast, look.fadeDelayS);

  // Keep the map's "covered area" in sync with whichever sheet is showing.
  const sheetKey = `${screen.name}:${nav ? 1 : 0}:${stickerUnknown || roomUnknown ? 1 : 0}`;
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    // The sheet's normal height only: never the one it has while searching or with the keyboard open.
    const measure = () => {
      if (el.dataset.searchSheet === 'expanded' || keyboardOpen()) return;
      const box = el.getBoundingClientRect();
      const beside = box.height > window.innerHeight * 0.9 && box.width < window.innerWidth * 0.7; // a panel at the left (kiosk)
      const below = window.innerHeight - box.bottom; // a floating card (Immersive) leaves a gap under it
      setSheetHeight(beside ? 0 : box.height + (below > 0 && below < 40 ? below : 0));
      setSheetLeft(beside ? box.right : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    const stop = subscribeKeyboard(measure);
    return () => {
      window.removeEventListener('resize', measure);
      observer.disconnect();
      stop();
    };
  }, [sheetKey, layout]); // the layout itself: its code may arrive after its name

  // Instruction card: update React only when a shown value changes; progress bar every frame.
  useEffect(() => {
    let prevStep = 0;
    let prevDistance = 0;
    return engine.subscribe(({ distance }) => {
      const t = engine.state.track;
      if (!t) return;
      const stepIndex = stepAtDistance(t, distance);
      const next: NavUi = {
        stepIndex,
        toStepEnd: Math.round(distanceToStepEnd(t, distance)),
        remaining: Math.round(t.length - distance),
        arrived: distance >= t.length - 0.01,
        atStart: distance <= 0.01,
      };
      setUi((u) =>
        u.stepIndex === next.stepIndex && u.toStepEnd === next.toStepEnd && u.remaining === next.remaining && u.arrived === next.arrived && u.atStart === next.atStart ? u : next,
      );

      // Short buzz when passing a turn (moving forward only).
      if (stepIndex > prevStep && distance > prevDistance) {
        const passedTurn = t.steps.slice(prevStep, stepIndex).some((s) => s.endAction === 'left' || s.endAction === 'right' || s.endAction === 'uturn');
        if (passedTurn && !PREVIEW) navigator.vibrate?.(40);
        if (passedTurn) playRef.current('turn');
      }
      prevStep = stepIndex;
      prevDistance = distance;

      ringRef.current?.style.setProperty('--p', String(t.length > 0 ? distance / t.length : 1));
      const scrubber = scrubberRef.current;
      if (scrubber) {
        scrubber.style.setProperty('--progress', `${t.length > 0 ? (distance / t.length) * 100 : 100}%`);
        if (!scrubbing.current) scrubber.value = String(distance);
        const said = `${Math.round(distance)} of ${Math.round(t.length)} metres`;
        if (scrubber.getAttribute('aria-valuetext') !== said) scrubber.setAttribute('aria-valuetext', said);
      }
    });
  }, [engine]);

  // Arriving: a gentle buzz, a soft sound, and Explore's log (kept on this phone).
  useEffect(() => {
    if (!ui.arrived || !toId || !nav || PREVIEW) return;
    if (fx.arrival) navigator.vibrate?.(ARRIVED_BUZZ_MS);
    let won: string[] = [];
    if (fx.explore && !kiosk) {
      const lastStop = tour && tourStop !== undefined && tourStop === stops.length - 1;
      const next = rememberArrival(explored, toId, lastStop ? tour.id : undefined);
      won = newAchievements(campus, toursNow, explored, next).map((a) => a.name);
      setExplored(next);
    }
    if (won.length) setAchieved(won.join(', '));
    playSound(won.length ? 'achievement' : 'arrive');
  }, [ui.arrived]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!achieved) return;
    const t = window.setTimeout(() => setAchieved(null), ACHIEVEMENT_MS);
    return () => window.clearTimeout(t);
  }, [achieved]);

  // Voice guidance: say each new step (and the arrival) out loud, in the chosen language.
  const voiceLang = display.voiceLang && voices?.some((v) => v.lang === display.voiceLang) ? display.voiceLang : 'en';
  const voiceOn = display.voice && !!voices?.length && !PREVIEW && !!nav;
  useEffect(() => {
    if (!voiceOn || !nav || !dest) return;
    const step = nav.steps[ui.stepIndex];
    const text = ui.arrived ? (voiceLang === 'en' ? spokenStep(nav.steps, ui, roomTitle(dest)) : null) : step && voiceText(step, voiceLang);
    if (!text) return;
    const voiceName = voices?.find((v) => v.lang === voiceLang)?.voiceName ?? null;
    void import('./nav/speech').then((m) => m.speak(text, voiceLang, voiceName));
  }, [voiceOn, nav, ui.stepIndex, ui.arrived, voiceLang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!voiceOn) void import('./nav/speech').then((m) => m.hush());
  }, [voiceOn]);

  // Moving again after Overview / panning away brings the camera back to the marker.
  const resumeFollow = useCallback(() => {
    setViewFloor(null);
    if (!following) mapRef.current?.recenter();
  }, [following]);
  const changeStepFree = (on: boolean) => {
    setStepFree(on);
    try {
      localStorage.setItem(STEP_FREE_KEY, on ? '1' : '0');
    } catch {
      /* not remembered */
    }
  };

  const manual = activeMode === 'walk' || activeMode === 'steps';
  const holdStart = useCallback(
    (direction: -1 | 1) => {
      resumeFollow();
      engine.state.startHold(direction);
    },
    [engine, resumeFollow],
  );
  const holdEnd = useCallback(() => engine.state.stopHold(), [engine]);
  const next = useCallback(() => {
    resumeFollow();
    engine.state.next(performance.now());
  }, [engine, resumeFollow]);
  const back = useCallback(() => {
    resumeFollow();
    engine.state.back(performance.now());
  }, [engine, resumeFollow]);

  // Keyboard: hold Up/Down to walk; Left/Right for steps (manual modes, navigation only).
  useEffect(() => {
    if (!manual || !nav) return;
    const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement;
    const down = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (!e.repeat) holdStart(e.key === 'ArrowUp' ? 1 : -1);
      } else if (e.key === 'ArrowRight' && !e.repeat) next();
      else if (e.key === 'ArrowLeft' && !e.repeat) back();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') holdEnd();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', holdEnd);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', holdEnd);
    };
  }, [manual, nav, holdStart, holdEnd, next, back]);

  // Rooms that stay fully visible: destination + rooms named in the current or next instruction.
  const keepRoomsForStep = useCallback(
    (i: number) => new Set([toId ?? '', ...roomsNamedIn(nav?.steps[i]?.text, scene.floor.rooms), ...roomsNamedIn(nav?.steps[i + 1]?.text, scene.floor.rooms)]),
    [toId, nav, scene],
  );

  // --- Student features (shown only when published / turned on) ---
  const allRoomsById = useMemo(() => new Map(pickableRooms.map((r) => [r.id, r])), [campus]); // eslint-disable-line react-hooks/exhaustive-deps
  const campusLinks: MoreItem[] = [
    ...(timetable?.sections.length ? [{ id: 'timetable', label: 'My timetable', icon: <CalendarIcon />, onClick: () => navigate({ name: 'timetable' }) }] : []),
    ...(features.examLookup && cloudConfigured() ? [{ id: 'exam', label: 'Exam seat', icon: <SeatIcon />, onClick: () => navigate({ name: 'exam' }) }] : []),
    ...(features.reports && cloudConfigured() ? [{ id: 'report', label: 'Report wrong info', icon: <ReportIcon />, onClick: () => navigate({ name: 'report', room: screen.name === 'to' && dest ? dest.id : null }) }] : []),
    ...(toursNow.length || fx.explore ? [{ id: 'tours', label: fx.explore ? 'Explore' : 'Tours', icon: fx.explore ? <TrophyIcon /> : <ToursIcon />, onClick: () => navigate({ name: 'tours' }) }] : []),
    ...(exitsAvailable && !PREVIEW ? [{ id: 'exits', label: 'Exits', icon: <ExitIcon />, onClick: () => navigate({ name: 'exits' }) }] : []),
    ...(!PREVIEW && displayRules.section ? [{ id: 'display', label: 'Display & accessibility', icon: <DisplayIcon />, onClick: () => setDisplayOpen(true) }] : []),
  ];
  const examHalls = (campus.manifest.exam?.hallIds ?? []).map((id) => findPickable(id)).filter((r): r is Room => !!r);
  const tourPurpose = useRef<string | null>(null); // a sticker scan to start this tour

  /** My section's class now or next, for the Dashboard. */
  const nextClass = (): NextClass | null => {
    if (!timetable?.sections.length) return null;
    const timetableScreen = () => navigate({ name: 'timetable' });
    const id = readSection();
    const section = timetable.sections.find((s) => s.id === id);
    if (!section) return { when: 'My timetable', title: 'Pick your section', place: 'Then your next class shows here.', onOpen: timetableScreen };
    const now = new Date();
    const classes = todaysClasses(timetable, section.id, now);
    const { index, kind } = highlightedClass(classes, now);
    const c = classes[index];
    if (!c) return { when: section.name, title: classes.length ? 'Classes are over for today' : 'No classes today', place: '', onOpen: timetableScreen };
    const room = c.roomId ? allRoomsById.get(c.roomId) : undefined;
    return { when: kind === 'now' ? `Now, until ${c.end}` : `Next class at ${c.start}`, title: c.subject, place: room ? roomTitle(room) : c.room ? `Room ${c.room}` : '', onOpen: room ? () => goTo(room) : timetableScreen };
  };

  // --- Actions ---
  const goTo = (room: Room) => {
    if (!kiosk && start && fromRef) setRecents(addRecent(room.id)); // a kiosk keeps nobody's destinations
    // Without a start: destination first, then "where are you?"
    morphTo(room.id, () => navigate(start && fromRef ? { name: 'nav', from: fromRef, to: room.id } : { name: 'to', roomId: room.id }));
  };
  /** The next visitor starts clean: the kiosk's own place, nothing of the one before. */
  const startOver = useCallback(() => {
    if (performance.now() > KIOSK_RELOAD_MS && navigator.onLine) return location.replace(`${LINK_PREFIX}/kiosk/${KIOSK_FROM ? `?from=${encodeURIComponent(KIOSK_FROM)}` : ''}`);
    setViewFloor(null);
    setMoreOpen(false);
    setDisplayOpen(false);
    setXrayOpen(false);
    setToast(null);
    setStepFree(false);
    setVisit((n) => n + 1);
    navigate({ name: 'home', from: KIOSK_FROM }, true);
  }, []);
  const phoneLink = () => new URL(pathFor({ name: 'nav', from: fromRef!, to: toId! }), (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.trim() || location.origin).href;
  const goToPreset = (preset: Preset) => {
    const room = nearestCampusRoom(presetRooms(preset, pickableRooms), start?.key ?? null, stepFree);
    if (room) goTo(room);
    else setToast(`No ${preset.label.toLowerCase()} on this map yet`);
  };
  const flipFavourite = (room: Room) => setFavourites(toggleFavourite(room.id));
  const share = async (room: Room) => {
    const url = new URL(pathFor({ name: 'to', roomId: room.id }), location.href).href;
    const title = `${roomTitle(room)} — directions`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        setToast('Link copied');
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') setToast(url); // show it so it can be copied by hand
    }
  };
  const onScanned = (shortId: string) => {
    const purpose = scanFor;
    setScanFor(null);
    if (tourPurpose.current && findSticker(campus, shortId)) {
      const t = campus.manifest.tours.find((x) => x.id === tourPurpose.current);
      tourPurpose.current = null;
      const first = t && tourStops(t, pickableRooms)[0];
      if (t && first) return navigate({ name: 'nav', from: `qr:${shortId}`, to: first.roomId, tour: t.id, stop: 0 });
    }
    tourPurpose.current = null;
    if (purpose === 'lost') logEvent({ kind: 'lost', sticker: shortId.toLowerCase(), ...(findSticker(campus, shortId) ? { floor: findSticker(campus, shortId)!.floorId } : {}) });
    anchorToSticker(shortId);
    const known = !!findSticker(campus, shortId);
    // Auto: a sticker on this route says exactly how far you've walked — learn the step length.
    const qr = findSticker(campus, shortId);
    const at = qr && track ? track.nodeIds.indexOf(`${qr.floorId}|${qr.nodeId}`) : -1;
    if (activeMode === 'auto' && track && at >= 0) auto.scannedAt(track.cumulative[at]);
    if (known && toId && dest) {
      // "I'm lost" mid-route, or scanning from a shared link: keep the destination.
      navigate({ name: 'nav', from: `qr:${shortId}`, to: toId }, purpose === 'lost' || purpose === 'ar');
    } else navigate({ name: 'sticker', shortId });
  };

  const devPanel = import.meta.env.DEV && screen.name === 'nav' && !PREVIEW;
  const padTop = devPanel ? 64 : 12;
  const { show } = look;

  // --- The sheet for this screen ---
  const home = !(screen.name === 'nav' || screen.name === 'to');
  let sheet: React.ReactNode;
  let navProps: NavProps | null = null;
  let notices: NoticesProps | null = null;
  if (stickerUnknown) {
    sheet = (
      <Message
        ref={sheetRef}
        title={stickerLookup ? 'Looking for this sticker…' : 'Sticker not recognised'}
        text={stickerLookup ? 'It isn’t on this map. Checking whether it belongs to another college.' : `This sticker isn’t on the map. It may be old or from another building. Scan another sticker nearby, or search for where you want to go.`}
        primary={{ label: 'Scan another sticker', onClick: () => setScanFor('start') }}
        secondary={{ label: 'Search instead', onClick: () => navigate({ name: 'home', from: null }, true) }}
      />
    );
  } else if (roomUnknown) {
    sheet = (
      <Message
        ref={sheetRef}
        title="Room not found"
        text="That link points to a room that isn’t on the map any more. Search for the room instead."
        primary={{ label: 'Search rooms', onClick: () => navigate({ name: 'home', from: fromRef }, true) }}
      />
    );
  } else if (screen.name === 'timetable') {
    sheet = <TimetableScreen ref={sheetRef} timetable={timetable} rooms={allRoomsById} onNavigate={goTo} onBack={() => navigate({ name: 'home', from: null })} />;
  } else if (screen.name === 'exam' && features.examLookup && cloudConfigured()) {
    sheet = <ExamScreen ref={sheetRef} campusId={campus.manifest.campusId} rooms={pickableRooms} onNavigate={goTo} onBack={() => navigate({ name: 'home', from: null })} />;
  } else if (screen.name === 'report' && features.reports && cloudConfigured()) {
    const room = screen.room ? (allRoomsById.get(screen.room) ?? null) : null;
    sheet = <ReportScreen ref={sheetRef} campusId={campus.manifest.campusId} room={room} floorId={room ? (roomFloor.get(room.id) ?? null) : null} onBack={() => history.back()} />;
  } else if (screen.name === 'tours') {
    sheet = <ToursScreen ref={sheetRef} tours={toursNow} events={eventsNow} {...(fx.explore ? { achievements: achievements(campus, toursNow, explored), onForget: () => setExplored(forgetExplore()) } : {})} onOpen={(t) => navigate({ name: 'tour', id: t.id, from: null })} onBack={() => navigate({ name: 'home', from: null })} />;
  } else if (screen.name === 'tour' && tour && stops.length >= 2) {
    const tourStart = resolveStart(screen.from);
    sheet = (
      <TourScreen
        ref={sheetRef}
        tour={tour}
        stops={stops.map((x) => ({ room: findPickable(x.roomId)!, ...(x.note ? { note: x.note } : {}) }))}
        startLabel={tourStart ? (tourStart.kind === 'qr' ? tourStart.qr.label : roomTitle(tourStart.room)) : null}
        onStart={() => navigate({ name: 'nav', from: screen.from!, to: stops[0].roomId, tour: tour.id, stop: 0 })}
        onStartAtFirst={() => navigate({ name: 'nav', from: stops[0].roomId, to: stops[1].roomId, tour: tour.id, stop: 1 })}
        onScan={() => {
          tourPurpose.current = tour.id;
          setScanFor('start');
        }}
        onBack={() => navigate({ name: 'tours' })}
      />
    );
  } else if (screen.name === 'exits' && exitsAvailable) {
    sheet = <ExitsScreen ref={sheetRef} floorId={shownFloorId} exits={campus.floors.get(shownFloorId)?.exits ?? []} signedOff={campus.manifest.exitsSignOff!} onBack={() => history.back()} />;
  } else if (screen.name === 'nav' && nav && dest) {
    const progress = tour && tourStop !== undefined && stops[tourStop]?.roomId === dest.id ? tourProgress(stops, tourStop) : null;
    const nextStop = progress?.next !== null && progress ? findPickable(stops[progress.next].roomId) : null;
    navProps = {
      steps: nav.steps,
      ui,
      mode: activeMode,
      arSupported: arAvailable,
      cameraSupported: cameraAvailable,
      onModeChange: changeMode,
      speed,
      onSpeedChange: setSpeed,
      onHoldStart: holdStart,
      onHoldEnd: holdEnd,
      onNext: next,
      onBack: back,
      trackLength: nav.track.length,
      routeTimeS: nav.route.timeS,
      scrubberRef,
      ringRef,
      ...(hasSteps ? { stepFree: { on: stepFree, onChange: changeStepFree } } : {}),
      ...(kiosk ? { phoneLink: phoneLink() } : {}),
      onScrub: (m) => engine.state.setDistance(m),
      onScrubbing: (active) => {
        scrubbing.current = active;
        if (active) resumeFollow();
      },
      destinationName: roomTitle(dest),
      onSomewhereElse: kiosk ? startOver : () => navigate({ name: 'home', from: dest.id }),
      auto: {
        status: auto.status,
        warning: auto.warning,
        steps: auto.info.steps,
        uncertaintyM: auto.info.uncertaintyM,
        onAllow: () => void requestMotionPermission().then((ok) => (ok ? auto.retry() : (changeMode('steps'), setToast('Motion sensors are off for this site, so Steps is on instead')))),
        onScan: () => setScanFor('lost'),
      },
      ar: { stickerLabel: start?.kind === 'qr' && ui.atStart ? start.qr.label : null, starting: arStarting, onStart: startAr },
      cameraGuide: { onShow: () => setFullMap(false) },
      detours: nav.detours.map((c) => ({ id: c.id, reason: c.reason, until: untilText(c, clock) })),
      ...(progress && tour
        ? {
            tour: {
              name: tour.name,
              stop: progress.stop,
              of: progress.of,
              ...(stops[tourStop!].note ? { note: stops[tourStop!].note } : {}),
              ...(nextStop ? { nextName: roomTitle(nextStop), onNext: () => navigate({ name: 'nav', from: dest.id, to: nextStop.id, tour: tour.id, stop: progress.next! }) } : {}),
            },
          }
        : {}),
    };
    sheet = layout && <layout.Directions sheetRef={sheetRef} {...navProps} />;
  } else if (noStepFreeRoute) {
    sheet = (
      <Message
        ref={sheetRef}
        title="No step-free route"
        text="There’s no way there without stairs or steps on this map. You can see the route with stairs, or choose another destination."
        primary={{ label: 'Show the route with stairs', onClick: () => changeStepFree(false) }}
        secondary={{ label: 'Choose another destination', onClick: () => navigate({ name: 'home', from: fromRef }, true) }}
      />
    );
  } else if (screen.name === 'nav') {
    sheet = (
      <Message
        ref={sheetRef}
        title="No route found"
        text="There’s no way between these two places on the map (a corridor may be closed)."
        primary={{ label: 'Choose another destination', onClick: () => navigate({ name: 'home', from: fromRef }, true) }}
      />
    );
  } else if (screen.name === 'to' && dest) {
    sheet = (
      <PickStart
        ref={sheetRef}
        destination={dest}
        rooms={pickableRooms}
        favourite={favourites.includes(dest.id)}
        onToggleFavourite={show.recents ? () => flipFavourite(dest) : undefined}
        onShare={show.share ? () => void share(dest) : undefined}
        onScan={() => setScanFor('start')}
        onPickStart={(room) => {
          if (!kiosk) setRecents(addRecent(dest.id));
          morphTo(null, () => navigate({ name: 'nav', from: room.id, to: dest.id }));
        }}
      />
    );
  } else {
    const hereLabel = start ? (start.kind === 'qr' ? start.qr.label : `Next to ${roomTitle(start.room)}`) : null;
    notices = {
      onPick: goTo,
      ...(examToday && (examHalls.length || campus.manifest.exam?.message)
        ? { examDay: { ...(campus.manifest.exam?.message ? { message: campus.manifest.exam.message } : {}), halls: examHalls, ...(features.examLookup && cloudConfigured() ? { onSeat: () => navigate({ name: 'exam' }) } : {}) } }
        : {}),
      events: eventsNow.map((e) => ({ id: e.id, name: e.name, onOpen: () => navigate({ name: 'tours' }) })),
      closures: closuresNow.map((c) => `${c.reason}, ${floorName(campus, c.floorId)} (${untilText(c, clock)})`),
    };
    sheet = layout && (
      <layout.Home
        key={visit}
        sheetRef={sheetRef}
        campusName={campus.manifest.name}
        nextClass={nextClass()}
        rooms={pickableRooms.filter((r) => r.id !== (start?.kind === 'room' ? start.room.id : ''))}
        presets={campus.manifest.presets ?? defaultPresets}
        hereLabel={hereLabel}
        offlineReady={mapStatus.offlineReady}
        favourites={favourites}
        recents={recents}
        onPreset={goToPreset}
        onToggleFavourite={flipFavourite}
        onScan={() => setScanFor('start')}
        {...notices}
      />
    );
  }

  // --- The map's buttons, and what is behind More ---
  const behind = (part: MorePart) => !!layout?.more.has(part);
  const floors = { campus, shownFloorId, youFloorId: track ? youFloor : (here?.floorId ?? null), onPick: (id: string) => setViewFloor(id === (youFloor ?? here?.floorId) ? null : id) };
  const gpsOffered = outdoorShown && !!campus.manifest.gps && !PREVIEW;
  const setThreeD = (on: boolean) => changeCamera({ ...camera, threeD: on });
  const onCompass = () => {
    if (camera.mode === 'free') return mapRef.current?.resetNorth();
    if (camera.mode !== 'north') turnedBefore.current = camera.mode;
    changeCamera({ ...camera, mode: camera.mode === 'north' ? turnedBefore.current : 'north' });
  };
  const overview = () => mapRef.current?.overview();
  const tripRoom = screen.name === 'nav' || screen.name === 'to' ? dest : null;
  const trip = (): { title: string; items: MoreItem[] } | null => {
    if (!tripRoom) return behind('scan') && home ? { title: start?.kind === 'qr' ? start.qr.label : 'Where are you?', items: [{ id: 'scan', label: start ? 'Scan another sticker' : 'Scan a sticker', icon: <ScanIcon />, onClick: () => setScanFor('start') }] } : null;
    const starred = favourites.includes(tripRoom.id);
    return {
      title: `To ${roomTitle(tripRoom)}`,
      items: [
        ...(nav && behind('lost') ? [{ id: 'lost', label: 'I’m lost', icon: <ScanIcon />, onClick: () => setScanFor('lost') }] : []),
        ...(nav && behind('overview') ? [{ id: 'overview', label: 'Overview', icon: <OverviewIcon />, onClick: overview }] : []),
        ...(show.share ? [{ id: 'share', label: 'Share', icon: <ShareIcon />, hint: 'Share this destination', onClick: () => void share(tripRoom) }] : []),
        ...(show.recents ? [{ id: 'favourite', label: 'Favourite', icon: <StarIcon filled={starred} />, on: starred, onClick: () => flipFavourite(tripRoom) }] : []),
        ...(fx.xray && track && routeFloors(track).length > 1 ? [{ id: 'xray', label: 'X-ray view', hint: 'The route through every floor, without walls', icon: <LayersIcon />, onClick: () => setXrayOpen(true) }] : []),
        ...(nav && voices?.length && !PREVIEW ? [{ id: 'voice', label: 'Voice guidance', icon: <SpeakerIcon on={display.voice} />, on: display.voice, onClick: () => setDisplay({ voice: !display.voice }) }] : []),
        ...(nav && hasSteps ? [{ id: 'step-free', label: 'Step-free route', hint: 'Avoid stairs and steps (elevators and ramps only)', icon: <StepFreeIcon />, on: stepFree, onClick: () => changeStepFree(!stepFree) }] : []),
      ],
    };
  };
  const askSensors = camera.mode === 'facing' && sensors.status === 'needs-permission';
  const topOffset = padTop + (askSensors ? 56 : 0);
  const facingNote = camera.mode !== 'facing' ? null : sensors.status === 'denied' ? 'Motion access off: using Route-up' : sensors.status === 'no-data' ? 'No motion sensors: using Route-up' : null;

  return (
    <main data-faded={faded || undefined} className="app-screen overflow-hidden bg-[var(--map-background)] font-[family-name:var(--ui-font)]">
      <Suspense fallback={null}>
        <MapView
          ref={mapRef}
          scene={scene}
          theme={theme}
          track={track}
          here={here}
          engine={engine}
          destRoomId={toId}
          keepRoomsForStep={keepRoomsForStep}
          reducedMotion={reducedMotion}
          padTop={padTop}
          padBottom={attractFloor ? 0 : sheetHeight}
          cameraMode={effectiveCamera}
          threeD={threeD}
          padLeft={attractFloor ? 0 : sheetLeft}
          still={kiosk}
          covered={!!stackChange}
          orbit={orbit}
          focusRoomId={previewId}
          fly={fx.morph || fx.searchPreview}
          arrivalFx={fx.arrival}
          onReady={() => setMapReady(true)}
          onFollowChange={setFollowing}
          onBearingChange={onBearing}
          onScaleChange={setPxPerMeter}
          facingHeading={() => sensors.filter.heading}
          isWalking={sensors.isWalking}
          halo={auto.haloM}
          gps={gps.status === 'on' && outdoorShown ? { point: gps.point, accuracyM: gps.accuracyM } : null}
        />
      </Suspense>
      {!mapReady && <MapLoading />}
      {stackChange && track && !cameraShown && !ar && (
        <Suspense fallback={null}>
          <FloorStack key={`${stackChange.from}>${stackChange.to}`} campus={campus} theme={theme} track={track} from={stackChange.from} to={stackChange.to} bearingDeg={mapRef.current?.bearing() ?? 0} cover={{ left: sheetLeft, bottom: sheetHeight }} onDone={() => setStackChange(null)} />
        </Suspense>
      )}

      {devPanel && fromRef && toId && (
        <DevPanel
          rooms={pickableRooms}
          stickers={allStickers(campus)}
          startId={fromRef}
          destId={toId}
          onChange={(s, d) => navigate({ name: 'nav', from: s, to: d }, true)}
          onRescan={stickerId ? () => anchorToSticker(stickerId) : undefined}
        />
      )}
      {layout && (
        <layout.MapPieces
          top={topOffset}
          bottom={sheetHeight + 12}
          following={following}
          more={<MoreButton onClick={() => setMoreOpen(true)} dot={behind('notices') && !!notices && hasNotices(notices)} />}
          floorChip={show.floorChip ? <FloorChip {...floors} /> : null}
          compass={show.compass ? <CompassButton ref={compassRef} mode={camera.mode} onClick={onCompass} /> : null}
          threeD={show.threeD ? <ThreeDButton on={camera.threeD} onChange={setThreeD} /> : null}
          gps={gpsOffered ? <GpsButton on={gpsOn} onChange={setGpsOn} /> : null}
          lost={nav ? <LostButton onClick={() => setScanFor('lost')} /> : null}
          view={nav ? <ViewButton following={following} onOverview={overview} onRecenter={() => mapRef.current?.recenter()} /> : null}
          scaleBar={show.scaleBar && pxPerMeter ? <ScaleBar pxPerMeter={pxPerMeter} /> : null}
        />
      )}
      {gpsOn && outdoorShown && gps.status !== 'on' && gps.status !== 'off' && (
        <p role="status" className="absolute left-3 z-[1000] max-w-[70%] rounded-full bg-[var(--ui-sheet)] px-3 py-1.5 text-xs text-[var(--ui-muted)] shadow-[var(--ui-shadow)]" style={{ bottom: sheetHeight + 70 }}>
          {gps.status === 'waiting' ? 'Finding you by GPS…' : gps.status === 'denied' ? 'Location is off for this site' : 'GPS not available here'}
        </p>
      )}
      {mapStatus.updateVersion !== null && !PREVIEW && (
        <div role="status" className="absolute inset-x-3 z-[1100] flex items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-text)] px-4 py-2 text-sm text-[var(--ui-sheet)] shadow-[var(--ui-shadow)]" style={{ top: padTop + 4 }} data-testid="new-map-banner">
          <span className="flex-1">New map available</span>
          <button type="button" className="min-h-11 rounded-full bg-[var(--ui-primary)] px-3 font-semibold text-[var(--ui-primary-text)]" onClick={() => location.reload()}>
            Update
          </button>
        </div>
      )}
      {themeNote && !PREVIEW && mapStatus.updateVersion === null && (
        <div role="status" className="absolute inset-x-3 z-[1100] flex items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-text)] px-4 py-2 text-sm text-[var(--ui-sheet)] shadow-[var(--ui-shadow)]" style={{ top: padTop + 4 }} data-testid="theme-note">
          <span className="flex-1">{themeNote}</span>
          <button type="button" className="min-h-11 rounded-full bg-[var(--ui-primary)] px-3 font-semibold text-[var(--ui-primary-text)]" onClick={dismissThemeNote}>
            OK
          </button>
        </div>
      )}

      {askSensors && (
        <button
          type="button"
          onClick={() => {
            askedSensors.current = true;
            sensors.requestPermission();
          }}
          className="absolute left-3 z-[1000] min-h-11 max-w-[70%] rounded-full bg-[var(--ui-primary)] px-4 py-2 text-left text-sm font-semibold text-[var(--ui-primary-text)] shadow-[var(--ui-shadow)]"
          style={{ top: padTop }}
        >
          Tap to let the map turn with your phone
        </button>
      )}

      {sheet}

      {kiosk && !PREVIEW && layout?.Kiosk && (
        <layout.Kiosk
          atHome={screen.name === 'home'}
          resetS={look.kioskResetS}
          campusName={campus.manifest.name}
          floors={[...campus.order].reverse()}
          calm={reducedMotion}
          attracting={attractFloor !== null}
          onStartOver={startOver}
          onAttract={setAttractFloor}
        />
      )}

      {achieved && (
        <p role="status" className="fade-in pointer-events-none absolute inset-x-6 z-[1500] flex items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-success-soft)] px-4 py-3 text-[var(--ui-success-text)] shadow-[var(--ui-shadow)]" style={{ top: padTop }} data-testid="achievement">
          <TrophyIcon />
          <span className="min-w-0">
            <span className="block text-sm">Achievement </span>
            <span className="block font-bold">{achieved}</span>
          </span>
        </p>
      )}
      {Splash && (
        <Splash
          onDone={() => {
            splashShown();
            setSplash(null);
          }}
        />
      )}

      <Suspense fallback={null}>
        {xrayOpen && track && <Xray campus={campus} theme={theme} track={track} destinationName={dest ? roomTitle(dest) : ''} reducedMotion={reducedMotion} onClose={() => setXrayOpen(false)} />}
        {displayOpen && displayRules.section && <DisplaySettings onClose={() => setDisplayOpen(false)} voices={voices} phoneReducesMotion={phoneReducesMotion} />}
        {moreOpen && (
          <MoreSheet
            onClose={() => setMoreOpen(false)}
            top={behind('notices') && notices && hasNotices(notices) ? <Notices {...notices} onPick={(r) => (setMoreOpen(false), goTo(r))} /> : null}
            trip={trip()}
            mode={behind('mode') && navProps && show.modeSwitch && !ui.arrived ? <ModeSwitch {...navProps} onPicked={() => setMoreOpen(false)} /> : null}
            steps={behind('steps') && navProps ? <StepList {...navProps} /> : null}
            floors={behind('floors') && show.floorChip && campus.order.length > 1 ? <FloorList {...floors} onPick={(id) => (setMoreOpen(false), floors.onPick(id))} /> : null}
            view={[
              ...(behind('threeD') && show.threeD ? [{ id: '3d', label: '3D view', icon: <span className="grid w-[22px] place-items-center font-bold" aria-hidden>3D</span>, on: camera.threeD, onClick: () => setThreeD(!camera.threeD) }] : []),
              ...(behind('gps') && gpsOffered ? [{ id: 'gps', label: 'My GPS position', icon: <GpsIcon />, on: gpsOn, onClick: () => setGpsOn((v) => !v) }] : []),
            ]}
            orientation={{ mode: camera.mode, facing: facingAvailable, note: facingNote, onChange: (m) => changeCamera({ ...camera, mode: m }) }}
            campus={campusLinks}
          />
        )}
      </Suspense>

      {toast && (
        <p role="status" aria-live="polite" className="absolute inset-x-6 z-[1500] break-all rounded-[var(--ui-button-radius)] bg-[var(--ui-text)] px-4 py-3 text-center text-sm text-[var(--ui-sheet)] shadow-[var(--ui-shadow)]" style={{ bottom: sheetHeight + 70 }}>
          {toast}
        </p>
      )}

      {/* Camera guide: the camera picture with the route on the floor ahead, while the phone is held up */}
      {cameraShown && track && (
        <Suspense fallback={<div className="fixed inset-0 z-[2400] bg-black" />}>
          <CameraGuide
            track={track}
            engine={engine}
            campus={campus}
            theme={theme}
            heading={() => sensors.filter.heading}
            tilt={tilt.read}
            isWalking={sensors.isWalking}
            destinationName={dest ? roomTitle(dest) : ''}
            reducedMotion={reducedMotion}
            tiltMap={display.tiltMap}
            pill={show.nextTurn}
            onStickerFix={onCameraFix}
            onOtherSticker={(id) => {
              // A sticker of this floor in view, but you're not on the route: route again from it (at most every 10 s).
              if (!toId || Date.now() - lastReroute.current < 10_000) return;
              lastReroute.current = Date.now();
              anchorToSticker(id);
              setToast('You’re off the route — finding the way from this sticker');
              navigate({ name: 'nav', from: `qr:${id}`, to: toId }, true);
            }}
            onShowMap={() => setFullMap(true)}
            onCameraFailed={(why) => {
              setMode('auto');
              setToast(why === 'denied' ? 'The camera is off for this site, so the map is shown instead' : 'The camera couldn’t start, so the map is shown instead');
            }}
          />
        </Suspense>
      )}

      {/* AR: the camera view with this on top (WebXR DOM overlay); hidden until a session runs */}
      <div ref={arRootRef} style={{ display: 'none' }} className="fixed inset-0 z-[3000]" data-testid="ar-root">
        {ar && ArView && track && (
          <ArView
            session={ar.session}
            campus={campus}
            theme={theme}
            reducedMotion={reducedMotion}
            anchor={ar.anchor}
            nav={{ track, engine }}
            destinationName={dest ? roomTitle(dest) : ''}
            tiltMap={display.tiltMap}
            pill={show.nextTurn}
            onScan={() => {
              scanAfterAr.current = true;
            }}
            arAllowedOn={(floorId) => guidanceForFloor(campus.manifest, floorId).ar}
            onArUnavailable={() => {
              arUnavailable.current = true;
              void ar.session.end().catch(() => {});
            }}
            onTrackingLost={(lost, headingDeg, withMap) => {
              setArLostWithMap(withMap);
              if (lost && headingDeg !== null) sensors.filter.anchorToHeading(headingDeg);
              setArLost(lost);
            }}
          />
        )}
        {ar && arLost && track && (
          <Suspense fallback={null}>
            <CameraGuide overlayOnly track={track} engine={engine} campus={campus} theme={theme} heading={() => sensors.filter.heading} tilt={tilt.read} isWalking={sensors.isWalking} destinationName={dest ? roomTitle(dest) : ''} reducedMotion={reducedMotion} tiltMap={display.tiltMap} pill={show.nextTurn} startWithMap={arLostWithMap} onStickerFix={onCameraFix} />
          </Suspense>
        )}
      </div>

      {scanFor && (
        <Suspense fallback={<div className="fixed inset-0 z-[2000] bg-black" />}>
          <Scanner
            title={scanFor === 'lost' ? 'Scan the nearest sticker' : scanFor === 'ar' ? 'Scan the sticker next to you' : 'Scan a sticker'}
            onScanned={onScanned}
            onClose={() => setScanFor(null)}
            onSearchInstead={() => {
              setScanFor(null);
              if (scanFor === 'lost') logEvent({ kind: 'lost', floor: shownFloorId });
              if (scanFor === 'lost' && toId) navigate({ name: 'to', roomId: toId }); // keep the destination
              else navigate({ name: 'home', from: null });
            }}
          />
        </Suspense>
      )}
    </main>
  );
}
