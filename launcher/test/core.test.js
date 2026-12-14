'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Minecraft, ruleAllows, mavenPath } = require('../src/core/minecraft');

test('uuid offline igual ao do servidor vanilla', () => {
  // UUID.nameUUIDFromBytes("OfflinePlayer:Notch")
  assert.strictEqual(Minecraft.offlineUUID('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f');
});

test('caminho maven', () => {
  assert.strictEqual(mavenPath('net.neoforged:neoforge:21.1.268:universal'), 'net/neoforged/neoforge/21.1.268/neoforge-21.1.268-universal.jar');
  assert.strictEqual(mavenPath('a.b:c:1@zip'), 'a/b/c/1/c-1.zip');
});

test('regras de sistema', () => {
  const me = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
  assert.ok(ruleAllows([{ action: 'allow', os: { name: me } }]));
  assert.ok(!ruleAllows([{ action: 'allow', os: { name: 'nada' } }]));
  assert.ok(!ruleAllows([{ action: 'allow', features: { is_demo_user: true } }]));
});
