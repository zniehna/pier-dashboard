# Pier: small image. Node comes from the official image (pinned version) without npm, yarn
# and corepack; the runtime is Alpine with libstdc++ and libatomic (needed by Node 26).
# Check and raise the versions and digests before every release (Dependabot proposes updates).
FROM docker.io/library/node:26.15.0-alpine3.25@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS node

FROM docker.io/library/alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache libstdc++ libatomic \
 && adduser -D -H -u 1000 -s /sbin/nologin pier \
 && mkdir /data && chown pier:pier /data
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY package.json config.default.json ./
COPY server ./server
COPY public ./public
COPY scripts ./scripts
ENV NODE_ENV=production PORT=5005 DATA_DIR=/data
VOLUME /data
EXPOSE 5005
USER pier
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||5005)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/index.js"]
