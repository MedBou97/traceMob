import assert from 'node:assert/strict'
import test from 'node:test'
import { groupPlaces, occupied, visitTimes } from '../src/heat.ts'

function stop(lon, start, end) {
  return { user: 'A', easting: 650000 + (lon - 29) * 84000, northing: 4540000, point: { type: 'Point', coordinates: [lon, 41] }, start, end }
}

test('nearby visits share a circle without chaining distant places together', () => {
  const places = groupPlaces([stop(29.002, 50, 60), stop(29, 0, 10), stop(29.001, 20, 30)])
  assert.deepEqual(places.map(p => p.visits.length), [2, 1])
})

test('scrubbing highlights only circles occupied at the chosen time', () => {
  const visits = [stop(29, 10, 20), stop(30, 1000, 1010), stop(29, 1005, 1010)]
  const places = groupPlaces(visits)
  assert.deepEqual(visitTimes(visits), [10, 20, 1000, 1005, 1010])
  for (const [time, expected] of [[10,[true,false]], [50,[false,false]], [1000,[false,true]], [1010,[true,true]]]) {
    assert.deepEqual(places.map(p => occupied(p, time)), expected)
  }
})
