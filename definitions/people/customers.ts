/** The customers of Comptoir Lune, the made-up shop of the demo. The app knows their names, telemetry only carries their ids. */
const FIRST = [
  ["trois-ecluses", "Hôtel des Trois Écluses", "Claire Vasseur"],
  ["atelier-brun", "Atelier Brun", "Paul Brun"],
  ["studio-plume", "Studio Plume", "Maya Laurent"],
  ["librairie-quai", "Librairie du Quai", "Paul Marchand"],
  ["cafe-sirocco", "Café Sirocco", "Nadia Ferrand"],
  ["maison-lenoir", "Maison Lenoir", "Hugo Lenoir"],
  ["auberge-halle", "Auberge de la Halle", "Élise Garnier"],
  ["bistrot-canal", "Bistrot du Canal", "Samir Haddad"],
  ["fleurs-ondine", "Fleurs d'Ondine", "Ondine Carpentier"],
  ["papeterie-oslo", "Papeterie Oslo", "Ingrid Solberg"],
  ["the-corner-press", "The Corner Press", "Oliver Whitlock"],
  ["galerie-ponant", "Galerie Ponant", "Louise Tanguy"],
  ["epicerie-mirabelle", "Épicerie Mirabelle", "Jeanne Colin"],
  ["theatre-verriere", "Théâtre de la Verrière", "Bruno Salvi"],
  ["cave-rousseau", "Cave Rousseau", "Alice Rousseau"],
  ["tailor-and-finch", "Tailor & Finch", "Harriet Finch"],
  ["hotel-belvedere", "Hôtel Belvédère", "Marco Bellini"],
  ["ceramique-ada", "Céramique Ada", "Ada Kowalska"],
  ["brasserie-nord", "Brasserie du Nord", "Kévin Lefort"],
  ["jardin-colline", "Jardin de la Colline", "Rose Delmas"],
  ["cycles-moreau", "Cycles Moreau", "Yann Moreau"],
  ["ecole-saint-marc", "École Saint-Marc", "Anne Petitjean"],
  ["boulangerie-luce", "Boulangerie Luce", "Luce Bertin"],
  ["nordlicht-gmbh", "Nordlicht GmbH", "Jonas Weber"],
  ["cabinet-duras", "Cabinet Duras", "Marguerite Duval"],
  ["mercerie-bleue", "Mercerie Bleue", "Sofia Almeida"],
  ["musee-ardoise", "Musée de l'Ardoise", "Gilles Kerven"],
  ["the-paper-mill", "The Paper Mill", "Emily Hargreaves"],
  ["optique-lumen", "Optique Lumen", "Karim Benali"],
  ["traiteur-olive", "Traiteur Olive", "Chloé Santini"],
  ["residence-sorbiers", "Résidence des Sorbiers", "Pierre Aubry"],
  ["spa-les-embruns", "Spa Les Embruns", "Morgane Le Goff"],
] as const;

const KINDS = ["Atelier", "Boulangerie", "Cabinet", "Café", "Clinique", "Domaine", "École", "Épicerie", "Galerie", "Garage", "Hôtel", "Imprimerie", "Librairie", "Pharmacie", "Studio", "Théâtre"];
const PLACES = ["Aubin", "Belleroche", "Corvin", "Delorme", "Estrelle", "Fontenac", "Grandval", "Hautebise", "Lormont", "Montclar", "Orsel", "Ravel-Loup", "Valombre"];
const GIVEN = ["Agathe", "Anton", "Beatriz", "Camille", "Dario", "Elsa", "Farid", "Greta", "Hanna", "Isidore", "Jonas", "Klara", "Lucie", "Mateo", "Nils", "Ottavia", "Priya", "Quentin", "Rosa", "Sven", "Tess", "Ulysse", "Vera"];
const FAMILY = ["Aubert", "Berg", "Castell", "Dumont", "Eklund", "Fabre", "Greco", "Hollis", "Ibarra", "Jansen", "Keller", "Lindqvist", "Morvan", "Navarro", "Odier", "Perrin", "Quint", "Roussel", "Sorel"];
const plain = (name: string) => name.normalize("NFD").replace(/[^A-Za-z ]/g, "").toLowerCase().trim();

/** Two hundred more, so that lists look like those of a real shop. One in four buys for themselves. */
const MORE = Array.from({ length: KINDS.length * PLACES.length }, (_, i) => {
  const person = `${GIVEN[i % GIVEN.length]!} ${FAMILY[i % FAMILY.length]!}`;
  const firm = i % 4 === 3 ? person : `${KINDS[i % KINDS.length]!} ${PLACES[i % PLACES.length]!}`;
  return [plain(firm).replaceAll(" ", "-"), firm, person] as const;
});

export type Customer = { person: string; personName: string; account: string; accountName: string };
const customerOf = ([slug, accountName, personName]: readonly [string, string, string]): Customer => ({ account: `cus_${slug}`, accountName, person: `usr_${plain(personName).replaceAll(" ", "")}`, personName });
export const customers: Customer[] = [...FIRST, ...MORE].map(customerOf);
/** Where two people buy for the same firm: one customer, not two. */
export const colleagues: Customer[] = ([["trois-ecluses", "Hôtel des Trois Écluses", "Basile Charron"], ["librairie-quai", "Librairie du Quai", "Inaya Bensalem"], ["maison-lenoir", "Maison Lenoir", "Odile Lenoir"], ["theatre-verriere", "Théâtre de la Verrière", "Lila Montero"], ["hotel-belvedere", "Hôtel Belvédère", "Giulia Bellini"], ["nordlicht-gmbh", "Nordlicht GmbH", "Franka Vogt"]] as const).map(customerOf);

/** The same draw for the same words, between 0 and 1. */
export const drawn = (...of: readonly (string | number)[]) => {
  let hash = 2166136261;
  for (const letter of of.join(" ")) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
};

/** Who is in the shop at a moment. People come, look around for some minutes and leave: a few by night, twelve by day. */
export function visiting(at: number, chance = Math.random()): Customer {
  const hour = new Date(at).getHours();
  const seat = Math.floor(chance * (hour < 7 ? 4 : hour < 9 || hour > 21 ? 8 : 12));
  const stays = (9 + ((seat * 7) % 22)) * 60_000;
  // Those who came first come most.
  const visit = Math.floor((at + seat * 170_000) / stays);
  const first = customers[Math.floor(drawn("visit", seat, visit) ** 1.25 * customers.length)]!;
  return (drawn("who", seat, visit) > 0.5 && colleagues.find(({ account }) => account === first.account)) || first;
}
