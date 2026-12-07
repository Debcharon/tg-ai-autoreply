FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning \
    SQLITE_PATH=/app/data/bot.db
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src
VOLUME /app/data
CMD ["npx", "tsx", "src/dev.ts"]
