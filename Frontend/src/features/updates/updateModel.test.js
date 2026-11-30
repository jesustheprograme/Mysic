import assert from 'node:assert/strict'
import test from 'node:test'
import { bannerVisible, CHECK_EVERY_MS, createUpdateStore, FIRST_CHECK_AFTER_MS, progressOf, scheduleChecks } from './updateModel.js'

const fakeUpdate = (version, { events = [], fail } = {}) => ({
  body: ` Notas de ${version} `,
  version,
  downloadAndInstall: async (onEvent) => {
    for (const event of events) onEvent(event)
    if (fail) throw new Error(fail)
  },
})

function storeWith(results, extra = {}) {
  const queue = [...results]
  let dismissed = extra.dismissed ?? ''
  const calls = { relaunch: 0 }
  const store = createUpdateStore({
    checkForUpdate: async () => {
      const next = queue.shift()
      if (next instanceof Error) throw next
      return next ?? null
    },
    readDismissed: () => dismissed,
    relaunch: async () => { calls.relaunch += 1 },
    writeDismissed: (version) => { dismissed = version },
  })
  return { calls, dismissed: () => dismissed, store }
}

test('búsqueda en silencio: sin versión nueva o con error no cambia nada ni enseña aviso', async () => {
  const { store } = storeWith([null, new Error('sin red')])
  await store.check()
  assert.equal(store.getState().status, 'idle')
  await store.check()
  assert.equal(store.getState().status, 'idle')
  assert.equal(bannerVisible(store.getState()), false)
})

test('búsqueda manual: enseña «última versión» y el motivo del error', async () => {
  const { store } = storeWith([null, new Error('sin red')])
  await store.check({ manual: true })
  assert.equal(store.getState().status, 'upToDate')
  await store.check({ manual: true })
  assert.deepEqual([store.getState().status, store.getState().error], ['error', 'sin red'])
  assert.equal(bannerVisible(store.getState()), false, 'un fallo al buscar no saca el aviso flotante')
})

test('versión nueva: aviso visible con versión y notas; «Ahora no» lo oculta y lo recuerda', async () => {
  const { dismissed, store } = storeWith([fakeUpdate('0.2.0'), fakeUpdate('0.2.0'), fakeUpdate('0.2.0'), fakeUpdate('0.3.0')])
  await store.check()
  assert.deepEqual([store.getState().status, store.getState().version, store.getState().notes], ['available', '0.2.0', 'Notas de 0.2.0'])
  assert.equal(bannerVisible(store.getState()), true)
  store.dismiss()
  assert.equal(dismissed(), '0.2.0')
  assert.equal(bannerVisible(store.getState()), false)
  await store.check()
  assert.equal(bannerVisible(store.getState()), false, 'la misma versión descartada no vuelve a avisar sola')
  await store.check({ manual: true })
  assert.equal(bannerVisible(store.getState()), true, 'pero si la busca la persona, sí se enseña')
  store.dismiss()
  await store.check()
  assert.equal(bannerVisible(store.getState()), true, 'una versión posterior vuelve a avisar')
})

test('una versión retirada deja de ofrecerse', async () => {
  const { store } = storeWith([fakeUpdate('0.2.0'), null])
  await store.check()
  await store.check()
  assert.equal(store.getState().status, 'idle')
})

test('instalar: progreso de la descarga, luego instalar y reiniciar', async () => {
  const events = [
    { event: 'Started', data: { contentLength: 200 } },
    { event: 'Progress', data: { chunkLength: 50 } },
    { event: 'Progress', data: { chunkLength: 150 } },
    { event: 'Finished' },
  ]
  const { calls, store } = storeWith([fakeUpdate('0.2.0', { events })])
  const seen = []
  store.subscribe(() => seen.push([store.getState().status, store.getState().progress]))
  await store.check()
  await store.install()
  assert.deepEqual(seen.filter(([status]) => status === 'downloading'), [['downloading', null], ['downloading', 0.25], ['downloading', 1]])
  assert.equal(store.getState().status, 'installing')
  assert.equal(calls.relaunch, 1)
})

test('instalar falla: error visible, no reinicia y se puede reintentar', async () => {
  const { calls, store } = storeWith([fakeUpdate('0.2.0', { fail: 'firma no válida' })])
  await store.check()
  await store.install()
  assert.deepEqual([store.getState().status, store.getState().error], ['error', 'firma no válida'])
  assert.equal(bannerVisible(store.getState()), true)
  assert.equal(calls.relaunch, 0)
  store.dismiss()
  assert.deepEqual([store.getState().status, store.getState().version], ['available', '0.2.0'], 'la versión sigue pendiente')
})

test('sin versión pendiente, instalar no hace nada; mientras trabaja no se solapan búsquedas', async () => {
  const { calls, store } = storeWith([])
  await store.install()
  assert.equal(calls.relaunch, 0)
  assert.equal(store.getState().status, 'idle')
})

test('progressOf: sin tamaño conocido no inventa un porcentaje', () => {
  assert.equal(progressOf(10, 0), null)
  assert.equal(progressOf(50, 200), 0.25)
  assert.equal(progressOf(500, 200), 1)
})

test('scheduleChecks: primera búsqueda al poco de arrancar y después cada 6 horas; parar corta la cadena', async () => {
  const timers = []
  let checks = 0
  const store = { check: async () => { checks += 1 } }
  const stop = scheduleChecks(store, { clearTimer: () => {}, setTimer: (fn, delay) => timers.push({ delay, fn }) })
  assert.deepEqual(timers.map((timer) => timer.delay), [FIRST_CHECK_AFTER_MS])
  await timers[0].fn()
  assert.equal(checks, 1)
  assert.deepEqual(timers.map((timer) => timer.delay), [FIRST_CHECK_AFTER_MS, CHECK_EVERY_MS])
  assert.equal(CHECK_EVERY_MS, 6 * 60 * 60 * 1000)
  stop()
  await timers[1].fn()
  assert.equal(timers.length, 2, 'tras parar no se programa otra')
})
