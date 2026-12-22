-- GPS gaps separate continuous tracks. Midnight alone does not end a trip.
-- Use a common grid for stop detection, then select one grid per journey.
CREATE OR REPLACE VIEW v_user_trips AS
WITH RECURSIVE gaps AS (
  SELECT user_id, recorded_at, ST_Transform(geom, 32635) AS geom_metric, geom, ping_count,
    recorded_at - lag(recorded_at) OVER (PARTITION BY user_id ORDER BY recorded_at)
      > interval '15 minutes' AS gap
  FROM v_daily_points
), blocks AS (
  SELECT *, count(*) FILTER (WHERE gap) OVER (
    PARTITION BY user_id ORDER BY recorded_at
  ) AS block_id
  FROM gaps
), points AS (
  SELECT *, row_number() OVER (
    PARTITION BY user_id, block_id ORDER BY recorded_at
  ) AS rn
  FROM blocks
), anchors AS (
  SELECT user_id, block_id, rn, rn AS anchor_id, geom_metric AS anchor
  FROM points WHERE rn = 1
  UNION ALL
  SELECT p.user_id, p.block_id, p.rn,
    CASE WHEN nearby THEN a.anchor_id ELSE p.rn END,
    CASE WHEN nearby THEN a.anchor ELSE p.geom_metric END
  FROM anchors a
  JOIN points p ON p.user_id = a.user_id AND p.block_id = a.block_id AND p.rn = a.rn + 1
  CROSS JOIN LATERAL (SELECT ST_DWithin(p.geom_metric, a.anchor, 200) AS nearby) test
), stays AS (
  SELECT p.*,
    max(recorded_at) OVER w - min(recorded_at) OVER w >= interval '25 minutes' AS stopped,
    min(p.rn) OVER w AS arrival, max(p.rn) OVER w AS departure
  FROM points p JOIN anchors a USING (user_id, block_id, rn)
  WINDOW w AS (PARTITION BY p.user_id, p.block_id, a.anchor_id)
), boundaries AS (
  -- Keep arrival on the incoming journey and departure on the outgoing one.
  SELECT *, count(*) FILTER (WHERE stopped AND rn = departure) OVER (
    PARTITION BY user_id, block_id ORDER BY rn
  ) AS journey
  FROM stays
  WHERE NOT stopped OR rn IN (arrival, departure)
), grouped AS (
  SELECT user_id, min(recorded_at) AS start_time, max(recorded_at) AS end_time,
    sum(ping_count)::bigint AS ping_count,
    array_agg(recorded_at ORDER BY rn) AS sample_times,
    CASE WHEN bool_and(ST_X(geom) >= 30 AND ST_X(geom) < 36)
      THEN array_agg(ST_Transform(geom, 32636) ORDER BY rn)
      ELSE array_agg(geom_metric ORDER BY rn)
    END AS sample_points
  FROM boundaries
  GROUP BY user_id, block_id, journey
  HAVING count(*) >= 4
), journeys AS (
  SELECT user_id, (extract(epoch FROM start_time) * 1000000)::bigint::text AS trip_id,
    date_trunc('day', start_time, 'Europe/Istanbul') AS trip_day,
    start_time, end_time, ping_count, sample_times, sample_points,
    (SELECT tgeompointSeq(array_agg(tgeompoint(point, ts) ORDER BY ts))
     FROM unnest(sample_points, sample_times) AS sample(point, ts)) AS trajectory_metric
  FROM grouped
)
-- Suppress GPS drift when every leg is stationary by the existing speed rule.
SELECT * FROM journeys
WHERE round((maxValue(speed(trajectory_metric)) * 3.6)::numeric, 2) >= 1;
