# Static build served by nginx (NV-260). Same Node and pnpm as CI.
FROM node:20-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10.29.3
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# Optional. Vite writes these into the public JS files: never put a secret or a keyed RPC URL here.
ARG VITE_NOX_HUB_URL=""
ARG VITE_NOX_PRODUCT_LINKS=""
ARG VITE_NOX_RPC_URLS=""
ARG VITE_NOX_BATCHTRADE_TOKEN=""
RUN pnpm run build

FROM nginx:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN rm -rf /usr/share/nginx/html/*
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
