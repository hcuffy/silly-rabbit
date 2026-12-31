import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { evaluateFixtureShop } from "./evaluate.js";
import { formatTable } from "./report.js";
import { startFixtureShop } from "./shop.js";
import { MUTATIONS, type Mutation } from "./types.js";

const USAGE = `usage: cli.ts eval [--json] [--out <file>]
       cli.ts serve [--port <number>] [--mutation ${MUTATIONS.join("|")}]`;

function parseMutation(value: string | undefined): Mutation {
  const mutation = MUTATIONS.find((candidate) => candidate === (value ?? "none"));
  if (!mutation) {
    throw new Error(`unknown mutation "${value}"\n${USAGE}`);
  }
  return mutation;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== "--"),
    allowPositionals: true,
    options: { json: { type: "boolean" }, out: { type: "string" }, port: { type: "string" }, mutation: { type: "string" } },
  });

  if (positionals[0] === "serve") {
    const shop = await startFixtureShop({ mutation: parseMutation(values.mutation), port: Number(values.port ?? 4310) });
    console.log(`fixture shop on ${shop.url}/login (any email and password)`);
    return;
  }
  if (positionals[0] !== "eval") {
    throw new Error(USAGE);
  }
  const report = await evaluateFixtureShop();
  const json = JSON.stringify(report, undefined, 2);
  console.log(values.json ? json : formatTable(report));
  if (values.out) {
    await writeFile(resolve(values.out), `${json}\n`);
  }
  process.exitCode = report.passed ? 0 : 1;
}

await main();
