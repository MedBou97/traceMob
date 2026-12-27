# Keep the PostgreSQL major version compatible with the existing 18 data volume.
FROM mobilitydb/mobilitydb@sha256:8409e3897e2b88561bef4374110c3da5f7ff56838a7745315f1c2f111305dd24
RUN apt-get update && apt-get install -y --no-install-recommends \
    postgresql-${PG_MAJOR}-pgrouting osmium-tool \
    && rm -rf /var/lib/apt/lists/*
