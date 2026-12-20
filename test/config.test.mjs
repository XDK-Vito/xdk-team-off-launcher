import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrust, parseDeepLink, scrubAddress } from '../electron/config.mjs';

test('parseDeepLink accepte seulement le choix de serveur', () => {
  assert.equal(parseDeepLink('xdkteam://server-connect/direct-ab12cd34ef56'), '/?connect=direct-ab12cd34ef56');
  assert.equal(parseDeepLink('xdkteam://server-connect/EU1!'), null);
  assert.equal(parseDeepLink('xdkteam://auth?code=' + 'A'.repeat(43)), null);
  assert.equal(parseDeepLink('xdkteam://evil/anything'), null);
  assert.equal(parseDeepLink('https://exemple.fr/server-connect/eu1'), null);
  assert.equal(parseDeepLink('xdkteam://user:pw@server-connect/eu1'), null);
  assert.equal(parseDeepLink('xdkteam://server-connect:99/eu1'), null);
});

test('createTrust : seule l\'interface embarquée (ou le serveur Vite) peut appeler le launcher', () => {
  const trust = createTrust({ rendererFileUrl: 'file:///C:/app/dist/index.html', devUrl: 'http://localhost:5173' });
  assert.equal(trust.trustedFrame('file:///C:/app/dist/index.html#/news'), true);
  assert.equal(trust.trustedFrame('http://localhost:5173/?mock'), true);
  assert.equal(trust.trustedFrame('file:///C:/autre/index.html'), false);
  assert.equal(trust.trustedFrame('https://exemple.fr/'), false);
  assert.equal(trust.isExternal('https://exemple.fr/forum'), true);
  assert.equal(trust.isExternal('file:///C:/Windows/system32/calc.exe'), false);
  assert.equal(trust.isExternal('javascript:alert(1)'), false);
  const packaged = createTrust({ rendererFileUrl: 'file:///C:/app/dist/index.html', devUrl: null });
  assert.equal(packaged.trustedFrame('http://localhost:5173/'), false);
});

test('scrubAddress retire les adresses de serveur des messages', () => {
  assert.equal(scrubAddress('connect ECONNREFUSED 1.2.3.4:443', null), 'connect ECONNREFUSED le serveur');
  assert.equal(scrubAddress('échec wss://eu1.exemple.fr/ws', null), 'échec le serveur');
  assert.equal(scrubAddress('Impossible de joindre eu1.exemple.fr', 'eu1.exemple.fr'), 'Impossible de joindre le serveur');
  assert.equal(scrubAddress('Version 1.62.1.0', null), 'Version 1.62.1.0');
});
