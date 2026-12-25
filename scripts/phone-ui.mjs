// Finding things in the viewer's interface, for the browser checks (Classic layout): what is behind More, the
// navigation mode, the floor chip.
/** Opens More. */
export async function openMore(page) {
  await page.getByTestId('more-button').click();
  await page.getByTestId('more-sheet').waitFor();
}
/** Opens More and presses one of its buttons: 'display', 'voice', 'share', 'tours', 'exits', 'timetable'… */
export async function pressInMore(page, id) {
  await openMore(page);
  await page.getByTestId(`more-${id}`).click();
}
/** Opens the navigation mode switch in the directions (Steps, Walk, Auto…). */
export async function openModes(page) {
  await page.getByTestId('mode-chip').waitFor({ timeout: 30000 });
  if (!(await page.getByTestId('mode-switch').count())) await page.getByTestId('mode-chip').click();
  await page.getByTestId('mode-switch').waitFor();
}
/** The navigation mode in use, e.g. "Steps". */
export const modeNow = async (page) => /^Mode: (.+)\. Change$/.exec((await page.getByTestId('mode-chip').getAttribute('aria-label')) ?? '')?.[1];
/** Shows another floor with the floor chip. */
export async function pickFloor(page, name) {
  await page.getByTestId('floor-chip').click();
  await page.getByTestId('floor-list').getByRole('button', { name, exact: true }).click();
}
