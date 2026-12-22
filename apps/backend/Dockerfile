# Stage 1: production dependencies only
FROM oven/bun:1-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY packages ./packages
COPY apps/backend/package.json ./apps/backend/
RUN bun install --production

# Stage 2: runtime image without the package manager cache
FROM oven/bun:1-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app ./
COPY apps/backend ./apps/backend
WORKDIR /app/apps/backend
EXPOSE 3001
CMD ["bun", "run", "src/index.ts"]
