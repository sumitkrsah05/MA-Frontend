# syntax=docker/dockerfile:1
# Production image for the Swarn team web app (Next.js standalone server on :3000).
#
#   docker build -t swarn-web .
#   docker run -p 3000:3000 swarn-web
#
# NEXT_PUBLIC_SWARN_API is the backend's address as the BROWSER reaches it, and
# it is inlined at build time (changing it means a rebuild). The default, empty,
# means "the same address the page was served from": use it behind a proxy that
# sends /api and /ws to the backend (deploy/). To call a backend on another
# address directly, pass --build-arg NEXT_PUBLIC_SWARN_API=http://host:8765 and
# allow the app's origin in the backend's SWARN_CORS_ORIGINS.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
ARG NEXT_PUBLIC_SWARN_API=
ENV NEXT_PUBLIC_SWARN_API=$NEXT_PUBLIC_SWARN_API
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN addgroup -S nextjs && adduser -S nextjs -G nextjs
COPY --from=build --chown=nextjs:nextjs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nextjs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nextjs /app/public ./public
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
