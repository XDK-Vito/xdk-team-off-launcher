import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

// Connexion Steam (OpenID 2.0) du launcher, sans aucun service intermédiaire : le navigateur par défaut va sur Steam, puis Steam renvoie vers
// une adresse LOCALE (http://127.0.0.1:<port>/callback) ouverte seulement le temps de la connexion. Le launcher fait ensuite confirmer la
// réponse auprès de Steam (check_authentication) : le SteamID64 obtenu est prouvé. Le nom et l'avatar viennent du profil Steam public.

export const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const IDENTIFIER_SELECT = `${OPENID_NS}/identifier_select`;
const CLAIMED = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;

/** SteamID64 d'une réponse OpenID (lecture seule, NON vérifiée : voir verifySteamAssertion). */
export const steamIdOf = params => CLAIMED.exec(params?.['openid.claimed_id'] ?? '')?.[1] ?? null;

/** Adresse de connexion Steam à ouvrir dans le navigateur. */
export function buildLoginUrl(returnTo, realm) {
  const url = new URL(STEAM_OPENID);
  url.search = new URLSearchParams({
    'openid.ns': OPENID_NS, 'openid.mode': 'checkid_setup', 'openid.return_to': returnTo, 'openid.realm': realm,
    'openid.identity': IDENTIFIER_SELECT, 'openid.claimed_id': IDENTIFIER_SELECT,
  }).toString();
  return url.href;
}

const PAGE = message => `<!doctype html><meta charset="utf-8"><title>XDK TEAM OFF</title><style>body{font:16px system-ui;background:#090a0f;color:#e4e8f1;display:grid;place-items:center;height:100vh;margin:0}main{text-align:center;max-width:26rem;padding:2rem}</style><main><h1>${message}</h1><p>Tu peux fermer cet onglet et revenir au launcher XDK TEAM OFF.</p></main>`;

/**
 * Lance une connexion : ouvre Steam dans le navigateur et attend la réponse sur l'adresse locale.
 * @param {{ openExternal: (url: string) => unknown, timeoutMs?: number }} options
 * @returns {{ promise: Promise<{ params: Record<string,string>, steamId: string }>, cancel: () => void }}
 */
export function startSteamLogin({ openExternal, timeoutMs = 180000 }) {
  const state = randomBytes(16).toString('hex');
  let server, timer, finish, fail;
  const promise = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  const close = () => { clearTimeout(timer); server?.closeAllConnections?.(); server?.close(); };
  const cancel = () => { fail(Object.assign(new Error('Connexion annulée.'), { code: 'cancelled' })); close(); };

  server = createServer((request, response) => {
    // Un seul chemin, uniquement depuis la boucle locale : tout le reste est refusé.
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const peer = request.socket.remoteAddress ?? '';
    if (url.pathname !== '/callback' || request.method !== 'GET' || !(peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1')) {
      response.writeHead(404).end();
      return;
    }
    const params = Object.fromEntries(url.searchParams);
    const port = server.address().port;
    const valid = params['openid.mode'] === 'id_res' && params.state === state && steamIdOf(params)
      && params['openid.return_to'] === `http://127.0.0.1:${port}/callback?state=${state}`;
    response.writeHead(valid ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(PAGE(valid ? 'Connecté avec Steam' : 'Échec de la connexion'));
    if (valid) { finish({ params, steamId: steamIdOf(params) }); close(); }
    else if (params['openid.mode'] === 'cancel') { fail(Object.assign(new Error('Connexion annulée.'), { code: 'cancelled' })); close(); }
  });
  server.on('error', error => { fail(error); close(); });
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    const returnTo = `http://127.0.0.1:${port}/callback?state=${state}`;
    timer = setTimeout(() => { fail(Object.assign(new Error('La connexion Steam a pris trop de temps.'), { code: 'timeout' })); close(); }, timeoutMs);
    try { openExternal(buildLoginUrl(returnTo, `http://127.0.0.1:${port}`)); } catch (error) { fail(error); close(); }
  });
  return { promise, cancel };
}

/**
 * Fait confirmer la réponse OpenID par Steam (check_authentication) : le SteamID64 renvoyé est alors prouvé.
 * Une réponse n'est confirmée qu'une seule fois (anti-rejeu).
 * @returns {Promise<{ ok: true, steamId: string } | { ok: false, reason: string }>}
 */
export async function verifySteamAssertion(fields, { fetch: fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const params = {};
  for (const [key, value] of Object.entries(fields ?? {})) if (key.startsWith('openid.') && typeof value === 'string' && value.length <= 2048) params[key] = value;
  if (params['openid.ns'] !== OPENID_NS || params['openid.mode'] !== 'id_res') return { ok: false, reason: 'not_an_assertion' };
  if (params['openid.op_endpoint'] !== STEAM_OPENID) return { ok: false, reason: 'wrong_provider' };
  const claimed = CLAIMED.exec(params['openid.claimed_id'] ?? '');
  if (!claimed || params['openid.identity'] !== params['openid.claimed_id']) return { ok: false, reason: 'bad_identity' };
  try {
    const response = await fetchImpl(STEAM_OPENID, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...params, 'openid.mode': 'check_authentication' }).toString(), signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (response.status === 200 && /(^|\n)is_valid:true(\n|$)/.test(text)) return { ok: true, steamId: claimed[1] };
    return { ok: false, reason: 'steam_refused' };
  } catch {
    return { ok: false, reason: 'steam_unreachable' };
  }
}

/** Nom (nettoyé aux règles du jeu : 1 à 24 lettres, chiffres, espaces, _ . -) et avatar du profil Steam public, sans clé d'API. */
export async function fetchSteamProfile(steamId, { fetch: fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  let xml = '';
  try { xml = await (await fetchImpl(`https://steamcommunity.com/profiles/${steamId}?xml=1`, { signal: AbortSignal.timeout(timeoutMs) })).text(); } catch { /* profil illisible : nom de secours */ }
  const raw = /<steamID><!\[CDATA\[([^\]]*)\]\]><\/steamID>/.exec(xml)?.[1] ?? '';
  const name = raw.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 24).trim() || `Player${steamId.slice(-4)}`;
  const avatar = /<avatarFull><!\[CDATA\[(https:\/\/[^\]]+)\]\]><\/avatarFull>/.exec(xml)?.[1] ?? null;
  return { name, avatar };
}
