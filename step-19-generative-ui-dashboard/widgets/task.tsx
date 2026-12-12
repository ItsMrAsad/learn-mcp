import type { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { RunStatus } from "../src/report-shapes";
import { errorMessage, formatCount, mount, readResult } from "./host";
import { KpiCard, KpiRow } from "./library";

type Status = z.infer<typeof RunStatus>;
const terminal = new Set(["published", "refused", "expired", "cancelled", "failed"]);
const labels: Record<Status["state"], string> = {
  queued: "Queued",
  awaiting_confirmation: "Waiting for report range confirmation",
  reading_sales: "Reading sales",
  saving_draft: "Saving the draft",
  awaiting_approval: "Waiting for admin approval",
  published: "Published",
  refused: "Refused",
  expired: "Approval expired",
  cancelled: "Cancelled",
  failed: "Failed",
};

function TaskStatus({ app, initial }: { app: App; initial: Status }) {
  const [status, setStatus] = useState(initial);
  const [error, setError] = useState<string>();
  const done = terminal.has(status.state);

  useEffect(() => {
    if (done) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const reply = await app.callServerTool({ name: "get_report_status", arguments: { run_id: initial.run_id } });
        if (stopped) return;
        const next = readResult(RunStatus, reply);
        setStatus(next);
        setError(undefined);
        if (!terminal.has(next.state)) timer = setTimeout(refresh, 5000);
      } catch (cause) {
        if (stopped) return;
        setError(errorMessage(cause));
        timer = setTimeout(refresh, 10000);
      }
    };
    timer = setTimeout(refresh, 5000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [app, done, initial.run_id]);

  return (
    <main>
      <header>
        <h1>Sales report from January {status.year}</h1>
        <p role="status">{labels[status.state]}{status.reason && ` · ${status.reason}`}</p>
      </header>
      {error && <p role="alert">{error}</p>}
      {status.report && (
        <>
          <KpiRow>
            <KpiCard label="Orders" value={formatCount(status.report.order_count)} />
            <KpiCard label="Total revenue" value={status.report.total_revenue} />
          </KpiRow>
          {([
            ["Monthly revenue", status.report.by_month],
            ["Top products", status.report.by_product],
            ["Top customers", status.report.by_customer],
          ] as const).map(([title, entries]) => (
            <details key={title} className="line">
              <summary>{title}</summary>
              <ul className="chart">{entries.map((row) => (
                <li key={"id" in row ? row.id : row.label}>
                  <div><span>{row.label}</span><span className="number">{row.revenue}</span></div>
                </li>
              ))}</ul>
            </details>
          ))}
        </>
      )}
    </main>
  );
}

mount("Stockroom report status", RunStatus, (app, state) => {
  if (!state) return <p role="status">Loading report status…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  return <TaskStatus key={state.data.run_id} app={app} initial={state.data} />;
});
