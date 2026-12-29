# Deploy TraceMob on an Oracle Cloud VPS

This deploys the MapLibre web client, Caddy, the Fastify API, a GPS worker, Mosquitto, and the MobilityDB/PostgreSQL database with Docker Compose. Caddy serves the client and proxies `/api/*` to the API. The API publishes OwnTracks locations to Mosquitto; the worker consumes them and writes them to the database. The broker and database are private to the Compose network and persisted in named volumes.

## Before deploying

The map and analytics APIs use JWT sessions in HttpOnly, Secure, SameSite cookies. Configure one or two accounts and a random JWT signing secret in `.env`; there is no registration flow. `POST /api/location` remains unauthenticated for OwnTracks compatibility, so keep it behind Caddy with HTTPS. The API, client, MQTT broker, and database are not published directly; only Caddy's HTTP/HTTPS ports are exposed. Mosquitto allows anonymous clients on the private Compose network, so do not publish port 1883 or attach untrusted containers to that network.

The database initializer creates the `raw_locations` table used by the GPS worker. Docker runs it only when the database volume is initialized for the first time. Mosquitto persists queued messages in its named volume; the worker uses QoS 1 and idempotent inserts.

The map uses OpenStreetMap raster tiles and displays attribution. Follow the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/); for heavier or commercial use, configure a suitable tile provider.

## 1. Prepare the Oracle Cloud instance

Use an Ubuntu VPS, allow SSH (TCP 22) in the instance's Network Security Group or subnet security list, and connect:

```sh
ssh ubuntu@YOUR_PUBLIC_IP
```

Install Docker Engine and its Compose plugin using Docker's official Ubuntu installation instructions. Confirm they work:

```sh
docker --version
docker compose version
```

For Oracle Linux, use the corresponding Docker Engine installation instructions for Oracle Linux instead.

## 2. Get the project and configure it

Clone your repository on the VPS, then enter its root directory:

```sh
git clone YOUR_REPOSITORY_URL traceMob
cd traceMob
cp .env.example .env
```

Edit `.env` and replace `POSTGRES_PASSWORD` and `JWT_SECRET` with unique secrets. Generate them with:

```sh
openssl rand -hex 32
```

Generate password hashes for the account(s) by entering each password on standard input. For example:

```sh
read -r -s -p "Password for alice: " PASSWORD; printf '\n'
HASH_ALICE="$(printf '%s' "$PASSWORD" | docker run --rm -i -v "$PWD/server:/app" -w /app node:22-alpine node scripts/hash-password.mjs alice)"
unset PASSWORD
```

Repeat with a different username for the second account if needed. Set `AUTH_USERS_JSON` in `.env` to a JSON array containing the generated objects, for example:

```text
AUTH_USERS_JSON=[{"username":"alice","passwordHash":"scrypt:<salt>:<key>"},{"username":"bob","passwordHash":"scrypt:<salt>:<key>"}]
```

Replace the example salts and keys with the complete values printed by the helper. `POSTGRES_DB` should remain `tracemob` unless you also update `database/init.sql`. Protect `.env` and do not commit it.

## 3. Start the services

```sh
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 api gps-worker mqtt db
```

Open `https://tracemob.duckdns.org` to sign in and use the map. OwnTracks should continue posting to `https://tracemob.duckdns.org/api/location`. Caddy serves the client at `/` and proxies API requests to the server. Only ports 80 and 443 need inbound firewall rules; the client, API, MQTT broker, and database do not need public ports.

## 4. Move existing location rows (optional)

If the existing `tracemob-db` container on your old machine contains the data you want to keep, export the API's `raw_locations` table there:

```sh
docker exec -t tracemob-db pg_dump -U tracemob --data-only --table=raw_locations tracemob \
  > raw_locations-data.sql
scp raw_locations-data.sql ubuntu@YOUR_PUBLIC_IP:~/traceMob/
```

After the VPS Compose services are running, import the rows into the initialized database:

```sh
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U tracemob -d tracemob \
  < raw_locations-data.sql
rm raw_locations-data.sql
```

This imports the `raw_locations` table data into the matching schema created by `database/init.sql`; it does not migrate any other tables.

After DNS points to the VPS and Caddy has obtained its TLS certificate, send a test location through the HTTPS ingestion endpoint:

```sh
curl -i -X POST https://tracemob.duckdns.org/api/location \
  -H 'Content-Type: application/json' \
  -d '{"_type":"location","lat":41.0254,"lon":28.8893,"tst":1791814780,"acc":11,"tid":"FZ"}'
```

A successful request returns HTTP 200 with an empty JSON array once the broker accepts the message. The GPS worker inserts it asynchronously. Use test coordinates when verifying ingestion.

## 5. Updating and backing up

### Metric coordinates

Compose runs `database/init.sql` and then the metric, trip and routing migrations in order on new volumes. For an existing database, back up first and run the migration before starting the updated API and client. Adding the stored column rewrites the table and briefly blocks reads and writes. Schedule this during quiet traffic.

```sh
docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < database/migrations/001_metric.sql
```

GPS and GeoJSON use EPSG:4326. The generated `geom_metric` column, dwell centroids, heatmap grouping and proximity comparisons use EPSG:32635 (UTM 35N). The API includes dwell `easting` and `northing` in metres in that grid. Daily speed, distance and playback use `trajectory_metric` or its source points. Days entirely in zone 36N use EPSG:32636. A day crossing 30°E stays in 35N. The original `trajectory` column remains available in 4326.

These projection choices target Istanbul and nearby tracks. Fixed-grid measurements lose accuracy farther outside the study area. Check coverage before using the app in another region. Never compare trajectories with different SRIDs directly.

### Trip segmentation

For existing volumes, run this after the metric migration and before deploying the updated server and client.

```sh
docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < database/migrations/002_trips.sql
```

The `v_user_trips` view uses deduplicated GPS readings. A gap over 15 minutes starts a new track. Readings within 200 metres of a fixed anchor for at least 25 minutes form a stop. The incoming trip ends at the first stop reading and the next starts at the last one. Only trips with at least four distinct timestamps and a leg reaching 1 km/h are shown. These are estimates from sampled positions. The independent dwell detector retains its own thresholds.

Trips are grouped by Istanbul departure day, including trips that cross midnight. Every trip uses one projected grid. The old daily view remains available. Trip IDs are departure timestamps in microseconds scoped to each tracker, so late readings can change the segmentation. Use the returned `trip_id` as `tripId` for speed profiles and playback. Playback also requires the desired start and end timestamps. Date-only speed profiles include all trips departing that day.

`GET /users/:userId/trips` accepts optional `from` and `to` query parameters in YYYY-MM-DD format. Both bounds include the whole Istanbul departure day. Daily Trips and Playback share the range and display years 2000 through 2099 as dd/mm/yy.

### Pedestrian routing

The database image adds pgRouting and Osmium to the PostgreSQL 18 MobilityDB base. Check the existing PostgreSQL major version and back up the volume before switching images. Keep the named volume. For an existing PostgreSQL 18 installation that has migrations 001 and 002, run the following from the project root before updating the API.

```sh
docker compose up -d --build --wait db
docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 -1 -f - -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < database/migrations/003_routing.sql
```

Both fresh and existing installations need a network import. Download the [Geofabrik Turkey extract](https://download.geofabrik.de/europe/turkey.html) or use a local OSM PBF covering both regions. Allow several GB of temporary space. The import runs offline after download and transactionally replaces only the two routing tables. Repeat to refresh streets or after changing the non-overlapping boxes in `database/routing/regions.json`.

```sh
curl -fL https://download.geofabrik.de/europe/turkey-latest.osm.pbf -o /tmp/turkey.osm.pbf
docker compose cp /tmp/turkey.osm.pbf db:/tmp/turkey.osm.pbf
docker compose exec -T db mkdir -p /tmp/trace-import
docker compose cp database/routing/. db:/tmp/trace-import/
docker compose exec -T db bash /tmp/trace-import/import.sh /tmp/turkey.osm.pbf
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT pgr_version(), count(*) FROM walk_edges"'
```

OpenStreetMap data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The study graph includes the Istanbul–Kocaeli corridor and Konya city. It uses OSM node IDs and bidirectional pedestrian links with projected length as cost. The import applies basic highway and access filters. Barrier nodes, conditional restrictions and directional foot restrictions are not modelled. Use for visual comparison only.

GPS-guided routing requires pgRouting with `pgr_withPointsVia` (tested on 4.1). The query projects walking fixes onto edges within 50 m and routes consecutive pairs in order. Each search expands the pair’s bounding box by 250 m or half the separation, whichever is greater. It keeps the original GPS segment for non-walking movement, displacements below 8 m, failed snaps, disconnected paths and detours exceeding three times the recorded displacement plus 50 m. The imported graph uses straight edges between consecutive OSM nodes.

### Application updates

Pull changes and rebuild/restart the services:

```sh
git pull
docker compose up -d --build
docker compose logs --tail=100 api gps-worker mqtt
```

Back up the database before destructive changes. To create a logical backup:

```sh
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  > tracemob-backup.sql
```

The named volume survives container replacement. `docker compose down -v` deletes that volume and its database data; do not run it unless you intend to erase the database.
