import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createStreamHeadHandler } from './stream-head-route.mjs';
import { AudioStreamError } from './youtube/youtube/stream.mjs';

async function listen(app) {
  const server = await new Promise((resolve) => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}`,
  };
}

test('llena y sirve el tramo inicial en la primera petición bytes=0-', async () => {
  let prefetched = 0;
  const app = express();
  app.use((req, _res, next) => {
    req.mysicUser = { _id: 'one' };
    next();
  });
  app.get(
    '/stream/:id',
    createStreamHeadHandler({
      ready: () => true,
      requestYoutube: async () => ({}),
      resolve: async () => ({ url: 'https://audio.test/file', mimeType: 'audio/webm' }),
      peek: () => null,
      prefetch: async (_id, _stream, { cacheScope }) => {
        prefetched += 1;
        assert.equal(cacheScope, 'user:one');
        return {
          body: Buffer.from('head'),
          total: 100,
          contentType: 'audio/webm',
        };
      },
    }),
  );
  const { server, url } = await listen(app);
  try {
    const response = await fetch(`${url}/stream/dQw4w9WgXcQ`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), 'bytes 0-3/100');
    assert.equal(await response.text(), 'head');
    assert.equal(prefetched, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('deja los saltos no iniciales al proxy generado', async () => {
  const app = express();
  app.get('/stream/:id', createStreamHeadHandler({ ready: () => true }));
  app.get('/stream/:id', (_req, res) => res.status(299).end());
  const { server, url } = await listen(app);
  try {
    const response = await fetch(`${url}/stream/dQw4w9WgXcQ`, {
      headers: { Range: 'bytes=25-' },
    });
    assert.equal(response.status, 299);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('un fallo de resolución no se delega al proxy y se resuelve una sola vez', async () => {
  let resolves = 0;
  const app = express();
  app.get('/stream/:id', createStreamHeadHandler({
    ready: () => true,
    requestYoutube: async () => ({}),
    resolve: async () => { resolves += 1; throw new AudioStreamError('No disponible', { code: 'VIDEO_UNAVAILABLE', status: 404 }); },
  }));
  app.get('/stream/:id', (_req, res) => res.status(299).end());
  const { server, url } = await listen(app);
  try {
    const response = await fetch(`${url}/stream/dQw4w9WgXcQ`, { headers: { Range: 'bytes=0-' } });
    assert.equal(response.status, 404);
    assert.equal(resolves, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test('un 403 al llenar el tramo inicial invalida la URL y delega al proxy generado', async () => {
  const invalidated = [];
  const app = express();
  app.get('/stream/:id', createStreamHeadHandler({
    ready: () => true,
    requestYoutube: async () => ({}),
    resolve: async () => ({ url: 'https://audio.test/viejo', mimeType: 'audio/webm' }),
    peek: () => null,
    prefetch: async () => { throw new AudioStreamError('Cabecera no disponible', { code: 'AUDIO_HEAD_UNAVAILABLE', status: 502 }); },
    invalidate: (id, scope) => invalidated.push([id, scope]),
  }));
  app.get('/stream/:id', (_req, res) => res.status(299).end());
  const { server, url } = await listen(app);
  try {
    const response = await fetch(`${url}/stream/dQw4w9WgXcQ`, { headers: { Range: 'bytes=0-' } });
    assert.equal(response.status, 299);
    assert.deepEqual(invalidated, [['dQw4w9WgXcQ', 'anonymous']]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});