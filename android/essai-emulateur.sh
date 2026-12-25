#!/bin/sh
# Essais sur un téléphone simulé déjà démarré : tests, puis captures d'écran.
mkdir -p essai
./gradlew --console=plain connectedDebugAndroidTest; code=$?
adb logcat -d > essai/logcat.txt
adb logcat -d -s OREILLE
adb install -r -g app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.miniyi.finpilot/.MainActivity; sleep 25
adb exec-out screencap -p > essai/accueil.png
adb root; sleep 5; adb shell am start -n com.miniyi.finpilot/.sortie.SortieActivity; sleep 4
adb exec-out screencap -p > essai/sortie.png
cp -r app/build/reports/androidTests essai/ 2>/dev/null
exit $code
