# POGO Hockey League : site indépendant

Ce dossier contient le site complet. Il fonctionne avec deux services gratuits :

- **Supabase** : la base de données. Elle garde les équipes, les échanges et les comptes des membres (courriel et mot de passe).
- **GitHub** : héberge le site (GitHub Pages) et met les stats à jour chaque nuit à partir des données officielles de la LNH (GitHub Actions). Aucun ordinateur n'a besoin d'être allumé.

Comptez 20 à 30 minutes la première fois. Les étapes se font dans l'ordre.

---

## Étape 1 : créer la base de données (Supabase)

1. Allez sur **supabase.com** et cliquez sur **Start your project**. Créez un compte (le plus simple : « Continue with GitHub » après l'étape 2.1, ou avec votre courriel).
2. Cliquez sur **New project**.
   - Name : `pogo`
   - Database Password : cliquez sur « Generate a password » et gardez-le en lieu sûr (vous n'en aurez normalement plus besoin).
   - Region : **Canada (Central)**.
   - Cliquez sur **Create new project** et attendez environ 2 minutes.
3. Dans le menu de gauche, ouvrez **SQL Editor**, puis **New query**.
   Ouvrez le fichier `supabase/setup.sql` de ce dossier avec un éditeur de texte (Bloc-notes ou TextEdit), copiez **tout** son contenu, collez-le, puis cliquez sur **Run**.
   Le message « Success. No rows returned » doit apparaître.
4. Récupérez les deux valeurs du site :
   - **Project URL** : bouton **Connect** en haut de la page du projet, ou **Project Settings > Data API**. Elle ressemble à `https://abcdefgh.supabase.co`.
   - **Clé publique** : **Project Settings > API Keys**. Prenez la clé « **anon public** » (onglet « Legacy API keys ») ou, à défaut, la « **publishable key** » (`sb_publishable_…`).
     Ne prenez jamais la clé « service_role » ou « secret ».

## Étape 2 : mettre le site en ligne (GitHub)

1. Allez sur **github.com**, puis **Sign up**. Choisissez bien votre nom d'utilisateur : il fera partie de l'adresse du site.
2. En haut à droite, cliquez sur **+** puis **New repository**.
   - Repository name : `pogo`
   - Cochez **Public** (obligatoire pour GitHub Pages gratuit).
   - Cliquez sur **Create repository**.

3. Sur la page du dépôt vide, cliquez sur le lien **uploading an existing file**.
   Glissez-déposez **tout le contenu** de ce dossier (les fichiers et les dossiers `data`, `scripts`, `supabase`, `vendor`), puis cliquez sur **Commit changes**.

4. **Le dossier `.github` est caché** sur Mac et souvent sur Windows, donc il n'est probablement pas parti avec le reste. Créez ses deux fichiers à la main :
   - Dans le dépôt, cliquez sur **Add file > Create new file**.
   - Nom du fichier : tapez exactement `.github/workflows/stats.yml` (les barres créent les dossiers).
   - Collez le contenu du fichier `github-workflows/stats.yml` de ce dossier, puis cliquez sur **Commit changes**.


   - Recommencez avec `.github/workflows/roster.yml` et le contenu de `github-workflows/roster.yml`.




5. Ouvrez le fichier **config.js** dans le dépôt et cliquez sur le crayon (Edit).
   Remplacez `COLLEZ_ICI_L_ADRESSE_DU_PROJET` par la Project URL et `COLLEZ_ICI_LA_CLE_ANON_PUBLIC` par la clé publique, en gardant les guillemets. Cliquez sur **Commit changes**.
6. Allez dans **Settings > Pages**.
   - Source : **Deploy from a branch**.
   - Branch : **main**, dossier **/ (root)**.
   - Cliquez sur **Save**.
   Après 1 ou 2 minutes, le site est en ligne à l'adresse `https://VOTRE-NOM.github.io/pogo/`.
7. Allez dans **Settings > Actions > General**, section « Workflow permissions ». Choisissez **Read and write permissions**, puis **Save**.
8. Ouvrez l'onglet **Actions**. Si GitHub le demande, cliquez sur le bouton vert pour activer les workflows.
   - Cliquez sur **Stats LNH**, puis **Run workflow** et **Run workflow**. Les stats sont alors rattrapées depuis le 8 décembre.
   - Faites la même chose avec **Joueurs LNH**, qui met à jour la liste des joueurs disponibles.
   - Une coche verte veut dire que tout a fonctionné. Une croix rouge : envoyez-moi une capture d'écran.

## Étape 3 : relier Supabase à l'adresse du site

Dans Supabase, ouvrez **Authentication > URL Configuration**.

- **Site URL** : `https://VOTRE-NOM.github.io/pogo/`
- **Redirect URLs** : cliquez sur **Add URL** et ajoutez la même adresse.
- Cliquez sur **Save**.

Sans cette étape, les liens de confirmation et de « Mot de passe oublié » reçus par courriel ne ramènent pas au site.

## Étape 4 : les comptes

1. Ouvrez le site, cliquez sur **Créer mon compte**, puis confirmez votre adresse avec le lien reçu par courriel.
2. Connectez-vous. Dans l'onglet **Équipes**, cliquez sur **C'est mon équipe**.
3. Pour devenir **commissaire** (libérer un compte, fixer un salaire, changer le plafond) :
   - dans Supabase, ouvrez **SQL Editor > New query** ;
   - collez la ligne suivante en mettant votre courriel, puis cliquez sur **Run** :

   ```sql
   insert into public.admins select id from auth.users where email = 'votre.adresse@exemple.com';
   ```
4. Envoyez l'adresse du site aux deux autres membres. Chacun crée son compte et réclame son équipe.
5. Quand les trois comptes existent, fermez les inscriptions pour qu'un inconnu ne puisse pas s'inscrire : dans Supabase, **Authentication > Sign In / Providers**, désactivez **Allow new users to sign up**, puis cliquez sur **Save**. « Mot de passe oublié » continue de fonctionner.

---

## Fonctionnement au quotidien

- **Stats** : GitHub lit les matchs terminés de la LNH vers 23 h 40, 1 h 40 et 8 h 40 (heure de Montréal). Les points s'affichent dès que la page est rechargée.
- **Liste des joueurs de la LNH** : mise à jour chaque lundi. Un joueur arrivé dans la LNH depuis peu peut avoir un salaire « inconnu ». Le commissaire le fixe dans l'onglet Échanges : champ en M$, puis bouton **Fixer**.
- **Échanges** : chacun ne peut modifier que sa propre équipe. Cette règle est appliquée par la base de données elle-même.
- **Recompter des stats** : dans **Actions > Stats LNH > Run workflow**, entrez une date dans « Recompter à partir de cette date ». Les matchs déjà comptés ne sont jamais comptés deux fois.

## Limites des services gratuits

- Supabase met un projet gratuit en pause après 7 jours sans visite. Pour le relancer : bouton **Restore** dans Supabase.
- Supabase envoie seulement quelques courriels par heure avec l'offre gratuite. C'est suffisant pour trois membres.
