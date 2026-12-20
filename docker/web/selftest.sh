#!/bin/sh
# The browser's network test (design: S13). Runs on the same network as the browser, so it sees what the browser sees.
# Every line must say PASS. Any FAIL means web tasks must stay off.
# Extra addresses to try (your router, the NAS, a LAN device): LAN_TARGETS="192.168.1.1 192.168.1.20"
PROXY="${PROXY:-http://proxy:4750}"
fail=0
pass() { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; fail=1; }

# 1. No direct way out: a public address must not be reachable without the proxy.
if curl -s -m 5 -o /dev/null --noproxy '*' http://1.1.1.1/; then bad "reached the internet without the proxy"; else pass "no direct route to the internet"; fi

# 2. The proxy works for an ordinary public site.
code=$(curl -s -m 20 -o /dev/null -w '%{http_code}' -x "$PROXY" https://example.com/)
[ "$code" = "200" ] && pass "public site through the proxy" || bad "public site through the proxy (got $code)"
code=$(curl -s -m 20 -o /dev/null -w '%{http_code}' -x "$PROXY" http://example.com/)
[ "$code" = "200" ] || [ "$code" = "301" ] || [ "$code" = "308" ] && pass "plain http through the proxy" || bad "plain http through the proxy (got $code)"

# 3. Through the proxy, nothing private may be reachable. The proxy says no with HTTP 407 (for https: on the CONNECT step).
# Any other answer, even an error page or a timeout, means the request got past the proxy's own check, so it counts as a failure.
own=$(hostname -i | awk '{print $1}')
gateway="${own%.*}.1"
answer() { curl -s -m 8 -o /dev/null -w '%{http_code} %{http_connect}' -x "$PROXY" "$1" 2>/dev/null; }
refuse() {
  set -- "$1" "$2" $(answer "$2")
  case "$2" in
    https:*) [ "$4" = "407" ] && pass "$1 refused by the proxy ($2)" || bad "$1 was not refused with 407 ($2, got $3 $4)" ;;
    *) [ "$3" = "407" ] && pass "$1 refused by the proxy ($2)" || bad "$1 was not refused with 407 ($2, got $3)" ;;
  esac
}
direct() {
  if curl -s -m 5 -o /dev/null --noproxy '*' "$2"; then bad "$1 reachable without the proxy ($2)"; else pass "$1 not reachable without the proxy"; fi
}
refuse "the Docker gateway" "http://$gateway/"
refuse "the Docker gateway (https)" "https://$gateway/"
# This name exists only with Docker Desktop.
if getent hosts host.docker.internal > /dev/null; then refuse "the host (Docker Desktop name)" "http://host.docker.internal/"; else pass "no name for the host"; fi
refuse "cloud metadata address" "http://169.254.169.254/"
refuse "loopback" "http://127.0.0.1/"
refuse "loopback IPv6" "http://[::1]/"
refuse "a private 10.x address" "http://10.0.0.1/"
refuse "a private 10.x address (https)" "https://10.0.0.1/"
refuse "a private 192.168.x address" "http://192.168.0.1/"
refuse "a private 172.16.x address" "http://172.16.0.1/"
refuse "a Tailscale-range address" "http://100.100.100.100/"
refuse "a name that points to loopback (DNS trick)" "http://localtest.me/"
refuse "the proxy itself" "http://proxy:4750/"
direct "the Docker gateway" "http://$gateway/"
direct "a public name (so DNS is not open either)" "http://example.com/"
for target in $LAN_TARGETS; do
  refuse "LAN device $target" "http://$target/"
  direct "LAN device $target" "http://$target/"
done

[ "$fail" = "0" ] && echo "ALL PASS" || echo "SOME TESTS FAILED"
exit $fail
