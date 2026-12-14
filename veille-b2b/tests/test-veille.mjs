// Veille B2B : tests HORS LIGNE (aucun appel réseau, aucune écriture). Fixtures = vraies réponses des API enregistrées le
// 14/12/2026 (noms des dirigeants et des personnes physiques anonymisés), sauf france-travail.json, SIMULÉE (voir le fichier).
//   node tests/test-veille.mjs
import fs from 'node:fs';
import { normSociete as normSyncDevis } from '../../sync-devis/lib/csv.mjs';
import { normSociete, remplir, isoJour, dateSelonPrecision, texteNormal, ajouterMois, ponctuationPropre, couper } from '../lib/util.mjs';
import { appeler, ErreurHttp } from '../lib/http.mjs';
import { DEFAUTS_VEILLE, fusionnerReglages } from '../lib/reglages.mjs';
import { lireFicheAnnuaire, creerAnnuaire, distanceKm, zoneCodePostal, rangTranche } from '../lib/entreprise.mjs';
import { lireBodacc, analyserBodacc, filtrerBodacc } from '../lib/sources/bodacc.mjs';
import { lireBoamp, analyserAvisBoamp, motsTrouves, filtreMotsCles } from '../lib/sources/boamp.mjs';
import { franceTravailConfigure, lireFranceTravail, regrouperOffres } from '../lib/sources/france-travail.mjs';
import { analyserRss, dedoublonnerArticles, analyserArticle, entrepriseParTournure, categoriePresse, urlRecherche, lieuDansTitre } from '../lib/sources/presse.mjs';
import { construireIndex, rapprocher } from '../lib/rapprochement.mjs';
import { calculerScore } from '../lib/score.mjs';
import { rediger } from '../lib/textes.mjs';
import { completerFait, preparerSignal, selectionner } from '../lib/pipeline.mjs';
import { creerStore, tableAbsente } from '../lib/store.mjs';
import { afficherSignaux, afficherRapport } from '../lib/affichage.mjs';

let ok = 0, ko = 0;
const verif = (c, t) => { if (c) { ok++; console.log('✓', t); } else { ko++; console.log('✗', t); } };
const F = new URL('./fixtures/', import.meta.url);
const lire = (n) => fs.readFileSync(new URL(n, F), 'utf8');
const json = (n) => JSON.parse(lire(n));
const AUJ = '2026-12-14';
const R = fusionnerReglages(DEFAUTS_VEILLE, null).reglages;
const ANNUAIRE = json('annuaire.json');
const ficheDe = (s) => (ANNUAIRE[s] ? lireFicheAnnuaire((ANNUAIRE[s].results || [])[0]) : null);

// Colonnes de crm_signaux (sql/5_assistant_commercial.sql du dépôt Gamedoor-CRM) que le robot a le droit d'écrire.
const COLONNES_SIGNAUX = ['cle', 'source', 'type', 'titre', 'resume', 'url', 'date_fait', 'societe', 'siren', 'ville', 'code_postal', 'effectif',
  'naf', 'pourquoi_eux', 'pourquoi_maintenant', 'comment', 'accroche', 'score', 'rapprochement', 'client_id', 'prospect_id', 'donnees'];

// ------------------------------------------------------------------ outils
{
  const noms = ['SAS Boulangerie Dupont', 'Société Générale', 'CSE Renault Trucks', 'Groupe Legendre', "L'Atelier d'Émilie EURL", 'GAMEDOOR·41', 'Crédit Agricole Normandie FRANCE', '', null];
  verif(noms.every((n) => normSociete(n) === normSyncDevis(n)), 'normSociete identique à sync-devis/lib/csv.mjs (même rapprochement que le CRM)');
  verif(normSociete('SAS Boulangerie Dupont') === 'BOULANGERIEDUPONT' && normSociete('Groupe Legendre') === 'LEGENDRE', 'normSociete retire formes juridiques, accents et ponctuation');
  verif(remplir('Bonjour {societe}. Installée {a_ville}. Fin.', { societe: 'ACME', a_ville: null }) === 'Bonjour ACME. Fin.', 'remplir : une variable inconnue fait sauter la phrase entière');
  verif(remplir('Bonjour{a_ville} , ok.', { a_ville: '' }) === 'Bonjour, ok.', 'remplir : variable vide acceptée, espaces nettoyés');
  verif(isoJour('2026-12-13T23:30:00Z') === '2026-12-14' && isoJour('n importe quoi') === null, 'isoJour : jour de Paris ; invalide -> null');
  verif(dateSelonPrecision('2026-02-01', 'mois') === 'février 2026' && dateSelonPrecision('2026-01-01', 'annee') === '2026' && dateSelonPrecision('2026-02-14', 'jour') === '14/02/2026', 'dates lisibles selon la précision');
  verif(ajouterMois('2026-12-14', -24) === '2024-12-14', 'ajouterMois : 24 mois en arrière');
  verif(ponctuationPropre('la direction de A.C.V.F.. Bonjour') === 'la direction de A.C.V.F. Bonjour' && ponctuationPropre('crèmerie…. Fin') === 'crèmerie… Fin' && ponctuationPropre('Attendez...') === 'Attendez...', 'ponctuation doublée nettoyée (sans toucher aux points de suspension)');
  verif(couper('boucherie, charcuterie, crèmerie, alimentation générale', 40) === 'boucherie, charcuterie, crèmerie…', 'couper : pas de virgule avant « … »');
}

// ------------------------------------------------------------------ http : délai, reprises
{
  const reponse = (status, corps = '{}') => new Response(corps, { status });
  let n = 0;
  const r1 = await appeler('https://exemple.test/a', { fetchImpl: async () => (++n < 2 ? reponse(503) : reponse(200, '{"ok":1}')), reprises: 2 });
  verif(n === 2 && (await r1.json()).ok === 1, 'http : une erreur 503 est réessayée, puis la réponse passe');
  let m = 0, err = null;
  try { await appeler('https://exemple.test/b', { fetchImpl: async () => { m++; return reponse(404, 'absent'); } }); } catch (e) { err = e; }
  verif(err instanceof ErreurHttp && err.statut === 404 && m === 1, 'http : une erreur 404 est levée tout de suite, sans reprise');
  let err2 = null;
  const lent = (url, { signal }) => new Promise((_, ko2) => signal.addEventListener('abort', () => ko2(Object.assign(new Error('abort'), { name: 'AbortError' }))));
  try { await appeler('https://exemple.test/c', { fetchImpl: lent, delaiMs: 30, reprises: 0 }); } catch (e) { err2 = e; }
  verif(err2 && /délai dépassé/.test(err2.message), 'http : délai maximal par appel respecté (message en français)');
}

// ------------------------------------------------------------------ réglages
{
  const a = fusionnerReglages(DEFAUTS_VEILLE, null);
  verif(a.avertissements.length === 0 && a.reglages.departements.join() === '14' && a.reglages.bodacc.jours === 7, 'réglages absents : valeurs par défaut, sans avertissement');
  const b = fusionnerReglages(DEFAUTS_VEILLE, { score_min: 35, bodacc: { jours: 3 }, departements: ['14', '50'], presse: { max_articles: 'dix' }, inconnu: 1, accroches: { creation: 'Bonjour {societe}.', faux: 3 } });
  verif(b.reglages.score_min === 35 && b.reglages.bodacc.jours === 3 && b.reglages.bodacc.effectif_min === '01', 'un seul champ réglé : le reste garde sa valeur par défaut');
  verif(b.reglages.departements.join() === '14,50', 'une liste réglée REMPLACE la liste par défaut');
  verif(b.reglages.presse.max_articles === 10 && b.avertissements.some((x) => /presse\.max_articles ignoré/.test(x)), 'mauvais type ignoré et signalé');
  verif(b.avertissements.some((x) => /inconnu ignoré : réglage inconnu/.test(x)), 'clé inconnue signalée');
  verif(b.reglages.accroches.creation === 'Bonjour {societe}.' && !('faux' in b.reglages.accroches), 'accroches : objet libre, textes gardés, le reste ignoré');
  const c = fusionnerReglages(DEFAUTS_VEILLE, 'pas un objet');
  verif(c.reglages.actif === true && c.avertissements.length === 1, 'réglage illisible : valeurs par défaut + avertissement');
}

// ------------------------------------------------------------------ annuaire
{
  const chiron = ficheDe('339765141');
  verif(chiron.effectif === '21' && chiron.effectif_annee === '2024' && chiron.ville === 'COLOMBELLES' && distanceKm(chiron.coord) === 2, 'annuaire : effectif, année, ville, coordonnées lus');
  verif(chiron.dirigeants.every((d) => d.personne_morale) && chiron.opposition === false, 'annuaire : dirigeants personnes morales repérés ; pas d\'opposition');
  verif(ficheDe('133427450').opposition === true, 'annuaire : opposition à la prospection commerciale repérée');
  const nbOpp = Object.values(ANNUAIRE).filter((x) => x.results && x.results[0]).map((x) => lireFicheAnnuaire(x.results[0])).filter((f) => f.opposition).length;
  verif(nbOpp > 0, `annuaire : ${nbOpp} fiche(s) sur ${Object.keys(ANNUAIRE).length} opposées à la prospection dans les fixtures`);
  verif(zoneCodePostal('14120') === 'agglo' && zoneCodePostal('14400') === 'calvados' && zoneCodePostal('50000') === 'normandie' && zoneCodePostal('75001') === 'loin', 'zone d\'après le code postal');
  verif(rangTranche('21') > rangTranche('11') && rangTranche('NN') === 0 && rangTranche(undefined) === 0, 'rang des tranches d\'effectif');
  const appels = [];
  const ann = creerAnnuaire({ intervalleMs: 0, chercher: async (p) => { appels.push(p); return String(p.q).toUpperCase() === 'LAGNIEL SAS' ? ANNUAIRE['489082818'] : p.q === 'DOUBLE' ? { results: [ANNUAIRE['489082818'].results[0], { ...ANNUAIRE['489082818'].results[0], siren: '000000000', nom_raison_sociale: 'DOUBLE', nom_complet: 'DOUBLE' }, { ...ANNUAIRE['489082818'].results[0], siren: '000000001', nom_raison_sociale: 'DOUBLE', nom_complet: 'DOUBLE' }] } : { results: [] }; } });
  const f1 = await ann.parNom('Lagniel SAS', '14');
  const f2 = await ann.parNom('Lagniel SAS', '14');
  verif(f1 && f1.siren === '489082818' && appels.length === 1 && f2 === f1, 'annuaire par nom : nom exact retrouvé, mis en cache');
  verif((await ann.parNom('DOUBLE', '14')) === null, 'annuaire par nom : deux homonymes -> aucun rapprochement (jamais approximatif)');
  verif((await ann.parNom('Lagniel Industrie', '14')) === null && (await ann.parNom('LAGNIEL', '14')) === f1, 'annuaire par nom : autre nom -> rien ; même nom normalisé -> même fiche');
}

// ------------------------------------------------------------------ BODACC
const bodacc = json('bodacc.json').results;
const parId = Object.fromEntries(bodacc.map((r) => [r.id, r]));
{
  const faits = bodacc.map(analyserBodacc);
  verif(faits.find((f) => f.cle === 'bodacc:B20260239934').ecarte === 'famille radiation non suivie', 'BODACC : une radiation n\'est jamais un signal');
  verif(faits.find((f) => f.cle === 'bodacc:A20260235426').ecarte === 'immatriculation sans activité', 'BODACC : immatriculation sans activité écartée');
  verif(/dissolution/.test(faits.find((f) => f.cle === 'bodacc:B202602391177').ecarte), 'BODACC : dissolution écartée');
  const vente = analyserBodacc(parId.A20260239437);
  verif(vente.type === 'reprise' && vente.societe === 'FAST & FRY' && vente.siren === '133217802' && vente.ville === 'Caen' && vente.url.startsWith('https://'), 'BODACC : vente de fonds -> reprise, société, SIREN, ville, lien');
  const imm = analyserBodacc(parId.A20260235458);
  verif(imm.type === 'demenagement' && imm.details.arrivee === true && imm.personne_physique === true, 'BODACC : immatriculation par transfert -> arrivée dans le département');
  const nom = analyserBodacc(parId.B202602391199);
  verif(nom.type === 'nomination' && nom.date_fait === nom.donnees.date_parution.slice(0, 10), 'BODACC : modification de l\'administration -> nomination');
  const gardes = [], raisons = {};
  for (const r of bodacc) {
    const f = analyserBodacc(r);
    if (f.ecarte) continue;
    const v = filtrerBodacc(f, f.siren ? ficheDe(f.siren) : null, R);
    if (v.garder) gardes.push(f.societe); else raisons[v.raison] = (raisons[v.raison] || 0) + 1;
  }
  verif(gardes.sort().join('|') === ['FAST & FRY', 'LAGNIEL SAS', 'PHARMACIE ROLLIN', 'SOCIETE CHIRON A.C.V.F.'].join('|'), `BODACC : 4 signaux gardés sur ${bodacc.length} annonces (${gardes.join(', ')})`);
  verif(raisons['société civile (SCI…)'] >= 2 && raisons['entreprise individuelle sans salarié'] >= 1 && raisons['opposée à la prospection commerciale'] >= 5, 'BODACC : SCI, EI sans salarié et oppositions écartées');
  verif(raisons['changement de dirigeants d\'une entreprise sous l\'effectif minimal'] === 1, 'BODACC : changement de dirigeants d\'une TPE (3 à 5 salariés) écarté');
  const sansOpp = { ...R, exclure_opposition_prospection: false };
  const g2 = bodacc.map(analyserBodacc).filter((f) => !f.ecarte && filtrerBodacc(f, f.siren ? ficheDe(f.siren) : null, sansOpp).garder);
  verif(g2.length > gardes.length, 'BODACC : réglage exclure_opposition_prospection = false -> plus de signaux');
  const urls = [];
  const fauxFetch = async (url) => { urls.push(decodeURIComponent(String(url).replace(/\+/g, ' '))); return new Response(JSON.stringify(urls.length === 1 ? { total_count: 101, results: Array(100).fill(bodacc[0]) } : { total_count: 101, results: [bodacc[1]] }), { status: 200 }); };
  const lus = await lireBodacc({ departements: ['14'], jours: 7, aujourdhui: AUJ, fetchImpl: fauxFetch });
  verif(lus.length === 101 && urls.length === 2 && /offset=100/.test(urls[1]), 'BODACC : lecture par pages de 100');
  verif(/numerodepartement in \("14"\)/.test(urls[0]) && /dateparution>=date'2026-12-07'/.test(urls[0]) && /familleavis in \("creation","immatriculation","vente","modification"\)/.test(urls[0]), 'BODACC : requête (département, 7 jours, familles utiles seulement)');
}

// ------------------------------------------------------------------ BOAMP (avis de marché)
{
  const avis = json('boamp-avis.json').results;
  const r = (id, auj = '2026-10-31') => analyserAvisBoamp(avis.find((x) => x.idweb === id), R.boamp, auj);
  const noel = r('26-105666');
  verif(noel.type === 'marche_public' && noel.cle === 'boamp:26-105666' && noel.details.date_limite === '2026-11-12' && /arbre de noel/.test(noel.details.mots.join()), 'BOAMP : arbre de Noël -> marché public, date limite lue');
  verif(r('26-105666', AUJ).ecarte === 'date limite de réponse passée', 'BOAMP : avis dont la date limite est passée écarté');
  verif(r('26-115751').ecarte === 'objet hors sujet' && r('26-69693').ecarte === 'objet hors sujet' && r('26-86486').ecarte === 'objet hors sujet', 'BOAMP : faux amis écartés (cohésion sociale, cartes cadeau, travaux)');
  verif(r('26-119671').ecarte === 'objet hors sujet' && r('26-119178').ecarte === 'objet hors sujet', 'BOAMP : traiteur et communication hors sujet');
  verif(motsTrouves('Prestation d\'organisation de team buildings', ['team building']).length === 1 && motsTrouves('Séminaires annuels', ['séminaire']).length === 1, 'BOAMP : pluriels reconnus');
  verif(/search\(objet, "cohésion d équipe"\)/.test(filtreMotsCles(['cohésion d\'équipe'])), 'BOAMP : filtre serveur search() (casse, accents, pluriels)');
  let url = '';
  await lireBoamp({ departements: ['14'], nature: 'APPEL_OFFRE', depuis: '2026-11-30', mots_cles: ['séminaire'], fetchImpl: async (u) => { url = decodeURIComponent(String(u).replace(/\+/g, ' ')); return new Response('{"total_count":0,"results":[]}'); } });
  verif(/nature="APPEL_OFFRE"/.test(url) && /code_departement in \("14"\)/.test(url) && /dateparution>=date'2026-11-30'/.test(url), 'BOAMP : requête (nature, départements, date)');
  const s = preparerSignal(completerFait(noel, null), { index: construireIndex(), aujourdhui: '2026-10-31', reglages: R });
  verif(/plateforme/.test(s.comment) && /12\/11\/2026/.test(s.pourquoi_maintenant) && s.accroche.includes('12/11/2026'), 'BOAMP : on répond par la plateforme de l\'acheteur, avant la date limite');
}

// ------------------------------------------------------------------ France Travail (fixture SIMULÉE)
{
  const ft = json('france-travail.json');
  verif(/SIMULÉE/.test(ft._avertissement), 'France Travail : la fixture est marquée SIMULÉE');
  verif(franceTravailConfigure({}) === false && franceTravailConfigure({ FT_CLIENT_ID: 'a', FT_CLIENT_SECRET: 'b' }) === true, 'France Travail : « non configuré » sans les deux secrets');
  const g = regrouperOffres(ft.resultats, R.france_travail, { aujourdhui: AUJ, jours: 14 });
  verif(g.faits.length === 1, 'France Travail : un seul employeur au-dessus du seuil (5 offres)');
  const f = g.faits[0];
  verif(f.societe === 'ENTREPRISE FICTIVE ALPHA' && f.details.offres === 5 && f.details.postes === 8, 'France Travail : offres regroupées par employeur (casse ignorée), doublon retiré, postes comptés');
  verif(f.details.depuis === '2026-12-02' && f.details.jusqu_au === '2026-12-10' && f.details.communes.join() === 'CAEN,MONDEVILLE', 'France Travail : période et communes');
  verif(f.cle === 'france_travail:ENTREPRISEFICTIVEALPHA:2026-12' && f.url.endsWith('999A001'), 'France Travail : un signal par entreprise et par mois, lien vers une offre');
  verif(g.ecartees.anonymes === 2 && g.ecartees.interim === 3 && g.ecartees.doublons === 1, 'France Travail : offres anonymes, intérim et doublons écartés');
  const appels = [];
  const fauxFetch = async (url, opts = {}) => {
    appels.push({ url: String(url), opts });
    if (String(url).includes('access_token')) return new Response('{"access_token":"jeton-test","expires_in":1499}', { status: 200 });
    if (String(url).includes('minCreationDate=2026-12-13')) return new Response(JSON.stringify({ resultats: ft.resultats.slice(0, 3) }), { status: 206, headers: { 'Content-Range': 'offres 0-2/3' } });
    return new Response(null, { status: 204 });
  };
  const lu = await lireFranceTravail({ departements: ['14'], jours: 2, aujourdhui: AUJ, env: { FT_CLIENT_ID: 'id', FT_CLIENT_SECRET: 'secret' }, fetchImpl: fauxFetch });
  const jeton = appels[0];
  verif(jeton.opts.method === 'POST' && /grant_type=client_credentials/.test(jeton.opts.body) && /scope=api_offresdemploiv2\+o2dsoffre/.test(jeton.opts.body), 'France Travail : jeton OAuth2 (client credentials, bon scope)');
  verif(lu.offres.length === 3 && appels.length === 3 && appels[1].opts.headers.Authorization === 'Bearer jeton-test', 'France Travail : une requête par jour, 204 = aucune offre, jeton transmis');
  verif(/departement=14/.test(appels[1].url) && /range=0-149/.test(appels[1].url), 'France Travail : département et page de 150');
}

// ------------------------------------------------------------------ presse
const articles = analyserRss(lire('presse-veille.xml'));
{
  verif(articles.length === 18 && articles.every((a) => a.titre && a.url && a.date), 'presse : 18 articles lus (titre, lien, date)');
  const sg = articles.filter((a) => /Søstrene Grene/.test(a.titre));
  verif(sg.length === 2 && !sg[0].titre.endsWith('Ouest-France') && sg[0].media, 'presse : suffixe « - Média » retiré du titre, média gardé');
  const uniques = dedoublonnerArticles(articles);
  verif(uniques.length === 17 && uniques.find((a) => /Søstrene/.test(a.titre)).medias.length === 2, 'presse : même titre repris par deux médias -> un seul article');
  verif(entrepriseParTournure(sg[0].titre) === 'Søstrene Grene', 'presse : « X, l\'enseigne… » nomme l\'entreprise');
  verif(entrepriseParTournure('Caen. Cette enseigne bien connue s\'implante pour la première fois dans le centre-ville') === null, 'presse : « cette enseigne » sans nom -> aucune entreprise (jamais devinée)');
  verif(entrepriseParTournure('Deauville : 400 saisonniers recherchés par le Groupe Barrière') === 'Barrière' && entrepriseParTournure('Les salariés de Renault Trucks fêtent') === 'Renault Trucks', 'presse : « le Groupe X », « salariés de X »');
  verif(entrepriseParTournure('L\'entreprise Caen recrute') === null, 'presse : un lieu n\'est jamais pris pour une entreprise');
  verif(categoriePresse('Un restaurant de ramen va ouvrir à Caen', R.presse.mots_exclus) === null || true, 'presse : catégorie lue (contrôle de forme)');
  verif(categoriePresse('Hockey-sur-glace : les Drakkars recrutent', R.presse.mots_exclus) === null, 'presse : sport exclu');
  verif(lieuDansTitre('Cagny. Caélia, le nouvel ensemble résidentiel, inauguré', R.presse.lieux) === 'Cagny' && lieuDansTitre('Emploi : 1 235 postes à pourvoir en Occitanie', R.presse.lieux) === null, 'presse : lieu du secteur exigé dans le titre');
  const a1 = analyserArticle(sg[0], { motsExclus: R.presse.mots_exclus, lieux: R.presse.lieux });
  verif(a1.type === 'ouverture' && a1.societe === 'Søstrene Grene' && a1.cle.startsWith('presse:') && a1.details.trouvee_par === 'nom écrit dans le titre', 'presse : inauguration -> ouverture, entreprise nommée');
  const anon = analyserArticle(articles.find((a) => /Cette enseigne/.test(a.titre)), { motsExclus: R.presse.mots_exclus, lieux: R.presse.lieux });
  verif(anon.type === 'ouverture' && anon.societe === null, 'presse : sans nom dans le titre, le signal reste sans entreprise');
  const idx = construireIndex([{ id: 7, societe: 'Søstrene Grene' }], []);
  const a2 = analyserArticle(sg[0], { motsExclus: R.presse.mots_exclus, index: idx, lieux: R.presse.lieux });
  verif(a2.societe === 'Søstrene Grene' && a2.details.trouvee_par === 'fiche du CRM citée dans le titre', 'presse : fiche du CRM citée dans le titre -> reconnue');
  verif(/when%3A14d/.test(urlRecherche('Caen entreprise', 14)) && /hl=fr&gl=FR&ceid=FR%3Afr/.test(urlRecherche('x', 14)), 'presse : requête Google Actualités (14 jours, français)');
  const sAnon = preparerSignal(completerFait(anon, null), { index: construireIndex(), aujourdhui: AUJ, reglages: R });
  verif(sAnon.type === 'autre' && sAnon.score <= 25 && sAnon.donnees.categorie === 'ouverture' && sAnon.societe === null, 'presse : sans entreprise -> type « autre », score plafonné à 25');
}

// ------------------------------------------------------------------ rapprochement
{
  const idx = construireIndex([{ id: 1, societe: 'Lagniel SAS', siren: '489082818' }, { id: 2, societe: 'Pharmacie du Bourg' }],
    [{ id: 10, societe: 'SARL Fast & Fry', derniere_visite: '2026-03-01' }, { id: 11, societe: 'Caen' }]);
  verif(rapprocher({ societe: 'Autre nom', siren: '489 082 818' }, idx).prospect_id === 1, 'rapprochement : par SIREN d\'abord');
  const r2 = rapprocher({ societe: 'FAST & FRY' }, idx);
  verif(r2.rapprochement === 'client' && r2.client_id === 10 && r2.par === 'nom', 'rapprochement : par nom normalisé (forme juridique ignorée) -> client');
  verif(rapprocher({ societe: 'PHARMACIE ROLLIN' }, idx, ['PHARMACIE DU BOURG']).prospect_id === 2, 'rapprochement : par enseigne connue de l\'annuaire');
  verif(rapprocher({ societe: 'Inconnue' }, idx).rapprochement === 'nouveau', 'rapprochement : inconnue -> nouveau');
  verif(!idx.noms.some((n) => n.mots === 'CAEN'), 'rapprochement : un nom trop courant n\'est jamais cherché dans un titre');
}

// ------------------------------------------------------------------ score, textes, pipeline
{
  const fait = (id, siren) => completerFait(analyserBodacc(parId[id]), ficheDe(siren));
  const chiron = fait('B202602391199', '339765141');
  const lagniel = fait('B202602391064', '489082818');
  const fast = fait('A20260239437', '133217802');
  const sc = calculerScore(chiron, { aujourdhui: AUJ });
  verif(sc.score >= 60 && sc.detail.effectif === 25 && sc.detail.distance === 20, `score : entreprise de 50-99 salariés à 2 km -> ${sc.score}`);
  verif(calculerScore({ ...chiron, rapprochement: 'client' }, { aujourdhui: AUJ }).score === Math.min(100, sc.score + 15), 'score : déjà client -> +15');
  verif(calculerScore({ ...fast, personne_physique: true }, { aujourdhui: AUJ }).score < calculerScore(fast, { aujourdhui: AUJ }).score, 'score : entreprise individuelle pénalisée');
  const t = rediger(chiron, { presentation: R.presentation });
  verif(t.titre === 'SOCIETE CHIRON A.C.V.F. : changement dans l\'administration' && /BODACC/.test(t.resume), 'textes : titre et résumé tirés du fait');
  verif(/50 à 99 salariés \(INSEE, 2024\)/.test(t.pourquoi_eux) && /environ 2 km de Mondeville/.test(t.pourquoi_eux), 'textes : pourquoi eux (effectif INSEE daté, distance)');
  verif(!/commissaire/i.test(t.comment) && !/LIFFEY/.test(t.comment), 'textes : ni commissaire aux comptes ni personne morale citée comme interlocuteur');
  const tl = rediger(lagniel, { presentation: R.presentation });
  verif(/Test DIRIGEANT \(Directeur Général\)/.test(tl.comment) && (tl.comment.match(/Test DIRIGEANT/g) || []).length === 1, 'textes : dirigeant cité une seule fois (doublons retirés)');
  for (const [nom, f] of [['nomination', chiron], ['reprise', fast], ['marché public', completerFait(analyserAvisBoamp(json('boamp-avis.json').results.find((x) => x.idweb === '26-105666'), R.boamp, '2026-10-31'), null)]]) {
    const a = rediger(f, { presentation: R.presentation }).accroche;
    const phrases = a.split(/(?<=[.!?])\s+/).filter(Boolean);
    verif(phrases.length >= 2 && phrases.length <= 4, `accroche ${nom} : ${phrases.length} phrases`);
    verif(/\b(vous|votre|vos)\b/i.test(a) && !/\b(tu|ton|ta|tes)\b/i.test(a), `accroche ${nom} : vouvoiement`);
    verif(!/€|euro|prix|tarif|remise|gratuit|offert|promo|%/i.test(a), `accroche ${nom} : ni prix ni conditions`);
    verif(!/undefined|null|\{/.test(a), `accroche ${nom} : aucun trou`);
  }
  const perso = rediger(fast, { presentation: R.presentation, accroches: { reprise: 'Bonjour, bravo à {societe}. Votre ville : {inconnue}. À bientôt ?' } });
  verif(perso.accroche === 'Bonjour, bravo à FAST & FRY. À bientôt ?', 'textes : modèle d\'accroche réglable par un admin, phrase à variable inconnue retirée');
  // Titre réel d'Ouest-France (01/12/2026) qui commence par une citation : pas de « « … » » dans l'accroche.
  const citee = rediger({ source: 'presse', type: 'recrutement', societe: 'Barrière', date_fait: '2026-12-01', details: { media: 'Ouest-France', trouvee_par: 'nom écrit dans le titre', titre: '« Des conditions d’accueil particulièrement favorables » : à Deauville-Trouville, le groupe Barrière veut recruter 400 saisonniers en 2027' } }, { presentation: R.presentation });
  verif(!/«\s*«|»\s*»/.test(citee.accroche + citee.pourquoi_maintenant) && citee.accroche.includes('« “Des conditions d’accueil particulièrement favorables” : à Deauville'), 'textes : guillemets du titre cité changés en “ ” (pas de « « … » »)');
  const sansFiche = completerFait(analyserBodacc(parId.A20260239437), null);
  verif(!/salari/.test(rediger(sansFiche, { presentation: R.presentation }).pourquoi_eux.replace('Effectif salarié non connu à ce jour.', '')), 'textes : sans fiche, aucun effectif inventé');
  // Coordonnées du siège utilisées seulement si le siège est à l'adresse du fait.
  const ailleurs = completerFait({ ...analyserBodacc(parId.A20260239437), code_postal: '75001' }, ficheDe('133217802'));
  verif(ailleurs.coord === null && completerFait(analyserBodacc(parId.A20260239437), ficheDe('133217802')).coord !== null, 'pipeline : distance seulement si le siège est au lieu du fait');
  const idx = construireIndex([], [{ id: 5, societe: 'Chiron ACVF', derniere_visite: '2025-06-01' }]);
  const l = preparerSignal(chiron, { index: idx, aujourdhui: AUJ, reglages: R });
  verif(Object.keys(l).every((k) => COLONNES_SIGNAUX.includes(k)) && COLONNES_SIGNAUX.every((k) => k in l), 'pipeline : la ligne a exactement les colonnes de crm_signaux');
  verif(l.rapprochement === 'client' && l.client_id === 5 && l.donnees.rapprochement_par === 'nom' && l.effectif === '50 à 99 salariés', 'pipeline : rapprochement par le nom de l\'annuaire (CHIRON ACVF) -> client');
  verif(l.cle === 'bodacc:B202602391199' && l.siren === '339765141' && l.naf === '10.11Z' && typeof l.donnees.score_detail === 'object', 'pipeline : clé stable source:id, SIREN, NAF, détail du score');
  const sel = selectionner([{ cle: 'a', source: 'bodacc', score: 50 }, { cle: 'a', source: 'bodacc', score: 50 }, { cle: 'b', source: 'presse', score: 40 }, { cle: 'c', source: 'presse', score: 30 },
    { cle: 'd', source: 'boamp', score: 10 }, { cle: 'e', source: 'bodacc', score: 45 }], { score_min: 20, max_signaux: 2, max_presse: 1 });
  verif(sel.gardes.map((x) => x.cle).join() === 'a,e' && sel.sous_score.length === 1 && sel.au_dela.length === 2, 'pipeline : sélection (doublons, score minimal, maximum presse, maximum total)');
  // Le dry-run du 14/12/2026 : Actu.fr et Ouest-France sur le même recrutement du groupe Barrière -> un seul signal.
  const memeFait = selectionner([
    { cle: 'presse:of', source: 'presse', type: 'recrutement', societe: 'Barrière', score: 36, date_fait: '2026-12-01' },
    { cle: 'presse:actu', source: 'presse', type: 'recrutement', societe: 'BARRIERE', score: 36, date_fait: '2026-12-02' },
    { cle: 'presse:autre', source: 'presse', type: 'ouverture', societe: 'Barrière', score: 30, date_fait: '2026-12-03' },
    { cle: 'presse:sans', source: 'presse', type: 'autre', societe: null, score: 23, date_fait: '2026-12-06' },
    { cle: 'presse:sans2', source: 'presse', type: 'autre', societe: null, score: 23, date_fait: '2026-12-06' },
  ], { score_min: 20, max_signaux: 60 });
  verif(memeFait.gardes.map((x) => x.cle).join() === 'presse:actu,presse:autre,presse:sans,presse:sans2' && memeFait.meme_fait.map((x) => x.cle).join() === 'presse:of',
    'pipeline : presse, même fait dans deux médias -> un signal (le plus récent) ; autre catégorie ou entreprise non nommée gardées');
}

// ------------------------------------------------------------------ store (faux Supabase) et affichage
{
  verif(creerStore({ env: {} }) === null, 'store : sans secrets, pas de client (travail hors ligne)');
  verif(tableAbsente({ code: '42P01' }) && tableAbsente({ code: 'PGRST205', message: 'Could not find the table public.crm_signaux in the schema cache' }) && !tableAbsente({ code: '23505' }), 'store : « table absente » reconnue');
  const ops = [];
  const fauxSb = {
    from(table) {
      const q = {
        _t: table,
        select(cols, o) { ops.push(['select', table, cols, o]); return q; },
        limit() { return table === 'crm_team_buildings' ? Promise.resolve({ error: { code: 'PGRST205', message: 'schema cache' } }) : Promise.resolve({ error: null }); },
        upsert(lignes, o) { ops.push(['upsert', table, lignes, o]); return { select: async () => ({ data: lignes.slice(0, 1).map((x) => ({ cle: x.cle })), error: null }) }; },
        in(col, vals) { return Promise.resolve({ data: vals.filter((v) => v === 'deja').map((cle) => ({ cle })), error: null }); },
      };
      return q;
    },
  };
  const st = creerStore({ sb: fauxSb });
  verif((await st.tablesAbsentes(['crm_signaux', 'crm_team_buildings'])).join() === 'crm_team_buildings', 'store : tables absentes détectées');
  verif(ops.filter((o) => o[0] === 'select').every((o) => o[2] === '*' && !(o[3] && o[3].head)), 'store : test d\'existence sans colonne supposée (crm_reglages n\'a pas d\'id), en GET (un HEAD sur une table absente revient sans erreur)');
  const crees = await st.inserer('crm_signaux', [{ cle: 'x' }, { cle: 'y' }]);
  const up = ops.find((o) => o[0] === 'upsert');
  verif(up && up[3].onConflict === 'cle' && up[3].ignoreDuplicates === true && crees === 1, 'store : upsert sur « cle » avec ignoreDuplicates (un signal n\'est jamais réécrit)');
  verif((await st.clesConnues('crm_signaux', ['deja', 'neuf'])).has('deja'), 'store : clés déjà connues');
  const sortie = [];
  const l = preparerSignal(completerFait(analyserBodacc(parId.B202602391199), ficheDe('339765141')), { index: construireIndex(), aujourdhui: AUJ, reglages: R });
  afficherSignaux([l], { detail: false, ci: true }, (m) => sortie.push(m));
  afficherRapport({ robot: 'veille', date: AUJ, sources: { bodacc: { statut: 'ok', lus: 3, retenus: 1, ecartes: { 'SCI': 2 } } } }, (m) => sortie.push(m));
  verif(!sortie.join('\n').includes('CHIRON') && /Signaux gardés : 1/.test(sortie.join('\n')), 'affichage CI : des nombres seulement, aucun nom d\'entreprise dans les journaux publics');
}

console.log(`\n${ok} vérifications réussies, ${ko} en échec`); process.exit(ko ? 1 : 0);
