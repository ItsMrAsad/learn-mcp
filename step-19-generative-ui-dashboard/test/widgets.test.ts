import { describe, expect, it } from "vitest";
import { widgetUris } from "../src/widget-resources";
import { callTool, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

describe("Stockroom widgets", () => {
  it("advertises and serves the five self-contained app resources", async () => {
    const user = await signUp("widget-metadata");
    const tenant = await tenantFor(user.userId, user.orgId);
    const list = await rpcAs(tenant, "tools/list", {});
    const links = [
      ["list_orders", widgetUris.orders],
      ["get_sales_summary", widgetUris.sales],
      ["show_kpis", widgetUris.kpis],
      ["open_order_form", widgetUris.form],
      ["get_report_status", widgetUris.task],
    ];

    for (const [name, uri] of links) {
      expect(list.result.tools).toContainEqual(expect.objectContaining({
        name, _meta: expect.objectContaining({ ui: expect.objectContaining({ resourceUri: uri }) }),
      }));
      const reply = await rpcAs(tenant, "resources/read", { uri }, uri);
      expect(reply.result.contents[0]).toMatchObject({ uri, mimeType: "text/html;profile=mcp-app" });
      const html: string = reply.result.contents[0].text;
      expect(html).toContain("<script");
      expect(html).toContain("<style");
      expect(html).not.toMatch(/<script[^>]+\bsrc=|<link[^>]+stylesheet/i);
    }
  });

  it("loads choices without creating an order and scopes submission to the signed-in company", async () => {
    const owner = await signUp("widget-owner");
    const other = await signUp("widget-other");
    await seedSales(owner.orgId);
    const tenant = await tenantFor(owner.userId, owner.orgId);
    const otherTenant = await tenantFor(other.userId, other.orgId);

    const latest = await callTool(tenant, "list_orders", { limit: 1 });
    const options = await callTool(tenant, "open_order_form", {});
    const { customers, products } = options.result.structuredContent;
    expect(customers.length).toBeGreaterThan(0);
    expect(products.length).toBeGreaterThan(0);
    expect(options.result.content[0].text).toContain("Order form ready");
    const afterOpen = await callTool(tenant, "list_orders", { limit: 1 });
    expect(afterOpen.result.structuredContent).toEqual(latest.result.structuredContent);

    const otherOptions = await callTool(otherTenant, "open_order_form", {});
    expect(otherOptions.result.structuredContent).toEqual({ customers: [], products: [] });
    const request = { customer_id: customers[0].id, items: [{ product_id: products[0].id, quantity: 2 }] };
    const refused = await callTool(otherTenant, "create_order", request);
    expect(refused.result.isError).toBe(true);
    const saved = await callTool(tenant, "create_order", request);
    expect(saved.result.structuredContent).toMatchObject({
      customer: customers[0].name, lines: [{ product_id: products[0].id, quantity: 2 }],
    });
  });
});
