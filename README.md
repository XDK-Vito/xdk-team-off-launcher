<p align="center"><img src="build/icon.png" alt="XDK TEAM OFF" width="160"></p>

# Lanceur XDK TEAM OFF

**Créé avec HeavyMP - https://heavymp.com**

Le lanceur multijoueur de la communauté **XDK TEAM OFF** pour Euro Truck Simulator 2. Il te connecte au serveur de la team,
télécharge ses mods tout seul et lance le jeu. Chaque livraison que tu fais sur le serveur s'ajoute à ton carnet de bord.

Ce lanceur n'est pas le lanceur officiel d'HeavyMP et HeavyMP ne le soutient pas : c'est une version de la team, faite à partir
du lanceur libre d'HeavyMP.

## Télécharger

[**Télécharger le lanceur XDK TEAM OFF**](https://github.com/XDK-Vito/xdk-team-off-launcher/releases/latest) : prends
`XDK-TEAM-OFF-Setup-….exe` (Windows 10 ou 11, 64 bits). Toutes les versions sont dans les
[releases](https://github.com/XDK-Vito/xdk-team-off-launcher/releases).

Il est aussi dans le **XDK Hub** : le Hub l'installe et le met à jour tout seul.

## Installer

1. Lance `XDK-TEAM-OFF-Setup-….exe`.
2. Windows peut afficher « Windows a protégé votre ordinateur », parce que le lanceur n'est pas signé. Clique sur
   « Informations complémentaires », puis sur « Exécuter quand même ».
3. Connecte-toi avec Steam : ton navigateur s'ouvre sur la page de Steam, puis revient au lanceur.
4. Choisis le serveur XDK TEAM OFF, laisse le lanceur télécharger les fichiers, puis clique sur **Jouer**.

Le lanceur se met à jour tout seul quand une nouvelle version sort.

## Ce qu'il fait

- **Serveur de la team** : le serveur XDK TEAM OFF est déjà dans la liste. Tu peux en ajouter d'autres dans Réglages.
- **Mods du serveur** : le lanceur télécharge et vérifie les mods demandés par le serveur (peintures de la team, packs…).
- **Missions à plusieurs** : une mission créée dans l'onglet Missions se rejoint depuis le lanceur des autres joueurs.
  Chaque offre et chaque mission montre l'image de sa remorque, lue dans les fichiers du jeu installé (rien n'est téléchargé).
- **Entreprises** : crée ou rejoins une entreprise (comme TruckBook), avec son équipe, ses rôles et son bilan.
- **Mon suivi** : chaque livraison faite sur le serveur de la team (ville de départ et d'arrivée, marchandise, distance,
  gain, dégâts, camion) part vers le site de suivi de la team. L'onglet **Mon suivi** montre ton bilan et tes dernières
  livraisons. Si le site ne répond pas, les livraisons attendent sur ton PC et repartent plus tard.
- **Tout en français.**

## Tes données

- Le lanceur garde ses réglages dans `%APPDATA%\xdk-team-off-launcher`. Le plugin du jeu échange avec lui par
  `%APPDATA%\heavymp-launcher`, et son programme s'appelle `HeavyMP.exe` : le plugin HeavyMP du jeu l'exige.
- Les fichiers des mods (serveur et mods perso) sont dans `%APPDATA%\heavymp-launcher\content`, là où le plugin du jeu
  les lit. Ce dossier est partagé avec le lanceur HeavyMP officiel. Pour le mettre sur un autre disque : Réglages ›
  Choisir le dossier du cache.
- La connexion Steam donne seulement ton identifiant Steam, ton nom et ton avatar publics. Le lanceur ne voit jamais ton
  mot de passe Steam.
- Le suivi garde tes livraisons faites sur le serveur de la team, avec ton nom et ton avatar Steam. Elles sont visibles
  par les autres membres sur le site de suivi (classement et carnet de bord).

## Pour les développeurs

Le fonctionnement technique (construction, dossiers, sécurité) est décrit dans [docs/README-HeavyMP.md](docs/README-HeavyMP.md),
le README d'origine du lanceur HeavyMP. Pour fabriquer l'installateur : `npm ci`, puis `npm run package` (installateur dans
`release/`). Version pour le XDK Hub : `npm run package:hub` (`release/XDK-TEAM-OFF-Windows.zip` et `release/icon.png`,
à mettre dans la même release que l'installateur). Les tests : `node --test test/`.

## Composants d'autres projets

Electron, React, Vite, Tailwind CSS, lucide-react, flag-icons, `@appica/ui-react` (MIT), `ws` (MIT), polices Fontsource
(OFL). L'interface dans le jeu utilise Microsoft WebView2 ; le module du jeu utilise le SCS Telemetry SDK et MinHook (voir
`payload/licenses/`).

## Licence

[HeavyMP Open License](LICENSE) © 2026 [HeavyMP.com](https://heavymp.com), un projet de [Farbound Studios](https://farboundstudios.com) :
licence MIT avec une condition d'attribution. Le lanceur XDK TEAM OFF la respecte :

> Créé avec HeavyMP - https://heavymp.com

Les composants d'autres projets gardent leur propre licence (voir ci-dessus).
