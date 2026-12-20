import {createHash,randomUUID} from 'node:crypto';
import {constants, createReadStream, createWriteStream} from 'node:fs';
import {copyFile, link, lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rmdir, statfs, unlink, writeFile} from 'node:fs/promises';
import {basename, join, resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import yazl from 'yazl';
import {MAX_MOD_METADATA, modEntryPath, optionalArchiveMetadata} from './optional-mod-archive.mjs';
import {steamLibraries} from './game.mjs';
import {decodeProfile, profileFromGameLog, profileMods} from './profile-mods.mjs';

// Les gros packs graphiques du Workshop (Mega Realistic Weather & Graphics : 13 Go) doivent passer.
const MAX_OPTIONAL_ARCHIVE_GIB = 32;
const MAX_OPTIONAL_ARCHIVE_BYTES = MAX_OPTIONAL_ARCHIVE_GIB * 1024 ** 3;
const archiveSelectionError = `Choisis un vrai fichier de mod .scs ou .zip de ${MAX_OPTIONAL_ARCHIVE_GIB} Go maximum.`;
const archiveName = /\.(?:scs|zip)$/i;
const decode = bytes => new TextDecoder('utf8', {fatal: true}).decode(bytes);
const missing = error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
};

async function metadataFile(path) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > MAX_MOD_METADATA) throw Error('Fichier d’infos du mod ETS2 invalide.');
  return readFile(path);
}

function siiUnits(bytes, unitName) {
  const text = decode(bytes).replace(/"(?:[^"\\\r\n]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|#[^\r\n]*/g,
    match => match.startsWith('"') ? match : ' ');
  const units = [];
  const unit = new RegExp('(?:^|[\\s{])' + unitName + '\\s*:\\s*[^\\s{}]+\\s*\\{([^{}]*)\\}', 'g');
  for (const match of text.matchAll(unit)) {
    const fields = new Map();
    const assignment = /([a-z_][a-z_0-9]*)(\[\s*\d*\s*\])?\s*:\s*("(?:[^"\\\r\n]|\\.)*"|[^\s{}"]+)/g;
    for (const field of match[1].matchAll(assignment)) {
      const key = field[1] + (field[2] ? '[]' : '');
      const values = fields.get(key) ?? [];
      let value = field[3];
      if (value.startsWith('"')) value = value.slice(1, -1);
      values.push({value, quoted: field[3].startsWith('"')});
      fields.set(key, values);
    }
    units.push(fields);
  }
  return units;
}

function values(unit, key) {
  return (unit.get(key) ?? []).map(field => field.value);
}

function matchingVersion(pattern, gameVersion) {
  const expected = /^\d+(?:\.\d+){1,3}(?:\.\*|s)?$/.test(pattern) && pattern.replace(/s$/, '');
  return expected && (expected.endsWith('.*') ?
    gameVersion.startsWith(expected.slice(0, -1)) : gameVersion.replace(/s$/, '') === expected);
}

export function workshopPackageName(bytes, gameVersion) {
  const units = siiUnits(bytes, 'package_version_info');
  const candidates = units.map(unit => ({
    names: values(unit, 'package_name'),
    versions: values(unit, 'compatible_versions[]'),
    informational: values(unit, 'informational').includes('true'),
  }));
  const specific = candidates.filter(unit => unit.versions.some(version => matchingVersion(version, gameVersion)));
  const compatible = specific.length ? specific : candidates.filter(unit => !unit.versions.length);
  const choice = compatible[0];
  if (compatible.length !== 1 || choice.informational || choice.names.length !== 1 ||
      !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,119}$/u.test(choice.names[0]) || /[ .]$/.test(choice.names[0])) {
    throw Error('Ce mod du Workshop n’a pas de paquet clair pour ta version du jeu.');
  }
  return choice.names[0];
}

async function requireOptional(bytes, gameVersion, gameRoot) {
  const [manifest, extra] = siiUnits(bytes, 'mod_package');
  const flag = manifest?.get('mp_mod_optional');
  if (!flag || extra || flag.length !== 1 || flag[0].value !== 'true' || flag[0].quoted) {
    throw Error('Le manifest doit contenir mp_mod_optional: true.');
  }
  if ([...values(manifest, 'category[]'), ...values(manifest, 'category')].some(category => category.toLowerCase() === 'map')) {
    throw Error('Les mods de carte ne peuvent pas être optionnels.');
  }
  const versions = values(manifest, 'compatible_versions[]');
  if (versions.length && !versions.some(version => matchingVersion(version, gameVersion))) {
    throw Error('Le mod est marqué incompatible avec cette version du jeu.');
  }
  for (const dlc of values(manifest, 'dlc_dependencies[]')) {
    if (!/^dlc_[a-z0-9_]{1,80}$/.test(dlc) ||
        !(await lstat(join(gameRoot, dlc + '.scs')).catch(missing))?.isFile()) {
      throw Error('Le mod demande un DLC d’ETS2 que tu n’as pas.');
    }
  }
}

async function directoryArchive(source, target) {
  const zip = new yazl.ZipFile();
  const entries = new Set();
  let bytes = 0;
  async function add(folder, prefix = '') {
    for (const item of await readdir(folder, {withFileTypes: true})) {
      const name = prefix + item.name;
      const key = modEntryPath(name);
      if (entries.has(key) || entries.size >= 100_000) throw Error('Dossier du mod invalide.');
      entries.add(key);
      const file = join(folder, item.name);
      const stat = await lstat(file);
      if (stat.isDirectory()) await add(file, name + '/');
      else if (stat.isFile()) {
        bytes += stat.size;
        if (bytes > MAX_OPTIONAL_ARCHIVE_BYTES) throw Error(`Le mod dépasse ${MAX_OPTIONAL_ARCHIVE_GIB} Go.`);
        zip.addFile(file, name, {compress: false});
      } else throw Error('Le mod contient un lien ou un fichier spécial.');
    }
  }
  const output = pipeline(zip.outputStream, createWriteStream(target, {flags: 'wx'}));
  const onError = error => zip.outputStream.destroy(error);
  zip.on('error', onError);
  try {
    await Promise.all([output, (async () => {
      await add(source);
      zip.end();
    })()]);
  } catch (error) {
    onError(error);
    await output.catch(() => {});
    throw error;
  }
}

async function contentPackage(selected, gameVersion) {
  const item = await lstat(selected);
  if (!item.isDirectory()) return selected;
  const versions = await metadataFile(join(selected, 'versions.sii')).catch(missing);
  if (!versions) return selected;
  const name = workshopPackageName(versions, gameVersion);
  const choices = [];
  for (const extension of ['', '.zip', '.scs']) {
    const path = join(selected, name + extension);
    if (await lstat(path).catch(missing)) choices.push(path);
  }
  if (choices.length !== 1) throw Error('La version Workshop choisie manque ou n’est pas claire.');
  return choices[0];
}

async function modParts(source, gameRoot) {
  if (!(await lstat(source)).isDirectory()) return null;
  const parts = [];
  const names = new Set();
  for (const entry of await readdir(source, {withFileTypes: true})) {
    const match = /^(base|dlc_[a-z0-9_]+)(?:\.(?:zip|scs))?$/i.exec(entry.name);
    if (!match || (!entry.isDirectory() && !archiveName.test(entry.name))) continue;
    const name = match[1].toLowerCase();
    if (names.has(name) || entry.isSymbolicLink()) throw Error('Le mod a des parties invalides ou en double.');
    names.add(name);
    if (name === 'base' || (await lstat(join(gameRoot, name + '.scs')).catch(missing))?.isFile()) {
      parts.push({name, path: join(source, entry.name)});
    }
  }
  if (!names.size) return null;
  if (!names.has('base') || !parts.some(part => part.name === 'base')) throw Error('Il manque le paquet de base du mod.');
  return parts.sort((a, b) => a.name.localeCompare(b.name)).map(part => part.path);
}

async function storePackage(source, temp, objects, {expectManifest, gameRoot, gameVersion}) {
  const stat = await lstat(source);
  if (stat.isDirectory()) await directoryArchive(source, temp);
  else {
    if (!stat.isFile() || !archiveName.test(source) || stat.size > MAX_OPTIONAL_ARCHIVE_BYTES) {
      throw Error(archiveSelectionError);
    }
    await copyFile(source, temp, constants.COPYFILE_EXCL);
  }
  const {size} = await lstat(temp);
  if (size < 22) throw Error('Taille du fichier du mod invalide.');
  if (size > MAX_OPTIONAL_ARCHIVE_BYTES) throw Error(`Le mod emballé dépasse ${MAX_OPTIONAL_ARCHIVE_GIB} Go.`);
  const manifest = await optionalArchiveMetadata(temp, {expectManifest});
  if (manifest) await requireOptional(manifest, gameVersion, gameRoot);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(temp)) hash.update(chunk);
  const sha256 = hash.digest('hex');
  try {
    await link(temp, join(objects, sha256 + '.scs'));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return {size, sha256};
}

const fileStamp=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');

// Empreinte d'un mod en dossier (Workshop) : chemin, taille et date de chacun de ses fichiers. Sans elle, le dossier
// serait réemballé à chaque lancement (plus de 10 Go pour un pack graphique) même quand rien n'a changé.
async function directoryStamp(root){
  const hash=createHash('sha256');
  let bytes=0,count=0;
  async function scan(folder,prefix){
    for(const name of (await readdir(folder)).sort()){
      const path=join(folder,name),stat=await lstat(path,{bigint:true});
      if(++count>100_000)throw Error('Dossier du mod invalide.');
      if(stat.isDirectory()){
        hash.update(`${prefix}${name}/\n`);
        await scan(path,prefix+name+'/');
      }else if(stat.isFile()){
        bytes+=Number(stat.size);
        hash.update(`${prefix}${name}\0${stat.size}\0${stat.mtimeNs}\n`);
      }else throw Error('Le mod contient un lien ou un fichier spécial.');
    }
  }
  await scan(root,'');
  return {stamp:'dir:'+hash.digest('hex'),bytes};
}

// Le mod est copié dans le cache des serveurs : on prévient avant de remplir le disque.
async function requireSpace(folder,bytes){
  const disk=await statfs(folder).catch(()=>null);
  if(!disk)return;
  const free=Number(disk.bavail)*Number(disk.bsize);
  if(free<bytes+1024**3){
    throw Error(`Pas assez de place : il faut ${Math.ceil(bytes/1024**3)+1} Go libres sur le disque du cache. Choisis un dossier de cache sur un autre disque dans Réglages.`);
  }
}

async function optionalCacheRecord(content,source){
  const index=join(content,'optional-index');
  await mkdir(index,{recursive:true});
  if(!(await lstat(index)).isDirectory())throw Error('Dossier de cache des mods optionnels invalide.');
  return join(index,createHash('sha256').update(resolve(source)).digest('hex')+'.json');
}

async function reuseOptional(record,stamp,objects,gameVersion,gameRoot){
  const info=await lstat(record).catch(missing);
  if(!info?.isFile()||info.size>512)return null;
  let cached;
  try{cached=JSON.parse(await readFile(record,'utf8'));}catch{return null;}
  if(cached?.stamp!==stamp||!/^[a-f0-9]{64}$/.test(cached.sha256??''))return null;
  const path=join(objects,cached.sha256+'.scs'),file=await lstat(path,{bigint:true}).catch(missing);
  if(!file?.isFile()||fileStamp(file)!==cached.objectStamp)return null;
  const manifest=await optionalArchiveMetadata(path,{expectManifest:true});
  await requireOptional(manifest,gameVersion,gameRoot);
  return {sha256:cached.sha256,size:Number(file.size)};
}

export async function stageOptionalMod(selected, {directory, gameRoot, gameVersion}) {
  const content = resolve(directory, 'content');
  const objects = join(content, 'objects');
  for (const folder of [content, objects]) {
    await mkdir(folder, {recursive: true});
    if (!(await lstat(folder)).isDirectory()) throw Error('Dossier de contenu invalide.');
  }
  const source = await contentPackage(selected, gameVersion);
  const original=await lstat(source,{bigint:true});
  let record,stamp=null;
  if(original.isFile()){
    if(!archiveName.test(source)||original.size>BigInt(MAX_OPTIONAL_ARCHIVE_BYTES))throw Error(archiveSelectionError);
    stamp=fileStamp(original);
    record=await optionalCacheRecord(content,source).catch(()=>null);
    const cached=record?await reuseOptional(record,stamp,objects,gameVersion,gameRoot):null;
    if(cached&&fileStamp(await lstat(source,{bigint:true}))===stamp){
      return {name:basename(selected),files:[cached]};
    }
    // Read only the archive index and manifest before creating a potentially large copy.
    await requireOptional(await optionalArchiveMetadata(source,{expectManifest:true}),gameVersion,gameRoot);
    await requireSpace(content,Number(original.size));
  }
  const parts = await modParts(source, gameRoot);
  if (parts) await requireOptional(await metadataFile(join(source, 'manifest.sii')), gameVersion, gameRoot);
  else if(original.isDirectory()){
    const folder=await directoryStamp(source);
    if(folder.bytes>MAX_OPTIONAL_ARCHIVE_BYTES)throw Error(`Le mod dépasse ${MAX_OPTIONAL_ARCHIVE_GIB} Go.`);
    stamp=folder.stamp;
    record=await optionalCacheRecord(content,source).catch(()=>null);
    const cached=record?await reuseOptional(record,stamp,objects,gameVersion,gameRoot):null;
    if(cached)return {name:basename(selected),files:[cached]};
    await requireSpace(content,folder.bytes);
  }
  const scratch = await mkdtemp(join(content, 'optional-'));
  const files = [];
  try {
    for (const part of parts ?? [source]) {
      const temp = join(scratch, 'mod.scs');
      try {
        files.push(await storePackage(part, temp, objects, {
          expectManifest: !parts, gameRoot, gameVersion,
        }));
      } finally {
        await unlink(temp).catch(missing);
      }
    }
    if(record){
      const now=original.isFile()?fileStamp(await lstat(source,{bigint:true})):(await directoryStamp(source)).stamp;
      if(now!==stamp)throw Error('Le mod optionnel a changé pendant la vérification. Réessaie.');
      const sha256=files[0].sha256,objectStamp=fileStamp(await lstat(join(objects,sha256+'.scs'),{bigint:true}));
      const temp=record+'.'+randomUUID()+'.tmp';
      try{
        await writeFile(temp,JSON.stringify({stamp,sha256,objectStamp}),{flag:'wx'});
        await rename(temp,record);
      }catch{
        // The verified package remains usable if its optional index cannot be saved.
      }finally{await unlink(temp).catch(()=>{});}
    }
    return {name: basename(selected), files};
  } finally {
    await rmdir(scratch);
  }
}

export function profileModIdentities(text) {
  return profileMods(text).map(row => {
    const key = row.slice(1, -1).split('|', 1)[0].replace(/\\(["\\])/g, '$1');
    const workshop = /^mod_workshop_package\.([0-9a-f]{1,16})$/i.exec(key);
    return workshop ? {source: 'workshop', match: BigInt('0x' + workshop[1]).toString()} :
      {source: 'local', match: key};
  });
}

async function lastGameProfile(home) {
  const log = await open(join(home, 'game.log.txt'), 'r').catch(missing);
  if (!log) return null;
  try {
    const {size} = await log.stat();
    const buffer = Buffer.alloc(Math.min(size, 2 * 1024 ** 2));
    const {bytesRead} = await log.read(buffer, 0, buffer.length, size - buffer.length);
    let profile = null;
    for (const line of buffer.subarray(0, bytesRead).toString('utf8').split(/\r?\n/)) {
      profile = profileFromGameLog(line) ?? profile;
    }
    return profile;
  } finally {
    await log.close();
  }
}

export async function optionalProfiles(home) {
  const config = await readFile(join(home, 'config.cfg'), 'utf8').catch(missing);
  const recent = /^\s*uset\s+g_last_profile\s+"([0-9a-f]{2,256})"/im.exec(config ?? '')?.[1].toLowerCase();
  const profiles = [];
  for (const area of ['profiles', 'steam_profiles']) {
    const root = join(home, area);
    for (const entry of await readdir(root, {withFileTypes: true}).catch(missing) ?? []) {
      if (entry.isDirectory() && /^(?:[0-9a-f]{2}){1,128}$/i.test(entry.name)) {
        const id = entry.name.toLowerCase();
        const path = join(root, entry.name, 'profile.sii');
        const info = await lstat(path).catch(missing);
        if (info?.isFile() && info.size <= 4 * 1024 ** 2) {
          const name=Buffer.from(id,'hex').toString('utf8').replace(/[\u0000-\u001f\u007f]/g,'').trim() || 'Carrière sans nom';
          profiles.push({area,id,path,name,key:area+':'+id});
        }
      }
    }
  }
  let selected = recent ? profiles.filter(profile => profile.id === recent) : profiles;
  if (selected.length !== 1) {
    const last = await lastGameProfile(home).catch(() => null);
    selected = last ? profiles.filter(profile => profile.id === last.id && (!last.area || profile.area === last.area)) : [];
  }
  for(const profile of profiles)profile.requireArea=profiles.some(other=>other!==profile&&other.id===profile.id);
  const preferred=selected.length===1?selected[0]:null;
  profiles.sort((a,b)=>a.name.localeCompare(b.name));
  return {profiles,preferred};
}

async function profileSelection(home, profileKey) {
  try {
    const {profiles,preferred} = await optionalProfiles(home);
    const selected = profileKey === undefined ? preferred : profiles.find(profile=>profile.key===profileKey);
    return selected ? profileModIdentities(decodeProfile(await readFile(selected.path))) : null;
  } catch {
    return null;
  }
}

async function installedMods(home, game, inventory) {
  const local = new Map();
  const modDir = join(home, 'mod');
  for (const item of await readdir(modDir, {withFileTypes: true}).catch(missing) ?? []) {
    if (item.isDirectory() || item.isFile() && archiveName.test(item.name)) {
      const key = item.name.toLowerCase(), path = join(modDir, item.name);
      local.set(key, local.has(key) ? null : path);
    }
  }
  const appId = game.steamAppId ?? '227300';
  const steamapps = [resolve(game.root, '..', '..'),
    ...[...await steamLibraries(inventory)].map(root => join(root, 'steamapps'))];
  const workshop = [...new Map(steamapps.map(root => [root.toLowerCase(), join(root, 'workshop', 'content', appId)])).values()];
  return async (source, match, fromProfile = false) => {
    if (source === 'workshop') {
      if (!/^[1-9][0-9]{0,19}$/.test(match)) return null;
      for (const root of workshop) {
        const path = join(root, match);
        if ((await lstat(path).catch(missing))?.isDirectory()) return path;
      }
      return null;
    }
    const key = match.toLowerCase();
    if (local.has(key)) return local.get(key);
    if (!fromProfile || archiveName.test(key)) return null;
    const choices = [local.get(key + '.scs'), local.get(key + '.zip')].filter(Boolean);
    return choices.length === 1 ? choices[0] : null;
  };
}

export async function resolveOptionalMods({slots,inventory,game,directory,gameHome,profileKey,maxPackages=256,progress=()=>{}}) {
  const home = gameHome ?? join(inventory.documents, game.storageName ?? 'Euro Truck Simulator 2');
  const profile = await profileSelection(home, profileKey);
  if (!profile?.length||!slots.length) return {groups: [], skipped: [], profileFound: profile !== null};
  const find = await installedMods(home, game, inventory);
  const planned = [], skipped = [], stagedPaths = new Set();
  let remaining = maxPackages;
  const enabled = new Map(profile.map(mod=>[mod.source+':'+mod.match.toLowerCase(),mod]));
  for (const slot of slots) {
    const match=slot.match.toLowerCase();
    const exact=enabled.get(slot.source+':'+match);
    const stem=slot.source==='local'&&archiveName.test(match)?enabled.get('local:'+match.replace(archiveName,'')):null;
    if(!exact&&!stem)continue;
    try{
      const path=await find(slot.source,slot.match);
      if(!path)throw Error('Le mod n’est pas installé.');
      if(!exact&&(await find(stem.source,stem.match,true))!==path){
        throw Error('Le profil ne désigne pas clairement ce fichier de mod.');
      }
      if(stagedPaths.has(path))continue;
      stagedPaths.add(path);
      if(!remaining)throw Error('Limite de fichiers de la session atteinte.');
      progress('Vérification du mod optionnel '+slot.name+'…');
      const mod=await stageOptionalMod(path,{directory,gameRoot:game.root,gameVersion:game.requiredVersion});
      if(mod.files.length>remaining)throw Error('Limite de fichiers de la session atteinte.');
      remaining-=mod.files.length;
      planned.push({after:slot.after,files:mod.files});
    }catch(error){
      skipped.push({name:slot.name,reason:error.message});
    }
  }
  return {groups:planned,skipped,profileFound:true};
}

export async function chooseOptionalProfile({choose,home}){
  const {profiles,preferred}=await optionalProfiles(home).catch(()=>({profiles:[],preferred:null}));
  if(profiles.length<=1)return {profile:profiles[0]??null};
  const careers=profiles.map(profile=>({
    name:profile.name,
    location:profile.area==='steam_profiles'?'Steam Cloud':profile.requireArea?'Local':null,
  }));
  const selection=await choose(careers,profiles.indexOf(preferred));
  if(selection==='shared')return {profile:null,withoutOptional:true};
  if(Number.isInteger(selection)&&profiles[selection])return {profile:profiles[selection]};
  return {cancelled:true};
}
