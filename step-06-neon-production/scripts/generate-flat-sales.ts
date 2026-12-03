// Generates db/migrations/0001_staging_flat_sales.sql: one year of sales for
// the demo company, shaped like the messy spreadsheet Stockroom's customers
// send. Deterministic (fixed seed), so the file is the same every run.
//
//   node scripts/generate-flat-sales.ts
//
// The mess is on purpose, so the normalization steps have something to fix:
// - one row per order line, repeating the customer's and product's details;
// - a few cells with several products in them ("A; B"), which breaks 1NF;
// - Karachi Foods' city typed differently on later orders (update anomaly);
// - prices that changed during the year.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

const DEMO_ORG = "org_demo";

// A tiny seeded random generator, so the data never changes between runs.
let seed = 20261203;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

const customers = [
  { name: "Karachi Foods", email: "orders@karachifoods.pk", city: "Karachi" },
  { name: "Lahore Traders", email: "buying@lahoretraders.pk", city: "Lahore" },
  { name: "Indus Pharmacy", email: "stock@induspharmacy.pk", city: "Hyderabad" },
  { name: "Peshawar Mart", email: "admin@peshawarmart.pk", city: "Peshawar" },
  { name: "Quetta Cold Store", email: "info@quettacold.pk", city: "Quetta" },
  { name: "Faisal Clinics", email: "supplies@faisalclinics.pk", city: "Faisalabad" },
  { name: "Multan Dairy", email: "procure@multandairy.pk", city: "Multan" },
  { name: "Capital Hospital", email: "store@capitalhospital.pk", city: "Islamabad" },
  { name: "Sialkot Sports Cafe", email: "hello@sialkotcafe.pk", city: "Sialkot" },
  { name: "Rawal Grocers", email: "orders@rawalgrocers.pk", city: "Rawalpindi" },
  { name: "Gwadar Seafood", email: "ops@gwadarseafood.pk", city: "Gwadar" },
  { name: "Swat Valley Hotel", email: "kitchen@swatvalley.pk", city: "Mingora" },
];

const products = [
  { name: "Vaccine Cooler 25L", category: "Cold Chain", price: 18500 },
  { name: "Ice Pack 1kg", category: "Cold Chain", price: 350 },
  { name: "Temperature Logger", category: "Cold Chain", price: 4200 },
  { name: "Insulated Box 40L", category: "Cold Chain", price: 9800 },
  { name: "Food Container 1L (pack of 50)", category: "Packaging", price: 2600 },
  { name: "Cling Film Roll 300m", category: "Packaging", price: 1450 },
  { name: "Corrugated Carton L", category: "Packaging", price: 95 },
  { name: "Surface Disinfectant 5L", category: "Cleaning", price: 2100 },
  { name: "Floor Cleaner 5L", category: "Cleaning", price: 1300 },
  { name: "Nitrile Gloves (box of 100)", category: "Safety", price: 1650 },
  { name: "Face Masks (box of 50)", category: "Safety", price: 700 },
  { name: "First Aid Kit", category: "Safety", price: 3200 },
];

type Line = { product: (typeof products)[number]; qty: number; price: number };
const rows: string[] = [];
const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

let orderNo = 1000;
// December 2025 to November 2026: one year up to this step.
for (let month = 0; month < 12; month++) {
  const year = month === 0 ? 2025 : 2026;
  const mm = month === 0 ? 12 : month;
  const ordersThisMonth = between(8, 13);
  for (let i = 0; i < ordersThisMonth; i++) {
    orderNo += 1;
    const customer = pick(customers);
    const day = between(1, 28);
    const date = `${year}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    // Update anomaly: after June, someone typed Karachi Foods' city differently.
    const city = customer.name === "Karachi Foods" && month >= 7 ? "Karachi (Korangi)" : customer.city;

    const lineCount = between(1, 4);
    const chosen = new Set<number>();
    while (chosen.size < lineCount) chosen.add(between(0, products.length - 1));
    const lines: Line[] = [...chosen].map((p) => {
      const product = products[p];
      // Prices rose 10% from August, so the same product has two prices in the year.
      const price = month >= 8 ? Math.round(product.price * 1.1) : product.price;
      return { product, qty: product.price < 500 ? between(10, 200) : between(1, 12), price };
    });

    // About one order in fifteen was typed with all its products in one cell.
    const squashed = lines.length > 1 && rand() < 0.07;
    const ref = `SO-${orderNo}`;
    if (squashed) {
      rows.push(
        `(${sql(DEMO_ORG)}, ${sql(ref)}, ${sql(date)}, ${sql(customer.name)}, ${sql(customer.email)}, ${sql(city)}, ` +
          `${sql(lines.map((l) => l.product.name).join("; "))}, ${sql(lines.map((l) => l.product.category).join("; "))}, ` +
          `${sql(lines.map((l) => l.price).join("; "))}, ${sql(lines.map((l) => l.qty).join("; "))})`,
      );
    } else {
      for (const l of lines) {
        rows.push(
          `(${sql(DEMO_ORG)}, ${sql(ref)}, ${sql(date)}, ${sql(customer.name)}, ${sql(customer.email)}, ${sql(city)}, ` +
            `${sql(l.product.name)}, ${sql(l.product.category)}, ${sql(String(l.price))}, ${sql(String(l.qty))})`,
        );
      }
    }
  }
}

const out = `-- 0001: the flat spreadsheet, loaded as it arrives.
-- Generated by scripts/generate-flat-sales.ts (fixed seed). Do not edit by hand.
--
-- One row per order line. Every row repeats the customer's name, email and
-- city and the product's name, category and price, and a few rows squeeze
-- several products into one cell ("A; B"). The cells are text because that's
-- how a spreadsheet export arrives. Migrations 0002 to 0004 clean it up.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  row_id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         text NOT NULL,  -- the company (tenant) the spreadsheet belongs to
  order_ref      text NOT NULL,
  order_date     text NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,
  product_names  text NOT NULL,  -- sometimes "A; B"
  categories     text NOT NULL,  -- sometimes "A; B"
  unit_prices    text NOT NULL,  -- sometimes "350; 1450"
  quantities     text NOT NULL   -- sometimes "10; 2"
);

CREATE INDEX flat_sales_org_idx ON staging.flat_sales (org_id);

INSERT INTO staging.flat_sales
  (org_id, order_ref, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities)
VALUES
${rows.join(",\n")};
`;

writeFileSync(join(import.meta.dirname, "..", "db", "migrations", "0001_staging_flat_sales.sql"), out);
console.log(`Wrote ${rows.length} rows to db/migrations/0001_staging_flat_sales.sql`);
