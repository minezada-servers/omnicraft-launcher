'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const config = require('./config');
const pack = require('./core/pack');
const prism = require('./core/prism');
const { Minecraft, defaultRoot } = require('./core/minecraft');

const root = defaultRoot();
const settingsFile = path.join(root, 'launcher-config.json');
const gameDir = path.join(root, 'instance');
let win;
let busy = false;
let game = null;

function totalRamMB() {
  return Math.floor(os.totalmem() / 1024 / 1024);
}

function loadSettings() {
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  } catch {}
  return { nick: '', memoryMB: config.defaultMemoryMB, prismExe: '', ...s };
}
function saveSettings(s) {
  fs.mkdirSync(root, { recursive: true });
  const cur = loadSettings();
  const next = { ...cur, ...s };
  fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2));
  return next;
}

const send = (ch, ...a) => win && !win.isDestroyed() && win.webContents.send(ch, ...a);
const status = (t) => {
  log(t);
  send('status', t);
};
const progress = (d, t, what) => send('progress', { done: d, total: t, what });
function log(line) {
  send('log', line);
  try {
    fs.appendFileSync(path.join(root, 'launcher.log'), `[${new Date().toISOString()}] ${line}\n`);
  } catch {}
}

function validNick(n) {
  return /^[A-Za-z0-9_]{3,16}$/.test(n || '');
}

async function guarded(fn) {
  if (busy) return { ok: false, error: 'Já tem uma tarefa em andamento.' };
  busy = true;
  send('busy', true);
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    log('ERRO: ' + (e.stack || e.message));
    return { ok: false, error: e.message };
  } finally {
    busy = false;
    send('busy', false);
  }
}

async function play() {
  const s = loadSettings();
  if (!validNick(s.nick)) throw new Error('Escolha um nick de 3 a 16 caracteres (letras, números e _).');
  if (game) throw new Error('O jogo já está aberto.');
  fs.mkdirSync(root, { recursive: true });
  const info = await pack.fetchInfo(config.packSource);
  const mc = info.pack.versions.minecraft;
  const neo = info.pack.versions.neoforge;
  send('pack', { version: info.pack.version, mc, neo, server: info.extra.servidor || '' });
  const m = new Minecraft(root, log);
  const { versionId, javaBin } = await m.prepare({ mc, neoforge: neo, onStatus: status, onProgress: progress });
  await pack.sync({ source: config.packSource, gameDir, side: 'client', onStatus: status, onProgress: progress, info });
  status('Abrindo o Minecraft...');
  const spec = await m.buildLaunch({
    versionId,
    javaBin,
    gameDir,
    username: s.nick,
    memoryMB: s.memoryMB,
    server: info.extra.servidor || '',
  });
  game = m.launch(spec, (t) => t.split(/\r?\n/).filter(Boolean).forEach((l) => send('log', l)), (code) => {
    game = null;
    send('game', false);
    if (win && !win.isDestroyed()) win.restore();
    status(code === 0 ? 'Jogo fechado.' : `O jogo fechou com erro (código ${code}). Veja o registro abaixo.`);
  });
  send('game', true);
  setTimeout(() => win && !win.isDestroyed() && game && win.minimize(), 4000);
  return {};
}

async function playPrism() {
  const s = loadSettings();
  const p = prism.find(s.prismExe);
  if (!p) {
    return { needPrism: true };
  }
  const info = await pack.fetchInfo(config.packSource);
  const mc = info.pack.versions.minecraft;
  const neo = info.pack.versions.neoforge;
  const server = info.extra.servidor || '';
  send('pack', { version: info.pack.version, mc, neo, server });
  const dir = await prism.ensureInstance(p, { mc, neoforge: neo, server, memoryMB: s.memoryMB });
  await pack.sync({ source: config.packSource, gameDir: dir, side: 'client', onStatus: status, onProgress: progress, info });
  status('Abrindo pelo Prism Launcher... (faça login com sua conta Microsoft no Prism, se ainda não fez)');
  prism.launch(p, server);
  return {};
}

function createWindow() {
  win = new BrowserWindow({
    width: 960,
    height: 620,
    minWidth: 820,
    minHeight: 560,
    title: 'OmniCraft Launcher',
    backgroundColor: '#14161c',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

ipcMain.handle('settings:get', () => ({ ...loadSettings(), totalRamMB: totalRamMB(), root, appVersion: app.getVersion() }));
ipcMain.handle('settings:save', (_e, s) => saveSettings({ nick: s.nick, memoryMB: s.memoryMB }));
ipcMain.handle('pack:info', async () => {
  try {
    const info = await pack.fetchInfo(config.packSource);
    return { version: info.pack.version, mc: info.pack.versions.minecraft, neo: info.pack.versions.neoforge, server: info.extra.servidor || '' };
  } catch (e) {
    log('Não foi possível verificar o modpack: ' + e.message);
    return { error: e.message };
  }
});
ipcMain.handle('play', () => guarded(play));
ipcMain.handle('play:prism', () => guarded(playPrism));
ipcMain.handle('prism:choose', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Onde está o Prism Launcher?',
    properties: ['openFile'],
    filters: process.platform === 'win32' ? [{ name: 'Prism Launcher', extensions: ['exe'] }] : [],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return saveSettings({ prismExe: r.filePaths[0] });
});
ipcMain.handle('folder:open', () => {
  fs.mkdirSync(gameDir, { recursive: true });
  return shell.openPath(gameDir);
});
ipcMain.handle('open:external', (_e, u) => {
  if (/^https:\/\//.test(u)) shell.openExternal(u);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    createWindow();
    require('./updater').start(log);
  });
  app.on('window-all-closed', () => app.quit());
}
