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

const databaseTest = { skip: !process.env.TEST_DATABASE_URL }

async function routingFixture(t) {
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
    CREATE TEMP TABLE drive_nodes (LIKE walk_nodes INCLUDING INDEXES);
    CREATE TEMP TABLE drive_edges (LIKE walk_edges, reverse_cost float8);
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
  return { db, get }
}

async function addBlock(db) {
  await db.query(`INSERT INTO walk_edges
    SELECT row_number() OVER (), a.id,b.id,ST_Distance(a.geom,b.geom),ST_MakeLine(a.geom,b.geom)
    FROM walk_nodes a, walk_nodes b WHERE (a.id,b.id) IN ((1,2),(3,2),(4,3),(1,4))`)
}

test('GPS-guided routing follows turns and loops and preserves gaps and other modes', databaseTest, async t => {
  const { db, get } = await routingFixture(t)
  const raw = await get()
  assert.deepEqual(raw.legs.map(l=>l.kind), Array(3).fill('unmatched'))
  // A direct edge from 1 to 4 would skip two observed corners.
  await addBlock(db)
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
  assert.deepEqual(mixed.legs.map(l=>l.kind),['walking','stationary','unmatched_vehicle'])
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

test('vehicle routing honors one-way streets, mode changes and disconnected roads', databaseTest, async t => {
  const { db, get } = await routingFixture(t)
  const raw = await get()
  await addBlock(db)
  // At driving speed, a missing road graph must never select the pedestrian shortcut.
  await db.query(`UPDATE v_user_trips SET sample_times=ARRAY(
    SELECT timestamptz '2026-01-01 10:00Z'+id*interval '20 seconds' FROM walk_nodes ORDER BY id)`)
  assert.deepEqual((await get()).legs.map(l=>l.kind), Array(3).fill('unmatched_vehicle'))

  // A one-way road from 1 to 2 requires driving around the block to return.
  await db.query(`INSERT INTO drive_nodes SELECT * FROM walk_nodes;
    INSERT INTO drive_edges SELECT *, CASE WHEN source=1 AND target=2 THEN -1 ELSE cost END
    FROM walk_edges;
    UPDATE v_user_trips SET sample_points=ARRAY[sample_points[1],sample_points[2],
      sample_points[1],sample_points[4]],sample_times[4]=sample_times[3]+interval '2 minutes'`)
  const block = await get()
  assert.deepEqual(block.legs.map(l=>l.kind),['vehicular','vehicular','walking'])
  assert.deepEqual(block.legs.map(l=>l.distance_meters),[100,300,100])
  assert.deepEqual(block.legs[1].geometry.coordinates, [1,2,3,0].map(i=>raw.samples[i].coordinates))

  // Interior snaps on a one-way street also respect the direction of travel.
  await db.query(`UPDATE v_user_trips SET sample_points=ARRAY[
    ST_Translate(sample_points[1],2,5),ST_Translate(sample_points[1],2,95),
    ST_Translate(sample_points[1],2,5),ST_Translate(sample_points[1],2,95)],
    sample_times[4]=sample_times[3]+interval '20 seconds'`)
  const partial = await get()
  assert.deepEqual(partial.legs.slice(0,2).map(l=>l.distance_meters),[90,310])
  await db.query(`DELETE FROM drive_edges WHERE source=4 AND target=3`)
  const disconnected = await get()
  assert.equal(disconnected.legs[1].kind,'unmatched_vehicle')
  assert.deepEqual(disconnected.legs[1].geometry.coordinates,disconnected.samples.slice(1,3).map(s=>s.coordinates))
})

test('vehicle snaps prefer the direction of travel between parallel one-way roads', databaseTest, async t => {
  const { db, get } = await routingFixture(t)
  // The closest carriageway runs north, but the phone moves south.
  await db.query(`INSERT INTO drive_nodes SELECT id, geom FROM walk_nodes WHERE id IN (1,2);
    INSERT INTO drive_nodes SELECT id+2,ST_Translate(geom,10,0) FROM walk_nodes WHERE id IN (1,2);
    INSERT INTO drive_edges
    SELECT a.id,a.id,b.id,100,ST_MakeLine(a.geom,b.geom),-1
      FROM drive_nodes a,drive_nodes b WHERE (a.id,b.id) IN ((1,2),(4,3));
    UPDATE v_user_trips SET sample_points=ARRAY(
      SELECT ST_Translate(sample_points[1],2,y) FROM generate_series(80,20,-20) AS y),
      sample_times=ARRAY(SELECT now()+i*interval '10 seconds' FROM generate_series(1,4) AS i)`)
  const south = await get()
  assert.deepEqual(south.legs.map(l=>l.kind),Array(3).fill('vehicular'))
  assert.deepEqual(south.legs.map(l=>l.distance_meters),[20,20,20])
  assert.ok(south.legs[0].geometry.coordinates[0][0] > south.samples[0].coordinates[0])
})
