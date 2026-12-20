import { execFile } from 'node:child_process';

// Ports locaux déjà pris (EADDRINUSE) : le plus souvent, le launcher HeavyMP officiel est resté ouvert
// (parfois seulement près de l'horloge) et son client multijoueur garde les ports 34061 à 34063.
// On le nomme pour que le joueur sache quoi fermer.

const run = (file, args) => new Promise(resolve => {
  execFile(file, args, { windowsHide: true, timeout: 5000 }, (failure, stdout) => resolve(failure ? '' : String(stdout)));
});

/** Noms des programmes connus qui gardent les ports du client multijoueur, d'après `tasklist`. */
export function busyLaunchers(tasklistCsv) {
  const names = new Set(String(tasklistCsv).split(/\r?\n/).map(line => /^"([^"]+)"/.exec(line)?.[1]?.toLowerCase()).filter(Boolean));
  return [['heavymp.exe', 'le launcher HeavyMP']].filter(([image]) => names.has(image)).map(([, label]) => label);
}

/** Message d'erreur en français pour des ports déjà pris. */
export async function portsInUseMessage({ list = () => run('tasklist', ['/FO', 'CSV', '/NH']) } = {}) {
  const found = busyLaunchers(await list().catch(() => ''));
  if (found.length) {
    return `${found[0][0].toUpperCase()}${found[0].slice(1)} est encore ouvert : il garde la connexion multijoueur. Ferme-le (regarde aussi les icônes près de l’horloge), puis relance depuis XDK TEAM OFF.`;
  }
  return 'Un autre client multijoueur utilise déjà les ports locaux. Ferme l’ancien client ou la démo, puis réessaie.';
}
