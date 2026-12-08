FROM node:20-slim

# OpenSSL is required by Prisma's query engine on Debian slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy workspace manifest, Prisma schema/seed data, and backend manifests
COPY package.json ./
COPY database ./database
COPY backend/package*.json ./backend/

WORKDIR /app/backend
RUN npm ci --omit=dev

# Copy backend application source and switch back to workspace root
COPY backend/src ./src
WORKDIR /app

ENV NODE_ENV=production

# Railway injects PORT at runtime; server.js binds to process.env.PORT
EXPOSE 5000

CMD ["npm", "run", "start:backend"]
