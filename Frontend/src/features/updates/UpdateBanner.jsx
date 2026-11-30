import { Download, X } from 'lucide-react'
import { useAppUpdate } from './appUpdate.js'
import { bannerVisible } from './updateModel.js'
import './update-banner.css'

/**
 * Aviso flotante de versión nueva. Nunca instala ni reinicia solo: reiniciar corta la música, así que
 * siempre lo decide la persona («Instalar y reiniciar») o lo aparta («Ahora no»).
 */
export default function UpdateBanner() {
  const update = useAppUpdate()
  if (!bannerVisible(update)) return null

  const working = update.status === 'downloading' || update.status === 'installing'
  const failed = update.status === 'error'
  const percent = update.progress === null ? null : Math.round(update.progress * 100)
  let detail = 'Se instala y la app se vuelve a abrir. La música se detiene un momento.'
  if (update.status === 'downloading') detail = percent === null ? 'Descargando…' : `Descargando… ${percent} %`
  else if (update.status === 'installing') detail = 'Instalando. Mysic se reiniciará sola.'
  else if (failed) detail = `No se pudo instalar: ${update.error}`

  return (
    <aside className={`update-banner${failed ? ' update-banner--error' : ''}`} role="status" aria-live="polite">
      <div className="update-banner__text">
        <strong className="update-banner__title">Mysic {update.version} está disponible</strong>
        <span className="update-banner__detail">{detail}</span>
      </div>
      {working ? (
        <span
          className={`update-banner__bar${percent === null ? ' update-banner__bar--unknown' : ''}`}
          role="progressbar"
          aria-label="Descarga de la actualización"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <span style={{ transform: `scaleX(${update.status === 'installing' ? 1 : (update.progress ?? 0.3)})` }} />
        </span>
      ) : (
        <div className="update-banner__actions">
          <button className="update-banner__primary" type="button" onClick={update.install}>
            <Download size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{failed ? 'Reintentar' : 'Instalar y reiniciar'}</span>
          </button>
          <button className="update-banner__ghost" type="button" onClick={update.dismiss}>Ahora no</button>
          <button className="update-banner__close" type="button" aria-label="Cerrar aviso de actualización" onClick={update.dismiss}>
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      )}
    </aside>
  )
}
