import { copyFile, mkdir, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';

// These legacy names are used only to recover old settings and remove duplicate plugins.
export const LEGACY_APP_DIRECTORY = 'ogmp-launcher';
export const LEGACY_PLUGIN_FILES = ['ogmp-telemetry.dll', 'ogmp-render.ini', 'ogmp-ui.dll'];

export async function migrateSavedSettings(appData, destination) {
  const previous = join(appData, LEGACY_APP_DIRECTORY);
  if (resolve(previous).toLowerCase() === resolve(destination).toLowerCase()) return [];
  await mkdir(destination, { recursive: true });
  const copied = [];
  for (const name of ['connection.json', 'preferences.json']) {
    const source = join(previous, name), target = join(destination, name);
    try {
      await lstat(target);
      continue; // Never replace an existing multiplayer configuration.
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let info;
    try { info = await lstat(source); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 65536) throw new Error('Ancienne configuration invalide. Importe ta configuration dans le launcher.');
    try {
      // Copy encrypted bytes unchanged; the launcher decrypts them using Windows as usual.
      await copyFile(source, target, constants.COPYFILE_EXCL);
      copied.push(name);
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  return copied;
}
