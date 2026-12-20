import assert from 'node:assert/strict';
import test from 'node:test';
import { probeServer } from '../electron/servers.mjs';
import { detectGames, inspectGame } from '../electron/game.mjs';
import { discoverCommunityServer } from '../payload/launcher/server-discovery.mjs';
import { GAMES } from '../payload/server/shared/games.mjs';

const description = (over = {}) => ({
  schema: 1, service: 'HeavyMP', edition: 'community', id: 'community', name: 'Community', status: 'running', online: true,
  serverVersion: '1.1.1', gameVersion: '1.62.4.2', protocol: 1, playerCount: 1, maxPlayers: 8, map: null, collisions: true, traffic: false,
  connection: { auth: 'guest', room: 'HeavyMP', transport: 'websocket', path: '/heavymp' },
  endpoints: { health: '/health', players: '/players', manifest: '/content/manifest' }, ...over,
});
const discover = body => discoverCommunityServer('http://127.0.0.1:30507', {
  fetch: async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
});

test('a server without a game field is an ETS2 server; a game id must be well formed', async () => {
  assert.equal((await discover(description())).game, 'ets2');
  assert.equal((await discover(description({ game: 'ats' }))).game, 'ats');
  await assert.rejects(discover(description({ game: 'Not A Game!' })), /invalide ou pas compatible/);
});

test('the server list labels each server with its game', async () => {
  const probe = body => probeServer({ address: 'http://127.0.0.1:30507' }, () => discover(body));
  assert.equal((await probe(description())).game, 'ETS2');
  assert.equal((await probe(description({ game: 'ats' }))).game, 'ATS');
});

test('game detection is driven by the game list', async () => {
  assert.equal(GAMES.ats.executable, 'amtrucks.exe');
  await assert.rejects(inspectGame('C:\\', null, 'farming'), /Jeu inconnu/);
  await assert.rejects(detectGames(undefined, { running: false }, null, 'farming'), /Jeu inconnu/);
});
