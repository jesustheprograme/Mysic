import { ArrowLeft } from 'lucide-react'
import '../discovery/skeleton.css'
import './skeletons.css'

/**
 * Esqueletos de carga con la forma de cada página real (como Limusic): al pulsar un álbum, una playlist o un artista se
 * ve de inmediato el marco de la página y las piezas se rellenan al llegar los datos, en vez de quedarse la página
 * anterior hasta entonces. La forma imita las medidas reales para que el contenido no salte al aparecer. El pulso va en
 * el contenedor (una sola capa), no en cada pieza. Los colores salen de `.skeleton` (también en el tema claro).
 */

const range = (count) => Array.from({ length: count }, (_, index) => index)

function BackButton({ onBack }) {
  if (!onBack) return null
  return (
    <button className="collection-detail__back" type="button" aria-label="Volver al apartado anterior" title="Volver" onClick={onBack}>
      <ArrowLeft size={21} strokeWidth={1.9} aria-hidden="true" />
    </button>
  )
}

function TrackRow({ withThumb = true }) {
  return (
    <li className="sk-track">
      <span className="skeleton sk-track__index" />
      {withThumb && <span className="skeleton sk-track__thumb" />}
      <span className="sk-track__copy">
        <span className="skeleton sk-line sk-line--title" />
        <span className="skeleton sk-line sk-line--meta" />
      </span>
      <span className="skeleton sk-line sk-line--time" />
    </li>
  )
}

function Shelf({ cards = 8 }) {
  return (
    <div className="sk-shelf">
      <span className="skeleton sk-heading" />
      <div className="sk-rail">
        {range(cards).map((index) => (
          <div className="sk-card" key={index}>
            <span className="skeleton sk-card__cover" />
            <span className="skeleton sk-line sk-line--title" />
            <span className="skeleton sk-line sk-line--meta" />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Inicio y Explorar: varias filas de tarjetas bajo su título. */
export function ShelvesSkeleton({ label = 'Cargando recomendaciones', shelves = 3 }) {
  return (
    <div className="sk-shelves sk-pulse" role="status" aria-busy="true" aria-label={label}>
      {range(shelves).map((index) => <Shelf key={index} />)}
    </div>
  )
}

/** Álbum y playlist: portada, título y botones a la izquierda; la lista de canciones a la derecha. */
export function CollectionSkeleton({ label = 'Cargando', onBack, rows = 12, withThumb = true }) {
  return (
    <section className="collection-detail sk-collection" role="status" aria-busy="true" aria-label={label}>
      <BackButton onBack={onBack} />
      <header className="collection-detail__summary sk-pulse">
        <span className="skeleton collection-detail__artwork" />
        <div className="collection-detail__identity">
          <span className="skeleton sk-line sk-line--kind" />
          <span className="skeleton sk-line sk-line--name" />
          <span className="skeleton sk-line sk-line--meta sk-line--center" />
        </div>
        <div className="collection-detail__controls">
          <span className="skeleton sk-pill sk-pill--primary" />
          <span className="skeleton sk-pill" />
          <span className="skeleton sk-round" />
        </div>
      </header>
      <div className="collection-detail__tracks sk-pulse">
        <ul className="sk-tracks">{range(rows).map((index) => <TrackRow key={index} withThumb={withThumb} />)}</ul>
      </div>
    </section>
  )
}

/** Artista o canal: la cabecera grande, sus canciones populares y una fila de lanzamientos. */
export function ArtistSkeleton({ label = 'Cargando artista', onBack }) {
  return (
    <section className="sk-artist sk-pulse" role="status" aria-busy="true" aria-label={label}>
      <BackButton onBack={onBack} />
      <div className="skeleton sk-artist__hero" />
      <span className="skeleton sk-heading" />
      <ul className="sk-tracks">{range(5).map((index) => <TrackRow key={index} />)}</ul>
      <Shelf cards={7} />
    </section>
  )
}

/** Una lista de filas (canciones sueltas, resultados de búsqueda), con título y volver opcionales. */
export function ListSkeleton({ label = 'Cargando canciones', onBack, rows = 10, titled = false }) {
  return (
    <section className="sk-list sk-pulse" role="status" aria-busy="true" aria-label={label}>
      <BackButton onBack={onBack} />
      {titled && <span className="skeleton sk-heading sk-heading--page" />}
      <ul className="sk-tracks">{range(rows).map((index) => <TrackRow key={index} />)}</ul>
    </section>
  )
}
