import type { Static } from "@sinclair/typebox";
import type { AnalysisSchema } from "./schema.js";
import type { Pool } from "pg";
import type {
  CoPresence,
  TripRangeQuery,
  DateQuery,
  DwellPoint,
  LatestPosition,
  PlaybackPoint,
  SpeedSegment,
  TripSummary,
  UserSummary
} from "./schema.js";
import {
  coPresenceSql,
  dwellPointsSql,
  latestPositionsSql,
  latestOverlapSql,
  listUserTripsSql,
  listUsersSql,
  playbackSql,
  tripRouteSql,
  trajectoryAnalysisSql,
  speedProfileSql
} from "./sql.js";

export async function listUsers(db: Pool): Promise<UserSummary[]> {
  const { rows } = await db.query<UserSummary>(listUsersSql);
  return rows;
}

export async function listLatestPositions(db: Pool): Promise<LatestPosition[]> {
  const { rows } = await db.query<LatestPosition>(latestPositionsSql);
  return rows;
}

export async function listUserTrips(
  db: Pool,
  userId: string,
  query: TripRangeQuery = {}
): Promise<TripSummary[]> {
  const { rows } = await db.query<TripSummary>(listUserTripsSql, [
    userId, query.from ?? null, query.to ?? null,
    query.bbox?.split(",").map(Number) ?? null
  ]);
  return rows;
}

export async function getSpeedProfile(
  db: Pool,
  userId: string,
  query: DateQuery
): Promise<SpeedSegment[]> {
  const { rows } = await db.query<SpeedSegment>(speedProfileSql, [
    userId,
    query.date ?? null,
    query.tripId ?? null
  ]);
  return rows;
}

export async function getTripRoute(db: Pool, userId: string, tripId: string) {
  const { rows } = await db.query(tripRouteSql, [userId, tripId]);
  return rows[0];
}

export async function getLatestOverlap(db: Pool) {
  const { rows } = await db.query<{ timestamp: Date | null }>(latestOverlapSql);
  return rows[0];
}

export async function getCoPresence(
  db: Pool,
  timestamp: string,
  radius: number
): Promise<CoPresence[]> {
  const { rows } = await db.query<CoPresence>(coPresenceSql, [
    timestamp,
    radius
  ]);
  return rows;
}

export async function getPlayback(
  db: Pool,
  userId: string,
  start: string,
  end: string,
  step: number,
  tripId?: string
): Promise<PlaybackPoint[]> {
  const { rows } = await db.query<PlaybackPoint>(playbackSql, [
    userId,
    start,
    end,
    step,
    tripId ?? null
  ]);
  return rows;
}

export async function getDwellPoints(
  db: Pool,
  userId: string,
  eps: number,
  minMinutes: number
): Promise<DwellPoint[]> {
  const { rows } = await db.query<DwellPoint>(dwellPointsSql, [
    userId,
    eps,
    minMinutes
  ]);
  return rows;
}
export async function analyzeTrips(db: Pool, filters: Static<typeof AnalysisSchema>) {
  const { users, start, end, bbox } = filters;
  const { rows } = await db.query(trajectoryAnalysisSql, [
    users, start ?? null, end ?? null, bbox?.split(",").map(Number) ?? null
  ]);
  return rows;
}
