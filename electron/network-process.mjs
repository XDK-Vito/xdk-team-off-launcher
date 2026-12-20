import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { appendFile } from 'node:fs/promises';

const PREFIX = 'Le service réseau multijoueur';

/**
 * Explique pourquoi le service réseau (node.exe + network-worker.mjs) n'a pas démarré, à partir de ce qu'on sait :
 * erreur de lancement du processus, code de sortie Windows, début de sa sortie d'erreur.
 * @returns {{ reason: string, message: string }} English message. Diagnostic details go into network-service.log.
 */
export function describeStartFailure({ spawnError, exitCode, signal, stderr = '' } = {}) {
  const code = spawnError?.code;
  if (code === 'ENOENT') return { reason: 'executable_missing', message: `${PREFIX} ne peut pas démarrer : node.exe manque. Réinstalle le launcher et regarde l’historique de ton antivirus.` };
  if (['EACCES', 'EPERM', 'EBUSY', 'UNKNOWN'].includes(code) || exitCode === 0xC0000022) return { reason: 'executable_blocked', message: `${PREFIX} ne peut pas démarrer : Windows ou l’antivirus a bloqué node.exe.` };
  if (/ERR_MODULE_NOT_FOUND|Cannot find (?:package|module)/.test(stderr)) return { reason: 'module_missing', message: `${PREFIX} ne peut pas démarrer : un fichier du launcher manque. Réinstalle le launcher.` };
  if (exitCode === 0xC0000135 || exitCode === 0xC000007B) return { reason: 'dll_missing', message: `${PREFIX} ne peut pas démarrer : une bibliothèque Windows manque. Installe les derniers Visual C++ Redistributables.` };
  if (/SyntaxError|ERR_REQUIRE_ESM|ERR_UNKNOWN_FILE_EXTENSION/.test(stderr)) return { reason: 'bad_file', message: `${PREFIX} ne peut pas démarrer : un fichier du launcher est abîmé. Réinstalle le launcher.` };
  if (signal || (Number.isInteger(exitCode) && exitCode > 0x7FFFFFFF)) return { reason: 'crash', message: `${PREFIX} a planté au démarrage (code ${exitCode ?? signal}). Regarde network-service.log.` };
  if (Number.isInteger(exitCode) && exitCode !== 0) return { reason: 'exit', message: `${PREFIX} n’a pas pu démarrer (code ${exitCode}). Regarde network-service.log.` };
  return { reason: 'unknown', message: `${PREFIX} n’a pas pu démarrer.` };
}

// Use the bundled Node/OpenSSL runtime for WSS with normal public certificate validation.
// logFile : journal de diagnostic (userData/network-service.log) écrit seulement quand le service ne démarre pas.
// ticketProvider() : renvoie un ticket de connexion frais (signé par le site) ; le service réseau en demande un à CHAQUE (re)connexion.
export function createNetworkClient(config, { executable, worker, logFile, ticketProvider }) {
  return new Promise((resolve, reject) => {
    // La sortie d'erreur est conservée (quelques Ko) : c'est elle qui dit POURQUOI le service s'est fermé.
    const child = spawn(executable, [worker], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '', GAME: config?.game ?? 'ets2' }
    });
    const events = new EventEmitter();
    let ready = false, closing = false, stderr = '', settled = false;
    child.stderr.on('data', chunk => { if (stderr.length < 4096) stderr += chunk.toString('utf8'); });
    const fail = (error, details) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (logFile) appendFile(logFile, `${new Date().toISOString()} ${error.reason ?? 'error'} · ${error.message}\n  node : ${executable}\n  worker : ${worker}\n  ${JSON.stringify(details)}\n  stderr : ${stderr.trim().slice(0, 2000) || '(vide)'}\n`, { mode: 0o600 }).catch(() => {});
      reject(error);
    };
    const timer = setTimeout(() => { child.kill(); fail(Object.assign(new Error(`${PREFIX} ne répond pas.`), { reason: 'timeout' }), { timeoutMs: 15000 }); }, 15000);
    const proxy = {
      status: null, events,
      setMapReady(value){if(child.connected&&!closing)child.send({type:'map_ready',ready:value===true});},
      close() {
        closing = true;
        return new Promise(done => {
          if (child.exitCode !== null || child.signalCode !== null) { done(); return; }
          const timeout = setTimeout(() => child.kill(), 3000);
          child.once('exit', () => { clearTimeout(timeout); done(); });
          if (child.connected) child.send({ type: 'close' }); else child.kill();
        });
      }
    };
    child.on('error', error => fail(Object.assign(new Error(describeStartFailure({ spawnError: error }).message), { reason: describeStartFailure({ spawnError: error }).reason }), { spawnError: error.code ?? error.message }));
    child.on('exit', (exitCode, signal) => {
      clearTimeout(timer);
      if (!ready) { const found = describeStartFailure({ exitCode, signal, stderr }); fail(Object.assign(new Error(found.message), { reason: found.reason }), { exitCode, signal }); }
      else if (!closing) {
        proxy.status = { ...proxy.status, connected: false, players: [], error: `${PREFIX} s’est arrêté. Relance le launcher.` };
        events.emit('status', proxy.status);
      }
    });
    child.on('message', message => {
      if (message?.type === 'ticket_request' && typeof message.id === 'string') {
        // Le service réseau (processus enfant) n'a pas la session du site : il demande son ticket au launcher, qui l'obtient pour lui.
        const answer = payload => { if (child.connected && !closing) child.send({ type: 'ticket', id: message.id, ...payload }); };
        Promise.resolve().then(() => ticketProvider?.()).then(
          ticket => answer({ ticket }),
          error => answer({ error: { code: error?.code, details: error?.details, message: String(error?.message ?? error) } }));
        return;
      }
      if (message?.type === 'failure') {
        settled = true; clearTimeout(timer);
        reject(Object.assign(new Error(message.error), { code: message.code }));
      } else if (message?.type === 'ready' || message?.type === 'status') {
        proxy.status = message.status;
        if (!ready) { ready = true; settled = true; clearTimeout(timer); resolve(proxy); }
        else events.emit('status', proxy.status);
      }
    });
    child.send({ type: 'start', config });
  });
}

export async function waitForServerAdmission(client, timeout=15000) {
  if(!client)throw Error('Le réseau multijoueur est indisponible.');
  if(client.status?.connected)return;
  await new Promise((resolve,reject)=>{
    const ready=status=>{if(status?.connected){cleanup();resolve();}};
    const cleanup=()=>{clearTimeout(timer);client.events.off('status',ready);};
    const timer=setTimeout(()=>{
      cleanup();reject(Error(client.status?.error||'Le serveur n’a pas confirmé ta connexion. Réessaie.'));
    },timeout);
    client.events.on('status',ready);
    ready(client.status);
  });
}

// A normal Play must retain the authenticated worker/socket and its local telemetry ports.
// Rebuild the worker when admission or its local game-data root changes.
export async function reconcileLaunchNetwork({client,currentRevision,nextRevision,currentOptionalMods=false,nextOptionalMods=false,currentOptionalOrder=null,nextOptionalOrder=null,currentHome=null,nextHome=null,disconnect,connect}){
 const revision=nextRevision??null;
 if(client?.status?.connected&&(currentRevision??null)===revision&&currentOptionalMods===nextOptionalMods&&currentOptionalOrder===nextOptionalOrder&&currentHome===nextHome)return false;
 if(client)await disconnect();
 await connect(revision,nextOptionalMods,nextOptionalOrder,Boolean(client));
 return true;
}
