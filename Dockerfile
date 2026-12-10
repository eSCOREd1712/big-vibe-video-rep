# --- stage 1: сборка фронтенда ---
FROM node:22-alpine AS build
WORKDIR /app/frontend

COPY apps/frontend/package.json apps/frontend/package-lock.json ./
RUN npm ci

COPY apps/frontend/ ./
RUN npm run build

# --- stage 2: единый образ: backend (node) + собранный фронтенд ---
# Node-сервер раздаёт статику и API:
#   /api/* -> backend, всё остальное -> SPA (index.html)
FROM node:22-alpine
WORKDIR /app

ENV PORT=3000 \
    HOST=0.0.0.0 \
    DB_PATH=/app/data/todo.db \
    NODE_ENV=production

COPY apps/backend/src/ ./src
COPY --from=build /app/frontend/dist/ ./dist

# каталог базы данных (монтируется как volume в docker-compose)
RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 3000

CMD ["node", "src/server.js"]
