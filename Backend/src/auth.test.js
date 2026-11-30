const assert = require('node:assert/strict')
const test = require('node:test')
const { buildGoogleLinkChanges, googleVerificationMessage } = require('./auth')

test('Google verificado reemplaza una contraseña no verificada e invalida sus sesiones', () => {
  const updatedAt = new Date('2026-10-10T00:00:00Z')
  const changes = buildGoogleLinkChanges(
    { providers: ['password'], passwordHash: 'hash-del-atacante', tokenVersion: 4, avatarUrl: null },
    { sub: 'google-user-123', picture: 'https://example.com/avatar.jpg' },
    updatedAt,
  )

  assert.deepEqual(changes, {
    avatarUrl: 'https://example.com/avatar.jpg',
    googleSub: 'google-user-123',
    passwordHash: null,
    providers: ['password', 'google'],
    tokenVersion: 5,
    updatedAt,
  })
})

test('explains when Google issued the credential for another client', () => {
  const message = googleVerificationMessage(new Error('Wrong recipient, payload audience != requiredAudience'))

  assert.match(message, /otro entorno/i)
})

test('explains when the Google credential expired', () => {
  const message = googleVerificationMessage(new Error('Token used too late, expired at 123'))

  assert.match(message, /vencio/i)
})

test('keeps an actionable fallback for other verification failures', () => {
  const message = googleVerificationMessage(new Error('certificate fetch failed'))

  assert.match(message, /intenta de nuevo/i)
})
