# ls-api — chạy gas-khaosat.js trên Postgres. Build từ gốc repo:  docker build -f server/Dockerfile .
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
ENV NODE_ENV=production TZ=Asia/Ho_Chi_Minh
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server/src ./src
COPY server/sql ./sql
COPY server/tools ./tools
COPY server/accounts ./accounts
COPY server/accounts-admin ./accounts-admin
COPY gas-khaosat.js ./gas/gas-khaosat.js
COPY src/core/perms.js ./gas/perms.js
ARG REVISION=unknown
LABEL org.opencontainers.image.revision=$REVISION org.opencontainers.image.title=ls-api org.opencontainers.image.description="ls-api + sheet-import + accounts-admin"
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "src/main.js"]
