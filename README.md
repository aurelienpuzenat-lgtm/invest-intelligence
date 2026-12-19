# Invest Intelligence

Plateforme personnelle de suivi d'investissements (Trading 212 + Bitpanda), installée **sur ton ordinateur**.
Coût : 0 €/mois. Tes données restent chez toi.

> Outil d'information uniquement. Rien ici n'est un conseil en investissement personnalisé.
> Les performances passées ne préjugent pas des performances futures.

## Phase 1 : ce qui fonctionne

- Tableau de bord : valeur totale, montant investi, plus ou moins-value, performance sur 24 h, 7 j, 1 mois, 3 mois, 6 mois, 1 an, 3 ans et depuis l'origine, graphique de l'évolution, répartition par classe d'actif, plateforme, pays et devise, alertes de concentration.
- Portefeuille : comptes, import CSV Trading 212 et Bitpanda (avec aperçu avant import et suppression des doublons), positions, source de prix modifiable par ligne.
- Clés API en lecture seule (facultatif) : synchronisation automatique Trading 212 et Bitpanda toutes les 30 minutes.
- Cours de clôture gratuits : Twelve Data (actions, ETF), CoinGecko (crypto), BCE (taux de change).
- Paramètres : profil, seuils d'alerte, clés des fournisseurs de données, historique des tâches, export de toutes tes données (RGPD).

Chaque prix affiché indique sa source et sa date. Quand un cours manque, l'application l'indique et le marque « estimé » au lieu de l'inventer.

## Installation (une seule fois)

1. **Installe Docker Desktop** : https://www.docker.com/products/docker-desktop/ (Windows, Mac ou Linux), puis lance-le.
2. **Récupère le code** :
   - avec Git : `git clone https://github.com/aurelienpuzenat-lgtm/invest-intelligence.git`
   - ou sur GitHub : bouton vert **Code** puis **Download ZIP**, et décompresse le dossier.
3. **Aucun fichier à créer** : l'application fonctionne telle quelle. (Facultatif, pour les utilisateurs avancés : copier `.env.example` en `.env` pour changer le port ou le mot de passe interne de la base. Ce fichier commence par un point, il est donc caché par défaut sur Mac et Linux.)
4. **Démarre l'application** : ouvre un terminal dans le dossier et tape :
   ```
   docker compose up -d
   ```
   Le premier démarrage prend quelques minutes (construction de l'image).
5. Ouvre **http://localhost:8080** et crée ton compte local (e-mail + mot de passe de l'application, pas celui de ton courtier).

L'application n'est accessible que depuis ton ordinateur. Elle redémarre toute seule avec Docker Desktop.

### Mettre à jour facilement (Mac)

Au lieu de retélécharger le ZIP à chaque fois :

1. Installe **GitHub Desktop** (gratuit) : https://desktop.github.com, puis connecte-toi avec ton compte GitHub.
2. Menu **File › Clone Repository**, choisis `invest-intelligence`, dossier `Documents`, puis **Clone**.
3. Une seule fois, arrête l'ancienne copie : `cd ~/Downloads/invest-intelligence-main && docker compose down`. Tes données sont conservées.
4. Ensuite, pour chaque mise à jour :
   - dans GitHub Desktop, clique sur **Fetch origin**, puis **Pull origin** ;
   - dans le Finder, ouvre `Documents/invest-intelligence` et double-clique sur **mettre-a-jour.command**.

Le script reconstruit l'application, la redémarre et ouvre la page. Si macOS refuse de l'ouvrir : clic droit › Ouvrir. La version installée s'affiche en bas du menu de gauche.

### Commandes utiles

| Action | Commande |
|---|---|
| Arrêter | `docker compose down` |
| Mettre à jour | `git pull` puis `docker compose up -d --build` |
| Voir les journaux | `docker compose logs -f app` |
| Sauvegarder la base | `docker compose exec db pg_dump -U invest invest > sauvegarde.sql` |
| Restaurer | `docker compose exec -T db psql -U invest invest < sauvegarde.sql` |

**Important** : la clé de chiffrement de tes clés API est dans le volume Docker `app-data`. Ne supprime pas les volumes (`docker compose down -v`) sauf si tu veux tout effacer.

## Premiers pas

### 1. Clés gratuites pour les cours (Paramètres > Fournisseurs de données)

- **Twelve Data** (actions et ETF) : crée un compte gratuit sur https://twelvedata.com, puis copie ta clé API depuis ton espace. Limite gratuite : 800 requêtes par jour, largement suffisant.
- **CoinGecko** (crypto, facultatif) : compte « Demo » gratuit sur https://www.coingecko.com/en/api. Sans clé, l'API publique est utilisée avec des limites plus strictes.

Les cours sont mis à jour à 23 h et 7 h (heure de Paris), et au démarrage. Tu peux aussi cliquer sur « Mettre à jour les cours ».

### 2. Importer tes transactions (CSV)

- **Trading 212** : application ou site > Menu > Historique > icône d'export > choisis la période (12 mois max par export, fais-en plusieurs si besoin) > télécharge le CSV.
- **Bitpanda** : Web > Historique / Transactions > Exporter > CSV.

Dans l'application : Portefeuille > crée un compte > « Importer un CSV ». Un aperçu s'affiche avant l'import. Réimporter un même fichier ne crée pas de doublon.

### 3. Synchronisation automatique (facultatif)

Ne donne **jamais** ton mot de passe de courtier. Utilise une clé API en lecture seule :

- **Trading 212** : depuis ton compte Invest ou ISA (l'API n'existe pas pour les CFD), Paramètres > API (Beta) > Générer une clé. Coche uniquement **Account data**, **Portfolio** et toutes les cases **History**. Ne coche jamais « Orders - Execute » ni « Pies - Write ». Laisse la restriction d'adresse IP vide. Copie la clé **et** le secret (le secret n'est affiché qu'une fois). Compte réel ou démo : détecté automatiquement.
- **Bitpanda** : Paramètres > Clé API > Nouvelle clé. Coche uniquement **Balance** et **Trading** (lecture seule ; « Trading » sert à lire le nom des actifs). Ne coche jamais « Trading-write », « Earn-write » ni « Card-write ».

Les clés sont chiffrées (AES-256-GCM) avant d'être enregistrées.

## Phase 2 (en cours)

- **Cryptomonnaies** : les 100 premières cryptos par capitalisation en euros (cours, variations 1 h à 30 j, capitalisation, volume, écart au plus haut historique, courbe 7 jours), données globales du marché, cryptos les plus recherchées, et tes cryptos signalées « détenue ». Source : CoinGecko, avec la date de chaque donnée. Données mises en cache 10 minutes.
- **Alertes du marché** : affichées uniquement dans l'application (pastille rouge dans le menu pour les nouvelles), vérifiées toutes les 30 minutes :
  - fortes variations des grands indices (S&P 500, Nasdaq 100, Dow Jones, Euro Stoxx 50, Bourse de Paris, Bourse de Francfort, petites capitalisations US) et des 11 secteurs américains, mesurées sur les ETF qui les répliquent (Finnhub, clé gratuite), du Bitcoin, de l'Ether et de tes cryptos (CoinGecko) ;
  - tes titres qui atteignent ou approchent leur plus haut ou plus bas des 3 derniers mois, ou franchissent leur moyenne 200 séances ;
  - nouvelles pépites du marché (note d'au moins 60/100) et introductions en Bourse dans les 7 jours ;
  - ton portefeuille : variation sur 24 h, forte variation d'une position, concentration, résumé quotidien, erreurs techniques.
  Chaque seuil est réglable. La page montre aussi « Le marché maintenant » (indices, secteurs, cryptos).

## Analyse des actions (note sur 100)

Pour chaque action détenue et chaque entreprise de ta liste de suivi : une note sur 100 calculée à partir de 10 critères publiés (rentabilité 25 points, croissance 20, solidité financière 20, valorisation 15, tendance 10, risque 10). Chaque critère affiche sa valeur, les points obtenus, la règle de calcul, la source (Finnhub) et la date. Les critères non publiés sont exclus, et aucune note n'est donnée sous 50 % de critères disponibles. Ce n'est pas une recommandation.

Clé gratuite nécessaire : crée un compte sur https://finnhub.io/register et colle la clé dans **Paramètres › Fournisseurs de données › Finnhub**. L'offre gratuite couvre surtout les entreprises américaines ; pour d'autres, certaines données peuvent manquer, et l'application l'indique.

## Mes comptes

Une vue par compte (Trading 212, Bitpanda…) : total du compte, placements, liquidités, plus-value latente, gains réalisés et dividendes, performance par période, et la liste des placements avec leur poids dans le compte. Puis le total de tous les comptes et leur répartition. Avec une clé API, la valeur et les liquidités viennent directement du courtier (Trading 212 : endpoint « account summary », permission « Account data » ; Bitpanda : portefeuilles en euros). Sans clé, les placements sont calculés depuis l'historique importé et les liquidités sont indiquées comme non disponibles.

## Pépites du marché

Des petites et moyennes entreprises cotées aux États-Unis repérées dans leurs comptes annuels officiels (SEC EDGAR, gratuit, sans clé) : chiffre d'affaires entre 20 M$ et 2 Md$, en hausse d'au moins 10 % sur un an. Chacune reçoit une note sur 100 (croissance 35, marge nette 25, trésorerie générée par l'activité 25, fonds propres 15), avec le lien vers le rapport officiel. Avec la clé Finnhub, la capitalisation boursière est vérifiée et les entreprises de plus de 10 Md$ sont écartées. Analyse chaque dimanche à 5 h, ou à la demande. La SEC exige une adresse e-mail de contact : la page la demande une fois (bouton « Utiliser mon e-mail de connexion »), et elle n'est envoyée qu'à la SEC. L'état de la dernière analyse (réussie ou en échec, avec la raison) est affiché. Ce sont des pistes à étudier, pas des recommandations.

## Conseils du jour

Chaque jour, une page résume ce que les signaux du marché font ressortir : **ce que j'étudierais** et **ce que j'éviterais**, avec les raisons chiffrées de chaque piste.

- **Humeur du marché** : variation de la dernière séance des grands indices et des secteurs (ETF via Finnhub), cryptos via CoinGecko.
- **À étudier** : titres détenus, suivis ou pépites qui cumulent tendance haussière, repli sur une entreprise bien notée ou bonne note financière, sans signal d'alerte grave.
- **À éviter** : signal d'alerte grave (pertes, dette, chute du chiffre d'affaires…), tendance baissière, cours proche de son plus bas, forte volatilité, note faible, crypto qui chute ou flambe en 24 h, secteur en forte baisse.
- **Consignes du jour** selon le marché et tes seuils de concentration, et les **actualités** à surveiller.
- **Point du jour rédigé par l'IA** choisie dans l'Assistant, uniquement à partir de ces données : automatique chaque matin à 8 h 30 avec Groq ou Ollama (gratuits), sur bouton avec Claude (payant).

Ce sont des pistes à vérifier, pas des ordres d'achat ou de vente.

## Opportunités du moment

Pour chaque action, ETF ou crypto détenu, chaque titre de la liste de suivi et les 10 meilleures pépites du marché : trois scénarios de prix à 1, 3, 6 ou 12 mois (central = cours actuel ; optimiste et pessimiste = fourchette où le cours serait resté 8 fois sur 10 si les variations ressemblaient à celles de l'année passée), les zones de prix à surveiller (plus hauts et plus bas, moyennes 50 et 200 séances) et la condition qui invaliderait chaque scénario, avec un graphique du cours sur un an. Des signaux factuels (repli sur un titre bien noté, tendance, forte volatilité) mettent certains titres en avant. Cours : ceux déjà enregistrés pour le portefeuille, sinon Twelve Data (offre gratuite surtout américaine), sinon Yahoo Finance (gratuit, toutes places, service non officiel) ; cryptos : CoinGecko. Mis à jour chaque matin ; la raison est affichée pour chaque titre qui ne peut pas être chargé. Ce ne sont pas des prévisions.

## Investissements à éviter (signaux d'alerte)

Constats chiffrés sur tes actions, ta liste de suivi et tes cryptos détenues : pertes, chiffre d'affaires en baisse, dette élevée, trésorerie tendue, dividende supérieur au bénéfice, forte baisse du cours, forte volatilité ; pour les cryptos, écart au record, faible liquidité, chute récente, absence de plafond d'émission. Chaque signal affiche la valeur, le seuil, la source et la date. Ce n'est pas une recommandation de vente : c'est un point à vérifier.

## Actualités

Les articles des 7 derniers jours sur les entreprises que tu détiens ou suis, plus l'actualité générale des marchés et des cryptos (source : Finnhub, même clé gratuite). Chaque article affiche son média, sa date et un lien vers le site d'origine. Articles surtout en anglais ; couverture surtout américaine.

## Startups

Levées de fonds annoncées par les startups, repérées automatiquement dans les flux RSS publics de médias spécialisés : Maddyness (France), EU-Startups (Europe), TechCrunch Venture (monde). Le montant cité dans l'article est affiché tel quel. Tu peux suivre des mots-clés (nom de startup, secteur). Un guide explique comment un particulier peut investir dans une startup (financement participatif agréé, FCPI/FIP, business angels, sociétés cotées de capital-investissement) et les risques, avec les liens de vérification de l'AMF et de l'ESMA. Aucune clé nécessaire.

## Simulateur d'investissement

Tu indiques une somme, une durée et un mode de versement (en une fois ou étalé chaque mois). Le simulateur compare trois répartitions types (prudente, équilibrée, dynamique) et, si tu veux, ta propre répartition :
- **par le passé** : rendement moyen, volatilité, pire baisse et pire année glissante, calculés sur l'historique mensuel réel (ajusté des dividendes) d'ETF repères : MSCI World (IWDA), obligations euro (IEAG), monétaire euro (XEON) et bitcoin (BTC-EUR), via Yahoo Finance, avec solution de secours en dollars ;
- **pour le futur** : une fourchette (8 cas sur 10) et une valeur médiane obtenues en rejouant au hasard 2 000 fois des périodes de 12 mois réellement observées, avec la probabilité de finir sous la somme versée ;
- **avec ton portefeuille** : ta répartition actuelle par grande classe et ce qu'elle deviendrait après l'investissement.

Frais, impôts et inflation ne sont pas déduits. Ce sont des ordres de grandeur, pas des prévisions ni un conseil personnalisé.

L'affichage reste simple : une phrase par répartition (« entre X et Y, le plus probable environ Z »), un niveau de risque et un seul graphique. Un **exemple concret** détaille, pour la répartition choisie, des produits et des montants pris dans les autres rubriques : un ETF monde, jusqu'à 3 actions repérées dans Opportunités du moment ou Pépites du marché, un ETF obligataire, un ETF monétaire, le bitcoin, l'ether et éventuellement une crypto repérée. Les futures IPO bien notées et les startups qui lèvent des fonds sont listées « à surveiller », sans montant. Tout ce qui a un signal de risque élevé dans Investissements à éviter est écarté. Les chiffres détaillés sont dans « Voir les détails ».

## Futures introductions en Bourse

Calendrier des introductions des 30 derniers jours et des 3 prochains mois (sources : le calendrier public de Nasdaq, sans clé ; Finnhub si ta clé gratuite est enregistrée ; et la recherche officielle de la SEC, dossiers S-1/F-1 et prospectus 424B4, si ton e-mail de contact SEC est renseigné ; le tout fusionné sans doublon), avec statut (dossier déposé, date annoncée, prix fixé, retirée), date, fourchette de prix, nombre d'actions et montant levé. Une fiche par entreprise rappelle les points d'attention et renvoie vers la recherche du prospectus officiel sur le site de la SEC. Couverture surtout américaine. Un encadré indique l'état de chaque source (nombre de lignes, date, erreur éventuelle) : si le calendrier est vide, tu sais pourquoi. Finnhub est interrogé par tranches de 30 jours, et une réponse vide est redemandée au bout de 30 minutes au lieu de 6 heures.

**Analyse des dossiers (note sur 100).** Pour chaque introduction à venir, l'application retrouve la société à la SEC et lit les comptes déposés avec le prospectus (données structurées « companyfacts », souvent disponibles dès que la fourchette de prix est publiée). La note combine : croissance du chiffre d'affaires (20), marge nette (15), trésorerie générée par l'activité (10), fonds propres / bilan (10), taille du chiffre d'affaires (15), montant levé (15), prix d'introduction (5) et compartiment de cotation (10). Sans comptes, ou avec moins de 60 % des critères, pas de note. Points forts et points d'attention (pertes, micro-introduction, prix sous 5 $…) sont listés, ainsi que, pour une introduction déjà réalisée, l'évolution du cours depuis le prix d'introduction (Yahoo Finance, information non notée). Analyse relancée une fois par jour et à chaque « Actualiser ». Ce n'est pas une recommandation d'achat.

## Assistant IA

Une conversation pour poser des questions sur ton portefeuille ou sur l'investissement. L'assistant informe et explique, il ne recommande jamais d'acheter ou de vendre, n'invente pas de chiffres (il cite la source et la date de ceux de l'application) et ne garantit aucun rendement. Trois IA au choix :

- **Groq** (gratuit) : clé à créer sur console.groq.com/keys, à coller dans Paramètres.
- **Ollama** (gratuit, privé) : modèle installé sur ton Mac (ollama.com/download, puis `ollama pull llama3.1:8b`). Rien ne quitte ton ordinateur.
- **Claude** (payant, facultatif) : clé sur console.anthropic.com avec un crédit prépayé (5 $ minimum), distinct de l'abonnement claude.ai. Le coût de chaque réponse est affiché.

Avec ton accord (case ou bouton « Autoriser » dans la conversation, choix mémorisé), l'assistant reçoit un résumé de tes comptes (Trading 212, Bitpanda : liquidités, positions, plus-values, performances), de tes notes, alertes des 7 derniers jours et opportunités. Ton portefeuille n'est envoyé à une IA en ligne que si tu coches la case correspondante, et seulement en pourcentages sauf si tu choisis d'inclure les montants. La conversation reste dans ton navigateur.

## Limites connues

- La lecture des API Trading 212 et Bitpanda suit leur documentation officielle mais n'a pas encore été testée avec de vrais comptes. Si quelque chose ne va pas, l'import CSV reste la référence.
- Bitpanda : l'API donne les soldes actuels, l'historique vient du CSV.
- Les liquidités (cash non investi) apparaissent dans « Mes comptes » si une clé API est connectée ; le Dashboard montre seulement les placements.
- Pas encore de double authentification sur le compte local.
- Les secteurs d'activité arrivent en phase 2 (tu peux les saisir à la main par ligne).
- Données gratuites = cours de clôture, pas de temps réel.

## Prochaines phases

2. Suite : pépites, actions à éviter, notation sur 100.
3. Alertes par e-mail.

## Développement

Node 22 et pnpm 10 :

```
pnpm install
pnpm build
pnpm test
```

Structure : `packages/core` (calculs, import CSV), `apps/api` (Fastify + PostgreSQL), `apps/web` (React + Vite).
