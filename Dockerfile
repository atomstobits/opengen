# syntax=docker/dockerfile:1
ARG OPENGEN_EDITION=oss

FROM node:22-bookworm-slim AS source
ARG OPENGEN_EDITION=oss
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV OPENGEN_EDITION=${OPENGEN_EDITION}
RUN set -eu; \
  if [ "$OPENGEN_EDITION" != "oss" ]; then \
    echo "Unsupported OPENGEN_EDITION: $OPENGEN_EDITION (standalone OSS image only supports oss)." >&2; \
    exit 1; \
  fi
COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
COPY tsconfig.json LICENSE NOTICE ./
RUN npm ci

FROM source AS web-build
RUN npm run build --workspace @media-router/web && chown -R node:node /app/apps/web/.next

FROM web-build AS web
ENV NODE_ENV=production
USER node
EXPOSE 4320
CMD ["npm", "exec", "--workspace", "@media-router/web", "--", "next", "start", "--hostname", "0.0.0.0", "--port", "4320"]

# API and worker run the same TypeScript core; no frontend build or secret is needed.
FROM source AS server
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
USER node
EXPOSE 4310
CMD ["node", "--env-file-if-exists=.env", "--import", "tsx", "apps/server/src/index.ts"]
