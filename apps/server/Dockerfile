# Utiliser l'image officielle Bun
FROM oven/bun:1

WORKDIR /app

# COPY root package files for workspace install
COPY package.json bun.lock ./
COPY packages ./packages

# COPY app specific files
COPY apps/server/package.json ./apps/server/

# Install dependencies from root
RUN bun install

# Copy source code
COPY apps/server ./apps/server

# Work in the app directory
WORKDIR /app/apps/server

EXPOSE 3002

CMD ["bun", "run", "src/index.ts"]
