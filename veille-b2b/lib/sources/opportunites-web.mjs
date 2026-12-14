// Source « Opportunités (web) » de la veille : TOUT ce qui se passe à Caen et dans son agglomération (puis dans le
// Calvados) et qui donne une raison de proposer nos activités MAINTENANT — recrutements, ouvertures, déménagements,
// nominations, rachats, anniversaires et trophées, séminaires annoncés, marchés publics, CSE, associations, salons et
// clubs d'affaires où prospecter. Trouvé par la RECHERCHE WEB DE CLAUDE : même technique que le radar IA
// (lib/radar/ia.mjs) et que la routine « Prospection B2B » de la page Rapports de Synergia, dont les catégories sont
// reprises (les « clients des concurrents » restent au radar du lundi). Pages publiques seulement ; aucune clé France
// Travail (Allan ne veut pas de compte, 14/12/2026).
//
// Payant (API Claude) : ne part que si le secret ANTHROPIC_API_KEY existe, si la source est allumée, si c'est son jour
// (réglage opportunites_web.frequence) et si le plafond mensuel laisse la place d'un passage au plus cher estimé.
// Garde-fous contre l'invention : les mêmes que le radar (URL + extrait relu MOT POUR MOT sur la page, nom de
// l'entreprise présent sur la page ; page illisible, fréquent sur les sites d'offres et LinkedIn : gardé avec
// extrait_verifie = false et « ouvrir le lien pour confirmer »).
import { normSociete, motsMaj, isoJour, joursEntre, ajouterJours } from '../util.mjs';
import { estNous, estConcurrent } from '../radar/commun.mjs';
import { estimationEur, verifierSurPage, lirePageWeb, REGLES_LINKEDIN } from '../radar/ia.mjs';

/**
 * Catégories (reprises de la routine « Prospection B2B ») : type du signal, ce qu'on cherche, angle de l'accroche,
 * conseil d'approche. `date` : la catégorie porte une date à venir (événement, date limite). `accroche: false` : pas
 * d'appel à froid (marché public : réponse par la plateforme ; agenda : on y va).
 */
export const CATEGORIES = {
  recrutement: { type: 'recrutement', libelle: 'Recrutement en nombre',
    cherche: 'une entreprise qui recrute plusieurs personnes d\'un coup (offres d\'emploi en volume, plan de recrutement annoncé)',
    angle: 'Pour bien intégrer de nouvelles recrues, un moment d\'équipe fait souvent la différence.',
    comment: 'Interlocuteur : le service RH ou la personne qui recrute. Angle : l\'intégration des nouvelles recrues (journée d\'accueil, moment d\'équipe).' },
  ouverture: { type: 'ouverture', libelle: 'Ouverture, agrandissement, inauguration',
    cherche: 'une ouverture de site, de magasin ou d\'agence, un agrandissement, une inauguration, une installation dans l\'agglomération',
    angle: 'Félicitations ! C\'est souvent l\'occasion de réunir toute l\'équipe.',
    comment: 'Interlocuteur : le dirigeant ou le responsable du site. Angle : marquer l\'ouverture en équipe (inauguration, soirée d\'équipe).' },
  demenagement: { type: 'demenagement', libelle: 'Déménagement, nouveaux locaux',
    cherche: 'un déménagement ou une arrivée dans de nouveaux locaux',
    angle: 'De nouveaux locaux, c\'est une belle occasion de réunir l\'équipe.',
    comment: 'Interlocuteur : le dirigeant ou l\'office manager. Angle : fêter l\'emménagement (soirée d\'équipe, découverte du quartier).' },
  nomination: { type: 'nomination', libelle: 'Nouveau dirigeant ou nouveau DRH',
    cherche: 'la nomination d\'un nouveau dirigeant, directeur de site ou DRH (ses 100 premiers jours : il cherche des gestes visibles vers les équipes)',
    angle: 'Félicitations pour cette nomination : un moment d\'équipe aide souvent à lancer une nouvelle dynamique.',
    comment: 'Interlocuteur : la personne nommée, ou les RH. Angle : un geste visible vers les équipes dans ses premiers mois.' },
  changement: { type: 'changement', libelle: 'Fusion, rachat, réorganisation',
    cherche: 'une fusion, un rachat, une réorganisation, un rapprochement d\'équipes',
    angle: 'Dans une période de changement, un moment partagé aide souvent à fédérer les équipes.',
    comment: 'Interlocuteur : la direction ou les RH. Angle : fédérer les équipes dans le changement.' },
  celebration: { type: 'celebration', libelle: 'Anniversaire, trophée, label, levée de fonds',
    cherche: 'un anniversaire d\'entreprise, un trophée ou un prix, un label (Great Place to Work…), une levée de fonds, une forte croissance, de bons résultats',
    angle: 'Félicitations ! C\'est le genre de réussite qui se fête en équipe.',
    comment: 'Interlocuteur : la direction ou la communication. Angle : célébrer la réussite avec les équipes.' },
  qvct: { type: 'qvct', libelle: 'Marque employeur, QVCT, RSE',
    cherche: 'une entreprise qui communique sur la qualité de vie au travail, la marque employeur, la fidélisation des salariés, la RSE ou le bien-être (semaine de la QVCT, baromètre social, label, nouvelle politique RH), ou qui dit peiner à recruter ou à garder ses équipes',
    angle: 'Vous travaillez la qualité de vie au travail : un moment d\'équipe ludique est une action simple, visible et appréciée.',
    comment: 'Interlocuteur : les RH ou la personne chargée de la QVCT ou de la RSE. Angle : une action concrète de cohésion et de fidélisation, à inscrire dans leur plan QVCT.' },
  congres: { type: 'congres', libelle: 'Congrès, colloque, délégation à Caen', date: true,
    cherche: 'un congrès, un colloque, une convention nationale, une assemblée générale ou une délégation qui fait venir des participants à Caen (Centre des congrès, Parc des expositions, université, hôtels) : l\'organisateur cherche souvent une soirée ou une activité pour les participants',
    angle: 'Pour la soirée ou le programme des participants, nous pouvons accueillir de grands groupes à quelques minutes du centre de Caen.',
    comment: 'Interlocuteur : l\'organisateur (association, fédération, agence) ou le lieu d\'accueil. Angle : la soirée des participants ou une activité « découverte » clé en main.' },
  ecole: { type: 'ecole', libelle: 'École, université, BDE',
    cherche: 'une école, une université, un IUT, un centre de formation ou un BDE de l\'agglomération qui prépare une rentrée, l\'intégration d\'une promotion, un gala, un séminaire d\'étudiants ou une journée de cohésion',
    angle: 'Pour l\'intégration de vos étudiants ou une journée de cohésion, nos jeux en équipe fonctionnent très bien.',
    comment: 'Interlocuteur : la direction des études, le responsable de promotion ou le bureau du BDE. Angle : l\'intégration d\'une promotion, une journée de cohésion, un gala.' },
  partenaire: { type: 'partenaire', libelle: 'Partenaire possible (hôtel, lieu de séminaire, agence)',
    cherche: 'un hôtel d\'affaires, un lieu de séminaire, une agence événementielle, un traiteur, un office de tourisme ou une plateforme d\'avantages CSE qui ouvre, se développe ou cherche des activités à proposer à ses clients d\'entreprise',
    angle: 'Vos clients d\'entreprise cherchent souvent une activité d\'équipe : nous pourrions la leur proposer ensemble.',
    comment: 'Interlocuteur : le directeur ou le commercial du lieu ou de l\'agence. Angle : un partenariat (ils proposent nos activités dans leurs offres séminaire, nous leur envoyons des groupes).' },
  // 14/12/2026 : aussi les nouveaux tarifs et formules pour les groupes (encadré « Face aux concurrents » du CRM).
  concurrence: { type: 'concurrence', libelle: 'Concurrent qui ferme ou change', accroche: false,
    cherche: 'un concurrent de la zone (escape game, laser game, quiz, bowling, réalité virtuelle, activité de team building) qui ferme, est en liquidation, vend, déménage loin ou arrête son offre pour les entreprises (ses clients d\'entreprise vont chercher une autre activité), ou qui publie de nouveaux tarifs, une nouvelle formule ou une promotion pour les groupes, les entreprises ou les CSE (le prix par personne dans « fait », tel que la page l\'écrit)',
    comment: 'Ses clients d\'entreprise vont chercher autre chose : relancer nos clients et prospects qui y allaient, renforcer notre présence (fiche Google, publicité locale) et le dire à l\'équipe. Pas d\'appel au concurrent.' },
  seminaire: { type: 'seminaire', libelle: 'Séminaire, convention, événement interne', date: true,
    cherche: 'un séminaire, une convention, un kick-off, une journée du personnel ou une soirée d\'entreprise annoncés',
    angle: 'Pour ce moment, nous pouvons accueillir vos équipes à quelques minutes de Caen.',
    comment: 'Interlocuteur : l\'organisateur (RH, communication, assistante de direction). Angle : le prochain séminaire ou moment d\'équipe, à 5 minutes de Caen.' },
  marche_public: { type: 'marche_public', libelle: 'Marché public ou appel d\'offres', date: true, accroche: false,
    cherche: 'une consultation ouverte (animation, événementiel, team building, cohésion, arbre de Noël, séminaire, journée du personnel) d\'une collectivité, d\'un hôpital, d\'une université ou d\'un gros CSE, avec sa date limite',
    comment: 'Répondre uniquement par la plateforme indiquée dans l\'avis (questions comprises), avant la date limite : télécharger le dossier, vérifier les lots, les critères et les pièces demandées.' },
  cse: { type: 'cse', libelle: 'CSE, amicale du personnel',
    cherche: 'un CSE, un comité des œuvres sociales ou une amicale du personnel qui organise des sorties, un arbre de Noël ou cherche des prestataires de loisirs',
    angle: 'Pour vos sorties et vos événements du personnel, nous proposons escape games, quiz et team buildings à Mondeville.',
    comment: 'Interlocuteur : le ou la secrétaire du CSE, ou la commission loisirs. Angle : une sortie du personnel, un arbre de Noël ou un tarif CSE.' },
  association: { type: 'association', libelle: 'Association, club sportif, école',
    cherche: 'une association ou un club sportif qui se crée, fête un succès, monte ou organise un événement avec des bénévoles ou des membres à fédérer',
    angle: 'Pour fédérer vos membres ou vos bénévoles, un moment ludique en équipe fonctionne très bien.',
    comment: 'Interlocuteur : le président ou le bureau. Angle : fédérer bénévoles, joueurs ou adhérents.' },
  agenda: { type: 'agenda', libelle: 'Salon, afterwork, club d\'affaires où prospecter', date: true, accroche: false,
    cherche: 'un salon, une matinale, un afterwork ou une réunion de club d\'affaires à venir à Caen ou autour (CCI Caen Normandie, CJD, BNI, Réseau Entreprendre, MEDEF 14, CPME 14, Dirigeants Commerciaux de France, clubs des partenaires du Stade Malherbe Caen, de Caen Basket Calvados ou des Drakkars, salons CSE, forums RH), où Jules peut rencontrer des dirigeants, des RH ou des CSE',
    comment: 'À mettre dans l\'agenda de Jules : y aller avec des cartes et des bons de réduction, repérer les dirigeants, RH et élus de CSE présents.' },
};

/**
 * Familles de catégories, pour découper la recherche en passes ciblées (réglage opportunites_web.passes, 1 à 4 ; 14/12/2026 :
 * une seule recherche sur les 16 catégories rendait ~6 éléments, Claude survolant chaque piste). Chaque passe ne cherche
 * que ses catégories, avec sa part des recherches (au prorata du nombre de catégories) et ses pistes.
 */
export const FAMILLES = [
  { cle: 'entreprises', libelle: 'la vie des entreprises', categories: ['recrutement', 'ouverture', 'demenagement', 'nomination'],
    pistes: 'rubriques « ils recrutent », « ils s\'installent », « nominations », « carnet » de la presse économique et locale ; offres d\'emploi publiques ; pages actualités des entreprises ; annonces d\'inauguration' },
  { cle: 'reussites', libelle: 'les réussites et les changements', categories: ['changement', 'celebration', 'qvct'],
    pistes: 'palmarès et trophées d\'entreprises (Normandinamik, Trophées de l\'économie, CCI), labels (Great Place to Work, RSE), levées de fonds, anniversaires d\'entreprises, rachats et fusions dans la presse économique, pages « QVCT » ou « marque employeur »' },
  { cle: 'evenements', libelle: 'les événements et les lieux', categories: ['congres', 'seminaire', 'agenda', 'partenaire'],
    pistes: 'agendas du Centre des congrès de Caen, du Parc des expositions, de la CCI Caen Normandie, de l\'université et des clubs d\'entreprises ; annonces de congrès et de conventions ; hôtels d\'affaires, lieux de séminaire et agences événementielles de l\'agglomération' },
  { cle: 'collectifs', libelle: 'le public, les CSE, les associations et les écoles', categories: ['marche_public', 'cse', 'association', 'ecole', 'concurrence'],
    pistes: 'plateformes de marchés publics et sites des collectivités (Caen la Mer, Ville de Caen, Département, Région, CHU, université) ; pages des CSE et amicales du personnel ; associations et clubs sportifs ; écoles, IUT et BDE ; fermetures ou ventes d\'activités de loisirs concurrentes' },
];
// Passes -> familles regroupées (indices dans FAMILLES).
const REGROUPEMENTS = { 1: [[0, 1, 2, 3]], 2: [[0, 1], [2, 3]], 3: [[0, 1], [2], [3]], 4: [[0], [1], [2], [3]] };

/**
 * Passes de la recherche générale : [{ familles, libelle, pistes, categories, recherches }]. Les catégories coupées sont
 * retirées (une passe vide disparaît) ; les recherches (max_recherches = total du passage) sont réparties au prorata du
 * nombre de catégories, au moins 1 par passe ; jamais plus de passes que de recherches.
 */
export function passesOpportunites(ow) {
  const actives = categoriesActives(ow);
  const n = Math.min(4, Math.max(1, Math.round(Number(ow.passes) || 1)));
  const rangees = new Set(FAMILLES.flatMap((f) => f.categories));
  let passes = REGROUPEMENTS[n].map((ids) => {
    const fam = ids.map((i) => FAMILLES[i]);
    return { familles: fam.map((f) => f.cle).join('+'), libelle: fam.map((f) => f.libelle).join(', '), pistes: fam.map((f) => f.pistes).join(' ; '),
      categories: fam.flatMap((f) => f.categories).filter((c) => actives.includes(c)) };
  });
  // Une catégorie ajoutée plus tard sans famille va dans la dernière passe : jamais oubliée.
  const orphelines = actives.filter((c) => !rangees.has(c));
  if (orphelines.length) passes[passes.length - 1].categories.push(...orphelines);
  passes = passes.filter((p) => p.categories.length);
  const total = Math.max(0, Math.round(Number(ow.max_recherches) || 0));
  if (passes.length <= 1 || total <= 1) {
    // Une seule passe : toutes les catégories allumées, toutes les recherches (comportement d'avant le découpage).
    return [{ familles: FAMILLES.map((f) => f.cle).join('+'), libelle: null, pistes: null, categories: actives, recherches: total }];
  }
  while (passes.length > total) {
    const [a, b] = passes.splice(-2, 2);
    passes.push({ familles: `${a.familles}+${b.familles}`, libelle: `${a.libelle}, ${b.libelle}`, pistes: `${a.pistes} ; ${b.pistes}`, categories: [...a.categories, ...b.categories] });
  }
  // 1 recherche chacune, puis le reste à la plus forte moyenne (catégories / (recherches + 1)) : proportionnel, somme exacte.
  const r = passes.map(() => 1);
  for (let reste = total - passes.length; reste > 0; reste--) {
    let k = 0;
    passes.forEach((p, i) => { if (p.categories.length / (r[i] + 1) > passes[k].categories.length / (r[k] + 1)) k = i; });
    r[k]++;
  }
  return passes.map((p, i) => ({ ...p, recherches: r[i] }));
}

/** Volume demandé à une passe : au plus sa part de max_opportunites ; vise 20 en une passe, 12 par passe découpée. */
export function volumePasse(ow, nbPasses) {
  const max = nbPasses > 1 ? Math.max(5, Math.ceil(ow.max_opportunites / nbPasses)) : ow.max_opportunites;
  return { max, vise: Math.min(max, nbPasses > 1 ? 12 : 20) };
}

/**
 * Résultats des passes (rechercherJson) -> un seul résultat de la même forme : éléments mis bout à bout, coûts, requêtes et
 * diagnostics additionnés. `erreur` seulement si TOUTES les passes sont en erreur (sinon le détail est par passe).
 */
export function fusionnerPasses(liste) {
  const t = { elements: [], cout: { usd: 0, recherches: 0, entree: 0, sortie: 0 }, modele: null, requetes: 0, ages: {},
    diagnostic: { resultats_web: 0, recherches_vides: 0, erreurs_recherche: {}, blocs_outil: 0, requetes_web: [], texte_car: 0 } };
  const arrets = [];
  for (const r of liste) {
    t.elements.push(...(r.elements || []));
    for (const k of Object.keys(t.cout)) t.cout[k] += (r.cout && r.cout[k]) || 0;
    t.modele = t.modele || r.modele || null;
    t.requetes += r.requetes || 0;
    Object.assign(t.ages, r.ages || {});
    if (r.stop_reason && !arrets.includes(r.stop_reason)) arrets.push(r.stop_reason);
    const d = r.diagnostic;
    if (d) {
      for (const k of ['resultats_web', 'recherches_vides', 'blocs_outil', 'texte_car']) t.diagnostic[k] += d[k] || 0;
      for (const [k, n] of Object.entries(d.erreurs_recherche || {})) t.diagnostic.erreurs_recherche[k] = (t.diagnostic.erreurs_recherche[k] || 0) + n;
      t.diagnostic.requetes_web.push(...(d.requetes_web || []));
    }
  }
  t.stop_reason = arrets.join(' / ') || null;
  if (liste.length && liste.every((r) => r.erreur)) t.erreur = liste[0].erreur;
  return t;
}

export const TYPES_SOURCE_WEB = ['offre_emploi', 'linkedin', 'site_entreprise', 'presse', 'site_public', 'reseau_social', 'autre'];

export const SCHEMA_OPPORTUNITES = {
  type: 'object',
  additionalProperties: false,
  required: ['opportunites'],
  properties: {
    opportunites: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['societe', 'categorie', 'fait', 'ville', 'postes', 'date_evenement', 'url', 'extrait', 'date_publication', 'type_source', 'idee'],
        properties: {
          societe: { type: 'string', description: 'Entreprise ou organisation concernée, écrite comme dans la source (pour un salon : son organisateur).' },
          categorie: { type: 'string', enum: Object.keys(CATEGORIES) },
          fait: { type: 'string', description: 'Ce que dit la source en 3 à 15 mots, commençant par un verbe, sans le nom de l\'entreprise et sans rien ajouter (ex. « recrute 12 préparateurs à Caen », « ouvre un entrepôt à Colombelles », « fête ses 20 ans »).' },
          ville: { type: 'string', description: 'Ville concernée si la source la donne, sinon vide.' },
          postes: { type: 'integer', description: 'Recrutement : nombre de postes ou d\'offres ÉCRIT dans la source, sinon 0.' },
          date_evenement: { type: 'string', description: 'Date à venir écrite dans la source (séminaire, salon, date limite d\'un marché) : AAAA-MM-JJ, sinon vide.' },
          url: { type: 'string', description: 'Adresse exacte de la page source.' },
          extrait: { type: 'string', description: 'Phrase de la page copiée MOT POUR MOT, qui prouve le fait.' },
          date_publication: { type: 'string', description: 'Date de publication de la page (AAAA-MM-JJ) si connue, sinon vide.' },
          type_source: { type: 'string', enum: TYPES_SOURCE_WEB },
          idee: { type: 'string', description: 'Une idée d\'offre sur mesure pour CE fait, en une phrase, à partir de nos activités ; vide si les consignes le demandent.' },
        },
      },
    },
  },
};

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
// Fréquences proposées dans le CRM (réglage opportunites_web.frequence) -> jours de la semaine (0 = dimanche).
export const FREQUENCES = { lundi: [1], lundi_jeudi: [1, 4], chaque_matin: [1, 2, 3, 4, 5] };

export const jourSemaine = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();

function prochainJour(jours, iso) {
  const j = jourSemaine(iso);
  for (let k = 1; k <= 7; k++) if (jours.includes((j + k) % 7)) return JOURS[(j + k) % 7];
  return null;
}

/** Catégories allumées (réglage opportunites_web.categories) ; une catégorie inconnue du réglage est ignorée. */
/**
 * Villes sans concurrent depuis une fermeture (réglage opportunites_web.zones_vacantes, une ligne « Ville — pourquoi ») :
 * [{ ville, raison }]. Séparateurs acceptés : tiret long, tiret entouré d'espaces, deux-points. Lignes vides ignorées.
 */
export function zonesVacantes(ow) {
  return (Array.isArray(ow && ow.zones_vacantes) ? ow.zones_vacantes : [])
    .map((l) => String(l || '').trim()).filter(Boolean)
    .map((l) => { const m = l.match(/^(.+?)\s*(?:—|–|\s-\s|:)\s*(.*)$/); return m ? { ville: m[1].trim(), raison: m[2].trim() } : { ville: l, raison: '' }; })
    .filter((z) => z.ville);
}

export const categoriesActives = (ow) => Object.keys(CATEGORIES).filter((c) => !ow.categories || ow.categories[c] !== false);

/** Saison commerciale (calendrier de la routine Prospection B2B), pour orienter la recherche. */
export function saison(iso) {
  const m = Number(String(iso).slice(5, 7));
  if (m === 9 || m === 10) return 'septembre-octobre : arbres de Noël et séminaires de rentrée (les CSE bouclent Noël avant fin octobre)';
  if (m >= 11 || m === 1) return 'novembre-janvier : vœux, galettes, kick-off de début d\'année, arbres de Noël de dernière minute';
  if (m >= 2 && m <= 5) return 'février-mai : séminaires de printemps et journées de cohésion';
  return 'juin-août : fêtes d\'été, journées du personnel, séminaires de rentrée à préparer';
}

// `passe` (recherche découpée, voir passesOpportunites) : { categories, libelle, pistes } + volumePasse ; absente = tout chercher.
export function consignesOpportunites({ aujourdhui, ow, exclus = [], dejaSignales = [], linkedin = false, passe = null, volume = null }) {
  const actives = passe ? categoriesActives(ow).filter((c) => passe.categories.includes(c)) : categoriesActives(ow);
  const vacantes = zonesVacantes(ow);
  const systeme = [
    'Tu fais de la veille commerciale pour GAMEDOOR·41, à Mondeville, aux portes de Caen (Calvados, Normandie) : escape games (5 salles jouables en même temps, game masters comédiens), quiz sur un vrai plateau télé et team buildings, pour les entreprises, les CSE, les collectivités, les associations et les écoles.',
    'Ta mission : repérer TOUT ce qui se passe à Caen et dans son agglomération (puis dans le reste du Calvados) et qui donne une bonne raison de leur proposer une activité d\'équipe MAINTENANT.',
    'Nous voulons démarcher AVANT qu\'on nous demande un devis, là où les autres prestataires ne regardent pas : ne te contente pas des grands titres, fouille les pages actualités des entreprises, les publications LinkedIn des dirigeants et des RH, les agendas, les comptes rendus de conseils municipaux, les annonces de congrès, les pages des CSE et des associations.',
    'Règles absolues :',
    '- N\'inclus un élément que si tu as trouvé une page qui le dit explicitement. Pas de page, pas d\'élément.',
    '- « extrait » est une phrase copiée mot pour mot de la page (sans la reformuler ni la traduire). Elle sera comparée au texte de la page.',
    '- « fait » résume ce que dit la source sans rien ajouter. N\'invente ni ne déduis jamais un nom, une date, un lieu ou un nombre : laisse vide (ou 0) ce que la page ne dit pas.',
    '- « postes » (recrutement) est un nombre ÉCRIT dans la source (« 50 recrutements », « 12 offres ») ; sinon 0. N\'additionne jamais des offres que tu n\'as pas toutes vues.',
    '- Recrutement : « societe » est l\'employeur, jamais le site d\'offres, une agence d\'intérim ou un cabinet qui recrute pour un client qu\'il ne nomme pas.',
    '- Ignore les particuliers (anniversaires, mariages, enterrements de vie de garçon ou de jeune fille), les sorties scolaires, les faits divers, la politique, GAMEDOOR·41, BRAIN, Buzz Your Brain (c\'est nous) et nos concurrents (escape games, quiz, laser game, bowling, réalité virtuelle, trampoline…), sauf dans la catégorie « concurrence ».',
    '- « idee » est une suggestion d\'offre, pas un fait : elle s\'appuie sur le fait trouvé et sur nos activités (escape games, quiz sur plateau télé avec questions personnalisées sur l\'entreprise, team building, privatisation de l\'espace, bons cadeaux pour les salariés) ; elle ne doit affirmer aucun fait nouveau sur l\'entreprise et ne promet ni prix ni remise.',
    // 14/12/2026 : un passage avait rendu 5 éléments pour 235 résultats web lus (et 0 rejet) : la consigne bridait Claude.
    'Ce qu\'on attend : du VOLUME de pistes réelles, toutes prouvées par une page.',
    '- Garde aussi les petits faits : une PME de 15 salariés qui déménage, un nouveau directeur d\'agence, une association qui fête ses 10 ans, un club d\'entreprises qui annonce sa prochaine soirée sont de bonnes pistes. Ce n\'est pas à toi de trier les « meilleures » : l\'équipe trie.',
    '- Une même page peut donner plusieurs éléments (article « ces entreprises qui recrutent à Caen », palmarès de trophées, rubrique nominations, agenda, liste de lauréats) : un élément par entreprise ou organisation citée, chacun avec SA phrase en extrait.',
    '- Il manque la date, la ville ou le nombre ? Garde l\'élément si la page nomme bien l\'organisation et le fait ; laisse vides les champs que la page ne donne pas.',
    '- Une liste courte n\'est acceptable qu\'après avoir réellement utilisé toutes tes recherches ; une liste vide, seulement si aucune page ne parle de la zone.',
    ...(linkedin ? [REGLES_LINKEDIN] : []),
  ].join('\n');
  const depuis = ajouterJours(aujourdhui, -ow.jours);
  const max = volume ? volume.max : ow.max_opportunites;
  const vise = volume ? volume.vise : Math.min(linkedin ? 10 : 20, ow.max_opportunites);
  const demande = [
    `Nous sommes le ${aujourdhui}. Cherche ce qui a été publié depuis le ${depuis}, et les événements à venir.`,
    `Zone, dans cet ordre : ${ow.zone.join(', ')} ; puis le reste du Calvados ; la Normandie seulement pour les gros comptes ayant un site dans la zone.`,
    vacantes.length ? `Villes sans concurrent depuis une fermeture, à chercher EN PLUS de la zone (même hors du Calvados) : ${vacantes.map((z) => (z.raison ? `${z.ville} (${z.raison})` : z.ville)).join(' ; ')}. Leurs entreprises, leurs CSE, leurs collectivités et leurs associations n'y ont plus d'activité d'équipe sur place : consacre au moins une recherche à chacune de ces villes (CSE et comités d'entreprise, séminaires, recrutements, ouvertures, anniversaires d'entreprise) et écris la ville dans « ville ».` : '',
    'Ce qu\'on cherche (catégorie : définition) :',
    ...actives.map((c) => `- ${c} : ${CATEGORIES[c].cherche}${c === 'recrutement' ? ` — au moins ${ow.min_postes} postes, ou un plan de recrutement annoncé` : ''}.`),
    passe && passe.libelle ? `Cette recherche couvre SEULEMENT ces ${actives.length} catégories (${passe.libelle}) ; les autres sont cherchées à part : consacre-leur TOUTES tes recherches, en allant plus loin que les grands titres. Pistes en plus : ${passe.pistes}.` : '',
    linkedin
      ? 'Où chercher : UNIQUEMENT LinkedIn (recherche limitée à linkedin.com). Idées de recherches, une piste par recherche : « heureux d\'annoncer » nouveau poste Caen ; « nous recrutons » Caen ; « nouveaux locaux » ou « nous emménageons » Caen ; inauguration Caen ; « fête ses 10 ans » ou anniversaire entreprise Calvados ; trophée ou lauréat Calvados ; salon ou congrès Caen ; CSE Caen ; « marque employeur » Normandie ; séminaire annoncé Caen.'
      : 'Où chercher : presse économique et locale (Le Journal des entreprises Normandie, Normandinamik, Ouest-France Calvados, Actu.fr / Liberté Caen, Tendance Ouest, ici Normandie, Paris-Normandie, Les Échos), publications LinkedIn publiques d\'entreprises et de dirigeants, sites et pages actualités des entreprises, offres d\'emploi publiques (France Travail, Indeed, HelloWork, Welcome to the Jungle, LinkedIn Jobs), sites des collectivités et des marchés publics (Caen la Mer, Ville de Caen, Département du Calvados, Région Normandie, CHU de Caen, Université de Caen, marches-publics.gouv.fr, centraledesmarches.com), agenda de la CCI Caen Normandie et des clubs d\'entreprises, pages publiques des CSE et des associations.',
    `Saison commerciale en cours : ${saison(aujourdhui)}.`,
    exclus.length ? `Recrutement, employeurs à ignorer (intérim, cabinets, service public de l'emploi) : ${exclus.join(', ')}.` : '',
    dejaSignales.length ? `Déjà signalés ce mois-ci (entreprise — catégorie), ne renvoie pas le même fait : ${dejaSignales.slice(0, 120).join(' ; ')}.` : '',
    ow.idees === false ? 'Laisse « idee » vide.' : 'Pour chaque élément, donne dans « idee » une idée d\'offre sur mesure que nos concurrents n\'auraient pas eue (ex. un quiz sur l\'histoire de l\'entreprise pour ses 20 ans, un escape game d\'intégration pour la nouvelle promotion).',
    ow.consignes ? `Consignes de l'équipe : ${ow.consignes}` : '',
    'Méthode : utilise TOUTES tes recherches, chacune sur une piste différente (catégorie × commune × type de source) ; couvre chaque catégorie au moins une fois avant d\'approfondir ; ouvre les pages de liste (rubriques « nominations », « ils recrutent », « ils s\'installent », agendas, palmarès) plutôt que de t\'arrêter à leur titre.',
    `Vise au moins ${vise} éléments, au plus ${max}, les plus prometteurs d'abord. Réponds uniquement par l'objet JSON demandé.`,
  ].filter(Boolean).join('\n');
  return { systeme, demande };
}

/** Estimation prudente d'un passage (euros), pour le plafond. */
// Une estimation par requête (passes découpées : chacune paie sa part fixe de sortie) ; passe LinkedIn (linkedin_recherches,
// 0 = coupée) : requête à part, estimée de la même façon et ajoutée.
export const estimationOpportunitesEur = (ow) => Math.round((passesOpportunites(ow).reduce((s, p) => s + estimationEur(p.recherches, ow.taux_usd_eur), 0)
  + (Number(ow.linkedin_recherches) > 0 ? estimationEur(ow.linkedin_recherches, ow.taux_usd_eur) : 0)) * 100) / 100;

/**
 * La recherche est-elle lancée ? Rend { lancer, statut }. Conditions, dans l'ordre : secret ANTHROPIC_API_KEY, plafond > 0,
 * au moins une catégorie, jour prévu (ou lancement forcé), pas d'essai (sauf --avec-ia), base lisible, plafond non atteint.
 */
export function decisionOpportunites(ow, { cle, aujourdhui, forcer = false, essai = false, avecIa = false, base = false, dejaDepense = null }) {
  const non = (statut) => ({ lancer: false, statut });
  if (!cle) return non('non configurée (secret ANTHROPIC_API_KEY absent)');
  if (!(ow.plafond_mensuel_eur > 0)) return non('coupée : plafond mensuel à 0 € (réglage opportunites_web.plafond_mensuel_eur)');
  if (!categoriesActives(ow).length) return non('coupée : aucune catégorie allumée');
  const jours = FREQUENCES[ow.frequence] || FREQUENCES.lundi;
  if (!forcer && !jours.includes(jourSemaine(aujourdhui))) return non(`pas aujourd'hui (prochain passage : ${prochainJour(jours, aujourdhui)})`);
  if (essai && !avecIa) return non('non lancée : essai sans --avec-ia');
  if (!base || dejaDepense === null) return non('non lancée : sans la base, le coût du mois ne peut pas être vérifié');
  const estimation = estimationOpportunitesEur(ow);
  if (dejaDepense + estimation > ow.plafond_mensuel_eur) {
    return non(`non lancée : plafond mensuel (${ow.plafond_mensuel_eur} €) — déjà ${Math.round(dejaDepense * 100) / 100} € ce mois-ci, un passage est estimé à ${estimation} € au plus`);
  }
  return { lancer: true, statut: 'lancée' };
}

const SITES_OFFRES = { 'francetravail.fr': 'France Travail', 'pole-emploi.fr': 'France Travail', 'indeed.com': 'Indeed', 'indeed.fr': 'Indeed',
  'hellowork.com': 'HelloWork', 'welcometothejungle.com': 'Welcome to the Jungle', 'meteojob.com': 'Meteojob', 'jobteaser.com': 'JobTeaser',
  'apec.fr': 'Apec', 'cadremploi.fr': 'Cadremploi', 'monster.fr': 'Monster', 'jobijoba.com': 'Jobijoba', 'glassdoor.fr': 'Glassdoor',
  'staffsante.fr': 'Staffsanté', 'emploi-territorial.fr': 'Emploi territorial', 'choisirleservicepublic.gouv.fr': 'Choisir le service public' };
const MEDIAS = { 'ouest-france.fr': 'Ouest-France', 'actu.fr': 'Actu.fr', 'tendanceouest.com': 'Tendance Ouest', 'lejournaldesentreprises.com': 'Le Journal des entreprises',
  'normandinamik.cci.fr': 'Normandinamik', 'paris-normandie.fr': 'Paris-Normandie', 'francebleu.fr': 'ici Normandie', 'ici.fr': 'ici Normandie',
  'lesechos.fr': 'Les Échos', 'maville.com': 'maville', 'lamanchelibre.fr': 'La Manche Libre', 'liberte-caen.fr': 'Liberté Caen', 'lemoniteur.fr': 'Le Moniteur' };
const PUBLICS = { 'boamp.fr': 'le BOAMP', 'marches-publics.gouv.fr': 'la plateforme des achats de l\'État', 'centraledesmarches.com': 'la Centrale des marchés',
  'caenlamer.fr': 'le site de Caen la Mer', 'caen.fr': 'le site de la Ville de Caen', 'calvados.fr': 'le site du Département', 'normandie.fr': 'le site de la Région',
  'chu-caen.fr': 'le site du CHU de Caen', 'unicaen.fr': 'le site de l\'Université de Caen', 'caen.cci.fr': 'le site de la CCI Caen Normandie', 'cci.fr': 'le site de la CCI' };

const domaine = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const dansListe = (host, liste) => Object.keys(liste).sort((a, b) => b.length - a.length).find((d) => host === d || host.endsWith(`.${d}`));

/** Type de source d'après l'adresse (sinon celui proposé par Claude) et nom lisible du support : « Indeed », « Ouest-France ». */
export function supportWeb(url, propose) {
  const host = domaine(url);
  if (!host) return { type_source: 'autre', support: 'le web' };
  if (/(^|\.)linkedin\.com$/.test(host)) return { type_source: propose === 'offre_emploi' ? 'offre_emploi' : 'linkedin', support: 'LinkedIn' };
  if (/(^|\.)(facebook|instagram|tiktok|x|twitter|youtube)\.com$/.test(host)) return { type_source: 'reseau_social', support: host.split('.').slice(-2, -1)[0].replace(/^./, (c) => c.toUpperCase()) };
  const o = dansListe(host, SITES_OFFRES);
  if (o) return { type_source: 'offre_emploi', support: SITES_OFFRES[o] };
  const m = dansListe(host, MEDIAS);
  if (m) return { type_source: 'presse', support: MEDIAS[m] };
  const p = dansListe(host, PUBLICS);
  if (p) return { type_source: 'site_public', support: PUBLICS[p] };
  return { type_source: TYPES_SOURCE_WEB.includes(propose) ? propose : 'autre', support: host };
}

/**
 * Éléments rendus par Claude -> faits de la veille ; rend { faits, rejets:{raison:n} }. Clé : au plus un signal par
 * entreprise, catégorie et mois (par date annoncée pour un séminaire, un salon ou un marché). La fiche de l'annuaire
 * (fermée, opposée au démarchage…) est vérifiée ensuite par la veille, comme pour la presse.
 */
export async function verifierOpportunites(elements, { ow, aujourdhui, concurrents = [], lirePage = lirePageWeb } = {}) {
  const rejets = {};
  const non = (raison) => { rejets[raison] = (rejets[raison] || 0) + 1; };
  const actives = categoriesActives(ow);
  const exclus = (ow.noms_exclus || []).map(motsMaj).filter(Boolean);
  const mois = String(aujourdhui).slice(0, 7);
  const zone = (ow.zone || []).map(motsMaj).filter(Boolean);
  const dansZone = (ville) => { const v = motsMaj(ville); return !!v && zone.some((z) => v === z || v.startsWith(`${z} `)); };
  // Ville sans concurrent (zones_vacantes) : signalée comme telle, comptée comme le Calvados dans le score (lib/score.mjs).
  const vacantes = zonesVacantes(ow).map((z) => motsMaj(z.ville)).filter(Boolean);
  const vacante = (ville) => { const v = motsMaj(ville); return !!v && vacantes.some((z) => v === z || v.startsWith(`${z} `)); };
  const faits = [];
  const vus = new Set();
  for (const x of elements || []) {
    const url = String(x.url || '').trim(), extrait = String(x.extrait || '').trim(), societe = String(x.societe || '').trim();
    const categorie = String(x.categorie || '');
    const cat = CATEGORIES[categorie];
    if (!cat) { non('catégorie inconnue'); continue; }
    if (!actives.includes(categorie)) { non('catégorie coupée'); continue; }
    if (!/^https?:\/\//i.test(url)) { non('sans URL'); continue; }
    if (extrait.length < 15) { non('sans extrait'); continue; }
    if (!societe || estNous(societe)) { non(societe ? 'c\'est nous' : 'sans entreprise'); continue; }
    if (categorie !== 'concurrence' && estConcurrent(societe, concurrents)) { non('concurrent'); continue; }
    if (categorie === 'recrutement' && exclus.some((n) => ` ${motsMaj(societe)} `.includes(` ${n} `))) { non('intérim ou cabinet'); continue; }
    const postes = categorie === 'recrutement' && Number.isInteger(x.postes) && x.postes > 0 ? x.postes : null;
    if (postes !== null && postes < ow.min_postes) { non(`moins de ${ow.min_postes} postes`); continue; }
    const datePub = isoJour(x.date_publication) || null;
    if (datePub && datePub > aujourdhui) { non('date de publication dans le futur'); continue; }
    const dateEvt = cat.date ? (/^\d{4}-\d{2}-\d{2}$/.test(String(x.date_evenement || '')) ? x.date_evenement : null) : null;
    if (dateEvt && dateEvt < aujourdhui) { non('déjà passé'); continue; }
    if (categorie === 'agenda' && !dateEvt) { non('agenda sans date'); continue; }
    // Une publication ancienne n'est gardée que si elle annonce une date encore à venir.
    if (datePub && joursEntre(datePub, aujourdhui) > ow.jours && !dateEvt) { non('trop ancien'); continue; }
    const cleSoc = normSociete(societe);
    if (!cleSoc) { non('sans entreprise'); continue; }
    const k = `${categorie}|${cleSoc}|${dateEvt || ''}`;
    if (vus.has(k)) { non('doublon'); continue; }
    const v = await verifierSurPage({ url, extrait, societe }, lirePage);
    if (v.lue && !v.extraitTrouve) { non('extrait introuvable sur la page'); continue; }
    if (v.lue && !v.societeTrouvee) { non('entreprise absente de la page'); continue; }
    vus.add(k);
    const { type_source, support } = supportWeb(url, x.type_source);
    const fait = String(x.fait || '').trim().replace(/[.\s]+$/, '').slice(0, 160) || null;
    const idee = ow.idees === false ? null : String(x.idee || '').trim().replace(/[.\s]+$/, '').slice(0, 300) || null;
    faits.push({
      cle: `opportunites_web:${categorie}:${cleSoc}:${dateEvt || mois}`,
      source: 'opportunites_web',
      type: cat.type,
      date_fait: datePub,
      url,
      societe,
      personne_physique: false,
      siren: null,
      ville: String(x.ville || '').trim() || null,
      code_postal: null,
      activite: null,
      details: { web: true, categorie, fait, postes, date_evenement: dateEvt, ...(categorie === 'marche_public' && dateEvt ? { date_limite: dateEvt } : {}),
        support, type_source, extrait, extrait_verifie: !!v.lue, idee, dans_zone: dansZone(x.ville), ...(vacante(x.ville) ? { zone_vacante: true } : {}) },
      donnees: { trouve_par: 'recherche web (Claude)', categorie, fait, idee, type_source, support, extrait, extrait_verifie: !!v.lue, page_lue: !!v.lue, ...(v.autre ? { page_differente: true } : {}),
        ...(vacante(x.ville) ? { zone_vacante: true } : {}),
        postes, date_evenement: dateEvt, date_publication: datePub },
    });
  }
  return { faits, rejets };
}
