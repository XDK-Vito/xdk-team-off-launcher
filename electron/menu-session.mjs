import {mkdir,writeFile,readFile,rename,unlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

// A short-lived request for one specific game process. The SDK plugin performs
// LoadLibrary itself; no remote threads or writes to another process are used.
export async function loadMenu(process,{directory,launcherPid=globalThis.process.pid,timeout=120000,isAlive,isLoaded,progress=()=>{},now=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms))}){
 if(!Number.isInteger(process.pid)||process.pid<=0||!Number.isSafeInteger(process.created)||process.created<=0)throw Error('Processus ETS2 invalide.');
 await mkdir(directory,{recursive:true});
 const request=join(directory,'launch-request.bin'),response=join(directory,'launch-response.bin');
 for(const path of [request,response]){try{if((await lstat(path)).isSymbolicLink())throw Error('Fichier de session invalide.');}catch(e){if(e.code!=='ENOENT')throw e;}}
 if(!Number.isFinite(timeout)||timeout<100||timeout>300000)throw Error('Délai de chargement invalide.');
 const b=Buffer.alloc(48),token=randomBytes(16),started=now(),expires=started+timeout;
 b.write('HMUI');b.writeUInt32LE(1,4);b.writeUInt32LE(process.pid,8);b.writeUInt32LE(launcherPid,12);
 b.writeBigUInt64LE(BigInt(process.created),16);b.writeBigUInt64LE(BigInt(Math.min(expires,now()+45000)),24);token.copy(b,32);
 const temporary=join(directory,`launch-${token.toString('hex')}.tmp`);
 const publish=async()=>{b.writeBigUInt64LE(BigInt(Math.min(expires,now()+45000)),24);await writeFile(temporary,b,{flag:'wx',mode:0o600});await rename(temporary,request);};
 try{
  await publish();let renewed=now(),checked=now()-2000,notified=false;
  while(now()<expires){
   if(isAlive&&now()-checked>=2000){checked=now();if(!await isAlive())throw Error('ETS2 s’est fermé pendant le chargement du menu. Regarde game.log.txt et game.crash.txt.');}
   if(now()-renewed>=10000){await publish();renewed=now();}
   if(!notified&&now()-started>=15000){notified=true;progress('ETS2 prépare encore ses plugins. Le launcher attend une réponse…');}
   let reply;try{reply=await readFile(response);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(reply?.length===48&&reply.subarray(32).equals(token)){
    if(reply.toString('ascii',0,4)!=='HMOK')throw Error(`Le plugin n’a pas pu charger le menu (code ${reply.readUInt32LE(4)}). Regarde game.log.txt.`);
    return {loaded:true,pid:process.pid,confirmedBy:'receipt'};
   }
   // SDK telemetry is emitted only after this game's multiplayer UI session activates.
   // It is an independent confirmation if receipt handling is delayed.
   if(isLoaded&&await isLoaded())return {loaded:true,pid:process.pid,confirmedBy:'native_telemetry'};
   await wait(100);
  }
  throw Error('Le plugin ETS2 n’a pas répondu au launcher. Regarde game.log.txt et vérifie que le jeu ne s’est pas fermé.');
 }finally{
  await unlink(temporary).catch(e=>{if(e.code!=='ENOENT')throw e;});
  for(const path of [request,response]){try{const data=await readFile(path);if(data.length===48&&data.subarray(32).equals(token))await unlink(path);}catch(e){if(e.code!=='ENOENT')throw e;}}
 }
}
