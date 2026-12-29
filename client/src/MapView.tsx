import type { TripBounds } from './tripQuery'
import { Scan } from 'lucide-react'
import { trackerName } from './trackerNames'
import { useEffect, useRef, useState } from 'react'
import {
  LngLatBounds,
  Marker,
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  type GeoJSONSource,
  type StyleSpecification,
  setWorkerUrl,
} from 'maplibre-gl'
import mapLibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { FeatureCollection, Geometry } from 'geojson'

type MapFeature = FeatureCollection<Geometry, Record<string, string | number | null>>

type MapViewProps = {
  area?: TripBounds
  onArea?: (bounds: TripBounds) => void
  areaDisabled?: boolean
  onDraw?: (bounds: TripBounds) => void
  data: MapFeature
  fitKey: number | string
  fitGeometry?: Geometry
}

const emptyData: MapFeature = {
  type: 'FeatureCollection',
  features: [],
}

const mapStyle: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: 'openstreetmap',
      type: 'raster',
      source: 'osm',
    },
  ],
}

function extendCoordinates(
  bounds: LngLatBounds,
  coordinates: unknown,
) {
  if (!Array.isArray(coordinates)) return
  if (typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
    bounds.extend([coordinates[0], coordinates[1]])
    return
  }
  coordinates.forEach((value) => extendCoordinates(bounds, value))
}

function fitData(map: MapLibreMap, data: MapFeature, fitGeometry?: Geometry) {
  const bounds = new LngLatBounds()
  for (const item of fitGeometry ? [{ geometry: fitGeometry }] : data.features) {
    const geometry = item.geometry
    if (geometry.type === 'GeometryCollection') {
      geometry.geometries.forEach((child) =>
        extendCoordinates(bounds, 'coordinates' in child ? child.coordinates : []),
      )
    } else {
      extendCoordinates(bounds, geometry.coordinates)
    }
  }
  if (!bounds.isEmpty()) {
    map.fitBounds(bounds, { padding: 72, maxZoom: 14, duration: 500 })
  }
}

function areaData(area?: TripBounds): MapFeature {
  if (!area) return emptyData
  const [w, s, e, n] = area
  return { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: {},
    geometry: { type: 'Polygon', coordinates: [[[w,s], [e,s], [e,n], [w,n], [w,s]]] },
  }] }
}

export function MapView({ data, fitKey, fitGeometry, area, onArea, areaDisabled, onDraw }: MapViewProps) {
  const [drawing, setDrawing] = useState(false)
  const origin = useRef<[number, number] | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<Popup | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const drawable = useRef(!!onDraw)
  const areaRef = useRef(area)
  const latestDataRef = useRef(data)
  const fitGeometryRef = useRef(fitGeometry)

  useEffect(() => {
    if (!containerRef.current) return

    setWorkerUrl(mapLibreWorkerUrl)
    const map = new MapLibreMap({
      container: containerRef.current,
      style: mapStyle,
      center: [28.9784, 41.0082],
      zoom: 11,
      ...(drawable.current ? { dragRotate: false, pitchWithRotate: false, maxPitch: 0, renderWorldCopies: false } : {}),
    })
    if (drawable.current) {
      map.touchZoomRotate.disableRotation()
      map.keyboard.disableRotation()
    }
    mapRef.current = map
    map.addControl(new NavigationControl(), 'top-right')
    map.on('load', () => {
      map.addSource('trip-area', { type: 'geojson', data: areaData(areaRef.current) })
      map.addLayer({
        id: 'area-fill', type: 'fill', source: 'trip-area',
        paint: { 'fill-color': '#0f766e', 'fill-opacity': 0.1 },
      })
      map.addLayer({
        id: 'area-border', type: 'line', source: 'trip-area',
        paint: { 'line-color': '#0f766e', 'line-width': 2, 'line-dasharray': [4, 2] },
      })
      map.addSource('trace-data', {
        type: 'geojson',
        data: latestDataRef.current,
      })
      map.addLayer({
        id: 'trace-gaps',
        type: 'line',
        source: 'trace-data',
        filter: ['in', 'kind', 'unmatched', 'unmatched_vehicle'],
        paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 2] },
      })
      map.addLayer({
        id: 'trace-lines',
        type: 'line',
        source: 'trace-data',
        filter: ['all', ['==', '$type', 'LineString'], ['!in', 'kind', 'unmatched', 'unmatched_vehicle']],
        paint: {
          'line-color': ['coalesce', ['get', 'color'], '#126854'],
          'line-width': 4,
          'line-opacity': 0.95,
        },
      })
      map.addLayer({
        id: 'trace-points',
        type: 'circle',
        source: 'trace-data',
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'kind'], 'heat']],
        paint: {
          'circle-radius': 7,
          'circle-color': [
            'match',
            ['get', 'kind'],
            ['segment', 'start', 'end', 'analysis'],
            ['get', 'color'],
            'current',
            '#c55437',
            'dwell',
            '#2563eb',
            '#126854',
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      })
      map.on('click', (event) => {
        const { x, y } = event.point
        const hits = map.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]], {
          layers: ['trace-points', 'trace-lines', 'trace-gaps'],
        })
        const properties = hits[0]?.properties
        if (!properties || (!properties.details && hits[0].layer.id === 'trace-lines')) return
        const name = properties?.user
        const kind = properties?.kind
        const label =
          typeof name === 'string'
            ? trackerName(name)
            : kind === 'current'
              ? 'Playback position'
              : kind === 'dwell'
                ? `${properties?.duration ?? 'Candidate'} min stop`
                : 'Location'
        const content = document.createElement('div')
        content.style.whiteSpace = 'pre-line'
        content.textContent = properties.details ?? label
        popupRef.current?.remove()
        popupRef.current = new Popup().setLngLat(event.lngLat).setDOMContent(content).addTo(map)
      })
      map.on('mousemove', ['trace-lines', 'trace-gaps'], event => {
        if (event.features?.[0]?.properties.details) map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', ['trace-lines', 'trace-gaps'], () => {
        map.getCanvas().style.cursor = ''
      })
      map.on('mouseenter', 'trace-points', () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'trace-points', () => {
        map.getCanvas().style.cursor = ''
      })
      fitData(map, latestDataRef.current, fitGeometryRef.current)
    })

    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    popupRef.current?.remove()
    fitGeometryRef.current = fitGeometry
    latestDataRef.current = data
    const map = mapRef.current
    if (!map) return
    const source = map.getSource('trace-data') as GeoJSONSource | undefined
    source?.setData(data ?? emptyData)
  }, [data, fitGeometry])

  useEffect(() => {
    areaRef.current = area
    mapRef.current?.getSource<GeoJSONSource>('trip-area')?.setData(areaData(area))
  }, [area])

  // MapLibre circle layers only support solid strokes.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const markers: Marker[] = []
    for (const { properties, geometry } of data.features) {
      if (properties.kind !== 'heat' || geometry.type !== 'Point') continue
      const [lon, lat] = geometry.coordinates
      const element = document.createElement('div')
      element.className = properties.active ? 'visit-area active' : 'visit-area'
      const size = Math.min(140, 60 * Math.sqrt(Number(properties.visits)))
      element.style.width = element.style.height = `${size}px`
      markers.push(new Marker({ element }).setLngLat([lon, lat]).addTo(map))
    }
    return () => markers.forEach(marker => marker.remove())
  }, [data])

  useEffect(() => {
    const map = mapRef.current
    if (map?.getSource('trace-data')) fitData(map, latestDataRef.current, fitGeometryRef.current)
  }, [fitKey])

  function draw(event: React.PointerEvent<HTMLDivElement>, finish: boolean) {
    const map = mapRef.current
    const start = origin.current
    if (!map || !start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top))
    if (finish) origin.current = null
    const source = map.getSource<GeoJSONSource>('trip-area')
    if (Math.abs(x-start[0]) < 5 || Math.abs(y-start[1]) < 5) {
      source?.setData(areaData(area))
      return
    }
    const a = map.unproject(start)
    const b = map.unproject([x,y])
    const bounds: TripBounds = [Math.min(a.lng,b.lng), Math.min(a.lat,b.lat),
      Math.max(a.lng,b.lng), Math.max(a.lat,b.lat)]
    source?.setData(areaData(bounds))
    if (finish) {
      setDrawing(false)
      onDraw?.(bounds)
    }
  }

  function cancelDraw() {
    origin.current = null
    setDrawing(false)
    mapRef.current?.getSource<GeoJSONSource>('trip-area')?.setData(areaData(area))
  }

  function searchView() {
    const bounds = mapRef.current?.getBounds()
    if (!bounds || !onArea) return
    const west = Math.max(-180, bounds.getWest())
    const east = Math.min(180, bounds.getEast())
    if (west < east) onArea([west, bounds.getSouth(), east, bounds.getNorth()])
  }

  return <>
    <div className="h-full w-full" ref={containerRef} aria-label="Location map" />
    {drawing && <div className="absolute inset-0 touch-none cursor-crosshair" aria-label="Draw rectangle"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        origin.current = [event.nativeEvent.offsetX, event.nativeEvent.offsetY]
      }}
      onPointerMove={event => draw(event, false)}
      onPointerUp={event => draw(event, true)}
      onPointerCancel={cancelDraw} />}
    {onDraw && <button className="button secondary absolute top-3 left-3 shadow-md"
      disabled={areaDisabled} onClick={() => drawing ? cancelDraw() : setDrawing(true)}>
      <Scan size={16} />{drawing ? 'Drag a rectangle · Cancel' : area ? 'Redraw region' : 'Draw region'}
    </button>}
    {onArea && <button className="button secondary absolute top-3 left-3 shadow-md"
      disabled={areaDisabled} onClick={searchView} title="Find trips that enter or cross the visible map">
      <Scan size={16} />Search this area
    </button>}
  </>
}
