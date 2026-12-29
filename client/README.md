# TraceMob client

The client is a React/TypeScript MapLibre dashboard styled with Tailwind CSS. It provides login, latest positions, segmented trips grouped by departure day, individual trip playback, a visit heatmap, and candidate dwell points.

## Local development

Start the API from `server/` with `JWT_SECRET` and `AUTH_USERS_JSON` configured, then run:

```sh
npm ci
npm run dev
```

Vite proxies `/api` requests to `http://localhost:3000`. To create account password hashes, see [`../DEPLOY.md`](../DEPLOY.md).

## Production

The client is built and served by its own Caddy container, defined in the repository's Compose file. The outer Caddy proxies `/api/*` to the API and all other requests to the client. The map uses OpenStreetMap tiles with attribution; follow its tile usage policy.

### Trip area search

In Daily Trips, select a person, optionally set departure dates, then pan and zoom to the desired region and click **Search this area**. The shaded rectangle stays fixed while you explore. Search again to replace it, use **Clear area** to keep your dates, or **Reset** to clear both filters. Playback shares the dates and ignores the area.

The trips endpoint accepts an optional `bbox=west,south,east,north` in WGS84 degrees alongside `from` and `to`. A trip qualifies if any part of its recorded route touches or crosses the rectangle, even between GPS readings. The response includes the entire trip. Rectangles spanning the antimeridian are unsupported.

### Daily Trips route comparison

**Route + GPS** uses pgRouting between consecutive GPS samples. Blue follows pedestrian links and red follows vehicle roads. Travel at 6 km/h or faster gets a road estimate, even when the traveller may have taken a train or metro. Dashed purple (walking) and brown (vehicle) lines connect unmatched samples. Grey indicates stationary segments. Green and red markers identify the first and last fixes. Select either marker for its Istanbul time. The original observations remain unchanged.

**Movement** restores the speed-coloured GPS segments. Trip statistics, area filters and Playback continue to use recorded movement.

The authenticated endpoint `GET /users/:userId/trips/:tripId/route` returns ordered `samples` and one entry per consecutive pair in `legs` with `kind`, `distance_meters` and GeoJSON `geometry`. See [deployment](../DEPLOY.md#pedestrian-and-vehicle-routing) to install the extension and load OpenStreetMap data.

### Trajectory Analysis

Choose people and optionally enter dates (dd/mm/yy) and times. Times use Istanbul local time, from the beginning of the first minute through the end of the last minute. A blank date leaves that end open. Pan and zoom, select **Draw region**, then drag between opposite corners. Select **Show trajectories**. Clear the region and search again to compare with the full time interval.

The authenticated `POST /api/trajectory-analysis` accepts JSON with a nonempty `users` array, optional `start` and `end` ISO timestamps with a time zone and optional `bbox` in west,south,east,north order (comma-separated WGS84 degrees). It returns a row per continuous section with person, trip ID, start, end and GeoJSON. Each person has a consistent colour within the comparison. Select a section for its timestamps.

The query in `server/src/modules/analytics/sql.ts` uses MobilityDB `atTime` on each recorded trip, followed by `atGeometry` in the map's projected grid. It returns separate sequences for re-entry, including interpolated crossings. Street route estimates are excluded. Daily Trips keeps its original whole-trip search behaviour.
