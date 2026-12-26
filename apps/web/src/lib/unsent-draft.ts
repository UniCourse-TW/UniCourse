import { beforeNavigate } from '$app/navigation';
import type { NavigationTarget } from '@sveltejs/kit';

/**
 * Asks before leaving a page with unsent text, as the settings page does; nothing is stored. Call it while
 * the component initialises. `unsent` runs on each attempt, so it can read the fields themselves. Links that
 * only change the query keep the page and its fields, so they never ask.
 */
export function confirmLeaving(message: string, unsent: (to: NavigationTarget | null) => boolean) {
  beforeNavigate(({ type, from, to, cancel }) => {
    if ((to && from && to.url.pathname === from.url.pathname) || !unsent(to)) return;
    // Closing or reloading only allows the browser's own prompt, which cancelling brings up.
    if (type === 'leave' || !confirm(message)) cancel();
  });
}
