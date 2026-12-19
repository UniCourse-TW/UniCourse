import { json } from '@sveltejs/kit';
import { catalog } from '$lib/server/catalog';
import type { RequestHandler } from './$types';

// Stateless and public. The planner needs only a selection of public offering IDs and
// constraints. Do not forward the session, browser shortlist, or any other credentials.
export const POST: RequestHandler = async ({ request, setHeaders }) => {
  setHeaders({ 'cache-control': 'private, no-store' });
  const invalid = () => json({ code: 'invalid_body', message: '無法讀取條件，請重新設定。' }, { status: 400 });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return invalid();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  const result = await catalog(globalThis.fetch)
    .POST('/api/planner', { body, signal: AbortSignal.timeout(15_000) })
    .catch(() => null);
  if (result?.data) return json(result.data);
  if (result?.error && [400, 429].includes(result.response.status)) {
    return json(result.error, { status: result.response.status });
  }
  return json({ code: 'internal_error', message: '排課服務暫時無法使用，請稍後再試。' }, { status: 503 });
};
