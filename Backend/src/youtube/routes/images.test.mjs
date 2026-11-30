import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { createImagesRouter, fetchAllowedImage } from './images.mjs';

const image = () => new Response(Buffer.from('image'), { headers: { 'content-type': 'image/jpeg', 'content-length': '5' } });

test('el proxy rechaza URLs privadas y no escribe una imagen', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-images-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const app = express(); app.use(createImagesRouter({ dir, fetchFn: async () => { throw new Error('no debe llamar'); } }));
  const server = app.listen(0); t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/?u=${encodeURIComponent('https://127.0.0.1/a.jpg')}`);
  assert.equal(response.status, 400);
  assert.deepEqual(await fs.readdir(dir), []);
});

test('limita tamaño, redirecciones y tasa del proxy de imágenes', async (t) => {
  await assert.rejects(() => fetchAllowedImage('https://i.ytimg.com/a.jpg', { maxBytes: 4, fetchFn: async () => new Response(Buffer.from('12345'), { headers: { 'content-type': 'image/jpeg' } }) }));
  await assert.rejects(() => fetchAllowedImage('https://i.ytimg.com/a.jpg', { fetchFn: async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } }) }));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-images-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const router = createImagesRouter({ dir, fetchFn: async () => image(), requestsPerMinute: 2, maxEntries: 1, trimEvery: 1 });
  const app = express(); app.use(router);
  const server = app.listen(0); t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/?u=${encodeURIComponent('https://i.ytimg.com/a.jpg')}`;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(`${url}2`)).status, 200);
  assert.equal((await fs.readdir(dir)).filter((name) => /\.jpg$/.test(name)).length, 1, 'expulsa la entrada más antigua');
  assert.equal((await fetch(url)).status, 429);
});

test('servir del disco no cuenta para el límite; solo las descargas externas', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-images-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let fetches = 0;
  const app = express(); app.use(createImagesRouter({ dir, fetchFn: async () => { fetches += 1; return image(); }, requestsPerMinute: 1 }));
  const server = app.listen(0); t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/?u=${encodeURIComponent('https://i.ytimg.com/a.jpg')}`;
  for (let n = 0; n < 5; n += 1) assert.equal((await fetch(url)).status, 200, `petición ${n + 1} desde el disco`);
  assert.equal(fetches, 1);
  assert.equal((await fetch(`${url}2`)).status, 429, 'una segunda descarga externa sí supera el límite de 1');
});

test('recortes simultáneos con archivos que desaparecen no descartan la imagen recién guardada', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mysic-images-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const router = createImagesRouter({ dir, fetchFn: async () => image(), maxEntries: 2, trimEvery: 1, requestsPerMinute: 1000 });
  const app = express(); app.use(router);
  const server = app.listen(0); t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const responses = await Promise.all(Array.from({ length: 12 }, (_, n) => fetch(`${base}/?u=${encodeURIComponent(`https://i.ytimg.com/${n}.jpg`)}`)));
  assert.deepEqual(responses.map((response) => response.status), Array(12).fill(200));
  await router.settled();
  assert.ok((await fs.readdir(dir)).filter((name) => /\.jpg$/.test(name)).length <= 12);
});

test('el límite de tiempo cubre la lectura del cuerpo', async () => {
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1])); } }); // nunca termina
  const fetchFn = async (_url, { signal }) => {
    const response = new Response(body, { headers: { 'content-type': 'image/jpeg' } });
    signal.addEventListener('abort', () => body.cancel().catch(() => {}));
    return response;
  };
  const started = Date.now();
  await assert.rejects(() => fetchAllowedImage('https://i.ytimg.com/a.jpg', { fetchFn, timeoutMs: 80 }));
  assert.ok(Date.now() - started < 2000);
});