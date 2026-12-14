'use strict';
// Downloads com verificação de hash, tentativas e paralelismo.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const UA = 'OmniCraftLauncher/1.0';

async function fetchRetry(url, opts = {}, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status} em ${url}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    } catch (e) {
      lastErr = new Error(`${e.message} em ${url}`);
    }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw lastErr;
}

async function getJSON(url) {
  return (await fetchRetry(url)).json();
}
async function getText(url) {
  return (await fetchRetry(url)).text();
}

function hashFile(file, algo) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

async function fileMatches(file, algo, hash, size) {
  try {
    const st = await fs.promises.stat(file);
    if (size != null && st.size !== size) return false;
    if (!hash) return size == null ? true : st.size === size;
    return (await hashFile(file, algo)) === hash.toLowerCase();
  } catch {
    return false;
  }
}

// download({url, dest, hash, algo, size}) -> baixa para .part, confere o hash, renomeia.
async function download(item) {
  const { url, dest, hash, algo = 'sha1', size } = item;
  if (await fileMatches(dest, algo, hash, size)) return false;
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const tmp = dest + '.part';
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetchRetry(url);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
      if (hash && (await hashFile(tmp, algo)) !== hash.toLowerCase()) throw new Error(`arquivo corrompido: ${url}`);
      await fs.promises.rename(tmp, dest);
      return true;
    } catch (e) {
      lastErr = e;
      await fs.promises.rm(tmp, { force: true });
    }
  }
  throw lastErr;
}

// Baixa uma lista em paralelo, chamando onProgress(feitos, total).
async function downloadAll(items, onProgress, concurrency = 12) {
  let done = 0;
  let next = 0;
  const total = items.length;
  onProgress && onProgress(0, total);
  async function worker() {
    while (next < items.length) {
      const item = items[next++];
      await download(item);
      done++;
      onProgress && onProgress(done, total);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}

module.exports = { fetchRetry, getJSON, getText, hashFile, fileMatches, download, downloadAll, UA };
