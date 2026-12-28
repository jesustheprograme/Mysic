import assert from 'node:assert/strict'
import test from 'node:test'
import {
  RELEASE_AUDIO_MS,
  RELEASE_CLOSED_MS,
  RELEASE_PAUSED_MS,
  STALE_AFTER_PAUSE_MS,
  STALL_RELOAD_MS,
  clampSeek,
  engineReleaseDelay,
  isCurrentStreamSource,
  isSameSong,
  isStaleAfterPause,
  isSupersededPlay,
  resumePosition,
  shouldCreateEngine,
  shouldReloadAudioSource,
  shouldUseDirectAudio,
  stallAction,
} from './playerEngine.js'

test('isSameSong: volver a elegir la canción cargada se detecta (para reiniciarla); sin canción nunca coincide', () => {
  assert.equal(isSameSong('abc', 'abc'), true)
  assert.equal(isSameSong('abc', 'xyz'), false)
  assert.equal(isSameSong(undefined, undefined), false)
  assert.equal(isSameSong(null, null), false)
})

test('isStaleAfterPause: solo una pausa larga obliga a recargar la fuente al reanudar', () => {
  const now = 1_000_000_000
  assert.equal(isStaleAfterPause(0, now), false, 'sin marca de pausa no hay nada que recargar')
  assert.equal(isStaleAfterPause(now - 1000, now), false)
  assert.equal(isStaleAfterPause(now - STALE_AFTER_PAUSE_MS, now), true)
  assert.equal(isStaleAfterPause(now - STALE_AFTER_PAUSE_MS - 1, now), true)
})

test('stallAction: una pista que no arranca se reintenta una vez y después se avisa (no gira para siempre)', () => {
  assert.equal(stallAction(0), 'reload')
  assert.equal(stallAction(1), 'fail')
  assert.equal(stallAction(5), 'fail')
  assert.ok(STALL_RELOAD_MS >= 5000 && STALL_RELOAD_MS <= 30_000, 'ni tan corto que reintente cargas lentas ni tan largo que parezca colgado')
})

test('una canción restaurada en pausa no crea el iframe hasta que hay intención de reproducir', () => {
  assert.equal(shouldCreateEngine({ videoId: 'abc', usesAudio: false, armed: false }), false)
  assert.equal(shouldCreateEngine({ videoId: 'abc', usesAudio: false, armed: true }), true)
})

test('sin canción o sonando por <audio> nunca se crea el iframe', () => {
  assert.equal(shouldCreateEngine({ videoId: undefined, usesAudio: false, armed: true }), false)
  assert.equal(shouldCreateEngine({ videoId: 'abc', usesAudio: true, armed: true }), false)
})

test('el audio directo es la ruta principal y el iframe queda como respaldo', () => {
  assert.equal(shouldUseDirectAudio({ videoId: 'abc', isLocal: false, streamFailed: false }), true)
  assert.equal(shouldUseDirectAudio({ videoId: 'abc', isLocal: false, streamFailed: true }), false)
  assert.equal(shouldUseDirectAudio({ videoId: 'abc', isLocal: true, streamFailed: false }), false)
  assert.equal(shouldUseDirectAudio({ videoId: undefined, isLocal: false, streamFailed: false }), false)
})

test('el iframe en uso no se libera; pausar solo lo libera tras una espera larga', () => {
  assert.equal(engineReleaseDelay({ hasSong: true, usesAudio: false, isPlaying: true, isBuffering: false }), null)
  assert.equal(engineReleaseDelay({ hasSong: true, usesAudio: false, isPlaying: false, isBuffering: true }), null)
  assert.equal(engineReleaseDelay({ hasSong: true, usesAudio: false, isPlaying: false, isBuffering: false }), RELEASE_PAUSED_MS)
  assert.ok(RELEASE_PAUSED_MS >= 5 * 60_000)
})

test('sin canción o con audio propio el iframe sobra y se libera antes', () => {
  assert.equal(engineReleaseDelay({ hasSong: false, usesAudio: false, isPlaying: false, isBuffering: false }), RELEASE_CLOSED_MS)
  // Aunque el <audio> esté sonando, el iframe no se usa.
  assert.equal(engineReleaseDelay({ hasSong: true, usesAudio: true, isPlaying: true, isBuffering: false }), RELEASE_AUDIO_MS)
  assert.ok(RELEASE_CLOSED_MS < RELEASE_AUDIO_MS)
})

test('resumePosition conserva la posición y reinicia una canción terminada', () => {
  assert.equal(resumePosition(42.5, 200), 42.5)
  assert.equal(resumePosition(199.6, 200), 0)
  assert.equal(resumePosition(200, 200), 0)
  assert.equal(resumePosition(42, 0), 42)
  for (const value of [0, -3, NaN, undefined, null, 'x']) assert.equal(resumePosition(value, 200), 0)
})

test('clampSeek acota a la duración conocida y nunca baja de cero', () => {
  assert.equal(clampSeek(30, 200), 30)
  assert.equal(clampSeek(250, 200), 200)
  assert.equal(clampSeek(-5, 200), 0)
  assert.equal(clampSeek(250, 0), 250)
  assert.equal(clampSeek(undefined, 200), 0)
})

test('isSupersededPlay: el play() abortado por elegir otra canción no es un error', () => {
  assert.equal(isSupersededPlay({ error: { name: 'AbortError' }, playId: 'a', currentId: 'a' }), true)
  assert.equal(isSupersededPlay({ error: { name: 'NotSupportedError' }, playId: 'a', currentId: 'b' }), true)
  assert.equal(isSupersededPlay({ error: { name: 'NotSupportedError' }, playId: 'a', currentId: 'a' }), false)
  assert.equal(isSupersededPlay({ error: undefined, playId: 'a', currentId: 'a' }), false)
})

test('isCurrentStreamSource: solo el stream de la canción actual puede marcarla como fallida', () => {
  assert.equal(isCurrentStreamSource('https://api.test/api/youtube/stream/abc123', 'abc123'), true)
  assert.equal(isCurrentStreamSource('https://api.test/api/youtube/stream/abc123?x=1', 'abc123'), true)
  assert.equal(isCurrentStreamSource('https://api.test/api/youtube/stream/OTRA', 'abc123'), false)
  assert.equal(isCurrentStreamSource('https://api.test/api/youtube/stream/xabc123', 'abc123'), false)
  assert.equal(isCurrentStreamSource('', 'abc123'), false)
  // La fuente directa (resuelta en el equipo) también cuenta como la de esa canción.
  assert.equal(isCurrentStreamSource('http://mysicstream.localhost/abc123', 'abc123'), true)
  assert.equal(isCurrentStreamSource('http://mysicstream.localhost/otra1234567', 'abc123'), false)
  assert.equal(isCurrentStreamSource('https://api.test/api/youtube/stream/abc123', undefined), false)
})

test('shouldReloadAudioSource: que la canción pase a estar descargada mientras suena no cambia la fuente', () => {
  const loaded = { armed: true, directFailed: false, id: 'a', nonce: 0 }
  // Mismo id, mismo nonce, mismo estado de la fuente directa: la lista de descargas llegó tarde, no se recarga.
  assert.equal(shouldReloadAudioSource(loaded, { armed: true, directFailed: false, id: 'a', nonce: 0 }), false)
})

test('shouldReloadAudioSource: cambiar de canción, recargar o fallar la fuente directa sí recargan', () => {
  const loaded = { armed: true, directFailed: false, id: 'a', nonce: 0 }
  assert.equal(shouldReloadAudioSource(loaded, { armed: true, directFailed: false, id: 'b', nonce: 0 }), true)
  assert.equal(shouldReloadAudioSource(loaded, { armed: true, directFailed: false, id: 'a', nonce: 1 }), true)
  assert.equal(shouldReloadAudioSource(loaded, { armed: true, directFailed: true, id: 'a', nonce: 0 }), true)
})

test('shouldReloadAudioSource: sin nada cargado antes (canción restaurada que se arma) carga', () => {
  const none = { armed: false, directFailed: false, id: null, nonce: -1 }
  assert.equal(shouldReloadAudioSource(none, { armed: true, directFailed: false, id: 'a', nonce: 0 }), true)
})
