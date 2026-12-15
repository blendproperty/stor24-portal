FROM node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor/braces ./vendor/braces
COPY vendor/minimatch-compat ./vendor/minimatch-compat
RUN npm ci

FROM node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53 AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run db:generate && npm run build

FROM dependencies AS migrator
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY scripts/migrate-with-owner.mjs ./scripts/migrate-with-owner.mjs
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53 AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/docs/STOR24_*_TRAINING.html ./docs/
COPY --from=builder --chown=nextjs:nodejs /app/private/staff-training ./private/staff-training
COPY --from=builder --chown=nextjs:nodejs /app/scripts/check-runtime-db-credential-isolation.mjs ./scripts/check-runtime-db-credential-isolation.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/check-runtime-database-role.mjs ./scripts/check-runtime-database-role.mjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
RUN node --input-type=module -e "await import('pg')"
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
