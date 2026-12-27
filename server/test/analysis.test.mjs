import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import Fastify from 'fastify'
import { analyticsRoutes } from '../dist/modules/analytics/routes.js'

const url = '/trajectory-analysis'
test('analysis rejects empty selections, reversed times and malformed rectangles', async t => {
  const app = Fastify()
  t.after(() => app.close())
  app.register(analyticsRoutes)
  for (const extra of [{users:[]}, {bbox:'1,2,3,1'}, {start:'bad'},
    {start:'2026-01-01T11:00:00Z',end:'2026-01-01T10:00:00Z'}]) {
    assert.equal((await app.inject({method:'POST',url,payload:{users:['A'],...extra}})).statusCode,400)
  }
})

test('MobilityDB clips multiple people in time and space without bridging re-entry', {
  skip: !process.env.TEST_DATABASE_URL
}, async t => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL})
  await db.connect()
  const app = Fastify()
  t.after(async () => { await app.close(); await db.end() })
  app.decorate('db', db)
  app.register(analyticsRoutes)
  await db.query(`CREATE TEMP VIEW v_user_trips AS
    WITH pts AS (SELECT user_id, timestamptz '2026-01-01 09:00Z'+i*interval '10 minutes' ts,
      ST_SetSRID(ST_Point(x,y),3857) pt
      FROM (VALUES ('A',0),('B',1),('C',2000)) users(user_id,y)
      CROSS JOIN (VALUES (0,0),(1,1000),(2,0),(3,-1000)) fixes(i,x))
    SELECT user_id, '1' trip_id,min(ts) start_time,max(ts) end_time,
      tgeompointSeq(array_agg(tgeompoint(pt,ts) ORDER BY ts)) trajectory_metric
    FROM pts GROUP BY user_id`)
  const get = async filters => {
    const r=await app.inject({method:'POST',url,payload:{users:['A','B','C'],...filters}})
    assert.equal(r.statusCode,200,r.body)
    return r.json()
  }
  assert.equal((await get({})).length,3)
  const rows=await get({bbox:'-0.005,-0.005,0.005,0.005',start:'2026-01-01T12:02:00+03:00',end:'2026-01-01T12:22:00+03:00'})
  assert.deepEqual(rows.map(r=>r.user_id),['A','A','B','B'])
  assert.equal(rows[0].start_time,'2026-01-01T09:02:00.000Z')
  assert.equal(rows[1].end_time,'2026-01-01T09:22:00.000Z')
  assert(rows[0].end_time < rows[1].start_time)
  for(const row of rows) for(const [x,y] of row.geojson.coordinates) {
    assert(Math.abs(x)<=0.005001 && Math.abs(y)<=0.005001)
  }
  assert.equal((await get({users:['A'],start:'2026-01-01T10:00:00Z'})).length,0)
})
