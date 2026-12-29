-- Keep vehicle access and direction independent of pedestrian routing.
CREATE TABLE IF NOT EXISTS drive_nodes (
  id bigint PRIMARY KEY,
  geom geometry(Point,32635) NOT NULL
);
CREATE TABLE IF NOT EXISTS drive_edges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source bigint NOT NULL,
  target bigint NOT NULL,
  cost float8 NOT NULL CHECK (cost > 0),
  reverse_cost float8 NOT NULL CHECK (reverse_cost = -1 OR reverse_cost > 0),
  geom geometry(LineString,32635) NOT NULL
);
CREATE INDEX IF NOT EXISTS drive_edges_geom ON drive_edges USING gist(geom);
