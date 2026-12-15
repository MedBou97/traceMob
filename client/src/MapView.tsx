import { trackerName } from './trackerNames'
import { useEffect, useRef } from 'react'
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

export function MapView({ data, fitKey, fitGeometry }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<Popup | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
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
    })
    mapRef.current = map
    map.addControl(new NavigationControl(), 'top-right')
    map.on('load', () => {
      map.addSource('trace-data', {
        type: 'geojson',
        data: latestDataRef.current,
      })
      map.addLayer({
        id: 'trace-lines',
        type: 'line',
        source: 'trace-data',
        filter: ['==', ['geometry-type'], 'LineString'],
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
            'segment',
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
          layers: ['trace-points', 'trace-lines'],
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
      map.on('mousemove', 'trace-lines', event => {
        if (event.features?.[0]?.properties.details) map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'trace-lines', () => {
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

  return <div className="h-full w-full" ref={containerRef} aria-label="Location map" />
}
