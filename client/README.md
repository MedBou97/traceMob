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

**Route + GPS** shows the local pgRouting pedestrian path in blue, original timestamped fixes in orange, the first fix in green and the last in red. Select a point for its Istanbul time. The line starts and ends on nearby network nodes. Intermediate observations are for visual validation and do not constrain the path. The path is an estimate even when a trip contains vehicle segments.

**Movement** restores the speed-coloured GPS segments. Trip statistics, area filters and Playback continue to use recorded movement.

The authenticated endpoint `GET /users/:userId/trips/:tripId/route` returns `status`, `route` (GeoJSON LineString or null), `distance_meters` and ordered `samples`. See [deployment](../DEPLOY.md#pedestrian-routing) to install the extension and load OpenStreetMap data.
