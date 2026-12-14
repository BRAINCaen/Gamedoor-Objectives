// Textes d'un signal, écrits SANS IA à partir des seuls faits de la source (module PUR, testé) :
// titre, resume, pourquoi_eux, pourquoi_maintenant, comment, accroche.
// Règle absolue : aucun fait inventé, aucun chiffre deviné. Une information absente n'est pas écrite (remplir() fait
// sauter la phrase entière). Les accroches proposent un échange ; elles ne promettent ni prix ni conditions.
import { dateFR, couper, liste, pluriel, remplir, majuscule, ponctuationPropre } from './util.mjs';
import { libelleTranche, aDesSalaries, distanceKm } from './entreprise.mjs';

export const ACCROCHES = {
  creation: "Bonjour, j'ai vu que {societe} a été immatriculée{a_ville} (BODACC du {date}) : félicitations pour ce lancement ! {presentation} Quand viendra le moment de réunir votre équipe, accepteriez-vous que nous en parlions quelques minutes ?",
  reprise: "Bonjour, j'ai lu au BODACC du {date} que {societe} reprenait un fonds{a_ville}. Une reprise est souvent le bon moment pour fédérer l'équipe autour du nouveau projet. {presentation} Seriez-vous d'accord pour un court échange ?",
  demenagement: "Bonjour, j'ai vu au BODACC du {date} que {societe} {verbe}{a_ville}. De nouveaux locaux, c'est une belle occasion de réunir l'équipe. {presentation} Puis-je vous présenter ce que nous proposons, en quelques minutes ?",
  nomination: "Bonjour, j'ai vu au BODACC du {date} une évolution dans la direction de {societe}. Un moment d'équipe aide souvent à lancer une nouvelle dynamique. {presentation} Accepteriez-vous un court échange à ce sujet ?",
  recrutement: "Bonjour, j'ai vu que {societe} avait publié {offres} offres d'emploi sur France Travail depuis le {depuis}. Pour bien intégrer de nouvelles recrues, un moment d'équipe fait souvent la différence. {presentation} Pourrions-nous en parler quelques minutes ?",
  recrutement_web: "Bonjour, j'ai vu que {societe} recrutait{a_ville}{postes_txt}. Pour bien intégrer de nouvelles recrues, un moment d'équipe fait souvent la différence. {presentation} Pourrions-nous en parler quelques minutes ?",
  marche_public: "Bonjour, nous avons pris connaissance de votre consultation « {objet} », publiée au BOAMP le {date}. {presentation} Nous étudions le dossier pour vous adresser une offre par votre plateforme avant le {limite}.",
  presse: "Bonjour, j'ai lu dans {media} du {date} : « {titre} ». {angle} {presentation} Seriez-vous d'accord pour en parler quelques minutes ?",
};

const ANGLES_PRESSE = {
  ouverture: 'Félicitations pour cette étape : c\'est souvent l\'occasion de réunir toute l\'équipe.',
  recrutement: 'Pour intégrer de nouvelles recrues, un moment d\'équipe fait souvent la différence.',
  nomination: 'Félicitations pour cette nomination : un moment d\'équipe aide souvent à lancer une nouvelle dynamique.',
  evenement: 'Félicitations ! C\'est le genre de réussite qui se fête en équipe.',
};
const COMMENT_PRESSE = {
  ouverture: 'Angle : l\'ouverture ou les nouveaux locaux, un moment à fêter en équipe (inauguration, soirée d\'équipe).',
  recrutement: 'Angle : l\'intégration des nouvelles recrues (journée d\'accueil, moment d\'équipe).',
  nomination: 'Angle : la nouvelle direction, un moment de cohésion pour lancer la dynamique.',
  evenement: 'Angle : célébrer la réussite en équipe.',
};

const heureParis = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? null : new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d).replace(':', ' h ');
};

function dirigeantsTexte(f) {
  // Personnes physiques seulement, sans les commissaires aux comptes (ce ne sont pas des interlocuteurs), sans doublon.
  const vus = new Set();
  const d = (f.dirigeants || []).filter((x) => !x.personne_morale && !/commissaire aux comptes/i.test(x.qualite || '')
    && !vus.has(`${x.nom}|${x.qualite}`) && vus.add(`${x.nom}|${x.qualite}`)).slice(0, 3);
  return d.length ? liste(d.map((x) => (x.qualite ? `${x.nom} (${x.qualite})` : x.nom))) : null;
}

/** Texte cité entre « » : ses propres guillemets « » deviennent “ ” (pas de « « … » » dans une accroche). */
const citation = (s) => String(s || '').replace(/«\s*/g, '“').replace(/\s*»/g, '”');

/** « Caen (14000) » */
const lieuTexte = (f) => (f.ville ? `${f.ville}${f.code_postal ? ` (${f.code_postal})` : ''}` : null);

const phraseCrm = (f) => (f.rapprochement === 'client' ? 'Déjà venue chez nous (fiche client) : à réactiver.'
  : f.rapprochement === 'prospect' ? 'Fiche prospect déjà ouverte dans le CRM : un fait nouveau pour relancer.' : '');

function pourquoiEux(f) {
  const p = [];
  if (f.forme && !f.personne_physique) p.push(f.forme);
  if (f.personne_physique) p.push('Entreprise individuelle');
  if (f.activite) p.push(`activité : ${couper(f.activite.toLowerCase(), 160)}`);
  let phrase1 = p.length ? `${majuscule(p.join(', '))}.` : '';
  const l = lieuTexte(f);
  const km = distanceKm(f.coord);
  const lieu = l ? `${f.type === 'recrutement' ? 'Postes à' : 'Installée à'} ${l}${km !== null ? `, à environ ${km} km de Mondeville (à vol d'oiseau)` : ''}.` : '';
  let taille = '';
  if (f.effectif_code && aDesSalaries(f.effectif_code)) taille = `Effectif : ${libelleTranche(f.effectif_code)}${f.effectif_annee ? ` (INSEE, ${f.effectif_annee})` : ' (INSEE)'}.`;
  else if (f.type !== 'recrutement' && f.siren) taille = 'Effectif salarié non connu à ce jour.';
  if (f.type === 'recrutement' && f.details && f.details.web) {
    const m = f.details.metiers && f.details.metiers.length ? liste(f.details.metiers.slice(0, 4)) : '';
    const p = f.details.postes ? `${pluriel(f.details.postes, 'poste')} à pourvoir${m ? ` (${m})` : ''}.` : m ? `Postes : ${m}.` : '';
    taille = [p, taille].filter(Boolean).join(' ');
  } else if (f.type === 'recrutement' && f.details) taille = `${pluriel(f.details.offres, 'offre')} pour ${pluriel(f.details.postes, 'poste')}${f.details.metiers && f.details.metiers.length ? ` (${liste(f.details.metiers.slice(0, 4))})` : ''}.${taille ? ` ${taille}` : ''}`;
  const crm = phraseCrm(f);
  if (!phrase1 && f.societe && f.type !== 'marche_public') phrase1 = `${f.societe}.`;
  return [phrase1, lieu, taille, crm].filter(Boolean).join(' ');
}

/** Rend { titre, resume, pourquoi_eux, pourquoi_maintenant, comment, accroche }. */
export function rediger(f, { presentation, accroches = {} } = {}) {
  const d = f.details || {};
  const date = dateFR(f.date_fait);
  const a_ville = f.ville ? ` à ${f.ville}` : '';
  const dirig = dirigeantsTexte(f);
  const vars = { societe: f.societe, ville: f.ville, a_ville, date, presentation: presentation || '' };
  let t = {};

  // La presse d'abord : sa catégorie (ouverture, recrutement, nomination…) ne vient pas du BODACC ni de France Travail.
  if (f.source === 'presse') {
    Object.assign(vars, { media: d.media || 'la presse', titre: citation(d.titre), angle: ANGLES_PRESSE[f.type] || '' });
    t = {
      titre: couper(d.titre, 140),
      resume: `Article${d.media ? ` de ${d.media}` : ''} du ${date}.`,
      pourquoi_eux: [f.societe ? `${f.societe} (${d.trouvee_par}).` : 'Le titre ne nomme pas clairement l\'entreprise : lire l\'article pour l\'identifier.', phraseCrm(f)].filter(Boolean).join(' '),
      pourquoi_maintenant: `Article paru le ${date}${d.media ? ` dans ${d.media}` : ''} : « ${citation(couper(d.titre, 200))} ».`,
      comment: `Lire l'article pour ${f.societe ? 'confirmer le fait et' : ''} trouver le bon interlocuteur (dirigeant, RH ou communication). ${COMMENT_PRESSE[f.type] || ''}`.replace(/\s+/g, ' ').trim(),
    };
  } else if (f.type === 'creation') {
    const imm = d.date_immatriculation ? dateFR(d.date_immatriculation) : null;
    t = {
      titre: `${f.societe} : nouvelle entreprise${a_ville}`,
      resume: `Immatriculation publiée au BODACC du ${date}${f.activite ? ` (${couper(f.activite.toLowerCase(), 120)})` : ''}.`,
      pourquoi_maintenant: `${imm ? `Immatriculée le ${imm} au RCS, annonce` : 'Annonce'} parue au BODACC le ${date}${d.date_debut_activite ? ` ; début d'activité déclaré : ${dateFR(d.date_debut_activite)}` : ''}.`,
      comment: `Interlocuteur : le dirigeant${dirig ? ` (${dirig}, d'après l'Annuaire des entreprises)` : ''}. Angle : féliciter pour le lancement et se faire connaître pour les premiers moments d'équipe (arrivée des premiers salariés, inauguration, fin d'année).`,
    };
  } else if (f.type === 'reprise') {
    t = {
      titre: `${f.societe} reprend un fonds${a_ville}`,
      resume: `Achat de fonds publié au BODACC du ${date}${d.ancien ? ` (fonds de ${d.ancien})` : ''}${f.activite ? ` : ${couper(f.activite.toLowerCase(), 120)}` : ''}.`,
      pourquoi_maintenant: `Reprise publiée au BODACC le ${date}${d.date_debut_activite ? ` ; début d'exploitation déclaré : ${dateFR(d.date_debut_activite)}` : ''}.`,
      comment: `Interlocuteur : le nouveau dirigeant${dirig ? ` (${dirig}, d'après l'Annuaire des entreprises)` : ''}. Angle : une équipe reprise à fédérer autour du nouveau projet.`,
    };
  } else if (f.type === 'demenagement') {
    vars.verbe = d.arrivee ? "s'installe" : 'a transféré son siège';
    t = {
      titre: d.arrivee ? `${f.societe} s'installe${a_ville}` : `${f.societe} transfère son siège${a_ville}`,
      resume: d.arrivee ? `Immatriculation à la suite d'un transfert depuis un autre greffe, publiée au BODACC du ${date}.` : `Transfert du siège ou de l'établissement principal publié au BODACC du ${date}.`,
      pourquoi_maintenant: `${d.arrivee ? 'Arrivée' : 'Transfert'} publié${d.arrivee ? 'e' : ''} au BODACC le ${date}.`,
      comment: `Interlocuteur : le dirigeant ou l'office manager${dirig ? ` (dirigeants : ${dirig}, d'après l'Annuaire des entreprises)` : ''}. Angle : de nouveaux locaux, un moment fédérateur (inauguration, soirée d'équipe, découverte du quartier).`,
    };
  } else if (f.type === 'nomination' && f.source === 'bodacc') {
    t = {
      titre: `${f.societe} : changement dans l'administration`,
      resume: `Modification de l'administration (dirigeants) publiée au BODACC du ${date}.`,
      pourquoi_maintenant: `Modification de l'administration publiée au BODACC le ${date}.`,
      comment: `Interlocuteur : la direction ou les RH${dirig ? ` (dirigeants inscrits à l'Annuaire des entreprises : ${dirig})` : ''}. Angle : une direction qui évolue, un moment de cohésion pour lancer la dynamique.`,
    };
  } else if (f.source === 'recrutements_web') {
    const sup = d.support || 'le web';
    const quand = f.date_fait ? ` (${sup}, ${date})` : ` (${sup})`;
    vars.postes_txt = d.postes ? ` : ${pluriel(d.postes, 'poste')} à pourvoir` : '';
    t = {
      titre: `${f.societe} recrute${d.postes ? ` : ${pluriel(d.postes, 'poste')}` : ''}${a_ville}`,
      resume: `${f.date_fait ? `Publié le ${date} sur` : 'Trouvé sur'} ${sup} : « ${citation(couper(d.extrait, 240))} ».`,
      pourquoi_maintenant: d.contexte ? `${majuscule(couper(d.contexte, 200))}${quand}.` : `Recrutement en cours${quand}.`,
      comment: `Interlocuteur : le service RH ou la personne qui recrute. Angle : l'intégration des nouvelles recrues (journée d'accueil, moment d'équipe).${d.extrait_verifie ? '' : ' Le robot n\'a pas pu relire la page (fréquent sur les sites d\'offres et LinkedIn) : ouvrir le lien pour confirmer avant d\'appeler.'}`,
    };
  } else if (f.type === 'recrutement') {
    Object.assign(vars, { offres: d.offres, depuis: dateFR(d.depuis) });
    t = {
      titre: `${f.societe} recrute : ${pluriel(d.offres, 'offre')} en ${d.jours} jours`,
      resume: `${pluriel(d.offres, 'offre')} publiée${d.offres > 1 ? 's' : ''} sur France Travail du ${dateFR(d.depuis)} au ${dateFR(d.jusqu_au)} (${pluriel(d.postes, 'poste')})${d.communes && d.communes.length ? `, à ${liste(d.communes.slice(0, 3))}` : ''}.`,
      pourquoi_maintenant: `${pluriel(d.offres, 'offre')} publiée${d.offres > 1 ? 's' : ''} sur France Travail depuis le ${dateFR(d.depuis)}.`,
      comment: 'Interlocuteur : le service RH ou la personne qui recrute. Angle : l\'intégration des nouvelles recrues (journée d\'accueil, moment d\'équipe).',
    };
  } else if (f.type === 'marche_public') {
    const limite = d.date_limite ? dateFR(d.date_limite) : null;
    const heure = d.heure_limite ? heureParis(d.heure_limite) : null;
    Object.assign(vars, { objet: citation(couper(d.objet, 140)), limite });
    t = {
      titre: `Marché public : ${couper(d.objet, 90)}`,
      resume: `${f.societe || 'Acheteur public'} — avis publié au BOAMP le ${date}${limite ? `, réponse avant le ${limite}` : ''}.`,
      pourquoi_eux: [`Acheteur public : ${f.societe || 'non précisé'}.`, phraseCrm(f), `Objet : « ${citation(couper(d.objet, 300))} ».`, d.procedure ? `${d.procedure}.` : '',
        f.departements && f.departements.length ? `Département(s) : ${f.departements.join(', ')}.` : ''].filter(Boolean).join(' '),
      pourquoi_maintenant: `Avis publié au BOAMP le ${date}${limite ? ` ; date limite de réponse : ${limite}${heure ? ` à ${heure}` : ''}` : ''}.`,
      comment: 'Interlocuteur : l\'acheteur public, uniquement par la plateforme indiquée dans l\'avis (questions comprises). Télécharger le dossier de consultation, vérifier les lots, les critères et les pièces demandées, puis répondre avant la date limite.',
    };
  }
  const cleModele = f.source === 'presse' ? 'presse' : f.source === 'recrutements_web' ? 'recrutement_web' : f.type;
  const modele = accroches[cleModele] || ACCROCHES[cleModele] || '';
  const pe = t.pourquoi_eux || pourquoiEux(f);
  const propre = (x) => (x ? ponctuationPropre(x) : null);
  return {
    titre: couper(t.titre || f.societe || 'Signal', 160),
    resume: propre(t.resume),
    pourquoi_eux: propre(pe),
    pourquoi_maintenant: propre(t.pourquoi_maintenant),
    comment: propre(t.comment),
    accroche: propre(remplir(modele, vars)),
  };
}
