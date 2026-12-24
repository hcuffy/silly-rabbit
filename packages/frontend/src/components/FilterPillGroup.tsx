export interface FilterPillOption<Value extends string> {
  value: Value;
  label: string;
  count: number;
}

interface FilterPillGroupProps<Value extends string> {
  groupLabel: string;
  value: Value;
  options: readonly FilterPillOption<Value>[];
  onChange: (value: Value) => void;
}

export function FilterPillGroup<Value extends string>({ groupLabel, value, options, onChange }: FilterPillGroupProps<Value>) {
  return (
    <div className="filter-pills" role="group" aria-label={`Filter findings by ${groupLabel}`}>
      <span className="filter-pills__label" aria-hidden="true">
        {groupLabel}
      </span>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`filter-pills__button${value === option.value ? " filter-pills__button--active" : ""}`}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}>
          {option.label} ({option.count})
        </button>
      ))}
    </div>
  );
}
