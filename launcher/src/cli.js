#!/usr/bin/env node
'use strict';
// Uso sem interface:
//   node src/cli.js jogar --nick Steve [--root pasta] [--timeout 600]   instala, sincroniza e abre o jogo
//   node src/cli.js servidor --pasta /caminho/do/servidor               sincroniza os mods do servidor (side=server)
const path = require('path');
const config = require('./config');
const pack = require('./core/pack');
const teclas = require('./core/teclas');
const { Minecraft, defaultRoot } = require('./core/minecraft');

function args() {
  const a = process.argv.slice(2);
  const out = { _: [] };
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) out[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
    else out._.push(a[i]);
  }
  return out;
}

let lastPct = -1;
const onStatus = (t) => console.log(t);
const onProgress = (d, t, what) => {
  const pct = t ? Math.floor((d / t) * 10) * 10 : 100;
  if (pct !== lastPct || d === t) {
    lastPct = pct;
    if (what !== 'metadados') console.log(`  ${what}: ${d}/${t}`);
  }
};

async function main() {
  const o = args();
  const cmd = o._[0];
  if (cmd === 'servidor') {
    if (!o.pasta) throw new Error('informe --pasta do servidor');
    await pack.sync({ source: config.packSource, gameDir: path.resolve(o.pasta), side: 'server', onStatus, onProgress });
    return;
  }
  if (cmd === 'jogar' || cmd === 'instalar') {
    const root = path.resolve(o.root || defaultRoot());
    const gameDir = path.join(root, 'instance');
    const info = await pack.fetchInfo(config.packSource);
    const m = new Minecraft(root, console.log);
    const { versionId, javaBin } = await m.prepare({
      mc: info.pack.versions.minecraft,
      neoforge: info.pack.versions.neoforge,
      onStatus,
      onProgress,
    });
    await pack.sync({ source: config.packSource, gameDir, side: 'client', onStatus, onProgress, info });
    const n = teclas.migrar(gameDir);
    if (n) console.log(`Teclas de atalho do modpack aplicadas (${n}).`);
    if (cmd === 'instalar') return;
    const spec = await m.buildLaunch({ versionId, javaBin, gameDir, username: o.nick || 'Teste', memoryMB: Number(o.memoria || 3072), server: o.servidor || '' });
    console.log('Abrindo o jogo...');
    const timeout = Number(o.timeout || 0) * 1000;
    // usado no teste automático: sucesso quando o jogo termina de carregar
    const ready = /Sound engine started|Created: \d+x\d+x\d+ minecraft:textures\/atlas\/blocks/;
    const broken = /\[FATAL\]|Error during pre-loading phase|Missing or unsupported mandatory dependencies/;
    await new Promise((resolve, reject) => {
      let ok = false;
      let failed = false;
      const p = m.launch(
        spec,
        (t) => {
          process.stdout.write(t);
          if (timeout && !ok && broken.test(t)) {
            failed = true;
            console.log('\n[TESTE] O jogo carregou com erro de mods.');
            setTimeout(() => p.kill(), 2000);
          }
          if (timeout && !ok && !failed && ready.test(t)) {
            ok = true;
            console.log('\n[TESTE] Jogo carregou com sucesso.');
            setTimeout(() => p.kill(), 3000);
          }
        },
        (code) => (timeout ? (ok ? resolve() : reject(new Error(`jogo fechou antes de carregar (código ${code})`))) : resolve())
      );
      if (timeout) setTimeout(() => !ok && (p.kill(), reject(new Error('tempo esgotado esperando o jogo carregar'))), timeout);
    });
    return;
  }
  console.log('Comandos: jogar | instalar | servidor');
  process.exitCode = 2;
}

main().catch((e) => {
  console.error('ERRO:', e.message);
  process.exit(1);
});
