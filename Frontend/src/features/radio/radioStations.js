/** El título del bloque de Inicio (el mismo que en la app del móvil). */
export const RADIO_TITLE = 'Radio (Auspiciado por Borregon)'

/**
 * Las emisoras con las que arranca el bloque (las mismas que en el móvil): nombre, dial y flujo en directo, con los dos
 * colores del degradado de su ficha. logo es la clave de la imagen en radioLogos.js (aquí no se importan imágenes para
 * que estos datos se puedan probar con Node). ROVR emite por HLS y tiene una señal por huso horario (`zoneStream`).
 */
export const RADIO_STATIONS = [
  {
    colors: ['#0FA3B1', '#164B7E'],
    frequency: '78.9',
    id: 'shonan-beach-fm',
    logo: 'shonan-beach-fm',
    name: 'Shonan Beach FM',
    stream: 'https://shonanbeachfm.out.airtime.pro/shonanbeachfm_a',
  },
  {
    colors: ['#6B6B6B', '#2C2C2C'],
    frequency: '90.3',
    id: 'kdvs',
    logo: 'kdvs',
    name: 'KDVS',
    stream: 'https://listen.kdvs.org/stream',
  },
  {
    colors: ['#FFF057', '#F2CC1C'],
    frequency: null,
    id: 'rovr',
    logo: 'rovr',
    name: 'ROVR',
    stream: 'https://hls-prod.rovr.live/prod/stream_plus00/llhls.m3u8',
    zoneStream: 'https://hls-prod.rovr.live/prod/stream_{zone}/llhls.m3u8',
  },
]

/** Lo que se ve bajo el nombre: «78.9 FM»; sin dial, «EN VIVO». */
export const stationLabel = (station) => (station.frequency ? `${station.frequency} FM` : 'EN VIVO')

/** El nombre de la zona como lo escribe ROVR: `minus05`, `plus00`, `plus11`. Solo husos en horas enteras, de -10 a +12. */
export function zoneName(offsetMinutes) {
  const hours = Math.min(12, Math.max(-10, Math.trunc(offsetMinutes / 60) || 0))
  const digits = String(Math.abs(hours)).padStart(2, '0')
  return hours < 0 ? `minus${digits}` : `plus${digits}`
}

/** El huso del equipo, en minutos al este de UTC (lo contrario de `getTimezoneOffset`). */
const localOffsetMinutes = () => -new Date().getTimezoneOffset()

/** El flujo que suena ahora: el de la zona del equipo si la emisora tiene uno por huso, y si no, el de siempre. */
export function streamFor(station, offsetMinutes = localOffsetMinutes()) {
  if (!station.zoneStream) return station.stream
  return station.zoneStream.replace('{zone}', zoneName(offsetMinutes))
}

export const isHlsUrl = (url) => /\.m3u8(\?|$)/i.test(String(url))

/** ¿Sobre este fondo el texto va oscuro? (ROVR es amarillo.) Luminancia relativa de sRGB. */
export function isLightColor(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex))
  if (!match) return false
  const [red, green, blue] = [0, 2, 4].map((at) => {
    const channel = parseInt(match[1].slice(at, at + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.5
}
