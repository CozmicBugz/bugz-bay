FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js protocol.js looks.js store.js ./
COPY tools/debug-client.html ./tools/debug-client.html
ENV PORT=8787
# characters and the gem ledger are written here: mount a folder that survives the container
RUN mkdir -p /data && chown node:node /data
ENV DATA_DIR=/data
VOLUME /data
EXPOSE 8787
USER node
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/health || exit 1
CMD ["node", "server.js"]
