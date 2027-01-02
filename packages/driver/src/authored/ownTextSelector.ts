export function ownTextSelector(value: string): string {
  const quoted = value
    .replaceAll(/\s+/g, " ")
    .trim()
    .split("'")
    .map((part) => `'${part}'`)
    .join(`, "'", `);
  return `xpath=//*[text()[normalize-space()=concat('', ${quoted})]]`;
}
