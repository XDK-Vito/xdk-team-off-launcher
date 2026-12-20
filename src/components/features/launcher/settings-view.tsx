import { useEffect, useRef, useState, type ReactNode } from "react";
import { FolderOpen, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { Chip } from "@/components/ui/common/chip";
import { useLauncher } from "./provider";
import { Avatar, LogoutButton, updateText } from "./shell";
import { gameVersion, t, type CachedServerFile, type Settings, type Srv } from "./lib";
import { fileSize } from "./parts";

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

const ghost = "hm-btn hm-btn-quiet !min-h-10 !rounded-xl !px-4 !text-sm disabled:cursor-not-allowed disabled:opacity-45";

/** Settings: the ETS2 installation, the launcher updates, the account. (Support is not here: the game's own settings cover it.) */
export function SettingsView() {
  const { launcher, me, call } = useLauncher();
  const busy = Boolean(launcher?.busy);

  const installs = Object.values(launcher?.installs ?? {});

  return (
    <section className="h-full overflow-y-auto px-10 py-8">
      <div className="mx-auto grid max-w-3xl gap-5">
        <header>
          <p className="hm-eyebrow">Réglages</p>
          <h1 className="hm-title text-3xl">Ton installation</h1>
        </header>

        {(installs.length ? installs : [null]).map((install) => {
          const badge = !launcher ? { tone: "neutral", text: "…" } : !install?.detected ? { tone: "warning", text: t("badgeNotFound") } : { tone: "success", text: t("badgeDetected") };
          return (
            <Card key={install?.id ?? "game"} title={install?.name ?? "Euro Truck Simulator 2"} aside={<Chip tone={badge.tone}>{badge.text}</Chip>}>
              <p className="text-foreground-muted mt-1 text-sm">{install?.detected ? t("setVersion", gameVersion(install.version) || t("versionUnknown")) : t("noInstall")}</p>
              <p className="bg-background text-foreground-subtle mt-3 truncate rounded-xl px-4 py-2.5 font-mono text-xs select-text">{install?.root || t("noFolder")}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className={ghost} disabled={busy} onClick={() => call("detect")}>
                  <RefreshCw className="size-4" aria-hidden /> Rechercher
                </button>
                <button type="button" className={ghost} disabled={busy} onClick={() => call("chooseGame", install?.id)}>
                  <FolderOpen className="size-4" aria-hidden /> Choisir le dossier
                </button>
              </div>
            </Card>
          );
        })}

        <Card title="Launcher">
          <p className="text-foreground-muted mt-1 text-sm">{t("updVersion", launcher?.launcher?.version ?? "—")}</p>
          {launcher?.launcher?.autoUpdateSupported ? (
            <>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={launcher.autoLauncherUpdates === true} disabled={busy} onChange={(event) => void call("autoUpdate", "autoLauncherUpdates", event.currentTarget.checked)} />
                Mettre à jour le launcher tout seul
              </label>
              <p role="status" className="text-foreground-muted mt-2 text-sm">{updateText(launcher.update)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {launcher.update?.status === "available" ? (
                  <button type="button" className={ghost} onClick={() => void call("update", "download")}>Télécharger la mise à jour</button>
                ) : launcher.update?.status === "ready" ? (
                  <button type="button" className={ghost} disabled={busy || launcher.running} onClick={() => void call("update", "install")}>Installer et redémarrer</button>
                ) : (
                  <button type="button" className={ghost} disabled={["checking", "downloading", "restarting"].includes(launcher.update?.status ?? "")} onClick={() => void call("update", "check")}>Chercher des mises à jour</button>
                )}
              </div>
            </>
          ) : launcher && (
            <p className="text-foreground-muted mt-2 text-sm">Utilise l’installateur Windows pour avoir les mises à jour auto du launcher.</p>
          )}
          {launcher?.launcher?.releasesUrl && <button type="button" className={`${ghost} mt-3`} onClick={() => void call("openExternal", launcher.launcher!.releasesUrl!)}>Versions sur GitHub</button>}
        </Card>

        <ServersCard />
        <ServerStorageCard />

        <Card title="Compte">
          <div className="mt-3 flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <Avatar name={me?.user.name ?? ""} src={me?.user.avatar} size="lg" />
              <div className="min-w-0">
                <p className="hm-eyebrow !text-[0.62rem]">Pseudo en jeu</p>
                <p className="text-foreground-intense truncate text-xl font-semibold">{me?.user.gameName ?? "…"}</p>
                <p className="text-foreground-muted text-sm">{me?.user.signedIn ? "Connecté avec Steam" : "Non connecté."}</p>
              </div>
            </div>
            <div className="w-36 shrink-0">
              <LogoutButton className="border-border-strong border" />
            </div>
          </div>
          <p className="text-foreground-subtle mt-4 text-xs">Ton pseudo en jeu vient de ton profil Steam. Rien à taper.</p>
        </Card>

        <Card title="À propos">
          <p className="text-foreground-intense mt-1 text-sm font-semibold">XDK TEAM OFF{launcher?.launcher?.version ? ` · version ${launcher.launcher.version}` : ""}</p>
          <p className="text-foreground-muted mt-1 text-sm">Créé avec HeavyMP - https://heavymp.com</p>
        </Card>
      </div>
    </section>
  );
}

/** The servers of the list: added by address, read straight from their /health and /players. */
function ServersCard() {
  const { toast, bridge } = useLauncher();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");

  useEffect(() => {
    bridge?.getSettings().then(setSettings).catch(() => {});
  }, [bridge]);

  const save = async (extraServers: Settings["extraServers"], done: string) => {
    try {
      setSettings(await bridge!.saveSettings({ extraServers }));
      toast(done, "ok");
    } catch (error) {
      toast(String((error as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), "error");
    }
  };

  const input = "border-border bg-background focus:border-primary h-10 w-full rounded-xl border px-3 text-sm outline-none select-text";
  return (
    <Card title="Serveurs">
      <p className="text-foreground-muted mt-1 text-sm">Ajoute chaque serveur avec son adresse et son port. Utilise HTTPS pour un serveur en ligne, ou une adresse comme http://127.0.0.1:30007 pour un serveur sur ce PC.</p>
      <ul className="mt-4 grid gap-2">
        {settings?.extraServers.map((item) => (
          <li key={item.address} className="border-border bg-background flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm">
            <span className="min-w-0 truncate">{item.name ? `${item.name} · ` : ""}<span className="text-foreground-subtle font-mono text-xs">{item.address}</span></span>
            <button type="button" aria-label="Retirer" className="text-foreground-subtle hover:text-error" onClick={() => save(settings.extraServers.filter((entry) => entry.address !== item.address), "Serveur retiré.")}>
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
        {settings && settings.extraServers.length === 0 && <li className="text-foreground-subtle text-sm">Aucun serveur pour l’instant.</li>}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <input className={`${input} sm:flex-1`} value={address} onChange={(event) => setAddress(event.target.value)} placeholder="https://mon-serveur.exemple.com" aria-label="Adresse du serveur" spellCheck={false} />
        <input className={`${input} sm:w-44`} value={name} onChange={(event) => setName(event.target.value)} placeholder="Nom (facultatif)" aria-label="Nom du serveur" maxLength={40} />
        <button type="button" className={ghost} disabled={!settings || !address.trim()} onClick={async () => { await save([...(settings?.extraServers ?? []), { address, name }], "Serveur ajouté."); setAddress(""); setName(""); }}>
          <Plus className="size-4" aria-hidden /> Ajouter
        </button>
      </div>
    </Card>
  );
}

function ServerStorageCard() {
  const { browser, bridge, call, launcher, reloadBrowser } = useLauncher();
  const [path, setPath] = useState("");
  const [active, setActive] = useState<Srv | null>(null);
  const locked = Boolean(launcher?.running || launcher?.busy);
  useEffect(() => {
    let mounted = true;
    bridge?.cacheLocation().then((value) => { if (mounted) setPath(value); }).catch(() => {});
    return () => { mounted = false; };
  }, [bridge]);
  const move = async () => {
    const result = await call("chooseCacheLocation");
    if (result.ok && bridge) {
      setPath(await bridge.cacheLocation().catch(() => path));
      void reloadBrowser();
    }
  };
  const uninstall = async (serverId: string) => {
    if ((await call("removeCachedFile", serverId)).ok) void reloadBrowser();
  };
  return (
    <Card title="Fichiers des serveurs">
      <p className="text-foreground-muted mt-1 text-sm">Tous les fichiers téléchargés des serveurs vont ici.</p>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={launcher?.autoServerUpdates === true} disabled={locked || !launcher} onChange={(event) => void call("autoUpdate", "autoServerUpdates", event.currentTarget.checked)} />
        Mettre à jour tout seul les fichiers du serveur choisi
      </label>
      <p className="bg-background text-foreground-subtle mt-3 break-all rounded-xl px-4 py-2.5 font-mono text-xs select-text">{path || "Recherche du dossier du cache…"}</p>
      <button type="button" className={`${ghost} mt-3`} disabled={locked} onClick={() => void move()}>
        <FolderOpen className="size-4" aria-hidden /> Choisir le dossier du cache
      </button>
      {launcher?.running && <p className="mt-2 text-xs text-foreground-muted">Ferme ETS2 pour déplacer ou désinstaller les fichiers.</p>}
      {launcher?.busy && launcher.phase?.startsWith("Déplacement du cache") && <p role="status" className="mt-2 text-sm">{launcher.phase}</p>}
      <ul className="mt-4 grid gap-2">
        {browser.map((server) => (
          <li key={server.id} className="border-border bg-background flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2">
            <div className="min-w-32 flex-1">
              <span className="text-foreground-intense block truncate text-sm font-semibold">{server.name}</span>
              <span className="text-foreground-muted font-mono text-xs">{server.id}</span>
            </div>
            <button type="button" className={ghost} onClick={() => void call("openCache", server.id)}>Ouvrir le dossier</button>
            <button type="button" className={ghost} onClick={() => setActive(server)}>Voir les fichiers</button>
            <button type="button" className={`${ghost} !text-error`} disabled={locked || !server.cachedFileCount} onClick={() => void uninstall(server.id)}>
              <Trash2 className="size-4" aria-hidden /> Désinstaller
            </button>
          </li>
        ))}
      </ul>
      {active && <CacheDialog server={active} onClose={() => setActive(null)} />}
    </Card>
  );
}

function CacheDialog({ server, onClose }: { server: Srv; onClose: () => void }) {
  const { bridge, call, reloadBrowser, launcher } = useLauncher();
  const dialog = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState<CachedServerFile[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    let mounted = true;
    bridge?.cachedFiles(server.id).then((value) => { if (mounted) setFiles(value); }).catch(() => { if (mounted) setError("Impossible de lire le cache du serveur."); });
    return () => { mounted = false; };
  }, [bridge, server.id]);
  const remove = async (file: CachedServerFile) => {
    setPending(true);
    try {
      const result = await call("removeCachedFile", server.id, file.sha256);
      if (result.ok && bridge) {
        setFiles(await bridge.cachedFiles(server.id));
        void reloadBrowser();
      }
    } catch { setError("Impossible d’actualiser le cache du serveur."); }
    finally { setPending(false); }
  };
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="cache-heading" className="border-border bg-background text-foreground m-auto w-[min(42rem,calc(100vw-2rem))] rounded-2xl border p-5 shadow-2xl backdrop:bg-black/60">
      <div className="flex items-center justify-between gap-3">
        <h2 id="cache-heading" className="text-foreground-intense text-lg font-semibold">Fichiers en cache · {server.name}</h2>
        <button type="button" aria-label="Fermer les fichiers en cache" className="hm-btn hm-btn-quiet !min-h-9 !px-2" onClick={() => dialog.current?.close()}><X className="size-4" aria-hidden /></button>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" className="hm-btn hm-btn-quiet !min-h-9 !px-3" onClick={() => void call("openCache", server.id)}><FolderOpen className="size-4" aria-hidden /> Ouvrir le dossier du cache</button>
      </div>
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      {!error && !files && <p className="mt-3 text-sm text-foreground-muted">Vérification des fichiers…</p>}
      {files?.length === 0 && <p className="mt-3 text-sm text-foreground-muted">Aucun fichier en cache pour ce serveur.</p>}
      {!!files?.length && (
        <ul className="mt-3 grid max-h-[55vh] gap-2 overflow-y-auto">
          {files.map((file) => (
            <li key={file.name} className="border-border bg-background-muted flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate" title={file.name}>{file.name}</span>
                <span className="text-foreground-muted text-xs">{file.cached ? fileSize(file.size) : "Absent du cache"}</span>
              </span>
              {file.cached && <>
                <button type="button" className="hm-btn hm-btn-quiet !min-h-9 !px-2" onClick={() => void call("openCache", server.id, file.sha256)}>Voir dans l’Explorateur</button>
                <button type="button" className="hm-btn hm-btn-quiet !min-h-9 !px-2 !text-error" aria-label={`Retirer ${file.name} du cache`} title={launcher?.running ? "Ferme ETS2 pour retirer des fichiers" : "Retirer le fichier"} disabled={pending || launcher?.running || launcher?.busy} onClick={() => void remove(file)}><Trash2 className="size-4" aria-hidden /></button>
              </>}
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
