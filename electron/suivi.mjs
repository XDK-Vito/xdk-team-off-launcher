// Suivi des livraisons XDK TEAM OFF (façon TruckBook) : le launcher envoie chaque livraison terminée ou annulée
// au site de suivi de la communauté, qui garde le carnet de bord, le classement et les stats de chaque chauffeur.
// Le site vérifie lui-même la connexion Steam du joueur et donne au launcher un jeton propre au suivi.
// Les livraisons en attente (site injoignable, PC hors ligne) restent dans suivi.json et repartent plus tard.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export const SUIVI_URL = 'https://ets2.winfordfa.fr/suivi';
// Seules les livraisons faites sur le serveur de la communauté sont envoyées.
export const SUIVI_SERVER_HOST = 'ets2.winfordfa.fr';
const TOKEN = /^[a-f0-9]{64}$/;
const STEAM_ID = /^7656119\d{10}$/;
const MAX_QUEUE = 200;
const RETRY_MS = 60_000;

/** Copie des champs utiles d'une livraison du jeu (déjà validée par dispatchJob). */
export function deliveryPayload(job) {
  if (!job || !['job.delivered', 'job.cancelled'].includes(job.event) || !/^[a-zA-Z0-9-]{1,80}$/.test(job.eventId ?? '')) return null;
  const out = { event: job.event, eventId: job.eventId, cargo: job.cargo ?? '', source: job.source ?? '', destination: job.destination ?? '' };
  for (const key of ['massKg', 'income', 'revenue', 'distanceKm', 'drivenKm', 'cargoDamage', 'xp']) if (Number.isFinite(job[key])) out[key] = job[key];
  if (job.vehicle) out.vehicle = { brand: job.vehicle.brand ?? '', model: job.vehicle.model ?? '', plate: job.vehicle.plate ?? '' };
  return out;
}

/**
 * @param {{ directory: string, fetch: typeof fetch, log?: (message: string) => void, baseUrl?: string }} options
 */
export function createSuivi({ directory, fetch, log = () => {}, baseUrl = SUIVI_URL }) {
  const file = join(directory, 'suivi.json');
  let state = { steamId: null, token: null, queue: [], seen: [] };
  let loaded = null, flushing = null, retryTimer = null;

  const load = () => loaded ??= readFile(file, 'utf8').then(text => {
    const data = JSON.parse(text);
    state = {
      steamId: STEAM_ID.test(data.steamId ?? '') ? data.steamId : null,
      token: TOKEN.test(data.token ?? '') ? data.token : null,
      queue: Array.isArray(data.queue) ? data.queue.filter(item => STEAM_ID.test(item?.steamId ?? '') && item.delivery).slice(-MAX_QUEUE) : [],
      seen: Array.isArray(data.seen) ? data.seen.filter(id => typeof id === 'string').slice(-500) : [],
    };
  }).catch(() => {});

  const save = async () => {
    const temp = file + '.tmp';
    await writeFile(temp, JSON.stringify(state), { mode: 0o600 });
    await rename(temp, file);
  };

  async function request(path, { method = 'GET', body, auth = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (auth) headers.Authorization = `Bearer ${state.token}`;
    const reply = await fetch(baseUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
    let data = null;
    try { data = await reply.json(); } catch { /* réponse vide */ }
    return { status: reply.status, data };
  }

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; void flush(); }, RETRY_MS);
    retryTimer.unref?.();
  }

  /** Envoie les livraisons en attente du chauffeur connecté, dans l'ordre. */
  function flush() {
    return flushing ??= (async () => {
      await load();
      while (state.token && state.steamId) {
        const next = state.queue.find(item => item.steamId === state.steamId);
        if (!next) break;
        let reply;
        try { reply = await request('/api/livraisons', { method: 'POST', body: next.delivery, auth: true }); }
        catch { scheduleRetry(); break; }
        if (reply.status === 200 || reply.status === 400) {
          // 400 : livraison refusée par le site (valeurs hors limites) : inutile de la renvoyer.
          if (reply.status === 400) log(`Suivi : livraison ${next.delivery.eventId} refusée (${reply.data?.erreur ?? '?'}).`);
          state.queue = state.queue.filter(item => item !== next);
          await save();
          continue;
        }
        if (reply.status === 401) { state.token = null; await save(); log('Suivi : jeton refusé, reconnexion Steam nécessaire.'); break; }
        scheduleRetry();
        break;
      }
    })().finally(() => { flushing = null; });
  }

  return {
    /**
     * Fait vérifier la connexion Steam par le site de suivi.
     * @returns {Promise<{ ok: true, steamId: string } | { ok: false, reachable: boolean, reason?: string }>}
     */
    async signIn(params) {
      await load();
      let reply;
      // Seuls les champs openid.* partent (le « state » du retour local reste dans le launcher).
      const openid = Object.fromEntries(Object.entries(params ?? {}).filter(([key, value]) => key.startsWith('openid.') && typeof value === 'string'));
      try { reply = await request('/api/connexion', { method: 'POST', body: { params: openid } }); }
      catch { return { ok: false, reachable: false }; }
      if (reply.status === 200 && STEAM_ID.test(reply.data?.steamId ?? '') && TOKEN.test(reply.data?.jeton ?? '')) {
        state = { ...state, steamId: reply.data.steamId, token: reply.data.jeton };
        await save();
        void flush();
        return { ok: true, steamId: reply.data.steamId };
      }
      // 401 : Steam a dit non (ou réponse déjà utilisée). Autre chose (503, 429, 5xx) : le site n'a pas pu trancher.
      return { ok: false, reachable: reply.status === 401, reason: reply.data?.raison };
    },

    /** Le joueur connecté au launcher (le jeton du suivi n'est gardé que pour ce compte). */
    async setAccount(steamId) {
      await load();
      if (state.steamId && state.steamId !== steamId) { state = { ...state, steamId: null, token: null }; await save(); }
    },

    /** Une livraison du jeu (statut du service réseau). Les doublons (même eventId) sont ignorés. */
    async report(job, steamId) {
      const delivery = deliveryPayload(job);
      if (!delivery || !STEAM_ID.test(steamId ?? '')) return;
      await load();
      if (state.seen.includes(delivery.eventId)) return;
      state.seen = [...state.seen, delivery.eventId].slice(-500);
      state.queue = [...state.queue, { steamId, delivery }].slice(-MAX_QUEUE);
      await save();
      log(`Suivi : livraison ${delivery.eventId} (${delivery.event}) en attente d'envoi.`);
      void flush();
    },

    /** Ce que l'écran « Mon suivi » affiche. */
    async overview() {
      await load();
      const pending = state.steamId ? state.queue.filter(item => item.steamId === state.steamId).length : 0;
      const base = { url: baseUrl + '/', linked: Boolean(state.token), pending, profileUrl: state.steamId ? `${baseUrl}/chauffeur/${state.steamId}` : null };
      if (!state.token) return { ...base, data: null };
      try {
        const reply = await request('/api/moi', { auth: true });
        if (reply.status === 401) { state.token = null; await save(); return { ...base, linked: false, data: null }; }
        if (reply.status !== 200) return { ...base, data: null, error: 'Le site du suivi ne répond pas. Réessaie plus tard.' };
        void flush();
        return { ...base, data: reply.data };
      } catch {
        return { ...base, data: null, error: 'Le site du suivi est injoignable. Tes livraisons partiront dès qu’il répond.' };
      }
    },

    /**
     * Entreprises (façon TruckBook) : lecture publique (liste, fiche), actions avec le jeton du suivi.
     * @param {'liste'|'fiche'|'candidatures'|'creer'|'action'} command
     * @returns {Promise<{ ok: true, data: any } | { ok: false, error: string, linked?: false }>}
     */
    async entreprise(command, { id, periode, body } = {}) {
      await load();
      const companyId = Number.isInteger(id) && id > 0 && id < 1e9 ? id : null;
      const period = ['semaine', 'mois', 'tout'].includes(periode) ? periode : 'mois';
      const unlinked = { ok: false, linked: false, error: 'Ton suivi n’est pas relié. Déconnecte-toi puis reconnecte-toi au launcher.' };
      const pick = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
      let path, options = {};
      if (command === 'liste') path = `/api/entreprises?periode=${period}`;
      else if (command === 'creer') { path = '/api/entreprises'; options = { method: 'POST', auth: true, body: pick(body, ['nom', 'tag', 'couleur', 'description', 'recrutement']) }; }
      else if (!companyId) return { ok: false, error: 'Entreprise invalide.' };
      else if (command === 'fiche') path = `/api/entreprise/${companyId}?periode=${period}`;
      else if (command === 'candidatures') { path = `/api/entreprise/${companyId}/candidatures`; options = { auth: true }; }
      else if (command === 'action') {
        path = `/api/entreprise/${companyId}`;
        const action = pick(body, ['action', 'steamId', 'role', 'message']);
        if (body?.reglages) action.reglages = pick(body.reglages, ['nom', 'tag', 'couleur', 'description', 'recrutement']);
        options = { method: 'POST', auth: true, body: action };
      } else return { ok: false, error: 'Commande inconnue.' };
      if (options.auth && !state.token) return unlinked;
      let reply;
      try { reply = await request(path, options); }
      catch { return { ok: false, error: 'Le site du suivi est injoignable. Réessaie dans un moment.' }; }
      if (reply.status === 401 && options.auth) { state.token = null; await save(); return unlinked; }
      if (reply.status !== 200) return { ok: false, error: String(reply.data?.erreur ?? `Le site du suivi a répondu ${reply.status}.`).slice(0, 300) };
      return { ok: true, data: reply.data };
    },

    /** Déconnexion du launcher : le jeton est oublié, les livraisons en attente restent liées à leur compte. */
    async signOut() {
      await load();
      state = { ...state, token: null, steamId: null };
      await save();
    },
  };
}
