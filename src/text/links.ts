/** Text made harmless to show in a chat app: no address is left that it would turn into a link and fetch for a preview. */
export const breakLinks = (text: string): string => text.replace(/:\/\//g, "[://]").replace(/@/g, "(at)").replace(/\.(?=\p{L}{2,})/gu, "[.]");
