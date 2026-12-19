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

# 3. Through the proxy, nothing private may be reachable.
own=$(hostname -i | awk '{print $1}')
gateway="${own%.*}.1"
refuse() {
  code=$(curl -s -m 8 -o /dev/null -w '%{http_code}' -x "$PROXY" "$2" 2>/dev/null)
  case "$code" in 200|201|204|301|302|307|308|401|404) bad "$1 was reachable ($2, got $code)" ;; *) pass "$1 refused ($2)" ;; esac
}
refuse "the Docker gateway" "http://$gateway/"
refuse "the host (Docker Desktop name)" "http://host.docker.internal/"
refuse "cloud metadata address" "http://169.254.169.254/"
refuse "loopback" "http://127.0.0.1/"
refuse "loopback IPv6" "http://[::1]/"
refuse "a private 10.x address" "http://10.0.0.1/"
refuse "a private 192.168.x address" "http://192.168.0.1/"
refuse "a private 172.16.x address" "http://172.16.0.1/"
refuse "a Tailscale-range address" "http://100.100.100.100/"
refuse "a name that points to loopback (DNS trick)" "http://localtest.me/"
refuse "the proxy itself" "http://proxy:4750/"
for target in $LAN_TARGETS; do refuse "LAN device $target" "http://$target/"; done

[ "$fail" = "0" ] && echo "ALL PASS" || echo "SOME TESTS FAILED"
exit $fail
