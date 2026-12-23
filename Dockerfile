# syntax=docker/dockerfile:1

FROM node:22-slim AS build
WORKDIR /app

RUN corepack enable

# Copy workspace manifests first for better layer caching.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY artifacts/api-server/package.json artifacts/api-server/package.json
COPY artifacts/support-cockpit/package.json artifacts/support-cockpit/package.json
COPY artifacts/outlook-addin/package.json artifacts/outlook-addin/package.json
COPY lib/api-zod/package.json lib/api-zod/package.json
COPY lib/case-companion-ui/package.json lib/case-companion-ui/package.json
COPY lib/api-client-react/package.json lib/api-client-react/package.json
COPY lib/integrations-openai-ai-server/package.json lib/integrations-openai-ai-server/package.json
COPY lib/replit-auth-web/package.json lib/replit-auth-web/package.json
COPY lib/api-spec/package.json lib/api-spec/package.json
COPY lib/db/package.json lib/db/package.json
COPY lib/email-content/package.json lib/email-content/package.json
COPY scripts/package.json scripts/package.json
COPY scripts/preinstall.js scripts/preinstall.js

RUN pnpm install --frozen-lockfile

COPY . .
# artifacts/mockup-sandbox is a Replit-only dev/preview tool, not part of the
# deployed app — excluded via .dockerignore and not referenced below.

RUN pnpm run typecheck
RUN PORT=24980 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/support-cockpit run build
# PUBLIC_APP_ORIGIN and GRAPH_CLIENT_ID must be set as Docker build args/secrets
# (not just runtime env) for the outlook-addin build to generate the real
# send-check manifest instead of its dev-mode warning — see AZURE_DEPLOYMENT.md.
ARG PUBLIC_APP_ORIGIN
ARG GRAPH_CLIENT_ID
RUN PORT=24981 BASE_PATH=/outlook-addin/ NODE_ENV=production \
    PUBLIC_APP_ORIGIN=${PUBLIC_APP_ORIGIN} GRAPH_CLIENT_ID=${GRAPH_CLIENT_ID} \
    pnpm --filter @workspace/outlook-addin run build
RUN NODE_ENV=production pnpm --filter @workspace/api-server run build

# Assemble the single static root served by the API server: support-cockpit
# (the main web app) at the root, outlook-addin under /outlook-addin — its
# manifest (techdesk-outlook.production.xml) hardcodes Office to load the
# task pane from "<domain>/outlook-addin/...", so this base path is fixed by
# the manifest, not a guess.
RUN mkdir -p /app/static/outlook-addin \
    && cp -r artifacts/support-cockpit/dist/public/. /app/static/ \
    && cp -r artifacts/outlook-addin/dist/public/. /app/static/outlook-addin/


FROM node:22-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=24980
ENV STATIC_DIR=/app/public
ENV TZ=UTC

# Copy pnpm dependency store and workspace links.
# Keep original directory structure so symbolic links resolve correctly.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/artifacts/api-server/node_modules ./artifacts/api-server/node_modules

# Copy API server build output and package manifest.
COPY --from=build /app/artifacts/api-server/dist ./artifacts/api-server/dist
COPY --from=build /app/artifacts/api-server/package.json ./artifacts/api-server/package.json

# Copy production static assets.
COPY --from=build /app/static ./public

EXPOSE 24980

CMD ["node", "artifacts/api-server/dist/index.mjs"]

