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

test('GPS-guided routing follows turns and loops and preserves gaps and other modes', {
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
    CREATE TEMP TABLE walk_nodes (id bigint PRIMARY KEY, geom geometry);
    CREATE TEMP TABLE walk_edges (id bigint, source bigint, target bigint, cost float8, geom geometry);
    INSERT INTO walk_nodes SELECT id, ST_SetSRID(ST_Point(650000+x,4540000+y),32635)
      FROM (VALUES (1,0,0),(2,0,100),(3,100,100),(4,100,0)) AS pts(id,x,y);
    CREATE TEMP TABLE v_user_trips AS SELECT 'A' AS user_id, '42' AS trip_id,
      array_agg(geom ORDER BY id) AS sample_points,
      array_agg(timestamptz '2026-01-01 10:00Z'+id*interval '2 minutes' ORDER BY id) AS sample_times
      FROM walk_nodes;
  `)
  const get = async () => {
    const res = await app.inject('/users/A/trips/42/route')
    assert.equal(res.statusCode, 200, res.body)
    return res.json()
  }
  const raw = await get()
  assert.deepEqual(raw.legs.map(l=>l.kind), Array(3).fill('unmatched'))
  // A direct edge from 1 to 4 would skip two observed corners.
  await db.query(`INSERT INTO walk_edges
    SELECT row_number() OVER (), a.id,b.id,ST_Distance(a.geom,b.geom),ST_MakeLine(a.geom,b.geom)
    FROM walk_nodes a, walk_nodes b WHERE (a.id,b.id) IN ((1,2),(3,2),(4,3),(1,4))`)
  const guided = await get()
  assert.deepEqual(guided.samples,raw.samples)
  assert.deepEqual(guided.legs.map(l=>l.kind), Array(3).fill('walking'))
  assert.deepEqual(guided.legs.map(l=>l.distance_meters),[100,100,100])
  for (const [i,leg] of guided.legs.entries()) {
    assert.deepEqual(leg.geometry.coordinates,[raw.samples[i].coordinates,raw.samples[i+1].coordinates])
  }
  await db.query('UPDATE v_user_trips SET sample_points[4]=sample_points[1]')
  const loop = await get()
  assert.equal(loop.legs[2].distance_meters,200)
  assert.equal(loop.legs[2].geometry.coordinates.length,3)
  assert.deepEqual(loop.legs[2].geometry.coordinates.at(-1),loop.samples[0].coordinates)

  // Interior points on a single edge should not add trips to either vertex.
  await db.query(`UPDATE v_user_trips SET sample_points=ARRAY[
    ST_Translate(sample_points[1],2,20),ST_Translate(sample_points[1],2,80),
    ST_Translate(sample_points[1],2,81),ST_Translate(sample_points[1],500,81)]`)
  const mixed = await get()
  assert.deepEqual(mixed.legs.map(l=>l.kind),['walking','stationary','vehicular'])
  assert.equal(mixed.legs[0].distance_meters,60)
  assert.notDeepEqual(mixed.legs[0].geometry.coordinates[0],mixed.samples[0].coordinates)
  assert.deepEqual(mixed.legs[2].geometry.coordinates,mixed.samples.slice(2).map(s=>s.coordinates))

  await db.query(`DELETE FROM walk_edges WHERE (source=3 AND target=2)
      OR (source=1 AND target=4);
    UPDATE v_user_trips SET sample_points[2]=ST_Translate(sample_points[1],98,0)`)
  const gap = await get()
  assert.equal(gap.legs[0].kind,'unmatched')
  assert.deepEqual(gap.legs[0].geometry.coordinates,gap.samples.slice(0,2).map(s=>s.coordinates))
})
