import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useState } from 'react'
import type { FeatureCollection, Point } from 'geojson'
import { api } from './api'
import { groupPlaces, occupied, stamp, visitTimes, type MetricPoint, type Visit } from './heat'
import { trackerName } from './trackerNames'

const MapView = lazy(() => import('./MapView').then(module => ({ default: module.MapView })))
type Props = {
  users: { user_id: string }[]
  person: string
  selectPerson: (id: string) => void
  fitKey: number
  error: string
  onError: (reason: unknown) => void
}
type Stop = MetricPoint & { arrived_at: string, departed_at: string, geojson: Point }

export function Heatmap(props: Props) {
  const ids = props.person ? [props.person] : props.users.map(u => u.user_id)
  return <HeatHistory key={JSON.stringify(ids)} {...props} />
}

function HeatHistory({ users, person, selectPerson, fitKey, error, onError }: Props) {
  const [visits, setVisits] = useState<Visit[] | null>(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const report = useEffectEvent(onError)

  useEffect(() => {
    const controller = new AbortController()
    const ids = person ? [person] : users.map(u => u.user_id)
    Promise.all(ids.map(async user => {
      const stops = await api<Stop[]>(`/users/${encodeURIComponent(user)}/dwell-points?eps=100&minMinutes=5`,
        { signal: controller.signal })
      return stops.map(stop => ({
        easting: stop.easting, northing: stop.northing,
        user, start: Date.parse(stop.arrived_at), end: Date.parse(stop.departed_at), point: stop.geojson,
      }))
    })).then(results => {
      if (controller.signal.aborted) return
      const all = results.flat()
      setVisits(all)
    }).catch(reason => {
      if (!controller.signal.aborted) report(reason)
    })
    return () => controller.abort()
  }, [person, users])

  const places = useMemo(() => groupPlaces(visits ?? []), [visits])
  const times = useMemo(() => visitTimes(visits ?? []), [visits])
  const last = times.length - 1
  const time = times[index]

  useEffect(() => {
    if (!playing || index >= last) return
    const timer = window.setTimeout(() => {
      setIndex(index + 1)
      if (index + 1 === last) setPlaying(false)
    }, 1300)
    return () => window.clearTimeout(timer)
  }, [playing, index, last])

  const data: FeatureCollection<Point, Record<string, string | number>> = {
    type: 'FeatureCollection',
    features: places.map(place => ({
      type: 'Feature',
      geometry: place.point,
      properties: { kind: 'heat', visits: place.visits.length, active: Number(occupied(place, time)) },
    })),
  }

  return (
    <div className="map-panel heat-panel">
      <section className="card map" aria-label="Mobility heatmap">
        <Suspense fallback={<p>Loading map…</p>}>
          <MapView data={data} fitKey={`${fitKey}-${places.length}`} />
        </Suspense>
        <select aria-label="Person" className="control heat-person" value={person}
          onChange={e => selectPerson(e.target.value)}>
          <option value="">Everyone</option>
          {users.map(({ user_id }) => <option key={user_id} value={user_id}>{trackerName(user_id)}</option>)}
        </select>
        {error || !times.length ? (
          <p className="movement-key" role="status">{error || (visits ? 'No stops detected.' : 'Loading stops…')}</p>
        ) : null}
      </section>
      {times.length > 0 && (
        <section className="card timeline" aria-label="Visit playback">
          <button className="button primary" onClick={() => {
            if (index === last) setIndex(0)
            setPlaying(!playing)
          }}>{playing ? 'Pause' : index === last ? 'Replay' : 'Play'}</button>
          <input type="range" aria-label="Visit time" aria-valuetext={stamp(time)}
            min={0} max={last} value={index} onChange={e => {
              setPlaying(false)
              setIndex(Number(e.target.value))
            }} />
          <span>{stamp(time)}</span>
          <span>{[...new Set(visits?.filter(v => v.start <= time && time <= v.end)
            .map(v => trackerName(v.user)))].join(', ')}</span>
        </section>
      )}
    </div>
  )
}
