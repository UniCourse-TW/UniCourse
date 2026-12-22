import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TermNotPublishedError, type HttpClient } from '@unicourse/crawler-kit';
import { crawler } from './crawler.ts';

const sample = (name: string) => readFileSync(new URL(`./samples/${name}`, import.meta.url), 'utf8');

function fakeHttp(results: string) {
  return { text: async (url: string) => url.includes('search_for_02_dpt') ? sample('dept-options.html') : results } as unknown as HttpClient;
}

test('a search that reports 0 classes is not published; rows that do not parse are an error', async () => {
  const ctx = { term: '115-2', year: 115, semester: 2, log: () => {} };
  const zero = sample('search-result-ch.html').replace(/(共查詢到(?:<[^>]*>|\s)*)\d+/, '$10');
  await assert.rejects(crawler.crawl({ ...ctx, http: fakeHttp(zero) }), TermNotPublishedError);
  // A positive count with no parsable rows (a changed layout) must not pass as an unpublished term.
  const broken = sample('search-result-ch.html').replace(/<tr/g, '<div');
  await assert.rejects(crawler.crawl({ ...ctx, http: fakeHttp(broken) }), (error) => !(error instanceof TermNotPublishedError));
});
