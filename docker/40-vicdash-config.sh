#!/bin/sh
set -eu

# Generate the browser runtime config before nginx starts. Only the Home
# Assistant token is exposed here; the Grafana token stays in the proxy.
envsubst '${HA_TOKEN}' < /etc/vicdash/config.js.template > /usr/share/nginx/html/config.js
