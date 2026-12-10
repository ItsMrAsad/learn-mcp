import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import type { z } from "zod";
import "./styles.css";

type ToolResult = Awaited<ReturnType<App["callServerTool"]>>;
export type WidgetState<T> = { data: T } | { error: string } | undefined;

export function toolErrorText(result: ToolResult): string {
  return result.content?.find((item) => item.type === "text")?.text ?? "Stockroom could not complete the request.";
}

export function readResult<S extends z.ZodType>(schema: S, result: ToolResult): z.output<S> {
  if (result.isError) throw new Error(toolErrorText(result));
  const parsed = schema.safeParse(result.structuredContent);
  if (!parsed.success) throw new Error("Stockroom returned an unexpected result.");
  return parsed.data;
}

export const formatMoney = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
}).format;
export const formatCount = new Intl.NumberFormat().format;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Stockroom could not complete the request.";
}

export function mount<S extends z.ZodType>(
  title: string,
  schema: S,
  render: (app: App, state: WidgetState<z.output<S>>, input: unknown) => ReactNode,
) {
  const root = createRoot(document.getElementById("root")!);
  const app = new App({ name: title, version: "0.10.0" });
  let state: WidgetState<z.output<S>>;
  let input: unknown;
  const draw = () => root.render(render(app, state, input));
  const applyTheme = (context: Partial<McpUiHostContext> | undefined) => {
    if (context?.theme) applyDocumentTheme(context.theme);
    if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  };

  app.ontoolinput = (event) => {
    input = event.arguments;
    draw();
  };
  app.ontoolresult = (result) => {
    try {
      state = { data: readResult(schema, result) };
    } catch (error) {
      state = { error: errorMessage(error) };
    }
    draw();
  };
  app.onhostcontextchanged = applyTheme;
  draw();
  void app.connect().then(() => applyTheme(app.getHostContext())).catch(() => {
    state = { error: "Could not connect to Stockroom through this chat." };
    draw();
  });
}
