FROM node:22-slim
ARG VERSION=dev
LABEL org.opencontainers.image.source="https://github.com/Debcharon/tg-ai-autoreply" \
      org.opencontainers.image.description="Telegram Business AI 自动回复机器人" \
      org.opencontainers.image.version="${VERSION}"
WORKDIR /app
ENV APP_VERSION=${VERSION} \
    NODE_ENV=production \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning \
    SQLITE_PATH=/app/data/bot.db
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src
VOLUME /app/data
CMD ["npx", "tsx", "src/dev.ts"]
