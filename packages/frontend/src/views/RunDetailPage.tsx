import { useLocation, useNavigate, useParams } from "react-router";
import { RunDetail } from "./RunDetail.js";

interface RunDetailNavigationState {
  runNumber?: number;
}

export function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  if (!id) {
    return null;
  }

  const runNumber = (location.state as RunDetailNavigationState | null)?.runNumber;
  return <RunDetail runId={id} runNumber={runNumber} onDeleted={() => void navigate("/runs")} />;
}
