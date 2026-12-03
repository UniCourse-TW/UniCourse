import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpClient } from '@unicourse/crawler-kit';
import { crawler } from './crawler.ts';

test('rejects a result page replayed at another offset after a timeout', async (t) => {
  const rows = Array.from({ length: 150 }, (_, index) => {
    const serial = String(10000 + index);
    const cells = [
      serial, '示範系', 'DEMO101', '',
      '<a href="print_table.php?semester=115-1">資料結構</a>',
      '', '3', '', '', '', '', '', '', '', '', ''
    ];
    return `<tr align="center">${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
  });
  const firstPage = `共查詢到 300 筆<table>${rows.join('')}</table>`;
  const offsets: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/search_for_02_dpt.php')) return new Response('');
    const offset = url.searchParams.get('startrec')!;
    if (!url.searchParams.has('lang')) {
      offsets.push(offset);
      if (offset === '150' && offsets.length === 2) {
        throw new DOMException('source timed out', 'TimeoutError');
      }
    }
    return new Response(firstPage);
  });

  await assert.rejects(
    crawler.crawl({
      term: '115-1',
      year: 115,
      semester: 1,
      http: new HttpClient({ retries: 1, delayMs: 0 }),
      log: () => {}
    }),
    /CH page startrec=150 repeats startrec=0/
  );
  assert.deepEqual(offsets, ['0', '150', '150']);
});
