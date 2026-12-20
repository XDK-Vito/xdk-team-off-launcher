import {beginProfileMods,restoreProfileMods} from './profile-mods.mjs';
import {activeGame} from './active-game.mjs';
import {mkdir,readFile,writeFile,rename,unlink,lstat,stat,open,copyFile,readdir,access} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
const sharedContent=import.meta.url.includes('/app.asar/')?join(process.resourcesPath,'payload','server','shared','content.mjs'):resolve(dirname(fileURLToPath(import.meta.url)),'..','payload','server','shared','content.mjs');
const {validMapManifest,mapRevision,mapAssetUrl}=await import(pathToFileURL(sharedContent).href);
const {describeOptionalOrder,MAX_ADDON_ORDER_BYTES}=await import(pathToFileURL(join(dirname(sharedContent),'optional-order.mjs')).href);
const {OPTIONAL_ALLOWLIST_HEADER}=await import(pathToFileURL(join(dirname(sharedContent),'discovery.mjs')).href);
const {SERVER_PAGE_PATH,SERVER_PAGE_MAX_BYTES,serverPage}=await import(pathToFileURL(join(dirname(sharedContent),'server-page.mjs')).href);
const exists=async path=>{try{await access(path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
async function plain(path){try{if((await lstat(path)).isSymbolicLink())throw Error('Le cache de carte contient un lien inattendu.');}catch(e){if(e.code!=='ENOENT')throw e;}}
async function hashFile(path){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');}
export function serverContentOrigin(config){
 const host=config.host.includes(':')?'['+config.host+']':config.host;
 return new URL((config.localWebsocket?'http:':'https:')+'//'+host+':'+config.port).origin;
}
export async function discoverServerPage(origin,{fetch:fetcher=fetch}={}){
 const reply=await fetcher(new URL(SERVER_PAGE_PATH,origin),{
  headers:{Accept:'application/json'},credentials:'omit',redirect:'error',signal:AbortSignal.timeout(6500),
 });
 // Older Managers authenticate unknown routes before returning a 404.
 if(reply.status===401||reply.status===404){await reply.body?.cancel();return serverPage();}
 if(!reply.ok||!reply.body||!/^application\/json(?:\s*;|$)/i.test(reply.headers.get('content-type')??'')){
  await reply.body?.cancel();throw Error('La page du serveur n’a pas pu être chargée.');
 }
 const chunks=[];let bytes=0;
 for await(const chunk of reply.body){
  bytes+=chunk.byteLength;
  if(bytes>SERVER_PAGE_MAX_BYTES)throw Error('La page du serveur est trop lourde.');
  chunks.push(Buffer.from(chunk));
 }
 const data=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
 if(data?.schema!==1)throw Error('Cette version de page serveur n’est pas prise en charge.');
 return serverPage(data);
}
export async function discoverLaunchContent(config,{fetch:fetcher=fetch}={}){
 const origin=serverContentOrigin(config);const response=await fetcher(origin+'/content/manifest',{headers:{[OPTIONAL_ALLOWLIST_HEADER]:'1'},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(response.status===404)return {map:null,optionalOrder:null};if(!response.ok)throw Error('Impossible de télécharger la liste des fichiers de la carte.');let bytes=0;const chunks=[];for await(const chunk of response.body){bytes+=chunk.length;if(bytes>MAX_ADDON_ORDER_BYTES)throw Error('Manifeste de carte trop volumineux.');chunks.push(Buffer.from(chunk));}
 const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(value.schema!==1)throw Error('Réponse de carte incompatible.');
 let map=null,optionalOrder=null;
 if(value.manifest!==null||value.revision!==null){
  const manifest=validMapManifest(value.manifest),revision=mapRevision(manifest);if(value.revision!==revision)throw Error('Version de carte incorrecte.');for(const f of manifest.files)f.url=mapAssetUrl(f.url,origin);
  map={manifest,revision,origin};
 }
 if(value.optionalOrder!==undefined){
  optionalOrder=describeOptionalOrder(value.optionalOrder?.slots,map?.revision??null);
  const names=new Set(map?.manifest.files.map(file=>file.name)??[]);
  if(optionalOrder.revision!==value.optionalOrder.revision||optionalOrder.slots.some(slot=>slot.after!==null&&!names.has(slot.after)))throw Error('Ordre des mods optionnels invalide.');
 }
 return {map,optionalOrder};
}

export async function discoverMap(config,options){return (await discoverLaunchContent(config,options)).map;}
async function verifiedAsset(file,cache){
 const target=join(cache,file.sha256+'.scs');await plain(target);
 return await exists(target)&&(await stat(target)).size===file.size&&await hashFile(target)===file.sha256;
}

async function downloadAsset(file,cache,{fetch:fetcher,progress,transferBytes,checked=false}){
 const target=join(cache,file.sha256+'.scs'),partial=target+'.part';await plain(target);await plain(partial);
 if(await exists(target)){if(!checked&&await verifiedAsset(file,cache))return target;await unlink(target);}
 for(let attempt=0;attempt<3;attempt++){
  let offset=await exists(partial)?(await stat(partial)).size:0;if(offset>=file.size){await unlink(partial);offset=0;}
  const transfer=new AbortController();
  const idle=setTimeout(()=>transfer.abort(Error('Le téléchargement ne répond plus.')),90000);
  let handle;try{const response=await fetcher(file.url,{redirect:'error',headers:offset?{Range:'bytes='+offset+'-'}:{},signal:transfer.signal});
   idle.refresh();
   if(!response.ok)throw Error('Téléchargement de la carte refusé ('+response.status+').');if(response.status===206){const range=response.headers.get('content-range');if(range!=='bytes '+offset+'-'+(file.size-1)+'/'+file.size)throw Error('Reprise du téléchargement invalide.');}else if(response.status===200)offset=0;else throw Error('Réponse de carte invalide.');
   handle=await open(partial,offset?'a':'w');let received=offset,last=Date.now();transferBytes?.(received);
   for await(const chunk of response.body){
    idle.refresh();received+=chunk.length;if(received>file.size)throw Error('Le fichier de carte est plus gros que prévu.');await handle.writeFile(chunk);
    if(Date.now()-last>=250){last=Date.now();transferBytes?.(received);progress('Téléchargement des fichiers… ['+Math.floor(received/file.size*100)+'%]');}
   }
   clearTimeout(idle);
   await handle.close();handle=null;if(received!==file.size)throw Error('Téléchargement de la carte incomplet.');transferBytes?.(received,'verifying');
   if(await hashFile(partial)!==file.sha256){await unlink(partial);throw Error('Fichier de carte abîmé (vérification échouée).');}
   await rename(partial,target);return target;
  }catch(error){await handle?.close();if(attempt===2)throw error;}
  finally{clearTimeout(idle);transfer.abort();}
 }throw Error('Le téléchargement a échoué.');
}
// Storage-only entry point for the separate content manager. Unlike prepareMap,
// this never installs into Documents/mod and never activates a profile's mods.
export async function prepareContentObjects(plan,{directory,gameRoot,fetch:fetcher=fetch,progress=()=>{},onContentProgress=()=>{},download=true,removed=[]}){
 if(!plan){onContentProgress({stage:'empty'});return null;}
 const manifest=validMapManifest(plan.manifest);
 if(mapRevision(manifest)!==plan.revision)throw Error('Version de carte invalide.');
 for(const dlc of manifest.requiredDlcs)if(!await exists(join(gameRoot,dlc+'.scs')))throw Error('DLC requis pour cette carte : '+dlc);
 const root=resolve(directory);await mkdir(root,{recursive:true});await plain(root);
 const content=join(root,'content');await plain(content);await mkdir(content,{recursive:true});
 const objects=join(content,'objects');await plain(objects);await mkdir(objects,{recursive:true});
 const files=[],missing=new Map(),checked=new Set();
 const totalFiles=manifest.files.length;
 let completedFiles=0,receivedBytes=0,totalBytes=0;
 for(const file of manifest.files){
  const url=mapAssetUrl(file.url,plan.origin);
  onContentProgress({stage:'checking',file:file.name,totalFiles});
  const path=join(objects,file.sha256+'.scs');
  files.push({name:file.name,size:file.size,sha256:file.sha256,path});
  if(checked.has(file.sha256)){
   if(missing.has(file.sha256))missing.get(file.sha256).references++;
   else completedFiles++;
   continue;
  }
  checked.add(file.sha256);
  if(await verifiedAsset(file,objects))completedFiles++;
  else{missing.set(file.sha256,{...file,url,references:1});totalBytes+=file.size;}
 }
 if(!download){
  const excluded=new Set(removed);
  completedFiles-=files.filter(file=>excluded.has(file.sha256)&&!missing.has(file.sha256)).length;
 }
 const cachedFiles=completedFiles;
 if(!download&&completedFiles!==totalFiles){
  onContentProgress({stage:'required',totalFiles,completedFiles,cachedFiles,receivedBytes,totalBytes});
  return null;
 }
 for(const file of missing.values()){
  const report=(bytes=0,stage='downloading')=>onContentProgress({stage,file:file.name,totalFiles,completedFiles,cachedFiles,receivedBytes:receivedBytes+bytes,totalBytes});
  report();
  await downloadAsset(file,objects,{fetch:fetcher,progress,transferBytes:report,checked:true});
  completedFiles+=file.references;receivedBytes+=file.size;
 }
 onContentProgress({stage:'ready',totalFiles,completedFiles:totalFiles,cachedFiles:missing.size?cachedFiles:totalFiles,receivedBytes,totalBytes});
 return {root:content,revision:plan.revision,id:manifest.id,version:manifest.version,gameVersion:manifest.gameVersion,module:manifest.module,requiredDlcs:manifest.requiredDlcs,files};
}
export function validateContentCatalogIdentity(catalog){
 const manifest=validMapManifest({schema:1,id:catalog.id,version:catalog.version,gameVersion:catalog.gameVersion,module:catalog.module===undefined?'europe':catalog.module,requiredDlcs:catalog.requiredDlcs,
  files:catalog.packages.map(({name,size,sha256})=>({name,size,sha256}))});
 if(mapRevision(manifest)!==catalog.revision)throw Error('Version du catalogue incorrecte.');
}
export async function retireLegacyMapFiles({directory,documents,isRunning=async()=>false}){
 if(await isRunning())throw Error('Ferme ETS2 avant de déplacer les fichiers du serveur.');
 const registry=join(directory,'official-map-files.json');await plain(registry);
 if(!await exists(registry))return {retired:[],preserved:[]};
 const owned=JSON.parse(await readFile(registry,'utf8'));
 if(!owned||typeof owned!=='object'||Array.isArray(owned))throw Error('Ancien registre de cartes invalide.');
 const mod=join(documents,'Euro Truck Simulator 2','mod'),backup=join(directory,'content','legacy-imports');
 await plain(mod);await plain(join(directory,'content'));await mkdir(join(directory,'content'),{recursive:true});await plain(backup);await mkdir(backup,{recursive:true});
 const retired=[],preserved=[];
 for(const [name,expected] of Object.entries(owned)){
  if(!/^heavymp_[A-Za-z0-9_.-]+\.scs$/.test(name)||!/^[a-f0-9]{64}$/.test(expected))throw Error('Ancien paquet de contenu invalide.');
  const source=join(mod,name);await plain(source);
  if(!await exists(source)){delete owned[name];continue;}
  if(await hashFile(source)!==expected){preserved.push(name);continue;}
  const target=join(backup,expected+'-'+name);await plain(target);
  if(await exists(target)){if(await hashFile(target)!==expected)throw Error('La sauvegarde de migration a été modifiée.');}
  else await copyFile(source,target);
  if(await hashFile(target)!==expected)throw Error('Impossible de vérifier la sauvegarde de migration.');
  if(await isRunning())throw Error('Migration arrêtée : ETS2 a démarré.');
  if(await hashFile(source)!==expected){preserved.push(name);continue;}
  await unlink(source);delete owned[name];retired.push(name);
 }
 await plain(registry+'.tmp');await writeFile(registry+'.tmp',JSON.stringify(owned,null,2)+'\n');await rename(registry+'.tmp',registry);
 return {retired,preserved};
}
export async function prepareMap(plan,{directory,serverId,documents,gameRoot,fetch:fetcher=fetch,progress=()=>{}}){
 if(!plan)return null;if(!/^[a-z0-9_-]{1,32}$/.test(serverId??''))throw Error('Serveur de carte invalide.');const manifest=validMapManifest(plan.manifest);if(mapRevision(manifest)!==plan.revision)throw Error('Version de carte invalide.');
 for(const dlc of manifest.requiredDlcs)if(!await exists(join(gameRoot,dlc+'.scs')))throw Error('DLC requis pour cette carte : '+dlc);
 const root=resolve(directory),cache=join(root,'map-cache'),home=join(resolve(documents),activeGame().documents);
 await mkdir(root,{recursive:true});await plain(cache);await mkdir(cache,{recursive:true});await mkdir(home,{recursive:true});
 const files=[];for(const f of manifest.files){f.url=mapAssetUrl(f.url,plan.origin);progress('Vérification de la carte '+f.name+'…');files.push({file:f,path:await downloadAsset(f,cache,{fetch:fetcher,progress})});}
 const mod=join(home,'mod');await plain(mod);await mkdir(mod,{recursive:true});
 const wanted=new Map(files.map(({file,path},i)=>['heavymp_'+serverId+'_'+String(i).padStart(3,'0')+'_'+file.name,{file,path}]));
 const ownership=join(root,'official-map-files.json');let owned={};if(await exists(ownership))owned=JSON.parse(await readFile(ownership,'utf8'));
 if(!owned||typeof owned!=='object'||Array.isArray(owned))throw Error('Registre des fichiers de carte invalide.');
 for(const [name,{file,path}] of wanted){
  const target=join(mod,name);await plain(target);
  if(await exists(target)){
   const current=await hashFile(target);
   if(current===file.sha256){owned[name]=file.sha256;continue;}
   if(owned[name]!==current)throw Error('Le fichier '+name+' a été modifié : il est gardé.');
  }
  const temp=target+'.heavymp.tmp';await plain(temp);await copyFile(path,temp);await rename(temp,target);owned[name]=file.sha256;
 }
 // Personal mods and old map packages are left intact; only these IDs are activated.
 await plain(ownership);await plain(ownership+'.tmp');await writeFile(ownership+'.tmp',JSON.stringify(owned,null,2)+'\n');await rename(ownership+'.tmp',ownership);
 const packages=[...wanted.keys()].map(name=>name.replace(/\.scs$/i,''));
 await beginProfileMods({directory:root,documents,packages});
 return {home,revision:plan.revision,files:[...wanted.keys()],packages,id:manifest.id};
}

export async function launchMapSteam(plan,inventory,{arguments:args=[]}={}){
 if(!Array.isArray(args)||args.some(a=>!['-pure','-noworkshop','-nointro','-unlimitedlog'].includes(a)))throw Error('Options de contenu invalides.');
 const candidates=[...(inventory.steamPaths??[]),...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean).map(p=>join(p,'Steam'))];let steam;
 for(const directory of candidates){const path=join(directory,'steam.exe');if(await exists(path)){steam=path;break;}}if(!steam)throw Error('Steam est introuvable : impossible de lancer le jeu.');
 const child=spawn(steam,['-applaunch',activeGame().steamAppId,...args],{windowsHide:true,detached:true,stdio:'ignore'});await new Promise((yes,no)=>{child.once('spawn',yes);child.once('error',no);});child.unref();
}
export async function verifyMapLaunch(plan){
 const logfile=join(plan.home,'game.log.txt'),info=await stat(logfile);
 if(!Number.isFinite(plan.startedAt)||info.mtimeMs+1000<plan.startedAt)throw Error('Le journal ETS2 ne correspond pas au lancement actuel.');
 const text=await readFile(logfile,'utf8');
 if(/Command line:.*(?:-force_mods|-homedir)\b/i.test(text))throw Error('Retire -homedir et -force_mods des options de lancement Steam pour utiliser le dossier officiel.');
 const lines=text.split(/\r?\n/);
 const missing=plan.files.filter(name=>!lines.some(line=>/\[mod_package_manager\].*has been mounted/i.test(line)&&(line.includes(name)||line.includes('package_name: '+name.replace(/\.scs$/i,'' )+','))));
 if(missing.length)throw Error('ETS2 n’a pas confirmé la carte du serveur dans le profil chargé.');
}

export async function waitMapLaunch(plan,{isRunning,progress=()=>{},wait=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,timeout=180000}){
 const since=now();progress('Choisis ton profil ETS2 · en attente de la carte du serveur…');
 while(now()-since<timeout){
  if(!await isRunning())throw Error('ETS2 s’est fermé avant de charger la carte du serveur.');
  try{await verifyMapLaunch(plan);return;}catch(error){if(error.message?.includes('options de lancement Steam'))throw error;if(error.code&&error.code!=='ENOENT')throw error;}
  await wait(1000);
 }
 throw Error('Le profil n’a pas confirmé la carte du serveur. La synchro est en pause. Regarde game.log.txt.');
}
export {restoreProfileMods};
