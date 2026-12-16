# Step 00: Readiness check notes

## Tool versions (checked 2026-12-09, updated 2026-12-16)

| Tool | Version | OK? |
| --- | --- | --- |
| Node.js | v26.15.0 (updated from v24.11.1 on 2026-12-10) | Yes: newer than the required 24.22.1 |
| npm | 11.10.0 | Yes |
| git | 2.42.0.windows.2 | Yes |
| Cloudflare CLI (`npx cf --version`) | 1.1.0 | Yes |

## Bootcamp skills (self-tests run 2026-12-16 on Windows, Python 3.14.2)

| Skill | Self-test | Notes |
| --- | --- | --- |
| work-checker | 35 of 38 passed | Fails on Windows: the `--run` typecheck test and the two report-seal tests |
| practice-questions | Crashed | `FileNotFoundError` on the mock-c answers file, on Windows, i created the issue on the learn-mcp repo will see the answer by respected sir |

## The seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yess | nothing needed|
| 2. The terminal | Yes (2026-12-16) | Nothing needed. A variable set in one PowerShell window only lives in that process |
| 3. Reading TypeScript | Yes (2026-12-16), 3 of 3 | Nothing needed |
| 4. HTTP, JSON and APIs | Yes (2026-12-16), 4 of 4 | Nothing needed |
| 5. SQL basics | Yes (2026-12-16) | Nothing needed |
| 6. Keeping secrets safe | Yes (2026-12-16) | Learned that the bootcamp now sets deployed secrets with `cf workers secrets update NEON_URL` (Wrangler's old `secret put`) |
| 7. Working with Claude in a Claude project | Yes (2026-12-16) | Nothing needed. The build-mcp-server skill named a remote server over Streamable HTTP at an HTTPS `/mcp` URL, and it edited no files |

## Reflection


1. Learned: $env: variables live only in one terminal window. A remote MCP server needs a public HTTPS URL.
2. Hard: My Node was too old (v24.11.1). I installed a newer one and checked with node --version.
3. Next: I'll learn how to set secrets with cf workers secrets update and build my first MCP server in step 01.
