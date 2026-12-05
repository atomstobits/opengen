# syntax=docker/dockerfile:1
ARG OPENGEN_EDITION=oss

FROM node:22-bookworm-slim AS context
WORKDIR /context
COPY . .

FROM node:22-bookworm-slim AS source
ARG OPENGEN_EDITION=oss
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV OPENGEN_EDITION=${OPENGEN_EDITION}
COPY --from=context /context/package.json /context/package-lock.json ./
COPY --from=context /context/apps ./apps
COPY --from=context /context/packages ./packages
COPY --from=context /context/scripts ./scripts
COPY --from=context /context/tsconfig.json /context/LICENSE /context/NOTICE ./
RUN --mount=from=context,source=/context,target=/ctx \
  set -eu; \
  case "$OPENGEN_EDITION" in \
    oss|ee) ;; \
    *) echo "Unsupported OPENGEN_EDITION: $OPENGEN_EDITION (expected oss or ee)." >&2; exit 1 ;; \
  esac; \
  if [ "$OPENGEN_EDITION" = "ee" ] && [ ! -d /ctx/ee ]; then \
    echo "OPENGEN_EDITION=ee requires the ee/ directory." >&2; \
    exit 1; \
  fi; \
  if [ -d /ctx/ee ]; then \
    cp -a /ctx/ee ./ee; \
  fi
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
CMD ["sh", "-c", "if [ \"${OPENGEN_EDITION:-oss}\" = \"ee\" ]; then exec npm run start --workspace @opengen/ee-server; else exec npm run dev:api; fi"]
