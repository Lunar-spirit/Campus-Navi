// xr-mock.js — a tiny pretend WebXR "immersive-ar" phone for Playwright (injected with addInitScript).
// The check script moves the phone with window.__xrMock: pose (position, bearing, tilt), the floor
// the screen centre points at (hit test), lost / guessed tracking, and screen taps ("select").
// three.js draws into a canvas behind the app's overlay (grey "camera picture"), so screenshots
// show the arrows. Not a WebXR implementation: just enough for the AR view's code paths.
(() => {
  const mock = (window.__xrMock = {
    supported: true,
    pose: { x: 0, y: 1.4, z: 0, bearing: 0, pitchDeg: -20 }, // bearing like a map bearing in AR space (0 = −z)
    hit: null, // { x, y, z } on the floor, or null (no floor found)
    lost: false, // no pose at all
    emulated: false, // pose only guessed
    sessions: 0,
    lastInit: null,
    session: null,
    tap() {
      mock.session?.dispatchEvent(Object.assign(new Event('select'), { inputSource: {}, frame: null }));
    },
  });
  if (!window.__xrMockEnabled) return;

  const rad = (d) => (d * Math.PI) / 180;
  // quaternion: turn about y by −bearing, then tilt about x by pitch
  function orientation(bearing, pitchDeg) {
    const y = -rad(bearing) / 2;
    const p = rad(pitchDeg) / 2;
    const qy = [0, Math.sin(y), 0, Math.cos(y)];
    const qx = [Math.sin(p), 0, 0, Math.cos(p)];
    // qy * qx
    return {
      x: qy[3] * qx[0] + qy[0] * qx[3] + qy[1] * qx[2] - qy[2] * qx[1],
      y: qy[3] * qx[1] - qy[0] * qx[2] + qy[1] * qx[3] + qy[2] * qx[0],
      z: qy[3] * qx[2] + qy[0] * qx[1] - qy[1] * qx[0] + qy[2] * qx[3],
      w: qy[3] * qx[3] - qy[0] * qx[0] - qy[1] * qx[1] - qy[2] * qx[2],
    };
  }
  function matrix(p, q) {
    const { x, y, z, w } = q;
    return new Float32Array([
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
      p.x, p.y, p.z, 1,
    ]);
  }
  function invert(m) {
    // rigid transform: transpose the rotation, move back
    const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0];
    const t = [m[12], m[13], m[14]];
    return new Float32Array([
      r[0], r[1], r[2], 0, r[4], r[5], r[6], 0, r[8], r[9], r[10], 0,
      -(r[0] * t[0] + r[4] * t[1] + r[8] * t[2]), -(r[1] * t[0] + r[5] * t[1] + r[9] * t[2]), -(r[2] * t[0] + r[6] * t[1] + r[10] * t[2]), 1,
    ]);
  }
  function transform(p, q) {
    const m = matrix(p, q);
    return { position: { ...p, w: 1 }, orientation: q, matrix: m, inverse: { matrix: invert(m) } };
  }
  function projection(aspect) {
    const f = 1 / Math.tan(rad(30));
    const n = 0.05;
    const fa = 100;
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, (2 * fa * n) / (n - fa), 0]);
  }

  try {
    delete window.XRWebGLBinding; // the plain XRWebGLLayer path
  } catch {}
  window.XRWebGLBinding = undefined;
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (C) C.prototype.makeXRCompatible = () => Promise.resolve();

  window.XRWebGLLayer = class {
    constructor(session, gl) {
      const canvas = gl.canvas;
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', zIndex: '2999', background: 'linear-gradient(#8a8f98, #b9b4aa 55%, #9c968a)' });
      canvas.dataset.xrMock = '1';
      document.body.appendChild(canvas);
      session.addEventListener('end', () => canvas.remove());
      this.framebuffer = null;
      this.framebufferWidth = canvas.width;
      this.framebufferHeight = canvas.height;
      this.antialias = true;
      this.ignoreDepthValues = true;
    }
    getViewport() {
      return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight };
    }
  };

  class MockSession extends EventTarget {
    constructor(init) {
      super();
      this.renderState = { baseLayer: null, depthNear: 0.1, depthFar: 1000, inlineVerticalFieldOfView: null };
      this.enabledFeatures = ['hit-test', ...(init.optionalFeatures ?? []).filter((f) => f === 'dom-overlay')];
      this.environmentBlendMode = 'alpha-blend';
      this.visibilityState = 'visible';
      this.inputSources = [];
      this.domOverlayState = init.domOverlay ? { type: 'screen' } : null;
      this.ended = false;
      this.callbacks = new Map();
      this.nextId = 1;
      this.raf = 0;
      const loop = (now) => {
        if (this.ended) return;
        const due = [...this.callbacks];
        this.callbacks.clear();
        const frame = this.frame();
        for (const [, cb] of due) cb(now, frame);
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }
    frame() {
      const session = this;
      return {
        session,
        getViewerPose() {
          if (mock.lost) return null;
          const p = { x: mock.pose.x, y: mock.pose.y, z: mock.pose.z };
          const t = transform(p, orientation(mock.pose.bearing, mock.pose.pitchDeg));
          const aspect = innerWidth / innerHeight;
          return { transform: t, emulatedPosition: !!mock.emulated, views: [{ eye: 'none', projectionMatrix: projection(aspect), transform: t, recommendedViewportScale: null }] };
        },
        getHitTestResults() {
          if (!mock.hit || mock.lost) return [];
          return [{ getPose: () => ({ transform: transform(mock.hit, { x: 0, y: 0, z: 0, w: 1 }), emulatedPosition: false }) }];
        },
        getPose() {
          return null;
        },
      };
    }
    updateRenderState(s) {
      Object.assign(this.renderState, s);
    }
    requestReferenceSpace(type) {
      return Promise.resolve({ type, getOffsetReferenceSpace() { return this; }, addEventListener() {} });
    }
    requestHitTestSource() {
      return Promise.resolve({ cancel() {} });
    }
    requestAnimationFrame(cb) {
      const id = this.nextId++;
      this.callbacks.set(id, cb);
      return id;
    }
    cancelAnimationFrame(id) {
      this.callbacks.delete(id);
    }
    end() {
      if (this.ended) return Promise.resolve();
      this.ended = true;
      cancelAnimationFrame(this.raf);
      mock.session = null;
      this.dispatchEvent(new Event('end'));
      return Promise.resolve();
    }
  }

  Object.defineProperty(navigator, 'xr', {
    configurable: true,
    value: {
      isSessionSupported: (mode) => Promise.resolve(mode === 'immersive-ar' && mock.supported),
      requestSession: (mode, init = {}) => {
        if (mode !== 'immersive-ar' || !mock.supported) return Promise.reject(new DOMException('Not supported', 'NotSupportedError'));
        mock.sessions++;
        mock.lastInit = { ...init, domOverlay: init.domOverlay ? { root: init.domOverlay.root?.dataset?.testid ?? 'root' } : undefined };
        return Promise.resolve((mock.session = new MockSession(init)));
      },
      addEventListener() {},
      removeEventListener() {},
    },
  });
})();
