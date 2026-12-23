# Étape 1 : construction du frontend React
FROM node:22-alpine AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Étape 2 : dépendances backend de production
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Étape 3 : image finale
FROM node:22-alpine
ENV NODE_ENV=production
ENV DATABASE_PATH=/app/data/transfert.db
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY server ./server
COPY --from=client /app/client/dist ./client/dist
RUN mkdir -p /app/data /app/uploads/clients
EXPOSE 3000
CMD ["node", "server/src/index.js"]
