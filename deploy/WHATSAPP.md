# Alerte d'urgence par WhatsApp (préparée, éteinte)

Tant que `FINPILOT_WA_ENABLED` ne vaut pas `1` sur Render, rien ne part et rien n'est facturé.

## Ce qu'il faut
1. Un compte Meta Business au nom de MINIYI TECHNOLOGIES et une application Meta avec le produit WhatsApp.
2. Un numéro de téléphone réservé à MINIYI, capable de recevoir un SMS ou un appel. S'il sert déjà dans l'appli WhatsApp, il faut d'abord l'y supprimer.
3. Un moyen de paiement chez Meta.
4. Deux modèles de message approuvés par Meta, catégorie **Utilitaire**, langue **Français (fr)**, chacun avec un bouton « Accéder au site web » de type dynamique, adresse `https://finpilot-api-s72v.onrender.com/api/alerts/v/{{1}}` :
   - alerte : « Alerte d'urgence : {{1}} demande de l'aide. Ouvre pour voir sa position, et appelle. » (bouton « Voir l'alerte ») ;
   - fin d'alerte : « Nouvelle de {{1}}. {{2}} » (bouton « Voir »).

## Variables sur Render
`FINPILOT_WA_TOKEN` (jeton permanent d'un utilisateur système), `FINPILOT_WA_PHONE_ID`, `FINPILOT_WA_TEMPLATE`, `FINPILOT_WA_TEMPLATE_END`, puis `FINPILOT_WA_ENABLED=1`.
`FINPILOT_WA_VERSION` choisit la version de l'API de Meta (v24.0 par défaut).

## Règles
- Le contact doit avoir accepté de recevoir des messages de MINIYI : la case est dans l'écran d'acceptation (application et e-mail).
- Prix relevé le 25 décembre 2026 pour le Bénin (« Rest of Africa ») : 0,004 $ par message utilitaire remis.
- Un compte neuf peut écrire à 250 personnes différentes par 24 h.
- « Remis à WhatsApp » ne veut pas dire « lu » : l'écran du client garde cette différence.
