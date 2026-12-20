import {readFile,writeFile,rename,unlink,lstat,mkdir} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {activeGame} from './active-game.mjs';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {verifyContentCatalog} from './content-manager.mjs';
import {contentReadProbes} from './content-probes.mjs';

export const CONTENT_EXECUTABLE_SHA256='a94f930a4321ec4f1e984e4550b72667af50e8ae0a0cb9057c22dfa69755c485';
export const ATS_EXECUTABLE_SHA256='5b464cd13bfe4a1602de1bb9fdad8ef23f2b7a371ae48e9bfcb3634f326291c0';
export const CONTENT_GAME_ARGUMENTS=Object.freeze(['-pure','-noworkshop','-nointro']);
export const STANDALONE_LOG_ARGUMENT='-unlimitedlog';
const failures={112:'Impossible de vérifier la récupération des camions et remorques manquants. Regarde game.log.txt.',111:'Le menu multijoueur n’a pas pu être chargé ou vérifié.',101:'Version ou empreinte ETS2 non reconnue.',102:'Options de lancement incompatibles avec l’exclusion des mods solo.',103:'Fichier multijoueur manquant, modifié ou inaccessible.',104:'ETS2 n’a pas pu ouvrir une archive du serveur.',105:'ETS2 n’a pas pu monter une archive du plugin multijoueur.',106:'Un autre plugin a modifié le chargement des fichiers d’ETS2.',107:'Demande de contenu invalide.',108:'Le launcher a attendu trop longtemps la liaison avec ETS2.',109:'Erreur interne pendant le chargement du contenu.'};

async function hash(path){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');}
async function safeExchange(path){try{if((await lstat(path)).isSymbolicLink())throw Error('Fichier de session invalide.');}catch(e){if(e.code!=='ENOENT')throw e;}}

export function orderedContent(required, groups) {
 const known=new Set(required.map(file=>file.sha256));
 const available=new Set(required.map(file=>file.name));
 const buckets=new Map();
 for(const group of groups){
  const anchor=available.has(group.after)?group.after:null;
  const files=buckets.get(anchor)??[];
  files.push(...group.files);
  buckets.set(anchor,files);
 }
 let optionalCount=0;
 const optionalAt=anchor=>(buckets.get(anchor)??[]).filter(file=>{
  if(known.has(file.sha256))return false;
  known.add(file.sha256);optionalCount++;return true;
 });
 const files=[...optionalAt(null),...required.flatMap(file=>[file,...optionalAt(file.name)])];
 return {files,optionalCount};
}

export async function prepareContentSession(staged,{directory,executable,launcherPid=process.pid,now=Date.now,hashExecutable=hash,starterCareer=false,optionalFiles=[],optionalGroups=[]}={}){
 const executableHash=await hashExecutable(executable);
 if(executableHash!==CONTENT_EXECUTABLE_SHA256&&executableHash!==ATS_EXECUTABLE_SHA256)throw Error('Il faut la version officielle d’ETS2 1.62.4.2 ou d’ATS 1.62.3.2.');
 if(starterCareer&&(!staged?.catalog.module||staged.catalog.module===activeGame().defaultModule))throw Error('L’argent de départ demande une carte autonome.');
 const required=staged?await verifyContentCatalog(staged.root,staged.catalog):[];
 const probes=await contentReadProbes(required,staged?.catalog.module);
 // Native mounting assigns higher priority to later archives.
 const {files,optionalCount}=orderedContent(required,[{after:null,files:optionalFiles},...optionalGroups]);
 if(files.length>256)throw Error('Trop de fichiers de mods pour cette session. Choisis moins de mods optionnels.');
 const nonce=randomBytes(16),b=Buffer.alloc(128+files.length*40+probes.reduce((sum,p)=>sum+44+Buffer.byteLength(p.path),0));
 b.write('HMCT');b.writeUInt32LE(2,4);b.writeUInt32LE(launcherPid,12);
 nonce.copy(b,32);Buffer.from(staged?.catalog.revision??'0'.repeat(64),'hex').copy(b,48);
 Buffer.from(executableHash,'hex').copy(b,80);b.writeUInt32LE(files.length,112);b.writeUInt32LE(starterCareer?7:3,116);b.writeUInt32LE(b.length,120);
 files.forEach((file,i)=>{Buffer.from(file.sha256,'hex').copy(b,128+i*40);b.writeBigUInt64LE(BigInt(file.size),160+i*40);});
 b.writeUInt32LE(probes.length,124);let offset=128+files.length*40;
 for(const probe of probes){const path=Buffer.from(probe.path);b.writeUInt32LE(path.length,offset);b.writeBigUInt64LE(BigInt(probe.size),offset+4);Buffer.from(probe.sha256,'hex').copy(b,offset+12);path.copy(b,offset+44);offset+=44+path.length;}
 const request=join(directory,'content-request.bin'),response=join(directory,'content-response.bin'),earlyResponse=join(directory,'menu-early-response.bin'),temporary=join(directory,'content-'+nonce.toString('hex')+'.tmp');
 await mkdir(directory,{recursive:true});
 await safeExchange(request);await safeExchange(response);await safeExchange(earlyResponse);
 let claimed=false,renewedAt=0;
 const publish=async()=>{b.writeBigUInt64LE(BigInt(now()+45000),24);await writeFile(temporary,b,{flag:'wx',mode:0o600});await rename(temporary,request);renewedAt=now();};
 const cleanup=async()=>{
  await unlink(temporary).catch(e=>{if(e.code!=='ENOENT')throw e;});
  for(const file of [request,response,earlyResponse])try{const data=await readFile(file);if(data.length>=48&&data.subarray(32,48).equals(nonce))await unlink(file);}catch(e){if(e.code!=='ENOENT')throw e;}
 };
 try{await publish();}catch(e){await cleanup();throw e;}
 return {
  arguments:[...CONTENT_GAME_ARGUMENTS,...(staged?.catalog.module&&staged.catalog.module!==activeGame().defaultModule?[STANDALONE_LOG_ARGUMENT]:[])],
  optionalCount,
  logSession:nonce.toString('hex'),
  // Steam can take minutes to create the process. Keep the short native lease
  // fresh while waiting, without granting a long-lived/replayable request.
  async renew(){if(now()-renewedAt>=10000)await publish();},
  async claim(game){
   if(!Number.isInteger(game.pid)||game.pid<=0||!Number.isSafeInteger(game.created)||game.created<=0)throw Error('Processus ETS2 invalide pour charger le contenu.');
   if(claimed)throw Error('La session de contenu est déjà liée.');claimed=true;
   b.writeUInt32LE(game.pid,8);b.writeBigUInt64LE(BigInt(game.created),16);await publish();
  },
  async waitEarlyMenu({isAlive,wait=ms=>new Promise(r=>setTimeout(r,ms)),timeout=300000,progress=()=>{}}={}){
   if(!claimed)throw Error('Session de contenu sans processus ETS2.');
   const started=now();let renewed=started,checked=started-2000,notified=false;
   progress('Protection du menu multijoueur avant le SDK…');
   while(now()-started<timeout){
    if(isAlive&&now()-checked>=2000){checked=now();if(!await isAlive())throw Error('ETS2 s’est fermé pendant la préparation du menu.');}
    if(now()-renewed>=10000){await publish();renewed=now();}
    if(!notified&&now()-started>=30000){notified=true;progress('ETS2 charge encore ses fichiers et plugins. Le launcher attend…');}
    let reply;try{reply=await readFile(earlyResponse);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(reply?.length===48&&reply.subarray(32,48).equals(nonce)&&reply.readUInt32LE(8)===b.readUInt32LE(8)&&reply.readBigUInt64LE(16)===b.readBigUInt64LE(16)){
     if(reply.toString('ascii',0,4)!=='HMEB'||reply.readUInt32LE(4)!==0)throw Error('Impossible d’activer le blocage des mods. Regarde game.log.txt.');
     return {protected:true,pid:b.readUInt32LE(8)};
    }
    await wait(100);
   }
   throw Error('Le blocage des mods n’a pas été confirmé. Relance avec le dernier launcher.');
  },
  async wait({isAlive,wait=ms=>new Promise(r=>setTimeout(r,ms)),timeout=300000,progress=()=>{}}={}){
   if(!claimed)throw Error('Session de contenu sans processus ETS2.');
   const started=now();let renewed=started,checked=started-2000;progress(optionalCount?'Chargement des fichiers du serveur et des mods optionnels…':'Chargement des fichiers du serveur · mods solo désactivés…');
   while(now()-started<timeout){
    if(isAlive&&now()-checked>=2000){checked=now();if(!await isAlive())throw Error('ETS2 s’est fermé pendant le chargement des fichiers du serveur.');}
    if(now()-renewed>=10000){await publish();renewed=now();}
    let reply;try{reply=await readFile(response);}catch(e){if(e.code!=='ENOENT')throw e;}
    if(reply?.length===b.length&&reply.subarray(32,48).equals(nonce)&&reply.readUInt32LE(8)===b.readUInt32LE(8)&&reply.readBigUInt64LE(16)===b.readBigUInt64LE(16)){
     const code=reply.readUInt32LE(124);
     if(reply.toString('ascii',0,4)!=='HMCO'||code)throw Error('Chargement des fichiers du serveur : '+(code===110?'Un fichier n’a pas pu être lu ou vérifié. Regarde game.log.txt.':failures[code]??'Erreur du jeu '+code));
     if(!reply.subarray(48,124).equals(b.subarray(48,124))||!reply.subarray(128).equals(b.subarray(128)))throw Error('La confirmation du contenu ne correspond pas à la session.');
     return {mounted:true,revision:staged?.catalog.revision??null,packages:files.length,personalModsBlocked:true,workshopBlocked:true};
    }
    await wait(100);
   }
   throw Error('Le plugin ETS2 n’a pas confirmé le chargement des fichiers du serveur. Regarde game.log.txt.');
  },cleanup
 };
}
