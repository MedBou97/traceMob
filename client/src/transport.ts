import type { LineString } from 'geojson'

export const modes = {
  stationary: { label: 'Stationary', color: '#64748b', speed: 'Under 1 km/h' },
  walking: { label: 'Walking', color: '#13834e', speed: '1 to under 6 km/h' },
  cycling: { label: 'Cycling', color: '#2563eb', speed: '6 to under 25 km/h' },
  vehicular: { label: 'Car / bus / metro', color: '#ea650b', speed: '25 km/h or faster' },
}

export type Segment = {
  transport_mode: keyof typeof modes
  speed_kmh: number
  distance_meters: number
  segment_start: string
  segment_end: string
  geojson: LineString
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', timeStyle: 'medium' })

export function segmentDetails(segment: Segment) {
  const mode = modes[segment.transport_mode]
  const start = clock.format(new Date(segment.segment_start))
  const end = clock.format(new Date(segment.segment_end))
  return {
    kind: 'segment',
    color: mode.color,
    details: `Estimated · ${mode.label}\n${segment.speed_kmh} km/h · ${Math.round(segment.distance_meters)} m\n${start} – ${end} (Istanbul)`,
  }
}

