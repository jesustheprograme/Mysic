// Secciones del Mysic antiguo (catálogo propio: Inicio, Explorar, Favoritas, Importar música, Historial, Álbumes,
// Artistas, Playlists y Descargas del grupo "Mysic" de la barra lateral). Estaban hechas con las canciones de un
// servidor propio; hoy la app es solo YouTube Music (API de youtubei + cuenta vinculada), así que están DESHABILITADAS
// para todos, también para su dueño: no salen en la barra lateral, cualquier enlace o historial que lleve a ellas cae
// en el Inicio y el catálogo antiguo ni se descarga (ver useCatalogo). Nada se ha borrado: poner
// LEGACY_MYSIC_ENABLED en true las devuelve a su dueño. La ficha de una playlist ('playlist') no entra: es donde se
// abren las playlists de Mysic que mezclan canciones del catálogo.
//
// Es un filtro de interfaz, no un control de acceso: el servidor no cambia.

/** Interruptor general del Mysic antiguo. */
export const LEGACY_MYSIC_ENABLED = false

const LEGACY_OWNERS = new Set(['jesusobregon2010@gmail.com'])

export const LEGACY_SECTIONS = new Set(['home', 'explore', 'for-you', 'import', 'recent', 'albums', 'album', 'artists', 'artist', 'playlists', 'downloads'])

/** ¿Puede este usuario ver las secciones del Mysic antiguo? Con el interruptor apagado, nadie. */
export function canSeeLegacyMysic(user) {
  return LEGACY_MYSIC_ENABLED && LEGACY_OWNERS.has(String(user?.email ?? '').trim().toLowerCase())
}

/** ¿Se puede abrir `section` con estos permisos? `import` exige además el permiso de importar. */
export function sectionAllowed(section, { legacy = false, importMusic = false } = {}) {
  if (LEGACY_SECTIONS.has(section) && !legacy) return false
  return section !== 'import' || importMusic
}
