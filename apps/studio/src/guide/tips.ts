// tips.ts — what each tool and tab is for, for people who have never drawn a map.
import type { Tool } from '../map/StudioMap';
import type { TipText } from './Tip';

export const TOOL_TIPS: Partial<Record<Tool, TipText>> = {
  select: { title: 'Select / move', text: 'Click anything to see and change it on the right; drag to move it. Drag over empty space to select a whole group, Shift + click to add more.', example: 'Hold Space and drag to move the map. Press ? for all shortcuts.' },
  measure: { title: 'Measure', text: 'Click points to measure a distance in meters. Click the first point again to get the area.', example: 'Nothing is saved: it is only for checking.' },
  calibrate: { title: 'Calibrate', text: 'Tells the Studio how big the plan really is. Do this once, before drawing.', example: 'Measure one corridor wall with a tape, click its two ends, type the length.' },
  room: { title: 'Room', text: 'Click each corner of a room. Click the first corner again to finish, then type its number.', example: 'Stairs and lifts are rooms too: choose that type.' },
  path: { title: 'Path', text: 'Click along the middle of the corridors. Routes follow these lines.', example: 'Start on an existing line to join it. Enter ends the path.' },
  door: { title: 'Door', text: 'Joins a room to the corridor. The Studio suggests doors; accept them or click a wall yourself.', example: 'Every room needs at least one.' },
  landmark: { title: 'Landmark', text: 'Names something people can see, used in the directions.', example: '“Turn left at the water cooler.”' },
  sticker: { title: 'QR sticker', text: 'Click the wall where the sticker will hang. Scanning it tells a phone where it is and which way it faces.', example: 'Good spots: by the stairs, at entrances, where corridors meet.' },
  decor: { title: 'Decor', text: 'Lawns, pillars, parking, floor markings: things that make the map look like the place. They never change routes.', example: 'Give one a name and turn on “Show in search” to make it a destination.' },
  closure: { title: 'Closure', text: 'Closes a corridor or area until a set time: phones route round it and forget it afterwards.', example: 'Floor cleaning until 6 pm: click the corridor lines, then set the time in the Visitors tab.' },
  exit: { title: 'Exit', text: 'Marks exits, assembly points and safety equipment from the evacuation plan. Phones show them for information only, never as a route.', example: 'A safety officer signs them off in the Visitors tab before phones show them.' },
};

export const TAB_TIPS: Record<string, TipText> = {
  edit: { title: 'Edit', text: 'Find things, and change what is selected on the map: one thing, or many at once.' },
  campus: { title: 'Campus', text: 'All floors and buildings, and everything that joins them: stairs, lifts, entrances, building positions, GPS points and the sticker list.' },
  check: { title: 'Check', text: 'Finds mistakes a visitor would run into, such as a room no route can reach. Red ones must be fixed before publishing.' },
  route: { title: 'Route test', text: 'Pick two rooms and see the route and the directions a visitor gets.' },
  files: { title: 'Files', text: 'Keep a copy of the project on this computer, or open one.' },
  visitors: { title: 'Visitors', text: 'What phones show besides the map: closures with an end time, exits, tours, events, exam days and the voice language.' },
  online: { title: 'Online', text: 'Save for the whole team, see who changed what, send for review, and publish to phones.' },
};
