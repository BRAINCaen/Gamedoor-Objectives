// Opportunités par la recherche web de Claude (source opportunites_web de la veille) : tests HORS LIGNE, client Claude
// et pages SIMULÉS (aucun appel réseau, rien de facturé). Les entreprises des exemples sont fictives.
//   node tests/test-opportunites.mjs
import { DEFAUTS_VEILLE, NOMS_INTERIM, CONCURRENTS, fusionnerReglages } from '../lib/reglages.mjs';
import { CATEGORIES, consignesOpportunites, decisionOpportunites, estimationOpportunitesEur, verifierOpportunites, supportWeb,
  SCHEMA_OPPORTUNITES, FREQUENCES, jourSemaine, categoriesActives, saison, FAMILLES, passesOpportunites, volumePasse, fusionnerPasses, zonesVacantes } from '../lib/sources/opportunites-web.mjs';
import { afficherRapport } from '../lib/affichage.mjs';
import { parametres, rechercherJson, diagnostiquer } from '../lib/radar/ia.mjs';
import { ligneDiagnostic } from '../lib/affichage.mjs';
import { completerFait, preparerSignal, selectionner } from '../lib/pipeline.mjs';
import { construireIndex } from '../lib/rapprochement.mjs';
import { creerStore } from '../lib/store.mjs';
import { normSociete } from '../lib/util.mjs';

let ok = 0, ko = 0;
const verif = (c, t) => { if (c) { ok++; console.log('✓', t); } else { ko++; console.log('✗', t); } };
const AUJ = '2026-12-14';                      // un lundi
const R = fusionnerReglages(DEFAUTS_VEILLE, null).reglages;
const OW = R.opportunites_web;
const TOUTES = Object.keys(CATEGORIES);

// ------------------------------------------------------------------ réglages et budget
{
  verif(R.sources.opportunites_web === true && R.sources.france_travail === false && !('recrutements_web' in R.sources), 'réglages : opportunités par le web allumées, API France Travail éteinte (pas de compte)');
  verif(OW.frequence === 'lundi' && OW.plafond_mensuel_eur === 20 && OW.max_recherches === 25 && OW.passes === 3 && OW.min_postes === 5 && OW.jours === 30 && OW.idees === true,
    'réglages : chaque lundi, 20 €/mois, 25 recherches en 3 passes, 5 postes, 30 jours, idées d\'offre');
  verif(TOUTES.length === 16 && TOUTES.every((c) => OW.categories[c] === true) && categoriesActives(OW).length === 16, `réglages : les ${TOUTES.length} catégories allumées`);
  verif(['qvct', 'congres', 'ecole', 'partenaire', 'concurrence'].every((c) => TOUTES.includes(c)), 'catégories : pistes que les autres ne regardent pas (QVCT, congrès, écoles, partenaires, concurrent qui ferme)');
  verif(OW.zone[0] === 'Caen' && OW.zone[1] === 'Mondeville' && OW.zone.includes('Hérouville-Saint-Clair') && OW.zone.length >= 30, 'réglages : zone = Caen la Mer, Caen et Mondeville d\'abord');
  verif(OW.noms_exclus.join() === NOMS_INTERIM.join(), 'réglages : mêmes agences d\'intérim écartées que France Travail');
  const unePasse = estimationOpportunitesEur({ ...OW, passes: 1, linkedin_recherches: 0 });
  verif(unePasse === 3.66, `budget : en une seule passe sans LinkedIn, un passage estimé à 3,66 € au plus, comme avant le découpage (${unePasse})`);
  const sansLi = estimationOpportunitesEur({ ...OW, linkedin_recherches: 0 });
  verif(sansLi === 4.8, `budget : 3 passes sans LinkedIn = 4,80 € au plus (même total de recherches, une part fixe de plus par passe) (${sansLi})`);
  const est = estimationOpportunitesEur(OW);
  verif(OW.linkedin_recherches === 8 && est === 6.36, `budget : 3 passes + LinkedIn (8 recherches), un passage estimé à 6,36 € au plus (${est})`);
  verif(3 * est <= OW.plafond_mensuel_eur && estimationOpportunitesEur({ ...OW, passes: 4 }) === 6.93, 'budget : 3 passages au plus cher estimé tiennent sous 20 € ; 4 passes = 6,93 €');
  const f = fusionnerReglages(DEFAUTS_VEILLE, { opportunites_web: { frequence: 'lundi_jeudi', categories: { cse: false }, zone: ['Caen', 'Ifs'] } });
  const fo = f.reglages.opportunites_web;
  verif(fo.frequence === 'lundi_jeudi' && fo.max_recherches === 25 && fo.categories.cse === false && fo.categories.agenda === true && fo.zone.join() === 'Caen,Ifs' && !f.avertissements.length,
    'réglages : le CRM peut ne changer qu\'un champ, couper une catégorie, changer la zone');
  verif(jourSemaine('2026-12-14') === 1 && jourSemaine('2026-12-17') === 4 && FREQUENCES.chaque_matin.length === 5, 'calendrier : 14/12/2026 = lundi, 17/12 = jeudi');
  verif(/novembre-janvier/.test(saison(AUJ)) && /septembre-octobre/.test(saison('2026-09-10')) && /février-mai/.test(saison('2027-03-01')), 'saison commerciale du calendrier Prospection B2B');
}

// ------------------------------------------------------------------ décision de lancer (payant)
{
  const base = { cle: true, aujourdhui: AUJ, base: true, dejaDepense: 0 };
  verif(/ANTHROPIC_API_KEY/.test(decisionOpportunites(OW, { ...base, cle: false }).statut), 'décision : sans clé, « non configurée »');
  verif(!decisionOpportunites({ ...OW, plafond_mensuel_eur: 0 }, base).lancer, 'décision : plafond à 0 € = coupée');
  const aucune = Object.fromEntries(TOUTES.map((c) => [c, false]));
  verif(/aucune catégorie/.test(decisionOpportunites({ ...OW, categories: aucune }, base).statut), 'décision : aucune catégorie allumée = coupée');
  const mardi = decisionOpportunites(OW, { ...base, aujourdhui: '2026-12-15' });
  verif(!mardi.lancer && /pas aujourd'hui \(prochain passage : lundi\)/.test(mardi.statut), `décision : pas le mardi quand c'est « chaque lundi » (${mardi.statut})`);
  verif(decisionOpportunites(OW, { ...base, aujourdhui: '2026-12-15', forcer: true }).lancer, 'décision : lancement forcé (bouton GitHub) un autre jour');
  verif(decisionOpportunites({ ...OW, frequence: 'lundi_jeudi' }, { ...base, aujourdhui: '2026-12-17' }).lancer, 'décision : lundi et jeudi -> le jeudi aussi');
  verif(!decisionOpportunites(OW, { ...base, essai: true }).lancer && decisionOpportunites(OW, { ...base, essai: true, avecIa: true }).lancer, 'décision : un essai ne paie rien sauf --avec-ia');
  verif(!decisionOpportunites(OW, { ...base, base: false, dejaDepense: null }).lancer, 'décision : sans la base, pas de lancement (coût du mois invérifiable)');
  const OW0 = { ...OW, linkedin_recherches: 0 };
  verif(decisionOpportunites(OW0, { ...base, dejaDepense: 15.2 }).lancer, 'décision : 15,20 € déjà dépensés + 4,80 € = 20 € -> lancée');
  verif(decisionOpportunites(OW, { ...base, dejaDepense: 13.64 }).lancer && !decisionOpportunites(OW, { ...base, dejaDepense: 13.65 }).lancer,
    'décision : avec LinkedIn, 13,64 € + 6,36 € = 20 € -> lancée ; un centime de plus -> non (le plafond n\'est jamais dépassé)');
  const plein = decisionOpportunites(OW0, { ...base, dejaDepense: 15.21 });
  verif(!plein.lancer && /plafond mensuel \(20 €\)/.test(plein.statut), 'décision : plafond atteint -> non lancée');
}

// ------------------------------------------------------------------ consignes et requête
{
  const owCse = { ...OW, categories: { ...OW.categories, cse: false }, consignes: 'Viser la logistique.' };
  const { systeme, demande } = consignesOpportunites({ aujourdhui: AUJ, ow: owCse, exclus: OW.noms_exclus, dejaSignales: ['Entreprise Déjà Vue — recrutement'] });
  verif(/mot pour mot/.test(systeme) && /GAMEDOOR·41/.test(systeme) && /sauf dans la catégorie « concurrence »/.test(systeme) && /AVANT qu'on nous demande un devis/.test(systeme),
    'consignes : extrait mot pour mot, nous ignorés, concurrents seulement en « concurrence », démarcher avant le devis');
  verif(/« idee » est une suggestion d'offre, pas un fait/.test(systeme) && /ne promet ni prix ni remise/.test(systeme), 'consignes : l\'idée d\'offre est une suggestion, sans fait nouveau ni prix');
  verif(TOUTES.filter((c) => c !== 'cse').every((c) => demande.includes(`- ${c} : `)) && !demande.includes('- cse : '), 'consignes : catégories allumées seulement');
  verif(demande.includes('depuis le 2026-11-14') && demande.includes('au moins 5 postes') && demande.includes('Zone, dans cet ordre : Caen, Mondeville'), 'consignes : période de 30 jours, 5 postes, zone');
  verif(['Journal des entreprises', 'LinkedIn', 'Indeed', 'Caen la Mer', 'marches-publics.gouv.fr', 'CCI Caen Normandie', 'Stade Malherbe'].every((x) => demande.includes(x)), 'consignes : presse, LinkedIn, offres, collectivités, marchés, CCI, clubs de partenaires');
  verif(demande.includes('ADECCO') && demande.includes('Entreprise Déjà Vue — recrutement') && demande.includes('Viser la logistique.') && /novembre-janvier/.test(demande), 'consignes : exclusions, déjà signalés, consignes de l\'équipe, saison');
  verif(/VOLUME/.test(systeme) && /un élément par entreprise ou organisation citée/.test(systeme) && !/Si tu ne trouves rien de fiable/.test(systeme)
    && demande.includes(`Vise au moins 20 éléments, au plus ${OW.max_opportunites}`) && /TOUTES tes recherches/.test(demande)
    && consignesOpportunites({ aujourdhui: AUJ, ow: { ...OW, max_opportunites: 8 } }).demande.includes('Vise au moins 8 éléments, au plus 8'), 'consignes : volume demandé (petits faits, plusieurs par page, toutes les recherches, objectif réglable)');
  const cli = consignesOpportunites({ aujourdhui: AUJ, ow: OW, exclus: OW.noms_exclus, dejaSignales: ['Entreprise Déjà Vue — recrutement'], linkedin: true });
  verif(/limitée à linkedin\.com/.test(cli.systeme) && /client NOMMÉ/.test(cli.systeme) && cli.demande.includes('UNIQUEMENT LinkedIn') && cli.demande.includes('« nous recrutons » Caen')
    && !cli.demande.includes('Journal des entreprises') && cli.demande.includes('Vise au moins 10 éléments') && cli.demande.includes('Entreprise Déjà Vue — recrutement'),
    'consignes LinkedIn : règles propres (url du résultat, employeur, client nommé), recherches LinkedIn seulement, déjà signalés gardés');
  verif(!/limitée à linkedin\.com/.test(systeme), 'consignes : la passe générale n\'est pas limitée à LinkedIn');
  verif(/idée d'offre sur mesure/.test(demande) && consignesOpportunites({ aujourdhui: AUJ, ow: { ...OW, idees: false } }).demande.includes('Laisse « idee » vide.'), 'consignes : idées d\'offre, coupables par un admin');
  const p = parametres({ systeme, demande, maxRecherches: OW.max_recherches, effort: OW.effort, schema: SCHEMA_OPPORTUNITES });
  verif(p.output_config.format.schema === SCHEMA_OPPORTUNITES && p.output_config.effort === 'high' && p.tools[0].type === 'web_search_20260318' && p.tools[0].max_uses === 25 && p.model === 'claude-opus-5-5',
    'requête : schéma des opportunités, effort élevé (5-6 éléments seulement en moyen), 25 recherches web, Claude Opus 5.5');
  const it = SCHEMA_OPPORTUNITES.properties.opportunites.items;
  verif(it.required.length === Object.keys(it.properties).length && it.properties.categorie.enum.length === 16 && it.additionalProperties === false, 'schéma : tous les champs requis, 16 catégories');
}

// ------------------------------------------------------------------ recherche découpée en passes ciblées
{
  const toutes = FAMILLES.flatMap((f) => f.categories);
  verif(toutes.length === TOUTES.length && new Set(toutes).size === TOUTES.length && TOUTES.every((c) => toutes.includes(c)), 'familles : chaque catégorie dans UNE famille, aucune oubliée');
  const somme = (ps) => ps.reduce((s, p) => s + p.recherches, 0);
  const p3 = passesOpportunites(OW);
  verif(p3.length === 3 && p3.map((p) => p.familles).join() === 'entreprises+reussites,evenements,collectifs' && somme(p3) === 25 && p3.every((p) => p.recherches >= 1),
    `passes : 3 par défaut, 25 recherches réparties (${p3.map((p) => `${p.familles} ${p.categories.length}c/${p.recherches}r`).join(' | ')})`);
  verif(p3.map((p) => p.recherches).join() === '11,6,8' && p3.flatMap((p) => p.categories).length === 16, 'passes : au prorata des catégories (7 -> 11, 4 -> 6, 5 -> 8), les 16 catégories couvertes une fois');
  verif(p3.every((p) => p.libelle && p.pistes), 'passes : chaque passe a son libellé et ses pistes');
  const p1 = passesOpportunites({ ...OW, passes: 1 });
  verif(p1.length === 1 && p1[0].categories.length === 16 && p1[0].recherches === 25 && p1[0].libelle === null, 'passes : 1 = une seule recherche sur tout, comme avant');
  const p4 = passesOpportunites({ ...OW, passes: 4 });
  verif(p4.length === 4 && somme(p4) === 25, `passes : 4 familles séparées, 25 recherches (${p4.map((p) => p.recherches).join(',')})`);
  verif(passesOpportunites({ ...OW, passes: 0 }).length === 1 && passesOpportunites({ ...OW, passes: 'x' }).length === 1 && passesOpportunites({ ...OW, passes: 9 }).length === 4,
    'passes : valeur absurde ramenée entre 1 et 4');
  const sansEvt = passesOpportunites({ ...OW, categories: { ...OW.categories, congres: false, seminaire: false, agenda: false, partenaire: false } });
  verif(sansEvt.length === 2 && somme(sansEvt) === 25 && !sansEvt.some((p) => p.familles === 'evenements'), 'passes : une famille entièrement coupée disparaît, ses recherches vont aux autres');
  const deux = passesOpportunites({ ...OW, max_recherches: 2 });
  verif(deux.length === 2 && somme(deux) === 2 && deux.flatMap((p) => p.categories).length === 16, 'passes : jamais plus de passes que de recherches (regroupées, rien d\'oublié)');
  verif(passesOpportunites({ ...OW, max_recherches: 1 }).length === 1, 'passes : 1 recherche = 1 passe');
  verif(JSON.stringify(volumePasse(OW, 1)) === '{"max":40,"vise":20}' && JSON.stringify(volumePasse(OW, 3)) === '{"max":14,"vise":12}'
    && JSON.stringify(volumePasse(OW, 4)) === '{"max":10,"vise":10}' && JSON.stringify(volumePasse({ ...OW, max_opportunites: 8 }, 3)) === '{"max":5,"vise":5}',
    'volume : 20 visés en une passe, 12 par passe découpée, au plus la part de max_opportunites');
  const ref = consignesOpportunites({ aujourdhui: AUJ, ow: OW, exclus: OW.noms_exclus });
  const c = consignesOpportunites({ aujourdhui: AUJ, ow: OW, exclus: OW.noms_exclus, passe: p3[1], volume: volumePasse(OW, 3) });
  verif(['congres', 'seminaire', 'agenda', 'partenaire'].every((k) => c.demande.includes(`- ${k} : `)) && !c.demande.includes('- recrutement : ') && !c.demande.includes('- cse : '),
    'consignes d\'une passe : ses catégories seulement');
  verif(c.demande.includes('couvre SEULEMENT ces 4 catégories (les événements et les lieux)') && c.demande.includes('Centre des congrès de Caen') && c.demande.includes('Vise au moins 12 éléments, au plus 14'),
    'consignes d\'une passe : annoncée comme partielle, avec ses pistes et son volume');
  verif(c.systeme === ref.systeme && !ref.demande.includes('SEULEMENT'), 'consignes d\'une passe : mêmes règles absolues que la recherche unique ; sans découpage, rien ne change');
  const coupee = consignesOpportunites({ aujourdhui: AUJ, ow: { ...OW, categories: { ...OW.categories, agenda: false } }, passe: p3[1], volume: volumePasse(OW, 3) });
  verif(!coupee.demande.includes('- agenda : ') && coupee.demande.includes('ces 3 catégories'), 'consignes d\'une passe : une catégorie coupée n\'est pas demandée');
  const dg = (n) => ({ resultats_web: n, recherches_vides: 1, erreurs_recherche: { too_many_requests: 1 }, blocs_outil: n, requetes_web: [`q${n}`], texte_car: 10 });
  const f = fusionnerPasses([
    { elements: [{ a: 1 }], cout: { usd: 1, recherches: 5, entree: 100, sortie: 10 }, modele: 'claude-opus-5-5', requetes: 1, stop_reason: 'end_turn', diagnostic: dg(3), ages: { u1: '2026-12-01' } },
    { elements: [{ b: 1 }, { c: 1 }], cout: { usd: 0.5, recherches: 3, entree: 50, sortie: 5 }, modele: 'claude-opus-5-5', requetes: 2, stop_reason: 'pause_turn', diagnostic: dg(4), ages: { u2: '2026-12-02' } },
    { erreur: 'panne', elements: [], cout: { usd: 0, recherches: 0, entree: 0, sortie: 0 }, requetes: 0 },
  ]);
  verif(f.elements.length === 3 && f.cout.usd === 1.5 && f.cout.recherches === 8 && f.requetes === 3 && f.stop_reason === 'end_turn / pause_turn' && !f.erreur
    && f.diagnostic.resultats_web === 7 && f.diagnostic.erreurs_recherche.too_many_requests === 2 && f.diagnostic.requetes_web.length === 2 && f.diagnostic.texte_car === 20 && Object.keys(f.ages).length === 2,
    'fusion des passes : éléments, coûts, requêtes, diagnostics additionnés ; une passe en panne ne met pas la source en erreur');
  verif(fusionnerPasses([{ erreur: 'a', elements: [], cout: {} }, { erreur: 'b', elements: [], cout: {} }]).erreur === 'a', 'fusion des passes : toutes en panne -> erreur');
  const lignes = [];
  afficherRapport({ robot: 'veille', date: AUJ, sources: { opportunites_web: { statut: 'ok', retenus: 3, cout_eur: 2, cout_usd: 2.1, recherches: 20,
    passes: [{ familles: 'evenements', categories: 4, recherches_max: 6, recherches: 6, requetes: 1, stop_reason: 'end_turn', cout_eur: 0.5, elements: 7 }] } } }, (x) => lignes.push(x));
  verif(lignes.some((l) => /passe evenements \(4 catégories\) : ok · 7 rendus · coût 0.5 € \(6\/6 recherches, fin end_turn\)/.test(l)), 'journal : une ligne par passe, en nombres');
}

// ------------------------------------------------------------------ boucle avec un client SIMULÉ
{
  const appels = [];
  const json = { opportunites: [{ societe: 'Logistique Fictive', categorie: 'recrutement', fait: 'recrute 12 préparateurs à Caen', ville: 'Caen', postes: 12, date_evenement: '', url: 'https://fr.indeed.com/x', extrait: 'Logistique Fictive recrute 12 préparateurs de commandes à Caen', date_publication: '2026-12-10', type_source: 'offre_emploi', idee: '' }] };
  const message = { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] }, { type: 'text', text: JSON.stringify(json) }],
    usage: { input_tokens: 20000, output_tokens: 3000, cache_read_input_tokens: 40000, server_tool_use: { web_search_requests: 4 } } };
  const client = { beta: { messages: { stream: (params) => { appels.push(params); return { finalMessage: async () => message }; } } } };
  const res = await rechercherJson({ client, systeme: 's', demande: 'd', schema: SCHEMA_OPPORTUNITES, cleListe: 'opportunites', maxRecherches: 25, effort: 'medium' });
  verif(res.elements.length === 1 && res.elements[0].postes === 12 && appels.length === 1, 'boucle : liste « opportunites » lue dans la réponse');
  const attendu = (20000 * 4 + 3000 * 20 + 40000 * 0.2) / 1e6 + 4 * 0.01;
  verif(Math.abs(res.cout.usd - attendu) < 1e-9 && res.cout.recherches === 4, `boucle : coût réel calculé depuis usage (${res.cout.usd.toFixed(4)} $)`);
  verif(res.diagnostic && res.diagnostic.recherches_vides === 1 && res.diagnostic.resultats_web === 0 && res.diagnostic.blocs_outil === 1 && res.diagnostic.texte_car > 50,
    `diagnostic : recherches vides, appels d'outil, longueur de la réponse (${JSON.stringify(res.diagnostic)})`);
  const diagMsg = { content: [
    { type: 'server_tool_use', id: 'a', name: 'web_search', input: { query: 'Entreprise Secrète Caen recrute' } },
    { type: 'web_search_tool_result', tool_use_id: 'a', content: [{ type: 'web_search_result', url: 'https://x.fr', title: 't' }, { type: 'web_search_result', url: 'https://y.fr', title: 'u' }] },
    { type: 'server_tool_use', id: 'b', name: 'web_search', input: { query: 'autre' } },
    { type: 'web_search_tool_result', tool_use_id: 'b', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
  ] };
  const dg = diagnostiquer(diagMsg);
  verif(dg.resultats_web === 2 && dg.erreurs_recherche.max_uses_exceeded === 1 && dg.requetes_web.length === 2, 'diagnostic : résultats reçus et erreurs des recherches comptés');
  const ligne = ligneDiagnostic({ stop_reason: 'end_turn', requetes: 1, diagnostic: { ...dg, texte_car: 120 }, jetons_entree: 1000, jetons_sortie: 50 });
  verif(/2 résultats web/.test(ligne) && /max_uses_exceeded 1/.test(ligne) && !/Secrète/.test(ligne), `diagnostic : journal public en nombres, sans les recherches tapées (${ligne})`);
  const mauvais = { ...message, content: [{ type: 'text', text: '{"recrutements":[]}' }] };
  const r2 = await rechercherJson({ client: { beta: { messages: { stream: () => ({ finalMessage: async () => mauvais }) } } }, systeme: 's', demande: 'd', schema: SCHEMA_OPPORTUNITES, cleListe: 'opportunites', maxRecherches: 25, effort: 'medium' });
  verif(r2.erreur && /illisible/.test(r2.erreur) && !r2.elements.length, 'boucle : réponse sans « opportunites » = erreur, rien d\'inventé');
}

// ------------------------------------------------------------------ vérification sur la page
const PAGES = {
  'https://www.ouest-france.fr/a': '<html><body>' + 'x'.repeat(300) + '<p>Bâtiments Fictifs ouvre un nouvel atelier à Mondeville et réunira ses 80 salariés en janvier.</p></body></html>',
  'https://www.exemple.fr/sans-extrait': '<html><body>' + 'y'.repeat(300) + '<p>Clinique Fictive : actualités du mois.</p></body></html>',
  'https://www.exemple.fr/sans-nom': '<html><body>' + 'z'.repeat(300) + '<p>Une PME annonce son déménagement dans de nouveaux locaux à Ifs en janvier.</p></body></html>',
};
const lirePage = async (url) => { if (PAGES[url]) return PAGES[url]; throw new Error('403'); };
const el = (x) => ({ ville: 'Caen', postes: 0, fait: '', date_evenement: '', date_publication: '2026-12-10', type_source: 'autre', idee: '', ...x });
const ELEMENTS = [
  el({ societe: 'Logistique Fictive', categorie: 'recrutement', fait: 'recrute 12 préparateurs à Caen', postes: 12, url: 'https://fr.indeed.com/emplois?q=logistique', extrait: 'Logistique Fictive recrute 12 préparateurs de commandes à Caen', type_source: 'offre_emploi', idee: 'Un escape game d\'intégration pour les nouvelles recrues.' }),
  el({ societe: 'Bâtiments Fictifs', categorie: 'ouverture', fait: 'ouvre un nouvel atelier à Mondeville', ville: 'Mondeville', url: 'https://www.ouest-france.fr/a', extrait: 'Bâtiments Fictifs ouvre un nouvel atelier à Mondeville', type_source: 'presse', date_publication: '' }),
  el({ societe: 'Ville Fictive', categorie: 'marche_public', fait: 'lance une consultation pour l\'arbre de Noël du personnel', date_evenement: '2027-01-15', url: 'https://www.boamp.fr/avis/1', extrait: 'Consultation : animation de l\'arbre de Noël du personnel de la Ville Fictive', date_publication: '2026-09-01', type_source: 'site_public' }),
  el({ societe: 'CCI Fictive', categorie: 'agenda', fait: 'organise une matinale des dirigeants', date_evenement: '2027-01-20', url: 'https://www.caen.cci.fr/agenda/1', extrait: 'Matinale des dirigeants le 20 janvier 2027 à la CCI Fictive', type_source: 'site_public' }),
  el({ societe: 'Club Sans Date', categorie: 'agenda', url: 'https://www.exemple.org/club', extrait: 'Le Club Sans Date se réunit chaque mois à Caen' }),
  el({ societe: 'Séminaire Passé', categorie: 'seminaire', date_evenement: '2026-12-01', url: 'https://www.exemple.org/sem', extrait: 'Séminaire Passé a réuni ses équipes le 1er décembre' }),
  el({ societe: 'Atome Game', categorie: 'concurrence', fait: 'ferme ses portes fin décembre', url: 'https://www.exemple.org/ferme', extrait: 'Atome Game fermera définitivement ses portes fin décembre' }),
  el({ societe: 'Atome Game', categorie: 'ouverture', url: 'https://www.exemple.org/ouvre', extrait: 'Atome Game ouvre une nouvelle salle à Caen' }),
  el({ societe: 'CSE Fictif', categorie: 'cse', url: 'https://www.exemple.org/cse', extrait: 'Le CSE Fictif cherche des sorties pour le personnel' }),
  el({ societe: 'Catégorie Inventée', categorie: 'inventee', url: 'https://www.exemple.org/x', extrait: 'Une catégorie qui n\'existe pas du tout' }),
  el({ societe: 'Adecco Caen', categorie: 'recrutement', postes: 30, url: 'https://www.adecco.fr/c', extrait: 'Adecco recrute 30 intérimaires pour un client du secteur' }),
  el({ societe: 'Petite Boutique', categorie: 'recrutement', postes: 2, url: 'https://www.hellowork.com/b', extrait: 'Petite Boutique recrute deux vendeurs pour les fêtes' }),
  el({ societe: 'Clinique Fictive', categorie: 'celebration', url: 'https://www.exemple.fr/sans-extrait', extrait: 'Clinique Fictive fête ses vingt ans cette année' }),
  el({ societe: 'Ancienne Usine', categorie: 'nomination', url: 'https://www.exemple.org/n', extrait: 'Ancienne Usine nomme un nouveau directeur de site', date_publication: '2026-09-01' }),
  el({ societe: 'GAMEDOOR·41', categorie: 'recrutement', postes: 6, url: 'https://gamedoor41.fr/emploi', extrait: 'GAMEDOOR·41 recrute six game masters pour la saison' }),
  el({ societe: 'logistique fictive', categorie: 'recrutement', postes: 12, url: 'https://www.linkedin.com/jobs/view/1', extrait: 'Logistique Fictive recrute encore des préparateurs' }),
  el({ societe: 'Sans Adresse', categorie: 'ouverture', url: 'pas une adresse', extrait: 'Sans Adresse ouvre un magasin à Caen' }),
  el({ societe: 'Futur Lointain', categorie: 'ouverture', url: 'https://www.exemple.org/f', extrait: 'Futur Lointain ouvre un magasin à Caen', date_publication: '2027-03-01' }),
  el({ societe: 'Trop Court', categorie: 'ouverture', url: 'https://www.exemple.org/c', extrait: 'Ouvre.' }),
  el({ societe: 'Société Absente', categorie: 'demenagement', url: 'https://www.exemple.fr/sans-nom', extrait: 'Une PME annonce son déménagement dans de nouveaux locaux à Ifs' }),
];
const owSansCse = { ...OW, categories: { ...OW.categories, cse: false } };
const { faits, rejets } = await verifierOpportunites(ELEMENTS, { ow: owSansCse, aujourdhui: AUJ, concurrents: CONCURRENTS, lirePage });
const parSoc = Object.fromEntries(faits.map((f) => [f.societe, f]));
{
  verif(faits.length === 5, `vérification : 5 opportunités gardées sur ${ELEMENTS.length} (${faits.map((f) => f.societe).join(', ')})`);
  const attendus = { 'agenda sans date': 1, 'déjà passé': 1, concurrent: 1, 'catégorie coupée': 1, 'catégorie inconnue': 1, 'intérim ou cabinet': 1, 'moins de 5 postes': 1,
    'extrait introuvable sur la page': 1, 'trop ancien': 1, 'c\'est nous': 1, doublon: 1, 'sans URL': 1, 'date de publication dans le futur': 1, 'sans extrait': 1, 'entreprise absente de la page': 1 };
  verif(Object.entries(attendus).every(([k, n]) => rejets[k] === n) && Object.keys(rejets).length === Object.keys(attendus).length, `vérification : rejets comptés ${JSON.stringify(rejets)}`);
  const a = parSoc['Logistique Fictive'];
  verif(a.cle === `opportunites_web:recrutement:${normSociete('Logistique Fictive')}:2026-12` && a.source === 'opportunites_web' && a.type === 'recrutement', 'fait : un signal par entreprise, catégorie et mois');
  verif(a.details.support === 'Indeed' && a.details.extrait_verifie === false && a.details.postes === 12 && a.details.idee === 'Un escape game d\'intégration pour les nouvelles recrues' && a.details.dans_zone === true,
    'fait : page Indeed illisible -> gardé, « non vérifié », postes, idée et zone repris');
  const b = parSoc['Bâtiments Fictifs'];
  verif(b.details.support === 'Ouest-France' && b.details.extrait_verifie === true && b.details.postes === null && b.date_fait === null && b.donnees.trouve_par === 'recherche web (Claude)',
    'fait : article relu, extrait retrouvé ; sans nombre ni date dans la réponse : rien d\'inventé');
  const c = parSoc['Ville Fictive'];
  verif(c && c.type === 'marche_public' && c.details.date_limite === '2027-01-15' && c.cle.endsWith(':2027-01-15'), 'fait : vieil avis gardé car sa date limite est à venir ; clé par date');
  verif(parSoc['Atome Game'] && parSoc['Atome Game'].type === 'concurrence', 'fait : un concurrent qui ferme est gardé (catégorie concurrence), pas son ouverture');
  verif(parSoc['CCI Fictive'] && parSoc['CCI Fictive'].details.date_evenement === '2027-01-20', 'fait : salon avec sa date');
  const sansIdee = await verifierOpportunites([ELEMENTS[0]], { ow: { ...OW, idees: false }, aujourdhui: AUJ, lirePage });
  verif(sansIdee.faits[0].details.idee === null, 'fait : idées coupées par un admin -> pas d\'idée gardée');
  verif(supportWeb('https://www.welcometothejungle.com/fr/x', 'autre').support === 'Welcome to the Jungle' && supportWeb('https://www.linkedin.com/posts/x', 'linkedin').type_source === 'linkedin'
    && supportWeb('https://www.boamp.fr/avis/1', 'autre').type_source === 'site_public' && supportWeb('https://carrieres.exemple.com/x', 'site_entreprise').support === 'carrieres.exemple.com',
    'support : sites d\'offres, LinkedIn, BOAMP, site inconnu (son adresse)');
}

// ------------------------------------------------------------------ villes sans concurrent (zones_vacantes, 14/12/2026)
{
  const zv = zonesVacantes(OW);
  verif(zv.length === 2 && zv[0].ville === 'Saint-Lô' && /Experience Game/.test(zv[0].raison) && zv[1].ville === 'Lisieux' && /Laser Impact/.test(zv[1].raison),
    'zones vacantes : Saint-Lô et Lisieux par défaut, chacune avec sa raison');
  const libres = zonesVacantes({ zones_vacantes: ['Vire : test', 'Bayeux', '  ', 'Falaise - x', 'Saint-Lô – y'] });
  verif(libres.map((z) => `${z.ville}|${z.raison}`).join(',') === 'Vire|test,Bayeux|,Falaise|x,Saint-Lô|y' && zonesVacantes({}).length === 0,
    'zones vacantes : deux-points, tirets, ville seule, ligne vide ignorée ; absent = aucune');
  const avec = consignesOpportunites({ aujourdhui: AUJ, ow: OW, passe: passesOpportunites(OW)[0] }).demande;
  verif(/Villes sans concurrent depuis une fermeture, à chercher EN PLUS de la zone \(même hors du Calvados\) : Saint-Lô \(Experience Game/.test(avec) && /; Lisieux \(Laser Impact/.test(avec)
    && /CSE/.test(avec.split('\n').find((l) => l.startsWith('Villes sans')) || '') && consignesOpportunites({ aujourdhui: AUJ, ow: OW, linkedin: true }).demande.includes('Saint-Lô'),
    'consignes : les villes vacantes sont cherchées (entreprises, CSE), aussi sur LinkedIn');
  verif(!consignesOpportunites({ aujourdhui: AUJ, ow: { ...OW, zones_vacantes: [] } }).demande.includes('Villes sans concurrent'), 'consignes : liste vidée par un admin -> plus de ligne');
  verif(fusionnerReglages(DEFAUTS_VEILLE, { opportunites_web: { zones_vacantes: ['Vire — test'] } }).reglages.opportunites_web.zones_vacantes.join() === 'Vire — test',
    'réglages : le CRM remplace la liste des villes vacantes');
  verif(estimationOpportunitesEur(OW) === 6.36 && estimationOpportunitesEur({ ...OW, zones_vacantes: [] }) === 6.36, 'budget : les villes vacantes ne changent pas le coût (6,36 € au plus par passage)');
  PAGES['https://www.exemple.fr/saint-lo'] = 'Le CSE de Manche Fictive prépare sa sortie annuelle à Saint-Lô en janvier';
  const v = await verifierOpportunites([el({ societe: 'Manche Fictive', categorie: 'cse', ville: 'Saint-Lô', url: 'https://www.exemple.fr/saint-lo', extrait: 'Le CSE de Manche Fictive prépare sa sortie annuelle' })],
    { ow: OW, aujourdhui: AUJ, lirePage });
  const f = v.faits[0];
  verif(f && f.details.zone_vacante === true && f.details.dans_zone === false && f.donnees.zone_vacante === true, 'fait : ville vacante signalée (hors de la zone de Caen la Mer)');
  const s = preparerSignal(completerFait(f, null), { index: construireIndex([], []), aujourdhui: AUJ, reglages: R });
  verif(s.donnees.score_detail.distance === 10, `score : ville vacante comptée comme le Calvados (${s.donnees.score_detail.distance})`);
  const caen = await verifierOpportunites([ELEMENTS[0]], { ow: OW, aujourdhui: AUJ, lirePage });
  verif(caen.faits[0] && !('zone_vacante' in caen.faits[0].details), 'fait : à Caen, pas de marque « ville vacante »');
  const conc = CATEGORIES.concurrence.cherche;
  verif(/nouveaux tarifs/.test(conc) && /groupes, les entreprises ou les CSE/.test(conc) && /ferme, est en liquidation/.test(conc), 'catégorie concurrence : fermetures ET nouveaux tarifs pour les groupes (encadré « Face aux concurrents » du CRM)');
}

// ------------------------------------------------------------------ signaux écrits dans le CRM
{
  const idx = construireIndex([], []);
  const signal = (soc, reglages = R) => preparerSignal(completerFait(parSoc[soc], null), { index: idx, aujourdhui: AUJ, reglages });
  const sa = signal('Logistique Fictive');
  verif(sa.titre === 'Logistique Fictive recrute 12 préparateurs à Caen' && sa.type === 'recrutement' && sa.source === 'opportunites_web', `signal : titre « ${sa.titre} »`);
  verif(/^Publié le .* sur Indeed : « Logistique Fictive recrute 12 préparateurs/.test(sa.resume) && /\(Indeed, /.test(sa.pourquoi_maintenant), `signal : résumé cité mot pour mot (${sa.resume})`);
  verif(/Idée à proposer : Un escape game d'intégration pour les nouvelles recrues\./.test(sa.comment) && /ouvrir le lien pour confirmer/.test(sa.comment), `signal : idée d'offre + « ouvrir le lien pour confirmer » (${sa.comment})`);
  verif(sa.accroche.startsWith('Bonjour, j\'ai vu que Logistique Fictive recrute 12 préparateurs à Caen. Pour bien intégrer de nouvelles recrues') && sa.accroche.includes(R.presentation) && !/France Travail/.test(sa.accroche),
    `signal : accroche avec le fait et l'angle (${sa.accroche.slice(0, 100)}…)`);
  verif(/12 postes à pourvoir\./.test(sa.pourquoi_eux), `signal : pourquoi eux = postes (${sa.pourquoi_eux})`);
  verif(sa.donnees.score_detail.recrues === 18 && sa.donnees.score_detail.distance === 18 && sa.donnees.score_detail.type === 25, 'score : 12 postes, ville dans la zone, recrutement');
  const sb = signal('Bâtiments Fictifs');
  verif(sb.titre === 'Bâtiments Fictifs ouvre un nouvel atelier à Mondeville' && /^Ouverture, agrandissement, inauguration \(Ouest-France\)\.$/.test(sb.pourquoi_maintenant) && !/confirmer/.test(sb.comment),
    `signal : article relu (${sb.titre} — ${sb.pourquoi_maintenant})`);
  verif(sb.accroche.includes('Félicitations ! C\'est souvent l\'occasion de réunir toute l\'équipe.') && sb.donnees.score_detail.recence === 0, 'signal : angle de la catégorie ; sans date, pas de points de récence inventés');
  const sc = signal('Ville Fictive');
  verif(sc.accroche === null && /^Date limite de réponse : le .*2027 \(le BOAMP, /.test(sc.pourquoi_maintenant) && /plateforme/.test(sc.comment) && sc.donnees.score_detail.delai === 10,
    `signal : marché public sans appel à froid, date limite (${sc.pourquoi_maintenant})`);
  const sd = signal('CCI Fictive');
  verif(sd.accroche === null && /^Organisateur : CCI Fictive\./.test(sd.pourquoi_eux) && /^Le .*2027/.test(sd.pourquoi_maintenant) && sd.donnees.score_detail.a_venir === 8 && /agenda de Jules/.test(sd.comment),
    `signal : salon à mettre à l'agenda (${sd.pourquoi_maintenant})`);
  const se = signal('Atome Game');
  verif(se.accroche === null && se.type === 'concurrence' && /Pas d'appel au concurrent/.test(se.comment), 'signal : concurrent qui ferme -> relancer nos clients, pas d\'appel');
  const perso = signal('Bâtiments Fictifs', { ...R, accroches: { web_ouverture: 'Bonjour {societe}, accroche ouverture de l\'équipe.', opportunite: 'Bonjour {societe}, accroche générale.' } });
  const gen = signal('Logistique Fictive', { ...R, accroches: { web_ouverture: 'x', opportunite: 'Bonjour {societe}, accroche générale.' } });
  verif(perso.accroche === 'Bonjour Bâtiments Fictifs, accroche ouverture de l\'équipe.' && gen.accroche === 'Bonjour Logistique Fictive, accroche générale.', 'signal : accroches modifiables par un admin (par catégorie, ou pour toutes)');
  // Le même fait trouvé par la presse et par le web ne donne qu'un signal (le mieux noté).
  const presse = { ...sb, cle: 'presse:1', source: 'presse', score: sb.score + 5 };
  const sel = selectionner([sb, presse], { score_min: 20, max_signaux: 60 });
  verif(sel.gardes.length === 1 && sel.gardes[0].source === 'presse' && sel.meme_fait.length === 1, 'sélection : même fait vu par la presse et le web = un seul signal');
}

// ------------------------------------------------------------------ coût du mois par robot (plafonds séparés)
{
  const runs = [
    { rapport: { robot: 'radar', ia: { cout_eur: 2.5 } } },
    { rapport: { robot: 'veille', sources: { opportunites_web: { cout_eur: 3.1 } } } },
    { rapport: { robot: 'veille', sources: { opportunites_web: { statut: "pas aujourd'hui" } } } },
    { rapport: { robot: 'veille', ia: { cout_eur: 99 } } },
    { rapport: null },
  ];
  const signaux = [{ societe: 'A', type: 'recrutement' }, { societe: 'B', type: 'ouverture' }, { societe: 'A', type: 'recrutement' }, { societe: null, type: 'autre' }, { societe: 'C', type: null }];
  const appels = [];
  const fauxSb = { from: (table) => {
    const q = { select: () => q, eq: (...a) => { appels.push(['eq', table, ...a]); return q; }, order: () => q,
      gte: (...a) => { appels.push(['gte', table, ...a]); return table === 'crm_veille_runs' ? Promise.resolve({ data: runs, error: null }) : q; },
      limit: () => Promise.resolve({ data: signaux, error: null }) };
    return q;
  } };
  const st = creerStore({ sb: fauxSb });
  verif(await st.coutIaDuMois(AUJ, 'veille') === 3.1 && await st.coutIaDuMois(AUJ) === 2.5, 'coût du mois : veille et radar comptés à part');
  verif(appels.some((x) => x[0] === 'gte' && x[3] === '2026-12-01T00:00:00Z'), 'coût du mois : depuis le 1er du mois');
  const deja = await st.faitsSignales('2026-12-01');
  verif(deja.join(' | ') === 'A — recrutement | B — ouverture | C — autre' && !appels.some((x) => x[0] === 'eq' && x[1] === 'crm_signaux'), `déjà signalés : toutes sources, « entreprise — type », sans doublon (${deja.join(' | ')})`);
}

console.log(`\n${ok} vérifications réussies, ${ko} en échec`); process.exit(ko ? 1 : 0);
