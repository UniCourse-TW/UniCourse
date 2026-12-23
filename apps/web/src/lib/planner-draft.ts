import type { BlockedTime, PlanRequest } from '@unicourse/api-client';

// Per-tab only. No timetable, titles, contacts, authentication tokens or solver responses.
const key = 'uc:planner:v1';
export type Draft = {
  owner: string | null;
  term: string;
  ids: string[];
  request: PlanRequest;
  order?: 'rank' | 'credits';
  selected: string[] | null; // [] restores a search that returned no plans.
};

export function clearOtherDraft(owner: string | null) {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw && JSON.parse(raw)?.owner !== owner) sessionStorage.removeItem(key);
  } catch { /* Storage disabled or unreadable. Never require storage to plan. */ }
}

export function saveDraft(draft: Draft) {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function ids(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 50
    && value.every((id) => typeof id === 'string' && /^\d{1,18}$/.test(id))
    && new Set(value).size === value.length;
}

function validBlock(block: BlockedTime) {
  return block && [block.day, block.start, block.end].every(Number.isInteger)
    && block.day >= 1 && block.day <= 7 && block.start >= 0 && block.start < block.end && block.end <= 1440;
}

function credits(n: number) {
  return Number.isFinite(n) && n >= 0 && n <= 60 && Math.abs(Math.round(n * 100) - n * 100) < 1e-8;
}

function validDraft(draft: Draft) {
  if (!ids(draft.ids) || (draft.selected !== null && !ids(draft.selected))) return false;
  const r = draft.request;
  return r && ids(r.offeringIds) && r.offeringIds.every((id) => draft.ids.includes(id))
    && ids(r.requiredIds) && r.requiredIds.every((id) => r.offeringIds.includes(id))
    && credits(r.minCredits) && credits(r.maxCredits) && r.minCredits <= r.maxCredits
    && Number.isInteger(r.travelMinutes) && r.travelMinutes >= 0 && r.travelMinutes <= 240
    && typeof r.avoidEarly === 'boolean' && Array.isArray(r.unavailable)
    && r.unavailable.length <= 32 && r.unavailable.every(validBlock);
}

// Keep the previous single-term format at the top level and clear all terms on account changes.
export function loadTerms(owner: string | null, terms: string[]) {
  const drafts = new Map<string, Draft>();
  let lastTerm: string | undefined;
  try {
    const saved: (Draft & { otherTerms?: Draft[] }) | null = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved && saved.owner === owner) {
      const { otherTerms, ...active } = saved;
      for (const draft of Array.isArray(otherTerms) ? otherTerms : []) {
        if (draft?.owner === owner && terms.includes(draft.term) && validDraft(draft)) drafts.set(draft.term, draft);
      }
      if (terms.includes(active.term) && validDraft(active)) {
        drafts.set(active.term, active);
        lastTerm = active.term;
      }
    }
  } catch { /* Storage disabled or unreadable. */ }
  return { drafts, lastTerm };
}

export function saveTerm(drafts: Map<string, Draft>, draft: Draft) {
  // Keep the last usable settings while a number field is incomplete.
  if (!validDraft(draft)) return;
  drafts.set(draft.term, draft);
  const saved = { ...draft, otherTerms: [...drafts.values()].filter((d) => d.term !== draft.term) };
  return saveDraft(saved);
}
