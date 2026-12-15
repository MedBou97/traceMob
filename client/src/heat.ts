import type { Point } from 'geojson'

export type Visit = { user: string, start: number, end: number, point: Point }
export type Place = { point: Point, visits: Visit[] }
const zone = { timeZone: 'Europe/Istanbul' }
export const day = new Intl.DateTimeFormat('en-GB', { ...zone, day: '2-digit', month: '2-digit', year: '2-digit' }).format
const clock = new Intl.DateTimeFormat('en-GB', { ...zone, timeStyle: 'medium' }).format
export const stamp = (ms: number) => day(ms) + ' ' + clock(ms)

function distance(a: Point, b: Point) {
  const [lon, lat] = a.coordinates
  const [x, y] = b.coordinates
  const rad = Math.PI / 180
  const h = Math.sin((y - lat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(y * rad) * Math.sin((x - lon) * rad / 2) ** 2
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

// Keep a fixed anchor so a chain of nearby stops cannot merge an entire street.
export function groupPlaces(visits: Visit[]) {
  const places: Place[] = []
  for (const visit of visits.toSorted((a, b) => a.start - b.start || a.user.localeCompare(b.user))) {
    let place: Place | undefined
    let nearest = 100
    for (const candidate of places) {
      const meters = distance(visit.point, candidate.point)
      if (meters <= nearest) {
        place = candidate
        nearest = meters
      }
    }
    if (!place) {
      place = { point: visit.point, visits: [] }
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
