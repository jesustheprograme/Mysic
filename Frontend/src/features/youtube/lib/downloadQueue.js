// Cola de descargas por lotes: como mucho `limit` a la vez. El servidor rechaza con 429 por encima de su tope
// de trabajos simultáneos; lanzar una playlist entera de golpe dejaba sin descargar todo lo que pasaba de ese tope.

/**
 * @param {object[]} songs canciones a descargar, en orden
 * @param {{ limit?: number, start: (song: object) => Promise<unknown>, finished: (song: object) => Promise<void> }} options
 *   `start` inicia una descarga; `finished` resuelve cuando esa descarga ya no está en curso.
 * @returns {Promise<{ failed: object[] }>} las que no pudieron iniciarse
 */
export async function runDownloadQueue(songs, { limit = 3, start, finished }) {
  const pending = [...songs]
  const failed = []
  async function worker() {
    for (let song = pending.shift(); song; song = pending.shift()) {
      try {
        await start(song)
        await finished(song)
      } catch {
        failed.push(song)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, pending.length)) }, worker))
  return { failed }
}