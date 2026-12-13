#!/bin/bash
# Double-clique sur ce fichier (Finder) pour mettre à jour et redémarrer Invest Intelligence.
# Tes données sont conservées : elles sont stockées dans Docker, pas dans ce dossier.
cd "$(dirname "$0")" || exit 1
echo "== Invest Intelligence : mise à jour =="

if [ -d .git ]; then
  echo "-> Récupération de la dernière version du code…"
  if ! GIT_TERMINAL_PROMPT=0 git pull --ff-only 2>/dev/null; then
    echo "   (Code non mis à jour ici : fais « Fetch origin » puis « Pull origin » dans GitHub Desktop, puis relance ce fichier.)"
  fi
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker Desktop n'est pas lancé : ouvre-le, attends qu'il soit prêt, puis relance ce fichier."
  read -r -p "Appuie sur Entrée pour fermer."
  exit 1
fi

echo "-> Reconstruction et redémarrage (quelques minutes la première fois)…"
if docker compose up -d --build; then
  echo ""
  echo "OK : $(grep -o '"[0-9][^"]*"' apps/api/src/version.ts | tr -d '"') est lancée."
  sleep 3
  open "http://localhost:8080"
else
  echo "Échec du démarrage : copie le texte ci-dessus et envoie-le à Claude."
fi
read -r -p "Appuie sur Entrée pour fermer cette fenêtre."
