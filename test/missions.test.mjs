import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missionRequest, frenchMissionError } from '../electron/missions.mjs';
import { withTextSaves } from '../electron/game.mjs';
import { createDispatchSaves } from '../payload/client/dispatch-save.mjs';

// Petit faux service Missions du client multijoueur (même adresse que le vrai : POST /phone/missions).
async function fakeService(t, handler) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    seen.push({ method: req.method, url: req.url, origin: req.headers.origin, body: JSON.parse(text) });
    const [status, value] = handler(JSON.parse(text));
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { port: server.address().port, seen };
}

test('missions : la demande part en POST sur /phone/missions, sans en-tête Origin, et renvoie le résultat', async t => {
  const { port, seen } = await fakeService(t, () => [200, { missions: [], players: [] }]);
  assert.deepEqual(await missionRequest('list', {}, { port }), { missions: [], players: [] });
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, '/phone/missions');
  assert.equal(seen[0].origin, undefined);
  assert.deepEqual(seen[0].body, { action: 'list', data: {} });
});

test('missions : les erreurs du serveur de jeu arrivent en français', async t => {
  const { port } = await fakeService(t, () => [400, { error: 'Only the organiser can invite players.' }]);
  await assert.rejects(missionRequest('invite', { id: 'x', revision: 1, playerId: 'p' }, { port }), /Seul l’organisateur peut inviter/);
  assert.equal(frenchMissionError('Message inconnu'), 'Message inconnu');
});

test('missions : jeu pas lancé (port fermé) → code offline ; missions coupées (503) → code unavailable', async t => {
  const closed = createServer();
  await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
  const port = closed.address().port;
  await new Promise(resolve => closed.close(resolve));
  await assert.rejects(missionRequest('list', {}, { port }), error => error.code === 'offline' && /Lance le jeu/.test(error.message));
  const { port: off } = await fakeService(t, () => [503, {}]);
  await assert.rejects(missionRequest('list', {}, { port: off }), error => error.code === 'unavailable');
});

test('missions : actions inconnues et données invalides refusées avant tout envoi', async () => {
  await assert.rejects(missionRequest('telemetry', {}), /inconnue/);
  await assert.rejects(missionRequest('list', [1]), /invalide/);
  await assert.rejects(missionRequest('create', { spec: { title: 'x'.repeat(20_000) } }), /trop longue/);
});

test('sauvegardes texte : g_save_format passe à 2, ajouté s’il manque, refusé s’il est en double', () => {
  assert.equal(withTextSaves('uset g_save_format "0"\r\nuset g_lang "fr_fr"\r\n'), 'uset g_save_format "2"\r\nuset g_lang "fr_fr"\r\n');
  assert.equal(withTextSaves('uset g_lang "fr_fr"'), 'uset g_lang "fr_fr"\r\nuset g_save_format "2"\r\n');
  assert.equal(withTextSaves('uset g_save_format "2"\r\n'), 'uset g_save_format "2"\r\n');
  assert.throws(() => withTextSaves('uset g_save_format "0"\nuset g_save_format "1"\n'), /double/);
});

const save = `SiiNunit
{
economy : _nameless.eco {
 game_time: 10000
}
company : company.volatile.euroacres.erfurt {
 job_offer: 1
 job_offer[0]: _nameless.offer
}
company : company.volatile.sellplan.lodz {
 job_offer: 0
}
job_offer_data : _nameless.offer {
 target: "sellplan.lodz"
 shortest_distance_km: 646
 cargo: cargo.pears
 trailer_definition: trailer_def.schmitz.sko.single_3.reefer
 units_count: 33
 trailer_place: 0
}
}
`;

test('offres du marché du fret : seulement les champs utiles, filtrées par ville, entreprise ou marchandise', async t => {
  const home = await mkdtemp(join(tmpdir(), 'xdk-missions-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const folder = join(home, 'profiles/4142/save/autosave');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'game.sii'), save);
  await writeFile(join(folder, 'info.sii'), 'SiiNunit\n{\nsave_container : _nameless.info {\n name: "Auto"\n}\n}\n');
  const saves = createDispatchSaves({ home });
  const all = await saves.offers('profiles/4142');
  assert.equal(all.offerCount, 1);
  assert.deepEqual(all.offers, [{ source: 'euroacres.erfurt', destination: 'sellplan.lodz', cargo: 'cargo.pears',
    trailerDefinition: 'trailer_def.schmitz.sko.single_3.reefer', unitsCount: 33, distanceKm: 646 }]);
  assert.equal((await saves.offers('profiles/4142', 'Lodz')).offers.length, 1);
  assert.equal((await saves.offers('profiles/4142', 'pears')).offers.length, 1);
  assert.equal((await saves.offers('profiles/4142', 'paris')).offers.length, 0);
  await assert.rejects(saves.offers('profiles/9999'), /profil/);
});

test('ports déjà pris : le launcher HeavyMP officiel est nommé, pas le nôtre', async () => {
  const { otherLaunchers, portsInUseMessage } = await import('../electron/port-holder.mjs');
  const own = 'G:\\serveur ets\\XDK-TEAM-OFF\\HeavyMP.exe';
  const paths = `${own}\r\n${own}\r\nG:\\serveur ets\\HeavyMP\\HeavyMP.exe\r\n\r\n`;
  assert.deepEqual(otherLaunchers(paths, own.toUpperCase()), ['G:\\serveur ets\\HeavyMP']);
  assert.deepEqual(otherLaunchers(`${own}\r\n`, own), []);
  assert.match(await portsInUseMessage({ list: async () => paths, ownExecutable: own }), /^Le launcher HeavyMP officiel est encore ouvert \(G:\\serveur ets\\HeavyMP\)/);
  assert.match(await portsInUseMessage({ list: async () => `${own}\r\n`, ownExecutable: own }), /Un autre client multijoueur/);
  assert.match(await portsInUseMessage({ list: async () => { throw new Error('x'); } }), /Un autre client multijoueur/);
});
