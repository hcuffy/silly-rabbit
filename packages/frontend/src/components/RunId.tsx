import { useState } from "react";

const TRUNCATED_LENGTH = 8;
const COPY_FEEDBACK_DURATION_MS = 1500;

type CopyState = "idle" | "copied" | "failed";

export function RunId({ id }: { id: string }) {
  const [copyState, setCopyState] = useState<CopyState>("idle");

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      setCopyState("failed");
      return;
    }
    setCopyState("copied");
    setTimeout(() => setCopyState((current) => (current === "copied" ? "idle" : current)), COPY_FEEDBACK_DURATION_MS);
  }

  return (
    <span className="run-id" title={id}>
      <code className="run-id__short">{id.slice(0, TRUNCATED_LENGTH)}</code>
      <button
        type="button"
        className="run-id__copy"
        aria-label="Copy full run ID"
        onClick={(event) => {
          event.stopPropagation();
          void handleCopy();
        }}>
        {copyState === "copied" ? "Copied!" : "Copy"}
      </button>
      {copyState === "failed" && (
        <span className="run-id__fallback" onClick={(event) => event.stopPropagation()}>
          <span className="form-error" role="alert">
            Copying failed. Select the run ID and copy it manually.
          </span>
          <input
            className="run-id__full"
            aria-label="Full run ID"
            readOnly
            autoFocus
            value={id}
            size={id.length}
            onFocus={(event) => event.currentTarget.select()}
          />
        </span>
      )}
    </span>
  );
}
