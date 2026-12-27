import type { Feature, LineString, Point } from 'geojson'
import type { TripRoute } from './TripRoute'

export const colors = { path: '#1d4ed8', sample: '#ea7808', start: '#13834c', end: '#be123c' }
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
  if (!result.route) return points
  return [{
    type: 'Feature', geometry: result.route,
    properties: { kind: 'path', color: colors.path, details: `pgRouting · Estimated walking path · ${result.distance_meters} m` },
  }, ...points]
}
