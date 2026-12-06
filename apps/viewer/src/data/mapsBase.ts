// mapsBase.ts — where the published map files (campus.json + versioned floor files) are read from.
// Set VITE_MAPS_URL at build time (e.g. https://maps.example.edu/campus/) to keep maps elsewhere;
// otherwise they are the /maps/ folder of the site itself.
export function mapsBase(setting: string | undefined, appBase: string): string {
  const v = setting?.trim();
  if (!v) return `${appBase}maps/`;
  return v.endsWith('/') ? v : `${v}/`;
}
