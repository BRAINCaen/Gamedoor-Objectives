#!/usr/bin/env node
// VEILLE B2B du CRM GAMEDOOR·41 : chaque matin (lundi à vendredi), lit des sources publiques (gratuites, sauf la recherche
// web des opportunités par Claude, plafonnée), en tire des
// signaux commerciaux (entreprise du secteur à qui proposer un team building, et pourquoi maintenant) et les écrit dans
// la table crm_signaux du CRM (Supabase), affichée dans l'onglet 🎯 Assistant.
//
//   node veille.mjs                    passage normal (écrit dans Supabase si les secrets sont là)
//   node veille.mjs --dry-run          essai : lit tout, montre ce qui serait écrit, n'écrit RIEN (ou DRY_RUN=1)
//   node veille.mjs --detail           affiche chaque signal en entier (à garder pour le poste local : noms d'entreprises)
//   node veille.mjs --sources=bodacc,presse   seulement ces sources
//   node veille.mjs --date=2026-12-14  rejouer comme si l'on était ce jour-là
//   node veille.mjs --dry-run --avec-ia     essai AVEC la recherche web des opportunités (payante, mêmes conditions de plafond)
//   node veille.mjs --opportunites-maintenant  lancer la recherche des opportunités même si ce n'est pas son jour
//                                              (ou OPPORTUNITES_MAINTENANT=1)
//
// Secrets : SUPABASE_URL, SUPABASE_SERVICE_KEY (sans eux : réglages par défaut, pas de rapprochement, rien n'est écrit) ;
// ANTHROPIC_API_KEY (opportunités par la recherche web de Claude : sans elle, « non configurée ») ;
// FT_CLIENT_ID, FT_CLIENT_SECRET (API France Travail, facultatifs et éteints par défaut : sinon « non configuré »).
import Anthropic from '@anthropic-ai/sdk';
import { creerStore } from './lib/store.mjs';
import { DEFAUTS_VEILLE, CONCURRENTS, fusionnerReglages } from './lib/reglages.mjs';
import { construireIndex } from './lib/rapprochement.mjs';
import { creerAnnuaire } from './lib/entreprise.mjs';
import { lireBodacc, analyserBodacc, filtrerBodacc } from './lib/sources/bodacc.mjs';
import { lireBoamp, analyserAvisBoamp, depuisJours } from './lib/sources/boamp.mjs';
import { franceTravailConfigure, lireFranceTravail, regrouperOffres } from './lib/sources/france-travail.mjs';
import { lireRss, dedoublonnerArticles, analyserArticle } from './lib/sources/presse.mjs';
import { CATEGORIES, consignesOpportunites, decisionOpportunites, verifierOpportunites, SCHEMA_OPPORTUNITES, passesOpportunites, volumePasse,
  fusionnerPasses } from './lib/sources/opportunites-web.mjs';
import { rechercherJson, coutTotal, DOMAINES_LINKEDIN } from './lib/radar/ia.mjs';
import { compter, completerFait, preparerSignal, selectionner } from './lib/pipeline.mjs';
import { afficherRapport, afficherSignaux, enCI } from './lib/affichage.mjs';
import { isoJour, ajouterJours } from './lib/util.mjs';

const args = process.argv.slice(2);
const option = (nom) => { const a = args.find((x) => x.startsWith(`--${nom}=`)); return a ? a.slice(nom.length + 3) : null; };
const DRY = args.includes('--dry-run') || ['1', 'true', 'oui'].includes(String(process.env.DRY_RUN || '').toLowerCase());
const DETAIL = args.includes('--detail');
const AVEC_IA_EN_ESSAI = args.includes('--avec-ia');
const OPPORTUNITES_MAINTENANT = args.includes('--opportunites-maintenant') || ['1', 'true', 'oui'].includes(String(process.env.OPPORTUNITES_MAINTENANT || '').toLowerCase());
const SEULES = (option('sources') || '').split(',').map((s) => s.trim()).filter(Boolean);
const AUJ = option('date') || isoJour(new Date());
const log = (...m) => console.log(...m);

const TABLES = ['crm_signaux', 'crm_veille_runs', 'crm_reglages'];
const encours = { store: null, runId: null };   // pour fermer le journal si une erreur générale survient

// ---------------------------------------------------------------- sources
async function sourceBodacc({ r, annuaire }) {
  const rows = await lireBodacc({ departements: r.departements, jours: r.bodacc.jours, aujourdhui: AUJ });
  const rep = { lus: rows.length };
  const faits = [];
  for (const row of rows) {
    const f = analyserBodacc(row);
    if (f.ecarte) { compter(rep, f.ecarte); continue; }
    if (!r.bodacc.types.includes(f.type)) { compter(rep, `type ${f.type} désactivé`); continue; }
    const fiche = f.siren ? await annuaire.parSiren(f.siren) : null;
    const v = filtrerBodacc(f, fiche, r);
    if (!v.garder) { compter(rep, v.raison); continue; }
    faits.push(completerFait(f, fiche));
  }
  return { faits, rep };
}

async function sourceBoamp({ r }) {
  const rows = await lireBoamp({ departements: r.boamp.departements, nature: 'APPEL_OFFRE', depuis: depuisJours(AUJ, r.boamp.jours), mots_cles: r.boamp.mots_cles });
  const rep = { lus: rows.length };
  const faits = [];
  for (const row of rows) {
    const f = analyserAvisBoamp(row, r.boamp, AUJ);
    if (f.ecarte) { compter(rep, f.ecarte); continue; }
    faits.push(completerFait(f, null));
  }
  return { faits, rep };
}

/** Fiche de l'annuaire d'une entreprise nommée par la source (nom exact, un seul résultat) ; filtre fermée / opposition. */
async function ficheParNom(f, { r, annuaire, rep, sansOpposition = false }) {
  const dep = /^\d{5}$/.test(f.code_postal || '') ? f.code_postal.slice(0, 2) : r.departements[0];
  const fiche = await annuaire.parNom(f.societe, dep);
  if (fiche && fiche.etat === 'C') { compter(rep, 'entreprise fermée'); return { garder: false }; }
  // Opposition au démarchage : ne vaut pas pour un marché public (l'acheteur demande des offres) ni pour un salon (on y va).
  if (fiche && fiche.opposition && r.exclure_opposition_prospection && !sansOpposition) { compter(rep, 'opposée à la prospection commerciale'); return { garder: false }; }
  return { garder: true, fiche };
}

async function sourceFranceTravail({ r, annuaire }) {
  if (!franceTravailConfigure()) return { faits: [], rep: { statut: 'non configuré', detail: 'secrets FT_CLIENT_ID et FT_CLIENT_SECRET absents' } };
  const { offres, pagesTronquees } = await lireFranceTravail({ departements: r.departements, jours: r.france_travail.jours, aujourdhui: AUJ });
  const g = regrouperOffres(offres, r.france_travail, { aujourdhui: AUJ, jours: r.france_travail.jours });
  const rep = { lus: offres.length, employeurs: g.employeurs, offres_ecartees: g.ecartees, ...(pagesTronquees ? { jours_tronques: pagesTronquees } : {}) };
  const faits = [];
  for (const f of g.faits) {
    const { garder, fiche } = await ficheParNom(f, { r, annuaire, rep });
    if (garder) faits.push(completerFait(f, fiche));
  }
  return { faits, rep };
}

// Opportunités par la recherche web de Claude (pages publiques, sans clé France Travail). Payant : voir opportunites-web.mjs.
async function sourceOpportunitesWeb({ r, annuaire, store }) {
  const ow = r.opportunites_web;
  const opts = { cle: !!process.env.ANTHROPIC_API_KEY, aujourdhui: AUJ, forcer: OPPORTUNITES_MAINTENANT, essai: DRY, avecIa: AVEC_IA_EN_ESSAI, base: !!store };
  // Le coût du mois n'est lu que si tout le reste permet de lancer la recherche.
  const avant = decisionOpportunites(ow, { ...opts, dejaDepense: 0 });
  const dejaDepense = avant.lancer ? Math.round((await store.coutIaDuMois(AUJ, 'veille')) * 100) / 100 : null;
  const d = decisionOpportunites(ow, { ...opts, dejaDepense });
  if (!d.lancer) return { faits: [], rep: { statut: d.statut, ...(dejaDepense !== null ? { deja_depense_eur: dejaDepense } : {}) } };
  const dejaSignales = await store.faitsSignales(`${AUJ.slice(0, 7)}-01`);
  const client = new Anthropic({ timeout: 15 * 60 * 1000, maxRetries: 2 });
  // Recherche générale découpée en passes ciblées (réglage passes, familles de catégories), l'une après l'autre : une
  // passe en panne ne fait pas perdre les autres ; si TOUTES tombent avant d'avoir rien facturé, la source est en erreur.
  const passes = passesOpportunites(ow);
  const volume = volumePasse(ow, passes.length);
  const resultats = [];
  let premiereErreur = null;
  for (const p of passes) {
    const c = consignesOpportunites({ aujourdhui: AUJ, ow, exclus: ow.noms_exclus, dejaSignales, ...(passes.length > 1 ? { passe: p, volume } : {}) });
    try {
      resultats.push({ p, res: await rechercherJson({ client, systeme: c.systeme, demande: c.demande, schema: SCHEMA_OPPORTUNITES, cleListe: 'opportunites', maxRecherches: p.recherches, effort: ow.effort }) });
    } catch (e) {
      premiereErreur = premiereErreur || e;
      resultats.push({ p, res: { erreur: String(e.message || e).slice(0, 200), cout: { usd: 0, recherches: 0, entree: 0, sortie: 0 }, elements: [], requetes: 0 } });
    }
  }
  if (premiereErreur && resultats.every((x) => !x.res.requetes)) throw premiereErreur;
  const res = fusionnerPasses(resultats.map((x) => x.res));
  // Passe LinkedIn (requête à part, limitée à linkedin.com) : une panne ici ne fait pas perdre la recherche générale.
  let li = null;
  if (Number(ow.linkedin_recherches) > 0) {
    const c = consignesOpportunites({ aujourdhui: AUJ, ow, exclus: ow.noms_exclus, dejaSignales, linkedin: true });
    try {
      li = await rechercherJson({ client, systeme: c.systeme, demande: c.demande, schema: SCHEMA_OPPORTUNITES, cleListe: 'opportunites',
        maxRecherches: ow.linkedin_recherches, effort: ow.effort, domaines: DOMAINES_LINKEDIN });
    } catch (e) { li = { erreur: String(e.message || e).slice(0, 200), cout: { usd: 0, recherches: 0, entree: 0, sortie: 0 }, elements: [] }; }
  }
  const total = coutTotal(res, li);
  // Que des nombres : le journal GitHub est public (les noms se lisent dans le CRM). Coût = TOTAL de toutes les passes
  // (c'est ce total que le plafond du mois additionne).
  const rep = {
    ...(res.erreur ? { statut: `erreur : ${res.erreur}` } : {}),
    modele: res.modele, requetes: res.requetes, stop_reason: res.stop_reason, diagnostic: res.diagnostic,
    recherches: total.recherches, jetons_entree: res.cout.entree, jetons_sortie: res.cout.sortie,
    cout_usd: Math.round(total.usd * 100) / 100, cout_eur: Math.round(total.usd * ow.taux_usd_eur * 100) / 100,
    deja_depense_eur: dejaDepense, lus: res.elements.length + (li ? li.elements.length : 0),
  };
  if (passes.length > 1) {
    rep.passes = resultats.map(({ p, res: x }) => ({
      familles: p.familles, categories: p.categories.length, recherches_max: p.recherches, recherches: x.cout.recherches, requetes: x.requetes,
      stop_reason: x.stop_reason || null, cout_eur: Math.round(x.cout.usd * ow.taux_usd_eur * 100) / 100, elements: x.elements.length,
      ...(x.erreur ? { statut: `erreur : ${x.erreur}` } : {}),
    }));
  }
  if (li) {
    rep.linkedin = {
      statut: li.erreur ? `erreur : ${li.erreur}` : 'ok', requetes: li.requetes, stop_reason: li.stop_reason, diagnostic: li.diagnostic,
      recherches: li.cout.recherches, jetons_entree: li.cout.entree, jetons_sortie: li.cout.sortie,
      cout_usd: Math.round(li.cout.usd * 100) / 100, cout_eur: Math.round(li.cout.usd * ow.taux_usd_eur * 100) / 100, elements: li.elements.length,
    };
  }
  const { faits: bruts, rejets } = await verifierOpportunites([...res.elements, ...(li ? li.elements : [])], { ow, aujourdhui: AUJ, concurrents: CONCURRENTS });
  if (rep.linkedin) rep.linkedin.gardes = bruts.filter((f) => /(^|\.)linkedin\.com$/.test((() => { try { return new URL(f.url).hostname; } catch { return ''; } })())).length;
  if (Object.keys(rejets).length) rep.ecartes = { ...rejets };
  rep.par_categorie = bruts.reduce((o, f) => ({ ...o, [f.details.categorie]: (o[f.details.categorie] || 0) + 1 }), {});
  rep.extraits_non_verifiables = bruts.filter((f) => !f.details.extrait_verifie).length;
  const faits = [];
  for (const f of bruts) {
    const { garder, fiche } = await ficheParNom(f, { r, annuaire, rep, sansOpposition: (CATEGORIES[f.details.categorie] || {}).accroche === false });
    if (garder) faits.push(completerFait(f, fiche));
  }
  return { faits, rep };
}

async function sourcePresse({ r, annuaire, index }) {
  const articles = [];
  let erreurs = 0, derniere = null;
  for (const q of r.presse.requetes) {
    try { articles.push(...await lireRss(q, { jours: r.presse.jours })); } catch (e) { erreurs++; derniere = e.message; }
  }
  if (erreurs && erreurs === r.presse.requetes.length) throw new Error(`toutes les requêtes ont échoué (${derniere})`);
  const depuis = ajouterJours(AUJ, -r.presse.jours);
  const uniques = dedoublonnerArticles(articles.filter((a) => a.date && a.date >= depuis));
  const rep = { lus: articles.length, uniques: uniques.length, ...(erreurs ? { erreurs, derniere_erreur: derniere } : {}) };
  const faits = [];
  for (const a of uniques) {
    const f = analyserArticle(a, { motsExclus: r.presse.mots_exclus, index, lieux: r.presse.lieux });
    if (f.ecarte) { compter(rep, f.ecarte); continue; }
    // Un nom écrit dans le titre est complété par l'annuaire seulement si UN établissement actif porte EXACTEMENT ce nom.
    if (f.societe) {
      const { garder, fiche } = await ficheParNom(f, { r, annuaire, rep });
      if (!garder) continue;
      faits.push(completerFait(f, fiche));
    } else faits.push(completerFait(f, null));
  }
  return { faits, rep };
}

const SOURCES = { bodacc: sourceBodacc, boamp: sourceBoamp, france_travail: sourceFranceTravail, opportunites_web: sourceOpportunitesWeb, presse: sourcePresse };

// ---------------------------------------------------------------- passage
async function main() {
  const debut = Date.now();
  const store = creerStore();
  const rapport = { robot: 'veille', date: AUJ, dry_run: DRY, sources: {}, avertissements: [] };
  let ecrire = !DRY && !!store;
  let tablesOk = false;

  log(`Veille B2B du ${AUJ}${DRY ? ' — ESSAI : rien ne sera écrit' : ''}`);
  if (!store) log('Secrets Supabase absents : réglages par défaut, pas de rapprochement avec le CRM, rien n\'est écrit.');
  else {
    const manquantes = await store.tablesAbsentes(TABLES);
    tablesOk = !manquantes.length;
    if (!tablesOk) {
      log(`tables absentes : passer sql/5_assistant_commercial.sql du dépôt Gamedoor-CRM (manquent : ${manquantes.join(', ')}).`);
      log('Le robot continue sans rien écrire, pour montrer ce qu\'il aurait écrit.');
      rapport.avertissements.push(`tables absentes : ${manquantes.join(', ')}`);
      ecrire = false;
    }
  }

  // Réglages (clé « veille » de crm_reglages), fusionnés avec les valeurs par défaut.
  let valeur = null;
  if (store && tablesOk) valeur = await store.lireReglage('veille');
  const { reglages: r, avertissements } = fusionnerReglages(DEFAUTS_VEILLE, valeur);
  rapport.avertissements.push(...avertissements);
  log(valeur ? 'Réglages : clé « veille » de crm_reglages (fusionnée avec les valeurs par défaut).' : 'Réglages : valeurs par défaut.');
  if (!r.actif) {
    log('Veille désactivée par le réglage veille.actif.');
    if (ecrire) { const id = await store.debutRun({ ...rapport, desactivee: true }); await store.finRun(id, { status: 'done', rapport: { ...rapport, desactivee: true }, message: 'veille désactivée (réglage)' }); }
    return 0;
  }

  // Fiches du CRM pour le rapprochement.
  let index = construireIndex([], []);
  if (store) {
    const { prospects, clients, avecSiren } = await store.chargerFiches();
    index = construireIndex(prospects, clients);
    rapport.crm = { prospects: prospects.length, clients: clients.length, siren_prospects: avecSiren };
    log(`CRM : ${prospects.length} prospects, ${clients.length} clients${avecSiren ? '' : ' (colonne prospects.siren absente : rapprochement par nom seulement)'}.`);
  }

  const runId = ecrire ? await store.debutRun({ robot: 'veille', date: AUJ }) : null;
  Object.assign(encours, { store, runId });
  const annuaire = creerAnnuaire();
  const tousFaits = [];
  for (const [nom, fn] of Object.entries(SOURCES)) {
    if (SEULES.length && !SEULES.includes(nom)) continue;
    if (!r.sources[nom]) { rapport.sources[nom] = { statut: 'désactivée (réglage)' }; continue; }
    const t0 = Date.now();
    try {
      const { faits, rep } = await fn({ r, annuaire, index, store: store && tablesOk ? store : null });
      rapport.sources[nom] = { statut: rep.statut || 'ok', ...rep, retenus: faits.length, secondes: Math.round((Date.now() - t0) / 1000) };
      tousFaits.push(...faits);
      log(`${nom} : ${rep.statut || `${rep.lus} lus, ${faits.length} retenus`} (${Math.round((Date.now() - t0) / 1000)} s)`);
    } catch (e) {
      // Une source en panne n'arrête pas les autres.
      rapport.sources[nom] = { statut: 'erreur', erreur: String(e.message || e).slice(0, 300) };
      log(`${nom} : ERREUR ${e.message || e}`);
    }
  }
  rapport.annuaire = annuaire.stats();

  // Signaux : textes, score, rapprochement, sélection.
  const lignes = tousFaits.map((f) => preparerSignal(f, { index, aujourdhui: AUJ, reglages: r }));
  const { gardes, sous_score, au_dela, meme_fait } = selectionner(lignes, { score_min: r.score_min, max_signaux: r.max_signaux, max_presse: r.presse.max_articles });
  rapport.signaux = { prepares: lignes.length, gardes: gardes.length, sous_le_score_min: sous_score.length, au_dela_du_maximum: au_dela.length,
    meme_fait_dans_un_autre_media: meme_fait.length };

  let connues = new Set();
  if (store && tablesOk) connues = await store.clesConnues('crm_signaux', gardes.map((l) => l.cle));
  const nouveaux = gardes.filter((l) => !connues.has(l.cle));
  let ecrits = 0;
  if (ecrire && nouveaux.length) ecrits = await store.inserer('crm_signaux', nouveaux);
  for (const [nom, s] of Object.entries(rapport.sources)) {
    if (s.statut !== 'ok') continue;
    const g = gardes.filter((l) => l.source === nom);
    s.gardes = g.length;
    s.deja_connus = g.filter((l) => connues.has(l.cle)).length;
    s.ecrits = ecrire ? nouveaux.filter((l) => l.source === nom).length : 0;
  }
  rapport.signaux.nouveaux = nouveaux.length;
  rapport.signaux.ecrits = ecrits;
  rapport.secondes = Math.round((Date.now() - debut) / 1000);

  afficherSignaux(DRY || !ecrire ? gardes : nouveaux, { detail: DETAIL, ci: enCI() });
  afficherRapport(rapport);
  const actives = Object.values(rapport.sources).filter((s) => s.statut === 'ok' || s.statut === 'erreur');
  const toutEnPanne = actives.length > 0 && actives.every((s) => s.statut === 'erreur');
  if (ecrire) await store.finRun(runId, { status: toutEnPanne ? 'error' : 'done', rapport, message: `${ecrits} signal(aux) écrit(s)` });
  log('');
  log(ecrire ? `${ecrits} nouveau(x) signal(aux) écrit(s) dans crm_signaux.` : `Rien n'a été écrit (${DRY ? 'essai' : !store ? 'pas de secrets Supabase' : 'tables absentes'}) : ${nouveaux.length} signal(aux) l'auraient été.`);
  return toutEnPanne ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }).catch(async (e) => {
  console.error(`Veille B2B : erreur générale : ${e.stack || e.message || e}`);
  if (encours.store && encours.runId) await encours.store.finRun(encours.runId, { status: 'error', rapport: { robot: 'veille', date: AUJ }, message: String(e.message || e).slice(0, 500) }).catch(() => {});
  process.exitCode = 1;
});
