import { decks } from "./decks";
import { meselo } from "./rules";

const app = document.querySelector<HTMLDivElement>("#app");
if (app) {
  const sets = decks.map((d) => `${d.name} (${d.cards} cards)`).join(", ");
  app.textContent = `Mesélő: ${meselo.minPlayers}–${meselo.maxPlayers} players. Card sets: ${sets || "none"}. Coming soon.`;
}
