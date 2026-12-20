import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useLauncher } from "./provider";
import { getBridge, type SuiviDelivery, type SuiviOverview } from "./lib";

// « Mon suivi » : le carnet de bord du chauffeur (façon TruckBook), lu sur le site de suivi XDK TEAM OFF.
// Les livraisons faites sur le serveur de la communauté y partent toutes seules ; cet écran montre le bilan et les dernières.

const nf = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 0 });
const km = (value?: number | null) => `${nf.format(Math.round(value ?? 0))} km`;
const euros = (value?: number | null) => `${nf.format(Math.round(value ?? 0))} €`;
const percent = (value?: number | null) => (value === null || value === undefined ? "—" : `${Math.round(value * 100)} %`);
const words = (text: string) => text.replace(/_/g, " ").replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
const city = (id: string | null) => (id ? words(id.split(".").slice(1).join(" ") || id) : "?");
const cargo = (id: string | null) => (id ? words(id.replace(/^cargo\./, "")) : "Marchandise");
const truck = (brand: string | null, model: string | null) =>
  `${words(brand ?? "")} ${words((model ?? "").replace(/^vehicle\./, "").split(".").pop()?.replace(/_\d{4}$/, "") ?? "")}`.trim();
const date = (ms: number) => new Date(ms).toLocaleString("fr-BE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-border bg-background-muted rounded-2xl border p-6">
      <div className="flex items-start justify-between gap-4">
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

function Row({ row }: { row: SuiviDelivery }) {
  const done = row.evenement === "livree";
  return (
    <tr className={done ? "" : "text-foreground-muted"}>
      <td className="py-2.5 pr-3 whitespace-nowrap">{date(row.cree_le)}</td>
      <td className="py-2.5 pr-3">
        {city(row.depart)} → {city(row.arrivee)}
        <span className="text-foreground-subtle block text-xs">{done ? truck(row.marque, row.modele) || cargo(row.marchandise) : "Annulée"}</span>
      </td>
      <td className="py-2.5 pr-3">{cargo(row.marchandise)}</td>
      <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums">{km(row.km)}</td>
      <td className="py-2.5 text-right whitespace-nowrap tabular-nums">{done ? euros(row.gain) : "—"}</td>
    </tr>
  );
}

export function SuiviView() {
  const { call } = useLauncher();
  const [view, setView] = useState<SuiviOverview | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    getBridge()
      .then((bridge) => bridge?.suivi() ?? null)
      .then((value) => setView(value ?? null))
      .catch(() => setView(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const open = (url?: string | null) => url && void call("openExternal", url);
  const data = view?.data;
  const button = "hm-btn hm-btn-quiet !min-h-10 !rounded-xl !px-4 !text-sm disabled:cursor-not-allowed disabled:opacity-45";

  return (
    <section className="h-full overflow-y-auto px-10 py-8">
      <div className="mx-auto grid max-w-4xl gap-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="hm-eyebrow">Mon suivi</p>
            <h1 className="hm-title text-3xl">{data ? data.nom : "Ton carnet de bord"}</h1>
            {data && (
              <p className="text-foreground-muted mt-1 text-sm">
                {data.rang}
                {data.rang === 1 ? "er" : "e"} au classement de la team
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={loading} onClick={load}>
              <RefreshCw className="size-4" aria-hidden /> Actualiser
            </button>
            <button type="button" className={button} onClick={() => open(view?.profileUrl ?? view?.url)}>
              <ExternalLink className="size-4" aria-hidden /> Voir sur le site
            </button>
          </div>
        </header>

        {view?.error && <p className="border-border bg-background-muted rounded-xl border px-4 py-3 text-sm">{view.error}</p>}

        {view && !view.linked && (
          <Card title="Suivi pas encore relié">
            <p className="text-foreground-muted mt-2 text-sm">
              Le site du suivi n'a pas pu confirmer ton compte Steam quand tu t'es connecté. Déconnecte-toi puis reconnecte-toi au launcher
              pour relier ton suivi. Tes livraisons sont gardées en attente en attendant.
            </p>
          </Card>
        )}

        {data && (
          <>
            <Card title="Bilan">
              <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
                <Stat strong label="Kilomètres" value={km(data.totaux.tout.km)} />
                <Stat label="Livraisons" value={nf.format(data.totaux.tout.livraisons)} />
                <Stat label="Argent gagné" value={euros(data.totaux.tout.revenu)} />
                <Stat label="Dégâts moyens" value={percent(data.totaux.tout.degats)} />
                <Stat label="Cette semaine" value={km(data.totaux.semaine.km)} />
                <Stat label="Ce mois" value={km(data.totaux.mois.km)} />
                <Stat label="Missions annulées" value={nf.format(data.annulees)} />
                <Stat label="En attente d'envoi" value={nf.format(view?.pending ?? 0)} />
              </div>
            </Card>

            <Card title="Dernières livraisons">
              {data.historique.length ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-foreground-muted text-left text-xs">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Date</th>
                        <th className="py-2 pr-3 font-medium">Trajet</th>
                        <th className="py-2 pr-3 font-medium">Marchandise</th>
                        <th className="py-2 pr-3 text-right font-medium">Distance</th>
                        <th className="py-2 text-right font-medium">Gain</th>
                      </tr>
                    </thead>
                    <tbody className="divide-border divide-y">
                      {data.historique.map((row) => <Row key={row.id} row={row} />)}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-foreground-muted mt-2 text-sm">
                  Pas encore de livraison. Prends une mission sur le serveur XDK TEAM OFF : elle s'ajoute ici dès que tu la livres.
                </p>
              )}
            </Card>
          </>
        )}

        {!view && !loading && <p className="text-foreground-muted text-sm">Le suivi ne répond pas pour l'instant. Réessaie dans un moment.</p>}
      </div>
    </section>
  );
}
