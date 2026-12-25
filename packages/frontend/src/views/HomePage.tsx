import { useNavigate } from "react-router";
import { QuickLaunchPanel } from "./QuickLaunchPanel.js";

export function HomePage() {
  const navigate = useNavigate();
  const onCreated = (runId: string): void => void navigate(`/runs/${runId}`);

  return (
    <div className="home-page">
      <QuickLaunchPanel onCreated={onCreated} />
    </div>
  );
}
