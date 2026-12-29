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

### Pedestrian and vehicle routing

The database image adds pgRouting and Osmium to the PostgreSQL 18 MobilityDB base. Check the existing PostgreSQL major version and back up the volume before switching images. Keep the named volume. For an existing PostgreSQL 18 installation that has migrations 001 and 002, run the following from the project root before updating the API.

```sh
docker compose up -d --build --wait db
docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 -1 -f - -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < database/migrations/003_routing.sql
docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 -1 -f - -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < database/migrations/004_vehicle.sql
```

If pedestrian routing is already installed, apply only migration 004 and run only the `drive` import below. An older pedestrian routing dump contains no vehicle data. Keep a copy of the PBF outside the container across rebuilds.

Both fresh and existing installations need a network import. Download the [Geofabrik Turkey extract](https://download.geofabrik.de/europe/turkey.html) or use a local OSM PBF covering both regions. Allow several GB of temporary space. The import runs offline after download and transactionally replaces only the nodes and edges for the selected mode. Repeat to refresh streets or after changing the non-overlapping boxes in `database/routing/regions.json`.

```sh
curl -fL https://download.geofabrik.de/europe/turkey-latest.osm.pbf -o /tmp/turkey.osm.pbf
docker compose cp /tmp/turkey.osm.pbf db:/tmp/turkey.osm.pbf
docker compose exec -T db mkdir -p /tmp/trace-import
docker compose cp database/routing/. db:/tmp/trace-import/
docker compose exec -T db bash /tmp/trace-import/import.sh /tmp/turkey.osm.pbf walk
docker compose exec -T db bash /tmp/trace-import/import.sh /tmp/turkey.osm.pbf drive
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT pgr_version(), (SELECT count(*) FROM walk_edges) AS pedestrian, (SELECT count(*) FROM drive_edges) AS vehicle"'
```

OpenStreetMap data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The graphs cover the Istanbul–Kocaeli corridor and Konya city. Edges connect consecutive OSM nodes. Costs are projected lengths in metres (EPSG:32635). Walking links are bidirectional. Vehicle links respect basic access exclusions, explicit one-way directions, and implicit one-way motorways and roundabouts. Turn restrictions, conditional access, barrier nodes and rail networks are outside this model. These routes are estimates for visual comparison.

GPS-guided routing uses `pgr_withPointsVia` (tested on pgRouting 4.1). Each pair of consecutive samples at least 8 m apart is considered independently.

- At 1 to below 6 km/h the query snaps to pedestrian edges within 50 m. The search box extends by half the separation or 250 m, whichever is greater.
- At 6 km/h and above it considers vehicle roads within 100 m. A 30 m scoring penalty discourages snapping to the opposite carriageway when its direction differs from the observed heading by over 120 degrees. The search box extends by 75% of the separation, limited to 500–2,000 m, to allow one-way detours.
- Stationary legs retain GPS geometry. Missing or coincident snaps, short movements, disconnected networks and paths outside 1 m to three times the recorded displacement plus 50 m use the original GPS line. The client draws unmatched walking and vehicle legs as dashed lines.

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
