# syntax=docker/dockerfile:1
# Small always-on image for Azure Container Apps (or any container host).
# Node 24 runs the TypeScript sources directly (type stripping), so there is no build step.
FROM node:24-slim

WORKDIR /app
ENV NODE_ENV=production

# Instagram video previews (src/linkPreview.ts) run yt-dlp, a Python program: install Python
# and a pinned yt-dlp release, checked against its published SHA-256. When Instagram changes
# and previews stop working, bump the version and checksum (release page: SHA2-256SUMS).
RUN apt-get update \
	&& apt-get install -y --no-install-recommends python3 ca-certificates \
	&& rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf --chmod=755 \
	https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp /usr/local/bin/yt-dlp

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

# The process needs no inbound port: it only opens an outbound connection to Discord.
USER node
CMD ["node", "src/main.ts"]
