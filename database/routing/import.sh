#!/usr/bin/env bash
# Run inside the db container. Only derived routing tables are replaced.
set -euo pipefail
input=$(realpath "${1:?Supply a Turkey OSM PBF file}")
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
osmium extract --strategy=simple --config=regions.json --directory="$work" "$input"
for region in "$work"/*.osm.pbf; do
  # OPL keeps the original node IDs. Split only at shared OSM nodes, never
  # infer a street junction just because two lines intersect in the map.
  osmium tags-filter "$region" -f opl \
    w/highway=footway,pedestrian,path,steps,living_street,residential,unclassified,service,tertiary,secondary,primary,track \
    | awk -v nodes="$work/nodes" -v edges="$work/edges" '
    /^n/ { print substr($1,2), substr($(NF-1),2), substr($NF,2) >> nodes }
    /^w/ {
      tags="," substr($(NF-1),2) ","
      if (tags ~ /,(area=yes|foot=(no|private|use_sidepath)|access=(no|private|customers|military)),/) next
      if (tags ~ /,highway=(primary|secondary|tertiary),/ && tags ~ /,sidewalk=(no|none),/) next
      count=split(substr($NF,3), ids, ",n")
      for(i=2;i<=count;i++) if(ids[i-1]!=ids[i]) print ids[i-1],ids[i] >> edges
    }'
done
# Untrusted names/tags never enter SQL. The generated files contain numbers only.
cp load.sql "$work/"
cd "$work"
psql -X -v ON_ERROR_STOP=1 -1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f load.sql
