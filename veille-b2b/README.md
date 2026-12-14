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
ne rien écrire (le radar ne lance pas non plus la recherche IA).

En local (Node 22, `npm install` dans ce dossier) :

```
npm test                               # tests hors ligne (fixtures réelles)
node veille.mjs --dry-run --detail     # essai complet, chaque signal affiché en entier
node veille.mjs --dry-run --sources=bodacc,presse
node radar.mjs --dry-run --detail
node radar.mjs --dry-run --avec-ia     # essai AVEC la recherche IA (payante, mêmes conditions ; non comptée dans le plafond)
```

Sans les secrets Supabase, rien n'est jamais écrit. Les journaux Actions d'un dépôt public sont lisibles par tous :
en CI, les robots n'affichent que des **nombres** ; `--detail` (noms, textes, extraits) est pour le poste local.

## Secrets (Settings → Secrets and variables → Actions)

| Secret | Pour | Sans lui |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | lire réglages, prospects, clients, devis ; écrire signaux et journal | essai : réglages par défaut, rien n'est écrit |
| `FT_CLIENT_ID`, `FT_CLIENT_SECRET` | France Travail (francetravail.io, API « Offres d'emploi v2 ») | source « non configuré » |
| `ANTHROPIC_API_KEY` | recherche web par Claude (radar) | recherche IA « non configurée » |

## Sources (points d'accès vérifiés le 14/12/2026)

| Source | Robot | Ce qui est lu | Ce qui en sort |
|---|---|---|---|
| BODACC (`bodacc-datadila.opendatasoft.com`, jeu `annonces-commerciales`) | veille | 7 derniers jours, Calvados : créations, immatriculations, ventes de fonds, modifications | création, reprise, arrivée ou transfert de siège (déménagement), changement de dirigeants (à partir de 10 salariés) |
| Annuaire des entreprises (`recherche-entreprises.api.gouv.fr`) | veille | fiche par SIREN, ou par nom EXACT (un seul résultat) | enrichit seulement : effectif INSEE, NAF, siège, dirigeants ; écarte fermées et oppositions |
| BOAMP (`boamp-datadila.opendatasoft.com`) | veille | avis de marché ouverts (14 jours, Normandie) dont l'objet parle de séminaire, arbre de Noël, sortie du personnel… | marché public, à traiter par la plateforme de l'acheteur avant la date limite |
| BOAMP, résultats (`nature = ATTRIBUTION`) | radar | 24 mois, Normandie | l'acheteur = la société, le titulaire = le lieu |
| France Travail | veille | offres créées sur 14 jours (une requête par jour) | un employeur avec au moins 5 offres = « recrute » (intérim et anonymes écartés) |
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
- **France Travail** : jamais essayé avec de vrais secrets ; la fixture des tests est SIMULÉE (noms fictifs).

## Le signal (crm_signaux)

`cle` stable (`bodacc:<id>`, `boamp:<idweb>`, `france_travail:<NOM>:<AAAA-MM>`, `presse:<empreinte>`), `titre`, `resume`,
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
  "sources": { "bodacc": true, "boamp": true, "france_travail": true, "presse": true },
  "score_min": 20,
  "max_signaux": 60,
  "exclure_opposition_prospection": true,
  "presentation": "Chez GAMEDOOR·41, à Mondeville, nous accueillons les équipes des entreprises du Calvados pour des escape games, des quiz et des team buildings.",
  "accroches": { "creation": "…", "reprise": "…", "demenagement": "…", "nomination": "…", "recrutement": "…", "marche_public": "…", "presse": "…" },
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
  "presse": { "jours": 14, "max_articles": 10, "requetes": ["Caen entreprise inauguration", "…"], "mots_exclus": ["…"], "lieux": ["Calvados", "Caen", "…"] }
}
```

- `departements` : BODACC et France Travail ; `boamp.departements` : BOAMP.
- `effectif_min` / `effectif_min_nomination` : tranche INSEE minimale (`01` = 1 ou 2 salariés, `11` = 10 à 19, `21` = 50 à 99…)
  pour un déménagement / un changement de dirigeants.
- `accroches` : remplace le modèle d'un type. Variables : `{societe}`, `{ville}`, `{a_ville}` (« à Caen »), `{date}`,
  `{presentation}` ; `{verbe}` (déménagement) ; `{offres}`, `{depuis}` (recrutement) ; `{objet}`, `{limite}` (marché public) ;
  `{media}`, `{titre}`, `{angle}` (presse). Une phrase dont une variable est inconnue disparaît.
- `plafond_ia_jour`, `radar_avance_jours`, `synchro_hub_heures` : lus par le CRM seulement (même clé `veille`), ignorés par le robot.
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
l'entreprise doivent y figurer. Page illisible (LinkedIn demande souvent une connexion) : gardé avec
`donnees.extrait_verifie = false`. Jamais GAMEDOOR·41 ni un concurrent comme société.

Coût réel de chaque passage dans le journal (`rapport.ia` : `cout_usd`, `cout_eur`, `recherches`, jetons).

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

## Journal (crm_veille_runs.rapport)

Forme (valeurs d'exemple) :

```json
{ "robot": "veille", "date": "2026-12-14", "dry_run": false,
  "sources": { "bodacc": { "statut": "ok", "lus": 227, "retenus": 13, "gardes": 13, "deja_connus": 0, "ecrits": 13, "ecartes": { "opposée à la prospection commerciale": 116 }, "secondes": 36 },
               "france_travail": { "statut": "non configuré" } },
  "signaux": { "prepares": 18, "gardes": 17, "sous_le_score_min": 0, "au_dela_du_maximum": 0, "meme_fait_dans_un_autre_media": 1, "nouveaux": 17, "ecrits": 17 },
  "crm": { "prospects": 0, "clients": 0 }, "annuaire": { "appels": 150, "erreurs": 0 }, "avertissements": [] }
```

Le radar écrit `"robot": "radar"`, `lignes` au lieu de `signaux`, et `ia` (statut, coût). Une source en panne est notée
`"statut": "erreur"` sans arrêter les autres ; le passage est en `error` seulement si toutes les sources actives ont échoué.

## Fichiers

`veille.mjs`, `radar.mjs` (points d'entrée) · `lib/sources/` (BODACC, BOAMP, France Travail, presse) · `lib/radar/`
(sources du radar, recherche IA) · `lib/entreprise.mjs` (annuaire, effectifs, distance à Mondeville) ·
`lib/rapprochement.mjs` · `lib/score.mjs` · `lib/textes.mjs` (textes et accroches, sans IA) · `lib/pipeline.mjs` ·
`lib/store.mjs` (Supabase) · `lib/reglages.mjs` · `tests/` (fixtures enregistrées le 14/12/2026, dirigeants anonymisés).
