import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  AnalyticsArrayResponseSchema,
  AnalysisSchema,
  CoPresenceQuery,
  CoPresenceQuerySchema,
  TripRangeQuery,
  TripRangeQuerySchema,
  DateQuery,
  DateQuerySchema,
  RouteParamsSchema,
  DwellQuery,
  DwellQuerySchema,
  ErrorSchema,
  validBounds,
  isValidDate,
  isValidIsoTimestamp,
  PlaybackQuery,
  PlaybackQuerySchema,
  UserParams,
  UserParamsSchema
} from "./schema.js";
import {
  getCoPresence,
  analyzeTrips,
  getLatestOverlap,
  getDwellPoints,
  getPlayback,
  getSpeedProfile,
  getTripRoute,
  listLatestPositions,
  listUserTrips,
  listUsers
} from "./services.js";

export const analyticsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post("/trajectory-analysis", { schema: { body: AnalysisSchema } }, async (request, reply) => {
    const { start, end, bbox } = request.body;
    for (const value of [start, end]) {
      if (value !== undefined && (!isValidIsoTimestamp(value) || value.startsWith("0000"))) {
        return reply.status(400).send({ error: "Use valid timestamps with a time zone." });
      }
    }
    if (start && end && Date.parse(start) > Date.parse(end)) {
      return reply.status(400).send({ error: "Start must precede end." });
    }
    if (bbox !== undefined && (!validBounds(bbox) ||
        bbox.split(",").some((v, i) => i % 2 === 1 && Math.abs(Number(v)) > 85.051129))) {
      return reply.status(400).send({ error: "Invalid map rectangle." });
    }
    if (!app.db) return reply.status(503).send({ error: "Database is unavailable" });
    return analyzeTrips(app.db, request.body);
  });

  app.get(
    "/users",
    {
      schema: {
        response: {
          200: AnalyticsArrayResponseSchema,
          503: ErrorSchema
        }
      }
    },
    async (_request, reply) => {
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return listUsers(app.db);
    }
  );

  app.get(
    "/users/latest",
    {
      schema: {
        response: {
          200: AnalyticsArrayResponseSchema,
          503: ErrorSchema
        }
      }
    },
    async (_request, reply) => {
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return listLatestPositions(app.db);
    }
  );

  app.get<{ Params: UserParams; Querystring: TripRangeQuery }>(
    "/users/:userId/trips",
    {
      schema: {
        params: UserParamsSchema,
        querystring: TripRangeQuerySchema,
        response: {
          200: AnalyticsArrayResponseSchema,
          400: ErrorSchema,
          503: ErrorSchema
        }
      }
    },
    async (request, reply) => {
      const { from, to, bbox } = request.query;
      if (bbox !== undefined && !validBounds(bbox)) {
        return reply.status(400).send({ error: "Expected bbox in west,south,east,north order" });
      }
      for (const date of [from, to]) {
        if (date !== undefined && (date.startsWith("0000") || !isValidDate(date))) {
          return reply.status(400).send({ error: "Use valid YYYY-MM-DD dates" });
        }
      }
      if (from && to && from > to) {
        return reply.status(400).send({ error: "from must be on or before to" });
      }
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return listUserTrips(app.db, request.params.userId, request.query);
    }
  );

  app.get(
    "/users/:userId/trips/:tripId/route",
    { schema: { params: RouteParamsSchema } },
    async (request, reply) => {
      if (!app.db) return reply.status(503).send({ error: "Database is unavailable" });
      const { userId, tripId } = request.params;
      const result = await getTripRoute(app.db, userId, tripId);
      if (!result) return reply.status(404).send({ error: "Trip not found" });
      return result;
    }
  );

  app.get<{ Params: UserParams; Querystring: DateQuery }>(
    "/users/:userId/speed-profile",
    {
      schema: {
        params: UserParamsSchema,
        querystring: DateQuerySchema,
        response: {
          200: AnalyticsArrayResponseSchema,
          400: ErrorSchema,
          503: ErrorSchema
        }
      }
    },
    async (request, reply) => {
      if (request.query.date && !isValidDate(request.query.date)) {
        return reply
          .status(400)
          .send({ error: "date must be a valid YYYY-MM-DD date" });
      }
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return getSpeedProfile(app.db, request.params.userId, request.query);
    }
  );

  app.get("/co-presence/latest-overlap", async (_request, reply) => {
    if (!app.db) {
      return reply.status(503).send({ error: "Database is unavailable" });
    }
    return getLatestOverlap(app.db);
  });

  app.get<{ Querystring: CoPresenceQuery }>(
    "/co-presence",
    {
      schema: {
        querystring: CoPresenceQuerySchema,
        response: {
          200: AnalyticsArrayResponseSchema,
          400: ErrorSchema,
          503: ErrorSchema
        }
      }
    },
    async (request, reply) => {
      if (!isValidIsoTimestamp(request.query.timestamp)) {
        return reply
          .status(400)
          .send({ error: "timestamp must be a valid ISO timestamp" });
      }
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return getCoPresence(
        app.db,
        request.query.timestamp,
        request.query.radius ?? 100
      );
    }
  );

  app.get<{ Params: UserParams; Querystring: PlaybackQuery }>(
    "/users/:userId/playback",
    {
      schema: {
        params: UserParamsSchema,
        querystring: PlaybackQuerySchema,
        response: {
          200: AnalyticsArrayResponseSchema,
          400: ErrorSchema,
          503: ErrorSchema
        }
      }
    },
    async (request, reply) => {
      if (
        !isValidIsoTimestamp(request.query.start) ||
        !isValidIsoTimestamp(request.query.end)
      ) {
        return reply
          .status(400)
          .send({ error: "start and end must be valid ISO timestamps" });
      }
      if (Date.parse(request.query.start) > Date.parse(request.query.end)) {
        return reply
          .status(400)
          .send({ error: "start must be before or equal to end" });
      }
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return getPlayback(
        app.db,
        request.params.userId,
        request.query.start,
        request.query.end,
        request.query.step ?? 5,
        request.query.tripId
      );
    }
  );

  app.get<{ Params: UserParams; Querystring: DwellQuery }>(
    "/users/:userId/dwell-points",
    {
      schema: {
        params: UserParamsSchema,
        querystring: DwellQuerySchema,
        response: {
          200: AnalyticsArrayResponseSchema,
          503: ErrorSchema
        }
      }
    },
    async (request, reply) => {
      if (!app.db) {
        return reply.status(503).send({ error: "Database is unavailable" });
      }
      return getDwellPoints(
        app.db,
        request.params.userId,
        request.query.eps ?? 100,
        request.query.minMinutes ?? 5
      );
    }
  );
};