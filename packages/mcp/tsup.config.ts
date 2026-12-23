import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  clean: true,
  dts: false,
  splitting: false,
  noExternal: ["@silly-rabbit/engine", "@silly-rabbit/driver", "@silly-rabbit/format", "@silly-rabbit/shared"],
});
