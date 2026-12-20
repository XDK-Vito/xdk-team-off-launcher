// Register Electron's ready callback synchronously before loading async modules.
const { app, dialog } = require('electron');
// Dossier de données propre à l'édition open-source : ne mélange ni la session, ni les réglages, ni le verrou « une seule instance »
// avec un autre launcher installé sur le même PC.
app.setPath('userData', require('node:path').join(app.getPath('appData'), 'xdk-team-off-launcher'));
app.commandLine.appendSwitch('lang', 'fr-FR');
const fs = require('node:fs');
const path = require('node:path');
function log(message) {
  try {
    const directory = app.getPath('userData');
    fs.mkdirSync(directory, { recursive: true });
    fs.appendFileSync(path.join(directory, 'startup.log'), `${new Date().toISOString()} ${message}\n`, { mode: 0o600 });
  } catch {}
}
function fail(error) {
  log(`Failure: ${error.stack ?? error.message ?? String(error)}`);
  dialog.showErrorBox('XDK TEAM OFF — Erreur au démarrage', `Le launcher n’a pas pu démarrer.\n${error.message ?? 'Erreur inconnue'}\n\nDiagnostic : ${path.join(app.getPath('userData'), 'startup.log')}`);
  app.exit(1);
}
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
log('Bootstrap loaded');
app.whenReady().then(async () => {
  log('Electron ready');
  await import('./main.mjs');
  log('Interface initialized');
}).catch(fail);
