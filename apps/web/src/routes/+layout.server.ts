import { loadShortlist } from '$lib/server/shortlist';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => {
  // Re-run alone (not the page) after a shortlist change, so search results are not fetched again.
  event.depends('app:shortlist');
  const preference = event.cookies.get('uc_theme');
  const theme = preference === 'light' || preference === 'dark' ? preference : undefined;
  return { user: event.locals.user, theme, shortlist: await loadShortlist(event) };
};
