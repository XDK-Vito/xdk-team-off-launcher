// Configuration du launcher open-source : liens heavymp://, règles de confiance de l'interface et nettoyage des messages.
// Aucune API ni service : l'interface est embarquée et ne parle qu'au processus principal.

import { fileURLToPath } from 'node:url';

// Édition XDK TEAM OFF : schéma à part, pour ne pas prendre les liens du launcher HeavyMP officiel s'il est aussi installé.
export const PROTOCOL = 'xdkteam';

const isLoopback = host => host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
export { isLoopback };

/**
 * Lien heavymp:// → écran du launcher (chemin du routeur) ou null. Seul lien accepté :
 *   heavymp://server-connect/<id>   → /?connect=<id>   (identifiant de serveur : a-z, 0-9, _ et -)
 */
export function parseDeepLink(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== `${PROTOCOL}:` || url.username || url.password || url.port || url.hostname !== 'server-connect') return null;
  let id;
  try { id = decodeURIComponent(url.pathname.slice(1)); } catch { return null; }
  return /^[a-z0-9_-]{1,32}$/.test(id) ? `/?connect=${id}` : null;
}

/** Une page de l'application peut-elle appeler les actions du launcher (IPC) ? Seulement l'interface embarquée (ou le serveur Vite en développement). */
export function createTrust({ rendererFileUrl, devUrl }) {
  const parse = value => { try { return new URL(value); } catch { return null; } };
  // Le fichier désigné, et non le texte de l'adresse : Node écrit « ~ » %7E et « [ » %5B alors que Chromium les laisse tels quels.
  // La version portable s'exécute dans %TEMP%, souvent un nom court Windows (C:UsersJEANDU~1…).
  const filePath = url => {
    if (url?.protocol !== 'file:') return null;
    try { const path = fileURLToPath(url); return process.platform === 'win32' ? path.toLowerCase() : path; } catch { return null; }
  };
  const base = filePath(parse(rendererFileUrl));
  const dev = devUrl ? parse(devUrl) : null;
  const trustedFrame = value => {
    const url = parse(value);
    if (!url) return false;
    if (dev && url.origin === dev.origin) return true;
    return base !== null && filePath(url) === base;
  };
  return { trustedFrame, allowNavigation: trustedFrame, isExternal: value => { const url = parse(value); return url?.protocol === 'https:' || url?.protocol === 'http:'; } };
}

// Retire toute adresse de serveur d'un message avant de l'envoyer à la page : nom d'hôte connu, URL http(s)/ws(s),
// adresse IPv4 suivie d'un port (ex. « connect ECONNREFUSED 1.2.3.4:443 »). Les numéros de version ne sont pas touchés.
export function scrubAddress(text, host) {
  if (typeof text !== 'string' || !text) return '';
  let out = text.replace(/\b(?:wss?|https?):\/\/\S+/gi, 'le serveur');
  if (host) {
    const needle = host.toLowerCase(); let from = 0, result = '';
    for (;;) {
      const index = out.toLowerCase().indexOf(needle, from);
      if (index === -1) break;
      result += out.slice(from, index) + 'le serveur'; from = index + needle.length;
    }
    out = result + out.slice(from);
  }
  return out.replace(/\b\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}\b/g, 'le serveur').replace(/le serveur:\d{1,5}/g, 'le serveur');
}
