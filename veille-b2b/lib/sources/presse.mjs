// Source PRESSE : Google Actualités en RSS (https://news.google.com/rss/search?q=...&hl=fr&gl=FR&ceid=FR:fr).
// L'opérateur when:Nd limite aux N derniers jours (vérifié : when:14d, when:730d ; « when:24m » ne rend rien).
// Le flux ne donne que le titre, la date et le média : l'entreprise n'est nommée QUE si son nom figure dans le titre,
// soit parce que c'est une fiche connue du CRM, soit par une tournure explicite (« l'entreprise X », « X, l'enseigne… »).
// Jamais de nom deviné : sinon le signal reste sans entreprise, avec un score bas.
import { lireTexte, urlAvec, limiteur } from '../http.mjs';
import { decoderEntites, isoJour, motsMaj, texteNormal, empreinte } from '../util.mjs';

const RSS = 'https://news.google.com/rss/search';
const attendreGoogle = limiteur(700);

export function urlRecherche(requete, jours) {
  return urlAvec(RSS, { q: jours ? `${requete} when:${jours}d` : requete, hl: 'fr', gl: 'FR', ceid: 'FR:fr' });
}

/** Lit une requête : rend les articles { titre, media, url, guid, date }. */
export async function lireRss(requete, { jours, fetchImpl, delaiMs = 15000 } = {}) {
  const xml = await lireTexte(urlRecherche(requete, jours), { fetchImpl, delaiMs, attendre: fetchImpl ? null : attendreGoogle, headers: { 'Accept-Language': 'fr-FR,fr' } });
  return analyserRss(xml);
}

/** XML RSS -> articles. Le titre perd son suffixe « - Média ». */
export function analyserRss(xml) {
  const items = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const i = m[1];
    const champ = (nom) => { const x = i.match(new RegExp(`<${nom}[^>]*>([\\s\\S]*?)</${nom}>`)); return x ? decoderEntites(x[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim() : ''; };
    const media = champ('source');
    let titre = champ('title');
    if (media && titre.endsWith(` - ${media}`)) titre = titre.slice(0, -(media.length + 3)).trim();
    const date = isoJour(champ('pubDate'));
    const url = champ('link');
    if (!titre || !url) continue;
    items.push({ titre, media: media || null, url, guid: champ('guid') || url, date });
  }
  return items;
}

/** Retire les doublons : même lien, ou même titre repris par plusieurs médias (on garde le plus ancien). */
export function dedoublonnerArticles(articles) {
  const parTitre = new Map();
  for (const a of articles) {
    const k = texteNormal(a.titre).replace(/^(liberte caen|caen)\s+/, '').slice(0, 90);
    const deja = parTitre.get(k);
    const medias = [...new Set([...(deja ? deja.medias : []), a.media].filter(Boolean))];
    if (!deja || (a.date && deja.date && a.date < deja.date)) parTitre.set(k, { ...a, medias });
    else deja.medias = medias;
  }
  const vusUrl = new Set();
  return [...parTitre.values()].filter((a) => !vusUrl.has(a.url) && vusUrl.add(a.url));
}

// Mots qui ne sont jamais un nom d'entreprise à eux seuls (lieux, mots courants en tête de phrase).
const PAS_UNE_ENTREPRISE = new Set(['CAEN', 'CALVADOS', 'NORMANDIE', 'MONDEVILLE', 'HEROUVILLE', 'IFS', 'LISIEUX', 'BAYEUX', 'ROUEN',
  'CHERBOURG', 'ALENCON', 'EVREUX', 'LE HAVRE', 'FRANCE', 'PARIS', 'DEAUVILLE', 'VIRE', 'FALAISE', 'HONFLEUR', 'OUISTREHAM', 'LA VILLE',
  'LE', 'LA', 'LES', 'UN', 'UNE', 'CE', 'CETTE', 'CET', 'SON', 'SA', 'SES', 'LEUR', 'NOTRE', 'VOTRE', 'IL', 'ELLE', 'ILS', 'ON', 'NOUVEAU',
  'NOUVELLE', 'GRAND', 'PETIT', 'VIDEO', 'PHOTOS', 'REPORTAGE', 'ENTRETIEN', 'INTERVIEW', 'EXCLUSIF', 'DIRECT', 'EUROPE', 'MAIRIE',
  'NOEL', 'FIN', 'ETE', 'HIVER', 'PRINTEMPS', 'AUTOMNE', 'JANVIER', 'SEPTEMBRE', 'RENTREE', 'IA']);

const MAJ = "[A-ZÀ-ÖØ-Þ0-9][\\wÀ-ÖØ-öø-ÿ&'’.-]*";
const NOM = `(${MAJ}(?:\\s+(?:de\\s+|du\\s+|des\\s+|d['’])?${MAJ}){0,3})`;
const TOURNURES = [
  new RegExp(`(?:l['’]entreprise|la soci[ée]t[ée]|le groupe|l['’]enseigne|la start-?up|le cabinet|la PME|l['’]industriel|le laboratoire|la marque|la cha[iî]ne)\\s+${NOM}`, 'u'),
  new RegExp(`${NOM},\\s+(?:l['’]entreprise|la soci[ée]t[ée]|le groupe|l['’]enseigne|la start-?up|le sp[ée]cialiste|le leader|la PME|l['’]industriel|la marque)\\b`, 'u'),
  // « le team building de X », « le séminaire annuel X » (jamais « séminaire de » seul : ce sont souvent des séminaires religieux).
  new RegExp(`(?:[Tt]eam[- ]building|[Ss][ée]minaire annuel|[Ss][ée]minaire d['’]entreprise|[Jj]ourn[ée]e de coh[ée]sion|[Ss]ortie d['’][ée]quipe)\\s+(?:de\\s+l['’]entreprise\\s+|de\\s+|d['’]|du\\s+|des\\s+)?${NOM}`, 'u'),
  new RegExp(`(?:salari[ée]s|collaborateurs|collaboratrices|[ée]quipes|employ[ée]s|agents)\\s+(?:de\\s+l['’]entreprise\\s+|de\\s+|d['’]|du\\s+)${NOM}`, 'u'),
];

/** Nom d'entreprise écrit en toutes lettres dans le titre par une tournure explicite, ou null. */
export function entrepriseParTournure(titre) {
  // « le Groupe Barrière », « L'Entreprise X » : l'article et le mot d'introduction passent en minuscules pour les tournures.
  const t = String(titre || '').replace(/[«»"“”]/g, ' ')
    .replace(/\b(Le|La|L['’])\s*(Groupe|Entreprise|Soci[ée]t[ée]|Enseigne|Start-?up|Cabinet|Marque|Cha[iî]ne|Industriel|Laboratoire)\b/gu, (m) => m.toLowerCase())
    .replace(/\b(le|la|l['’])\s*(Groupe|Entreprise|Soci[ée]t[ée]|Enseigne|Start-?up|Cabinet|Marque|Cha[iî]ne|Industriel|Laboratoire)\b/gu, (m) => m.toLowerCase());
  for (const re of TOURNURES) {
    const m = t.match(re);
    if (!m) continue;
    const nom = m[1].replace(/[.,;:]+$/, '').trim();
    const maj = motsMaj(nom);
    if (maj.replace(/[^A-Z]/g, '').length < 3 || PAS_UNE_ENTREPRISE.has(maj)) continue;
    return nom;
  }
  return null;
}

/**
 * Cherche dans un titre le nom d'une fiche connue du CRM (index construit par rapprochement.mjs).
 * Sécurités : nom d'au moins 6 lettres s'il tient en un mot, 8 sinon ; jamais un lieu ou un mot courant.
 */
export function entrepriseConnueDansTitre(titre, index) {
  if (!index || !index.noms || !index.noms.length) return null;
  const t = ` ${motsMaj(titre)} `;
  let meilleur = null;
  for (const n of index.noms) {
    if (!t.includes(` ${n.mots} `)) continue;
    if (!meilleur || n.mots.length > meilleur.mots.length) meilleur = n;
  }
  return meilleur ? meilleur.societe : null;
}

// Catégories d'articles utiles à la veille (titre normalisé). L'ordre compte : la première trouvée l'emporte.
export const CATEGORIES_PRESSE = [
  { type: 'ouverture', re: /\b(inaugur\w*|ouvre|ouvrira|ouverture|s installe\w*|s implante\w*|nouveaux? locaux|nouveau siege|demenage\w*|emmenage\w*|agrandi\w*|extension|implantation)\b/ },
  { type: 'recrutement', re: /\b(recrut\w*|embauch\w*|cherche \d+|\d+ emplois|\d+ postes|creation d emplois|offres d emploi)\b/ },
  { type: 'nomination', re: /\b(nomme|nommee|nomination|prend la tete|nouveau directeur|nouvelle directrice|nouveau president|nouvelle presidente|nouveau pdg|nouveau dirigeant|succede)\b/ },
  { type: 'evenement', re: /\b(leve|levee de fonds|millions d euros|troph\w*|laureat\w*|prime\w*|recompens\w*|palmares|anniversaire|ans d existence|fete ses)\b/ },
];

/** Premier lieu de la liste écrit dans le titre (mot entier, sans accents), ou null. */
export function lieuDansTitre(titre, lieux = []) {
  const t = ` ${texteNormal(titre)} `;
  return lieux.find((l) => texteNormal(l) && t.includes(` ${texteNormal(l)} `)) || null;
}

export function categoriePresse(titre, motsExclus = []) {
  const t = ` ${texteNormal(titre)} `;
  if (motsExclus.some((x) => texteNormal(x) && t.includes(` ${texteNormal(x)} `))) return null;
  const c = CATEGORIES_PRESSE.find((x) => x.re.test(t));
  return c ? c.type : null;
}

/** Article -> FAIT de veille (ou { ecarte }). `index` = noms connus du CRM (peut être vide). */
export function analyserArticle(a, { motsExclus = [], index = null, lieux = [] } = {}) {
  const type = categoriePresse(a.titre, motsExclus);
  if (!type) return { ecarte: 'article sans fait commercial (ou exclu)', cle: `presse:${empreinte(a.guid)}` };
  const connue = entrepriseConnueDansTitre(a.titre, index);
  // Google Actualités mélange des articles nationaux : sauf fiche du CRM citée, le titre doit nommer un lieu du secteur.
  if (!connue && lieux.length && !lieuDansTitre(a.titre, lieux)) return { ecarte: 'hors secteur (aucun lieu du secteur dans le titre)', cle: `presse:${empreinte(a.guid)}` };
  const tournure = connue ? null : entrepriseParTournure(a.titre);
  return {
    cle: `presse:${empreinte(a.guid)}`,
    source: 'presse',
    type,
    date_fait: a.date,
    url: a.url,
    societe: connue || tournure || null,
    personne_physique: false,
    siren: null, ville: null, code_postal: null, activite: null,
    details: { titre: a.titre, media: a.media, medias: a.medias || (a.media ? [a.media] : []), trouvee_par: connue ? 'fiche du CRM citée dans le titre' : tournure ? 'nom écrit dans le titre' : null },
    donnees: { titre: a.titre, media: a.media, medias: a.medias || null, date: a.date, societe_trouvee_par: connue ? 'crm' : tournure ? 'titre' : null },
  };
}
