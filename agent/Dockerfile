FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node server.js ./
COPY --chown=node:node data/ ./data/
RUN mkdir -p /app/data/markers /app/data/audit && chown -R node:node /app/data
USER node
EXPOSE 8080
CMD ["node", "server.js"]
