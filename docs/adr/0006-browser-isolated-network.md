# 0006. Browser in its own container, internet only through an egress proxy

Status: accepted, 2026-12-18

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

## Sources
docs/research.md, D6.
