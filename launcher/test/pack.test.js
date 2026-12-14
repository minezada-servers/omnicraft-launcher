'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { sync } = require('../src/core/pack');

const sha = (algo, b) => crypto.createHash(algo).update(b).digest('hex');

function writePack(dir, files, metas) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let idx = 'hash-format = "sha256"\n';
  const put = (rel, data, meta) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), data);
    idx += `\n[[files]]\nfile = ${JSON.stringify(rel)}\nhash = "${sha('sha256', data)}"\n${meta ? 'metafile = true\n' : ''}`;
  };
  for (const [rel, data] of Object.entries(files)) put(rel, data, false);
  for (const [rel, m] of Object.entries(metas)) {
    put(rel, `name = "x"\nfilename = ${JSON.stringify(m.filename)}\nside = "${m.side}"\n\n[download]\nurl = "${m.url}"\nhash-format = "sha512"\nhash = "${sha('sha512', m.data)}"\n`, true);
  }
  fs.writeFileSync(path.join(dir, 'index.toml'), idx);
  fs.writeFileSync(
    path.join(dir, 'pack.toml'),
    `name = "T"\nversion = "1"\npack-format = "packwiz:1.1.0"\n[index]\nfile = "index.toml"\nhash-format = "sha256"\nhash = "${sha('sha256', idx)}"\n[versions]\nminecraft = "1.21.1"\nneoforge = "21.1.268"\n`
  );
}

test('sincroniza, atualiza e remove arquivos do modpack', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-'));
  const packDir = path.join(tmp, 'pack');
  const cdn = { '/cdn/a.jar': Buffer.from('AAA'), '/cdn/c.jar': Buffer.from('CCC-cliente') };
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url);
    if (cdn[u]) return res.end(cdn[u]);
    const p = path.join(packDir, u.replace(/^\/pack\//, ''));
    if (u.startsWith('/pack/') && fs.existsSync(p)) return res.end(fs.readFileSync(p));
    res.statusCode = 404;
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const source = { url: base + '/pack/' };
  try {
    writePack(packDir, { 'config/x.toml': 'v=1', 'mods/proprio mod.jar': 'PROPRIO' }, {
      'mods/a.pw.toml': { filename: 'a-1.0.jar', side: 'both', url: base + '/cdn/a.jar', data: cdn['/cdn/a.jar'] },
      'mods/c.pw.toml': { filename: 'c.jar', side: 'client', url: base + '/cdn/c.jar', data: cdn['/cdn/c.jar'] },
    });
    const cli = path.join(tmp, 'cli');
    const svr = path.join(tmp, 'svr');
    let r = await sync({ source, gameDir: cli, side: 'client' });
    assert.strictEqual(r.downloaded, 4);
    assert.strictEqual(fs.readFileSync(path.join(cli, 'mods/a-1.0.jar'), 'utf8'), 'AAA');
    assert.ok(fs.existsSync(path.join(cli, 'mods/c.jar')));
    assert.ok(fs.existsSync(path.join(cli, 'mods/proprio mod.jar')));
    await sync({ source, gameDir: svr, side: 'server' });
    assert.ok(!fs.existsSync(path.join(svr, 'mods/c.jar')), 'mod só de cliente não vai pro servidor');

    // segunda vez: nada para baixar
    r = await sync({ source, gameDir: cli, side: 'client' });
    assert.strictEqual(r.downloaded, 0);

    // jogador adiciona um mod próprio: deve ficar
    fs.writeFileSync(path.join(cli, 'mods/meu.jar'), 'meu');

    // atualização: config muda, mod c sai, proprio sai
    writePack(packDir, { 'config/x.toml': 'v=2' }, {
      'mods/a.pw.toml': { filename: 'a-1.0.jar', side: 'both', url: base + '/cdn/a.jar', data: cdn['/cdn/a.jar'] },
    });
    r = await sync({ source, gameDir: cli, side: 'client' });
    assert.strictEqual(fs.readFileSync(path.join(cli, 'config/x.toml'), 'utf8'), 'v=2');
    assert.ok(!fs.existsSync(path.join(cli, 'mods/c.jar')));
    assert.ok(!fs.existsSync(path.join(cli, 'mods/proprio mod.jar')));
    assert.ok(fs.existsSync(path.join(cli, 'mods/a-1.0.jar')));
    assert.ok(fs.existsSync(path.join(cli, 'mods/meu.jar')));
    assert.strictEqual(r.removed, 2);
  } finally {
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('recusa caminhos fora da pasta do jogo', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-'));
  const packDir = path.join(tmp, 'pack');
  const srv = http.createServer((req, res) => {
    const p = path.join(packDir, decodeURIComponent(req.url).replace(/^\/pack\//, ''));
    fs.existsSync(p) ? res.end(fs.readFileSync(p)) : ((res.statusCode = 404), res.end());
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    writePack(packDir, {}, {});
    const idx = 'hash-format = "sha256"\n\n[[files]]\nfile = "../fora.txt"\nhash = "00"\n';
    fs.writeFileSync(path.join(packDir, 'index.toml'), idx);
    const packToml = fs.readFileSync(path.join(packDir, 'pack.toml'), 'utf8').replace(/hash = "[0-9a-f]+"/, `hash = "${sha('sha256', idx)}"`);
    fs.writeFileSync(path.join(packDir, 'pack.toml'), packToml);
    await assert.rejects(sync({ source: { url: `http://127.0.0.1:${srv.address().port}/pack/` }, gameDir: path.join(tmp, 'g') }), /caminho inválido/);
  } finally {
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
