// Usado no CI: baixa o Prism portátil de verdade e confere que achamos o programa.
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const prism = require('../src/core/prism');
(async () => {
  const root = process.argv[2];
  const p = await prism.ensureManaged(root, { onStatus: console.log });
  await prism.seedManagedConfig(p);
  console.log('Prism em', p.exe);
  try {
    const env = { ...process.env, APPIMAGE_EXTRACT_AND_RUN: '1', QT_QPA_PLATFORM: 'offscreen' };
    console.log(execFileSync(p.exe, ['--version'], { env, encoding: 'utf8', timeout: 60000 }));
  } catch (e) {
    console.log('(--version não respondeu, ok):', e.message.split('\n')[0]);
  }
  // segunda chamada não baixa de novo
  const again = await prism.ensureManaged(root, { onStatus: (t) => { throw new Error('baixou de novo: ' + t); } });
  if (path.resolve(again.exe) !== path.resolve(p.exe)) throw new Error('caminho mudou');
})().catch((e) => { console.error('FALHOU', e); process.exit(1); });
