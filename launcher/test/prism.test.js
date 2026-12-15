'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const prism = require('../src/core/prism');

test('writeIni troca e adiciona chaves sem perder o resto', () => {
  const orig = '[General]\nname=OmniCraft\nMaxMemAlloc=2048\nlastLaunchTime=123\n\n[Outra]\nMaxMemAlloc=1\n';
  const out = prism.writeIni(orig, { MaxMemAlloc: '6144', OverrideMemory: 'true' });
  const m = prism.readIni(out);
  assert.strictEqual(m.get('MaxMemAlloc'), '6144');
  assert.strictEqual(m.get('OverrideMemory'), 'true');
  assert.strictEqual(m.get('lastLaunchTime'), '123');
  assert.ok(out.includes('[Outra]\nMaxMemAlloc=1'));
});

test('instância do Prism recebe memória, servidor e Java do launcher', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-'));
  try {
    const p = { exe: '/x/prismlauncher', data };
    const opts = { mc: '1.21.1', neoforge: '21.1.268', server: 'mc.exemplo.com:25565', memoryMB: 6144, javaPath: '/j/bin/java' };
    const dir = await prism.ensureInstance(p, opts);
    assert.ok(fs.existsSync(dir));
    const cfgPath = path.join(data, 'instances', 'OmniCraft', 'instance.cfg');
    // o Prism grava coisas próprias; uma segunda abertura com outra RAM deve preservar
    fs.appendFileSync(cfgPath, 'totalTimePlayed=99\n');
    await prism.ensureInstance(p, { ...opts, memoryMB: 4096 });
    const m = prism.readIni(fs.readFileSync(cfgPath, 'utf8'));
    assert.strictEqual(m.get('MaxMemAlloc'), '4096');
    assert.strictEqual(m.get('OverrideMemory'), 'true');
    assert.strictEqual(m.get('JoinServerOnLaunchAddress'), 'mc.exemplo.com:25565');
    assert.strictEqual(m.get('JavaPath'), '/j/bin/java');
    assert.strictEqual(m.get('totalTimePlayed'), '99');
    const pack = JSON.parse(fs.readFileSync(path.join(data, 'instances', 'OmniCraft', 'mmc-pack.json'), 'utf8'));
    assert.strictEqual(pack.components[1].version, '21.1.268');
    assert.strictEqual(prism.hasMicrosoftAccount(p), false);
    fs.writeFileSync(path.join(data, 'accounts.json'), JSON.stringify({ accounts: [{ type: 'MSA' }], formatVersion: 3 }));
    assert.strictEqual(prism.hasMicrosoftAccount(p), true);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});
