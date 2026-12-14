// Source BODACC (annonces commerciales, API Opendatasoft de la DILA) : créations, immatriculations (dont arrivées dans le
// département), ventes et cessions de fonds (reprises), modifications avec transfert de siège (déménagements) ou de
// l'administration (changement de dirigeants). Radiations, dépôts des comptes et procédures collectives : jamais demandés.
//   https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records
import { lireJSON, urlAvec } from '../http.mjs';
import { siren as sirenOk, ajouterJours, isoJour } from '../util.mjs';
import { rangTranche, aDesSalaries } from '../entreprise.mjs';

const BASE = 'https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records';
const FAMILLES = ['creation', 'immatriculation', 'vente', 'modification'];

/** Lit toutes les annonces des familles utiles parues depuis `jours` jours dans les départements donnés (pages de 100). */
export async function lireBodacc({ departements, jours, aujourdhui, fetchImpl, delaiMs = 25000 }) {
  const depuis = ajouterJours(aujourdhui, -jours);
  const where = `numerodepartement in (${departements.map((d) => `"${d}"`).join(',')}) and dateparution>=date'${depuis}'`
    + ` and familleavis in (${FAMILLES.map((f) => `"${f}"`).join(',')}) and typeavis="annonce"`;
  const out = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const j = await lireJSON(urlAvec(BASE, { where, order_by: 'dateparution desc', limit: 100, offset }), { fetchImpl, delaiMs });
    out.push(...(j.results || []));
    if (!j.results || j.results.length < 100 || out.length >= (j.total_count || 0)) break;
  }
  return out;
}

const json = (s) => { if (!s) return null; if (typeof s === 'object') return s; try { return JSON.parse(s); } catch { return null; } };
const premier = (x) => (Array.isArray(x) ? x[0] : x) || null;

function adresse(a) {
  if (!a) return null;
  return { ville: a.ville || null, code_postal: a.codePostal || null };
}

/**
 * Une annonce -> un FAIT (ce que dit l'annonce, sans rien deviner), ou { ecarte: raison }.
 * Le fait est complété ensuite par l'annuaire, puis filtré par filtrerBodacc().
 */
export function analyserBodacc(r) {
  const famille = r.familleavis;
  const lp = json(r.listepersonnes);
  const p = premier(lp && lp.personne) || {};
  const etab = premier((json(r.listeetablissements) || {}).etablissement) || {};
  const acte = json(r.acte) || {};
  const modif = json(r.modificationsgenerales) || {};
  let type = null, raison = null;
  const details = {};

  if (famille === 'creation') {
    const cat = (acte.creation || {}).categorieCreation || '';
    if (/sans activit/i.test(cat)) raison = 'immatriculation sans activité';
    type = 'creation';
    details.categorie = cat || null;
  } else if (famille === 'immatriculation') {
    const cat = (acte.immatriculation || {}).categorieImmatriculation || acte.descriptif || '';
    type = /transfert/i.test(cat) ? 'demenagement' : 'creation';
    if (type === 'demenagement') details.arrivee = true;     // vient d'un autre greffe : s'installe dans le département
    details.categorie = cat || null;
  } else if (famille === 'vente') {
    type = 'reprise';
    const v = acte.vente || {};
    details.categorie = v.categorieVente || null;
    const prix = String(etab.origineFonds || '').match(/prix stipul[ée] de ([\d.]+)\s*euros/i);
    if (prix) details.prix = Math.round(parseFloat(prix[1]));
    const anc = premier((json(r.listeprecedentproprietaire) || {}).personne) || premier((json(r.listeprecedentexploitant) || {}).personne);
    if (anc) details.ancien = anc.denomination || anc.nomCommercial || null;   // une personne physique n'est pas nommée
  } else if (famille === 'modification') {
    const d = String(modif.descriptif || '');
    details.descriptif = d || null;
    if (/dissolution|cessation|liquidation|transmission universelle|mise en sommeil|radiation/i.test(d)) raison = 'dissolution, cessation ou transmission';
    else if (/transfert (du si[eè]ge|de l.[ée]tablissement principal)/i.test(d)) type = 'demenagement';
    else if (/administration/i.test(d)) type = 'nomination';
    else raison = 'modification sans intérêt commercial (capital, forme, nom…)';
  } else {
    raison = `famille ${famille || '?'} non suivie`;
  }
  if (raison) return { ecarte: raison, cle: `bodacc:${r.id}` };

  const pp = p.typePersonne === 'pp';
  const sir = sirenOk((p.numeroImmatriculation || {}).numeroIdentification) || sirenOk((r.registre || [])[0]);
  const lieu = adresse(etab.adresse) || adresse(p.adresseEtablissementPrincipal) || adresse(p.adresseSiegeSocial) || adresse(p.adressePP)
    || { ville: r.ville || null, code_postal: r.cp || null };
  return {
    cle: `bodacc:${r.id}`,
    source: 'bodacc',
    type,
    date_fait: isoJour(r.dateparution),
    url: r.url_complete || `https://www.bodacc.fr/pages/annonces-commerciales-detail/?q.id=id:${r.id}`,
    // Une personne physique est désignée par son nom commercial s'il existe ; sinon par son nom tel que publié.
    societe: pp ? (p.nomCommercial || [p.nom, String(p.prenom || '').split(',')[0].trim()].filter(Boolean).join(' ') || null) : (p.denomination || r.commercant || null),
    personne_physique: pp,
    siren: sir,
    ville: lieu.ville,
    code_postal: lieu.code_postal,
    activite: (etab.activite || p.activite || '').trim() || null,
    forme: p.formeJuridique || (pp ? 'Entreprise individuelle' : null),
    details: {
      ...details,
      date_immatriculation: acte.dateImmatriculation || null,
      date_debut_activite: acte.dateCommencementActivite || modif.dateCommencementActivite || null,
    },
    donnees: {
      bodacc_id: r.id, famille, publication: r.publicationavis, date_parution: r.dateparution, tribunal: r.tribunal || null,
      activite: (etab.activite || p.activite || null), forme_juridique: p.formeJuridique || null,
      capital: p.capital ? (p.capital.montantCapital || p.capital.capitalVariable || null) : null,
      administration: p.administration || null, nom_commercial: p.nomCommercial || null, ...details,
    },
  };
}

const RE_PATRIMOINE = /prise (de|d.int[ée]r[eê]ts et de) participations?|holding|location de (tous )?biens immobiliers|gestion (de son|d.un) patrimoine|marchand de biens|soci[ée]t[ée] civile/i;

/** Le fait mérite-t-il un signal ? Rend { garder: true } ou { garder: false, raison }. `fiche` = annuaire (ou null). */
export function filtrerBodacc(fait, fiche, r) {
  const b = r.bodacc;
  const non = (raison) => ({ garder: false, raison });
  if (!b.types.includes(fait.type)) return non(`type ${fait.type} désactivé`);
  if (fiche && fiche.etat === 'C') return non('entreprise fermée');
  if (fiche && fiche.opposition && r.exclure_opposition_prospection) return non('opposée à la prospection commerciale');
  const effectif = fiche ? fiche.effectif : 'NN';
  const salaries = aDesSalaries(effectif);
  const nj = (fiche && fiche.nature_juridique) || '';
  if (b.categories_juridiques_exclues.some((c) => nj.startsWith(c)) || /soci[ée]t[ée] civile/i.test(fait.forme || '')) return non('société civile (SCI…)');
  if (!salaries && fiche && fiche.naf && b.naf_exclus.includes(fiche.naf)) return non(`activité ${fiche.naf} (holding, immobilier) sans salarié`);
  if (!salaries && RE_PATRIMOINE.test(fait.activite || '')) return non('holding ou gestion de patrimoine sans salarié');
  if (fait.personne_physique && !salaries) return non('entreprise individuelle sans salarié');
  if (fait.type === 'demenagement' && rangTranche(effectif) < rangTranche(b.effectif_min)) return non('déménagement d\'une entreprise sous l\'effectif minimal');
  if (fait.type === 'nomination' && rangTranche(effectif) < rangTranche(b.effectif_min_nomination)) return non('changement de dirigeants d\'une entreprise sous l\'effectif minimal');
  if ((fait.type === 'creation' || fait.type === 'reprise') && !salaries && !b.garder_societes_sans_effectif) return non('société sans salarié déclaré');
  return { garder: true };
}
