import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionAddress, directId, loadServerPage, probeServer, probeServers } from '../electron/servers.mjs';
import { cleanSettings, normalizeServerAddress, withDefaultServers } from '../electron/settings.mjs';
import { canUseDeveloperMode, playBlock, updateBlock } from '../electron/account-sync.mjs';
import { createHash } from 'node:crypto';
import { communityOrigin, discoverCommunityServer, fetchCommunityLogo } from '../payload/launcher/server-discovery.mjs';
import { OPTIONAL_ALLOWLIST_HEADER, SERVER_LOGO_PATH } from '../payload/server/shared/discovery.mjs';
import { mapRevision } from '../payload/server/shared/content.mjs';
import { describeOptionalOrder } from '../payload/server/shared/optional-order.mjs';

const description = (over = {}) => ({
  schema: 1, service: 'HeavyMP', edition: 'community', id: 'community', name: 'HeavyMP Community Server', status: 'running', online: true,
  serverVersion: '0.7.0', gameVersion: '1.62.4.2', protocol: 1, playerCount: 7, maxPlayers: 64, map: null, collisions:true, traffic:false,
  connection: { auth: 'guest', room: 'HeavyMP', transport: 'websocket', path: '/heavymp' },
  endpoints: { health: '/health', players: '/players', manifest: '/content/manifest' }, ...over,
});
const reply = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

test('server cards use each instance’s verified public picture and tolerate missing artwork', async () => {
  const origin='http://127.0.0.1:30506';
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=','base64');
  const logo=createHash('sha256').update(png).digest('hex');
  const fetchImage=(url,options)=>{
    assert.equal(url.href,origin+SERVER_LOGO_PATH+logo);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    return new Response(png,{headers:{'content-type':'image/png'}});
  };
  const discover=address=>discoverCommunityServer(address,{fetch:async()=>reply(description({logo:address===origin?logo:'https://unrelated.example/logo.png'}))});
  const load=server=>fetchCommunityLogo(server,{fetch:fetchImage});
  const [withPicture,withoutPicture]=await probeServers([{address:origin},{address:'http://127.0.0.1:30507'}],discover,load);
  assert.equal(withPicture.avatar,'data:image/png;base64,'+png.toString('base64'));
  assert.equal(withoutPicture.avatar,null);
  const fallback=await probeServer({address:origin},discover,async()=>{throw Error('image unavailable');});
  assert.equal(fallback.avatar,null);
  assert.equal(fallback.online,true);
});

test('normalizeServerAddress : HTTPS, origine seule, sans identifiants', () => {
  assert.equal(normalizeServerAddress('eu1.exemple.fr'), 'https://eu1.exemple.fr');
  assert.equal(normalizeServerAddress('https://eu1.exemple.fr:8443/manager/'), 'https://eu1.exemple.fr:8443');
  assert.equal(normalizeServerAddress('http://localhost:30007'), 'http://localhost:30007');
  assert.throws(() => normalizeServerAddress('http://eu1.exemple.fr'), /HTTPS/);
  assert.throws(() => normalizeServerAddress('https://a:b@eu1.exemple.fr'), /identifiants/);
  assert.throws(() => normalizeServerAddress(''), /adresse/);
});

test('cleanSettings ignore les valeurs invalides et les doublons', () => {
  const settings = cleanSettings({ extraServers: [{ address: 'a.exemple.fr', name: ' A ' }, { address: 'https://a.exemple.fr' }, { address: 'http://b.exemple.fr' }, { address: 'c.exemple.fr' }] });
  assert.deepEqual(settings.extraServers, [{ address: 'https://a.exemple.fr', name: 'A' }, { address: 'https://c.exemple.fr', name: '' }]);
  assert.equal('apiUrl' in settings, false);
});

test('two servers on one PC are listed by port and use their own playable connection', async () => {
  const first = 'http://127.0.0.1:30007';
  const second = 'http://127.0.0.1:30008';
  const settings = cleanSettings({extraServers:[{address:first+'/manager/'},{address:second},{address:first}]});
  const discover = address => discoverCommunityServer(address, {fetch: async url => {
    const primary = url.origin === first;
    return reply(description({name:primary ? 'Community Relay' : 'Community Events',id:primary ? 'community-relay' : 'events'}));
  }});
  const listed = await probeServers(settings.extraServers,discover);
  assert.deepEqual(listed.map(({id,name})=>({id,name})),[
    {id:directId(first),name:'Community Relay'}, {id:directId(second),name:'Community Events'},
  ]);
  assert.notEqual(listed[0].id,listed[1].id);
  assert.deepEqual(connectionAddress((await discover(first)).origin),{host:'127.0.0.1',port:30007,localWebsocket:true});
  assert.deepEqual(connectionAddress((await discover(second)).origin),{host:'127.0.0.1',port:30008,localWebsocket:true});
  assert.deepEqual(connectionAddress('http://[::1]:30009'),{host:'::1',port:30009,localWebsocket:true});
  assert.deepEqual(connectionAddress('https://community.example:8443'),{host:'community.example',port:8443,localWebsocket:false});
  assert.throws(()=>connectionAddress('http://community.example'),/HTTPS/);
});

test('server pages read the selected origin’s settings and optional slots, highest priority first', async () => {
  const first = 'http://127.0.0.1:30007';
  const second = 'http://127.0.0.1:30008';
  const map={schema:1,id:'heavymap',version:'1.0',gameVersion:'1.62.4.2',module:'europe',requiredDlcs:[],files:[
    {name:'base.scs',size:22,sha256:'a'.repeat(64),url:'/content/files/base.scs'},
    {name:'patch.scs',size:22,sha256:'b'.repeat(64),url:'/content/files/patch.scs'},
  ]};
  const revision=mapRevision(map);
  const discover=address=>discoverCommunityServer(address,{fetch:async()=>reply(description({
    allowOptionalMods:address===second,traffic:address===second,collisions:address===first,map:{module:'europe',revision},
  }))});
  const [disabled,enabled]=await probeServers([{address:first},{address:second}],discover);
  assert.equal(disabled.allowOptionalMods,false);
  assert.equal(enabled.allowOptionalMods,true);
  assert.equal(enabled.collisions,false);
  assert.equal(enabled.traffic,true);
  const slots=[
    {name:'Rain',source:'workshop',match:'2980583543',after:'patch.scs'},
    {name:'Spring',source:'local',match:'spring.scs',after:'base.scs',downloadUrl:'https://mods.example/spring'},
    {name:'Skin',source:'local',match:'skin.scs',after:'patch.scs'},
  ];
  const visited=[];
  const options={fetch:async(url,request)=>{
    visited.push(String(url));
    if(url instanceof URL){
      return reply({schema:1,description:url.origin===first?'First server':'Second server'});
    }
    assert.equal(url,second+'/content/manifest');
    assert.equal(request.headers[OPTIONAL_ALLOWLIST_HEADER],'1');
    return reply({schema:1,manifest:map,revision,optionalOrder:describeOptionalOrder(slots,revision)});
  }};
  const firstPage=await loadServerPage(first,discover,options);
  const secondPage=await loadServerPage(second,discover,options);
  assert.equal(firstPage.page.description,'First server');
  assert.deepEqual(firstPage.optionalMods,{status:'disabled'});
  assert.equal(secondPage.page.description,'Second server');
  assert.equal(secondPage.collisions,false);
  assert.equal(secondPage.traffic,true);
  assert.deepEqual(visited,[first+'/manager/api/public/v1/server-page',second+'/manager/api/public/v1/server-page',second+'/content/manifest']);
  assert.deepEqual(secondPage.optionalMods,{status:'ready',mods:[
    {name:'Skin',source:'local',match:'skin.scs',downloadUrl:null},
    {name:'Rain',source:'workshop',match:'2980583543',downloadUrl:'https://steamcommunity.com/sharedfiles/filedetails/?id=2980583543'},
    {name:'Spring',source:'local',match:'spring.scs',downloadUrl:'https://mods.example/spring'},
  ]});
});

test('older servers show collision and traffic status from health when page branding is absent', async () => {
  const origin='https://legacy.example';
  const sent=[];
  const data=await loadServerPage(origin,async()=>({online:true,origin}),{fetch:async (url,options)=>{
    sent.push([url.href,options.credentials,options.redirect]);
    if(url.pathname==='/health')return reply({service:'HeavyMP',capabilities:{collisions:false},traffic:{enabled:true}});
    return new Response(null,{status:401});
  }});
  assert.deepEqual(sent,[
    [origin+'/manager/api/public/v1/server-page','omit','error'],
    [origin+'/health','omit','error'],
  ]);
  assert.equal(data.page.description,'');
  assert.deepEqual(data.optionalMods,{status:'disabled'});
  assert.equal(data.collisions,false);
  assert.equal(data.traffic,true);
  const entry=await probeServer({address:origin},async()=>({online:true,origin,collisions:false}),undefined,{fetch:async url=>{
    assert.equal(url.href,origin+'/health');
    return reply({service:'HeavyMP',capabilities:{collisions:true},traffic:{enabled:true}});
  }});
  assert.equal(entry.collisions,false);
  assert.equal(entry.traffic,true);
});

test('l\'adaptateur de découverte du serveur type valide la description et construit l\'adresse WebSocket', async () => {
  const server = await discoverCommunityServer('https://eu1.exemple.fr/manager/', { fetch: async () => reply(description()) });
  assert.equal(server.origin, 'https://eu1.exemple.fr');
  assert.equal(server.websocketUrl, 'wss://eu1.exemple.fr/heavymp');
  assert.equal(server.room, 'HeavyMP');
  assert.equal(server.auth, 'guest');
  await assert.rejects(() => discoverCommunityServer('https://eu1.exemple.fr', { fetch: async () => reply({ hello: 'world' }) }), /invalide ou pas compatible/);
  await assert.rejects(() => discoverCommunityServer('https://eu1.exemple.fr', { fetch: async () => reply(description({ connection: { auth: 'ticket', room: 'HeavyMP', transport: 'websocket', path: '/heavymp' } })) }), /invalide ou pas compatible/);
  assert.throws(() => communityOrigin('http://eu1.exemple.fr'), /HTTPS/);
});

test('probeServer : état du serveur lu par la découverte (version sans le « s » final)', async () => {
  const discover = address => discoverCommunityServer(address, { fetch: async () => reply(description()) });
  const server = await probeServer({ address: 'https://eu1.exemple.fr', name: '' }, discover);
  assert.equal(server.id, directId('https://eu1.exemple.fr'));
  assert.match(server.id, /^srv-[a-f0-9]{12}$/);
  assert.equal(server.name, 'HeavyMP Community Server');
  assert.equal(server.online, true);
  assert.equal(server.playerCount, 7);
  assert.equal(server.maxPlayers, 64);
  assert.equal(server.gameVersion, '1.62.4.2');
  assert.equal((await probeServer({ address: 'https://eu1.exemple.fr', name: 'Chez moi' }, discover)).name, 'Chez moi');
});

test('serveur arrêté, injoignable ou qui n\'est pas un serveur HeavyMP : hors ligne', async () => {
  const stopped = await probeServer({ address: 'https://a.exemple.fr', name: '' }, address => discoverCommunityServer(address, { fetch: async () => reply(description({ status: 'stopped', online: false })) }));
  assert.equal(stopped.online, false);
  assert.match(stopped.summary, /Arrêté/);
  const down = await probeServer({ address: 'https://down.exemple.fr', name: 'Down' }, async () => { throw new Error('ECONNREFUSED'); });
  assert.equal(down.online, false);
  assert.equal(down.name, 'Down');
  assert.equal(down.playerCount, null);
  const stranger = await probeServer({ address: 'https://web.exemple.fr', name: '' }, address => discoverCommunityServer(address, { fetch: async () => reply({ hello: 'world' }) }));
  assert.equal(stranger.online, false);
});

test('playBlock, updateBlock et mode développeur', () => {
  const describe = ({ code }) => code;
  assert.equal(playBlock({ steamLinked: true, ban: { scope: 'game', until: null, reason: 'x' } }, describe), 'banned');
  assert.equal(playBlock({ steamLinked: false, ban: null }, describe), 'steam_required');
  assert.equal(playBlock({ steamLinked: true, ban: null }, describe), null);
  assert.equal(playBlock(null, describe), null);
  assert.equal(updateBlock({ minVersion: '1' }, describe), 'update_required');
  assert.equal(canUseDeveloperMode({ permissions: ['game.developer'] }), true);
  assert.equal(canUseDeveloperMode({ permissions: [] }), false);
});

test('le serveur XDK TEAM OFF est proposé une fois, et reste retiré après enregistrement', () => {
  const xdk = { address: 'https://ets2.winfordfa.fr', name: 'XDK TEAM OFF' };
  assert.deepEqual(withDefaultServers({}).extraServers, [xdk]);
  assert.deepEqual(withDefaultServers({ extraServers: [{ address: 'a.exemple.fr' }] }).extraServers, [xdk, { address: 'https://a.exemple.fr', name: '' }]);
  assert.deepEqual(withDefaultServers({ extraServers: [], defaultsAdded: true }).extraServers, []);
  assert.deepEqual(withDefaultServers({ extraServers: [], defaultsAdded: true, defaultsVersion: 2 }).extraServers, []);
});
