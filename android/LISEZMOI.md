# Appli Android de FinPilot

L'appli affiche https://finpilot-pilotage.web.app et lui prête ce qu'un navigateur ne sait pas faire. Une mise à jour du site
arrive donc dans l'appli sans réinstallation. Les données de l'appli sont séparées de celles de Chrome.

- `assets/shell.js` : ajouté avant le site, seulement pour cette adresse. Fournit `SpeechRecognition`, `speechSynthesis`,
  l'enregistrement des fichiers et `window.FinPilotAndroid.openSortie()`.
- `voix/Dictee.kt` : Google à l'écran et avec Internet ; sinon Vosk, hors ligne.
- `voix/EcouteService.kt` : garde le micro écran éteint pendant un mode. Le site le demande par l'événement
  `finpilot-wake-pause` (true / false). Le bouton « Arrêter » de la notification envoie `finpilot-listen-stop` à la page.
- `sortie/` : mode Sortie, entièrement dans l'appli (il marche même si le site ne s'ouvre pas).

## Compiler
`./modele-voix.sh` une fois (41 Mo), puis `./gradlew testDebugUnitTest assembleDebug`.
Version à installer : `FINPILOT_SIGNATURE=<chemin>/signature.properties ./gradlew assembleRelease` (`fichier`, `alias`, `motdepasse` ; dossier `android-signature` des fichiers du projet).

**Le dépôt est public : la clé de signature n'y va jamais.** Si elle est perdue, l'appli installée ne peut plus être mise à jour.

## Pas encore là
- Notifications de rappel (le Web Push n'existe pas dans une WebView).
