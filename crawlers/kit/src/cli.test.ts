import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TERM_NOT_PUBLISHED_EXIT, TermNotPublishedError, defineCrawler, runCrawler, type Offering } from './index.ts';

const offering: Offering = { sourceId: 'A1', courseCode: 'A1', title: '微積分', instructors: [], sourceUrl: 'https://example.edu/A1' };
const source = { name: 'test', url: 'https://example.edu/' };

async function run(crawl: () => Promise<Offering[]>) {
  const dir = mkdtempSync(join(tmpdir(), 'kit-cli-'));
  const out = join(dir, 'ntu-115-2.json');
  const previous = process.exitCode;
  process.exitCode = undefined;
  try {
    await runCrawler(defineCrawler({ school: 'ntu', source, crawl }), ['--', '--term', '115-2', '--out', out]);
    return { exitCode: process.exitCode, written: existsSync(out) ? readFileSync(out, 'utf8') : undefined };
  } finally {
    process.exitCode = previous;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a crawled term is written with a zero exit status', async () => {
  const result = await run(async () => [offering]);
  assert.equal(result.exitCode, undefined);
  assert.equal(JSON.parse(result.written!).term, '115-2');
});

test('TermNotPublishedError exits with TERM_NOT_PUBLISHED_EXIT and writes nothing', async () => {
  const result = await run(async () => { throw new TermNotPublishedError('not in the term menu'); });
  assert.equal(result.exitCode, TERM_NOT_PUBLISHED_EXIT);
  assert.equal(result.written, undefined);
});

test('other crawl errors and an empty crawl still reject', async () => {
  // An empty list is what a changed layout usually yields, so it is never taken as an unpublished term.
  await assert.rejects(run(async () => { throw new Error('layout changed'); }), /layout changed/);
  await assert.rejects(run(async () => []), /at least 1 element/);
});
