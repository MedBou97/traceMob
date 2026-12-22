export const emptyRange = { from: '', to: '' }
type Range = typeof emptyRange

export function isoDate(value: string) {
  if (!value) return ''
  const match = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(value)
  if (!match) return null
  const iso = `20${match[3]}-${match[2]}-${match[1]}`
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null
}

export type TripBounds = [west: number, south: number, east: number, north: number]

export function tripQuery(range: Range, bounds?: TripBounds) {
  const from = isoDate(range.from)
  const to = isoDate(range.to)
  if (from === null || to === null) return { error: 'Enter valid dates in dd/mm/yy format.' }
  if (from && to && from > to) return { error: 'From must be on or before To.' }
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  if (bounds) params.set('bbox', bounds.join(','))
  return { suffix: params.size ? '?' + params : '' }
}
