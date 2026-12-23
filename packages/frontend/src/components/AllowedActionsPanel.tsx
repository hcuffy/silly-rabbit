import { describeAllowedActions, type AllowedActions } from "@silly-rabbit/shared";

export function AllowedActionsPanel({ allowedActions }: { allowedActions: AllowedActions }) {
  return (
    <section className="allowed-actions" aria-label="Scenario allowlist">
      <h3>Scenario allowlist</h3>
      <ul>
        {describeAllowedActions(allowedActions).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="field-note">The destructive-action guard still applies on top of this list.</p>
    </section>
  );
}
