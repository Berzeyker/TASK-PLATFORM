# TLS (I-02)

```
browser ──HTTPS (TLS 1.3)──▶ nginx :443 ──plain HTTP──▶ backend :3000 ──TLS (sslmode=require)──▶ Neon
                              │  serves the built SPA
                              └─ :80 only redirects to https
```

## The decision: plain HTTP inside the Docker network

Encryption stops at Nginx; the hop from Nginx to the backend (and later to the AI service) is **not** encrypted.

**Why this is acceptable here:** everything runs on one host, on a private Docker bridge network that only the containers share.
Only the Nginx container publishes ports (80, 443); the backend and the AI service are *not* published, so nothing outside the
host can reach them. The database leg already leaves the host and is TLS (`sslmode=require` to Neon). Terminating once keeps
certificates, renewals and TLS settings in a single place.

**Rules that make it true:** never add `ports:` to the backend or AI service (use `expose` or nothing); set `TRUST_PROXY=1` on the
backend; never use the plain-HTTP port for anything but the redirect.

**When to revisit:** the moment backend and Nginx run on different hosts, in Kubernetes, or on a shared network: then encrypt
that hop too (mTLS or a service mesh), or put them back on one private network.

## Files

| File | Purpose |
|---|---|
| `nginx/default.conf` | The server blocks. Mount as `/etc/nginx/conf.d/default.conf` in the official nginx image (**1.25.1+**, for `http2 on;`). |
| `nginx/gen-dev-cert.sh` | Self-signed certificate for local testing (`task.localhost`). Output is git-ignored. |
| `verify-tls.sh` | Checks a running deployment (11 checks). |

## What the config does

- **TLS 1.3 only** (NFR-01). TLS 1.2 and older get a protocol-version alert. Session tickets off.
- **HSTS** (2 years, includeSubDomains), `nosniff`, `X-Frame-Options`, `Referrer-Policy`; server version hidden.
- **Port 80 redirects** everything to https (plus `/nginx-health` for the container health check).
- `/api/` and `/health` proxy to `backend:3000`. **`X-Forwarded-For` is *set* to the real client address, not appended**, so a client cannot
  forge it. With `TRUST_PROXY=1` the backend then rate-limits and logs the true client.
- Upload size: `client_max_body_size 11m` (the API enforces the real 10 MB limit).
- The SPA is served from `/usr/share/nginx/html`; unknown paths fall back to `index.html` (client-side routes like `/queue`); `/assets/*` is cached for a year.
- No CSP header yet: add one once the frontend's external resources (fonts, images) are final.

## Wiring it up (Compose sketch, finished in I-01)

```yaml
services:
  backend:
    build: ./backend
    expose: ["3000"]                     # NOT "ports": only nginx is reachable from outside
    environment:
      TRUST_PROXY: "1"
      CORS_ORIGIN: "https://task.example.edu"      # only needed if something other than nginx calls the API from a browser
      ENCRYPTION_KEY: ${ENCRYPTION_KEY}            # from the environment or a secret, never from the repo
      JWT_SECRET: ${JWT_SECRET}
      DATABASE_URL: ${DATABASE_URL}
      DIRECT_URL: ${DIRECT_URL}
  nginx:
    image: nginx:1.27-alpine
    ports: ["80:80", "443:443"]
    depends_on: [backend]
    volumes:
      - ./deploy/nginx/default.conf:/etc/nginx/conf.d/default.conf:ro
      - ./deploy/nginx/certs:/etc/nginx/certs:ro
      - ./task-dashboard/dist:/usr/share/nginx/html:ro
```

Build the frontend for same-origin use: `VITE_API_URL= npm run build` (an empty value makes API calls relative, `/api/v1/...`; the default
`http://localhost:3000` would be blocked as mixed content on an https page).

## Certificates

- **Local:** `sh deploy/nginx/gen-dev-cert.sh`, then browse to `https://task.localhost` (not plain `localhost`: HSTS then binds to that name and cannot force https onto your other `http://localhost:...` dev servers). Expect a browser warning.
- **Production:** a CA-issued certificate (Let's Encrypt via certbot, or the institution's CA) as `tls.crt` (full chain) and `tls.key`. Renew before expiry and reload nginx.
- Do not submit the domain to the HSTS preload list until you are sure every subdomain will always serve https.

## Verified

Run for real in the build sandbox (nginx 1.24 with the older `listen ... http2` spelling, otherwise this exact config) in front of the actual backend code
and the built frontend: all 11 `verify-tls.sh` checks pass; TLS 1.2 is refused; a browser logged in as an agent over https with every API call same-origin, deep links and hard reloads working, no console errors;
31 logins with a forged `X-Forwarded-For` all landed in one rate-limit bucket; a 12 MB body is rejected by nginx and a 10 MB body reaches the backend.
Not run here: the Docker image itself and a CA-issued certificate.
