# Railway image for the API. The Playwright base image already has Chromium and its system libraries,
# matching the playwright version in package.json (1.64.1).
FROM mcr.microsoft.com/playwright:v1.64.1-noble

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Railway sets PORT; the server reads it.
CMD ["node", "dist/server.js"]
