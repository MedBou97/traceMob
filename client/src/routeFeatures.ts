import type { Feature, LineString, Point } from 'geojson'
import { modes } from './transport.ts'

export type TripRoute = {
  legs: { kind: keyof typeof paths, geometry: LineString, distance_meters: number }[]
  samples: { coordinates: number[], timestamp: string }[]
}

export const paths = {
  walking: { label: 'Guided walk', color: modes.walking.color },
  vehicular: { label: 'Estimated road route', color: modes.vehicular.color },
  stationary: { label: 'Stationary', color: modes.stationary.color },
  unmatched_vehicle: { label: 'Vehicle GPS only', color: '#a0522d' },
  unmatched: { label: 'Walk GPS only', color: '#785399' },
}
export const colors = { start: '#13834c', end: '#be123c' }
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', timeStyle: 'medium' })

export function routeFeatures(result: TripRoute): Feature<LineString | Point, Record<string,string>>[] {
  const endpoints = result.samples.filter((_, i, samples) => i === 0 || i === samples.length - 1)
  const points = endpoints.map(({ coordinates, timestamp }, i) => {
    const kind = i === 0 ? 'start' : 'end'
    return {
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates },
      properties: { kind, color: colors[kind], details: `${kind === 'start' ? 'Start' : 'End'} · ${time.format(new Date(timestamp))} (Istanbul)` },
    }
  })
  const lines = result.legs.map(({ geometry, kind, distance_meters }) => ({
    type: 'Feature' as const, geometry,
    properties: {
      kind, color: paths[kind].color,
      details: `${paths[kind].label} · ${distance_meters} m\n${kind === 'walking' || kind === 'vehicular' ? 'pgRouting estimate' : 'Recorded GPS segment'}`,
    },
  }))
  return [...lines, ...points]
}
