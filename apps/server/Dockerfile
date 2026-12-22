# Stage 1: production dependencies only
FROM oven/bun:1-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY packages ./packages
COPY apps/server/package.json ./apps/server/
RUN bun install --production

# Stage 2: runtime image without the package manager cache
FROM oven/bun:1-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app ./
COPY apps/server ./apps/server
WORKDIR /app/apps/server
EXPOSE 3002
CMD ["bun", "run", "src/index.ts"]
