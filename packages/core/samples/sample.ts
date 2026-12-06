// sample.ts — the demo campus (two buildings, four floors, an outdoor layer) ready to use:
// manifest + floor files, checked with the schemas. Import with '@campus-nav/core/samples/sample'.
import { CampusManifestSchema, FloorSchema, type CampusManifest, type Floor } from '../src/schema';
import campusJson from './sample-campus.json';
import b1f1 from './sample-b1-f1.json';
import b1f2 from './sample-floor.json';
import b2f1 from './sample-b2-f1.json';
import b2f2 from './sample-b2-f2.json';
import outdoor from './sample-outdoor.json';

/** Raw floor files by file name (as listed in sample-campus.json). */
export const sampleFloorFiles: Record<string, unknown> = {
  'sample-b1-f1.json': b1f1,
  'sample-floor.json': b1f2,
  'sample-b2-f1.json': b2f1,
  'sample-b2-f2.json': b2f2,
  'sample-outdoor.json': outdoor,
};

export const sampleManifest: CampusManifest = CampusManifestSchema.parse(campusJson);

/** Every sample floor (and the outdoor layer) by floor id, in its own meters. */
export const sampleFloors: Map<string, Floor> = new Map(
  Object.values(sampleFloorFiles).map((json) => {
    const f = FloorSchema.parse(json);
    return [f.id, f];
  }),
);
