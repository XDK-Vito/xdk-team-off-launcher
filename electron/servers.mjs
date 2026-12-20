import { createHash } from 'node:crypto';
import { isLoopback } from './config.mjs';
import { discoverLaunchContent, discoverServerPage } from './content.mjs';
import { DEFAULT_SERVERS } from './settings.mjs';

// Serveurs de la liste du joueur : chaque entrée est l'adresse d'un serveur type, lue par son API de découverte publique
// (GET /manager/api/public/v1/server : nom, état, version du jeu, joueurs, salon, carte). Aucun identifiant n'est envoyé ;
// il n'y a ni liste centrale ni service d'inscription : le joueur ajoute les adresses qu'il connaît.

/** Identifiant stable et valide pour l'interface (a-z0-9_-, 32 car. max), tiré de l'origine du serveur. */
export const directId = address => `srv-${createHash('sha256').update(address).digest('hex').slice(0, 12)}`;

export function connectionAddress(origin) {
  const url = new URL(origin);
  const localWebsocket = url.protocol === 'http:' && isLoopback(url.hostname);
  if (url.protocol !== 'https:' && !localWebsocket) throw new Error('Les serveurs publics doivent utiliser HTTPS.');
  return { host: url.hostname.replace(/^\[(.*)\]$/, '$1'), port: Number(url.port || (localWebsocket ? 80 : 443)), localWebsocket };
}

const GAME_LABELS = { ets2: 'ETS2', ats: 'ATS' };
const gameVersion = value => (typeof value === 'string' ? value.replace(/s$/, '') : null);

const STATUS_TEXT = { running: null, starting: 'Démarrage…', stopping: 'Arrêt…', stopped: 'Arrêté par son admin', crashed: 'Planté : son admin doit le relancer' };

async function readOptionalMods(server, options) {
  if (!server.online) return {status:'offline'};
  if (!server.allowOptionalMods) return {status:'disabled'};
  const {map,optionalOrder} = await discoverLaunchContent(connectionAddress(server.origin),options);
  if (server.map && server.map.revision !== (map?.revision ?? null)) throw Error('Le serveur a changé ses fichiers. Réessaie.');
  if (!optionalOrder) return {status:'unavailable'};
  const priority = new Map(map?.manifest.files.map(({name},index)=>[name,index]));
  // Slots are stored from lowest to highest priority within each shared-file anchor.
  const mods = [...optionalOrder.slots].reverse().sort((a,b)=>(priority.get(b.after)??-1)-(priority.get(a.after)??-1));
  return {status:'ready',mods:mods.map(({name,source,match,downloadUrl})=>({
    name,source,match,
    downloadUrl:source==='workshop'?'https://steamcommunity.com/sharedfiles/filedetails/?id='+match:downloadUrl??null,
  }))};
}

export async function loadServerPage(address, discover, options) {
  const server = await discover(address);
  const [page, optionalMods, features] = await Promise.all([
    discoverServerPage(server.origin, options).catch(() => null),
    readOptionalMods(server, options).catch(() => ({status:'unavailable'})),
    serverFeatures(server,options),
  ]);
  return {page,optionalMods,...features,online:server.online};
}

async function serverFeatures(server,options){
  if(!server.online)return {collisions:null,traffic:null};
  const health=server.collisions==null||server.traffic==null
    ? await readServerHealth(new URL('/health',server.origin),options).catch(()=>null) : null;
  const flag=value=>typeof value==='boolean'?value:null;
  return {collisions:server.collisions??flag(health?.capabilities?.collisions),
    traffic:server.traffic??flag(health?.traffic?.enabled)};
}

async function readServerHealth(url,{fetch:fetcher=fetch}={}){
  const reply=await fetcher(url,{headers:{Accept:'application/json'},credentials:'omit',redirect:'error',signal:AbortSignal.timeout(3500)});
  if(!reply.ok||!reply.body){await reply.body?.cancel();return null;}
  const chunks=[];let bytes=0;
  for await(const chunk of reply.body){
    bytes+=chunk.byteLength;
    if(bytes>48*1024)throw Error('La réponse du serveur est trop lourde.');
    chunks.push(Buffer.from(chunk));
  }
  const health=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
  return health?.service==='HeavyMP'?health:null;
}

/** Les serveurs proposés d'office avec le launcher (DEFAULT_SERVERS) sont les serveurs officiels. */
const officialHost = address => DEFAULT_SERVERS.some(server => server.address === address);

/** { address, name } → entrée du navigateur de serveurs (forme `Srv` de l'interface). Hors ligne si la découverte échoue. */
export async function probeServer(entry, discover, loadLogo = async () => null, options) {
  const base = {
    id: directId(entry.address), nameColors: null, country: null, category: officialHost(entry.address) ? 'OFFICIAL' : 'COMMUNITY', game: 'ETS2', minimumVersion: null, outdated: false,
    traffic: null, collisions: null, avatar: null, banner: null, promoted: false, patreon: false, restricted: false, address: entry.address,
    allowOptionalMods: false,
  };
  try {
    const server = await discover(entry.address);
    const [avatar,features]=await Promise.all([loadLogo(server).catch(()=>null),serverFeatures(server,options)]);
    return {
      ...base, avatar, ...features, game: GAME_LABELS[server.game] ?? String(server.game).toUpperCase(), name: entry.name || server.name, summary: STATUS_TEXT[server.status] ?? null, map: server.map?.module ?? null,
      gameVersion: gameVersion(server.gameVersion), online: server.online, playerCount: server.playerCount, maxPlayers: server.maxPlayers, contentRevision:server.map?.revision??null,
      allowOptionalMods: server.online && server.allowOptionalMods === true,
    };
  } catch {
    return { ...base, name: entry.name || new URL(entry.address).host, summary: 'Serveur injoignable ou incompatible', map: null, gameVersion: null, online: false, playerCount: null, maxPlayers: null };
  }
}

export const probeServers = (entries, discover, loadLogo, options) => Promise.all(entries.map(entry => probeServer(entry, discover, loadLogo, options)));
