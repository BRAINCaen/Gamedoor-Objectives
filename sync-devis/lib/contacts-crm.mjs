// Appels et mails notés dans le CRM → Hub (14/12/2026). Module PUR (tests : tests/test-hub.mjs).
// Demande d'Allan : « faut pas prendre le risque de harceler les gens, que ce soit ici ou sur le Hub ». Sens Hub → CRM : contacts-hub.mjs
// (mails du Hub dans l'historique du CRM). Sens CRM → Hub, ici : pour chaque devis d'une entreprise appelée ou écrite depuis le CRM ces
// 30 derniers jours, la date du DERNIER contact ; le Hub (POST /api/pont/crm-contacts, voir docs/pont-crm-devis.md du dépôt
// GAMEDOOR-HUB) ne lui envoie aucune relance automatique (rappel, « expire bientôt », « a expiré ») avant le délai réglé par un
// administrateur du CRM (crm_reglages.relances.delai_jours : 7 par défaut, 0 = règle coupée ; le même délai que l'assistant du CRM).
// Entreprise retrouvée comme dans l'assistant du CRM (regles.js, contactsConnus) : même nom normalisé que la fiche du journal.
// Les journaux GitHub Actions de ce dépôt sont publics : le robot n'y écrit que des nombres.
import { normSociete } from './csv.mjs';

export const TYPES_CONTACT = ['appel', 'email'];   // notés à la main dans le CRM ; « mail_hub » = mails du Hub, qu'il connaît déjà
export const JOURS = 30;
export const DELAI_DEFAUT = 7;
const RE_ROBOT = /^robot@/i;
const J = 86400000;

/** Délai sans relance (jours) d'après crm_reglages.relances : 7 par défaut, 0 = coupé, borné à 60. */
export function delaiDesReglages(valeur) {
  const n = Number(valeur && valeur.delai_jours);
  if (!valeur || valeur.delai_jours === undefined || valeur.delai_jours === null || valeur.delai_jours === '' || !Number.isFinite(n)) return DELAI_DEFAUT;
  return Math.min(60, Math.max(0, Math.round(n)));
}

/**
 * { contacts: { référence du devis: date ISO du dernier appel/mail du CRM }, stats } pour les devis encore ouverts (statuts du CRM
 * hors `figes`) d'une entreprise contactée depuis `jours` jours. Les contacts notés par un robot ne comptent pas.
 */
export function contactsParDevis({ devis = [], activites = [], figes = new Set(), maintenant = Date.now(), jours = JOURS } = {}) {
  const depuis = maintenant - jours * J;
  const dernier = new Map();
  let retenues = 0;
  for (const a of activites || []) {
    if (!a || !TYPES_CONTACT.includes(String(a.action_type || '')) || RE_ROBOT.test(String(a.user_email || ''))) continue;
    const t = Date.parse(a.created_at);
    if (!Number.isFinite(t) || t < depuis || t > maintenant + 60000) continue;
    const cle = normSociete(a.prospect_nom);
    if (!cle) continue;
    retenues++;
    if (!dernier.has(cle) || dernier.get(cle) < t) dernier.set(cle, t);
  }
  const contacts = {};
  const entreprises = new Set();
  for (const d of devis || []) {
    if (!d || !d.reference || figes.has(d.statut)) continue;
    const cle = normSociete(d.societe || d.client_nom);
    const t = cle ? dernier.get(cle) : undefined;
    if (t === undefined) continue;
    contacts[d.reference] = new Date(t).toISOString();
    entreprises.add(cle);
  }
  return { contacts, stats: { contacts_notes: retenues, entreprises_contactees: dernier.size, devis: Object.keys(contacts).length, entreprises_avec_devis: entreprises.size } };
}
