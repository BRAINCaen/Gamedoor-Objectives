// Radar team building : tests HORS LIGNE de chaque transformation (presse, attributions BOAMP, devis perdus, recherche IA).
// La recherche IA n'est JAMAIS appelée en vrai ici (pas de clé sur le poste) : réponses SIMULÉES, y compris au travers du
// vrai SDK @anthropic-ai/sdk branché sur un faux fetch (pour vérifier la forme exacte de la requête envoyée).
//   node tests/test-radar.mjs
import fs from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { DEFAUTS_RADAR, fusionnerReglages } from '../lib/reglages.mjs';
import { analyserRss, dedoublonnerArticles } from '../lib/sources/presse.mjs';
import { construireIndex, rapprocher } from '../lib/rapprochement.mjs';
import { detecterActivite, detecterConcurrent, estNous, datePrecision, ligneRadar } from '../lib/radar/commun.mjs';
import { requetesRadar, analyserArticleRadar, analyserAttribution, analyserDevisPerdu, activiteDesProduits } from '../lib/radar/sources.mjs';
import { MODELE, SCHEMA, parametres, consignes, coutReponse, texteFinal, lireJsonReponse, verifierSurPage, verifierElements, rechercher, datePageAge, agesDesPages, dateEstimee,
  typeSource, decisionIa, estimationPassageEur, rechercherLinkedin, consignesLinkedin, coutTotal, DOMAINES_LINKEDIN } from '../lib/radar/ia.mjs';
import { lignesRadar } from '../lib/pipeline.mjs';
import { afficherLignesRadar, afficherRapport } from '../lib/affichage.mjs';

let ok = 0, ko = 0;
const verif = (c, t) => { if (c) { ok++; console.log('✓', t); } else { ko++; console.log('✗', t); } };
const F = new URL('./fixtures/', import.meta.url);
const lire = (n) => fs.readFileSync(new URL(n, F), 'utf8');
const R = fusionnerReglages(DEFAUTS_RADAR, null).reglages;
const C = R.concurrents;
const proche = (a, b) => Math.abs(a - b) < 1e-9;

// Colonnes de crm_team_buildings (section 5 de sql/5_assistant_commercial.sql) que le robot écrit (le reste : base ou CRM).
const COLONNES_TB = ['cle', 'source', 'societe', 'siren', 'ville', 'date_evenement', 'precision', 'lieu', 'activite', 'chez_concurrent',
  'participants', 'url', 'extrait', 'date_publication', 'rapprochement', 'client_id', 'prospect_id', 'donnees'];
const SOURCES_TB = ['presse', 'boamp', 'devis_perdu', 'linkedin', 'site_entreprise', 'site_concurrent', 'reseau_social', 'avis', 'autre'];

// ------------------------------------------------------------------ commun
{
  verif(detecterActivite('Les équipes au Bowling de Caen') === 'bowling' && detecterActivite('retour sur le séminaire annuel') === 'séminaire'
    && detecterActivite('Un team building réussi') === 'team building' && detecterActivite('Leur escape game préféré') === 'escape game'
    && detecterActivite('L\'entreprise recrute 30 personnes') === null, 'activité reconnue dans un texte (ou aucune)');
  verif(detecterConcurrent('soirée au Bowling de Caen', C).nom === 'Bowling de Caen' && detecterConcurrent('aux Mondes d\'Ailleurs', C) === null
    && detecterConcurrent('chez Les Mondes d\'Ailleurs', C).nom === 'Les Mondes d\'Ailleurs', 'concurrent reconnu (nom entier seulement)');
  verif(estNous('GAMEDOOR·41') && estNous('Buzz Your Brain') && estNous('BRAIN') && !estNous('Brainstorm Conseil'), 'GAMEDOOR·41, BRAIN, Buzz Your Brain : c\'est nous');
  verif(JSON.stringify(datePrecision('2026-03', null)) === '{"date":"2026-03-01","precision":"mois"}' && datePrecision('2025', null).precision === 'annee'
    && datePrecision('2026-03-14', 'jour').date === '2026-03-14' && datePrecision('', null).date === null, 'date et précision (jour, mois, année, inconnue)');
  const l = ligneRadar({ cle: 'presse:x', source: 'presse', societe: ' ACME ', url: 'https://a', extrait: 'x'.repeat(2000) }, { rapprochement: 'nouveau', client_id: null, prospect_id: null });
  verif(Object.keys(l).every((k) => COLONNES_TB.includes(k)) && COLONNES_TB.every((k) => k in l), 'ligne : exactement les colonnes de crm_team_buildings');
  verif(l.precision === null && l.societe === 'ACME' && l.extrait.length === 1200 && l.participants === null, 'ligne : sans date, pas de précision ; extrait borné ; rien d\'inventé');
  const q = requetesRadar(R);
  verif(q.length === R.presse.termes.length * R.presse.lieux.length + C.length && q.some((x) => x.requete === '"team building" Caen')
    && q.some((x) => x.requete === '"Bowling de Caen"' && x.concurrent === 'Bowling de Caen'), `presse : ${q.length} requêtes (termes × lieux, puis chaque concurrent)`);
}

// ------------------------------------------------------------------ presse (Google Actualités, 24 mois)
{
  const radar = analyserRss(lire('presse-radar.xml'));
  const conc = analyserRss(lire('presse-radar-concurrent.xml'));
  verif(radar.length === 15 && conc.length === 11 && dedoublonnerArticles(conc).length === 10, 'presse : flux réels lus, doublons retirés');
  const evs = [...radar, ...conc].map((a) => analyserArticleRadar(a, { concurrents: C }));
  verif(evs.every((e) => e.ecarte), 'presse : aucun des 26 vrais titres enregistrés ne nomme une entreprise ayant fait une activité d\'équipe -> aucune ligne');
  verif(evs.find((e, i) => /entreprise Durand/.test([...radar, ...conc][i].titre)).ecarte === 'pas une activité d\'équipe', 'presse : « l\'entreprise Durand… export » : pas une activité d\'équipe');
  const art = (titre, date = '2026-06-18') => ({ titre, url: `https://exemple.test/${encodeURIComponent(titre)}`, guid: titre, date, media: 'Ouest-France' });
  const e1 = analyserArticleRadar(art('Les salariés de Renault Trucks ont fêté la fin d\'année au Bowling de Caen'), { concurrents: C });
  verif(e1.societe === 'Renault Trucks' && e1.lieu === 'Bowling de Caen' && e1.chez_concurrent && e1.activite === 'bowling', 'presse : entreprise, lieu (concurrent), activité');
  verif(e1.date_evenement === '2026-06-01' && e1.precision === 'mois' && e1.donnees.date_evenement_estimee === 'mois de l\'article' && e1.extrait === art('Les salariés de Renault Trucks ont fêté la fin d\'année au Bowling de Caen').titre, 'presse : date = mois de l\'article (signalé), extrait = titre mot pour mot');
  const e2 = analyserArticleRadar(art('Team building : les équipes de Legallais à l\'escape game chez Les Mondes d\'Ailleurs'), { concurrents: C });
  verif(e2.societe === 'Legallais' && e2.lieu === 'Les Mondes d\'Ailleurs' && e2.activite === 'escape game', 'presse : « équipes de X » + concurrent cité');
  verif(analyserArticleRadar(art('La culture de la différence, retour sur le séminaire annuel Sonance Audition'), { concurrents: C }).societe === 'Sonance Audition', 'presse : « séminaire annuel X »');
  verif(analyserArticleRadar(art('Projet du Séminaire Saint Yves : une cloche pour une église indienne'), { concurrents: C }).ecarte === 'entreprise non nommée dans le titre', 'presse : séminaire religieux, aucune entreprise');
  verif(analyserArticleRadar(art('Le Bowling de Caen change de propriétaire'), { concurrents: C }).ecarte === 'pas une activité d\'équipe', 'presse : actualité d\'un concurrent sans équipe d\'entreprise : écartée');
  verif(/prestataire/.test(analyserArticleRadar(art('Les salariés de Atome Game en séminaire'), { concurrents: C }).ecarte || ''), 'presse : un concurrent n\'est jamais la société cliente');
  const idx = construireIndex([{ id: 3, societe: 'Transports Legendre Normandie' }], []);
  const e3 = analyserArticleRadar(art('Séminaire et team building pour Transports Legendre Normandie à Caen'), { index: idx, concurrents: C });
  verif(e3.societe === 'Transports Legendre Normandie' && e3.donnees.societe_trouvee_par === 'crm', 'presse : fiche du CRM citée dans le titre');
}

// ------------------------------------------------------------------ BOAMP : attributions (l'acheteur = la société, le titulaire = le lieu)
{
  const at = JSON.parse(lire('boamp-attributions.json')).results;
  const A = (id) => analyserAttribution(at.find((x) => x.idweb === id), R.boamp, C);
  const cpam = A('26-111087');
  verif(cpam.source === 'boamp' && cpam.cle === 'boamp:26-111087' && cpam.societe === 'CPAM DU VAL DE MARNE' && cpam.lieu === 'M JOY EVENT', 'BOAMP : acheteur = société, titulaire = lieu');
  verif(cpam.date_evenement === null && cpam.precision === null && cpam.date_publication && cpam.extrait.startsWith('Organisation et mise en œuvre'), 'BOAMP : pas de date d\'événement inventée ; extrait = objet');
  const mans = A('26-111368');
  verif(mans.lieu === null && mans.donnees.titulaire_publie === false && mans.activite === 'escape game', 'BOAMP : titulaire non publié -> lieu vide');
  verif(A('25-129720').activite === 'arbre de Noël', 'BOAMP : arbre de Noël');
  verif(A('26-3062').ecarte === 'objet hors sujet' && A('26-61060').ecarte === 'objet hors sujet', 'BOAMP : faux amis écartés (intranet « Cohésion », jouets)');
  const s = analyserAttribution({ idweb: '99-1', objet: 'Organisation de l&#039;arbre de Noël 2025 des enfants du personnel', nomacheteur: 'Ville de Test', titulaire: ['BOWLING DE CAEN'], dateparution: '2025-10-01' }, R.boamp, C);
  verif(s.date_evenement === '2025-01-01' && s.precision === 'annee' && s.chez_concurrent && s.extrait.includes('l\'arbre de Noël'), 'BOAMP : année écrite dans l\'objet -> précision « année » ; titulaire concurrent');
}

// ------------------------------------------------------------------ nos devis perdus
{
  const d = { reference: '2025-D0412', societe: 'ACME Normandie', est_societe: true, statut: 'expired', date_evenement: '2025-12-12', date_creation: '2025-10-02T10:00:00Z', produits: 'Psychiatric · Buzz Your Brain', nb_joueurs: 24 };
  const e = analyserDevisPerdu(d, rapprocher({ societe: d.societe }, construireIndex()));
  verif(e.cle === 'devis_perdu:2025-D0412' && e.source === 'devis_perdu' && e.lieu === 'demande chez nous, non conclue' && e.participants === 24, 'devis perdu : ligne « demande chez nous, non conclue »');
  verif(e.activite === 'escape game + quiz (PSYCHIATRIC, BUZZ YOUR BRAIN)' && activiteDesProduits('Animation de Noël') === 'Animation de Noël', 'devis perdu : activité d\'après les produits (salles reconnues comme dans sync-devis)');
  verif(e.extrait === 'Devis 2025-D0412 — Psychiatric · Buzz Your Brain — 24 joueurs — date prévue 2025-12-12 — expiré' && e.url === null, 'devis perdu : extrait tiré du devis, sans lien');
  const idxApres = construireIndex([], [{ id: 9, societe: 'ACME NORMANDIE SAS', derniere_visite: '2026-03-20' }]);
  verif(analyserDevisPerdu(d, rapprocher({ societe: d.societe }, idxApres)).ecarte === 'devenue cliente depuis', 'devis perdu : entreprise venue depuis -> écartée');
  const idxAvant = construireIndex([], [{ id: 9, societe: 'ACME NORMANDIE SAS', derniere_visite: '2024-05-01' }]);
  const ev = analyserDevisPerdu(d, rapprocher({ societe: d.societe }, idxAvant));
  verif(!ev.ecarte && lignesRadar([ev], idxAvant)[0].rapprochement === 'client' && lignesRadar([ev], idxAvant)[0].client_id === 9, 'devis perdu : cliente avant, pas depuis -> gardée, rapprochée');
  verif(analyserDevisPerdu({ ...d, societe: '  ' }, null).ecarte === 'devis sans société', 'devis perdu : sans société -> rien');
}

// ------------------------------------------------------------------ module IA : forme de la requête (sans appel)
{
  const { systeme, demande } = consignes({ aujourdhui: '2026-12-14', mois: 24, concurrents: C, urlsConnues: ['https://deja.test/1'], extra: 'Priorité aux industriels.' });
  verif(/mot pour mot/i.test(systeme) && /N'invente/.test(systeme) && /GAMEDOOR·41/.test(systeme) && !/B\.R\.A\.I\.N/.test(systeme), 'IA : consignes (pas de page = pas d\'élément, mot pour mot, jamais inventer)');
  verif(/2024-12-14/.test(demande) && demande.includes('Bowling de Caen') && demande.includes('https://deja.test/1') && demande.includes('Priorité aux industriels.'), 'IA : demande (24 mois, concurrents, pages déjà connues, consignes de l\'équipe)');
  verif(/VOLUME/.test(systeme) && /un élément par client entreprise nommé/.test(systeme) && !/Si tu ne trouves rien de fiable/.test(systeme)
    && /Vise au moins 20 éléments/.test(demande) && /TOUTES tes recherches/.test(demande), 'IA : volume demandé (pages références = un élément par client, toutes les recherches, 20 éléments visés)');
  const p = parametres({ systeme, demande, maxRecherches: 25, effort: 'high' });
  verif(p.model === 'claude-opus-5-5' && MODELE === 'claude-opus-5-5' && p.thinking.type === 'adaptive' && !('budget_tokens' in p.thinking) && !('temperature' in p), 'IA : modèle claude-opus-5-5, réflexion adaptative');
  verif(p.tools.length === 1 && p.tools[0].type === 'web_search_20260318' && p.tools[0].name === 'web_search' && p.tools[0].max_uses === 25 && p.tools[0].user_location.country === 'FR', 'IA : outil serveur web_search_20260318, max_uses réglable');
  verif(p.output_config.format.type === 'json_schema' && p.output_config.format.schema === SCHEMA && p.output_config.effort === 'high', 'IA : sortie structurée json_schema, effort');
  verif(p.betas.includes('server-side-fallback-2026-07-01') && p.fallbacks === 'default', 'IA : repli serveur en cas de refus');
  verif(p.cache_control && p.cache_control.type === 'ephemeral', 'IA : cache automatique (la boucle de recherche relit le contexte à prix réduit)');
  const objets = [SCHEMA, SCHEMA.properties.evenements.items];
  verif(objets.every((o) => o.additionalProperties === false && o.required.length === Object.keys(o.properties).length), 'IA : schéma strict (additionalProperties false, tout requis)');
  verif(['societe', 'date', 'precision', 'lieu', 'activite', 'url', 'extrait'].every((k) => k in SCHEMA.properties.evenements.items.properties), 'IA : {societe, date, precision, lieu, activite, url, extrait}');
}

// ------------------------------------------------------------------ module IA : coût, lecture de la réponse
{
  const c1 = coutReponse({ model: 'claude-opus-5-5', usage: { input_tokens: 100000, output_tokens: 20000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 10 } } });
  verif(proche(c1.usd, 0.4 + 0.4 + 0.1) && c1.recherches === 10 && c1.entree === 100000 && c1.sortie === 20000, `IA : coût = jetons (4 $/20 $ le million) + 10 $ les 1 000 recherches -> ${c1.usd.toFixed(2)} $`);
  const c2 = coutReponse({ model: 'claude-opus-4-8', usage: { input_tokens: 1, output_tokens: 1, server_tool_use: { web_search_requests: 2 },
    iterations: [{ type: 'message', model: 'claude-opus-5-5', input_tokens: 50000, output_tokens: 1000, cache_read_input_tokens: 10000, cache_creation_input_tokens: 0 },
      { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 50000, output_tokens: 5000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }] } });
  verif(proche(c2.usd, 0.2 + 0.02 + 0.002 + 0.25 + 0.125 + 0.02), 'IA : repli serveur -> coût calculé tentative par tentative (usage.iterations)');
  const c3 = coutReponse({ model: 'modele-inconnu', usage: { input_tokens: 1000000, output_tokens: 0 } });
  verif(proche(c3.usd, 5), 'IA : modèle sans tarif connu -> tarif prudent');
  const msg = { content: [{ type: 'thinking', thinking: '…' }, { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] },
    { type: 'text', text: 'Je cherche encore.' }, { type: 'server_tool_use', id: 's2', name: 'web_search', input: {} }, { type: 'web_search_tool_result', tool_use_id: 's2', content: [] },
    { type: 'text', text: '{"evenements":' }, { type: 'text', text: '[]}' }] };
  verif(texteFinal(msg) === '{"evenements":[]}', 'IA : texte final = blocs texte après le dernier résultat de recherche');
  verif(lireJsonReponse('Voici : {"evenements": []} fin').evenements.length === 0 && lireJsonReponse('pas de json') === null, 'IA : JSON lu (même entouré de texte), sinon rien');
  verif(estimationPassageEur({ ...R, ia_linkedin_recherches: 0 }) === 3.66, `IA : estimation prudente d'un passage à 25 recherches -> ${estimationPassageEur({ ...R, ia_linkedin_recherches: 0 })} €`);
  verif(R.ia_linkedin_recherches === 10 && estimationPassageEur(R) === 5.47, `IA : avec la passe LinkedIn (10 recherches en plus) -> ${estimationPassageEur(R)} €`);
}

// ------------------------------------------------------------------ module IA : décision de lancer (plafond)
{
  const actif = { ...R, ia_actif: true, ia_plafond_mensuel_eur: 30 };
  verif(R.ia_actif === true && R.ia_plafond_mensuel_eur === 25 && decisionIa(R, { cle: true, base: true, dejaDepense: 0 }).lancer, 'IA : allumée par défaut depuis le 14/12/2026, plafond 25 €/mois');
  verif(!decisionIa(R, { cle: true, base: true, dejaDepense: 22 }).lancer, 'IA : plafond de 25 € atteint (22 € + 3,66 € estimés) -> pas lancée');
  const coupee = { ...R, ia_actif: false };
  verif(!decisionIa(coupee, { cle: true, base: true, dejaDepense: 0 }).lancer && /ia_actif/.test(decisionIa(coupee, { cle: true, base: true, dejaDepense: 0 }).statut), 'IA : coupée par un admin (ia_actif = false)');
  verif(/ANTHROPIC_API_KEY/.test(decisionIa(actif, { cle: false, base: true, dejaDepense: 0 }).statut), 'IA : sans clé -> non configurée');
  verif(/plafond mensuel à 0/.test(decisionIa({ ...actif, ia_plafond_mensuel_eur: 0 }, { cle: true, base: true, dejaDepense: 0 }).statut), 'IA : plafond 0 € (défaut) -> rien n\'est lancé');
  verif(/essai/.test(decisionIa(actif, { cle: true, essai: true, base: true, dejaDepense: 0 }).statut) && decisionIa(actif, { cle: true, essai: true, avecIa: true, base: true, dejaDepense: 0 }).lancer, 'IA : pas lancée en essai, sauf --avec-ia');
  verif(!decisionIa(actif, { cle: true, base: false, dejaDepense: null }).lancer, 'IA : sans base, coût du mois invérifiable -> pas lancée');
  const actif0 = { ...actif, ia_linkedin_recherches: 0 };
  verif(decisionIa(actif0, { cle: true, base: true, dejaDepense: 26 }).lancer && !decisionIa(actif0, { cle: true, base: true, dejaDepense: 27 }).lancer, 'IA : plafond respecté en comptant un passage au plus cher estimé');
  verif(decisionIa(actif, { cle: true, base: true, dejaDepense: 24.53 }).lancer && !decisionIa(actif, { cle: true, base: true, dejaDepense: 24.54 }).lancer, 'IA : avec LinkedIn, le plafond compte aussi la passe LinkedIn');
}

// ------------------------------------------------------------------ module IA : vérification des éléments sur la page
{
  const page = (corps) => `<html><head><script>var x = "pas lu";</script><style>p{}</style></head><body>${' '.repeat(200)}${corps}</body></html>`;
  const pages = {
    'https://www.bowling-de-caen.fr/references': page('<p>Merci aux équipes de <b>Legallais</b> pour leur soirée de fin d&#039;année : 42 joueurs, 6 pistes !</p>'),
    'https://www.exemple-entreprise.fr/actus': page('<p>Notre séminaire annuel s’est tenu à Deauville en mars.</p>'),
    'https://www.exemple-entreprise.fr/autre': page('<p>Quelque chose de tout à fait différent sur ACME Industrie.</p>'),
    'https://www.presse.test/cookies': page('<p>Nous utilisons des cookies pour mesurer l’audience. Accepter et continuer, ou refuser et paramétrer vos choix.</p>'),
    'https://www.presse.test/article': page('<p>Les salariés de Normandie Logistique ont passé la journée à Ouistreham. Au programme : char à voile, puis un dîner au bord de la mer pour fêter les dix ans de la société.</p>'),
  };
  const lirePage = async (url) => { if (pages[url]) return pages[url]; throw new Error('connexion demandée'); };
  const v = await verifierSurPage({ url: 'https://www.bowling-de-caen.fr/references', extrait: 'Merci aux équipes de Legallais pour leur soirée de fin d’année', societe: 'LEGALLAIS' }, lirePage);
  verif(v.lue && v.extraitTrouve && v.societeTrouvee, 'IA : extrait retrouvé sur la page (casse, accents, apostrophes et balises ignorés)');
  verif((await verifierSurPage({ url: 'https://www.linkedin.com/posts/x', extrait: 'abc', societe: 'X' }, lirePage)).lue === false, 'IA : page illisible (connexion LinkedIn) signalée');
  const recolle = await verifierSurPage({ url: 'https://www.presse.test/article', societe: 'Normandie Logistique',
    extrait: 'Les salariés de Normandie Logistique ont passé la journée à Ouistreham … puis un dîner au bord de la mer pour fêter les dix ans de la société' }, lirePage);
  verif(recolle.lue && recolle.extraitTrouve && recolle.societeTrouvee, 'IA : extrait recollé avec « … » retrouvé (60 % des morceaux de 5 mots)');
  const mur = await verifierSurPage({ url: 'https://www.presse.test/cookies', societe: 'Normandie Logistique', extrait: 'Les salariés de Normandie Logistique ont passé la journée à Ouistreham' }, lirePage);
  verif(mur.lue === false && mur.autre === true, 'IA : bandeau de cookies servi au robot = page autre, traitée comme illisible');
  const invente = await verifierSurPage({ url: 'https://www.presse.test/article', societe: 'Normandie Logistique', extrait: 'Normandie Logistique a organisé un escape game géant pour ses 300 salariés' }, lirePage);
  verif(invente.lue === true && !invente.extraitTrouve, 'IA : phrase inventée sur une vraie page qui nomme l’entreprise = toujours introuvable');
  const el = (x) => ({ societe: 'Legallais', ville: 'Caen', date: '2025-12', precision: 'mois', lieu: 'Bowling de Caen', activite: 'bowling', participants: 42,
    url: 'https://www.bowling-de-caen.fr/references', extrait: 'Merci aux équipes de Legallais pour leur soirée de fin d\'année', date_publication: '2025-12-20', type_source: 'site_entreprise', ...x });
  const elements = [
    el({}),
    el({ url: 'https://www.linkedin.com/posts/quelquun_teambuilding-123', type_source: 'linkedin', societe: 'Transports Exemple', lieu: '', extrait: 'Super journée de cohésion avec toute l\'équipe Transports Exemple', date: '', precision: 'inconnue', participants: 0 }),
    el({ url: '', societe: 'Sans URL' }),
    el({ url: 'https://www.exemple-entreprise.fr/actus', societe: 'Exemple SA', extrait: 'Notre séminaire annuel a eu lieu au Mont-Saint-Michel' }),
    el({ url: 'https://www.exemple-entreprise.fr/actus', societe: 'Autre Société', extrait: 'Notre séminaire annuel s’est tenu à Deauville en mars' }),
    el({ societe: 'GAMEDOOR·41' }),
    el({ societe: 'Bowling de Caen' }),
    el({}),
    el({ societe: 'Court', extrait: 'trop court' }),
    el({ url: 'pas-une-url', societe: 'Mauvaise URL' }),
  ];
  const { evenements, rejets } = await verifierElements(elements, { concurrents: C, lirePage });
  verif(evenements.length === 2, `IA : 2 éléments gardés sur ${elements.length}`);
  const [a, b] = evenements;
  verif(a.source === 'site_concurrent' && a.chez_concurrent && a.donnees.extrait_verifie === true && a.date_evenement === '2025-12-01' && a.precision === 'mois' && a.participants === 42, 'IA : élément vérifié sur la page du concurrent (source, lieu, date au mois, participants)');
  verif(b.source === 'linkedin' && b.donnees.extrait_verifie === false && b.donnees.page_lue === false && b.date_evenement === '2025-12-01' && b.precision === 'mois' && b.donnees.date_estimee === 'publication' && b.participants === null && b.lieu === null, 'IA : LinkedIn illisible -> gardé, marqué « extrait non vérifié », rien d\'inventé');
  verif(rejets['sans URL'] === 2 && rejets['extrait introuvable sur la page'] === 1 && rejets['entreprise absente de la page'] === 1 && rejets['c\'est nous'] === 1
    && rejets['prestataire, pas client'] === 1 && rejets.doublon === 1 && rejets['sans extrait'] === 1, `IA : rejets comptés ${JSON.stringify(rejets)}`);
  // Date absente : mois estimé (publication de la page, ou « fin d'année » → décembre), marqué estimé ; sinon rien d'inventé.
  verif(datePageAge('April 30, 2025', '2026-12-14') === '2025-04-30' && datePageAge('3 weeks ago', '2026-12-14') === '2026-11-23'
    && datePageAge('2 months ago', '2026-12-14') === '2026-10-14' && datePageAge('n’importe quoi', '2026-12-14') === null
    && datePageAge('2027-03-01', '2026-12-14') === null && datePageAge('', '2026-12-14') === null, 'IA : date de publication lue dans page_age (absolue ou « il y a »)');
  const agesLus = agesDesPages({ content: [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://fr.linkedin.com/posts/a', page_age: 'September 18, 2026' }, { type: 'web_search_result', url: 'https://x.test/b', page_age: null }] }] }, '2026-12-14');
  verif(JSON.stringify(agesLus) === JSON.stringify({ 'https://fr.linkedin.com/posts/a': '2026-09-18' }), `IA : âges des pages collectés ${JSON.stringify(agesLus)}`);
  verif(JSON.stringify(dateEstimee({ activite: 'soirée de fin d’année', extrait: '' }, '2026-12-14')) === JSON.stringify({ date: '2026-12-01', precision: 'mois', estimee: 'fin_annee' })
    && dateEstimee({ activite: 'pot', extrait: 'Joyeux Noël à toute l’équipe', publication: '2026-01-05' }, '2026-12-14').date === '2025-12-01'
    && dateEstimee({ activite: 'séminaire', extrait: 'Deux jours de séminaire', publication: '2026-09-18' }, '2026-12-14').date === '2026-09-01'
    && dateEstimee({ activite: 'séminaire', extrait: 'Deux jours de séminaire' }, '2026-12-14') === null, 'IA : mois estimé (fin d’année → décembre, sinon mois de publication, sinon rien)');
  const sansDate = el({ url: 'https://fr.linkedin.com/posts/a', type_source: 'linkedin', societe: 'Transports Exemple', extrait: 'Deux jours de séminaire avec Transports Exemple', date: '', precision: 'inconnue', date_publication: '' });
  const anneeSeule = el({ url: 'https://fr.linkedin.com/posts/c', type_source: 'linkedin', societe: 'Autre Exemple', extrait: 'Séminaire 2025 de Autre Exemple', date: '2025', precision: 'annee', date_publication: '' });
  const viaAge = await verifierElements([sansDate, anneeSeule], { concurrents: C, lirePage, aujourdhui: '2026-12-14', ages: { 'https://fr.linkedin.com/posts/a': '2026-09-18', 'https://fr.linkedin.com/posts/c': '2026-02-02' } });
  const [va, vc] = viaAge.evenements;
  verif(va && va.date_evenement === '2026-09-01' && va.precision === 'mois' && va.date_publication === '2026-09-18' && va.donnees.date_estimee === 'publication', 'IA : sans date -> mois de publication donné par la recherche (estimé)');
  verif(vc && vc.date_evenement === '2025-01-01' && vc.precision === 'annee' && !vc.donnees.date_estimee, 'IA : année seule + publication d’une autre année -> année gardée, rien d’estimé');
  const encore = await verifierElements([el({})], { concurrents: C, lirePage });
  verif(encore.evenements[0].cle === a.cle && /^site_concurrent:[0-9a-f]{16}$/.test(a.cle), 'IA : clé stable source:empreinte');
  verif(typeSource('https://fr.linkedin.com/posts/x', 'autre', C) === 'linkedin' && typeSource('https://www.box.com/x', 'autre', C) === 'autre'
    && typeSource('https://www.ouest-france.fr/a', 'autre', C) === 'presse' && typeSource('https://www.facebook.com/x', 'autre', C) === 'reseau_social', 'IA : type de source d\'après l\'adresse');
  const lignes = lignesRadar(evenements, construireIndex());
  verif(lignes.every((l) => SOURCES_TB.includes(l.source) && l.url && l.extrait), 'IA : les lignes écrites ont toujours une URL et un extrait');
}

// ------------------------------------------------------------------ module IA : boucle avec un client SIMULÉ
{
  const reglages = { ...R, ia_actif: true, ia_plafond_mensuel_eur: 30 };
  const reponse = (x) => ({ id: 'msg', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_details: null, container: null, ...x });
  const json = JSON.stringify({ evenements: [{ societe: 'Legallais', ville: 'Caen', date: '2025-12', precision: 'mois', lieu: 'Bowling de Caen', activite: 'bowling', participants: 42, url: 'https://www.bowling-de-caen.fr/references', extrait: 'Merci aux équipes de Legallais', date_publication: '', type_source: 'site_concurrent' }] });
  const faux = (suite) => {
    const appels = [];
    let i = 0;
    return { appels, client: { beta: { messages: { stream: (params) => { appels.push(structuredClone(params)); const r = suite[i++]; return { finalMessage: async () => { if (r instanceof Error) throw r; return r; } }; } } } } };
  };
  const pause = reponse({ stop_reason: 'pause_turn', container: { id: 'conteneur_1' }, content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'team building Caen' } }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] }],
    usage: { input_tokens: 30000, output_tokens: 2000, server_tool_use: { web_search_requests: 8 } } });
  const fin = reponse({ stop_reason: 'end_turn', content: [{ type: 'server_tool_use', id: 's2', name: 'web_search', input: {} }, { type: 'web_search_tool_result', tool_use_id: 's2', content: [] }, { type: 'text', text: json }],
    usage: { input_tokens: 40000, output_tokens: 6000, server_tool_use: { web_search_requests: 5 } } });
  const f1 = faux([pause, fin]);
  const r1 = await rechercher({ client: f1.client, reglages, aujourdhui: '2026-12-14', concurrents: C });
  verif(f1.appels.length === 2 && r1.requetes === 2 && r1.elements.length === 1 && r1.elements[0].societe === 'Legallais', 'IA simulée : pause_turn repris, résultat lu');
  verif(f1.appels[1].messages.length === 2 && f1.appels[1].messages[1].role === 'assistant' && JSON.stringify(f1.appels[1].messages[1].content) === JSON.stringify(pause.content), 'IA simulée : la reprise renvoie le contenu de l\'assistant tel quel');
  verif(f1.appels[1].container === 'conteneur_1' && !('container' in f1.appels[0]), 'IA simulée : le conteneur est transmis à la reprise');
  verif(proche(r1.cout.usd, (70000 * 4 + 8000 * 20) / 1e6 + 13 * 0.01) && r1.cout.recherches === 13, `IA simulée : coût cumulé des deux requêtes -> ${r1.cout.usd.toFixed(3)} $`);
  const f2 = faux([reponse({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'general_harms' }, content: [], usage: { input_tokens: 10, output_tokens: 0 } })]);
  const r2 = await rechercher({ client: f2.client, reglages, aujourdhui: '2026-12-14', concurrents: C });
  verif(r2.erreur === 'refus du modèle (general_harms)' && r2.elements.length === 0, 'IA simulée : refus -> erreur, aucune ligne');
  const erreur400 = Object.assign(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"output_config.format is not supported with this tool"}}'), { status: 400 });
  const f3 = faux([erreur400, fin]);
  const r3 = await rechercher({ client: f3.client, reglages, aujourdhui: '2026-12-14', concurrents: C });
  verif(r3.sans_format === true && r3.elements.length === 1 && !f3.appels[1].output_config.format && /schéma JSON/.test(f3.appels[1].system) && r3.requetes === 1, 'IA simulée : sortie structurée refusée (400) -> relancée une fois sans format, même JSON demandé');
  const f4 = faux([Object.assign(new Error('500 surcharge'), { status: 500 })]);
  let e4 = null;
  try { await rechercher({ client: f4.client, reglages, aujourdhui: '2026-12-14', concurrents: C }); } catch (e) { e4 = e; }
  verif(e4 && e4.status === 500, 'IA simulée : autre erreur -> remontée (la source IA est en erreur, les autres continuent)');
  const f7 = faux([pause, Object.assign(new Error('529 surcharge'), { status: 529 })]);
  const r7 = await rechercher({ client: f7.client, reglages, aujourdhui: '2026-12-14', concurrents: C });
  verif(/requête 2/.test(r7.erreur || '') && r7.cout.recherches === 8 && r7.cout.usd > 0 && r7.elements.length === 0, 'IA simulée : panne après une requête facturée -> coût engagé rendu (noté au journal)');
  const f5 = faux([pause, pause, pause]);
  const r5 = await rechercher({ client: f5.client, reglages, aujourdhui: '2026-12-14', concurrents: C, maxReprises: 2 });
  verif(r5.erreur && /pause/.test(r5.erreur) && f5.appels.length === 3, 'IA simulée : reprises bornées');
  const f6 = faux([reponse({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"evenements":[{"societe":' }], usage: { input_tokens: 10, output_tokens: 32000 } })]);
  verif(/illisible/.test((await rechercher({ client: f6.client, reglages, aujourdhui: '2026-12-14', concurrents: C })).erreur), 'IA simulée : réponse coupée -> illisible, aucune ligne');

  // Passe LinkedIn : requête à part, recherche limitée à linkedin.com, nombre de recherches réglable.
  const fl = faux([fin]);
  const rl = await rechercherLinkedin({ client: fl.client, reglages: { ...reglages, ia_linkedin_recherches: 10 }, aujourdhui: '2026-12-14', concurrents: C });
  const outil = fl.appels[0].tools[0];
  verif(JSON.stringify(outil.allowed_domains) === JSON.stringify(['linkedin.com']) && outil.max_uses === 10 && !('blocked_domains' in outil) && rl.elements.length === 1,
    'IA LinkedIn : allowed_domains = linkedin.com, 10 recherches, résultat lu');
  verif(/limitée à linkedin\.com/.test(fl.appels[0].system) && /client NOMMÉ/.test(fl.appels[0].system) && /« team building » Caen/.test(fl.appels[0].messages[0].content),
    'IA LinkedIn : consignes propres (résultats de profil ou d\'entreprise, employeur, client nommé, idées de recherches)');
  verif(!('allowed_domains' in f1.appels[0].tools[0]) && !('allowed_domains' in parametres({ systeme: 's', demande: 'd', maxRecherches: 5, effort: 'high' }).tools[0]),
    'IA : la recherche générale n\'est pas limitée à un domaine');
  const tot = coutTotal({ cout: { usd: 1, recherches: 25, entree: 10, sortie: 2 } }, { cout: { usd: 0.4, recherches: 10, entree: 5, sortie: 1 } }, null);
  verif(proche(tot.usd, 1.4) && tot.recherches === 35 && DOMAINES_LINKEDIN.length === 1, 'IA : coût total des deux passes (c\'est lui que compte le plafond)');
  const cl = consignesLinkedin({ aujourdhui: '2026-12-14', mois: 24, concurrents: C, extra: 'Priorité aux industriels.' });
  verif(cl.demande.includes('2024-12-14') && cl.demande.includes('Bowling de Caen') && cl.demande.includes('Priorité aux industriels.') && /mot pour mot/.test(cl.systeme),
    'IA LinkedIn : période, concurrents, consignes de l\'équipe, garde-fous communs');
  const lignes = [];
  afficherRapport({ robot: 'radar', date: '2026-12-14', sources: {}, ia: { statut: 'ok', cout_eur: 1.2, cout_usd: 1.26, recherches: 35,
    linkedin: { statut: 'ok', elements: 7, gardes: 5, cout_eur: 0.35, recherches: 10, diagnostic: { resultats_web: 90, recherches_vides: 0, erreurs_recherche: {}, blocs_outil: 12, requetes_web: ['secret'] } } } },
    (x) => lignes.push(x));
  const txt = lignes.join('\n');
  verif(/dont LinkedIn : ok · 7 rendus · 5 gardés · coût 0\.35 € \(10 recherches\)/.test(txt) && /90 résultats web/.test(txt) && !txt.includes('secret'),
    'journal : ligne LinkedIn en nombres (jamais les recherches tapées)');
}

// ------------------------------------------------------------------ module IA : requête réelle du SDK (faux fetch, flux SSE simulé)
{
  const reglages = { ...R, ia_actif: true, ia_plafond_mensuel_eur: 30, ia_max_recherches: 12 };
  const texteJson = JSON.stringify({ evenements: [{ societe: 'Legallais', ville: '', date: '2025-12-05', precision: 'jour', lieu: 'Bowling de Caen', activite: 'bowling', participants: 0, url: 'https://www.bowling-de-caen.fr/references', extrait: 'Merci aux équipes de Legallais', date_publication: '', type_source: 'site_concurrent' }] });
  const evenements = [
    { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 25000, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texteJson.slice(0, 40) } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texteJson.slice(40) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3000, input_tokens: 25000, server_tool_use: { web_search_requests: 7 } } },
    { type: 'message_stop' },
  ];
  const sse = evenements.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  let envoye = null;
  const fauxFetch = async (url, init) => {
    envoye = { url: String(url), headers: new Headers(init.headers), corps: JSON.parse(init.body) };
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' } });
  };
  const client = new Anthropic({ apiKey: 'cle-de-test-hors-ligne', fetch: fauxFetch, maxRetries: 0 });
  const r = await rechercher({ client, reglages, aujourdhui: '2026-12-14', concurrents: C });
  const b = envoye.corps;
  verif(/\/v1\/messages(\?beta=true)?$/.test(envoye.url) && b.stream === true && b.model === 'claude-opus-5-5', 'SDK : POST /v1/messages, en flux, modèle claude-opus-5-5');
  verif((envoye.headers.get('anthropic-beta') || '').includes('server-side-fallback-2026-07-01') && !('betas' in b), 'SDK : bêta du repli serveur passée en en-tête');
  verif(b.fallbacks === 'default' && b.thinking.type === 'adaptive' && b.output_config.format.type === 'json_schema' && b.output_config.effort === 'high', 'SDK : repli, réflexion adaptative, sortie structurée');
  verif(b.tools[0].type === 'web_search_20260318' && b.tools[0].max_uses === 12 && b.max_tokens === 32000 && b.cache_control.type === 'ephemeral', 'SDK : recherche web, max_uses du réglage, cache automatique');
  verif(r.elements.length === 1 && r.elements[0].societe === 'Legallais' && r.stop_reason === 'end_turn' && r.modele === 'claude-opus-5-5', 'SDK : flux reconstitué, JSON lu');
  verif(r.cout.recherches === 7 && proche(r.cout.usd, (25000 * 4 + 3000 * 20) / 1e6 + 0.07), `SDK : coût depuis l'usage du flux -> ${r.cout.usd.toFixed(3)} $`);
}

// ------------------------------------------------------------------ assemblage et affichage
{
  const ev = (x) => ({ cle: 'presse:a', source: 'presse', societe: 'ACME', url: 'https://a.test', extrait: 'x', ...x });
  const l = lignesRadar([ev({}), ev({}), ev({ cle: 'presse:b' }), ev({ cle: 'presse:c', url: 'https://c.test' }), ev({ cle: 'presse:d', societe: '' })], construireIndex());
  verif(l.length === 2 && l.map((x) => x.cle).join() === 'presse:a,presse:c', 'assemblage : doublons retirés (même clé ; même page pour la même entreprise), sans entreprise -> rien');
  const sortie = [];
  afficherLignesRadar(l, { detail: false, ci: true }, (m) => sortie.push(m));
  verif(!sortie.join('\n').includes('ACME') && /Lignes du radar : 2/.test(sortie.join('\n')), 'affichage CI : des nombres seulement');
}

console.log(`\n${ok} vérifications réussies, ${ko} en échec`); process.exit(ko ? 1 : 0);
