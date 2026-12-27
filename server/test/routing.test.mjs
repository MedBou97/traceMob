import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import Fastify from 'fastify'
import { analyticsRoutes } from '../dist/modules/analytics/routes.js'

test('trip routes validate identifiers and are scoped to a person', async t => {
  const app = Fastify()
  t.after(() => app.close())
  const calls = []
  app.decorate('db', { async query(sql, params) {
    calls.push(params)
    return {rows: []}
  } })
  app.register(analyticsRoutes)
  assert.equal((await app.inject('/users/A/trips/bad/route')).statusCode, 400)
  assert.equal((await app.inject('/users/A/trips/42/route')).statusCode, 404)
  assert.deepEqual(calls, [['A','42']])
})

test('pgRouting follows the shortest connected path, retaining the original observations', {
  skip: !process.env.TEST_DATABASE_URL
}, async t => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL})
  await db.connect()
  const app = Fastify()
  t.after(async () => { await app.close(); await db.end() })
  app.decorate('db', db)
  app.register(analyticsRoutes)
  await db.query(`
    BEGIN;
    CREATE TEMP TABLE walk_nodes (id bigint, geom geometry);
    CREATE TEMP TABLE walk_edges (id bigint, source bigint, target bigint, cost float8, geom geometry);
    INSERT INTO walk_nodes SELECT id, ST_SetSRID(ST_Point(650000+x,4540000+y),32635)
      FROM (VALUES (1,0,0),(2,0,100),(3,100,100),(4,200,100),(5,500,500)) AS pts(id,x,y);
    CREATE TEMP TABLE v_user_trips AS SELECT 'A' AS user_id, '42' AS trip_id,
      array_agg(CASE WHEN id=2 THEN ST_Translate(geom, -25, 0) ELSE geom END ORDER BY id) AS sample_points,
      array_agg(timestamptz '2026-01-01 10:00Z'+id*interval '1 minute' ORDER BY id) AS sample_times
      FROM walk_nodes WHERE id<=4;
  `)
  const get = async () => {
    const res = await app.inject('/users/A/trips/42/route')
    assert.equal(res.statusCode, 200, res.body)
    return res.json()
  }
  assert.equal((await get()).status,'no_network')
  await db.query(`INSERT INTO walk_edges
    SELECT a.id, a.id,b.id,ST_Distance(a.geom,b.geom), ST_MakeLine(a.geom,b.geom)
    FROM walk_nodes a, walk_nodes b WHERE (a.id,b.id) IN ((1,2),(3,2),(4,3),(2,5))`)
  const result = await get()
  assert.equal(result.status,'ok')
  assert.equal(result.distance_meters,300)
  assert.equal(result.samples.length,4)
  assert.equal(result.route.coordinates.length, 4)
  assert.deepEqual(result.route.coordinates[0], result.samples[0].coordinates)
  assert.notDeepEqual(result.route.coordinates[1], result.samples[1].coordinates)
  assert.deepEqual(result.route.coordinates[3], result.samples[3].coordinates)
  await db.query('UPDATE v_user_trips SET sample_points[4]=sample_points[1]')
  assert.equal((await get()).status, 'same_node')
  await db.query('UPDATE v_user_trips SET sample_points[4]=(SELECT geom FROM walk_nodes WHERE id=4)')
  await db.query('DELETE FROM walk_edges WHERE id IN (2,4)')
  assert.equal((await get()).status,'disconnected')
  await db.query('DELETE FROM walk_nodes WHERE id>1')
  assert.equal((await get()).status,'outside_network')
})
