const PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{16,}/, // API keys
  /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{16,}/, // GitHub tokens
  /\bAKIA[0-9A-Z]{12,}/, // AWS access keys
  /\bbearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(password|passwd|pwd|passphrase|pin|api[_ -]?key|secret|token)\s*(?:[:=]|\bis\b)\s*\S{4,}/i,
  /\b\d{6,}:[A-Za-z0-9_-]{30,}/, // Telegram bot tokens
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./, // JWTs, such as Home Assistant long-lived tokens
  /\b[0-9a-f]{32,}\b/i, // hex keys (Sonarr, Radarr, SABnzbd)
];

/** True when the text looks like it carries a password, key or token. Such text never reaches the model. */
export function looksLikeSecret(text: string): boolean {
  if (PATTERNS.some((p) => p.test(text))) return true;
  // One long run of letters and digits with no spaces, dots or slashes (so not a URL or a title).
  return text.split(/\s+/).some((word) => word.length >= 32 && /^[A-Za-z0-9_+=-]+$/.test(word) && /[A-Za-z]/.test(word) && /\d/.test(word));
}
