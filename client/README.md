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

### Walking paths in Daily Trips

Select a trip with walking segments and click **Match walking paths**. **Show GPS route** restores the recorded lines. The speed profile accepts `matchWalking=true` with a `tripId` and returns an optional `matched_path` on individual walking segments. Playback, trip segmentation, area search and movement statistics still use recorded data.

The backend sends walking coordinates to the [public Valhalla demo](https://valhalla.github.io/valhalla/start/introduction/) without names, tracker IDs or timestamps. It groups continuous walks into batches of up to 50 fixes, spaces requests and caches up to 128 responses in memory. Matching has an eight-second budget, so longer trips can be partially matched. Unmatched sections keep their GPS geometry. A matched path estimates where someone walked. GPS readings alone cannot confirm the exact path.
