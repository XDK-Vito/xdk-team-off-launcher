import {createHash, randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {access, cp, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, rmdir, symlink, unlink, writeFile} from 'node:fs/promises';
import {dirname, isAbsolute, join, parse, relative, resolve, sep} from 'node:path';

const folderName='HeavyMP Server Cache';
const markerName='heavy-mp-cache.json';
const markerContents='HeavyMP server cache v1\n';
const absolute=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const same=(left,right)=>absolute(left)===absolute(right);
const cacheTasks=new Map();

function cacheTask(userDirectory,work){
 const key=absolute(userDirectory);
 const next=(cacheTasks.get(key)??Promise.resolve()).catch(()=>{}).then(work);
 cacheTasks.set(key,next);
 return next.finally(()=>{if(cacheTasks.get(key)===next)cacheTasks.delete(key);});
}

async function info(path){
 try{return await lstat(path);}catch(error){if(error.code==='ENOENT')return null;throw error;}
}

async function isManaged(base){
 const path=join(base,markerName),marker=await info(path);
 return marker?.isFile()&&!marker.isSymbolicLink()&&marker.size===Buffer.byteLength(markerContents)&&
  await readFile(path,'utf8')===markerContents;
}

async function cacheStorage(userDirectory){
 const alias=join(userDirectory,'content');
 const entry=await info(alias);
 if(!entry||entry.isDirectory()&&!entry.isSymbolicLink())return {base:userDirectory};
 if(!entry.isSymbolicLink())throw Error('Dossier de cache invalide.');
 let target;
 try{target=await realpath(alias);}
 catch(error){
  if(error.code!=='ENOENT')throw error;
  try{target=await readlink(alias);}catch(failure){if(failure.code==='ENOENT')return {base:userDirectory};throw failure;}
  const base=dirname(target);
  if(!isAbsolute(target)||!same(target,join(base,'content'))||!same(base,join(dirname(base),folderName))){
   throw Error('Le lien du cache pointe hors du dossier du launcher.');
  }
  return {missing:target};
 }
 const base=dirname(target);
 if(!same(target,join(base,'content'))||!await isManaged(base)||!(await info(target))?.isDirectory())throw Error('Le lien du cache pointe hors du dossier du launcher.');
 return {base};
}

async function recoverCache(userDirectory){
 const {base,missing}=await cacheStorage(userDirectory);
 if(!missing)return base;
 try{await access(parse(missing).root);}catch{
  throw Error('Le disque du cache est introuvable. Rebranche-le ou choisis un autre dossier de cache dans Réglages.');
 }
 const previousBase=dirname(missing);
 if((await info(previousBase))?.isDirectory()&&same(await realpath(previousBase),previousBase)&&await isManaged(previousBase)){
  await mkdir(missing).catch(error=>{if(error.code!=='EEXIST')throw error;});
 }else{
  // Discard only the dangling alias. Cache downloads can rebuild the default directory.
  await unlink(join(userDirectory,'content')).catch(error=>{if(error.code!=='ENOENT')throw error;});
 }
 const restored=await cacheStorage(userDirectory);
 if(!restored.base)throw Error('Le dossier du cache a changé pendant la réparation. Choisis un dossier de cache dans Réglages.');
 return restored.base;
}

// Jusqu'à la 1.1.2, le cache était dans le dossier du launcher (xdk-team-off-launcher), mais le plugin du jeu lit les
// fichiers dans %APPDATA%\heavymp-launcher\content. On y déplace l'ancien cache (dossier ou lien vers un autre disque)
// s'il n'y en a pas encore. Sinon l'ancien reste en place, sans servir.
export function migrateCacheHome(oldHome,newHome){
 return cacheTask(newHome,async()=>{
  const from=join(oldHome,'content'),to=join(newHome,'content');
  if(same(from,to)||!await info(from)||await info(to))return false;
  await mkdir(newHome,{recursive:true});
  await rename(from,to);
  return true;
 });
}

export async function cacheBase(userDirectory){
 const {base}=await cacheStorage(userDirectory);
 return base??cacheTask(userDirectory,()=>recoverCache(userDirectory));
}

export async function cacheFolderLabel(userDirectory){
 const alias=join(userDirectory,'content');
 try{return join(await cacheBase(userDirectory),'content');}
 catch(error){
  if((await info(alias))?.isSymbolicLink()){
   const target=await readlink(alias);
   if(isAbsolute(target))return target;
  }
  throw error;
 }
}

async function tree(root){
 const records=[];
 async function scan(inside){
  for(const entry of await readdir(join(root,inside),{withFileTypes:true})){
   const rel=join(inside,entry.name);
   if(entry.isDirectory()&&!entry.isSymbolicLink())await scan(rel);
   else if(entry.isFile()&&!entry.isSymbolicLink()){
    const file=await lstat(join(root,rel));
    if(!file.isFile()||file.isSymbolicLink())throw Error('Fichier inattendu dans le cache.');
    records.push({rel,size:file.size});
   }else throw Error('Le cache contient un lien ou un fichier non pris en charge.');
  }
 }
 await scan('');
 return records;
}

async function digest(path){
 const hash=createHash('sha256');
 for await(const bytes of createReadStream(path))hash.update(bytes);
 return hash.digest('hex');
}

function contains(root,path){
 const distance=relative(absolute(root),absolute(path));
 return distance===''||(!isAbsolute(distance)&&distance!=='..'&&!distance.startsWith('..'+sep));
}

async function removeVerifiedCopy(path,expectedParent){
 if(!same(dirname(path),expectedParent)||!same(await realpath(path),path)){
  throw Error('L’ancien dossier du cache a changé pendant le déplacement.');
 }
 await rm(path,{recursive:true});
}

export function moveServerCache(userDirectory,pickedFolder,options){
 return cacheTask(userDirectory,()=>moveCache(userDirectory,pickedFolder,options));
}

async function moveCache(userDirectory,pickedFolder,{progress=()=>{}}={}){
 const {base:oldBase}=await cacheStorage(userDirectory);
 const oldContent=oldBase&&join(oldBase,'content'),alias=join(userDirectory,'content');
 const parent=await realpath(pickedFolder);
 const destinationBase=join(parent,folderName);
 const destination=join(destinationBase,'content');
 if(oldBase&&same(oldBase,destinationBase))return {path:destination};
 if(same(destination,alias)||oldContent&&(contains(oldContent,destination)||contains(destination,oldContent))){
  throw Error('Choisis un dossier en dehors du cache actuel.');
 }
 await mkdir(destinationBase,{recursive:true});
 if(!same(await realpath(destinationBase),destinationBase))throw Error('Choisis un vrai dossier pour le cache des serveurs.');
 const marker=join(destinationBase,markerName);
 const oldMarker=await info(marker);
 if(oldMarker){
  if(!await isManaged(destinationBase))throw Error('Ce dossier contient déjà d’autres fichiers.');
 }else{
  if((await readdir(destinationBase)).length)throw Error('Ce dossier contient déjà d’autres fichiers.');
  await writeFile(marker,markerContents,{flag:'wx'});
 }
 if(await info(destination))throw Error('Ce dossier contient déjà un cache de serveur. Choisis un autre dossier.');
 const suffix=randomBytes(8).toString('hex');
 const scratch=join(destinationBase,'.moving-'+suffix);
 const nextAlias=join(userDirectory,'.next-cache-'+suffix);
 const previousAlias=join(userDirectory,'.previous-cache-'+suffix);
 const hadAlias=Boolean(await info(alias));
 try{
  const cachedFiles=hadAlias&&oldContent?await tree(oldContent):[];
  const total=cachedFiles.reduce((sum,file)=>sum+file.size,0);
  await mkdir(scratch);
  let copied=0;
  for(const file of cachedFiles){
   const input=join(oldContent,file.rel),output=join(scratch,file.rel);
   progress(copied,total);
   await mkdir(dirname(output),{recursive:true});
   await cp(input,output,{force:false,errorOnExist:true});
   if((await lstat(output)).size!==file.size||await digest(output)!==await digest(input))throw Error('Un fichier serveur copié n’a pas pu être vérifié.');
   copied+=file.size;
  }
  await rename(scratch,destination);
  await symlink(destination,nextAlias,process.platform==='win32'?'junction':'dir');
  if(hadAlias)await rename(alias,previousAlias);
  try{await rename(nextAlias,alias);}
  catch(error){if(hadAlias)await rename(previousAlias,alias);throw error;}
 }catch(error){
  await unlink(nextAlias).catch(()=>{});
  // Preserve a complete destination if an interrupted move needs recovery.
  throw error;
 }
 let oldCopy=null;
 if(hadAlias){
  try{
   if(!oldBase)await unlink(previousAlias);
   else if(same(oldBase,userDirectory))await removeVerifiedCopy(previousAlias,userDirectory);
   else{
    if(!same(await realpath(previousAlias),oldContent))throw Error('L’ancien lien du cache a changé.');
    if(process.platform==='win32')await rmdir(previousAlias);
    else await unlink(previousAlias);
    await removeVerifiedCopy(oldContent,oldBase);
   }
  }catch{oldCopy=oldBase&&!same(oldBase,userDirectory)?oldContent:previousAlias;}
 }
 return {path:destination,oldCopy};
}
