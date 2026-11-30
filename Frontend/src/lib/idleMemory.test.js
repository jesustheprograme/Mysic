import assert from 'node:assert/strict'
import test from 'node:test'
import { createIdleMemory, IDLE_AFTER_MS, IDLE_AFTER_MS_WITH_MINI, startIdleMemory } from './idleMemory.js'

// Reloj falso: guarda los temporizadores (con su espera) y los dispara a mano.
function fakeClock() {
  const timers = new Map()
  let next = 1
  return {
    clearTimer: (id) => timers.delete(id),
    setTimer: (fn, delay) => { timers.set(next, { delay, fn }); return next++ },
    fire: () => { for (const [id, timer] of [...timers]) { timers.delete(id); timer.fn() } },
    get delays() { return [...timers.values()].map((timer) => timer.delay) },
    get pending() { return timers.size },
  }
}
const controllerWith = (clock, calls) => createIdleMemory({ apply: (value) => calls.push(value), clearTimer: clock.clearTimer, setTimer: clock.setTimer })

test('pasa a reposo solo tras la espera y avisa una sola vez', () => {
  const clock = fakeClock()
  const calls = []
  const idle = controllerWith(clock, calls)
  idle.away()
  idle.away()
  assert.equal(clock.pending, 1, 'varios avisos seguidos no crean varias esperas')
  assert.deepEqual(clock.delays, [IDLE_AFTER_MS])
  assert.deepEqual(calls, [])
  clock.fire()
  assert.deepEqual(calls, [true])
  assert.equal(idle.idle, true)
  idle.away()
  assert.equal(clock.pending, 0, 'ya en reposo no se vuelve a esperar')
})

test('volver antes de la espera la cancela y no avisa de nada', () => {
  const clock = fakeClock()
  const calls = []
  const idle = controllerWith(clock, calls)
  idle.away()
  idle.back()
  assert.equal(clock.pending, 0)
  clock.fire()
  assert.deepEqual(calls, [], 'un cambio de ventana corto no suelta memoria')
})

test('volver desde el reposo restablece lo normal al instante y una sola vez', () => {
  const clock = fakeClock()
  const calls = []
  const idle = controllerWith(clock, calls)
  idle.away()
  clock.fire()
  idle.back()
  idle.back()
  assert.deepEqual(calls, [true, false])
  assert.equal(idle.idle, false)
})

test('una espera más corta sustituye a la larga; una más larga no alarga la que ya corre', () => {
  const clock = fakeClock()
  const calls = []
  const idle = controllerWith(clock, calls)
  idle.away()
  idle.away(IDLE_AFTER_MS_WITH_MINI)
  assert.deepEqual(clock.delays, [IDLE_AFTER_MS_WITH_MINI], 'con el mini abierto se acorta')
  idle.away(IDLE_AFTER_MS)
  assert.deepEqual(clock.delays, [IDLE_AFTER_MS_WITH_MINI], 'y no se vuelve a alargar')
  clock.fire()
  assert.deepEqual(calls, [true])
})

test('las esperas son de segundos: ni inmediatas ni de minutos, y la del mini es la corta', () => {
  assert.ok(IDLE_AFTER_MS >= 5000 && IDLE_AFTER_MS <= 60_000)
  assert.ok(IDLE_AFTER_MS_WITH_MINI >= 1000 && IDLE_AFTER_MS_WITH_MINI < IDLE_AFTER_MS)
})

// Ventana y documento falsos, y temporizadores globales capturados (startIdleMemory usa los reales por defecto).
function fakeEnvironment({ miniOpen = false } = {}) {
  const listeners = { doc: new Map(), win: new Map() }
  const doc = { hasFocus: () => doc.focused, hidden: false, focused: true,
    addEventListener: (type, fn) => listeners.doc.set(type, fn), removeEventListener: (type) => listeners.doc.delete(type) }
  const win = { addEventListener: (type, fn) => listeners.win.set(type, fn), removeEventListener: (type) => listeners.win.delete(type) }
  const invoked = []
  const invoke = async (name, args) => {
    if (name === 'mini_player_open') return miniOpen
    invoked.push([name, args.idle])
    return null
  }
  return { doc, invoke, invoked, listeners, win }
}
async function withFakeTimers(run) {
  const real = { clear: globalThis.clearTimeout, set: globalThis.setTimeout }
  const queue = new Map()
  let next = 1
  globalThis.setTimeout = (fn, delay) => { queue.set(next, { delay, fn }); return next++ }
  globalThis.clearTimeout = (id) => queue.delete(id)
  const fire = () => { for (const [id, timer] of [...queue]) { queue.delete(id); timer.fn() } }
  const flush = () => new Promise((resolve) => real.set(resolve, 0))
  try {
    await run({ fire, flush, delays: () => [...queue.values()].map((timer) => timer.delay) })
  } finally {
    globalThis.setTimeout = real.set
    globalThis.clearTimeout = real.clear
  }
}

test('startIdleMemory: sin foco o con la ventana oculta entra en reposo; con foco sale; desconectar restablece', async () => {
  await withFakeTimers(async ({ fire, flush, delays }) => {
    const env = fakeEnvironment()
    const stop = startIdleMemory({ doc: env.doc, invoke: env.invoke, win: env.win })
    assert.deepEqual(env.invoked, [], 'con foco al arrancar no hace nada')
    env.doc.focused = false
    env.listeners.win.get('blur')()
    await flush()
    assert.deepEqual(delays(), [IDLE_AFTER_MS], 'sin mini abierto, la espera normal')
    fire()
    assert.deepEqual(env.invoked, [['set_webview_idle', true]])
    env.doc.focused = true
    env.listeners.win.get('focus')()
    assert.deepEqual(env.invoked.at(-1), ['set_webview_idle', false])
    env.doc.hidden = true
    env.listeners.doc.get('visibilitychange')()
    await flush()
    fire()
    assert.deepEqual(env.invoked.at(-1), ['set_webview_idle', true])
    stop()
    assert.deepEqual(env.invoked.at(-1), ['set_webview_idle', false], 'al desconectar vuelve a lo normal')
    assert.equal(env.listeners.win.size + env.listeners.doc.size, 0)
  })
})

test('startIdleMemory: con el mini reproductor abierto la espera se acorta; si se vuelve antes, no se aplica', async () => {
  await withFakeTimers(async ({ flush, delays }) => {
    const env = fakeEnvironment({ miniOpen: true })
    startIdleMemory({ doc: env.doc, invoke: env.invoke, win: env.win })
    env.doc.focused = false
    env.listeners.win.get('blur')()
    await flush()
    assert.deepEqual(delays(), [IDLE_AFTER_MS_WITH_MINI])

    const back = fakeEnvironment({ miniOpen: true })
    startIdleMemory({ doc: back.doc, invoke: back.invoke, win: back.win })
    back.doc.focused = false
    back.listeners.win.get('blur')()
    back.doc.focused = true
    back.listeners.win.get('focus')()
    await flush()
    assert.deepEqual(back.invoked, [], 'la respuesta tardía del mini no reprograma un reposo ya cancelado')
  })
})
