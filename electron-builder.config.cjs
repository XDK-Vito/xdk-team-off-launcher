// Construction de l'installateur Windows (NSIS) et de la version portable.
// Édition XDK TEAM OFF du launcher HeavyMP. Créé avec HeavyMP - https://heavymp.com
const releaseRepository = process.env.HEAVYMP_RELEASE_REPOSITORY ?? 'XDK-Vito/xdk-team-off-launcher';
if (!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(releaseRepository)) throw Error('HEAVYMP_RELEASE_REPOSITORY must be owner/repository.');
const [owner, repo] = releaseRepository.split('/');
// Le service réseau, le client, le protocole commun, le téléphone et les binaires sont copiés dans resources/payload.
module.exports = {
  // Cache du téléchargement d'Electron sur G: (le cache par défaut sur C: échoue sur ce PC).
  electronDownload: process.env.ELECTRON_CACHE ? { cache: process.env.ELECTRON_CACHE } : undefined,
  appId: 'fr.xdkteam.launcher',
  productName: 'XDK TEAM OFF',
  // Le plugin HeavyMP du jeu n'accepte la session que si le programme du launcher s'appelle « HeavyMP.exe »
  // (il vérifie le nom du processus). Les raccourcis et la fenêtre gardent le nom XDK TEAM OFF.
  executableName: 'HeavyMP',
  artifactName: 'XDK-TEAM-OFF-Setup-${version}.${ext}',
  copyright: 'XDK TEAM OFF — Créé avec HeavyMP - https://heavymp.com',
  directories: { output: 'release' },
  extraMetadata: { heavyMpReleaseRepository: releaseRepository },
  publish: { provider: 'github', owner, repo, releaseType: 'release' },
  beforePack: async ({ packager }) => {
    const { checkPayload } = await import('./scripts/check-payload.mjs');
    await checkPayload(packager.appDir);
  },
  files: ['electron/**/*', 'dist/**/*', 'build/icon.png', 'package.json', 'LICENSE'],
  // electron-builder écarte les dossiers node_modules : celui du service réseau (« ws ») est donc copié par une entrée à part.
  extraResources: [
    { from: 'payload', to: 'payload', filter: ['**/*', '!node_modules/**', '!**/.gitkeep', '!phone/**', '!phone-public/**'] },
    { from: 'payload/node_modules/ws', to: 'payload/node_modules/ws', filter: ['**/*'] },
    { from: 'payload/native/build', to: 'heavymp/native/build', filter: ['heavymp-ui.dll', 'WebView2Loader.dll'] },
    // Édition publique : pas de téléphone. heavymp-ui.dll lit la page de son écran dans heavymp/phone/web.
    { from: 'payload/phone-public', to: 'heavymp/phone' },
  ],
  asar: true,
  protocols: [{ name: 'XDK TEAM OFF', schemes: ['xdkteam'] }],
  win: { target: ['nsis'], icon: 'build/icon.png', requestedExecutionLevel: 'requireAdministrator' },
  nsis: {
    oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false,
    shortcutName: 'XDK TEAM OFF', uninstallDisplayName: 'XDK TEAM OFF', installerLanguages: ['fr_FR'], language: '1036',
  },
  portable: { artifactName: 'XDK-TEAM-OFF-Portable-${version}.${ext}', requestExecutionLevel: 'admin' },
};
