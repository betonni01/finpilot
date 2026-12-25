#!/bin/sh
# Télécharge le petit modèle vocal français de Vosk (Apache 2.0) dans les fichiers de l'appli.
set -eu
cd "$(dirname "$0")/app/src/main/assets"
NOM=vosk-model-small-fr-0.22
SOMME=cabf6180e177eb9b3a9a9d43a437bd5e549f3a7d09525e5d69a3fed787be12ad
[ -f model-fr/uuid ] && exit 0
curl -fsSL -o /tmp/$NOM.zip "https://alphacephei.com/vosk/models/$NOM.zip"
echo "$SOMME  /tmp/$NOM.zip" | sha256sum -c -
rm -rf model-fr $NOM
unzip -q /tmp/$NOM.zip
mv $NOM model-fr
echo "$NOM" > model-fr/uuid
