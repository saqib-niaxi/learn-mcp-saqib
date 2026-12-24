Live MCP URL: https://learn-mcp-step-06.saqibniazi.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 0 · at home 2 · total 2

# Step 06 notes: production data tools

The sales server from step 05, made ready for real clients. It connects through Hyperdrive as a role with few rights, lists orders in pages, saves new orders, and lets Postgres itself keep companies apart. The Worker is `learn-mcp-step-06`, with its own D1 sign-in database and its own Neon branches, so step 05 stays live.

## Words

- **Hyperdrive:** Cloudflare's connection pool. It keeps connections to Neon open and lends one to each transaction.
- **Transaction:** a group of changes that all happen, or none do.
- **Role:** who a program signs in to the database as, and what it may do.
- **Row-level security (RLS):** rules inside Postgres that decide which rows a query may see or write.
- **Cursor:** a bookmark that says where the last page ended.

## The connection

| | Before (step 05) | Now |
| --- | --- | --- |
| Signs in as | The owner, who can change anything | `connector`, which can only read sales and add orders |
| Connects | Straight to Neon, a new connection each call | Through Hyperdrive, which reuses connections |
| Password is held by | The Worker | Hyperdrive only |

- **Why pooling matters:** opening a connection takes several trips to Singapore and back, and Postgres allows only so many at once. Many short tool calls would use them up.
- **Why the query cache is off:** the cache knows the text of a query, not which company is set for it. Two companies can send the same text, so one could be given the other's rows.
- **Two Neon branches:** `step-06` is what the live server uses. `step-06-dev` is for tests and local work.

## The tools

| Tool | What it does |
| --- | --- |
| `list_orders` | One page of orders, newest first, with filters for date, customer and product |
| `get_sales_summary` | Totals by month, product or customer, plus the total for the whole period |
| `create_order` | Saves an order and its lines in one transaction |

- **Pages use a cursor, not page numbers.** A new order arriving between two calls can't make a row appear twice or go missing.
- **The model never sends a price.** The database copies today's `list_price` into `unit_price`.
- **Order numbers:** each company has its own series. A lock held until the transaction ends stops two orders from getting the same number.
- **After a dropped connection,** the tool asks the model to check `list_orders` before trying again, because a blind retry could save the order twice.

## Row-level security

All six tables (the five sales tables and the old spreadsheet) have the same policy: a row's `org_id` must equal the company set for this transaction. `USING` applies it to reading, and `WITH CHECK` to writing.

- **One way in:** every tool goes through `forTenant` in `src/db.ts`. It opens a transaction, sets the company from the verified token, runs the queries and commits.
- **It fails closed:** with no company set, a query sees no rows.
- **It is set for one transaction only,** so the next caller on the same pooled connection doesn't inherit it.
- **Every query still names the company too.** Two locks are better than one.

**What we found about the owner:** Neon's owner role has `BYPASSRLS`, so it skips the policies even when they are forced. That is why the server must never sign in as the owner. A test reads `rolbypassrls` for the server's own role and fails if it is true.

### Gaps that row-level security leaves, and how each is closed

| Gap | How it is closed |
| --- | --- |
| Keys are checked across all companies | `org_id` is part of every key (step 05) |
| Different "not found" replies | The reply is the same if the row is missing or belongs to another company |
| `SECURITY DEFINER` functions and owner's views | There are none in reach, and a test checks |
| `TRUNCATE` ignores the policies | The server's role has no right to it |
| Cached answers | Hyperdrive's query cache is off |
| Rows in logs | Only the error's code is logged, because its message can quote a row |

The migration and seed scripts run as the owner. The seed script still sets the company, one at a time, so it would also work for a role that the policies hold.

## Proof: which check catches which bug

- **The data matrix** (`test/data-matrix.test.ts`) acts as one company and tries every table and every tool, as the server's own role.
- **The query check** (`test/queries.test.ts`) runs every tool twice, with the policies on and then off, and expects the same answers.

I planted three bugs, one at a time, ran both checks, and removed each one:

| Planted bug | Data matrix | Query check |
| --- | --- | --- |
| The policy on `orders` had `WITH CHECK (true)` | **Caught:** a row was written for another company | Not caught |
| `list_orders` ran its query outside `forTenant` | **Caught:** the caller couldn't see their own orders | **Caught** |
| `list_orders` had no `org_id` in its `WHERE` | Not caught: RLS still hid the other rows | **Caught:** other companies' orders appeared |

The third bug leaks nothing today, because the second lock holds. But one lock would be gone and nobody would notice, so it needs its own check.

## Checks

`npm test` runs 87 tests on real Postgres, in a temporary database on the practice branch. Run it in two halves on a PC with little memory: one test process crashed once when both halves ran at the same time, and passed when run alone.

**Live results, checked on 24 December 2026:**

| Checked | Claude | ChatGPT |
| --- | --- | --- |
| Two pages of orders, newest first | Yes, 5 and 5 | Yes, 3 and 3 |
| 2026 total before the new orders | PKR 1,792,500 from 120 orders | Not asked |
| New order | SO-1121, Lahore Mart, PKR 8,930 | SO-1122, Karachi Foods, PKR 3,300 |
| Asked before saving | No, it saved at once | Yes, in the chat and with an Allow button |

I checked both orders in the database: each was saved once, with the right lines, and no other company's orders changed.

**Through Hyperdrive:** right after the ChatGPT test, Postgres listed three open connections (`pg_stat_activity`). All three were signed in as `connector` and named `Cloudflare Hyperdrive`.

Screenshots: `claude.png` and `chatgpt.png` show the new orders. `claude-paging.png`, `claude-summary.png` and `chatgpt-paging.png` show the pages and the summary.

**Two mistakes found on the way:**
- The two Neon connection strings were swapped in `.dev.vars` for a while, so some tests ran on `step-06` instead of `step-06-dev`. Nothing was lost, because tests use their own temporary database.
- The "Allow Claude?" page still said the app could not change sales data. It now says the app can record new orders, and a test checks that sentence.

**Known limits:**
- The tool description asks the AI to check with the user before saving, but nothing forces it to. Step 16 adds a real confirmation.
- An order can't be corrected or cancelled from the server.

## Run it

- `npm run db:migrate` applies the migrations. Add `-- --live` for the live branch.
- `npm run db:connector-password` gives the `connector` role a new password and saves it in `.dev.vars`.
- `npm run hyperdrive:create` creates the Hyperdrive config from `hyperdrive.json` (made for one use, then deleted), without showing the password.
- `npm run db:seed -- <company ID>` copies the demo sales into a company.
- `npm test`, `npm run typecheck`, `npm run dev`

## Practice questions

Practice: 1 B, 2 C, 3 A, 4 D, 5 B, 6 A, 7 D, 8 C, 9 C, 10 B, 11 A, 12 A, 13 D, 14 B, 15 D

## Reflection

- What I learned: How to use Hyperdrive, build paginated and transactional tools, and protect company data with row-level security.
- What was hard, and how I got past it: Making sure RLS really applied, which I solved by setting the tenant inside each transaction.
- What I will learn next on my own: Multi-tenancy.
