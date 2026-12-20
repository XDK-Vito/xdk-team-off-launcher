// Shared pieces of the launcher interface: types, texts and the Electron bridge (window.launcher).
// There is no API: you sign in with Steam in the launcher, then pick a server from your list (read through its public discovery API).

export type Ban = { scope?: "site" | "game"; until?: string | null; reason?: string | null };

export type ServerContentProgress = { serverId: string; revision: string | null; activity?: string[] } & (
  | { stage: "empty" }
  | { stage: "failed" }
  | { stage: "checking"; file?: string; totalFiles?: number }
  | { stage: "required" | "downloading" | "verifying" | "ready"; file?: string; totalFiles: number; completedFiles: number; cachedFiles: number; receivedBytes: number; totalBytes: number }
);
export type CachedServerFile = { name: string; size: number; sha256: string; cached: boolean };
export type ServerOptionalMods =
  | { status: "ready"; mods: { name: string; source: "local" | "workshop"; match: string; downloadUrl?: string | null }[] }
  | { status: "offline" | "disabled" | "unavailable" };
export type ServerPageContent = {
  schema: 1; description: string; bannerUrl: string; websiteUrl: string;
  discordUrl: string; whatsappUrl: string; html: string; css: string;
};
export type ServerPage = {
  page: ServerPageContent | null;
  optionalMods: ServerOptionalMods;
  online: boolean;
  collisions: boolean | null;
  traffic: boolean | null;
};

export type CareerChoice = {
  token: string;
  careers: { name: string; location: "Steam Cloud" | "Local" | null }[];
  preferredIndex: number;
};
export type CareerSelection = number | "shared" | null;

/** State sent by the Electron application (see launcher/main.mjs, state()). */
export type LauncherState = {
  game?: { version?: string; root?: string; compatible?: boolean; requiredVersion?: string } | null;
  /** Each game's own installation (ETS2 and ATS are listed separately in the settings). */
  installs?: Record<string, { id: string; name: string; short: string; version: string | null; root: string | null; detected: boolean }>;
  running?: boolean;
  busy?: boolean;
  autoLauncherUpdates?: boolean;
  autoServerUpdates?: boolean;
  sessionReady?: boolean;
  serverContent?: ServerContentProgress | null;
  careerChoice?: CareerChoice | null;
  phase?: string;
  error?: string;
  network?: { connected?: boolean; error?: string; pingMs?: number; announcement?: string | null; refusal?: { code: string; reason?: string | null } | null };
  config?: { ready?: boolean; serverId?: string; connecting?: boolean };
  account?: { ban?: Ban | null; steamLinked?: boolean; betaAccess?: boolean; signedIn?: boolean; name?: string | null; rank?: { name: string; color?: string } | null };
  update?: { status: string; version?: string; progress?: number; notes?: string; error?: string } | null;
  updateRequired?: { minVersion?: string } | null;
  launcher?: { version?: string; releasesUrl?: string; autoUpdateSupported?: boolean };
};

/** A server of the directory (data/server-browser). Never an address or a port. */
export type Srv = {
  id: string;
  name: string;
  /** Color of each letter of the name ("ff0000,,00ff00"); null = plain name. */
  nameColors?: string | null;
  address?: string;
  /** ISO country code of the machine ("FR"), shown as a flag; null = unknown. */
  country?: string | null;
  summary: string | null;
  category: "OFFICIAL" | "PARTNER" | "COMMUNITY";
  game: "ETS2" | "ATS";
  map: string | null;
  contentRevision?: string | null;
  cachedRevision?: string | null;
  hasCache?: boolean;
  cachedFileCount?: number;
  allowOptionalMods?: boolean;
  gameVersion: string | null;
  minimumVersion: string | null;
  outdated: boolean;
  traffic: boolean | null;
  collisions: boolean | null;
  avatar: string | null;
  banner: string | null;
  promoted: boolean;
  patreon: boolean;
  online: boolean;
  restricted: boolean;
  playerCount: number | null;
  maxPlayers: number | null;
  popularity?: number;
  regularity?: number;
};

/** An announcement of the forum (data/news). */
export type News = { id: string; title: string; tag: string; image: string | null; author: string; excerpt: string; url: string; date: string };

/** The site or the game server refuses this launcher version (state.updateRequired from the application). */
export type UpdateRequired = { minVersion?: string; downloadUrl?: string };
export const UPDATE_REQUIRED_EVENT = "hm-update-required";

export type Me = {
  user: { name: string; gameName: string; provider: string; avatar: string | null; signedIn: boolean };
  config: {
    phase: "private_beta" | "public_beta" | "release";
    betaUrl: string;
    siteUrl: string;
    discordUrl: string;
    defaultServerId: string;
    defaultServerName: string;
  };
};

export type Bridge = {
  state(): Promise<LauncherState>;
  detect(): Promise<Result>;
  chooseGame(game?: string): Promise<Result>;
  /** `interactive: false` (start-up, automatic reconnection) never opens the browser for Steam. */
  selectServer(id: string, interactive?: boolean): Promise<Result>;
  prepareServer(id: string, download: boolean): Promise<Result>;
  launch(): Promise<Result>;
  respondCareer(token: string, selection: CareerSelection): Promise<boolean>;
  update(command: "check" | "install" | "download"): Promise<Result>;
  autoUpdate(category: "autoLauncherUpdates" | "autoServerUpdates", enabled: boolean): Promise<Result>;
  windowControl(action: "minimize" | "toggleMaximize" | "close"): Promise<unknown>;
  onState(callback: (state: LauncherState) => void): () => void;
  /** Steam sign-in of the launcher: opens the browser, waits for Steam, then reads the public profile. */
  signIn(): Promise<{ ok: boolean; error?: string }>;
  /** The player: Steam identity confirmed to the launcher (null name = not signed in) and the ids of the servers in the list. */
  me(): Promise<{ signedIn: boolean; name: string | null; avatar: string | null; servers: { id: string; name: string }[] }>;
  players(id: string): Promise<{ count?: number; maxPlayers?: number; players?: { name: string }[] } | null>;
  signOut(): Promise<{ ok: boolean }>;
  cancelLogin(): Promise<{ ok: boolean }>;
  openExternal(url: string): Promise<{ ok: boolean }>;
  /** Suivi XDK TEAM OFF : bilan et dernières livraisons du chauffeur connecté. */
  suivi(): Promise<SuiviOverview>;
  /** Missions à plusieurs : relayées au service Missions du client multijoueur (le jeu doit être lancé). */
  missions<T = unknown>(action: MissionAction, data?: Record<string, unknown>): Promise<MissionReply<T>>;
  /** Images des remorques (PNG en data URL), lues dans les fichiers du jeu ; null si le jeu n'en a pas pour ce type. */
  trailerImages(definitions: string[]): Promise<Record<string, string | null>>;
  /** Entreprises : passent par le site de suivi (lecture publique, actions avec le jeton du suivi). */
  entreprise<T = unknown>(
    command: "liste" | "fiche" | "candidatures" | "creer" | "action",
    options?: { id?: number; periode?: "semaine" | "mois" | "tout"; body?: Record<string, unknown> },
  ): Promise<CompanyReply<T>>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Partial<Settings>): Promise<Settings>;
  directServers(): Promise<Srv[]>;
  serverPage(id: string): Promise<ServerPage>;
  cachedFiles(id: string): Promise<CachedServerFile[]>;
  cacheLocation(): Promise<string>;
  chooseCacheLocation(): Promise<Result>;
  openCache(id: string, digest?: string): Promise<Result>;
  removeCachedFile(id: string, digest?: string): Promise<Result>;
  onNavigate(callback: (route: string) => void): () => void;
};
export type Settings = { extraServers: { address: string; name: string }[] };
/** Suivi XDK TEAM OFF : une livraison telle que le site de suivi la renvoie. */
export type SuiviDelivery = {
  id: number; evenement: "livree" | "annulee"; marchandise: string | null; depart: string | null; arrivee: string | null;
  km: number; gain: number; degats: number | null; marque: string | null; modele: string | null; cree_le: number;
};
export type SuiviTotals = { livraisons: number; km: number; revenu: number; degats: number | null };
/** Écran « Mon suivi » : état du lien avec le site et, s'il est relié, la fiche du chauffeur. */
export type SuiviOverview = {
  url: string; profileUrl: string | null; linked: boolean; pending: number; error?: string;
  data: null | {
    steam_id?: string; nom: string; rang: number; annulees: number; total: number;
    entreprise?: CompanyBadge | null;
    candidatures?: { entreprise_id: number; cree_le: number; nom: string; tag: string; couleur: string }[];
    totaux: { semaine: SuiviTotals; mois: SuiviTotals; tout: SuiviTotals };
    historique: SuiviDelivery[];
  };
};
/** Entreprises (façon TruckBook), gérées par le site de suivi. */
export type CompanyRole = "patron" | "manager" | "chauffeur";
export type CompanyRecruitment = "ouvert" | "candidature" | "ferme";
export type CompanyBadge = { id: number; nom: string; tag: string; couleur: string; role: CompanyRole; rejoint_le: number };
export type CompanyRow = {
  id: number; nom: string; tag: string; couleur: string; recrutement: CompanyRecruitment; cree_le: number;
  membres: number; livraisons: number; km: number; revenu: number;
};
export type CompanyMember = {
  steam_id: string; role: CompanyRole; rejoint_le: number; nom: string; avatar: string | null; livraisons: number; km: number; revenu: number;
};
export type CompanyDetail = {
  id: number; nom: string; tag: string; couleur: string; description: string; recrutement: CompanyRecruitment; cree_le: number;
  totaux: { semaine: SuiviTotals; mois: SuiviTotals; tout: SuiviTotals }; rang: number; periode: string;
  membres: CompanyMember[];
  dernieres: (SuiviDelivery & { steam_id: string; nom: string })[];
  journal: { quand: number; texte: string }[];
};
export type CompanyApplication = {
  steam_id: string; message: string; cree_le: number; nom: string; avatar: string | null; livraisons: number; km: number;
};
export type CompanyReply<T> = { ok: true; data: T } | { ok: false; error: string; linked?: false };

/** Missions à plusieurs (service Missions d'HeavyMP, sur le serveur de jeu). */
export type MissionAction = "list" | "get" | "profiles" | "offers" | "route" | "create" | "join" | "invite" | "leave" | "cancel" | "prepare";
export type MissionReply<T> = { ok: true; result: T } | { ok: false; error: string; code?: "offline" | "unavailable" | null };
export type MissionSpec = {
  title: string; source: string; destination: string; cargo: string; trailerDefinition: string;
  unitsCount: number; distanceKm: number; visibility: "public" | "private";
};
export type MissionMemberState = "invited" | "accepted" | "prepared" | "driving" | "delivered" | "cancelled" | "left";
export type MissionMember = {
  name: string; state: MissionMemberState; own: boolean; updatedAt: number;
  progress: { state: string; cargoDamage: number | null; at: number } | null;
};
export type Mission = {
  id: string; spec: MissionSpec; state: "open" | "cancelled" | string; revision: number; createdAt: number;
  isOwner: boolean; membership: MissionMemberState | null; members: MissionMember[];
};
export type MissionList = {
  available: boolean; missions: Mission[]; players: { id: string; name: string }[];
  clientPending?: number; syncError?: string;
};
export type MissionOffer = { source: string; destination: string; cargo: string; trailerDefinition: string; unitsCount: number; distanceKm: number };
export type MissionOffers = { profile: string; savedAt: number; offerCount: number; offers: MissionOffer[] };
export type MissionProfiles = { profiles: { id: string; name: string }[]; available: boolean };
export type Result = { ok?: boolean; error?: string; state?: LauncherState } | undefined;

declare global {
  interface Window {
    launcher?: Bridge;
  }
}

import { currentRoute } from "@/router";

// ── Texts (French only) ────────────────────────────────────────────────────────────────────────────────────────
const strings: Record<string, string> = {
  online: "En ligne", offline: "Hors ligne", loading: "Chargement…", connecting: "Connexion…", unavailable: "Indisponible",
  serversDown: "Serveurs injoignables", selectedToast: "Serveur choisi : {0}",
  play: "Jouer", launching: "Lancement…", gameRunning: "Jeu lancé",
  gameRunningHint: "Le jeu est déjà lancé. Ferme-le pour démarrer une nouvelle session.",
  noGameHint: "Jeu introuvable : choisis son dossier dans Réglages.",
  versionMismatch: "Ton jeu est en {0}, mais ce serveur est en {1} : il faut la même version pour le rejoindre.",
  outdatedHint: "Ce serveur utilise la version {0} du jeu, qui n’est plus prise en charge (minimum {1}). Son admin doit le mettre à jour.",
  authHint: "Identification sur le serveur…", connectingHint: "Connexion au serveur…",
  connectFailed: "Connexion au serveur impossible. Clique ici pour réessayer.",
  offlineHint: "Ce serveur semble hors ligne. Tu peux en choisir un autre.", launched: "Session multijoueur lancée. Bonne route !",
  gameSearching: "Recherche du jeu…", gameDetecting: "Recherche dans les bibliothèques Steam", gameNotFound: "Jeu introuvable",
  gameNotFoundHint: "Choisis son dossier dans Réglages", gameReady: "Prêt à rouler", gameCompatible: "Compatible",
  setVersion: "Version {0}", versionUnknown: "inconnue", noInstall: "Aucune installation trouvée", noFolder: "Aucun dossier choisi",
  badgeNotFound: "Introuvable", badgeDetected: "Trouvé",
  updVersion: "Version {0}", updChecking: "Recherche de mises à jour…", updUpToDate: "Le launcher est à jour.",
  updDownloading: "Téléchargement de la mise à jour {0}… {1}%", updReady: "Mise à jour {0} prête", updRestarting: "Installation de la mise à jour {0}… redémarrage",
  updReadyHint: "Elle s’installera aussi au prochain démarrage.", updRestart: "Redémarrer", updBlockedGame: "Ferme le jeu pour redémarrer.",
  updUnavailable: "Pas de mise à jour auto : installe les nouvelles versions toi-même.", updErrInvalid: "Mise à jour refusée : le contrôle de sécurité a échoué.",
  updErrNetwork: "Impossible de joindre le serveur de mises à jour.", updNever: "Pas encore vérifié.", updNotes: "Nouveautés : {0}",
  updAvailable: "Nouvelle version {0} disponible", updCheckNow: "Vérifier", updDownload: "Télécharger",
  updPortableHint: "La version portable ne se met pas à jour seule : télécharge la nouvelle.",
  banGamePerm: "Tu es banni du jeu pour toujours. Le site reste accessible.",
  banGameUntil: "Tu es banni du jeu jusqu’au {0}. Le site reste accessible.",
  banSitePerm: "Ton compte est suspendu (site et jeu).",
  banSiteUntil: "Ton compte est suspendu jusqu’au {0} (site et jeu).", banReason: "Raison : {0}",
  betaRequired: "Le jeu est en bêta fermée et ton compte n’y a pas encore accès.",
  steamRequired: "Connecte-toi avec Steam pour jouer.",
  refusalTitle: "Tu as été retiré du serveur",
  refusalVehicleTitle: "Véhicule moddé refusé",
  refusalVehicleText: "Ton camion ou ta remorque utilise un mod que ce serveur n’a pas. Le serveur t’a retiré pour protéger les autres joueurs : leur jeu planterait.",
  refusalVehicleFix: "Choisis un profil sans camion ni remorque moddés (ou demande à l’admin du serveur d’ajouter le mod), puis reviens.",
  refusalFile: "Fichier inconnu : {0}",
  refusalDismiss: "Compris",
  blockUpdateTitle: "Mise à jour obligatoire",
  blockUpdateText: "Il faut une version plus récente du launcher (version {0} minimum). Installe-la toi-même.",
  blockUpdateHint: "Il faut un launcher plus récent.", blockUpdateGame: "Ferme le jeu pour finir la mise à jour.",
  blockUpdateChecking: "Recherche de la mise à jour…", blockUpdateDev: "Installe toi-même la dernière version du launcher.",
  blockUpdateNone: "Pas encore de mise à jour trouvée : nouvel essai automatique.",
  bridgeMissing: "Lien avec le launcher indisponible : ouvre cette page depuis l’application.", stateFail: "État du launcher indisponible.",
  sbConnectUnknown: "Ce serveur n’est pas disponible pour ton compte.", sbConnecting: "Connexion à {0}…",
  sbConnected: "Connecté à {0}. Clique sur Jouer.", sbConnectOffline: "{0} est hors ligne pour le moment.",
  sbConnectFull: "{0} est plein pour le moment : réessaie dans un instant.",
  sbConnectSlow: "La connexion à {0} prend trop de temps : réessaie depuis l’accueil.",
};

/** t("updDownloading", "1.2", 40) replaces {0}, {1}… ; an unknown key is shown as is. */
export const t = (key: string, ...args: unknown[]) => (strings[key] ?? key).replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? ""));

/** "1.61.1.9 (05126873bfae…)" → "1.61.1.9": the build fingerprint is not shown. */
export const gameVersion = (version?: string | null) => String(version ?? "").replace(/\s*\(.*\)\s*$/, "").trim();

export function banMessage(ban?: Ban | null) {
  if (!ban) return "";
  const date = ban.until ? new Date(ban.until) : null;
  const until = date && !Number.isNaN(date.getTime()) ? date.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "";
  const main = ban.scope === "site" ? (until ? t("banSiteUntil", until) : t("banSitePerm")) : until ? t("banGameUntil", until) : t("banGamePerm");
  return ban.reason ? `${main} ${t("banReason", ban.reason)}` : main;
}

// ── Data ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** In development, ?mock in the address serves fixtures (no API needed). Never active in a production build. */
export const mocked = () => {
  if (!import.meta.env.DEV || typeof location === "undefined") return false;
  try {
    const flag = new URLSearchParams(location.search).get("mock");
    if (flag !== null) flag === "0" ? sessionStorage.removeItem("hm-mock") : sessionStorage.setItem("hm-mock", "1");
    return sessionStorage.getItem("hm-mock") === "1";
  } catch {
    return false;
  }
};

// A link heavymp://server-connect/<id> opens the launcher with ?connect=<id>. If the player is not signed in, that request ends on the sign-in page:
// the id waits in sessionStorage (10 minutes) and is given back, in the address, to the screen the player lands on after signing in.
const CONNECT_KEY = "launcher-connect";
export function rememberConnect() {
  try {
    const id = currentRoute().query.get("connect");
    if (id && /^[a-z0-9_-]{1,32}$/.test(id)) sessionStorage.setItem(CONNECT_KEY, JSON.stringify({ id, at: Date.now() }));
  } catch {
    /* storage unavailable: the link is simply lost */
  }
}
export function takeConnect(): string | null {
  try {
    const raw = sessionStorage.getItem(CONNECT_KEY);
    sessionStorage.removeItem(CONNECT_KEY);
    const saved = raw ? (JSON.parse(raw) as { id?: string; at?: number }) : null;
    return saved?.id && /^[a-z0-9_-]{1,32}$/.test(saved.id) && Date.now() - (saved.at ?? 0) < 10 * 60 * 1000 ? saved.id : null;
  } catch {
    return null;
  }
}

const noServers = { servers: [] as Srv[] };

/** Data of the screens, read through the application (no network request from the page): servers, players, the player. */
export async function getJSON<T>(path: string): Promise<T> {
  if (mocked()) {
    const { mockApi } = await import("./mock");
    return mockApi(path) as T;
  }
  const bridge = window.launcher;
  if (!bridge) throw new Error("bridge");
  if (path === "/data/me") {
    const me = await bridge.me();
    const first = me.servers[0];
    return {
      user: { name: me.name ?? "Non connecté", gameName: me.name ?? "—", provider: "steam", avatar: me.avatar, signedIn: me.signedIn },
      config: { phase: "release", betaUrl: "", siteUrl: "", discordUrl: "", defaultServerId: first?.id ?? "", defaultServerName: first?.name ?? "" },
    } as T;
  }
  if (path === "/data/server-browser") return { servers: await bridge.directServers().catch(() => noServers.servers) } as T;
  if (path === "/data/servers") {
    const list = await bridge.directServers().catch(() => noServers.servers);
    return { servers: list.map(({ id, name, online, playerCount, maxPlayers, outdated }) => ({ id, name, online, playerCount, maxPlayers, outdated })) } as T;
  }
  if (path === "/data/news") return { news: [] } as T;
  const players = /^\/data\/servers\/([a-z0-9_-]{1,32})\/players$/.exec(path);
  if (players) {
    const data = await bridge.players(players[1]);
    if (!data) throw new Error("players");
    return data as T;
  }
  throw new Error(`unknown route ${path}`);
}

/** The Electron bridge (window.launcher, see launcher/preload.cjs); in development with ?mock, a simulated one. */
export async function getBridge(): Promise<Bridge | null> {
  if (typeof window === "undefined") return null;
  if (window.launcher) return window.launcher;
  if (mocked()) return (await import("./mock")).mockBridge();
  return null;
}
