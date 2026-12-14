'use strict';
// Integração com o Prism Launcher para quem tem conta original da Microsoft.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const INSTANCE = 'OmniCraft';

function candidates() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      { data: path.join(appdata, 'PrismLauncher'), exe: path.join(local, 'Programs', 'PrismLauncher', 'prismlauncher.exe') },
      { data: path.join(appdata, 'PrismLauncher'), exe: path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PrismLauncher', 'prismlauncher.exe') },
      { data: path.join(local, 'Programs', 'PrismLauncher'), exe: path.join(local, 'Programs', 'PrismLauncher', 'prismlauncher.exe'), portable: true },
    ];
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  let which = null;
  try {
    which = execFileSync('which', ['prismlauncher'], { encoding: 'utf8' }).trim();
  } catch {}
  return [
    { data: path.join(xdg, 'PrismLauncher'), exe: which },
    { data: path.join(home, '.var', 'app', 'org.prismlauncher.PrismLauncher', 'data', 'PrismLauncher'), flatpak: 'org.prismlauncher.PrismLauncher' },
  ];
}

// Acha a instalação do Prism. customExe: caminho escolhido pelo jogador (opcional).
function find(customExe) {
  if (customExe && fs.existsSync(customExe)) {
    const dir = path.dirname(customExe);
    const portable = fs.existsSync(path.join(dir, 'portable.txt'));
    const data = portable ? dir : candidates()[0].data;
    return { exe: customExe, data };
  }
  for (const c of candidates()) {
    if (c.flatpak) {
      try {
        execFileSync('flatpak', ['info', c.flatpak], { stdio: 'ignore' });
        return { flatpak: c.flatpak, data: c.data };
      } catch {
        continue;
      }
    }
    if (c.exe && fs.existsSync(c.exe)) {
      const portable = fs.existsSync(path.join(path.dirname(c.exe), 'portable.txt'));
      return { exe: c.exe, data: portable ? path.dirname(c.exe) : c.data };
    }
  }
  return null;
}

// Cria (ou atualiza as versões de) a instância OmniCraft. Devolve a pasta do jogo.
async function ensureInstance(prism, { mc, neoforge, server, memoryMB }) {
  const dir = path.join(prism.data, 'instances', INSTANCE);
  await fs.promises.mkdir(path.join(dir, 'minecraft'), { recursive: true });
  const cfg = path.join(dir, 'instance.cfg');
  if (!fs.existsSync(cfg)) {
    const lines = [
      '[General]',
      'ConfigVersion=1.2',
      'InstanceType=OneSix',
      `name=${INSTANCE}`,
      'iconKey=default',
      'OverrideMemory=true',
      `MaxMemAlloc=${memoryMB}`,
      'MinMemAlloc=1024',
    ];
    if (server) lines.push('JoinServerOnLaunch=true', `JoinServerOnLaunchAddress=${server}`);
    await fs.promises.writeFile(cfg, lines.join('\n') + '\n');
  }
  const pack = {
    components: [
      { uid: 'net.minecraft', version: mc, important: true },
      { uid: 'net.neoforged', version: neoforge },
    ],
    formatVersion: 1,
  };
  const packPath = path.join(dir, 'mmc-pack.json');
  let current = null;
  try {
    current = JSON.parse(await fs.promises.readFile(packPath, 'utf8'));
  } catch {}
  const ver = (p, uid) => p && p.components && (p.components.find((c) => c.uid === uid) || {}).version;
  if (!current || ver(current, 'net.minecraft') !== mc || ver(current, 'net.neoforged') !== neoforge) {
    await fs.promises.writeFile(packPath, JSON.stringify(pack, null, 2));
  }
  return path.join(dir, 'minecraft');
}

function launch(prism, server) {
  const args = ['--launch', INSTANCE];
  if (server) args.push('--server', server);
  const opts = { detached: true, stdio: 'ignore' };
  const p = prism.flatpak ? spawn('flatpak', ['run', prism.flatpak, ...args], opts) : spawn(prism.exe, args, opts);
  p.unref();
}

const DOWNLOAD_URL = 'https://prismlauncher.org/download/';

module.exports = { find, ensureInstance, launch, INSTANCE, DOWNLOAD_URL };
