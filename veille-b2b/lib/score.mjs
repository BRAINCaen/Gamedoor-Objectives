// Score 0..100 d'un signal (module PUR, testé). Chaque point se justifie par un fait de la source ; le détail est rendu
// pour être rangé dans donnees.score_detail (Jules peut voir pourquoi un signal passe devant un autre).
import { rangTranche, distanceKm, zoneCodePostal } from './entreprise.mjs';
import { joursEntre } from './util.mjs';

// Pertinence du type de fait pour vendre une activité d'équipe.
const BASE = { marche_public: 35, recrutement: 25, reprise: 22, demenagement: 22, ouverture: 18, nomination: 15, creation: 12, evenement: 12, autre: 5 };

export function points_effectif(code) {
  const r = rangTranche(code);
  if (r >= rangTranche('21')) return 25;      // 50 salariés et plus
  if (r >= rangTranche('12')) return 20;      // 20 à 49
  if (r >= rangTranche('11')) return 15;      // 10 à 19
  if (r >= rangTranche('03')) return 10;      // 6 à 9
  if (r >= rangTranche('02')) return 6;       // 3 à 5
  if (r >= rangTranche('01')) return 3;       // 1 ou 2
  return 0;
}

export function points_distance(fait) {
  const km = distanceKm(fait.coord);
  if (km !== null) return { km, points: km <= 15 ? 20 : km <= 35 ? 14 : km <= 70 ? 8 : km <= 150 ? 3 : 0 };
  const z = zoneCodePostal(fait.code_postal);
  const points = { agglo: 18, calvados: 10, normandie: 3, loin: 0 }[z] ?? (fait.departements && fait.departements.includes('14') ? 10 : 0);
  return { km: null, zone: z, points };
}

export function calculerScore(fait, { aujourdhui }) {
  const d = { type: BASE[fait.type] ?? 5 };
  // Taille : tranche d'effectif connue ; à défaut, nombre d'offres d'emploi publiées.
  d.effectif = points_effectif(fait.effectif_code);
  if (fait.type === 'recrutement') {
    const n = (fait.details && (fait.details.offres || fait.details.postes)) || 0;   // web : nombre de postes écrit, sinon 0
    d.recrues = n >= 20 ? 25 : n >= 10 ? 18 : n >= 5 ? 12 : 6;
  }
  const dist = points_distance(fait);
  d.distance = dist.points;
  // Récence du fait.
  const age = joursEntre(fait.date_fait, aujourdhui);
  d.recence = age === null ? 0 : age <= 3 ? 15 : age <= 7 ? 10 : age <= 14 ? 5 : 0;
  // Marché public : il faut du temps pour répondre.
  if (fait.type === 'marche_public' && fait.details && fait.details.date_limite) {
    const reste = joursEntre(aujourdhui, fait.details.date_limite);
    d.delai = reste === null ? 0 : reste >= 10 ? 10 : reste >= 5 ? 4 : -10;
  }
  // Déjà connu du CRM.
  if (fait.rapprochement === 'client') d.client = 15;
  else if (fait.rapprochement === 'prospect') d.prospect = 8;
  // Ce qui affaiblit le signal.
  if (fait.personne_physique) d.entreprise_individuelle = -15;
  if ((fait.type === 'creation' || fait.type === 'reprise') && !d.effectif) d.sans_salarie = -5;
  let total = Object.values(d).reduce((s, x) => s + x, 0);
  // Sans entreprise identifiée (article de presse), le signal reste en bas de la liste.
  if (!fait.societe) { d.plafond_sans_entreprise = 25; total = Math.min(total, 25); }
  return { score: Math.max(0, Math.min(100, Math.round(total))), detail: { ...d, ...(dist.km !== null ? { km: dist.km } : {}) } };
}
