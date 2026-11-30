#!/usr/bin/env sh
# Checks a running deployment against the I-02 requirements.
#   sh deploy/verify-tls.sh task.localhost        (host name; ports 80/443)
#   CURL_OPTS=-k sh deploy/verify-tls.sh ...      (-k only for the self-signed dev certificate)
set -u
host="${1:?usage: verify-tls.sh <host>}"
fail=0
ok()  { printf 'PASS  %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
CURL="curl -s ${CURL_OPTS:-} --resolve $host:443:127.0.0.1 --resolve $host:80:127.0.0.1"

code=$($CURL -o /dev/null -w '%{http_code} %{redirect_url}' "http://$host/some/page")
case "$code" in "301 https://$host/some/page") ok "http redirects to https (301)";; *) bad "http did not redirect: $code";; esac

openssl s_client -connect 127.0.0.1:443 -servername "$host" -tls1_3 </dev/null 2>/dev/null | grep -q "TLSv1.3" && ok "TLS 1.3 is negotiated" || bad "TLS 1.3 not negotiated"
for v in tls1_2 tls1_1 tls1; do
  if openssl s_client -connect 127.0.0.1:443 -servername "$host" -$v </dev/null 2>&1 | grep -q "Cipher is [A-Za-z0-9_-]\{6,\}"; then bad "$v is accepted"; else ok "$v is refused"; fi
done

hdrs=$($CURL -D - -o /dev/null "https://$host/")
echo "$hdrs" | grep -qi '^strict-transport-security: max-age=[0-9]\{7,\}' && ok "HSTS header present" || bad "HSTS header missing"
echo "$hdrs" | grep -qi '^x-content-type-options: nosniff' && ok "nosniff on the app" || bad "nosniff missing"
echo "$hdrs" | grep -qi '^server: nginx/' && bad "nginx version is advertised" || ok "nginx version hidden"

[ "$($CURL -o /dev/null -w '%{http_code}' "https://$host/health")" = 200 ] && ok "/health reaches the backend over https" || bad "/health not reachable"
[ "$($CURL -o /dev/null -w '%{http_code}' "https://$host/queue")" = 200 ] && ok "client-side route falls back to the app" || bad "SPA fallback broken"
[ "$($CURL -o /dev/null -w '%{http_code}' "https://$host/api/v1/tickets")" = 401 ] && ok "API is proxied (401 without a token)" || bad "API not proxied"

exit $fail
