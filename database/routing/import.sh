#!/usr/bin/env bash
# Run inside the db container. Only derived routing tables are replaced.
set -euo pipefail
input=$(realpath "${1:?Supply a Turkey OSM PBF file}")
mode=${2:-walk}
case "$mode" in
  walk) highways=footway,pedestrian,path,steps,living_street,residential,unclassified,service,tertiary,secondary,primary,track ;;
  drive) highways=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,residential,unclassified,living_street,service,road ;;
  *) echo "Expected walk or drive" >&2; exit 1 ;;
esac
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
osmium extract --strategy=simple --config=regions.json --directory="$work" "$input"
for region in "$work"/*.osm.pbf; do
  # OPL keeps the original node IDs. Split only at shared OSM nodes, never
  # infer a street junction just because two lines intersect in the map.
  osmium tags-filter "$region" -f opl \
    "w/highway=$highways" \
    | awk -v mode="$mode" -v nodes="$work/nodes" -v edges="$work/edges" '
    /^n/ { print substr($1,2), substr($(NF-1),2), substr($NF,2) >> nodes }
    /^w/ {
      tags="," substr($(NF-1),2) ","
      if (tags ~ /,(area=yes|access=(no|private|customers|military)),/) next
      direction=0
      if (mode=="drive") {
        if (tags ~ /,(motorcar|motor_vehicle|vehicle)=(no|private|customers|military),/) next
        if (tags ~ /,oneway=(-1|reverse),/) direction=-1
        else if (tags ~ /,oneway=(yes|1|true),/ ||
          (tags ~ /,(junction=roundabout|highway=motorway),/ && tags !~ /,oneway=(no|0|false),/)) direction=1
      } else {
        if (tags ~ /,foot=(no|private|use_sidepath),/) next
        if (tags ~ /,highway=(primary|secondary|tertiary),/ && tags ~ /,sidewalk=(no|none),/) next
      }
      count=split(substr($NF,3), ids, ",n")
      for(i=2;i<=count;i++) if(ids[i-1]!=ids[i]) {
        if (direction==-1) print ids[i],ids[i-1],1 >> edges
        else print ids[i-1],ids[i],direction >> edges
      }
    }'
done
# Untrusted names/tags never enter SQL. The generated files contain numbers only.
cp load.sql "$work/"
cd "$work"
drive=false
if [[ "$mode" == drive ]]; then drive=true; fi
psql -X -v drive="$drive" -v ON_ERROR_STOP=1 -1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f load.sql
