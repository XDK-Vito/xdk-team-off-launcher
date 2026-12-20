import { ServerName } from "./server-name";
import { Flag } from "./flag";
import { Link } from "@/router";
import { Car, Loader2, Play, Server as ServerIcon, Shield, Signal, Users } from "lucide-react";
import { useState } from "react";
import { cx } from "@/components/ui/common/cx";
import { useLauncher } from "./provider";
import { useBase } from "./shell";
import { gameVersion, t, type ServerContentProgress, type Srv } from "./lib";

/** Pieces shared by Home and Servers. */

export function ServerFeatures({ collisions, traffic, className }: Pick<Srv, "collisions" | "traffic"> & { className?: string }) {
  return (
    <dl className={cx("flex shrink-0 items-center", className)}>
      {([
        { label: "Collisions joueurs", value: collisions, Icon: Shield },
        { label: "Trafic IA", value: traffic, Icon: Car },
      ]).map(({ label, value, Icon }) => (
        <div key={label} className="flex items-center gap-2">
          <Icon className="text-foreground-subtle size-4 shrink-0" aria-hidden />
          <div>
            <dt className="text-foreground-subtle text-xs whitespace-nowrap">{label}</dt>
            <dd className={cx("text-sm font-medium", value === true ? "text-success" : "text-foreground-intense")}>
              {value == null ? "Indisponible" : value ? "Oui" : "Non"}
            </dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

export function ServerAvatar({ server, className = "size-12" }: { server?: Pick<Srv, "avatar" | "patreon"> | null; className?: string }) {
  const [failed, setFailed] = useState("");
  const avatar = server?.avatar;
  const accent = server?.patreon ? "ring-2 ring-[#DE8F34]/70" : "";
  return avatar && avatar !== failed ? (
    <img src={avatar} alt="" loading="lazy" onError={() => setFailed(avatar)} className={cx("bg-background-strong shrink-0 rounded-xl object-contain", accent, className)} />
  ) : (
    <span className={cx("bg-background-strong text-foreground-subtle grid shrink-0 place-items-center rounded-xl", accent, className)}>
      <ServerIcon className="size-1/2" aria-hidden />
    </span>
  );
}

export function StatusDot({ tone }: { tone: "ok" | "bad" | "idle" | "busy" }) {
  return (
    <i
      aria-hidden
      className={cx(
        "inline-block size-2.5 shrink-0 rounded-full",
        tone === "ok" && "bg-success shadow-[0_0_10px_var(--success)]",
        tone === "bad" && "bg-error",
        tone === "idle" && "bg-foreground-subtle",
        tone === "busy" && "bg-warning animate-pulse",
      )}
    />
  );
}

export function fileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} Mo`;
  return `${(bytes / 1024 ** 3).toFixed(2)} Go`;
}

function FileProgress({ content }: { content: ServerContentProgress }) {
  if (content.stage === "empty") return <span>Aucun fichier serveur à télécharger</span>;
  if (content.stage === "failed") return null;
  if (content.stage === "checking") return <span>Vérification des fichiers du serveur dans ton cache</span>;
  if (content.stage === "required") return (
    <span>{content.totalBytes > 0 ? `${fileSize(content.totalBytes)} à télécharger` : "Mets à jour pour remettre les fichiers"} · {content.completedFiles} sur {content.totalFiles} fichiers prêts</span>
  );
  if (content.stage === "ready") return (
    <span>{content.totalFiles} {content.totalFiles === 1 ? "fichier serveur prêt" : "fichiers serveur prêts"}{content.totalBytes === 0 ? " depuis le cache" : ` · ${fileSize(content.totalBytes)} mis à jour`}</span>
  );
  return (
    <div className="w-full space-y-1 text-left">
      <progress className="block h-2 w-full accent-primary" aria-label="Progression du téléchargement" value={content.receivedBytes} max={content.totalBytes} />
      <div className="flex justify-between gap-2 text-xs tabular-nums">
        <span>{fileSize(content.receivedBytes)} / {fileSize(content.totalBytes)}</span>
        <span>{content.completedFiles} / {content.totalFiles} prêts</span>
      </div>
      {content.activity?.length ? (
        <ul aria-label="Activité récente des fichiers" className="space-y-0.5 text-xs">
          {content.activity.map((line, index) => <li className="truncate" key={index} title={line}>{line}</li>)}
        </ul>
      ) : <div className="truncate text-xs" title={content.file}>{content.file}</div>}
    </div>
  );
}

/** The Play button and launch status for the selected server. */
export function PlayControls({ className }: { className?: string }) {
  const { model, play, retry, me, launcher, selectedId } = useLauncher();
  const base = useBase();
  const content = launcher?.serverContent;
  const showContent = content && content.serverId === selectedId;
  const preparing = showContent && ["checking", "downloading", "verifying"].includes(content.stage);
  const hintTone = model.danger ? "text-error" : model.goto || model.retry ? "text-primary" : "text-foreground-muted";
  const hint = model.hint && !preparing ? (
    model.goto ? (
      <Link href={`${base}/${model.goto}`} className={cx("hover:underline", hintTone)}>{model.hint}</Link>
    ) : model.retry ? (
      <button type="button" onClick={retry} className={cx("text-right hover:underline", hintTone)}>{model.hint}</button>
    ) : (
      <span className={hintTone}>{model.hint}</span>
    )
  ) : null;
  return (
    <div className={cx("flex w-64 shrink-0 flex-col items-end gap-2", className)}>
      <div aria-live="polite" className="flex w-full flex-col items-end gap-1 text-right text-sm leading-tight empty:hidden">
        {hint}
        {model.beta && me && (
          <a href={me.config.betaUrl} target="_blank" rel="noopener" className="text-primary font-semibold hover:underline">
            Rejoindre la bêta
          </a>
        )}
      </div>
      <button
        type="button"
        disabled={model.disabled}
        onClick={() => void play()}
        className="hm-btn !min-h-16 w-full !rounded-2xl !text-xl !font-semibold tracking-wide uppercase shadow-[0_0_30px_-8px_var(--primary)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0 disabled:hover:brightness-100"
      >
        {model.busy ? <Loader2 className="size-6 animate-spin" aria-hidden /> : <Play className="size-6 fill-current" aria-hidden />}
        {model.label}
      </button>
      {showContent && content.stage !== "failed" && <div className="w-full text-right text-sm text-foreground-muted"><FileProgress content={content} /></div>}
    </div>
  );
}

export const versionOf = (s: Pick<Srv, "game" | "gameVersion">) => [s.game, gameVersion(s.gameVersion)].filter(Boolean).join(" ");
export const count = (s: Pick<Srv, "playerCount" | "maxPlayers">) => `${s.playerCount ?? "—"}/${s.maxPlayers ?? "—"}`;

/**
 * Bottom bar of Home and Servers: the selected server (name, state, players, ping) and Play.
 */
export function SelectedBar() {
  const { selected, selectedId, me, launcher, players, serversFailed, connected, handshaking, selecting } = useLauncher();
  const name = selected?.name ?? (selectedId && selectedId === me?.config.defaultServerId ? me.config.defaultServerName : serversFailed ? t("serversDown") : t("loading"));
  const busy = selecting || Boolean(launcher?.config?.connecting) || handshaking;
  const online = connected || (!busy && Boolean(selected?.online));
  const label = connected ? (launcher?.sessionReady ? "Jeu connecté" : "Launcher connecté") : busy ? t("connecting") : selected ? (selected.online ? t("online") : t("offline")) : serversFailed ? t("unavailable") : t("connecting");
  const net = launcher?.network;
  const total = players?.count ?? selected?.playerCount;
  const max = players?.maxPlayers ?? selected?.maxPlayers;
  return (
    <div className="border-border bg-background relative z-10 flex shrink-0 flex-wrap items-end justify-between gap-4 border-t px-7 py-4">
      {connected && net?.announcement && (
        <div role="status" className="border-border bg-background-muted w-full rounded-xl border px-4 py-2 text-sm">
          <strong className="mr-2 text-foreground-intense">Annonce du serveur</strong>
          <span className="text-foreground-muted break-words">{net.announcement}</span>
        </div>
      )}
      <div className="border-border-strong bg-background-muted flex h-[4.5rem] w-[26rem] max-w-full items-center gap-4 rounded-xl border px-4">
        <ServerAvatar server={selected} className="size-11" />
        <span className="min-w-0 flex-1">
          <span className="hm-eyebrow block !text-[0.6rem]">Serveur choisi</span>
          <b className="text-foreground-intense block truncate text-base font-semibold"><Flag code={selected?.country} className="mr-2" /><ServerName name={name} colors={selected?.nameColors} /></b>
        </span>
        <span className="flex flex-col items-end gap-1 text-xs">
          <span className={cx("font-semibold tracking-widest uppercase", online ? "text-success" : busy ? "text-warning" : "text-error")}>{label}</span>
          <span className="text-foreground-muted inline-flex items-center gap-1.5 tabular-nums">
            <Users className="size-3.5" aria-hidden /> {total ?? "—"} / {max ?? "—"}
          </span>
        </span>
        {connected && Number.isFinite(net?.pingMs) && (
          <span className="border-border text-foreground-muted inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[0.7rem]" title="Latence vers le réseau multijoueur">
            <Signal className="size-3" aria-hidden /> {Math.round(net!.pingMs as number)} ms
          </span>
        )}
      </div>
      <PlayControls />
    </div>
  );
}
