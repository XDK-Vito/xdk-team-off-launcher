import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { gdeflateDecompress } from './gdeflate.mjs';

// Images des remorques pour l'onglet Missions. Elles viennent des fichiers du jeu installé sur le PC du joueur
// (celles du vendeur de remorques d'ETS2) : rien n'est téléchargé ni copié dans le launcher. Lecture seule.

const TOKEN = /^[a-z0-9_]{1,40}$/;
const MAX_PIXELS = 1024 * 1024;
// DXGI_FORMAT_B8G8R8A8_UNORM et sa variante sRGB : le format des images d'interface d'ETS2.
const BGRA_FORMATS = new Set([87, 91]);
const CHUNK = { image: 1, plain: 0x80, mip0: 0x82, mipTail: 0x84 };

/**
 * Quelle image de remorque pour une définition du marché du fret.
 * « trailer_def.scs.box.single_3.curtain » → scs_box dans base_vehicle.scs ;
 * « trailer_def.krone.profiliner.… » → krone_profiliner dans dlc_krone.scs. Sinon null (porte-voitures, etc.).
 */
export function trailerImageSource(definition) {
  const parts = String(definition ?? '').split('.');
  if (parts[0] !== 'trailer_def' || parts.length < 4 || !parts.every(part => TOKEN.test(part))) return null;
  const [, brand, model] = parts;
  if (brand === 'scs') return { archive: 'base_vehicle.scs', name: `scs_${model}` };
  return { archive: `dlc_${brand}.scs`, name: `${brand}_${model}` };
}

function entryIndex(archive, hash) {
  let lo = 0, hi = archive.count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, value = archive.entries.readBigUInt64LE(mid * 16);
    if (value === hash) return mid;
    if (value < hash) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

/** Lit une texture .tobj d'une archive HashFS v2 : { width, height, rgba } (pixels en RGBA), ou null. */
export async function readTexture(archive, pathHash, path) {
  const index = entryIndex(archive, pathHash(path));
  if (index < 0) return null;
  const first = archive.entries.readUInt32LE(index * 16 + 8), count = archive.entries.readUInt16LE(index * 16 + 12);
  if (count < 2 || count > 8) return null;
  const chunks = [];
  for (let i = 0; i < count; i++) {
    const word = archive.metadata.readUInt32LE((first + i) * 4);
    chunks.push({ type: word >>> 24, at: (word & 0xffffff) * 4 });
  }
  const image = chunks.find(chunk => chunk.type === CHUNK.image);
  const data = chunks.find(chunk => chunk.type === CHUNK.mip0) ?? chunks.find(chunk => chunk.type === CHUNK.mipTail || chunk.type === CHUNK.plain);
  if (!image || !data) return null;
  const meta = archive.metadata;
  const sizeWord = meta.readUInt32LE(image.at), flags = meta.readUInt32LE(image.at + 4);
  const width = (sizeWord & 0xffff) + 1, height = (sizeWord >>> 16) + 1, format = (flags >>> 4) & 0xff, pitch = 1 << ((flags >>> 20) & 15);
  if (!BGRA_FORMATS.has(format) || width * height > MAX_PIXELS || ((flags >>> 12) & 3) !== 0) return null;
  const packed = meta.readUInt32LE(data.at), compressed = packed & 0x0fffffff, compression = packed >>> 28;
  const size = meta.readUInt32LE(data.at + 4) & 0x0fffffff, offset = meta.readUInt32LE(data.at + 12) * 16;
  const stride = Math.ceil((width * 4) / pitch) * pitch;
  const needed = stride * (height - 1) + width * 4;
  if (size < needed || size > 64 * 1024 * 1024 || compressed > 64 * 1024 * 1024) return null;
  const raw = Buffer.alloc(compressed);
  if ((await archive.file.read(raw, 0, compressed, offset)).bytesRead !== compressed) return null;
  const pixels = compression === 0 ? raw : compression === 1 ? inflateSync(raw, { maxOutputLength: size }) : compression === 3 ? gdeflateDecompress(raw, size) : null;
  if (!pixels || pixels.length < needed) return null;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = y * stride + x * 4, to = (y * width + x) * 4;
      rgba[to] = pixels[from + 2]; rgba[to + 1] = pixels[from + 1]; rgba[to + 2] = pixels[from]; rgba[to + 3] = pixels[from + 3];
    }
  }
  return { width, height, rgba };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
const crc32 = buffer => { let c = 0xffffffff; for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function pngChunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
/** Image RGBA → fichier PNG. */
export function encodePng({ width, height, rgba }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * Images des remorques, gardées en mémoire. `HashFsArchive` et `pathHash` viennent de payload/server/shared/hashfs.mjs.
 * `images(gameRoot, definitions)` → { [définition]: « data:image/png;base64,… » | null }.
 */
export function createTrailerImages({ HashFsArchive, pathHash }) {
  const cache = new Map();
  const load = async (gameRoot, source) => {
    let archive;
    try {
      archive = await HashFsArchive.open(join(gameRoot, source.archive));
      const texture = await readTexture(archive, pathHash, `material/ui/accessory/trailer_types/${source.name}.tobj`);
      return texture ? `data:image/png;base64,${encodePng(texture).toString('base64')}` : null;
    } catch { return null; }
    finally { await archive?.close().catch(() => {}); }
  };
  return {
    async images(gameRoot, definitions) {
      const result = {};
      if (typeof gameRoot !== 'string' || !gameRoot || !Array.isArray(definitions)) return result;
      for (const definition of [...new Set(definitions)].slice(0, 300)) {
        const source = trailerImageSource(definition);
        if (!source) { result[definition] = null; continue; }
        const key = `${gameRoot}|${source.archive}|${source.name}`;
        if (!cache.has(key)) cache.set(key, load(gameRoot, source));
        result[definition] = await cache.get(key);
      }
      return result;
    },
  };
}
