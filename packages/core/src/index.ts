// The "front door" of the core package.
// Anything exported here can be imported by the viewer and the studio with:
//   import { hello } from '@campus-nav/core'

/** A tiny placeholder function, just to prove the apps can reach core. */
export function hello(appName: string): string {
  return `Hello from core, ${appName}!`;
}

// The map data format (types + Zod checkers).
export * from './schema';

// Routing: build a graph from a floor, then find the shortest route with A*.
export * from './graph';
export * from './route';

// Turn instructions: split a route into steps people can follow.
export * from './steps';

// Measuring helpers (distance from a point to a path, middle of a shape).
export * from './geometry';

// Route position model: everything that moves along a route is "meters along the track".
export * from './track';

// Movement rules for Walk and Steps modes (the screen supplies the clock).
export * from './navigation';

// Placing a floor on the screen: largest size between the sheet and the buttons, flat or tilted.
export * from './fit';

// The look of the viewer (every visual value), plus label decluttering and wall geometry for 3D.
export * from './theme';
export * from './labels';
export * from './walls';
export * from './decor';
export * from './colors';

// The floors of a building above each other (floor change, X-ray) and Explore mode's achievements.
export * from './stack';
export * from './explore';

// Phone facing direction for the Facing camera mode (sticker + gyro + corridor + light compass).
export * from './heading';

// Auto mode: steps and turns from the motion sensors move the marker along the route.
export * from './motion';

// AR view: lining AR space up at a sticker, following the route, arrows on the floor (pure maths).
export * from './ar';

// Visitor search and shortcut buttons.
export * from './search';
export * from './presets';

// Studio editing: document, edits, walls, linter, undo/redo, export/import.
export * from './editor';

// Design Studio: theme presets, readability checks, controls and the demo route.
export * from './design';

// Whole campus: buildings placed on one map, floors linked by stairs / elevators / entrances,
// routes across them (journeys), the GPS link for outdoors, and sticker placement.
export * from './campus';
export * from './journey';
export * from './gps';
export * from './stickers';

// Section timetables, CSV imports (rooms, timetables, exam seating) and the files a publish uploads.
export * from './cloud';

// Several people on one campus and several campuses: merging, visual differences, checklist, practice floor.
export * from './team';

// Stickers to print (the PDF itself: '@campus-nav/core/print', loaded only when printing) and usage
// statistics: anonymous events from phones, the Studio dashboard, failed search → room alias.
export * from './print/select';
export * from './stats';

// Visitor extras: closures with end dates (routing goes around them while they last), event layers,
// tours, exam days and exits (shown, never routed to); voice guidance sentences and voice choice.
export * from './extras';
export * from './voice';

// Camera guidance: AR / Camera guide settings per campus, building and floor, readiness check, camera
// projection of the route, sticker pose from the picture, corridor snapping, raise-to-view, reminders.
export * from './guidance';
