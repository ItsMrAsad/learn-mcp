import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const ListOrdersInput = z.object({
  date_from: isoDate.optional().describe("Only orders on or after this date (YYYY-MM-DD)"),
  date_to: isoDate.optional().describe("Only orders on or before this date (YYYY-MM-DD)"),
  customer_id: z.number().int().positive().optional().describe("Only this customer's orders"),
  product_id: z.number().int().positive().optional().describe("Only orders that include this product"),
  order_id: z.number().int().positive().optional().describe("Find one order by its ID within this company"),
  limit: z.number().int().min(1).max(50).default(20).describe("Orders per page, 1 to 50"),
  cursor: z.string().max(200).optional().describe("The next_cursor from the previous page"),
});
export type ListOrdersInput = z.infer<typeof ListOrdersInput>;

export const OrderPage = z.object({
  orders: z.array(z.object({
    order_id: z.number(), order_ref: z.string(), order_date: z.string(),
    customer_id: z.number(), customer: z.string(), lines: z.number(), total: z.number(),
  })),
  next_cursor: z.string().nullable(),
});

export const SalesSummary = z.object({
  group_by: z.enum(["month", "product", "customer"]),
  rows: z.array(z.object({ key: z.string(), orders: z.number(), units: z.number(), revenue: z.number() })),
  totals: z.object({ orders: z.number(), units: z.number(), revenue: z.number(), groups: z.number() }),
});

// Headline numbers for one period (show_kpis). The widget draws them as cards.
export const KpiInput = z.object({
  date_from: isoDate.optional().describe("Only sales on or after this date (YYYY-MM-DD)"),
  date_to: isoDate.optional().describe("Only sales on or before this date (YYYY-MM-DD)"),
});
export type KpiInput = z.infer<typeof KpiInput>;

export const KpiSummary = z.object({
  date_from: z.string().nullable(),
  date_to: z.string().nullable(),
  revenue: z.number(),
  orders: z.number(),
  units: z.number(),
  months: z.number().int().nonnegative(),
  average_order_value: z.number().nullable(),
});

export const CreateOrderInput = z.object({
  customer_id: z.number().int().positive().describe("The customer placing the order"),
  order_date: isoDate.optional().describe("The order date (YYYY-MM-DD). Defaults to today."),
  items: z
    .array(z.object({
      product_id: z.number().int().positive().describe("The product"),
      quantity: z.number().int().min(1).max(10_000).describe("How many, 1 to 10,000"),
    }))
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((i) => i.product_id)).size === items.length, "List each product once")
    .describe("1 to 20 lines, each product once"),
});
export type CreateOrderInput = z.infer<typeof CreateOrderInput>;

export const CreatedOrder = z.object({
  order_id: z.number(), order_ref: z.string(), order_date: z.string(), customer: z.string(),
  lines: z.array(z.object({
    line_no: z.number(), product_id: z.number(), product: z.string(), quantity: z.number(), unit_price: z.number(),
  })),
  total: z.number(),
});

export const OrderOptions = z.object({
  customers: z.array(z.object({ id: z.number(), name: z.string() })),
  products: z.array(z.object({ id: z.number(), name: z.string(), price: z.number() })),
});
