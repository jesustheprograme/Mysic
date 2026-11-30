import { useEffect } from 'react'

const PROPERTY = '--ambient-accent'
const TARGET = '.music-app__content'
const APP = '.music-app'
const SONG_PROPERTY = '--song-accent'
const SONG_ATTRIBUTE = 'data-song-accent'

/**
 * Publica el color de la portada que suena como `--ambient-accent` en la zona de contenido (ver minimal.css), que es
 * lo único que lo usa. Se pone en ese elemento y no en <html>: la propiedad no hereda y su fundido de 700 ms solo
 * repinta un elemento, no recalcula los estilos de toda la página. Al desmontar el reproductor se retira.
 *
 * Además publica `--song-accent` y `data-song-accent` en la raíz `.music-app`: con eso los botones y acentos de la
 * interfaz (`--m-accent`) toman el color de la portada, salvo en las páginas de álbum y playlist, que ya tienen el
 * suyo. Es un cambio puntual por canción (sin fundido), para no recalcular estilos en cada fotograma.
 */
export default function useAmbientAccent(accent) {
  useEffect(() => {
    const target = document.querySelector(TARGET)
    if (!target) return
    if (accent) target.style.setProperty(PROPERTY, accent)
    else target.style.removeProperty(PROPERTY)
  }, [accent])

  useEffect(() => {
    const app = document.querySelector(APP)
    if (!app) return
    if (accent) {
      app.style.setProperty(SONG_PROPERTY, accent)
      app.setAttribute(SONG_ATTRIBUTE, '')
    } else {
      app.style.removeProperty(SONG_PROPERTY)
      app.removeAttribute(SONG_ATTRIBUTE)
    }
  }, [accent])

  useEffect(() => () => {
    document.querySelector(TARGET)?.style.removeProperty(PROPERTY)
    const app = document.querySelector(APP)
    app?.style.removeProperty(SONG_PROPERTY)
    app?.removeAttribute(SONG_ATTRIBUTE)
  }, [])
}
