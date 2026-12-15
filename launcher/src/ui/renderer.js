'use strict';
const $ = (id) => document.getElementById(id);
const api = window.omnicraft;
const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;
let settings;

function gb(mb) {
  return (mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB';
}

function setStatus(t, err) {
  $('status').textContent = t;
  $('status').classList.toggle('err', !!err);
}

function appendLog(line) {
  const el = $('log');
  el.textContent += line + '\n';
  if (el.textContent.length > 200000) el.textContent = el.textContent.slice(-150000);
  el.scrollTop = el.scrollHeight;
}

function setBusy(b) {
  $('play').disabled = b;
}

let mode = 'offline';
function setMode(m) {
  mode = m;
  $('modeOffline').classList.toggle('on', m === 'offline');
  $('modeMicrosoft').classList.toggle('on', m === 'microsoft');
  $('modeOffline').setAttribute('aria-checked', String(m === 'offline'));
  $('modeMicrosoft').setAttribute('aria-checked', String(m === 'microsoft'));
  $('offlineBox').hidden = m !== 'offline';
  $('msBox').hidden = m !== 'microsoft';
}

async function init() {
  settings = await api.getSettings();
  $('nick').value = settings.nick || '';
  setMode(settings.mode === 'microsoft' ? 'microsoft' : 'offline');
  const max = Math.max(2048, Math.min(16384, settings.totalRamMB - 2048));
  $('ram').max = String(Math.floor(max / 512) * 512);
  $('ram').value = String(Math.min(settings.memoryMB, Number($('ram').max)));
  updateRam();
  if (settings.totalRamMB < 8000) {
    $('ramHint').textContent = `Seu PC tem ${gb(settings.totalRamMB)} de RAM. O modpack precisa de 6 GB livres para o jogo; feche outros programas.`;
    $('ramHint').classList.add('warn');
  } else {
    $('ramHint').textContent = `Seu PC tem ${gb(settings.totalRamMB)} de RAM. Use 6 GB para o modpack rodar liso.`;
  }
  if (mode === 'offline' && !settings.nick) $('nick').focus();
  const p = await api.packInfo();
  if (p && !p.error) showPack(p);
  else setStatus((p && p.error) || 'Sem conexão com o servidor do modpack. Verifique sua internet.', true);
}

function updateRam() {
  $('ramLabel').textContent = gb(Number($('ram').value));
}

function save() {
  return api.saveSettings({ nick: $('nick').value.trim(), memoryMB: Number($('ram').value), mode });
}

$('nick').addEventListener('input', () => {
  const ok = NICK_RE.test($('nick').value.trim());
  $('nick').classList.toggle('bad', !ok && $('nick').value.length > 0);
});
$('nick').addEventListener('change', save);
$('ram').addEventListener('input', updateRam);
$('ram').addEventListener('change', save);

async function run(fn) {
  await save();
  const r = await fn();
  if (!r.ok) setStatus(r.error, true);
}

$('modeOffline').addEventListener('click', () => {
  setMode('offline');
  save();
});
$('modeMicrosoft').addEventListener('click', () => {
  setMode('microsoft');
  save();
});

$('play').addEventListener('click', () => {
  if (mode === 'microsoft') return run(api.playPrism);
  if (!NICK_RE.test($('nick').value.trim())) {
    $('nick').classList.add('bad');
    $('nick').focus();
    setStatus('Escolha um nick válido antes de jogar.', true);
    return;
  }
  run(api.play);
});
$('openFolder').addEventListener('click', () => api.openFolder());
$('toggleLog').addEventListener('click', () => {
  const el = $('log');
  el.hidden = !el.hidden;
  $('toggleLog').textContent = el.hidden ? 'Mostrar registro' : 'Esconder registro';
});

const LABEL = { prism: 'Prism Launcher', minecraft: 'Minecraft', java: 'Java', neoforge: 'NeoForge', modpack: 'modpack', metadados: 'modpack' };
api.on('status', (t) => setStatus(t));
api.on('log', appendLog);
api.on('busy', setBusy);
api.on('game', (open) => {
  $('play').textContent = open ? 'Jogo aberto' : 'Jogar';
  $('play').disabled = open;
});
api.on('progress', ({ done, total, what }) => {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('barFill').style.width = pct + '%';
  if (what !== 'metadados' && total > 1) setStatus(`Baixando ${LABEL[what] || what}: ${done}/${total} (${pct}%)`);
});
function showPack(p) {
  $('packVersion').textContent = p.version;
  $('gameVersion').textContent = `Minecraft ${p.mc} · NeoForge ${p.neo}`;
  $('server').textContent = p.server || '—';
}
api.on('pack', showPack);

init();
