FROM postgres:18-trixie AS pgtools
RUN mkdir /tools && cp /usr/lib/postgresql/18/bin/pg_dump /usr/lib/postgresql/18/bin/pg_restore /usr/lib/postgresql/18/bin/psql /tools/ \
    && cp -L /usr/lib/*/libpq.so.5 /tools/libpq.so.5

FROM node:24-trixie-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS build
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci --include=dev && npm run db:generate
COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends libpq5 liblz4-1 libzstd1 libreadline8t64 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=pgtools /tools/libpq.so.5 /usr/local/lib/
COPY --from=pgtools /tools/pg_dump /tools/pg_restore /tools/psql /usr/local/bin/
RUN ldconfig && pg_dump --version && pg_restore --version && psql --version
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./
COPY scripts/init-production.mjs ./scripts/
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
