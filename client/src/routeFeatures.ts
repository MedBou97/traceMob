import type { Feature, LineString, Point } from 'geojson'
import { modes } from './transport'

export type TripRoute = {
  legs: { kind: keyof typeof paths, geometry: LineString, distance_meters: number }[]
  samples: { coordinates: number[], timestamp: string }[]
}

export const paths = {
  walking: { label: 'Guided walk', color: modes.walking.color },
  vehicular: { label: 'Car / metro GPS', color: modes.vehicular.color },
  stationary: { label: 'Stationary', color: modes.stationary.color },
  unmatched: { label: 'Unmatched walk', color: '#785399' },
}
export const colors = { sample: '#ea7808', start: '#13834c', end: '#be123c' }
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', timeStyle: 'medium' })

export function routeFeatures(result: TripRoute): Feature<LineString | Point, Record<string,string>>[] {
  const points = result.samples.map(({ coordinates, timestamp }, i) => {
    const kind = i === 0 ? 'start' : i === result.samples.length - 1 ? 'end' : 'sample'
    return {
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates },
      properties: { kind, color: colors[kind], details: `GPS sample ${i+1} · ${time.format(new Date(timestamp))} (Istanbul)` },
    }
  })
  const lines = result.legs.map(({ geometry, kind, distance_meters }) => ({
    type: 'Feature' as const, geometry,
    properties: {
      kind, color: paths[kind].color,
      details: `${paths[kind].label} · ${distance_meters} m\n${kind === 'walking' ? 'pgRouting estimate' : 'Recorded GPS segment'}`,
    },
  }))
  return [...lines, ...points]
}
