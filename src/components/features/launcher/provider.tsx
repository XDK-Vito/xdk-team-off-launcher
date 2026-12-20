import { currentRoute, navigate } from "@/router";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { UPDATE_REQUIRED_EVENT, banMessage, getBridge, getJSON, gameVersion, t, type Bridge, type LauncherState, type Me, type News, type Result, type Srv, type UpdateRequired } from "./lib";

// State of the whole launcher interface, shared by Home / Servers / Settings (the provider lives in the layout, so it survives navigation).
// It mixes three sources: the Electron application (bridge: game, network, updates), the launcher API (me, servers, players)
// and the choice of the player (selected server, remembered in the browser). The interface never handles an address or a port,
// only server identifiers: the website converts them for the application.

const VALID_ID = /^[a-z0-9_-]{1,32}$/;
const STORAGE_KEY = "launcher.server";
const remembered = () => {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    return VALID_ID.test(id ?? "") ? id : null;
  } catch {
    return null;
  }
};
const remember = (id: string) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* storage unavailable: the default server will be loaded next time */
  }
};

type PublicServer = { id: string; name: string; online: boolean; playerCount: number | null; maxPlayers: number | null; outdated?: boolean };
type Players = { count?: number; maxPlayers?: number; players?: { name: string }[] };
export type ToastItem = { id: number; message: string; kind: "info" | "ok" | "error" };

/** What the Play button shows: label, the reason when disabled, and what clicking that reason does. */
export type PlayModel = { disabled: boolean; label: string; hint?: string; busy?: boolean; goto?: "settings"; retry?: boolean; danger?: boolean; beta?: boolean; prepare?: "check" | "download" };

type Ctx = {
  bridge: Bridge | null;
  launcher: LauncherState | null;
  me: Me | null;
  servers: PublicServer[];
  browser: Srv[];
  reloadBrowser: () => Promise<Srv[]>;
  news: News[];
  players: Players | null;
  selectedId: string | null;
  selected: Srv | null;
  selecting: boolean;
  serversFailed: boolean;
  connected: boolean;
  handshaking: boolean;
  model: PlayModel;
  /** A newer launcher is required: from the application (state.updateRequired) or from an API answer 426. The interface blocks and installs it. */
  updateRequired: UpdateRequired | null;
  toasts: ToastItem[];
  toast(message: string, kind?: ToastItem["kind"]): void;
  call(name: keyof Bridge, ...args: unknown[]): Promise<NonNullable<Result>>;
  chooseServer(id: string): void;
  retry(): void;
  play(): Promise<void>;
};

const LauncherContext = createContext<Ctx | null>(null);
export const useLauncher = () => {
  const ctx = useContext(LauncherContext);
  if (!ctx) throw new Error("useLauncher outside LauncherProvider");
  return ctx;
};

export function LauncherProvider({ children }: { children: ReactNode }) {
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const [launcher, setLauncher] = useState<LauncherState | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [servers, setServers] = useState<PublicServer[]>([]);
  const [browser, setBrowser] = useState<Srv[]>([]);
  const [news, setNews] = useState<News[]>([]);
  const [players, setPlayers] = useState<Players | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectFailed, setSelectFailed] = useState(false);
  const [serversFailed, setServersFailed] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [forced, setForced] = useState<UpdateRequired | null>(null);
  const updateRequired = launcher?.updateRequired ?? forced;

  // Latest values for the asynchronous flows (connect, play), which must not read a stale render.
  const ref = useRef({ bridge, launcher, selectedId, selecting, browser, model: null as PlayModel | null, me });
  ref.current.bridge = bridge;
  ref.current.launcher = launcher;
  ref.current.selectedId = selectedId;
  ref.current.selecting = selecting;
  ref.current.browser = browser;
  ref.current.me = me;
  const ticket = useRef(0);
  const pending = useRef<Promise<boolean>>(Promise.resolve(false));
  const toastId = useRef(0);

  const toast = useCallback((message: string, kind: ToastItem["kind"] = "info") => {
    if (!message) return;
    const id = ++toastId.current;
    setToasts((list) => [...list, { id, message, kind }]);
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), kind === "error" ? 8000 : 4500);
  }, []);

  /** Calls the application. Always answers { ok, … }, shows the error unless quiet and keeps the state up to date with the reply. */
  const run = useCallback(
    async (name: keyof Bridge, args: unknown[], quiet: boolean): Promise<NonNullable<Result>> => {
      const notify = (message: string) => !quiet && toast(message, "error");
      const current = ref.current.bridge;
      if (!current) {
        notify(t("bridgeMissing"));
        return { ok: false };
      }
      try {
        const result = (await (current[name] as (...a: unknown[]) => Promise<Result>)(...args)) ?? { ok: true };
        if (result.state) setLauncher(result.state);
        if (result.ok === false && result.error) notify(result.error);
        return result;
      } catch (error) {
        // Electron prefixes errors: "Error invoking remote method 'launcher:x': Error: message"
        notify(String((error as Error).message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
        return { ok: false };
      }
    },
    [toast],
  );
  const call = useCallback((name: keyof Bridge, ...args: unknown[]) => run(name, args, false), [run]);

  const loadPlayers = useCallback(async (id = ref.current.selectedId) => {
    if (!id) return;
    try {
      const data = await getJSON<Players>(`/data/servers/${encodeURIComponent(id)}/players`);
      if (ref.current.selectedId === id) setPlayers(data);
    } catch {
      if (ref.current.selectedId === id) setPlayers(null);
    }
  }, []);

  /** Asks the application to connect to server `id`; true when done. The last choice wins. */
  const connectTo = useCallback(
    (id: string, quiet = false, interactive = true) => {
      const mine = ++ticket.current;
      ref.current.selectedId = id;
      ref.current.selecting = true;
      setSelectedId(id);
      setSelecting(true);
      setSelectFailed(false);
      setPlayers(null);
      void loadPlayers(id);
      pending.current = (async () => {
        const result = await run("selectServer", [id, interactive], quiet);
        if (mine === ticket.current) {
          ref.current.selecting = false;
          setSelecting(false);
          setSelectFailed(result.ok === false);
        }
        return result.ok !== false;
      })();
      return pending.current;
    },
    [loadPlayers, run],
  );

  const isConnectedTo = (id: string | null) => {
    const l = ref.current.launcher;
    return Boolean(id && l?.network?.connected === true && l.config?.serverId === id);
  };
  /** Waits (at most `ms`) for the server to have authenticated the player. */
  const untilConnected = (ms: number) =>
    new Promise<boolean>((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (isConnectedTo(ref.current.selectedId)) return resolve(true);
        if (Date.now() - started > ms) return resolve(false);
        setTimeout(tick, 200);
      };
      tick();
    });

  /** Play uses this: true only when the player is connected AND authenticated on the chosen server (otherwise ETS2 would start solo). */
  const ensureConnected = useCallback(async () => {
    if (ref.current.selecting) await pending.current;
    else {
      const l = ref.current.launcher;
      if (!l?.config?.ready || l.config.serverId !== ref.current.selectedId) {
        if (ref.current.selectedId && !(await connectTo(ref.current.selectedId))) return false;
      }
    }
    return untilConnected(20000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectTo]);

  const loadServers = useCallback(async () => {
    try {
      const data = await getJSON<{ servers?: PublicServer[] }>("/data/servers");
      const list = (Array.isArray(data.servers) ? data.servers : []).filter((s) => VALID_ID.test(s.id));
      setServers(list);
      setServersFailed(false);
      // The remembered server no longer exists: back to the default one, else the first.
      const fallbackId = ref.current.me?.config.defaultServerId;
      if (ref.current.bridge && list.length > 0 && !ref.current.selecting && ref.current.selectedId && !list.some((s) => s.id === ref.current.selectedId)) {
        const next = list.find((s) => s.id === fallbackId) ?? list[0];
        remember(next.id);
        void connectTo(next.id);
      }
    } catch {
      setServersFailed(true);
    }
    void loadPlayers();
  }, [connectTo, loadPlayers]);

  const loadBrowser = useCallback(async () => {
    try {
      const data = await getJSON<{ servers?: Srv[] }>("/data/server-browser");
      const listed = (Array.isArray(data.servers) ? data.servers : []).filter((s) => VALID_ID.test(s.id));
      // Servers added by hand (Settings): read straight from their /health and /players, shown after the directory.
      const direct = await (ref.current.bridge?.directServers?.() ?? Promise.resolve([])).catch(() => [] as Srv[]);
      const list = [...listed, ...direct.filter((s) => VALID_ID.test(s.id) && !listed.some((known) => known.id === s.id))];
      setBrowser(list);
      ref.current.browser = list;
      return list;
    } catch {
      return ref.current.browser; // the home stays usable; retried on the next pass
    }
  }, []);

  const loadNews = useCallback(async () => {
    try {
      const data = await getJSON<{ news?: News[] }>("/data/news");
      setNews(Array.isArray(data.news) ? data.news : []);
    } catch {
      /* the column stays as it is */
    }
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await getJSON<Me>("/data/me"));
    } catch {
      /* offline: keep what is shown (an expired session redirects to the sign-in page) */
    }
  }, []);

  const chooseServer = useCallback(
    (id: string) => {
      if (ref.current.launcher?.busy || id === ref.current.selectedId && !selectFailed) return;
      remember(id);
      void connectTo(id);
      const name = ref.current.browser.find((s) => s.id === id)?.name ?? id;
      toast(t("selectedToast", name), "ok");
    },
    [connectTo, selectFailed, toast],
  );

  // ── Derived: the Play button ───────────────────────────────────────────────────────────────────────────────
  const selected = useMemo(() => browser.find((s) => s.id === selectedId) ?? null, [browser, selectedId]);
  const connected = Boolean(selectedId && launcher?.network?.connected === true && launcher.config?.serverId === selectedId);
  const handshaking = Boolean(launcher?.config?.ready && launcher.config.serverId === selectedId && !launcher.network?.connected && !launcher.network?.error);
  const content = launcher?.serverContent?.serverId === selectedId ? launcher.serverContent : null;
  const lastContentCheck = useRef("");
  useEffect(() => {
    if (!selected?.online) { lastContentCheck.current = ""; return; }
    if (!bridge?.prepareServer || !launcher?.game || launcher.busy || launcher.running || selecting || launcher.config?.serverId !== selected.id) return;
    const autoDownload = launcher.autoServerUpdates === true;
    const key = JSON.stringify([selected.id, selected.contentRevision, launcher.game.root, autoDownload, Boolean(selected.hasCache)]);
    if (lastContentCheck.current === key) return;
    lastContentCheck.current = key;
    void run("prepareServer", [selected.id, autoDownload], !autoDownload).then(() => loadBrowser());
  }, [bridge, launcher, selected, selecting, run, loadBrowser]);

  const model = useMemo<PlayModel>(() => {
    const state = launcher;
    if (!state) return { disabled: true, label: t("loading") };
    // Blocks coming from the website (synced every minute): required update, ban, Steam not linked.
    if (updateRequired) return { disabled: true, label: t("play"), hint: t("blockUpdateHint") };
    if (state.account?.ban) return { disabled: true, label: t("play"), hint: banMessage(state.account.ban), danger: true };
    if (state.account && state.account.steamLinked === false) return { disabled: true, label: t("play"), hint: t("steamRequired") };
    // Private beta: the game is reserved to selected, invited or subscribed accounts; the link leads to /beta.
    if (state.account && state.account.betaAccess === false) return { disabled: true, label: t("play"), hint: t("betaRequired"), beta: true };
    if (state.busy) {
      const stage = content?.stage;
      if (stage === "checking") return { disabled: true, label: "Vérification…", busy: true };
      if (content?.stage === "downloading" || content?.stage === "verifying") {
        const percent = Math.floor(content.receivedBytes / content.totalBytes * 100);
        return { disabled: true, label: `${stage === "downloading" ? "Téléchargement" : "Vérification"} ${percent}%`, busy: true };
      }
      return { disabled: true, label: t("launching"), hint: state.phase, busy: true };
    }
    if (state.running) return { disabled: true, label: t("gameRunning"), hint: state.error || t("gameRunningHint"), danger: Boolean(state.error) };
    if (!state.game) return { disabled: true, label: t("play"), hint: t("noGameHint"), goto: "settings" };
    // Each server announces its own game version: that one (reported by the application) is compared; the site's value is a fallback.
    // Barrier: the chosen server runs a game version that is no longer supported; nobody connects to it.
    if (selected?.outdated) return { disabled: true, label: t("play"), hint: t("outdatedHint", gameVersion(selected.gameVersion) || "?", selected.minimumVersion || "?"), danger: true };
    // Every version of the game is allowed (ETS2 and ATS alike); there is no required version. To join a server, the game must be at the version
    // that server announces: 1.62.1.0 with a 1.62.1.0 server, but not 1.61 nor 1.63. A server that announces none has no constraint.
    const mine = gameVersion(state.game.version);
    const theirs = gameVersion(selected?.gameVersion);
    if (selected && selected.game !== "ATS" && mine && theirs && mine !== theirs) return { disabled: true, label: t("play"), hint: t("versionMismatch", mine, theirs), danger: true };
    if (selected?.online === false) return { disabled: true, label: t("play"), hint: t("offlineHint"), retry: true };
    if (bridge?.prepareServer && !selected && state.config?.serverId === selectedId) return { disabled: true, label: "Vérification…", busy: true };
    if (bridge?.prepareServer && selected?.online && state.config?.serverId === selected.id && !selecting) {
      if (content?.stage === "required") return { disabled: false, label: "Télécharger", prepare: "download", hint: state.error, danger: Boolean(state.error) };
      if (content?.stage === "failed") return { disabled: false, label: "Vérifier", prepare: "check", hint: state.error, danger: Boolean(state.error) };
      if (!content || content.revision !== (selected.contentRevision ?? null) || !["ready", "empty"].includes(content.stage)) {
        return { disabled: true, label: "Vérification…", busy: true };
      }
    }
    // Play only exists once the player is AUTHENTICATED on the server: a click too early used to start ETS2 solo.
    if (connected) return { disabled: false, label: t("play"), hint: state.error, danger: Boolean(state.error) };
    if (selecting || state.config?.connecting) return { disabled: true, label: t("connecting"), hint: t("connectingHint"), busy: true };
    if (selectFailed) return { disabled: true, label: t("play"), hint: t("connectFailed"), retry: true, danger: true };
    const server = servers.find((s) => s.id === selectedId);
    if (server && !server.online) return { disabled: true, label: t("play"), hint: t("offlineHint"), retry: true };
    if (state.network?.error) return { disabled: true, label: t("play"), hint: state.network.error, retry: true, danger: true };
    return { disabled: true, label: t("connecting"), hint: t("authHint"), busy: true };
  }, [launcher, updateRequired, selected, me, connected, selecting, selectFailed, servers, selectedId, content, bridge]);
  ref.current.model = model;

  const play = useCallback(async () => {
    if (ref.current.model?.disabled) return;
    const prepare = ref.current.model?.prepare;
    if (prepare && ref.current.selectedId) {
      await run("prepareServer", [ref.current.selectedId, prepare === "download"], true);
      await loadBrowser();
      return;
    }
    if (!(await ensureConnected())) {
      toast(t("connectFailed"), "error");
      return;
    }
    const result = await run("launch", [], true);
    if (result.ok && result.state?.sessionReady) toast(t("launched"), "ok");
  }, [ensureConnected, loadBrowser, run, toast]);

  const retry = useCallback(() => {
    if (ref.current.selectedId) void connectTo(ref.current.selectedId);
  }, [connectTo]);

  // ── Required update: forced from the web side ───────────────────────────────────────────────────────────────
  // As soon as a newer launcher is required (state.updateRequired, or an API answer 426), the interface blocks and drives the update by itself,
  // whatever the player does: check → download (portable build) → install and restart, as soon as ETS2 is closed. Retried every 30 s.
  useEffect(() => {
    const listen = (event: Event) => setForced((event as CustomEvent<UpdateRequired>).detail ?? {});
    window.addEventListener(UPDATE_REQUIRED_EVENT, listen);
    return () => window.removeEventListener(UPDATE_REQUIRED_EVENT, listen);
  }, []);

  const updateStatus = launcher?.update?.status;
  const gameRunning = Boolean(launcher?.running);
  useEffect(() => {
    if (!updateRequired || !bridge) return;
    const step = () => {
      const update = ref.current.launcher?.update;
      if (!update) return; // development build: nothing to install
      const command =
        update.status === "available" ? "download"
        : update.status === "ready" ? (ref.current.launcher?.running ? null : "install")
        : ["idle", "uptodate", "error"].includes(update.status) ? "check"
        : null; // checking, downloading, restarting: in progress
      if (command) void run("update", [command], true);
    };
    step();
    const timer = window.setInterval(step, 30000);
    return () => window.clearInterval(timer);
  }, [updateRequired, bridge, updateStatus, gameRunning, run]);

  // ── Start ──────────────────────────────────────────────────────────────────────────────────────────────────
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let off: (() => void) | undefined;
    const timers: number[] = [];

    (async () => {
      const b = await getBridge();
      ref.current.bridge = b;
      setBridge(b);
      let lastError = "";
      const receive = (state: LauncherState) => {
        // Errors of the application (game, network…) show once as a notification; the whole state feeds every area.
        if (state.error && state.error !== lastError) toast(state.error, "error");
        lastError = state.error || "";
        setLauncher(state);
      };
      if (b) {
        off = b.onState(receive);
        b.state().then(receive).catch(() => toast(t("stateFail"), "error"));
      }

      let account: Me | null = null;
      try {
        account = await getJSON<Me>("/data/me");
        setMe(account);
        ref.current.me = account;
      } catch {
        return; // session problem: redirected to the sign-in page
      }

      // Immediate load: connect to the chosen / default server without waiting for the list.
      const fallbackId = VALID_ID.test(account.config.defaultServerId) ? account.config.defaultServerId : null;
      const initial = remembered() ?? fallbackId;
      if (initial) {
        ref.current.selectedId = initial;
        setSelectedId(initial);
        if (b) {
          // A remembered server fails silently (we fall back to the default one); the default server shows its error.
          const quiet = Boolean(fallbackId && initial !== fallbackId);
          void connectTo(initial, true, false).then((ok) => {
            if (!ok && fallbackId && ref.current.selectedId !== fallbackId) {
              remember(fallbackId);
              void connectTo(fallbackId);
            }
          });
        }
      }
      void loadServers();
      void loadBrowser();
      void loadNews();
      timers.push(window.setInterval(loadNews, 120000), window.setInterval(loadServers, 20000), window.setInterval(() => loadPlayers(), 10000), window.setInterval(loadBrowser, 20000), window.setInterval(refreshMe, 30000));
      window.addEventListener("focus", refreshMe);

      // Link heavymp://server-connect/<id>: the application opens the launcher with ?connect=<id>. Choose that server, say so, then START the
      // game like the Play button does (same checks: banned, beta, ETS2 already running, version…). A server missing from the list
      // (private and not allowed, unknown) gives a neutral message.
      const id = currentRoute().query.get("connect");
      if (VALID_ID.test(id ?? "")) {
        navigate("/", { replace: true }); // the link is used once
        const list = await loadBrowser();
        const server = list.find((s) => s.id === id);
        if (!server) return toast(t("sbConnectUnknown"), "error");
        if (!server.online) return toast(t("sbConnectOffline", server.name), "error");
        if (server.outdated) return toast(t("outdatedHint", server.gameVersion || "?", server.minimumVersion || "?"), "error");
        if (Number.isInteger(server.playerCount) && Number.isInteger(server.maxPlayers) && (server.playerCount as number) >= (server.maxPlayers as number)) return toast(t("sbConnectFull", server.name), "error");
        remember(server.id);
        toast(t("sbConnecting", server.name), "ok");
        const ok = await connectTo(server.id);
        if (ok && (await untilConnected(20000))) {
          toast(t("sbConnected", server.name), "ok");
          // Play applies every block (it ignores the click when disabled): give it time to update.
          setTimeout(() => void play(), 400);
        } else if (ok) toast(t("sbConnectSlow", server.name), "error");
      }
    })();

    return () => {
      off?.();
      timers.forEach(clearInterval);
      window.removeEventListener("focus", refreshMe);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value: Ctx = {
    bridge, launcher, me, servers, browser, reloadBrowser: loadBrowser, news, players, selectedId, selected, selecting, serversFailed, connected, handshaking,
    model, updateRequired, toasts, toast, call, chooseServer, retry, play,
  };
  return <LauncherContext.Provider value={value}>{children}</LauncherContext.Provider>;
}
