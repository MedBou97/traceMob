import type { SpeedSegment } from "./schema.js";

// Valhalla returns latitude-first deltas at six decimal places. GeoJSON is longitude-first.
function decode(shape: string): number[][] {
  let i = 0, lat = 0, lon = 0;
  function delta() {
    let n = 0;
    for (let shift = 0; shift <= 30 && i < shape.length; shift += 5) {
      const byte = shape.charCodeAt(i++) - 63;
      if (byte < 0 || byte > 63) break;
      n |= (byte & 31) << shift;
      if (byte < 32) return (n >>> 1) ^ -(n & 1);
    }
    throw new Error("Invalid polyline");
  }
  const points = [];
  while (i < shape.length) {
    lat += delta();
    lon += delta();
    points.push([lon / 1e6, lat / 1e6]);
  }
  return points;
}

const cache = new Map<string, number[][][]>();
let nextRequest = 0;

async function match(points: number[][], signal: AbortSignal) {
  const body = JSON.stringify({
    costing: "pedestrian", shape_match: "map_snap", shape_format: "polyline6",
    directions_type: "none", units: "kilometers",
    shape: points.map(([lon, lat]) => ({ lon, lat, type: "break" }))
  });
  const cached = cache.get(body);
  if (cached) return cached;

  // Space requests across all users of the shared demo service.
  const now = Date.now();
  const start = Math.max(now, nextRequest);
  if (start - now > 6000) return;
  nextRequest = start + 1100;
  if (start > now) await new Promise(resolve => setTimeout(resolve, start - now));
  signal.throwIfAborted();
  const response = await fetch("https://valhalla1.openstreetmap.de/trace_route", {
    method: "POST", body, signal,
    headers: { "Content-Type": "application/json", "X-Client-Id": "TraceMob-graduation" }
  });
  if (!response.ok) throw new Error("Valhalla unavailable");
  const legs = (await response.json()).trip?.legs;
  if (!Array.isArray(legs) || legs.length !== points.length - 1) return;
  const lines = legs.map(leg => decode(leg.shape));
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  cache.set(body, lines);
  return lines;
}

// Local metre approximation for checking the returned path against the GPS fixes.
function meters([x, y]: number[], [u, v]: number[]) {
  return 111320 * Math.hypot((x - u) * Math.cos(y * Math.PI / 180), y - v);
}

export async function matchWalking(segments: SpeedSegment[]) {
  const result = segments.slice();
  const signal = AbortSignal.timeout(8000);
  const runs: number[][] = [];
  for (const [i, segment] of segments.entries()) {
    if (segment.transport_mode !== "walking" || segment.geojson.type !== "LineString") continue;
    const last = runs.at(-1);
    if (last && last.length < 49 && last.at(-1) === i - 1 &&
        segments[i-1].trip_id === segment.trip_id) last.push(i);
    else runs.push([i]);
  }

  // Prioritize longer walks if the demo service cannot handle every run in time.
  for (const run of runs.sort((a, b) => b.length - a.length)) {
    const points: number[][] = [];
    for (const i of run) {
      const line = segments[i].geojson;
      if (line.type !== "LineString") continue;
      if (!points.length) points.push(line.coordinates[0]);
      points.push(line.coordinates[1]);
    }
    try {
      const lines = await match(points, signal);
      if (!lines) continue;
      for (const [j, i] of run.entries()) {
        const line = lines[j];
        if (line.length < 2 || meters(line[0], points[j]) > 50 ||
            meters(line.at(-1)!, points[j+1]) > 50) continue;
        const length = line.slice(1).reduce((sum, point, k) => sum + meters(line[k], point), 0);
        if (!(length > 0 && length <= segments[i].distance_meters * 3 + 50)) continue;
        result[i] = { ...segments[i], matched_path: { type: "LineString", coordinates: line } };
      }
    } catch {
      // Keep the recorded geometry on timeout, malformed data or demo server errors.
      break;
    }
  }
  return result;
}
