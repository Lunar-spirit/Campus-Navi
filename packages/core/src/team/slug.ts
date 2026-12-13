// slug.ts — a campus's address in links: /c/<slug>/… . The slug is the campus id (chosen once when the
// campus is created, never changed), so links and printed stickers keep working.
export const CAMPUS_SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/; // same rule as the database

export const isCampusSlug = (s: string): boolean => CAMPUS_SLUG.test(s);

/** "St. Mary's College, Mysuru" → "st-marys-college-mysuru". May be too short to use: check isCampusSlug. */
export function campusSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ'’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 63)
    .replace(/-+$/, '');
}

/** The start of every link to one campus: "/c/city-college". */
export const campusPath = (slug: string): string => `/c/${slug}`;

/** Splits "/c/city-college/q/a3f9" into the campus and the rest ("/q/a3f9"). No campus: the app's own one. */
export function splitCampusPath(pathname: string): { campus: string | null; rest: string } {
  const m = /^\/c\/([^/]+)(\/.*)?$/.exec(pathname);
  const slug = m?.[1].toLowerCase() ?? '';
  return m && isCampusSlug(slug) ? { campus: slug, rest: m[2] ?? '/' } : { campus: null, rest: pathname };
}
