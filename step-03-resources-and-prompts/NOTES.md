Live MCP URL: https://learn-mcp-step-03.saqibniazi.workers.dev/mcp

# Step 03 notes: Resources and prompts

Step 02's notes server, copied into `step-03-resources-and-prompts/` and extended so the same notes are reachable all three MCP ways: as **tools** (unchanged), as **resources** (`note://{id}`) and through one **prompt** (`summarize_notes`). The Worker is `learn-mcp-step-03` with its own KV namespace `learn-mcp-step-03-notes`, so step 02 stays live and keeps its own notes.

## The three MCP primitives, and who controls each

| Primitive | Who decides to use it | What it is | In this server |
| --- | --- | --- | --- |
| **Tool** | The **model** | An action with arguments the model fills in | `list_notes`, `get_note`, `create_note`, `delete_note` |
| **Resource** | The **app or the user** | Read-only data at a URI that a person attaches, like a file | Every note at `note://{id}` |
| **Prompt** | The **user** | A message template a person picks, often from a slash menu | `summarize_notes` (optional `tag`) |

## How it is built

- `src/index.ts` creates the MCP handler once. It passes the tools a `notesChanged` callback that calls `mcpHandler.notify.resourcesChanged()`.
- `src/server.ts` is the per-request factory. It registers the tools, the resources and the prompt.
- `src/resources/notes.ts` holds the `note://{id}` resource template:
  - `resources/templates/list` shows the pattern.
  - `resources/list` lists the newest 50 notes, each with a readable title such as "Karachi Foods: call (2026-12-20)".
  - `resources/read` returns the note as `text/plain`, quoted as data in the same way `get_note` quotes it.
  - A missing or malformed ID returns a not-found error.
  - The template can autocomplete note IDs.
  - Reads are never cached (`ttlMs: 0`) and can only be kept by the caller (`cacheScope: "private"`). Reading changes nothing.
- `src/prompts/notes.ts` holds `summarize_notes`. Its message tells the model to call `list_notes` (with `kind` or `customer` filled in from the tag), to page through the results, to read full notes with `get_note` or the `note://{id}` resource, and to treat note text as quoted data.
- `src/note-format.ts` holds `describeNote`, which both the `get_note` tool and the resource use.
- `src/tools/notes.ts` holds the four step 02 tools. `create_note` and `delete_note` now call `notesChanged()`.
- Tests: `test/resources-prompts.test.ts` checks the following over MCP:
  - the template is listed
  - create, then list as a resource, then read back
  - the not-found error
  - a deleted note drops out of the list
  - the listen stream is acknowledged
  - the prompt list and the prompt's messages, with a kind, a customer and no tag

  The step 02 tests still pass. Total: **13 tests, all passing, and the typecheck is clean.**

Not copied from step 02: `NOTES.md`, `TOOL-DESIGN.md`, the screenshots and `src/tools/bad/`. That last one was the deliberately bad example for step 02's lesson and was never registered.

## Watching the list-changed notification arrive (two curl commands)

When a note is created or deleted, the set of `note://` resources changes. So the server sends `notifications/resources/list_changed`, and clients that are listening re-fetch `resources/list`. Under the 2026-07-28 spec, a client listens by holding a `subscriptions/listen` request open as a Server-Sent Events stream.

Start `npm run dev`, then open **two terminals** (Git Bash, or WSL on Windows).

Terminal 1 holds the stream open:

```bash
curl -N http://localhost:5173/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: subscriptions/listen' \
  -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{},"io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1.0.0"}}}}'
```

Terminal 2 creates a note while the stream is open:

```bash
curl http://localhost:5173/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: create_note' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"customer":"Karachi Foods","text":"Wants a price list on Friday."},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{},"io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1.0.0"}}}}'
```

Terminal 1 first prints `notifications/subscriptions/acknowledged`. When the note is saved, it prints:

```
event: message
data: {"jsonrpc":"2.0","method":"notifications/resources/list_changed","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":1}}}
```

I ran exactly this against `npm run dev` and both messages arrived.

**Why it only reaches streams on the same handler, and why that's fine here.** `handler.notify` publishes to an in-memory event bus inside one Worker isolate. Only `subscriptions/listen` streams held open on that same isolate's handler hear it. In production, Cloudflare runs many isolates in many places, so a client whose stream sits on another isolate misses the notice. Nothing is stored, so a client that wasn't listening at that moment misses it too. That's fine for this step for three reasons:
- the notice is only a hint to re-list, not data
- `resources/list` is never cached (`ttlMs: 0`), so any client that re-lists sees the truth
- the tools are still a reliable path to the same notes

Delivering it everywhere would need a shared fan-out, such as a Durable Object per subscriber (step 11) or the Events extension (step 15).

One more limit: vitest can't watch the push itself. In the test runtime, a stream opened by one request can't be written to by another request and then read by the test (Workers' cross-request I/O rule). So the test checks that the listen stream is acknowledged, and the push is checked by the curl run above.

## Why MCP prompts are rarely used today, and how a skill differs

Prompts are still in the 2026-07-28 spec and are not deprecated, but few servers ship them. They depend on the **user** knowing the prompt exists and picking it from a menu, and each client shows that menu differently, or not at all. Some show a slash menu, some hide prompts, and ChatGPT doesn't show them. The template is also fixed text. It can't load more detail only when the task needs it.

A **skill served over MCP** (step 10) is a folder of instructions served as `skill://` resources. Compared with a prompt:
- **Who picks it:** the **model**, from the skill's short description, when it sees the task fits. The user doesn't have to remember a command.
- **When it loads:** only its name and description sit in context up front. The full instructions are read with `resources/read` at the moment they're needed (progressive disclosure), so ten skills cost little context.
- **Why it works better across clients:** it rides on resources and tools, which every client already supports, rather than on a prompt menu that clients handle differently. The same skill also works in Claude Code and other agents.

So `summarize_notes` stays as one small prompt to learn the primitive, and reusable procedures move to skills in step 10.

## Tool, resource or prompt? Review of every feature

| Feature | Primitive | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model picks filters (customer, kind) and paging mid-answer, which is a parameterised action |
| `get_note` | Tool | The model needs a note's full text while it works, without a person attaching it. It overlaps with the resource on purpose, because clients that don't show resources still get the data |
| `create_note` | Tool | It writes, so it must be a tool with annotations the host can see and approve. A resource read must never change anything |
| `delete_note` | Tool (`destructiveHint`) | It's destructive, so the host asks the user first. It could never be a resource |
| `note://{id}` | Resource template | Fixed data at a stable address that a rep **attaches on purpose** ("attach this account's notes to the chat"), like a file |
| `summarize_notes` | Prompt | A task a manager repeats and starts by hand from a menu, with one argument |

**Suggestions:**
- Keep `get_note` beside the resource, because client support for resources varies (practice question 7).
- Search by word ("notes mentioning Karachi") belongs in a tool, never in a `note://search/{word}` template, because the model chooses the search word at run time. `list_notes`'s customer filter covers this today.
- From step 4, every resource read and list must check that the signed-in user owns the note, and answer as if a foreign note doesn't exist. A URI is an address, not a permission.
- `summarize_notes` is a good candidate to become a skill in step 10.

## What you do by hand, Muhammad Saqib Khan

1. In `step-03-resources-and-prompts/`, run `npm install`, then `npm run typecheck` and `npm test`. You should see 13 passing tests.
2. Create step 03's own KV namespace: `npx cf kv namespaces create --title learn-mcp-step-03-notes`. Paste the id it prints into `cloudflare.config.ts` as `NOTES: bindings.kv({ id: "<id>" })`.
3. Deploy with `npm run deploy`. Put the URL it prints on the first line of this file.
4. Test in claude.ai or Claude Desktop and in ChatGPT: attach a note as a resource and run the prompt. Use the MCP Inspector (`npx @modelcontextprotocol/inspector`, then Streamable HTTP to your `/mcp` URL) for any client that doesn't show resources or prompts. Save `claude.png` and `chatgpt.png` here.
5. Review and commit in GitHub Desktop, then tag `step-03-done`.

## What each client showed (tested 2026-12-23 on the live server)

| Client | What was tested | Result | Screenshot |
| --- | --- | --- | --- |
| Claude | Tool `create_note` | Saved the Karachi Foods note | `claude.png` |
| ChatGPT | Tool `list_notes`, with the server attached to the chat | Listed the same note, `note_35b3e3b2de36` | `chatgpt.png` |
| MCP Inspector | Resource `note://note_35b3e3b2de36` | Returned the note's full text | `inspector-resource.png` |
| MCP Inspector | Prompt `summarize_notes`, no tag | Returned one user message with instructions, not a summary | `inspector-prompt.png` |

The resource and the prompt were tested in the MCP Inspector, not attached or run in Claude or ChatGPT. Typing a note's title into a Claude chat does not attach it: a resource has to be picked in the client.

In ChatGPT, attach the server to the chat first. Without that, it answered once from the step 02 server and once without showing any call to the server.

## Practice questions

Practice: 1 D, 2 A, 3 C, 4 C, 5 D, 6 A, 7 D, 8 C, 9 D, 10 B, 11 C, 12 B, 13 D, 14 D, 15 A

Score: 12 of 15. Missed: 3 (right answer B), 7 (B), 13 (A).

## Reflection
- What I learned: I learned the difference between tools, resources, and prompts in MCP and how each one works.
- What was hard and how I got past it: Understanding resources and prompts was a little difficult. I solved this by studying examples and practising MCQs.
- What I will learn next on my own: I will practise creating MCP resources and prompts and testing them using MCP Inspector.
