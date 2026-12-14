'use strict';
// Atualiza o próprio launcher pelas Releases do GitHub (quando empacotado).
module.exports.start = (log) => {
  try {
    const { app } = require('electron');
    if (!app.isPackaged) return;
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = { info: log, warn: log, error: log, debug: () => {} };
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.checkForUpdatesAndNotify().catch((e) => log('Atualização do launcher: ' + e.message));
  } catch (e) {
    log('Atualizador indisponível: ' + e.message);
  }
};
