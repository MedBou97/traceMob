import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { FeatureCollection, LineString, Point } from 'geojson'
import { api } from './api'
import { trackerName } from './trackerNames'
import { TripDates } from './TripDates'
import { emptyRange, isoDate, type TripBounds } from './tripQuery'

const MapView = lazy(() => import('./MapView').then(m => ({ default: m.MapView })))
const palette = ['#1d4ed8', '#dc2626', '#008660', '#9333ea', '#c45b00', '#be185d']
const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'medium',
})
type Person = { user_id: string }
type Fragment = {
  user_id: string
  trip_id: string
  start_time: string
  end_time: string
  geojson: LineString | Point
}

export function TrajectoryAnalysis({ users, fitKey, error, onError }: {
  users: Person[]
  fitKey: number
  error: string
  onError: (error: unknown) => void
}) {
  const [selection, setSelection] = useState<string[] | null>(null)
  const [area, setArea] = useState<TripBounds>()
  const [dates, setDates] = useState(emptyRange)
  const [times, setTimes] = useState({ from: '00:00', to: '23:59' })
  const [rows, setRows] = useState<Fragment[] | null>(null)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const ids = selection ?? users.map(user => user.user_id)
  const colors = useMemo(() => new Map(users.map(({ user_id }, i) =>
    [user_id, palette[i % palette.length]])), [users])
  const from = isoDate(dates.from)
  const to = isoDate(dates.to)
  const start = from ? `${from}T${times.from}:00+03:00` : undefined
  const end = to ? `${to}T${times.to}:59.999+03:00` : undefined
  const validation = from === null || to === null ? 'Enter valid dates in dd/mm/yy format.'
    : (from && !times.from) || (to && !times.to) ? 'Enter the missing time.'
    : start && end && start > end ? 'Start must precede end.' : ''

  const data = useMemo<FeatureCollection<LineString | Point, Record<string,string>>>(() => ({
    type: 'FeatureCollection',
    features: (rows ?? []).map(row => ({
      type: 'Feature', geometry: row.geojson,
      properties: {
        kind: 'analysis', color: colors.get(row.user_id) ?? palette[0],
        details: `${trackerName(row.user_id)}\n${stamp.format(new Date(row.start_time))} – ${stamp.format(new Date(row.end_time))} (Istanbul)`,
      },
    })),
  }), [rows, colors])

  async function search() {
    if (validation || !ids.length || loading) return
    const request = new AbortController()
    controller.current = request
    setLoading(true)
    try {
      const result = await api<Fragment[]>('/trajectory-analysis', {
        method: 'POST', signal: request.signal,
        body: JSON.stringify({ users: ids, start, end, bbox: area?.join(',') }),
      })
      if (!request.signal.aborted) {
        setRows(result)
        setRevision(n => n + 1)
      }
    } catch (reason) {
      if (!request.signal.aborted) onError(reason)
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }

  const tripCount = new Set(rows?.map(r => JSON.stringify([r.user_id, r.trip_id]))).size
  return <div className="explorer">
    <section className="card controls" aria-label="Trajectory filters">
      <div className="flex items-center justify-between">
        <h2>People</h2>
        <button className="text-xs font-bold text-teal-800" disabled={loading} onClick={() => {
          setSelection(ids.length === users.length ? [] : null)
          setRows(null)
        }}>{ids.length === users.length ? 'Clear selection' : 'Select everyone'}</button>
      </div>
      <fieldset disabled={loading} className="analysis-people">
        {users.map(({user_id: id}) => {
          const checked = ids.includes(id)
          const count = new Set(rows?.filter(row => row.user_id === id).map(row => row.trip_id)).size
          return <label key={id}>
            <input type="checkbox" checked={checked} onChange={() => {
              setSelection(checked ? ids.filter(value => value !== id) : [...ids, id])
              setRows(null)
            }} />
            <i style={{ background: colors.get(id) }} />{trackerName(id)}
            {rows && checked && <small>{count} {count === 1 ? 'trip' : 'trips'}</small>}
          </label>
        })}
      </fieldset>
      <TripDates legend="Time interval (Istanbul)" range={dates} disabled={loading}
        onChange={next => { setDates(next); setRows(null) }} />
      <div className="grid grid-cols-2 gap-2">
        {(['from','to'] as const).map(key =>
          <input key={key} aria-label={key === 'from' ? 'Start time' : 'End time'}
            className="control text-sm" type="time" disabled={loading || !dates[key]}
            value={times[key]} onChange={e => {
              setTimes({ ...times, [key]: e.target.value })
              setRows(null)
            }} />)}
      </div>
      {validation && <p role="alert">{validation}</p>}
      {area ? <button className="button secondary" disabled={loading}
        onClick={() => { setArea(undefined); setRows(null) }}>Clear region</button>
        : <p>Leave dates blank for all dates. Draw a region on the map to limit the search.</p>}
      <button className="button primary" disabled={!ids.length || !!validation || loading}
        onClick={() => void search()}>{loading ? 'Searching…' : 'Show trajectories'}</button>
      {rows && <p role="status">{rows.length
        ? `${tripCount} ${tripCount === 1 ? 'trip' : 'trips'} · ${rows.length} visible ${rows.length === 1 ? 'section' : 'sections'}`
        : 'No trips matched the filters.'}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    <section className="card map" aria-label="Trajectory comparison">
      <Suspense fallback={<p>Loading map…</p>}>
        <MapView data={data} fitKey={`${fitKey}-${revision}`} area={area}
          areaDisabled={loading} onDraw={bounds => { setArea(bounds); setRows(null) }} />
      </Suspense>
    </section>
  </div>
}
