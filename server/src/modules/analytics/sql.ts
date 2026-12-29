// Distances and interpolation use projected metres. Return WGS84 GeoJSON to MapLibre.
export const listUsersSql = `
SELECT
  user_id,
  COUNT(*)::int AS total_points,
  MIN(recorded_at) AS first_seen,
  MAX(recorded_at) AS last_seen
FROM raw_locations
GROUP BY user_id
ORDER BY last_seen DESC;
`;

export const latestPositionsSql = `
SELECT DISTINCT ON (user_id)
  user_id,
  latitude,
  longitude,
  recorded_at,
  accuracy
FROM raw_locations
ORDER BY user_id, recorded_at DESC, accuracy ASC, id ASC;
`;

/** One row per journey, grouped by its Istanbul departure day. */
export const listUserTripsSql = `
SELECT
  trip_id,
  trip_day,
  extract(epoch FROM end_time - start_time)::float AS duration_seconds,
  start_time,
  end_time,
  ping_count::int AS ping_count,
  ROUND((length(v.trajectory_metric) / 1000)::numeric, 2)::float AS distance_km,
  ROUND((twavg(speed(v.trajectory_metric)) * 3.6)::numeric, 1)::float AS avg_speed_kmh,
  ROUND((maxValue(speed(v.trajectory_metric)) * 3.6)::numeric, 1)::float AS max_speed_kmh,
  ST_AsGeoJSON(ST_Transform(trajectory(v.trajectory_metric), 4326))::json AS geojson
FROM v_user_trips AS v
WHERE user_id = $1
  AND ($2::date IS NULL OR (v.trip_day AT TIME ZONE 'Europe/Istanbul')::date >= $2::date)
  AND ($3::date IS NULL OR (v.trip_day AT TIME ZONE 'Europe/Istanbul')::date <= $3::date)
  -- Test the complete displayed line, including crossings between GPS samples.
  AND ($4::float8[] IS NULL OR ST_Intersects(
    ST_Transform(trajectory(v.trajectory_metric), 4326),
    ST_MakeEnvelope(($4::float8[])[1], ($4::float8[])[2], ($4::float8[])[3], ($4::float8[])[4], 4326)
  ))
ORDER BY start_time DESC;
`;

// Adjacent samples always belong to the same trip, including in day-wide responses.
export const speedProfileSql = `
WITH valid_segments AS (
  SELECT trip_id, sample_points[i-1] AS prev_geom, sample_points[i] AS geom,
    sample_times[i-1] AS prev_time, sample_times[i] AS recorded_at
  FROM v_user_trips
  CROSS JOIN LATERAL generate_series(2, cardinality(sample_times)) AS i
  WHERE user_id = $1
    AND ($3::text IS NULL OR trip_id = $3)
    AND (($3 IS NOT NULL AND $2::date IS NULL) OR trip_day = (
      COALESCE($2::date, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date)
      ::timestamp AT TIME ZONE 'Europe/Istanbul'
    ))
),
temporal_segments AS (
  SELECT
    trip_id,
    prev_geom,
    geom,
    prev_time AS segment_start,
    recorded_at AS segment_end,
    tgeompointSeq(ARRAY[
      tgeompoint(prev_geom, prev_time),
      tgeompoint(geom, recorded_at)
    ]) AS segment_trajectory
  FROM valid_segments
),
calculated AS (
  SELECT
    trip_id,
    segment_start,
    segment_end,
    ST_MakeLine(prev_geom, geom) AS segment_geom,
    length(segment_trajectory)::float AS distance_meters,
    ROUND((minValue(speed(segment_trajectory)) * 3.6)::numeric, 2)::float AS speed_kmh
  FROM temporal_segments
)
SELECT
  trip_id,
  speed_kmh,
  distance_meters,
  segment_start,
  segment_end,
  CASE
    WHEN speed_kmh < 1.0 THEN 'stationary'
    WHEN speed_kmh < 6.0 THEN 'walking'
    ELSE 'vehicular'
  END AS transport_mode,
  ST_AsGeoJSON(ST_Transform(segment_geom, 4326))::json AS geojson
FROM calculated
ORDER BY segment_start;
`;

// A change of tracker in time order identifies the closest preceding
// reading from another tracker. Return a minute the dashboard can display.
export const latestOverlapSql = `
WITH readings AS (
  SELECT user_id, recorded_at,
    lag(user_id) OVER w AS previous_user,
    lag(recorded_at) OVER w AS previous_time
  FROM raw_locations
  WINDOW w AS (ORDER BY recorded_at, user_id)
)
SELECT date_trunc('minute', max(recorded_at)) AS timestamp
FROM readings
WHERE user_id <> previous_user
  AND recorded_at - previous_time <= interval '5 minutes';
`;

// Estimate positions only from nearby samples. This also covers single
// readings and times just outside the daily trajectory boundaries.
export const coPresenceSql = `
WITH samples AS (
  SELECT DISTINCT ON (user_id, recorded_at >= $1::timestamptz)
    user_id, geom_metric AS geom, recorded_at
  FROM raw_locations
  WHERE recorded_at BETWEEN $1::timestamptz - interval '5 minutes'
                        AND $1::timestamptz + interval '5 minutes'
  ORDER BY user_id, recorded_at >= $1::timestamptz,
           abs(extract(epoch FROM recorded_at - $1::timestamptz)), accuracy, id
),
ordered AS (
  SELECT user_id, geom, recorded_at,
    lead(geom) OVER w AS next_geom,
    lead(recorded_at) OVER w AS next_time
  FROM samples
  WINDOW w AS (PARTITION BY user_id ORDER BY recorded_at)
),
positions AS (
  SELECT DISTINCT ON (user_id) user_id,
    CASE WHEN next_time IS NULL THEN geom
      WHEN next_time = $1::timestamptz THEN next_geom
      ELSE ST_LineInterpolatePoint(ST_MakeLine(geom, next_geom),
        (extract(epoch FROM $1::timestamptz - recorded_at) /
         extract(epoch FROM next_time - recorded_at))::float)
    END AS geom
  FROM ordered
  ORDER BY user_id, recorded_at
),
pairs AS (
  SELECT a.user_id AS user_a, b.user_id AS user_b,
    a.geom AS pos_a, b.geom AS pos_b,
    round(ST_Distance(a.geom, b.geom)::numeric, 1)::float AS distance_meters
  FROM positions a JOIN positions b ON a.user_id < b.user_id
    AND ST_DWithin(a.geom, b.geom, $2::float)
),
results AS (
  SELECT * FROM pairs
  UNION ALL
  SELECT user_id, NULL, geom, NULL, NULL
  FROM positions p
  WHERE NOT EXISTS (
    SELECT 1 FROM pairs WHERE p.user_id IN (user_a, user_b)
  )
)
SELECT user_a, user_b, ST_AsGeoJSON(ST_Transform(pos_a, 4326))::json AS pos_a,
  ST_AsGeoJSON(ST_Transform(pos_b, 4326))::json AS pos_b, distance_meters
FROM results
ORDER BY distance_meters, user_a, user_b;
`;

/** Generate sampled positions/speeds; input step must be positive. */
export const playbackSql = `
WITH time_series AS (
  SELECT generate_series(
    $2::timestamptz,
    $3::timestamptz,
    ($4::text || ' seconds')::interval
  ) AS t
  UNION
  SELECT $3::timestamptz -- Include the final position even between steps.
),
interpolated AS (
  SELECT
    ts.t AS timestamp,
    valueAtTimestamp(v.trajectory_metric, ts.t) AS geom,
    ROUND(
      (valueAtTimestamp(speed(v.trajectory_metric), ts.t) * 3.6)::numeric,
      1
    )::float AS current_speed_kmh
  FROM time_series AS ts
  CROSS JOIN v_user_trips AS v
  WHERE v.user_id = $1
    AND ($5::text IS NULL OR v.trip_id = $5)
    AND ts.t BETWEEN v.start_time AND v.end_time
)
SELECT
  timestamp,
  current_speed_kmh,
  ST_AsGeoJSON(ST_Transform(geom, 4326))::json AS point_geojson
FROM interpolated
WHERE geom IS NOT NULL
ORDER BY timestamp ASC;
`;

/**
 * Trackers often report every five minutes. Allow one missed interval.
 * Continuous-stay heuristic: a point stays in the current candidate visit
 * when it is within $2 meters of the initial anchor AND within 10 minutes
 * of the previous sample. Keep visits lasting at least $3 minutes with 3+ samples.
 * These are candidate dwell events, not measured exact arrival/departure times.
 */
export const dwellPointsSql = `
WITH RECURSIVE
  deduplicated AS (
    SELECT DISTINCT ON (recorded_at)
      geom_metric AS geom,
      recorded_at
    FROM raw_locations
    WHERE user_id = $1
    ORDER BY recorded_at, accuracy, id
  ),
  ordered_points AS (
    SELECT
      ROW_NUMBER() OVER (ORDER BY recorded_at) AS rn,
      geom,
      recorded_at
    FROM deduplicated
  ),
  visits AS (
    SELECT
      rn,
      geom,
      recorded_at,
      geom AS anchor_geom,
      recorded_at AS previous_time,
      1::bigint AS visit_id
    FROM ordered_points
    WHERE rn = 1

    UNION ALL

    SELECT
      p.rn,
      p.geom,
      p.recorded_at,
      CASE
        WHEN p.recorded_at - v.previous_time <= INTERVAL '10 minutes'
          AND ST_DWithin(
            p.geom,
            v.anchor_geom,
            $2::double precision
          )
        THEN v.anchor_geom
        ELSE p.geom
      END AS anchor_geom,
      p.recorded_at AS previous_time,
      CASE
        WHEN p.recorded_at - v.previous_time <= INTERVAL '10 minutes'
          AND ST_DWithin(
            p.geom,
            v.anchor_geom,
            $2::double precision
          )
        THEN v.visit_id
        ELSE v.visit_id + 1
      END AS visit_id
    FROM visits AS v
    JOIN ordered_points AS p ON p.rn = v.rn + 1
  ),
  dwells AS (
    SELECT
      visit_id - 1 AS cluster_id,
      COUNT(*)::int AS point_count,
      MIN(recorded_at) AS arrived_at,
      MAX(recorded_at) AS departed_at,
      EXTRACT(EPOCH FROM (MAX(recorded_at) - MIN(recorded_at))) / 60.0
        AS duration_minutes,
      ST_Centroid(ST_Collect(geom)) AS dwell_geom
    FROM visits
    GROUP BY visit_id
    HAVING COUNT(*) >= 3
       AND EXTRACT(EPOCH FROM (MAX(recorded_at) - MIN(recorded_at))) / 60.0 >= $3
  )
SELECT
  cluster_id,
  arrived_at,
  departed_at,
  ROUND(duration_minutes::numeric, 1)::float AS duration_minutes,
  point_count,
  ST_X(dwell_geom) AS easting,
  ST_Y(dwell_geom) AS northing,
  ST_AsGeoJSON(ST_Transform(dwell_geom, 4326))::json AS geojson
FROM dwells
ORDER BY arrived_at DESC;
`;

// Every consecutive pair is a separate leg. Never bridge a missing snap,
// a change of mode or a disconnected path by rerouting the whole trip.
export const tripRouteSql = `
WITH fixes AS MATERIALIZED (
  SELECT i, point, ts, ST_Transform(point,32635) AS gps
  FROM v_user_trips
  CROSS JOIN LATERAL unnest(sample_points,sample_times) WITH ORDINALITY AS f(point,ts,i)
  WHERE user_id=$1 AND trip_id=$2
), legs AS MATERIALIZED (
  SELECT a.i, a.gps AS a, b.gps AS b, ST_Distance(a.gps,b.gps) AS metres,
    round((ST_Distance(a.point,b.point) * 3.6 /
      extract(epoch FROM b.ts-a.ts))::numeric,2) AS kmh
  FROM fixes a JOIN fixes b ON b.i=a.i+1
), moving AS MATERIALIZED (
  SELECT *, kmh >= 6 AS driving FROM legs WHERE kmh >= 1 AND metres >= 8
), waypoints AS (
  -- A change of mode needs a separate snap to each network.
  SELECT i, driving FROM moving UNION SELECT i+1, driving FROM moving
), snaps AS MATERIALIZED (
  SELECT f.i, w.driving, e.id, e.fraction, ST_LineInterpolatePoint(e.geom,e.fraction) AS location,
    CASE WHEN e.fraction=0 THEN e.source WHEN e.fraction=1 THEN e.target
         ELSE -f.i END AS vid
  FROM waypoints w JOIN fixes f USING(i)
  LEFT JOIN moving prev ON w.driving AND prev.driving AND prev.i=w.i-1
  LEFT JOIN moving next ON w.driving AND next.driving AND next.i=w.i
  CROSS JOIN LATERAL (
    SELECT id,source,target,geom,ST_LineLocatePoint(geom,f.gps) AS fraction
    FROM (
      SELECT id,source,target,geom,false AS oneway FROM walk_edges
      WHERE NOT w.driving AND ST_DWithin(geom,f.gps,50)
      UNION ALL
      SELECT id,source,target,geom,reverse_cost<0 FROM drive_edges
      WHERE w.driving AND ST_DWithin(geom,f.gps,100)
    ) nearby
    -- On divided roads prefer the carriageway facing the observed direction.
    -- A nearby opposite lane can otherwise force a long detour or a dead end.
    ORDER BY (geom <-> f.gps) + CASE WHEN oneway AND
      cos(ST_Azimuth(ST_StartPoint(geom),ST_EndPoint(geom)) -
          ST_Azimuth(coalesce(prev.a,f.gps),coalesce(next.b,f.gps))) < -0.5
      THEN 30 ELSE 0 END, id LIMIT 1
  ) e
), candidates AS MATERIALIZED (
  SELECT l.i, l.driving, s.vid AS src, t.vid AS dst, s.location AS p, t.location AS q,
    ST_Expand(ST_Envelope(ST_Collect(l.a,l.b)),
      CASE WHEN l.driving THEN greatest(500,least(2000,l.metres*0.75))
           ELSE greatest(250,l.metres*0.5) END) AS bounds,
    -- pgRouting assigns negative vertex IDs to interior points on an edge.
    format('SELECT pid,edge_id,fraction FROM (VALUES
      (%s::bigint,%s::bigint,%L::float8),(%s::bigint,%s::bigint,%L::float8)
      ) AS pts(pid,edge_id,fraction) WHERE fraction>0 AND fraction<1',
      s.i,s.id,s.fraction,t.i,t.id,t.fraction) AS points_sql
  FROM moving l
  JOIN snaps s ON s.i=l.i AND s.driving=l.driving
  JOIN snaps t ON t.i=l.i+1 AND t.driving=l.driving
  WHERE NOT ST_Equals(s.location,t.location)
), paths AS (
  -- Each imported edge joins two consecutive OSM nodes. Include the exact
  -- projected waypoint at either end rather than drawing the entire edge.
  SELECT c.i, ST_MakeLine(CASE WHEN r.node=c.src THEN c.p
    WHEN r.node=c.dst THEN c.q ELSE coalesce(d.geom,w.geom) END ORDER BY r.seq) AS geom
  FROM candidates c
  CROSS JOIN LATERAL pgr_withPointsVia(
    format(CASE WHEN c.driving
      THEN 'SELECT id,source,target,cost,reverse_cost FROM drive_edges WHERE geom && %L::geometry'
      ELSE 'SELECT id,source,target,cost FROM walk_edges WHERE geom && %L::geometry'
      END, c.bounds::text), c.points_sql, ARRAY[c.src,c.dst], 'b', c.driving, true, true, true
  ) r
  LEFT JOIN drive_nodes d ON c.driving AND d.id=r.node
  LEFT JOIN walk_nodes w ON NOT c.driving AND w.id=r.node
  GROUP BY c.i
), resolved AS (
  SELECT l.i, CASE WHEN l.kmh < 1 THEN 'stationary'
    WHEN l.kmh >= 6 AND p.geom IS NULL THEN 'unmatched_vehicle'
    WHEN l.kmh >= 6 THEN 'vehicular'
    WHEN p.geom IS NOT NULL THEN 'walking' ELSE 'unmatched' END AS kind,
    coalesce(p.geom,ST_MakeLine(l.a,l.b)) AS geom
  FROM legs l LEFT JOIN paths p ON p.i=l.i
    AND ST_Length(p.geom) BETWEEN 1 AND l.metres*3+50
)
SELECT json_agg(json_build_object('kind',kind,
    'distance_meters',round(ST_Length(geom))::int,
    'geometry',ST_AsGeoJSON(ST_Transform(geom,4326))::json) ORDER BY i) AS legs,
  (SELECT json_agg(json_build_object('timestamp',ts,
      'coordinates',(ST_AsGeoJSON(ST_Transform(point,4326))::json)->'coordinates')
      ORDER BY i) FROM fixes) AS samples
FROM resolved HAVING count(*)>0;
`;

// Restrict each temporal trip before extracting geometry. The drawn rectangle
// uses MapLibre's Web Mercator grid. Keep each re-entry as a separate sequence.
export const trajectoryAnalysisSql = `
WITH windowed AS (
  SELECT user_id, trip_id,
    atTime(trajectory_metric, format('[%s,%s]',
      coalesce($2::timestamptz,start_time), coalesce($3::timestamptz,end_time)
    )::tstzspan) AS segment
  FROM v_user_trips
  WHERE user_id = ANY($1::text[])
    AND ($2::timestamptz IS NULL OR end_time >= $2)
    AND ($3::timestamptz IS NULL OR start_time <= $3)
), clipped AS MATERIALIZED (
  SELECT user_id, trip_id,
    CASE WHEN $4::float8[] IS NULL THEN segment
      ELSE atGeometry(transform(segment,3857),
        ST_Transform(ST_MakeEnvelope(($4)[1],($4)[2],($4)[3],($4)[4],4326),3857))
    END AS fragment
  FROM windowed
)
SELECT user_id, trip_id, startTimestamp(part) AS start_time, endTimestamp(part) AS end_time,
  ST_AsGeoJSON(ST_Transform(trajectory(part),4326))::json AS geojson
FROM clipped CROSS JOIN LATERAL unnest(sequences(fragment)) AS pieces(part)
ORDER BY user_id, start_time, trip_id;
`;
