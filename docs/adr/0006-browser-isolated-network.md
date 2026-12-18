# 0006. Browser in its own container, internet only through an egress proxy

Status: accepted, 2026-12-18. Amended 2026-12-19 (fourth draft) by ADR 0015: isolation through Docker or srt, proven by a start-up self-test.

## Context
The browser loads untrusted pages and must not reach the home LAN or the NAS services. Playwright MCP says it is not a security boundary, and its origin filters do not cover redirects.

## Decision
Playwright MCP runs in its own container on an internal Docker network with no route out. The only exit is an egress proxy (smokescreen) that refuses private and Docker address ranges. Chromium starts on the first tool call and closes after an idle timeout. The browser profile is kept in memory only.

## Alternatives
- **Host firewall rules for the browser's network.** Lives outside the compose stack, and UGOS may rewrite the rules.
- **Squid as the proxy.** Also works, but blocking private ranges needs a hand-written ACL.
- **Origin allow lists in Playwright MCP.** Not a security boundary.

## Consequences
- Two extra small containers (browser, proxy) in the stack.
- Sites that need non-HTTP traffic will not work. Plain web browsing does.
- Isolation is tested on the NAS in the web tasks slice (S13 since the third draft; slice 7 in the second, slice 6 in the first): requests from the browser container to the NAS, the router and a LAN device must fail.

## Amendment 2026-12-19 (fourth draft)
Isolation now has two backends, chosen by the platform adapter (ADR 0015):
- **Docker** where present: the design above, unchanged.
- **Anthropic's sandbox-runtime (`srt`)** otherwise, wrapping the browser process. By default all network access is denied and traffic goes through a host-side proxy; writes are denied except allowed paths.
- **Neither works:** web tasks are OFF and the panel says why.

**Self-test.** At start-up and after each update the core runs a test and shows the result on the panel: browser requests to the LAN, the router and the host must fail. A failed test turns web tasks off.

**srt caveats to record:**
- It is a "Beta Research Preview"; its docs say APIs and configuration formats may evolve. Windows support is alpha (it needs a one-time elevated install step).
- On Linux it blocks user namespaces by default, which Chromium's own sandbox needs. The option `allowNestedUserNamespaces` fixes that, but then its docs say to treat `denyWrite` and the mandatory denies as not holding against any command run under it. So on Linux the srt backend is weaker for the browser; this needs the S1 spike.
- Private LAN ranges are not denied by default ("because allow-listing an intranet hostname is legitimate"). We add 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 and fc00::/7 to `deniedResolvedAddresses`. Loopback, link-local and cloud metadata addresses are denied by default.
- Claude Code's own Bash sandboxing docs say it "isn't a security boundary" (whether it uses the same runtime was not checked). We use `srt` around the browser process, not as the model's shell, and rely on the self-test, not on the label.
- Not tested yet: `srt` with Playwright's Chromium on macOS and Linux (S1).

## Sources
docs/research.md, D6 and D23.
