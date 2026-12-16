# Bad tool design vs good tool design

The model never reads our code. It chooses a tool, and fills in its arguments, only from the **name**, the **description** and the **input schema**. Those three things are the whole interface, so they decide how often the model calls the right tool correctly.

This step has the same notes feature written two ways:

- **Bad:** one tool called `notes` in [`src/tools/bad/notes-bad.ts`](src/tools/bad/notes-bad.ts). It is never registered on the live server.
- **Good:** four tools, `list_notes`, `get_note`, `create_note` and `delete_note`, in [`src/tools/notes.ts`](src/tools/notes.ts).

## Side by side

| | Bad: `notes` | Good: four notes tools |
| --- | --- | --- |
| **Name** | `notes`: no verb, and none of the user's words | Verb plus object (`create_note`, `delete_note`), in the words users say |
| **Description** | None. The model guesses what it does and when to use it | Says what it does, when to use it, what it returns, and which sibling to use instead |
| **Input schema** | `action` is any string and `data` is any object, with nothing described | Required fields, length limits, a regex for note IDs, an enum for `kind`, and a description on every field |
| **Granularity** | One tool that reads, writes and deletes | One action per tool |
| **Annotations** | None, so hosts must assume the worst and ask before every call | Reads are `readOnlyHint`, `delete_note` is `destructiveHint` |
| **Output** | Raw `JSON.stringify` text, `"null"` or `"ok"` | A short text summary plus `structuredContent` matching an `outputSchema` |
| **Errors** | `throw new Error("bad action")`, `"null"` for a missing note, `"ok"` when nothing was deleted | `isError` results that say what went wrong and what to do next ("Call list_notes to see the current IDs") |
| **Listing** | Every note in one response | Filters, a `limit` of 1 to 50, and `offset` paging |

## Why the good version gets called correctly more often

1. **It gets found.** claude.ai loads a connector's tools on demand: it searches tool names and descriptions for words from the user's request. "Save a note that Ali at Karachi Foods wants a price list" matches `create_note` ("Save a new note about a customer account") and gives `notes` almost nothing to match.
2. **It gets the right arguments.** With the bad tool the model has to invent `action: "create"` and the shape of `data`, and a guess like `"add"` or `"new"` fails. The good schemas spell out every field, so the model fills them in correctly the first time.
3. **Bad input is stopped early, with a fix.** A note ID that isn't `note_` plus 12 hex characters, a `kind` that isn't one of the five, or empty text is rejected by the schema before our code runs. The error message says how to fix it, so the model retries instead of giving up.
4. **Hosts can be safe without being annoying.** Annotations let Claude and ChatGPT skip confirmations for `list_notes` and `get_note` while still asking before `delete_note`. One mixed tool forces a confirmation on every call, or none, which is worse.
5. **Siblings point at each other.** "If you don't have the ID, call list_notes first" teaches the model the order of calls, so it doesn't guess IDs.
6. **Smaller, structured results.** Paged summaries keep the model's context small, and `structuredContent` gives it fields to read instead of a blob to parse.
