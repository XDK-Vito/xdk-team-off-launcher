import {fileURLToPath,pathToFileURL} from 'node:url';
import { readFile, writeFile, access, mkdir, copyFile, realpath, lstat, unlink } from 'node:fs/promises';
import { join, resolve, dirname, relative, isAbsolute, win32 } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { LEGACY_PLUGIN_FILES } from './migration.mjs';
const protocolPath=import.meta.url.includes('/app.asar/')?join(process.resourcesPath,'payload','server', 'shared','protocol.mjs'):resolve(dirname(fileURLToPath(import.meta.url)),'..','payload','server','shared','protocol.mjs');
const {GAME_VERSION}=await import(pathToFileURL(protocolPath).href);
import { GAMES, nativeVersionOf } from './active-game.mjs';
export const NATIVE_GAME_VERSION=GAME_VERSION.replace(/s$/,'');
export const CUSTOM_HOME_BRIDGE_SHA256='e5e43df0ba66f87f8f0d5cf2e917cbdffdfba8b75ee96b4d506e47231898900c';
export const RELOCATABLE_CACHE_BRIDGE_SHA256='d4983fdd7a2d63c722a94ef5799ef98e802cd782e61f7cb71b33ec5f3abfa299';
// Built from the telemetry source, which supports custom game and cache folders
// without binary adaptation. Update after every rebuild of the DLL.
export const SOURCE_BRIDGE_SHA256='a07811fb24c589b24ffc0234f7fc56b52e499d2cffc91e97342994971ae1bf5f';
// Bridge built from the current sources with the ETS2 and ATS address sets (see hvmp-telemetry-source/native/heavymp_rva.h).
export const MULTIGAME_BRIDGE_SHA256='223a10f8e32934e0d4ccdbf0b36f8cbabf3e1f17931dcde51f6c5c73017c72c9';
const execute = promisify(execFile);
const ps = async (script, env = {}) => {
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; '+script],
    { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024, env: { ...process.env, ...env } });
  return JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || 'null');
};
const exists = async path => { try { await access(path); return true; } catch { return false; } };

// VDF has nested quoted key/value pairs, braces, escapes and // comments.
export function parseVdf(text) {
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}]|\/\/[^\r\n]*|[^\s{}"]+/g) ?? [];
  let i = 0;
  const value = token => token?.startsWith('"') ? token.slice(1, -1).replace(/\\([\\"])/g, '$1') : token;
  function object(nested = false) {
    const result = Object.create(null);
    while (i < tokens.length) {
      if (tokens[i].startsWith('//')) { i++; continue; }
      if (tokens[i] === '}') { if (!nested) throw new Error('VDF invalide'); i++; return result; }
      const key = value(tokens[i++]);
      while (tokens[i]?.startsWith('//')) i++;
      if (tokens[i] === '{') { i++; result[key] = object(true); }
      else { if (tokens[i] === undefined || tokens[i] === '}') throw new Error('VDF incomplet'); result[key] = value(tokens[i++]); }
    }
    if (nested) throw new Error('VDF incomplet');
    return result;
  }
  return object();
}

export async function windowsInventory() {
  return ps("$steamPaths=@(); foreach($registryPath in @('HKCU:\\Software\\Valve\\Steam','HKLM:\\SOFTWARE\\WOW6432Node\\Valve\\Steam','HKLM:\\SOFTWARE\\Valve\\Steam')) { $item=Get-ItemProperty -LiteralPath $registryPath -ErrorAction SilentlyContinue; if($item.SteamPath){$steamPaths+=$item.SteamPath}; if($item.InstallPath){$steamPaths+=$item.InstallPath} }; $active=(Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Valve\\Steam\\ActiveProcess' -ErrorAction SilentlyContinue).ActiveUser; $drives=@(Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Root -match '^[A-Z]:\\\\$'} | ForEach-Object {$_.Root}); $running=@(Get-Process -Name eurotrucks2,amtrucks -ErrorAction SilentlyContinue).Count -gt 0; @{steamPaths=@($steamPaths); steamActiveUser=$active; drives=$drives; running=$running; documents=[Environment]::GetFolderPath('MyDocuments')} | ConvertTo-Json -Compress");
}

function vdfGet(object, name) {
  const key = Object.keys(object ?? {}).find(key => key.toLowerCase() === name);
  return key === undefined ? undefined : object[key];
}

export function steamRoots(inventory) {
  const defaults = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter(Boolean).map(directory => join(directory, 'Steam'));
  return new Set([...(inventory.steamPaths ?? []), ...defaults]);
}

async function steamLaunchOptions(inventory, steamId, appId) {
  const active = inventory.steamActiveUser >>> 0;
  const signedIn = /^\d{17}$/.test(steamId ?? '') ? BigInt(steamId) - 76561197960265728n : 0n;
  const account = active || (signedIn > 0n && signedIn <= 0xffffffffn ? Number(signedIn) : 0);
  if (!account) return '';
  for (const steam of steamRoots(inventory)) {
    let text;
    try { text = await readFile(join(steam, 'userdata', String(account), 'config', 'localconfig.vdf'), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error; }
    const options = ['userlocalconfigstore', 'software', 'valve', 'steam', 'apps', appId, 'launchoptions']
      .reduce(vdfGet, parseVdf(text));
    return typeof options === 'string' ? options : '';
  }
  return '';
}

// Steam app options use Windows quoting. A run of backslashes is special only
// when immediately followed by a quote.
function windowsArguments(text) {
  const args = [];
  let argument = '', quoted = false, started = false;
  for (const token of text.match(/\\*"|[ \t]+|[^"\\ \t]+|\\+/g) ?? []) {
    if (token.endsWith('"')) {
      started = true;
      const slashes = token.length - 1;
      argument += '\\'.repeat(Math.floor(slashes / 2));
      if (slashes % 2) argument += '"';
      else quoted = !quoted;
    } else if (/^[ \t]/.test(token) && !quoted) {
      if (started) args.push(argument);
      argument = '';
      started = false;
    } else {
      argument += token;
      started = true;
    }
  }
  if (started) args.push(argument);
  return {args,quoted};
}

function contentOptions(args,quoted) {
  let customHome = null, blocked = null;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i].toLowerCase().split('=', 1)[0];
    if (['-force_mods', '-mount', '-rpath', '-edit', '-preview'].includes(flag)) blocked ??= flag;
    if (['-pure','-noworkshop'].includes(flag)&&args[i].includes('=')) blocked ??= flag;
    if (flag === '-homedir') {
      const value = args[i + 1];
      if (customHome || args[i].includes('=') || !value || !/^(?:[a-z]:[\\/]|\\\\[^?.\\][^\\]*\\[^\\]+)/i.test(value) || /["%]/.test(value) || quoted) {
        blocked ??= flag;
      } else {
        customHome = win32.normalize(value);
        i++;
      }
    }
  }
  return { customHome, blocked };
}

export function gameLaunchOptions(text) {
  const {args,quoted}=windowsArguments(text);
  return contentOptions(args,quoted);
}

function canonicalGamePath(path) {
  return path===null?null:win32.resolve(path).toLowerCase();
}

export function validateMultiplayerLaunch(commandLine,expectedHome) {
  if(typeof commandLine!=='string'||!commandLine)throw Error('Le launcher n’a pas pu lire les options de lancement d’ETS2.');
  const parsed=windowsArguments(commandLine);
  const args=parsed.args.slice(1);
  const {customHome,blocked}=contentOptions(args,parsed.quoted);
  if(blocked)throw Error('ETS2 a utilisé une option de lancement incompatible avec le multijoueur : '+blocked+'.');
  if(parsed.quoted||!['-pure','-noworkshop'].every(flag=>args.some(value=>value.toLowerCase()===flag))){
    throw Error('ETS2 n’a pas démarré avec les limites de mods du multijoueur.');
  }
  if(canonicalGamePath(customHome)!==canonicalGamePath(expectedHome)){
    throw Error('ETS2 a démarré avec un autre dossier de jeu que celui de Steam. Ferme ETS2 et réessaie.');
  }
}

export async function verifyMultiplayerProcess(process,expectedHome) {
  if(!Number.isInteger(process.pid)||process.pid<=0||!Number.isSafeInteger(process.created))throw Error('Processus de lancement ETS2 invalide.');
  const active=await ps("$game=Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $env:HEAVYMP_VERIFY_GAME_PID); if($game){@{created=([DateTimeOffset]$game.CreationDate).ToUnixTimeMilliseconds();command=$game.CommandLine} | ConvertTo-Json -Compress}",{HEAVYMP_VERIFY_GAME_PID:String(process.pid)});
  if(active?.created!==process.created)throw Error('ETS2 s’est fermé pendant la vérification des options de lancement.');
  validateMultiplayerLaunch(active.command,expectedHome);
}

export async function detectGameHome(inventory, steamId, game) {
  const storageName = game.storageName ?? 'Euro Truck Simulator 2';
  const options = gameLaunchOptions(await steamLaunchOptions(inventory, steamId, game.steamAppId ?? '227300'));
  return { ...options, path: join(options.customHome ?? inventory.documents, storageName) };
}

export async function verifyCustomHomeBridge(path,{relocatedCache=false}={}) {
  const hash=createHash('sha256').update(await readFile(path)).digest('hex');
  if(relocatedCache&&![RELOCATABLE_CACHE_BRIDGE_SHA256,SOURCE_BRIDGE_SHA256,MULTIGAME_BRIDGE_SHA256].includes(hash)){
    throw Error('Ce plugin ne peut pas lire les fichiers sur le disque du cache choisi. Mets à jour le launcher.');
  }
  if(![CUSTOM_HOME_BRIDGE_SHA256,RELOCATABLE_CACHE_BRIDGE_SHA256,SOURCE_BRIDGE_SHA256,MULTIGAME_BRIDGE_SHA256].includes(hash)){
    throw Error('Le plugin installé ne gère pas les dossiers ETS2 personnalisés. Mets à jour le launcher pour garder tes réglages Steam.');
  }
}

export function withoutTraffic(text) {
  return withServerTraffic(text,{enabled:false,limit:0});
}
export function withServerTraffic(text,{enabled=false,limit=32}={}) {
  if(typeof enabled!=='boolean'||enabled&&(!Number.isInteger(limit)||limit<1||limit>0x3fffffff))throw Error('Réglage du trafic du serveur invalide.');
  const expression = /^(\s*uset\s+g_traffic\s+")[^"]*("[^\r\n]*)/gm;
  const matches = [...text.matchAll(expression)];
  if (matches.length !== 1) throw new Error('Le réglage g_traffic manque ou est en double dans config.cfg.');
  return text.replace(expression, (_match, first, last) => `${first}${enabled?1:0}${last}`);
}

export async function disableTraffic(configPath, backupRoot) {
  return configureServerTraffic(configPath,backupRoot,{enabled:false,limit:0});
}
export async function configureServerTraffic(configPath,backupRoot,policy) {
  let contents;
  try { contents = await readFile(configPath, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') throw new Error('Configuration ETS2 introuvable. Lance le jeu une fois ou vérifie ton dossier Documents.'); throw error; }
  const modified = withServerTraffic(contents,policy);
  if (modified === contents) return { changed: false, configPath };
  await mkdir(backupRoot, { recursive: true });
  const backup = join(backupRoot, `ets2-config-${Date.now()}.cfg`);
  await copyFile(configPath, backup);
  await writeFile(configPath, modified, 'utf8');
  return { changed: true, configPath, backup };
}

/**
 * Mode développeur d'ETS2 (g_developer) et console (g_console) : ils permettent de se téléporter (Alt+F9 en mode développeur) et de
 * tricher. Ils ne sont activés QUE pour les membres qui ont la permission « game.developer » sur le site du compte ; pour tous les autres
 * le launcher les remet à 0 avant chaque lancement, même si le joueur les avait activés lui-même.
 * Les autres réglages (BOM, fins de ligne) sont conservés ; un réglage absent est ajouté en fin de fichier.
 */
export function withDeveloperMode(text, enabled) {
  const value = enabled ? '1' : '0';
  let result = text;
  for (const key of ['g_developer', 'g_console']) {
    const expression = new RegExp(String.raw`^(\s*uset\s+${key}\s+")[^"]*("[^\r\n]*)`, 'gm');
    const count = [...result.matchAll(expression)].length;
    if (count > 1) throw new Error(`Le réglage ${key} est en double dans config.cfg.`);
    const separator = result === '' || result.endsWith('\n') ? '' : '\r\n';
    result = count === 1
      ? result.replace(expression, (_match, first, last) => `${first}${value}${last}`)
      : `${result}${separator}uset ${key} "${value}"\r\n`;
  }
  return result;
}

export async function setDeveloperMode(configPath, backupRoot, enabled) {
  let contents;
  try { contents = await readFile(configPath, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') throw new Error('Configuration ETS2 introuvable. Lance le jeu une fois ou vérifie ton dossier Documents.'); throw error; }
  const modified = withDeveloperMode(contents, enabled);
  if (modified === contents) return { changed: false, configPath, enabled };
  await mkdir(backupRoot, { recursive: true });
  const backup = join(backupRoot, `ets2-config-dev-${Date.now()}.cfg`);
  await copyFile(configPath, backup);
  await writeFile(configPath, modified, 'utf8');
  return { changed: true, configPath, backup, enabled };
}

// Missions à plusieurs (XDK TEAM OFF) : le lanceur lit le marché du fret dans la dernière sauvegarde, qui doit être en
// texte. « g_save_format 2 » : ETS2 écrit ses sauvegardes en texte (il lit toujours les anciennes).
export function withTextSaves(text) {
  const expression = /^(\s*uset\s+g_save_format\s+")[^"]*("[^\r\n]*)/gm;
  const count = [...text.matchAll(expression)].length;
  if (count > 1) throw new Error('Le réglage g_save_format est en double dans config.cfg.');
  const separator = text === '' || text.endsWith('\n') ? '' : '\r\n';
  return count === 1 ? text.replace(expression, (_match, first, last) => `${first}2${last}`) : `${text}${separator}uset g_save_format "2"\r\n`;
}
export async function setTextSaves(configPath, backupRoot) {
  let contents;
  try { contents = await readFile(configPath, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return { changed: false, configPath }; throw error; }
  const modified = withTextSaves(contents);
  if (modified === contents) return { changed: false, configPath };
  await mkdir(backupRoot, { recursive: true });
  const backup = join(backupRoot, `ets2-config-saves-${Date.now()}.cfg`);
  await copyFile(configPath, backup);
  await writeFile(configPath, modified, 'utf8');
  return { changed: true, configPath, backup };
}

// La version d'ETS2 installée correspond-elle à celle exigée par le site (« 1.61.1.9 ») ? Comparaison sur le début de la
// version du fichier (« 1.61.1.9 », « 1.61.1.9.0 »…), jamais sur une valeur écrite dans l'application : voir requirements.mjs.
export function versionMatches(actual, required) {
  if (typeof actual !== 'string' || typeof required !== 'string' || !required) return false;
  return new RegExp(`^${required.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(actual);
}

export function versionCompatibility(actual,required,native=NATIVE_GAME_VERSION){const siteCompatible=versionMatches(actual,required),nativeCompatible=versionMatches(actual,native);return {siteCompatible,nativeCompatible,nativeVersion:native,compatible:siteCompatible&&nativeCompatible};}

export async function inspectGame(root, required = null, gameId = 'ets2') {
  const definition = GAMES[gameId];
  if (!definition) throw new Error('Jeu inconnu : ' + gameId + '.');
  const gameRoot = await realpath(resolve(root));
  const executable = join(gameRoot, 'bin', 'win_x64', definition.executable);
  if (!await exists(executable)) throw new Error('Choisis le dossier de ' + definition.name + ' qui contient bin/win_x64/' + definition.executable + '.');
  const info = await ps("$item=Get-Item -LiteralPath $env:LAUNCHER_QUERY_PATH -ErrorAction Stop; @{version=$item.VersionInfo.FileVersion; description=$item.VersionInfo.FileDescription} | ConvertTo-Json -Compress", { LAUNCHER_QUERY_PATH: executable });
  return { root: gameRoot, executable, gameId: definition.id, steamAppId: definition.steamAppId, storageName: definition.documents, version: info.version ?? '', requiredVersion: required, ...versionCompatibility(info.version ?? '', required, nativeVersionOf(definition.id)) };
}

export async function steamLibraries(data) {
  const steamPaths = steamRoots(data);
  const libraries = new Set(steamPaths);
  for (const steam of steamPaths) {
    try {
      const folders = parseVdf(await readFile(join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8')).libraryfolders;
      for (const item of Object.values(folders ?? {})) if (typeof item === 'string' || item?.path) libraries.add(typeof item === 'string' ? item : item.path);
    } catch { /* Steam may be installed in another root. */ }
  }
  for (const drive of data.drives ?? []) libraries.add(join(drive, 'SteamLibrary'));
  return libraries;
}
export async function detectGames(savedRoot, inventory = undefined, required = null, gameId = 'ets2') {
  const definition = GAMES[gameId];
  if (!definition) throw new Error('Jeu inconnu : ' + gameId + '.');
  const libraries = await steamLibraries(inventory ?? await windowsInventory());
  const roots = new Set(savedRoot ? [savedRoot] : []);
  for (const library of libraries) {
    let installDir = definition.name;
    try {
      const manifest = parseVdf(await readFile(join(library, 'steamapps', `appmanifest_${definition.steamAppId}.acf`), 'utf8')).AppState;
      if (manifest?.installdir && !manifest.installdir.includes('..') && !isAbsolute(manifest.installdir)) installDir = manifest.installdir;
    } catch {}
    roots.add(join(library, 'steamapps', 'common', installDir));
  }
  const games = [];
  for (const root of roots) {
    if (!await exists(join(root, 'bin', 'win_x64', definition.executable))) continue;
    try { const game = await inspectGame(root, required, gameId); if (!games.some(g => g.root.toLowerCase() === game.root.toLowerCase())) games.push(game); } catch {}
  }
  return games;
}

export async function installPlugin(game, dll, backupRoot, inventory = windowsInventory, renderConfig = undefined) {
  if(game.siteCompatible&&game.nativeCompatible===false)throw Error('Cette version du launcher ne prend pas encore en charge les DLL pour ETS2 '+game.version+'. Mets à jour le launcher.');
  if (!game.compatible) throw new Error(game.requiredVersion
    ? `Version trouvée : ${game.version}. Le serveur demande ETS2 ${game.requiredVersion}.`
    : `Version trouvée : ${game.version}. Impossible de lire la version d’ETS2 demandée.`);
  if ((await inventory()).running) throw new Error('Ferme ETS2 avant de mettre à jour le plugin, puis clique encore sur Jouer.');
  const gameRoot = await realpath(game.root);
  const directory = join(gameRoot, 'bin', 'win_x64', 'plugins');
  await mkdir(directory, { recursive: true });
  const resolved = await realpath(directory);
  const distance = relative(gameRoot, resolved);
  if (distance.startsWith('..') || isAbsolute(distance)) throw new Error('Le dossier plugins pointe hors du dossier d’ETS2.');
  const legacyFiles = [];
  for (const name of LEGACY_PLUGIN_FILES) {
    const path = join(directory, name);
    let info;
    try { info = await lstat(path); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!info.isFile() || info.isSymbolicLink() || dirname(await realpath(path)).toLowerCase() !== resolved.toLowerCase())
      throw new Error('Un ancien plugin est un lien ou un fichier invalide. Vérifie le dossier plugins d’ETS2.');
    legacyFiles.push(path);
  }
  const target = join(directory, 'heavymp-telemetry.dll');
  const source = await readFile(dll);
  const settings = renderConfig ? await readFile(renderConfig) : null;
  const hash = buffer => createHash('sha256').update(buffer).digest('hex');
  let updated = true;
  if (await exists(target)) {
    const targetReal = await realpath(target);
    if (dirname(targetReal).toLowerCase() !== resolved.toLowerCase()) throw new Error('Le plugin multijoueur est un lien vers un autre dossier.');
    const previous = await readFile(target);
    updated = hash(previous) !== hash(source);
    if (updated) {
      await mkdir(backupRoot, { recursive: true });
      const backup = join(backupRoot, `heavymp-telemetry-${Date.now()}.dll`);
      await copyFile(target, backup);
    }
  }
  if (updated) await copyFile(dll, target);
  if (hash(await readFile(target)) !== hash(source)) throw new Error('La vérification de la DLL copiée a échoué.');
  let settingsUpdated = false;
  if (settings) {
    const settingsTarget = join(directory, 'heavymp-render.ini');
    let previous = null;
    if (await exists(settingsTarget)) {
      if (dirname(await realpath(settingsTarget)).toLowerCase() !== resolved.toLowerCase()) throw new Error('La configuration multijoueur est un lien vers un autre dossier.');
      previous = await readFile(settingsTarget);
    }
    settingsUpdated = !previous || hash(previous) !== hash(settings);
    if (settingsUpdated) {
      if (previous) {
        await mkdir(backupRoot, { recursive: true });
        await copyFile(settingsTarget, join(backupRoot, `heavymp-render-${Date.now()}.ini`));
      }
      await writeFile(settingsTarget, settings);
      if (hash(await readFile(settingsTarget)) !== hash(settings)) throw new Error('La vérification de la configuration du plugin a échoué.');
    }
  }
  if (legacyFiles.length) {
    if ((await inventory()).running) throw new Error('ETS2 vient de démarrer. Ferme-le avant la fin de la migration.');
    await mkdir(backupRoot, { recursive: true });
    for (const path of legacyFiles) {
      // Preserve each exact legacy file before removing its duplicate from the SDK search path.
      const contents = await readFile(path);
      const backup = join(backupRoot, `previous-plugin-${Date.now()}-${legacyFiles.indexOf(path)}.${path.endsWith('.ini') ? 'ini' : 'dll'}`);
      await copyFile(path, backup);
      if (hash(await readFile(backup)) !== hash(contents)) throw new Error('La sauvegarde de l’ancien plugin n’a pas pu être vérifiée.');
      await unlink(path);
    }
  }
  return { target, updated, settingsUpdated, migrated: legacyFiles.length };
}
