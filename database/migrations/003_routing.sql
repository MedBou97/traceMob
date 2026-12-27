CREATE EXTENSION IF NOT EXISTS pgrouting;

-- Shared UTM grid for the study network. Positive OSM node IDs define
-- connectivity, so crossing roads on different levels are not joined.
CREATE TABLE IF NOT EXISTS walk_nodes (
  id bigint PRIMARY KEY,
  geom geometry(Point,32635) NOT NULL
);
CREATE INDEX IF NOT EXISTS walk_nodes_geom ON walk_nodes USING gist(geom);

CREATE TABLE IF NOT EXISTS walk_edges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source bigint NOT NULL,
  target bigint NOT NULL,
  cost float8 NOT NULL CHECK (cost > 0),
  geom geometry(LineString,32635) NOT NULL
);
CREATE INDEX IF NOT EXISTS walk_edges_geom ON walk_edges USING gist(geom);
