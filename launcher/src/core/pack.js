'use strict';
// Sincroniza o modpack (formato packwiz) publicado pelo omnicraft-publicar para uma pasta do jogo.
const fs = require('fs');
const path = require('path');
const TOML = require('smol-toml');
const net = require('./net');

const STATE_FILE = '.omnicraft-pack.json';

// Resolve a URL base do pack. Com GitHub, fixa no commit mais recente para que
// pack.toml, index.toml e os arquivos venham todos da mesma versão (sem cache velho).
async function resolveBase(source) {
  if (source.url) return source.url.endsWith('/') ? source.url : source.url + '/';
  const { repo, branch = 'main', dir = 'pack' } = source.github;
  let ref = branch;
  try {
    const c = await net.getJSON(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`);
    if (c && c.sha) ref = c.sha;
  } catch {
    // limite da API do GitHub: usa o branch (pode vir com até 5 min de atraso)
  }
  return `https://raw.githubusercontent.com/${repo}/${ref}/${dir ? dir + '/' : ''}`;
}

function safeJoin(root, rel) {
  const norm = path.normalize(rel).replace(/^([/\\])+/, '');
  if (norm.startsWith('..') || path.isAbsolute(norm) || norm.split(/[/\\]/).includes('..')) {
    throw new Error(`caminho inválido no modpack: ${rel}`);
  }
  return path.join(root, norm);
}

function urlFor(base, rel) {
  return base + rel.split('/').map(encodeURIComponent).join('/');
}

const ALGOS = { sha1: 'sha1', sha256: 'sha256', sha512: 'sha512', md5: 'md5' };

async function readState(gameDir) {
  try {
    return JSON.parse(await fs.promises.readFile(path.join(gameDir, STATE_FILE), 'utf8'));
  } catch {
    return { version: null, files: {} };
  }
}

// Busca só as informações do pack (versão, Minecraft, NeoForge, servidor).
async function fetchInfo(source) {
  const base = await resolveBase(source);
  let packText;
  try {
    packText = await net.getText(base + 'pack.toml');
  } catch (e) {
    if (/HTTP 404/.test(e.message)) throw new Error('O modpack ainda não foi publicado. Aguarde o Artur publicar e tente de novo.');
    throw new Error('Não consegui baixar o modpack. Verifique sua internet. (' + e.message + ')');
  }
  const pack = TOML.parse(packText);
  let extra = {};
  try {
    extra = await net.getJSON(base + 'omnicraft.json');
  } catch {}
  return { base, pack, extra };
}

/**
 * sync({source, gameDir, side, onStatus, onProgress, info})
 * side: 'client' ou 'server'. Retorna as informações do pack.
 */
async function sync({ source, gameDir, side = 'client', onStatus = () => {}, onProgress = () => {}, info }) {
  onStatus('Verificando atualizações do modpack...');
  info = info || (await fetchInfo(source));
  const { base, pack } = info;
  await fs.promises.mkdir(gameDir, { recursive: true });
  const state = await readState(gameDir);

  const idxRel = pack.index.file;
  const idxText = await net.getText(urlFor(base, idxRel));
  const idxBase = base + (path.posix.dirname(idxRel) === '.' ? '' : path.posix.dirname(idxRel) + '/');
  const index = TOML.parse(idxText);
  const idxAlgo = ALGOS[index['hash-format'] || 'sha256'];

  const newFiles = {};
  const jobs = [];
  const entries = index.files || [];
  let i = 0;
  for (const e of entries) {
    onProgress(++i, entries.length, 'metadados');
    const key = e.file;
    const prev = state.files[key];
    if (e.metafile) {
      // reaproveita se o .pw.toml não mudou e o arquivo ainda existe
      if (prev && prev.hash === e.hash && prev.target) {
        if (prev.skip) {
          newFiles[key] = prev;
          continue;
        }
        const dest = safeJoin(gameDir, prev.target);
        if (await net.fileMatches(dest, prev.algo, prev.targetHash)) {
          newFiles[key] = prev;
          continue;
        }
      }
      const meta = TOML.parse(await net.getText(urlFor(idxBase, key)));
      const s = meta.side || 'both';
      const target = path.posix.join(path.posix.dirname(key), meta.filename);
      if (s !== 'both' && s !== side) {
        newFiles[key] = { hash: e.hash, target, skip: true };
        continue;
      }
      const algo = ALGOS[meta.download['hash-format']];
      if (!algo) throw new Error(`formato de hash desconhecido em ${key}`);
      jobs.push({ url: meta.download.url, dest: safeJoin(gameDir, target), hash: meta.download.hash, algo });
      newFiles[key] = { hash: e.hash, target, algo, targetHash: meta.download.hash };
    } else {
      const dest = safeJoin(gameDir, key);
      // só sobrescreve se o arquivo mudou no pack (preserva ajustes locais do jogador)
      if (prev && prev.hash === e.hash && fs.existsSync(dest)) {
        newFiles[key] = prev;
        continue;
      }
      jobs.push({ url: urlFor(idxBase, key), dest, hash: e.hash, algo: idxAlgo });
      newFiles[key] = { hash: e.hash, target: key, algo: idxAlgo, targetHash: e.hash };
    }
  }

  // remove o que saiu do pack
  const keepTargets = new Set(Object.values(newFiles).filter((f) => !f.skip).map((f) => f.target));
  let removed = 0;
  for (const [key, f] of Object.entries(state.files)) {
    if (f.skip || !f.target || keepTargets.has(f.target)) continue;
    if (newFiles[key] && !newFiles[key].skip && newFiles[key].target === f.target) continue;
    await fs.promises.rm(safeJoin(gameDir, f.target), { force: true });
    removed++;
  }
  // arquivos que eram de um lado e agora são ignorados neste lado
  for (const [key, f] of Object.entries(newFiles)) {
    const p = state.files[key];
    if (f.skip && p && !p.skip && p.target && !keepTargets.has(p.target)) {
      await fs.promises.rm(safeJoin(gameDir, p.target), { force: true });
    }
  }

  if (jobs.length) onStatus(`Baixando ${jobs.length} arquivo(s) do modpack...`);
  await net.downloadAll(jobs, (d, t) => onProgress(d, t, 'modpack'), 8);

  await fs.promises.writeFile(
    path.join(gameDir, STATE_FILE),
    JSON.stringify({ version: pack.version, files: newFiles }, null, 1)
  );
  onStatus(`Modpack atualizado (versão ${pack.version}).`);
  return { ...info, downloaded: jobs.length, removed };
}

module.exports = { sync, fetchInfo, resolveBase };
