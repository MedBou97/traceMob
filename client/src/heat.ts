import type { Point } from 'geojson'

export type MetricPoint = { easting: number, northing: number }
export type Visit = MetricPoint & { user: string, start: number, end: number, point: Point }
export type Place = MetricPoint & { point: Point, visits: Visit[] }
const zone = { timeZone: 'Europe/Istanbul' }
export const day = new Intl.DateTimeFormat('en-GB', { ...zone, day: '2-digit', month: '2-digit', year: '2-digit' }).format
const clock = new Intl.DateTimeFormat('en-GB', { ...zone, timeStyle: 'medium' }).format
export const stamp = (ms: number) => day(ms) + ' ' + clock(ms)

// Keep a fixed anchor so a chain of nearby stops cannot merge an entire street.
export function groupPlaces(visits: Visit[]) {
  const places: Place[] = []
  for (const visit of visits.toSorted((a, b) => a.start - b.start || a.user.localeCompare(b.user))) {
    let place: Place | undefined
    let nearest = 100
    for (const candidate of places) {
      const meters = Math.hypot(visit.easting - candidate.easting, visit.northing - candidate.northing)
      if (meters <= nearest) {
        place = candidate
        nearest = meters
      }
    }
    if (!place) {
      place = { easting: visit.easting, northing: visit.northing, point: visit.point, visits: [] }
      places.push(place)
    }
    place.visits.push(visit)
  }
  return places
}

// Only stop boundaries are selectable so short visits remain easy to reach.
export function visitTimes(visits: Visit[]) {
  return [...new Set(visits.flatMap(v => [v.start, v.end]))].sort((a, b) => a - b)
}

export function occupied(place: Place, time: number) {
  return place.visits.some(v => v.start <= time && time <= v.end)
}
