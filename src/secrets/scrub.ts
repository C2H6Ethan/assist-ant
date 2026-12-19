/** Secrets shorter than this are refused at storage: blanking them out of text would wreck ordinary values. */
export const MIN_SECRET_LENGTH = 8;

/** The forms a secret may take when something echoes it: as is, base64, URL-encoded, hex. Longest first. */
export function secretForms(secrets: string[]): string[] {
  const forms = new Set<string>();
  for (const secret of secrets) {
    if (secret.length < MIN_SECRET_LENGTH) continue;
    forms.add(secret);
    forms.add(Buffer.from(secret).toString("base64"));
    forms.add(Buffer.from(secret).toString("base64url"));
    forms.add(encodeURIComponent(secret));
    forms.add(Buffer.from(secret).toString("hex"));
  }
  return [...forms].sort((x, y) => y.length - x.length);
}

export const scrubText = (text: string, forms: string[]): string =>
  forms.reduce((t, form) => t.split(form).join("[redacted]"), text);

/** Blank secret forms out of every string and key of a value, and out of numbers that equal a secret. */
export function scrubDeep(value: unknown, forms: string[]): unknown {
  if (typeof value === "string") return scrubText(value, forms);
  if (typeof value === "number") return forms.includes(String(value)) ? "[redacted]" : value;
  if (Array.isArray(value)) return value.map((item) => scrubDeep(item, forms));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [scrubText(k, forms), scrubDeep(v, forms)]));
  }
  return value;
}
