# Fixture shop

A small local shop (sign in, products, cart, checkout) for offline evaluation. Nothing leaves the machine and no AI provider is needed.

- `pnpm run eval:fixture` walks the journey against every mutation and prints a table. Add `-- --json` for JSON, or `-- --out <file>` to also save it.
- `pnpm --filter @silly-rabbit/fixture-app run serve -- --mutation moved-button` serves the shop on `http://127.0.0.1:4310`.

Mutations: `reordered-data`, `renamed-button`, `moved-button`, `removed-target`. Each is a server setting; `none` restores the original pages.

"Changed screens" compares the engine's screen fingerprints with an unmodified run. Those fingerprints mask element names, so a renamed button shows up only as a stopped journey. They keep numbers, so reordering priced products changes the products screen.
