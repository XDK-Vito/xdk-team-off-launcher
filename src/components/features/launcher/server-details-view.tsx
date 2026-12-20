import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ExternalLink, Globe, MapPin, MessageCircle, Users } from "lucide-react";
import { Link } from "@/router";
import { cx } from "@/components/ui/common/cx";
import { count, PlayControls, ServerAvatar, ServerFeatures, StatusDot, versionOf } from "./parts";
import { ServerName } from "./server-name";
import { SelectButton } from "./servers-view";
import { useLauncher } from "./provider";
import { formatServerPage } from "./server-page-markup";
import type { ServerPage, Srv } from "./lib";

function OptionalMods({ details, server }: { details?: ServerPage; server: Srv }) {
  const { call } = useLauncher();
  const result = details?.optionalMods;
  const online = details?.online ?? server.online;
  const enabled = result ? result.status === "ready" || result.status === "unavailable" : Boolean(server.allowOptionalMods);
  return (
    <section aria-labelledby="server-optional-title" className="border-border bg-background-muted rounded-xl border p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="server-optional-title" className="text-foreground-intense text-lg font-semibold">Mods optionnels</h2>
        <span className={cx("rounded-md px-2 py-1 text-xs font-semibold", online && enabled ? "bg-success/12 text-success" : "bg-white/8 text-foreground-muted")}>
          {online ? (enabled ? "Oui" : "Non") : "Indisponible hors ligne"}
        </span>
      </div>
      {online && enabled && (
        <>
          <p className="text-foreground-muted mt-2 text-sm">Priorité la plus haute en premier. Les mods autorisés se chargent à ces places s’ils sont actifs dans ta carrière et marqués <code>mp_mod_optional</code>.</p>
          {!result ? (
            <p role="status" className="text-foreground-subtle mt-4 text-sm">Vérification de la liste des mods autorisés…</p>
          ) : result.status === "unavailable" ? (
            <p role="status" className="text-foreground-subtle mt-4 text-sm">La liste des mods autorisés est indisponible.</p>
          ) : result.status === "ready" && (result.mods.length ? (
            <ul className="border-border mt-4 divide-y divide-white/8 border-t">
              {result.mods.map((mod) => (
                <li key={mod.source + ":" + mod.match} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="min-w-0">
                    <span className="text-foreground-intense block text-sm font-medium break-words">{mod.name}</span>
                    <span className="text-foreground-subtle block text-xs break-all">{mod.source === "workshop" ? "Steam Workshop · " + mod.match : mod.match}</span>
                  </span>
                  {mod.downloadUrl && (
                    <button type="button" aria-label={(mod.source === "workshop" ? "S’abonner sur Steam à " : "Obtenir ") + mod.name}
                      onClick={() => void call("openExternal", mod.downloadUrl)}
                      className="text-primary inline-flex items-center gap-1.5 text-xs font-semibold hover:underline">
                      {mod.source === "workshop" ? "S’abonner sur Steam" : "Obtenir le mod"} <ExternalLink className="size-3" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="text-foreground-muted mt-4 text-sm">Le serveur n’a aucun mod optionnel autorisé.</p>)}
        </>
      )}
    </section>
  );
}

export function ServerDetailsView({ id }: { id: string }) {
  const { bridge, browser, selectedId, call } = useLauncher();
  const server = browser.find((row) => row.id === id);
  const [details, setDetails] = useState<ServerPage>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!bridge || !server) return;
    let current = true;
    void bridge.serverPage(id).then(
      (value) => { if (current) { setDetails(value); setFailed(!value.page); } },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [bridge, id, Boolean(server), server?.online, server?.contentRevision, attempt]);

  const content = details?.page;
  const formatted = useMemo(() => content ? formatServerPage(content) : null, [content]);
  const banner = formatted?.banner || server?.banner;
  const online = details?.online ?? server?.online;
  const social = [
    { name: "Site web", url: content?.websiteUrl, icon: Globe },
    { name: "Discord", url: content?.discordUrl, icon: MessageCircle },
    { name: "WhatsApp", url: content?.whatsappUrl, icon: MessageCircle },
  ];

  return (
    <div className="bg-background/70 flex h-full min-h-0 flex-col backdrop-blur-sm">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-6xl px-7 py-5">
          <Link href="/" className="text-foreground-muted hover:text-foreground-intense mb-4 inline-flex items-center gap-2 text-sm font-medium">
            <ArrowLeft className="size-4" aria-hidden /> Tous les serveurs
          </Link>
          {!server ? (
            <p role="status" className="text-foreground-muted text-sm">{browser.length ? "Ce serveur n’est plus dans ta liste." : "Vérification de ta liste de serveurs…"}</p>
          ) : (
            <>
              <header className="border-border bg-background-muted relative isolate overflow-hidden rounded-2xl border">
                {banner && (
                  <div aria-hidden className="absolute inset-0 -z-10">
                    <img key={banner} src={banner} alt="" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.hidden = true; }} className="size-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#090e1a] via-[#090e1a]/70 to-[#090e1a]/25" />
                  </div>
                )}
                <div className={cx("flex flex-wrap items-end gap-5 px-6 pb-6", banner ? "min-h-52 pt-16" : "pt-6")}>
                  <ServerAvatar server={server} className="size-20" />
                  <div className="min-w-0 flex-1">
                    <div className={cx("mb-1 flex items-center gap-2 text-sm font-medium", online ? "text-success" : "text-foreground-muted")}>
                      <StatusDot tone={online ? "ok" : "idle"} /> {online ? "En ligne" : "Hors ligne"}
                    </div>
                    <h1 className="text-foreground-intense text-4xl leading-tight font-bold break-words"><ServerName name={server.name} colors={server.nameColors} /></h1>
                    {formatted?.headline && formatted.headline !== server.name && <p className="text-foreground-muted mt-1 text-base">{formatted.headline}</p>}
                    <div className="text-foreground-muted mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span>{versionOf(server)}</span>
                      {server.map && <span className="inline-flex items-center gap-1.5"><MapPin className="size-4" aria-hidden />{server.map}</span>}
                      {online && <span className="inline-flex items-center gap-1.5"><Users className="size-4" aria-hidden />{count(server)} joueurs</span>}
                    </div>
                  </div>
                  {selectedId === id ? <PlayControls className="!w-48" /> : <SelectButton s={server} />}
                </div>
              </header>
              <div className="border-border bg-background-muted mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border px-5 py-3.5">
                <ServerFeatures collisions={online ? (details ? details.collisions : server.collisions) : null}
                  traffic={online ? (details ? details.traffic : server.traffic) : null} className="flex-wrap gap-x-8 gap-y-3" />
                <div className="flex flex-wrap gap-2">
                  {social.map(({ name, url, icon: Icon }) => url && (
                    <button key={name} type="button" onClick={() => void call("openExternal", url)}
                      className="border-border hover:text-foreground-intense flex items-center gap-2 rounded-lg border bg-white/5 px-3 py-2 text-sm hover:bg-white/10">
                      <Icon className="size-4" aria-hidden /> {name} <ExternalLink className="text-foreground-subtle size-3" aria-hidden />
                    </button>
                  ))}
                </div>
              </div>
              {failed && (
                <div className="text-foreground-muted mt-4 flex items-center gap-3 text-sm" role="status">
                  Certaines infos du serveur n’ont pas pu être chargées.
                  <button type="button" className="text-primary font-medium hover:underline" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>Réessayer</button>
                </div>
              )}
              <div className={cx("mt-4 grid items-start gap-4", (formatted?.description || formatted?.srcDoc) && "md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]")}>
                {(formatted?.description || formatted?.srcDoc) && (
                  <section className="border-border bg-background-muted min-w-0 rounded-xl border p-5">
                    <h2 className="text-foreground-intense text-lg font-semibold">À propos de ce serveur</h2>
                    {formatted.description && <p className="text-foreground-muted mt-2 text-sm leading-relaxed break-words whitespace-pre-line">{formatted.description}</p>}
                    {formatted.srcDoc && <iframe title="Description du serveur" sandbox="allow-popups allow-popups-to-escape-sandbox"
                      referrerPolicy="no-referrer" srcDoc={formatted.srcDoc} className="border-border mt-4 h-[25rem] w-full rounded-lg border" />}
                  </section>
                )}
                <OptionalMods details={details} server={server} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
