// stepText.ts — sentences about the current step (used by the directions, the Camera guide and AR).
import type { Step } from '@campus-nav/core';

export interface NavUi {
  stepIndex: number;
  toStepEnd: number; // meters to the end of the current step (rounded)
  remaining: number; // meters left to the destination (rounded)
  arrived: boolean;
  atStart: boolean;
}

/** "Step 2 of 5: Walk straight 24 m, then turn left" — what screen readers hear when the step changes. */
export function spokenStep(steps: Step[], ui: Pick<NavUi, 'stepIndex' | 'arrived'>, destinationName: string): string {
  if (ui.arrived) return `Arrived at ${destinationName}.`;
  return `Step ${ui.stepIndex + 1} of ${steps.length}: ${steps[ui.stepIndex].text}`;
}

/** The button text for confirming a floor change: "I'm on Floor 2", "I'm outside", "I'm in Science Block". */
export function arrivedAtText(step: Step): string {
  const c = step.change!;
  if (c.kind === 'entrance') return c.toName === 'Outside' ? 'I’m outside' : `I’m in ${c.toName}`;
  return `I’m on ${c.toName}`;
}

/** "Tap when you reach Floor 2". */
export function tapWhenText(step: Step): string {
  const c = step.change!;
  if (c.kind === 'entrance') return c.toName === 'Outside' ? 'Tap when you’re outside' : `Tap when you’re inside ${c.toName}`;
  return `Tap when you reach ${c.toName}`;
}

/** The clock time of arrival, e.g. "10:42": now plus the part of the route's walking time still ahead. */
export function arrivalClock(now: number, routeTimeS: number, remainingM: number, routeLengthM: number): string {
  const leftS = routeLengthM > 0 ? (routeTimeS * remainingM) / routeLengthM : 0;
  return new Date(now + leftS * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
