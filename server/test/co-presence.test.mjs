import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import { coPresenceSql, latestOverlapSql } from '../dist/modules/analytics/sql.js'

// Shadow the table with synthetic readings so the test only requires PostGIS.
const fixture = `WITH raw_locations AS (
  SELECT user_id, accuracy, row_number() OVER () AS id,
    timestamptz '2026-01-01 12:00 UTC' + delta * interval '1 minute' AS recorded_at,
    ST_SetSRID(ST_MakePoint(500000 + lon * 100000, 4500000), 32635) AS geom_metric
  FROM (VALUES
    ('A', -2, -0.001, 5), ('A', 2, 0.001, 5),
    ('B', 0, 0.0001, 5), ('B', 0, 1, 50),
    ('C', -5, 0.0002, 5), ('D', 1, 3, 5),
    ('E', -6, 0, 5), ('E', 6, 0, 5)
  ) readings(user_id, delta, lon, accuracy)
), `

test('co-presence pairs each tracker once per partner and excludes stale samples', {
  skip: !process.env.TEST_DATABASE_URL
}, async t => {
  const db = new pg.Client({connectionString: process.env.TEST_DATABASE_URL})
  await db.connect()
  t.after(() => db.end())
  const run = (sql, values) => db.query(sql.replace(/^\s*WITH /, fixture), values)
  const {rows} = await run(coPresenceSql, ['2026-01-01T12:00:00Z', 100])
  assert.deepEqual(rows.map(r => [r.user_a, r.user_b]).sort(), [
    ['A', 'B'], ['A', 'C'], ['B', 'C'], ['D', null]
  ])
  assert.equal(rows.find(r => r.user_a === 'A').pos_a.coordinates[0], 27)
  const overlap = await run(latestOverlapSql)
  assert.equal(overlap.rows[0].timestamp.toISOString(), '2026-01-01T12:06:00.000Z')
})
