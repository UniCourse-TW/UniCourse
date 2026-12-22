import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TermNotPublishedError, type HttpClient } from '@unicourse/crawler-kit';
import { crawler } from './crawler.ts';
import { sourceUrl } from './parse.ts';

const sample = (name: string) => readFileSync(new URL(`./samples/${name}`, import.meta.url), 'utf8');

test('a term missing from every department term menu is not published', async () => {
  // department-1334-empty.html: the menu has no 115_1 and the table is empty.
  const http = {
    text: async (url: string) => url === sourceUrl
      ? '<div id="region-main"><a href="syllabus_dep.php?cd=1334">1334</a></div>'
      : sample('department-1334-empty.html')
  } as unknown as HttpClient;
  await assert.rejects(crawler.crawl({ term: '115-1', year: 115, semester: 1, http, log: () => {} }), TermNotPublishedError);
});

test('an empty term menu or a missing table body is an error, not an unpublished term', async () => {
  const empty = sample('department-1334-empty.html');
  const noMenu = empty.replace(/<option[^>]*>[^<]*<\/option>/g, '');
  assert.notEqual(noMenu, empty);
  const page = sample('department-I001-115-1.html');
  const noBody = page.replace(/<tbody[\s\S]*<\/tbody>/, '');
  assert.notEqual(noBody, page);
  for (const [code, html] of [['1334', noMenu], ['I001', noBody]]) {
    const http = {
      text: async (url: string) => url === sourceUrl
        ? `<div id="region-main"><a href="syllabus_dep.php?cd=${code}">${code}</a></div>`
        : html
    } as unknown as HttpClient;
    await assert.rejects(crawler.crawl({ term: '115-1', year: 115, semester: 1, http, log: () => {} }),
      (error) => !(error instanceof TermNotPublishedError), code);
  }
});
