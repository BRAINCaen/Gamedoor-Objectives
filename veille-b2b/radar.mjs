#!/usr/bin/env node
// RADAR TEAM BUILDING du CRM GAMEDOOR·41 (chaque lundi) : qui, dans le secteur, a fait un team building, un séminaire ou
// une sortie d'équipe, OÙ (chez quel prestataire), QUAND, et d'après quelle source — sur 24 mois — pour démarcher AVANT
// la même période l'année suivante. Écrit dans la table crm_team_buildings du CRM.
//
// Règle d'or : pas de source = pas de ligne ; jamais de nom d'entreprise deviné ; l'extrait est la phrase de la source.
//
//   node radar.mjs                       passage normal
//   node radar.mjs --dry-run             essai : n'écrit RIEN (ou DRY_RUN=1) ; la recherche IA n'est pas lancée
//   node radar.mjs --dry-run --avec-ia   essai AVEC la recherche IA (payante : mêmes conditions de réglage et de plafond)
//   node radar.mjs --detail              affiche chaque ligne (poste local seulement : noms d'entreprises)
//   node radar.mjs --sources=presse,boamp,devis_perdus,ia
//
// Secrets : SUPABASE_URL, SUPABASE_SERVICE_KEY ; ANTHROPIC_API_KEY (facultatif : recherche web par Claude, qui exige AUSSI
// le réglage radar.ia_actif = true et un plafond mensuel radar.ia_plafond_mensuel_eur > 0).
import Anthropic from '@anthropic-ai/sdk';
import { creerStore } from './lib/store.mjs';
import { DEFAUTS_RADAR, fusionnerReglages } from './lib/reglages.mjs';
import { construireIndex, rapprocher } from './lib/rapprochement.mjs';
import { lireBoamp, depuisMois } from './lib/sources/boamp.mjs';
import { lireRss, dedoublonnerArticles } from './lib/sources/presse.mjs';
import { requetesRadar, analyserArticleRadar, analyserAttribution, analyserDevisPerdu } from './lib/radar/sources.mjs';
import { rechercher, rechercherLinkedin, coutTotal, verifierElements, decisionIa } from './lib/radar/ia.mjs';
import { compter, lignesRadar } from './lib/pipeline.mjs';
import { afficherRapport, afficherLignesRadar, enCI } from './lib/affichage.mjs';
import { isoJour, ajouterMois } from './lib/util.mjs';

const args = process.argv.slice(2);
const option = (nom) => { const a = args.find((x) => x.startsWith(`--${nom}=`)); return a ? a.slice(nom.length + 3) : null; };
const DRY = args.includes('--dry-run') || ['1', 'true', 'oui'].includes(String(process.env.DRY_RUN || '').toLowerCase());
const AVEC_IA_EN_ESSAI = args.includes('--avec-ia');
const DETAIL = args.includes('--detail');
const SEULES = (option('sources') || '').split(',').map((s) => s.trim()).filter(Boolean);
const AUJ = option('date') || isoJour(new Date());
const log = (...m) => console.log(...m);

const TABLES = ['crm_team_buildings', 'crm_veille_runs', 'crm_reglages'];
const encours = { store: null, runId: null };

// ---------------------------------------------------------------- sources sans IA
async function sourcePresse({ r, index }) {
  const jours = Math.round(r.mois * 30.44);           // when:730d pour 24 mois (vérifié)
  const requetes = requetesRadar(r);
  const articles = [];
  let erreurs = 0, derniere = null;
  for (const q of requetes) {
    try { articles.push(...(await lireRss(q.requete, { jours })).map((a) => ({ ...a, requete: q.requete }))); } catch (e) { erreurs++; derniere = e.message; }
  }
  if (erreurs && erreurs === requetes.length) throw new Error(`toutes les requêtes ont échoué (${derniere})`);
  const uniques = dedoublonnerArticles(articles);      // même lien, ou même titre repris par plusieurs médias
  const rep = { requetes: requetes.length, lus: articles.length, uniques: uniques.length, ...(erreurs ? { erreurs, derniere_erreur: derniere } : {}) };
  const evenements = [];
  for (const a of uniques) {
    const ev = analyserArticleRadar(a, { index, concurrents: r.concurrents });
    if (ev.ecarte) { compter(rep, ev.ecarte); continue; }
    evenements.push(ev);
  }
  return { evenements, rep };
}

async function sourceBoamp({ r }) {
  const rows = await lireBoamp({ departements: r.boamp.departements, nature: 'ATTRIBUTION', depuis: depuisMois(AUJ, r.mois), mots_cles: r.boamp.mots_cles });
  const rep = { lus: rows.length };
  const evenements = [];
  for (const row of rows) {
    const ev = analyserAttribution(row, r.boamp, r.concurrents);
    if (ev.ecarte) { compter(rep, ev.ecarte); continue; }
    evenements.push(ev);
  }
  return { evenements, rep };
}

async function sourceDevisPerdus({ r, store, index }) {
  if (!store) return { evenements: [], rep: { statut: 'non disponible (secrets Supabase absents)' } };
  // Événements prévus des 24 derniers mois et des 12 prochains : une demande non conclue pour une date à venir compte aussi.
  const rows = await store.lireDevisPerdus(r.devis_perdus.statuts, depuisMois(AUJ, r.mois), ajouterMois(AUJ, 12));
  const rep = { lus: rows.length };
  const evenements = [];
  for (const d of rows) {
    const ev = analyserDevisPerdu(d, rapprocher({ societe: d.societe }, index));
    if (ev.ecarte) { compter(rep, ev.ecarte); continue; }
    evenements.push(ev);
  }
  return { evenements, rep };
}

// ---------------------------------------------------------------- recherche IA (désactivée par défaut)
async function sourceIa({ r, store }) {
  const ia = { statut: null };
  const cle = !!process.env.ANTHROPIC_API_KEY;
  // Le coût du mois n'est lu que si tout le reste permet de lancer la recherche.
  const avant = decisionIa(r, { cle, essai: DRY, avecIa: AVEC_IA_EN_ESSAI, base: !!store, dejaDepense: 0 });
  const dejaDepense = avant.lancer ? Math.round((await store.coutIaDuMois(AUJ)) * 100) / 100 : null;
  const d = decisionIa(r, { cle, essai: DRY, avecIa: AVEC_IA_EN_ESSAI, base: !!store, dejaDepense });
  if (!d.lancer) return { evenements: [], ia: { statut: d.statut, ...(dejaDepense !== null ? { deja_depense_eur: dejaDepense } : {}) } };
  const client = new Anthropic({ timeout: 15 * 60 * 1000, maxRetries: 2 });
  const urlsConnues = await store.urlsRadar(80);
  const res = await rechercher({ client, reglages: r, aujourdhui: AUJ, concurrents: r.concurrents, urlsConnues });
  // Passe LinkedIn (requête à part, limitée à linkedin.com) : une panne ici ne fait pas perdre la recherche générale.
  let li = null;
  if (Number(r.ia_linkedin_recherches) > 0) {
    try { li = await rechercherLinkedin({ client, reglages: r, aujourdhui: AUJ, concurrents: r.concurrents }); }
    catch (e) { li = { erreur: String(e.message || e).slice(0, 200), cout: { usd: 0, recherches: 0, entree: 0, sortie: 0 }, elements: [] }; }
  }
  const total = coutTotal(res, li);
  Object.assign(ia, {
    statut: res.erreur ? `erreur : ${res.erreur}` : 'ok',
    modele: res.modele, requetes: res.requetes, stop_reason: res.stop_reason, sortie_structuree: !res.sans_format, diagnostic: res.diagnostic,
    // Coût et recherches : TOTAL des deux passes (c'est ce total que le plafond du mois additionne).
    recherches: total.recherches, jetons_entree: res.cout.entree, jetons_sortie: res.cout.sortie,
    cout_usd: Math.round(total.usd * 100) / 100, cout_eur: Math.round(total.usd * r.ia_taux_usd_eur * 100) / 100,
    // Éléments rendus par les DEUX passes (la ligne « N retenus sur M » du journal compare les mêmes ensembles).
    deja_depense_eur: dejaDepense, elements: res.elements.length + (li ? li.elements.length : 0),
  });
  if (li) {
    ia.linkedin = {
      statut: li.erreur ? `erreur : ${li.erreur}` : 'ok', requetes: li.requetes, stop_reason: li.stop_reason, diagnostic: li.diagnostic,
      recherches: li.cout.recherches, jetons_entree: li.cout.entree, jetons_sortie: li.cout.sortie,
      cout_usd: Math.round(li.cout.usd * 100) / 100, cout_eur: Math.round(li.cout.usd * r.ia_taux_usd_eur * 100) / 100, elements: li.elements.length,
    };
  }
  const { evenements, rejets } = await verifierElements([...res.elements, ...(li ? li.elements : [])], {
    concurrents: r.concurrents, aujourdhui: AUJ, ages: { ...(res.ages || {}), ...((li && li.ages) || {}) },
  });
  if (ia.linkedin) ia.linkedin.gardes = evenements.filter((e) => e.source === 'linkedin').length;
  ia.verifies = evenements.length;
  ia.rejets = rejets;
  ia.extraits_non_verifiables = evenements.filter((e) => !e.donnees.extrait_verifie).length;
  return { evenements, ia };
}

const SOURCES = { presse: sourcePresse, boamp: sourceBoamp, devis_perdus: sourceDevisPerdus };

// ---------------------------------------------------------------- passage
async function main() {
  const debut = Date.now();
  const store = creerStore();
  const rapport = { robot: 'radar', date: AUJ, dry_run: DRY, sources: {}, avertissements: [] };
  let ecrire = !DRY && !!store;
  let tablesOk = false;

  log(`Radar team building du ${AUJ}${DRY ? ' — ESSAI : rien ne sera écrit' : ''}`);
  if (!store) log('Secrets Supabase absents : réglages par défaut, sans rapprochement ni devis perdus, rien n\'est écrit.');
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

  let valeur = null;
  if (store && tablesOk) valeur = await store.lireReglage('radar');
  const { reglages: r, avertissements } = fusionnerReglages(DEFAUTS_RADAR, valeur);
  rapport.avertissements.push(...avertissements);
  log(valeur ? 'Réglages : clé « radar » de crm_reglages (fusionnée avec les valeurs par défaut).' : 'Réglages : valeurs par défaut.');
  if (!r.actif) {
    log('Radar désactivé par le réglage radar.actif.');
    if (ecrire) { const id = await store.debutRun({ ...rapport, desactive: true }); await store.finRun(id, { status: 'done', rapport: { ...rapport, desactive: true }, message: 'radar désactivé (réglage)' }); }
    return 0;
  }

  let index = construireIndex([], []);
  if (store) {
    const { prospects, clients } = await store.chargerFiches();
    index = construireIndex(prospects, clients);
    rapport.crm = { prospects: prospects.length, clients: clients.length };
    log(`CRM : ${prospects.length} prospects, ${clients.length} clients.`);
  }

  const runId = ecrire ? await store.debutRun({ robot: 'radar', date: AUJ }) : null;
  Object.assign(encours, { store, runId });
  const evenements = [];
  for (const [nom, fn] of Object.entries(SOURCES)) {
    if (SEULES.length && !SEULES.includes(nom)) continue;
    if (!r.sources[nom]) { rapport.sources[nom] = { statut: 'désactivée (réglage)' }; continue; }
    const t0 = Date.now();
    try {
      const { evenements: evs, rep } = await fn({ r, store, index });
      rapport.sources[nom] = { statut: rep.statut || 'ok', ...rep, retenus: evs.length, secondes: Math.round((Date.now() - t0) / 1000) };
      evenements.push(...evs);
      log(`${nom} : ${rep.statut || `${rep.lus} lus, ${evs.length} retenus`} (${Math.round((Date.now() - t0) / 1000)} s)`);
    } catch (e) {
      rapport.sources[nom] = { statut: 'erreur', erreur: String(e.message || e).slice(0, 300) };
      log(`${nom} : ERREUR ${e.message || e}`);
    }
  }
  if (!SEULES.length || SEULES.includes('ia')) {
    try {
      const { evenements: evs, ia } = await sourceIa({ r, store: store && tablesOk ? store : null });
      rapport.ia = ia;
      evenements.push(...evs);
      log(`ia : ${ia.statut}${ia.cout_eur !== undefined ? ` — ${ia.verifies} retenus sur ${ia.elements}, coût ${ia.cout_eur} €` : ''}`);
    } catch (e) {
      rapport.ia = { statut: `erreur : ${String(e.message || e).slice(0, 300)}` };
      log(`ia : ERREUR ${e.message || e}`);
    }
  }

  const lignes = lignesRadar(evenements, index);
  let connues = new Set();
  if (store && tablesOk) connues = await store.clesConnues('crm_team_buildings', lignes.map((l) => l.cle));
  const nouvelles = lignes.filter((l) => !connues.has(l.cle));
  let ecrits = 0;
  if (ecrire && nouvelles.length) ecrits = await store.inserer('crm_team_buildings', nouvelles);
  const parSource = (src) => (nom) => (nom === 'devis_perdus' ? src === 'devis_perdu' : src === nom);
  for (const [nom, s] of Object.entries(rapport.sources)) {
    if (s.statut !== 'ok') continue;
    const l = lignes.filter((x) => parSource(x.source)(nom));
    s.gardes = l.length;
    s.deja_connus = l.filter((x) => connues.has(x.cle)).length;
    s.ecrits = ecrire ? nouvelles.filter((x) => parSource(x.source)(nom)).length : 0;
  }
  rapport.lignes = { total: lignes.length, nouvelles: nouvelles.length, ecrites: ecrits };
  rapport.secondes = Math.round((Date.now() - debut) / 1000);

  afficherLignesRadar(DRY || !ecrire ? lignes : nouvelles, { detail: DETAIL, ci: enCI() });
  afficherRapport(rapport);
  const actives = Object.values(rapport.sources).filter((s) => s.statut === 'ok' || s.statut === 'erreur');
  const toutEnPanne = actives.length > 0 && actives.every((s) => s.statut === 'erreur');
  if (ecrire) await store.finRun(runId, { status: toutEnPanne ? 'error' : 'done', rapport, message: `radar : ${ecrits} ligne(s) écrite(s)` });
  log('');
  log(ecrire ? `${ecrits} nouvelle(s) ligne(s) écrite(s) dans crm_team_buildings.` : `Rien n'a été écrit (${DRY ? 'essai' : !store ? 'pas de secrets Supabase' : 'tables absentes'}) : ${nouvelles.length} ligne(s) l'auraient été.`);
  return toutEnPanne ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }).catch(async (e) => {
  console.error(`Radar team building : erreur générale : ${e.stack || e.message || e}`);
  if (encours.store && encours.runId) await encours.store.finRun(encours.runId, { status: 'error', rapport: { robot: 'radar', date: AUJ }, message: String(e.message || e).slice(0, 500) }).catch(() => {});
  process.exitCode = 1;
});
