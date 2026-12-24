interface LoadingSkeletonProps {
  label: string;
  lines?: number;
}

export function LoadingSkeleton({ label, lines = 4 }: LoadingSkeletonProps) {
  return (
    <div className="skeleton" role="status" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      <div className="skeleton__bar skeleton__bar--title" aria-hidden="true" />
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="skeleton__bar" aria-hidden="true" />
      ))}
    </div>
  );
}
