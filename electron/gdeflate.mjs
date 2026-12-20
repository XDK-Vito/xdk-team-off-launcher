// Décodeur GDeflate (format de DirectStorage, utilisé par ETS2 pour ses textures depuis la 1.50).
// C'est du deflate découpé en tuiles de 64 Ko ; dans chaque tuile, 32 flux de bits sont entrelacés et les copies
// (longueur/distance) sont différées. Portage en JavaScript du décodeur de référence de NVIDIA libdeflate
// (lib/gdeflate_decompress_template.h, licences MIT et Apache-2.0), en lecture seule et avec des limites strictes.

const LANES = 32;
const TILE = 65536;
const GDEFLATE_ID = 4;
const PRECODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
// Symboles 257 à 287. GDeflate suit Deflate64 : 285 à 287 = longueur 3 + 16 bits en plus.
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 3, 3, 3];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 16, 16, 16];
const OFF_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153];
const OFF_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14];

const STATIC_LENS = (() => {
  const lens = new Uint8Array(288 + 32);
  lens.fill(8, 0, 144); lens.fill(9, 144, 256); lens.fill(7, 256, 280); lens.fill(8, 280, 288); lens.fill(5, 288, 320);
  return lens;
})();

const bad = () => new Error('Texture GDeflate invalide.');

/** Table de décodage d'un code de Huffman canonique (bits lus du poids faible au poids fort, comme deflate). */
function huffman(lens) {
  let bits = 0;
  const counts = new Array(16).fill(0);
  for (const length of lens) if (length) { counts[length] += 1; bits = Math.max(bits, length); }
  if (!bits) return null;
  const next = new Array(16).fill(0);
  for (let length = 1, code = 0; length <= 15; length++) { code = (code + counts[length - 1]) << 1; next[length] = code; }
  const table = new Int32Array(1 << bits).fill(-1);
  for (let symbol = 0; symbol < lens.length; symbol++) {
    const length = lens[symbol];
    if (!length) continue;
    const code = next[length]++;
    if (code >= 1 << length) throw bad();
    let reversed = 0;
    for (let i = 0; i < length; i++) reversed |= ((code >> i) & 1) << (length - 1 - i);
    for (let at = reversed; at < table.length; at += 1 << length) table[at] = (symbol << 4) | length;
  }
  return { table, mask: (1 << bits) - 1 };
}

/** Décompresse une tuile dans out[start, end). Retourne la fin de ce qui a été écrit. */
function inflateTile(input, out, start, end) {
  const lo = new Uint32Array(LANES), hi = new Uint32Array(LANES), left = new Uint8Array(LANES);
  const copyLength = new Uint32Array(LANES), copyAt = new Uint32Array(LANES);
  let lane = 0, pos = 0, isCopy = 0, at = start, final = 0;

  const word = () => {
    let value;
    if (pos + 4 <= input.length) value = input.readUInt32LE(pos);
    else { value = 0; for (let i = 0; i < 4; i++) if (pos + i < input.length) value |= input[pos + i] << (8 * i); value >>>= 0; }
    pos += 4;
    if (pos > input.length + 4 * LANES * 2) throw bad();
    return value;
  };
  const ensure = n => {
    if (left[lane] >= n) return;
    const value = word(), have = left[lane];
    if (have === 0) { lo[lane] = value; hi[lane] = 0; }
    else { lo[lane] = (lo[lane] | (value << have)) >>> 0; hi[lane] = value >>> (32 - have); }
    left[lane] = have + 32;
  };
  const remove = n => {
    if (!n) return;
    if (n > left[lane]) throw bad();
    lo[lane] = ((lo[lane] >>> n) | (hi[lane] << (32 - n))) >>> 0;
    hi[lane] >>>= n;
    left[lane] -= n;
  };
  const pop = n => { const value = n ? lo[lane] & ((1 << n) - 1) : 0; remove(n); return value; };
  const decode = code => {
    if (!code) throw bad();
    const entry = code.table[lo[lane] & code.mask];
    if (entry < 0) throw bad();
    remove(entry & 15);
    return entry >> 4;
  };
  const advance = () => { ensure(32); lane = (lane + 1) % LANES; isCopy = ((isCopy >>> 1) | (isCopy << 31)) >>> 0; };
  const doCopy = offsets => {
    const symbol = decode(offsets);
    if (symbol >= 32) throw bad();
    const distance = OFF_BASE[symbol] + pop(OFF_EXTRA[symbol]), from = copyAt[lane], length = copyLength[lane];
    if (distance > from - start) throw bad();
    for (let i = 0; i < length; i++) out[from + i] = out[from + i - distance];
  };

  for (let n = 0; n < LANES; n++) advance();
  do {
    lane = 0;
    final = pop(1);
    const type = pop(2);
    ensure(32);
    let litlen = null, offsets = null;
    if (type === 2) {
      const litlenCount = pop(5) + 257, offsetCount = pop(5) + 1, precodeCount = pop(4) + 4;
      ensure(32);
      const precodeLens = new Uint8Array(19);
      for (let i = 0; i < precodeCount; i++) { precodeLens[PRECODE_ORDER[i]] = pop(3); advance(); }
      const precode = huffman(precodeLens);
      lane = 0;
      const lens = new Uint8Array(litlenCount + offsetCount + 138);
      for (let i = 0; i < litlenCount + offsetCount;) {
        const symbol = decode(precode);
        if (symbol < 16) lens[i++] = symbol;
        else if (symbol === 16) { if (!i) throw bad(); const value = lens[i - 1], count = 3 + pop(2); lens.fill(value, i, i + count); i += count; }
        else if (symbol === 17) i += 3 + pop(3);
        else i += 11 + pop(7);
        advance();
      }
      litlen = huffman(lens.subarray(0, litlenCount));
      offsets = huffman(lens.subarray(litlenCount, litlenCount + offsetCount));
    } else if (type === 1) {
      litlen = huffman(STATIC_LENS.subarray(0, 288));
      offsets = huffman(STATIC_LENS.subarray(288));
    } else if (type === 0) {
      let length = pop(16);
      if (length > end - at) throw bad();
      while (length--) { out[at++] = pop(8); advance(); }
    } else throw bad();

    if (type !== 0) {
      lane = 0;
      for (;;) {
        if (!(isCopy & 1)) {
          const symbol = decode(litlen);
          if (symbol < 256) {
            if (at >= end) throw bad();
            out[at++] = symbol;
            advance();
            continue;
          }
          if (symbol === 256) break; // fin du bloc : pas d'avance, comme la référence
          const k = symbol - 257;
          if (k >= LEN_BASE.length) throw bad();
          const length = LEN_BASE[k] + pop(LEN_EXTRA[k]);
          if (length > end - at) throw bad();
          copyLength[lane] = length; copyAt[lane] = at; isCopy = (isCopy | 1) >>> 0;
          at += length;
        } else {
          doCopy(offsets);
          isCopy = (isCopy & ~1) >>> 0;
        }
        advance();
      }
    }
    // Les copies différées encore en attente.
    for (let n = 0; n < LANES; n++) {
      if (isCopy & 1) { doCopy(offsets); isCopy = (isCopy & ~1) >>> 0; }
      advance();
    }
  } while (!final);
  return at;
}

/** Décompresse un flux GDeflate complet. `expectedSize` (taille annoncée par l'archive) est vérifiée. */
export function gdeflateDecompress(input, expectedSize, { maxSize = 64 * 1024 * 1024 } = {}) {
  if (!Buffer.isBuffer(input) || input.length < 12) throw bad();
  if (input[0] !== GDEFLATE_ID || input[1] !== (GDEFLATE_ID ^ 0xff)) throw bad();
  const tiles = input.readUInt16LE(2), flags = input.readUInt32LE(4);
  if (!tiles || (flags & 3) !== 1) throw bad();
  const last = (flags >>> 2) & 0x3ffff;
  const size = tiles * TILE - (last ? TILE - last : 0);
  if (size > maxSize || (expectedSize !== undefined && size !== expectedSize)) throw bad();
  const table = 8, data = table + 4 * tiles;
  if (data > input.length) throw bad();
  const out = Buffer.alloc(size);
  for (let tile = 0; tile < tiles; tile++) {
    const from = tile ? input.readUInt32LE(table + 4 * tile) : 0;
    const length = tile < tiles - 1 ? input.readUInt32LE(table + 4 * (tile + 1)) - from : input.readUInt32LE(table);
    if (length < 0 || data + from + length > input.length) throw bad();
    const start = tile * TILE, end = Math.min(size, start + TILE);
    if (inflateTile(input.subarray(data + from, data + from + length), out, start, end) !== end) throw bad();
  }
  return out;
}
