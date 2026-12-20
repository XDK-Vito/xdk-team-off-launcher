import {createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {mkdir,readFile,writeFile,rename,readdir,lstat,unlink} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';

// Public ScsC container format, independently implemented with Node primitives.
// Reference: https://github.com/Trucky/sii-decrypt-ts/blob/main/src/decryptor.ts
const KEY=Buffer.from('2a5fcb1791d22fb60245b3d8369ed0b2c27371563fbf1f3c9edf6b11825a5d0a','hex');
const MAX=4*1024*1024;
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
async function exists(file){try{await lstat(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
export function profileFromGameLog(line){
 const name=/\s:\s+New profile selected: '(.*)'\s*$/.exec(line)?.[1];
 if(name!==undefined)return {id:Buffer.from(name,'utf8').toString('hex')};
 const save=/\s:\s+Loading save\..*\/home\/(profiles|steam_profiles)\/((?:[0-9a-f]{2}){1,128})\/save\//i.exec(line);
 return save?{area:save[1].toLowerCase(),id:save[2].toLowerCase()}:null;
}

export function decodeProfile(bytes){
 if(bytes.length>MAX)throw Error('Profil ETS2 trop volumineux.');
 let data=bytes;
 if(bytes.toString('ascii',0,4)==='ScsC'){
  if(bytes.length<72||(bytes.length-56)%16)throw Error('Profil ETS2 invalide.');
  const cipher=createDecipheriv('aes-256-cbc',KEY,bytes.subarray(36,52));
  data=inflateSync(Buffer.concat([cipher.update(bytes.subarray(56)),cipher.final()]),{maxOutputLength:MAX});
  if(data.length!==bytes.readUInt32LE(52))throw Error('Taille du profil ETS2 incorrecte.');
 }
 if(data.toString('ascii',0,8)!=='SiiNunit')throw Error('Format de profil ETS2 non pris en charge. Lancement annulé pour garder ta liste de mods.');
 const text=data.toString('utf8');
 if(!Buffer.from(text,'utf8').equals(data))throw Error('Encodage du profil ETS2 invalide.');
 return text;
}
export function profileMods(text){
 const lines=text.split(/\r?\n/),counts=lines.filter(s=>/^[ \t]*active_mods[ \t]*:/.test(s));
 if(counts.length!==1)throw Error('Liste des mods du profil ETS2 ambiguë.');
 const m=/^[ \t]*active_mods[ \t]*:[ \t]*(\d+)[ \t]*$/.exec(counts[0]);
 if(!m||Number(m[1])>4096)throw Error('Nombre de mods invalide dans le profil ETS2.');
 const rows=lines.filter(s=>/^[ \t]*active_mods[ \t]*\[/.test(s)),result=[];
 for(const row of rows){
  const r=/^[ \t]*active_mods[ \t]*\[(\d+)\][ \t]*:[ \t]*("(?:[^"\\\r\n]|\\.)*")[ \t]*$/.exec(row);
  if(!r||Number(r[1])!==result.length)throw Error('Ordre des mods du profil ETS2 invalide.');
  result.push(r[2]);
 }
 if(result.length!==Number(m[1]))throw Error('Liste des mods du profil ETS2 incomplète.');
 return result;
}
export function withProfileMods(text,mods){
 profileMods(text);
 if(!Array.isArray(mods)||mods.length>4096||mods.some(s=>!/^"(?:[^"\\\r\n]|\\.)*"$/.test(s)))throw Error('Choix de mods invalide.');
 const newline=text.includes('\r\n')?'\r\n':'\n',lines=text.split(/\r?\n/),result=[];
 for(const line of lines){
  if(/^[ \t]*active_mods[ \t]*:/.test(line)){
   const indent=/^[ \t]*/.exec(line)[0];result.push(indent+'active_mods: '+mods.length);
   mods.forEach((value,i)=>result.push(indent+'active_mods['+i+']: '+value));
  }else if(!/^[ \t]*active_mods[ \t]*\[/.test(line))result.push(line);
 }
 const patched=result.join(newline);if(!same(profileMods(patched),mods))throw Error('Impossible de vérifier le choix des mods.');
 return patched;
}
async function atomic(file,bytes){
 const temp=file+'.heavymp-'+randomBytes(6).toString('hex')+'.tmp';
 try{await writeFile(temp,bytes,{flag:'wx'});await rename(temp,file);}
 catch(error){await unlink(temp).catch(()=>{});throw error;}
}
const sessionPath=directory=>join(resolve(directory),'official-mod-session.json');
const homePath=documents=>join(resolve(documents),'Euro Truck Simulator 2');

// Read the engine's map identifier from local and Steam Cloud career metadata.
// Unknown formats remain unknown so the launcher never claims a career is absent
// just because it could not inspect a profile.
export async function hasMapCareer(documents,module,{requireSave=false}={}){
 const expected=`/map/${module}.mbd`;
 let unknown=false;
 for(const folder of ['profiles','steam_profiles']){
  const root=join(homePath(documents),folder);
  try{
   if(!(await lstat(root)).isDirectory()){unknown=true;continue;}
   for(const item of await readdir(root,{withFileTypes:true})){
    if(!/^(?:[A-Fa-f0-9]{2}){1,128}$/.test(item.name))continue;
    try{
     if(!item.isDirectory()){unknown||=item.isSymbolicLink();continue;}
     const file=join(root,item.name,'profile.sii'),info=await lstat(file);
     if(!info.isFile()||info.size>MAX){unknown=true;continue;}
     const text=decodeProfile(await readFile(file));
     const paths=[...text.matchAll(/^[ \t]*map_path[ \t]*:[ \t]*"([^"\r\n]+)"[ \t]*$/gm)];
     if(paths.length!==1){unknown=true;continue;}
     if(paths[0][1].toLowerCase()!==expected)continue;
     if(!requireSave)return true;
     const save=join(root,item.name,'save');
     if(!await exists(save)){unknown||=folder==='steam_profiles';continue;}
     if(!(await lstat(save)).isDirectory()){unknown=true;continue;}
     for(const slot of await readdir(save,{withFileTypes:true})){
      if(slot.isSymbolicLink()){unknown=true;continue;}
      if(!slot.isDirectory())continue;
      const game=join(save,slot.name,'game.sii');
      if(!await exists(game))continue;
      if((await lstat(game)).isFile())return true;
      unknown=true;
     }
     // Steam profiles may keep their saves outside Documents.
     unknown||=folder==='steam_profiles';
    }catch{unknown=true;}
   }
  }catch(error){if(error.code!=='ENOENT')unknown=true;}
 }
 return unknown?null:false;
}

function profilePath(home,relative){
 if(!/^(profiles|steam_profiles)\/[A-Fa-f0-9]{2,256}\/profile\.sii$/.test(relative))throw Error('Journal du launcher : chemin de profil invalide.');
 const file=resolve(home,...relative.split('/'));
 if(!file.startsWith(resolve(home)+sep))throw Error('Chemin de profil hors du dossier officiel.');
 return file;
}
export async function restoreProfileMods({directory,documents}){
 const file=sessionPath(directory);if(!await exists(file))return false;
 const data=JSON.parse(await readFile(file,'utf8')),home=homePath(documents);
 if(data.schema!==1||!/^[a-f0-9]{32}$/.test(data.id??'')||resolve(data.home)!==home||!Array.isArray(data.entries)||data.entries.length>128)throw Error('Journal de restauration du launcher incompatible.');
 for(let i=0;i<data.entries.length;i++){
  const entry=data.entries[i];if(entry.restored)continue;
  const target=profilePath(home,entry.relative);
  if(!await exists(target)){entry.restored=true;await atomic(file,JSON.stringify(data));continue;}
  if(!(await lstat(target)).isFile())throw Error('Restauration du profil refusée : fichier inattendu.');
  const current=await readFile(target);
  if(hash(current)===entry.originalHash){entry.restored=true;await atomic(file,JSON.stringify(data));continue;}
  const text=decodeProfile(current),mods=profileMods(text);
  if(!same(mods,entry.originalMods)&&!same(mods,data.mods))throw Error('Ta liste de mods a changé. La remise en place auto est en pause pour garder tes choix.');
  if(!same(mods,entry.originalMods)){
   // Unchanged session metadata: restore original encrypted bytes exactly.
   if(hash(current)===entry.patchedHash){
    const original=await readFile(join(resolve(directory),'profile-mod-backups',data.id,String(i)+'.sii'));
    if(hash(original)!==entry.originalHash)throw Error('Sauvegarde des infos du profil invalide.');
    await atomic(target,original);
   }else{
    // ETS2 saved progress: restore ONLY active_mods, never roll back profile/game progress.
    await atomic(target,withProfileMods(text,entry.originalMods));
   }
  }
  entry.restored=true;await atomic(file,JSON.stringify(data));
 }
 await unlink(file);return true;
}
// Caller must check that ETS2 is stopped before begin OR restore.
export async function beginProfileMods({directory,documents,packages}){
 const home=homePath(documents);
 await mkdir(resolve(directory),{recursive:true});
 await restoreProfileMods({directory,documents});
 if(!Array.isArray(packages)||!packages.length||packages.length>32||packages.some(p=>!/^heavymp_[a-z0-9_-]+_[0-9]{3}_[A-Za-z0-9._-]+$/.test(p)))throw Error('Paquets officiels du launcher invalides.');
 const mods=packages.map(p=>JSON.stringify(p+'|HeavyMP'));
 const entries=[],writes=[];
 // Preflight ALL profiles before changing any metadata.
 for(const folder of ['profiles','steam_profiles']){
  const root=join(home,folder);if(!await exists(root))continue;
  if((await lstat(root)).isSymbolicLink())throw Error('Le dossier du profil contient un lien. Le choix auto est arrêté.');
  for(const item of await readdir(root,{withFileTypes:true})){
   if(!/^(?:[A-Fa-f0-9]{2}){1,128}$/.test(item.name)||!item.isDirectory())continue;
   const relative=folder+'/'+item.name+'/profile.sii',file=profilePath(home,relative);
   if(!await exists(file))continue;if(!(await lstat(file)).isFile())throw Error('Fichier de profil inattendu.');
   const original=await readFile(file),text=decodeProfile(original),originalMods=profileMods(text),patched=Buffer.from(withProfileMods(text,mods));
   entries.push({relative,originalHash:hash(original),patchedHash:hash(patched),originalMods,restored:false});
   writes.push({file,original,patched});
   if(entries.length>128)throw Error('Trop de profils ETS2 pour préparer la session.');
  }
 }
 if(!entries.length)throw Error('Aucun profil ETS2 local compatible dans Documents.');
 const id=randomBytes(16).toString('hex'),backup=join(resolve(directory),'profile-mod-backups',id);
 await mkdir(backup,{recursive:true});
 for(let i=0;i<writes.length;i++)await writeFile(join(backup,String(i)+'.sii'),writes[i].original,{flag:'wx'});
 await atomic(sessionPath(directory),JSON.stringify({schema:1,id,home,mods,entries}));
 try{for(const row of writes)await atomic(row.file,row.patched);}
 catch(error){await restoreProfileMods({directory,documents});throw error;}
 return {count:entries.length};
}
