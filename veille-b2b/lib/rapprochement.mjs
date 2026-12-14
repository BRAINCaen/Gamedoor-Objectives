// Rapprochement d'un signal avec ce que le CRM connaît déjà (module PUR, testé) :
//  1. par SIREN dans prospects.siren ;
//  2. sinon par nom normalisé (normSociete, identique au CRM) dans prospects.societe et clients.societe,
//     en essayant aussi les autres noms connus du signal (nom complet, enseignes, nom commercial).
// Résultat : rapprochement = client (déjà venu : « à réactiver »), prospect (fiche en cours : « fait nouveau ») ou nouveau.
import { normSociete, siren as sirenOk, motsMaj } from './util.mjs';

const MOTS_TROP_COURANTS = new Set(['CAEN', 'CALVADOS', 'NORMANDIE', 'FRANCE', 'MAIRIE', 'VILLE', 'COMMUNE', 'HOPITAL', 'CLINIQUE',
  'ECOLE', 'COLLEGE', 'LYCEE', 'UNIVERSITE', 'ASSOCIATION', 'RESTAURANT', 'BOULANGERIE', 'PHARMACIE', 'GARAGE', 'HOTEL', 'CAFE',
  'BAR', 'BOUTIQUE', 'MAGASIN', 'ENTREPRISE', 'SOCIETE', 'CABINET', 'AGENCE', 'CENTRE', 'MAISON', 'NOUVEAU', 'NOUVELLE', 'GROUPE',
  'SERVICES', 'SERVICE', 'CONSEIL', 'SOLUTIONS', 'TRAVAUX', 'TRANSPORTS', 'TRANSPORT', 'HOLDING', 'INVEST', 'IMMOBILIER', 'NOEL',
  'CHAMPION', 'CHAMPIONS', 'EQUIPE', 'PARTENAIRE', 'PARTENAIRES', 'JEUNES', 'ENFANTS', 'SPORT', 'SANTE', 'CULTURE', 'NATURE']);

/** Index des fiches : prospects [{id, societe, siren?}], clients [{id, societe, derniere_visite?}]. */
export function construireIndex(prospects = [], clients = []) {
  const prospectParSiren = new Map(), prospectParNom = new Map(), clientParNom = new Map();
  for (const p of prospects) {
    const s = sirenOk(p.siren); if (s && !prospectParSiren.has(s)) prospectParSiren.set(s, p);
    const n = normSociete(p.societe); if (n.length >= 3 && !prospectParNom.has(n)) prospectParNom.set(n, p);
  }
  for (const c of clients) {
    const n = normSociete(c.societe); if (n.length >= 3 && !clientParNom.has(n)) clientParNom.set(n, c);
  }
  // Noms à chercher DANS un texte (titres de presse) : assez longs et pas un mot courant.
  const noms = [];
  const vus = new Set();
  for (const f of [...clients, ...prospects]) {
    const mots = motsMaj(String(f.societe || '').replace(/\b(SAS|SARL|SA|EURL|SASU|SCI)\b\.?/gi, ' '));
    if (!mots || vus.has(mots)) continue;
    const nbMots = mots.split(' ').length, lettres = mots.replace(/[^A-Z]/g, '').length;
    if ((nbMots === 1 && (lettres < 6 || MOTS_TROP_COURANTS.has(mots))) || (nbMots > 1 && lettres < 8)) continue;
    if (mots.split(' ').every((m) => MOTS_TROP_COURANTS.has(m) || m.length <= 3)) continue;
    vus.add(mots);
    noms.push({ mots, societe: f.societe });
  }
  return { prospectParSiren, prospectParNom, clientParNom, noms, prospects: prospects.length, clients: clients.length };
}

/** Rapproche un fait. `autresNoms` : enseignes, nom complet… Rend { rapprochement, client_id, prospect_id, client, prospect, par }. */
export function rapprocher(fait, index, autresNoms = []) {
  const vide = { rapprochement: 'nouveau', client_id: null, prospect_id: null, client: null, prospect: null, par: null };
  if (!index) return vide;
  let prospect = null, par = null;
  const s = sirenOk(fait.siren);
  if (s && index.prospectParSiren.has(s)) { prospect = index.prospectParSiren.get(s); par = 'siren'; }
  const noms = [fait.societe, ...autresNoms].map(normSociete).filter((n) => n.length >= 3);
  let client = null;
  for (const n of noms) {
    if (!prospect && index.prospectParNom.has(n)) { prospect = index.prospectParNom.get(n); par = par || 'nom'; }
    if (!client && index.clientParNom.has(n)) { client = index.clientParNom.get(n); par = par || 'nom'; }
  }
  if (!prospect && !client) return vide;
  return {
    rapprochement: client ? 'client' : 'prospect',
    client_id: client ? client.id : null,
    prospect_id: prospect ? prospect.id : null,
    client, prospect, par,
  };
}
