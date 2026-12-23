Live MCP URL: https://learn-mcp-step-05.saqibniazi.workers.dev/mcp

# Step 05 notes: a sales database on Neon

The server from step 04, now answering from a real sales database. Sign-in stays in D1. The sales live in Neon Postgres, and the notes tools are gone. The Worker is `learn-mcp-step-05`, with its own D1 database and its own Neon branch, so earlier steps stay live.

## Words

- **Table:** holds one kind of thing, such as customers. Each **row** is one example, and each **column** is one fact about it.
- **Primary key:** the columns that identify one row, such as `(org_id, order_id)`.
- **Foreign key:** columns that point to a row in another table. The database refuses one that points at nothing.
- **Migration:** a numbered SQL file that changes the database once, in order, so every copy ends up the same.

## From the spreadsheet to clean tables

The spreadsheet (`staging.flat_sales`) has 239 rows, one per order line, for 120 orders.

### What was wrong with it

| Problem | Example in this data |
| --- | --- |
| **Update anomaly:** a repeated fact is changed in some places and missed in others | Karachi Foods moved to Lahore in August 2026, but order SO-1076 in September still says Karachi |
| **Insert anomaly:** a fact can't be stored without an unrelated one | A new product can't be added until someone orders it, because every row needs an order |
| **Delete anomaly:** deleting one thing loses another | Quetta Dry Fruits has one order. Deleting it loses their name and email too |

### 1NF: one value in each cell

- **Rule:** no lists in a cell, and no repeating groups.
- **What broke it:** `product_name`, `category`, `unit_price` and `quantity`. Three rows held two products each, such as `Sugar 1kg; Mineral Water 12-pack`.
- **Fix** (`002`): each product in a list becomes its own row, so 239 rows become 242. Price and quantity can now be real numbers. The key is `(order_no, product_name)` inside a company.

### 2NF: every column depends on the whole key

- **Rule:** with a key made of two parts, no column may depend on only one part.
- **What broke it:** `order_date` and the three customer columns depend on the order alone. `category` depends on the product alone.
- **Fix** (`003`): orders and products get their own tables. Only `quantity` and `unit_price` stay on the order line, because they need both parts.

### 3NF: no column depends on another column that is not the key

- **Rule:** each fact sits in the table of the thing it describes.
- **What broke it:** in the orders table, `customer_name` and `customer_city` depend on `customer_email`, not on the order. That is how one customer got two cities.
- **Fix** (`004`): customers get their own table, and an order points to one. Where the spreadsheet disagreed, the city from the customer's latest order was kept.
- **Categories:** strictly, `category` on `products` did not break 3NF. It has its own table so that a name is written once and can't be spelled two ways.

### The copy kept on purpose

`products.list_price` is the price today. `order_items.unit_price` is the price on the day of sale. They look like the same fact, but they are two: cooking oil went from 2,900 to 3,100 rupees in July, and an order from May must still show 2,900.

## The design

```mermaid
erDiagram
    customers ||--o{ orders : places
    orders ||--|{ order_items : contains
    products ||--o{ order_items : "is sold as"
    categories ||--o{ products : groups
    customers {
        text org_id PK
        bigint customer_id PK
        text name
        text email "unique in a company"
        text city
    }
    categories {
        text org_id PK
        bigint category_id PK
        text name "unique in a company"
    }
    products {
        text org_id PK
        bigint product_id PK
        bigint category_id FK
        text name "unique in a company"
        numeric list_price "price today"
    }
    orders {
        text org_id PK
        bigint order_id PK
        text order_no "unique in a company"
        bigint customer_id FK
        date order_date
    }
    order_items {
        text org_id PK
        bigint order_id PK
        bigint product_id PK
        integer quantity "above 0"
        numeric unit_price "price on the day of sale"
    }
```

`org_id` is the company from step 04. It is part of every primary key and every foreign key, so an order can't point at another company's customer. A test tries this, and Postgres refuses.

## The tools

| Tool | What it does |
| --- | --- |
| `describe_schema` | Shows the tables, columns and keys, read from the live database |
| `answer_business_question` | Answers one of ten named questions, for any period |
| `compare_designs` | Asks the spreadsheet and the clean tables the same question, and shows where they differ |
| `list_company_members` | From step 04, for admins |

No tool takes SQL. The model picks a name from a list, and the SQL behind it is fixed in `src/sales/`. Dates and the company travel as parameters, so they can never become part of the SQL.

## Choices, and why

- **`pg` as the driver:** Neon recommends it with Hyperdrive, which step 6 adds, so the queries won't need rewriting.
- **A small migration script of our own** (`scripts/migrate.ts`): each file runs in a transaction with its record, so a failed file leaves nothing behind. It refuses a file that was edited after it ran.
- **Read-only transactions:** the tools only read, so Postgres is told to refuse any change on the server's connection.
- **Tests on real Postgres:** each run creates its own database on the practice branch and drops it at the end. A mock can't notice wrong SQL.

## Checks

`npm test` runs 54 tests. The three revenue totals (by month, customer and product) are also worked out from the spreadsheet in plain TypeScript, without SQL, and both ways agree. The demo company's total is PKR 1,792,500.

**Live results, checked on 23 December 2026:**

| Checked | Claude | ChatGPT |
| --- | --- | --- |
| Explains the five tables and their links | Yes | Yes |
| Top customers in November | Not saved here | Lahore Mart 58,440, Ravi Wholesale 51,450, Margalla Stores 43,350 |
| Top products in 2026 | Cooking Oil 577,400, Basmati Rice 268,040, Black Tea 202,950 | Not asked |
| Why Karachi Foods had two cities | Yes, an update anomaly | Not asked |

Every figure matches one worked out separately from the database or the spreadsheet rows. Screenshots: `claude.png`, `claude-schema.png`, `chatgpt.png` and `chatgpt-schema.png`.

**Known limits:**
- The server signs in to Neon as the database owner. Step 6 gives it a role with fewer rights and adds row-level security. Until then, the company filter in each query keeps companies apart.
- Each call opens a new connection to Neon, which is slow. Step 6 adds Hyperdrive for this.
- `compare_designs` counts a customer's old sales under the city they are in today.

## Run it

- `npm run db:migrate` applies the migrations to the database in `.dev.vars`.
- `npm run db:seed -- <company ID>` copies the demo sales into a company.
- Add `--live` to either one to use the live branch instead of the practice one.
- `npm test`, `npm run typecheck`, `npm run dev`

## Practice questions

Practice: 1 C, 2 A, 3 D, 4 B, 5 A, 6 C, 7 C, 8 D, 9 A, 10 C, 11 D, 12 C, 13 B, 14 B, 15 B

Score: 13 of 15. Missed 7 (answer B) and 15 (answer A).

## Reflection
- What I learned: I learned how 1NF, 2NF and 3NF keep each fact in one place, and why unit_price stays on order_items as a deliberate copy of the price at the time of sale.

- What was hard and how I got past it: The hardest part to learn was why org_id (the company) must be in every primary key and foreign key. I understood it by studying the ER diagram and checking that no link could join two different companies.

- What I will learn next on my own: I will learn how Hyperdrive and Row-Level Security make this database safer and ready for production.
