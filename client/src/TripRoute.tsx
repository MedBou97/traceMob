import { colors, paths, type TripRoute } from './routeFeatures'

export function RouteLegend({ result }: { result: TripRoute }) {
  const kinds = new Set(result.legs.map(leg => leg.kind))
  return <aside className="movement-key" aria-label="GPS-guided route">
    {[...kinds].map(kind => <span key={kind}><i style={{ background: paths[kind].color }} />{paths[kind].label}</span>)}
    <span><i style={{ background: colors.sample }} />GPS samples</span>
    <span><i style={{ background: colors.start }} />Start</span>
    <span><i style={{ background: colors.end }} />End</span>
  </aside>
}

export function RouteStatus({ result }: { result?: TripRoute | null }) {
  if (result === undefined) return <p role="status">Following GPS samples…</p>
  if (!result) return <p role="status">Routing unavailable. Showing recorded movement.</p>
  const matched = result.legs.filter(leg => leg.kind === 'walking').length
  const total = matched + result.legs.filter(leg => leg.kind === 'unmatched').length
  return <p role="status">{total
    ? `pgRouting matched ${matched} of ${total} walking segments. Other segments use GPS.`
    : 'No walking segments detected. Showing recorded GPS positions.'}</p>
}
