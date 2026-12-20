'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { migrar } = require('../src/core/teclas');

function jogo(options) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'teclas-'));
  fs.mkdirSync(path.join(d, 'config/defaultoptions'), { recursive: true });
  fs.mkdirSync(path.join(d, 'config/omnicraft'), { recursive: true });
  fs.writeFileSync(
    path.join(d, 'config/defaultoptions/keybindings.txt'),
    'key_key.curios.open.desc:key.keyboard.unknown\nkey_key.minephone.open:key.keyboard.y\nkey_key.emotecraft.fastchoose:key.keyboard.unknown\n'
  );
  fs.writeFileSync(
    path.join(d, 'config/omnicraft/teclas-originais.txt'),
    'key_key.curios.open.desc:key.keyboard.g\nkey_key.minephone.open:key.keyboard.k\nkey_key.emotecraft.fastchoose:key.keyboard.b\n'
  );
  if (options != null) fs.writeFileSync(path.join(d, 'options.txt'), options);
  return d;
}
const ler = (d) => fs.readFileSync(path.join(d, 'options.txt'), 'utf8');

test('troca só as teclas que o jogador nunca mexeu, e só uma vez', () => {
  const d = jogo('version:3955\r\nkey_key.curios.open.desc:key.keyboard.g\r\nkey_key.minephone.open:key.keyboard.k\r\nkey_key.emotecraft.fastchoose:key.mouse.5\r\nkey_key.jump:key.keyboard.space\r\n');
  assert.strictEqual(migrar(d), 2);
  assert.strictEqual(
    ler(d),
    'version:3955\r\nkey_key.curios.open.desc:key.keyboard.unknown\r\nkey_key.minephone.open:key.keyboard.y\r\nkey_key.emotecraft.fastchoose:key.mouse.5\r\nkey_key.jump:key.keyboard.space\r\n'
  );
  // o jogador volta o celular para K: a próxima atualização não desfaz
  fs.writeFileSync(path.join(d, 'options.txt'), ler(d).replace('minephone.open:key.keyboard.y', 'minephone.open:key.keyboard.k'));
  assert.strictEqual(migrar(d), 0);
  assert.match(ler(d), /minephone\.open:key\.keyboard\.k/);
});

test('primeira vez (sem options.txt): não cria nada, o Default Options cuida', () => {
  const d = jogo(null);
  assert.strictEqual(migrar(d), 0);
  assert.ok(!fs.existsSync(path.join(d, 'options.txt')));
  // e depois de jogar, mesmo que a tecla esteja no padrão antigo, não mexe mais
  fs.writeFileSync(path.join(d, 'options.txt'), 'key_key.curios.open.desc:key.keyboard.g\n');
  assert.strictEqual(migrar(d), 0);
});

test('tecla nova no pack depois: aplica só ela', () => {
  const d = jogo('key_key.curios.open.desc:key.keyboard.g\nkey_key.voice_chat_group:key.keyboard.g\n');
  migrar(d);
  fs.appendFileSync(path.join(d, 'config/defaultoptions/keybindings.txt'), 'key_key.voice_chat_group:key.keyboard.unknown\n');
  fs.appendFileSync(path.join(d, 'config/omnicraft/teclas-originais.txt'), 'key_key.voice_chat_group:key.keyboard.g\n');
  fs.writeFileSync(path.join(d, 'options.txt'), 'key_key.curios.open.desc:key.keyboard.g\nkey_key.voice_chat_group:key.keyboard.g\n');
  assert.strictEqual(migrar(d), 1);
  assert.strictEqual(ler(d), 'key_key.curios.open.desc:key.keyboard.g\nkey_key.voice_chat_group:key.keyboard.unknown\n');
});

test('sem os arquivos do pack não faz nada', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'teclas-'));
  fs.writeFileSync(path.join(d, 'options.txt'), 'key_key.curios.open.desc:key.keyboard.g\n');
  assert.strictEqual(migrar(d), 0);
});
