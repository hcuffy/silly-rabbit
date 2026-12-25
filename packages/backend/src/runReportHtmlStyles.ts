export const REPORT_STYLES = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --surface: #f8fafc; --border: #e2e8f0; --text: #14181f; --muted: #4b5563; --accent: #0f766e;
  --critical-bg: #fef2f2; --critical: #b91c1c; --warning-bg: #fffbeb; --warning: #92400e; --neutral-bg: #eef2f7; --neutral: #475569;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1217; --surface: #161a21; --border: #2c3440; --text: #e6e9ee; --muted: #a3adbb; --accent: #2dd4bf;
    --critical-bg: #3a1618; --critical: #fca5a5; --warning-bg: #33260a; --warning: #fcd34d; --neutral-bg: #252c36; --neutral: #cbd5e1;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--bg); color: var(--text); overflow-wrap: anywhere;
  font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif;
}
main { max-width: 960px; margin: 0 auto; padding: 32px 16px; }
h1 { font-size: 1.75rem; line-height: 1.25; margin: 0 0 8px; }
h2 { font-size: 1.25rem; margin: 32px 0 12px; }
h3 { font-size: 1.05rem; margin: 8px 0; }
h4 { font-size: 0.9rem; margin: 12px 0 4px; }
a { color: var(--accent); }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85em; white-space: pre-wrap; }
.muted, .empty, dt { color: var(--muted); }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 12px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin: 0 0 8px; }
.tiles div { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; }
.tiles dd { margin: 0; font-size: 1.25rem; font-weight: 600; }
.facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px 16px; margin: 12px 0 0; }
.facts dt, .tiles dt { font-size: 0.8rem; }
.facts dd { margin: 0; }
.badges { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; }
.badge { border-radius: 999px; padding: 1px 10px; font-size: 0.75rem; font-weight: 600; background: var(--neutral-bg); color: var(--neutral); }
.badge--critical, .badge--high, .badge--failed { background: var(--critical-bg); color: var(--critical); }
.badge--medium, .badge--warning, .badge--cancelled { background: var(--warning-bg); color: var(--warning); }
.finding { border-left: 4px solid var(--border); }
.finding--critical, .finding--high { border-left-color: var(--critical); }
.finding--medium, .finding--warning { border-left-color: var(--warning); }
.description { white-space: pre-wrap; margin: 8px 0; }
summary { cursor: pointer; color: var(--accent); margin-top: 8px; }
.evidence { padding-left: 20px; margin: 0; }
.table-scroll { overflow-x: auto; }
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; overflow-wrap: normal; }
.timeline { list-style: none; padding: 0; margin: 0; }
.timeline li { display: flex; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--border); }
.timeline .step-number { min-width: 2ch; color: var(--muted); }
.timeline .step-body { flex: 1; min-width: 0; }
.timeline .step-offset { font-variant-numeric: tabular-nums; color: var(--muted); }
@media print {
  :root { color-scheme: light; --bg: #ffffff; --surface: #ffffff; --border: #cbd5e1; --text: #000000; --muted: #374151; --accent: #0f766e;
    --critical-bg: #fef2f2; --critical: #b91c1c; --warning-bg: #fffbeb; --warning: #92400e; --neutral-bg: #eef2f7; --neutral: #334155; }
  main { max-width: none; padding: 0; }
  .card, .timeline li, .tiles div { break-inside: avoid; }
  summary { display: none; }
  details::details-content { content-visibility: visible; display: block; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;
