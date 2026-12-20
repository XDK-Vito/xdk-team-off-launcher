import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { gdeflateDecompress } from '../electron/gdeflate.mjs';
import { createTrailerImages, encodePng, trailerImageSource } from '../electron/trailer-images.mjs';
import { HashFsArchive, pathHash } from '../payload/server/shared/hashfs.mjs';

test('chaque définition du marché du fret donne la bonne image de remorque', () => {
  assert.deepEqual(trailerImageSource('trailer_def.scs.box.single_3.curtain'), { archive: 'base_vehicle.scs', name: 'scs_box' });
  assert.deepEqual(trailerImageSource('trailer_def.scs.gooseneck.singl_3e_40.container'), { archive: 'base_vehicle.scs', name: 'scs_gooseneck' });
  assert.deepEqual(trailerImageSource('trailer_def.krone.profiliner.single_3.curtain'), { archive: 'dlc_krone.scs', name: 'krone_profiliner' });
  // Porte-voitures et autres remorques sans image dans le jeu.
  assert.equal(trailerImageSource('trailer_def.volvo_cars.car_trans'), null);
  assert.equal(trailerImageSource('null'), null);
  // Jamais de chemin bricolé : seulement des lettres, chiffres et « _ ».
  assert.equal(trailerImageSource('trailer_def.scs.../..\\x.a.b'), null);
  assert.equal(trailerImageSource('trailer_def.scs.Box.single_3.curtain'), null);
});

test('les pixels deviennent un vrai fichier PNG', () => {
  const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40]);
  const png = encodePng({ width: 2, height: 2, rgba });
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 2);
  assert.equal(png.readUInt32BE(20), 2);
  const idat = png.indexOf('IDAT');
  const rows = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
  assert.deepEqual(rows, Buffer.concat([Buffer.from([0]), rgba.subarray(0, 8), Buffer.from([0]), rgba.subarray(8)]));
});

test('un flux GDeflate abîmé est refusé', () => {
  assert.throws(() => gdeflateDecompress(Buffer.alloc(4)));
  assert.throws(() => gdeflateDecompress(Buffer.from('04fa010001000000000000000000000000', 'hex')));
  // Bon en-tête, mais la taille annoncée ne correspond pas.
  assert.throws(() => gdeflateDecompress(Buffer.from('04fb0100010000000400000000000000', 'hex'), 123));
});

// Avec le jeu installé sur ce PC : les images sortent vraiment des archives (sinon le test est sauté).
const GAME = process.env.ETS2_ROOT ?? 'D:/SteamLibrary/steamapps/common/Euro Truck Simulator 2';
const hasGame = await access(`${GAME}/base_vehicle.scs`).then(() => true, () => false);

test('les images du jeu installé sont lues', { skip: !hasGame && 'jeu absent' }, async () => {
  const images = createTrailerImages({ HashFsArchive, pathHash });
  const result = await images.images(GAME, ['trailer_def.scs.box.single_3.curtain', 'trailer_def.scs.silo.single_3_10.silo', 'trailer_def.volvo_cars.car_trans']);
  for (const definition of ['trailer_def.scs.box.single_3.curtain', 'trailer_def.scs.silo.single_3_10.silo']) {
    const png = Buffer.from(result[definition].replace(/^data:image\/png;base64,/, ''), 'base64');
    assert.equal(png.readUInt32BE(16), 256);
    assert.equal(png.readUInt32BE(20), 64);
  }
  assert.equal(result['trailer_def.volvo_cars.car_trans'], null);
});
