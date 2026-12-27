import { colors } from './routeFeatures'
import type { LineString } from 'geojson'

const messages = {
  no_network: 'The pedestrian network has not been imported.',
  outside_network: 'No pedestrian network node within 150 m of one or both endpoints.',
  same_node: 'Both endpoints link to the same network node.',
  too_far: 'Walking comparison covers endpoints up to 30 km apart.',
  disconnected: 'No connected walking path in the search area.',
}

export type TripRoute = {
  status: 'ok' | keyof typeof messages
  distance_meters: number | null
  route: LineString | null
  samples: { coordinates: number[], timestamp: string }[]
}

export function RouteLegend({ result }: { result: TripRoute }) {
  return <aside className="movement-key" aria-label="Route comparison">
    {result.route && <span><i style={{ background: colors.path }} />Walking path</span>}
    <span><i style={{ background: colors.sample }} />GPS samples</span>
    <span><i style={{ background: colors.start }} />Start</span>
    <span><i style={{ background: colors.end }} />End</span>
  </aside>
}

export function RouteStatus({ result }: { result?: TripRoute | null }) {
  if (result === undefined) return <p role="status">Calculating walking path…</p>
  if (!result) return <p role="status">Routing unavailable. Showing recorded movement.</p>
  return <p role="status">{result.status === 'ok'
    ? `pgRouting · ${result.distance_meters} m estimated walk between endpoints. Compare with ${result.samples.length} GPS samples.`
    : messages[result.status] + ' Showing GPS samples only.'}</p>
}
