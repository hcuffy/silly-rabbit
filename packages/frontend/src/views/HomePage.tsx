import { useNavigate } from "react-router";
import { AdvancedRuns } from "./AdvancedRuns.js";
import { QuickLaunchPanel } from "./QuickLaunchPanel.js";

export function HomePage() {
  const navigate = useNavigate();
  const onCreated = (runId: string): void => void navigate(`/runs/${runId}`);

  return (
    <div className="home-page">
      <QuickLaunchPanel onCreated={onCreated} />
      <AdvancedRuns onCreated={onCreated} />
    </div>
  );
}
