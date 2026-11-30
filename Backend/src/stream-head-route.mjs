import { VIDEO_ID_RE } from './youtube/utils/http.mjs';
import { getYoutubeForUser } from './youtube/youtube/accountLink.mjs';
import { getYoutube, isYoutubeReady } from './youtube/youtube/client.mjs';
import {
  invalidateStream,
  peekStreamHead,
  prefetchStreamHead,
  resolveAudioStream,
} from './youtube/youtube/stream.mjs';
import {
  applyAudioCors,
  streamErrorResponse,
  streamHeadResponse,
} from './youtube/routes/stream.mjs';
import { AudioStreamError } from './youtube/youtube/stream.mjs';

const youtubeFor = async (req) =>
  (await getYoutubeForUser(req.mysicUser)) ?? getYoutube();

export function createStreamHeadHandler(deps = {}) {
  const ready = deps.ready ?? isYoutubeReady;
  const requestYoutube = deps.requestYoutube ?? youtubeFor;
  const resolve = deps.resolve ?? resolveAudioStream;
  const peek = deps.peek ?? peekStreamHead;
  const prefetch = deps.prefetch ?? prefetchStreamHead;
  const invalidate = deps.invalidate ?? invalidateStream;

  return async function streamHead(req, res, next) {
    const id = String(req.params.id || '');
    if (
      !ready() ||
      !VIDEO_ID_RE.test(id) ||
      !/^bytes=0-$/.test(String(req.headers.range || '').trim())
    )
      return next();

    const cacheScope = req.mysicUser?._id
      ? `user:${req.mysicUser._id}`
      : 'anonymous';
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once('aborted', abort);
    res.once('close', abort);
    // Un fallo al RESOLVER (vídeo privado, borrado, limitado) es definitivo: se responde aquí y no se repite en la ruta
    // generada. Un fallo al llenar el tramo inicial (la URL cacheada caducó: 403/410) no lo es: se invalida la URL y se deja
    // pasar a la ruta generada, que sabe renovarla y reintentar.
    let stream;
    try {
      const youtube = await requestYoutube(req);
      stream = await resolve(id, { youtube, cacheScope });
    } catch (error) {
      req.off('aborted', abort);
      res.off('close', abort);
      if (controller.signal.aborted) return undefined;
      if (error instanceof AudioStreamError) {
        const response = streamErrorResponse(error);
        return res.status(response.status).json(response.body);
      }
      console.warn(`[stream] no se pudo resolver ${id}: ${error.message}`);
      return next();
    }
    try {
      const head =
        peek(id, cacheScope, { url: stream.url }) ??
        (await prefetch(id, stream, { cacheScope, signal: controller.signal }));
      const prepared = streamHeadResponse(req.headers.range, head);
      if (!prepared) return next();
      applyAudioCors(req, res);
      res.status(prepared.status).set(prepared.headers);
      return res.end(prepared.body);
    } catch (error) {
      if (controller.signal.aborted) return undefined;
      invalidate(id, cacheScope);
      console.warn(
        `[stream] no se pudo llenar el tramo inicial de ${id}: ${error.message}`,
      );
      return next();
    } finally {
      req.off('aborted', abort);
      res.off('close', abort);
    }
  };
}
