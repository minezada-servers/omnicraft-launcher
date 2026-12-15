'use strict';
// Integração com o Prism Launcher para quem tem conta original da Microsoft.
// Se o jogador já tem o Prism, usamos o dele (com as contas já logadas). Se não tem,
// o launcher baixa uma cópia portátil do Prism só para o OmniCraft, já configurada.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const net = require('./net');

const INSTANCE = 'OmniCraft';
const IS_WIN = process.platform === 'win32';
const RELEASES_API = 'https://api.github.com/repos/PrismLauncher/PrismLauncher/releases/latest';

function candidates() {
  const home = os.homedir();
  if (IS_WIN) {
    const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      { data: path.join(appdata, 'PrismLauncher'), exe: path.join(local, 'Programs', 'PrismLauncher', 'prismlauncher.exe') },
      { data: path.join(appdata, 'PrismLauncher'), exe: path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PrismLauncher', 'prismlauncher.exe') },
    ];
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  let which = null;
  try {
    which = execFileSync('which', ['prismlauncher'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {}
  return [
    { data: path.join(xdg, 'PrismLauncher'), exe: which },
    { data: path.join(home, '.var', 'app', 'org.prismlauncher.PrismLauncher', 'data', 'PrismLauncher'), flatpak: 'org.prismlauncher.PrismLauncher' },
  ];
}

// Prism que o jogador já tem instalado (com as contas dele). null se não tiver.
function findInstalled(customExe) {
  if (customExe && fs.existsSync(customExe)) {
    const dir = path.dirname(customExe);
    const portable = fs.existsSync(path.join(dir, 'portable.txt'));
    return { exe: customExe, data: portable ? dir : candidates()[0].data };
  }
  for (const c of candidates()) {
    if (c.flatpak) {
      try {
        execFileSync('flatpak', ['info', c.flatpak], { stdio: 'ignore' });
        if (fs.existsSync(c.data)) return { flatpak: c.flatpak, data: c.data };
      } catch {}
      continue;
    }
    if (c.exe && fs.existsSync(c.exe)) {
      const portable = fs.existsSync(path.join(path.dirname(c.exe), 'portable.txt'));
      return { exe: c.exe, data: portable ? path.dirname(c.exe) : c.data };
    }
  }
  return null;
}

function findFile(dir, name, depth = 3) {
  if (depth < 0 || !fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name) return p;
    if (e.isDirectory()) {
      const r = findFile(p, name, depth - 1);
      if (r) return r;
    }
  }
  return null;
}

function pickAsset(assets) {
  if (IS_WIN) return assets.find((a) => /^PrismLauncher-Windows-MSVC-Portable-.*\.zip$/.test(a.name));
  if (process.platform === 'linux') return assets.find((a) => a.name === 'PrismLauncher-Linux-x86_64.AppImage');
  return null;
}

// Baixa (ou atualiza) a cópia do Prism gerenciada pelo OmniCraft.
async function ensureManaged(root, { onStatus = () => {}, onProgress = () => {} } = {}) {
  const base = path.join(root, 'prism');
  const appDir = path.join(base, 'app');
  const data = path.join(base, 'data');
  const marker = path.join(base, 'versao.txt');
  const installed = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : null;
  const exePath = () => (IS_WIN ? findFile(appDir, 'prismlauncher.exe') : path.join(appDir, 'PrismLauncher.AppImage'));
  const ready = () => {
    const p = exePath();
    return p && fs.existsSync(p) ? p : null;
  };

  let rel = null;
  try {
    rel = await net.getJSON(RELEASES_API);
  } catch (e) {
    if (installed && ready()) return { exe: ready(), data, managed: true };
    throw new Error('Não consegui baixar o Prism Launcher: ' + e.message);
  }
  if (installed !== rel.tag_name || !ready()) {
    const asset = pickAsset(rel.assets || []);
    if (!asset) throw new Error('Não há Prism Launcher automático para este sistema. Instale em prismlauncher.org');
    onStatus(`Baixando o Prism Launcher ${rel.tag_name} (só na primeira vez)...`);
    await fs.promises.rm(appDir, { recursive: true, force: true });
    await fs.promises.mkdir(appDir, { recursive: true });
    if (IS_WIN) {
      const zip = path.join(base, asset.name);
      await net.download({ url: asset.browser_download_url, dest: zip });
      // o tar do Windows 10+ abre .zip
      execFileSync('tar', ['-xf', zip, '-C', appDir], { windowsHide: true });
      await fs.promises.rm(zip, { force: true });
    } else {
      const dest = path.join(appDir, 'PrismLauncher.AppImage');
      await net.download({ url: asset.browser_download_url, dest });
      await fs.promises.chmod(dest, 0o755);
    }
    onProgress(1, 1, 'prism');
    if (!ready()) throw new Error('O Prism foi baixado, mas não achei o programa dentro dele.');
    await fs.promises.writeFile(marker, rel.tag_name);
  }
  return { exe: ready(), data, managed: true };
}

// Configuração inicial do Prism do OmniCraft: português, tema escuro, Java automático.
// Assim o assistente de primeira execução só pede o login da Microsoft.
async function seedManagedConfig(prism) {
  await fs.promises.mkdir(prism.data, { recursive: true });
  const cfg = path.join(prism.data, 'prismlauncher.cfg');
  if (fs.existsSync(cfg)) return;
  const lines = [
    'Language=pt_BR',
    'UseSystemLocale=false',
    'ApplicationTheme=dark',
    'IconTheme=flat_white',
    'AutomaticJavaDownload=true',
    'AutomaticJavaSwitch=true',
    'UserAskedAboutAutomaticJavaDownload=true',
    'IgnoreJavaWizard=true',
  ];
  await fs.promises.writeFile(cfg, lines.join('\n') + '\n');
}

function hasMicrosoftAccount(prism) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(prism.data, 'accounts.json'), 'utf8'));
    return (j.accounts || []).some((a) => a.type === 'MSA');
  } catch {
    return false;
  }
}

// Lê a seção [General] de um INI do Prism.
function readIni(text) {
  const map = new Map();
  let section = '';
  for (const l of (text || '').split(/\r?\n/)) {
    const s = l.match(/^\[(.+)\]$/);
    if (s) section = s[1];
    else if (section === 'General') {
      const i = l.indexOf('=');
      if (i > 0) map.set(l.slice(0, i), l.slice(i + 1));
    }
  }
  return map;
}

// Atualiza chaves da seção [General] preservando o resto do arquivo.
function writeIni(text, values) {
  let lines = text ? text.split(/\r?\n/) : [];
  if (!lines.includes('[General]')) lines = ['[General]', ...lines];
  const done = new Set();
  let section = '';
  lines = lines.map((l) => {
    const s = l.match(/^\[(.+)\]$/);
    if (s) {
      section = s[1];
      return l;
    }
    if (section !== 'General') return l;
    const i = l.indexOf('=');
    const k = i > 0 ? l.slice(0, i) : null;
    if (k && Object.prototype.hasOwnProperty.call(values, k)) {
      done.add(k);
      return `${k}=${values[k]}`;
    }
    return l;
  });
  const extra = Object.keys(values).filter((k) => !done.has(k)).map((k) => `${k}=${values[k]}`);
  lines.splice(lines.indexOf('[General]') + 1, 0, ...extra);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n') + '\n';
}

/**
 * Cria a instância OmniCraft (se faltar) e aplica as configurações do launcher OmniCraft
 * a cada abertura: memória, servidor, Java e versões. Devolve a pasta do jogo.
 */
async function ensureInstance(prism, { mc, neoforge, server, memoryMB, javaPath }) {
  const dir = path.join(prism.data, 'instances', INSTANCE);
  await fs.promises.mkdir(path.join(dir, 'minecraft'), { recursive: true });
  const cfgPath = path.join(dir, 'instance.cfg');
  const current = fs.existsSync(cfgPath) ? await fs.promises.readFile(cfgPath, 'utf8') : '';
  const values = {
    InstanceType: 'OneSix',
    name: INSTANCE,
    OverrideMemory: 'true',
    MaxMemAlloc: String(memoryMB),
    MinMemAlloc: String(Math.min(1024, memoryMB)),
    JoinServerOnLaunch: server ? 'true' : 'false',
    JoinServerOnLaunchAddress: server || '',
    OverrideMiscellaneous: 'true',
    CloseAfterLaunch: 'true',
    QuitAfterGameStop: 'false',
  };
  if (!readIni(current).has('iconKey')) values.iconKey = 'default';
  if (!readIni(current).has('ConfigVersion')) values.ConfigVersion = '1.2';
  // Java do OmniCraft (o Prism do flatpak não enxerga essa pasta, então ele escolhe sozinho)
  if (javaPath && !prism.flatpak) {
    Object.assign(values, { OverrideJavaLocation: 'true', AutomaticJava: 'false', JavaPath: javaPath.replace(/\\/g, '/') });
  }
  await fs.promises.writeFile(cfgPath, writeIni(current, values));

  const packPath = path.join(dir, 'mmc-pack.json');
  let pack = null;
  try {
    pack = JSON.parse(await fs.promises.readFile(packPath, 'utf8'));
  } catch {}
  const ver = (uid) => pack && pack.components && (pack.components.find((c) => c.uid === uid) || {}).version;
  if (!pack || ver('net.minecraft') !== mc || ver('net.neoforged') !== neoforge) {
    const comps = [
      { uid: 'net.minecraft', version: mc, important: true },
      { uid: 'net.neoforged', version: neoforge },
    ];
    await fs.promises.writeFile(packPath, JSON.stringify({ components: comps, formatVersion: 1 }, null, 2));
  }
  return path.join(dir, 'minecraft');
}

function launch(prism, server) {
  const args = [];
  if (prism.managed) args.push('--dir', prism.data);
  args.push('--launch', INSTANCE);
  if (server) args.push('--server', server);
  const env = { ...process.env };
  if (!IS_WIN && prism.managed) env.APPIMAGE_EXTRACT_AND_RUN = '1'; // dispensa o FUSE
  const opts = { detached: true, stdio: 'ignore', env };
  const p = prism.flatpak ? spawn('flatpak', ['run', prism.flatpak, ...args], opts) : spawn(prism.exe, args, opts);
  p.unref();
  return p;
}

module.exports = { findInstalled, ensureManaged, seedManagedConfig, hasMicrosoftAccount, ensureInstance, launch, writeIni, readIni, INSTANCE };
