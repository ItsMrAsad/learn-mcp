import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import orders from "../widgets/dist/orders/index.html?raw";
import sales from "../widgets/dist/sales/index.html?raw";
import kpis from "../widgets/dist/kpis/index.html?raw";
import form from "../widgets/dist/form/index.html?raw";
import task from "../widgets/dist/task/index.html?raw";

export const widgetUris = {
  orders: "ui://stockroom/orders.html",
  sales: "ui://stockroom/sales.html",
  kpis: "ui://stockroom/kpis.html",
  form: "ui://stockroom/order-form.html",
  task: "ui://stockroom/task-status.html",
} as const;

export function registerWidgets(server: McpServer) {
  const widgets = [
    ["Orders table", widgetUris.orders, orders],
    ["Sales chart", widgetUris.sales, sales],
    ["Sales KPI cards", widgetUris.kpis, kpis],
    ["Order form", widgetUris.form, form],
    ["Sales report status", widgetUris.task, task],
  ] as const;

  for (const [name, uri, text] of widgets) {
    registerAppResource(server, name, uri, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text }],
    }));
  }
}
