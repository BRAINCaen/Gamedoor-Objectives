// Recrutements par la recherche web de Claude (source recrutements_web de la veille) : tests HORS LIGNE, client Claude et
// pages SIMULÉS (aucun appel réseau, rien de facturé). Les entreprises des exemples sont fictives.
//   node tests/test-recrutements.mjs
import { DEFAUTS_VEILLE, NOMS_INTERIM, fusionnerReglages } from '../lib/reglages.mjs';
import { consignesRecrutements, decisionRecrutements, estimationRecrutementsEur, verifierRecrutements, supportRecrutement,
  SCHEMA_RECRUTEMENTS, FREQUENCES, jourSemaine } from '../lib/sources/recrutements-web.mjs';
import { parametres, rechercherJson } from '../lib/radar/ia.mjs';
import { completerFait, preparerSignal } from '../lib/pipeline.mjs';
import { construireIndex } from '../lib/rapprochement.mjs';
import { creerStore } from '../lib/store.mjs';
import { normSociete } from '../lib/util.mjs';

let ok = 0, ko = 0;
const verif = (c, t) => { if (c) { ok++; console.log('✓', t); } else { ko++; console.log('✗', t); } };
const AUJ = '2026-12-14';                      // un lundi
const R = fusionnerReglages(DEFAUTS_VEILLE, null).reglages;
const RW = R.recrutements_web;

// ------------------------------------------------------------------ réglages et budget
{
  verif(R.sources.recrutements_web === true && R.sources.france_travail === false, 'réglages : recrutements par le web allumés, API France Travail éteinte (pas de compte)');
  verif(RW.frequence === 'lundi' && RW.plafond_mensuel_eur === 10 && RW.max_recherches === 10 && RW.min_postes === 5 && RW.jours === 30, 'réglages : chaque lundi, 10 €/mois, 10 recherches, 5 postes, 30 jours');
  verif(RW.noms_exclus === NOMS_INTERIM || RW.noms_exclus.join() === NOMS_INTERIM.join(), 'réglages : mêmes agences d\'intérim écartées que France Travail');
  const est = estimationRecrutementsEur(RW);
  verif(est === 1.81, `budget : un passage estimé à 1,81 € au plus (${est})`);
  verif(5 * est <= RW.plafond_mensuel_eur, 'budget : un mois à 5 lundis tient sous le plafond de 10 €');
  const f = fusionnerReglages(DEFAUTS_VEILLE, { recrutements_web: { frequence: 'lundi_jeudi', plafond_mensuel_eur: 0 } });
  verif(f.reglages.recrutements_web.frequence === 'lundi_jeudi' && f.reglages.recrutements_web.max_recherches === 10 && !f.avertissements.length, 'réglages : le CRM peut ne changer qu\'un champ');
  verif(jourSemaine('2026-12-14') === 1 && jourSemaine('2026-12-17') === 4 && FREQUENCES.chaque_matin.length === 5, 'calendrier : 14/12/2026 = lundi, 17/12 = jeudi');
}

// ------------------------------------------------------------------ décision de lancer (payant)
{
  const base = { cle: true, aujourdhui: AUJ, base: true, dejaDepense: 0 };
  verif(/ANTHROPIC_API_KEY/.test(decisionRecrutements(RW, { ...base, cle: false }).statut), 'décision : sans clé, « non configurée »');
  verif(!decisionRecrutements({ ...RW, plafond_mensuel_eur: 0 }, base).lancer, 'décision : plafond à 0 € = coupée');
  const mardi = decisionRecrutements(RW, { ...base, aujourdhui: '2026-12-15' });
  verif(!mardi.lancer && /pas aujourd'hui \(prochain passage : lundi\)/.test(mardi.statut), `décision : pas le mardi quand c'est « chaque lundi » (${mardi.statut})`);
  verif(decisionRecrutements(RW, { ...base, aujourdhui: '2026-12-15', forcer: true }).lancer, 'décision : lancement forcé (bouton GitHub) un autre jour');
  verif(decisionRecrutements({ ...RW, frequence: 'lundi_jeudi' }, { ...base, aujourdhui: '2026-12-17' }).lancer, 'décision : lundi et jeudi -> le jeudi aussi');
  verif(decisionRecrutements({ ...RW, frequence: 'inconnue' }, base).lancer && !decisionRecrutements({ ...RW, frequence: 'inconnue' }, { ...base, aujourdhui: '2026-12-16' }).lancer, 'décision : fréquence inconnue = chaque lundi');
  verif(!decisionRecrutements(RW, { ...base, essai: true }).lancer && decisionRecrutements(RW, { ...base, essai: true, avecIa: true }).lancer, 'décision : un essai ne paie rien sauf --avec-ia');
  verif(!decisionRecrutements(RW, { ...base, base: false, dejaDepense: null }).lancer, 'décision : sans la base, pas de lancement (coût du mois invérifiable)');
  verif(decisionRecrutements(RW, { ...base, dejaDepense: 8.19 }).lancer, 'décision : 8,19 € déjà dépensés + 1,81 € = 10 € -> lancée');
  const plein = decisionRecrutements(RW, { ...base, dejaDepense: 8.2 });
  verif(!plein.lancer && /plafond mensuel \(10 €\)/.test(plein.statut), 'décision : plafond atteint -> non lancée');
}

// ------------------------------------------------------------------ consignes et requête
{
  const { systeme, demande } = consignesRecrutements({ aujourdhui: AUJ, rw: { ...RW, consignes: 'Viser la logistique.' }, lieux: ['Caen', 'Mondeville'], exclus: RW.noms_exclus, dejaSignalees: ['Entreprise Déjà Vue'] });
  verif(/mot pour mot/.test(systeme) && /intérim/.test(systeme) && /mets 0/.test(systeme) && /GAMEDOOR·41/.test(systeme), 'consignes : extrait mot pour mot, pas d\'intérim, nombre écrit ou 0, nous ignorés');
  verif(['France Travail', 'Indeed', 'HelloWork', 'LinkedIn', 'Journal des entreprises', 'Ouest-France'].every((x) => demande.includes(x)), 'consignes : mêmes sources que la routine Prospection B2B (offres publiques, LinkedIn, presse)');
  verif(demande.includes('depuis le 2026-11-14') && demande.includes('au moins 5 postes') && demande.includes('Caen, Mondeville'), 'consignes : période de 30 jours, 5 postes, zone');
  verif(demande.includes('ADECCO') && demande.includes('Entreprise Déjà Vue') && demande.includes('Viser la logistique.'), 'consignes : exclusions, déjà signalés, consignes de l\'équipe');
  const p = parametres({ systeme, demande, maxRecherches: RW.max_recherches, effort: RW.effort, schema: SCHEMA_RECRUTEMENTS });
  verif(p.output_config.format.schema === SCHEMA_RECRUTEMENTS && p.output_config.effort === 'medium' && p.tools[0].type === 'web_search_20260318' && p.tools[0].max_uses === 10 && p.model === 'claude-opus-5-5',
    'requête : schéma des recrutements, effort moyen, 10 recherches web, Claude Opus 5.5');
  verif(parametres({ systeme, demande, maxRecherches: 5, effort: 'high' }).output_config.format.schema.required[0] === 'evenements', 'requête : le radar garde son schéma par défaut');
}

// ------------------------------------------------------------------ boucle avec un client SIMULÉ
{
  const appels = [];
  const json = { recrutements: [{ societe: 'Logistique Fictive', ville: 'Caen', postes: 12, metiers: 'préparateur, cariste', contexte: '', url: 'https://fr.indeed.com/x', extrait: 'Logistique Fictive recrute 12 préparateurs de commandes à Caen', date_publication: '2026-12-10', type_source: 'offre_emploi' }] };
  const message = { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] }, { type: 'text', text: JSON.stringify(json) }],
    usage: { input_tokens: 20000, output_tokens: 3000, cache_read_input_tokens: 40000, server_tool_use: { web_search_requests: 4 } } };
  const client = { beta: { messages: { stream: (params) => { appels.push(params); return { finalMessage: async () => message }; } } } };
  const res = await rechercherJson({ client, systeme: 's', demande: 'd', schema: SCHEMA_RECRUTEMENTS, cleListe: 'recrutements', maxRecherches: 10, effort: 'medium' });
  verif(res.elements.length === 1 && res.elements[0].postes === 12 && appels.length === 1, 'boucle : liste « recrutements » lue dans la réponse');
  const attendu = (20000 * 4 + 3000 * 20 + 40000 * 0.2) / 1e6 + 4 * 0.01;
  verif(Math.abs(res.cout.usd - attendu) < 1e-9 && res.cout.recherches === 4, `boucle : coût réel calculé depuis usage (${res.cout.usd.toFixed(4)} $)`);
  const mauvais = { ...message, content: [{ type: 'text', text: '{"evenements":[]}' }] };
  const r2 = await rechercherJson({ client: { beta: { messages: { stream: () => ({ finalMessage: async () => mauvais }) } } }, systeme: 's', demande: 'd', schema: SCHEMA_RECRUTEMENTS, cleListe: 'recrutements', maxRecherches: 10, effort: 'medium' });
  verif(r2.erreur && /illisible/.test(r2.erreur) && !r2.elements.length, 'boucle : réponse sans « recrutements » = erreur, rien d\'inventé');
}

// ------------------------------------------------------------------ vérification sur la page
const PAGES = {
  'https://www.ouest-france.fr/a': '<html><body>' + 'x'.repeat(300) + '<p>Bâtiments Fictifs annonce 40 recrutements sur son site de Mondeville d\'ici l\'été.</p></body></html>',
  'https://www.exemple.fr/sans-extrait': '<html><body>' + 'y'.repeat(300) + '<p>Clinique Fictive : actualités du mois.</p></body></html>',
};
const lirePage = async (url) => { if (PAGES[url]) return PAGES[url]; throw new Error('403'); };
const el = (x) => ({ ville: 'Caen', postes: 0, metiers: '', contexte: '', date_publication: '2026-12-10', type_source: 'autre', ...x });
const ELEMENTS = [
  el({ societe: 'Logistique Fictive', postes: 12, metiers: 'préparateur, cariste', url: 'https://fr.indeed.com/emplois?q=logistique', extrait: 'Logistique Fictive recrute 12 préparateurs de commandes à Caen', type_source: 'offre_emploi' }),
  el({ societe: 'Bâtiments Fictifs', ville: 'Mondeville', contexte: 'Agrandissement du site de Mondeville', url: 'https://www.ouest-france.fr/a', extrait: 'Bâtiments Fictifs annonce 40 recrutements sur son site de Mondeville', type_source: 'presse', date_publication: '' }),
  el({ societe: 'Petite Boutique', postes: 2, url: 'https://www.hellowork.com/b', extrait: 'Petite Boutique recrute deux vendeurs pour les fêtes' }),
  el({ societe: 'Adecco Caen', postes: 30, url: 'https://www.adecco.fr/c', extrait: 'Adecco recrute 30 intérimaires pour un client du secteur' }),
  el({ societe: 'Clinique Fictive', postes: 8, url: 'https://www.exemple.fr/sans-extrait', extrait: 'Clinique Fictive recrute huit infirmiers en décembre' }),
  el({ societe: 'Ancienne Usine', postes: 20, url: 'https://www.hellowork.com/d', extrait: 'Ancienne Usine recrute 20 opérateurs de production', date_publication: '2026-09-01' }),
  el({ societe: 'GAMEDOOR·41', postes: 6, url: 'https://gamedoor41.fr/emploi', extrait: 'GAMEDOOR·41 recrute six game masters pour la saison' }),
  el({ societe: 'logistique fictive', postes: 12, url: 'https://www.linkedin.com/jobs/view/1', extrait: 'Logistique Fictive recrute encore des préparateurs' }),
  el({ societe: 'Sans Adresse', postes: 9, url: 'pas une adresse', extrait: 'Sans Adresse recrute neuf personnes en CDI' }),
  el({ societe: 'Futur Lointain', postes: 9, url: 'https://www.hellowork.com/f', extrait: 'Futur Lointain recrute neuf personnes en CDI', date_publication: '2027-03-01' }),
];
const { faits, rejets } = await verifierRecrutements(ELEMENTS, { rw: RW, aujourdhui: AUJ, lirePage });
{
  verif(faits.length === 2, `vérification : 2 recrutements gardés sur ${ELEMENTS.length} (${faits.map((f) => f.societe).join(', ')})`);
  verif(rejets['moins de 5 postes'] === 1 && rejets['intérim ou cabinet'] === 1 && rejets['extrait introuvable sur la page'] === 1 && rejets['trop ancien'] === 1
    && rejets['c\'est nous'] === 1 && rejets.doublon === 1 && rejets['sans URL'] === 1 && rejets['date dans le futur'] === 1, `vérification : rejets comptés ${JSON.stringify(rejets)}`);
  const [a, b] = faits;
  verif(a.cle === `recrutements_web:${normSociete('Logistique Fictive')}:2026-12` && a.source === 'recrutements_web' && a.type === 'recrutement', 'fait : un signal par employeur et par mois, source recrutements_web');
  verif(a.details.support === 'Indeed' && a.details.type_source === 'offre_emploi' && a.details.extrait_verifie === false && a.details.postes === 12 && a.details.metiers.join() === 'préparateur,cariste',
    'fait : page Indeed illisible -> gardé, marqué « non vérifié », postes et métiers repris');
  verif(b.details.support === 'Ouest-France' && b.details.extrait_verifie === true && b.details.postes === null && b.date_fait === null && b.donnees.trouve_par === 'recherche web (Claude)',
    'fait : article relu, extrait retrouvé ; sans nombre ni date dans la réponse : rien d\'inventé');
  verif(supportRecrutement('https://www.welcometothejungle.com/fr/x', 'autre').support === 'Welcome to the Jungle' && supportRecrutement('https://www.linkedin.com/posts/x', 'linkedin').type_source === 'linkedin'
    && supportRecrutement('https://carrieres.exemple.com/x', 'site_entreprise').support === 'carrieres.exemple.com', 'support : sites d\'offres, LinkedIn, site inconnu (son adresse)');
}

// ------------------------------------------------------------------ signal écrit dans le CRM
{
  const idx = construireIndex([], []);
  const sa = preparerSignal(completerFait(faits[0], null), { index: idx, aujourdhui: AUJ, reglages: R });
  verif(sa.titre === 'Logistique Fictive recrute : 12 postes à Caen' && sa.type === 'recrutement' && sa.source === 'recrutements_web', `signal : titre « ${sa.titre} »`);
  verif(/^Publié le .* sur Indeed : « Logistique Fictive recrute 12 préparateurs/.test(sa.resume) && /\(Indeed, /.test(sa.pourquoi_maintenant), `signal : résumé cité mot pour mot (${sa.resume})`);
  verif(/ouvrir le lien pour confirmer/.test(sa.comment), 'signal : page non relue -> « ouvrir le lien pour confirmer avant d\'appeler »');
  verif(sa.accroche.startsWith('Bonjour, j\'ai vu que Logistique Fictive recrutait à Caen : 12 postes à pourvoir.') && !/France Travail/.test(sa.accroche) && sa.accroche.includes(R.presentation),
    `signal : accroche sans parler de France Travail (${sa.accroche.slice(0, 90)}…)`);
  verif(/12 postes à pourvoir \(préparateur et cariste\)/.test(sa.pourquoi_eux), `signal : pourquoi eux = postes et métiers (${sa.pourquoi_eux})`);
  verif(sa.donnees.score_detail.recrues === 18, 'score : 12 postes écrits -> 18 points « recrues »');
  const sb = preparerSignal(completerFait(faits[1], null), { index: idx, aujourdhui: AUJ, reglages: R });
  verif(sb.titre === 'Bâtiments Fictifs recrute à Mondeville' && /^Agrandissement du site de Mondeville \(Ouest-France\)\.$/.test(sb.pourquoi_maintenant) && !/confirmer/.test(sb.comment),
    `signal : article relu (${sb.titre} — ${sb.pourquoi_maintenant})`);
  verif(sb.donnees.score_detail.recrues === 6 && sb.donnees.score_detail.recence === 0, 'score : sans nombre ni date, pas de points inventés');
  const perso = preparerSignal(completerFait(faits[0], null), { index: idx, aujourdhui: AUJ, reglages: { ...R, accroches: { recrutement_web: 'Bonjour {societe}, accroche de l\'équipe.' } } });
  verif(perso.accroche === 'Bonjour Logistique Fictive, accroche de l\'équipe.', 'signal : accroche modifiable par un admin (accroches.recrutement_web)');
}

// ------------------------------------------------------------------ coût du mois par robot (plafonds séparés)
{
  const runs = [
    { rapport: { robot: 'radar', ia: { cout_eur: 2.5 } } },
    { rapport: { robot: 'veille', sources: { recrutements_web: { cout_eur: 1.2 } } } },
    { rapport: { robot: 'veille', sources: { recrutements_web: { statut: "pas aujourd'hui" } } } },
    { rapport: { robot: 'veille', ia: { cout_eur: 99 } } },
    { rapport: null },
  ];
  const signaux = [{ societe: 'A' }, { societe: 'B' }, { societe: 'A' }, { societe: null }];
  const appels = [];
  const fauxSb = { from: (table) => {
    const q = { select: () => q, eq: (...a) => { appels.push(['eq', table, ...a]); return q; }, order: () => q,
      gte: (...a) => { appels.push(['gte', table, ...a]); return table === 'crm_veille_runs' ? Promise.resolve({ data: runs, error: null }) : q; },
      limit: () => Promise.resolve({ data: signaux, error: null }) };
    return q;
  } };
  const st = creerStore({ sb: fauxSb });
  verif(await st.coutIaDuMois(AUJ, 'veille') === 1.2 && await st.coutIaDuMois(AUJ) === 2.5, 'coût du mois : veille et radar comptés à part');
  verif(appels.some((x) => x[0] === 'gte' && x[3] === '2026-12-01T00:00:00Z'), 'coût du mois : depuis le 1er du mois');
  const deja = await st.societesSignalees('recrutements_web', '2026-12-01');
  verif(deja.join() === 'A,B' && appels.some((x) => x[0] === 'eq' && x[2] === 'source' && x[3] === 'recrutements_web'), 'déjà signalés : employeurs du mois, sans doublon');
}

console.log(`\n${ok} vérifications réussies, ${ko} en échec`); process.exit(ko ? 1 : 0);
