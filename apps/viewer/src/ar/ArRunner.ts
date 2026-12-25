// ArRunner.ts — draws the AR view with three.js inside a WebXR session: a ring on the floor where
// the phone is pointing (hit test), arrows on the floor ahead, turn markers, the destination pin,
// and every wall as an invisible box so arrows behind a wall are hidden. It knows nothing about
// routes: the AR view (ArExperience) tells it what to show, in map meters plus an alignment, and
// gets the phone's pose and the floor hit back every frame. All conversions use core's AR maths.
//
// Loaded only when AR starts (with three.js), never precached for offline use.
import * as THREE from 'three';
import {
  arDecorBoxes,
  arWallBoxes,
  cameraTiltAndFacing,
  mapBearingToXr,
  mapToXr,
  xrBearingDeg,
  yawRadiansForXrBearing,
  type ArAlignment,
  type ArSceneItems,
  type CameraIntrinsics,
  type Floor,
  type Point,
  type Theme,
  type XrFloorPoint,
  intrinsicsFromProjection,
} from '@campus-nav/core';

export interface ArPose {
  at: { x: number; y: number; z: number }; // phone position in AR space
  forward: XrFloorPoint; // where the camera looks, flattened onto the floor (unit length)
  facing: XrFloorPoint; // the same, but steady when the phone looks at the floor (its top edge)
  pitchDeg: number; // degrees below the horizon
  emulated: boolean; // the browser only guessed the position (tracking poor)
}

export interface ArFrame {
  timeS: number;
  pose: ArPose | null;
  floorHit: { x: number; y: number; z: number } | null; // the floor where the screen centre points
}

/** A QR code the camera saw (only with raw camera access). */
export interface ArQrSighting {
  text: string;
  corners: Array<{ x: number; y: number }>;
  intrinsics: CameraIntrinsics;
  cameraMatrix: number[]; // camera → AR space (column-major)
}

type BarcodeDetectorLike = { detect(source: ImageData): Promise<Array<{ rawValue: string; cornerPoints: Array<{ x: number; y: number }> }>> };

const QR_EVERY_S = 0.8;
const STOP_RING_OPACITY = 0.85;
const PATH_SINK_M = 0.35; // the path sinks this deep into the floor as the mini map unfolds

export class ArRunner {
  onFrame: (frame: ArFrame) => void = () => {};
  onQr: ((s: ArQrSighting) => void) | null = null;

  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly reticle: THREE.Mesh;
  private readonly arrows: THREE.Mesh[] = [];
  private readonly turns: THREE.Group[] = [];
  private readonly pin: THREE.Group;
  private readonly stopRing: THREE.Mesh;
  private readonly marks = new THREE.Group();
  private walls: THREE.InstancedMesh | null = null;
  private hitSource: XRHitTestSource | null = null;
  private alignment: ArAlignment | null = null;
  private items: ArSceneItems | null = null;
  private arrowsShown = true;
  private path = 1; // 1 = the path is there, 0 = gone (the tilt-down mini map is up)
  private readonly path3d = new THREE.Group(); // everything that sinks into the floor with it
  private readonly arrowBase: Array<{ fade: number; index: number }> = [];
  private qrBusy = false;
  private qrLast = -Infinity;
  private qrFb: WebGLFramebuffer | null = null;
  private readonly detector: BarcodeDetectorLike | null;
  private stopped = false;

  constructor(
    private readonly session: XRSession,
    private readonly theme: Theme,
    private readonly reducedMotion: boolean,
  ) {
    const canvas = document.createElement('canvas');
    canvas.dataset.ar = 'canvas';
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local');
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x666666, 2.2));

    const ar = theme.ar;
    // Floor ring where the phone points.
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.16, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false }));
    this.reticle.visible = false;
    this.reticle.renderOrder = 3;
    this.scene.add(this.reticle);

    // Arrows: a pool, enough for the look-ahead.
    const arrowGeo = chevron(ar.arrowSizeM);
    const count = Math.ceil(ar.aheadM / ar.arrowSpacingM) + 2;
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: ar.arrowColor, transparent: true, opacity: ar.arrowOpacity, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false;
      m.renderOrder = 1;
      this.arrows.push(m);
      this.path3d.add(m);
    }
    // Turn markers: a ring on the floor with a bigger arrow pointing the new way.
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: ar.turnColor, transparent: true, opacity: ar.arrowOpacity, depthWrite: false, side: THREE.DoubleSide });
      g.add(new THREE.Mesh(new THREE.RingGeometry(ar.turnSizeM * 0.42, ar.turnSizeM * 0.5, 48).rotateX(-Math.PI / 2), mat));
      g.add(new THREE.Mesh(chevron(ar.turnSizeM * 0.7), mat));
      g.visible = false;
      g.renderOrder = 1;
      this.turns.push(g);
      this.path3d.add(g);
    }
    // Destination pin floating above a ring on the floor.
    this.pin = new THREE.Group();
    const pinMat = new THREE.MeshStandardMaterial({ color: ar.destinationColor, roughness: 0.4 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), pinMat);
    head.position.y = 0.32;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 24).rotateX(Math.PI), pinMat);
    tip.position.y = 0.1;
    const lift = new THREE.Group();
    lift.name = 'lift';
    lift.add(head, tip);
    this.pin.add(lift);
    this.pin.add(new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: ar.destinationColor, transparent: true, opacity: 0.8, depthWrite: false })));
    this.pin.visible = false;
    this.path3d.add(this.pin);
    // Floor change (stairs, lift, entrance): a ring where to go.
    this.stopRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: ar.turnColor, transparent: true, opacity: STOP_RING_OPACITY, depthWrite: false }));
    this.stopRing.visible = false;
    this.path3d.add(this.stopRing);
    this.scene.add(this.path3d);
    this.scene.add(this.marks);

    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
    this.detector = Detector ? new Detector({ formats: ['qr_code'] }) : null;
  }

  /** Raw camera images are on and the browser can read QR codes: stickers refine the position. */
  get canReadStickers(): boolean {
    return !!this.detector && !!this.session.enabledFeatures?.includes('camera-access');
  }

  async start(): Promise<void> {
    await this.renderer.xr.setSession(this.session);
    const viewer = await this.session.requestReferenceSpace('viewer');
    this.hitSource = (await this.session.requestHitTestSource?.({ space: viewer })) ?? null;
    this.renderer.setAnimationLoop((t, frame) => this.frame(t, frame));
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.renderer.setAnimationLoop(null);
    this.hitSource?.cancel();
    this.renderer.dispose();
  }

  /** Lines the drawing up with the map; walls of that floor become invisible boxes. */
  setAlignment(al: ArAlignment | null, floor: Floor | null): void {
    this.alignment = al;
    if (this.walls) {
      this.scene.remove(this.walls);
      this.walls.dispose();
      this.walls = null;
    }
    if (al && floor) {
      const boxes = [...arWallBoxes(floor), ...arDecorBoxes(floor, this.theme)]; // walls and solid blocks
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ colorWrite: false }), Math.max(1, boxes.length));
      mesh.count = boxes.length;
      mesh.renderOrder = -1; // drawn first, so it hides what's behind it
      const thick = Math.max(0.05, this.theme.walls.thicknessM);
      const o = new THREE.Object3D();
      boxes.forEach((b, i) => {
        const c = mapToXr(al, b);
        const h = b.heightM ?? this.theme.ar.wallHeightM;
        o.position.set(c.x, al.floorY + h / 2, c.z);
        o.rotation.set(0, yawRadiansForXrBearing(mapBearingToXr(al, b.bearingDeg)), 0);
        o.scale.set(thick, h, b.lengthM);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.walls = mesh;
      this.scene.add(mesh);
    }
    this.place();
  }

  /** What to draw (null = nothing). Called when you've moved along the route. */
  setItems(items: ArSceneItems | null): void {
    this.items = items;
    this.place();
  }

  /** Arrows off while the tracking can't be trusted. */
  setArrowsShown(on: boolean): void {
    this.arrowsShown = on;
    this.place();
  }

  /** The tilt-down mini map unfolds: the path sinks (0…1) into the floor and fades (1 → 0). */
  setPath(path: number, sink: number): void {
    this.path = path;
    this.path3d.visible = path > 0;
    this.path3d.position.y = -PATH_SINK_M * sink;
    this.pin.scale.setScalar(Math.max(0.001, path));
    for (const g of this.turns) for (const m of g.children) ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = this.theme.ar.arrowOpacity * path;
    (this.stopRing.material as THREE.MeshBasicMaterial).opacity = STOP_RING_OPACITY * path;
    this.fadeArrows(null);
  }

  private fadeArrows(timeS: number | null): void {
    const ar = this.theme.ar;
    this.arrows.forEach((m, i) => {
      const base = this.arrowBase[i];
      if (!m.visible || !base) return;
      const wave = timeS === null ? 1 : 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (ar.pulseSpeed * timeS - i * 0.12)));
      (m.material as THREE.MeshBasicMaterial).opacity = ar.arrowOpacity * base.fade * wave * this.path;
    });
  }

  showReticle(on: boolean): void {
    this.reticle.userData.wanted = on;
    if (!on) this.reticle.visible = false;
  }

  /** Survey: little pins at the marked spots. */
  setMarks(points: Point[]): void {
    this.marks.clear();
    const al = this.alignment;
    if (!al) return;
    const mat = new THREE.MeshBasicMaterial({ color: this.theme.ar.turnColor });
    for (const p of points) {
      const c = mapToXr(al, p);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.5, 12), mat);
      m.position.set(c.x, al.floorY + 0.25, c.z);
      this.marks.add(m);
    }
  }

  /** The positions of what's drawn, in AR space (for checks). */
  debugState() {
    const at = (o: THREE.Object3D) => ({ x: o.position.x, y: o.position.y, z: o.position.z, bearing: xrBearingDeg({ x: -Math.sin(o.rotation.y), z: -Math.cos(o.rotation.y) }) });
    return {
      arrows: this.arrows.filter((a) => a.visible).map(at),
      turns: this.turns.filter((t) => t.visible).map(at),
      pin: this.pin.visible ? at(this.pin) : null,
      walls: this.walls?.count ?? 0,
      reticle: this.reticle.visible ? at(this.reticle) : null,
      marks: this.marks.children.length,
    };
  }

  private place(): void {
    const al = this.alignment;
    const items = this.items;
    const show = !!al && !!items && this.arrowsShown;
    const lift = this.theme.ar.floorLiftM;
    this.arrowBase.length = 0;
    this.arrows.forEach((m, i) => {
      const a = show ? items!.arrows[i] : undefined;
      m.visible = !!a;
      if (!a || !al) return;
      const c = mapToXr(al, a);
      m.position.set(c.x, al.floorY + lift, c.z);
      m.rotation.set(0, yawRadiansForXrBearing(mapBearingToXr(al, a.headingDeg)), 0);
      this.arrowBase[i] = { fade: a.fade, index: Math.round(Math.hypot(a.x, a.y) * 10) };
      (m.material as THREE.MeshBasicMaterial).opacity = this.theme.ar.arrowOpacity * a.fade * this.path;
    });
    this.turns.forEach((g, i) => {
      const t = show ? items!.turns[i] : undefined;
      g.visible = !!t;
      if (!t || !al) return;
      const c = mapToXr(al, t);
      g.position.set(c.x, al.floorY + lift * 1.5, c.z);
      g.rotation.set(0, yawRadiansForXrBearing(mapBearingToXr(al, t.headingDeg)), 0);
    });
    const dest = show ? items!.destination : null;
    this.pin.visible = !!dest;
    if (dest && al) {
      const c = mapToXr(al, dest);
      this.pin.position.set(c.x, al.floorY + lift, c.z);
    }
    const stop = show ? items!.stop : null;
    this.stopRing.visible = !!stop;
    if (stop && al) {
      const c = mapToXr(al, stop);
      this.stopRing.position.set(c.x, al.floorY + lift, c.z);
    }
  }

  private frame(t: number, frame?: XRFrame): void {
    if (!frame || this.stopped) return;
    const timeS = t / 1000;
    const space = this.renderer.xr.getReferenceSpace();
    const viewerPose = space ? frame.getViewerPose(space) : undefined;
    let pose: ArPose | null = null;
    if (viewerPose) {
      const p = viewerPose.transform.position;
      const q = viewerPose.transform.orientation;
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
      const len = Math.hypot(f.x, f.z) || 1;
      pose = { at: { x: p.x, y: p.y, z: p.z }, forward: { x: f.x / len, z: f.z / len }, ...cameraTiltAndFacing(f, up), emulated: viewerPose.emulatedPosition };
    }
    let floorHit: ArFrame['floorHit'] = null;
    if (this.hitSource && space) {
      const hit = frame.getHitTestResults(this.hitSource)[0]?.getPose(space);
      if (hit) floorHit = { x: hit.transform.position.x, y: hit.transform.position.y, z: hit.transform.position.z };
    }
    this.reticle.visible = !!floorHit && !!this.reticle.userData.wanted;
    if (floorHit) this.reticle.position.set(floorHit.x, floorHit.y + 0.005, floorHit.z);

    // Gentle motion: arrows ripple forward, the pin bobs (both still with "reduce motion").
    const ar = this.theme.ar;
    if (!this.reducedMotion && ar.pulseSpeed > 0) {
      this.fadeArrows(timeS);
      const lift = this.pin.getObjectByName('lift');
      if (lift) lift.position.y = ar.destinationHeightM + 0.08 * Math.sin(timeS * 2);
    } else {
      const lift = this.pin.getObjectByName('lift');
      if (lift) lift.position.y = ar.destinationHeightM;
    }

    this.onFrame({ timeS, pose, floorHit });
    if (viewerPose && this.onQr && this.canReadStickers && timeS - this.qrLast >= QR_EVERY_S && !this.qrBusy) {
      this.qrLast = timeS;
      this.readQr(viewerPose);
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Raw camera access: copy the camera image, find QR codes in it (in the background). */
  private readQr(pose: XRViewerPose): void {
    const view = pose.views[0] as XRView & { camera?: { width: number; height: number } };
    const cam = view?.camera;
    if (!cam || !this.detector) return;
    try {
      const binding = this.renderer.xr.getBinding() as unknown as { getCameraImage(c: unknown): WebGLTexture | null };
      const tex = binding?.getCameraImage(cam);
      if (!tex) return;
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const { width, height } = cam;
      this.qrFb ??= gl.createFramebuffer();
      const before = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.qrFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const pixels = new Uint8ClampedArray(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, before);
      this.renderer.resetState();
      // GL rows go bottom-up; images go top-down.
      const flipped = new Uint8ClampedArray(pixels.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) flipped.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      const image = new ImageData(flipped, width, height);
      const intrinsics = intrinsicsFromProjection(view.projectionMatrix, width, height);
      const cameraMatrix = Array.from(view.transform.matrix);
      this.qrBusy = true;
      this.detector
        .detect(image)
        .then((codes) => {
          for (const c of codes) if (c.cornerPoints?.length === 4) this.onQr?.({ text: c.rawValue, corners: c.cornerPoints, intrinsics, cameraMatrix });
        })
        .catch(() => {})
        .finally(() => {
          this.qrBusy = false;
        });
    } catch {
      /* camera image not available this frame */
    }
  }
}

/** A flat chevron lying on the floor, pointing along −z (AR bearing 0), `size` meters long. */
function chevron(size: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const w = size * 0.5;
  s.moveTo(0, size * 0.5);
  s.lineTo(w, -size * 0.1);
  s.lineTo(w * 0.55, -size * 0.1);
  s.lineTo(0, size * 0.22);
  s.lineTo(-w * 0.55, -size * 0.1);
  s.lineTo(-w, -size * 0.1);
  s.closePath();
  // the shape's +y becomes −z (forward) when laid flat
  return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
}
