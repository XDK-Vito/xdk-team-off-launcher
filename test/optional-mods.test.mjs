import test from 'node:test';
import assert from 'node:assert/strict';
import {createWriteStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {appendFile, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {deflateSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import yazl from 'yazl';
import {chooseOptionalProfile, profileModIdentities, resolveOptionalMods, stageOptionalMod, workshopPackageName} from '../electron/optional-mods.mjs';
import {watchMapSession} from '../electron/map-session.mjs';
import {CONTENT_EXECUTABLE_SHA256, prepareContentSession, orderedContent} from '../electron/content-session.mjs';
import {discoverLaunchContent} from '../electron/content.mjs';
import {cachedContentRevision,listServerCache,removeServerCacheFile,serverCacheFile,serverCacheFolder,stageServerContent} from '../electron/content-manager.mjs';
import {detectGameHome,gameLaunchOptions,validateMultiplayerLaunch} from '../electron/game.mjs';
import {cacheBase,cacheFolderLabel,migrateCacheHome,moveServerCache} from '../electron/cache-location.mjs';
import {mapRevision} from '../payload/server/shared/content.mjs';
import {describeOptionalOrder} from '../payload/server/shared/optional-order.mjs';

const gameVersion = '1.62.4.2';
const manifest = (optional = 'true') => 'SiiNunit\n{\nmod_package : .mod {\nmp_mod_optional: ' + optional + '\n}\n}';
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'heavymp-optional-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  return {directory, gameRoot: directory, gameVersion};
}

async function archive(path, files) {
  const zip = new yazl.ZipFile();
  for (const [name, value] of Object.entries(files)) zip.addBuffer(Buffer.from(value), name);
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(path));
}

test('only an unambiguous optional manifest is accepted, and map paths are rejected', async t => {
  const context = await fixture(t);
  const archivePath = join(context.directory, 'local.scs');
  for (const [contents, error] of [
    [{'manifest.sii': manifest('false')}, /mp_mod_optional/],
    [{'manifest.sii': manifest('"true"')}, /mp_mod_optional/],
    [{'manifest.sii': manifest().replace('mp_mod_optional: true', '# mp_mod_optional: true')}, /mp_mod_optional/],
    [{'manifest.sii': manifest(), 'map/europe.mbd': 'world'}, /mods de carte/],
  ]) {
    await archive(archivePath, contents);
    await assert.rejects(stageOptionalMod(archivePath, context), error);
  }
  await archive(archivePath, {'manifest.sii': manifest(), 'sound/local.soundref': 'sound'});
  const mod = await stageOptionalMod(archivePath, context);
  const [file] = mod.files;
  assert.equal(mod.name, 'local.scs');
  assert.deepEqual(await readFile(join(context.directory, 'content', 'objects', file.sha256 + '.scs')), await readFile(archivePath));
});

test('Workshop selection uses the installed game version and supports folders and DLC parts', async t => {
  const context = await fixture(t);
  const item = join(context.directory, '123456789');
  const current = join(item, 'current');
  await mkdir(join(current, 'base', 'sound'), {recursive: true});
  const versions = Buffer.from('SiiNunit\n{\n' +
    'package_version_info : .generic { package_name: "generic" }\n' +
    'package_version_info : .current { package_name: "current" compatible_versions[]: "1.62.*" }\n}');
  await writeFile(join(item, 'versions.sii'), versions);
  await writeFile(join(current, 'manifest.sii'), manifest());
  await writeFile(join(current, 'base', 'sound', 'mod.soundref'), 'sound');
  await archive(join(current, 'dlc_north.zip'), {'sound/north.soundref': 'dlc sound'});
  assert.equal(workshopPackageName(versions, gameVersion), 'current');
  assert.equal(workshopPackageName(versions, '1.63.0.0s'), 'generic');
  assert.equal((await stageOptionalMod(item, context)).files.length, 1);
  await writeFile(join(context.gameRoot, 'dlc_north.scs'), '');
  assert.equal((await stageOptionalMod(item, context)).files.length, 2);
});

test('an optional Workshop folder can be staged with its stored manifest', { timeout: 5000 }, async t => {
  const context = await fixture(t);
  const item = join(context.directory, '123456789');
  const universal = join(item, 'universal');
  await mkdir(join(universal, 'def'), {recursive: true});
  await writeFile(join(item, 'versions.sii'), 'SiiNunit\n{\npackage_version_info : .universal { package_name: "universal" }\n}');
  await writeFile(join(universal, 'manifest.sii'), manifest());
  await writeFile(join(universal, 'def', 'weather.sii'), 'weather');
  const {files} = await stageOptionalMod(item, context);
  assert.equal(files.length, 1);
  assert.equal((await lstat(join(context.directory, 'content', 'objects', files[0].sha256 + '.scs'))).size, files[0].size);
});

test('an optional Workshop folder is packed once and packed again only after it changes', { timeout: 10000 }, async t => {
  const context = await fixture(t);
  const item = join(context.directory, '987654321');
  const universal = join(item, 'universal');
  await mkdir(join(universal, 'def'), {recursive: true});
  await writeFile(join(item, 'versions.sii'), 'SiiNunit\n{\npackage_version_info : .universal { package_name: "universal" }\n}');
  await writeFile(join(universal, 'manifest.sii'), manifest());
  await writeFile(join(universal, 'def', 'weather.sii'), 'weather');
  const first = (await stageOptionalMod(item, context)).files[0];
  const object = join(context.directory, 'content', 'objects', first.sha256 + '.scs');
  const packed = await lstat(object, {bigint: true});
  await delay(20);
  const again = (await stageOptionalMod(item, context)).files[0];
  assert.deepEqual(again, first);
  assert.equal((await lstat(object, {bigint: true})).mtimeNs, packed.mtimeNs);
  await writeFile(join(universal, 'def', 'weather.sii'), 'weather v2');
  const changed = (await stageOptionalMod(item, context)).files[0];
  assert.notEqual(changed.sha256, first.sha256);
});

test('native request keeps the server revision and mounts optional archives before required archives', async t => {
  const context = await fixture(t);
  const path = join(context.directory, 'optional.zip');
  await archive(path, {'manifest.sii': manifest(), 'sound/optional.soundref': 'optional'});
  const {files} = await stageOptionalMod(path, context);
  const requiredPath = join(context.directory, 'required.scs');
  await archive(requiredPath, {'sound/required.soundref': 'required'});
  const required = await readFile(requiredPath);
  const sha256 = createHash('sha256').update(required).digest('hex');
  const serverManifest = {
    schema: 1, id: 'relay', version: '1.0', gameVersion, module: 'europe',
    files: [{name: 'required.scs', size: required.length, sha256, url: 'https://example.test/required.scs'}],
  };
  const revision = mapRevision(serverManifest);
  const staged = await stageServerContent({manifest: serverManifest, revision}, {
    ...context, serverId: 'relay', fetch: async () => new Response(required),
  });
  const session = await prepareContentSession(staged, {
    ...context, executable: 'fixture', hashExecutable: async () => CONTENT_EXECUTABLE_SHA256,
    optionalFiles: [...files, ...files],
  });
  try {
    const request = await readFile(join(context.directory, 'content-request.bin'));
    assert.equal(request.subarray(48, 80).toString('hex'), revision);
    assert.equal(request.readUInt32LE(112), 2);
    assert.equal(request.subarray(128, 160).toString('hex'), files[0].sha256);
    assert.equal(request.subarray(168, 200).toString('hex'), sha256);
    assert(session.arguments.includes('-noworkshop'));
  } finally {
    await session.cleanup();
  }
});

test('optional HashFS v1 packages are recognized with the original CityHash keys', async t => {
  const context = await fixture(t);
  const listing = Buffer.from('manifest.sii\n');
  const sii = Buffer.from(manifest());
  const index = Buffer.alloc(64);
  const header = Buffer.alloc(20);
  const indexOffset = header.length + listing.length + sii.length;
  header.write('SCS#');
  header.writeUInt16LE(1, 4);
  header.write('CITY', 8);
  header.writeUInt32LE(2, 12);
  header.writeUInt32LE(indexOffset, 16);
  for (const [i, key, offset, flags, length] of [
    [0, 0x9ae16a3b2f90404fn, header.length, 1, listing.length],
    [32, 0xb97fff7ce7377c95n, header.length + listing.length, 0, sii.length],
  ]) {
    index.writeBigUInt64LE(key, i);
    index.writeBigUInt64LE(BigInt(offset), i + 8);
    index.writeUInt32LE(flags, i + 16);
    index.writeUInt32LE(length, i + 24);
    index.writeUInt32LE(length, i + 28);
  }
  const path = join(context.directory, 'native.scs');
  await writeFile(path, Buffer.concat([header, listing, sii, index]));
  const mod = await stageOptionalMod(path, context);
  assert.equal(mod.files.length, 1);
  header.writeUInt32LE(1,12);
  const rootless=join(context.directory,'native-rootless.scs');
  await writeFile(rootless,Buffer.concat([header,listing,sii,index.subarray(32)]));
  assert.equal((await stageOptionalMod(rootless,context)).files.length,1);
  header.writeUInt32LE(2,12);
  index.writeBigUInt64LE(0x3543ec1d70156653n);
  await writeFile(rootless,Buffer.concat([header,listing,sii,index]));
  await assert.rejects(stageOptionalMod(rootless,context),/mods de carte ne peuvent pas être optionnels/);
});

test('optional HashFS v2 packages work with compressed indexes and manifest data', async t => {
  const context = await fixture(t);
  const rootName = Buffer.from('manifest.sii');
  const listing = Buffer.concat([Buffer.from([1, 0, 0, 0, rootName.length]), rootName]);
  const sii = Buffer.from(manifest());
  const index = Buffer.alloc(32);
  const metadata = Buffer.alloc(40);
  const header = Buffer.alloc(52);
  const payload = Buffer.alloc(256);
  const rootOffset = 64;
  const manifestOffset = 112;
  for (const [i, key, offset, flags, value] of [
    [0, 0x9ae16a3b2f90404fn, rootOffset, 1, listing],
    [1, 0xb97fff7ce7377c95n, manifestOffset, 0, sii],
  ]) {
    const compressed = deflateSync(value);
    const entry = i * 16;
    const metaPart = 8 + entry;
    index.writeBigUInt64LE(key, entry);
    index.writeUInt32LE(i, entry + 8);
    index.writeUInt16LE(1, entry + 12);
    index.writeUInt16LE(flags, entry + 14);
    metadata.writeUIntLE(metaPart / 4, i * 4, 3);
    metadata[i * 4 + 3] = 0x80;
    metadata.writeUIntLE(compressed.length, metaPart, 3);
    metadata[metaPart + 3] = 0x10;
    metadata.writeUIntLE(value.length, metaPart + 4, 3);
    metadata.writeUInt32LE(offset / 16, metaPart + 12);
    compressed.copy(payload, offset);
  }
  const compressedIndex = deflateSync(index);
  const compressedMetadata = deflateSync(metadata);
  header.write('SCS#');
  header.writeUInt16LE(2, 4);
  header.write('CITY', 8);
  header.writeUInt32LE(2, 12);
  header.writeUInt32LE(compressedIndex.length, 16);
  header.writeUInt32LE(metadata.length / 4, 20);
  header.writeUInt32LE(compressedMetadata.length, 24);
  header.writeBigUInt64LE(BigInt(payload.length), 28);
  header.writeBigUInt64LE(BigInt(payload.length + compressedIndex.length), 36);
  header.copy(payload);
  const path = join(context.directory, 'native-v2.scs');
  await writeFile(path, Buffer.concat([payload, compressedIndex, compressedMetadata]));
  assert.equal((await stageOptionalMod(path, context)).files.length, 1);
});

test('Play fills optional slots only from the current profile and preserves server priority', async t => {
  const context = await fixture(t);
  const home = join(context.directory, 'Euro Truck Simulator 2');
  const profile = join(home, 'profiles', '4141');
  const local = join(home, 'mod');
  await mkdir(profile, {recursive: true});
  await mkdir(local);
  const active = 'SiiNunit\n{\nactive_mods: 5\nactive_mods[0]: "unnamed|Local"\n' +
    'active_mods[1]: "mod_workshop_package.0000000000000064|Workshop"\n' +
    'active_mods[2]: "season-spring|Spring"\nactive_mods[3]: "missing|Missing"\nactive_mods[4]: "nonoptional|Excluded"\n}';
  assert.deepEqual(profileModIdentities(active), [
    {source:'local',match:'unnamed'},{source:'workshop',match:'100'},
    {source:'local',match:'season-spring'},{source:'local',match:'missing'},{source:'local',match:'nonoptional'},
  ]);
  await writeFile(join(profile, 'profile.sii'), active);
  const otherProfile = join(home, 'profiles', '4242');
  await mkdir(otherProfile);
  await writeFile(join(otherProfile,'profile.sii'),'SiiNunit\n{\nactive_mods: 1\nactive_mods[0]: "season-autumn|Autumn"\n}');
  const log = join(home,'game.log.txt');
  await writeFile(log,"00:00:14.000 : New profile selected: 'BB'\n00:00:15.000 : New profile selected: 'AA'\n");
  const gameRoot = join(context.directory, 'steamapps', 'common', 'ETS2');
  const workshop = join(context.directory, 'steamapps', 'workshop', 'content', '227300', '100');
  await mkdir(gameRoot, {recursive: true});
  await mkdir(workshop, {recursive: true});
  await writeFile(join(workshop, 'versions.sii'), 'SiiNunit\n{ package_version_info : .base { package_name: "base" } }');
  await archive(join(workshop, 'base.zip'), {'manifest.sii':manifest(),'sound/workshop.dat':'Workshop'});
  await archive(join(local, 'season-spring.scs'), {'manifest.sii':manifest(),'sound/spring.dat':'Spring'});
  await archive(join(local, 'season-autumn.scs'), {'manifest.sii':manifest(),'sound/autumn.dat':'Autumn'});
  await archive(join(local, 'nonoptional.scs'), {'manifest.sii':manifest('false'),'sound/other.dat':'Excluded'});
  await archive(join(local, 'unnamed.scs'), {'manifest.sii':manifest(),'sound/unnamed.dat':'Unnamed'});
  const slots = [
    {name:'Spring',source:'local',match:'SEASON-SPRING.SCS',after:'map.scs'},
    {name:'Autumn',source:'local',match:'season-autumn.scs',after:'map.scs'},
    {name:'Missing first in top slot',source:'local',match:'missing.scs',after:'patch.scs'},
    {name:'Workshop top',source:'workshop',match:'100',after:'patch.scs'},
    {name:'Nonoptional archive',source:'local',match:'nonoptional.scs',after:null},
  ];
  const request = {
    slots, inventory:{documents:context.directory,steamPaths:[],drives:[]},
    game:{root:gameRoot,requiredVersion:gameVersion},directory:context.directory,
  };
  const result = await resolveOptionalMods(request);
  assert.equal(result.profileFound,true);
  assert.deepEqual(result.groups.map(group=>group.after),['map.scs','patch.scs']);
  assert.deepEqual(result.skipped,[
    {name:'Missing first in top slot',reason:'Le mod n’est pas installé.'},
    {name:'Nonoptional archive',reason:'Le manifest doit contenir mp_mod_optional: true.'},
  ]);
  const required = [{name:'map.scs',sha256:'map'},{name:'patch.scs',sha256:'patch'}];
  const {files,optionalCount} = orderedContent(required,result.groups);
  const [middle,top] = result.groups.map(group=>group.files[0]);
  assert.deepEqual(files,[required[0],middle,required[1],top]);
  assert.equal(optionalCount,2);
  assert.equal(middle.sha256,createHash('sha256').update(await readFile(join(local,'season-spring.scs'))).digest('hex'));
  assert.equal((await resolveOptionalMods({...request,slots:[]})).groups.length,0);
  const choice=await chooseOptionalProfile({home,choose(careers,preferred){
    assert.equal(careers[preferred].name,'AA');
    assert.deepEqual(careers.map(career=>career.name),['AA','BB']);
    assert.ok(careers.every(career=>Object.keys(career).sort().join(',')==='location,name'));
    return careers.findIndex(career=>career.name==='BB');
  }});
  assert.deepEqual(await chooseOptionalProfile({home,choose:()=>null}),{cancelled:true});
  assert.deepEqual(await chooseOptionalProfile({home,choose:()=>'shared'}),{profile:null,withoutOptional:true});
  const different=await resolveOptionalMods({...request,profileKey:choice.profile.key});
  assert.deepEqual(different.groups,[{after:'map.scs',files:[{
    size:(await lstat(join(local,'season-autumn.scs'))).size,
    sha256:createHash('sha256').update(await readFile(join(local,'season-autumn.scs'))).digest('hex'),
  }]}]);
  await writeFile(log,'');
  assert.deepEqual(await resolveOptionalMods(request),{groups:[],skipped:[],profileFound:false});
});

test('reuse of optional archive bytes is invalidated by a changed manifest', async t=>{
  const context=await fixture(t),path=join(context.directory,'spring.scs');
  await archive(path,{'manifest.sii':manifest(),'def/spring.txt':'spring'});
  assert.deepEqual(await stageOptionalMod(path,context),await stageOptionalMod(path,context));
  await rm(path);
  await archive(path,{'manifest.sii':manifest('false'),'def/spring.txt':'spring'});
  await assert.rejects(stageOptionalMod(path,context),/manifest doit contenir mp_mod_optional/);
});

test('optional mods gate multiplayer until ETS2 uses the selected career', async t=>{
  const context=await fixture(t);
  const token='a'.repeat(32),revision='b'.repeat(64);
  const log=join(context.directory,'game.log.txt'),states=[];
  const save=name=>"00:00:02.000 : New profile selected: '"+name+"'\n";
  const mount="00:00:03.000 : [HeavyMP content] Direct content ready; personal mods and Workshop disabled. Revision "+revision+". Session "+token+".\n";
  await writeFile(log,save('Other career')+mount);
  const profile={id:Buffer.from('Été').toString('hex'),area:'profiles'};
  const watch=watchMapSession({log,token,expected:null,profile,interval:10,onState:state=>states.push(state)});
  t.after(()=>watch.stop());
  async function waitForReady(ready){
    for(let i=0;i<100;i++){
      if(states.at(-1)?.ready===ready)return;
      await delay(10);
    }
    assert.equal(states.at(-1)?.ready,ready);
  }
  await waitForReady(false);
  await appendFile(log,save('Été'));
  await waitForReady(true);
  await appendFile(log,save('Other career'));
  await waitForReady(false);
});

test('discovering a new optional order leaves verified shared archive bytes cached', async t => {
  const context = await fixture(t);
  const path = join(context.directory,'map.scs');
  await archive(path, {'sound/shared.dat':'shared'});
  const bytes = await readFile(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const map = {schema:1,id:'relay',version:'1.0',gameVersion,module:'europe',
    files:[{name:'map.scs',size:bytes.length,sha256,url:'/content/files/map.scs'}]};
  const revision = mapRevision(map);
  const slot = {name:'Local',source:'local',match:'local.scs',after:null};
  const config = {host:'example.test',port:443};
  const get = optionalOrder=>discoverLaunchContent(config,{
    fetch:async()=>Response.json({schema:1,manifest:map,revision,optionalOrder}),
  });
  const first = await get(describeOptionalOrder([slot],revision));
  await stageServerContent(first.map,{...context,serverId:'relay',fetch:async()=>new Response(bytes)});
  const second = await get(describeOptionalOrder([{...slot,after:'map.scs'}],revision));
  assert.notEqual(second.optionalOrder.revision,first.optionalOrder.revision);
  assert.equal(second.map.revision,first.map.revision);
  await stageServerContent(second.map,{...context,serverId:'relay',fetch:async()=>{throw Error('Cache miss');}});
});

test('a local instance downloads verified shared archives only from its own HTTP content endpoint', async t => {
  const context = await fixture(t);
  const path = join(context.directory,'map.scs');
  await archive(path, {'sound/shared.dat':'local shared'});
  const bytes = await readFile(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const origin = 'http://127.0.0.1:30008';
  const asset = `/content/files/${sha256}/map.scs`;
  const config = {host:'127.0.0.1',port:30008,localWebsocket:true};
  const get = url => discoverLaunchContent(config,{fetch:async target=>{
    assert.equal(target,origin+'/content/manifest');
    const manifest={schema:1,id:'relay',version:'1.0',gameVersion,module:'europe',
      files:[{name:'map.scs',size:bytes.length,sha256,url}]};
    return Response.json({schema:1,manifest,revision:mapRevision(manifest)});
  }});
  const {map}=await get(asset);
  let requested=false;
  await stageServerContent(map,{...context,serverId:'events',fetch:async target=>{
    assert.equal(target,origin+asset);requested=true;return new Response(bytes);
  }});
  assert(requested);
  await assert.rejects(get('http://127.0.0.1:30007'+asset),/content endpoint/);
  await assert.rejects(get('/manager/api/instances'),/content endpoint/);
});

test('checks cached server revisions, resumes only missing files and keeps other servers ready', async t => {
  const context = await fixture(t);
  const origin = 'https://example.test';
  const resource = (name, text) => {
    const bytes = Buffer.from(text.repeat(64));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return { bytes, file: {name, size: bytes.length, sha256, url: origin+'/content/files/'+sha256+'/'+name} };
  };
  const shared = resource('same.scs','common'), update = resource('updated.scs','changed');
  const plan = (...files) => {
    const manifest = {schema:1,id:'relay',version:'1.0',gameVersion,module:'europe',files};
    return {manifest,revision:mapRevision(manifest),origin};
  };
  const before = plan(shared.file), after = plan(shared.file,update.file);
  const noDownload = () => assert.fail('Cache checks must never fetch an archive');
  await stageServerContent(before,{...context,serverId:'relay',fetch:()=>new Response(shared.bytes)});
  await stageServerContent(before,{...context,serverId:'events',fetch:noDownload});
  const progress = [];
  const options = {...context,serverId:'relay',onContentProgress:value=>progress.push(value)};
  assert.equal(await stageServerContent(after,{...options,download:false,fetch:noDownload}),null);
  assert.deepEqual(progress.at(-1),{stage:'required',completedFiles:1,totalFiles:2,cachedFiles:1,receivedBytes:0,totalBytes:update.bytes.length});
  assert.equal(await cachedContentRevision(context.directory,'relay'),before.revision);
  const offset = 29;
  await writeFile(join(context.directory,'content','objects',update.file.sha256+'.scs.part'),update.bytes.subarray(0,offset));
  await stageServerContent(after,{...options,fetch:(url,request)=>{
    assert.equal(url,update.file.url);
    assert.equal(request.headers.Range,'bytes='+offset+'-');
    return new Response(update.bytes.subarray(offset),{status:206,headers:{'content-range':'bytes '+offset+'-'+(update.bytes.length-1)+'/'+update.bytes.length}});
  }});
  assert.ok(progress.some(value=>value.stage==='downloading'&&value.receivedBytes===offset));
  assert.ok(progress.some(value=>value.stage==='verifying'&&value.receivedBytes===update.bytes.length));
  assert.equal(progress.at(-1).stage,'ready');
  assert.equal(progress.at(-1).cachedFiles,1);
  assert.equal(await cachedContentRevision(context.directory,'relay'),after.revision);
  assert.equal(await cachedContentRevision(context.directory,'events'),before.revision);
  await stageServerContent(after,{...options,download:false,fetch:noDownload});
  assert.equal(progress.at(-1).totalBytes,0);

  const replacement=resource('replacement.scs','replacement');
  const next=plan(replacement.file);
  const object=hash=>join(context.directory,'content','objects',hash+'.scs');
  await assert.rejects(stageServerContent(next,{...options,fetch:()=>new Response(null,{status:503})}));
  assert.equal(await cachedContentRevision(context.directory,'relay'),after.revision);
  assert.ok(await lstat(object(update.file.sha256)));

  await stageServerContent(next,{...options,fetch:()=>new Response(replacement.bytes)});
  assert.equal(await cachedContentRevision(context.directory,'relay'),next.revision);
  await assert.rejects(lstat(object(update.file.sha256)),{code:'ENOENT'});
  assert.ok(await lstat(object(shared.file.sha256)));
  assert.equal(await cachedContentRevision(context.directory,'events'),before.revision);
});

test('finds a custom game home only from the active Steam account and parses quoted paths', async t => {
  const context = await fixture(t);
  const userConfig = join(context.directory,'userdata','123','config');
  await mkdir(userConfig,{recursive:true});
  const quote = value => '"'+value.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';
  const options = '-nointro -HOMEDIR "E:\\Game Mods"';
  await writeFile(join(userConfig,'localconfig.vdf'),'"UserLocalConfigStore" {"Software" {"Valve" {"Steam" {"apps" {"227300" {"LaunchOptions" '+quote(options)+'}}}}}}');
  const home = await detectGameHome({steamPaths:[context.directory],steamActiveUser:123,documents:context.directory},'76561197960265851',{});
  assert.equal(home.customHome,'E:\\Game Mods');
  assert.equal(home.path,join('E:\\Game Mods','Euro Truck Simulator 2'));
  assert.equal(gameLaunchOptions('-homedir "E:\\Game Mods" -mount addon').blocked,'-mount');
  assert.equal(gameLaunchOptions('-homedir -noworkshop').blocked,'-homedir');
  assert.equal(gameLaunchOptions('-homedir E:\\One -homedir E:\\Two').blocked,'-homedir');
  assert.deepEqual(gameLaunchOptions('-mm_pool_size 8000 -nointro'),{customHome:null,blocked:null});
});

test('the process must use Steam’s selected home and keep multiplayer mod restrictions', () => {
  const exe='"E:\\SteamLibrary\\Euro Truck Simulator 2\\eurotrucks2.exe"';
  const good=exe+' -pure -noworkshop -homedir "E:\\Game Mods"';
  assert.doesNotThrow(()=>validateMultiplayerLaunch(good,'e:/game mods'));
  assert.doesNotThrow(()=>validateMultiplayerLaunch(exe+' -pure -noworkshop',null));
  assert.throws(()=>validateMultiplayerLaunch(good,'E:\\Different'),/autre dossier de jeu/);
  assert.throws(()=>validateMultiplayerLaunch(good+' -force_mods','E:\\Game Mods'),/incompatible/);
  assert.throws(()=>validateMultiplayerLaunch(good+' -homedir E:\\Another','E:\\Game Mods'),/incompatible/);
  assert.throws(()=>validateMultiplayerLaunch(good.replace('-pure ',''),'E:\\Game Mods'),/limites de mods/);
  assert.throws(()=>validateMultiplayerLaunch(good+' -noworkshop=false','E:\\Game Mods'),/incompatible/);
});

test('server cache removal preserves shared archives and requires an explicit restore', async t => {
  const context=await fixture(t);
  const source=join(context.directory,'local-test.scs');
  await archive(source,{'sound/cache-test.dat':'shared archive'});
  const bytes=await readFile(source);
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const file={name:'shared.scs',size:bytes.length,sha256,url:'https://example.test/content/files/'+sha256+'/shared.scs'};
  const manifest={schema:1,id:'relay',version:'1.0',gameVersion,module:'europe',files:[file]};
  const plan={manifest,origin:'https://example.test',revision:mapRevision(manifest)};
  const relay={...context,serverId:'relay',fetch:()=>new Response(bytes)};
  const other={...relay,serverId:'events',fetch:()=>assert.fail('Shared data should stay cached.')};
  await stageServerContent(plan,relay);
  await stageServerContent(plan,other);
  assert.notEqual(await serverCacheFolder(context.directory,'relay'),await serverCacheFolder(context.directory,'events'));
  assert.equal((await removeServerCacheFile(context.directory,'relay',sha256)).keptShared,true);
  assert.equal(await serverCacheFile(context.directory,'relay',sha256),null);
  assert.equal(await cachedContentRevision(context.directory,'relay'),null);
  assert.equal(await cachedContentRevision(context.directory,'events'),plan.revision);
  assert.ok(await serverCacheFile(context.directory,'events',sha256));
  const progress=[];
  const recheck={...relay,fetch:other.fetch,onContentProgress:value=>progress.push(value)};
  assert.equal(await stageServerContent(plan,{...recheck,download:false}),null);
  assert.equal(progress.at(-1).stage,'required');
  assert.equal(progress.at(-1).totalBytes,0);
  await stageServerContent(plan,recheck);
  assert.equal(await cachedContentRevision(context.directory,'relay'),plan.revision);
  await removeServerCacheFile(context.directory,'relay',sha256);
  assert.equal((await removeServerCacheFile(context.directory,'events',sha256)).keptShared,false);
  assert.equal((await listServerCache(context.directory,'relay')).files[0].available,false);
  assert.deepEqual(await readFile(source),bytes);
});

test('the whole server cache can move without changing the native content path', async t => {
  const context=await fixture(t);
  const user=join(context.directory,'user');
  const archive=join('objects','abc.scs');
  const nativeRoot=join(user,'content');
  const first=join(context.directory,'drive-one'),second=join(context.directory,'drive-two');
  await mkdir(join(nativeRoot,'objects'),{recursive:true});
  await mkdir(first);await mkdir(second);
  await writeFile(join(nativeRoot,archive),'cached archive');
  const before=await moveServerCache(user,first);
  assert.equal(before.oldCopy,null);
  assert.ok((await lstat(nativeRoot)).isSymbolicLink());
  assert.equal(await readFile(join(nativeRoot,archive),'utf8'),'cached archive');
  assert.equal(await cacheBase(user),join(first,'HeavyMP Server Cache'));
  const after=await moveServerCache(user,second);
  assert.equal(after.oldCopy,null);
  await assert.rejects(lstat(before.path),{code:'ENOENT'});
  assert.equal(await readFile(join(nativeRoot,archive),'utf8'),'cached archive');
  assert.equal(await cacheBase(user),join(second,'HeavyMP Server Cache'));
});

test('a deleted cache directory is recreated if the managed location still exists', async t => {
  const {directory}=await fixture(t);
  const user=join(directory,'user');
  await mkdir(user);
  const {path}=await moveServerCache(user,directory);
  await rm(path,{recursive:true});

  assert.equal(await cacheFolderLabel(user),path);
  assert.ok((await lstat(path)).isDirectory());
  assert.ok((await lstat(join(user,'content'))).isSymbolicLink());
});

test('a deleted managed cache on an available drive falls back to the default cache', async t => {
  const {directory}=await fixture(t);
  const user=join(directory,'user');
  await mkdir(user);
  await moveServerCache(user,directory);
  const managed=join(directory,'HeavyMP Server Cache');
  await rm(managed,{recursive:true});

  const labels=await Promise.all([cacheFolderLabel(user),cacheFolderLabel(user),cacheFolderLabel(user)]);
  assert.deepEqual(labels,Array(3).fill(join(user,'content')));
  await assert.rejects(lstat(join(user,'content')),{code:'ENOENT'});
  await assert.rejects(lstat(managed),{code:'ENOENT'});
});

test('an unavailable Windows cache drive can be replaced by choosing a new folder', {skip:process.platform!=='win32'}, async t => {
  const {directory}=await fixture(t);
  const user=join(directory,'user');
  await mkdir(user);
  let unplugged;
  for(const letter of 'ZYXWVUTSRQPONMLKJIHGFED'){
    if(await lstat(letter+':\\').catch(error=>{if(error.code==='ENOENT')return null;throw error;}))continue;
    unplugged=join(letter+':\\','HeavyMP Server Cache','content');
    break;
  }
  if(!unplugged){t.skip('No unused drive letter');return;}

  await symlink(unplugged,join(user,'content'),'junction');
  await assert.rejects(cacheBase(user),/disque du cache est introuvable/);
  assert.equal(await cacheFolderLabel(user),unplugged);
  const {path,oldCopy}=await moveServerCache(user,directory);
  assert.equal(oldCopy,null);
  assert.equal(await cacheFolderLabel(user),path);
  assert.ok((await lstat(path)).isDirectory());
});

test('the old launcher cache moves to the folder the game plugin reads, never over an existing cache', async t => {
  const context = await fixture(t);
  const oldHome = join(context.directory, 'xdk-team-off-launcher');
  const newHome = join(context.directory, 'heavymp-launcher');
  await mkdir(join(oldHome, 'content', 'objects'), {recursive: true});
  await writeFile(join(oldHome, 'content', 'objects', 'a.scs'), 'mod');
  assert.equal(await migrateCacheHome(oldHome, newHome), true);
  assert.equal(await readFile(join(newHome, 'content', 'objects', 'a.scs'), 'utf8'), 'mod');
  await assert.rejects(lstat(join(oldHome, 'content')), {code: 'ENOENT'});
  assert.equal(await cacheBase(newHome), newHome);
  await mkdir(join(oldHome, 'content'), {recursive: true});
  await writeFile(join(oldHome, 'content', 'old.txt'), 'old');
  assert.equal(await migrateCacheHome(oldHome, newHome), false);
  assert.equal(await readFile(join(oldHome, 'content', 'old.txt'), 'utf8'), 'old');
  assert.equal(await migrateCacheHome(oldHome, join(context.directory, 'absent', 'x')) , true);
});
