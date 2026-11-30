import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { createDownloadsRouter } from './downloads.mjs';

async function seedDownload(root, userId, songId, title) {
  const userDir = path.join(root, userId);
  await fs.mkdir(userDir, { recursive: true });
  await fs.writeFile(path.join(userDir, `${songId}.m4a`), 'audio');
  await fs.writeFile(path.join(userDir, 'index.json'), JSON.stringify({
    items: [{ id: songId, title, artist: 'Prueba', hasCover: false }],
  }));
}

test('mantiene las descargas aisladas por cuenta', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-downloads-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await seedDownload(root, 'user-one', 'aaaaaaaaaaa', 'Canción uno');
  await seedDownload(root, 'user-two', 'bbbbbbbbbbb', 'Canción dos');

  const app = express();
  app.use((req, _res, next) => {
    req.mysicUser = { _id: { toString: () => req.get('x-test-user') } };
    next();
  });
  app.use(createDownloadsRouter({
    dir: root,
    resolveAudioStream: async () => { throw new Error('No debe descargar en esta prueba'); },
    invalidateStream() {},
  }));
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const one = await fetch(baseUrl, { headers: { 'x-test-user': 'user-one' } }).then((response) => response.json());
  const two = await fetch(baseUrl, { headers: { 'x-test-user': 'user-two' } }).then((response) => response.json());

  assert.deepEqual(one.items.map((item) => item.id), ['aaaaaaaaaaa']);
  assert.deepEqual(two.items.map((item) => item.id), ['bbbbbbbbbbb']);

  const deleted = await fetch(`${baseUrl}/aaaaaaaaaaa`, {
    method: 'DELETE',
    headers: { 'x-test-user': 'user-one' },
  });
  assert.equal(deleted.status, 200);
  assert.equal(await fs.readFile(path.join(root, 'user-two', 'bbbbbbbbbbb.m4a'), 'utf8'), 'audio');
});

test('rechaza una descarga duplicada en curso y cuotas por usuario', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-downloads-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let unblock;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.mysicUser = { _id: { toString: () => 'quota-user' } }; next(); });
  app.use(createDownloadsRouter({
    dir: root, maxConcurrent: 1, maxItems: 1,
    getYoutubeForUserFn: async () => ({}), getYoutubeFn: () => ({}),
    resolveAudioStream: async () => ({ url: 'https://audio.example/file' }), invalidateStream() {},
  }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => String(url).startsWith('https://audio.example')
    ? new Promise((resolve) => { unblock = () => resolve(new Response(Buffer.from('audio'), { headers: { 'content-length': '5' } })); })
    : originalFetch(url, options);
  t.after(() => { globalThis.fetch = originalFetch; unblock?.(); });
  const server = app.listen(0); t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const post = (id) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ song: { id } }) });
  assert.equal((await post('aaaaaaaaaaa')).status, 202);
  assert.equal((await post('aaaaaaaaaaa')).status, 409);
  assert.equal((await post('bbbbbbbbbbb')).status, 429);
});
test('peticiones simultáneas no superan el tope de trabajos ni duplican un id', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-downloads-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const unblockers = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.mysicUser = { _id: { toString: () => 'race-user' } }; next(); });
  app.use(createDownloadsRouter({
    dir: root, maxConcurrent: 2,
    // Resolver el cliente de YouTube tarda: durante esa espera entran las demás peticiones.
    getYoutubeForUserFn: async () => { await new Promise((resolve) => setTimeout(resolve, 40)); return {}; }, getYoutubeFn: () => ({}),
    resolveAudioStream: async () => ({ url: 'https://audio.example/file' }), invalidateStream() {},
  }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => String(url).startsWith('https://audio.example')
    ? new Promise((resolve) => { unblockers.push(() => resolve(new Response(Buffer.from('audio'), { headers: { 'content-length': '5' } }))); })
    : originalFetch(url, options);
  t.after(() => { globalThis.fetch = originalFetch; unblockers.forEach((unblock) => unblock()); });
  const server = app.listen(0); t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const post = (id) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ song: { id } }) }).then((response) => response.status);
  const same = await Promise.all([post('aaaaaaaaaaa'), post('aaaaaaaaaaa'), post('aaaaaaaaaaa')]);
  assert.deepEqual(same.slice().sort(), [202, 409, 409]);
  const others = await Promise.all([post('bbbbbbbbbbb'), post('ccccccccccc'), post('ddddddddddd')]);
  assert.equal(others.filter((status) => status === 202).length, 1, 'con tope 2 y una ya en curso solo cabe una más');
  assert.equal(others.filter((status) => status === 429).length, 2);
});