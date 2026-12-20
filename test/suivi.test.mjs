import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSuivi, deliveryPayload } from '../electron/suivi.mjs';

const STEAM = '76561198000000001';
const TOKEN = 'a'.repeat(64);
const job = { supported: true, active: false, event: 'job.delivered', eventId: 'ev-1', cargo: 'cargo.pears', source: 'a.b', destination: 'c.d', income: 900, distanceKm: 100, vehicle: { brand: 'scania', model: 'vehicle.scania.s_2016', plate: '' } };

function fakeSite() {
  const calls = [];
  let down = false;
  const fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method ?? 'GET', body: options.body ? JSON.parse(options.body) : null, auth: options.headers?.Authorization });
    if (down) throw new Error('offline');
    const reply = (status, data) => ({ status, json: async () => data });
    if (url.endsWith('/api/connexion')) return reply(200, { steamId: STEAM, nom: 'Vito', jeton: TOKEN });
    if (url.endsWith('/api/livraisons')) return reply(200, { ok: true });
    if (url.endsWith('/api/moi')) return reply(200, { nom: 'Vito', historique: [] });
    return reply(404, null);
  };
  return { fetch, calls, setDown: value => { down = value; } };
}

test('deliveryPayload garde seulement les livraisons terminées ou annulées', () => {
  assert.equal(deliveryPayload({ ...job, event: '' }), null);
  assert.equal(deliveryPayload({ ...job, eventId: '' }), null);
  const out = deliveryPayload(job);
  assert.equal(out.event, 'job.delivered');
  assert.equal(out.income, 900);
  assert.equal(out.vehicle.brand, 'scania');
  assert.equal('supported' in out, false);
});

test('connexion, envoi, doublon ignoré, file gardée hors ligne', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'suivi-'));
  try {
    const site = fakeSite();
    const suivi = createSuivi({ directory, fetch: site.fetch, baseUrl: 'https://exemple.test/suivi' });
    const signed = await suivi.signIn({ 'openid.mode': 'id_res', 'openid.claimed_id': 'x', state: 'secret-local' });
    assert.deepEqual(signed, { ok: true, steamId: STEAM });
    assert.equal('state' in site.calls[0].body.params, false, 'le state local ne part pas');
    await suivi.report(job, STEAM);
    await suivi.report(job, STEAM);
    await new Promise(resolve => setTimeout(resolve, 20));
    const sent = site.calls.filter(c => c.url.endsWith('/api/livraisons'));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].auth, `Bearer ${TOKEN}`);

    site.setDown(true);
    await suivi.report({ ...job, eventId: 'ev-2' }, STEAM);
    await new Promise(resolve => setTimeout(resolve, 20));
    const view = await suivi.overview();
    assert.equal(view.pending, 1);
    assert.match(view.error, /injoignable/);

    // Nouveau launcher (même dossier) : la file revient du disque.
    site.setDown(false);
    const again = createSuivi({ directory, fetch: site.fetch, baseUrl: 'https://exemple.test/suivi' });
    const back = await again.overview();
    assert.equal(back.linked, true);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await again.overview()).pending, 0);

    await again.setAccount('76561198000000002');
    assert.equal((await again.overview()).linked, false, 'autre compte Steam : jeton oublié');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('entreprises : lecture sans jeton, actions avec jeton, champs filtrés, jeton refusé oublié', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'suivi-'));
  try {
    const calls = [];
    let reject = false;
    const fetch = async (url, options = {}) => {
      calls.push({ url, method: options.method ?? 'GET', body: options.body ? JSON.parse(options.body) : null, auth: options.headers?.Authorization });
      const reply = (status, data) => ({ status, json: async () => data });
      if (url.endsWith('/api/connexion')) return reply(200, { steamId: STEAM, nom: 'Vito', jeton: TOKEN });
      if (reject) return reply(401, { erreur: 'non' });
      if (url.includes('/api/entreprises?')) return reply(200, { entreprises: [] });
      if (url.endsWith('/api/entreprise/7')) return reply(options.method === 'POST' ? 403 : 200, { erreur: 'Seul le patron peut faire ça.' });
      return reply(200, { ok: true, id: 7 });
    };
    const suivi = createSuivi({ directory, fetch, baseUrl: 'https://site.test/suivi' });
    assert.deepEqual(await suivi.entreprise('liste', { periode: 'pirate' }), { ok: true, data: { entreprises: [] } });
    assert.match(calls.at(-1).url, /periode=mois$/);
    assert.equal((await suivi.entreprise('creer', { body: { nom: 'X' } })).linked, false);
    assert.equal((await suivi.entreprise('fiche', { id: -1 })).ok, false);
    await suivi.signIn({ 'openid.mode': 'id_res' });
    const created = await suivi.entreprise('creer', { body: { nom: 'XDK', tag: 'XDK', couleur: '#d7262f', recrutement: 'ouvert', pirate: 1 } });
    assert.deepEqual(created, { ok: true, data: { ok: true, id: 7 } });
    assert.deepEqual(calls.at(-1).body, { nom: 'XDK', tag: 'XDK', couleur: '#d7262f', recrutement: 'ouvert' });
    assert.equal(calls.at(-1).auth, `Bearer ${TOKEN}`);
    const refused = await suivi.entreprise('action', { id: 7, body: { action: 'dissoudre', extra: true, reglages: { nom: 'Y', pirate: 1 } } });
    assert.deepEqual(refused, { ok: false, error: 'Seul le patron peut faire ça.' });
    assert.deepEqual(calls.at(-1).body, { action: 'dissoudre', reglages: { nom: 'Y' } });
    reject = true;
    assert.equal((await suivi.entreprise('candidatures', { id: 7 })).linked, false);
    assert.equal((await suivi.overview()).linked, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
