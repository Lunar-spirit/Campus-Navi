// guidanceOps.ts — the Studio's "Guidance modes" settings on a project: the campus switches for AR and
// the Camera guide, Inherit / On / Off per building and floor, and the readiness check for the floors
// a switch turns on. Kept in doc.project.guidance and exported into campus.json.
import type { Guidance } from '../schema';
import { OUTDOOR_ID } from '../campus';
import { guidanceReadiness, setGuidance, type GuidanceMode, type GuidanceScope, type OverrideChoice, type ReadinessIssue } from '../guidance/settings';
import type { StudioDoc } from './doc';
import { projectFloors, projectOf } from './project';

/** The project's guidance settings (missing = both off everywhere). */
export function docGuidance(doc: StudioDoc): Guidance | undefined {
  return projectOf(doc).guidance;
}

/** Changes one switch. Only call it for owners and publishers (the database refuses others anyway). */
export function setDocGuidance(doc: StudioDoc, scope: GuidanceScope, mode: GuidanceMode, choice: OverrideChoice): StudioDoc {
  const p = projectOf(doc);
  return { ...doc, project: { ...p, guidance: setGuidance(p.guidance, scope, mode, choice) } };
}

/** What would make `mode` work badly with the given settings, for every floor of the project where it is on. */
export function docReadiness(doc: StudioDoc, mode: GuidanceMode, guidance: Guidance | undefined = docGuidance(doc)): ReadinessIssue[] {
  const floors = projectFloors(doc).map((f) => ({ floor: f.floor, label: f.buildingId === OUTDOOR_ID ? 'Outside' : `${f.buildingName} · ${f.floorLabel}` }));
  return guidanceReadiness(guidance, floors, mode);
}

/** The issues a switch change adds: what is newly turned on, not what was already on before. */
export function readinessAfter(doc: StudioDoc, scope: GuidanceScope, mode: GuidanceMode, choice: OverrideChoice): ReadinessIssue[] {
  const before = new Set(docReadiness(doc, mode).map((i) => i.id));
  const next = setGuidance(docGuidance(doc), scope, mode, choice);
  return docReadiness(doc, mode, next).filter((i) => !before.has(i.id));
}
