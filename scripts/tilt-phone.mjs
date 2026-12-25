// A pretend phone for the tilt-down mini map (runs in the page, before the app): held up in Camera guide mode,
// orientation / motion sensors driven by window.__phone (beta 65 = held up, 15 = pointing at the floor), a rear
// camera showing a drawn corridor, and a record of every vibration.
export function pretendPhone({ look = 'campus', display = {} }) {
  localStorage.setItem('campus-nav:use-sample', '1');
  localStorage.setItem('campus-nav:nav-mode', 'camera');
  localStorage.setItem('campus-nav:camera', JSON.stringify({ mode: 'facing', threeD: false }));
  if (!localStorage.getItem('campus-nav:display')) localStorage.setItem('campus-nav:display', JSON.stringify({ themes: { 'demo-campus': look }, ...display }));
  window.__buzz = [];
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => (window.__buzz.push(p), true) });
  window.__phone = { alpha: 40, beta: 65, gamma: 0, walking: false, t0: performance.now() };
  setInterval(() => {
    const p = window.__phone;
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: ((p.alpha % 360) + 360) % 360, beta: p.beta, gamma: p.gamma }));
    const t = (performance.now() - p.t0) / 1000;
    const bounce = p.walking ? 2 * Math.sin(2 * Math.PI * 2 * t) : 0.03 * Math.sin(t);
    window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: 6, z: 7.7 + bounce } }));
  }, 16);
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const c = canvas.getContext('2d');
  window.__cam = { live: 0 };
  const quad = (fill, ...pts) => {
    c.fillStyle = fill;
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.fill();
  };
  const paint = () => {
    quad('#c9cdd2', [0, 0], [720, 0], [720, 1280], [0, 1280]);
    quad('#eceae4', [0, 0], [720, 0], [430, 420], [290, 420]); // ceiling
    quad('#a99f90', [0, 1280], [720, 1280], [430, 560], [290, 560]); // floor
    quad('#d9d2c4', [0, 0], [290, 420], [290, 560], [0, 1280]); // walls
    quad('#cfc7b7', [720, 0], [430, 420], [430, 560], [720, 1280]);
    quad('#8b6f52', [60, 330], [150, 400], [150, 830], [60, 1010]); // doors
    quad('#8b6f52', [660, 330], [570, 400], [570, 830], [660, 1010]);
    quad('#5b7fa6', [200, 440], [235, 460], [235, 640], [200, 710]);
    quad('#f8f6ef', [290, 420], [430, 420], [430, 560], [290, 560]);
  };
  setInterval(paint, 66);
  paint();
  if (navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (q) => {
      if (!q?.video) throw new DOMException('no', 'NotFoundError');
      window.__cam.live++;
      const s = canvas.captureStream(15);
      for (const t of s.getTracks()) {
        const stop = t.stop.bind(t);
        t.stop = () => (window.__cam.live--, stop());
      }
      return s;
    };
}
