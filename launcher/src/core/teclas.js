'use strict';
// Teclas de atalho do modpack.
//
// As teclas padrão do OmniCraft ficam no pack em config/defaultoptions/keybindings.txt e quem aplica é o
// mod Default Options: para quem nunca jogou, e para teclas de mods novos, elas já nascem certas. Mas o
// Default Options não mexe em teclas que já estão no options.txt de quem jogou antes delas existirem.
//
// Este módulo faz essa troca UMA VEZ por jogador e por tecla: só troca a tecla se ela ainda estiver no
// padrão original do mod (config/omnicraft/teclas-originais.txt), ou seja, se o jogador nunca mexeu nela.
// Depois disso o launcher nunca mais toca nas teclas: o jogador muda o que quiser e as atualizações do
// modpack não desfazem.
const fs = require('fs');
const path = require('path');

const NOVAS = 'config/defaultoptions/keybindings.txt';
const ORIGINAIS = 'config/omnicraft/teclas-originais.txt';
const ESTADO = '.omnicraft-teclas.json';

// "key_<nome>:<tecla>[:<modificadores>]" -> Map(nome -> "tecla[:modificadores]")
function parse(text) {
  const m = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('key_')) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    m.set(line.slice(4, i), line.slice(i + 1).trim());
  }
  return m;
}

function readIf(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/** Retorna quantas teclas foram trocadas no options.txt. */
function migrar(gameDir) {
  const novasTxt = readIf(path.join(gameDir, NOVAS));
  const originaisTxt = readIf(path.join(gameDir, ORIGINAIS));
  if (novasTxt == null || originaisTxt == null) return 0;
  const novas = parse(novasTxt);
  const originais = parse(originaisTxt);

  const estadoPath = path.join(gameDir, ESTADO);
  let feitas = [];
  try {
    feitas = JSON.parse(fs.readFileSync(estadoPath, 'utf8')).feitas || [];
  } catch {}
  const jaFeitas = new Set(feitas);
  const pendentes = [...novas.keys()].filter((k) => !jaFeitas.has(k));
  if (!pendentes.length) return 0;

  let trocadas = 0;
  const optPath = path.join(gameDir, 'options.txt');
  const opt = readIf(optPath);
  if (opt != null) {
    const pend = new Set(pendentes);
    const eol = opt.includes('\r\n') ? '\r\n' : '\n';
    const linhas = opt.split(/\r?\n/).map((line) => {
      if (!line.startsWith('key_')) return line;
      const i = line.indexOf(':');
      const nome = line.slice(4, i);
      if (i < 0 || !pend.has(nome)) return line;
      const atual = line.slice(i + 1).trim();
      // só troca o que o jogador nunca mexeu (ainda no padrão original do mod)
      if (!originais.has(nome) || atual !== originais.get(nome) || atual === novas.get(nome)) return line;
      trocadas++;
      return `key_${nome}:${novas.get(nome)}`;
    });
    if (trocadas) fs.writeFileSync(optPath, linhas.join(eol));
  }
  // sem options.txt (primeira vez): o Default Options já aplica tudo, só registra
  fs.writeFileSync(estadoPath, JSON.stringify({ feitas: [...jaFeitas, ...pendentes] }, null, 1));
  return trocadas;
}

module.exports = { migrar, parse };
