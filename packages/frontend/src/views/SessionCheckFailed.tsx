interface SessionCheckFailedProps {
  message: string;
  onRetry: () => void;
}

export function SessionCheckFailed({ message, onRetry }: SessionCheckFailedProps) {
  return (
    <main>
      <p className="form-error" role="alert">
        Could not check your session: {message}
      </p>
      <button type="button" className="button button--primary" onClick={onRetry}>
        Retry
      </button>
    </main>
  );
}
