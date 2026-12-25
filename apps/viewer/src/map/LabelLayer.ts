// LabelLayer.ts — room labels as plain HTML on top of the map: always upright (they never rotate or
// tilt with the map), need no font downloads (works offline), and are decluttered by priority.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { declutterLabels, decorCenter, decorMapLabel, decorPolygon, polygonCenter, roomMapLabel, type Floor, type Point, type Theme } from '@campus-nav/core';
import { BUILDING_ROOM_PREFIX, decorHeights, sceneRoomStyle, type ScenePin } from './scene';
import { pxPerMeterAtZoom, toLngLat } from './adapter';

const DECLUTTER_INTERVAL_MS = 120;
const DECOR_PRIORITY = -1e5; // a big lawn's label never pushes out a room number
const PIN_PRIORITY = 1e6; // exits, event places and tour stops win over room labels

interface Label {
  id: string;
  el: HTMLSpanElement;
  center: Point;
  area: number; // m², bigger rooms win ties
  decor?: boolean; // a decoration block's label
  pin?: boolean; // an exit, event place or tour stop
  heightM: number; // block height in 3D (label sits on top)
  width: number;
  height: number;
}

function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export class LabelLayer {
  private labels: Label[];
  private root: HTMLDivElement;
  private shown = new Set<string>();
  private important = new Map<string, number>(); // id → priority boost
  private lifts = new Map<string, number>(); // meters a room has risen
  private lastDeclutter = 0;
  private threeD = false;
  private onRender = () => this.update();
  private settleTimer = 0;
  // Following a route ends a move every frame: the labels are sorted once more when it really stands still.
  private onSettled = () => {
    window.clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.update(true), DECLUTTER_INTERVAL_MS);
  };
  private size = { width: 0, height: 0 }; // of the map, read only when it changes (reading it makes the browser lay out the page)
  private onResize = () => {
    const { clientWidth: width, clientHeight: height } = this.map.getCanvas();
    this.size = { width, height };
    this.update(true);
  };

  constructor(
    private map: MapLibreMap,
    floor: Floor,
    private theme: Theme,
    pins: ScenePin[] = [],
  ) {
    this.root = document.createElement('div');
    this.root.className = 'room-labels';
    this.root.setAttribute('aria-hidden', 'true'); // the screen-reader version of the map is the step list and the lists on each screen
    map.getCanvasContainer().appendChild(this.root); // inside the canvas container, below markers
    const add = (text: string) => {
      const el = document.createElement('span');
      el.className = 'room-label';
      el.textContent = text;
      this.root.appendChild(el);
      return el;
    };
    this.labels = floor.rooms.map((room) => {
      const el = add(roomMapLabel(theme, room));
      return { id: room.id, el, center: polygonCenter(room.polygon), area: polygonArea(room.polygon), heightM: sceneRoomStyle(theme, room).heightM, width: 0, height: 0 };
    });
    for (const d of floor.decor) {
      const el = add(decorMapLabel(theme, d));
      this.labels.push({ id: d.id, el, center: decorCenter(d.shape), area: polygonArea(decorPolygon(d.shape)), decor: true, heightM: decorHeights(floor, theme, d).top, width: 0, height: 0 });
    }
    for (const pin of pins) {
      const el = add(pin.text);
      el.classList.add('map-pin', `map-pin--${pin.kind}`);
      el.title = pin.title;
      el.dataset.pin = pin.id;
      this.labels.push({ id: pin.id, el, center: pin.point, area: 0, pin: true, heightM: 0, width: 0, height: 0 });
    }
    this.shown = new Set(this.labels.map((l) => l.id)); // all labels start visible
    map.on('render', this.onRender);
    map.on('moveend', this.onSettled);
    map.on('resize', this.onResize);
    this.onResize();
  }

  /** Rooms that must win when labels overlap (destination, rooms named in the instruction). */
  setImportant(priorities: Map<string, number>): void {
    this.important = priorities;
    this.update(true);
  }

  /** In 3D, labels sit on top of their room blocks. */
  setThreeD(on: boolean): void {
    this.threeD = on;
    this.update(true);
  }

  /** A new theme: label text (icons), heights and spacing follow it; sizes are re-measured. */
  setTheme(floor: Floor, theme: Theme): void {
    this.theme = theme;
    for (const l of this.labels) {
      const decor = l.decor && floor.decor.find((d) => d.id === l.id);
      if (decor) {
        l.el.textContent = decorMapLabel(theme, decor);
        l.heightM = decorHeights(floor, theme, decor).top;
        l.width = 0;
        continue;
      }
      const room = floor.rooms.find((r) => r.id === l.id);
      if (!room) continue;
      l.el.textContent = roomMapLabel(theme, room);
      l.heightM = sceneRoomStyle(theme, room).heightM;
      l.width = 0; // font or size may have changed
    }
    requestAnimationFrame(() => this.update(true)); // after the new CSS variables apply
  }

  /** A room that rises takes its label along. */
  setLift(id: string, m: number): void {
    if (m) this.lifts.set(id, m);
    else this.lifts.delete(id);
    this.update();
  }

  setFaded(id: string, faded: boolean): void {
    this.labels.find((l) => l.id === id)?.el.classList.toggle('room-label--faded', faded);
  }

  /** Moves every label to its room (every rendered frame); re-runs decluttering a few times a second. */
  update(force = false): void {
    const pxPerMeter = pxPerMeterAtZoom(this.map.getZoom());
    const zoomOk = pxPerMeter >= this.theme.labels.minPxPerMeter;
    // Screen lift for a point h meters up, at this tilt (good enough for label placement).
    const lift = this.threeD ? pxPerMeter * Math.sin((this.map.getPitch() * Math.PI) / 180) : 0;
    const points = this.labels.map((l) => {
      const p = this.map.project(toLngLat(l.center));
      return { x: p.x, y: p.y - (l.heightM + (this.lifts.get(l.id) ?? 0)) * lift };
    });
    this.labels.forEach((l, i) => {
      if (l.width === 0) {
        l.width = l.el.offsetWidth;
        l.height = l.el.offsetHeight;
      }
      l.el.style.transform = `translate3d(${Math.round(points[i].x - l.width / 2)}px, ${Math.round(points[i].y - l.height / 2)}px, 0)`;
    });

    const now = performance.now();
    if (!force && now - this.lastDeclutter < DECLUTTER_INTERVAL_MS) return;
    this.lastDeclutter = now;
    // Zoomed far out (the whole campus), only building names stay.
    const candidates = this.labels.map((l, i) => ({ l, i })).filter(({ l }) => l.el.textContent !== '' && (zoomOk || l.pin || l.id.startsWith(BUILDING_ROOM_PREFIX)));
    const next = candidates.length
      ? declutterLabels(
          candidates.map(({ l, i }) => ({
            id: l.id,
            x: points[i].x,
            y: points[i].y,
            width: l.width,
            height: l.height,
            priority: (this.important.get(l.id) ?? (l.pin ? PIN_PRIORITY : l.decor ? DECOR_PRIORITY : 0)) + l.area,
          })),
          this.theme.labels.paddingPx,
          this.size,
        )
      : new Set<string>();
    for (const l of this.labels) {
      const visible = next.has(l.id);
      if (visible !== this.shown.has(l.id)) l.el.classList.toggle('room-label--hidden', !visible);
    }
    this.shown = next;
  }

  destroy(): void {
    this.map.off('render', this.onRender);
    this.map.off('moveend', this.onSettled);
    this.map.off('resize', this.onResize);
    window.clearTimeout(this.settleTimer);
    this.root.remove();
  }
}
