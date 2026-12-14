// Source « Recrutements (web) » de la veille : les entreprises du Calvados qui recrutent en nombre, repérées par la
// RECHERCHE WEB DE CLAUDE — même technique que le radar IA (lib/radar/ia.mjs) et que la routine « Prospection B2B » de la
// page Rapports de Synergia. Pages publiques seulement : offres d'emploi (France Travail, Indeed, HelloWork…), publications
// LinkedIn publiques, pages carrières, presse. AUCUNE clé France Travail (Allan ne veut pas ouvrir de compte, 14/12/2026).
//
// Payant (API Claude) : ne part que si le secret ANTHROPIC_API_KEY existe, si la source est allumée, si c'est son jour
// (réglage recrutements_web.frequence) et si le plafond mensuel laisse la place d'un passage au plus cher estimé.
// Garde-fous contre l'invention : les mêmes que le radar (URL + extrait relu MOT POUR MOT sur la page, nom de l'employeur
// présent sur la page ; page illisible, fréquent sur les sites d'offres et LinkedIn : gardé avec extrait_verifie = false).
import { normSociete, motsMaj, isoJour, joursEntre } from '../util.mjs';
import { estNous } from '../radar/commun.mjs';
import { estimationEur, verifierSurPage, lirePageWeb } from '../radar/ia.mjs';

export const TYPES_SOURCE_RECRUTEMENT = ['offre_emploi', 'linkedin', 'site_entreprise', 'presse', 'autre'];

export const SCHEMA_RECRUTEMENTS = {
  type: 'object',
  additionalProperties: false,
  required: ['recrutements'],
  properties: {
    recrutements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['societe', 'ville', 'postes', 'metiers', 'contexte', 'url', 'extrait', 'date_publication', 'type_source'],
        properties: {
          societe: { type: 'string', description: 'Employeur qui recrute, écrit comme dans la source (jamais le site d\'offres ni une agence).' },
          ville: { type: 'string', description: 'Ville des postes si la source la donne, sinon vide.' },
          postes: { type: 'integer', description: 'Nombre de postes, d\'offres ou de recrutements ÉCRIT dans la source, sinon 0.' },
          metiers: { type: 'string', description: 'Métiers recherchés, séparés par des virgules, si la source les donne, sinon vide.' },
          contexte: { type: 'string', description: 'Pourquoi ils recrutent si la source le dit (ouverture, agrandissement, plan annuel…), sinon vide.' },
          url: { type: 'string', description: 'Adresse exacte de la page source.' },
          extrait: { type: 'string', description: 'Phrase de la page copiée MOT POUR MOT, qui prouve le recrutement.' },
          date_publication: { type: 'string', description: 'Date de publication de la page (AAAA-MM-JJ) si connue, sinon vide.' },
          type_source: { type: 'string', enum: TYPES_SOURCE_RECRUTEMENT },
        },
      },
    },
  },
};

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
// Fréquences proposées dans le CRM (réglage recrutements_web.frequence) -> jours de la semaine (0 = dimanche).
export const FREQUENCES = { lundi: [1], lundi_jeudi: [1, 4], chaque_matin: [1, 2, 3, 4, 5] };

export const jourSemaine = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/** Prochain jour prévu (texte), pour le journal : « lundi ». */
function prochainJour(jours, iso) {
  const j = jourSemaine(iso);
  for (let k = 1; k <= 7; k++) if (jours.includes((j + k) % 7)) return JOURS[(j + k) % 7];
  return null;
}

export function consignesRecrutements({ aujourdhui, rw, lieux = [], exclus = [], dejaSignalees = [] }) {
  const systeme = [
    'Tu fais de la veille commerciale pour GAMEDOOR·41, qui propose escape games, quiz et team buildings à Mondeville, près de Caen (Calvados, Normandie).',
    'Ta mission : trouver les entreprises et organisations du Calvados (Caen et ses alentours d\'abord) qui RECRUTENT EN NOMBRE en ce moment : plusieurs postes ouverts d\'un coup, plan de recrutement annoncé, ouverture d\'un site ou d\'un magasin avec des embauches. Une équipe qui accueille de nouvelles recrues a un sujet d\'intégration : c\'est le moment de lui proposer un moment d\'équipe.',
    'Règles absolues :',
    '- N\'inclus un élément que si tu as trouvé une page qui le dit explicitement. Pas de page, pas d\'élément.',
    '- « extrait » est une phrase copiée mot pour mot de la page (sans la reformuler ni la traduire). Elle sera comparée au texte de la page.',
    '- « societe » est l\'employeur qui recrute, jamais le site d\'offres, ni une agence d\'intérim, ni un cabinet qui recrute pour un client qu\'il ne nomme pas.',
    '- « postes » est un nombre ÉCRIT dans la source (« 50 recrutements », « 12 offres », « 8 postes ») ; si la source n\'en donne pas, mets 0. N\'additionne jamais des offres que tu n\'as pas toutes vues.',
    '- N\'invente ni ne déduis jamais un nom d\'entreprise, une date, un lieu ou un nombre : laisse vide (ou 0) ce que la page ne dit pas.',
    '- Ignore les agences d\'intérim, les cabinets de recrutement, les offres anonymes, les particuliers employeurs, et GAMEDOOR·41, BRAIN, Buzz Your Brain (c\'est nous).',
    '- Si tu ne trouves rien de fiable, rends une liste vide.',
  ].join('\n');
  const depuis = isoJour(new Date(Date.parse(`${aujourdhui}T12:00:00Z`) - rw.jours * 864e5));
  const demande = [
    `Nous sommes le ${aujourdhui}. Cherche les employeurs qui recrutent en nombre dans le Calvados depuis le ${depuis} : au moins ${rw.min_postes} postes, ou un plan de recrutement annoncé.`,
    lieux.length ? `Zone visée : ${lieux.slice(0, 40).join(', ')}.` : '',
    'Où chercher : offres d\'emploi publiques (France Travail, Indeed, HelloWork, Welcome to the Jungle, Meteojob, LinkedIn Jobs), publications LinkedIn publiques (« nous recrutons », « rejoignez-nous »), pages carrières des entreprises, presse économique et locale (Le Journal des entreprises Normandie, Normandinamik, Ouest-France, Actu.fr / Liberté Caen, Tendance Ouest, ici Normandie, Paris-Normandie, Les Échos).',
    'Vise d\'abord les employeurs d\'au moins 10 salariés : sites industriels et logistiques, grandes surfaces et commerces, hôtels et restaurants, cliniques et établissements de santé, banques et assurances, centres de relation client, entreprises du numérique, associations et collectivités.',
    exclus.length ? `Employeurs à ignorer (intérim, cabinets, service public de l'emploi) : ${exclus.join(', ')}.` : '',
    dejaSignalees.length ? `Déjà signalés ce mois-ci, ne les renvoie pas : ${dejaSignalees.slice(0, 80).join(' ; ')}.` : '',
    rw.consignes ? `Consignes de l'équipe : ${rw.consignes}` : '',
    'Réponds uniquement par l\'objet JSON demandé.',
  ].filter(Boolean).join('\n');
  return { systeme, demande };
}

/** Estimation prudente d'un passage (euros), pour le plafond. */
export const estimationRecrutementsEur = (rw) => estimationEur(rw.max_recherches, rw.taux_usd_eur);

/**
 * La recherche est-elle lancée ? Rend { lancer, statut }. Conditions, dans l'ordre : secret ANTHROPIC_API_KEY, plafond > 0,
 * jour prévu (ou lancement forcé), pas d'essai (sauf --avec-ia), base lisible (coût du mois), plafond non atteint.
 */
export function decisionRecrutements(rw, { cle, aujourdhui, forcer = false, essai = false, avecIa = false, base = false, dejaDepense = null }) {
  const non = (statut) => ({ lancer: false, statut });
  if (!cle) return non('non configurée (secret ANTHROPIC_API_KEY absent)');
  if (!(rw.plafond_mensuel_eur > 0)) return non('coupée : plafond mensuel à 0 € (réglage recrutements_web.plafond_mensuel_eur)');
  const jours = FREQUENCES[rw.frequence] || FREQUENCES.lundi;
  if (!forcer && !jours.includes(jourSemaine(aujourdhui))) return non(`pas aujourd'hui (prochain passage : ${prochainJour(jours, aujourdhui)})`);
  if (essai && !avecIa) return non('non lancée : essai sans --avec-ia');
  if (!base || dejaDepense === null) return non('non lancée : sans la base, le coût du mois ne peut pas être vérifié');
  const estimation = estimationRecrutementsEur(rw);
  if (dejaDepense + estimation > rw.plafond_mensuel_eur) {
    return non(`non lancée : plafond mensuel (${rw.plafond_mensuel_eur} €) — déjà ${Math.round(dejaDepense * 100) / 100} € ce mois-ci, un passage est estimé à ${estimation} € au plus`);
  }
  return { lancer: true, statut: 'lancée' };
}

const SITES_OFFRES = { 'francetravail.fr': 'France Travail', 'pole-emploi.fr': 'France Travail', 'indeed.com': 'Indeed', 'indeed.fr': 'Indeed',
  'hellowork.com': 'HelloWork', 'welcometothejungle.com': 'Welcome to the Jungle', 'meteojob.com': 'Meteojob', 'jobteaser.com': 'JobTeaser',
  'apec.fr': 'Apec', 'cadremploi.fr': 'Cadremploi', 'monster.fr': 'Monster', 'jobijoba.com': 'Jobijoba', 'glassdoor.fr': 'Glassdoor',
  'jobs.ch': 'jobs', 'staffsante.fr': 'Staffsanté', 'emploi-territorial.fr': 'Emploi territorial', 'choisirleservicepublic.gouv.fr': 'Choisir le service public' };
const MEDIAS = { 'ouest-france.fr': 'Ouest-France', 'actu.fr': 'Actu.fr', 'tendanceouest.com': 'Tendance Ouest', 'lejournaldesentreprises.com': 'Le Journal des entreprises',
  'normandinamik.cci.fr': 'Normandinamik', 'paris-normandie.fr': 'Paris-Normandie', 'francebleu.fr': 'ici Normandie', 'ici.fr': 'ici Normandie',
  'lesechos.fr': 'Les Échos', 'maville.com': 'maville', 'lamanchelibre.fr': 'La Manche Libre', 'liberte-caen.fr': 'Liberté Caen', 'lemoniteur.fr': 'Le Moniteur' };

const domaine = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const dansListe = (host, liste) => Object.keys(liste).find((d) => host === d || host.endsWith(`.${d}`));

/** Type de source d'après l'adresse (sinon celui proposé par Claude) et nom lisible du support : « Indeed », « Ouest-France ». */
export function supportRecrutement(url, propose) {
  const host = domaine(url);
  if (!host) return { type_source: 'autre', support: 'le web' };
  if (/(^|\.)linkedin\.com$/.test(host)) return { type_source: propose === 'offre_emploi' ? 'offre_emploi' : 'linkedin', support: 'LinkedIn' };
  const o = dansListe(host, SITES_OFFRES);
  if (o) return { type_source: 'offre_emploi', support: SITES_OFFRES[o] };
  const m = dansListe(host, MEDIAS);
  if (m) return { type_source: 'presse', support: MEDIAS[m] };
  return { type_source: TYPES_SOURCE_RECRUTEMENT.includes(propose) ? propose : 'autre', support: host };
}

/**
 * Éléments rendus par Claude -> faits « recrutement » de la veille (au plus un par employeur et par mois, comme France
 * Travail) ; rend { faits, rejets:{raison:n} }. La fiche de l'annuaire (fermée, opposée au démarchage…) est vérifiée ensuite
 * par la veille, comme pour la presse.
 */
export async function verifierRecrutements(elements, { rw, aujourdhui, lirePage = lirePageWeb } = {}) {
  const rejets = {};
  const non = (raison) => { rejets[raison] = (rejets[raison] || 0) + 1; };
  const exclus = (rw.noms_exclus || []).map(motsMaj).filter(Boolean);
  const mois = String(aujourdhui).slice(0, 7);
  const faits = [];
  const vus = new Set();
  for (const x of elements || []) {
    const url = String(x.url || '').trim(), extrait = String(x.extrait || '').trim(), societe = String(x.societe || '').trim();
    if (!/^https?:\/\//i.test(url)) { non('sans URL'); continue; }
    if (extrait.length < 15) { non('sans extrait'); continue; }
    if (!societe || estNous(societe)) { non(societe ? 'c\'est nous' : 'sans employeur'); continue; }
    const nomMaj = ` ${motsMaj(societe)} `;
    if (exclus.some((n) => nomMaj.includes(` ${n} `))) { non('intérim ou cabinet'); continue; }
    const postes = Number.isInteger(x.postes) && x.postes > 0 ? x.postes : null;
    if (postes !== null && postes < rw.min_postes) { non(`moins de ${rw.min_postes} postes`); continue; }
    const datePub = isoJour(x.date_publication) || null;
    if (datePub && datePub > aujourdhui) { non('date dans le futur'); continue; }
    if (datePub && joursEntre(datePub, aujourdhui) > rw.jours) { non('trop ancien'); continue; }
    const cle = normSociete(societe);
    if (!cle) { non('sans employeur'); continue; }
    if (vus.has(cle)) { non('doublon'); continue; }
    const v = await verifierSurPage({ url, extrait, societe }, lirePage);
    if (v.lue && !v.extraitTrouve) { non('extrait introuvable sur la page'); continue; }
    if (v.lue && !v.societeTrouvee) { non('employeur absent de la page'); continue; }
    vus.add(cle);
    const { type_source, support } = supportRecrutement(url, x.type_source);
    const metiers = String(x.metiers || '').split(/\s*[,;]\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
    const contexte = String(x.contexte || '').trim() || null;
    faits.push({
      cle: `recrutements_web:${cle}:${mois}`,
      source: 'recrutements_web',
      type: 'recrutement',
      date_fait: datePub,
      url,
      societe,
      personne_physique: false,
      siren: null,
      ville: String(x.ville || '').trim() || null,
      code_postal: null,
      activite: null,
      details: { web: true, postes, metiers, contexte, support, type_source, extrait, extrait_verifie: !!v.lue },
      donnees: { trouve_par: 'recherche web (Claude)', type_source, support, extrait, extrait_verifie: !!v.lue, page_lue: !!v.lue,
        postes, metiers, contexte, date_publication: datePub },
    });
  }
  return { faits, rejets };
}
