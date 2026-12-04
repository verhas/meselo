declare module "virtual:decks" {
  const decks: { id: string; name: string; license: string; cards: number }[];
  export default decks;
}
