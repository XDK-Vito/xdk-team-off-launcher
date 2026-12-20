import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useLauncher } from "./provider";
import {
  getBridge,
  type CompanyApplication,
  type CompanyBadge,
  type CompanyDetail,
  type CompanyRecruitment,
  type CompanyReply,
  type CompanyRole,
  type CompanyRow,
  type SuiviOverview,
} from "./lib";

// « Entreprise » : la société de transport du chauffeur, façon TruckBook. Tout est gardé par le site de suivi :
// sans entreprise, on en trouve une (ou on crée la sienne) ; dedans, on voit l'équipe et le patron la gère.

const nf = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 0 });
const km = (value?: number | null) => `${nf.format(Math.round(value ?? 0))} km`;
const euros = (value?: number | null) => `${nf.format(Math.round(value ?? 0))} €`;
const date = (ms: number) => new Date(ms).toLocaleString("fr-BE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const button = "hm-btn hm-btn-quiet !min-h-10 !rounded-xl !px-4 !text-sm disabled:cursor-not-allowed disabled:opacity-45";
const small = "hm-btn hm-btn-quiet !min-h-8 !rounded-lg !px-3 !text-xs disabled:cursor-not-allowed disabled:opacity-45";
const primary = "hm-btn !min-h-10 !rounded-xl !px-4 !text-sm disabled:cursor-not-allowed disabled:opacity-45";
const input = "border-border bg-background focus:border-primary h-10 w-full rounded-xl border px-3 text-sm outline-none select-text";
const ROLES: Record<CompanyRole, string> = { patron: "Patron", manager: "Manager", chauffeur: "Chauffeur" };
const RECRUTEMENT: Record<CompanyRecruitment, string> = { ouvert: "Ouvert à tous", candidature: "Sur candidature", ferme: "Ne recrute pas" };

type Command = "liste" | "fiche" | "candidatures" | "creer" | "action";
async function company<T>(command: Command, options?: { id?: number; periode?: "semaine" | "mois" | "tout"; body?: Record<string, unknown> }) {
  const bridge = await getBridge();
  if (!bridge) return { ok: false, error: "Le launcher ne répond pas." } as CompanyReply<T>;
  return bridge.entreprise<T>(command, options);
}

/** Texte lisible sur la couleur de l'entreprise (blanc ou anthracite). */
function textOn(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const [r, g, b] = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#121418" : "#ffffff";
}
const safeColor = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#d7262f");

function Tag({ tag, couleur, large = false }: { tag: string; couleur: string; large?: boolean }) {
  return (
    <span
      className={`inline-block rounded font-extrabold italic ${large ? "px-3 py-2 text-3xl leading-none" : "mr-2 px-1.5 py-0.5 text-[0.6875rem]"}`}
      style={{ backgroundColor: safeColor(couleur), color: textOn(couleur) }}
    >
      {tag}
    </span>
  );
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

function Stat({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? "border-primary border-t-2 pt-2" : "border-border border-t-2 pt-2"}>
      <p className="text-foreground-muted text-sm">{label}</p>
      <p className="text-foreground-intense mt-0.5 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

type Settings = { nom: string; tag: string; couleur: string; description: string; recrutement: CompanyRecruitment };

function CompanyForm({ initial, submit, busy, onSubmit }: { initial: Settings; submit: string; busy: boolean; onSubmit: (value: Settings) => void }) {
  const [value, setValue] = useState(initial);
  const set = <K extends keyof Settings>(key: K, next: Settings[K]) => setValue((current) => ({ ...current, [key]: next }));
  return (
    <form
      className="mt-4 grid gap-3 sm:grid-cols-[1fr_7rem_4.5rem]"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(value);
      }}
    >
      <label className="text-sm">
        <span className="text-foreground-muted mb-1 block text-xs">Nom de l'entreprise</span>
        <input className={input} value={value.nom} maxLength={40} required onChange={(event) => set("nom", event.target.value)} />
      </label>
      <label className="text-sm">
        <span className="text-foreground-muted mb-1 block text-xs">Tag (2 à 5)</span>
        <input
          className={`${input} uppercase`}
          value={value.tag}
          maxLength={5}
          required
          onChange={(event) => set("tag", event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
        />
      </label>
      <label className="text-sm">
        <span className="text-foreground-muted mb-1 block text-xs">Couleur</span>
        <input
          type="color"
          className="border-border bg-background h-10 w-full cursor-pointer rounded-xl border p-1"
          value={value.couleur}
          onChange={(event) => set("couleur", event.target.value)}
        />
      </label>
      <label className="text-sm sm:col-span-3">
        <span className="text-foreground-muted mb-1 block text-xs">Présentation (facultatif)</span>
        <textarea
          className="border-border bg-background focus:border-primary min-h-20 w-full rounded-xl border px-3 py-2 text-sm outline-none select-text"
          value={value.description}
          maxLength={500}
          placeholder="Par exemple : convois tous les soirs à 21 h, frigo et convois exceptionnels."
          onChange={(event) => set("description", event.target.value)}
        />
      </label>
      <label className="text-sm">
        <span className="text-foreground-muted mb-1 block text-xs">Recrutement</span>
        <select className={input} value={value.recrutement} onChange={(event) => set("recrutement", event.target.value as CompanyRecruitment)}>
          {Object.entries(RECRUTEMENT).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end gap-3 sm:col-span-2">
        <span className="text-foreground-muted pb-2.5 text-sm">
          Aperçu : <Tag tag={value.tag || "TAG"} couleur={value.couleur} />
          {value.nom || "Ton entreprise"}
        </span>
      </div>
      <div className="sm:col-span-3">
        <button type="submit" className={primary} disabled={busy}>
          {submit}
        </button>
      </div>
    </form>
  );
}

/* ---------- Sans entreprise : trouver ou créer ---------- */

function FindCompany({
  pending,
  onChanged,
  notify,
}: {
  pending: NonNullable<SuiviOverview["data"]>["candidatures"];
  onChanged: () => void;
  notify: (text: string) => void;
}) {
  const [rows, setRows] = useState<CompanyRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    void company<{ entreprises: CompanyRow[] }>("liste", { periode: "mois" }).then((reply) =>
      reply.ok ? setRows(reply.data.entreprises) : setError(reply.error),
    );
  }, []);
  useEffect(load, [load]);

  const act = (id: number, body: Record<string, unknown>, done: string) => {
    setBusy(true);
    void company<{ rejoint?: boolean }>("action", { id, body })
      .then((reply) => {
        if (!reply.ok) return notify(reply.error);
        setApplying(null);
        setMessage("");
        notify(reply.data.rejoint ? "Bienvenue dans ton entreprise !" : done);
        onChanged();
        load();
      })
      .finally(() => setBusy(false));
  };

  const create = (value: Settings) => {
    setBusy(true);
    void company("creer", { body: value })
      .then((reply) => {
        if (!reply.ok) return notify(reply.error);
        notify(`L'entreprise « ${value.nom} » est créée. Tu en es le patron.`);
        onChanged();
      })
      .finally(() => setBusy(false));
  };

  const waiting = new Set((pending ?? []).map((item) => item.entreprise_id));

  return (
    <>
      {(pending ?? []).length > 0 && (
        <Card title="Tes candidatures">
          <ul className="divide-border mt-3 divide-y text-sm">
            {(pending ?? []).map((item) => (
              <li key={item.entreprise_id} className="flex items-center justify-between gap-3 py-2.5">
                <span>
                  <Tag tag={item.tag} couleur={item.couleur} />
                  {item.nom}
                  <span className="text-foreground-subtle block text-xs">Envoyée le {date(item.cree_le)}. Le patron ou un manager doit l'accepter.</span>
                </span>
                <button type="button" className={small} disabled={busy} onClick={() => act(item.entreprise_id, { action: "retirer" }, "Candidature retirée.")}>
                  Retirer
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title="Les entreprises de la communauté"
        aside={
          !creating && (
            <button type="button" className={primary} onClick={() => setCreating(true)}>
              Créer mon entreprise
            </button>
          )
        }
      >
        {creating && (
          <div className="border-border mt-4 rounded-xl border p-4">
            <p className="text-foreground-intense text-sm font-semibold">Nouvelle entreprise</p>
            <CompanyForm
              busy={busy}
              submit="Créer l'entreprise"
              initial={{ nom: "", tag: "", couleur: "#d7262f", description: "", recrutement: "candidature" }}
              onSubmit={create}
            />
          </div>
        )}
        {error && <p className="text-foreground-muted mt-3 text-sm">{error}</p>}
        {rows && !rows.length && <p className="text-foreground-muted mt-3 text-sm">Pas encore d'entreprise. Crée la première !</p>}
        {rows && rows.length > 0 && (
          <ul className="divide-border mt-3 divide-y">
            {rows.map((row) => (
              <li key={row.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-foreground-intense font-semibold">
                      <Tag tag={row.tag} couleur={row.couleur} />
                      {row.nom}
                    </p>
                    <p className="text-foreground-muted text-xs">
                      {nf.format(row.membres)} membre{row.membres > 1 ? "s" : ""}, {km(row.km)} ce mois, {RECRUTEMENT[row.recrutement].toLowerCase()}
                    </p>
                  </div>
                  {waiting.has(row.id) ? (
                    <span className="text-foreground-muted text-sm">Candidature envoyée</span>
                  ) : row.recrutement === "ouvert" ? (
                    <button type="button" className={button} disabled={busy} onClick={() => act(row.id, { action: "rejoindre" }, "Tu as rejoint l'entreprise.")}>
                      Rejoindre
                    </button>
                  ) : row.recrutement === "candidature" ? (
                    <button type="button" className={button} disabled={busy} onClick={() => setApplying(applying === row.id ? null : row.id)}>
                      Postuler
                    </button>
                  ) : null}
                </div>
                {applying === row.id && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <input
                      className={`${input} sm:flex-1`}
                      value={message}
                      maxLength={300}
                      placeholder="Un mot pour le patron (facultatif)"
                      onChange={(event) => setMessage(event.target.value)}
                    />
                    <button
                      type="button"
                      className={primary}
                      disabled={busy}
                      onClick={() => act(row.id, { action: "rejoindre", message }, "Candidature envoyée. Tu seras prévenu ici quand elle est acceptée.")}
                    >
                      Envoyer
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/* ---------- Dans une entreprise ---------- */

function MyCompany({
  badge,
  me,
  siteUrl,
  onChanged,
  notify,
}: {
  badge: CompanyBadge;
  me: string | undefined;
  siteUrl: string;
  onChanged: () => void;
  notify: (text: string) => void;
}) {
  const { call } = useLauncher();
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  const [applications, setApplications] = useState<CompanyApplication[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const staff = badge.role === "patron" || badge.role === "manager";

  const load = useCallback(() => {
    void company<CompanyDetail>("fiche", { id: badge.id, periode: "mois" }).then((reply) => reply.ok && setDetail(reply.data));
    if (staff)
      void company<{ candidatures: CompanyApplication[] }>("candidatures", { id: badge.id }).then(
        (reply) => reply.ok && setApplications(reply.data.candidatures),
      );
  }, [badge.id, staff]);
  useEffect(load, [load]);

  const act = (body: Record<string, unknown>, done: string, refreshMe = false) => {
    setBusy(true);
    setConfirm(null);
    void company("action", { id: badge.id, body })
      .then((reply) => {
        if (!reply.ok) return notify(reply.error);
        notify(done);
        if (refreshMe) onChanged();
        load();
      })
      .finally(() => setBusy(false));
  };

  // Deux clics pour ce qui ne se défait pas (renvoyer, céder sa place de patron, quitter, dissoudre).
  const twoStep = (key: string, label: string, sure: string, run: () => void) =>
    confirm === key ? (
      <span className="flex flex-wrap gap-2">
        <button type="button" className={small} disabled={busy} onClick={run}>
          {sure}
        </button>
        <button type="button" className={small} onClick={() => setConfirm(null)}>
          Non
        </button>
      </span>
    ) : (
      <button type="button" className={small} disabled={busy} onClick={() => setConfirm(key)}>
        {label}
      </button>
    );

  const t = detail?.totaux;
  const alone = (detail?.membres.length ?? 1) <= 1;

  return (
    <>
      <section
        className="border-border bg-background-muted grid grid-cols-[auto_1fr] items-center gap-5 rounded-2xl border border-l-[10px] p-6"
        style={{ borderLeftColor: safeColor(badge.couleur) }}
      >
        <Tag tag={badge.tag} couleur={badge.couleur} large />
        <div className="min-w-0">
          <h2 className="text-foreground-intense text-2xl font-extrabold italic">{badge.nom}</h2>
          {detail?.description && <p className="text-foreground mt-1 text-sm whitespace-pre-line">{detail.description}</p>}
          <p className="text-foreground-muted mt-1 text-sm">
            Tu es {ROLES[badge.role].toLowerCase()}
            {detail ? `. ${detail.rang}${detail.rang === 1 ? "re" : "e"} entreprise au classement.` : "."}
          </p>
        </div>
      </section>

      {t && (
        <Card
          title="Bilan de l'entreprise"
          aside={
            <button type="button" className={button} onClick={() => void call("openExternal", `${siteUrl}entreprise/${badge.id}`)}>
              <ExternalLink className="size-4" aria-hidden /> Page publique
            </button>
          }
        >
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            <Stat strong label="Kilomètres" value={km(t.tout.km)} />
            <Stat label="Livraisons" value={nf.format(t.tout.livraisons)} />
            <Stat label="Argent gagné" value={euros(t.tout.revenu)} />
            <Stat label="Ce mois" value={km(t.mois.km)} />
          </div>
        </Card>
      )}

      {staff && applications.length > 0 && (
        <Card title={`Candidatures (${applications.length})`}>
          <ul className="divide-border mt-3 divide-y text-sm">
            {applications.map((item) => (
              <li key={item.steam_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-foreground-intense font-medium">{item.nom}</p>
                  <p className="text-foreground-muted text-xs">
                    {km(item.km)} au total, {nf.format(item.livraisons)} livraison{item.livraisons > 1 ? "s" : ""}. Envoyée le {date(item.cree_le)}.
                  </p>
                  {item.message && <p className="text-foreground mt-1">« {item.message} »</p>}
                </div>
                <span className="flex gap-2">
                  <button
                    type="button"
                    className={small}
                    disabled={busy}
                    onClick={() => act({ action: "accepter", steamId: item.steam_id }, `${item.nom} a rejoint l'entreprise.`)}
                  >
                    Accepter
                  </button>
                  <button type="button" className={small} disabled={busy} onClick={() => act({ action: "refuser", steamId: item.steam_id }, "Candidature refusée.")}>
                    Refuser
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {detail && (
        <Card title="L'équipe">
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-foreground-muted text-left text-xs">
                <tr>
                  <th className="py-2 pr-3 font-medium">Chauffeur</th>
                  <th className="py-2 pr-3 font-medium">Rôle</th>
                  <th className="py-2 pr-3 text-right font-medium">Ce mois</th>
                  {staff && <th className="py-2 text-right font-medium">Gérer</th>}
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {detail.membres.map((member) => {
                  const self = member.steam_id === me;
                  const canKick = !self && member.role !== "patron" && (badge.role === "patron" || member.role === "chauffeur");
                  return (
                    <tr key={member.steam_id}>
                      <td className="py-2.5 pr-3">
                        {member.nom}
                        {self && <span className="text-foreground-subtle"> (toi)</span>}
                      </td>
                      <td className={`py-2.5 pr-3 ${member.role === "patron" ? "text-primary font-semibold" : "text-foreground-muted"}`}>{ROLES[member.role]}</td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums">{km(member.km)}</td>
                      {staff && (
                        <td className="py-2 text-right">
                          <span className="flex flex-wrap justify-end gap-2">
                            {badge.role === "patron" && !self && member.role !== "patron" && (
                              <>
                                <button
                                  type="button"
                                  className={small}
                                  disabled={busy}
                                  onClick={() =>
                                    act(
                                      { action: "role", steamId: member.steam_id, role: member.role === "manager" ? "chauffeur" : "manager" },
                                      member.role === "manager" ? `${member.nom} redevient chauffeur.` : `${member.nom} est maintenant manager.`,
                                    )
                                  }
                                >
                                  {member.role === "manager" ? "Repasser chauffeur" : "Nommer manager"}
                                </button>
                                {twoStep(`patron-${member.steam_id}`, "Faire patron", "Oui, il devient patron", () =>
                                  act({ action: "role", steamId: member.steam_id, role: "patron" }, `${member.nom} est le nouveau patron.`, true),
                                )}
                              </>
                            )}
                            {canKick &&
                              twoStep(`renvoyer-${member.steam_id}`, "Renvoyer", "Oui, renvoyer", () =>
                                act({ action: "renvoyer", steamId: member.steam_id }, `${member.nom} a quitté l'entreprise.`),
                              )}
                          </span>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {badge.role === "patron" && detail && (
        <Card
          title="Réglages de l'entreprise"
          aside={
            !editing && (
              <button type="button" className={button} onClick={() => setEditing(true)}>
                Modifier
              </button>
            )
          }
        >
          {editing ? (
            <CompanyForm
              busy={busy}
              submit="Enregistrer"
              initial={{ nom: detail.nom, tag: detail.tag, couleur: detail.couleur, description: detail.description, recrutement: detail.recrutement }}
              onSubmit={(reglages) => {
                setEditing(false);
                act({ action: "modifier", reglages }, "Entreprise mise à jour.", true);
              }}
            />
          ) : (
            <p className="text-foreground-muted mt-2 text-sm">Recrutement : {RECRUTEMENT[detail.recrutement].toLowerCase()}.</p>
          )}
        </Card>
      )}

      {detail && detail.journal.length > 0 && (
        <Card title="Journal">
          <ul className="mt-3 grid gap-1.5 text-sm">
            {detail.journal.map((row, index) => (
              <li key={`${row.quand}-${index}`}>
                <span className="text-foreground-subtle mr-2 text-xs">{date(row.quand)}</span>
                {row.texte}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        {badge.role !== "patron" &&
          twoStep("quitter", "Quitter l'entreprise", "Oui, quitter", () => act({ action: "quitter" }, "Tu as quitté l'entreprise.", true))}
        {badge.role === "patron" && alone && (
          <p className="text-foreground-muted text-sm">Tu es seul dans l'entreprise : la quitter la dissout.</p>
        )}
        {badge.role === "patron" &&
          twoStep("dissoudre", "Dissoudre l'entreprise", "Oui, dissoudre pour tout le monde", () =>
            act({ action: "dissoudre" }, "L'entreprise est dissoute.", true),
          )}
      </div>
    </>
  );
}

export function EntrepriseView() {
  const [me, setMe] = useState<SuiviOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    getBridge()
      .then((bridge) => bridge?.suivi() ?? null)
      .then((value) => setMe(value ?? null))
      .catch(() => setMe(null))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const badge = me?.data?.entreprise ?? null;

  return (
    <section className="h-full overflow-y-auto px-10 py-8">
      <div className="mx-auto grid max-w-4xl gap-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="hm-eyebrow">Entreprise</p>
            <h1 className="hm-title text-3xl">{badge ? badge.nom : "Ta société de transport"}</h1>
          </div>
          <button type="button" className={button} disabled={loading} onClick={load}>
            <RefreshCw className="size-4" aria-hidden /> Actualiser
          </button>
        </header>

        {notice && (
          <p className="border-border bg-background-muted rounded-xl border px-4 py-3 text-sm" role="status">
            {notice}
          </p>
        )}
        {me?.error && <p className="border-border bg-background-muted rounded-xl border px-4 py-3 text-sm">{me.error}</p>}

        {me && !me.linked && (
          <Card title="Suivi pas encore relié">
            <p className="text-foreground-muted mt-2 text-sm">
              Les entreprises passent par le site de suivi. Déconnecte-toi puis reconnecte-toi au launcher pour relier ton compte.
            </p>
          </Card>
        )}

        {me?.data &&
          (badge ? (
            <MyCompany key={badge.id} badge={badge} me={me.data.steam_id} siteUrl={me.url} onChanged={load} notify={setNotice} />
          ) : (
            <FindCompany pending={me.data.candidatures ?? []} onChanged={load} notify={setNotice} />
          ))}

        {!me && !loading && <p className="text-foreground-muted text-sm">Le suivi ne répond pas pour l'instant. Réessaie dans un moment.</p>}
      </div>
    </section>
  );
}
