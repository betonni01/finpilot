# Réveil gratuit du serveur (rappels et abonnements)

Sur Render gratuit, il n'y a pas de tâche planifiée et le serveur s'endort après 15 minutes sans visite.
Un service externe gratuit appelle donc `/api/tick/` toutes les 10 minutes. À chaque appel, le serveur :

- envoie les rappels d'échéance arrivés (notifications sur le téléphone) ;
- fait passer en gratuit les abonnements terminés ;
- fait ses contrôles techniques (une fois par heure) ;
- reste éveillé : la première ouverture de l'app n'attend plus une minute.

## Mise en place (5 minutes)

1. Dans Render, service `finpilot-api`, onglet **Environment** : copier la valeur de `FINPILOT_TICK_KEY`
   (créée automatiquement au déploiement ; sinon, en créer une de 32 caractères au moins).
2. Créer un compte gratuit sur https://cron-job.org puis **Create cronjob** :
   - URL : `https://finpilot-api-s72v.onrender.com/api/tick/`
   - Fréquence : toutes les 10 minutes
   - Onglet **Advanced** : méthode `POST`, en-tête `X-Tick-Key` = la valeur copiée.
3. Enregistrer, puis « Test run » : la réponse doit contenir `"ok": true`.

Sans la bonne clé, l'adresse répond « Introuvable » (404).

Le serveur gratuit de Render a droit à 750 heures par mois : un seul service éveillé en permanence
(environ 744 heures) tient dedans. Ne pas ajouter un second service gratuit éveillé en permanence.
