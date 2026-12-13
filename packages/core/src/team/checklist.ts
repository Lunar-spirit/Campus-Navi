// checklist.ts — the guided steps for people who have never drawn a map: what is done on this floor,
// what comes next, why, and how. Everything is read from the project itself, so it is always right.
import type { StudioDoc } from '../editor/doc';
import { projectFloors, projectOf } from '../editor/project';
import { lintFloor } from '../editor/lint';
import { isShaftRoom } from '../editor/shafts';
import { OUTDOOR_ID } from '../campus';

export type GuideStepId = 'plan' | 'calibrate' | 'rooms' | 'paths' | 'doors' | 'stairs' | 'stickers' | 'check' | 'publish';
export interface GuideStep {
  id: GuideStepId;
  title: string;
  why: string;
  how: string;
  done: boolean;
  optional: boolean; // can be skipped on this floor
  progress?: string; // "12 rooms"
  go: { tool?: 'calibrate' | 'room' | 'path' | 'door' | 'sticker'; tab?: 'campus' | 'check' | 'online' }; // what "Do this" opens
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The steps for the floor being edited. published: this version went out for review or to phones. */
export function floorGuide(doc: StudioDoc, o: { published?: boolean } = {}): GuideStep[] {
  const { floor, calibration } = doc;
  const outdoor = floor.id === OUTDOOR_ID;
  const doors = new Set(floor.nodes.filter((n) => n.kind === 'door').map((n) => n.id));
  const paths = floor.edges.filter((e) => !doors.has(e.from) && !doors.has(e.to)).length;
  const noDoor = floor.rooms.filter((r) => !r.doorNodes.length).length;
  const sameBuilding = projectFloors(doc).filter((f) => f.buildingId === floor.buildingId).length;
  const links = projectOf(doc).connections.filter((c) => c.from.floorId === floor.id || c.to.floorId === floor.id).length;
  const shafts = floor.rooms.filter(isShaftRoom).length;
  const errors = lintFloor(floor, doc.theme).filter((i) => i.severity === 'error').length;
  const started = floor.rooms.length > 0 || floor.nodes.length > 0;
  return [
    {
      id: 'plan',
      title: outdoor ? 'Add the site plan' : 'Add the floor plan',
      why: 'You trace over it, so nothing has to be measured by hand.',
      how: 'Upload a picture of the plan. A phone photo of the evacuation plan on the wall is good enough.',
      done: !!calibration || started,
      optional: false,
      go: {},
    },
    {
      id: 'calibrate',
      title: 'Set the scale',
      why: 'Walking distances and times come from it.',
      how: 'Choose Calibrate, click both ends of one wall you have measured, and type its length in meters.',
      done: calibration ? calibration.calibrated : started,
      optional: false,
      go: { tool: 'calibrate' },
    },
    {
      id: 'rooms',
      title: 'Draw the rooms',
      why: 'Rooms are what people search for and walk to.',
      how: 'Choose Room and click each corner. Click the first corner again to finish, then type the number on the door.',
      done: floor.rooms.length > 0,
      optional: outdoor,
      progress: floor.rooms.length ? count(floor.rooms.length, 'room') : undefined,
      go: { tool: 'room' },
    },
    {
      id: 'paths',
      title: 'Draw the paths',
      why: 'Routes follow these lines, never through walls.',
      how: 'Choose Path and click along the middle of every corridor. Start on an existing line to join it. Press Enter to end a path.',
      done: paths > 0,
      optional: false,
      progress: paths ? count(paths, 'path line') : undefined,
      go: { tool: 'path' },
    },
    {
      id: 'doors',
      title: 'Add the doors',
      why: 'A route ends at the door, so a room without one can’t be reached.',
      how: 'Choose Door and press “Accept all”, then move any door that is in the wrong place.',
      done: floor.rooms.length > 0 && noDoor === 0,
      optional: outdoor && !floor.rooms.length,
      progress: noDoor ? `${count(noDoor, 'room')} without a door` : undefined,
      go: { tool: 'door' },
    },
    {
      id: 'stairs',
      title: outdoor ? 'Link the entrances' : 'Link stairs, lifts and entrances',
      why: 'This is how a route gets to the other floors and outside.',
      how: outdoor
        ? 'Mark a path point as Entrance in front of each door, then press “Link entrances” in the Campus tab.'
        : 'Draw stairs and lifts as rooms of that type, with the same name on every floor (“Stairs A”). They link by themselves.',
      done: links > 0,
      optional: !outdoor && sameBuilding < 2,
      progress: links ? count(links, 'link') : shafts ? 'drawn, not linked yet' : undefined,
      go: { tab: 'campus' },
    },
    {
      id: 'stickers',
      title: 'Place the QR stickers',
      why: 'Scanning one tells a phone where it is and which way it faces.',
      how: 'Choose QR sticker. Dashed circles are good spots: by the stairs, at entrances and where corridors meet.',
      done: floor.qrRecords.length > 0,
      optional: false,
      progress: floor.qrRecords.length ? count(floor.qrRecords.length, 'sticker') : undefined,
      go: { tool: 'sticker' },
    },
    {
      id: 'check',
      title: 'Fix what the checker finds',
      why: 'Mistakes here are dead ends for visitors.',
      how: 'Open Check. Each problem says what to do, and “Show me” jumps to it.',
      done: started && errors === 0,
      optional: false,
      progress: errors ? count(errors, 'problem') : undefined,
      go: { tab: 'check' },
    },
    {
      id: 'publish',
      title: 'Save and send it for review',
      why: 'Phones only get a map that was published.',
      how: 'Open Online, save the draft, and send it for review. A publisher checks it and publishes it.',
      done: !!o.published,
      optional: false,
      go: { tab: 'online' },
    },
  ];
}

/** The step to do now: the first one that is neither done nor optional (null = all done). */
export const nextGuideStep = (steps: GuideStep[]): GuideStep | null => steps.find((s) => !s.done && !s.optional) ?? null;
