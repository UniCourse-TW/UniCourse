import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { HttpClient } from './index.ts';

// A loopback server only: these tests never reach a real site.
async function serve(handler: (request: IncomingMessage, response: ServerResponse, hit: number) => void) {
  const hits = new Map<string, number>();
  const server = createServer((request, response) => {
    const hit = (hits.get(request.url!) ?? 0) + 1;
    hits.set(request.url!, hit);
    handler(request, response, hit);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    hits: (path: string) => hits.get(path) ?? 0,
    // Stalled responses are never finished by the handler; drop them so close() returns.
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); })
  };
}

const body = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ id: i, title: `課程 ${i}` })) });

test('a body that stalls past the timeout after the headers is retried, then succeeds', async (t) => {
  const server = await serve((_request, response, hit) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write(body.slice(0, 100));
    if (hit > 1) response.end(body.slice(100)); // first attempt: headers + a little body, then nothing
  });
  t.after(server.close);
  const http = new HttpClient({ timeoutMs: 300, delayMs: 0, retries: 1 });
  assert.deepEqual(await http.json(`${server.origin}/archive.json`), JSON.parse(body));
  assert.equal(server.hits('/archive.json'), 2);
});

test('a slow body that finishes within the timeout is read in one attempt', async (t) => {
  const server = await serve((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    const chunks = body.match(/.{1,500}/gs)!;
    let i = 0;
    const timer = setInterval(() => {
      if (i < chunks.length) response.write(chunks[i++]);
      else { clearInterval(timer); response.end(); }
    }, 300 / (chunks.length + 4)); // trickles over ~250 ms, inside the 1 s timeout below
  });
  t.after(server.close);
  const http = new HttpClient({ timeoutMs: 1_000, delayMs: 0, retries: 1 });
  const started = Date.now();
  assert.deepEqual(await http.json(`${server.origin}/slow.json`), JSON.parse(body));
  assert.equal(server.hits('/slow.json'), 1);
  assert.ok(Date.now() - started >= 200, 'the body really arrived slowly');
});

test('a body that always stalls fails with the timeout after every retry', async (t) => {
  const server = await serve((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write('{"rows": [');
  });
  t.after(server.close);
  const http = new HttpClient({ timeoutMs: 200, delayMs: 0, retries: 1 });
  await assert.rejects(http.json(`${server.origin}/stuck.json`), { name: 'TimeoutError' });
  assert.equal(server.hits('/stuck.json'), 2);
});

test('a body read after the timeout has elapsed is still intact', async (t) => {
  // Over 1 MB in 16 KB writes, so the buffered (tee) branch really queues many chunks before the timeout fires.
  const large = Buffer.from(Array.from({ length: 200_000 }, (_, i) => `${i},`).join(''));
  const server = await serve((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    for (let offset = 0; offset < large.length; offset += 16_384) response.write(large.subarray(offset, offset + 16_384));
    response.end();
  });
  t.after(server.close);
  const http = new HttpClient({ timeoutMs: 300, delayMs: 0, retries: 0 });
  const response = await http.fetch(`${server.origin}/late.txt`);
  await new Promise((resolve) => setTimeout(resolve, 500)); // the attempt's timeout fires before the caller reads
  assert.ok(large.length > 1_000_000);
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(large));
});

test('a non-ASCII reason phrase and an unusual status pass through as native fetch returns them', async (t) => {
  // Raw TCP: node:http cannot send a UTF-8 reason phrase. Old IIS/Java servers do (`200 成功`).
  const lines: Record<string, string> = { '/zh': 'HTTP/1.1 200 成功', '/odd': 'HTTP/1.1 600 Weird' };
  const server = createTcpServer((socket) => {
    socket.once('data', (data) => {
      const path = data.toString('latin1').split(' ')[1];
      const payload = Buffer.from('ok');
      socket.end(Buffer.concat([Buffer.from(`${lines[path]}\r\ncontent-length: 2\r\nconnection: close\r\n\r\n`, 'utf8'), payload]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const http = new HttpClient({ delayMs: 0, retries: 0 });
  const zh = await http.fetch(`${origin}/zh`);
  assert.equal(zh.status, 200);
  assert.equal(await zh.text(), 'ok');
  assert.equal((await http.fetch(`${origin}/odd`)).status, 600);
});

test('the buffered response keeps status, headers, final URL and charset decoding', async (t) => {
  const server = await serve((request, response) => {
    if (request.url === '/old') {
      response.writeHead(302, { location: '/new?token=abc' });
      response.end();
    } else if (request.url === '/empty') {
      response.writeHead(204);
      response.end();
    } else {
      response.writeHead(200, { 'content-type': 'text/html; charset=big5', 'x-check': 'kept' });
      response.end(Buffer.from([0xa4, 0xa4, 0xa4, 0xe5])); // 中文 in Big5
    }
  });
  t.after(server.close);
  const http = new HttpClient({ delayMs: 0 });
  const response = await http.fetch(`${server.origin}/old`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-check'), 'kept');
  assert.equal(new URL(response.url).search, '?token=abc');
  assert.equal(response.redirected, true);
  await response.body?.cancel(); // what FCU does; harmless on a buffered body
  assert.equal(await http.text(`${server.origin}/new`), '中文');
  assert.equal((await http.fetch(`${server.origin}/empty`)).status, 204);
});
