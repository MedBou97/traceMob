import { trackerName } from './trackerNames'
import { MovementLegend, MovementSummary } from './Movement'
import { segmentDetails, type Segment } from './transport'
import { CalendarDays, ChevronRight, Compass, LocateFixed, MapPin, Route, CirclePlay, Users, MapPinCheck, LogOut } from 'lucide-react'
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

type CoPresence = {
  user_a: string
  pos_a: Geometry
  user_b: string | null
  pos_b: Geometry | null
  distance_meters: number | null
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

type View = 'latest' | 'trips' | 'playback' | 'presence' | 'dwell'
type Properties = Record<string, string | number | null>
type MapFeature = Feature<Geometry, Properties>
type MapData = FeatureCollection<Geometry, Properties>

class ApiError extends Error {
  readonly status: number

  constructor(
    message: string,
    status: number,
  ) {
    super(message)
    this.status = status
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })

  if (response.status === 204) return undefined as T
  const payload = (await response.json().catch(() => null)) as
    | { error?: string }
    | T
    | null
  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? payload.error
        : `Request failed (${response.status})`
    throw new ApiError(message ?? `Request failed (${response.status})`, response.status)
  }
  return payload as T
}

const dateOptions = { day: '2-digit', month: '2-digit', year: '2-digit' } as const
const tripDate = new Intl.DateTimeFormat('en-GB', { ...dateOptions, timeZone: 'Europe/Istanbul' })
const localDate = new Intl.DateTimeFormat('en-GB', dateOptions)

function displayDateTime(value: string, seconds = false) {
  const date = new Date(value)
  const time = date.toLocaleTimeString('en-GB', { timeStyle: seconds ? 'medium' : 'short' })
  return `${localDate.format(date)} ${time}`
}

function localDateTime(date: Date) {
  return displayDateTime(date.toISOString())
}

function parseDateTime(value: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const [, day, month, year, hour, minute] = match
  const iso = `20${year}-${month}-${day}T${hour}:${minute}`
  const date = new Date(iso)
  // Reject dates that JavaScript rolls into the next month, like 31 April.
  return Number.isFinite(date.getTime()) && localDateTime(date) === value ? { date, iso } : null
}

function DateTimeField({ label, value, onChange }: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const parsed = parseDateTime(value)
  return (
    <div className="field">
      <label>
        {label}
        <input className="control mt-2 pr-12" type="text" placeholder="dd/mm/yy hh:mm"
          aria-invalid={!parsed} value={value} maxLength={14}
          onChange={event => onChange(event.target.value)} />
      </label>
      <span className="calendar-picker">
        <CalendarDays size={18} />
        <input type="datetime-local" aria-label={`${label} calendar`}
          min="2000-01-01T00:00" max="2099-12-31T23:59" value={parsed?.iso ?? ''}
          onClick={event => event.currentTarget.showPicker?.()}
          onChange={event => {
            const input = event.currentTarget
            if (input.validity.valid) onChange(input.value ? displayDateTime(input.value) : '')
          }} />
      </span>
      {!parsed && <small>Enter a valid date and time as dd/mm/yy hh:mm.</small>}
    </div>
  )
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
  trips: { title: 'Daily trips', icon: Route, description: 'Explore daily routes, distances and GPS samples.' },
  playback: { title: 'Playback', icon: CirclePlay, description: 'Choose a daily trip to replay or scrub through its route.' },
  presence: { title: 'Co-presence', icon: Users, description: 'Find people who were near each other at a specific time.' },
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
  const [trips, setTrips] = useState<Trip[] | null>(null)
  const [selectedTrip, setSelectedTrip] = useState<Trip | null>(null)
  const [profile, setProfile] = useState<{ trip: Trip, segments: Segment[] | null } | null>(null)
  const segments = profile?.trip === selectedTrip ? profile.segments : undefined
  const [playback, setPlayback] = useState<PlaybackPoint[]>([])
  const [playbackIndex, setPlaybackIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackTrip, setPlaybackTrip] = useState<Trip | null>(null)
  const [presenceTime, setPresenceTime] = useState(() => localDateTime(new Date()))
  const [presenceRadius, setPresenceRadius] = useState('100')
  const [presence, setPresence] = useState<CoPresence[] | null>(null)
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
    // trip_day is Istanbul midnight, which falls on the previous UTC date.
    const date = new Date(selectedTrip.trip_day).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' })
    api<Segment[]>(`/users/${encodeURIComponent(selectedUser)}/speed-profile?date=${date}`, {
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
      selectPerson('')
      setPresence(null)
      setDwells([])
      setSearchedDwells(false)
    }
  }

  async function loadTrips(userId: string) {
    if (!userId) return
    setLoading(true)
    setError('')
    try {
      const result = await api<Trip[]>(
        `/users/${encodeURIComponent(userId)}/trips`,
      )
      setTrips(result)
      setSelectedTrip(result[0] ?? null)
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

  async function loadPresence(latestOverlap = false) {
    let timestamp = parseDateTime(presenceTime)?.date
    const radius = Number(presenceRadius)
    if (!Number.isFinite(radius) || radius <= 0) {
      setError('Choose a valid time and a positive radius.')
      return
    }

    setLoading(true)
    setError('')
    try {
      setPresence(null)
      if (latestOverlap) {
        const overlap = await api<{ timestamp: string | null }>('/co-presence/latest-overlap')
        if (!overlap.timestamp) {
          setError('No two trackers reported within five minutes of each other.')
          return
        }
        timestamp = new Date(overlap.timestamp)
        setPresenceTime(localDateTime(timestamp))
      }
      if (!timestamp) {
        setError('Enter a valid date and time.')
        return
      }
      const query = new URLSearchParams({
        timestamp: timestamp.toISOString(),
        radius: String(radius),
      })
      const result = await api<CoPresence[]>(`/co-presence?${query}`)
      setPresence(result)
      setFitKey((current) => current + 1)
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

  const currentPlayback = playback[playbackIndex]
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
    if (view === 'presence') {
      const positions = new Map<string, Geometry>()
      for (const pair of presence ?? []) {
        positions.set(pair.user_a, pair.pos_a)
        if (pair.pos_b && pair.user_b) positions.set(pair.user_b, pair.pos_b)
      }
      return {
        type: 'FeatureCollection',
        features: Array.from(positions, ([user, point]) => feature(point, { kind: 'position', user })),
      }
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
  }, [currentPlayback, dwells, latest, playbackTrip, presence, segments, selectedTrip, selectedUser, view])

  const pairCount = presence?.filter(pair => pair.user_b).length ?? 0

  function selectPerson(id: string) {
    if (id !== selectedUser) {
      setSelectedUser(id)
      setTrips(null)
      setPlaybackTrip(null)
      if (id && view === 'playback') void loadTrips(id)
      setProfile(null)
      setSelectedTrip(null)
      setPlayback([])
      setPlaybackIndex(0)
      setIsPlaying(false)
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
                  if (id === 'playback' && selectedUser && !trips && !loading) void loadTrips(selectedUser)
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
            <button className={secondaryButtonClass} onClick={() => setFitKey(key => key + 1)} disabled={!mapData.features.length}>
              <LocateFixed size={16} />Fit map
            </button>
          </div>
          <div className="explorer">
            <section className="card controls" aria-label="Map controls">
              <h2>{view === 'latest' ? 'People' : view === 'playback' ? 'Daily trips' : 'Search options'}</h2>
              {view !== 'presence' && (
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
              )}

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
                  {view === 'trips' || (selectedUser && !trips && !loading) ? (
                    <button className={primaryButtonClass} disabled={loading || !selectedUser} onClick={() => void loadTrips(selectedUser)}>
                      {loading ? 'Loading trips…' : 'Load trips'}
                    </button>
                  ) : !selectedUser ? <p>Select a person to see their trips.</p> : null}
                  {view === 'playback' && loading && <p role="status">{trips ? 'Loading playback…' : 'Loading trips…'}</p>}
                  {trips?.length === 0 && <p>No daily trips available for this person.</p>}
                  <div className="flex flex-col gap-2">
                    {trips?.map(trip => (
                      <button
                        className={resultCardClass}
                        disabled={loading}
                        aria-pressed={(view === 'playback' ? playbackTrip : selectedTrip)?.start_time === trip.start_time}
                        key={trip.start_time}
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
                          {tripDate.format(new Date(trip.trip_day))}
                          {view === 'playback' && <CirclePlay size={18} />}
                        </strong>
                        <span className="text-[var(--muted)]">{trip.distance_km} km · {trip.ping_count} points</span>
                        {view === 'trips' && selectedTrip === trip && (
                          segments === undefined ? <span>Loading movement estimates…</span>
                            : segments === null ? <span>Movement estimates unavailable. Showing the daily route.</span>
                            : !segments.length ? <span>No readings within 10 minutes of each other. Showing the daily route.</span>
                            : <MovementSummary segments={segments} />
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {view === 'presence' && (
                <div className="flex flex-col gap-3">
                  <fieldset disabled={loading} className="grid gap-3">
                    <DateTimeField label="At time" value={presenceTime} onChange={value => {
                      setPresenceTime(value)
                      setPresence(null)
                      setError('')
                    }} />
                    <label className={labelClass}>Nearby radius (meters)
                      <input className={fieldClass} type="number" min="1" value={presenceRadius}
                        onChange={event => {
                          setPresenceRadius(event.target.value)
                          setPresence(null)
                          setError('')
                        }} />
                    </label>
                  </fieldset>
                  <p>Positions are estimated from readings within 5 minutes before or after the selected time.</p>
                  <button className={primaryButtonClass} disabled={loading} onClick={() => void loadPresence()}>
                    {loading ? 'Checking…' : 'Check co-presence'}
                  </button>
                  <button className={secondaryButtonClass} disabled={loading} onClick={() => void loadPresence(true)}>
                    Check latest overlap
                  </button>
                  <p>Latest overlap checks when two trackers last reported within 5 minutes of each other.</p>
                  {presence && (
                    <p role="status">
                      {presence.length === 0 ? 'No readings near this time. Try the latest overlap.'
                        : mapData.features.length === 1 ? 'Only one tracker reported near this time.'
                        : `${mapData.features.length} trackers · ${pairCount} nearby ${pairCount === 1 ? "pair" : "pairs"} within ${presenceRadius} m`}
                    </p>
                  )}
                  <div className="flex flex-col gap-2">
                    {presence?.map((pair) => (
                      <div className={resultCardClass} key={JSON.stringify([pair.user_a, pair.user_b])}>
                        <strong>{trackerName(pair.user_a)}{pair.user_b ? ` · ${trackerName(pair.user_b)}` : mapData.features.length > 1 ? ' · no nearby match' : ''}</strong>
                        {pair.distance_meters !== null && <span className="text-[var(--muted)]">{pair.distance_meters} m apart</span>}
                      </div>
                    ))}
                  </div>
                </div>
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
                  <MapView data={mapData} fitKey={fitKey} fitGeometry={view === 'playback' ? playbackTrip?.geojson : view === 'trips' ? selectedTrip?.geojson : undefined} />
                </Suspense>
                {view === 'trips' && !!segments?.length && <MovementLegend />}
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
                    aria-label="Playback position" aria-valuetext={displayDateTime(currentPlayback.timestamp, true)}
                    onChange={event => {
                      setIsPlaying(false)
                      setPlaybackIndex(Number(event.target.value))
                    }} />
                  <span>{displayDateTime(currentPlayback.timestamp, true)}</span>
                  <span>{currentPlayback.current_speed_kmh ?? '—'} km/h</span>
                </section>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

export default App
