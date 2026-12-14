// Réglages de la veille B2B (clé `veille` de crm_reglages) et du radar team building (clé `radar`), fusionnés avec les
// valeurs par défaut ci-dessous. Règles de fusion (module PUR, testé) :
//  · un objet se fusionne clé par clé (on peut ne régler qu'un seul champ) ;
//  · une liste REMPLACE la liste par défaut (pas d'ajout) ;
//  · une valeur du mauvais type (texte à la place d'un nombre…) est ignorée et signalée : la valeur par défaut reste ;
//  · une clé inconnue est ignorée et signalée (faute de frappe dans l'écran de réglages).
// La forme exacte est documentée dans README.md (section « Réglages »).

export const PRESENTATION = 'Chez GAMEDOOR·41, à Mondeville, nous accueillons les équipes des entreprises du Calvados pour des escape games, des quiz et des team buildings.';

// Agences d'intérim, cabinets et service public de l'emploi : jamais un « employeur qui recrute » (France Travail et web).
export const NOMS_INTERIM = ['ADECCO', 'MANPOWER', 'RANDSTAD', 'SYNERGIE', 'CRIT', 'START PEOPLE', 'PROMAN', 'SAMSIC EMPLOI', 'LEADER INTERIM',
  'ACTUAL', 'PARTNAIRE', 'TEMPORIS', 'DOMINO RH', 'ERGOS', 'GOJOB', 'STAFFMATCH', 'QAPA', 'SUPPLAY', 'TRIANGLE INTERIM',
  'INTERIM', 'INTERIMAIRES', 'FRANCE TRAVAIL', 'POLE EMPLOI', 'APEC', 'HAYS', 'PAGE PERSONNEL', 'MICHAEL PAGE', 'EXPECTRA', 'ARTUS'];

export const DEFAUTS_VEILLE = {
  actif: true,
  departements: ['14'],                 // BODACC et France Travail
  // presse = flux RSS de Google Actualités, réservé par Google à un « usage personnel et non commercial » :
  // ALLUMÉE le 14/12/2026 à la demande d'Allan (« je veux tout activer et j'assume »). Un admin peut l'éteindre dans le CRM
  // (Assistant › Veille B2B › ⚙️ Réglages du robot).
  // france_travail = API officielle, qui demande un compte et des clés (FT_CLIENT_ID / FT_CLIENT_SECRET) : Allan n'en veut
  // pas (14/12/2026). Les recrutements passent par opportunites_web (recherche web de Claude, pages publiques, sans clé).
  sources: { bodacc: true, boamp: true, france_travail: false, opportunites_web: true, presse: true },
  score_min: 20,                       // un signal sous ce score n'est pas écrit
  max_signaux: 60,                      // au plus N signaux écrits par passage (les meilleurs scores)
  exclure_opposition_prospection: true, // entreprises opposées à la prospection (Annuaire des entreprises) : écartées
  presentation: PRESENTATION,           // phrase de présentation reprise dans les accroches
  // Réglages lus par le CRM seulement (même clé `veille` de crm_reglages) : connus ici pour ne pas être signalés « inconnus ».
  plafond_ia_jour: 30,                  // accroches sur mesure par jour (fonction /api/accroche du CRM)
  radar_avance_jours: 120,              // le radar propose de démarcher N jours avant la même période
  synchro_hub_heures: 2,                // le CRM relance la synchro des devis du Hub si elle a plus de N heures
  accroches: {},                        // modèles d'accroche par type (creation, reprise…) remplaçant ceux de lib/textes.mjs (variables : README)
  bodacc: {
    jours: 7,                           // annonces parues depuis N jours
    types: ['creation', 'reprise', 'demenagement', 'nomination'],
    effectif_min: '01',                 // tranche INSEE minimale d'une entreprise EXISTANTE (déménagement) : 01 = 1 ou 2 salariés
    effectif_min_nomination: '11',      // changement de dirigeants : seulement à partir de 10 salariés
    garder_societes_sans_effectif: true, // création / reprise par une société encore sans salarié déclaré : gardée, score bas
    naf_exclus: ['64.20Z', '68.10Z', '68.20A', '68.20B', '68.32A'],   // holdings, marchands de biens, location immobilière
    categories_juridiques_exclues: ['65'],                            // préfixe INSEE : 65 = sociétés civiles (SCI…)
  },
  boamp: {
    jours: 14,
    departements: ['14', '50', '61', '27', '76'],
    mots_cles: ['team building', 'team-building', 'séminaire', 'seminaire', 'cohésion d\'équipe', 'cohésion', 'arbre de noël',
      'arbre de noel', 'escape game', 'jeu d\'évasion', 'sortie du personnel', 'journée du personnel', 'fête du personnel',
      'soirée du personnel', 'activités ludiques', 'animation ludique', 'enfants du personnel', 'journée thématique', 'quiz'],
    mots_exclus: ['cohésion sociale', 'cohésion des territoires', 'cohésion territoriale', 'jouets', 'cartes cadeau', 'cartes cadeaux',
      'chèques cadeaux', 'titres cadeaux', 'travaux', 'maîtrise d\'oeuvre', 'maîtrise d\'œuvre', 'hébergement', 'nettoyage',
      'séjour de cohésion', 'séjours de cohésion', 'formation', 'berceaux', 'crèche', 'crèches',
      'restauration scolaire', 'restaurant scolaire', 'intranet', 'logiciel', 'progiciel', 'site internet'],
  },
  france_travail: {
    jours: 14,
    min_offres: 5,                      // signal « recrute » à partir de N offres sur la période
    secteurs_exclus: ['78'],            // 78 = activités liées à l'emploi (intérim)
    noms_exclus: NOMS_INTERIM,
  },
  // Opportunités repérées par la recherche web de Claude : TOUT ce qui se passe à Caen et dans l'agglomération (puis dans
  // le Calvados) et qui permet de proposer nos activités — recrutements, ouvertures, déménagements, nominations, rachats,
  // anniversaires et trophées, QVCT, congrès, écoles, partenaires possibles, concurrents qui ferment, séminaires annoncés,
  // marchés publics, CSE, associations, salons et clubs d'affaires ; avec une idée d'offre sur mesure pour chacun.
  // Même technique que le radar et que la routine « Prospection B2B » de Synergia (demande d'Allan du 14/12/2026 :
  // démarcher avant qu'on nous demande un devis, là où les autres ne regardent pas).
  // Payant : il faut le secret ANTHROPIC_API_KEY ; un passage est estimé à 6,36 € au plus (25 recherches en 3 passes + 8
  // recherches LinkedIn) ; le plafond se vérifie sur le coût RÉEL des passages du mois + cette estimation.
  opportunites_web: {
    frequence: 'lundi',                 // lundi | lundi_jeudi | chaque_matin (lundi à vendredi)
    plafond_mensuel_eur: 20,            // 0 = coupée ; jamais dépassé : un passage ne part que si le coût réel du mois + son estimation y tient
    max_recherches: 25,                 // web_search max_uses par passage (total, réparti entre les passes)
    // Recherche découpée en N passes ciblées (1 à 4, familles de catégories : opportunites-web.mjs, FAMILLES) ; 1 = une seule
    // recherche sur tout. 3 depuis le 14/12/2026 : en une passe, ~6 éléments seulement par passage.
    passes: 3,
    // Passe LinkedIn en plus (recherche limitée à linkedin.com : nominations, « nous recrutons », emménagements,
    // anniversaires annoncés par les salariés et les entreprises) ; 0 = coupée. ≈ 0,30 à 0,50 € par passage.
    linkedin_recherches: 8,
    max_opportunites: 40,               // au plus N éléments demandés à Claude par passage
    jours: 30,                          // publiées depuis N jours (sauf une date annoncée encore à venir)
    min_postes: 5,                      // recrutement : nombre de postes écrit dans la source ; en dessous, écarté (sans nombre : gardé)
    effort: 'high',                     // low | medium | high — « high » depuis le 14/12/2026 : en « medium », Claude rendait 5-6 éléments pour ~230 résultats web
    taux_usd_eur: 0.95,                 // conversion du coût (facturé en dollars)
    consignes: '',                      // consignes en plus (secteurs, entreprises à viser…)
    idees: true,                        // une idée d'offre sur mesure par opportunité (suggestion de Claude, affichée comme telle)
    // Caen la Mer d'abord (dans cet ordre), puis le reste du Calvados.
    zone: ['Caen', 'Mondeville', 'Hérouville-Saint-Clair', 'Colombelles', 'Ifs', 'Bretteville-sur-Odon', 'Fleury-sur-Orne',
      'Giberville', 'Cormelles-le-Royal', 'Carpiquet', 'Verson', 'Louvigny', 'Saint-Contest', 'Épron', 'Blainville-sur-Orne',
      'Ouistreham', 'Douvres-la-Délivrande', 'Thue et Mue', 'Rots', 'Saint-Germain-la-Blanche-Herbe', 'Biéville-Beuville',
      'Cambes-en-Plaine', 'Bénouville', 'Colleville-Montgomery', 'Hermanville-sur-Mer', 'Lion-sur-Mer', 'Saint-André-sur-Orne',
      'Mouen', 'Cuverville', 'Démouville', 'Sannerville'],
    // Villes sans concurrent depuis une fermeture (veille concurrentielle du 14/12/2026, validé par Allan) : leurs entreprises,
    // leurs CSE et leurs collectivités n'ont plus d'activité d'équipe sur place ; la recherche les vise en plus de la zone,
    // même hors du Calvados. Une ligne par ville : « Ville — pourquoi » ; [] = aucune. Ne change ni le nombre de recherches
    // ni le coût (les recherches d'un passage sont réparties autrement).
    zones_vacantes: [
      'Saint-Lô — Experience Game (escape game) en liquidation judiciaire depuis le 08/09/2026, fiche Google « définitivement fermé », aucune reprise trouvée au 14/12/2026',
      'Lisieux — Laser Impact (laser game) en liquidation depuis le 26/08/2026, fiche Google « définitivement fermé », aucune reprise trouvée au 14/12/2026',
    ],
    // Catégories cherchées (lib/sources/opportunites-web.mjs, CATEGORIES) : false = coupée.
    categories: { recrutement: true, ouverture: true, demenagement: true, nomination: true, changement: true, celebration: true,
      qvct: true, congres: true, ecole: true, partenaire: true, concurrence: true, seminaire: true, marche_public: true, cse: true,
      association: true, agenda: true },
    noms_exclus: NOMS_INTERIM,          // recrutement : agences d'intérim et cabinets écartés
  },
  presse: {
    jours: 14,
    max_articles: 10,                   // au plus N signaux presse par passage
    requetes: ['Caen entreprise inauguration', 'Caen entreprise nouveaux locaux', 'Calvados entreprise s\'installe',
      'Caen entreprise recrute', 'Calvados entreprise recrutement', 'Caen nommé directeur', 'Calvados levée de fonds',
      'Caen trophées entreprises', 'Calvados entreprise déménage'],
    mots_exclus: ['escape game', 'laser game', 'bowling', 'salle de jeu', 'quiz', 'match', 'handball', 'football', 'hockey', 'rugby',
      'basket', 'malherbe', 'drakkars', 'accident', 'incendie', 'meurtre', 'proces', 'police', 'gendarmerie', 'deces', 'obseques',
      'marche de noel', 'concert', 'festival', 'spectacle', 'exposition', 'hommage', 'municipales', 'conseil municipal', 'obus',
      'magie de noel', 'village de noel', 'patinoire', 'illuminations', 'telethon', 'braderie', 'brocante'],
    // Le titre doit nommer un de ces lieux (sauf fiche du CRM citée) : Google Actualités mêle des articles nationaux.
    lieux: ['Calvados', 'Normandie', 'normand', 'normande', 'caennais', 'caennaise', 'Caen', 'Mondeville', 'Hérouville-Saint-Clair',
      'Hérouville', 'Ifs', 'Colombelles', 'Giberville', 'Cormelles-le-Royal', 'Fleury-sur-Orne', 'Louvigny', 'Carpiquet', 'Verson',
      'Bretteville-sur-Odon', 'Saint-Contest', 'Épron', 'Cambes-en-Plaine', 'Blainville-sur-Orne', 'Ouistreham', 'Douvres-la-Délivrande',
      'Courseulles-sur-Mer', 'Bayeux', 'Lisieux', 'Vire', 'Vire Normandie', 'Falaise', 'Honfleur', 'Deauville', 'Trouville', 'Trouville-sur-Mer',
      'Cabourg', 'Dives-sur-Mer', 'Houlgate', 'Villers-sur-Mer', 'Pont-l\'Évêque', 'Saint-Pierre-en-Auge', 'Livarot', 'Mézidon',
      'Condé-en-Normandie', 'Thury-Harcourt', 'Villers-Bocage', 'Aunay-sur-Odon', 'Évrecy', 'Argences', 'Troarn', 'Isigny-sur-Mer',
      'Grandcamp-Maisy', 'Merville-Franceville', 'Lion-sur-Mer', 'Bernières-sur-Mer', 'Luc-sur-Mer', 'Saint-Aubin-sur-Mer', 'Cagny',
      'Démouville', 'Grentheville', 'Soliers', 'Bourguébus', 'Saint-Germain-la-Blanche-Herbe', 'Thue et Mue', 'Bretteville-l\'Orgueilleuse',
      'Bénouville', 'Ranville', 'Colleville-Montgomery', 'Hermanville-sur-Mer', 'Biéville-Beuville', 'Saint-André-sur-Orne',
      'Saint-Martin-de-Fontenay', 'Bretteville-sur-Laize', 'Creully-sur-Seulles', 'Tilly-sur-Seulles', 'Le Molay-Littry',
      'Port-en-Bessin', 'Arromanches', 'Touques', 'Dozulé', 'Orbec', 'Mézidon Vallée d\'Auge', 'Souleuvre-en-Bocage', 'Noues de Sienne'],
  },
};

export const CONCURRENTS = [
  { nom: 'Les Mondes d\'Ailleurs', activite: 'escape game' }, { nom: 'Atome Game', activite: 'escape game' },
  { nom: 'Get Out', activite: 'escape game', requete: '"Get Out" Caen escape' }, { nom: 'Lock Quest', activite: 'escape game' },
  { nom: 'Escape Yourself', activite: 'escape game' }, { nom: 'Quiz Boxing', activite: 'quiz' },
  { nom: 'Prison Island', activite: 'jeux en équipe' }, { nom: 'Laser Game Evolution', activite: 'laser game' },
  { nom: 'Lasergames', activite: 'laser game' }, { nom: 'QuizGame', activite: 'quiz' },
  { nom: 'Bowling de Caen', activite: 'bowling', requete: '"Bowling de Caen"' }, { nom: 'Quiz Room Caen', activite: 'quiz', requete: '"Quiz Room" Caen' },
  { nom: 'SENSAS Caen', activite: 'jeux sensoriels', requete: '"Sensas" Caen' }, { nom: 'Gameside', activite: 'jeux' },
  { nom: 'Caen You Escape', activite: 'escape game', requete: '"Caen You Escape"' }, { nom: 'Trampoline Park', activite: 'trampoline' },
  { nom: 'Jokoani', activite: 'jeux' },
];

export const DEFAUTS_RADAR = {
  actif: true,
  mois: 24,                             // profondeur : cette année et l'année dernière
  sources: { presse: true, boamp: true, devis_perdus: true }, // presse allumée le 14/12/2026 : voir DEFAUTS_VEILLE.sources
  presse: {
    termes: ['team building', 'séminaire', 'sortie d\'équipe', 'cohésion d\'équipe'],
    lieux: ['Caen', 'Calvados', 'Normandie'],
  },
  concurrents: CONCURRENTS,             // { nom, activite, requete? } — requête Google Actualités par défaut : "nom" Caen
  boamp: {
    departements: ['14', '50', '61', '27', '76'],
    // « animation » seul ramène surtout des marchés hors sujet (animation périscolaire, territoriale…) : formes précises seulement.
    mots_cles: ['team building', 'team-building', 'séminaire', 'cohésion d\'équipe', 'cohésion', 'sortie du personnel',
      'journée du personnel', 'fête du personnel', 'soirée du personnel', 'arbre de noël', 'arbre de noel', 'escape game',
      'animation ludique', 'animations ludiques', 'animation du personnel', 'animation de la soirée', 'activités ludiques',
      'journée thématique'],                 // « enfants du personnel » seul ramène des places en crèche : l'arbre de Noël suffit
    mots_exclus: DEFAUTS_VEILLE.boamp.mots_exclus,
  },
  devis_perdus: { statuts: ['expired', 'cancelled'] },
  // Recherche web approfondie par Claude (module IA : publications LinkedIn publiques, sites des entreprises et des concurrents,
  // presse) : ALLUMÉE le 14/12/2026 à la demande d'Allan, plafond 25 €/mois. Il faut AUSSI le secret ANTHROPIC_API_KEY.
  ia_actif: true,
  ia_max_recherches: 25,                // web_search max_uses par passage
  // Passe LinkedIn en plus (14/12/2026, « aucun retour de LinkedIn ») : recherche limitée à linkedin.com, requête à part ;
  // 0 = coupée. Estimée avec le reste pour le plafond (≈ 4,90 € au plus à 25 + 10 recherches ; constaté ≈ 1 €).
  ia_linkedin_recherches: 10,
  ia_plafond_mensuel_eur: 25,           // 0 = rien n'est lancé ; un passage est estimé à 3,66 € au plus
  ia_taux_usd_eur: 0.95,                // conversion du coût (facturé en dollars) ; à ajuster par un admin
  ia_effort: 'high',                    // low | medium | high
  ia_consignes: '',                     // consignes en plus pour la recherche (cibles, secteurs…)
};

const estObjet = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const typeDe = (v) => (Array.isArray(v) ? 'liste' : v === null ? 'null' : typeof v === 'object' ? 'objet' : typeof v);
const NOMS_TYPE = { liste: 'une liste', objet: 'un objet', number: 'un nombre', string: 'un texte', boolean: 'vrai/faux' };

/** Fusionne `valeur` (réglages saisis) sur `defauts`. Rend { reglages, avertissements[] }. */
export function fusionnerReglages(defauts, valeur, chemin = '') {
  const avertissements = [];
  const fusion = (d, v, ch) => {
    if (v === undefined || v === null) return structuredClone(d);     // absent ou vidé : valeur par défaut, sans avertissement
    if (estObjet(d)) {
      if (!estObjet(v)) { avertissements.push(`${ch || 'réglages'} ignoré : attendu ${NOMS_TYPE.objet}`); return structuredClone(d); }
      const o = {};
      // Objet libre (ex. accroches) : toutes les clés de l'utilisateur sont gardées si ce sont des textes.
      if (!Object.keys(d).length) {
        for (const [k, x] of Object.entries(v)) if (typeof x === 'string') o[k] = x; else avertissements.push(`${ch}.${k} ignoré : attendu ${NOMS_TYPE.string}`);
        return o;
      }
      for (const k of Object.keys(d)) o[k] = fusion(d[k], v[k], ch ? `${ch}.${k}` : k);
      for (const k of Object.keys(v)) if (!(k in d)) avertissements.push(`${ch ? `${ch}.` : ''}${k} ignoré : réglage inconnu`);
      return o;
    }
    if (typeDe(d) !== typeDe(v)) { avertissements.push(`${ch} ignoré : attendu ${NOMS_TYPE[typeDe(d)] || typeDe(d)}`); return structuredClone(d); }
    if (Array.isArray(d)) {
      // Liste de textes : seulement des textes non vides ; liste d'objets (concurrents) : seulement des objets avec un nom.
      const attendObjets = d.length && estObjet(d[0]);
      const ok = v.filter((x) => (attendObjets ? estObjet(x) && typeof x.nom === 'string' && x.nom.trim() : typeof x === 'string' && x.trim()));
      if (ok.length !== v.length) avertissements.push(`${ch} : ${v.length - ok.length} élément(s) ignoré(s)`);
      return structuredClone(ok);
    }
    if (typeof d === 'number' && !Number.isFinite(v)) { avertissements.push(`${ch} ignoré : nombre invalide`); return d; }
    return v;
  };
  const reglages = fusion(defauts, valeur, chemin);
  return { reglages, avertissements };
}
