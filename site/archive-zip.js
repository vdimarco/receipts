// Reads only the post files out of an X archive ZIP, on this device.
// The archive is untrusted data: nothing in it is run, and messages, media and
// every other entry are never read. Large archives work because only the
// directory at the end of the ZIP and the post entries themselves are sliced
// from the file.
(() => {
  "use strict";
  const POSTS = /^(?:[^/]*\/)?data\/tweets(?:-part[1-9][0-9]*)?\.js$/i;
  const PART_LIMIT = 256 * 1024 * 1024;
  const TOTAL_LIMIT = 1024 * 1024 * 1024;
  const fail = message => { throw new Error(message); };
  const notArchive = () => fail("This is not an X archive ZIP.");

  async function bytes(file, start, end) {
    if (start < 0 || end > file.size || start > end) notArchive();
    return new Uint8Array(await file.slice(start, end).arrayBuffer());
  }
  const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
  function big(v, at) {
    const n = v.getBigUint64(at, true);
    if (n > BigInt(Number.MAX_SAFE_INTEGER)) notArchive();
    return Number(n);
  }

  // End of central directory, then the ZIP64 record when the archive needs it.
  async function directory(file) {
    const tailStart = Math.max(0, file.size - 65557);
    const tail = await bytes(file, tailStart, file.size);
    const t = view(tail);
    let at = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (t.getUint32(i, true) === 0x06054b50) { at = i; break; }
    if (at < 0) notArchive();
    let count = t.getUint16(at + 10, true), size = t.getUint32(at + 12, true), offset = t.getUint32(at + 16, true);
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
      const locAt = at - 20;
      if (locAt < 0 || t.getUint32(locAt, true) !== 0x07064b50) notArchive();
      const recAt = big(t, locAt + 8);
      const rec = view(await bytes(file, recAt, recAt + 56));
      if (rec.getUint32(0, true) !== 0x06064b50) notArchive();
      count = big(rec, 32); size = big(rec, 40); offset = big(rec, 48);
    }
    if (offset + size > file.size || size > 64 * 1024 * 1024) notArchive();
    return { count, list: await bytes(file, offset, offset + size) };
  }

  function entries({ count, list }) {
    const v = view(list), names = new TextDecoder("utf-8"), found = [];
    let at = 0;
    for (let n = 0; n < count; n++) {
      if (at + 46 > list.length || v.getUint32(at, true) !== 0x02014b50) notArchive();
      const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), crc = v.getUint32(at + 16, true);
      let packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true);
      const nameLen = v.getUint16(at + 28, true), extraLen = v.getUint16(at + 30, true), noteLen = v.getUint16(at + 32, true);
      let local = v.getUint32(at + 42, true);
      const name = names.decode(list.subarray(at + 46, at + 46 + nameLen));
      // ZIP64 sizes and offsets live in extra field 0x0001, in this order.
      let x = at + 46 + nameLen;
      const extraEnd = x + extraLen;
      while (x + 4 <= extraEnd) {
        const id = v.getUint16(x, true), len = v.getUint16(x + 2, true);
        if (id === 1) {
          let p = x + 4;
          if (size === 0xffffffff) { size = big(v, p); p += 8; }
          if (packed === 0xffffffff) { packed = big(v, p); p += 8; }
          if (local === 0xffffffff) { local = big(v, p); }
        }
        x += 4 + len;
      }
      if (POSTS.test(name) && !name.includes("..")) found.push({ name, flags, method, crc, packed, size, local });
      at = extraEnd + noteLen;
    }
    return found;
  }

  let table;
  function crc32(data) {
    if (!table) {
      table = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[i] = c >>> 0;
      }
    }
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function inflate(data, size) {
    if (typeof DecompressionStream !== "function") fail("This browser can't open ZIP files. Unzip the archive and choose data/tweets.js.");
    const out = new Uint8Array(size);
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    let filled = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (filled + value.length > size) { reader.cancel(); notArchive(); }
      out.set(value, filled);
      filled += value.length;
    }
    if (filled !== size) notArchive();
    return out;
  }

  async function read(file, e) {
    if (e.flags & 1) fail("This archive is password protected. Unzip it and choose data/tweets.js.");
    if (e.size > PART_LIMIT) fail("A post file in this archive is larger than 256 MiB.");
    const head = view(await bytes(file, e.local, e.local + 30));
    if (head.getUint32(0, true) !== 0x04034b50) notArchive();
    const endName = e.local + 30 + head.getUint16(26, true);
    const localName = new TextDecoder("utf-8", {fatal:true}).decode(await bytes(file, e.local + 30, endName));
    if (localName !== e.name || head.getUint16(8, true) !== e.method || (head.getUint16(6, true) & 1)) notArchive();
    const start = endName + head.getUint16(28, true);
    // Bound compressed reads too. Deflate may add a little overhead.
    if (e.packed > PART_LIMIT + 1024 * 1024 || (e.method === 0 && e.size !== e.packed)) notArchive();
    const packed = await bytes(file, start, start + e.packed);
    let data;
    if (e.method === 0) data = packed;
    else if (e.method === 8) data = await inflate(packed, e.size);
    else fail("This archive uses a ZIP format the page can't read. Unzip it and choose data/tweets.js.");
    if (data.length !== e.size || crc32(data) !== e.crc) fail("A post file in this archive is damaged. Download the archive again.");
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  }

  const order = name => { const m = /tweets(?:-part([0-9]+))?\.js$/i.exec(name); return m && m[1] ? Number(m[1]) : 0; };

  // The on-device reader consumes each part before decoding the next.
  async function postFiles(file, consume) {
    const found = entries(await directory(file)).sort((a, b) => order(a.name) - order(b.name));
    if (!found.length) fail("No post file in this ZIP. Choose the archive X sent you, or data/tweets.js from it.");
    if (found.reduce((n, e) => n + e.size, 0) > TOTAL_LIMIT) fail("The post files in this archive are larger than 1 GiB in total.");
    const texts = [];
    for (const e of found) {
      const text = await read(file, e);
      if (consume) consume(text);
      else texts.push(text);
    }
    return texts;
  }

  globalThis.ReceiptsZip = Object.freeze({ postFiles, crc32 });
})();
