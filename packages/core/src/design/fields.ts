// fields.ts — every theme value as a Design Studio control, grouped the way a non-coder thinks about
// the map. A test checks that every value in the theme has exactly one control here.
import { isBuiltInRoomType, roomStyle, type Theme } from '../theme';
import { RoomTypeIdSchema, RoomTypeSchema, type RoomType } from '../schema';

export type FieldControl =
  | { kind: 'color' }
  | { kind: 'number'; min: number; max: number; step: number; unit?: string }
  | { kind: 'boolean' }
  | { kind: 'text' }
  | { kind: 'font' }
  | { kind: 'shadow' }
  | { kind: 'dash' };

export interface ThemeField {
  path: string; // e.g. "route.color"
  label: string;
  help?: string;
  control: FieldControl;
}

export interface ThemeGroup {
  id: string;
  title: string;
  description: string;
  fields: ThemeField[];
  roomTypes?: boolean; // the group also shows the room type editor
  decorPresets?: boolean; // the group also shows the decoration preset editor
  advanced?: boolean; // collapsed by default
}

const color = (path: string, label: string, help?: string): ThemeField => ({ path, label, help, control: { kind: 'color' } });
const num = (path: string, label: string, min: number, max: number, step: number, unit?: string, help?: string): ThemeField => ({
  path,
  label,
  help,
  control: { kind: 'number', min, max, step, unit },
});
const bool = (path: string, label: string, help?: string): ThemeField => ({ path, label, help, control: { kind: 'boolean' } });
const px = (path: string, label: string, max: number, step = 0.5, help?: string) => num(path, label, 0, max, step, 'px', help);
const share = (path: string, label: string, help?: string) => num(path, label, 0, 1, 0.01, '', help);

export const themeGroups: ThemeGroup[] = [
  {
    id: 'general',
    title: 'Name',
    description: 'What this look is called.',
    fields: [{ path: 'name', label: 'Theme name', control: { kind: 'text' } }],
  },
  {
    id: 'map',
    title: 'Floor & background',
    description: 'The building slab and everything around it.',
    fields: [
      color('map.background', 'Outside the building'),
      color('map.floor', 'Floor and corridors'),
      color('map.floorOutline', 'Floor edge'),
      num('map.floorMarginM', 'Floor margin around the rooms', 0, 15, 0.5, 'm'),
    ],
  },
  {
    id: 'rooms',
    title: 'Rooms',
    description: 'Colour, height and icon for each kind of room. Add your own kinds (e.g. Gym).',
    roomTypes: true,
    fields: [
      px('rooms.outlineWidthPx', 'Outline width', 6, 0.5),
      share('rooms.fillOpacity', 'Fill strength (2D)'),
      share('rooms.extrusionOpacity', 'Block strength (3D)'),
      bool('rooms.verticalGradient', 'Soft shading on 3D blocks'),
    ],
  },
  {
    id: 'decor',
    title: 'Decoration',
    description: 'Lawns, pillars, parking and other blocks that are only for looks. Blocks follow their preset unless you changed them on the map.',
    decorPresets: true,
    fields: [num('decor.flatThicknessM', 'Thickness of flat blocks on top of rooms (3D)', 0, 0.5, 0.01, 'm')],
  },
  {
    id: 'labels',
    title: 'Room labels',
    description: 'The room numbers on the map.',
    fields: [
      color('labels.color', 'Text colour'),
      color('labels.haloColor', 'Halo colour', 'The outline around the text that keeps it readable on any room colour.'),
      px('labels.haloWidthPx', 'Halo width', 6),
      { path: 'labels.fontFamily', label: 'Font', control: { kind: 'font' } },
      px('labels.fontSizePx', 'Text size', 24, 0.5),
      num('labels.fontWeight', 'Boldness', 100, 900, 100),
      bool('labels.showIcons', 'Show room icons'),
      px('labels.minPxPerMeter', 'Hide labels when zoomed out past', 20, 0.5, 'Pixels per meter: higher hides labels earlier.'),
      px('labels.paddingPx', 'Space between labels', 20, 1),
    ],
  },
  {
    id: 'walls',
    title: 'Walls',
    description: 'Lines in 2D, thin blocks in 3D.',
    fields: [
      color('walls.color', 'Wall colour'),
      px('walls.width2dPx', 'Line width (2D)', 8, 0.5),
      num('walls.heightM', 'Height (3D)', 0, 4, 0.1, 'm'),
      num('walls.thicknessM', 'Thickness (3D)', 0, 0.6, 0.01, 'm'),
    ],
  },
  {
    id: 'route',
    title: 'Route',
    description: 'The line people follow and the destination pin.',
    fields: [
      color('route.color', 'Route colour'),
      px('route.widthPx', 'Route width', 20),
      color('route.casingColor', 'Edge colour', 'A wider line drawn under the route so it stands out.'),
      px('route.casingWidthPx', 'Edge width', 30),
      share('route.opacity', 'Route strength'),
      color('route.stepColor', 'Current step colour'),
      px('route.stepWidthPx', 'Current step width', 20),
      color('route.flowColor', 'Moving dashes colour'),
      px('route.flowWidthPx', 'Moving dashes width', 10),
      { path: 'route.flowDash', label: 'Dash and gap length', control: { kind: 'dash' } },
      num('route.flowSpeed', 'Dash speed', 0, 5, 0.1, '/s', '0 stops the dashes.'),
      color('route.destinationColor', 'Destination pin'),
      px('route.destinationRadiusPx', 'Destination pin size', 20),
      color('route.destinationStroke', 'Destination pin edge'),
    ],
  },
  {
    id: 'marker',
    title: 'You-are-here marker',
    description: 'The dot and the cone showing which way you face.',
    fields: [
      color('marker.color', 'Dot colour'),
      color('marker.ringColor', 'Ring colour'),
      px('marker.ringWidthPx', 'Ring width', 8),
      px('marker.dotSizePx', 'Dot size', 40, 1),
      color('marker.coneColor', 'Cone colour'),
      share('marker.coneOpacity', 'Cone strength'),
      num('marker.coneAngleDeg', 'Cone width', 10, 180, 1, '°'),
      px('marker.coneSizePx', 'Cone length', 160, 1),
      share('marker.haloOpacity', 'Auto mode halo strength'),
      { path: 'marker.shadow', label: 'Shadow', control: { kind: 'shadow' } },
      num('marker.headingRate', 'Cone turning speed', 1, 30, 0.5),
    ],
  },
  {
    id: 'outdoor',
    title: 'Outdoors and buildings',
    description: 'The campus grounds, walkways between buildings, buildings seen from outside, and the GPS dot.',
    fields: [
      color('outdoor.ground', 'Grounds'),
      color('outdoor.path', 'Walkways'),
      color('outdoor.pathOutline', 'Walkway edge'),
      num('outdoor.pathWidthPx', 'Walkway width', 2, 30, 1, 'px'),
      color('outdoor.building', 'Buildings'),
      color('outdoor.buildingOutline', 'Building edge'),
      num('outdoor.buildingHeightM', 'Building height in 3D', 0, 30, 0.5, 'm'),
      share('outdoor.contextOpacity', 'Surroundings seen from inside'),
      color('outdoor.gpsColor', 'GPS dot'),
      share('outdoor.gpsAccuracyOpacity', 'GPS accuracy circle'),
    ],
  },
  {
    id: 'fading',
    title: 'Fading far rooms',
    description: 'Rooms away from you fade so the way ahead stands out.',
    fields: [
      num('fading.distanceM', 'Fade rooms further than', 0, 60, 1, 'm'),
      share('fading.opacity', 'Faded strength'),
      num('fading.transitionMs', 'Fade time', 0, 2000, 50, 'ms'),
    ],
  },
  {
    id: 'light',
    title: '3D light',
    description: 'Lighting on the 3D blocks.',
    fields: [
      color('map.light.color', 'Light colour'),
      share('map.light.intensity', 'Brightness'),
      num('map.light.azimuthDeg', 'Comes from (direction)', 0, 359, 1, '°'),
      num('map.light.altitudeDeg', 'Height of the light', 0, 90, 1, '°'),
    ],
  },
  {
    id: 'ui',
    title: 'Panels & buttons',
    description: 'The sheet at the bottom, the buttons and the directions text.',
    fields: [
      { path: 'ui.fontFamily', label: 'Font', control: { kind: 'font' } },
      color('ui.sheet', 'Panel background'),
      color('ui.surface', 'Button background'),
      color('ui.text', 'Text'),
      color('ui.textMuted', 'Grey text'),
      color('ui.primary', 'Main colour'),
      color('ui.primaryText', 'Text on main colour'),
      color('ui.primarySoft', 'Light main colour'),
      color('ui.border', 'Borders'),
      color('ui.success', 'Arrived colour'),
      color('ui.successSoft', 'Arrived background'),
      color('ui.successText', 'Arrived text'),
      color('ui.warning', 'Warning background'),
      color('ui.warningText', 'Warning text'),
      px('ui.radiusPx', 'Panel corner roundness', 40, 1),
      px('ui.buttonRadiusPx', 'Button corner roundness', 30, 1),
      { path: 'ui.shadow', label: 'Panel shadow', control: { kind: 'shadow' } },
      px('ui.instructionSizePx', 'Directions text size', 32, 1),
    ],
  },
  {
    id: 'extras',
    title: 'Closures, events & exits',
    description: 'Closed corridors, today\'s event places, tour stops and exits on the visitor map.',
    fields: [
      color('extras.closureColor', 'Closed corridors'),
      px('extras.closureWidthPx', 'Closed corridor line width', 16, 0.5),
      share('extras.closureAreaOpacity', 'Closed area strength'),
      color('extras.eventColor', 'Event places'),
      { path: 'extras.eventIcon', label: 'Event place icon', help: 'An emoji, or empty for none.', control: { kind: 'text' } },
      color('extras.tourColor', 'Tour stops'),
      color('extras.exitColor', 'Exits and safety equipment'),
      { path: 'extras.exitIcons.exit', label: 'Emergency exit icon', control: { kind: 'text' } },
      { path: 'extras.exitIcons.assembly', label: 'Assembly point icon', control: { kind: 'text' } },
      { path: 'extras.exitIcons.extinguisher', label: 'Fire extinguisher icon', control: { kind: 'text' } },
      { path: 'extras.exitIcons.first-aid', label: 'First-aid icon', control: { kind: 'text' } },
      { path: 'extras.exitIcons.alarm', label: 'Fire alarm icon', control: { kind: 'text' } },
    ],
    advanced: true,
  },
  {
    id: 'access',
    title: 'Large text',
    description: 'How much bigger everything written gets when a visitor picks Large or Largest text.',
    fields: [num('access.largeTextScale', 'Large text', 1, 2, 0.05, '×'), num('access.largestTextScale', 'Largest text', 1, 3, 0.05, '×')],
    advanced: true,
  },
  {
    id: 'effects',
    title: 'Effects',
    description: 'Speeds and sizes of the effects. Which ones phones show is set under Interface.',
    fields: [
      num('effects.splashMs', 'Splash time', 300, 3000, 100, 'ms'),
      num('effects.heroTurnDegPerS', 'Home: campus turning', 0, 30, 0.5, '° per second'),
      num('effects.heroPitchDeg', 'Home: campus tilt', 0, 75, 1, '°'),
      num('effects.springMs', 'Chips and cards coming in', 0, 1500, 50, 'ms'),
      num('effects.morphMs', 'Search result turning into the destination', 0, 1000, 20, 'ms'),
      num('effects.flyMs', 'Map gliding to a room', 0, 3000, 50, 'ms'),
      num('effects.liftM', 'Rooms rise by', 0, 10, 0.5, 'm'),
      num('effects.glassOpacity', 'Glass sheet: at least this solid', 0.4, 1, 0.02, '', 'It gets more solid by itself where text would be hard to read.'),
      px('effects.glassBlurPx', 'Glass sheet: blur', 40, 1),
      px('effects.turnArrowPx', 'Turn arrow', 120, 2),
      px('effects.ringPx', 'Progress ring', 120, 2),
      num('effects.stackMs', 'Floor change time', 500, 6000, 100, 'ms'),
      num('effects.stackGapM', 'Floors apart', 0, 40, 1, 'm'),
      num('effects.stackTiltDeg', 'Floor stack tilt', 20, 80, 1, '°'),
      num('effects.arrivalMs', 'Arrival rise time', 0, 4000, 50, 'ms'),
      px('effects.ripplePx', 'Arrival ripple', 400, 10),
      share('effects.soundVolume', 'Sound volume'),
      num('effects.kioskTextScale', 'Kiosk text size', 1, 4, 0.1, '×'),
      num('effects.kioskAttractS', 'Kiosk idle loop: each picture', 3, 60, 1, 's'),
    ],
    advanced: true,
  },
  {
    id: 'layout',
    title: 'Text and spacing scale',
    description: 'The four text sizes and the spacing of each density. Which density phones use is set under Interface.',
    fields: [
      px('layout.captionPx', 'Small print', 20, 1),
      px('layout.bodyPx', 'Secondary text', 24, 1),
      px('layout.strongPx', 'Rows and buttons', 28, 1),
      px('layout.titlePx', 'Headings', 40, 1),
      num('layout.largeInstructionScale', 'Large instruction text', 1, 2, 0.05, '×'),
      num('layout.controlPx', 'Round map buttons', 44, 72, 4, 'px'),
      num('layout.controlsFadeOpacity', 'Map buttons while walking', 0.1, 1, 0.05),
      num('layout.controlsFadeMs', 'Fade time', 0, 3000, 50, 'ms'),
      px('layout.density.compact.padPx', 'Compact: edges', 32, 4),
      px('layout.density.compact.gapPx', 'Compact: gaps', 24, 4),
      num('layout.density.compact.rowPx', 'Compact: rows', 44, 80, 4, 'px'),
      num('layout.density.compact.actionPx', 'Compact: main buttons', 44, 96, 4, 'px'),
      px('layout.density.comfortable.padPx', 'Comfortable: edges', 32, 4),
      px('layout.density.comfortable.gapPx', 'Comfortable: gaps', 24, 4),
      num('layout.density.comfortable.rowPx', 'Comfortable: rows', 44, 80, 4, 'px'),
      num('layout.density.comfortable.actionPx', 'Comfortable: main buttons', 44, 96, 4, 'px'),
      px('layout.density.spacious.padPx', 'Spacious: edges', 32, 4),
      px('layout.density.spacious.gapPx', 'Spacious: gaps', 24, 4),
      num('layout.density.spacious.rowPx', 'Spacious: rows', 44, 80, 4, 'px'),
      num('layout.density.spacious.actionPx', 'Spacious: main buttons', 44, 96, 4, 'px'),
    ],
    advanced: true,
  },
  {
    id: 'ar',
    title: 'AR arrows',
    description: 'Arrows drawn on the real floor through the camera (phones that support AR).',
    fields: [
      color('ar.arrowColor', 'Arrow colour'),
      share('ar.arrowOpacity', 'Arrow strength'),
      num('ar.arrowSizeM', 'Arrow size', 0.2, 2, 0.05, 'm'),
      num('ar.arrowSpacingM', 'Gap between arrows', 0.3, 5, 0.1, 'm'),
      num('ar.aheadM', 'Show arrows this far ahead', 3, 40, 1, 'm', '15–20 m reads best.'),
      share('ar.fadeShare', 'Fade at the far end'),
      color('ar.turnColor', 'Turn marker colour'),
      num('ar.turnSizeM', 'Turn marker size', 0.3, 3, 0.05, 'm'),
      color('ar.destinationColor', 'Destination pin colour'),
      num('ar.destinationHeightM', 'Destination pin height', 0, 3, 0.1, 'm'),
      num('ar.floorLiftM', 'Lift above the floor', 0, 0.2, 0.005, 'm', 'A little lift stops flicker.'),
      num('ar.wallHeightM', 'Wall height for hiding arrows', 0, 6, 0.1, 'm'),
      num('ar.pulseSpeed', 'Ripple speed', 0, 3, 0.1, '/s', '0 keeps the arrows still.'),
    ],
  },
  {
    id: 'cameraGuide',
    title: 'Camera guide',
    description: 'The soft path and arrows over the camera picture on phones without AR. Keep it gentle: the position is estimated.',
    fields: [
      color('cameraGuide.pathColor', 'Path colour'),
      share('cameraGuide.pathOpacity', 'Path strength'),
      num('cameraGuide.pathWidthM', 'Path width', 0.2, 3, 0.05, 'm'),
      color('cameraGuide.edgeColor', 'Path edge colour'),
      color('cameraGuide.arrowColor', 'Arrow colour'),
      share('cameraGuide.arrowOpacity', 'Arrow strength'),
      num('cameraGuide.arrowSizeM', 'Arrow size', 0.2, 2, 0.05, 'm'),
      num('cameraGuide.arrowSpacingM', 'Gap between arrows', 0.5, 6, 0.1, 'm'),
      num('cameraGuide.aheadM', 'Show the path this far ahead', 3, 40, 1, 'm'),
      color('cameraGuide.turnColor', 'Turn colour'),
      color('cameraGuide.destinationColor', 'Destination colour'),
      num('cameraGuide.lookUpAfterS', '"Look up" reminder after', 5, 300, 5, 's'),
      num('cameraGuide.stairsWarnM', '"Stairs ahead" warning at', 2, 40, 1, 'm'),
    ],
    advanced: true,
  },
  {
    id: 'tiltMap',
    title: 'Tilt-down mini map',
    description: 'AR and Camera guide: the round map that rises from the floor when the phone points down, and the “next turn” pill. Rooms, labels and the marker follow their own sections.',
    fields: [
      num('tiltMap.sizeShare', 'Map size (share of the screen width)', 0.4, 0.95, 0.01),
      num('tiltMap.radiusM', 'Meters shown ahead', 5, 80, 1, 'm'),
      num('tiltMap.markerY', 'Your place on the map (0 top, 1 bottom)', 0.4, 0.85, 0.01),
      color('tiltMap.background', 'Glass colour'),
      share('tiltMap.backgroundOpacity', 'Glass strength'),
      share('tiltMap.roomOpacity', 'Rooms strength'),
      color('tiltMap.borderColor', 'Rim colour'),
      px('tiltMap.borderWidthPx', 'Rim width', 12),
      color('tiltMap.glowColor', 'Glow colour'),
      px('tiltMap.glowPx', 'Glow size', 100, 1),
      share('tiltMap.glowOpacity', 'Glow strength'),
      color('tiltMap.routeColor', 'Route ahead'),
      color('tiltMap.routeCasingColor', 'Route outline'),
      px('tiltMap.routeWidthPx', 'Route width', 20),
      share('tiltMap.doneOpacity', 'Walked part strength'),
      color('tiltMap.turnColor', 'Next turn colour'),
      px('tiltMap.dotSizePx', 'Your dot size', 40, 1),
      px('tiltMap.coneSizePx', 'Facing cone size', 160, 1),
      color('tiltMap.pillBackground', '“Next turn” pill'),
      color('tiltMap.pillText', '“Next turn” text'),
      color('tiltMap.pillIconBackground', '“Next turn” icon background'),
      color('tiltMap.pillIcon', '“Next turn” icon'),
      color('tiltMap.dimColor', 'Tint over the camera picture'),
      share('tiltMap.dimOpacity', 'Tint strength'),
      px('tiltMap.blurPx', 'Camera picture blur', 60, 1, 'In AR the picture is only tinted: the phone draws it itself.'),
      num('tiltMap.showBelowDeg', 'Show when pointing down more than', 30, 85, 1, '°'),
      num('tiltMap.holdMs', '…for', 0, 2000, 20, 'ms'),
      num('tiltMap.hideAboveDeg', 'Hide when raised above', 10, 80, 1, '°', 'Keep this well under the angle above, so the map never flickers.'),
      num('tiltMap.unfoldFromDeg', 'Lies this flat before it rises', 0, 89, 1, '°'),
      num('tiltMap.unfoldMs', 'Unfold time', 0, 3000, 20, 'ms'),
      num('tiltMap.fadeMs', 'Fade time with “Reduce motion”', 0, 3000, 10, 'ms'),
      num('tiltMap.routeDrawMs', 'Route draws itself in', 0, 5000, 50, 'ms'),
      num('tiltMap.pulseMs', 'Marker pulse time', 0, 5000, 50, 'ms'),
      num('tiltMap.vibrateMs', 'Vibration when it appears (0 = none)', 0, 100, 1, 'ms'),
    ],
    advanced: true,
  },
  {
    id: 'camera',
    title: 'Camera & motion',
    description: 'How the map zooms, tilts and follows you. Small changes go a long way.',
    advanced: true,
    fields: [
      px('camera.followPxPerMeter', 'Zoom while walking', 60, 1, 'Pixels per meter.'),
      px('camera.minPxPerMeter', 'Furthest zoom out', 10, 0.5),
      px('camera.maxPxPerMeter', 'Closest zoom in', 200, 1),
      share('camera.minFitShare', 'Smallest floor size', 'How small a floor can be zoomed out, compared with filling the screen.'),
      num('camera.lookAheadM', 'Look ahead', 0, 20, 0.5, 'm'),
      share('camera.lookAheadShare', 'How much to look ahead'),
      share('camera.markerScreenY', 'Marker height on screen', '0 = top, 1 = bottom.'),
      num('camera.positionRate', 'Follow speed', 0.5, 20, 0.5),
      num('camera.bearingRate', 'Turning speed (Route-up)', 0.5, 20, 0.5),
      num('camera.facingRate', 'Turning speed (Facing, standing)', 0.5, 20, 0.5),
      num('camera.facingWalkingRate', 'Turning speed (Facing, walking)', 0.2, 10, 0.1),
      num('camera.facingDeadbandDeg', 'Ignore wobble under', 0, 15, 0.5, '°'),
      num('camera.facingPitchDeg', 'Tilt in Facing', 0, 85, 1, '°'),
      num('camera.northUpPitchDeg', 'Tilt in North-up', 0, 85, 1, '°'),
      num('camera.headingUpPitchDeg', 'Tilt in Route-up', 0, 85, 1, '°'),
      num('camera.threeDPitchDeg', 'Tilt in 3D', 0, 85, 1, '°'),
      px('camera.overviewPaddingPx', 'Overview margin', 100, 1),
      num('camera.transitionMs', 'Camera move time', 0, 3000, 50, 'ms'),
    ],
  },
];

/** Every control's path, in order. */
export const themeFieldPaths = (): string[] => themeGroups.flatMap((g) => g.fields.map((f) => f.path));

/** Reads a value by its dotted path, e.g. "map.light.color". */
export function getThemeValue(theme: Theme, path: string): unknown {
  return path.split('.').reduce<unknown>((v, key) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined), theme);
}

/** A copy of the theme with one value changed (only the objects along the path are copied). */
export function setThemeValue(theme: Theme, path: string, value: unknown): Theme {
  const keys = path.split('.');
  const set = (obj: unknown, i: number): unknown => {
    const o = (obj && typeof obj === 'object' ? obj : {}) as Record<string, unknown>;
    return { ...o, [keys[i]]: i === keys.length - 1 ? value : set(o[keys[i]], i + 1) };
  };
  return set(theme, 0) as Theme;
}

/** Fonts that need no download (system fonts), for the font pickers. */
export const fontChoices: { label: string; value: string }[] = [
  { label: 'System (default)', value: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { label: 'Rounded', value: 'ui-rounded, "SF Pro Rounded", "Nunito", "Trebuchet MS", system-ui, sans-serif' },
  { label: 'Classic serif', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Clean sans', value: '"Helvetica Neue", Arial, sans-serif' },
  { label: 'Condensed', value: '"Arial Narrow", "Roboto Condensed", sans-serif-condensed, sans-serif' },
  { label: 'Monospace', value: 'ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace' },
];

/** Suggested icons for room types (emoji: they need no downloads). */
export const iconChoices = ['', '🧪', '🚻', '🍴', '📚', '🚪', '↕', '⇅', '💻', '🏀', '🎭', '🎵', '🩺', '🙏', '☕', '🖨', '🅿', '🔬', '🎨', '🏛', '⭐', 'ℹ', '🌳', '🌷', '⛲', '🎤', '🪑', '🚲', '📍'];

/** Plain names for the built-in room types. */
export const builtInRoomTypeNames: Record<RoomType, string> = {
  classroom: 'Classroom',
  lab: 'Lab',
  office: 'Office',
  restroom: 'Restroom',
  canteen: 'Canteen',
  library: 'Library',
  hall: 'Hall',
  stairs: 'Stairs',
  elevator: 'Lift / elevator',
  entrance: 'Entrance',
  other: 'Other',
};

/** What a room type is called: the built-in name, the campus's own name, or the id. */
export function roomTypeName(theme: Theme, id: string): string {
  return (builtInRoomTypeNames as Record<string, string>)[id] ?? theme.rooms.types[id]?.name ?? id;
}

/** Every room type to choose from: built-ins first, then the campus's own kinds. */
export function roomTypeChoices(theme: Theme): { id: string; name: string; icon: string; custom: boolean }[] {
  const ids = [...RoomTypeSchema.options, ...Object.keys(theme.rooms.types).filter((id) => !isBuiltInRoomType(id))];
  return ids.map((id) => ({ id, name: roomTypeName(theme, id), icon: roomStyle(theme, id).icon, custom: !isBuiltInRoomType(id) }));
}

/** A free id for a new campus room kind, from its name ("Prayer room" → "prayer-room"). */
export function newRoomTypeId(theme: Theme, name: string): string {
  return freeId(name, (id) => !!theme.rooms.types[id]);
}

/** A free id for a new decoration preset ("Flower bed" → "flower-bed"). */
export function newDecorPresetId(theme: Theme, name: string): string {
  return freeId(name, (id) => !!theme.decor.presets[id]);
}

function freeId(name: string, taken: (id: string) => boolean): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 28) || 'kind';
  let id = base;
  for (let n = 2; taken(id) || RoomTypeIdSchema.safeParse(id).success === false; n++) id = `${base}-${n}`;
  return id;
}
