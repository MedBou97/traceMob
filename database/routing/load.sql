CREATE TEMP TABLE osm_nodes(id bigint PRIMARY KEY, lon float8, lat float8);
CREATE TEMP TABLE osm_links(a bigint, b bigint, oneway boolean);
\copy osm_nodes FROM 'nodes' WITH (DELIMITER ' ')
\copy osm_links FROM 'edges' WITH (DELIMITER ' ')
ANALYZE osm_nodes;
ANALYZE osm_links;

-- The simple extract can leave references beyond the bounding boxes.
-- Inner joins drop exactly those links, without bridging the missing nodes.
CREATE TEMP TABLE points AS
SELECT id, ST_Transform(ST_SetSRID(ST_Point(lon,lat),4326),32635) AS geom
FROM osm_nodes;
ANALYZE points;
CREATE TEMP TABLE links AS
SELECT a, b, oneway, ST_MakeLine(s.geom,t.geom) AS geom
FROM osm_links JOIN points s ON s.id=a JOIN points t ON t.id=b
WHERE NOT ST_Equals(s.geom,t.geom);
DO $$ BEGIN
  IF NOT EXISTS(SELECT FROM links) THEN RAISE EXCEPTION 'No routing edges'; END IF;
END $$;

\if :drive
TRUNCATE drive_edges, drive_nodes RESTART IDENTITY;
INSERT INTO drive_nodes
SELECT id,geom FROM points JOIN (SELECT a AS id FROM links UNION SELECT b FROM links) used USING(id);
-- One-way links were oriented in the legal travel direction during extraction.
INSERT INTO drive_edges(source,target,cost,reverse_cost,geom)
SELECT a,b,ST_Length(geom),CASE WHEN oneway THEN -1 ELSE ST_Length(geom) END,geom FROM links;
ANALYZE drive_nodes;
ANALYZE drive_edges;
\else
TRUNCATE walk_edges, walk_nodes RESTART IDENTITY;
INSERT INTO walk_nodes
SELECT id,geom FROM points JOIN (SELECT a AS id FROM links UNION SELECT b FROM links) used USING(id);
INSERT INTO walk_edges(source,target,cost,geom)
SELECT a,b,ST_Length(geom),geom FROM links;
ANALYZE walk_nodes;
ANALYZE walk_edges;
\endif
