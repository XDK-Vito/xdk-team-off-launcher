import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { Chip } from "@/components/ui/common/chip";
import { cx } from "@/components/ui/common/cx";
import { Link } from "@/router";
import { useLauncher } from "./provider";
import { ServerName } from "./server-name";
import { Flag } from "./flag";
import { SelectedBar, ServerAvatar, ServerFeatures, count, versionOf } from "./parts";
import type { Srv } from "./lib";

const PATREON = "#DE8F34";
const RANK = { OFFICIAL: 0, PARTNER: 1, COMMUNITY: 2 } as const;
type Filter = "ALL" | Srv["category"] | Srv["game"];
type Sort = "DEFAULT" | "POPULAR" | "REGULAR";
const FILTERS: [Filter, string][] = [["ALL", "Tous"], ["OFFICIAL", "Officiels"], ["PARTNER", "Partenaires"], ["COMMUNITY", "Communauté"], ["ETS2", "ETS2"], ["ATS", "ATS"]];
const SORTS: [Sort, string][] = [["DEFAULT", "Conseillés"], ["POPULAR", "Populaires"], ["REGULAR", "Réguliers"]];
const CATEGORY_LABEL = { OFFICIAL: "Officiel", PARTNER: "Partenaire", COMMUNITY: "Communauté" } as const;

function Badges({ s }: { s: Srv }) {
  return (
    <>
      <Chip size="xs" tone={s.game === "ATS" ? "warning" : "primary"}>{s.game}</Chip>
      {s.outdated && <Chip size="xs" tone="error">Version dépassée</Chip>}
      {s.restricted && <Chip size="xs" tone="neutral">Privé</Chip>}
      {s.patreon ? (
        <Chip size="xs" tone={PATREON}>Patreon</Chip>
      ) : s.category !== "COMMUNITY" ? (
        <Chip size="xs" tone="primary">{CATEGORY_LABEL[s.category]}</Chip>
      ) : null}
    </>
  );
}

export function SelectButton({ s, className }: { s: Srv; className?: string }) {
  const { selectedId, chooseServer, launcher } = useLauncher();
  const active = s.id === selectedId;
  return (
    <button
      type="button"
      disabled={!s.online || s.outdated || Boolean(launcher?.busy)}
      onClick={() => chooseServer(s.id)}
      style={!active && s.patreon ? { color: PATREON, borderColor: PATREON } : undefined}
      className={cx(
        "inline-flex min-h-10 w-28 shrink-0 items-center justify-center rounded-xl border px-3 text-xs font-semibold tracking-widest uppercase transition disabled:cursor-not-allowed disabled:opacity-40",
        active ? "border-primary bg-primary text-primary-foreground" : "border-primary text-primary hover:bg-primary/15",
        className,
      )}
    >
      {active ? "Choisi" : "Choisir"}
    </button>
  );
}

function ViewButton({ server, tabIndex }: { server: Srv; tabIndex?: number }) {
  return (
    <Link href={"/server/" + server.id} tabIndex={tabIndex} aria-label={"Voir " + server.name}
      className="border-border text-foreground-muted hover:text-foreground-intense inline-flex min-h-10 shrink-0 items-center rounded-xl border px-3 text-xs font-semibold hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-offset-2">
      Voir
    </Link>
  );
}

const Players = ({ s, big }: { s: Srv; big?: boolean }) => (
  <span className="w-20 shrink-0 text-right">
    <b className={cx("text-foreground-intense block leading-none font-semibold tabular-nums", big ? "text-2xl" : "text-base")}>{count(s)}</b>
    <span className="text-foreground-subtle text-[0.6rem] tracking-wider uppercase">Joueurs</span>
  </span>
);

/** The servers worth a look (official, promoted), ONE at a time: banner, then name, state and Select. Auto advance every 7 s, paused on hover. */
function Slider({ slides }: { slides: Srv[] }) {
  const [index, setIndex] = useState(0);
  const hovered = useRef(false);
  const n = slides.length;
  useEffect(() => {
    if (n < 2) return;
    const timer = window.setInterval(() => {
      if (!hovered.current) setIndex((i) => (i + 1) % n);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [n]);
  if (n === 0) return null;
  const at = Math.min(index, n - 1);
  const go = (i: number) => setIndex((i + n) % n);
  const arrow = "absolute top-[5.5rem] grid size-9 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/75";
  return (
    <section aria-roledescription="carousel" aria-label="Serveurs à la une" onMouseEnter={() => (hovered.current = true)} onMouseLeave={() => (hovered.current = false)}>
      <div className="border-border bg-background-muted relative overflow-hidden rounded-2xl border">
        <div className="flex transition-transform duration-500 ease-out" style={{ transform: `translateX(-${at * 100}%)` }}>
          {slides.map((s, i) => (
            <article key={s.id} aria-hidden={i !== at} className="w-full shrink-0">
              <div
                className="h-44 bg-cover bg-center"
                style={{
                  backgroundImage: s.banner ? `url(${s.banner})` : undefined,
                  backgroundColor: s.patreon ? `${PATREON}40` : "color-mix(in oklab, var(--primary) 18%, var(--background-muted))",
                }}
              >
                <div aria-hidden className="size-full bg-gradient-to-t from-black/45 via-transparent to-black/10" />
              </div>
              <div className="flex items-center gap-4 px-5 py-3.5">
                <ServerAvatar server={s} className="size-12" />
                <span className="min-w-0 flex-1">
                  <b className="flex flex-wrap items-center gap-2 text-lg font-semibold" style={s.patreon ? { color: PATREON } : undefined}>
                    <Flag code={s.country} /><span className="truncate"><ServerName name={s.name} colors={s.nameColors} /></span>
                    <Badges s={s} />
                  </b>
                  <span className="text-foreground-muted block truncate text-sm">{[versionOf(s), s.summary].filter(Boolean).join(" · ")}</span>
                </span>
                <Players s={s} big />
                <ServerFeatures collisions={s.collisions} traffic={s.traffic} className="gap-4" />
                <ViewButton server={s} tabIndex={i === at ? 0 : -1} />
                <SelectButton s={s} />
              </div>
            </article>
          ))}
        </div>
        {n > 1 && (
          <>
            <button type="button" onClick={() => go(at - 1)} aria-label="Précédent" className={cx(arrow, "left-3")}>
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <button type="button" onClick={() => go(at + 1)} aria-label="Suivant" className={cx(arrow, "right-3")}>
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </>
        )}
      </div>
      {n > 1 && (
        <div className="mt-2.5 flex justify-center gap-2">
          {slides.map((s, i) => (
            <button key={s.id} type="button" onClick={() => go(i)} aria-label={s.name} aria-current={i === at} className={cx("h-1.5 rounded-full transition-all", i === at ? "bg-primary w-8" : "bg-foreground-subtle/40 hover:bg-foreground-subtle w-4")} />
          ))}
        </div>
      )}
    </section>
  );
}

function Row({ s, popular }: { s: Srv; popular: boolean }) {
  const { selectedId, launcher } = useLauncher();
  const sub = [versionOf(s), s.map, s.summary].filter(Boolean).join(" · ");
  const progress = launcher?.serverContent?.serverId === s.id ? launcher.serverContent : null;
  let contentLabel = s.contentRevision ? s.cachedRevision === s.contentRevision ? "Fichiers en cache" : s.hasCache ? "Mise à jour dispo" : "Téléchargement requis" : null;
  if (progress?.stage === "checking") contentLabel = "Vérification des fichiers";
  if (progress?.stage === "downloading" || progress?.stage === "verifying") {
    const percent = Math.floor(progress.receivedBytes / progress.totalBytes * 100);
    contentLabel = `${progress.stage === "downloading" ? "Téléchargement" : "Vérification"} ${percent}%`;
  }
  if (progress?.stage === "failed") contentLabel = "Échec de la vérification";
  if (progress?.stage === "ready" && progress.revision === s.contentRevision) contentLabel = "Fichiers prêts";
  return (
    <li
      className={cx("rounded-xl border px-3 py-2.5", s.online ? "" : "opacity-60", s.id === selectedId ? "border-primary/70 bg-primary/8" : "border-border bg-background-muted")}
      style={s.patreon && s.id !== selectedId ? { borderColor: `${PATREON}b3` } : undefined}
    >
      <div className="flex items-center gap-3">
        <ServerAvatar server={s} className="size-11" />
        <span className="min-w-0 flex-1">
          <b className="flex items-center gap-2 text-[0.95rem] font-semibold" style={s.patreon ? { color: PATREON } : undefined}>
            <Flag code={s.country} /><span className="truncate"><ServerName name={s.name} colors={s.nameColors} /></span>
            <Badges s={s} />
            {popular && <Chip size="xs" tone="neutral">Populaire</Chip>}
            {(s.regularity ?? 0) >= 70 && <Chip size="xs" tone="neutral">Régulier {s.regularity}%</Chip>}
            <span className={cx("text-xs font-normal", s.online ? "text-success" : "text-error")}>{s.online ? "En ligne" : "Hors ligne"}</span>
          </b>
          <span className="text-foreground-subtle block truncate text-xs">{sub}</span>
          {s.online && contentLabel && <span className="text-foreground-muted block text-xs">{contentLabel}</span>}
        </span>
        <Players s={s} />
        <ServerFeatures collisions={s.collisions} traffic={s.traffic} className="gap-4" />
        <ViewButton server={s} />
        <SelectButton s={s} />
      </div>
    </li>
  );
}

export function ServersView() {
  const { browser, reloadBrowser } = useLauncher();
  const [reloading, setReloading] = useState(false);
  const reload = async () => { setReloading(true); try { await reloadBrowser(); } finally { setReloading(false); } };
  const [filter, setFilter] = useState<Filter>("ALL");
  const [sort, setSort] = useState<Sort>("DEFAULT");
  const [search, setSearch] = useState("");

  const base = useMemo(
    () => [...browser].sort((a, b) => RANK[a.category] - RANK[b.category] || Number(b.promoted) - Number(a.promoted) || (a.category === "OFFICIAL" ? 0 : a.name.localeCompare(b.name))),
    [browser],
  );
  const slides = useMemo(() => base.filter((s) => s.category === "OFFICIAL" || s.promoted), [base]);
  const topPopular = useMemo(() => new Set([...browser].filter((s) => (s.popularity ?? 0) > 0).sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)).slice(0, 3).map((s) => s.id)), [browser]);
  const rows = useMemo(() => {
    const ranked =
      sort === "POPULAR" ? [...base].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0) || (b.playerCount ?? 0) - (a.playerCount ?? 0))
      : sort === "REGULAR" ? [...base].sort((a, b) => (b.regularity ?? 0) - (a.regularity ?? 0) || (b.popularity ?? 0) - (a.popularity ?? 0))
      : base;
    const text = search.trim().toLowerCase();
    return ranked.filter((s) => (filter === "ALL" || s.category === filter || s.game === filter) && (!text || [s.name, s.map, s.game, s.summary].some((f) => String(f ?? "").toLowerCase().includes(text))));
  }, [base, filter, sort, search]);

  const chip = (active: boolean) =>
    cx("h-9 rounded-xl border px-4 text-sm font-semibold transition", active ? "border-primary bg-primary/15 text-primary" : "border-border text-foreground-muted hover:text-foreground-intense hover:bg-white/6");

  return (
    <section className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-7 pt-6 pb-4">
        <Slider slides={slides} />

        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" className="flex flex-wrap gap-1.5">
            {FILTERS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={filter === key} className={chip(filter === key)} onClick={() => setFilter(key)}>{label}</button>
            ))}
          </div>
          <span aria-hidden className="bg-border mx-1 h-6 w-px" />
          <div role="tablist" aria-label="Trier" className="flex flex-wrap gap-1.5">
            {SORTS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={sort === key} className={chip(sort === key)} onClick={() => setSort(key)}>{label}</button>
            ))}
          </div>
          <button type="button" disabled={reloading} onClick={() => void reload()} className={cx(chip(false), "ml-auto flex items-center gap-2 disabled:opacity-60")}>
            <RefreshCw className={cx("size-4", reloading && "animate-spin")} aria-hidden />Actualiser
          </button>
          <label className="border-border bg-background-muted focus-within:border-primary flex flex h-9 w-64 items-center gap-2 rounded-xl border px-3">
            <Search className="text-foreground-subtle size-4" aria-hidden />
            <input type="search" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Chercher un serveur, une carte…" className="placeholder:text-foreground-subtle w-full bg-transparent text-sm outline-none select-text" />
          </label>
        </div>

        <ul className="grid content-start gap-2">
          {rows.length ? rows.map((s) => <Row key={s.id} s={s} popular={topPopular.has(s.id)} />) : <li className="border-border text-foreground-muted rounded-xl border p-5 text-center text-sm">{browser.length === 0 ? <>Aucun serveur pour l’instant. <Link href="/settings" className="text-primary font-semibold hover:underline">Ajoutes-en un dans Réglages</Link>.</> : "Aucun serveur trouvé."}</li>}
        </ul>
      </div>

      <SelectedBar />
    </section>
  );
}
