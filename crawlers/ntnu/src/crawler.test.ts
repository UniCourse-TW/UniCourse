import assert from 'node:assert/strict';
import test from 'node:test';
import { TermNotPublishedError, type HttpClient } from '@unicourse/crawler-kit';
import { crawler } from './crawler.ts';

function fakeHttp(departments: string) {
  return { text: async (url: string) => url.includes('CofnameCtrl') ? departments : '' } as unknown as HttpClient;
}

test('only an exact [] department list means the term is not published', async () => {
  const ctx = { term: '116-1', year: 116, semester: 1, log: () => {} };
  await assert.rejects(crawler.crawl({ ...ctx, http: fakeHttp('[]\n') }), TermNotPublishedError);
  // The site answers an error page when the session is missing; that is a failure, not an empty term.
  const errorPage = '<!DOCTYPE html><html><head><title>錯誤訊息(Error Message)</title></head><body>非法執行 Wrong Access</body></html>';
  await assert.rejects(crawler.crawl({ ...ctx, http: fakeHttp(errorPage) }), (error) => !(error instanceof TermNotPublishedError) && /unexpected department list/.test(String(error)));
});
