'use strict';
// Instala Java, Minecraft e NeoForge e monta o comando para abrir o jogo (conta offline).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const net = require('./net');

const VERSION_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const JAVA_MANIFEST =
  'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';
const LIBRARIES = 'https://libraries.minecraft.net/';
const ASSETS = 'https://resources.download.minecraft.net/';
const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/';

const OS_NAME = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
const IS_WIN = process.platform === 'win32';

function ruleAllows(rules, features = {}) {
  if (!rules || !rules.length) return true;
  let allowed = false;
  for (const r of rules) {
    let match = true;
    if (r.os) {
      if (r.os.name && r.os.name !== OS_NAME) match = false;
      if (r.os.arch && r.os.arch === 'x86' && process.arch !== 'ia32') match = false;
    }
    if (r.features) {
      for (const [k, v] of Object.entries(r.features)) if (!!features[k] !== v) match = false;
    }
    if (match) allowed = r.action === 'allow';
  }
  return allowed;
}

function mavenPath(name) {
  // group:artifact:version[:classifier][@ext]
  let [coords, ext = 'jar'] = name.split('@');
  const [group, artifact, version, classifier] = coords.split(':');
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`;
}

class Minecraft {
  constructor(root, log = () => {}) {
    this.root = root;
    this.log = log;
    this.libDir = path.join(root, 'libraries');
    this.verDir = path.join(root, 'versions');
    this.assetsDir = path.join(root, 'assets');
    this.runtimeDir = path.join(root, 'runtime');
  }

  async readJSON(p) {
    return JSON.parse(await fs.promises.readFile(p, 'utf8'));
  }

  async installVanilla(id, onStatus, onProgress) {
    onStatus(`Preparando Minecraft ${id}...`);
    const jsonPath = path.join(this.verDir, id, `${id}.json`);
    let ver;
    try {
      ver = await this.readJSON(jsonPath);
    } catch {
      const manifest = await net.getJSON(VERSION_MANIFEST);
      const entry = manifest.versions.find((v) => v.id === id);
      if (!entry) throw new Error(`versão ${id} não encontrada`);
      await net.download({ url: entry.url, dest: jsonPath, hash: entry.sha1 });
      ver = await this.readJSON(jsonPath);
    }
    const jobs = [];
    const c = ver.downloads.client;
    jobs.push({ url: c.url, dest: path.join(this.verDir, id, `${id}.jar`), hash: c.sha1, size: c.size });
    jobs.push(...this.libraryJobs(ver.libraries));

    // assets
    const ai = ver.assetIndex;
    const idxPath = path.join(this.assetsDir, 'indexes', `${ai.id}.json`);
    await net.download({ url: ai.url, dest: idxPath, hash: ai.sha1 });
    const assetIndex = await this.readJSON(idxPath);
    const seen = new Set();
    for (const { hash, size } of Object.values(assetIndex.objects)) {
      if (seen.has(hash)) continue;
      seen.add(hash);
      const sub = hash.slice(0, 2);
      jobs.push({ url: `${ASSETS}${sub}/${hash}`, dest: path.join(this.assetsDir, 'objects', sub, hash), hash, size });
    }
    onStatus(`Verificando arquivos do Minecraft (${jobs.length})...`);
    await net.downloadAll(jobs, (d, t) => onProgress(d, t, 'minecraft'), 16);
    return ver;
  }

  libraryJobs(libs) {
    const jobs = [];
    for (const lib of libs || []) {
      if (!ruleAllows(lib.rules)) continue;
      const a = lib.downloads && lib.downloads.artifact;
      if (a && a.url) {
        jobs.push({ url: a.url, dest: path.join(this.libDir, a.path), hash: a.sha1, size: a.size });
      } else if (!a && lib.name && !lib.downloads) {
        const p = mavenPath(lib.name);
        jobs.push({ url: (lib.url || LIBRARIES) + p, dest: path.join(this.libDir, p) });
      }
    }
    return jobs;
  }

  async installJava(component, onStatus, onProgress) {
    const key = { windows: process.arch === 'ia32' ? 'windows-x86' : 'windows-x64', linux: 'linux', osx: process.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os' }[OS_NAME];
    const home = path.join(this.runtimeDir, component);
    const javaBin = path.join(home, 'bin', IS_WIN ? 'javaw.exe' : 'java');
    const marker = path.join(home, '.ok');
    if (fs.existsSync(marker) && fs.existsSync(javaBin)) return javaBin;
    onStatus('Baixando o Java (só na primeira vez)...');
    const all = await net.getJSON(JAVA_MANIFEST);
    const list = all[key] && all[key][component];
    if (!list || !list.length) throw new Error(`Java ${component} não disponível para este sistema`);
    const manifest = await net.getJSON(list[0].manifest.url);
    const jobs = [];
    const links = [];
    const execs = [];
    for (const [rel, f] of Object.entries(manifest.files)) {
      const dest = path.join(home, rel);
      if (f.type === 'directory') await fs.promises.mkdir(dest, { recursive: true });
      else if (f.type === 'file') {
        const raw = f.downloads.raw;
        jobs.push({ url: raw.url, dest, hash: raw.sha1, size: raw.size });
        if (f.executable) execs.push(dest);
      } else if (f.type === 'link') links.push([dest, f.target]);
    }
    await net.downloadAll(jobs, (d, t) => onProgress(d, t, 'java'), 16);
    if (!IS_WIN) {
      for (const e of execs) await fs.promises.chmod(e, 0o755);
      for (const [dest, target] of links) {
        await fs.promises.rm(dest, { force: true });
        await fs.promises.symlink(target, dest).catch(() => {});
      }
    }
    await fs.promises.writeFile(marker, list[0].version.name);
    return javaBin;
  }

  javaConsole(javaBin) {
    // o instalador do NeoForge roda melhor com java.exe (com console oculto pelo spawn)
    return IS_WIN ? javaBin.replace(/javaw\.exe$/, 'java.exe') : javaBin;
  }

  async installNeoForge(mcVersion, neoVersion, javaBin, onStatus) {
    const id = `neoforge-${neoVersion}`;
    const jsonPath = path.join(this.verDir, id, `${id}.json`);
    if (fs.existsSync(jsonPath)) {
      const v = await this.readJSON(jsonPath);
      // confere se as bibliotecas geradas pelo instalador existem
      const missing = (v.libraries || []).some((l) => l.downloads && l.downloads.artifact && !fs.existsSync(path.join(this.libDir, l.downloads.artifact.path)));
      if (!missing) return id;
    }
    onStatus(`Instalando NeoForge ${neoVersion} (só na primeira vez, pode demorar uns minutos)...`);
    const installer = path.join(this.root, 'cache', `neoforge-${neoVersion}-installer.jar`);
    await net.download({ url: `${NEOFORGE_MAVEN}${neoVersion}/neoforge-${neoVersion}-installer.jar`, dest: installer });
    const profiles = path.join(this.root, 'launcher_profiles.json');
    if (!fs.existsSync(profiles)) await fs.promises.writeFile(profiles, JSON.stringify({ profiles: {} }));
    await new Promise((resolve, reject) => {
      const p = spawn(this.javaConsole(javaBin), ['-jar', installer, '--install-client', this.root], {
        cwd: path.dirname(installer),
        windowsHide: true,
      });
      const out = [];
      const onData = (d) => {
        const s = d.toString();
        out.push(s);
        if (out.length > 200) out.shift();
        s.split(/\r?\n/).filter(Boolean).forEach((l) => this.log('[NeoForge] ' + l));
      };
      p.stdout.on('data', onData);
      p.stderr.on('data', onData);
      p.on('error', reject);
      p.on('close', (code) =>
        code === 0 && fs.existsSync(jsonPath) ? resolve() : reject(new Error(`instalador do NeoForge falhou (código ${code})\n${out.slice(-20).join('')}`))
      );
    });
    return id;
  }

  async resolveVersion(id) {
    const v = await this.readJSON(path.join(this.verDir, id, `${id}.json`));
    if (!v.inheritsFrom) return { ...v, jarId: id };
    const parent = await this.resolveVersion(v.inheritsFrom);
    const key = (l) => {
      const [g, a, , c] = l.name.split('@')[0].split(':');
      return `${g}:${a}:${c || ''}`;
    };
    const libs = [...(v.libraries || [])];
    const have = new Set(libs.map(key));
    for (const l of parent.libraries || []) if (!have.has(key(l))) libs.push(l);
    return {
      ...parent,
      ...v,
      libraries: libs,
      arguments: {
        game: [...((parent.arguments && parent.arguments.game) || []), ...((v.arguments && v.arguments.game) || [])],
        jvm: [...((parent.arguments && parent.arguments.jvm) || []), ...((v.arguments && v.arguments.jvm) || [])],
      },
      downloads: parent.downloads,
      assetIndex: parent.assetIndex,
      assets: parent.assets,
      javaVersion: v.javaVersion || parent.javaVersion,
      jarId: parent.jarId,
    };
  }

  static offlineUUID(name) {
    const md5 = crypto.createHash('md5').update('OfflinePlayer:' + name).digest();
    md5[6] = (md5[6] & 0x0f) | 0x30;
    md5[8] = (md5[8] & 0x3f) | 0x80;
    const h = md5.toString('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  async buildLaunch({ versionId, javaBin, gameDir, username, memoryMB, server, width, height }) {
    const v = await this.resolveVersion(versionId);
    const sep = IS_WIN ? ';' : ':';
    const cp = [];
    for (const lib of v.libraries) {
      if (!ruleAllows(lib.rules)) continue;
      const a = lib.downloads && lib.downloads.artifact;
      const p = a ? path.join(this.libDir, a.path) : lib.name ? path.join(this.libDir, mavenPath(lib.name)) : null;
      if (p && !cp.includes(p)) cp.push(p);
    }
    // como o launcher oficial: a versão do NeoForge usa uma cópia do jar do vanilla com o próprio
    // nome, que o NeoForge ignora no classpath (ignoreList contém ${version_name}.jar)
    const ownJar = path.join(this.verDir, versionId, `${versionId}.jar`);
    if (versionId !== v.jarId) {
      const parentJar = path.join(this.verDir, v.jarId, `${v.jarId}.jar`);
      const st = fs.existsSync(ownJar) && fs.statSync(ownJar);
      if (!st || st.size !== fs.statSync(parentJar).size) await fs.promises.copyFile(parentJar, ownJar);
    }
    cp.push(ownJar);
    const uuid = Minecraft.offlineUUID(username);
    const vars = {
      auth_player_name: username,
      version_name: versionId,
      game_directory: gameDir,
      assets_root: this.assetsDir,
      assets_index_name: v.assetIndex.id,
      auth_uuid: uuid.replace(/-/g, ''),
      auth_access_token: '0',
      clientid: '0',
      auth_xuid: '0',
      user_type: 'legacy',
      version_type: 'OmniCraft',
      natives_directory: path.join(this.root, 'natives', versionId),
      launcher_name: 'omnicraft-launcher',
      launcher_version: '1.0',
      classpath: cp.join(sep),
      classpath_separator: sep,
      library_directory: this.libDir,
      resolution_width: String(width || 1280),
      resolution_height: String(height || 720),
      user_properties: '{}',
    };
    const sub = (s) => s.replace(/\$\{([^}]+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    const features = { has_custom_resolution: !!(width && height) };
    const expand = (args) => {
      const out = [];
      for (const a of args) {
        if (typeof a === 'string') out.push(sub(a));
        else if (ruleAllows(a.rules, features)) [].concat(a.value).forEach((x) => out.push(sub(x)));
      }
      return out;
    };
    const jvm = [`-Xmx${memoryMB}m`, `-Xms${Math.min(1024, memoryMB)}m`, ...expand(v.arguments.jvm)];
    const game = expand(v.arguments.game);
    if (server) game.push('--quickPlayMultiplayer', server);
    await fs.promises.mkdir(vars.natives_directory, { recursive: true });
    return { cmd: javaBin, args: [...jvm, v.mainClass, ...game], cwd: gameDir };
  }

  // Instala tudo o que falta e devolve o id da versão para abrir.
  async prepare({ mc, neoforge, onStatus, onProgress }) {
    const vanilla = await this.installVanilla(mc, onStatus, onProgress);
    const component = (vanilla.javaVersion && vanilla.javaVersion.component) || 'java-runtime-delta';
    const javaBin = await this.installJava(component, onStatus, onProgress);
    const versionId = await this.installNeoForge(mc, neoforge, javaBin, onStatus);
    // bibliotecas do NeoForge que o instalador não baixou (por segurança)
    const neo = await this.readJSON(path.join(this.verDir, versionId, `${versionId}.json`));
    await net.downloadAll(this.libraryJobs(neo.libraries), (d, t) => onProgress(d, t, 'neoforge'), 8);
    return { versionId, javaBin };
  }

  launch(spec, onLog, onExit) {
    const p = spawn(spec.cmd, spec.args, { cwd: spec.cwd, windowsHide: false, detached: false });
    p.stdout.on('data', (d) => onLog(d.toString()));
    p.stderr.on('data', (d) => onLog(d.toString()));
    p.on('close', (code) => onExit(code));
    p.on('error', (e) => onLog('Erro ao abrir o Java: ' + e.message));
    return p;
  }
}

function defaultRoot() {
  if (IS_WIN) return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), '.omnicraft');
  return path.join(os.homedir(), '.omnicraft');
}

module.exports = { Minecraft, defaultRoot, ruleAllows, mavenPath };
