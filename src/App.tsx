import { useCallback, useEffect, useState } from "react";
import { Backdrop } from "@/components/features/launcher/backdrop";
import { getJSON, mocked, type Me } from "@/components/features/launcher/lib";
import { LoginView } from "@/components/features/launcher/login-view";
import { ServerDetailsView } from "@/components/features/launcher/server-details-view";
import { ServersView } from "@/components/features/launcher/servers-view";
import { SettingsView } from "@/components/features/launcher/settings-view";
import { SuiviView } from "@/components/features/launcher/suivi-view";
import { MissionsView } from "@/components/features/launcher/missions-view";
import { EntrepriseView } from "@/components/features/launcher/entreprise-view";
import { LauncherShell } from "@/components/features/launcher/shell";
import { navigate, useRoute } from "@/router";

// 1. Sign in with Steam (the launcher does it itself, no account service)  2. choose the server you want to play on (list, settings).
export function App() {
  const { path } = useRoute();
  const serverId = /^\/server\/([a-z0-9_-]{1,32})$/.exec(path)?.[1];
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    getJSON<Me>("/data/me").then((me) => setSignedIn(me.user.signedIn)).catch(() => setSignedIn(false));
  }, []);

  useEffect(() => {
    refresh();
    // Signing out (menu) or a sign-in from another window changes the account: the main process tells us through its state.
    const off = window.launcher?.onState((state) => setSignedIn(Boolean(state.account?.signedIn)));
    const link = window.launcher?.onNavigate?.((route) => navigate(route));
    return () => { off?.(); link?.(); };
  }, [refresh]);

  // The main process asks for a screen sometimes (link heavymp://server-connect/<id>).
  if (signedIn === null) return <div className="bg-background fixed inset-0" />;
  if (!signedIn && !mocked()) return <LoginView onSignedIn={() => setSignedIn(true)} />;

  return (
    <LauncherShell>
      <Backdrop />
      <div className="relative z-10 h-full">
        {path === "/settings" ? (
          <SettingsView />
        ) : path === "/suivi" ? (
          <SuiviView />
        ) : path === "/missions" ? (
          <MissionsView />
        ) : path === "/entreprise" ? (
          <EntrepriseView />
        ) : serverId ? (
          <ServerDetailsView key={serverId} id={serverId} />
        ) : (
          <div className="bg-background/70 h-full backdrop-blur-sm">
            <ServersView />
          </div>
        )}
      </div>
    </LauncherShell>
  );
}
