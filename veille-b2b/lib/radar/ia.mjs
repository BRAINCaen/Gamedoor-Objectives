// Radar team building : recherche web approfondie par Claude (module à part ; sa boucle sert aussi aux recrutements de la veille).
// Ne tourne que si le secret ANTHROPIC_API_KEY existe ET si le réglage radar.ia_actif vaut true ET si le plafond mensuel
// (radar.ia_plafond_mensuel_eur, 0 par défaut = jamais) laisse la place d'un passage.
//
// API (SDK officiel @anthropic-ai/sdk) : modèle claude-opus-5-5, outil serveur web_search_20260318 (max_uses réglable),
// sortie structurée output_config.format (json_schema), effort réglable, repli serveur en cas de refus
// (beta server-side-fallback-2026-07-01, fallbacks: "default"), reprise des tours « pause_turn » (au plus 4).
// Coût réel calculé depuis `usage` : jetons (tarifs ci-dessous) + recherches web à 10 $ les 1 000.
//
// Garde-fous contre l'invention : chaque élément doit avoir une URL et un extrait ; la page est relue par le robot
// (simple GET) et l'extrait doit s'y trouver (en entier, ou 60 % de ses morceaux de 5 mots), ainsi que le nom de
// l'entreprise. Page illisible (LinkedIn demande souvent une connexion) ou servie autrement au robot (bandeau de cookies,
// page anti-robot : ni l'entreprise ni le quart des mots de l'extrait) : gardé avec donnees.extrait_verifie = false.
import { texteNormal, decoderEntites, normSociete, empreinte, isoJour } from '../util.mjs';
import { appeler } from '../http.mjs';
import { datePrecision, estNous } from './commun.mjs';

export const MODELE = 'claude-opus-5-5';
export const BETA_REPLI = 'server-side-fallback-2026-07-01';
// Tarifs publics en dollars par million de jetons (documentation Claude API, relevés le 14/12/2026 ; écriture en cache
// 5 minutes = 1,25 x l'entrée). Un modèle absent de la liste (modèle de repli serveur) est compté au tarif prudent.
export const TARIFS = {
  'claude-opus-5-5': { entree: 4, sortie: 20, cache_lu: 0.2, cache_ecrit: 5 },
  'claude-opus-5': { entree: 5, sortie: 25, cache_lu: 0.5, cache_ecrit: 6.25 },
  'claude-sonnet-5-5': { entree: 2, sortie: 10, cache_lu: 0.1, cache_ecrit: 2.5 },
  'claude-sonnet-5': { entree: 2, sortie: 10, cache_lu: 0.2, cache_ecrit: 2.5 },
};
const TARIF_PRUDENT = { entree: 5, sortie: 25, cache_lu: 0.5, cache_ecrit: 6.25 };
export const PRIX_RECHERCHE_USD = 0.01;           // 10 $ les 1 000 recherches

const TYPES_SOURCE = ['linkedin', 'site_entreprise', 'site_concurrent', 'presse', 'reseau_social', 'avis', 'autre'];

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['evenements'],
  properties: {
    evenements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['societe', 'ville', 'date', 'precision', 'lieu', 'activite', 'participants', 'url', 'extrait', 'date_publication', 'type_source'],
        properties: {
          societe: { type: 'string', description: 'Entreprise ou organisation qui a fait l\'activité, écrite comme dans la source.' },
          ville: { type: 'string', description: 'Ville de l\'entreprise si la source la donne, sinon vide.' },
          date: { type: 'string', description: 'Date de l\'activité : AAAA-MM-JJ, AAAA-MM ou AAAA. Vide si la source ne la donne pas.' },
          precision: { type: 'string', enum: ['jour', 'mois', 'annee', 'inconnue'] },
          lieu: { type: 'string', description: 'Prestataire ou lieu de l\'activité, sinon vide.' },
          activite: { type: 'string', description: 'escape game, bowling, laser game, séminaire, quiz, karting…' },
          participants: { type: 'integer', description: 'Nombre de participants si la source le donne, sinon 0.' },
          url: { type: 'string', description: 'Adresse exacte de la page source.' },
          extrait: { type: 'string', description: 'Phrase de la page copiée MOT POUR MOT, qui prouve l\'activité.' },
          date_publication: { type: 'string', description: 'Date de publication de la page (AAAA-MM-JJ) si connue, sinon vide.' },
          type_source: { type: 'string', enum: TYPES_SOURCE },
        },
      },
    },
  },
};

export function consignes({ aujourdhui, mois, concurrents, urlsConnues = [], extra = '' }) {
  const systeme = [
    'Tu fais de la veille commerciale pour GAMEDOOR·41, qui propose escape games, quiz et team buildings à Mondeville, près de Caen (Calvados, Normandie).',
    'Ta mission : trouver le PLUS POSSIBLE d\'entreprises et d\'organisations du secteur (Caen, Calvados, Normandie) qui ont organisé une activité d\'équipe — team building, séminaire, convention, sortie d\'équipe ou de CSE, soirée d\'entreprise ou de fin d\'année, arbre de Noël, journée d\'intégration, olympiades, rallye, challenge inter-entreprises — avec la page qui le prouve, et où et quand si la page le dit.',
    // 14/12/2026 : un passage avait rendu 1 élément pour 237 résultats web lus : la consigne bridait Claude.
    'Ce qu\'on attend : du VOLUME, chaque élément prouvé par une page. Ce n\'est pas à toi de trier : l\'équipe trie.',
    '- Une page « références », « ils nous ont fait confiance » ou « nos clients » d\'un prestataire (escape game, lieu de séminaire, hôtel, traiteur, agence événementielle, base de loisirs) compte : un élément par client entreprise nommé, avec en extrait le passage de la page qui le nomme, recopié tel quel ; date vide si la page n\'en donne pas.',
    '- Une même publication ou un même article peut donner plusieurs éléments (une entreprise par élément).',
    '- Il manque la date, le lieu ou le nombre de participants ? Garde l\'élément si la page nomme bien l\'organisation et l\'activité ; laisse vides les champs que la page ne donne pas.',
    'Règles absolues :',
    '- N\'inclus un élément que si tu as trouvé une page qui le dit explicitement. Pas de page, pas d\'élément.',
    '- « extrait » est une phrase copiée mot pour mot de la page (sans la reformuler ni la traduire). Elle sera comparée au texte de la page.',
    '- N\'invente ni ne déduis jamais un nom d\'entreprise, une date, un lieu ou un nombre de participants : laisse vide (ou 0) ce que la page ne dit pas.',
    '- « societe » est l\'entreprise qui a fait l\'activité, jamais le prestataire qui l\'a organisée. Ignore GAMEDOOR·41, BRAIN et Buzz Your Brain (c\'est nous).',
    '- Ignore les particuliers, les enterrements de vie de garçon ou de jeune fille, les anniversaires et les sorties scolaires.',
    '- Une liste courte n\'est acceptable qu\'après avoir réellement utilisé toutes tes recherches ; une liste vide, seulement si aucune page ne parle de la zone.',
  ].join('\n');
  const depuis = new Date(`${aujourdhui}T12:00:00Z`); depuis.setUTCMonth(depuis.getUTCMonth() - mois);
  const demande = [
    `Nous sommes le ${aujourdhui}. Cherche les activités d'équipe d'entreprises du secteur de Caen, du Calvados et de la Normandie entre le ${depuis.toISOString().slice(0, 10)} et aujourd'hui.`,
    'Où chercher : publications LinkedIn publiques d\'entreprises et de salariés (« merci à toute l\'équipe pour ce team building… »), pages et actualités d\'entreprises, pages « références » ou « ils nous ont fait confiance » et publications des prestataires concurrents, presse locale (Ouest-France, Actu.fr / Liberté Caen, Tendance Ouest, ici Normandie…).',
    `Prestataires concurrents à passer en revue (leurs pages références et publications nomment souvent leurs clients entreprises) : ${concurrents.map((c) => c.nom).join(', ')}.`,
    'Autres lieux où chercher : pages références des lieux de séminaire et hôtels de l\'agglomération, agences événementielles normandes, comptes rendus de CSE, clubs d\'entreprises (CCI, réseaux de dirigeants), challenges sportifs inter-entreprises (courses, rallyes, régates), pages « vie de l\'entreprise » ou « actualités » des sites d\'entreprises.',
    urlsConnues.length ? `Ces pages sont déjà connues, ne les renvoie pas : ${urlsConnues.slice(0, 80).join(' ; ')}.` : '',
    extra ? `Consignes de l'équipe : ${extra}` : '',
    'Méthode : utilise TOUTES tes recherches, chacune sur une piste différente (type d\'activité × ville × type de source, chaque concurrent) ; ouvre les pages de liste plutôt que de t\'arrêter à leur titre.',
    'Vise au moins 20 éléments, au plus 60. Réponds uniquement par l\'objet JSON demandé.',
  ].filter(Boolean).join('\n');
  return { systeme, demande };
}

// ---------------------------------------------------------------------------------------------------------------
// PASSE LINKEDIN (14/12/2026, « j'ai aucun retour de LinkedIn ! ») : dans une recherche ouverte, LinkedIn n'apparaît
// presque jamais (Funbooker et les sites des prestataires prennent toute la place). Limitée à linkedin.com
// (allowed_domains), la recherche web rend des pages de profil (/in/), d'entreprise (/company/), d'article (/pulse/) ou
// de publication (/posts/) dont le texte reprend les publications récentes : c'est là que sont les « merci à toute
// l'équipe pour ce séminaire ». Requête séparée (petit contexte, réglable, 0 = coupée), mêmes contrôles ensuite ; la
// page LinkedIn est rarement lisible par le robot -> gardé « à confirmer » avec le lien.
// ---------------------------------------------------------------------------------------------------------------
export const DOMAINES_LINKEDIN = ['linkedin.com'];

/** Règles propres aux résultats LinkedIn (communes au radar et aux opportunités de la veille). */
export const REGLES_LINKEDIN = [
  'La recherche est limitée à linkedin.com. Les résultats sont des pages de profil (/in/…), d\'entreprise (/company/…), d\'article (/pulse/…) ou de publication (/posts/…) ; le texte d\'un profil ou d\'une page entreprise reprend souvent ses publications récentes.',
  '- « url » : l\'adresse exacte du résultat (profil, page entreprise, article ou publication) ; « extrait » : une phrase de son texte, recopiée telle quelle.',
  '- « societe » : l\'organisation concernée par le fait — l\'employeur indiqué sur le profil de la personne qui publie, ou l\'entreprise de la page. Une publication d\'un prestataire qui remercie un client NOMMÉ compte pour ce client ; une publication d\'un prestataire qui ne nomme aucun client ne compte pas.',
  '- Le profil d\'une personne n\'est jamais un élément en soi : seul compte un fait écrit dans le texte du résultat.',
].join('\n');

/** Consignes de la passe LinkedIn du radar (activités d'équipe d'entreprises du secteur). */
export function consignesLinkedin({ aujourdhui, mois, concurrents, extra = '' }) {
  const base = consignes({ aujourdhui, mois, concurrents, extra });
  const depuis = new Date(`${aujourdhui}T12:00:00Z`); depuis.setUTCMonth(depuis.getUTCMonth() - mois);
  const demande = [
    `Nous sommes le ${aujourdhui}. Cherche sur LinkedIn les publications d'entreprises et de salariés du secteur de Caen, du Calvados et de la Normandie qui racontent une activité d'équipe entre le ${depuis.toISOString().slice(0, 10)} et aujourd'hui.`,
    'Idées de recherches (varie-les, une piste par recherche) : « team building » Caen ; séminaire équipe Caen ; « soirée de fin d\'année » Caen ; « arbre de Noël » CSE Calvados ; « journée d\'intégration » Normandie ; « cohésion d\'équipe » Caen ; « merci à toute l\'équipe » séminaire Normandie ; escape game équipe Caen ; #teambuilding Normandie ; olympiades entreprise Calvados.',
    `Prestataires dont les publications remercient souvent leurs clients : ${concurrents.map((c) => c.nom).join(', ')}.`,
    extra ? `Consignes de l'équipe : ${extra}` : '',
    'Méthode : utilise TOUTES tes recherches, chacune sur une piste différente.',
    'Vise au moins 10 éléments, au plus 40. Réponds uniquement par l\'objet JSON demandé.',
  ].filter(Boolean).join('\n');
  return { systeme: `${base.systeme}\n${REGLES_LINKEDIN}`, demande };
}

/** Paramètres de la requête Messages (exportés pour les tests). `domaines` : recherche limitée à ces sites (allowed_domains). */
export function parametres({ systeme, demande, maxRecherches, effort, schema = SCHEMA, domaines = null }) {
  return {
    model: MODELE,
    max_tokens: 32000,
    betas: [BETA_REPLI],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    // Cache automatique : la boucle serveur de la recherche web relit tout le contexte à chaque tour ; mis en cache, ce
    // contexte est relu à 0,20 $ le million de jetons au lieu de 4 $ (écriture : 1,25 x l'entrée).
    cache_control: { type: 'ephemeral' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    system: systeme,
    tools: [{
      type: 'web_search_20260318', name: 'web_search', max_uses: maxRecherches,
      user_location: { type: 'approximate', city: 'Caen', region: 'Normandie', country: 'FR', timezone: 'Europe/Paris' },
      ...(domaines && domaines.length ? { allowed_domains: domaines } : {}),
    }],
    messages: [{ role: 'user', content: demande }],
  };
}

/** Coût d'une réponse (dollars) d'après usage : par tentative si usage.iterations existe (repli serveur), sinon global. */
export function coutReponse(message) {
  const u = (message && message.usage) || {};
  const tarif = (m) => TARIFS[m] || TARIF_PRUDENT;
  const prix = (x, t) => ((x.input_tokens || 0) * t.entree + (x.output_tokens || 0) * t.sortie
    + (x.cache_read_input_tokens || 0) * t.cache_lu + (x.cache_creation_input_tokens || 0) * t.cache_ecrit) / 1e6;
  let jetons = 0, entree = 0, sortie = 0;
  const its = Array.isArray(u.iterations) && u.iterations.length ? u.iterations : null;
  if (its) for (const it of its) { jetons += prix(it, tarif(it.model || message.model)); entree += (it.input_tokens || 0) + (it.cache_read_input_tokens || 0) + (it.cache_creation_input_tokens || 0); sortie += it.output_tokens || 0; }
  else { jetons = prix(u, tarif(message.model)); entree = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); sortie = u.output_tokens || 0; }
  const recherches = (u.server_tool_use && u.server_tool_use.web_search_requests)
    || (its ? its.reduce((s, it) => s + ((it.server_tool_use && it.server_tool_use.web_search_requests) || 0), 0) : 0) || 0;
  return { usd: jetons + recherches * PRIX_RECHERCHE_USD, jetons_usd: jetons, recherches, entree, sortie };
}

/**
 * La recherche IA est-elle lancée ? Rend { lancer, statut }. Conditions, dans l'ordre : réglage radar.ia_actif, secret
 * ANTHROPIC_API_KEY, plafond mensuel > 0, pas d'essai (sauf --avec-ia), base lisible (coût du mois), plafond non atteint
 * en comptant un passage au plus cher estimé.
 */
export function decisionIa(r, { cle, essai = false, avecIa = false, base = false, dejaDepense = null }) {
  const non = (statut) => ({ lancer: false, statut });
  if (!r.ia_actif) return non('désactivée (réglage radar.ia_actif)');
  if (!cle) return non('non configurée (secret ANTHROPIC_API_KEY absent)');
  if (!(r.ia_plafond_mensuel_eur > 0)) return non('non lancée : plafond mensuel à 0 € (réglage radar.ia_plafond_mensuel_eur)');
  if (essai && !avecIa) return non('non lancée : essai sans --avec-ia');
  if (!base || dejaDepense === null) return non('non lancée : sans la base, le coût du mois ne peut pas être vérifié');
  const estimation = estimationPassageEur(r);
  if (dejaDepense + estimation > r.ia_plafond_mensuel_eur) {
    return non(`non lancée : plafond mensuel (${r.ia_plafond_mensuel_eur} €) — déjà ${Math.round(dejaDepense * 100) / 100} € ce mois-ci, un passage est estimé à ${estimation} € au plus`);
  }
  return { lancer: true, statut: 'lancée' };
}

/** Plafond : estimation prudente d'un passage (pour décider de le lancer). */
export function estimationPassageEur(r) {
  // Hypothèse PRUDENTE (à recaler avec les coûts réels notés dans crm_veille_runs) : chaque recherche fait relire
  // ~30 000 jetons d'entrée (le contexte grossit à chaque tour de la boucle serveur, sans compter le cache) ; 30 000 jetons
  // de sortie (réflexion + JSON). 25 recherches : 25 x (0,01 + 0,12) + 0,60 = 3,85 $.
  // Passe LinkedIn (requête à part, ia_linkedin_recherches, 0 = coupée) : estimée de la même façon et ajoutée.
  const li = Number(r.ia_linkedin_recherches) > 0 ? estimationEur(r.ia_linkedin_recherches, r.ia_taux_usd_eur) : 0;
  return Math.round((estimationEur(r.ia_max_recherches, r.ia_taux_usd_eur) + li) * 100) / 100;
}

/** Estimation prudente (euros) d'un passage de recherche web : même hypothèse pour le radar et les recrutements. */
export function estimationEur(maxRecherches, tauxUsdEur) {
  const usd = maxRecherches * (PRIX_RECHERCHE_USD + (30000 * TARIFS[MODELE].entree) / 1e6) + (30000 * TARIFS[MODELE].sortie) / 1e6;
  return Math.round(usd * tauxUsdEur * 100) / 100;
}

/** Texte JSON final : les blocs texte APRÈS le dernier résultat d'outil, mis bout à bout. */
export function texteFinal(message) {
  const blocs = (message && message.content) || [];
  let dernierOutil = -1;
  blocs.forEach((b, i) => { if (b.type !== 'text' && b.type !== 'thinking' && b.type !== 'redacted_thinking') dernierOutil = i; });
  return blocs.slice(dernierOutil + 1).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

export function lireJsonReponse(texte) {
  try { return JSON.parse(texte); } catch { /* texte autour du JSON */ }
  const a = texte.indexOf('{'), b = texte.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(texte.slice(a, b + 1)); } catch { /* illisible */ } }
  return null;
}

/** Texte lisible d'une page HTML (scripts, styles et balises retirés). */
export function texteDePage(html) {
  return decoderEntites(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}

/**
 * Relit la page : { lue, extraitTrouve, societeTrouvee, autre? }. lirePage(url) -> texte HTML ou lève une erreur.
 * - Extrait retrouvé : en entier, OU au moins 60 % de ses morceaux de 5 mots (extrait recollé avec « … », coupé
 *   autrement, une phrase en plus ou en moins).
 * - Page « autre » (14/12/2026 : 10 rejets sur 19 au radar) : lisible, mais ni l'entreprise ni le quart des mots
 *   significatifs de l'extrait n'y sont. Ce n'est pas la page que Claude a lue (bandeau de cookies, page anti-robot servie
 *   à GitHub, contenu chargé en JavaScript) : traitée comme illisible, donc gardée « à confirmer » (extrait_verifie =
 *   false), comme une page LinkedIn. Une page qui nomme l'entreprise ou parle du même sujet avec d'autres phrases reste
 *   un rejet (« extrait introuvable »).
 */
export async function verifierSurPage(ev, lirePage) {
  let html;
  try { html = await lirePage(ev.url); } catch { return { lue: false }; }
  if (!html || html.length < 200) return { lue: false };
  const page = ` ${texteNormal(texteDePage(html))} `;
  const extrait = texteNormal(ev.extrait);
  const morceau = extrait.length > 220 ? extrait.slice(0, 220).replace(/\s\S*$/, '') : extrait;
  const soc = texteNormal(ev.societe);
  const societeTrouvee = !!soc && page.includes(soc);
  const mots = extrait.split(' ').filter(Boolean).slice(0, 80);
  let extraitTrouve = !!morceau && page.includes(morceau);
  if (!extraitTrouve && mots.length >= 8) {
    const bouts = [];
    for (let i = 0; i + 5 <= mots.length; i++) bouts.push(mots.slice(i, i + 5).join(' '));
    extraitTrouve = bouts.filter((b) => page.includes(` ${b} `)).length / bouts.length >= 0.6;
  }
  if (!extraitTrouve && !societeTrouvee) {
    const sens = [...new Set(mots.filter((m) => m.length >= 4))];
    if (sens.length >= 3 && sens.filter((m) => page.includes(` ${m} `)).length / sens.length < 0.25) return { lue: false, autre: true };
  }
  return { lue: true, extraitTrouve, societeTrouvee };
}

export const lirePageWeb = async (url) => {
  const r = await appeler(url, { delaiMs: 12000, reprises: 0, headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'fr-FR,fr' } });
  return (await r.text()).slice(0, 3_000_000);
};

/** Type de source (colonne `source` de crm_team_buildings) d'après l'adresse ; sinon celui proposé par Claude. */
export function typeSource(url, propose, concurrents = []) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return 'autre'; }
  if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
  if (/(^|\.)(facebook|instagram|tiktok|x|twitter|youtube)\.com$/.test(host)) return 'reseau_social';
  if (/(^|\.)(tripadvisor|google)\./.test(host) && /avis|review|maps/i.test(url)) return 'avis';
  if (/(^|\.)(ouest-france|actu|tendanceouest|maville|paris-normandie|lamanchelibre|liberte-caen|francebleu|lepoint|lesechos|journaldesentreprises|lemoniteur)\./.test(host)) return 'presse';
  const h = normSociete(host.split('.').slice(-2, -1)[0] || '');
  // Site d'un concurrent : le nom de domaine EST son nom (bowling-de-caen.fr), ou le contient en entier (atomegame-caen.fr).
  if (h && concurrents.some((c) => { const n = normSociete(c.nom); return n && (h === n || (n.length >= 6 && h.includes(n))); })) return 'site_concurrent';
  return TYPES_SOURCE.includes(propose) ? propose : 'autre';
}

/** Éléments rendus par Claude -> événements vérifiés ; rend { evenements, rejets:{raison:n} }. */
/**
 * Date de l'activité quand la source ne la donne pas (sinon le radar ne peut jamais la ressortir « à la même période ») :
 * « fin d'année », Noël, réveillon → décembre ; sinon le mois de publication de la page (une publication LinkedIn suit
 * l'évènement de quelques jours). Toujours précision « mois » et marquée estimée (`donnees.date_estimee`).
 */
export function dateEstimee({ activite, extrait, publication }, aujourdhui) {
  const texte = `${activite || ''} ${extrait || ''}`;
  if (/fin d.ann[ée]e|no[eë]l|r[ée]veillon|f[êe]tes de fin/i.test(texte)) {
    let annee;
    if (publication) annee = +publication.slice(5, 7) <= 2 ? +publication.slice(0, 4) - 1 : +publication.slice(0, 4);
    else annee = +aujourdhui.slice(5, 7) === 12 ? +aujourdhui.slice(0, 4) : +aujourdhui.slice(0, 4) - 1;
    return { date: `${annee}-12-01`, precision: 'mois', estimee: 'fin_annee' };
  }
  if (publication) return { date: `${publication.slice(0, 7)}-01`, precision: 'mois', estimee: 'publication' };
  return null;
}

export async function verifierElements(elements, { concurrents = [], lirePage = lirePageWeb, ages = {}, aujourdhui = isoJour(new Date()) } = {}) {
  const rejets = {};
  const non = (raison) => { rejets[raison] = (rejets[raison] || 0) + 1; };
  const evenements = [];
  const vus = new Set();
  for (const x of elements || []) {
    const url = String(x.url || '').trim(), extrait = String(x.extrait || '').trim(), societe = String(x.societe || '').trim();
    if (!/^https?:\/\//i.test(url)) { non('sans URL'); continue; }
    if (extrait.length < 15) { non('sans extrait'); continue; }
    if (!societe || estNous(societe)) { non(societe ? 'c\'est nous' : 'sans entreprise'); continue; }
    if (concurrents.some((c) => normSociete(c.nom) === normSociete(societe))) { non('prestataire, pas client'); continue; }
    const k = `${url}|${normSociete(societe)}`;
    if (vus.has(k)) { non('doublon'); continue; }
    vus.add(k);
    const v = await verifierSurPage({ url, extrait, societe }, lirePage);
    if (v.lue && !v.extraitTrouve) { non('extrait introuvable sur la page'); continue; }
    if (v.lue && !v.societeTrouvee) { non('entreprise absente de la page'); continue; }
    let d = x.precision === 'inconnue' ? { date: null, precision: null } : datePrecision(x.date, x.precision);
    const publication = isoJour(x.date_publication) || ages[url] || null;
    // Sans date, ou année seule : mois estimé (jamais en contradiction avec l'année donnée par la source).
    let est = d.date && d.precision !== 'annee' ? null : dateEstimee({ activite: x.activite, extrait, publication }, aujourdhui);
    if (est && d.date && est.date.slice(0, 4) !== d.date.slice(0, 4)) est = null;
    if (est) d = est;
    const source = typeSource(url, x.type_source, concurrents);
    evenements.push({
      cle: `${source}:${empreinte(k)}`,
      source, societe, ville: String(x.ville || '').trim() || null,
      date_evenement: d.date, precision: d.precision,
      lieu: String(x.lieu || '').trim() || null, activite: String(x.activite || '').trim() || null,
      chez_concurrent: !!(x.lieu && concurrents.some((c) => normSociete(x.lieu).includes(normSociete(c.nom)))),
      participants: Number.isInteger(x.participants) && x.participants > 0 ? x.participants : null,
      url, extrait, date_publication: publication,
      donnees: { trouve_par: 'recherche web (Claude)', extrait_verifie: v.lue ? true : false, page_lue: !!v.lue, ...(v.autre ? { page_differente: true } : {}), ...(est ? { date_estimee: est.estimee } : {}) },
    });
  }
  return { evenements, rejets };
}

/**
 * Lance la recherche. `client` = new Anthropic() (ou un faux pour les tests). Rend
 * { elements, cout:{usd, recherches, entree, sortie}, stop_reason, modele, requetes, erreur? }.
 */
export async function rechercher({ client, reglages, aujourdhui, concurrents, urlsConnues = [], maxReprises = 4 }) {
  const { systeme, demande } = consignes({ aujourdhui, mois: reglages.mois, concurrents, urlsConnues, extra: reglages.ia_consignes });
  return rechercherJson({ client, systeme, demande, schema: SCHEMA, cleListe: 'evenements', maxRecherches: reglages.ia_max_recherches, effort: reglages.ia_effort, maxReprises, aujourdhui });
}

/** Passe LinkedIn du radar : même schéma, recherche limitée à linkedin.com, ia_linkedin_recherches recherches. */
export async function rechercherLinkedin({ client, reglages, aujourdhui, concurrents, maxReprises = 4 }) {
  const { systeme, demande } = consignesLinkedin({ aujourdhui, mois: reglages.mois, concurrents, extra: reglages.ia_consignes });
  return rechercherJson({ client, systeme, demande, schema: SCHEMA, cleListe: 'evenements', maxRecherches: reglages.ia_linkedin_recherches,
    effort: reglages.ia_effort, maxReprises, domaines: DOMAINES_LINKEDIN, aujourdhui });
}

/** Additionne deux résultats de rechercherJson (passe générale + passe LinkedIn) pour le coût du mois. */
export function coutTotal(...res) {
  const t = { usd: 0, recherches: 0, entree: 0, sortie: 0 };
  for (const r of res) if (r && r.cout) for (const k of Object.keys(t)) t[k] += r.cout[k] || 0;
  return t;
}

/**
 * Boucle commune (radar, recrutements de la veille) : recherche web par Claude, réponse JSON au `schema` donné, liste lue
 * dans json[cleListe]. Rend { elements, cout, stop_reason, modele, requetes, sans_format, erreur? }.
 */
/**
 * Diagnostic d'une réponse (NOMBRES, sauf `requetes_web` : les recherches tapées par Claude, gardées dans le rapport privé
 * du CRM, jamais affichées dans le journal public) : résultats reçus par recherche, recherches vides ou en erreur (code),
 * blocs d'outil, longueur du texte final.
 */
export function diagnostiquer(message, d = { resultats_web: 0, recherches_vides: 0, erreurs_recherche: {}, blocs_outil: 0, requetes_web: [] }) {
  for (const b of (message && message.content) || []) {
    if (b.type === 'server_tool_use') {
      d.blocs_outil++;
      if (b.name === 'web_search' && b.input && b.input.query) d.requetes_web.push(String(b.input.query).slice(0, 160));
    } else if (/_tool_result$/.test(b.type || '')) {
      const c = b.content;
      if (Array.isArray(c)) {
        if (b.type === 'web_search_tool_result') { if (c.length) d.resultats_web += c.length; else d.recherches_vides++; }
      } else if (c && typeof c === 'object' && /error/.test(c.type || '') ) {
        const code = c.error_code || c.type;
        d.erreurs_recherche[code] = (d.erreurs_recherche[code] || 0) + 1;
      }
    }
  }
  return d;
}

/**
 * Date de publication donnée par la recherche web pour chaque page (`page_age` : « April 30, 2025 », « 2025-04-30 »,
 * « 3 weeks ago »…). Rend { url: 'AAAA-MM-JJ' } ; ce qui ne se lit pas est ignoré.
 */
export function agesDesPages(message, aujourdhui, ages = {}) {
  for (const b of (message && message.content) || []) {
    if (b.type !== 'web_search_tool_result' || !Array.isArray(b.content)) continue;
    for (const r of b.content) {
      if (!r || !r.url || ages[r.url]) continue;
      const d = datePageAge(r.page_age, aujourdhui);
      if (d) ages[r.url] = d;
    }
  }
  return ages;
}
export function datePageAge(age, aujourdhui) {
  const s = String(age || '').trim();
  if (!s) return null;
  let d = null;
  const rel = s.match(/^(\d+)\s*(minute|hour|day|week|month|year)s?\s+ago$/i);
  if (rel) {
    const n = +rel[1], u = rel[2].toLowerCase();
    const x = new Date(`${aujourdhui}T12:00:00Z`);
    if (u === 'day') x.setUTCDate(x.getUTCDate() - n);
    else if (u === 'week') x.setUTCDate(x.getUTCDate() - 7 * n);
    else if (u === 'month') x.setUTCMonth(x.getUTCMonth() - n);
    else if (u === 'year') x.setUTCFullYear(x.getUTCFullYear() - n);
    d = x.toISOString().slice(0, 10);
  } else {
    d = isoJour(s);
  }
  return d && d >= '2000-01-01' && d <= aujourdhui ? d : null;
}

export async function rechercherJson({ client, systeme, demande, schema, cleListe, maxRecherches, effort, maxReprises = 4, domaines = null, aujourdhui = isoJour(new Date()) }) {
  let base = parametres({ systeme, demande, maxRecherches, effort, schema, domaines });
  let messages = [...base.messages];
  const cout = { usd: 0, recherches: 0, entree: 0, sortie: 0 };
  let container = null, message = null, requetes = 0, sansFormat = false;
  const diag = diagnostiquer(null);
  const ages = {};
  for (let i = 0; i <= maxReprises; i++) {
    const params = { ...base, messages, ...(container ? { container } : {}) };
    try {
      message = await client.beta.messages.stream(params).finalMessage();
    } catch (e) {
      // Repli UNIQUE : si l'API refuse la sortie structurée avec la recherche web (400 dès la 1re requête, rien de facturé),
      // on relance sans `format` en demandant le même JSON par la consigne ; la lecture et les vérifications restent les mêmes.
      if (requetes === 0 && !sansFormat && e && e.status === 400 && /format|json_schema|output_config/i.test(String(e.message))) {
        sansFormat = true;
        base = { ...base, output_config: { effort: base.output_config.effort },
          system: `${systeme}\nRéponds uniquement par un objet JSON de la forme suivante (schéma JSON) : ${JSON.stringify(schema)}` };
        messages = [...base.messages];
        i--; continue;
      }
      // Panne après une ou plusieurs requêtes déjà facturées : on rend le coût engagé (il est noté dans le journal).
      if (requetes > 0) return { cout, stop_reason: null, modele: message && message.model, requetes, sans_format: sansFormat, diagnostic: diag, ages, elements: [], erreur: `requête ${requetes + 1} : ${String(e.message || e).slice(0, 200)}` };
      throw e;
    }
    requetes++;
    diagnostiquer(message, diag);
    agesDesPages(message, aujourdhui, ages);
    const c = coutReponse(message);
    cout.usd += c.usd; cout.recherches += c.recherches; cout.entree += c.entree; cout.sortie += c.sortie;
    if (message.container && message.container.id) container = message.container.id;
    if (message.stop_reason !== 'pause_turn') break;
    messages = [...messages, { role: 'assistant', content: message.content }];   // le serveur reprend où il s'était arrêté
  }
  const texte = texteFinal(message);
  diag.texte_car = texte.length;
  const res = { cout, stop_reason: message.stop_reason, modele: message.model, requetes, sans_format: sansFormat, diagnostic: diag, ages, elements: [] };
  if (message.stop_reason === 'refusal') return { ...res, erreur: `refus du modèle${message.stop_details && message.stop_details.category ? ` (${message.stop_details.category})` : ''}` };
  if (message.stop_reason === 'pause_turn') return { ...res, erreur: 'recherche encore en pause après les reprises autorisées' };
  const json = lireJsonReponse(texte);
  if (!json || !Array.isArray(json[cleListe])) return { ...res, erreur: `réponse illisible (stop_reason ${message.stop_reason})` };
  return { ...res, elements: json[cleListe] };
}
