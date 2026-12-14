// Source BOAMP (marchés publics, API Opendatasoft de la DILA). Veille : AVIS DE MARCHÉ ouverts dont l'objet parle d'un
// séminaire, d'une sortie du personnel, d'un arbre de Noël… ; radar : RÉSULTATS (attributions) des 24 derniers mois.
//   https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records
import { lireJSON, urlAvec } from '../http.mjs';
import { ajouterJours, ajouterMois, decoderEntites, isoJour, texteNormal } from '../util.mjs';

const BASE = 'https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records';
const CHAMPS = 'idweb,objet,code_departement,nomacheteur,dateparution,datelimitereponse,nature,nature_libelle,type_marche,'
  + 'descripteur_libelle,procedure_libelle,titulaire,url_avis,famille_libelle';

/**
 * Filtre côté serveur : search(objet, "mot") pour chaque mot-clé. Vérifié le 14/12/2026 : search() ignore la casse et les
 * accents et trouve les pluriels (« team buildings », « séminaires ») que `like` manque. Il est large (les mots d'une
 * expression peuvent être séparés) : le tri fin est refait ici par motsTrouves().
 */
export function filtreMotsCles(mots) {
  const variantes = new Set();
  for (const m of mots) {
    const v = String(m).replace(/["\\]/g, '').replace(/['’-]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (v) variantes.add(v);
  }
  return `(${[...variantes].map((v) => `search(objet, "${v}")`).join(' or ')})`;
}

/** nature : 'APPEL_OFFRE' (avis de marché) ou 'ATTRIBUTION' (résultat). depuis : date ISO. */
export async function lireBoamp({ departements, nature, depuis, mots_cles, fetchImpl, delaiMs = 25000, max = 2000 }) {
  const where = `code_departement in (${departements.map((d) => `"${d}"`).join(',')}) and nature="${nature}"`
    + ` and dateparution>=date'${depuis}' and ${filtreMotsCles(mots_cles)}`;
  const out = [];
  for (let offset = 0; offset < max; offset += 100) {
    const j = await lireJSON(urlAvec(BASE, { where, select: CHAMPS, order_by: 'dateparution desc', limit: 100, offset }), { fetchImpl, delaiMs });
    out.push(...(j.results || []));
    if (!j.results || j.results.length < 100 || out.length >= (j.total_count || 0)) break;
  }
  return out;
}

export const depuisJours = (aujourdhui, jours) => ajouterJours(aujourdhui, -jours);
export const depuisMois = (aujourdhui, mois) => ajouterMois(aujourdhui, -mois);

/** « mot » ou « mots » / « motx » (dernier mot de l'expression) entouré d'espaces, dans un texte normalisé. */
function contient(t, mot) {
  const m = texteNormal(mot);
  if (!m) return false;
  return new RegExp(`(^| )${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[sx]?( |$)`).test(t);
}

/** Mots-clés trouvés dans un texte (sans accents ni ponctuation, pluriel accepté) ; vide si un mot exclu y figure. */
export function motsTrouves(texte, mots, exclus = []) {
  const t = texteNormal(texte);
  if (exclus.some((x) => contient(t, x))) return [];
  return [...new Set(mots.filter((m) => contient(t, m)).map((m) => texteNormal(m)))];
}

const tableau = (x) => (Array.isArray(x) ? x : x ? [x] : []);

/** Avis de marché -> FAIT « marche_public », ou { ecarte }. */
export function analyserAvisBoamp(r, reglages, aujourdhui) {
  const objet = decoderEntites(r.objet || '').replace(/\s+/g, ' ').trim();
  const mots = motsTrouves(objet, reglages.mots_cles, reglages.mots_exclus);
  if (!mots.length) return { ecarte: 'objet hors sujet', cle: `boamp:${r.idweb}` };
  const limite = r.datelimitereponse ? isoJour(r.datelimitereponse) : null;
  if (limite && limite < aujourdhui) return { ecarte: 'date limite de réponse passée', cle: `boamp:${r.idweb}` };
  const acheteur = decoderEntites(r.nomacheteur || '').trim() || null;
  return {
    cle: `boamp:${r.idweb}`,
    source: 'boamp',
    type: 'marche_public',
    date_fait: isoJour(r.dateparution),
    url: r.url_avis || `https://www.boamp.fr/pages/avis/?q=idweb:${r.idweb}`,
    societe: acheteur,
    personne_physique: false,
    siren: null,
    ville: null,
    code_postal: null,
    departements: tableau(r.code_departement),
    activite: null,
    details: {
      objet, date_limite: limite, heure_limite: r.datelimitereponse || null, mots,
      procedure: r.procedure_libelle || null, type_marche: tableau(r.type_marche).join(', ') || null,
    },
    donnees: {
      idweb: r.idweb, objet, acheteur, date_parution: r.dateparution, date_limite_reponse: r.datelimitereponse || null,
      departements: tableau(r.code_departement), procedure: r.procedure_libelle || null, descripteurs: tableau(r.descripteur_libelle),
      type_marche: tableau(r.type_marche), famille: r.famille_libelle || null, mots_trouves: mots,
    },
  };
}
