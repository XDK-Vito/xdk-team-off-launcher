import { execFile } from 'node:child_process';
import { dirname } from 'node:path';

// Ports locaux déjà pris (EADDRINUSE) : le plus souvent, le launcher HeavyMP officiel est resté ouvert
// (parfois seulement près de l'horloge) et son client multijoueur garde les ports 34061 à 34063.
// Notre programme s'appelle aussi HeavyMP.exe (le plugin du jeu l'exige) : on compare donc les dossiers.

const run = (file, args) => new Promise(resolve => {
  execFile(file, args, { windowsHide: true, timeout: 8000 }, (failure, stdout) => resolve(failure ? '' : String(stdout)));
});

const listHeavyMp = () => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  "Get-CimInstance Win32_Process -Filter \"Name='HeavyMP.exe'\" | ForEach-Object { $_.ExecutablePath }"]);

/** Dossiers des autres launchers HeavyMP ouverts (chemins d'exe, un par ligne), sans le nôtre. */
export function otherLaunchers(paths, ownExecutable) {
  const own = String(ownExecutable).toLowerCase();
  const folders = String(paths).split(/\r?\n/).map(line => line.trim()).filter(line => /\\HeavyMP\.exe$/i.test(line) && line.toLowerCase() !== own).map(line => dirname(line));
  return [...new Set(folders)];
}

/** Message d'erreur en français pour des ports déjà pris. */
export async function portsInUseMessage({ list = listHeavyMp, ownExecutable = process.execPath } = {}) {
  const others = otherLaunchers(await list().catch(() => ''), ownExecutable);
  if (others.length) {
    return `Le launcher HeavyMP officiel est encore ouvert (${others[0]}) : il garde la connexion multijoueur. Ferme-le (regarde aussi les icônes près de l’horloge), puis relance depuis XDK TEAM OFF.`;
  }
  return 'Un autre client multijoueur utilise déjà les ports locaux. Ferme l’ancien client ou la démo, puis réessaie.';
}
