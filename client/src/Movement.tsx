import { modes, type Segment } from './transport'

export function MovementLegend() {
  return (
    <aside className="movement-key" aria-label="Estimated movement">
      {Object.values(modes).map(mode => (
        <span key={mode.label} title={mode.speed}>
          <i style={{ background: mode.color }} />{mode.label}
        </span>
      ))}
    </aside>
  )
}

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  if (!minutes) return `${seconds}s`
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function MovementSummary({ segments }: { segments: Segment[] }) {
  return (
    <span className="movement-summary">
      <strong>Estimated by speed</strong>
      {Object.entries(modes).map(([key, mode]) => {
        const group = segments.filter(segment => segment.transport_mode === key)
        if (!group.length) return null
        const meters = group.reduce((sum, segment) => sum + segment.distance_meters, 0)
        const seconds = group.reduce((sum, segment) =>
          sum + (Date.parse(segment.segment_end) - Date.parse(segment.segment_start)) / 1000, 0)
        return (
          <span key={key} title={mode.speed}>
            <i style={{ background: mode.color }} />{mode.label}
            <span>{meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`}</span>
            <span>{duration(seconds)}</span>
          </span>
        )
      })}
      <small>Gaps over 10 minutes are excluded. Select a segment on the map for details.</small>
    </span>
  )
}
