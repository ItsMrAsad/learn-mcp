import type { ReactNode } from "react";

// The widget library: small pieces that every widget page is built from. Each
// piece takes plain props, so one figure looks the same in every widget, and the
// colours come from the host's theme (styles.css). Text from the server is always
// shown as text, never as HTML, so a product name cannot run as code.

/** The box that holds KPI cards at the top of a widget. */
export function KpiRow({ children }: { children: ReactNode }) {
  return <dl className="totals">{children}</dl>;
}

/** One headline figure: a label, the figure, and an optional line under it. */
export function KpiCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {hint && <dd className="hint">{hint}</dd>}
    </div>
  );
}

export type Bar = { label: string; value: number; display: string };

/** A list of labelled bars. The biggest value fills the track; `display` is the figure shown. */
export function BarChart({ caption, bars }: { caption: string; bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <figure>
      <figcaption>{caption}</figcaption>
      <ul className="chart" role="list">
        {bars.map((bar, index) => (
          <li key={`${index}-${bar.label}`}>
            <div><span>{bar.label}</span><strong className="number">{bar.display}</strong></div>
            <div className="track" aria-hidden="true"><span style={{ width: `${(bar.value / max) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export type Column = { label: string; numeric?: boolean };
export type Row = { key: string | number; cells: ReactNode[] };

/** A table in a scrolling region. The first column is the row heading; numeric columns align to the end. */
export function DataTable({ titleId, columns, rows }: { titleId: string; columns: Column[]; rows: Row[] }) {
  return (
    <div className="table-scroll" role="region" aria-labelledby={titleId} tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.label} scope="col" className={column.numeric ? "number" : undefined}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) => index === 0
                ? <th key={index} scope="row">{cell}</th>
                : <td key={index} className={columns[index]?.numeric ? "number" : undefined}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
