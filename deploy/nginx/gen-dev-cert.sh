#!/usr/bin/env sh
# Creates a SELF-SIGNED certificate for local TLS testing. Never use it in production (use a CA-issued certificate there).
#   sh deploy/nginx/gen-dev-cert.sh            ->  deploy/nginx/certs/tls.crt + tls.key
# Browse to https://task.localhost (not plain "localhost"): HSTS then applies to that name only and cannot
# force https onto your other http://localhost:... dev servers.
set -eu
dir="$(cd "$(dirname "$0")" && pwd)/certs"
mkdir -p "$dir"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 \
  -subj "/CN=task.localhost" \
  -addext "subjectAltName=DNS:task.localhost,DNS:localhost,IP:127.0.0.1" \
  -keyout "$dir/tls.key" -out "$dir/tls.crt" 2>/dev/null
chmod 600 "$dir/tls.key"
echo "Wrote $dir/tls.crt and $dir/tls.key (valid 365 days). The key is git-ignored."
