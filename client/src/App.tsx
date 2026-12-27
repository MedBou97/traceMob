import { TrajectoryAnalysis } from './TrajectoryAnalysis'
import { RouteLegend, RouteStatus, type TripRoute } from './TripRoute'
import { routeFeatures } from './routeFeatures'
import { TripDates } from './TripDates'
import { emptyRange, tripQuery, type TripBounds } from './tripQuery'
import { api, ApiError } from './api'
import { Heatmap } from './Heatmap'
import { trackerName } from './trackerNames'
import { MovementLegend, MovementSummary } from './Movement'
import { segmentDetails, type Segment } from './transport'
import { Layers, ChevronRight, Compass, LocateFixed, MapPin, Route, CirclePlay, Flame, MapPinCheck, LogOut } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react'
import type { Feature, FeatureCollection, Geometry } from 'geojson'

const MapView = lazy(() =>
  import('./MapView').then((module) => ({ default: module.MapView })),
)

type UserSummary = {
  user_id: string
  total_points: number
  first_seen: string
  last_seen: string
}

type LatestPosition = {
  user_id: string
  latitude: number
  longitude: number
  recorded_at: string
  accuracy: number
}

type Trip = {
  trip_id: string
  duration_seconds: number
  trip_day: string
  start_time: string
  end_time: string
  ping_count: number
  distance_km: number
  avg_speed_kmh: number
  max_speed_kmh: number
  geojson: Geometry
}

type PlaybackPoint = {
  timestamp: string
  current_speed_kmh: number | null
  point_geojson: Geometry
}

type DwellPoint = {
  cluster_id: number
  arrived_at: string
  departed_at: string
  duration_minutes: number
  point_count: number
  geojson: Geometry
}

type Session = {
  username: string
}

type View = 'analysis' | 'latest' | 'trips' | 'playback' | 'heat' | 'dwell'
type Properties = Record<string, string | number | null>
type MapFeature = Feature<Geometry, Properties>
type MapData = FeatureCollection<Geometry, Properties>

const dateOptions = { day: '2-digit', month: '2-digit', year: '2-digit' } as const
const tripDate = new Intl.DateTimeFormat('en-GB', { ...dateOptions, timeZone: 'Europe/Istanbul' })
const tripClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', timeStyle: 'short' })
const playbackClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', timeStyle: 'medium' })

function tripHours(trip: Trip) {
  const start = new Date(trip.start_time)
  const end = new Date(trip.end_time)
  const clock = trip.duration_seconds < 60 ? playbackClock : tripClock
  const endDay = tripDate.format(start) === tripDate.format(end) ? '' : tripDate.format(end) + ' '
  return `${clock.format(start)} – ${endDay}${clock.format(end)}`
}

const localDate = new Intl.DateTimeFormat('en-GB', dateOptions)

function displayDateTime(value: string, seconds = false) {
  const date = new Date(value)
  const time = date.toLocaleTimeString('en-GB', { timeStyle: seconds ? 'medium' : 'short' })
  return `${localDate.format(date)} ${time}`
}

function feature(geometry: Geometry, properties: Properties = {}): MapFeature {
  return { type: 'Feature', geometry, properties }
}

const emptyMapData: MapData = { type: 'FeatureCollection', features: [] }

const labelClass = 'field'
const fieldClass = 'control'
const primaryButtonClass = 'button primary'
const secondaryButtonClass = 'button secondary'
const resultCardClass = 'result'

const views = {
  latest: { title: 'Latest positions', icon: LocateFixed, description: 'See the last recorded location for each person.' },
  trips: { title: 'Daily trips', icon: Route, description: 'Trips split at stops lasting at least 25 minutes or GPS gaps over 15 minutes. Times are in Istanbul.' },
  analysis: { title: 'Trajectory Analysis', icon: Layers, description: 'Compare trips by person, time and region. Only the parts inside the filters are shown.' },
  playback: { title: 'Playback', icon: CirclePlay, description: 'Select a trip to replay its route. Times are in Istanbul.' },
  heat: { title: 'Heatmap', icon: Flame, description: 'Larger circles show more visits. The darker circle shows the selected stop.' },
  dwell: { title: 'Dwell points', icon: MapPinCheck, description: 'Explore places where someone may have stopped.' },
}

function BrandIcon() {
  return <span className="brand-icon"><Compass size={26} /></span>
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [users, setUsers] = useState<UserSummary[]>([])
  const [latest, setLatest] = useState<LatestPosition[]>([])
  const [selectedUser, setSelectedUser] = useState('')
  const [view, setView] = useState<View>('latest')
  const [area, setArea] = useState<TripBounds>()
  const [range, setRange] = useState(emptyRange)
  const dateError = tripQuery(range).error
  const [allTrips, setAllTrips] = useState<Trip[] | null>(null)
  const [areaTrips, setAreaTrips] = useState<Trip[] | null>(null)
  const activeArea = view === 'trips' ? area : undefined
  const trips = activeArea ? areaTrips : allTrips
  const [chosenTrip, setSelectedTrip] = useState<Trip | null>(null)
  const dailyTrips = area ? areaTrips : allTrips
  const selectedTrip = chosenTrip && dailyTrips?.includes(chosenTrip) ? chosenTrip : dailyTrips?.[0] ?? null
  const [profile, setProfile] = useState<{ trip: Trip, segments: Segment[] | null } | null>(null)
  const segments = profile?.trip === selectedTrip ? profile.segments : undefined
  const [comparison, setComparison] = useState(true)
  const [routing, setRouting] = useState<{ trip: Trip, result: TripRoute | null } | null>(null)
  const route = routing?.trip === selectedTrip ? routing?.result : undefined
  const displayedRoute = view === 'trips' && comparison ? route : null
  const [playback, setPlayback] = useState<PlaybackPoint[]>([])
  const [playbackIndex, setPlaybackIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackTrip, setPlaybackTrip] = useState<Trip | null>(null)
  const [dwellRadius, setDwellRadius] = useState('100')
  const [searchedDwells, setSearchedDwells] = useState(false)
  const [dwells, setDwells] = useState<DwellPoint[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [fitKey, setFitKey] = useState(0)

  useEffect(() => {
    api<Session>('/auth/me')
      .then(setSession)
      .catch((reason: unknown) => {
        if (!(reason instanceof ApiError) || reason.status !== 401) {
          setError(reason instanceof Error ? reason.message : 'Session check failed')
        }
      })
      .finally(() => setCheckingSession(false))
  }, [])

  useEffect(() => {
    if (!session) return
    let active = true
    Promise.all([
      api<UserSummary[]>('/users'),
      api<LatestPosition[]>('/users/latest'),
    ])
      .then(([nextUsers, nextLatest]) => {
        if (!active) return
        setUsers(nextUsers)
        setLatest(nextLatest)
        setFitKey((current) => current + 1)
      })
      .catch((reason: unknown) => showError(reason))
    return () => {
      active = false
    }
  }, [session])

  useEffect(() => {
    if (!isPlaying || playback.length < 2) return
    const timer = window.setTimeout(() => {
      const next = Math.min(playbackIndex + 1, playback.length - 1)
      setPlaybackIndex(next)
      if (next === playback.length - 1) setIsPlaying(false)
    }, 700)
    return () => window.clearTimeout(timer)
  }, [isPlaying, playback.length, playbackIndex])

  function showError(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) {
      setSession(null)
      setError('Your session expired. Please sign in again.')
      return
    }
    setError(reason instanceof Error ? reason.message : 'Something went wrong')
  }

  useEffect(() => {
    if (view !== 'trips' || !session || !selectedUser || !selectedTrip) return
    const controller = new AbortController()
    api<Segment[]>(`/users/${encodeURIComponent(selectedUser)}/speed-profile?tripId=${selectedTrip.trip_id}`, {
      signal: controller.signal,
    }).then(result => {
      if (!controller.signal.aborted) setProfile({ trip: selectedTrip, segments: result })
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      setProfile({ trip: selectedTrip, segments: null })
      if (reason instanceof ApiError && reason.status === 401) showError(reason)
    })
    return () => controller.abort()
  }, [view, session, selectedUser, selectedTrip])

  useEffect(() => {
    if (view !== 'trips' || !comparison || !session || !selectedUser || !selectedTrip || route !== undefined) return
    const controller = new AbortController()
    api<TripRoute>(`/users/${encodeURIComponent(selectedUser)}/trips/${selectedTrip.trip_id}/route`, {
      signal: controller.signal,
    }).then(result => {
      if (!controller.signal.aborted) setRouting({ trip: selectedTrip, result })
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      setRouting({ trip: selectedTrip, result: null })
      if (reason instanceof ApiError && reason.status === 401) showError(reason)
    })
    return () => controller.abort()
  }, [view, comparison, session, selectedUser, selectedTrip, route])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      const signedIn = await api<Session>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      })
      setSession(signedIn)
      setPassword('')
    } catch (reason) {
      showError(reason)
    } finally {
      setLoading(false)
    }
  }

  async function signOut() {
    try {
      await api<void>('/auth/logout', { method: 'POST' })
    } catch (reason) {
      showError(reason)
    } finally {
      setSession(null)
      setUsers([])
      setLatest([])
      setArea(undefined)
      setRange(emptyRange)
      selectPerson('')
      setDwells([])
      setSearchedDwells(false)
    }
  }

  function clearTrips() {
    setAllTrips(null)
    setAreaTrips(null)
    setPlaybackTrip(null)
    setProfile(null)
    setRouting(null)
    setSelectedTrip(null)
    setPlayback([])
    setPlaybackIndex(0)
    setIsPlaying(false)
  }

  function changeRange(next: typeof emptyRange) {
    setRange(next)
    setError('')
    clearTrips()
  }

  function filterArea(bounds?: TripBounds) {
    setArea(bounds)
    setError('')
    setAreaTrips(null)
    setSelectedTrip(null)
    setProfile(null)
    if (selectedUser) void loadTrips(selectedUser, range, bounds)
  }

  async function loadTrips(userId: string, dates = range, bounds?: TripBounds) {
    const query = tripQuery(dates, bounds)
    if (!userId || query.error) return
    setLoading(true)
    setError('')
    try {
      const result = await api<Trip[]>(
        `/users/${encodeURIComponent(userId)}/trips${query.suffix}`,
      )
      if (bounds) setAreaTrips(result)
      else setAllTrips(result)
      setFitKey((current) => current + 1)
    } catch (reason) {
      showError(reason)
    } finally {
      setLoading(false)
    }
  }

  async function loadPlayback(trip: Trip) {
    if (!selectedUser) return
    setPlaybackTrip(trip)
    setFitKey(current => current + 1)
    setPlayback([])
    setPlaybackIndex(0)
    setLoading(true)
    setError('')
    setIsPlaying(false)
    try {
      const query = new URLSearchParams({
        tripId: trip.trip_id,
        start: trip.start_time,
        end: trip.end_time,
        step: String(Math.max(1, Math.min(60, Math.ceil(
          (Date.parse(trip.end_time) - Date.parse(trip.start_time)) / 1000 / 300,
        )))),
      })
      const result = await api<PlaybackPoint[]>(
        `/users/${encodeURIComponent(selectedUser)}/playback?${query}`,
      )
      if (!result.length) setError('No playback positions available for this trip.')
      setPlayback(result)
    } catch (reason) {
      showError(reason)
    } finally {
      setLoading(false)
    }
  }

  async function loadDwells() {
    if (!selectedUser) return
    setLoading(true)
    setError('')
    setSearchedDwells(false)
    try {
      const result = await api<DwellPoint[]>(
        `/users/${encodeURIComponent(selectedUser)}/dwell-points?eps=${dwellRadius}`,
      )
      setDwells(result)
      setSearchedDwells(true)
      setFitKey((current) => current + 1)
    } catch (reason) {
      showError(reason)
    } finally {
      setLoading(false)
    }
  }

  const tripDays = useMemo(() => {
    const days = new Map<string, Trip[]>()
    for (const trip of trips ?? []) {
      const group = days.get(trip.trip_day)
      if (group) group.push(trip)
      else days.set(trip.trip_day, [trip])
    }
    return Array.from(days)
  }, [trips])
  const currentPlayback = playback[playbackIndex]
  const playbackLabel = currentPlayback && tripDate.format(new Date(currentPlayback.timestamp)) +
    ' ' + playbackClock.format(new Date(currentPlayback.timestamp))
  const mapData = useMemo<MapData>(() => {
    if (view === 'latest') {
      const filtered = latest.filter(
        (position) =>
          !selectedUser || position.user_id === selectedUser,
      )
      return {
        type: 'FeatureCollection',
        features: filtered.map((position) =>
          feature(
            {
              type: 'Point',
              coordinates: [position.longitude, position.latitude],
            },
            { kind: 'position', user: position.user_id, time: position.recorded_at },
          ),
        ),
      }
    }
    if (view === 'trips' && selectedTrip) {
      if (displayedRoute) return { type: 'FeatureCollection', features: routeFeatures(displayedRoute) }
      if (!segments?.length) {
        return { type: 'FeatureCollection', features: [feature(selectedTrip.geojson, { color: '#94a3b8' })] }
      }
      const features = segments.map(segment => {
        const [start, end] = segment.geojson.coordinates
        // A zero-length line has no clickable area.
        const geometry: Geometry = start[0] === end[0] && start[1] === end[1]
          ? { type: 'Point', coordinates: start }
          : segment.geojson
        return feature(geometry, segmentDetails(segment))
      })
      return { type: 'FeatureCollection', features }
    }
    if (view === 'playback' && playbackTrip) {
      const features = [feature(playbackTrip.geojson, { kind: 'trip' })]
      if (currentPlayback) {
        features.push(feature(currentPlayback.point_geojson, { kind: 'current' }))
      }
      return { type: 'FeatureCollection', features }
    }
    if (view === 'dwell') {
      return {
        type: 'FeatureCollection',
        features: dwells.map((dwell) =>
          feature(dwell.geojson, {
            kind: 'dwell',
            duration: dwell.duration_minutes,
            arrived: dwell.arrived_at,
          }),
        ),
      }
    }
    return emptyMapData
  }, [currentPlayback, dwells, latest, playbackTrip, segments, selectedTrip, selectedUser, displayedRoute, view])

  function selectPerson(id: string) {
    if (id !== selectedUser) {
      setError('')
      setSelectedUser(id)
      clearTrips()
      if (id && view === 'playback') void loadTrips(id)
      setDwells([])
      setSearchedDwells(false)
    }
    setFitKey(key => key + 1)
  }

  if (checkingSession) return <main className="login-shell">Loading TraceMob…</main>

  if (!session) {
    return (
      <main className="login-shell">
        <form className="card login-card" onSubmit={signIn}>
          <BrandIcon />
          <h1>Sign in to TraceMob</h1>
          <p>Access your maps and location history.</p>
          <label className={labelClass}>
            Username
            <input
              className={fieldClass}
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
            />
          </label>
          <label className={labelClass}>
            Password
            <input
              className={fieldClass}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          {error && <p className="m-0 rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-800" role="alert">{error}</p>}
          <button className={primaryButtonClass} disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </main>
    )
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <a href="/" className="brand"><BrandIcon /><span>TraceMob<small>Location explorer</small></span></a>
        <nav aria-label="Map views">
          {(Object.keys(views) as View[]).map(id => {
            const { title, icon: Icon } = views[id]
            return (
              <button key={id} aria-current={view === id ? 'page' : undefined}
                onClick={() => {
                  if (id === 'playback' && selectedUser && !allTrips && !loading) void loadTrips(selectedUser)
                  setView(id)
                  setError('')
                  setIsPlaying(false)
                  setFitKey(key => key + 1)
                }}>
                <Icon size={19} />{title}
              </button>
            )
          })}
        </nav>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <span>Location explorer</span><ChevronRight size={14} /><strong>{views[view].title}</strong>
          <span className="account">{session.username}</span>
          <button className={secondaryButtonClass} onClick={() => void signOut()}><LogOut size={15} />Sign out</button>
        </header>
        <main className="content">
          <div className="page-heading">
            <div><h1>{views[view].title}</h1><p>{views[view].description}</p></div>
            <button className={secondaryButtonClass} onClick={() => setFitKey(key => key + 1)} disabled={view !== 'analysis' && view !== 'heat' && !mapData.features.length}>
              <LocateFixed size={16} />Fit map
            </button>
          </div>
          {view === 'analysis' ? (
            <TrajectoryAnalysis users={users} fitKey={fitKey} error={error} onError={showError} />
          ) : view === 'heat' ? (
            <Heatmap users={users} person={selectedUser} selectPerson={selectPerson}
              fitKey={fitKey} error={error} onError={showError} />
          ) : (
          <div className="explorer">
            <section className="card controls" aria-label="Map controls">
              <h2>{view === 'latest' ? 'People' : view === 'playback' ? 'Daily trips' : 'Search options'}</h2>
                <label className={labelClass}>
                  {view === 'latest' ? 'Show location for' : 'Person'}
                  <select
                    className={fieldClass}
                    disabled={loading}
                    value={selectedUser}
                    onChange={(event) => selectPerson(event.target.value)}
                  >
                    {view === 'latest' && <option value="">Everyone</option>}
                    {view !== 'latest' && <option value="">Select a person</option>}
                    {users.map((user) => (
                      <option key={user.user_id} value={user.user_id}>{trackerName(user.user_id)}</option>
                    ))}
                  </select>
                </label>

              {view === 'latest' && (
                <div className="grid gap-2">
                  {latest.map(position => (
                    <button key={position.user_id} className="result person" disabled={loading}
                      aria-pressed={selectedUser === position.user_id}
                      onClick={() => selectPerson(selectedUser === position.user_id ? '' : position.user_id)}>
                      <span className="pin"><MapPin size={17} /></span>
                      <span><strong>{trackerName(position.user_id)}</strong>
                        <time dateTime={position.recorded_at}>{displayDateTime(position.recorded_at)}</time>
                      </span>
                      <span>±{Math.round(position.accuracy)} m</span>
                    </button>
                  ))}
                  {!latest.length && !error && <p>No positions to display.</p>}
                </div>
              )}

              {(view === 'trips' || view === 'playback') && (
                <>
                  {activeArea && <div className="flex items-center justify-between gap-2">
                    <p>Trips crossing the shaded area</p>
                    <button className={secondaryButtonClass} disabled={loading} onClick={() => filterArea()}>Clear area</button>
                  </div>}
                  <TripDates range={range} disabled={loading} onChange={changeRange} />
                  {dateError && <p role="alert">{dateError}</p>}
                  <div className="flex gap-2">
                    <button className="button primary flex-1" disabled={loading || !selectedUser || !!dateError}
                      onClick={() => void loadTrips(selectedUser, range, activeArea)}>
                      {loading && view === 'trips' ? 'Loading trips…' : 'Load trips'}
                    </button>
                    <button className={secondaryButtonClass} disabled={loading || !(range.from || range.to || activeArea)}
                      onClick={() => {
                        if (view === 'trips') setArea(undefined)
                        changeRange(emptyRange)
                        void loadTrips(selectedUser, emptyRange)
                      }}>Reset</button>
                  </div>
                  {view === 'trips' && selectedTrip && (
                    <div className="grid gap-2">
                      <div className="flex gap-1" role="group" aria-label="Trip display">
                        {['Route + GPS', 'Movement'].map((label, i) => (
                          <button key={label} className={comparison === (i === 0) ? primaryButtonClass : secondaryButtonClass}
                            aria-pressed={comparison === (i === 0)}
                            onClick={() => { setComparison(i === 0); setFitKey(key => key + 1) }}>{label}</button>
                        ))}
                      </div>
                      {comparison && <RouteStatus result={route} />}
                    </div>
                  )}
                  {view === 'playback' && loading && <p role="status">{trips ? 'Loading playback…' : 'Loading trips…'}</p>}
                  {trips?.length === 0 && <p>{activeArea ? 'No trips matched this area and date range.' : range.from || range.to ? 'No trips departed in this range.' : 'No trips available for this person.'}</p>}
                  <div className="flex flex-col gap-2">
                    {tripDays.map(([day, daily]) => (
                      <section key={day} className="grid gap-2">
                        <h3 className="mt-2 text-sm font-bold">{tripDate.format(new Date(day))} · {daily.length} {daily.length === 1 ? 'trip' : 'trips'}</h3>
                        {daily.map((trip, i) => (
                          <button
                            className={resultCardClass}
                            disabled={loading}
                            aria-pressed={(view === 'playback' ? playbackTrip : selectedTrip)?.trip_id === trip.trip_id}
                            key={trip.trip_id}
                            onClick={() => {
                              if (view === 'playback') {
                                void loadPlayback(trip)
                              } else {
                                setSelectedTrip(trip)
                                setFitKey(current => current + 1)
                              }
                            }}
                          >
                            <strong className="flex items-center justify-between">
                              Trip {daily.length - i} · {tripHours(trip)}
                              {view === 'playback' && <CirclePlay size={18} />}
                            </strong>
                            <span className="text-[var(--muted)]">{trip.distance_km} km · {trip.duration_seconds < 60 ? `${trip.duration_seconds} s` : `${Math.round(trip.duration_seconds / 60)} min`} · {trip.ping_count} points</span>
                            {view === 'trips' && selectedTrip === trip && (
                              segments === undefined ? <span>Loading movement estimates…</span>
                                : segments === null ? <span>Movement estimates unavailable. Showing the trip route.</span>
                                : !segments.length ? <span>No movement estimates. Showing the trip route.</span>
                                : <MovementSummary segments={segments} />
                            )}
                          </button>
                        ))}
                      </section>
                    ))}
                  </div>
                </>
              )}

              {view === 'dwell' && (
                <div className="flex flex-col gap-3">
                  <p className="text-xs leading-relaxed text-[var(--muted)]">Find possible stops lasting at least 5 minutes, with 3 or more readings and no gap over 10 minutes.</p>
                  <label className={labelClass}>
                    Stop radius
                    <select className={fieldClass} disabled={loading} value={dwellRadius}
                      onChange={event => {
                        setDwellRadius(event.target.value)
                        setDwells([])
                        setSearchedDwells(false)
                      }}>
                      {['30', '50', '100'].map(radius => <option key={radius} value={radius}>{radius} m</option>)}
                    </select>
                  </label>
                  <button className={primaryButtonClass} disabled={loading || !selectedUser} onClick={() => void loadDwells()}>
                    {loading ? 'Finding stops…' : 'Find dwell points'}
                  </button>
                  <div className="flex flex-col gap-2">
                    {dwells.map((dwell) => (
                      <div className={resultCardClass} key={dwell.cluster_id}>
                        <strong>{dwell.duration_minutes} min stop · {dwell.point_count} readings</strong>
                        <span className="text-[var(--muted)]">{displayDateTime(dwell.arrived_at, true)}</span>
                      </div>
                    ))}
                    {searchedDwells && dwells.length === 0 && <p className="text-xs leading-relaxed text-[var(--muted)]">No stops matched this radius and time requirement.</p>}
                  </div>
                </div>
              )}

              {error && <p className="m-0 rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-800" role="alert">{error}</p>}
            </section>
            <div className="map-panel">
              <section className="card map" aria-label="Location map">
                <Suspense fallback={<div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--muted)]">Loading map…</div>}>
                  <MapView
                    area={activeArea}
                    onArea={view === 'trips' ? filterArea : undefined}
                    areaDisabled={loading || !!dateError}
                    data={mapData}
                    fitKey={displayedRoute ? `route-${fitKey}` : fitKey}
                    fitGeometry={displayedRoute ? undefined : view === 'playback' ? playbackTrip?.geojson : view === 'trips' ? selectedTrip?.geojson : undefined} />
                </Suspense>
                {displayedRoute ? <RouteLegend result={displayedRoute} /> : view === 'trips' && !!segments?.length && <MovementLegend />}
              </section>
              {view === 'playback' && currentPlayback && (
                <section className="card timeline" aria-label="Trip playback">
                  <button className={primaryButtonClass} disabled={playback.length < 2} onClick={() => {
                    if (playbackIndex === playback.length - 1) setPlaybackIndex(0)
                    setIsPlaying(!isPlaying)
                  }}>
                    {isPlaying ? 'Pause' : playbackIndex === playback.length - 1 ? 'Replay' : 'Play'}
                  </button>
                  <input type="range" min="0" max={playback.length - 1} value={playbackIndex}
                    aria-label="Playback position" aria-valuetext={playbackLabel}
                    onChange={event => {
                      setIsPlaying(false)
                      setPlaybackIndex(Number(event.target.value))
                    }} />
                  <span>{playbackLabel}</span>
                  <span>{currentPlayback.current_speed_kmh ?? '—'} km/h</span>
                </section>
              )}
            </div>
          </div>
          )}
        </main>
      </div>
    </div>
  )
}

export default App
