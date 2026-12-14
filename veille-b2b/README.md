# Veille B2B et radar team building (CRM GAMEDOOR·41)

Deux robots GitHub Actions qui écrivent dans le CRM (Supabase). Les tables viennent de
`sql/5_assistant_commercial.sql` du dépôt **Gamedoor-CRM** : tant que ce script n'est pas passé, les robots
l'indiquent (« tables absentes : passer sql/5_assistant_commercial.sql du dépôt Gamedoor-CRM »), montrent ce qu'ils
auraient écrit et s'arrêtent sans erreur.

| Robot | Quand | Écrit dans | Ce qu'il trouve |
|---|---|---|---|
| `veille.mjs` (workflow « Veille B2B ») | du lundi au vendredi, 06:10 à Paris (07:10 l'été) | `crm_signaux` | une entreprise du secteur à démarcher maintenant, et pourquoi |
| `radar.mjs` (workflow « Radar team building ») | le lundi, 06:40 à Paris (07:40 l'été) | `crm_team_buildings` | qui a fait un team building, où, quand, d'après quelle source (24 mois) |

Les deux tiennent un journal : une ligne de `crm_veille_runs` par passage (`running`, puis `done` ou `error`).

**Règle d'or : aucun fait inventé.** Une information absente n'est pas écrite (la phrase qui la contiendrait disparaît).
Le nom d'une entreprise n'est jamais deviné : il vient de la source, d'une fiche du CRM citée telle quelle ou d'une tournure
explicite du titre (« l'entreprise X », « les salariés de X »). Un signal ou une ligne déjà écrits ne sont **jamais
réécrits** : ce que Jules a écarté reste écarté.

## Lancer à la main

GitHub → **Actions** → « Veille B2B » (ou « Radar team building ») → **Run workflow**. `dry_run` = `1` : tout lire,
ne rien écrire (ni le radar ni la veille ne lancent alors la recherche IA). Veille : `recrutements` = `1` lance la
recherche des recrutements même si ce n'est pas son jour (payante, dans le plafond du mois).

En local (Node 22, `npm install` dans ce dossier) :

```
npm test                               # tests hors ligne (fixtures réelles)
node veille.mjs --dry-run --detail     # essai complet, chaque signal affiché en entier
node veille.mjs --dry-run --sources=bodacc,presse
node radar.mjs --dry-run --detail
node radar.mjs --dry-run --avec-ia     # essai AVEC la recherche IA (payante, mêmes conditions ; non comptée dans le plafond)
node veille.mjs --dry-run --avec-ia --opportunites-maintenant --sources=opportunites_web   # idem pour les opportunités
```

Sans les secrets Supabase, rien n'est jamais écrit. Les journaux Actions d'un dépôt public sont lisibles par tous :
en CI, les robots n'affichent que des **nombres** ; `--detail` (noms, textes, extraits) est pour le poste local.

## Secrets (Settings → Secrets and variables → Actions)

| Secret | Pour | Sans lui |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | lire réglages, prospects, clients, devis ; écrire signaux et journal | essai : réglages par défaut, rien n'est écrit |
| `ANTHROPIC_API_KEY` | recherche web par Claude (radar, recrutements de la veille) ; ajoutée le 14/12/2026 | recherche IA « non configurée » |
| `FT_CLIENT_ID`, `FT_CLIENT_SECRET` | API France Travail (francetravail.io, « Offres d'emploi v2 ») : source **éteinte par défaut**, pas de compte | source « non configuré » |

## Sources (points d'accès vérifiés le 14/12/2026)

| Source | Robot | Ce qui est lu | Ce qui en sort |
|---|---|---|---|
| BODACC (`bodacc-datadila.opendatasoft.com`, jeu `annonces-commerciales`) | veille | 7 derniers jours, Calvados : créations, immatriculations, ventes de fonds, modifications | création, reprise, arrivée ou transfert de siège (déménagement), changement de dirigeants (à partir de 10 salariés) |
| Annuaire des entreprises (`recherche-entreprises.api.gouv.fr`) | veille | fiche par SIREN, ou par nom EXACT (un seul résultat) | enrichit seulement : effectif INSEE, NAF, siège, dirigeants ; écarte fermées et oppositions |
| BOAMP (`boamp-datadila.opendatasoft.com`) | veille | avis de marché ouverts (14 jours, Normandie) dont l'objet parle de séminaire, arbre de Noël, sortie du personnel… | marché public, à traiter par la plateforme de l'acheteur avant la date limite |
| BOAMP, résultats (`nature = ATTRIBUTION`) | radar | 24 mois, Normandie | l'acheteur = la société, le titulaire = le lieu |
| Opportunités par la recherche web de Claude (`opportunites_web`) | veille | chaque lundi par défaut, 30 jours (et événements à venir), Caen la Mer puis le Calvados : presse, LinkedIn public, sites d'entreprises, offres d'emploi publiques, collectivités et marchés, agendas CCI et clubs d'affaires, pages de CSE et d'associations ; plafond 20 €/mois | 16 catégories (voir plus bas) : recrutement (au moins 5 postes écrits, intérim écarté), ouverture, déménagement, nomination, fusion ou rachat, anniversaire ou trophée, QVCT et marque employeur, congrès, école, partenaire possible, concurrent qui ferme, séminaire annoncé, marché public, CSE, association, salon ou club d'affaires ; avec une idée d'offre sur mesure |
| France Travail, API officielle (éteinte : demande un compte) | veille | offres créées sur 14 jours (une requête par jour) | un employeur avec au moins 5 offres = « recrute » (intérim et anonymes écartés) |
| Presse (Google Actualités en RSS) | les deux | veille : 14 jours, 9 requêtes ; radar : 24 mois, termes × lieux + chaque concurrent | veille : ouverture, recrutement, nomination, événement ; radar : une entreprise nommée + une activité d'équipe |
| Nos devis perdus (table `devis`) | radar | entreprises, statut `expired` ou `cancelled`, événement prévu sur 24 mois (et 12 mois à venir) | « demande chez nous, non conclue » ; écarté si l'entreprise est venue depuis |
| Recherche web par Claude | radar | ALLUMÉE depuis le 14/12/2026, plafond 25 €/mois (voir plus bas) | publications LinkedIn publiques, sites d'entreprises et de concurrents, presse |

À savoir :

- **Opposition à la prospection.** Environ la moitié des entreprises du BODACC (116 annonces sur 227 lors de l'essai du
  14/12/2026) se sont opposées à l'usage de leurs données pour la prospection commerciale (fiche INSEE / Annuaire). Elles sont
  écartées (réglage `exclure_opposition_prospection`). C'est un droit d'opposition que la loi donne à ces entreprises pour les
  données du répertoire SIRENE (Code de commerce) : il reste à `true`, même quand toutes les sources sont allumées.
- **Google Actualités** : les conditions du flux RSS le réservent à un usage personnel et non commercial. Éteinte le
  14/12/2026 au matin, puis **rallumée le même jour à la demande d'Allan** (« je veux tout activer et j'assume ») :
  `veille.sources.presse` et `radar.sources.presse` à `true`. Un admin l'éteint dans le CRM (⚙️ Réglages du robot).
  Sans elle, le radar ne garde que BOAMP, nos devis perdus et la recherche IA.
- **Presse** : le flux ne donne que le titre. Sans nom dans le titre, le signal de veille reste « autre », sans entreprise,
  score plafonné à 25 ; le radar n'écrit pas de ligne. La date d'un événement trouvé par la presse est le mois de l'article
  (précision « mois », signalé dans `donnees.date_evenement_estimee`).
- **BOAMP** : peu de marchés en Normandie (aucun avis ouvert sur 14 jours, une attribution pertinente sur 24 mois lors de l'essai).
- **France Travail** : l'API officielle demande un compte développeur et des clés ; Allan n'en veut pas (14/12/2026). Les
  recrutements passent par la recherche web de Claude (`opportunites_web`), comme la routine « Prospection B2B » de la
  page Rapports de Synergia. Le code de l'API reste (jamais essayé avec de vrais secrets ; fixture SIMULÉE).
- **Opportunités par le web** : les sites d'offres (Indeed, HelloWork…) et LinkedIn refusent souvent la relecture par le
  robot ; le signal est alors gardé avec `donnees.extrait_verifie = false` et le texte « ouvrir le lien pour confirmer
  avant d'appeler ». Le nombre de postes n'est écrit que s'il figure dans la source (jamais additionné).

## Le signal (crm_signaux)

`cle` stable (`bodacc:<id>`, `boamp:<idweb>`, `opportunites_web:<catégorie>:<NOM>:<AAAA-MM ou date annoncée>`,
`france_travail:<NOM>:<AAAA-MM>`, `presse:<empreinte>`) — une entreprise ne donne qu'un signal par catégorie, par mois
et par source ; le même fait vu par la presse et par le web n'en donne qu'un —, `titre`, `resume`,
`pourquoi_eux`, `pourquoi_maintenant`, `comment`, `accroche` (2 à 4 phrases, vouvoiement, cite le fait, propose un
échange, ni prix ni conditions), `score` 0..100 (détail dans `donnees.score_detail`), `rapprochement` (`client`,
`prospect` ou `nouveau`, par SIREN puis par nom normalisé comme le CRM), `date_fait`, `url`, `donnees`.

## Réglages (table `crm_reglages`)

Clés `veille` et `radar`, valeur JSON. Tout est facultatif : chaque champ absent garde sa valeur par défaut (définie dans
`lib/reglages.mjs`). Un objet se règle champ par champ ; **une liste remplace la liste par défaut** ; un champ du mauvais
type ou inconnu est ignoré et signalé dans le journal (`rapport.avertissements`).

### Clé `veille`

```json
{
  "actif": true,
  "departements": ["14"],
  "sources": { "bodacc": true, "boamp": true, "france_travail": false, "opportunites_web": true, "presse": true },
  "score_min": 20,
  "max_signaux": 60,
  "exclure_opposition_prospection": true,
  "presentation": "Chez GAMEDOOR·41, à Mondeville, nous accueillons les équipes des entreprises du Calvados pour des escape games, des quiz et des team buildings.",
  "accroches": { "creation": "…", "reprise": "…", "demenagement": "…", "nomination": "…", "recrutement": "…", "opportunite": "…", "web_ouverture": "…", "marche_public": "…", "presse": "…" },
  "bodacc": {
    "jours": 7,
    "types": ["creation", "reprise", "demenagement", "nomination"],
    "effectif_min": "01",
    "effectif_min_nomination": "11",
    "garder_societes_sans_effectif": true,
    "naf_exclus": ["64.20Z", "68.10Z", "68.20A", "68.20B", "68.32A"],
    "categories_juridiques_exclues": ["65"]
  },
  "boamp": { "jours": 14, "departements": ["14", "50", "61", "27", "76"], "mots_cles": ["…"], "mots_exclus": ["…"] },
  "france_travail": { "jours": 14, "min_offres": 5, "secteurs_exclus": ["78"], "noms_exclus": ["ADECCO", "…"] },
  "opportunites_web": { "frequence": "lundi", "plafond_mensuel_eur": 20, "max_recherches": 25, "passes": 3, "max_opportunites": 40, "jours": 30,
    "min_postes": 5, "effort": "high", "taux_usd_eur": 0.95, "consignes": "", "idees": true,
    "zone": ["Caen", "Mondeville", "…"], "categories": { "recrutement": true, "cse": true, "…": true }, "noms_exclus": ["ADECCO", "…"] },
  "presse": { "jours": 14, "max_articles": 10, "requetes": ["Caen entreprise inauguration", "…"], "mots_exclus": ["…"], "lieux": ["Calvados", "Caen", "…"] }
}
```

- `departements` : BODACC et France Travail ; `boamp.departements` : BOAMP.
- `effectif_min` / `effectif_min_nomination` : tranche INSEE minimale (`01` = 1 ou 2 salariés, `11` = 10 à 19, `21` = 50 à 99…)
  pour un déménagement / un changement de dirigeants.
- `accroches` : remplace le modèle d'un type. Variables : `{societe}`, `{ville}`, `{a_ville}` (« à Caen »), `{date}`,
  `{presentation}` ; `{verbe}` (déménagement) ; `{offres}`, `{depuis}` (recrutement) ; `{objet}`, `{limite}` (marché public) ;
  `{fait}` (« recrute 12 préparateurs à Caen ») et `{angle}` (angle de la catégorie) pour les opportunités du web :
  `opportunite` pour toutes, ou `web_<catégorie>` (ex. `web_ouverture`) pour une seule ;
  `{media}`, `{titre}`, `{angle}` (presse). Une phrase dont une variable est inconnue disparaît.
- `plafond_ia_jour`, `radar_avance_jours`, `synchro_hub_heures` : lus par le CRM seulement (même clé `veille`), ignorés par le robot.
- `opportunites_web.frequence` : `lundi` (défaut), `lundi_jeudi` ou `chaque_matin` (lundi à vendredi) ; une valeur
  inconnue vaut `lundi`. `plafond_mensuel_eur` à 0 coupe la recherche ; `categories.<nom>: false` coupe une catégorie ;
  `zone` : communes cherchées d'abord ; `zones_vacantes` : villes sans concurrent depuis une fermeture, une ligne « Ville — pourquoi » (par défaut Saint-Lô et Lisieux, 14/12/2026), cherchées en plus (entreprises, CSE), comptées comme le Calvados dans le score, sans changer le coût ; `idees: false` coupe les idées d'offre. Voir « Recherche web par Claude » plus bas.
- `presse.lieux` : le titre doit nommer un de ces lieux (sauf fiche du CRM citée).
- `max_signaux` / `presse.max_articles` : au plus N signaux écrits par passage (les meilleurs scores). Un même fait repris
  par plusieurs médias (même entreprise, même catégorie) ne donne qu'un signal.

### Clé `radar`

```json
{
  "actif": true,
  "mois": 24,
  "sources": { "presse": true, "boamp": true, "devis_perdus": true },
  "presse": { "termes": ["team building", "séminaire", "sortie d'équipe", "cohésion d'équipe"], "lieux": ["Caen", "Calvados", "Normandie"] },
  "concurrents": [{ "nom": "Les Mondes d'Ailleurs", "activite": "escape game" }, { "nom": "Bowling de Caen", "activite": "bowling", "requete": "\"Bowling de Caen\"" }, "…"],
  "boamp": { "departements": ["14", "50", "61", "27", "76"], "mots_cles": ["…"], "mots_exclus": ["…"] },
  "devis_perdus": { "statuts": ["expired", "cancelled"] },
  "ia_actif": true,
  "ia_max_recherches": 25,
  "ia_plafond_mensuel_eur": 25,
  "ia_taux_usd_eur": 0.95,
  "ia_effort": "high",
  "ia_consignes": ""
}
```

- `concurrents` : liste complète (elle remplace celle par défaut, 17 noms) ; `requete` facultative (sinon `"nom" Caen`).
- `ia_*` : voir ci-dessous.

## Recherche web par Claude (radar, allumée depuis le 14/12/2026)

Elle ne tourne que si **les trois** sont vrais : secret `ANTHROPIC_API_KEY`, `radar.ia_actif = true`,
`radar.ia_plafond_mensuel_eur > 0`. Avant chaque passage, le robot additionne le coût IA déjà noté ce mois-ci dans
`crm_veille_runs` et ne lance rien si ce coût + un passage estimé au plus cher (3,66 € à 25 recherches) dépasse le plafond.

Modèle `claude-opus-5-5`, outil serveur `web_search_20260318` (`max_uses` = `ia_max_recherches`), sortie structurée
(JSON : société, ville, date + précision, lieu, activité, participants, URL, extrait mot pour mot), cache automatique.
Chaque élément rendu est contrôlé : URL et extrait obligatoires ; la page est relue et l'extrait comme le nom de
l'entreprise doivent y figurer (l'extrait en entier, ou 60 % de ses morceaux de 5 mots : extrait recollé avec « … »).
Page illisible (LinkedIn demande souvent une connexion) ou servie autrement au robot (bandeau de cookies, page
anti-robot : ni l'entreprise ni le quart des mots de l'extrait, `donnees.page_differente`) : gardé avec
`donnees.extrait_verifie = false`. Une page qui nomme l'entreprise sans la phrase reste un rejet. Jamais GAMEDOOR·41
ni un concurrent comme société. Consignes (14/12/2026) : du volume (« vise au moins 20 éléments »), petits faits
gardés, un élément par entreprise citée, pages références des prestataires comptées ; avant, Claude rendait 1 à 6
éléments pour ~230 résultats web.

Coût réel de chaque passage dans le journal (`rapport.ia` : `cout_usd`, `cout_eur`, `recherches`, jetons).

**Passe LinkedIn** (14/12/2026, « aucun retour de LinkedIn ») : dans la recherche ouverte, LinkedIn n'apparaît presque
jamais (Funbooker et les sites des prestataires prennent la place). Une seconde requête, limitée à linkedin.com
(`allowed_domains`), cherche les publications des salariés et des entreprises ; les résultats sont souvent des pages de
profil ou d'entreprise dont le texte reprend les publications récentes. Réglage `ia_linkedin_recherches` (10 ; 0 =
coupée), mêmes contrôles ensuite (la page LinkedIn est rarement lisible par le robot : gardé « à confirmer » avec le
lien). Coût compté dans `rapport.ia.cout_eur` (total), détail dans `rapport.ia.linkedin`. L'estimation prudente d'un
passage, qui garde le plafond, passe à 5,47 € (25 + 10 recherches) ; constaté le 14/12 (radar #5) : 2,23 € dont
1,13 € pour LinkedIn, 18 éléments rendus, 17 gardés. Jamais de lecture directe de LinkedIn (connexion, scraping) :
seulement ce que la recherche web publique renvoie.

**Date estimée** (14/12/2026) : les publications LinkedIn donnent rarement la date de l'évènement ; sans date, le radar
ne peut jamais ressortir la ligne « à la même période ». Quand la source ne la donne pas (ou seulement l'année), le
robot estime le MOIS : « fin d'année », Noël, réveillon → décembre ; sinon le mois de publication de la page (date
donnée par le modèle, ou `page_age` des résultats de la recherche web : « April 30, 2025 », « 3 weeks ago »). Précision
« mois », `donnees.date_estimee` = `fin_annee` ou `publication` (le CRM affiche « ≈ »). Une année donnée par la source
n'est jamais contredite. Les lignes déjà écrites sans date restent sans date (le CRM les montre dans « À démarcher ›
Repérés sans date précise »).

**Estimation à un passage par semaine** (tarifs publics : 4 $ le million de jetons d'entrée, 20 $ en sortie, 0,20 $ en
lecture de cache, 1,25 × l'entrée en écriture de cache, 10 $ les 1 000 recherches) :

| Poste, par passage (25 recherches) | Bas | Haut |
|---|---|---|
| Recherches web | 0,25 $ | 0,25 $ |
| Entrée : contexte relu à chaque tour de la boucle (60 à 120 000 jetons à la fin) | 0,70 $ (avec cache) | 4,00 $ (sans cache) |
| Sortie : réflexion + JSON (20 à 40 000 jetons) | 0,40 $ | 0,80 $ |
| **Total par passage** | **≈ 1,35 $** | **≈ 5,05 $** |
| **Par mois (4,3 passages)** | **≈ 5,50 €** | **≈ 21 €** |

Plafond retenu : **25 €/mois** (allumée le 14/12/2026 à la demande d'Allan). Le coût réel des premiers passages dira où
l'on se situe. Les réglages (marche/arrêt, plafond, nombre de recherches, consignes) se changent dans le CRM :
Assistant › Radar team building › ⚙️ Réglages du robot.

### Opportunités de la veille (`opportunites_web`, 14/12/2026)

Demande d'Allan : chercher TOUT ce qui se passe à Caen et dans l'agglomération et qui permet de proposer nos activités,
pour démarcher avant qu'on nous demande un devis, là où les autres ne regardent pas. Même module que le radar (boucle
`rechercherJson` de `lib/radar/ia.mjs`, mêmes contrôles sur la page), consignes et schéma propres
(`lib/sources/opportunites-web.mjs` : entreprise, catégorie, fait, ville, postes ÉCRITS sinon 0, date annoncée, URL,
extrait mot pour mot, date de publication, type de source, idée d'offre), effort `high` (en `medium` : 5-6 éléments seulement), **25 recherches** par passage, plus une passe
LinkedIn de **8 recherches** (`opportunites_web.linkedin_recherches`, 0 = coupée ; nominations, « nous recrutons »,
emménagements, anniversaires annoncés sur LinkedIn). Estimation prudente : 6,36 € par passage (4,80 € sans LinkedIn ;
3,66 € en une seule passe sans LinkedIn) ; le plafond du mois n'est jamais dépassé.

**Recherche découpée** (14/12/2026 : une seule recherche sur les 16 catégories rendait ~6 éléments, Claude survolant
chaque piste) : réglage `opportunites_web.passes` (1 à 4, défaut **3**). Les catégories sont rangées en 4 familles
(`FAMILLES` : vie des entreprises, réussites et changements, événements et lieux, public/CSE/associations/écoles) ; avec
3 passes : « entreprises + réussites » (7 catégories, 11 recherches), « événements » (4, 6) et « collectifs » (5, 8).
Les 25 recherches sont réparties au prorata des catégories allumées ; chaque passe ne demande que ses catégories, avec ses
pistes, vise 12 éléments (au plus sa part de `max_opportunites`) et garde les mêmes règles absolues. Une passe en panne ne
fait pas perdre les autres ; le journal donne une ligne par passe (nombres seulement). `passes = 1` = comportement d'avant.

Catégories (reprises de la routine « Prospection B2B » de Synergia, plus des pistes que les autres ne regardent pas) :
`recrutement`, `ouverture`, `demenagement`, `nomination`, `changement` (fusion, rachat), `celebration` (anniversaire,
trophée, levée de fonds), `qvct` (marque employeur, QVCT, RSE), `congres` (participants à occuper le soir), `ecole`
(intégration de promotion, BDE), `partenaire` (hôtel, lieu de séminaire, agence : partenariat), `concurrence` (un
concurrent qui ferme : relancer ses clients, pas d'appel), `seminaire`, `marche_public`, `cse`, `association`, `agenda`
(salon, club d'affaires, club des partenaires d'un club sportif). Pas d'accroche d'appel pour `marche_public` (réponse par
la plateforme), `agenda` (on y va) et `concurrence` ; l'opposition au démarchage ne les écarte pas.

Elle ne tourne que si : secret `ANTHROPIC_API_KEY`, source allumée, au moins une catégorie, **c'est son jour**
(`frequence`, ou bouton `opportunites = 1` / `--opportunites-maintenant`), et coût du mois
(`rapport.sources.opportunites_web.cout_eur` des passages de la veille, coût RÉEL) + l'estimation prudente d'un passage
(6,36 € par défaut) ≤ `plafond_mensuel_eur`.
Plafond **séparé** de celui du radar.

Le coût réel d'un passage (≈ 1 à 1,50 € constatés en une passe le 14/12/2026 ; découpé en 3 : voir le journal) est bien
en dessous de l'estimation prudente : le tableau ci-dessous est le pire cas, le plafond coupe avant.

| Fréquence | Passages par mois | Pire cas (6,36 € par passage) |
|---|---|---|
| chaque lundi (défaut) | 4 ou 5 | plafond 20 € (≈ 3 passages au pire cas ; 4-5 au coût constaté) |
| lundi et jeudi | 8 à 10 | monter le plafond à 30-40 € |
| chaque matin | 21 à 23 | monter le plafond à 70-85 € |

Les faits déjà signalés ce mois-ci (toutes sources, « entreprise — type ») sont donnés à Claude pour qu'il ne les renvoie
pas. L'idée d'offre est une suggestion de Claude, affichée comme telle dans « Comment l'aborder ». Réglages dans le CRM :
Assistant › Veille B2B › ⚙️ Réglages du robot.

## Journal (crm_veille_runs.rapport)

Forme (valeurs d'exemple) :

```json
{ "robot": "veille", "date": "2026-12-14", "dry_run": false,
  "sources": { "bodacc": { "statut": "ok", "lus": 227, "retenus": 13, "gardes": 13, "deja_connus": 0, "ecrits": 13, "ecartes": { "opposée à la prospection commerciale": 116 }, "secondes": 36 },
               "opportunites_web": { "statut": "pas aujourd'hui (prochain passage : lundi)" },
               "france_travail": { "statut": "désactivée (réglage)" } },
  "signaux": { "prepares": 18, "gardes": 17, "sous_le_score_min": 0, "au_dela_du_maximum": 0, "meme_fait_dans_un_autre_media": 1, "nouveaux": 17, "ecrits": 17 },
  "crm": { "prospects": 0, "clients": 0 }, "annuaire": { "appels": 150, "erreurs": 0 }, "avertissements": [] }
```

Le radar écrit `"robot": "radar"`, `lignes` au lieu de `signaux`, et `ia` (statut, coût). Une source en panne est notée
`"statut": "erreur"` sans arrêter les autres ; le passage est en `error` seulement si toutes les sources actives ont échoué.

## Fichiers

`veille.mjs`, `radar.mjs` (points d'entrée) · `lib/sources/` (BODACC, BOAMP, France Travail, recrutements par le web, presse) · `lib/radar/`
(sources du radar, recherche IA) · `lib/entreprise.mjs` (annuaire, effectifs, distance à Mondeville) ·
`lib/rapprochement.mjs` · `lib/score.mjs` · `lib/textes.mjs` (textes et accroches, sans IA) · `lib/pipeline.mjs` ·
`lib/store.mjs` (Supabase) · `lib/reglages.mjs` · `tests/` (fixtures enregistrées le 14/12/2026, dirigeants anonymisés).
