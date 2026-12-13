// mapsBase.ts — where the published map files (campus.json + versioned floor files) are read from:
//   1. VITE_MAPS_URL, when set (e.g. https://maps.example.edu/campus/);
//   2. else, with Supabase set up (VITE_SUPABASE_URL + VITE_CAMPUS_ID), the campus's folder in the
//      public "published" storage bucket the Studio publishes to;
//   A link that names another campus (/c/<campus>/…) reads that campus's folder in the same bucket.
//   3. else the /maps/ folder of the site itself (development: "Send to the phone app").
export function mapsBase(setting: string | undefined, appBase: string, supabase?: { url?: string; campusId?: string }, linkCampus?: string | null): string {
  const v = setting?.trim();
  const other = !!linkCampus && linkCampus !== supabase?.campusId?.trim() && !!supabase?.url?.trim();
  if (v && !other) return v.endsWith('/') ? v : `${v}/`;
  const url = supabase?.url?.trim().replace(/\/+$/, '');
  const campus = linkCampus ?? supabase?.campusId?.trim();
  if (url && campus) return `${url}/storage/v1/object/public/published/${encodeURIComponent(campus)}/`;
  return `${appBase}maps/`;
}

/** True when a real campus is configured (a maps address, or Supabase with a campus id): then the sample is never shown in its place. */
export function mapsConfigured(setting: string | undefined, supabase?: { url?: string; campusId?: string }): boolean {
  return !!(setting?.trim() || (supabase?.url?.trim() && supabase?.campusId?.trim()));
}
