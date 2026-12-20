import {mkdir,lstat,writeFile,rename,unlink,readFile,realpath,open,readdir} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {join,relative,isAbsolute,resolve} from 'node:path';
import {prepareContentObjects,validateContentCatalogIdentity} from './content.mjs';

export const CONTENT_SCHEMA=1;
// Addresses/ABI are implemented in native/heavymp_content.cpp and restricted to
// this exact binary. A successful native receipt is still required each launch.
export const CONTENT_ADAPTERS=Object.freeze({
 'a94f930a4321ec4f1e984e4550b72667af50e8ae0a0cb9057c22dfa69755c485':Object.freeze({id:'ets2-1.62.4.2-direct-v1',receiptRequired:true}),
 // American Truck Simulator 1.62.3.2 (beta): same engine, addresses translated in the native plugin.
 '5b464cd13bfe4a1602de1bb9fdad8ef23f2b7a371ae48e9bfcb3634f326291c0':Object.freeze({id:'ats-1.62.3.2-direct-v1',receiptRequired:true})
});
const serverPattern=/^[a-z0-9_-]{1,32}$/;
const digestPattern=/^[a-f0-9]{64}$/;

async function regularDirectory(path){
 try{const s=await lstat(path);if(s.isSymbolicLink()||!s.isDirectory())throw Error('Dossier de contenu invalide.');}
 catch(e){if(e.code!=='ENOENT')throw e;await mkdir(path);}
}
async function isDirectory(path){
 try{
  const info=await lstat(path);
  if(!info.isDirectory()||info.isSymbolicLink())throw Error('Dossier de cache invalide.');
  return true;
 }catch(e){if(e.code==='ENOENT')return false;throw e;}
}
async function readCacheJson(path,limit){
 try{
  const info=await lstat(path);
  if(!info.isFile()||info.isSymbolicLink()||info.size>limit)throw Error('Fichier de cache serveur invalide.');
  return JSON.parse(await readFile(path,'utf8'));
 }catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function serverPaths(directory,serverId){
 if(!serverPattern.test(serverId??''))throw Error('Serveur de contenu invalide.');
 const root=resolve(directory,'content'),servers=join(root,'servers'),server=join(servers,serverId);
 return {root,servers,server};
}
async function readCacheState(directory,serverId){
 const {root,servers,server}=serverPaths(directory,serverId);
 for(const path of [root,servers,server])if(!await isDirectory(path))return null;
 const pointer=join(server,'current.json');
 const current=await readCacheJson(pointer,64*1024);
 if(!current)return null;
 const removed=current.removed??[];
 if(current.schema!==CONTENT_SCHEMA||!digestPattern.test(current.revision??'')||!Array.isArray(removed)||removed.length>256||removed.some(value=>!digestPattern.test(value)))throw Error('Version du cache serveur invalide.');
 const revisions=join(server,'revisions'),folder=join(revisions,current.revision);
 if(!await isDirectory(revisions)||!await isDirectory(folder))throw Error('Version du cache serveur manquante.');
 const catalog=await readCacheJson(join(folder,'manifest.json'),256*1024);
 if(catalog?.serverId!==serverId||catalog.revision!==current.revision)throw Error('La version du cache serveur ne correspond pas à la liste des fichiers.');
 validateContentCatalogIdentity(catalog);
 return {root,servers,server,pointer,folder,catalog,removed:new Set(removed)};
}
async function cachedObject(root,file){
 const dir=join(root,'objects');
 if(!await isDirectory(dir))return null;
 const path=join(dir,file.sha256+'.scs');
 try{
  const info=await lstat(path);
  return info.isFile()&&!info.isSymbolicLink()&&info.size===file.size?path:null;
 }catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function atomicJson(path,value){
 const tmp=path+'.'+randomBytes(8).toString('hex')+'.tmp';
 try{await writeFile(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});await rename(tmp,path);}
 finally{await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
}
function catalogValue(content,serverId){
 return {schema:CONTENT_SCHEMA,serverId,revision:content.revision,id:content.id,version:content.version,gameVersion:content.gameVersion,
  module:content.module,requiredDlcs:content.requiredDlcs,
  // Order is meaningful and must not be sorted by name or digest.
  packages:content.files.map((file,order)=>({order,name:file.name,size:file.size,sha256:file.sha256,object:'objects/'+file.sha256+'.scs'}))};
}

async function cleanSupersededFiles(directory,serverId,previous,catalog){
 const retained=new Set(catalog.packages.map(file=>file.sha256));
 for(const entry of await readdir(previous.servers,{withFileTypes:true})){
  if(entry.name===serverId||!entry.isDirectory()||!serverPattern.test(entry.name))continue;
  const other=await readCacheState(directory,entry.name);
  for(const file of other?.catalog.packages??[]){
   if(!other.removed.has(file.sha256))retained.add(file.sha256);
  }
 }
 for(const file of previous.catalog.packages){
  if(retained.has(file.sha256))continue;
  const stale=await cachedObject(previous.root,file);
  if(stale)await unlink(stale);
  retained.add(file.sha256);
 }
}

export async function stageServerContent(plan,{serverId,...options}){
 if(!serverPattern.test(serverId??''))throw Error('Serveur de contenu invalide.');
 const previous=plan?await readCacheState(options.directory,serverId):null;
 const content=await prepareContentObjects(plan,{...options,removed:[...(previous?.removed??[])]});if(!content)return null;
 const servers=join(content.root,'servers');await regularDirectory(servers);
 const server=join(servers,serverId);await regularDirectory(server);
 const revisions=join(server,'revisions');await regularDirectory(revisions);
 const revision=join(revisions,content.revision);await regularDirectory(revision);
 const catalog=catalogValue(content,serverId),catalogPath=join(revision,'manifest.json');
 await atomicJson(catalogPath,catalog);
 // The pointer is changed only after all objects are verified and the immutable
 // revision description has been written. A failed update keeps the old pointer.
 await atomicJson(join(server,'current.json'),{schema:CONTENT_SCHEMA,revision:content.revision});
 if(options.download!==false&&previous&&previous.catalog.revision!==content.revision){
  // An unreadable catalog may still reference the old files.
  await cleanSupersededFiles(options.directory,serverId,previous,catalog).catch(()=>{});
 }
 return {root:content.root,catalogPath,catalog};
}

export async function cachedContentRevision(directory,serverId){
 try{
  const cache=await listServerCache(directory,serverId);
  return cache?.files.every(file=>file.cached)?cache.revision:null;
 }catch{return null;}
}

export async function listServerCache(directory,serverId){
 const state=await readCacheState(directory,serverId);
 if(!state)return null;
 const files=await Promise.all(state.catalog.packages.map(async file=>{
  const available=Boolean(await cachedObject(state.root,file));
  return {name:file.name,size:file.size,sha256:file.sha256,cached:available&&!state.removed.has(file.sha256),available};
 }));
 return {revision:state.catalog.revision,files};
}

export async function serverCacheFolder(directory,serverId){
 const {root,servers,server}=serverPaths(directory,serverId);
 for(const path of [root,servers,server])await regularDirectory(path);
 return server;
}

export async function serverCacheFile(directory,serverId,digest){
 const state=await readCacheState(directory,serverId);
 const file=state?.catalog.packages.find(item=>item.sha256===digest);
 return file&&!state.removed.has(digest)?cachedObject(state.root,file):null;
}

export async function removeServerCacheFile(directory,serverId,digest){
 const state=await readCacheState(directory,serverId);
 const file=state?.catalog.packages.find(item=>item.sha256===digest);
 if(!file)throw Error('Ce fichier n’est pas dans le cache du serveur.');
 const path=state.removed.has(digest)?null:await cachedObject(state.root,file);
 if(!path)return {keptShared:false};
 let keptShared=false;
 for(const entry of await readdir(state.servers,{withFileTypes:true})){
  if(entry.name===serverId||!entry.isDirectory()||!serverPattern.test(entry.name))continue;
  const other=await readCacheState(directory,entry.name);
  if(other&&!other.removed.has(digest)&&other.catalog.packages.some(item=>item.sha256===digest)){
   keptShared=true;
   break;
  }
 }
 if(!keptShared)await unlink(path);
 state.removed.add(digest);
 await atomicJson(state.pointer,{schema:CONTENT_SCHEMA,revision:state.catalog.revision,removed:[...state.removed]});
 return {keptShared};
}

export async function verifyContentCatalog(root,catalog){
 if(!catalog||catalog.schema!==CONTENT_SCHEMA||!serverPattern.test(catalog.serverId??'')||!digestPattern.test(catalog.revision??'')||
    !Array.isArray(catalog.packages)||!catalog.packages.length||catalog.packages.length>256)throw Error('Catalogue de contenu invalide.');
 validateContentCatalogIdentity(catalog);
 const canonical=await realpath(root),objects=join(canonical,'objects');
 if((await lstat(objects)).isSymbolicLink())throw Error('Le magasin de contenu contient un lien inattendu.');
 const files=[];
 for(const [order,p] of catalog.packages.entries()){
  if(p.order!==order||!digestPattern.test(p.sha256??'')||p.object!=='objects/'+p.sha256+'.scs'||!Number.isSafeInteger(p.size)||p.size<22||p.size>8*1024**3)throw Error('Paquet du catalogue invalide.');
  const path=join(canonical,'objects',p.sha256+'.scs'),info=await lstat(path);
  if(info.isSymbolicLink()||!info.isFile()||info.size!==p.size)throw Error('Objet de contenu invalide.');
  const actual=await realpath(path),rel=relative(canonical,actual);
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('..\\')||rel.startsWith('../'))throw Error('Objet hors du magasin de contenu.');
  const file=await open(actual,'r');
  try{
   const h=createHash('sha256');for await(const chunk of file.createReadStream({autoClose:false}))h.update(chunk);
   if(h.digest('hex')!==p.sha256)throw Error('Fichier de contenu abîmé (vérification échouée).');
  }finally{await file.close();}
  files.push({order,name:p.name,path:actual,sha256:p.sha256,size:p.size});
 }
 return files;
}

export function contentAdapter(executableSha256){
 const adapter=CONTENT_ADAPTERS[executableSha256];
 if(!adapter)throw Error('Le launcher ne reconnaît pas ce fichier .exe d’ETS2. Tes mods et profils n’ont pas été touchés.');
 return adapter;
}

// Native sessions will use an explicit receipt, never a successful download or
// a generic "mounted" line as proof that personal content was excluded.
export function verifyContentReceipt(receipt,request,{now=Date.now()}={}){
 if(!receipt||!request||request.schema!==CONTENT_SCHEMA||!Number.isInteger(request.pid)||request.pid<=0||
    !Number.isSafeInteger(request.processCreated)||request.processCreated<=0||!Number.isSafeInteger(request.createdAt)||!Number.isSafeInteger(request.expiresAt)||
    request.createdAt>now||now>request.expiresAt||request.expiresAt-request.createdAt>60000||request.expiresAt<=request.createdAt||
    !/^[a-f0-9]{32}$/.test(request.nonce??'')||!digestPattern.test(request.revision??'')||
    !Array.isArray(request.packages)||!request.packages.length||request.packages.length>256||request.packages.some(p=>!digestPattern.test(p.sha256??''))||
    receipt.schema!==CONTENT_SCHEMA||receipt.pid!==request.pid||receipt.processCreated!==request.processCreated||receipt.nonce!==request.nonce||
    receipt.revision!==request.revision||receipt.status!=='mounted'||receipt.personalModsBlocked!==true||receipt.workshopBlocked!==true||
    !Array.isArray(receipt.mounted)||receipt.mounted.length!==request.packages.length||
    receipt.mounted.some((p,i)=>p.order!==i||p.sha256!==request.packages[i].sha256))throw Error('Confirmation du jeu manquante ou invalide.');
 return true;
}

export async function readServerContent(directory,serverId){
 if(!serverPattern.test(serverId??''))throw Error('Serveur de contenu invalide.');
 const root=resolve(directory,'content'),servers=join(root,'servers'),server=join(servers,serverId),revisions=join(server,'revisions');
 for(const p of [root,servers,server,revisions]){const s=await lstat(p);if(s.isSymbolicLink()||!s.isDirectory())throw Error('Dossier du catalogue invalide.');}
 const current=JSON.parse(await readFile(join(server,'current.json'),'utf8'));
 if(current.schema!==CONTENT_SCHEMA||!digestPattern.test(current.revision??''))throw Error('Version installée invalide.');
 const revision=join(revisions,current.revision);if((await lstat(revision)).isSymbolicLink())throw Error('Dossier de version invalide.');
 const catalog=JSON.parse(await readFile(join(revision,'manifest.json'),'utf8'));
 if(catalog.serverId!==serverId||catalog.revision!==current.revision)throw Error('Le catalogue ne correspond pas à la version installée.');
 const files=await verifyContentCatalog(root,catalog);
 return {root,catalog,files};
}
