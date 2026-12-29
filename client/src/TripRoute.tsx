import { colors, paths, type TripRoute } from './routeFeatures'

export function RouteLegend({ result }: { result: TripRoute }) {
  const kinds = new Set(result.legs.map(leg => leg.kind))
  return <aside className="movement-key" aria-label="GPS-guided route">
    {[...kinds].map(kind => <span key={kind}><i style={{ background: paths[kind].color }} />{paths[kind].label}</span>)}
    <span><i style={{ background: colors.start }} />Start</span>
    <span><i style={{ background: colors.end }} />End</span>
  </aside>
}

export function RouteStatus({ result }: { result?: TripRoute | null }) {
  if (result === undefined) return <p role="status">Following GPS samples…</p>
  if (!result) return <p role="status">Routing unavailable. Showing recorded movement.</p>
  const count = (kind: keyof typeof paths) => result.legs.filter(leg => leg.kind === kind).length
  const walks = count('walking')
  const drives = count('vehicular')
  const walkTotal = walks + count('unmatched')
  const driveTotal = drives + count('unmatched_vehicle')
  const summary = [
    walkTotal && `${walks}/${walkTotal} walking`,
    driveTotal && `${drives}/${driveTotal} vehicle`,
  ].filter(Boolean).join(' and ')
  return <p role="status">
    {summary ? `pgRouting matched ${summary} segments.` : 'Stationary GPS samples only.'}
    {walks + drives < walkTotal + driveTotal && ' Dashed lines connect unmatched GPS samples.'}
  </p>
}
