-- Run as one transaction (psql --single-transaction on existing installations).
-- Keep the original GPS geometry. Cross-day and cross-user comparisons share
-- the Istanbul grid, even if a track crosses the 30°E UTM boundary.
ALTER TABLE raw_locations ADD COLUMN IF NOT EXISTS geom_metric geometry(Point, 32635)
  GENERATED ALWAYS AS (ST_Transform(geom, 32635)) STORED NOT NULL;

CREATE INDEX IF NOT EXISTS raw_locations_geom_metric_idx
  ON raw_locations USING GIST (geom_metric);

-- Select the same sample and projection for trip summaries and speed profiles.
-- A track wholly east of 30°E in our data uses zone 36N. A mixed day stays
-- in a single grid to prevent a false jump in easting at the zone boundary.
CREATE OR REPLACE VIEW v_daily_points AS
WITH ranked AS (
  SELECT user_id, recorded_at, date_trunc('day', recorded_at, 'Europe/Istanbul') AS trip_day,
    geom, geom_metric,
    row_number() OVER (PARTITION BY user_id, recorded_at ORDER BY accuracy, id) AS choice,
    count(*) OVER (PARTITION BY user_id, recorded_at) AS ping_count
  FROM raw_locations
)
SELECT user_id, recorded_at, trip_day, geom, ping_count,
  CASE WHEN bool_and(ST_X(geom) >= 30 AND ST_X(geom) < 36) OVER (PARTITION BY user_id, trip_day)
    THEN ST_Transform(geom, 32636)
    ELSE geom_metric
  END AS day_metric
FROM ranked
WHERE choice = 1;

-- Preserve the existing 4326 column for previous API versions and exports.
CREATE OR REPLACE VIEW v_user_trajectories AS
SELECT user_id, trip_day,
  tgeompointSeq(array_agg(tgeompoint(geom, recorded_at) ORDER BY recorded_at)) AS trajectory,
  sum(ping_count)::bigint AS ping_count,
  min(recorded_at) AS start_time,
  max(recorded_at) AS end_time,
  tgeompointSeq(array_agg(tgeompoint(day_metric, recorded_at) ORDER BY recorded_at)) AS trajectory_metric
FROM v_daily_points
GROUP BY user_id, trip_day
HAVING count(*) > 1;
