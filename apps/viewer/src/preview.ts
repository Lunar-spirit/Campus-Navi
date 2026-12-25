// preview.ts — the viewer inside the Design Studio's phone frame (/…?preview=1 in an iframe).
// The Studio sends the map and theme with postMessage; theme changes restyle the page instantly.
// Messages are only taken from the parent window and are checked with the schemas, so a page
// embedding the viewer can at most change how its own copy looks.
import { LayoutIdSchema, resolveTheme, ViewerInterfaceSchema } from '@campus-nav/core';
import { setTheme, showMap } from './data/floor';
import { setPreviewInterface } from './data/viewerInterface';

const params = new URLSearchParams(location.search);
let embedded = false;
try {
  embedded = window.parent !== window;
} catch {
  embedded = true;
}

/** True when running as the Design Studio preview. */
export const PREVIEW = params.get('preview') === '1' && embedded;
/** The preview starts in 3D. */
export const PREVIEW_3D = params.get('3d') === '1';

export const PREVIEW_MESSAGES = {
  ready: 'campus-nav:preview-ready', // viewer → Studio: send me the map and theme
  init: 'campus-nav:preview-init', // Studio → viewer: { campus?, floor?, theme }
  theme: 'campus-nav:theme', // Studio → viewer: { theme }
  interface: 'campus-nav:interface', // Studio → viewer: { settings, layout? } (null = the standard interface)
} as const;

const INIT_TIMEOUT_MS = 3000;

/** Asks the Studio for the map + theme and keeps listening for theme changes. Resolves once shown. */
export function startPreview(): Promise<void> {
  return new Promise((resolve) => {
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      resolve();
    };
    window.addEventListener('message', (e: MessageEvent) => {
      if (e.source !== window.parent || typeof e.data !== 'object' || e.data === null) return;
      const data = e.data as { type?: string; campus?: unknown; floor?: unknown; theme?: unknown; settings?: unknown; layout?: unknown };
      const showInterface = () => setPreviewInterface(data.settings ? ViewerInterfaceSchema.parse(data.settings) : null, LayoutIdSchema.nullish().parse(data.layout) ?? null);
      try {
        if (data.type === PREVIEW_MESSAGES.init) {
          if (!started && data.campus && data.floor) showMap(data.campus, data.floor);
          if (data.theme) setTheme(resolveTheme(data.theme));
          showInterface();
          start();
        } else if (data.type === PREVIEW_MESSAGES.theme && data.theme) {
          if (import.meta.env.DEV) Object.assign(window, { __themeReceivedAt: performance.now() }); // for automated checks
          setTheme(resolveTheme(data.theme));
        } else if (data.type === PREVIEW_MESSAGES.interface) {
          showInterface();
        }
      } catch (err) {
        console.warn('Preview: ignored a message that did not pass the checks.', err);
        start();
      }
    });
    window.parent.postMessage({ type: PREVIEW_MESSAGES.ready }, '*');
    window.setTimeout(start, INIT_TIMEOUT_MS); // no Studio answering: show the normal map
  });
}
