import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// fileURLToPath : marche aussi quand le chemin contient un espace (« G:\Claude Code\… »).
const root = fileURLToPath(new URL('..', import.meta.url));
// payload/phone-public est exclu : c'est la page de l'écran du téléphone, qui affiche volontairement heavymp.com.
const SOURCES = ['electron', 'src', 'payload/client', 'payload/server', 'payload/launcher', 'scripts', 'package.json', 'electron-builder.config.cjs', 'README.md'];
const TEXT = /\.(mjs|cjs|js|ts|tsx|json|css|html|md)$/;

async function* walk(path) {
  const info = await stat(path);
  if (!info.isDirectory()) { yield path; return; }
  for (const entry of await readdir(path)) if (entry !== 'node_modules') yield* walk(join(path, entry));
}

test('aucune dépendance à un domaine ni à une API HeavyMP (le launcher parle aux serveurs et à Steam)', async () => {
  const offenders = [];
  for (const source of SOURCES) {
    for await (const file of walk(join(root, source))) {
      if (!TEXT.test(file)) continue;
      // Autorisés : le serveur de démonstration proposé d'office (retirable) et le lien d'attribution de la licence.
      const text = (await readFile(file, 'utf8')).replace(/https:\/\/(?:ats-)?demo\.heavymp\.com|https:\/\/heavymp\.com(?![\w./-])/g, '');
      if (/heavymp\.com|api\.heavymp|launcher\.heavymp/.test(text)) offenders.push(relative(root, file));
    }
  }
  assert.deepEqual(offenders, []);
});
