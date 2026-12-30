import { useDownloadRunReport } from "../lib/reportQueries.js";

export function RunReportExport({ runId }: { runId: string }) {
  const download = useDownloadRunReport();
  const pendingFormat = download.isPending ? download.variables.format : undefined;

  return (
    <div className="run-controls" role="group" aria-label="Export audit report">
      <button
        type="button"
        className="button button--secondary"
        disabled={download.isPending}
        onClick={() => download.mutate({ runId, format: "markdown" })}>
        {pendingFormat === "markdown" ? "Exporting…" : "Export Markdown"}
      </button>
      <button
        type="button"
        className="button button--secondary"
        disabled={download.isPending}
        onClick={() => download.mutate({ runId, format: "json" })}>
        {pendingFormat === "json" ? "Exporting…" : "Export JSON"}
      </button>
      <button
        type="button"
        className="button button--secondary"
        disabled={download.isPending}
        onClick={() => download.mutate({ runId, format: "html" })}>
        {pendingFormat === "html" ? "Exporting…" : "Download HTML"}
      </button>
      <button
        type="button"
        className="button button--secondary"
        disabled={download.isPending}
        onClick={() => download.mutate({ runId, format: "junit" })}>
        {pendingFormat === "junit" ? "Exporting…" : "Export JUnit XML"}
      </button>
      {download.isError && (
        <p className="form-error" role="alert">
          {download.error.message}
        </p>
      )}
    </div>
  );
}
