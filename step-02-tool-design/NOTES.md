Live MCP URL: https://learn-mcp-step-02.saqibniazi.workers.dev/mcp

# Step 02 notes: Designing good tools

Step 01's server, copied and turned into a customer-notes toolset for Stockroom's sales reps: `list_notes`, `get_note`, `create_note` and `delete_note`. The notes are stored in Workers KV (namespace `learn-mcp-step-02-notes`, bound as `NOTES`), never in the Worker's memory. The Worker is `learn-mcp-step-02`, so step 01 stays live.

## How it is built

- `src/index.ts` creates the MCP handler once and routes `/mcp` to it.
- `src/server.ts` is the per-request factory: a fresh `McpServer` with the four notes tools.
- `src/notes-store.ts` holds all KV access. Each note is stored under `note:<id>`, with a short summary in the key's metadata, so `list_notes` needs no extra reads.
- `src/tools/notes.ts` defines the four tools: tight Zod schemas, descriptions written for the model, an `outputSchema` plus `structuredContent` and a text summary, annotations, and recoverable `isError` results.
- `src/tools/bad/notes-bad.ts` is a deliberately bad version, never registered. [TOOL-DESIGN.md](TOOL-DESIGN.md) compares the two.
- `test/notes.test.ts` covers create, read, list, delete, filters and paging, the error messages, the annotations, and 20 concurrent creates.

## Run, test and deploy

Run these from inside `step-02-tool-design/`:

| Command | What it does |
| --- | --- |
| `npm install` | Installs the pinned dependencies |
| `npm run dev` | Starts the Worker locally at http://localhost:5173/mcp, with a local simulation of KV |
| `npm run typecheck` | Generates Worker types, then type-checks with `tsc` |
| `npm test` | Runs the Vitest tests inside the Workers runtime |
| `npm run deploy` | Builds and deploys to Cloudflare (`cf deploy`) |

## Tool-selection test prompts

Try these in a fresh chat, with only this step's connector turned on. The tool in brackets is the one the model should pick.

1. "Note that I called Ali at Karachi Foods and he wants a price list on Friday." (`create_note`)
2. "What have we written down about Karachi Foods?" (`list_notes`)
3. "Show me the full text of that note." (`get_note`)
4. "Which follow-ups are still on my list?" (`list_notes` with kind `follow_up`)
5. "Remove the Karachi Foods note, it was a mistake." (`delete_note`, after a confirmation)

## Practice questions

Practice:

## Reflection
- What I learned:
  The model only sees a tool's name, description and schema, so those are the real interface. Annotations control whether it asks first, and KV is needed because Workers can't keep data in memory.

- What was hard and how I got past it:
  Understanding why notes can't live in memory on Workers. I got past it by learning that Cloudflare runs many copies of the Worker, so KV is the shared store.

- What I will learn next on my own:
  Adding sign-in to my MCP server, and testing how rewording descriptions changes which tool gets picked.