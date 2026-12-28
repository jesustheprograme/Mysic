import { useSyncExternalStore } from 'react'
import { ShelfHeading } from '../youtube/ShelfLayouts.jsx'
import { getState, subscribe, tune } from './liveRadio.js'
import { RADIO_LOGOS } from './radioLogos.js'
import { RADIO_STATIONS, RADIO_TITLE, isLightColor, stationLabel } from './radioStations.js'
import './radio.css'

/**
 * El bloque «Radio» del Inicio: una ficha por emisora con sus colores, su nombre y su dial. Pulsarla sintoniza el
 * directo (y apaga la canción que sonara); pulsarla otra vez, o empezar una canción, la apaga.
 */
export default function RadioShelf() {
  const radio = useSyncExternalStore(subscribe, getState, getState)
  return (
    <section className="sl-shelf radio-shelf" aria-labelledby="radio-shelf-title">
      <ShelfHeading id="radio-shelf-title" kind="radio" title={RADIO_TITLE} />
      <ul className="radio-tiles">
        {RADIO_STATIONS.map((station) => {
          const active = radio.stationId === station.id
          const status = active ? radio.status : 'idle'
          const label = status === 'error' ? 'Sin señal' : status === 'loading' ? 'Sintonizando…' : stationLabel(station)
          return (
            <li key={station.id}>
              <button
                aria-label={`${station.name}, ${label}${status === 'playing' ? ', sonando' : ''}`}
                aria-pressed={status === 'playing' || status === 'loading'}
                className={`radio-tile${isLightColor(station.colors[0]) ? ' radio-tile--light' : ''}${active ? ` radio-tile--${status}` : ''}`}
                onClick={() => { void tune(station) }}
                style={{ '--radio-from': station.colors[0], '--radio-to': station.colors[1] }}
                title={status === 'playing' ? `Apagar ${station.name}` : `Sintonizar ${station.name}`}
                type="button"
              >
                <span className="radio-tile__text">
                  <strong>{station.name}</strong>
                  <small>
                    {status === 'playing' && <span className="radio-tile__bars" aria-hidden="true"><i /><i /><i /></span>}
                    {status === 'playing' ? `${stationLabel(station)} · EN VIVO` : label}
                  </small>
                </span>
                {RADIO_LOGOS[station.logo] && <img alt="" className="radio-tile__logo" decoding="async" height="64" src={RADIO_LOGOS[station.logo]} width="64" />}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
