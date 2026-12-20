import { request } from 'node:http';

// Missions à plusieurs (XDK TEAM OFF) : le lanceur parle au service Missions du client multijoueur, sur 127.0.0.1
// (port du moniteur), celui que le téléphone d'HeavyMP utilisait. Rien ne part ailleurs : le client relaie au serveur de jeu.

export const MISSION_ACTIONS = new Set(['list', 'get', 'profiles', 'offers', 'route', 'create', 'join', 'invite', 'leave', 'cancel', 'prepare']);

// « prepare » attend que le jeu crée la livraison (jusqu'à 30 s), puis qu'ETS2 la signale.
const timeoutFor = action => (action === 'prepare' ? 60_000 : 20_000);

// Messages du serveur de jeu (en anglais) traduits pour les joueurs.
const MESSAGES = new Map([
  ['A persistent player identity is required.', 'Il faut une identité de joueur. Reconnecte-toi au serveur.'],
  ['Please wait before refreshing missions.', 'Attends un peu avant d’actualiser les missions.'],
  ['Mission not found.', 'Mission introuvable. Elle a peut-être été annulée.'],
  ['Mission storage limit reached.', 'Trop de missions ouvertes (20 au plus par joueur). Annules-en une.'],
  ['This mission changed. Refresh and try again.', 'La mission vient de changer. Actualise et réessaie.'],
  ['Mission is closed.', 'Cette mission est terminée.'],
  ['Only the organiser can invite players.', 'Seul l’organisateur peut inviter.'],
  ['Player unavailable.', 'Ce joueur n’est plus disponible.'],
  ['32 participants maximum.', '32 participants au plus.'],
  ['You already joined this mission.', 'Tu es déjà dans cette mission.'],
  ['An invitation is required.', 'Il faut une invitation pour cette mission privée.'],
  ['The organiser must cancel the mission.', 'L’organisateur ne peut pas quitter sa mission : il peut l’annuler.'],
  ['Only the organiser can cancel this mission.', 'Seul l’organisateur peut annuler la mission.'],
  ['Join this mission before preparing its delivery.', 'Rejoins la mission avant de lancer la livraison.'],
  ['No prepared delivery.', 'Aucune livraison lancée pour cette mission.'],
  ['The ETS2 job does not match this mission.', 'La livraison en cours dans ETS2 ne correspond pas à cette mission.'],
  ['Invalid departure, destination or cargo.', 'Départ, arrivée ou marchandise invalide.'],
  ['A mission title is required (80 characters maximum).', 'Donne un titre à la mission (80 caractères au plus).'],
  ['Route distance must be between 1 and 15000 km.', 'La distance doit être entre 1 et 15 000 km.'],
  ['Choose a verified cargo and trailer configuration.', 'Choisis une offre du marché du fret.'],
  ['Update your HeavyMP client to use Missions.', 'Mets le launcher à jour pour utiliser les missions.'],
  ['Choose public or private mission visibility.', 'Choisis une mission publique ou privée.'],
  ['Invalid mission request.', 'Demande de mission invalide.'],
  ['Invalid mission.', 'Mission invalide.'],
  ['Unknown mission action.', 'Action de mission inconnue.'],
]);
export const frenchMissionError = message => MESSAGES.get(message) ?? message;

/** Une demande au service Missions du client multijoueur. Rejette avec `code: 'offline'` si le jeu n'est pas lancé. */
export function missionRequest(action, data = {}, { port = 34062, timeoutMs = timeoutFor(action), requester = request } = {}) {
  if (!MISSION_ACTIONS.has(action)) return Promise.reject(new Error('Action de mission inconnue.'));
  if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) return Promise.reject(new Error('Demande de mission invalide.'));
  const body = JSON.stringify({ action, data: data ?? {} });
  if (body.length > 16_000) return Promise.reject(new Error('Demande de mission trop longue.'));
  return new Promise((resolve, reject) => {
    const req = requester({
      host: '127.0.0.1', port, path: '/phone/missions', method: 'POST', timeout: timeoutMs,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Accept: 'application/json' },
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; if (text.length > 2_000_000) req.destroy(new Error('Réponse du service Missions trop longue.')); });
      res.on('end', () => {
        let value = null;
        try { value = JSON.parse(text); } catch { /* réponse vide ou illisible */ }
        if (res.statusCode === 200) resolve(value);
        else if (res.statusCode === 503) reject(Object.assign(new Error('Les missions ne sont pas ouvertes sur ce serveur.'), { code: 'unavailable' }));
        else reject(new Error(frenchMissionError(String(value?.error ?? '')) || `Le service Missions a répondu ${res.statusCode}.`));
      });
    });
    req.on('timeout', () => req.destroy(new Error('Le service Missions ne répond pas. Réessaie dans un moment.')));
    req.on('error', error => reject(error.code === 'ECONNREFUSED'
      ? Object.assign(new Error('Lance le jeu depuis le launcher pour voir les missions.'), { code: 'offline' })
      : error));
    req.end(body);
  });
}
