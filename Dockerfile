# VicDash — production image: the Vite build served by unprivileged nginx.
# Upstream URLs and tokens are injected at container start, so the image (and
# the public layer cache) contain no credentials.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY docker/config.js.template /etc/vicdash/config.js.template
COPY --chmod=0755 docker/40-vicdash-config.sh /docker-entrypoint.d/40-vicdash-config.sh
USER root
RUN chown -R 101:101 /usr/share/nginx/html /etc/nginx/templates
USER 101

ENV GRAFANA_UPSTREAM=http://monitoring-stack-grafana.monitor.svc.cluster.local:80 \
    HA_URL=http://127.0.0.1:8123

EXPOSE 8080
