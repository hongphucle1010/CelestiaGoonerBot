# Small always-on image for Azure Container Apps (or any container host).
# Node 24 runs the TypeScript sources directly (type stripping), so there is no build step.
FROM node:24-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

# The process needs no inbound port: it only opens an outbound connection to Discord.
USER node
CMD ["node", "src/main.ts"]
