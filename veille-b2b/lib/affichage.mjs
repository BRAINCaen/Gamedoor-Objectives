// Affichage du robot dans la console. Les journaux GitHub Actions d'un dépôt public sont lisibles par tous : en CI, on
// n'affiche QUE des nombres (par source, par type, par score) ; le détail (noms, textes, extraits) seulement en local,
// avec --detail. Les signaux eux-mêmes se lisent dans le CRM.
import { dateSelonPrecision, couper } from './util.mjs';

export const enCI = (env = process.env) => env.GITHUB_ACTIONS === 'true' || env.CI === 'true';

const ligneSource = (nom, s) => {
  if (s.statut && s.statut !== 'ok') return `  ${nom.padEnd(15)} ${s.statut}${s.erreur ? ` : ${s.erreur}` : ''}`;
  const morceaux = [`lus ${s.lus ?? 0}`, `retenus ${s.retenus ?? 0}`];
  if (s.gardes !== undefined) morceaux.push(`gardés ${s.gardes}`);
  if (s.deja_connus !== undefined) morceaux.push(`déjà connus ${s.deja_connus}`);
  if (s.ecrits !== undefined) morceaux.push(`écrits ${s.ecrits}`);
  if (s.erreurs) morceaux.push(`erreurs ${s.erreurs}`);
  return `  ${nom.padEnd(15)} ${morceaux.join(' · ')}`;
};

/** Diagnostic d'une recherche IA, en nombres (jamais les recherches tapées : elles restent dans le rapport privé). */
export function ligneDiagnostic(x) {
  const d = x && x.diagnostic;
  if (!d) return '';
  const err = Object.entries(d.erreurs_recherche || {}).map(([k, n]) => `${k} ${n}`).join(', ');
  return `fin ${x.stop_reason || '?'} · ${x.requetes ?? '?'} requête(s) · ${d.resultats_web} résultats web, ${d.recherches_vides} recherche(s) vide(s)${err ? `, erreurs : ${err}` : ''}`
    + ` · ${d.blocs_outil} appels d'outil · réponse ${d.texte_car ?? 0} car. · jetons ${x.jetons_entree ?? '?'} lus / ${x.jetons_sortie ?? '?'} écrits`;
}

/** Passe LinkedIn (radar : rapport.ia.linkedin ; veille : sources.opportunites_web.linkedin), en nombres. */
function ligneLinkedin(li, log) {
  if (!li) return;
  log(`  ${''.padEnd(15)} dont LinkedIn : ${li.statut} · ${li.elements ?? 0} rendus · ${li.gardes ?? 0} gardés · coût ${li.cout_eur} € (${li.recherches} recherches)`);
  if (li.diagnostic) log(`  ${''.padEnd(15)}   ${ligneDiagnostic(li)}`);
}

/** Résumé du rapport (nombres seulement : sans risque en CI). */
export function afficherRapport(rapport, log = console.log) {
  log('');
  log(`Rapport par source (${rapport.robot}, ${rapport.date}${rapport.dry_run ? ', essai sans écriture' : ''}) :`);
  for (const [nom, s] of Object.entries(rapport.sources || {})) {
    log(ligneSource(nom, s));
    if (s.cout_eur !== undefined) log(`  ${''.padEnd(15)} coût ${s.cout_eur} € (${s.cout_usd} $, ${s.recherches} recherches) · ${ligneDiagnostic(s)}`);
    for (const p of s.passes || []) {
      log(`  ${''.padEnd(15)} passe ${p.familles} (${p.categories} catégories) : ${p.statut || 'ok'} · ${p.elements} rendus · coût ${p.cout_eur} € (${p.recherches}/${p.recherches_max} recherches, fin ${p.stop_reason || '?'})`);
    }
    ligneLinkedin(s.linkedin, log);
    const e = Object.entries(s.ecartes || {}).sort((a, b) => b[1] - a[1]);
    if (e.length) log(`  ${''.padEnd(15)} écartés : ${e.map(([r, n]) => `${r} (${n})`).join(' ; ')}`);
  }
  if (rapport.ia) {
    const ia = rapport.ia;
    log(`  ${'ia'.padEnd(15)} ${ia.statut}${ia.cout_eur !== undefined ? ` · coût ${ia.cout_eur} € (${ia.cout_usd} $, ${ia.recherches} recherches)` : ''}`);
    if (ia.diagnostic) log(`  ${''.padEnd(15)} ${ligneDiagnostic(ia)}`);
    ligneLinkedin(ia.linkedin, log);
    if (ia.rejets && Object.keys(ia.rejets).length) log(`  ${''.padEnd(15)} écartés : ${Object.entries(ia.rejets).map(([r, n]) => `${r} (${n})`).join(' ; ')}`);
  }
  for (const a of rapport.avertissements || []) log(`  ⚠ ${a}`);
}

/** Nombres par type et par tranche de score. */
export function resumeSignaux(lignes) {
  const parType = {}, parScore = { '70+': 0, '50-69': 0, '30-49': 0, '<30': 0 };
  for (const l of lignes) {
    parType[l.type] = (parType[l.type] || 0) + 1;
    parScore[l.score >= 70 ? '70+' : l.score >= 50 ? '50-69' : l.score >= 30 ? '30-49' : '<30']++;
  }
  return { parType, parScore };
}

export function afficherSignaux(lignes, { detail = false, ci = enCI() } = {}, log = console.log) {
  const { parType, parScore } = resumeSignaux(lignes);
  log('');
  log(`Signaux gardés : ${lignes.length} — par type : ${Object.entries(parType).map(([t, n]) => `${t} ${n}`).join(', ') || 'aucun'} — par score : ${Object.entries(parScore).map(([t, n]) => `${t} : ${n}`).join(', ')}`);
  if (ci && !detail) return;
  for (const l of lignes) {
    log(`  [${String(l.score).padStart(3)}] ${l.source.padEnd(14)} ${l.type.padEnd(13)} ${couper(l.titre, 110)}${l.rapprochement !== 'nouveau' ? ` (${l.rapprochement})` : ''}`);
    if (!detail) continue;
    for (const k of ['resume', 'pourquoi_eux', 'pourquoi_maintenant', 'comment', 'accroche', 'url']) if (l[k]) log(`        ${k} : ${l[k]}`);
    log(`        cle : ${l.cle} · date_fait : ${l.date_fait} · ${[l.siren && `SIREN ${l.siren}`, l.ville, l.effectif].filter(Boolean).join(' · ')}`);
    log(`        score : ${JSON.stringify(l.donnees.score_detail)}`);
  }
}

export function afficherLignesRadar(lignes, { detail = false, ci = enCI() } = {}, log = console.log) {
  const parSource = {};
  for (const l of lignes) parSource[l.source] = (parSource[l.source] || 0) + 1;
  log('');
  log(`Lignes du radar : ${lignes.length} — par source : ${Object.entries(parSource).map(([s, n]) => `${s} ${n}`).join(', ') || 'aucune'} — chez un concurrent : ${lignes.filter((l) => l.chez_concurrent).length}`);
  if (ci && !detail) return;
  for (const l of lignes) {
    const quand = l.date_evenement ? dateSelonPrecision(l.date_evenement, l.precision) : 'date inconnue';
    log(`  ${l.source.padEnd(12)} ${quand.padEnd(15)} ${couper(l.societe, 50).padEnd(50)} ${couper(l.activite || '', 40)}${l.lieu ? ` — ${couper(l.lieu, 60)}` : ''}${l.rapprochement !== 'nouveau' ? ` (${l.rapprochement})` : ''}`);
    if (!detail) continue;
    log(`        extrait : ${couper(l.extrait || '', 300)}`);
    log(`        url : ${l.url || '—'} · cle : ${l.cle}`);
  }
}
