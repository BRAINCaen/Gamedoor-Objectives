// Assemblage (module PUR, testé) : fait d'une source + fiche de l'annuaire -> ligne de crm_signaux ; événement -> ligne de
// crm_team_buildings. Aucune donnée n'est inventée : la fiche de l'annuaire complète ce que la source ne dit pas, sans
// jamais remplacer ce qu'elle dit.
import { libelleTranche } from './entreprise.mjs';
import { rapprocher } from './rapprochement.mjs';
import { calculerScore } from './score.mjs';
import { rediger } from './textes.mjs';
import { ligneRadar } from './radar/commun.mjs';
import { normSociete } from './util.mjs';

/** Ajoute une raison d'écart au compteur d'un rapport. */
export function compter(rapport, raison) {
  rapport.ecartes = rapport.ecartes || {};
  rapport.ecartes[raison] = (rapport.ecartes[raison] || 0) + 1;
}

/**
 * Fait + fiche de l'annuaire (ou null). Les coordonnées du siège ne servent à la distance que si le siège est à l'adresse
 * du fait (même code postal) : un établissement à Caen d'une société dont le siège est à Paris n'est pas « à 300 km ».
 */
export function completerFait(fait, fiche) {
  if (!fiche) return { ...fait, effectif_code: null, autres_noms: [] };
  const memeLieu = !fait.code_postal || fait.code_postal === fiche.code_postal;
  return {
    ...fait,
    siren: fait.siren || fiche.siren,
    ville: fait.ville || fiche.ville,
    code_postal: fait.code_postal || fiche.code_postal,
    coord: memeLieu ? fiche.coord : null,
    effectif_code: fiche.effectif,
    effectif_annee: fiche.effectif_annee,
    naf: fiche.naf,
    dirigeants: fiche.dirigeants,
    personne_physique: fait.personne_physique || fiche.entrepreneur_individuel,
    autres_noms: [fiche.nom, fiche.nom_complet, ...(fiche.enseignes || [])].filter(Boolean),
    annuaire: {
      siren: fiche.siren, nom: fiche.nom, effectif: fiche.effectif, effectif_annee: fiche.effectif_annee, categorie: fiche.categorie,
      naf: fiche.naf, nature_juridique: fiche.nature_juridique, date_creation: fiche.date_creation, adresse: fiche.adresse,
    },
  };
}

/** Fait complété -> ligne de crm_signaux (textes, score, rapprochement). */
export function preparerSignal(fait, { index, aujourdhui, reglages }) {
  const r = rapprocher(fait, index, fait.autres_noms || []);
  const f = { ...fait, rapprochement: r.rapprochement };
  const { score, detail } = calculerScore(f, { aujourdhui });
  const t = rediger(f, { presentation: reglages.presentation, accroches: reglages.accroches });
  const sansEntreprise = !f.societe;
  return {
    cle: f.cle,
    source: f.source,
    // Un article dont le titre ne nomme pas l'entreprise reste « autre » (sa catégorie est gardée dans donnees).
    type: f.source === 'presse' && sansEntreprise ? 'autre' : f.type,
    titre: t.titre,
    resume: t.resume,
    url: f.url || null,
    date_fait: f.date_fait || null,
    societe: f.societe || null,
    siren: f.siren || null,
    ville: f.ville || null,
    code_postal: f.code_postal || null,
    effectif: f.effectif_code ? libelleTranche(f.effectif_code) : null,
    naf: f.naf || null,
    pourquoi_eux: t.pourquoi_eux || null,
    pourquoi_maintenant: t.pourquoi_maintenant,
    comment: t.comment,
    accroche: t.accroche,
    score,
    rapprochement: r.rapprochement,
    client_id: r.client_id,
    prospect_id: r.prospect_id,
    donnees: {
      ...(f.donnees || {}),
      ...(f.source === 'presse' ? { categorie: f.type } : {}),
      personne_physique: !!f.personne_physique,
      score_detail: detail,
      rapprochement_par: r.par,
      annuaire: f.annuaire || null,
      dirigeants: (f.dirigeants || []).slice(0, 5),
    },
  };
}

/**
 * Garde les meilleurs signaux : score >= score_min, au plus max_presse articles de presse, au plus max_signaux en tout.
 * Rend { gardes, sous_score, au_dela }.
 */
export function selectionner(lignes, { score_min, max_signaux, max_presse = Infinity }) {
  const parCle = new Map();
  for (const l of lignes) if (!parCle.has(l.cle) || parCle.get(l.cle).score < l.score) parCle.set(l.cle, l);
  const tries = [...parCle.values()].sort((a, b) => b.score - a.score || String(b.date_fait).localeCompare(String(a.date_fait))
    || String(a.cle).localeCompare(String(b.cle)));
  const gardes = [], sous_score = [], au_dela = [], meme_fait = [];
  const faits = new Set();
  let presse = 0;
  for (const l of tries) {
    if (l.score < score_min) { sous_score.push(l); continue; }
    // Presse et recherche web : le même fait repris par plusieurs médias, ou trouvé par les deux (même entreprise, même
    // catégorie), ne donne qu'un signal (le mieux noté).
    const fait = (l.source === 'presse' || l.source === 'opportunites_web') && l.societe ? `${normSociete(l.societe)}|${l.type}` : null;
    if (fait && faits.has(fait)) { meme_fait.push(l); continue; }
    if (l.source === 'presse' && presse >= max_presse) { au_dela.push(l); continue; }
    if (gardes.length >= max_signaux) { au_dela.push(l); continue; }
    if (l.source === 'presse') presse++;
    if (fait) faits.add(fait);
    gardes.push(l);
  }
  return { gardes, sous_score, au_dela, meme_fait };
}

/** Événements du radar -> lignes de crm_team_buildings, sans doublon (même clé, ou même page pour la même entreprise). */
export function lignesRadar(evenements, index) {
  const parCle = new Map(), pages = new Set();
  for (const ev of evenements) {
    if (!ev || !ev.societe || parCle.has(ev.cle)) continue;
    const page = ev.url ? `${ev.url}|${normSociete(ev.societe)}` : null;
    if (page && pages.has(page)) continue;
    if (page) pages.add(page);
    parCle.set(ev.cle, ligneRadar(ev, rapprocher(ev, index, [])));
  }
  return [...parCle.values()];
}
