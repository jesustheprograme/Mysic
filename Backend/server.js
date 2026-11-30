const path = require('node:path')
const dotenv = require('dotenv')

dotenv.config({
  path: path.join(__dirname, 'private', 'mongodb.env'),
  quiet: true,
})
dotenv.config({
  path: path.join(__dirname, '.env.cloudinary'),
  quiet: true,
})
dotenv.config({
  path: path.join(__dirname, '.env'),
  override: true,
  quiet: true,
})
const runtimeEnvFile = process.env.MYSIC_RUNTIME_ENV?.trim()
if (runtimeEnvFile) {
  dotenv.config({ path: runtimeEnvFile, override: true, quiet: true })
}
const cookieParser = require('cookie-parser')
const cors = require('cors')
const express = require('express')
const rateLimit = require('express-rate-limit')
const helmet = require('helmet')
const morgan = require('morgan')
const { createAuthHandlers, getAuthenticatedUser } = require('./src/auth')
const { createCatalogRouter } = require('./src/catalog')
const { createFavoritesRouter } = require('./src/favorites')
const { createPlaylistsRouter } = require('./src/playlists')
const { createLyricsRouter } = require('./src/lyrics/router')
const { createInvalidateOnFinish, createResponseCache } = require('./src/response-cache')
const { getConfig } = require('./src/config')
const { checkDatabaseHealth, closeDatabase, connectDatabase } = require('./src/database')
const { checkPrismaHealth, closePrisma, connectPrisma } = require('./src/prisma')
const { YOUTUBE_USER_PATHS } = require('./src/youtube/authPaths')
const { artistCacheHeaders } = require('./src/cache-headers')
const { serverTiming } = require('./src/server-timing')
const { bodyLimitResponse, mountJsonParsers } = require('./src/json-limits')

const app = express()
let server

const tracks = [
  { id: 1, title: 'Noche en casa', artist: 'Biblioteca personal', duration: '3:42' },
  { id: 2, title: 'Ruta tranquila', artist: 'Biblioteca personal', duration: '4:10' },
  { id: 3, title: 'Sesion privada', artist: 'Biblioteca personal', duration: '2:58' },
]

function isPrivateNetworkOrigin(origin) {
  if (!origin) return false

  try {
    const { hostname, protocol } = new URL(origin)
    if (protocol !== 'http:') return false

    return hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '0.0.0.0'
      || hostname === '::1'
      || hostname.startsWith('10.')
      || hostname.startsWith('192.168.')
      || /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
  } catch {
    return false
  }
}

function isTauriOrigin(origin) {
  if (!origin) return false

  try {
    const { hostname, protocol } = new URL(origin)
    return hostname === 'tauri.localhost' && ['http:', 'https:', 'tauri:'].includes(protocol)
  } catch {
    return false
  }
}

async function start() {
  const config = getConfig()
  const auth = createAuthHandlers(config)

  // El router de YouTube importa youtubei.js, sharp y jsdom (lento): se carga mientras
  // se conectan las bases de datos en vez de después. El catch vacío evita un rechazo sin
  // manejar si las bases fallan primero; el `await` posterior sigue propagando el error.
  const youtubeRouterModule = import('./src/youtube/routes/index.mjs')
  youtubeRouterModule.catch(() => {})

  await Promise.all([connectDatabase(config), connectPrisma()])

  if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy)
  app.disable('x-powered-by')
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        scriptSrc: ["'self'", 'https://www.youtube.com'],
        frameSrc: ["'self'", 'https://www.youtube.com', 'https://www.youtube-nocookie.com'],
      },
    },
  }))
  app.use(cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin || config.frontendOrigins.includes(origin) || isTauriOrigin(origin) || (config.nodeEnv !== 'production' && isPrivateNetworkOrigin(origin))) {
        return callback(null, true)
      }

      return callback(new Error('Origen no permitido por CORS.'))
    },
  }))
  app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'))
  // 32 kB en casi todo; 2 MB en /api/playlists (una playlist se guarda entera de una vez). Ver src/json-limits.js.
  mountJsonParsers(app)
  app.use(cookieParser())
  // Tiempo del servidor en cada respuesta de la API (ver src/server-timing.js).
  app.use('/api', serverTiming())

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message: 'Demasiados intentos. Espera unos minutos y vuelve a intentar.' },
  })

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ status: 'ok', service: 'mysic-api' })
  })

  app.get('/api/health/ready', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      await Promise.all([checkDatabaseHealth(), checkPrismaHealth()])
      return res.json({ status: 'ready', service: 'mysic-api' })
    } catch (error) {
      console.error(`Readiness check failed: ${error.message}`)
      return res.status(503).json({ status: 'unavailable', service: 'mysic-api' })
    }
  })

  app.get('/api/tracks', (_req, res) => {
    res.json(tracks)
  })

  app.use('/api/catalog', createCatalogRouter(config))
  app.use('/api/favorites', createFavoritesRouter(config))
  app.use('/api/playlists', createPlaylistsRouter(config))
  app.use('/api/lyrics', createLyricsRouter())

  // Los feeds personales nunca se exponen sin una sesión válida de Mysic.
  app.use(
    YOUTUBE_USER_PATHS,
    async (req, res, next) => {
      try {
        const user = await getAuthenticatedUser(req, res, config)
        if (user) {
          req.mysicUser = user
          next()
        }
      } catch (error) {
        next(error)
      }
    },
  )

  // YouTube Music (Yotubei). Código en src/youtube (ESM, generado).
  const { createApiRouter: createYoutubeRouter } = await youtubeRouterModule

  // /home se rehace entero en cada apertura (decenas de peticiones a YouTube) y la ruta generada
  // lo marca no-store. Esta caché por usuario vive fuera del código generado y se vacía al
  // vincular o desvincular la cuenta de YouTube.
  const youtubeHomeCache = createResponseCache({ ttlMs: 90 * 1000 })
  const youtubeRadioCache = createResponseCache({ ttlMs: 7 * 60 * 1000 })
  // Solo las peticiones que modifican (vincular, desvincular): los GET de /account y /link/status se repiten cada pocos
  // segundos y vaciarían las cachés en cada uno. youtubeLibraryCache se define más abajo, de ahí la función.
  const invalidateYoutubeCachesOnFinish = createInvalidateOnFinish(() => [youtubeHomeCache, youtubeRadioCache, youtubeLibraryCache])
  app.use(['/api/youtube/link', '/api/youtube/account'], invalidateYoutubeCachesOnFinish)
  // El inicio con todas las continuaciones (la ruta generada solo sigue una; ver src/home-extended.mjs).
  const { createExtendedHomeHandler, createHomeMoreHandler } = await import('./src/home-extended.mjs')
  app.get('/api/youtube/home', youtubeHomeCache.middleware, ...createExtendedHomeHandler())
  // Páginas siguientes del Inicio (token por usuario); sin caché HTTP, cada token ya es de un solo uso lógico.
  app.get('/api/youtube/home/more', ...createHomeMoreHandler())
  // Radios personalizadas: siete minutos por usuario y vídeo.
  app.get('/api/youtube/radio/:id', youtubeRadioCache.middleware)
  // Biblioteca por páginas: vista general (primera página de cada categoría) y una categoría con cursor. /library sigue existiendo.
  const { createLibraryOverviewHandler, createLibrarySectionHandler } = await import('./src/library-pages.mjs')
  const youtubeLibraryCache = createResponseCache({ ttlMs: 60 * 1000 })
  // link/account usan invalidateYoutubeCachesOnFinish para no vaciar la caché si fallan.
  app.get('/api/youtube/library/overview', (req, res, next) => {
    // fresh=1 (sincronización del cliente): se salta la caché y descarta la entrada vieja para que la siguiente petición normal no la sirva.
    if (req.query.fresh === '1') { youtubeLibraryCache.invalidate(req.mysicUser?._id?.toString()); return next() }
    return youtubeLibraryCache.middleware(req, res, next)
  }, ...createLibraryOverviewHandler())
  app.get('/api/youtube/library/:kind', ...createLibrarySectionHandler())
  // Guardar canciones en las playlists propias de YouTube Music (ver src/playlist-edit.mjs). Van antes del router
  // generado (que tiene GET /playlist/:id) y vacían la biblioteca en caché del usuario al modificar.
  const { createPlaylistEditRoutes } = await import('./src/playlist-edit.mjs')
  const playlistEdit = createPlaylistEditRoutes()
  app.get('/api/youtube/playlist/targets/:videoId', ...playlistEdit.targets)
  app.post('/api/youtube/playlist', youtubeLibraryCache.invalidateOnWrite, ...playlistEdit.create)
  app.patch('/api/youtube/playlist/:id', youtubeLibraryCache.invalidateOnWrite, ...playlistEdit.update)
  app.delete('/api/youtube/playlist/:id', youtubeLibraryCache.invalidateOnWrite, ...playlistEdit.destroy)
  app.post('/api/youtube/playlist/:id/videos', youtubeLibraryCache.invalidateOnWrite, ...playlistEdit.add)
  app.delete('/api/youtube/playlist/:id/videos/:videoId', youtubeLibraryCache.invalidateOnWrite, ...playlistEdit.remove)

  // Lo que se marca en Mysic (Me gusta, álbumes guardados, artistas seguidos) se reenvía a YouTube Music (ver
  // src/library-rating.mjs). Van bajo /api/youtube/library, que ya exige sesión; vacían la biblioteca en caché.
  const { createLibraryRatingRoutes } = await import('./src/library-rating.mjs')
  const rating = createLibraryRatingRoutes()
  for (const [kind, on, off] of [['song', rating.songOn, rating.songOff], ['album', rating.albumOn, rating.albumOff], ['artist', rating.artistOn, rating.artistOff]]) {
    app.put(`/api/youtube/library/rating/${kind}/:id`, youtubeLibraryCache.invalidateOnWrite, ...on)
    app.delete(`/api/youtube/library/rating/${kind}/:id`, youtubeLibraryCache.invalidateOnWrite, ...off)
  }

  // La copia generada solo reutiliza un tramo preparado por /info. Esta ruta local, montada
  // antes, llena y sirve el mismo tramo cuando la reproducción empieza directamente.
  const { createStreamHeadHandler } = await import('./src/stream-head-route.mjs')
  app.get('/api/youtube/stream/:id', createStreamHeadHandler())

  app.use('/api/youtube', artistCacheHeaders, createYoutubeRouter())

  app.post('/api/auth/register', authLimiter, auth.register)
  app.post('/api/auth/login', authLimiter, auth.login)
  app.post('/api/auth/google', authLimiter, auth.google)
  app.get('/api/auth/me', auth.me)
  app.post('/api/auth/logout', auth.logout)

  app.use('/api', (_req, res) => {
    res.status(404).json({ message: 'Ruta de API no encontrada.' })
  })

  app.use((error, _req, res, _next) => {
    // Cuerpo por encima del límite (32 kB; 2 MB en /api/playlists): 413, no un 500 genérico.
    const tooLarge = bodyLimitResponse(error)
    if (tooLarge) return res.status(tooLarge.status).json(tooLarge.body)
    console.error(error)
    if (error?.type === 'entity.parse.failed' || error?.status === 400) {
      return res.status(400).json({ message: 'La solicitud no tiene un formato valido.' })
    }

    return res.status(500).json({ message: 'Ocurrio un error inesperado en el servidor.' })
  })

  server = app.listen(config.port, config.bindHost, () => {
    console.log(`Mysic API running on http://${config.bindHost}:${config.port}`)
    // Yotubei: hilos de comparación de imágenes y conexión con YouTube (reintenta sola si no hay internet)
    import('./src/youtube/services/similarityPool.mjs').then(({ warmSimilarityPool }) => warmSimilarityPool())
    import('./src/youtube/youtube/client.mjs').then(({ initYoutube }) => initYoutube(30_000))
  })
}

async function shutdown() {
  if (server) {
    await new Promise((resolve) => server.close(resolve))
  }

  await closeDatabase()
  await closePrisma()
}

if (require.main === module) {
  start().catch((error) => {
    console.error(`No se pudo iniciar Mysic API: ${error.message}`)
    process.exitCode = 1
  })

  process.on('SIGINT', () => shutdown().finally(() => process.exit(0)))
  process.on('SIGTERM', () => shutdown().finally(() => process.exit(0)))
}

module.exports = { app, start }
