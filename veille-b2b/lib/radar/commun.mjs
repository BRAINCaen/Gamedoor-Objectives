// Radar team building : ce qui est commun aux sources (module PUR, testé).
// Une ligne de crm_team_buildings = UNE entreprise qui a fait (ou voulu faire) une activité d'équipe, où, quand, d'après
// quelle source. Règle d'or : pas de source = pas de ligne ; jamais de nom d'entreprise deviné ; l'extrait est la phrase
// de la source, mot pour mot.
import { texteNormal, motsMaj, normSociete, isoJour } from '../util.mjs';

// Activités reconnues dans un texte (la première trouvée l'emporte ; ordre = de la plus précise à la plus générale).
const ACTIVITES = [
  ['escape game', /\b(escape games?|jeux? d evasion|salle d evasion)\b/],
  ['laser game', /\b(laser games?|lasergames?)\b/],
  ['bowling', /\bbowlings?\b/],
  ['quiz', /\b(quiz|blind test|buzz your brain)\b/],
  ['karting', /\bkartings?\b/],
  ['trampoline', /\btrampolines?\b/],
  ['paintball', /\bpaintball\b/],
  ['accrobranche', /\baccrobranche\b/],
  ['jeux en équipe (Prison Island)', /\bprison island\b/],
  ['arbre de Noël', /\barbre de noel\b/],
  ['soirée d\'entreprise', /\b(soiree d entreprise|soiree du personnel|fete du personnel|repas de fin d annee)\b/],
  ['sortie d\'équipe', /\b(sortie d equipe|sortie du personnel|journee du personnel|journee d equipe)\b/],
  ['séminaire', /\bseminaires?\b/],
  ['team building', /\b(team building|team buildings|teambuilding|cohesion d equipe)\b/],
];

export function detecterActivite(texte) {
  const t = ` ${texteNormal(texte)} `;
  const a = ACTIVITES.find(([, re]) => re.test(t));
  return a ? a[0] : null;
}

/** Nom du concurrent cité dans le texte (liste des réglages), ou null. */
export function detecterConcurrent(texte, concurrents = []) {
  const t = ` ${motsMaj(texte)} `;
  for (const c of concurrents) {
    const n = motsMaj(c.nom);
    if (n && t.includes(` ${n} `)) return c;
  }
  return null;
}

// Notre propre maison : jamais une ligne du radar sur nous-mêmes.
const NOUS = ['GAMEDOOR41', 'GAMEDOOR', 'BUZZYOURBRAIN', 'BRAIN'].map(normSociete);
export const estNous = (nom) => NOUS.includes(normSociete(nom)) || /GAMEDOOR/.test(normSociete(nom));
export const estConcurrent = (nom, concurrents = []) => concurrents.some((c) => normSociete(c.nom) && normSociete(c.nom) === normSociete(nom));

/** 'AAAA-MM-JJ' | 'AAAA-MM' | 'AAAA' -> { date (1er du mois / 1er janvier), precision } ; sinon { null, null }. */
export function datePrecision(s, precisionDonnee) {
  const v = String(s || '').trim();
  let m;
  if ((m = v.match(/^(\d{4})-(\d{2})-(\d{2})/))) return { date: `${m[1]}-${m[2]}-${m[3]}`, precision: precisionDonnee === 'mois' || precisionDonnee === 'annee' ? precisionDonnee : 'jour' };
  if ((m = v.match(/^(\d{4})-(\d{2})$/))) return { date: `${m[1]}-${m[2]}-01`, precision: 'mois' };
  if ((m = v.match(/^(\d{4})$/))) return { date: `${m[1]}-01-01`, precision: 'annee' };
  return { date: null, precision: null };
}

/** Ligne de crm_team_buildings à partir d'un événement déjà vérifié et rapproché. */
export function ligneRadar(ev, r) {
  return {
    cle: ev.cle,
    source: ev.source,
    societe: String(ev.societe).trim().slice(0, 200),
    siren: ev.siren || null,
    ville: ev.ville || null,
    date_evenement: ev.date_evenement || null,
    precision: ev.date_evenement ? (ev.precision || 'jour') : null,
    lieu: ev.lieu || null,
    activite: ev.activite || null,
    chez_concurrent: !!ev.chez_concurrent,
    participants: Number.isInteger(ev.participants) && ev.participants > 0 ? ev.participants : null,
    url: ev.url || null,
    extrait: ev.extrait ? String(ev.extrait).trim().slice(0, 1200) : null,
    date_publication: isoJour(ev.date_publication) || null,
    rapprochement: r.rapprochement,
    client_id: r.client_id,
    prospect_id: r.prospect_id,
    donnees: ev.donnees || null,
  };
}
