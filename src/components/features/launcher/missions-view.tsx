import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, RefreshCw, Search, Truck, UserPlus, X } from "lucide-react";
import {
  getBridge,
  type CompanyDetail,
  type Mission,
  type MissionAction,
  type MissionList,
  type MissionMemberState,
  type MissionOffer,
  type MissionOffers,
  type MissionProfiles,
  type MissionReply,
} from "./lib";

// « Missions » : missions à plusieurs du serveur (service Missions d'HeavyMP). Quelqu'un crée la mission depuis une offre de
// son marché du fret, les autres la rejoignent, puis chacun lance la livraison : le même chargement apparaît dans chaque jeu.

const nf = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 0 });
const words = (text: string) => text.replace(/_/g, " ").replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
const city = (id: string) => words(id.split(".")[1] ?? id);
const company = (id: string) => words(id.split(".")[0] ?? "");
const cargo = (id: string) => words(id.replace(/^cargo\./, ""));
const button = "hm-btn hm-btn-quiet !min-h-10 !rounded-xl !px-4 !text-sm disabled:cursor-not-allowed disabled:opacity-45";
const primary = "hm-btn !min-h-10 !rounded-xl !px-4 !text-sm disabled:cursor-not-allowed disabled:opacity-45";
const input = "border-border bg-background focus:border-primary h-10 w-full rounded-xl border px-3 text-sm outline-none select-text";

// Nom de la remorque en français, d'après la définition du marché du fret (« trailer_def.scs.box.single_3.curtain »).
const BOX_BODIES: Record<string, string> = { curtain: "Semi bâchée", dryvan: "Fourgon", dryvan_m: "Fourgon", reefer: "Frigorifique", insulated: "Isotherme" };
const SCS_TRAILERS: Record<string, string> = {
  flatbed: "Plateau",
  lowbed: "Plateau surbaissé",
  lowloader: "Porte-engins",
  dumper: "Benne",
  log: "Grumier",
  fueltank: "Citerne à carburant",
  foodtank: "Citerne alimentaire",
  chemtank: "Citerne chimique",
  gastank: "Citerne à gaz",
  silo: "Silo",
  livestock: "Bétaillère",
};
const CARRIERS: Record<string, string> = {
  car_trans: "Porte-voitures",
  van_trans: "Porte-utilitaires",
  truck_trans: "Porte-véhicules",
  panel_trans: "Porte-panneaux",
  gls_trailer: "Porte-verre",
};
const CONTAINERS: Record<string, string> = { singl_3e_20: "20 pieds", singl_3e_40: "40 pieds", singl_3e_220: "2 × 20 pieds" };

function trailerName(definition: string) {
  const [kind, brand = "", model = "", chassis = "", body = ""] = definition.split(".");
  if (kind !== "trailer_def") return "Remorque";
  const carrier = CARRIERS[model];
  if (carrier) return carrier;
  const couple = chassis.startsWith("bdouble") ? " (B-double)" : chassis.startsWith("double") ? " (double)" : "";
  if (brand === "scs") {
    if (model === "box") return `${BOX_BODIES[body] ?? "Semi-remorque"}${couple}`;
    if (model === "gooseneck") return `Porte-conteneur${CONTAINERS[chassis] ? ` ${CONTAINERS[chassis]}` : ""}`;
    return SCS_TRAILERS[model] ?? "Remorque";
  }
  return `${words(brand)} ${words(model)}${couple}`;
}

// Images des remorques : lues par le launcher dans les fichiers du jeu, gardées pendant que le launcher est ouvert.
const trailerImageCache = new Map<string, string | null>();
function useTrailerImages(definitions: string[]) {
  const key = [...new Set(definitions)].sort().join("|");
  const [images, setImages] = useState<Record<string, string | null>>({});
  useEffect(() => {
    const wanted = key ? key.split("|") : [];
    const show = () => setImages(Object.fromEntries(wanted.map((definition) => [definition, trailerImageCache.get(definition) ?? null])));
    const missing = wanted.filter((definition) => !trailerImageCache.has(definition));
    if (!missing.length) return show();
    let alive = true;
    void getBridge()
      .then((bridge) => bridge?.trailerImages?.(missing))
      .then((reply) => {
        // Une définition absente de la réponse (jeu pas encore trouvé) sera redemandée plus tard.
        for (const definition of missing) if (reply && definition in reply) trailerImageCache.set(definition, reply[definition]);
      })
      .catch(() => {})
      .finally(() => alive && show());
    return () => {
      alive = false;
    };
  }, [key]);
  return images;
}

function TrailerFigure({ definition, src }: { definition: string; src?: string | null }) {
  return (
    <figure className="flex w-64 shrink-0 flex-col items-center gap-1">
      {src ? (
        <img src={src} alt="" width={256} height={64} className="h-16 w-64 object-contain" draggable={false} />
      ) : (
        <div className="text-foreground-subtle flex h-16 w-64 items-center justify-center" aria-hidden>
          <Truck className="size-8" />
        </div>
      )}
      <figcaption className="text-foreground-muted text-xs">{trailerName(definition)}</figcaption>
    </figure>
  );
}

const STATES: Record<MissionMemberState, string> = {
  invited: "Invité",
  accepted: "Partant",
  prepared: "Chargement prêt",
  driving: "En route",
  delivered: "Livré",
  cancelled: "Abandon",
  left: "Parti",
};

/** L'entreprise du joueur (site de suivi) : son tag et les noms de ses membres, pour les missions d'entreprise. */
type Team = { tag: string; nom: string; couleur: string; members: string[] };
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("fr") === b.trim().toLocaleLowerCase("fr");
const TEAM_TITLE = /^\[([A-Z0-9]{2,5})\] /;

async function loadTeam(): Promise<Team | null> {
  const bridge = await getBridge();
  const overview = await bridge?.suivi().catch(() => null);
  const badge = overview?.data?.entreprise;
  if (!bridge || !badge) return null;
  const detail = await bridge.entreprise<CompanyDetail>("fiche", { id: badge.id }).catch(() => null);
  return { tag: badge.tag, nom: badge.nom, couleur: badge.couleur, members: detail?.ok ? detail.data.membres.map((member) => member.nom) : [] };
}

async function ask<T>(action: MissionAction, data?: Record<string, unknown>): Promise<MissionReply<T>> {
  const bridge = await getBridge();
  if (!bridge) return { ok: false, error: "Le launcher ne répond pas." };
  return bridge.missions<T>(action, data);
}

function Card({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-border bg-background-muted rounded-2xl border p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-foreground-intense text-lg font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Route({
  source,
  destination,
  cargoId,
  distance,
  trailer,
  image,
}: {
  source: string;
  destination: string;
  cargoId: string;
  distance: number;
  trailer: string;
  image?: string | null;
}) {
  return (
    <div className="mt-3 flex flex-col gap-4 md:flex-row md:items-center">
      <TrailerFigure definition={trailer} src={image} />
      <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-2 text-sm lg:grid-cols-4">
        <div>
          <dt className="text-foreground-muted text-xs">Départ</dt>
          <dd className="text-foreground-intense font-medium">{city(source)}</dd>
          <dd className="text-foreground-subtle text-xs">{company(source)}</dd>
        </div>
        <div>
          <dt className="text-foreground-muted text-xs">Arrivée</dt>
          <dd className="text-foreground-intense font-medium">{city(destination)}</dd>
          <dd className="text-foreground-subtle text-xs">{company(destination)}</dd>
        </div>
        <div>
          <dt className="text-foreground-muted text-xs">Marchandise</dt>
          <dd className="text-foreground-intense font-medium">{cargo(cargoId)}</dd>
        </div>
        <div>
          <dt className="text-foreground-muted text-xs">Distance</dt>
          <dd className="text-foreground-intense font-medium tabular-nums">{nf.format(distance)} km</dd>
        </div>
      </dl>
    </div>
  );
}

function MissionCard({
  mission,
  players,
  team,
  image,
  busy,
  onAct,
}: {
  mission: Mission;
  players: MissionList["players"];
  team: Team | null;
  image?: string | null;
  busy: boolean;
  onAct: (mission: Mission, action: MissionAction, extra?: Record<string, unknown>) => void;
}) {
  const teamTag = TEAM_TITLE.exec(mission.spec.title)?.[1] ?? null;
  const ours = Boolean(team && teamTag === team.tag);
  const [inviting, setInviting] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { spec, membership, isOwner } = mission;
  const invitable = players.filter((player) => !mission.members.some((member) => member.name === player.name && member.state !== "left"));
  const canJoin = membership === null || membership === "invited" || membership === "left";

  return (
    <Card
      title={spec.title}
      aside={
        <span className="text-foreground-muted text-xs">
          {ours ? `Mission de ${team?.nom}` : spec.visibility === "private" ? "Privée" : "Publique"}
          {isOwner ? ", tu organises" : ""}
        </span>
      }
    >
      <Route
        source={spec.source}
        destination={spec.destination}
        cargoId={spec.cargo}
        distance={spec.distanceKm}
        trailer={spec.trailerDefinition}
        image={image}
      />

      <ul className="mt-4 flex flex-wrap gap-2" aria-label="Participants">
        {mission.members.map((member) => (
          <li
            key={`${member.name}-${member.updatedAt}`}
            className={`rounded-full border px-3 py-1 text-xs ${member.own ? "border-primary text-foreground-intense" : "border-border text-foreground-muted"}`}
          >
            {member.name} : {STATES[member.state] ?? member.state}
            {member.progress?.cargoDamage ? `, ${Math.round(member.progress.cargoDamage * 100)} % de dégâts` : ""}
          </li>
        ))}
      </ul>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {canJoin && (
          <button type="button" className={primary} disabled={busy} onClick={() => onAct(mission, "join")}>
            {membership === "invited" ? "Accepter l'invitation" : "Rejoindre"}
          </button>
        )}
        {membership === "accepted" && (
          <button type="button" className={primary} disabled={busy} onClick={() => onAct(mission, "prepare")}>
            <Truck className="size-4" aria-hidden /> Lancer la livraison
          </button>
        )}
        {(membership === "prepared" || membership === "driving") && (
          <p className="text-foreground-muted text-sm">Livraison en cours dans ton jeu. Elle se termine toute seule à l'arrivée.</p>
        )}
        {membership === "delivered" && <p className="text-foreground-muted text-sm">Tu as livré cette mission.</p>}
        {isOwner && invitable.length > 0 && !inviting && (
          <button type="button" className={button} disabled={busy} onClick={() => setInviting(true)}>
            <UserPlus className="size-4" aria-hidden /> Inviter
          </button>
        )}
        {!isOwner && (membership === "accepted" || membership === "invited") && (
          <button type="button" className={button} disabled={busy} onClick={() => onAct(mission, "leave")}>
            Quitter
          </button>
        )}
        {isOwner &&
          (confirmCancel ? (
            <>
              <button type="button" className={button} disabled={busy} onClick={() => onAct(mission, "cancel")}>
                Oui, annuler pour tout le monde
              </button>
              <button type="button" className={button} onClick={() => setConfirmCancel(false)}>
                Garder la mission
              </button>
            </>
          ) : (
            <button type="button" className={button} disabled={busy} onClick={() => setConfirmCancel(true)}>
              Annuler la mission
            </button>
          ))}
      </div>

      {inviting && (
        <div className="mt-3 flex flex-wrap gap-2">
          {invitable.map((player) => (
            <button
              key={player.id}
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                setInviting(false);
                onAct(mission, "invite", { playerId: player.id });
              }}
            >
              {player.name}
            </button>
          ))}
          <button type="button" className={button} onClick={() => setInviting(false)} aria-label="Fermer la liste">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </Card>
  );
}

function NewMission({
  team,
  players,
  onCreated,
  onClose,
}: {
  team: Team | null;
  players: MissionList["players"];
  onCreated: (text: string) => void;
  onClose: () => void;
}) {
  const [forTeam, setForTeam] = useState(Boolean(team));
  const [profiles, setProfiles] = useState<MissionProfiles["profiles"]>([]);
  const [profile, setProfile] = useState("");
  const [query, setQuery] = useState("");
  const [offers, setOffers] = useState<MissionOffers | null>(null);
  const [chosen, setChosen] = useState<MissionOffer | null>(null);
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const images = useTrailerImages(offers?.offers.map((offer) => offer.trailerDefinition) ?? []);

  useEffect(() => {
    void ask<MissionProfiles>("profiles").then((reply) => {
      if (!reply.ok) return setError(reply.error);
      setProfiles(reply.result.profiles);
      setProfile((current) => current || reply.result.profiles[0]?.id || "");
    });
  }, []);

  const search = useCallback(() => {
    if (!profile) return;
    setBusy(true);
    setError(null);
    void ask<MissionOffers>("offers", { profile, query })
      .then((reply) => {
        if (reply.ok) setOffers(reply.result);
        else {
          setOffers(null);
          setError(reply.error);
        }
      })
      .finally(() => setBusy(false));
  }, [profile, query]);

  useEffect(() => {
    if (profile) search();
    // La recherche se relance seulement au changement de profil ; le texte attend « Chercher ».
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const choose = (offer: MissionOffer) => {
    setChosen(offer);
    setTitle(`Convoi ${city(offer.source)} → ${city(offer.destination)}`.slice(0, 80));
  };

  const create = () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    // Mission d'entreprise : privée, titre « [TAG] … », et les membres connectés au serveur sont invités tout de suite.
    const teamMission = Boolean(team && forTeam);
    const name = title.trim().replace(TEAM_TITLE, "");
    const spec = { ...chosen, title: (teamMission ? `[${team?.tag}] ${name}` : name).slice(0, 80), visibility: teamMission ? "private" : visibility };
    void (async () => {
      const reply = await ask<Mission>("create", { spec });
      if (!reply.ok) return setError(reply.error);
      if (!teamMission || !team) return onCreated(`Mission « ${spec.title} » créée. Tes potes la voient dans leur onglet Missions.`);
      let mission = reply.result;
      let invited = 0;
      for (const player of players.filter((item) => team.members.some((member) => sameName(member, item.name)))) {
        const sent = await ask<Mission>("invite", { id: mission.id, revision: mission.revision, playerId: player.id });
        if (sent.ok) {
          mission = sent.result;
          invited += 1;
        }
      }
      onCreated(
        invited
          ? `Mission « ${spec.title} » créée. ${invited} membre${invited > 1 ? "s" : ""} de ${team.nom} invité${invited > 1 ? "s" : ""}.`
          : `Mission « ${spec.title} » créée. Aucun membre de ${team.nom} n'est connecté : invite-les quand ils arrivent.`,
      );
    })().finally(() => setBusy(false));
  };

  const binary = error?.includes("binaire");

  return (
    <Card
      title="Nouvelle mission"
      aside={
        <button type="button" className={button} onClick={onClose}>
          Fermer
        </button>
      }
    >
      <p className="text-foreground-muted mt-1 text-sm">
        Choisis une offre de ton marché du fret. Elle vient de ta dernière sauvegarde : fais une sauvegarde rapide (F5) pour avoir les offres
        du moment.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-[14rem_1fr_auto]">
        <label className="text-sm">
          <span className="text-foreground-muted mb-1 block text-xs">Profil ETS2</span>
          <select className={input} value={profile} onChange={(event) => setProfile(event.target.value)}>
            {profiles.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="text-foreground-muted mb-1 block text-xs">Ville, entreprise ou marchandise</span>
          <input
            className={input}
            value={query}
            placeholder="Par exemple : bruxelles, scania, pommes"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && search()}
          />
        </label>
        <button type="button" className={`${button} self-end`} disabled={busy || !profile} onClick={search}>
          <Search className="size-4" aria-hidden /> Chercher
        </button>
      </div>

      {error && (
        <p className="border-border bg-background mt-4 rounded-xl border px-4 py-3 text-sm">
          {binary
            ? "Ta sauvegarde est en binaire. Le launcher règle ETS2 pour écrire des sauvegardes en texte au prochain lancement : relance le jeu depuis le launcher, fais une sauvegarde rapide (F5), puis réessaie."
            : error}
        </p>
      )}

      {offers && (
        <div className="mt-4 max-h-72 overflow-y-auto">
          {offers.offers.length ? (
            <table className="w-full text-sm">
              <thead className="text-foreground-muted bg-background-muted sticky top-0 text-left text-xs">
                <tr>
                  <th className="py-2 pr-3 font-medium">Départ</th>
                  <th className="py-2 pr-3 font-medium">Arrivée</th>
                  <th className="py-2 pr-3 font-medium">Marchandise</th>
                  <th className="py-2 pr-3 font-medium">Remorque</th>
                  <th className="py-2 text-right font-medium">Distance</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {offers.offers.map((offer) => {
                  const selected = chosen === offer;
                  return (
                    <tr
                      key={`${offer.source}-${offer.destination}-${offer.cargo}-${offer.unitsCount}`}
                      className={`cursor-pointer ${selected ? "bg-primary/15" : "hover:bg-background"}`}
                      onClick={() => choose(offer)}
                    >
                      <td className="py-2 pr-3">
                        <button type="button" className="text-left" onClick={() => choose(offer)} aria-pressed={selected}>
                          {city(offer.source)}
                          <span className="text-foreground-subtle block text-xs">{company(offer.source)}</span>
                        </button>
                      </td>
                      <td className="py-2 pr-3">
                        {city(offer.destination)}
                        <span className="text-foreground-subtle block text-xs">{company(offer.destination)}</span>
                      </td>
                      <td className="py-2 pr-3">{cargo(offer.cargo)}</td>
                      <td className="py-2 pr-3">
                        {images[offer.trailerDefinition] && (
                          <img src={images[offer.trailerDefinition] ?? undefined} alt="" width={128} height={32} className="h-8 w-32 object-contain" draggable={false} />
                        )}
                        <span className="text-foreground-subtle block text-xs">{trailerName(offer.trailerDefinition)}</span>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap tabular-nums">{nf.format(offer.distanceKm)} km</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-foreground-muted text-sm">Aucune offre ne correspond. Essaie un autre mot, ou fais une sauvegarde rapide (F5) en jeu.</p>
          )}
        </div>
      )}

      {chosen && (
        <div className="border-border mt-5 grid gap-3 border-t pt-5 sm:grid-cols-[1fr_auto]">
          <div className="-mt-3 sm:col-span-2">
            <Route
              source={chosen.source}
              destination={chosen.destination}
              cargoId={chosen.cargo}
              distance={chosen.distanceKm}
              trailer={chosen.trailerDefinition}
              image={images[chosen.trailerDefinition]}
            />
          </div>
          <label className="text-sm">
            <span className="text-foreground-muted mb-1 block text-xs">Nom de la mission</span>
            <input className={input} value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <fieldset className="text-sm" disabled={Boolean(team && forTeam)}>
            <legend className="text-foreground-muted mb-1 block text-xs">Qui peut la voir</legend>
            <div className={`flex h-10 items-center gap-4 ${team && forTeam ? "opacity-45" : ""}`}>
              <label className="flex items-center gap-2">
                <input type="radio" name="visibility" checked={visibility === "public"} onChange={() => setVisibility("public")} />
                Tout le serveur
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="visibility" checked={visibility === "private"} onChange={() => setVisibility("private")} />
                Sur invitation
              </label>
            </div>
          </fieldset>
          {team && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={forTeam} onChange={(event) => setForTeam(event.target.checked)} />
              Mission de l'entreprise {team.nom} : privée, et ses membres connectés sont invités tout de suite.
            </label>
          )}
          <div className="sm:col-span-2">
            <button type="button" className={primary} disabled={busy || !title.trim()} onClick={create}>
              Créer la mission
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function MissionsView() {
  const [list, setList] = useState<MissionList | null>(null);
  const [problem, setProblem] = useState<{ error: string; code?: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [team, setTeam] = useState<Team | null>(null);
  const acting = useRef(false);
  const images = useTrailerImages(list?.missions.map((mission) => mission.spec.trailerDefinition) ?? []);

  useEffect(() => {
    void loadTeam().then(setTeam).catch(() => setTeam(null));
  }, []);

  const load = useCallback(() => {
    if (acting.current) return;
    setLoading(true);
    void ask<MissionList>("list")
      .then((reply) => {
        if (reply.ok) {
          setList(reply.result);
          setProblem(null);
        } else setProblem({ error: reply.error, code: reply.code });
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  const act = (mission: Mission, action: MissionAction, extra: Record<string, unknown> = {}) => {
    acting.current = true;
    setBusy(mission.id);
    setNotice(action === "prepare" ? "Lancement de la livraison dans ETS2…" : null);
    const data = action === "prepare" ? { id: mission.id } : { id: mission.id, revision: mission.revision, ...extra };
    void ask(action, data)
      .then((reply) => {
        if (!reply.ok) return setNotice(reply.error);
        setNotice(
          action === "prepare"
            ? "Livraison lancée : le chargement t'attend dans ETS2. Bonne route !"
            : action === "join"
              ? "Tu as rejoint la mission. Arrête ton camion puis clique sur « Lancer la livraison »."
              : action === "invite"
                ? "Invitation envoyée."
                : action === "cancel"
                  ? "Mission annulée."
                  : null,
        );
      })
      .finally(() => {
        acting.current = false;
        setBusy(null);
        load();
      });
  };

  const offline = problem?.code === "offline";

  return (
    <section className="h-full overflow-y-auto px-10 py-8">
      <div className="mx-auto grid max-w-4xl gap-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="hm-eyebrow">Missions</p>
            <h1 className="hm-title text-3xl">Rouler ensemble</h1>
            <p className="text-foreground-muted mt-1 text-sm">Le même chargement pour toute l'équipe, du même départ à la même arrivée.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={loading} onClick={load}>
              <RefreshCw className="size-4" aria-hidden /> Actualiser
            </button>
            {!offline && list && (
              <button type="button" className={primary} disabled={creating} onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden /> Nouvelle mission
              </button>
            )}
          </div>
        </header>

        {notice && (
          <p className="border-border bg-background-muted rounded-xl border px-4 py-3 text-sm" role="status">
            {notice}
          </p>
        )}

        {offline && (
          <Card title="Le jeu n'est pas lancé">
            <p className="text-foreground-muted mt-2 text-sm">
              Les missions passent par le serveur de jeu. Clique sur Jouer, attends d'être sur la route, puis reviens ici avec Alt+Tab.
            </p>
          </Card>
        )}

        {problem && !offline && (
          <p className="border-border bg-background-muted rounded-xl border px-4 py-3 text-sm">{problem.error}</p>
        )}

        {creating && (
          <NewMission
            team={team}
            players={list?.players ?? []}
            onClose={() => setCreating(false)}
            onCreated={(text) => {
              setCreating(false);
              setNotice(text);
              load();
            }}
          />
        )}

        {list?.syncError && <p className="text-foreground-muted text-sm">Synchronisation en attente : {list.syncError}</p>}

        {list &&
          (list.missions.length ? (
            list.missions.map((mission) => (
              <MissionCard
                key={mission.id}
                mission={mission}
                players={list.players}
                team={team}
                image={images[mission.spec.trailerDefinition]}
                busy={busy === mission.id}
                onAct={act}
              />
            ))
          ) : (
            !creating && (
              <Card title="Aucune mission ouverte">
                <p className="text-foreground-muted mt-2 text-sm">Crée la première : tes potes la rejoignent depuis leur launcher.</p>
              </Card>
            )
          ))}

        <Card title="Comment ça marche">
          <ol className="text-foreground-muted mt-3 grid list-decimal gap-1.5 pl-5 text-sm">
            <li>Quelqu'un crée la mission à partir d'une offre de son marché du fret.</li>
            <li>Les autres la rejoignent, ou acceptent l'invitation.</li>
            <li>Chacun arrête son camion, sans livraison en cours, et clique sur « Lancer la livraison ».</li>
            <li>Le même chargement apparaît dans chaque jeu. Roulez ensemble jusqu'à l'arrivée.</li>
          </ol>
        </Card>
      </div>
    </section>
  );
}
