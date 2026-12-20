// Development only (?mock in the address): fixtures that stand in for the launcher API and the Electron bridge, so the interface can be
// worked on and checked without the CodeIgniter API. Never reached in production (see getJSON in lib.ts).
import type { Bridge, CareerSelection, LauncherState, Me, News, Srv } from "./lib";

const server = (over: Partial<Srv> & Pick<Srv, "id" | "name">): Srv => ({
  summary: null, category: "COMMUNITY", game: "ETS2", map: "ProMods", gameVersion: "1.61.1.9", minimumVersion: null, outdated: false,
  traffic: true, collisions: true, avatar: null, banner: null, promoted: false, patreon: false, online: true, restricted: false,
  playerCount: 12, maxPlayers: 64, popularity: 10, regularity: 80, ...over,
});

const servers: Srv[] = [
  server({ id: "eu1", name: "Serveur 1", country: "FR", category: "OFFICIAL", summary: "Le serveur principal", playerCount: 47, maxPlayers: 128, allowOptionalMods: true }),
  server({ id: "eu2", name: "Serveur 2", category: "OFFICIAL", summary: "Convois tranquilles toute la journée", playerCount: 21, maxPlayers: 128, traffic: false }),
  server({ id: "pm", name: "Promods Lovers", country: "DE", nameColors: "ff3b30,ff5a2c,ff7a1f,ff9a14,ffba0a,ffd60a,b8e00c,34c759,00c7be,0a84ff,5e5ce6,bf5af2,ff2d92,ff2d92", category: "PARTNER", promoted: true, patreon: true, summary: "Longs trajets sur ProMods", playerCount: 9, maxPlayers: 32 }),
  server({ id: "old", name: "Old Roads", outdated: true, gameVersion: "1.52.0.1", minimumVersion: "1.60.0.0", playerCount: 2, maxPlayers: 16 }),
  server({ id: "night", name: "Night Drivers", online: false, playerCount: null, maxPlayers: 24, map: "Carte de base" }),
];

const me: Me = {
  user: { name: "Trix", gameName: "Trix", provider: "steam", avatar: null, signedIn: true },
  config: { phase: "public_beta", betaUrl: "/beta", siteUrl: "https://example.org", discordUrl: "https://example.org/chat", defaultServerId: "eu1", defaultServerName: "Serveur 1" },
};

const news: News[] = [
  { id: "1", title: "Version 0.24 : nouvelles cartes et un launcher plus rapide", tag: "Nouveautés", image: null, author: "Équipe", excerpt: "Les convois, les livraisons et la liste des serveurs ont été bien améliorés.", url: "https://example.org/news/1", date: "2026-11-08" },
  { id: "2", title: "Rejoins la bêta ouverte ce week-end", tag: "Annonce", image: null, author: "Équipe", excerpt: "Invite tes potes : c’est ouvert dès vendredi soir.", url: "https://example.org/news/2", date: "2026-11-05" },
  { id: "3", title: "Admins de serveur : nouveaux avantages", tag: "Annonce", image: null, author: "Équipe", excerpt: "Plus de places, une place à la une dans la liste et ta propre bannière.", url: "https://example.org/news/3", date: "2026-10-30" },
];

export function mockApi(path: string): unknown {
  if (path.startsWith("/data/me")) return me;
  if (path.startsWith("/data/news")) return { news };
  if (path.startsWith("/data/server-browser")) return { servers };
  if (path.includes("/players")) return { count: 47, maxPlayers: 128, players: ["Alex", "Bruno", "Chloé", "Dan", "Eli"].map((name) => ({ name })) };
  if (path.startsWith("/data/servers")) return { servers: servers.map(({ id, name, online, playerCount, maxPlayers, outdated }) => ({ id, name, online, playerCount, maxPlayers, outdated })) };
  throw new Error("mock: " + path);
}

/** A bridge that behaves like the Electron application: connects after a short delay, detects ETS2, launches. */
export function mockBridge(): Bridge {
  let state: LauncherState = {
    game: { version: "1.61.1.9 (05126873bfae)", root: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Euro Truck Simulator 2", compatible: true, requiredVersion: "1.61.1.9" },
    network: { connected: false }, config: { ready: false }, account: { steamLinked: true, betaAccess: true, rank: { name: "Staff", color: "#23b486" } },
    update: { status: "uptodate" }, launcher: { version: "0.7.0-dev" },
  };
  const listeners = new Set<(s: LauncherState) => void>();
  const push = (patch: Partial<LauncherState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l(state)); return state; };
  let answerCareer: ((choice: CareerSelection) => void) | undefined;
  return {
    state: async () => state,
    detect: async () => ({ ok: true, state }),
    chooseGame: async () => ({ ok: true, state }),
    selectServer: async (id) => {
      push({ config: { ready: false, connecting: true, serverId: id } });
      await new Promise((r) => setTimeout(r, 900));
      push({ config: { ready: true, connecting: false, serverId: id }, network: { connected: true, pingMs: 34 } });
      return { ok: true, state };
    },
    prepareServer: async (id) => ({ ok: true, state: push({ serverContent: { serverId: id, revision: null, stage: "empty" } }) }),
    launch: async () => {
      if (state.config?.serverId === "eu1") {
        const selection = await new Promise<CareerSelection>((resolve) => {
          answerCareer = resolve;
          push({
            busy: true,
            careerChoice: { token: crypto.randomUUID(), preferredIndex: 0, careers: [
              { name: "Long trajet", location: null },
              { name: "Carrière communauté", location: "Steam Cloud" },
            ] },
          });
        });
        return { ok: true, state: push({ busy: false, careerChoice: null, running: selection !== null }) };
      }
      return { ok: true, state: push({ running: true }) };
    },
    respondCareer: async (token, selection) => {
      if (state.careerChoice?.token !== token || !answerCareer) return false;
      answerCareer(selection);
      answerCareer = undefined;
      return true;
    },
    update: async () => ({ ok: true, state }),
    autoUpdate: async () => ({ ok: true, state }),
    windowControl: async () => undefined,
    signIn: async () => ({ ok: true }),
    me: async () => ({ signedIn: true, name: "Trix", avatar: null, servers: servers.slice(0, 2).map(({ id, name }) => ({ id, name })) }),
    players: async () => mockApi("/data/servers/eu1/players") as never,
    signOut: async () => ({ ok: true }),
    cancelLogin: async () => ({ ok: true }),
    openExternal: async () => ({ ok: true }),
    suivi: async () => ({
      url: "https://ets2.winfordfa.fr/suivi/", profileUrl: null, linked: true, pending: 1,
      data: {
        steam_id: "76561198000000003", nom: "Trix", rang: 2, annulees: 1, total: 3,
        entreprise: { id: 1, nom: "XDK Transports", tag: "XDK", couleur: "#d7262f", role: "patron", rejoint_le: Date.now() - 86_400_000 },
        totaux: {
          semaine: { livraisons: 2, km: 1566, revenu: 23300, degats: 0.01 },
          mois: { livraisons: 3, km: 2268, revenu: 34530, degats: 0.05 },
          tout: { livraisons: 3, km: 2268, revenu: 34530, degats: 0.05 },
        },
        historique: [
          { id: 3, evenement: "livree", marchandise: "cargo.pears", depart: "tradeaux.liege", arrivee: "itcc.la_rochelle", km: 920, gain: 13677, degats: 0, marque: "scania", modele: "vehicle.scania.s_2016", cree_le: Date.now() - 3600_000 },
          { id: 2, evenement: "livree", marchandise: "cargo.frozen_veget", depart: "euroacres.erfurt", arrivee: "sellplan.lodz", km: 646, gain: 9625, degats: 0.01, marque: "scania", modele: "vehicle.scania.s_2016", cree_le: Date.now() - 26 * 3600_000 },
          { id: 1, evenement: "annulee", marchandise: "cargo.cement", depart: "renar.bruxelles", arrivee: "fcp.rotterdam", km: 0, gain: 0, degats: null, marque: null, modele: null, cree_le: Date.now() - 50 * 3600_000 },
        ],
      },
    }),
    missions: (async (action: string) => {
      const spec = { title: "Convoi du soir", source: "tradeaux.liege", destination: "itcc.la_rochelle", cargo: "cargo.pears", trailerDefinition: "trailer_def.schmitz.sko.single_3.reefer", unitsCount: 33, distanceKm: 920, visibility: "public" };
      if (action === "list") return { ok: true, result: { available: true, players: [{ id: "p2", name: "Nardo" }], missions: [
        { id: "m1", spec, state: "open", revision: 3, createdAt: Date.now() - 600_000, isOwner: true, membership: "accepted", members: [
          { name: "Trix", state: "accepted", own: true, updatedAt: 1, progress: null },
          { name: "Nardo", state: "driving", own: false, updatedAt: 2, progress: { state: "driving", cargoDamage: 0.02, at: 2 } } ] },
        { id: "m2", spec: { ...spec, title: "Bois pour Rotterdam", source: "renar.bruxelles", destination: "fcp.rotterdam", cargo: "cargo.lumber", distanceKm: 210 }, state: "open", revision: 1, createdAt: Date.now(), isOwner: false, membership: null, members: [
          { name: "Vito", state: "accepted", own: false, updatedAt: 3, progress: null } ] } ] } };
      if (action === "profiles") return { ok: true, result: { available: true, profiles: [{ id: "profiles/5472697800", name: "Trix" }] } };
      if (action === "offers") return { ok: true, result: { profile: "profiles/5472697800", savedAt: Date.now(), offerCount: 2, offers: [
        { source: "tradeaux.liege", destination: "itcc.la_rochelle", cargo: "cargo.pears", trailerDefinition: "trailer_def.scs.box.single_3.reefer", unitsCount: 33, distanceKm: 920 },
        { source: "renar.bruxelles", destination: "fcp.rotterdam", cargo: "cargo.lumber", trailerDefinition: "trailer_def.scs.log.single_3.steel", unitsCount: 20, distanceKm: 210 } ] } };
      return { ok: true, result: {} };
    }) as never,
    trailerImages: async () => ({}),
    entreprise: (async (command: string) => {
      const totals = { livraisons: 3, km: 1896, revenu: 26544, degats: 0.02 };
      if (command === "liste") return { ok: true, data: { entreprises: [
        { id: 1, nom: "XDK Transports", tag: "XDK", couleur: "#d7262f", recrutement: "candidature", cree_le: 0, membres: 3, livraisons: 3, km: 1896, revenu: 26544 },
        { id: 2, nom: "Trix Logistique", tag: "TRX", couleur: "#f2c230", recrutement: "ouvert", cree_le: 0, membres: 1, livraisons: 1, km: 210, revenu: 2940 } ] } };
      if (command === "candidatures") return { ok: true, data: { candidatures: [
        { steam_id: "76561198000000004", message: "Je roule le week-end", cree_le: Date.now() - 3600_000, nom: "Sam", avatar: null, livraisons: 12, km: 8400 } ] } };
      if (command === "fiche") return { ok: true, data: {
        id: 1, nom: "XDK Transports", tag: "XDK", couleur: "#d7262f", description: "La société de la team.\nConvois tous les soirs à 21 h.", recrutement: "candidature",
        cree_le: 0, totaux: { semaine: totals, mois: totals, tout: totals }, rang: 1, periode: "mois", dernieres: [],
        membres: [
          { steam_id: "76561198000000003", role: "patron", rejoint_le: 0, nom: "Trix", avatar: null, livraisons: 1, km: 646, revenu: 9044 },
          { steam_id: "76561198000000002", role: "manager", rejoint_le: 0, nom: "Nardo", avatar: null, livraisons: 2, km: 1250, revenu: 17500 },
          { steam_id: "76561198000000005", role: "chauffeur", rejoint_le: 0, nom: "Vito", avatar: null, livraisons: 0, km: 0, revenu: 0 } ],
        journal: [{ quand: Date.now() - 7200_000, texte: "Nardo est maintenant manager." }, { quand: Date.now() - 9000_000, texte: "Trix a créé l'entreprise." }] } };
      return { ok: true, data: {} };
    }) as never,
    getSettings: async () => ({ extraServers: [] }),
    saveSettings: async (value) => ({ extraServers: [], ...value }),
    directServers: async () => [],
    serverPage: async (id) => ({
      online: true, collisions: true, traffic: false, page: null,
      optionalMods: id === "eu1" ? { status: "ready", mods: [
        { name: "Better Raindrops", source: "workshop", match: "2980583543", downloadUrl: "https://steamcommunity.com/sharedfiles/filedetails/?id=2980583543" },
        { name: "Spring", source: "local", match: "spring.scs", downloadUrl: "https://example.org/spring" },
      ] }
      : { status: "disabled" },
    }),
    cachedFiles: async () => [],
    cacheLocation: async () => "C:\\HeavyMP Server Cache",
    chooseCacheLocation: async () => ({ ok: true }),
    openCache: async () => ({ ok: true }),
    removeCachedFile: async () => ({ ok: true }),
    onNavigate: () => () => undefined,
    onState: (callback) => { listeners.add(callback); return () => listeners.delete(callback); },
  };
}
