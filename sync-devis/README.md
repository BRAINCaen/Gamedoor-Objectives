# Synchro des devis → CRM (Hub GAMEDOOR·41, ex-4escape)

Le CRM récupère les devis B2B, ne traite que les **nouveautés** et re-vérifie les
**devis en cours**, recalcule les **scores**, sans jamais dupliquer l'historique ni
empiler les notes.

**Depuis le 02/11/2026, la source est le Hub** (le logiciel de réservation de
GAMEDOOR·41 qui remplace 4escape) : le robot lit les devis par le pont signé
`POST https://synergia-hub.netlify.app/api/pont/crm-devis` (dépôt
`BRAINCaen/GAMEDOOR-HUB`, `docs/pont-crm-devis.md`). Signature Ed25519 : la clé
privée est le secret GitHub `HUB_PONT_CRM_CLE_PRIVEE`, le Hub n'a que la clé
publique. `lib/hub.mjs` rend les devis sous la même forme que les CSV de 4escape,
donc diff, scores, notes et historique sont inchangés :

- statuts du Hub traduits dans le vocabulaire 4escape (`payee`→`completed`,
  `en_attente_paiement`→`on-hold`, `en_attente_confirmation`→`pending`…) : un devis
  de 4escape garde exactement son statut, la bascule ne crée aucun faux changement ;
- nouveau statut `expired` (validité passée sans réponse) : figé, « Relance » dans le CRM ;
- devis de 4escape « repris dans le Hub » (remplacés par un `HD-…`) et devis « sans
  suite » (facture directe mensuelle d'un partenaire) : écartés, pour ne rien compter deux fois ;
- un devis validé dans le Hub devient une commande `H-…` mais reste suivi sous sa
  référence de devis (`2026-D…` ou `HD-…`) ;
- une info que le Hub n'a pas (le téléphone des devis de 4escape…) n'efface jamais
  celle que Supabase connaît déjà ;
- le bloc de note auto devient `⟦Hub⟧…⟦/Hub⟧` (il remplace l'ancien `⟦4escape⟧`),
  l'historique est signé « Synchro Hub » / « Devis Hub ».

**Questionnaires entreprises (depuis le 23/11/2026)** : le Hub envoie le questionnaire Google le lendemain de la venue
d'une entreprise ; les réponses reviennent dans le Hub puis arrivent ici par le même pont (champ `questionnaires`, sans les
essais de l'équipe). `lib/questionnaires.mjs` : pour chaque entreprise retrouvée (même nom normalisé que ses devis), un bloc
de note `⟦Questionnaire⟧…⟦/Questionnaire⟧` = sa dernière réponse (satisfaction, recommandation, envie de revenir, ce qu'on a
le droit de publier et où), et une entrée d'historique « Questionnaire » par réponse, une seule fois (`[q_…]`). Réponse sans
fiche : signalée dans le rapport. Une erreur sur les questionnaires ne fait jamais échouer les devis.

**Mails du Hub (depuis le 14/12/2026, « ne jamais harceler »)** : le pont joint à chaque devis suivi ses `contacts` (mails/SMS partis
au client, sans adresse ni texte, et relances notées à la main dans la page Devis du Hub) et ses `mails_prevus` (rappel, « expire
bientôt », « a expiré » que le Hub enverra encore). `lib/contacts-hub.mjs` : une entrée d'historique « 📧 Hub » par contact passé sur la
fiche de l'entreprise (une seule fois, `[m_…]` / `[n_…]`, au nom du robot : aucune XP), et un résumé par devis dans `crm_reglages`
(clé `contacts_hub`) que l'assistant commercial lit pour ne jamais proposer une relance juste après un mail du Hub ou juste avant une
relance automatique. Journal : des nombres seulement. Une erreur ici ne fait jamais échouer les devis.

**Sens inverse : appels et mails du CRM → Hub (depuis le 14/12/2026)** : `lib/contacts-crm.mjs` calcule, pour chaque devis ouvert ou
expiré d'une entreprise appelée ou écrite depuis le CRM ces 30 derniers jours (journal `activities`, types `appel` / `email`, hors
robots ; entreprise retrouvée par son nom normalisé), la date du dernier contact, et l'envoie au Hub (`envoyerContactsCrm`,
`POST /api/pont/crm-contacts`, même clé que le pont des devis) avec le délai réglé dans le CRM (`crm_reglages.relances.delai_jours`,
7 par défaut, 0 = règle coupée). Le Hub n'envoie ni rappel, ni « expire bientôt », ni « a expiré » sur ces devis avant la fin du
délai. Envoyé à la fin de chaque synchro, et tout seul quand un appel ou un mail est noté dans le CRM (`repository_dispatch`
`contacts-crm` → `node sync.mjs --contacts-seulement` : ni lecture des devis du Hub, ni écriture dans le CRM). Une erreur ici ne
fait jamais échouer les devis (le Hub garde la liste précédente).

**Salles jouées (depuis le 23/11/2026)** : `lib/activites.mjs` reconnaît les salles dans les produits des devis HONORÉS (Psychiatric,
Garde à vue = ex-In Prison, Back to the 80's, Backrooms, Buzz Your Brain = le quiz, Escape Box…) et les AJOUTE à `clients.salles_jouees`
quand elles manquent (rien d'effacé ni de renommé : « IN PRISON » saisi à la main vaut Garde à vue). C'est ce que lisent les filtres
Quiz / Escape game / salle précise de l'onglet Clients du CRM. Le bloc ⟦Questionnaire⟧ va aussi dans les notes de la fiche client, et une
satisfaction vide y prend la note globale /5 (jamais écrasée). Le dry-run affiche les salles par entreprise et ce qui serait complété.

**Retours et avis sur la fiche client (depuis le 30/11/2026)** : avec les colonnes de `sql/4_retours_avis.sql`, la dernière réponse
va dans `clients.questionnaire` (jsonb, case « Retours du questionnaire » du CRM) et ses mots dans `clients.avis` (case « Avis du
client »), écrits seulement si la case est vide ou contient encore le texte proposé par la synchro : ce que l'équipe y tape n'est
jamais écrasé, et une case vidée exprès reste vide jusqu'à la réponse suivante. `clients.retours` est la case de l'équipe, jamais
touchée. Le bloc ⟦Questionnaire⟧ quitte alors les notes du CLIENT (il reste dans celles du prospect). Sans ces colonnes, la synchro
garde le bloc de notes et le rapport le signale.

Tests hors ligne : `node tests/test-hub.mjs` (lancés aussi par le workflow avant chaque synchro).

## Comment ça marche

```
Bouton « Synchroniser » (CRM)
   → /api/sync (fonction Netlify, détient le token GitHub)
      → repository_dispatch → GitHub Actions (dépôt Gamedoor-Objectives)
         → sync.mjs : requête signée au pont du Hub (lib/hub.mjs)
            → diff + upsert Supabase + scores
              (ancienne source : Playwright, login 4escape, export des 2 CSV)
               → écrit un rapport dans la table sync_runs
   ← le CRM lit sync_runs et affiche l'avancement, puis recharge
```

- **Idempotent** : une 2ᵉ synchro sans changement n'écrit aucun historique.
- **Préserve le manuel** : notes libres, satisfaction, salles, services intacts ;
  le bloc de note auto (entre `⟦Hub⟧…⟦/Hub⟧`) est remplacé, pas empilé.
- **Deux scores /10** : `prospects.score` = POTENTIEL, `clients.score_valeur` = VALEUR.

## Fichiers

| | |
|---|---|
| `sql/1_table_devis.sql` | table miroir des devis (mémoire de la synchro) |
| `sql/2_scores.sql` | colonnes de score |
| `sql/3_sync_runs.sql` | journal des synchros (suivi côté CRM) |
| `lib/csv.mjs` | parsing CSV + utilitaires |
| `lib/transform.mjs` | 2 CSV → devis normalisés + agrégats par entreprise |
| `lib/score.mjs` | calcul des scores VALEUR / POTENTIEL |
| `lib/store.mjs` | écriture Supabase (préserve le manuel, idempotent) |
| `lib/hub.mjs` | source Hub : requête signée au pont + traduction des devis |
| `tests/test-hub.mjs` | tests hors ligne (statuts, notes, signature) |
| `lib/fetch4escape.mjs` | ancienne source : login + export CSV via Playwright |
| `sync.mjs` | orchestrateur (voir modes ci-dessous) |
| `scrape-devis.mjs` | sonde de diagnostic (affiche les colonnes, n'écrit rien) |
| `../.github/workflows/sync-crm-devis.yml` | workflow GitHub Actions (en place) |

## Mise en route (une fois)

1. **Supabase** : coller `sql/1`, `sql/2`, `sql/3` dans SQL Editor → Run.
2. **`.env` local** (voir `.env.example`) : `FE_USER`, `FE_PASS`, `SUPABASE_URL`,
   `SUPABASE_SERVICE_KEY` (clé *service_role* : Supabase → Project Settings → API).
3. `npm install && npx playwright install chromium`
4. **Test progressif** (recommandé) :
   ```
   node sync.mjs --from-files resume.csv detail.csv --dry-run   # analyse seule
   node sync.mjs --from-files resume.csv detail.csv             # écrit depuis des CSV
   node sync.mjs --dry-run                                      # login+export, sans écrire
   node sync.mjs                                                # synchro réelle complète
   ```
5. **Déploiement automatique** : pousser `sync-devis/` + le workflow dans
   `BRAINCaen/Gamedoor-Objectives`, ajouter les secrets GitHub `SUPABASE_URL` /
   `SUPABASE_SERVICE_KEY` (les `FE_*` y sont déjà).
6. **Bouton du CRM** : créer un PAT GitHub (fine-grained, dépôt Gamedoor-Objectives,
   *Contents: Read and write*) et l'ajouter sur Netlify en variable
   `GITHUB_DISPATCH_TOKEN`, puis redéployer le CRM. (Fait le 23/11/2026 : le bouton
   déclenche la synchro, ≈ 50 s de bout en bout ; les fiches s'écrivent 8 à la fois.)

## Modes de `sync.mjs`

- `--dry-run` : lit la source, compare à Supabase (avec un contrôle de continuité
  champ par champ), affiche le rapport, **n'écrit rien**.
- `--from-hub-file reponse.json` : rejoue une réponse du pont enregistrée.
- `--source=4escape` (ou `SYNC_DEVIS_SOURCE=4escape`, input `source` du workflow) :
  ancienne source ; avec elle, `--from-files <resume.csv> [detail.csv]` lit des CSV
  locaux (sinon login + export en direct).
