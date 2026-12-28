// Copiado de Yotubei por tools/migrar-a-mysic.mjs. No editar a mano: se regenera.
import { useCallback, useEffect, useRef, useState } from 'react';
import { localAudioUrl, streamUrl, warmStream } from '../lib/api.js';
// Audio resuelto en el equipo del usuario (src-tauri/src/resolver.rs); el servidor queda de respaldo.
import { directAudioAvailable, directAudioUrl, forgetDirect, initDirectAudio, isDirectBlocked, warmDirect } from '../directAudio.js';
import { readStorage, writeStorage } from '../lib/storage.js';
// La cola, el respaldo de stream y el ciclo de vida del iframe son integraciones propias de Mysic.
import { insertIntoQueue } from '../queueOps.js';
import { HOVER_WARM_DELAY_MS, STALL_RELOAD_MS, clampSeek, engineReleaseDelay, isCurrentStreamSource, isSameSong, isStaleAfterPause, isSupersededPlay, resumePosition, shouldCreateEngine, shouldReloadAudioSource, shouldUseDirectAudio, stallAction } from '../playerEngine.js';
import { perfMark } from '../perfMarks.js';
import { fadeGain, pauseFadeGain } from '../fadeModel.js';

export const PLAY_EVENT = 'yotubei:play';
export const PAUSE_EVENT = 'yotubei:pause';
const PLAYER_STORAGE_KEY = 'mysic:youtube:player-song';
const IFRAME_API_URL = 'https://www.youtube.com/iframe_api';

let iframeApiPromise;

// Prepara una pista: en la app de escritorio la resuelve el propio equipo (~80 ms); si no, el servidor.
const warmAny = (id) => (directAudioAvailable() && !isDirectBlocked(id) ? warmDirect(id) : warmStream(id));

function loadIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (iframeApiPromise) return iframeApiPromise;
  iframeApiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };
    if (!document.querySelector(`script[src="${IFRAME_API_URL}"]`)) {
      const script = document.createElement('script');
      script.src = IFRAME_API_URL;
      script.async = true;
      script.onerror = () => {
        // Sin red al pedir play: se olvida el intento para que el siguiente lo repita.
        iframeApiPromise = undefined;
        script.remove();
        reject(new Error('No se pudo cargar el reproductor de YouTube.'));
      };
      document.head.appendChild(script);
    }
  });
  return iframeApiPromise;
}
// Solo calienta la conexión: iframe_api y el iframe (un proceso aparte) esperan al primer play.
export function preloadYoutubePlayer() {
  if (typeof document !== 'undefined' && !window.YT?.Player && !document.querySelector('link[data-yt-preconnect]')) {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = 'https://www.youtube.com';
    link.dataset.ytPreconnect = '';
    document.head.appendChild(link);
  }
  return Promise.resolve();
}

export function usePlayer({ isDownloaded, enabled = true, onQueueEnd, onQueueStart }) {
  const [restoredSong] = useState(() => readStorage(PLAYER_STORAGE_KEY, null));
  const restoringPausedSongRef = useRef(Boolean(restoredSong?.id));
  // Una canción restaurada se muestra sin motor: el iframe se crea al primer play o salto.
  const [engineArmed, setEngineArmed] = useState(() => !restoredSong?.id);
  // Lo mismo para <audio>: una canción restaurada en pausa no pide su stream hasta el primer play o salto.
  const [audioArmed, setAudioArmed] = useState(() => !restoredSong?.id);
  const hoverWarmRef = useRef(0);
  // Recarga la fuente de <audio> de la canción actual (misma canción): volver a elegirla, reanudar tras una pausa
  // larga o una carga que no termina. Sin esto el efecto de <audio> (que depende del id) no se repite y el indicador
  // de carga se quedaba girando sin que sonara nada.
  const [reloadNonce, setReloadNonce] = useState(0);
  const pausedAtRef = useRef(0);
  const stallRetriesRef = useRef(0);
  // Posición pedida sin motor (o guardada al liberarlo); se aplica al crearlo.
  const pendingStartRef = useRef(0);
  const audioRef = useRef(null);
  const iframeHostRef = useRef(null);
  const youtubeRef = useRef(null);
  const youtubeCreatingRef = useRef(false);
  const youtubeCreatedRef = useRef(null);
  const youtubeReadyRef = useRef(false);
  const pendingVideoIdRef = useRef(null);
  const nextRef = useRef(() => {});
  const queueBoundaryRef = useRef({ onQueueEnd, onQueueStart });
  const [queue, setQueue] = useState(() => restoredSong?.id ? [restoredSong] : []);
  const [currentIndex, setCurrentIndex] = useState(() => restoredSong?.id ? 0 : -1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(() => readStorage('volume', 0.8));
  const [seeking, setSeeking] = useState(false);
  const currentSong = currentIndex >= 0 ? queue[currentIndex] : null;
  const videoId = currentSong?.id;
  const isLocal = Boolean(currentSong && (currentSong.local || isDownloaded(currentSong.id)));
  // El stream directo evita el arranque lento del iframe. Si una pista concreta falla, solo esa
  // pista cae al iframe durante esta sesión.
  const [streamFailedIds, setStreamFailedIds] = useState([]);
  // Pistas cuya fuente directa falló: esas pasan al servidor (y solo si este también falla, al iframe).
  const [directFailedIds, setDirectFailedIds] = useState([]);
  const directRef = useRef(false);
  const isStreamed = shouldUseDirectAudio({
    videoId,
    isLocal,
    streamFailed: Boolean(videoId && streamFailedIds.includes(videoId)),
  });
  const usesAudio = isLocal || isStreamed;
  const videoIdRef = useRef(videoId);
  videoIdRef.current = videoId;
  const streamedRef = useRef(false);
  streamedRef.current = isStreamed;
  const usesAudioRef = useRef(usesAudio);
  usesAudioRef.current = usesAudio;
  const volumeRef = useRef(volume);
  // Pausa con fundido: factor (1 → 0 en 1 s) que se multiplica al volumen mientras se está pausando.
  const pauseGainRef = useRef(1);
  const pauseFadeRef = useRef(null);
  const appliedGainRef = useRef(-1);
  // Cancela una pausa en curso (reanudar, otra canción): el volumen vuelve al instante, sin fundido.
  const cancelPauseFade = useCallback(() => {
    if (!pauseFadeRef.current) return false;
    clearInterval(pauseFadeRef.current);
    pauseFadeRef.current = null;
    pauseGainRef.current = 1;
    appliedGainRef.current = -1;
    return true;
  }, []);
  // applyFade se define más abajo (necesita el estado del motor); la pausa la llama a través de este ref.
  const applyFadeRef = useRef(() => {});
  // Baja el volumen a 0 en 1 s y entonces pausa. El botón pasa a "reproducir" al momento. Calcula el factor por el
  // tiempo transcurrido: si el temporizador se ralentiza (ventana minimizada) la pausa no se alarga.
  const startPauseFade = useCallback((pauseNow) => {
    if (pauseFadeRef.current) return;
    const startedAt = performance.now();
    const step = () => {
      const gain = pauseFadeGain(performance.now() - startedAt);
      pauseGainRef.current = gain;
      applyFadeRef.current();
      if (gain > 0) return;
      clearInterval(pauseFadeRef.current);
      pauseFadeRef.current = null;
      pauseNow();
      // Ya en pausa: al reanudar se aplica el volumen completo de inmediato (sin fundido de entrada).
      pauseGainRef.current = 1;
      appliedGainRef.current = -1;
    };
    pauseFadeRef.current = setInterval(step, 30);
    setIsPlaying(false);
    step();
  }, []);
  useEffect(() => () => clearInterval(pauseFadeRef.current), []);
  const progressMax = duration || currentSong?.durationSeconds || 0;
  const engineNeeded = shouldCreateEngine({ videoId, usesAudio, armed: engineArmed });
  const releaseDelay = engineReleaseDelay({ hasSong: Boolean(videoId), usesAudio, isPlaying, isBuffering });
  const nextSong = currentIndex >= 0 && queue.length > 1
    ? queue[(currentIndex + 1) % queue.length]
    : null;
  const nextSongId = nextSong?.id ?? null;
  const nextSongIsLocal = Boolean(nextSong && (nextSong.local || isDownloaded(nextSong.id)));
  // iframe_api solo se adelanta con una sesión activa: una cola restaurada en pausa no descarga nada.
  const nextSongNeedsEngine = Boolean(nextSongId && !nextSongIsLocal && isPlaying);

  useEffect(() => {
    void initDirectAudio();
  }, []);

  useEffect(() => {
    queueBoundaryRef.current = { onQueueEnd, onQueueStart };
  }, [onQueueEnd, onQueueStart]);

  const warmNow = useCallback((song) => {
    const id = typeof song === 'string' ? song : song?.id;
    if (!id || (typeof song === 'object' && song?.local) || isDownloaded(id)) return;
    warmAny(id).then(() => perfMark('stream-resolved', { id })).catch(() => {});
  }, [isDownloaded]);
  // Al pasar el cursor: solo se prepara la última fila en la que el puntero se detiene. Recorrer una lista
  // con el ratón no lanza una resolución por fila (cada una es una consulta completa a YouTube).
  // immediate (pulsar o enfocar una fila) no espera: el clic llega pocos milisegundos después.
  const warmSong = useCallback((song, immediate = false) => {
    clearTimeout(hoverWarmRef.current);
    if (immediate) {
      warmNow(song);
      return;
    }
    hoverWarmRef.current = setTimeout(() => warmNow(song), HOVER_WARM_DELAY_MS);
  }, [warmNow]);
  useEffect(() => () => clearTimeout(hoverWarmRef.current), []);

  const playFrom = useCallback((list, index) => {
    if (!list || index < 0 || index >= list.length) return;
    perfMark('playback-intent', { id: list[index]?.id });
    // Volver a elegir la canción que ya está cargada: el id no cambia, así que los efectos que cargan el audio no se
    // repiten. Se reinicia a mano desde el principio (sonando, en pausa, o con la carga atascada).
    const sameSong = isSameSong(videoIdRef.current, list[index].id);
    cancelPauseFade();
    clearTimeout(hoverWarmRef.current);
    warmNow(list[index]);
    if (list[index + 1]) warmNow(list[index + 1]);
    restoringPausedSongRef.current = false;
    pendingStartRef.current = 0;
    stallRetriesRef.current = 0;
    pausedAtRef.current = 0;
    setEngineArmed(true);
    setAudioArmed(true);
    setPlayerError('');
    setQueue(list);
    setCurrentIndex(index);
    setCurrentTime(0);
    setDuration(list[index].durationSeconds || 0);
    setIsBuffering(true);
    if (sameSong) {
      if (usesAudioRef.current) {
        if (directRef.current) forgetDirect(list[index].id);
        setReloadNonce((nonce) => nonce + 1);
      } else if (youtubeRef.current?.seekTo) {
        youtubeRef.current.seekTo(0, true);
        youtubeRef.current.playVideo?.();
        // El iframe ya está cargado: no hay carga que esperar (y si ya sonaba, no emite un estado nuevo que apague el indicador).
        setIsBuffering(false);
      }
    }
  }, [warmNow, cancelPauseFade]);

  // Vuelve a pedir la fuente de <audio> de la canción actual y sigue por donde iba.
  const reloadFromCurrent = useCallback(() => {
    const id = videoIdRef.current;
    if (!id) return;
    const audio = audioRef.current;
    if (directRef.current) forgetDirect(id);
    pendingStartRef.current = resumePosition(audio?.currentTime, audio?.duration);
    setPlayerError('');
    setIsBuffering(true);
    setReloadNonce((nonce) => nonce + 1);
  }, []);

  // Primera intención de reproducir la canción actual sin motor: lo crea (con autoplay).
  const wakeEngine = useCallback(() => {
    restoringPausedSongRef.current = false;
    pendingVideoIdRef.current = videoIdRef.current ?? null;
    setPlayerError('');
    setEngineArmed(true);
    setIsBuffering(true);
  }, []);

  const releaseEngine = useCallback(() => {
    youtubeCreatedRef.current?.destroy?.();
    iframeHostRef.current?.replaceChildren();
    youtubeCreatedRef.current = null;
    youtubeRef.current = null;
    youtubeReadyRef.current = false;
    youtubeCreatingRef.current = false;
  }, []);

  // Inserta canciones en la cola sin reiniciar la actual.
  const enqueue = useCallback((songs, options) => {
    const result = insertIntoQueue(queue, currentIndex, songs, options);
    if (result.queue === queue) return;
    setQueue(result.queue);
    setCurrentIndex(result.index);
  }, [queue, currentIndex]);

  const playShuffled = useCallback((list) => {
    if (!list?.length) return;
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    playFrom(shuffled, 0);
  }, [playFrom]);

  const playNext = useCallback(() => {
    if (currentIndex < queue.length - 1) playFrom(queue, currentIndex + 1);
    else {
      setIsPlaying(false);
      queueBoundaryRef.current.onQueueEnd?.();
    }
  }, [currentIndex, queue, playFrom]);
  useEffect(() => {
    nextRef.current = playNext;
  }, [playNext]);

  const togglePlay = useCallback(() => {
    if (!currentSong) return;
    restoringPausedSongRef.current = false;
    if (usesAudio) {
      const audio = audioRef.current;
      if (!audio) return;
      if (!audioArmed) {
        // Canción restaurada: el primer play carga la fuente (el efecto de <audio> la reproduce).
        setPlayerError('');
        setIsBuffering(true);
        setAudioArmed(true);
        return;
      }
      // Pulsar durante el fundido de pausa la cancela: sigue sonando, con el volumen completo al instante.
      if (cancelPauseFade()) { applyFadeRef.current(); setIsPlaying(true); return; }
      if (audio.paused) {
        // Reanudar no tiene fundido: el volumen completo se pone antes de que suene.
        appliedGainRef.current = -1;
        applyFadeRef.current();
        if (isStaleAfterPause(pausedAtRef.current)) {
          // Tras un rato en pausa la URL resuelta pudo caducar (play() se quedaba esperando sin error): se pide de nuevo.
          reloadFromCurrent();
          return;
        }
        // Si no suena enseguida, el indicador de carga lo vigila el temporizador de abajo (no gira para siempre).
        setIsBuffering(true);
        audio.play().catch(() => { setIsBuffering(false); setPlayerError('No se pudo iniciar la reproducción.'); });
      } else startPauseFade(() => audio.pause());
      return;
    }
    const player = youtubeRef.current;
    if (!player?.playVideo || !player?.pauseVideo) {
      // Sin motor (restaurada o liberado) o creándose: un segundo clic no lo crea dos veces.
      wakeEngine();
      return;
    }
    if (cancelPauseFade()) { applyFadeRef.current(); setIsPlaying(true); return; }
    if (player.getPlayerState?.() === window.YT?.PlayerState?.PLAYING) startPauseFade(() => player.pauseVideo());
    else {
      appliedGainRef.current = -1;
      applyFadeRef.current();
      player.playVideo();
    }
  }, [audioArmed, cancelPauseFade, currentSong, reloadFromCurrent, startPauseFade, usesAudio, wakeEngine]);

  // Una pista que lleva demasiado «cargando» sin sonar (fuente caducada, conexión cortada) se vuelve a pedir una vez;
  // si tampoco arranca, se avisa. Antes el indicador giraba para siempre y solo cambiar de canción lo arreglaba.
  useEffect(() => {
    if (!isBuffering || !usesAudio || !audioArmed || !videoId) return undefined;
    const timer = setTimeout(() => {
      if (stallAction(stallRetriesRef.current) === 'reload') {
        stallRetriesRef.current += 1;
        reloadFromCurrent();
        return;
      }
      stallRetriesRef.current = 0;
      setIsBuffering(false);
      setIsPlaying(false);
      setPlayerError('No se pudo reproducir esta canción. Vuelve a intentarlo.');
    }, STALL_RELOAD_MS);
    return () => clearTimeout(timer);
  }, [isBuffering, usesAudio, audioArmed, videoId, reloadNonce, reloadFromCurrent]);

  const playPrev = useCallback(() => {
    const position = usesAudio
      ? audioRef.current?.currentTime
      : youtubeRef.current?.getCurrentTime?.() ?? pendingStartRef.current;
    if ((position || 0) > 3) {
      if (usesAudio && audioRef.current) audioRef.current.currentTime = 0;
      else if (youtubeRef.current?.seekTo) youtubeRef.current.seekTo(0, true);
      else {
        pendingStartRef.current = 0;
        setCurrentTime(0);
      }
      return;
    }
    if (currentIndex > 0) playFrom(queue, currentIndex - 1);
    else queueBoundaryRef.current.onQueueStart?.();
  }, [currentIndex, queue, playFrom, usesAudio]);

  const closePlayer = useCallback(() => {
    cancelPauseFade();
    audioRef.current?.pause();
    youtubeRef.current?.pauseVideo?.();
    pendingVideoIdRef.current = null;
    pendingStartRef.current = 0;
    setQueue([]);
    setCurrentIndex(-1);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setIsBuffering(false);
    setPlayerError('');
  }, [cancelPauseFade]);

  useEffect(() => {
    writeStorage(PLAYER_STORAGE_KEY, currentSong?.id ? currentSong : null);
    if (currentSong?.id) perfMark('track-rendered', { id: currentSong.id });
  }, [currentSong]);

  useEffect(() => {
    if (!nextSongId) return undefined;
    if (!nextSongIsLocal) {
      if (streamFailedIds.includes(nextSongId)) {
        if (nextSongNeedsEngine) loadIframeApi().catch(() => {});
      } else warmAny(nextSongId).catch(() => {});
      return undefined;
    }

    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = localAudioUrl(nextSongId);
    audio.load();
    return () => {
      audio.removeAttribute('src');
      audio.load();
    };
  }, [nextSongId, nextSongIsLocal, nextSongNeedsEngine, streamFailedIds]);

  useEffect(() => {
    if (!engineNeeded) return undefined;
    let cancelled = false;
    loadIframeApi().then((YT) => {
      if (cancelled || !iframeHostRef.current) return;
      pendingVideoIdRef.current = videoId;
      if (youtubeRef.current?.loadVideoById && youtubeReadyRef.current) {
        const startSeconds = pendingStartRef.current;
        pendingStartRef.current = 0;
        youtubeRef.current.loadVideoById(startSeconds > 0 ? { videoId, startSeconds } : videoId);
      } else if (!youtubeCreatingRef.current) {
        youtubeCreatingRef.current = true;
        const createdStart = Math.floor(pendingStartRef.current);
        const iframeMount = document.createElement('div');
        iframeHostRef.current.replaceChildren(iframeMount);
        youtubeCreatedRef.current = new YT.Player(iframeMount, {
          width: 320,
          height: 200,
          videoId,
          playerVars: {
            autoplay: 1,
            controls: 0,
            enablejsapi: 1,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
            ...(createdStart > 0 ? { start: createdStart } : {}),
          },
          events: {
            onReady: (event) => {
              youtubeRef.current = event.target;
              youtubeReadyRef.current = true;
              youtubeCreatingRef.current = false;
              event.target.setVolume(Math.round(volumeRef.current * 100));
              const requestedVideoId = pendingVideoIdRef.current;
              pendingVideoIdRef.current = null;
              const startSeconds = pendingStartRef.current;
              pendingStartRef.current = 0;
              // Mientras se creaba se cerró el reproductor o la canción pasó a <audio>: no debe sonar.
              if (!videoIdRef.current || usesAudioRef.current) {
                event.target.stopVideo?.();
                return;
              }
              if (requestedVideoId && requestedVideoId !== videoId) {
                event.target.loadVideoById?.(startSeconds > 0 ? { videoId: requestedVideoId, startSeconds } : requestedVideoId);
                return;
              }
              // Un salto pedido durante la creación llega después del `start` inicial.
              if (startSeconds > 0 && Math.floor(startSeconds) !== createdStart) event.target.seekTo?.(startSeconds, true);
              event.target.playVideo?.();
            },
            onStateChange: (event) => {
              if (event.data === YT.PlayerState.PLAYING) {
                setIsPlaying(true);
                setIsBuffering(false);
                window.dispatchEvent(new CustomEvent(PLAY_EVENT));
              } else if (event.data === YT.PlayerState.BUFFERING) setIsBuffering(true);
              else if (event.data === YT.PlayerState.ENDED) nextRef.current();
              else if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.CUED) {
                setIsPlaying(false);
                setIsBuffering(false);
              }
            },
            onError: (event) => {
              youtubeCreatingRef.current = false;
              // El iframe solo se usa como respaldo de un stream fallido.
              const failedId = event.target?.getVideoData?.()?.video_id || videoIdRef.current;
              // Un error tardío de la canción anterior no debe alterar la actual.
              if (!failedId || failedId !== videoIdRef.current) return;
              setIsPlaying(false);
              setIsBuffering(false);
              setPlayerError('YouTube no permite reproducir esta canción incrustada.');
            },
          },
        });
      }
    }).catch((error) => {
      if (cancelled) return;
      if (!youtubeCreatedRef.current) youtubeCreatingRef.current = false;
      // Se desarma para que el siguiente play reintente la carga.
      if (!youtubeRef.current) setEngineArmed(false);
      setIsBuffering(false);
      setPlayerError(error.message);
    });
    return () => { cancelled = true; };
  }, [videoId, engineNeeded]);

  useEffect(() => releaseEngine, [releaseEngine]);

  // Libera el proceso del iframe cuando lleva tiempo sin usarse; pausar no lo destruye al momento.
  // La canción se lee de las refs: cambiar de pista por <audio> no debe reiniciar la cuenta.
  useEffect(() => {
    if (releaseDelay == null) return undefined;
    const timer = setTimeout(() => {
      if (!youtubeCreatedRef.current) return;
      // En pausa se guarda la posición: el siguiente play recrea el motor ahí.
      if (videoIdRef.current && !usesAudioRef.current) {
        pendingStartRef.current = resumePosition(youtubeRef.current?.getCurrentTime?.(), youtubeRef.current?.getDuration?.());
      }
      releaseEngine();
      setEngineArmed(false);
    }, releaseDelay);
    return () => clearTimeout(timer);
  }, [releaseDelay, releaseEngine]);

  // Qué fuente se cargó en <audio> la última vez (ver el efecto de abajo).
  const loadedAudioRef = useRef({ armed: false, directFailed: false, id: null, nonce: -1 });
  useEffect(() => {
    const audio = audioRef.current;
    // Sin intención de reproducir (canción restaurada al arrancar) no se pide nada.
    if (!videoId || !usesAudio || !audio || !audioArmed) {
      loadedAudioRef.current = { armed: false, directFailed: false, id: null, nonce: -1 };
      return;
    }
    // La lista de descargas (servidor y copias locales) termina de cargar unos segundos después de abrir la app. Si se
    // pulsa play antes, la canción empieza por streaming; al llegar la lista isLocal pasa a true y este efecto se
    // repetía: cambiaba la fuente al archivo local y la canción volvía a empezar desde el principio tras ~2 s. Con la
    // misma canción ya cargada, un cambio de isLocal no toca la fuente (la copia local se usa la próxima vez).
    const directFailed = directFailedIds.includes(videoId);
    const loaded = loadedAudioRef.current;
    const request = { armed: true, directFailed, id: videoId, nonce: reloadNonce };
    if (!shouldReloadAudioSource(loaded, request)) return;
    loadedAudioRef.current = request;
    youtubeRef.current?.pauseVideo?.();
    restoringPausedSongRef.current = false;
    const direct = !isLocal && directAudioAvailable() && !isDirectBlocked(videoId) && !directFailed;
    directRef.current = direct;
    audio.src = isLocal ? localAudioUrl(videoId) : direct ? directAudioUrl(videoId) : streamUrl(videoId);
    audio.load();
    // Salto pedido antes de cargar la fuente (barra o flechas sobre la canción restaurada).
    const startSeconds = pendingStartRef.current;
    pendingStartRef.current = 0;
    if (startSeconds > 0) audio.currentTime = startSeconds;
    // Elegir otra canción aborta este play() (AbortError): no es un fallo y no debe pintar un error
    // sobre la canción nueva.
    audio.play().catch((error) => {
      if (isSupersededPlay({ error, playId: videoId, currentId: videoIdRef.current })) return;
      setPlayerError(isLocal ? 'No se pudo reproducir el archivo descargado.' : 'No se pudo reproducir el audio de este vídeo.');
    });
  }, [videoId, usesAudio, isLocal, audioArmed, directFailedIds, reloadNonce]);

  // Fundido de 1 s al empezar y al terminar cada canción (fadeModel). Se aplica sobre el volumen elegido: en <audio>
  // con `volume` y en el iframe con setVolume, y solo se escribe cuando cambia. Se recalcula con un temporizador corto
  // mientras suena y en cada `timeupdate`, que el navegador sigue emitiendo con la ventana minimizada (los
  // temporizadores sí se ralentizan en segundo plano).
  const progressMaxRef = useRef(progressMax);
  progressMaxRef.current = progressMax;
  const applyFade = useCallback(() => {
    if (usesAudioRef.current) {
      const audio = audioRef.current;
      if (!audio) return;
      const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : progressMaxRef.current;
      const level = volumeRef.current * fadeGain(audio.currentTime, total) * pauseGainRef.current;
      if (Math.abs(level - appliedGainRef.current) < 0.004) return;
      appliedGainRef.current = level;
      audio.volume = Math.min(1, Math.max(0, level));
      return;
    }
    const player = youtubeRef.current;
    if (!player?.getCurrentTime || !player.setVolume) return;
    const total = player.getDuration?.() || progressMaxRef.current;
    const level = Math.round(volumeRef.current * 100 * fadeGain(player.getCurrentTime(), total) * pauseGainRef.current);
    if (level === appliedGainRef.current) return;
    appliedGainRef.current = level;
    player.setVolume(level);
  }, []);
  applyFadeRef.current = applyFade;

  useEffect(() => {
    volumeRef.current = volume;
    appliedGainRef.current = -1;
    if (audioRef.current) audioRef.current.volume = volume;
    youtubeRef.current?.setVolume?.(Math.round(volume * 100));
    // Con la canción sonando, el nivel nuevo respeta el fundido en curso.
    applyFade();
    writeStorage('volume', volume);
  }, [volume, applyFade]);

  useEffect(() => {
    appliedGainRef.current = -1;
    if (!isPlaying) return undefined;
    applyFade();
    const timer = setInterval(applyFade, usesAudio ? 30 : 100);
    return () => clearInterval(timer);
  }, [isPlaying, usesAudio, videoId, applyFade]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!youtubeRef.current || usesAudio || seeking) return;
      const nextTime = youtubeRef.current.getCurrentTime?.();
      const nextDuration = youtubeRef.current.getDuration?.();
      if (Number.isFinite(nextTime)) setCurrentTime(nextTime);
      if (Number.isFinite(nextDuration) && nextDuration > 0) setDuration(nextDuration);
    }, 500);
    return () => clearInterval(timer);
  }, [usesAudio, seeking]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentSong) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentSong.title,
      artist: currentSong.artist,
      album: currentSong.album,
      artwork: currentSong.thumbnail ? [{ src: currentSong.thumbnail }] : [],
    });
    navigator.mediaSession.setActionHandler('play', () => {
      if (cancelPauseFade()) { applyFadeRef.current(); setIsPlaying(true); return; }
      if (usesAudio && !audioArmed) setAudioArmed(true);
      else if (usesAudio) audioRef.current?.play();
      else if (youtubeRef.current?.playVideo) youtubeRef.current.playVideo();
      else wakeEngine();
    });
    navigator.mediaSession.setActionHandler('pause', () => startPauseFade(() => (usesAudio ? audioRef.current?.pause() : youtubeRef.current?.pauseVideo?.())));
    navigator.mediaSession.setActionHandler('previoustrack', playPrev);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
  }, [audioArmed, cancelPauseFade, currentSong, startPauseFade, usesAudio, playPrev, playNext, wakeEngine]);

  useEffect(() => {
    const pause = () => {
      audioRef.current?.pause();
      youtubeRef.current?.pauseVideo?.();
    };
    window.addEventListener(PAUSE_EVENT, pause);
    return () => window.removeEventListener(PAUSE_EVENT, pause);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (event) => {
      if (['INPUT', 'TEXTAREA', 'BUTTON'].includes(event.target.tagName)) return;
      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      } else if (event.code === 'ArrowRight' || event.code === 'ArrowLeft') {
        const value = Math.max(0, currentTime + (event.code === 'ArrowRight' ? 5 : -5));
        if (usesAudio && audioRef.current && audioArmed) audioRef.current.currentTime = value;
        else if (!usesAudio && youtubeRef.current?.seekTo) youtubeRef.current.seekTo(value, true);
        else if (videoId) {
          // Sin motor las flechas solo mueven la barra; la posición se aplica al reproducir.
          const target = clampSeek(value, progressMax);
          pendingStartRef.current = target;
          setCurrentTime(target);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [audioArmed, enabled, togglePlay, currentTime, usesAudio, videoId, progressMax]);

  const handleSeek = (event) => { setCurrentTime(Number(event.target.value)); setSeeking(true); };
  const commitSeek = (event) => {
    const value = Number(event.target.value);
    if (usesAudio && audioRef.current && audioArmed) audioRef.current.currentTime = value;
    else if (!usesAudio && youtubeRef.current?.seekTo) youtubeRef.current.seekTo(value, true);
    else if (videoId) {
      // Sin motor o sin fuente cargada: el salto lo arranca y la reproducción empieza en esa posición.
      pendingStartRef.current = clampSeek(value, progressMax);
      if (usesAudio) {
        setIsBuffering(true);
        setAudioArmed(true);
      } else wakeEngine();
    }
    setSeeking(false);
  };
  const audioProps = {
    ref: audioRef,
    // En Tauri el API vive en otro origen; sin credenciales el stream pierde la cuenta vinculada.
    crossOrigin: 'use-credentials',
    preload: 'auto',
    onCanPlay: () => perfMark('audio-canplay', { id: videoIdRef.current }),
    onPlay: () => { setIsPlaying(true); setIsBuffering(false); window.dispatchEvent(new CustomEvent(PLAY_EVENT)); },
    onPause: () => { pausedAtRef.current = Date.now(); setIsPlaying(false); setIsBuffering(false); }, // pausar mientras carga no debe dejar el indicador de carga girando
    onWaiting: () => setIsBuffering(true),
    onPlaying: () => { stallRetriesRef.current = 0; pausedAtRef.current = 0; setIsBuffering(false); perfMark('audio-playing', { id: videoIdRef.current }); },
    // Un stream sin longitud conocida informa Infinity: se conserva la duración del catálogo.
    onLoadedMetadata: (event) => { if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration); },
    onTimeUpdate: (event) => { applyFade(); if (!seeking) setCurrentTime(event.currentTarget.currentTime); },
    onEnded: playNext,
    onError: (event) => {
      // Un error tardío de la fuente anterior (ya se eligió otra canción) no debe marcar la actual como fallida.
      if (streamedRef.current && !isCurrentStreamSource(event.currentTarget?.src, videoIdRef.current)) return;
      if (streamedRef.current && directRef.current && videoIdRef.current) {
        // La fuente directa falló: se reintenta por el servidor sin pasar por el iframe.
        const failedId = videoIdRef.current;
        forgetDirect(failedId);
        pendingStartRef.current = resumePosition(event.currentTarget?.currentTime, event.currentTarget?.duration);
        setPlayerError('');
        setIsBuffering(true);
        setDirectFailedIds((current) => current.includes(failedId) ? current : [...current, failedId]);
        return;
      }
      setIsPlaying(false);
      if (streamedRef.current && videoIdRef.current) {
        const failedId = videoIdRef.current;
        pendingStartRef.current = resumePosition(event.currentTarget?.currentTime, event.currentTarget?.duration);
        setPlayerError('');
        setIsBuffering(true);
        setStreamFailedIds((current) => current.includes(failedId) ? current : [...current, failedId]);
        return;
      }
      setIsBuffering(false);
      setPlayerError(isLocal ? 'Error al cargar el audio descargado.' : 'No se pudo reproducir esta canción.');
    },
  };
  return {
    audioProps, iframeHostRef, isLocal, isStreamed, currentSong, currentIndex, queue,
    hasNext: currentIndex < queue.length - 1,
    isPlaying, isBuffering, playerError, currentTime, progressMax,
    progressPct: progressMax ? (currentTime / progressMax) * 100 : 0,
    volume, setVolume, playFrom, playShuffled, warmSong, enqueue, togglePlay, playNext, playPrev, closePlayer,
    handleSeek, commitSeek,
  };
}
