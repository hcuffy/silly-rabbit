interface ExampleSelectProps {
  label: string;
  placeholder: string;
  examples: readonly string[];
  onPick: (example: string) => void;
}

export function ExampleSelect(props: ExampleSelectProps) {
  const { label, placeholder, examples, onPick } = props;

  return (
    <select
      aria-label={label}
      value=""
      onChange={(event) => {
        if (event.target.value) {
          onPick(event.target.value);
        }
      }}>
      <option value="">{placeholder}</option>
      {examples.map((example) => (
        <option key={example} value={example}>
          {example}
        </option>
      ))}
    </select>
  );
}
