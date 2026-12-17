# Pier: small image. Node comes from the official image (pinned version) without npm, yarn
# and corepack; the runtime is Alpine with libstdc++ and libatomic (needed by Node 26).
# Check and raise the versions and digests before every release (Dependabot proposes updates).
FROM docker.io/library/node:26.15.1-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS node

FROM docker.io/library/alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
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
