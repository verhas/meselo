// Command line runner: node src/cli.ts [broker-id ...]

import { CANDIDATES } from "./brokers.ts";
import { CHECKS, checkBroker, formatResult, type CheckResult, type CheckName } from "./checks.ts";

const wanted = process.argv.slice(2);
const brokers = wanted.length ? CANDIDATES.filter((b) => wanted.includes(b.id)) : CANDIDATES;

const results = new Map<string, Partial<Record<CheckName, CheckResult>>>();

await Promise.all(
  brokers.map(async (b) => {
    const row: Partial<Record<CheckName, CheckResult>> = {};
    results.set(b.id, row);
    await checkBroker(b, (check, r) => (row[check] = r));
  }),
);

const width = Math.max(...brokers.map((b) => b.id.length));
for (const b of brokers) {
  const row = results.get(b.id) ?? {};
  const cells = CHECKS.map((c) => `${c}: ${row[c] ? formatResult(row[c]) : "-"}`);
  console.log(`${b.id.padEnd(width)}  ${cells.join(" | ")}`);
}
process.exit(0);
