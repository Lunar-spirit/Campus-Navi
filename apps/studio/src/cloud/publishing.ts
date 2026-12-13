// publishing.ts — turns a project into the published files and puts them on phones.
import { buildPublication, exportMap, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { refreshAccount } from './account';

export async function publishProject(campus: cloud.CloudCampus, doc: StudioDoc, o: { note: string; reviewId?: number; progress: (msg: string) => void }): Promise<number> {
  const result = exportMap(doc);
  if (!result.ok) throw new Error(`Fix these first (Check tab): ${result.errors.join(' ')}`);
  const version = await cloud.nextVersion(campus.id);
  const timetable = campus.studentData ? await cloud.loadTimetable(campus.id) : null; // the database refuses it otherwise
  const pub = buildPublication({ exported: result.files, version, campusId: campus.id, timetable, features: { examLookup: campus.studentData && campus.examLookup, reports: campus.reports } });
  await cloud.publish(campus.id, version, pub.manifest, pub.files, o.note, o.progress, o.reviewId);
  await refreshAccount();
  return version;
}
