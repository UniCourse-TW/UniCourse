import { deserialize } from '$app/forms';
import { invalidate } from '$app/navigation';
import { navigating } from '$app/state';

/** One message at a time, read out by the layout's live region (and shown as a toast). */
export interface ShortlistNotice {
  text: string;
  tone: 'done' | 'error';
  /** A link shown with the message, e.g. to the comparison. */
  link?: { href: string; label: string };
  /** A button shown with the message, e.g. undo. */
  undo?: { label: string; run: () => void };
}

class ShortlistUi {
  notice = $state<ShortlistNotice | null>(null);
  /** Bumped on every notice so the same text is announced again. */
  serial = $state(0);
  #timer: ReturnType<typeof setTimeout> | undefined;

  notify(notice: ShortlistNotice) {
    this.notice = notice;
    this.serial += 1;
    this.resume();
  }

  resume() {
    this.hold();
    // Errors and undo offers stay until dismissed (or, for undo, until leaving the page), so nobody has to
    // race a timer; plain confirmations fade after a while unless the pointer or focus is on them.
    if (this.notice?.tone === 'done' && !this.notice.undo) this.#timer = setTimeout(() => this.dismiss(), 4000);
  }

  hold() {
    clearTimeout(this.#timer);
  }

  dismiss() {
    clearTimeout(this.#timer);
    this.notice = null;
  }
}

export const shortlistUi = new ShortlistUi();

export type ShortlistResult = { ok: true; count: number } | { ok: false; message: string };

/**
 * Actions run one at a time: the browser list is a single cookie that the server rewrites from the copy
 * each request carries, so two requests in flight would each write their own copy and one change would be
 * lost. Quick clicks on several rows queue in this tab, and a Web Lock shared by every tab of this origin
 * makes other tabs wait too; each request then carries the cookie the previous one set. (Browsers without
 * Web Locks fall back to the per-tab queue. Plain form posts without JavaScript are one page at a time.)
 */
let queue: Promise<unknown> = Promise.resolve();
const LOCK = 'uc-shortlist';

function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  return locks ? (locks.request(LOCK, task) as Promise<T>) : task();
}

/** Posts one shortlist action the way an enhanced form does, then refreshes the layout's list. */
export function postShortlist(action: 'add' | 'remove', id: string): Promise<ShortlistResult> {
  const run = queue.then(() => exclusive(() => send(action, id)));
  queue = run.catch(() => undefined);
  return run;
}

export async function refreshShortlist() {
  // Invalidating the old route cancels a pending navigation in SvelteKit.
  // Refresh the destination instead, including when another link supersedes it.
  let navigation = navigating.complete;
  while (navigation) {
    await navigation.catch(() => undefined);
    if (navigating.complete === navigation) break;
    navigation = navigating.complete;
  }
  await invalidate('app:shortlist');
}

async function send(action: 'add' | 'remove', id: string): Promise<ShortlistResult> {
  const body = new FormData();
  body.set('id', id);
  try {
    const response = await fetch(`/shortlist?/${action}`, {
      method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
    });
    const result = deserialize(await response.text());
    if (result.type === 'success' || result.type === 'redirect') {
      await refreshShortlist();
      const count = result.type === 'success' && typeof result.data?.count === 'number' ? result.data.count : -1;
      return { ok: true, count };
    }
    return { ok: false, message: messageOf(result) };
  } catch {
    return { ok: false, message: '連線中斷，請再試一次。' };
  }
}

/** The user-facing message in a failed action result. */
export function messageOf(result: { type: string; data?: unknown; error?: unknown }) {
  const data = result.data;
  if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') return data.message;
  return '暫時無法完成，請稍後再試。';
}
