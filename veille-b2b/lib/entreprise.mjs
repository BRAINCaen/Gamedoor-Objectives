// Ce que l'on sait d'une entreprise : tranches d'effectif INSEE, distance à Mondeville, enrichissement par l'Annuaire des
// entreprises (https://recherche-entreprises.api.gouv.fr, sans clé, ~7 requêtes/s). L'annuaire ENRICHIT un signal, il n'en
// crée jamais un à lui seul.
import { lireJSON, urlAvec, limiteur } from './http.mjs';
import { siren as sirenOk, normSociete, majuscule } from './util.mjs';

// Tranches d'effectif salarié (code INSEE) dans l'ordre croissant. NN = pas de salarié l'année de référence (ou inconnu).
export const TRANCHES = {
  NN: 'sans salarié déclaré', '00': '0 salarié', '01': '1 ou 2 salariés', '02': '3 à 5 salariés', '03': '6 à 9 salariés',
  11: '10 à 19 salariés', 12: '20 à 49 salariés', 21: '50 à 99 salariés', 22: '100 à 199 salariés', 31: '200 à 249 salariés',
  32: '250 à 499 salariés', 41: '500 à 999 salariés', 42: '1 000 à 1 999 salariés', 51: '2 000 à 4 999 salariés',
  52: '5 000 à 9 999 salariés', 53: '10 000 salariés et plus',
};
const ORDRE = ['NN', '00', '01', '02', '03', '11', '12', '21', '22', '31', '32', '41', '42', '51', '52', '53'];
/** Rang d'une tranche (NN/inconnue = 0). */
export const rangTranche = (code) => Math.max(0, ORDRE.indexOf(String(code ?? 'NN')));
export const libelleTranche = (code) => TRANCHES[code] || null;
/** Vrai si l'entreprise a au moins un salarié déclaré. */
export const aDesSalaries = (code) => rangTranche(code) >= rangTranche('01');

// Mondeville (siège de GAMEDOOR·41).
export const MONDEVILLE = { lat: 49.1747, lon: -0.3197 };
export function distanceKm(a, b = MONDEVILLE) {
  if (!a || !Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return null;
  const r = Math.PI / 180, R = 6371;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// Sans coordonnées : zone d'après le code postal (agglomération caennaise, Calvados, Normandie, ailleurs).
const AGGLO_CAEN = new Set(['14000', '14120', '14200', '14123', '14460', '14280', '14650', '14760', '14790', '14111', '14112',
  '14320', '14830', '14540', '14610', '14880', '14150', '14970', '14740', '14210', '14550', '14700', '14450']);
export function zoneCodePostal(cp) {
  const c = String(cp || '').trim();
  if (!/^\d{5}$/.test(c)) return null;
  if (AGGLO_CAEN.has(c)) return 'agglo';
  if (c.startsWith('14')) return 'calvados';
  if (/^(50|61|27|76)/.test(c)) return 'normandie';
  return 'loin';
}

/** Lecture d'une fiche de l'annuaire (premier résultat de /search). Rend null si rien. */
export function lireFicheAnnuaire(e) {
  if (!e || !e.siren) return null;
  const s = e.siege || {};
  const lat = parseFloat(s.latitude), lon = parseFloat(s.longitude);
  const pp = (d) => d.type_dirigeant === 'personne physique';
  const dirigeants = (e.dirigeants || []).map((d) => (pp(d)
    ? { nom: [majuscule(String(d.prenoms || '').split(/\s+/)[0].toLowerCase()), d.nom].filter(Boolean).join(' '), qualite: d.qualite || null }
    : { nom: d.denomination || d.nom || null, qualite: d.qualite || null, personne_morale: true }))
    .filter((d) => d.nom);
  const naf = e.activite_principale && e.activite_principale !== '00.00Z' ? e.activite_principale : (s.activite_principale && s.activite_principale !== '00.00Z' ? s.activite_principale : null);
  const comp = e.complements || {};
  return {
    siren: e.siren,
    nom: e.nom_raison_sociale || e.nom_complet || null,
    nom_complet: e.nom_complet || null,
    enseignes: (s.liste_enseignes || []).concat(s.nom_commercial ? [s.nom_commercial] : []).filter(Boolean),
    effectif: e.tranche_effectif_salarie || s.tranche_effectif_salarie || 'NN',
    effectif_annee: e.annee_tranche_effectif_salarie || s.annee_tranche_effectif_salarie || null,
    categorie: e.categorie_entreprise || null,
    naf,
    nature_juridique: e.nature_juridique || null,
    date_creation: e.date_creation || null,
    etat: e.etat_administratif || null,
    ville: s.libelle_commune || null,
    code_postal: s.code_postal || null,
    adresse: s.adresse || null,
    coord: Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null,
    dirigeants,
    entrepreneur_individuel: !!comp.est_entrepreneur_individuel || e.nature_juridique === '1000',
    association: !!comp.est_association,
    service_public: !!comp.est_service_public || !!comp.est_administration,
    // L'entreprise s'est opposée à l'utilisation de ses données pour la prospection commerciale, ou ses données ne sont
    // que partiellement diffusibles : la veille ne la propose pas (réglage exclure_opposition_prospection).
    opposition: e.opposition_diffusion_commerciale === true || (e.statut_diffusion && e.statut_diffusion !== 'O'),
  };
}

/**
 * Client de l'annuaire avec cache et débit limité. `chercher(params)` peut être remplacé pour les tests.
 * parSiren(siren) -> fiche | null ; parNom(nom, departement) -> fiche | null (seulement si UN résultat porte exactement ce nom).
 */
export function creerAnnuaire({ chercher = null, intervalleMs = 170, delaiMs = 15000 } = {}) {
  const attendre = limiteur(intervalleMs);
  const appel = chercher || ((params) => lireJSON(urlAvec('https://recherche-entreprises.api.gouv.fr/search', params), { attendre, delaiMs, reprises: 3 }));
  const cache = new Map();
  let appels = 0, erreurs = 0;
  async function parSiren(s) {
    const id = sirenOk(s);
    if (!id) return null;
    if (cache.has(id)) return cache.get(id);
    let fiche = null;
    try {
      appels++;
      const j = await appel({ q: id, page: 1, per_page: 1 });
      const e = (j.results || []).find((x) => x.siren === id);
      fiche = lireFicheAnnuaire(e);
    } catch { erreurs++; }
    cache.set(id, fiche);
    return fiche;
  }
  async function parNom(nom, departement) {
    const cle = `${normSociete(nom)}|${departement || ''}`;
    if (!normSociete(nom)) return null;
    if (cache.has(cle)) return cache.get(cle);
    let fiche = null;
    try {
      appels++;
      const j = await appel({ q: nom, departement: departement || null, page: 1, per_page: 5, etat_administratif: 'A' });
      // Jamais de rapprochement approximatif : un seul résultat dont le nom (ou l'enseigne) est EXACTEMENT celui cherché.
      const memes = (j.results || []).filter((e) => [e.nom_raison_sociale, e.nom_complet, ...((e.siege || {}).liste_enseignes || [])]
        .some((n) => n && normSociete(n) === normSociete(nom)));
      if (memes.length === 1) fiche = lireFicheAnnuaire(memes[0]);
    } catch { erreurs++; }
    cache.set(cle, fiche);
    return fiche;
  }
  return { parSiren, parNom, stats: () => ({ appels, erreurs }) };
}
