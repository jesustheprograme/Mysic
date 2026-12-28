import assert from 'node:assert/strict'
import test from 'node:test'
import { RADIO_STATIONS, isHlsUrl, isLightColor, stationLabel, streamFor, zoneName } from './radioStations.js'

test('zoneName escribe el huso como ROVR: minus05, plus00, plus11', () => {
  assert.equal(zoneName(-300), 'minus05')
  assert.equal(zoneName(0), 'plus00')
  assert.equal(zoneName(660), 'plus11')
  // Husos con media hora se truncan a horas enteras (como hace el móvil).
  assert.equal(zoneName(330), 'plus05')
  assert.equal(zoneName(-210), 'minus03')
})

test('zoneName acota a los husos que tiene ROVR (-10 a +12) y no revienta con basura', () => {
  assert.equal(zoneName(-720), 'minus10')
  assert.equal(zoneName(840), 'plus12')
  assert.equal(zoneName(Number.NaN), 'plus00')
})

test('streamFor usa la señal de la zona si la emisora la tiene y el flujo de siempre si no', () => {
  const rovr = RADIO_STATIONS.find((station) => station.id === 'rovr')
  assert.equal(streamFor(rovr, -300), 'https://hls-prod.rovr.live/prod/stream_minus05/llhls.m3u8')
  const kdvs = RADIO_STATIONS.find((station) => station.id === 'kdvs')
  assert.equal(streamFor(kdvs, -300), 'https://listen.kdvs.org/stream')
})

test('solo ROVR va por HLS: las otras emisoras se reproducen directas', () => {
  assert.deepEqual(RADIO_STATIONS.filter((station) => isHlsUrl(streamFor(station))).map((station) => station.id), ['rovr'])
  assert.equal(isHlsUrl('https://x.example/a.m3u8?token=1'), true)
  assert.equal(isHlsUrl('https://x.example/stream'), false)
})

test('stationLabel: con dial «78.9 FM»; sin dial, «EN VIVO»', () => {
  assert.equal(stationLabel({ frequency: '78.9' }), '78.9 FM')
  assert.equal(stationLabel({ frequency: null }), 'EN VIVO')
})

test('isLightColor: el amarillo de ROVR lleva texto oscuro y el azul de Shonan, claro', () => {
  assert.equal(isLightColor('#FFF057'), true)
  assert.equal(isLightColor('#0FA3B1'), false)
  assert.equal(isLightColor('no es un color'), false)
})

test('todas las emisoras son https y tienen id único', () => {
  for (const station of RADIO_STATIONS) assert.match(streamFor(station), /^https:\/\//)
  assert.equal(new Set(RADIO_STATIONS.map((station) => station.id)).size, RADIO_STATIONS.length)
})
