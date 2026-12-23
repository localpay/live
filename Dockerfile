FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY apps ./apps
COPY services ./services
COPY docs/MEDIAPIPE-LICENSE.txt docs/MEDIAPIPE-NOTICE.txt ./docs/
RUN mkdir -p /data && chown -R node:node /data /app
USER node
ENV DATA_DIR=/data PORT=8080 BIND_HOST=0.0.0.0 AUTH_BIND=0.0.0.0 AUTH_PORT=9001
EXPOSE 8080
CMD ["node","apps/api/server.mjs"]
