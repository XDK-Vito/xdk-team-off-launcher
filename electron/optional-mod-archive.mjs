import {open} from 'node:fs/promises';
import {inflateSync} from 'node:zlib';
import {promisify} from 'node:util';
import yauzl from 'yauzl';

export const MAX_MOD_METADATA = 1024 ** 2;
const MAX_INDEX = 16 * 1024 ** 2;
const MAX_ENTRIES = 100_000;
const unsignedCityHashes = {
  root: 0x9ae16a3b2f90404fn,
  map: 0x3543ec1d70156653n,
  manifest: 0xb97fff7ce7377c95n,
};
const openZip = promisify(yauzl.open);
const invalid = () => Error('Le fichier du mod n’a pas pu être vérifié.');

export function modEntryPath(name) {
  if (!name || name.length > 1024 || name.startsWith('/') ||
      /[\\:\u0000-\u001f\u007f]/.test(name) ||
      name.replace(/\/$/, '').split('/').some(part => !part || part === '.' || part === '..')) {
    throw invalid();
  }
  const lower = name.toLowerCase();
  if (lower === 'map' || lower.startsWith('map/')) throw Error('Les mods de carte ne peuvent pas être optionnels.');
  return lower;
}

async function readAt(file, fileSize, offset, size, limit) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 ||
      size < 0 || size > limit || offset + size > fileSize) throw invalid();
  const bytes = Buffer.alloc(size);
  if ((await file.read(bytes, 0, size, offset)).bytesRead !== size) throw invalid();
  return bytes;
}

function expand(bytes, size, compressed) {
  const result = compressed ? inflateSync(bytes, {maxOutputLength: Math.max(size, 1)}) : bytes;
  if (result.length !== size) throw invalid();
  return result;
}

// HashFS archives key paths by the game's original CityHash64 variant. Only
// the unsalted keys for the root listing, map directory and manifest are needed.
async function hashFsMetadata(file, size, expectManifest) {
  const read = (offset, length, limit = MAX_INDEX) => readAt(file, size, offset, length, limit);
  const header = await read(0, 20);
  const version = header.readUInt16LE(4);
  const entries = header.readUInt32LE(12);
  if (![1, 2].includes(version) || header.readUInt16LE(6) !== 0 ||
      header.toString('ascii', 8, 12) !== 'CITY' || entries < 1 || entries > MAX_ENTRIES) throw invalid();
  let index, metadata, stride;
  if (version === 1) {
    stride = 32;
    index = await read(header.readUInt32LE(16), entries * stride);
  } else {
    stride = 16;
    const extra = await read(16, 28);
    const metadataSize = extra.readUInt32LE(4) * 4;
    if (metadataSize > MAX_INDEX) throw invalid();
    const indexBytes = await read(Number(extra.readBigUInt64LE(12)), extra.readUInt32LE(0));
    const metadataBytes = await read(Number(extra.readBigUInt64LE(20)), extra.readUInt32LE(8));
    index = expand(indexBytes, entries * stride, indexBytes.length !== entries * stride);
    metadata = expand(metadataBytes, metadataSize, metadataBytes.length !== metadataSize);
  }
  const locations = new Map();
  for (let offset = 0; offset < index.length; offset += stride) {
    const key = index.readBigUInt64LE(offset);
    if (locations.has(key)) throw invalid();
    locations.set(key, offset);
  }
  if (locations.has(unsignedCityHashes.map)) throw Error('Les mods de carte ne peuvent pas être optionnels.');
  async function readEntry(key, directory) {
    const offset = locations.get(key);
    if (offset === undefined) throw invalid();
    if (version === 1) {
      const flags = index.readUInt32LE(offset + 16);
      const length = index.readUInt32LE(offset + 24);
      if (Boolean(flags & 1) !== directory || length > MAX_MOD_METADATA) throw invalid();
      return expand(await read(Number(index.readBigUInt64LE(offset + 8)),
        index.readUInt32LE(offset + 28), MAX_MOD_METADATA), length, Boolean(flags & 2));
    }
    const start = index.readUInt32LE(offset + 8) * 4;
    const parts = index.readUInt16LE(offset + 12);
    if (Boolean(index.readUInt16LE(offset + 14) & 1) !== directory ||
        !parts || start + parts * 4 > metadata.length) throw invalid();
    for (let part = start; part < start + parts * 4; part += 4) {
      const kind = metadata[part + 3];
      if (!(kind & 0x80)) continue;
      const data = metadata.readUIntLE(part, 3) * 4;
      if (data + 16 > metadata.length) throw invalid();
      const length = metadata.readUIntLE(data + 4, 3);
      const compression = metadata[data + 3] & 0xf0;
      if (length > MAX_MOD_METADATA || ![0, 0x10].includes(compression)) throw invalid();
      return expand(await read(metadata.readUInt32LE(data + 12) * 16,
        metadata.readUIntLE(data, 3), MAX_MOD_METADATA), length, compression === 0x10);
    }
    throw invalid();
  }
  if (version === 1) {
    // Some v1 packages index the manifest and directories but omit the root listing.
    if(locations.has(unsignedCityHashes.root)){
      const listing=await readEntry(unsignedCityHashes.root,true);
      for(const entry of listing.toString('utf8').split(/\r?\n/).filter(Boolean))modEntryPath(entry.replace(/^\*/, ''));
    }
  } else {
    const listing=await readEntry(unsignedCityHashes.root,true);
    if (listing.length < 4) throw invalid();
    const count = listing.readUInt32LE(0);
    let start = 4 + count;
    if (count > MAX_ENTRIES || start > listing.length) throw invalid();
    for (let i = 0; i < count; i++) {
      const length = listing[4 + i];
      if (!length || start + length > listing.length) throw invalid();
      modEntryPath(listing.toString('utf8', start, start + length).replace(/^\//, ''));
      start += length;
    }
    if (start !== listing.length) throw invalid();
  }
  if(!expectManifest)return null;
  if(!locations.has(unsignedCityHashes.manifest))throw Error('Le mod n’a pas de manifest.sii.');
  return readEntry(unsignedCityHashes.manifest,false);
}

async function zipMetadata(path, expectManifest) {
  const zip = await openZip(path, {lazyEntries: true, autoClose: false, strictFileNames: true});
  try {
    if (zip.entryCount > MAX_ENTRIES) throw invalid();
    const paths = new Set();
    let manifest = null;
    await new Promise((resolve, reject) => {
      zip.on('error', reject);
      zip.once('end', resolve);
      zip.on('entry', entry => {
        void (async () => {
          const name = modEntryPath(entry.fileName);
          if (paths.has(name) || ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) throw invalid();
          paths.add(name);
          if (expectManifest && name === 'manifest.sii') {
            if (entry.uncompressedSize > MAX_MOD_METADATA || entry.compressedSize > MAX_MOD_METADATA) throw invalid();
            const stream = await promisify(zip.openReadStream.bind(zip))(entry);
            const chunks = [];
            // yauzl's stored-entry stream emits end in flowing mode.
            await new Promise((resolve, reject) => {
              stream.on('data', chunk => chunks.push(chunk));
              stream.once('error', reject);
              stream.once('end', resolve);
            });
            manifest = Buffer.concat(chunks);
          }
          zip.readEntry();
        })().catch(reject);
      });
      zip.readEntry();
    });
    if (expectManifest && !manifest) throw Error('Le mod n’a pas de manifest.sii.');
    return manifest;
  } finally {
    zip.close();
  }
}

export async function optionalArchiveMetadata(path, {expectManifest = true} = {}) {
  const file = await open(path, 'r');
  try {
    const {size} = await file.stat();
    const signature = await readAt(file, size, 0, 4, 4);
    if (signature.toString('ascii') === 'SCS#') return await hashFsMetadata(file, size, expectManifest);
    if (![0x04034b50, 0x06054b50].includes(signature.readUInt32LE(0))) throw invalid();
  } finally {
    await file.close();
  }
  return zipMetadata(path, expectManifest);
}
