/** A small non-media pack used to prove the engine: a notes service with an API key. */
export const notesManifest = {
  id: "notes",
  version: 1,
  title: "Notes service",
  secrets: ["apiKey"],
  auth: { type: "header", name: "X-Api-Key", secret: "apiKey" },
  reads: [
    {
      id: "get_note",
      description: "Get one note by id",
      method: "GET",
      path: "/api/notes/{id}",
      params: { id: { type: "integer", in: "path", required: true, min: 1 } },
      keep: ["id", "title", "tags[].name"],
      untrusted: ["body"],
    },
    {
      id: "search_notes",
      description: "Search notes by text",
      method: "GET",
      path: "/api/notes",
      params: {
        q: { type: "string", in: "query", required: true, maxLength: 100 },
        sort: { type: "string", in: "query", enum: ["new", "old"] },
      },
      keep: ["id", "title"],
      untrusted: [],
    },
    {
      id: "get_settings",
      description: "Get display settings",
      method: "GET",
      path: "/api/settings",
      params: {},
      keep: ["theme", "apiKey", "mail.password", "mail.host", "sessionToken"],
      untrusted: [],
    },
  ],
} as const;
