FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir -p data/photos && chown -R node:node data
COPY --from=build /app/public ./public
COPY src ./src
COPY db ./db
COPY scripts ./scripts
USER node
EXPOSE 8080
HEALTHCHECK CMD node -e "fetch('http://localhost:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "src/server/index.js"]
