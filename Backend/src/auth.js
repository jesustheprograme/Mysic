const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const { ObjectId } = require('mongodb')
const { OAuth2Client } = require('google-auth-library')
const { z } = require('zod')
const { getUsersCollection } = require('./database')
const { hasMusicImportAccess } = require('./music-import-access')
const { createTtlCache } = require('./ttl-cache')

const SESSION_COOKIE = 'mysic_session'
// Evita un findOne en Mongo por cada petición autenticada (incluidas las Range del audio).
// Compromiso: una cuenta borrada sigue siendo válida hasta AUTH_USER_CACHE_TTL_MS.
const AUTH_USER_CACHE_TTL_MS = 30 * 1000
const authUserCache = createTtlCache({ ttlMs: AUTH_USER_CACHE_TTL_MS, maxSize: 500 })
const SESSION_DURATION = '12h'
const REMEMBERED_SESSION_DURATION = '7d'

const emailSchema = z.string().trim().email('Ingresa un correo electronico valido.').max(254)
const passwordSchema = z.string()
  .min(8, 'La contrasena debe tener al menos 8 caracteres.')
  .max(72, 'La contrasena no puede superar 72 caracteres.')

const registerSchema = z.object({
  username: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres.').max(40),
  email: emailSchema,
  password: passwordSchema,
})

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Ingresa tu contrasena.').max(72),
  remember: z.boolean().optional().default(false),
})

const googleSchema = z.object({
  credential: z.string().min(1, 'Google no devolvio una credencial valida.'),
  remember: z.boolean().optional().default(true),
})

function normalizeEmail(email) {
  return email.trim().toLowerCase()
}

function publicUser(user, config) {
  return {
    id: user._id.toString(),
    username: user.username,
    email: user.email,
    avatarUrl: user.avatarUrl || null,
    providers: user.providers || [],
    canImportMusic: hasMusicImportAccess(user, config.musicImportAdminEmail),
  }
}

function isDesktopRequest(req) {
  try {
    return new URL(req.get('origin')).hostname === 'tauri.localhost'
  } catch {
    return false
  }
}

function cookieOptions(config, remember = false, desktop = false) {
  return {
    httpOnly: true,
    sameSite: desktop ? 'none' : 'lax',
    secure: config.nodeEnv === 'production',
    path: '/',
    ...(remember ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}),
  }
}

function startSession(req, res, user, config, remember) {
  const token = jwt.sign(
    { sub: user._id.toString(), ver: user.tokenVersion || 0 },
    config.jwtSecret,
    { expiresIn: remember ? REMEMBERED_SESSION_DURATION : SESSION_DURATION },
  )

  res.cookie(SESSION_COOKIE, token, cookieOptions(config, remember, isDesktopRequest(req)))
}

function clearSession(req, res, config) {
  res.clearCookie(SESSION_COOKIE, cookieOptions(config, false, isDesktopRequest(req)))
}

function validationMessage(error) {
  return error.issues?.[0]?.message || 'Revisa los datos enviados.'
}

function googleVerificationMessage(error) {
  const reason = error instanceof Error ? error.message : ''

  if (/audience|recipient/i.test(reason)) {
    return 'La credencial de Google corresponde a otro entorno de Mysic. Recarga la pagina e intenta de nuevo.'
  }

  if (/expired|too late/i.test(reason)) {
    return 'La credencial de Google vencio. Intenta iniciar sesion nuevamente.'
  }

  return 'Google no pudo validar la credencial. Intenta de nuevo.'
}

function buildGoogleLinkChanges(user, payload, updatedAt = new Date()) {
  const changes = {
    googleSub: payload.sub,
    providers: [...new Set([...(user.providers || []), 'google'])],
    updatedAt,
  }

  if (!user.avatarUrl && payload.picture) changes.avatarUrl = payload.picture
  // Una cuenta creada con contraseña aún no demuestra ser dueña del correo. Al
  // verificarlo con Google se elimina esa contraseña y se invalidan sus cookies.
  if (user.passwordHash) {
    changes.passwordHash = null
    changes.tokenVersion = (user.tokenVersion || 0) + 1
  }
  return changes
}

function invalidateAuthenticatedUser(userId) {
  if (userId) authUserCache.delete(String(userId))
}

/**
 * `fresh: true` ignora la caché y la renueva; úsalo donde se devuelvan datos de perfil.
 */
async function getAuthenticatedUser(req, res, config, { fresh = false } = {}) {
  const token = req.cookies[SESSION_COOKIE]

  if (!token) {
    res.status(401).json({ message: 'No hay una sesion activa.' })
    return null
  }

  let payload

  try {
    payload = jwt.verify(token, config.jwtSecret)
  } catch {
    clearSession(req, res, config)
    res.status(401).json({ message: 'La sesion vencio.' })
    return null
  }

  if (!ObjectId.isValid(payload.sub)) {
    clearSession(req, res, config)
    res.status(401).json({ message: 'La sesion no es valida.' })
    return null
  }

  if (fresh) authUserCache.delete(payload.sub)
  const user = await authUserCache.getOrLoad(
    payload.sub,
    () => getUsersCollection().findOne({ _id: new ObjectId(payload.sub) }),
  )

  if (!user) {
    clearSession(req, res, config)
    res.status(401).json({ message: 'La cuenta ya no existe.' })
    return null
  }

  if ((payload.ver || 0) !== (user.tokenVersion || 0)) {
    clearSession(req, res, config)
    res.status(401).json({ message: 'La sesión fue invalidada.' })
    return null
  }

  return user
}

function createAuthHandlers(config) {
  const googleClient = new OAuth2Client()

  async function register(req, res, next) {
    try {
      const parsed = registerSchema.safeParse(req.body)

      if (!parsed.success) {
        return res.status(400).json({ message: validationMessage(parsed.error) })
      }

      const users = getUsersCollection()
      const email = normalizeEmail(parsed.data.email)
      const existingUser = await users.findOne({ email })

      if (existingUser) {
        return res.status(409).json({ message: 'Ya existe una cuenta con ese correo.' })
      }

      const now = new Date()
      const user = {
        username: parsed.data.username,
        email,
        passwordHash: await bcrypt.hash(parsed.data.password, 12),
        tokenVersion: 0,
        providers: ['password'],
        createdAt: now,
        updatedAt: now,
      }

      const result = await users.insertOne(user)
      user._id = result.insertedId
      startSession(req, res, user, config, false)

      return res.status(201).json({ user: publicUser(user, config) })
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ message: 'Ya existe una cuenta con ese correo.' })
      }

      return next(error)
    }
  }

  async function login(req, res, next) {
    try {
      const parsed = loginSchema.safeParse(req.body)

      if (!parsed.success) {
        return res.status(400).json({ message: validationMessage(parsed.error) })
      }

      const user = await getUsersCollection().findOne({
        email: normalizeEmail(parsed.data.email),
      })

      if (!user?.passwordHash || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
        return res.status(401).json({ message: 'Correo o contrasena incorrectos.' })
      }

      startSession(req, res, user, config, parsed.data.remember)
      return res.json({ user: publicUser(user, config) })
    } catch (error) {
      return next(error)
    }
  }

  async function google(req, res, next) {
    try {
      if (!config.googleClientId) {
        return res.status(503).json({
          message: 'El acceso con Google todavia no esta configurado en el servidor.',
        })
      }

      const parsed = googleSchema.safeParse(req.body)

      if (!parsed.success) {
        return res.status(400).json({ message: validationMessage(parsed.error) })
      }

      let ticket

      try {
        ticket = await googleClient.verifyIdToken({
          idToken: parsed.data.credential,
          audience: config.googleClientIds?.length ? config.googleClientIds : config.googleClientId,
        })
      } catch (verificationError) {
        console.warn(`[auth/google] Google rechazó la credencial: ${verificationError.message}`)
        return res.status(401).json({ message: googleVerificationMessage(verificationError) })
      }
      const payload = ticket.getPayload()

      if (!payload?.sub || !payload.email || payload.email_verified !== true) {
        return res.status(401).json({ message: 'Google no pudo verificar este correo.' })
      }

      const users = getUsersCollection()
      const email = normalizeEmail(payload.email)
      let user = await users.findOne({ googleSub: payload.sub })

      if (!user) {
        const sameEmailUser = await users.findOne({ email })

        if (sameEmailUser?.googleSub && sameEmailUser.googleSub !== payload.sub) {
          return res.status(409).json({ message: 'Este correo ya esta vinculado a otra cuenta de Google.' })
        }

        if (sameEmailUser) {
          const changes = buildGoogleLinkChanges(sameEmailUser, payload)

          await users.updateOne({ _id: sameEmailUser._id }, { $set: changes })
          invalidateAuthenticatedUser(sameEmailUser._id)
          user = { ...sameEmailUser, ...changes }
        } else {
          const now = new Date()
          user = {
            username: payload.name?.trim() || email.split('@')[0],
            email,
            passwordHash: null,
            tokenVersion: 0,
            googleSub: payload.sub,
            avatarUrl: payload.picture || null,
            providers: ['google'],
            createdAt: now,
            updatedAt: now,
          }

          const result = await users.insertOne(user)
          user._id = result.insertedId
        }
      }

      startSession(req, res, user, config, parsed.data.remember)
      return res.json({ user: publicUser(user, config) })
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ message: 'Ya existe una cuenta con ese correo.' })
      }

      return next(error)
    }
  }

  async function me(req, res, next) {
    try {
      const user = await getAuthenticatedUser(req, res, config, { fresh: true })
      if (!user) return undefined

      return res.json({ user: publicUser(user, config) })
    } catch (error) {
      return next(error)
    }
  }

  function logout(req, res) {
    const token = req.cookies?.[SESSION_COOKIE]
    // decode (sin verificar) basta: solo se usa para vaciar la caché de esa cuenta.
    if (token) invalidateAuthenticatedUser(jwt.decode(token)?.sub)
    clearSession(req, res, config)
    return res.status(204).end()
  }

  return { google, login, logout, me, register }
}

module.exports = {
  buildGoogleLinkChanges,
  createAuthHandlers,
  getAuthenticatedUser,
  googleVerificationMessage,
  invalidateAuthenticatedUser,
}
