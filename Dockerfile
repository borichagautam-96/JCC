# ─────────────────────────────────────────────────────────────────────────────
# Stage 1: Build the frontend
# ─────────────────────────────────────────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

COPY package*.json ./

# --ignore-scripts skips native module compilation (e.g. better-sqlite3). The
# frontend build (Vite) is pure JS and never runs better-sqlite3, so there's no
# need to compile it here — this avoids needing a compiler in the builder stage.
RUN npm config set registry https://registry.npmjs.org/ \
    && npm config set fetch-retries 5 \
    && npm config set fetch-retry-factor 10 \
    && npm config set fetch-retry-mintimeout 20000 \
    && npm config set fetch-retry-maxtimeout 120000 \
    && npm ci --ignore-scripts

COPY . .
RUN npm run build

# ─────────────────────────────────────────────────────────────────────────────
# Stage 2: Production runtime
#
# ✅ Zero apt-get installs  — avoids corporate proxy blocking .deb downloads
# ✅ No eclipse-temurin     — avoids HTTP-only Docker registry mirror issues
# ✅ No nginx               — Node.js already serves static files via
#                             express.static('../dist') in server/index.js
#
# Java / @opendataloader/pdf:
#   The server wraps extractPdfWithOpenDataLoader() in try/catch (jcc.js).
#   When Java is absent the error is caught and the request falls through
#   automatically to the pure-JavaScript pdfjs geometric parser — no Java
#   required in production Docker containers.
# ─────────────────────────────────────────────────────────────────────────────
FROM node:20-slim

WORKDIR /app

# ── Install system dependencies ─────────────────────────────────────────────
# • openjdk-17-jre-headless : @opendataloader/pdf JAR (Java 11 bytecode, needs Java 11+)
# • poppler-utils           : pdftoppm — converts ANY PDF page to a PNG image
#                             (the only reliable way to OCR scanned/image-based PDFs)
# • tesseract-ocr           : Tesseract OCR native binary for server-side OCR fallback
# • python3 / make / g++    : toolchain to COMPILE better-sqlite3 from source when no
#                             prebuilt binary is available for this platform.
RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends \
        openjdk-17-jre-headless \
        poppler-utils \
        tesseract-ocr \
        python3 \
        make \
        g++ \
    && rm -rf /var/lib/apt/lists/*

# Install production Node.js dependencies only
COPY package*.json ./
RUN npm config set registry https://registry.npmjs.org/ \
    && npm config set fetch-retries 5 \
    && npm config set fetch-retry-factor 10 \
    && npm config set fetch-retry-mintimeout 20000 \
    && npm config set fetch-retry-maxtimeout 120000 \
    && npm ci --omit=dev

# Copy built React frontend from builder stage
COPY --from=builder /app/dist ./dist

# Copy public assets into dist
COPY --from=builder /app/public ./dist

# Copy source assets (images, logos) for runtime access
COPY --from=builder /app/src/assets ./src/assets

# Copy server code
COPY server ./server

# Create the persistent data directory + a seed directory.
RUN mkdir -p /app/data /app/seed

# Bundle a SEED database holding users and vendors ONLY. The startup CMD copies it
# into /app/data on the FIRST run (when the mounted volume has no database yet). On
# every later start/redeploy the existing live database is left untouched.
#
# It is stripped here, on every build, so purchase orders or claims left in
# database.clean.db can't travel in the tar. The source file is only mounted for
# this step, so the unstripped copy is not stored in any image layer.
RUN --mount=type=bind,source=database.clean.db,target=/tmp/seed-source.db \
    cp /tmp/seed-source.db /app/seed/database.db \
    && DB_PATH=/app/seed/database.db node server/clear_operational_data.js

# Fallback symlink only used if DB_PATH is unset (compose sets DB_PATH=/app/data/database.db).
RUN ln -s /app/data/database.db /app/database.db || true

# Empty upload folders. Files uploaded on this machine are never packed into the image.
RUN mkdir -p uploads/vouchers uploads/print-jobs uploads/letters uploads/customer-files uploads/temp

# Copy environment file
COPY .env /app/.env

# ── CRITICAL: Patch .env for container runtime ────────────────────────────────
# The .env file has PORT=8032 (dev setting). Inside the container the server MUST
# bind to port 8033 (the EXPOSE port). Without this patch, Node.js reads PORT=8032
# from .env and binds there, but Docker maps host→8033→container:8033 where NOTHING
# is listening → ERR_EMPTY_RESPONSE.
#
# APP_BASE_URL is deliberately NOT patched here. It is the address people type into
# their browser, not an address inside the container — pinning it to localhost made
# every emailed approval link point at the recipient's own machine. It is stripped
# from .env instead, so the value passed by docker-compose / `docker run -e` wins.
RUN sed -i 's/^PORT=.*/PORT=8033/' /app/.env \
    && sed -i '/^APP_BASE_URL=/d' /app/.env


# Create required runtime directories
RUN mkdir -p server/uploads server/temp

# Symlink server/uploads to the persistent /app/uploads volume
RUN rm -rf server/uploads && ln -s /app/uploads /app/server/uploads

# Persistent volumes
VOLUME ["/app/data", "/app/uploads"]

# Node.js serves EVERYTHING on this port:
#  - React static files  → express.static('../dist')  (server/index.js:54)
#  - All /api/* routes   → Express router
#  - SPA fallback        → app.get('*')               (server/index.js:91)
EXPOSE 8033

ENV NODE_ENV=production

# Health check using Node.js http module (no wget/curl needed)
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
    CMD node -e "require('http').get('http://localhost:8033/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

# ── CRITICAL PORT FIX ─────────────────────────────────────────────────────────
# Node.js --env-file overrides Docker ENV variables — .env PORT=8032 wins over
# ENV PORT=8033. Fix: patch .env at container STARTUP so node reads PORT=8033.
# APP_BASE_URL is removed from .env rather than rewritten, because --env-file wins
# over Docker ENV: leaving any value in the file would silently beat the one the
# operator set with -e / docker-compose, which is exactly the bug this fixes.
CMD ["sh", "-c", "if [ ! -s /app/data/database.db ]; then echo 'First run: seeding database (users/vendors)...'; cp /app/seed/database.db /app/data/database.db; fi; sed -i 's/^PORT=.*/PORT=8033/' /app/.env && sed -i '/^APP_BASE_URL=/d' /app/.env && if [ -z \"$APP_BASE_URL\" ]; then echo 'WARNING: APP_BASE_URL is not set. Emailed approval links will not work. Set it in docker-compose.yml to the address users reach this server on.'; fi && node --env-file=/app/.env /app/server/index.js"]

