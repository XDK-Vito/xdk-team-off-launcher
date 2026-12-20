import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isLoopback } from './config.mjs';

// Réglages du joueur (settings.json dans le dossier de l'application) : la liste des serveurs ajoutés à la main.
// Les valeurs sont validées à la lecture ET à l'écriture : un fichier modifié à la main ne peut pas injecter autre chose.

export const MAX_EXTRA_SERVERS = 20;

/** Serveurs proposés d'office : ajoutés une fois à la liste du joueur, qui peut les retirer (ils ne reviennent pas ensuite). */
// Édition XDK TEAM OFF : seul le serveur de la communauté est proposé (les démos HeavyMP sont retirées).
export const DEFAULT_SERVERS = [
  { address: 'https://ets2.winfordfa.fr', name: 'XDK TEAM OFF' },
];

/** Ancien nom du serveur de démonstration, renommé pour le distinguer de la démo ATS. */
const RENAMED = new Map([['Demo HeavyMP', 'ETS2 Demo HeavyMP'], ['Demo ATS HeavyMP', 'ATS Demo HeavyMP']]);

/** Réglages lus sur le disque → liste du joueur, avec les serveurs d'office tant qu'il n'a pas encore enregistré sa liste. */
export function withDefaultServers(value) {
  if (value?.defaultsAdded === true) {
    const clean = cleanSettings(value);
    // defaultsVersion 2 : la démo ATS est proposée une fois aux joueurs qui ont déjà enregistré leur liste.
    const added = value.defaultsVersion >= 2 ? [] : DEFAULT_SERVERS.slice(1).filter(server => !clean.extraServers.some(item => item.address === server.address));
    return { extraServers: [...clean.extraServers, ...added].map(server => (DEFAULT_SERVERS.some(item => item.address === server.address) && RENAMED.has(server.name) ? { ...server, name: RENAMED.get(server.name) } : server)) };
  }
  const own = cleanSettings(value).extraServers;
  const missing = DEFAULT_SERVERS.filter(server => !own.some(item => item.address === server.address));
  return cleanSettings({ extraServers: [...missing, ...own] });
}

/** Adresse d'un serveur de jeu ajouté à la main : https://hote[:port] (HTTP seulement en local). Le launcher lit son /health et son /players. */
export function normalizeServerAddress(value) {
  let text = String(value ?? '').trim();
  if (!text) throw new Error('Entre l’adresse d’un serveur.');
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try { url = new URL(text); } catch { throw new Error('Adresse de serveur invalide.'); }
  const local = isLoopback(url.hostname);
  if (url.username || url.password) throw new Error('L’adresse du serveur ne doit pas contenir d’identifiants.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('L’adresse du serveur doit utiliser HTTPS (HTTP seulement en local).');
  return url.origin;
}

export function cleanSettings(value) {
  const data = value && typeof value === 'object' ? value : {};
  const seen = new Set();
  const extraServers = [];
  for (const item of Array.isArray(data.extraServers) ? data.extraServers : []) {
    try {
      const address = normalizeServerAddress(item?.address);
      if (seen.has(address) || extraServers.length >= MAX_EXTRA_SERVERS) continue;
      seen.add(address);
      extraServers.push({ address, name: typeof item?.name === 'string' ? item.name.trim().slice(0, 40) : '' });
    } catch { /* entrée invalide : ignorée */ }
  }
  return { extraServers };
}

export async function loadSettings(directory) {
  try { return withDefaultServers(JSON.parse(await readFile(join(directory, 'settings.json'), 'utf8'))); }
  catch { return withDefaultServers({}); }
}

export async function saveSettings(directory, settings) {
  const clean = cleanSettings(settings);
  await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...clean, defaultsAdded: true, defaultsVersion: 2 }, null, 2), { mode: 0o600 });
  return clean;
}
