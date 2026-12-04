import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { decksPlugin } from "./decks-plugin";

// GitHub Pages serves a project site under /<repo>/.
export default defineConfig({
  base: "/meselo/",
  plugins: [decksPlugin(fileURLToPath(new URL("public/decks", import.meta.url)))],
});
