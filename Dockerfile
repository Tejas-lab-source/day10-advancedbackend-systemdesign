# Step 1: build the dashboard into plain HTML, CSS and JavaScript.
FROM node:26.15.1-alpine AS dashboard
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Step 2: the backend. Node.js runs TypeScript files directly, so there is no build step.
FROM node:26.15.1-alpine
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/src ./src
COPY --from=dashboard /app/frontend/dist /app/frontend/dist
RUN mkdir /data && chown node:node /data
ENV DATA_DIR=/data
USER node
EXPOSE 3000
CMD ["node", "src/server.ts"]
