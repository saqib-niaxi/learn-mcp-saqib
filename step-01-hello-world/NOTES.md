Live MCP URL: https://learn-mcp-step-01.saqibniazi.workers.dev/mcp

# Step 01 notes: Hello World MCP server

A minimal remote MCP server on Cloudflare Workers with two read-only tools, `greet` and `get_time`, served over Streamable HTTP at `/mcp` with Cloudflare's stateless `createMcpHandler` and MCP SDK v2 (`@modelcontextprotocol/server` 2.4.0). No auth yet.

## How it is built

- `src/index.ts` creates the MCP handler once, at module level, and routes `/mcp` to it. Any other path returns 404.
- `src/server.ts` is the factory the handler calls on every request. It builds a fresh `McpServer` and registers the tools, so nothing about one request is shared with another.
- `src/tools/` holds one file per tool: a Zod 4 input and output schema, a description written for the model, and read-only annotations.
- `test/stateless.test.ts` fires 20 concurrent `greet` calls with different names and checks each reply carries only its own name. It also checks the recoverable error for an unknown time zone and the 404 outside `/mcp`.

## Run, test and deploy

Run these from inside `step-01-hello-world/`:

| Command | What it does |
| --- | --- |
| `npm install` | Installs the pinned dependencies |
| `npm run dev` | Starts the Worker locally (`cf dev`) at http://localhost:5173/mcp |
| `npm run typecheck` | Generates Worker types (`cf workers types`), then type-checks with `tsc` |
| `npm test` | Runs the Vitest tests inside the Workers runtime |
| `npm run deploy` | Builds and deploys to Cloudflare (`cf deploy`), after `npx cf auth login` |

To inspect it locally, run `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, enter `http://localhost:5173/mcp`, then **Connect**, **List Tools**, and call each tool.

## Connecting

- **Claude:** at https://claude.ai/customize/connectors, click **+ Add**, then **Add custom connector**. Paste the live URL above, choose **No sign-in**, then **Add**. In a chat, turn it on under **+**, then **Connectors**. The Free plan allows one custom connector.
- **ChatGPT:** at https://chatgpt.com/plugins, click **+**, then **Add custom MCP server**. Paste the URL, choose **No authentication**, confirm the warning and select **Create as a plugin**. Install it, then type `@` in a chat to pick it.

## Practice questions

Practice: (write your 15 answers here before opening the key)
1 D, 2 D, 3 A, 4 A, 5 A, 6 C, 7 B, 8 D, 9 B, 10 C, 11 D, 12 C, 13 A, 14 A, 15 B

## Reflection

- Learned: Each request needs its own fresh McpServer, because module-level objects are shared and could mix users' data.
- Hard: The workers.dev subdomain blocked my deploy twice, and I got past it by picking a new name (saqibniazi) in the Cloudflare dashboard.
- Next: I'll read lesson 17.4 on stateless servers and learn how tool descriptions steer the model, before step 02.