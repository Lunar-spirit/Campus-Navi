// cssVars.ts — turns the theme into CSS custom properties used by the UI, labels and marker.
import { glassSheet, type Density, type Theme } from '@campus-nav/core';

const rem = (px: number) => `${px / 16}rem`; // grows with the phone's and the visitor's text size

/** `grow`: a kiosk's screen is seen from further away, so spaces, buttons and map labels grow with its text. */
export function themeCssVars(theme: Theme, density: Density = 'comfortable', grow = 1): Record<string, string> {
  const { ui, labels, marker, fading, layout, effects } = theme;
  const d = layout.density[density];
  const space = { padPx: d.padPx * grow, gapPx: d.gapPx * grow, rowPx: d.rowPx * grow, actionPx: d.actionPx * grow };
  return {
    '--type-caption': rem(layout.captionPx),
    '--type-body': rem(layout.bodyPx),
    '--type-strong': rem(layout.strongPx),
    '--type-title': rem(layout.titlePx),
    '--pad': `${space.padPx}px`,
    '--gap': `${space.gapPx}px`,
    '--row': `${space.rowPx}px`,
    '--action': `${space.actionPx}px`,
    '--control': `${layout.controlPx * grow}px`,
    '--controls-fade-opacity': String(layout.controlsFadeOpacity),
    '--controls-fade-ms': `${layout.controlsFadeMs}ms`,
    '--ui-font': ui.fontFamily,
    '--ui-sheet': ui.sheet,
    '--ui-surface': ui.surface,
    '--ui-text': ui.text,
    '--ui-muted': ui.textMuted,
    '--ui-primary': ui.primary,
    '--ui-primary-text': ui.primaryText,
    '--ui-primary-soft': ui.primarySoft,
    '--ui-border': ui.border,
    '--ui-success': ui.success,
    '--ui-success-soft': ui.successSoft,
    '--ui-success-text': ui.successText,
    '--ui-warning': ui.warning,
    '--ui-warning-text': ui.warningText,
    '--ui-radius': `${ui.radiusPx}px`,
    '--ui-button-radius': `${ui.buttonRadiusPx}px`,
    '--ui-shadow': ui.shadow,
    '--ui-instruction-size': `${ui.instructionSizePx * grow}px`,
    '--map-background': theme.map.background,
    '--label-color': labels.color,
    '--label-halo': labels.haloColor,
    '--label-halo-width': `${labels.haloWidthPx}px`,
    '--label-font': labels.fontFamily,
    '--label-size': `${labels.fontSizePx * grow}px`,
    '--label-weight': String(labels.fontWeight),
    '--marker-color': marker.color,
    '--marker-ring': marker.ringColor,
    '--marker-ring-width': `${marker.ringWidthPx}px`,
    '--marker-dot': `${marker.dotSizePx}px`,
    '--marker-cone-color': marker.coneColor,
    '--marker-cone-opacity': String(marker.coneOpacity),
    '--marker-cone-half-angle': `${marker.coneAngleDeg / 2}deg`,
    '--marker-cone-size': `${marker.coneSizePx}px`,
    '--marker-shadow': marker.shadow,
    '--fade-opacity': String(fading.opacity),
    '--fade-ms': `${fading.transitionMs}ms`,
    '--ui-glass': glassSheet(theme),
    '--fx-blur': `${effects.glassBlurPx}px`,
    '--fx-spring-ms': `${effects.springMs}ms`,
    '--fx-morph-ms': `${effects.morphMs}ms`,
    '--fx-arrival-ms': `${effects.arrivalMs}ms`,
    '--fx-ripple': `${effects.ripplePx}px`,
    '--icon-scale': String(grow),
    '--fx-arrow': `${effects.turnArrowPx * grow}px`,
    '--fx-ring': `${effects.ringPx * grow}px`,
    '--exit-color': theme.extras.exitColor,
    '--event-color': theme.extras.eventColor,
    '--tour-color': theme.extras.tourColor,
    '--closure-color': theme.extras.closureColor,
    '--pin-text': ui.primaryText,
  };
}

/** Writes the theme's CSS variables onto an element (normally <html>). */
export function applyThemeCssVars(theme: Theme, density?: Density, grow = 1, el: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(themeCssVars(theme, density, grow))) el.style.setProperty(name, value);
}
