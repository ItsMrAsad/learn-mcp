Live MCP URL: https://learn-mcp-step-05.iammrqureshi.workers.dev/mcp

# Step 05: a real sales database on Neon

Notes weren't enough anymore: Stockroom's customers want to ask about their sales, like "who bought the most last month?", and their history arrives as one messy spreadsheet. So this step loads that spreadsheet into Neon Postgres, cleans it up into proper tables one normal form at a time, and puts three read-only tools on top.

**Done when:** the migrations run cleanly on a fresh Neon branch, the model can explain the schema and answer business questions in Claude and ChatGPT, and each company only ever sees its own sales.

## What I did

1. Copied Step 04 and renamed it to `learn-mcp-step-05`, with its own D1 database for sign-in (`learn-mcp-step-05-auth`). The KV notes are gone: sales data replaces them.
2. Made a Neon project with a branch `step-05` for this step (and `step-05-dev` to experiment on), so later steps get their own branches and never break this one.
3. Connected to Neon with `pg`, using the `DATABASE_URL` secret. Every connection has an error listener, so a dropped connection is logged instead of crashing the request.
4. Wrote a small migration runner (`npm run db:migrate`) that applies `db/migrations/0001...` in order, each in a transaction, and records each file in `schema_migrations` so it never runs twice.
5. Loaded a year of messy sales into `staging.flat_sales`, then normalized it in three migrations (below).
6. Added three read-only tools: `describe_schema`, `answer_business_question` and `compare_designs`.
7. Added `npm run db:seed -- my@email` to copy the demo sales into my own company.

## Tables, rows and keys, using what we made

- A **table** is one kind of thing: `customers`, `orders`. A **row** is one of them: one customer, one order.
- A **primary key** is what makes a row unique. In `orders` it's `(org_id, order_id)`: the company and the order number together.
- A **foreign key** points at a row in another table. `orders (org_id, customer_id)` must match a real row in `customers`, and because the company is part of it, an order can never point at another company's customer. I tested this: the database refuses it.

## The spreadsheet, and what's wrong with it

`staging.flat_sales` has 313 rows, one per order line. Every row repeats the customer's name, email and city and the product's name, category and price. Some cells squeeze several products in, like `Nitrile Gloves; Temperature Logger; First Aid Kit`.

That causes three kinds of problems (anomalies):
- **Update anomaly:** Karachi Foods' city is on every row, so when someone typed it as "Karachi (Korangi)" on later orders, the same customer ended up with two cities.
  `SELECT customer_name, array_agg(DISTINCT customer_city) FROM staging.flat_sales GROUP BY 1 HAVING count(DISTINCT customer_city) > 1;`
- **Insert anomaly:** I can't add a new customer or product until they're part of a sale, because there's no row for them otherwise.
- **Delete anomaly:** if I delete the only order a customer ever made, I lose the customer's details too.
  `SELECT customer_name, count(DISTINCT order_ref) FROM staging.flat_sales GROUP BY 1 ORDER BY 2;` shows who depends on a single order.

## 1NF, 2NF and 3NF, one at a time

**1NF (migration 0002, view `staging.sales_1nf`)**
- Rule: one value per cell, and a real key for each row.
- Broken by: `product_names`, `categories`, `unit_prices` and `quantities`, which sometimes hold several values.
- Fix: split those cells into one row per product, give each row the key `(org_id, order_ref, line_no)`, and give each value its type (date, number). 313 rows became 325 order lines.

**2NF (migration 0003, views `orders_2nf`, `order_lines_2nf`, `products_2nf`)**
- Rule: every column must depend on the whole key, not part of it.
- Broken by: the date and customer details depend only on `order_ref` (part of the key), and the category depends only on the product.
- Fix: split into orders (one row per order), order lines (one row per line) and products (one row per product).

**3NF (migration 0004, real tables)**
- Rule: no column may depend on another non-key column.
- Broken by: in orders, the customer's name and city depend on the customer's email, not on the order. In products, the category is a name repeated on every product.
- Fix: `customers` and `categories` get their own tables, and orders and products point at them by key. Every table has `org_id` in its primary key and its foreign keys, plus NOT NULL, CHECK and UNIQUE rules.

**Why `unit_price` is copied onto `order_items` on purpose:** prices rose 10% in August, so Ice Pack 1kg sold at 350 and later 385. The product keeps one current `list_price`, but each order line keeps the price it was really sold at, or last year's orders would add up wrong. That repetition is history, not an anomaly.

## ER diagram

```mermaid
erDiagram
  categories ||--o{ products : "has"
  customers  ||--o{ orders   : "places"
  orders     ||--|{ order_items : "contains"
  products   ||--o{ order_items : "sold as"

  categories {
    text org_id PK
    bigint category_id PK
    text name "unique per company"
  }
  customers {
    text org_id PK
    bigint customer_id PK
    text name
    text email "unique per company"
    text city
  }
  products {
    text org_id PK
    bigint product_id PK
    bigint category_id FK
    text name "unique per company"
    numeric list_price
  }
  orders {
    text org_id PK
    bigint order_id PK
    text order_ref "unique per company"
    bigint customer_id FK
    date order_date
  }
  order_items {
    text org_id PK
    bigint order_id PK
    int line_no PK
    bigint product_id FK
    int quantity
    numeric unit_price "price at time of sale"
  }
```

After loading: 12 customers, 4 categories, 12 products, 129 orders and 325 order lines.

## The tools

- `describe_schema`: reads the real tables, columns and keys from Postgres' own catalog.
- `answer_business_question`: the model picks one of ten named questions (monthly revenue, top products, top customers, revenue by category, revenue by city, average order value, repeat customers, largest orders, slow movers, price changes). Each runs a fixed query. The model never writes SQL.
- `compare_designs`: runs the same question on the spreadsheet and on the clean tables, for customer cities, product prices or total revenue, and explains the difference.

Every query is filtered by `org_id = $1`, and `$1` is always the company from the signed-in user's token.

## Testing

38 tests, against a **real Postgres** (PGlite, started for the test run), not a mock, so a wrong SQL statement fails the test. The same migration runner sets it up, and running it twice must do nothing. They cover all ten questions, the three comparisons, the schema description, refusing unknown questions, and isolation: an empty company sees none of another company's sales, and the database refuses an order that points at another company's customer.

## What I saw

I signed in from Claude (Anas) and ChatGPT (Asad), two separate accounts with their own companies, and seeded both with `npm run db:seed`, so each has 129 orders.

- **Claude:** I asked it to explain the schema and show my top products and monthly revenue. It used the Stockroom tools and listed what each one does.
  ![Claude](claude.png)
- **ChatGPT:** I asked why the spreadsheet gave Karachi Foods two cities. It called `compare_designs` and showed "Karachi" and "Karachi (Korangi)" in the spreadsheet, but one city in the clean `customers` table, and called it an update anomaly.
  ![ChatGPT](chatgpt.png)
  ![ChatGPT, clean tables](chatgpt-2.png)
- The connectors: [Claude](claude-connector.png), [ChatGPT](chatgpt-connector.png).

## Run it

```powershell
npm install
npm test
npm run db:migrate              # Neon: uses DATABASE_URL from .dev.vars
npm run db:migrate:remote       # D1 sign-in tables
npm run db:seed -- my@email.com # copy the demo sales into my company
npm run deploy
```

## Known limits

- Each tool call opens a new connection to Neon, which is slow-ish. Step 06 adds Hyperdrive to pool connections.
- The company filter is in every query, but the database doesn't enforce it yet. Step 06 adds row-level security, so even a buggy query can't cross companies.
- The tools only read. Writing orders comes in Step 06.
