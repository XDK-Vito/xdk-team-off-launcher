// Version pour le XDK Hub : le dossier release/win-unpacked en .zip (XDK-TEAM-OFF-Windows.zip) + icon.png.
// Le Hub déballe le .zip dans son dossier d'applis, lance HeavyMP.exe et fait lui-même les mises à jour :
// on retire donc resources/app-update.yml, sans lui le launcher ne cherche pas ses propres mises à jour.
// À lancer après « npm run package ». Les deux fichiers vont dans la même release GitHub que l'installateur.
import { execFile } from 'node:child_process';
import { copyFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const unpacked = join(root, 'release', 'win-unpacked');
const zip = join(root, 'release', 'XDK-TEAM-OFF-Windows.zip');
const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');

const run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, maxBuffer: 64 << 20 }, (error, stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim())) : resolve(String(stdout))));
});

await stat(join(unpacked, 'HeavyMP.exe')).catch(() => { throw new Error('release/win-unpacked/HeavyMP.exe manque : lance d’abord « npm run package ».'); });
await rm(zip, { force: true });
const entries = await readdir(unpacked);
await run(tar, ['-a', '-c', '-f', zip, '-C', unpacked, '--exclude', 'resources/app-update.yml', ...entries]);
const listing = (await run(tar, ['-t', '-f', zip])).split(/\r?\n/);
if (!listing.includes('HeavyMP.exe')) throw new Error('HeavyMP.exe absent du .zip.');
if (listing.some(line => /app-update\.yml$/i.test(line))) throw new Error('app-update.yml ne doit pas être dans le .zip.');
await copyFile(join(root, 'build', 'icon.png'), join(root, 'release', 'icon.png'));
console.log(`${zip} : ${listing.filter(Boolean).length} entrées, ${((await stat(zip)).size / 1048576).toFixed(1)} Mo`);
