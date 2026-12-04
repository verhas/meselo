import { meselo } from "./rules";

const app = document.querySelector<HTMLDivElement>("#app");
if (app) {
  app.textContent = `Mesélő: ${meselo.minPlayers}–${meselo.maxPlayers} players. Coming soon.`;
}
