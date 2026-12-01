# Tous Présents

Outil de sondage de dates en ligne, libre et sans inscription.

- **Dates précises** : proposez des jours, avec un ou plusieurs horaires par jour.
- **Créneaux récurrents** : combinez plusieurs jours et horaires (ex. « lundi 18h–20h + jeudi 19h–21h ») répétés chaque semaine (ou toutes les 2, 3, 4 semaines) entre une date de début et une date de fin ou un nombre de semaines, avec des dates exclues (vacances, jours fériés).
  Les participants répondent soit **par proposition** (engagement sur toute la période), soit **séance par séance**.
- Réponses **oui / peut-être / non**, tableau des résultats, meilleur créneau mis en avant, commentaires.
- **Comptes** : il faut se connecter (e-mail + mot de passe) pour créer un sondage. Seul le compte créateur peut l'administrer, depuis « Mes sondages ». Répondre à un sondage ne demande aucun compte : le lien suffit.
- **Administration** : modifier le titre, la description, la date limite, clore ou rouvrir les votes, modifier ou supprimer des réponses, exporter en CSV, supprimer le sondage.
- Chaque participant peut modifier sa propre réponse depuis le même navigateur.
- **Invitations par e-mail** (administration → « Inviter par e-mail ») : aperçu ordinateur / smartphone, copie de l'invitation mise en forme ou du lien seul, envoi direct avec un lien personnel par destinataire.

## Architecture

- Site statique (HTML, CSS, JavaScript sans dépendance ni compilation), hébergé sur **GitHub Pages**.
- Stockage partagé dans **Supabase** (offre gratuite) via des fonctions SQL : les tables ne sont pas accessibles directement, chaque modification vérifie le jeton d'administration ou le jeton du vote.
- Sans configuration, le site fonctionne en **mode démonstration** (données dans le navigateur uniquement).

## Mise en place du stockage (une seule fois)

1. Créer un projet gratuit sur [supabase.com](https://supabase.com).
2. Dans *SQL Editor*, coller le contenu de [`supabase/schema.sql`](supabase/schema.sql) et cliquer sur *Run*.
3. Exécuter de la même façon, dans l'ordre, les scripts `supabase/002-…` à `supabase/007-…` (comptes, super administrateur, noms uniques, modification des créneaux, réponses par session, invitations).
4. Dans *Authentication → URL Configuration*, mettre l'adresse du site (ex. `https://poulainsteph-ia-ne.github.io/tous-presents/`) dans *Site URL* et dans *Redirect URLs*, pour que les liens de confirmation et de mot de passe oublié reviennent sur le site.
5. Dans *Project Settings → API*, copier l'URL du projet et la clé publique `anon` (ou *publishable*), et les renseigner dans [`config.js`](config.js).

## Invitations par e-mail

Le modèle est écrit en **MJML** ([`email/invitation.mjml`](email/invitation.mjml)) : tableaux compatibles Outlook, Gmail, Apple Mail et Yahoo Mail, bouton « bulletproof » (VML pour Outlook), affichage adapté au smartphone, version texte. Les données dynamiques sont échappées par [`email/render.js`](email/render.js).
Après une modification du modèle : `cd email && npm install && npm run build`, qui régénère `js/email-invitation.js` (aperçu et copie sur le site) et `supabase/functions/send-invitations/index.ts` (envoi).

L'envoi direct passe par une fonction Supabase : la clé du prestataire reste sur le serveur, jamais dans le navigateur.

1. Créer un compte gratuit chez **Brevo** (300 e-mails par jour, il suffit de valider une adresse d'expédition) ou **Resend** (nécessite un nom de domaine), puis créer une clé API.
2. Dans Supabase, *Edge Functions → Deploy a new function → Via Editor*, nommer la fonction `send-invitations`, coller le contenu de [`supabase/functions/send-invitations/index.ts`](supabase/functions/send-invitations/index.ts) et déployer.
3. Dans *Edge Functions → Secrets*, ajouter : `MAIL_API_KEY` (clé API), `MAIL_FROM_EMAIL` (adresse d'expédition validée), et si besoin `MAIL_PROVIDER` (`brevo` par défaut, ou `resend`), `MAIL_FROM_NAME`, `SITE_URL`.

Sécurité et limites : un lien personnel par destinataire (jeton aléatoire, stocké uniquement sous forme d'empreinte, valable 90 jours), envoi réservé à l'administrateur du sondage connecté, 50 destinataires par envoi, 100 invitations par 24 h et par compte, pas de nouvel envoi à la même adresse pour un même sondage pendant 12 h. Les réponses à l'e-mail arrivent chez l'organisateur.

## Développement local

```sh
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```
