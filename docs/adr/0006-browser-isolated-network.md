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
- **Neither works:** web tasks are OFF and the Dashboard says why.

**Self-test.** At start-up and after each update the core runs a test and shows the result on the Dashboard: browser requests to the LAN, the router and the host must fail. A failed test turns web tasks off.

**srt caveats to record:**
- It is a "Beta Research Preview"; its docs say APIs and configuration formats may evolve. Windows support is alpha (it needs a one-time elevated install step).
- On Linux it blocks user namespaces by default, which Chromium's own sandbox needs. The option `allowNestedUserNamespaces` fixes that, but then its docs say to treat `denyWrite` and the mandatory denies as not holding against any command run under it. So on Linux the srt backend is weaker for the browser; this needs the S1 spike.
- Private LAN ranges are not denied by default ("because allow-listing an intranet hostname is legitimate"). We add 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 and fc00::/7 to `deniedResolvedAddresses`. Loopback, link-local and cloud metadata addresses are denied by default.
- Claude Code's own Bash sandboxing docs say it "isn't a security boundary" (whether it uses the same runtime was not checked). We use `srt` around the browser process, not as the model's shell, and rely on the self-test, not on the label.
- **macOS, measured (S1, M3 and M5 in research.md):** srt's ready-made profile stops headless Chromium from starting once file protection is on, and Chromium's own sandbox must be off. srt as shipped therefore gives only a network fence on a Mac. A hand-written Seatbelt (`sandbox-exec`) profile with denied network and a filtering proxy worked: a planted file and `~/.zshrc` could not be read, the allowed site loaded, and loopback, LAN and other sites were blocked (`docs/seatbelt-browser.example.sb`). Caveats: `sandbox-exec` is deprecated though Chrome still uses the same functions; the real srt proxy with this profile is untried; other macOS versions untested. Decision: on a Mac the platform adapter uses our own Seatbelt profile plus the proxy, with the start-up self-test as the check. Also block `file://` addresses in the browser tool.
- Not tested yet: Linux and Windows without Docker (no device).

## Sources
docs/research.md, D6 and D23.

## Amendment 2026-12-19 (S13, Docker path built)
- Three networks: `browser-link` (core and browser, internal), `egress-in` (browser and proxy, internal) and `egress-out` (proxy only, with a route out). The browser has no route to anything but the proxy.
- The browser image already starts Chromium with `--no-sandbox`; the container is read-only, has no capabilities and a ~~1 GB~~ 1.5 GB limit instead (amendment 2026-12-20). The browser accepts requests only for its own name (`--allowed-hosts browser:8931`), keeps its profile in memory, closes when idle, and sends no images to the model.
- The proxy is smokescreen with `allow_missing_role` (a browser has no client certificate), the default rule "open" and extra deny ranges for Tailscale and IPv6 unique-local addresses.
- The web agent may call only the Playwright tools listed in `src/web/browser-tools.ts` (no code execution, no file upload, no network or console readers, no screenshots).
- The core is on `browser-link` with the browser. A future Dashboard on the core must not rely on the network to keep the browser out: it needs its login (ADR 0012).
- Test: `docker compose --profile selftest run --rm selftest` must print ALL PASS (`docker/web/selftest.sh`); measurements in research M7.

## Review of S13 (2026-12-19): what was fixed and what is accepted
Fixed: the shell self-test counted any odd status as a refusal (now only the proxy's 407 counts, https is tested on the CONNECT step, the gateway and LAN targets are also tried without the proxy, and a public name is tried without the proxy to show DNS is closed). The core runs its own self-test against the real browser at start-up and every 6 hours (`src/web/selftest.ts`); web tasks are on only while it passes. Only http and https addresses may be opened (the tool gate checks the argument). `browser_fill_form` is not offered. The web agent keeps no session on disk. The browser has `pids_limit` and a `noexec` `/tmp`; the proxy and test images are pinned by digest.
Accepted, written down: (1) Smokescreen has no port allow-list, so a browser that is fully compromised (Chromium with `--no-sandbox`) could open raw connections to any public host and port; it still cannot reach the LAN or the host. (2) WebSearch runs on Anthropic's side, not through our proxy. (3) Chromium sends loopback and link-local addresses direct, not through the proxy; harmless in Docker (no route), to be re-checked on the Seatbelt and srt paths. (4) If the owner pastes page text back into the chat, it counts as the owner's words.


## Amendment 2026-12-20: built in, on by default
Owner: web search must work without a command. The browser and proxy start with the core; `WEB_BROWSER_URL` names them, so no config line is needed. It is on by default and the Dashboard switches it off. On by default is acceptable because the browser can only look, has no route to anything private, and web search stays off whenever the core's test through the browser fails (that test does not cover direct connections; `selftest.sh` does). Cost: up to ~~1 GB~~ 1.5 GB of memory while browsing, and disk for the browser image. Native installs have no bundled browser.

**Found on the NAS, 2026-12-20.** An `internal` network on Linux still lets a container connect to the computer at the bridge's gateway address, so a hijacked browser could have reached the NAS's own services around the proxy. The two browser networks now set `com.docker.network.bridge.inhibit_ipv4` [https://docs.docker.com/engine/network/drivers/bridge/], which leaves the bridge without an address. The core's self-test works through the browser, whose traffic goes through the proxy, so it cannot see this; `docker/web/selftest.sh` can. Run it after changing networks.

The core shares `browser-link` with the browser, so it refuses every Dashboard request coming from the browser's container (`DASHBOARD_REFUSE_FROM`). IPv6 is off on these networks on Docker 26 and 29 (checked: `disable_ipv6` is 1); older engines were not checked.

## Amendment 2026-12-20: the browser has a window

Chromium runs with a window on a virtual screen (`xvfb-run`, part of the same image) instead of headless, because several shops answer only that (research.md D6). Nothing else changes: same image, same networks, same read-only container with no capabilities. The memory limit is 1.5 GB, and `--idle-timeout` must stay, as a windowed browser is otherwise never closed. The browser is not disguised: a site that still refuses it is reported as not opening.
