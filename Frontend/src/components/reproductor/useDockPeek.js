import { useEffect, useRef, useState } from 'react'

const OPEN_DELAY_MS = 120
const CLOSE_DELAY_MS = 350
const NEAR_PX = 10
const LEAVE_PX = 24
// Menús abiertos desde el panel: mientras estén, no se recoge aunque el cursor salga.
const OPEN_MENUS = '[data-radix-popper-content-wrapper], [role="menu"]'

/**
 * Reproductor contraído que se despliega al acercar el cursor y vuelve a contraerse al alejarlo. No cambia la
 * preferencia del usuario (`collapsed`): es solo un vistazo. Devuelve `[ref del panel, desplegado de vistazo]`.
 */
export default function useDockPeek(collapsed) {
  const ref = useRef(null)
  const [peeking, setPeeking] = useState(false)

  useEffect(() => {
    if (!collapsed) return undefined
    let openTimer = null
    let closeTimer = null
    let open = false
    // Recién contraído con el botón, el cursor sigue encima: hay que alejarlo antes de volver a desplegar.
    let armed = false
    let pressed = false

    const cancel = (timer) => { clearTimeout(timer); return null }
    const show = (next) => {
      open = next
      setPeeking(next)
    }
    const scheduleClose = () => {
      closeTimer ??= setTimeout(() => {
        closeTimer = null
        if (!pressed && !document.querySelector(OPEN_MENUS)) show(false)
      }, CLOSE_DELAY_MS)
    }

    const onMove = (event) => {
      const rect = ref.current?.getBoundingClientRect()
      if (!rect || rect.width < 2 || document.body.classList.contains('is-pin-dragging')) return
      const margin = open ? LEAVE_PX : NEAR_PX
      const near = event.clientX >= rect.left - margin && event.clientY >= rect.top && event.clientY <= rect.bottom
      pressed = event.buttons > 0
      if (near) {
        closeTimer = cancel(closeTimer)
        if (!open && armed && !pressed) openTimer ??= setTimeout(() => { openTimer = null; show(true) }, OPEN_DELAY_MS)
      } else {
        armed = true
        openTimer = cancel(openTimer)
        if (open && !pressed) scheduleClose()
      }
    }
    const onUp = () => { pressed = false }
    const onLeaveWindow = () => {
      openTimer = cancel(openTimer)
      armed = true
      if (open) scheduleClose()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    document.documentElement.addEventListener('pointerleave', onLeaveWindow)
    return () => {
      openTimer = cancel(openTimer)
      closeTimer = cancel(closeTimer)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.documentElement.removeEventListener('pointerleave', onLeaveWindow)
      setPeeking(false)
    }
  }, [collapsed])

  return [ref, collapsed && peeking]
}
