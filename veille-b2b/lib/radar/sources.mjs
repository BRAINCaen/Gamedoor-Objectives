// Radar team building : sources sans IA (modules PURS, testés).
//  · presse   : Google Actualités, 24 mois (when:730d), team building / séminaire… + Caen / Calvados / Normandie, et chaque concurrent ;
//  · boamp    : RÉSULTATS de marchés (attributions) : l'acheteur public = la société, le titulaire = le lieu ;
//  · devis_perdu : nos devis expirés ou annulés d'entreprises (table devis) : « demande chez nous, non conclue ».
import { texteNormal, decoderEntites, isoJour, empreinte } from '../util.mjs';
import { entrepriseConnueDansTitre, entrepriseParTournure } from '../sources/presse.mjs';
import { motsTrouves } from '../sources/boamp.mjs';
import { detecterActivite, detecterConcurrent, estNous, estConcurrent } from './commun.mjs';
import { sallesDuTexte, SALLES } from '../../../sync-devis/lib/activites.mjs';

/** Requêtes Google Actualités du radar : termes × lieux, puis une par concurrent. */
export function requetesRadar(reglages) {
  const q = [];
  for (const t of reglages.presse.termes) for (const l of reglages.presse.lieux) q.push({ requete: `"${t}" ${l}` });
  for (const c of reglages.concurrents) q.push({ requete: c.requete || `"${c.nom}" Caen`, concurrent: c.nom });
  return q;
}

const RE_EQUIPE = /\b(team building|team buildings|seminaire|seminaires|sortie d equipe|cohesion d equipe|salaries|collaborateurs|equipes|personnel|entreprise|entreprises|comite d entreprise|cse)\b/;

/**
 * Article -> événement, ou { ecarte }. Une ligne n'existe que si :
 *  · le titre nomme l'entreprise (fiche du CRM citée, ou tournure explicite) — jamais déduite ;
 *  · et parle d'une activité d'équipe (terme du radar) ou cite un concurrent avec une équipe / une entreprise.
 * La date de l'événement n'est pas dans le flux : on prend le mois de l'article (précision « mois », signalé dans donnees).
 */
export function analyserArticleRadar(a, { index = null, concurrents = [] } = {}) {
  const cle = `presse:${empreinte(a.guid || a.url)}`;
  const t = ` ${texteNormal(a.titre)} `;
  const concurrent = detecterConcurrent(a.titre, concurrents);
  const activite = detecterActivite(a.titre) || (concurrent ? concurrent.activite : null);
  if (!activite || !(RE_EQUIPE.test(t) || /team building|seminaire|cohesion|sortie d equipe/.test(t))) return { ecarte: 'pas une activité d\'équipe', cle };
  const connue = entrepriseConnueDansTitre(a.titre, index);
  const societe = connue || entrepriseParTournure(a.titre);
  if (!societe) return { ecarte: 'entreprise non nommée dans le titre', cle };
  if (estNous(societe) || estConcurrent(societe, concurrents) || (concurrent && texteNormal(concurrent.nom) === texteNormal(societe))) return { ecarte: 'le titre parle d\'un prestataire, pas d\'un client', cle };
  return {
    cle, source: 'presse', societe,
    date_evenement: a.date ? `${a.date.slice(0, 7)}-01` : null, precision: 'mois',
    lieu: concurrent ? concurrent.nom : null, activite, chez_concurrent: !!concurrent,
    url: a.url, extrait: a.titre, date_publication: a.date,
    donnees: { media: a.media, requete: a.requete || null, date_evenement_estimee: 'mois de l\'article', societe_trouvee_par: connue ? 'crm' : 'titre' },
  };
}

/** Attribution BOAMP -> événement, ou { ecarte }. */
export function analyserAttribution(r, reglages, concurrents = []) {
  const cle = `boamp:${r.idweb}`;
  const objet = decoderEntites(r.objet || '').replace(/\s+/g, ' ').trim();
  const mots = motsTrouves(objet, reglages.mots_cles, reglages.mots_exclus);
  if (!mots.length) return { ecarte: 'objet hors sujet', cle };
  const acheteur = decoderEntites(r.nomacheteur || '').trim();
  if (!acheteur) return { ecarte: 'acheteur non nommé', cle };
  const titulaires = [...new Set((Array.isArray(r.titulaire) ? r.titulaire : r.titulaire ? [r.titulaire] : []).map((x) => decoderEntites(x).trim()).filter(Boolean))];
  const concurrent = titulaires.map((x) => detecterConcurrent(x, concurrents)).find(Boolean) || null;
  // L'année de l'événement seulement si l'objet l'écrit (« arbre de Noël 2026 ») ; sinon pas de date d'événement.
  const annee = (objet.match(/\b(20\d{2})\b/) || [])[1] || null;
  return {
    cle, source: 'boamp', societe: acheteur,
    date_evenement: annee ? `${annee}-01-01` : null, precision: annee ? 'annee' : null,
    lieu: titulaires.length ? titulaires.join(', ') : null,
    activite: detecterActivite(objet) || mots[0],
    chez_concurrent: !!concurrent,
    url: r.url_avis || `https://www.boamp.fr/pages/avis/?q=idweb:${r.idweb}`,
    extrait: objet, date_publication: isoJour(r.dateparution),
    donnees: { idweb: r.idweb, titulaires, departements: r.code_departement || null, mots_trouves: mots, titulaire_publie: titulaires.length > 0 },
  };
}

const LIBELLE_STATUT = { expired: 'expiré', cancelled: 'annulé', failed: 'échoué' };

/** Activité d'un devis d'après ses produits (salles reconnues par sync-devis/lib/activites.mjs), sinon les produits tels quels. */
export function activiteDesProduits(produits) {
  const cles = sallesDuTexte(produits);
  if (cles.size) {
    const noms = SALLES.filter((s) => cles.has(s.cle));
    const familles = [...new Set(noms.map((s) => ({ escape: 'escape game', quiz: 'quiz', action: 'escape game sur site' }[s.famille])))];
    return `${familles.join(' + ')} (${noms.map((s) => s.nom).join(', ')})`;
  }
  return produits ? String(produits).slice(0, 120) : null;
}

/**
 * Devis perdu -> événement, ou { ecarte }. `rapprochement` = résultat de rapprocher() : une entreprise devenue cliente
 * APRÈS ce devis (derniere_visite postérieure) n'est pas « perdue » : écartée.
 */
export function analyserDevisPerdu(d, rapprochement) {
  const cle = `devis_perdu:${d.reference}`;
  if (!d.societe || !String(d.societe).trim()) return { ecarte: 'devis sans société', cle };
  const c = rapprochement && rapprochement.client;
  const repere = d.date_evenement || d.date_creation;
  if (c && c.derniere_visite && repere && c.derniere_visite > String(repere).slice(0, 10)) return { ecarte: 'devenue cliente depuis', cle };
  const statut = LIBELLE_STATUT[d.statut] || d.statut;
  const extrait = [`Devis ${d.reference}`, d.produits || null, d.nb_joueurs ? `${d.nb_joueurs} joueurs` : null, `date prévue ${String(d.date_evenement || '').slice(0, 10)}`, statut].filter(Boolean).join(' — ');
  return {
    cle, source: 'devis_perdu', societe: String(d.societe).trim(),
    date_evenement: d.date_evenement ? String(d.date_evenement).slice(0, 10) : null, precision: 'jour',
    lieu: 'demande chez nous, non conclue', activite: activiteDesProduits(d.produits), chez_concurrent: false,
    participants: Number.isInteger(d.nb_joueurs) ? d.nb_joueurs : (parseInt(d.nb_joueurs, 10) || null),
    url: null, extrait, date_publication: d.date_creation ? String(d.date_creation).slice(0, 10) : null,
    donnees: { reference: d.reference, statut: d.statut, produits: d.produits || null },
  };
}
