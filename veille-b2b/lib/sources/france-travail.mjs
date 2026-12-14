// Source France Travail (API Offres d'emploi v2, OAuth2 « client credentials »). Une entreprise du département qui publie
// au moins N offres sur la période = des recrues à intégrer -> signal « recrutement ». Sans FT_CLIENT_ID / FT_CLIENT_SECRET :
// source « non configuré », jamais une erreur.
//   jeton  : POST https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=/partenaire
//   offres : GET  https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search
// Limites de l'API : 150 offres par page (range=p-d), p <= 1000 et d <= 1149 ; d'où une requête PAR JOUR de création.
import { appeler, urlAvec, limiteur } from '../http.mjs';
import { ajouterJours, isoJour, motsMaj, normSociete } from '../util.mjs';

const JETON = 'https://entreprise.francetravail.fr/connexion/oauth2/access_token?realm=%2Fpartenaire';
const OFFRES = 'https://api.francetravail.io/partenaire/offresdemploi/v2/offres/search';

export const franceTravailConfigure = (env = process.env) => !!(env.FT_CLIENT_ID && env.FT_CLIENT_SECRET);

async function jeton({ clientId, clientSecret, fetchImpl }) {
  const corps = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, scope: 'api_offresdemploiv2 o2dsoffre' });
  const r = await appeler(JETON, { method: 'POST', body: corps.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, fetchImpl, delaiMs: 20000, reprises: 1 });
  const j = await r.json();
  if (!j.access_token) throw new Error('France Travail : jeton absent de la réponse');
  return j.access_token;
}

/** Lit les offres créées sur les `jours` derniers jours dans chaque département (une requête par jour et par page). */
export async function lireFranceTravail({ departements, jours, aujourdhui, env = process.env, fetchImpl }) {
  const token = await jeton({ clientId: env.FT_CLIENT_ID, clientSecret: env.FT_CLIENT_SECRET, fetchImpl });
  const attendre = limiteur(120);              // ~8 appels/s, sous la limite de l'API
  const offres = [];
  let pagesTronquees = 0;
  for (const dep of departements) {
    for (let k = jours; k >= 1; k--) {
      const jour = ajouterJours(aujourdhui, -k);
      for (let debut = 0; debut <= 1000; debut += 150) {
        const url = urlAvec(OFFRES, {
          departement: dep, minCreationDate: `${jour}T00:00:00Z`, maxCreationDate: `${ajouterJours(jour, 1)}T00:00:00Z`,
          range: `${debut}-${Math.min(debut + 149, 1149)}`, sort: 1,
        });
        const r = await appeler(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, attendre, fetchImpl, delaiMs: 20000 });
        if (r.status === 204) break;                                  // aucune offre ce jour-là
        const j = await r.json().catch(() => ({}));
        const lot = j.resultats || [];
        offres.push(...lot);
        const total = Number(String(r.headers.get('content-range') || '').split('/')[1]);
        if (debut === 0 && total > 1150) pagesTronquees++;          // plus de 1 150 offres ce jour-là : la fin n'est pas lisible
        if (lot.length < 150 || !Number.isFinite(total) || debut + 150 >= total) break;
      }
    }
  }
  return { offres, pagesTronquees };
}

/**
 * Regroupe les offres par employeur (nom normalisé) et rend un FAIT « recrutement » par entreprise ayant au moins
 * min_offres offres. Offres anonymes, agences d'intérim et secteurs exclus : écartées (comptées dans `ecartees`).
 */
export function regrouperOffres(offres, reglages, { aujourdhui, jours }) {
  const exclusNoms = reglages.noms_exclus.map(motsMaj);
  const ecartees = { anonymes: 0, interim: 0, doublons: 0 };
  const parEmployeur = new Map();
  const vus = new Set();
  for (const o of offres || []) {
    if (!o || !o.id || vus.has(o.id)) { ecartees.doublons++; continue; }
    vus.add(o.id);
    const nom = ((o.entreprise || {}).nom || '').trim();
    if (!nom) { ecartees.anonymes++; continue; }
    const nomMaj = ` ${motsMaj(nom)} `;
    if (reglages.secteurs_exclus.includes(String(o.secteurActivite || '')) || exclusNoms.some((x) => x && nomMaj.includes(` ${x} `))) { ecartees.interim++; continue; }
    const cle = normSociete(nom);
    if (!cle) { ecartees.anonymes++; continue; }
    if (!parEmployeur.has(cle)) parEmployeur.set(cle, { nom, offres: [] });
    parEmployeur.get(cle).offres.push(o);
  }
  const mois = String(aujourdhui).slice(0, 7);
  const faits = [];
  for (const [cle, e] of parEmployeur) {
    if (e.offres.length < reglages.min_offres) continue;
    const dates = e.offres.map((o) => isoJour(o.dateCreation)).filter(Boolean).sort();
    const postes = e.offres.reduce((s, o) => s + (Number(o.nombrePostes) || 1), 0);
    const communes = [...new Set(e.offres.map((o) => ((o.lieuTravail || {}).libelle || '').replace(/^\d+\s*-\s*/, '').trim()).filter(Boolean))];
    const cps = e.offres.map((o) => (o.lieuTravail || {}).codePostal).filter(Boolean);
    const metiers = [...new Set(e.offres.map((o) => o.appellationlibelle || o.romeLibelle || o.intitule).filter(Boolean))];
    const contrats = [...new Set(e.offres.map((o) => o.typeContrat).filter(Boolean))];
    const premiere = e.offres.find((o) => o.origineOffre && o.origineOffre.urlOrigine);
    faits.push({
      cle: `france_travail:${cle}:${mois}`,                   // au plus un signal « recrute » par entreprise et par mois
      source: 'france_travail',
      type: 'recrutement',
      date_fait: dates[dates.length - 1] || aujourdhui,
      url: premiere ? premiere.origineOffre.urlOrigine : `https://candidat.francetravail.fr/offres/recherche?motsCles=${encodeURIComponent(e.nom)}`,
      societe: e.nom,
      personne_physique: false,
      siren: null,
      ville: communes[0] || null,
      code_postal: cps[0] || null,
      activite: e.offres[0].secteurActiviteLibelle || null,
      naf_division: e.offres[0].secteurActivite || null,
      details: { offres: e.offres.length, postes, depuis: dates[0] || null, jusqu_au: dates[dates.length - 1] || null, jours, communes, metiers: metiers.slice(0, 6), contrats },
      donnees: {
        offres: e.offres.slice(0, 30).map((o) => ({ id: o.id, intitule: o.intitule || null, date: isoJour(o.dateCreation), commune: (o.lieuTravail || {}).libelle || null, contrat: o.typeContrat || null, postes: o.nombrePostes || 1 })),
        nombre_offres: e.offres.length, nombre_postes: postes, secteur: e.offres[0].secteurActiviteLibelle || null,
      },
    });
  }
  return { faits, ecartees, employeurs: parEmployeur.size };
}
