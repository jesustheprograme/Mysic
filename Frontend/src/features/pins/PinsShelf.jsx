import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sizedImage } from '../../lib/imageSize.js'
import { readStorage, writeStorage } from '../../lib/storage.js'
import { closeContextMenu, ctxMenu, probeItem, useContextMenu } from '../youtube/contextMenuStore.js'
import { cleanPins, placePin, removePin, toPin } from './pinsModel.js'
import './pins.css'

const OPEN_DELAY_MS = 150
const CLOSE_DELAY_MS = 380
const EDGE_PX = 16 // margen alrededor del panel en el que el cursor aún cuenta como «dentro»
const DRAG_AWAY_PX = 40
const DRAG_START_PX = 5
const HOLD_MS = 180 // manteniendo pulsado sin mover, el nombre sale igual
const SCROLL_EDGE_PX = 44
const SCROLL_STEP_PX = 14
const LEAVE_MS = 170 // lo que dura la animación de salida (pins.css): hasta entonces el panel sigue montado
const IMAGE_PX = 52
// Controles que ya tienen su propio arrastre: la barra de progreso, el volumen y el asa de reordenar de las playlists.
const OWN_DRAG = 'input, textarea, [role="slider"], .collection-detail__drag-handle, .waveform-timeline'

const sidebarRect = () => {
  const rect = document.querySelector('.app-sidebar')?.getBoundingClientRect()
  return rect && rect.width > 0 ? rect : null
}

// La carátula aparece con un fundido al cargar, no de golpe; si ya está en memoria sale lista en el primer pintado.
function PinImage({ src }) {
  const ref = useRef(null)
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    const image = ref.current
    if (image?.complete && image.naturalWidth > 0) setReady(true)
  }, [src])
  return (
    <img
      alt=""
      className={ready ? 'is-ready' : undefined}
      decoding="async"
      height={IMAGE_PX}
      onError={() => setReady(true)}
      onLoad={() => setReady(true)}
      ref={ref}
      src={src}
      width={IMAGE_PX}
    />
  )
}

/**
 * Segunda barra lateral (como la biblioteca de Spotify): se despliega al poner el cursor sobre la barra principal o al
 * empezar a arrastrar una canción, carátula, álbum, playlist o artista, y guarda lo que se suelte en ella.
 * El arrastre va con eventos de puntero (no con el arrastre nativo, que WebView2 bloquea en Tauri).
 */
function PinsShelf({ onOpen, onPlaySongs, owner, storageKey }) {
  const [pins, setPins] = useState(() => cleanPins(readStorage(storageKey, [])))
  const [box, setBox] = useState(null) // posición del panel; null = cerrado
  const [tip, setTip] = useState(null) // nombre del fijado bajo el cursor: { pin, left, top }
  const [drag, setDrag] = useState(null) // { pin, over, beforeKey }
  const ghostRef = useRef(null)
  const pointRef = useRef({ x: 0, y: 0 })
  const menu = useContextMenu()
  const panelRef = useRef(null)
  const state = useRef({ box: null, menu: null, pins })
  const [shell, setShell] = useState(null) // el último panel abierto, que sigue montado mientras sale: { box, leaving }

  useEffect(() => {
    state.current = { box, menu, pins }
  })

  // Al cerrarse el panel no desaparece de golpe: se queda montado lo que dura su animación de salida.
  useEffect(() => {
    if (box) {
      setShell({ box, leaving: false })
      return undefined
    }
    setShell((current) => (current ? { ...current, leaving: true } : null))
    const timer = setTimeout(() => setShell(null), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [box])

  // Las carátulas se bajan y decodifican de antemano para que el panel no las pinte de a una al abrirse.
  useEffect(() => {
    const warmed = pins.slice(0, 40).filter((pin) => pin.image).map((pin) => {
      const image = new Image()
      image.decoding = 'async'
      image.src = sizedImage(pin.image, IMAGE_PX)
      return image
    })
    return () => { warmed.length = 0 }
  }, [pins])
  const view = box ? { box, leaving: false } : shell

  // El nombre sigue al cursor tocando solo su estilo: no se vuelve a pintar la lista en cada movimiento.
  const placeGhost = () => {
    const ghost = ghostRef.current
    if (ghost) ghost.style.transform = `translate3d(${pointRef.current.x}px, ${pointRef.current.y}px, 0)`
  }
  useLayoutEffect(placeGhost, [drag])

  const commit = (next) => {
    setPins(next)
    writeStorage(storageKey, next)
  }
  const commitRef = useRef(commit)
  useEffect(() => {
    commitRef.current = commit
  })

  useEffect(() => {
    let openTimer = null
    let closeTimer = null
    let candidate = null // puntero apretado sobre algo que quizá se arrastre
    let dragged = null // arrastre en marcha
    let moved = false // sin moverse no se suelta nada: mantener pulsado y soltar sigue siendo un clic
    let holdTimer = null

    const cancel = (timer) => { clearTimeout(timer); return null }
    const open = () => {
      const rect = sidebarRect()
      if (rect) setBox({ height: rect.height, left: rect.right, top: rect.top })
    }

    const track = ({ clientX: x, clientY: y }) => {
      const rect = sidebarRect()
      if (!rect) return
      // Basta con tener el cursor sobre la barra principal (no solo en su borde).
      const atEdge = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      const panel = panelRef.current?.getBoundingClientRect()
      // Arrastrando, solo asoma si se lleva hasta la barra: si no, taparía el contenido donde se está reordenando.
      if (dragged) {
        openTimer = cancel(openTimer)
        closeTimer = cancel(closeTimer)
        if (x <= rect.right + EDGE_PX) { if (!state.current.box) open() }
        else if (panel && x > panel.right + DRAG_AWAY_PX) setBox(null)
        return
      }
      const inPanel = Boolean(panel) && x >= panel.left - EDGE_PX && x <= panel.right + 6 && y >= panel.top && y <= panel.bottom
      if (!state.current.box) {
        if (!atEdge) openTimer = cancel(openTimer)
        else openTimer ??= setTimeout(() => { openTimer = null; open() }, OPEN_DELAY_MS)
      } else if (atEdge || inPanel || state.current.menu) {
        closeTimer = cancel(closeTimer)
      } else {
        closeTimer ??= setTimeout(() => { closeTimer = null; setBox(null) }, CLOSE_DELAY_MS)
      }
    }

    // Dónde caería lo arrastrado: vale el panel y también la barra principal (es donde se apunta al «llevarlo al lado»).
    const dropTarget = (x, y) => {
      const element = document.elementFromPoint(x, y)
      return {
        beforeKey: element?.closest('[data-pin-key]')?.dataset.pinKey ?? null,
        over: Boolean(element && (panelRef.current?.contains(element) || element.closest('.app-sidebar'))),
      }
    }

    // Sobre la lista, cerca de su borde de arriba o de abajo, avanza sola para poder soltar fuera de lo visible.
    const autoScroll = (x, y) => {
      const list = panelRef.current?.querySelector('.pins-shelf__list')
      if (!list) return
      const rect = list.getBoundingClientRect()
      if (x < rect.left || x > rect.right) return
      if (y < rect.top + SCROLL_EDGE_PX) list.scrollTop -= SCROLL_STEP_PX
      else if (y > rect.bottom - SCROLL_EDGE_PX) list.scrollTop += SCROLL_STEP_PX
    }

    const update = (x, y) => {
      pointRef.current = { x, y }
      placeGhost()
      const target = dropTarget(x, y)
      setDrag((current) => (current && current.pin === dragged && current.over === target.over && current.beforeKey === target.beforeKey
        ? current
        : { pin: dragged, ...target }))
    }

    const finish = () => {
      holdTimer = cancel(holdTimer)
      candidate = null
      if (!dragged) return
      dragged = null
      document.body.classList.remove('is-pin-dragging')
      setDrag(null)
    }

    // El `click` que sigue a soltar no debe reproducir ni abrir lo que se arrastró.
    const swallowClick = () => {
      const swallow = (event) => { event.preventDefault(); event.stopPropagation() }
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)
    }

    const start = () => {
      holdTimer = cancel(holdTimer)
      const ownKey = candidate.target.closest('[data-pin-key]')?.dataset.pinKey
      const pin = ownKey
        ? state.current.pins.find((item) => item.key === ownKey)
        : toPin(probeItem(candidate.target))
      const { x, y } = candidate
      candidate = null
      if (!pin) return
      dragged = pin
      closeContextMenu()
      window.getSelection()?.removeAllRanges()
      document.body.classList.add('is-pin-dragging')
      openTimer = cancel(openTimer)
      closeTimer = cancel(closeTimer)
      update(x, y)
    }

    const onDown = (event) => {
      if (event.button !== 0 || event.pointerType === 'touch') return
      const target = event.target instanceof Element ? event.target : null
      candidate = target && !target.closest(OWN_DRAG) ? { target, x: event.clientX, y: event.clientY } : null
      moved = false
      holdTimer = cancel(holdTimer)
      if (candidate) holdTimer = setTimeout(start, HOLD_MS)
    }

    const onMove = (event) => {
      // El botón se soltó donde la página no se enteró (fuera de la ventana, un aviso del sistema…).
      if (event.buttons === 0 && (candidate || dragged)) finish()
      const origin = candidate
      if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >= DRAG_START_PX) {
        moved = true
        start()
      } else if (dragged && !moved) {
        moved = true // el nombre ya había salido al mantener pulsado
      }
      if (dragged) {
        window.getSelection()?.removeAllRanges()
        autoScroll(event.clientX, event.clientY)
        update(event.clientX, event.clientY)
      }
      track(event)
    }

    const onUp = (event) => {
      if (dragged && moved) {
        const { beforeKey, over } = dropTarget(event.clientX, event.clientY)
        if (over) commitRef.current(placePin(state.current.pins, dragged, beforeKey))
        swallowClick()
      }
      finish()
      track(event)
    }

    const onKey = (event) => { if (event.key === 'Escape') finish() }
    // Las imágenes y los enlaces se arrastran solos en el navegador y cortarían los eventos de puntero.
    const onNativeDrag = (event) => { if (candidate || dragged) event.preventDefault() }
    const onLeaveWindow = () => {
      openTimer = cancel(openTimer)
      if (state.current.box && !dragged && !state.current.menu) {
        closeTimer ??= setTimeout(() => { closeTimer = null; setBox(null) }, CLOSE_DELAY_MS)
      }
    }
    const onResize = () => setBox(null)

    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', finish)
    window.addEventListener('resize', onResize)
    document.addEventListener('dragstart', onNativeDrag, true)
    document.documentElement.addEventListener('pointerleave', onLeaveWindow)
    return () => {
      openTimer = cancel(openTimer)
      closeTimer = cancel(closeTimer)
      finish()
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', finish)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('dragstart', onNativeDrag, true)
      document.documentElement.removeEventListener('pointerleave', onLeaveWindow)
    }
  }, [])

  const showTip = (pin) => (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setTip({ left: rect.right + 14, pin, top: rect.top + rect.height / 2 })
  }
  const hideTip = () => setTip(null)

  const select = (pin) => {
    hideTip()
    if (pin.kind === 'song') {
      const songs = pins.filter((item) => item.kind === 'song').map((item) => ({
        ...item.entry,
        artist: item.entry.artist ?? item.entry.subtitle,
        source: 'youtube',
        thumbnail: item.entry.thumbnail ?? item.image,
      }))
      onPlaySongs(songs, songs.findIndex((song) => song.id === pin.entry.id))
      return
    }
    setBox(null)
    if (pin.kind === 'playlist' && Array.isArray(pin.entry.songs)) onOpen({ playlist: pin.entry, type: 'mysic-playlist' })
    else onOpen({ id: pin.entry.id, type: pin.kind })
  }

  return (
    <>
      {view && (
        <aside
          className={`pins-shelf${drag ? ' pins-shelf--dragging' : ''}${drag?.over ? ' pins-shelf--over' : ''}${view.leaving ? ' pins-shelf--leaving' : ''}`}
          aria-label="Fijados"
          ref={panelRef}
          style={view.box}
        >
          {pins.length === 0 ? (
            <p className="pins-shelf__empty" title="Arrastra aquí canciones, álbumes, playlists o artistas">+</p>
          ) : (
            <ul className="pins-shelf__list" onScroll={hideTip}>
              {pins.map((pin, index) => (
                <li
                  className={`pins-shelf__item pins-shelf__item--${pin.kind}${drag?.over && drag.beforeKey === pin.key ? ' pins-shelf__item--before' : ''}`}
                  data-pin-key={pin.key}
                  key={pin.key}
                  onContextMenu={ctxMenu(pin.kind, pin.entry)}
                  onPointerEnter={showTip(pin)}
                  onPointerLeave={hideTip}
                  style={{ '--i': Math.min(index, 9) }}
                >
                  <button className="pins-shelf__open" type="button" aria-label={pin.title} onBlur={hideTip} onClick={() => select(pin)} onFocus={showTip(pin)}>
                    {pin.image ? <PinImage src={sizedImage(pin.image, IMAGE_PX)} /> : <i aria-hidden="true" />}
                  </button>
                  <button
                    className="pins-shelf__remove"
                    type="button"
                    aria-label={`Quitar ${pin.title} de fijados`}
                    onClick={() => { hideTip(); commit(removePin(pins, pin.key)) }}
                  >
                    <X size={11} strokeWidth={2.6} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}
      {box && tip && !drag && (
        <div className="pins-tip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
          <strong>{tip.pin.title}</strong>
          <small>{toPin(tip.pin, owner)?.subtitle}</small>
        </div>
      )}
      {drag && (
        <div className="pins-ghost" ref={ghostRef} aria-hidden="true">
          <span>{drag.pin.title}</span>
        </div>
      )}
    </>
  )
}

export default PinsShelf
