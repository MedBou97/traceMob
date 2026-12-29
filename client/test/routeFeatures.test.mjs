import assert from 'node:assert/strict'
import test from 'node:test'
import { routeFeatures } from '../src/routeFeatures.ts'
import { modes } from '../src/transport.ts'

test('only a road estimate gets a solid red vehicle line and only trip endpoints have markers', () => {
  const samples = [[29, 41], [29.01, 41.01], [29.02, 41.01]].map((coordinates, i) => ({
    coordinates, timestamp: new Date(i * 60000).toISOString(),
  }))
  const road = [[29, 41.0001], [29.01, 41.0001], [29.01, 41.01]]
  const [matched, gap, ...points] = routeFeatures({
    samples,
    legs: [
      { kind: 'vehicular', distance_meters: 1900, geometry: { type: 'LineString', coordinates: road } },
      { kind: 'unmatched_vehicle', distance_meters: 840, geometry: { type: 'LineString', coordinates: samples.slice(1).map(s => s.coordinates) } },
    ],
  })
  assert.deepEqual(matched.geometry.coordinates, road)
  assert.equal(matched.properties.color, modes.vehicular.color)
  assert.match(matched.properties.details, /pgRouting estimate/)
  assert.notEqual(gap.properties.color, matched.properties.color)
  assert.match(gap.properties.details, /Recorded GPS segment/)
  assert.deepEqual(points.map(p => p.properties.kind), ['start', 'end'])
  assert.deepEqual(points.map(p => p.geometry.coordinates), [samples[0].coordinates, samples.at(-1).coordinates])
})
