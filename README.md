# Tous Présents

Outil de sondage de dates en ligne, libre et sans inscription.

- **Dates précises** : proposez des jours, avec un ou plusieurs horaires par jour.
- **Créneaux récurrents** : combinez plusieurs jours et horaires (ex. « lundi 18h–20h + jeudi 19h–21h ») répétés chaque semaine (ou toutes les 2, 3, 4 semaines) entre une date de début et une date de fin ou un nombre de semaines, avec des dates exclues (vacances, jours fériés).
  Les participants répondent soit **par proposition** (engagement sur toute la période), soit **séance par séance**.
- Réponses **oui / peut-être / non**, tableau des résultats, meilleur créneau mis en avant, commentaires.
- **Lien d'administration** privé : modifier le titre, la description, la date limite, clore ou rouvrir les votes, modifier ou supprimer des réponses, exporter en CSV, supprimer le sondage.
- Chaque participant peut modifier sa propre réponse depuis le même navigateur.

## Architecture

- Site statique (HTML, CSS, JavaScript sans dépendance ni compilation), hébergé sur **GitHub Pages**.
- Stockage partagé dans **Supabase** (offre gratuite) via des fonctions SQL : les tables ne sont pas accessibles directement, chaque modification vérifie le jeton d'administration ou le jeton du vote.
- Sans configuration, le site fonctionne en **mode démonstration** (données dans le navigateur uniquement).

## Mise en place du stockage (une seule fois)

1. Créer un projet gratuit sur [supabase.com](https://supabase.com).
2. Dans *SQL Editor*, coller le contenu de [`supabase/schema.sql`](supabase/schema.sql) et cliquer sur *Run*.
3. Dans *Project Settings → API*, copier l'URL du projet et la clé publique `anon` (ou *publishable*), et les renseigner dans [`config.js`](config.js).

## Développement local

```sh
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```
