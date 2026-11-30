// Copiado de Yotubei por tools/migrar-a-mysic.mjs. No editar a mano: se regenera.
// backend/images.js
// Proxy de carátulas: el navegador pide las imágenes a localhost en vez de a Google.
// Evita bloqueos de extensiones, límites de ráfaga y problemas de referrer, y
// guarda una copia en disco para que las carátulas ya vistas funcionen sin internet.
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Hosts de imágenes de YouTube/Google, Discogs, Deezer, Spotify y Wikimedia
const ALLOWED_HOST_RE =
  /(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com|discogs\.com|dzcdn\.net|scdn\.co|wikimedia\.org)$/i;
const EXT_BY_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const TYPE_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_TYPE).map(([t, e]) => [e, t]));
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 2_000;
const MAX_REQUESTS_PER_MINUTE = 120;
const FETCH_TIMEOUT_MS = 10_000;
const TRIM_EVERY = 25;

export function isAllowedImageUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && ALLOWED_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

async function readLimited(body, maxBytes, signal) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const aborted = new Promise((_resolve, reject) => {
    if (signal?.aborted) reject(new Error('Tiempo de espera agotado leyendo la imagen'));
    signal?.addEventListener('abort', () => reject(new Error('Tiempo de espera agotado leyendo la imagen')), { once: true });
  });
  aborted.catch(() => {});
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      // La lectura del cuerpo no despierta sola al abortar si el servidor deja de enviar: se compite con la señal.
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('La imagen supera el tamaño permitido');
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Descarga una imagen permitida sin seguir redirecciones a un destino no validado. */
export async function fetchAllowedImage(url, { fetchFn = fetch, maxBytes = MAX_IMAGE_BYTES, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  let candidate = url;
  for (let redirects = 0; redirects <= 2; redirects += 1) {
    if (!isAllowedImageUrl(candidate)) throw new Error('Host de imagen no permitido');
    // El tiempo límite cubre también la lectura del cuerpo: un servidor que envía las cabeceras y luego gotea los bytes
    // no debe dejar la petición (ni su entrada en `inflight`) abierta indefinidamente.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(candidate, {
        headers: { 'User-Agent': UA, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
        redirect: 'manual', signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new Error('Redirección de imagen inválida');
        candidate = new URL(location, candidate).href;
        continue;
      }
      const type = (response.headers.get('content-type') || '').split(';')[0].trim();
      const length = Number(response.headers.get('content-length'));
      if (!response.ok || !EXT_BY_TYPE[type] || (Number.isFinite(length) && length > maxBytes)) {
        await response.body?.cancel();
        throw new Error('Respuesta de imagen no permitida');
      }
      return { buffer: await readLimited(response.body, maxBytes, controller.signal), type, url: candidate };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Demasiadas redirecciones de imagen');
}

// Variantes de menor tamaño por si Google rechaza la grande
function smallerVariants(url) {
  const out = [];
  if (/=w\d+-h\d+/.test(url)) {
    out.push(url.replace(/=w\d+-h\d+/, '=w226-h226'));
    out.push(url.replace(/=w\d+-h\d+/, '=w120-h120'));
  }
  if (/\/hq720\.jpg/.test(url)) out.push(url.replace(/\/hq720\.jpg.*$/, '/hqdefault.jpg'));
  return out;
}

/**
 * Guarda en la caché del proxy una imagen ya descargada por otro módulo (p. ej.
 * el agregador de fotos de artista), para que el navegador la reciba al instante.
 */
export async function storeInImageCache(dir, url, buffer, contentType) {
  const type = String(contentType || '').split(';')[0].trim();
  const ext = EXT_BY_TYPE[type];
  if (!ext) return false;
  const file = `${path.join(dir, createHash('sha1').update(url).digest('hex'))}.${ext}`;
  try {
    await fsp.access(file);
    return true; // ya estaba
  } catch {
    /* no existe todavía */
  }
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(tmp, buffer);
  await fsp.rename(tmp, file);
  return true;
}

export function createImagesRouter({ dir, fetchFn = fetch, maxBytes = MAX_IMAGE_BYTES, maxEntries = MAX_CACHE_ENTRIES, requestsPerMinute = MAX_REQUESTS_PER_MINUTE, trimEvery = TRIM_EVERY } = {}) {
  const router = express.Router();
  fs.mkdirSync(dir, { recursive: true });

  /** @type {Map<string, Promise<{file: string, type: string} | null>>} descargas en curso */
  const inflight = new Map();
  const requests = new Map();

  async function trimCache() {
    const files = await fsp.readdir(dir, { withFileTypes: true });
    // Un archivo puede desaparecer entre el listado y el stat (otro recorte, otra petición): se ignora, no se aborta.
    const entries = (await Promise.all(files.filter((entry) => entry.isFile() && /\.(jpg|png|webp|gif)$/i.test(entry.name)).map(async (entry) => {
      const file = path.join(dir, entry.name);
      try {
        return { file, mtimeMs: (await fsp.stat(file)).mtimeMs };
      } catch {
        return null;
      }
    }))).filter(Boolean);
    for (const entry of entries.sort((a, b) => a.mtimeMs - b.mtimeMs).slice(0, Math.max(0, entries.length - maxEntries))) await fsp.rm(entry.file, { force: true }).catch(() => {});
  }

  // El recorte recorre el directorio entero: nunca antes de servir una imagen, nunca dos a la vez y no tras cada descarga
  // (el tope se rebasa unas decenas de archivos como mucho).
  let trimming = null;
  let writesSinceTrim = 0;
  function scheduleTrim() {
    writesSinceTrim += 1;
    if (trimming || writesSinceTrim < trimEvery) return trimming;
    writesSinceTrim = 0;
    trimming = trimCache().catch(() => {}).finally(() => { trimming = null; });
    return trimming;
  }

  let lastSweep = 0;
  function allowedRequest(ip) {
    const current = Date.now();
    // Barrido de IPs que no han vuelto en el último minuto: sin él el mapa crecía con cada IP distinta que tocaba la ruta.
    if (current - lastSweep > 60_000) {
      lastSweep = current;
      for (const [key, times] of requests) if (!times.some((time) => time > current - 60_000)) requests.delete(key);
    }
    const active = (requests.get(ip) || []).filter((time) => time > current - 60_000);
    if (active.length >= requestsPerMinute) {
      requests.set(ip, active);
      return false;
    }
    active.push(current); requests.set(ip, active); return true;
  }

  function cacheBase(url) {
    return path.join(dir, createHash('sha1').update(url).digest('hex'));
  }

  async function findCached(base) {
    for (const ext of Object.keys(TYPE_BY_EXT)) {
      const file = `${base}.${ext}`;
      try {
        await fsp.access(file);
        return { file, type: TYPE_BY_EXT[ext] };
      } catch {
        /* no existe */
      }
    }
    return null;
  }

  async function fetchToCache(url, base) {
    const candidates = [url, ...smallerVariants(url)];
    for (const candidate of candidates) {
      try {
        const { buffer, type } = await fetchAllowedImage(candidate, { fetchFn, maxBytes });
        const file = `${base}.${EXT_BY_TYPE[type]}`;
        const tmp = `${file}.${process.pid}.tmp`;
        await fsp.writeFile(tmp, buffer);
        await fsp.rename(tmp, file);
        scheduleTrim();
        return { file, type };
      } catch {
        /* probamos la siguiente variante */
      }
    }
    return null;
  }

  router.get('/', async (req, res) => {
    const url = String(req.query.u || '');
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return res.status(400).json({ error: 'URL inválida' });
    }
    if (!isAllowedImageUrl(url)) {
      return res.status(400).json({ error: 'Host no permitido' });
    }

    const base = cacheBase(url);
    let entry = await findCached(base);
    if (!entry) {
      // Solo las peticiones que obligan a descargar de fuera cuentan para el límite: servir del disco es barato.
      if (!inflight.has(url) && !allowedRequest(req.ip || req.socket.remoteAddress || 'unknown')) return res.status(429).json({ error: 'Demasiadas peticiones de imágenes' });
      if (!inflight.has(url)) {
        inflight.set(url, fetchToCache(url, base).finally(() => inflight.delete(url)));
      }
      entry = await inflight.get(url);
    }
    if (!entry) return res.status(502).json({ error: 'No se pudo obtener la imagen' });

    res.sendFile(entry.file, {
      headers: {
        'Content-Type': entry.type,
        'Cache-Control': 'public, max-age=31536000, immutable',
        // Permite cargarla desde otro origen aunque haya helmet (p. ej. Mysic)
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  });

  // Para las pruebas: resuelve cuando no hay ningún recorte de caché en curso.
  router.settled = () => trimming ?? Promise.resolve();
  return router;
}
