// Builds the card set catalog from public/decks/<id>/: deck.json gives the
// name and a one-line license, LICENSE the full terms, the card-NNN.webp files
// the cards. The game imports it as
// "virtual:decks", so adding a set is adding a directory. See games/meselo/docs/card-sets.md.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

export type DeckInfo = { id: string; name: string; license: string; cards: number };

const ID = /^[a-z0-9][a-z0-9-]*$/;
const CARD = /^card-(\d{3})\.webp$/;

export function readDecks(dir: string): DeckInfo[] {
  if (!existsSync(dir)) return [];
  const decks: DeckInfo[] = [];
  for (const id of readdirSync(dir).sort()) {
    const manifest = join(dir, id, "deck.json");
    if (!existsSync(manifest)) continue;
    if (!ID.test(id)) throw new Error(`card set "${id}": directory names are lowercase letters, digits and -`);
    const meta = JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown; license?: unknown };
    if (typeof meta.name !== "string" || meta.name.trim() === "") {
      throw new Error(`${manifest}: needs "name", the set's name as players see it`);
    }
    // Every set may come with its own terms, so none ships without stating them.
    if (typeof meta.license !== "string" || meta.license.trim() === "") {
      throw new Error(`${manifest}: needs "license", one line such as "© Máté …, all rights reserved"`);
    }
    if (!existsSync(join(dir, id, "LICENSE"))) {
      throw new Error(`card set "${id}": needs a LICENSE file with the art's full terms`);
    }
    const numbers = readdirSync(join(dir, id))
      .map((f) => CARD.exec(f)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
    const gap = numbers.findIndex((n, i) => n !== i + 1);
    if (gap >= 0) throw new Error(`card set "${id}": card-${String(gap + 1).padStart(3, "0")}.webp is missing`);
    if (numbers.length === 0) throw new Error(`card set "${id}": no card-001.webp ...`);
    decks.push({ id, name: meta.name.trim(), license: meta.license.trim(), cards: numbers.length });
  }
  return decks;
}

export function decksPlugin(dir: string): Plugin {
  const virtual = "virtual:decks";
  const resolved = "\0" + virtual;
  return {
    name: "meselo-decks",
    resolveId: (id) => (id === virtual ? resolved : undefined),
    load: (id) => (id === resolved ? `export default ${JSON.stringify(readDecks(dir))};` : undefined),
    configureServer(server) {
      // A set added or changed while `npm run dev` runs: reload the catalog.
      server.watcher.add(dir);
      const changed = (file: string) => {
        if (!file.startsWith(dir)) return;
        const mod = server.moduleGraph.getModuleById(resolved);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", changed).on("unlink", changed).on("change", changed);
    },
  };
}
