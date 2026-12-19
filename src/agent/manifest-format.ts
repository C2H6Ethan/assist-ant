/** The manifest format, as the model needs to know it. The code checks everything again. */
export const MANIFEST_FORMAT = `The manifest is one JSON object:
{"id":"lowercase_id","version":1,"title":"Name","name":"Name","summary":"One plain sentence.","keyHelp":"Where the owner finds the key.",
"secrets":["token"],"auth":{"type":"bearer","secret":"token"},
"reads":[{"id":"list_things","description":"...","method":"GET","path":"/api/things/{id}","params":{"id":{"type":"integer","in":"path","required":true}},"keep":["items[].name"],"untrusted":[]}],
"writes":[{"id":"add_thing","description":"...","method":"POST","path":"/api/things","params":{"name":{"type":"string","in":"body","required":true}},"confirmationText":"add the thing {name}","risk":2,"phraseKind":"generic"}]}
auth is {"type":"none"} with "secrets":[], {"type":"bearer","secret":s} or {"type":"header","name":"X-Api-Key","secret":s}. A param has only type, in and required (and for integers min, max): no description or other keys. Param types: integer, string, boolean; in: path, query, body (writes only).
keep lists the response fields you need, "[]" walks a list. A DELETE also needs "destructive":true. Every parameter of a write must appear in its confirmationText. Every read is tried when the owner turns it on. Give each read that needs values an "example" with harmless ones, such as "example":{"id":1}.`;
