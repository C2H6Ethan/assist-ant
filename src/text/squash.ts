/** Collapses every run of white space, line breaks included, into one space. */
export const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
