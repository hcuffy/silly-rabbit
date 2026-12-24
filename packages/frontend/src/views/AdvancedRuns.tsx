import { useState } from "react";
import { panelId, TabList, tabId, type TabDefinition } from "../components/Tabs.js";
import { NewExplorerRunForm } from "./NewExplorerRunForm.js";
import { NewRunForm } from "./NewRunForm.js";

type AdvancedRunKind = "charter" | "explorer";

const ADVANCED_RUN_TABS: readonly TabDefinition<AdvancedRunKind>[] = [
  { id: "charter", label: "Charter" },
  { id: "explorer", label: "Explorer" },
];

const ID_PREFIX = "advanced-runs";

export function AdvancedRuns({ onCreated }: { onCreated: (runId: string) => void }) {
  const [kind, setKind] = useState<AdvancedRunKind>("charter");
  const [hasBeenOpened, setHasBeenOpened] = useState(false);

  return (
    <details className="advanced-runs" onToggle={(event) => event.currentTarget.open && setHasBeenOpened(true)}>
      <summary className="advanced-runs__summary">Advanced runs</summary>
      <p className="field-note">
        Run a written charter against a saved target profile, or let the explorer find and test one section of the app by its description.
      </p>
      {hasBeenOpened && (
        <>
          <TabList label="Advanced run type" idPrefix={ID_PREFIX} tabs={ADVANCED_RUN_TABS} activeId={kind} onChange={setKind} />
          {ADVANCED_RUN_TABS.map((tab) => (
            <div key={tab.id} id={panelId(ID_PREFIX, tab.id)} role="tabpanel" aria-labelledby={tabId(ID_PREFIX, tab.id)} hidden={kind !== tab.id}>
              {tab.id === "charter" ? <NewRunForm onCreated={onCreated} /> : <NewExplorerRunForm onCreated={onCreated} />}
            </div>
          ))}
        </>
      )}
    </details>
  );
}
