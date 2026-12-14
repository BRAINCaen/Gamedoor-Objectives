// Mails déjà envoyés par le Hub et relances automatiques à venir → CRM (14/12/2026). Module PUR (tests : tests/test-hub.mjs).
// Demande d'Allan : « on ne sait pas s'ils ont déjà reçu des mails de relance depuis le Hub, faut pas prendre le risque de harceler
// les gens, que ce soit ici ou sur le Hub ». Le pont du Hub joint à chaque devis suivi :
//   · contacts     : mails/SMS partis au client (sans adresse ni texte) et relances notées à la main dans la page Devis du Hub ;
//   · mails_prevus : rappel, « expire bientôt », « a expiré » que le Hub enverra encore tout seul.
// La synchro en fait deux choses :
//   1. une entrée d'historique « 📧 Hub » par contact passé, sur la fiche de l'entreprise (une seule fois : identifiant [m_…]/[n_…]) ;
//   2. un résumé par devis, rangé dans crm_reglages (clé `contacts_hub`), que l'assistant commercial lit pour ne JAMAIS proposer une
//      relance juste après un mail du Hub ou juste avant une relance automatique.
// Les journaux GitHub Actions de ce dépôt sont publics : le robot n'y écrit que des nombres.
import { normSociete } from './csv.mjs';

export const ACTION = 'mail_hub';
export const ROBOT = 'Mails du Hub';
export const CLE_REGLAGE = 'contacts_hub';
const RE_ID = /\[((?:m|n)_[A-Za-z0-9_-]+)\]/;
const ICONE = { email: '📧', sms: '💬', telephone: '📞', visite: '🤝' };

const jourParis = (iso) => { if (!iso) return '?'; const d = new Date(iso); if (Number.isNaN(d.getTime())) return '?'; return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d); };
const court = (s, n = 200) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Devis de la réponse du pont qui portent des contacts ou des mails prévus (pont du 14/12/2026 ; avant : liste vide). */
export function devisAvecContacts(reponse) {
  return ((reponse && reponse.devis) || []).filter((d) => d && d.reference && (Array.isArray(d.contacts) || Array.isArray(d.mails_prevus)))
    .map((d) => ({ reference: String(d.reference).trim(), societe: String((d.societe && d.societe.nom) || d.societe || '').trim(), est_societe: !!d.est_societe,
      contacts: (d.contacts || []).filter((c) => c && c.id && c.le), mails_prevus: (d.mails_prevus || []).filter((c) => c && c.le) }));
}

/** « 📧 Hub · Rappel du devis (automatique) · devis HD-2026-0030 · envoyé le 12/12/2026 — note [m_…] » */
export function descriptionContact(c, reference) {
  const qui = c.auto ? 'automatique' : c.par ? `par ${court(c.par, 60)}` : 'équipe';
  const verbe = c.canal === 'telephone' || c.canal === 'visite' ? 'noté le' : c.prevu ? 'prévu le' : 'envoyé le';
  return `${ICONE[c.canal] || '📧'} Hub · ${court(c.quoi, 80)} (${qui}) · devis ${reference} · ${verbe} ${jourParis(c.le)}${c.note ? ` — ${court(c.note)}` : ''} [${c.id}]`;
}

/** Identifiants [m_…]/[n_…] déjà présents dans l'historique du CRM. */
export function idsDejaNotes(activites) {
  const ids = new Set();
  for (const a of activites || []) { const m = String((a && a.description) || '').match(RE_ID); if (m) ids.add(m[1]); }
  return ids;
}

/**
 * Entrées d'historique à créer : un contact passé (jamais un mail encore « prévu ») d'un devis d'entreprise retrouvée dans les
 * fiches prospects (même nom normalisé que ses devis), une seule fois. Date de l'entrée = date du contact.
 */
export function planHistorique(liste, { prospects = [], dejaNotes = new Set(), maintenant = Date.now() } = {}) {
  const parCle = new Map(prospects.filter((p) => p && p.societe).map((p) => [normSociete(p.societe), p]));
  const plan = { activites: [], deja: 0, sans_fiche: 0, prevus: 0 };
  const vus = new Set();
  for (const d of liste || []) {
    const p = d.societe ? parCle.get(normSociete(d.societe)) : null;
    for (const c of d.contacts) {
      if (c.prevu || new Date(c.le).getTime() > maintenant) { plan.prevus++; continue; }
      if (dejaNotes.has(c.id) || vus.has(c.id)) { plan.deja++; continue; }
      if (!p) { plan.sans_fiche++; continue; }
      vus.add(c.id);
      plan.activites.push({ prospect_id: p.id, prospect_nom: p.societe, user_email: 'robot@gamedoor41', user_name: ROBOT, action_type: ACTION, description: descriptionContact(c, d.reference), created_at: c.le });
    }
  }
  return plan;
}

/**
 * Résumé lu par l'assistant commercial (crm_reglages, clé contacts_hub) : par référence de devis, l'entreprise (nom et clé),
 * ses 8 derniers contacts et ses relances automatiques à venir. Rien d'autre : ni adresse, ni téléphone, ni texte de mail.
 */
export function resumePourAssistant(liste, { maintenant = Date.now(), ok = true } = {}) {
  const devis = {};
  for (const d of liste || []) {
    if (!d.contacts.length && !d.mails_prevus.length) continue;
    const garder = (c) => ({ le: c.le, quoi: court(c.quoi, 80), canal: c.canal || 'email', auto: !!c.auto, ...(c.par ? { par: court(c.par, 60) } : {}), ...(c.prevu ? { prevu: true } : {}) });
    devis[d.reference] = { societe: d.societe, cle: normSociete(d.societe), contacts: d.contacts.slice(0, 8).map(garder), prevus: d.mails_prevus.map(garder) };
  }
  return { maj_le: new Date(maintenant).toISOString(), ok: ok !== false, devis };
}
