// Source « Hub » de la synchro des devis (lib/hub.mjs) + règles d'écriture (lib/store.mjs) : hors ligne, aucune donnée réelle.
//   node tests/test-hub.mjs
import { generateKeyPairSync, verify } from 'node:crypto';
import { transformHub, statutSynchro, fetchHub } from '../lib/hub.mjs';
import { remplacerBloc, garderConnu, makeStore, enParallele } from '../lib/store.mjs';
import { calcSeuils } from '../lib/score.mjs';
import { blocQuestionnaire, remplacerBlocQuestionnaire, planQuestionnaires, planClientsQuestionnaires, idsDejaNotes, descriptionActivite,
  avisDuQuestionnaire, questionnairePourClient, memeJson, retirerBlocQuestionnaire } from '../lib/questionnaires.mjs';
import { sallesDuTexte, fusionnerSalles, famillesDe } from '../lib/activites.mjs';
import { normSociete } from '../lib/csv.mjs';
import { grouperParEntreprise, STATUTS_FIGES, STATUT_CRM } from '../lib/transform.mjs';

let ok = 0, ko = 0;
const verif = (c, t) => { if (c) { ok++; console.log('✓', t); } else { ko++; console.log('✗', t); } };

// --- Statuts : ceux de 4escape repris un pour un, ceux propres au Hub traduits ---
const S = (statut, type = 'devis', etat = 'en_cours') => statutSynchro({ statut, type, etat });
verif(S('payee', 'commande') === 'completed' && S('remboursee', 'commande') === 'refunded' && S('en_attente_paiement', 'commande') === 'on-hold'
  && S('en_attente_confirmation') === 'pending' && S('annulee', 'devis', 'perdu') === 'cancelled' && S('inachevee', 'devis', 'perdu') === 'failed',
  'statuts de 4escape retrouvés à l’identique (aucun faux changement à la bascule)');
verif(S('payee', 'commande', 'en_cours') === 'completed', 'commande payée de 4escape : payée, même si la page Devis la lit « en cours »');
verif(S('en_attente_confirmation', 'devis', 'expire') === 'expired' && S('expire', 'devis', 'expire') === 'expired', 'validité passée : expired');
verif(S('en_attente_confirmation', 'devis', 'gagne') === 'completed', '« venu et réglé dans 4escape » : payé');
verif(S('en_attente_confirmation', 'devis', 'remplace') === null && S('annulee', 'devis', 'sans_suite') === null, 'repris dans le Hub / sans suite : écartés');
verif(S('a_reprogrammer', 'commande', 'gagne') === 'on-hold', 'à reprogrammer : engagé (on-hold)');
verif(S('statut_futur') === 'hub:statut_futur', 'statut inconnu signalé, jamais confondu');
verif(STATUTS_FIGES.has('expired') && STATUT_CRM.expired === 'Relance', 'expired : figé, à relancer dans le CRM');

// --- Transformation d'une réponse du pont ---
const reponse = { ok: true, nombre: 6, devis: [
  { reference: '2026-D0097', type: 'commande', statut: 'payee', etat: 'en_cours', societe: 'Poste centrale', est_societe: true, montant_ttc: 900, reste_du: 0, produits: ['Privatisation Etablissement'] },
  { reference: '2026-D0101', type: 'devis', statut: 'en_attente_confirmation', etat: 'expire', societe: 'ACME', est_societe: true, client_nom: 'Jean Dupont', client_email: 'Jean@ACME.fr', montant_ttc: 480, reste_du: 480, joueurs: 12, cree_le: '2026-09-01T10:00:00.000Z', echeance: '2026-10-01T22:00:00.000Z', date_evenement: '2026-11-08T13:00:00.000Z', produits: ['PSYCHIATRIC', 'Plateau repas'] },
  { reference: '2026-D0110', type: 'devis', statut: 'en_attente_confirmation', etat: 'remplace', societe: 'BETA', est_societe: true },
  { reference: 'HD-2026-0002', type: 'devis', statut: 'en_attente_confirmation', etat: 'en_cours', societe: 'BETA', est_societe: true, client_telephone: '0601020304', cree_par: 'Polar', source_vente: 'offer', montant_ttc: 250, cree_le: '2026-11-05T09:00:00.000Z' },
  { reference: 'HD-2026-0003', type: 'commande', reference_commande: 'H-2026-0040', statut: 'en_attente_paiement', etat: 'gagne', client_nom: 'Marie Martin', est_societe: false, montant_ttc: 120 },
  { reference: 'HD-2026-0003', type: 'commande', statut: 'payee', etat: 'gagne' }, // doublon : ignoré
  { reference: 'HD-2026-0090', type: 'devis', statut: 'annulee', etat: 'perdu', societe: 'TEST HUB SARL', est_societe: true, montant_ttc: 10 },
  { reference: 'HD-2026-0091', type: 'devis', statut: 'en_attente_confirmation', etat: 'en_cours', societe: '', client_nom: 'test hub', montant_ttc: 10 },
  { reference: 'HD-2026-0092', type: 'devis', statut: 'en_attente_confirmation', etat: 'en_cours', societe: 'TESTA HUBERT SAS', est_societe: true, montant_ttc: 300 },
] };
const { devis, ignores } = transformHub(reponse);
const par = Object.fromEntries(devis.map((d) => [d.reference, d]));
verif(devis.length === 5 && ignores.remplaces === 1 && !par['2026-D0110'], '5 devis gardés, le devis repris dans le Hub écarté, le doublon ignoré');
verif(ignores.essais === 2 && !par['HD-2026-0090'] && !par['HD-2026-0091'] && par['HD-2026-0092'], 'devis d\'essai « TEST HUB » écartés (société ou nom), une vraie société au nom voisin gardée');
verif(par['2026-D0097'].societe === 'LA POSTE' && par['2026-D0097'].privatisation === true, 'correction ponctuelle 2026-D0097 (LA POSTE) toujours appliquée, privatisation vue');
const d1 = par['2026-D0101'];
verif(d1.annee === 2026 && d1.type_ref === 'D' && d1.numero === 101 && d1.statut === 'expired', 'référence 4escape découpée, statut expired');
verif(d1.contact_email === 'jean@acme.fr' && d1.due_date === '2026-10-02' && d1.date_evenement === '2026-11-08' && d1.nb_joueurs === 12 && d1.repas === true && d1.produits === 'PSYCHIATRIC · Plateau repas', 'email en minuscules, dates au jour de Paris (minuit ne glisse pas à la veille), joueurs, repas');
const h2 = par['HD-2026-0002'];
verif(h2.annee === 2026 && h2.type_ref === 'HD' && h2.numero === 2 && h2.statut === 'pending' && h2.contact_tel === '0601020304' && h2.contact_interne === 'Polar' && h2.source === 'offer', 'devis du Hub : HD-2026-0002 découpé, téléphone, auteur, source');
verif(par['HD-2026-0003'].statut === 'on-hold' && par['HD-2026-0003'].est_societe === false, 'devis du Hub validé : on-hold, particulier');
const cols = ['reference', 'annee', 'type_ref', 'numero', 'societe', 'est_societe', 'client_nom', 'contact_email', 'contact_tel', 'montant_ttc', 'reste_du', 'nb_joueurs', 'statut', 'date_validation', 'date_evenement', 'date_creation', 'due_date', 'recall_date', 'date_cloture', 'produits', 'privatisation', 'repas', 'contact_interne', 'source', '_key'];
verif(devis.every((d) => JSON.stringify(Object.keys(d).sort()) === JSON.stringify([...cols].sort())), 'mêmes colonnes que transform() (table Supabase devis)');
const ent = grouperParEntreprise(devis);
const beta = ent.find((e) => e.societe === 'BETA');
verif(beta && beta.aEncours && beta.montantEncours === 250, 'BETA : le devis HD en cours compte, l’ancien devis repris ne compte pas deux fois');
const acme = ent.find((e) => e.societe === 'ACME');
verif(acme && !acme.aEncours && acme.montantEncours === 0, 'ACME : un devis expiré ne compte plus comme montant en cours');

// --- Notes : l'ancien bloc ⟦4escape⟧ devient ⟦Hub⟧, le texte manuel reste ---
const notes = 'Appelé le 3/10, rappeler en janvier.\n\n⟦4escape⟧\n— 4escape : 3 devis\nCA réalisé : 900 €\n⟦/4escape⟧\n\n⟦INSEE⟧\nSIREN 123\n⟦/INSEE⟧';
const n1 = remplacerBloc(notes, '— Hub : 4 devis', 'Hub');
verif(n1.includes('⟦Hub⟧\n— Hub : 4 devis\n⟦/Hub⟧') && !n1.includes('⟦4escape⟧') && n1.startsWith('Appelé le 3/10') && n1.includes('⟦INSEE⟧\nSIREN 123'), 'bloc ⟦4escape⟧ remplacé par ⟦Hub⟧, notes manuelles et bloc INSEE intacts');
verif(remplacerBloc(n1, '— Hub : 4 devis', 'Hub') === n1, 'rejouer ne change rien (idempotent)');
verif(remplacerBloc('', 'x', 'Hub') === '⟦Hub⟧\nx\n⟦/Hub⟧' && remplacerBloc('a', 'x $& $1', 'Hub') === 'a\n\n⟦Hub⟧\nx $& $1\n⟦/Hub⟧', 'fiche sans bloc : ajouté une fois ; « $ » dans le texte sans effet');
verif(remplacerBloc('⟦Hub⟧\nvieux\n⟦/Hub⟧', 'neuf $1', 'Hub') === '⟦Hub⟧\nneuf $1\n⟦/Hub⟧', 'remplacement littéral (pas de motif $ interprété)');

// --- Valeurs connues gardées quand la source est vide ---
const row = garderConnu({ contact_tel: null, date_validation: null, societe: 'ACME', montant_ttc: 0, statut: 'pending' }, { contact_tel: '0611', date_validation: '2026-09-02', societe: 'ACME SAS', montant_ttc: 480, statut: 'on-hold' });
verif(row.contact_tel === '0611' && row.date_validation === '2026-09-02' && row.societe === 'ACME' && row.montant_ttc === 0 && row.statut === 'pending', 'téléphone et date gardés ; société, montant et statut de la source prioritaires');

// --- Requête signée vers le pont ---
const paire = generateKeyPairSync('ed25519');
let vu = null;
const faux = async (url, opt) => { vu = { url, opt }; return new Response(JSON.stringify({ ok: true, devis: [] }), { status: 200 }); };
await fetchHub({ url: 'https://hub.test/', cle: paire.privateKey.export({ type: 'pkcs8', format: 'pem' }), fetchImpl: faux });
const h = vu.opt.headers;
verif(vu.url === 'https://hub.test/api/pont/crm-devis' && vu.opt.method === 'POST' && /^\d{13}$/.test(h['X-Pont-Horodatage']), 'POST vers /api/pont/crm-devis, horodatage en ms');
verif(verify(null, Buffer.from(`${h['X-Pont-Horodatage']}.${vu.opt.body}`), paire.publicKey, Buffer.from(h['X-Pont-Signature'], 'base64')), 'signature Ed25519 vérifiable avec la clé publique');
let erreur = null;
await fetchHub({ url: 'https://hub.test', cle: paire.privateKey.export({ type: 'pkcs8', format: 'pem' }), fetchImpl: async () => new Response(JSON.stringify({ erreur: 'Signature invalide.' }), { status: 401 }) }).catch((e) => { erreur = e; });
verif(erreur && /401/.test(erreur.message) && /Signature invalide/.test(erreur.message), 'refus du Hub remonté tel quel (pas de nouvel essai sur 401)');
erreur = null; await fetchHub({ cle: '' }).catch((e) => { erreur = e; });
verif(erreur && /HUB_PONT_CRM_CLE_PRIVEE/.test(erreur.message), 'clé absente : message clair');

// --- Écriture (store.appliquer) sur un Supabase simulé : en parallèle = exactement les mêmes écritures qu'une par une ---
function fauxSupabase(base) {
  const ops = []; let enVol = 0, maxEnVol = 0;
  const attente = (cle) => new Promise((r) => setTimeout(r, (String(cle).length * 7) % 13)); // ordre d'arrivée brassé
  const from = (table) => ({
    select: () => ({
      range: async (a, b) => ({ data: (base[table] || []).slice(a, b + 1), error: null }),
      eq: (col, val) => ({ range: async (a, b) => ({ data: (base[table] || []).filter((x) => x[col] === val).slice(a, b + 1), error: null }) }),
    }),
    upsert: async (rows) => { ops.push(['upsert', table, rows]); return { error: null }; },
    update: (patch) => ({ eq: async (_k, id) => {
      enVol++; maxEnVol = Math.max(maxEnVol, enVol); await attente(id); enVol--;
      ops.push(['update', table, id, patch]); return { error: null };
    } }),
    insert: (rows) => ({
      then: (res, rej) => { ops.push(['insert', table, rows]); return Promise.resolve({ error: null }).then(res, rej); },
      select: () => ({ single: async () => {
        enVol++; maxEnVol = Math.max(maxEnVol, enVol); await attente(rows.societe); enVol--;
        ops.push(['insert', table, rows]); return { data: { id: `nouveau-${rows.societe}` }, error: null };
      } }),
    }),
  });
  return { sb: { from }, ops, max: () => maxEnVol };
}
const base = () => ({
  devis: [],
  clients: [{ id: 'c1', societe: 'LA POSTE' }],
  prospects: [{ id: 'p1', societe: 'BETA', notes: 'note manuelle\n⟦Hub⟧ancien⟦/Hub⟧', date_relance: '2026-12-01', email: 'x', email_direct: null, telephone: '', contact_direct: null, checks_json: null }],
  activities: [],
});
const ecrire = async (parallele) => {
  const f = fauxSupabase(base());
  const store = makeStore({ sb: f.sb, parallele });
  const ents = grouperParEntreprise(devis);
  const res = await store.appliquer({ devis, entreprises: ents, plan: { nouveaux: devis, changes: [] }, seuils: calcSeuils(ents), now: new Date('2026-11-23T12:00:00Z') });
  const canon = f.ops.map((o) => JSON.stringify(o)).sort();
  return { res, canon, max: f.max() };
};
const un = await ecrire(1), huit = await ecrire(8);
verif(JSON.stringify(un.canon) === JSON.stringify(huit.canon) && JSON.stringify(un.res) === JSON.stringify(huit.res),
  `écriture 8 à la fois = écriture une par une (${un.canon.length} écritures identiques, ${huit.res.prospects} prospects, ${huit.res.clients} client(s), ${huit.res.activities} activités)`);
verif(un.max === 1 && huit.max > 1, `les fiches partent bien en parallèle (${huit.max} à la fois, contre 1 avant)`);
const actsUn = JSON.parse(un.canon.find((o) => o.includes('"activities"')) || '[0,0,[]]')[2];
verif(actsUn.length > 0 && actsUn.every((a) => a.prospect_id), 'chaque entrée d\'historique reste rattachée à sa fiche (identifiant connu après les écritures parallèles)');
let vus = []; await enParallele([1, 2, 3, 4, 5], 3, async (x) => { vus.push(x); });
verif(vus.sort().join() === '1,2,3,4,5', 'enParallele traite chaque élément une fois et une seule');

// --- Questionnaires entreprises (Hub, 23/11/2026) → fiche entreprise ---
const Q1 = { id: 'q_00000000000000a1', recu_le: '2026-11-24T10:02:10.000Z', entreprise: 'ACME Normandie', societe_hub: 'ACME NORMANDIE SAS', referent: 'Camille Robert', fonction: 'RH', date_evenement: '2026-11-23', participants: 14,
  notes: { globale: 5, accueil: 4 }, nps: 9, revenir: 'Oui, dans les 6 prochains mois', objectif: 'Cohésion d\'équipe', objectif_atteint: 'En partie', autorisations: { nom: ['Site web', 'LinkedIn'], logo: ['LinkedIn'], temoignage: [], photos: ['Instagram', 'LinkedIn'] },
  signature: 'Nom de l\'entreprise', preferences: { valider_photos: true }, compte_reseaux: '@acme_normandie', nouveautes: 'Non merci', marque: 'Le quiz', ameliorer: 'Plus de place', anecdote: '' };
const Q2 = { ...Q1, id: 'q_00000000000000a2', recu_le: '2026-12-10T09:00:00.000Z', date_evenement: '2026-12-09', nps: 10, autorisations: {} };
const QX = { ...Q1, id: 'q_00000000000000b1', entreprise: 'Inconnue SARL', societe_hub: null };
const bq = blocQuestionnaire(Q1);
verif(bq.startsWith('⟦Questionnaire⟧\n📋 Questionnaire du 24/11/2026 · venue du 23/11/2026 · 14 participants · Camille Robert (RH)') && bq.endsWith('⟦/Questionnaire⟧'), 'bloc questionnaire : date, venue, participants, référent');
verif(bq.includes('Satisfaction 5/5 · recommande 9/10 · revenir : Oui, dans les 6 prochains mois') && bq.includes('✅ Autorise : citer le nom (Site web, LinkedIn) · logo (LinkedIn) · photos / vidéos (Instagram, LinkedIn)') && !bq.includes('témoignage ('), 'bloc : notes, recommandation, autorisations canal par canal (témoignage non autorisé absent)');
verif(bq.includes('valider les photos avant publication') && bq.includes('à taguer : @acme_normandie') && bq.includes('Marqué : « Le quiz »') && !bq.includes('Anecdote'), 'bloc : préférences, compte à taguer, verbatims (vides omis)');
verif(blocQuestionnaire(Q2).includes('⛔ Aucune autorisation de communication') && !blocQuestionnaire(Q2).includes('témoignage signé'), 'aucune autorisation : dit clairement, signature du témoignage omise');
const notesFiche = 'Note manuelle : rappeler en janvier\n\n⟦Hub⟧\n— Hub : 2 devis\n⟦/Hub⟧';
const nq1 = remplacerBlocQuestionnaire(notesFiche, bq);
verif(nq1.startsWith(notesFiche) && nq1.endsWith(bq) && remplacerBlocQuestionnaire(nq1, bq) === nq1, 'bloc ajouté à la fin, notes manuelles et bloc ⟦Hub⟧ intacts, rejouer ne change rien');
const nq2 = remplacerBlocQuestionnaire(nq1, blocQuestionnaire(Q2));
verif((nq2.match(/⟦Questionnaire⟧/g) || []).length === 1 && nq2.includes('venue du 09/12/2026') && remplacerBloc(nq2, '⟦Hub⟧\n— Hub : 3 devis\n⟦/Hub⟧').includes('venue du 09/12/2026'), 'nouvelle réponse : bloc remplacé (jamais empilé) ; la synchro des devis ne touche pas au bloc questionnaire');
const fiches = [{ id: 'p1', societe: 'ACME Normandie SAS', notes: notesFiche }, { id: 'p2', societe: 'Autre' }];
const pq = planQuestionnaires([Q2, Q1, QX], { prospects: fiches });
verif(pq.rattaches === 2 && pq.non_rattaches.join() === 'Inconnue SARL' && pq.activites.length === 2 && pq.activites.every((a) => a.prospect_id === 'p1' && a.action_type === 'questionnaire'), 'rattachement par la société du Hub (forme juridique ignorée), réponse sans fiche signalée');
verif(pq.notes.length === 1 && pq.notes[0].notes.includes('venue du 09/12/2026') && !pq.notes[0].notes.includes('venue du 23/11/2026'), 'le bloc de la fiche = la DERNIÈRE réponse');
verif(pq.activites[0].description === descriptionActivite(Q1) && /\[q_00000000000000a1\]$/.test(pq.activites[0].description) && pq.activites[0].created_at === Q1.recu_le, 'historique daté de la réponse, identifiant entre crochets');
const pq2 = planQuestionnaires([Q2, Q1], { prospects: [{ ...fiches[0], notes: pq.notes[0].notes }], dejaNotes: idsDejaNotes(pq.activites) });
verif(pq2.activites.length === 0 && pq2.notes.length === 0 && pq2.deja === 2, 'synchro suivante : aucune entrée en double, aucune note réécrite (idempotent)');
{
  const f = fauxSupabase({ prospects: fiches.map((p) => ({ ...p })), activities: [{ action_type: 'questionnaire', description: descriptionActivite(Q1) }] });
  const store = makeStore({ sb: f.sb });
  const apercu = await store.questionnaires([Q1, Q2, QX], { ecrire: false });
  verif(apercu.recus === 3 && apercu.nouvelles === 1 && apercu.fiches === 1 && !apercu.ecrit && f.ops.length === 0, 'aperçu (dry-run) : rien d’écrit, 1 nouvelle réponse (Q1 déjà à l’historique)');
  const r = await store.questionnaires([Q1, Q2, QX]);
  const insert = f.ops.find((o) => o[0] === 'insert' && o[1] === 'activities'); const maj = f.ops.find((o) => o[0] === 'update' && o[1] === 'prospects');
  verif(r.ecrit && insert && insert[2].length === 1 && insert[2][0].description.includes('[q_00000000000000a2]') && maj && maj[2] === 'p1' && Object.keys(maj[3]).join() === 'notes', 'écriture : 1 entrée d’historique, notes de la fiche seules mises à jour');
}

// --- Salles jouées (filtres de l'onglet Clients du CRM, 23/11/2026) ---
const cles = (t) => [...sallesDuTexte(t)].sort().join();
verif(cles('Quiz Game : "Buzz Your Brain" --- Émissions Au Choix !') === 'quiz' && cles('GARDE À VUE') === 'gav' && cles('IN PRISON') === 'gav' && cles("BACK TO THE 80'S") === '80s' && cles('BACK TO THE 80') === '80s'
  && cles('PERDUS DANS LES BACKROOMS') === 'backrooms' && cles('Escape Box') === 'box' && cles('PSYCHIATRIC · Plateau repas') === 'psy', 'salles reconnues sous leurs noms du Hub et de 4escape (In Prison = Garde à vue)');
verif(cles('Forfait 80 € par personne · Privatisation Etablissement · Plateau repas') === '' && cles('') === '' && cles(null) === '', 'un prix « 80 € », la privatisation ou un repas ne sont pas des salles');
verif(cles('PSY') === 'psy' && cles('QUIZZ - GAV') === 'gav,quiz' && cles('Escape game sur site') === 'box','abréviations saisies à la main (PSY, QUIZZ - GAV) ; escape game sur site = hors les murs');
verif([...famillesDe(new Set(['psy', 'quiz', 'box']))].sort().join() === 'action,escape,quiz' && famillesDe(new Set()).size === 0, 'familles : escape, quiz, action');
verif(fusionnerSalles('PSYCHIATRIC, IN PRISON', new Set(['gav', 'quiz'])) === 'PSYCHIATRIC, IN PRISON, BUZZ YOUR BRAIN', 'salle manquante ajoutée à la fin ; « IN PRISON » vaut Garde à vue (rien de renommé)');
verif(fusionnerSalles('Psychiatric x2 ;in prison', new Set(['psy', 'gav'])) === 'Psychiatric x2 ;in prison' && fusionnerSalles(null, new Set()) === '', 'rien à ajouter : texte saisi rendu au caractère près');
const fs1 = fusionnerSalles('', new Set(['quiz', 'psy']));
verif(fs1 === 'PSYCHIATRIC, BUZZ YOUR BRAIN' && fusionnerSalles(fs1, new Set(['quiz', 'psy'])) === fs1, 'fiche vide : salles dans l’ordre du Hub ; rejouer ne change rien');
const dvS = [
  { reference: 'X1', _key: normSociete('GAMMA'), societe: 'GAMMA', est_societe: true, statut: 'completed', montant_ttc: 300, produits: 'PSYCHIATRIC · Plateau repas', date_evenement: '2026-10-01' },
  { reference: 'X2', _key: normSociete('GAMMA'), societe: 'GAMMA', est_societe: true, statut: 'on-hold', montant_ttc: 200, produits: 'Quiz Game : "Buzz Your Brain"', date_evenement: '2026-12-20' },
  { reference: 'X3', _key: normSociete('LA POSTE'), societe: 'LA POSTE', est_societe: true, statut: 'refunded', montant_ttc: 500, produits: 'GARDE À VUE · BUZZ YOUR BRAIN', date_evenement: '2026-09-01' },
];
const entS = grouperParEntreprise(dvS);
verif([...entS.find((e) => e.societe === 'GAMMA').salles].join() === 'psy', 'seules les salles des devis HONORÉS comptent (le quiz encore en devis ne compte pas)');
{
  const f = fauxSupabase({ devis: [], clients: [{ id: 'c1', societe: 'LA POSTE', salles_jouees: 'IN PRISON' }], prospects: [], activities: [] });
  const store = makeStore({ sb: f.sb });
  const res = await store.appliquer({ devis: dvS, entreprises: entS, plan: { nouveaux: dvS, changes: [] }, seuils: calcSeuils(entS), now: new Date('2026-11-23T12:00:00Z') });
  const majPoste = f.ops.find((o) => o[0] === 'update' && o[1] === 'clients' && o[2] === 'c1');
  const insGamma = f.ops.find((o) => o[0] === 'insert' && o[1] === 'clients' && o[2].societe === 'GAMMA');
  verif(majPoste && majPoste[3].salles_jouees === 'IN PRISON, BUZZ YOUR BRAIN' && insGamma && insGamma[2].salles_jouees === 'PSYCHIATRIC' && res.salles === 2, `fiches clients : salles complétées (LA POSTE garde « IN PRISON » + le quiz) ou créées (GAMMA), ${res.salles} fiches`);
  verif(majPoste && !('notes' in majPoste[3]) && !('satisfaction' in majPoste[3]), 'la synchro des devis ne touche ni aux notes ni à la satisfaction du client');
  const f2 = fauxSupabase({ devis: [], clients: [{ id: 'c1', societe: 'LA POSTE', salles_jouees: majPoste ? majPoste[3].salles_jouees : '' }, { id: 'c2', societe: 'GAMMA', salles_jouees: 'PSYCHIATRIC' }], prospects: [], activities: [] });
  const res2 = await makeStore({ sb: f2.sb }).appliquer({ devis: dvS, entreprises: entS, plan: { nouveaux: [], changes: [] }, seuils: calcSeuils(entS), now: new Date('2026-11-23T12:00:00Z') });
  verif(res2.salles === 0 && f2.ops.filter((o) => o[0] === 'update' && o[1] === 'clients').every((o) => !('salles_jouees' in o[3])), 'synchro suivante : colonne salles non réécrite (idempotent)');
  const ap = await makeStore({ sb: fauxSupabase({ clients: [{ id: 'c1', societe: 'LA POSTE', salles_jouees: 'IN PRISON' }, { id: 'c3', societe: 'DELTA', salles_jouees: 'in prison, Psychiatric' }] }).sb }).apercuSalles(entS);
  verif(ap.clients === 2 && ap.avecSalles === 2 && ap.aCompleter === 1 && ap.nouvelles === 1 && ap.mots.get('IN PRISON') === 2, 'aperçu dry-run : fiches à compléter, nouvelles fiches, vocabulaire déjà saisi');
}

// --- Questionnaire → fiches CLIENTS (filtres « A répondu », « OK photos »…) ---
{
  const cli = [{ id: 'c9', societe: 'ACME NORMANDIE', notes: 'manuel', satisfaction: null }, { id: 'c8', societe: 'Autre', satisfaction: 3 }];
  const pc = planClientsQuestionnaires([Q2, Q1, QX], cli);
  verif(pc.length === 1 && pc[0].id === 'c9' && pc[0].maj.notes.startsWith('manuel') && pc[0].maj.notes.includes('venue du 09/12/2026') && pc[0].maj.satisfaction === 5, 'client : bloc de la dernière réponse ajouté aux notes, satisfaction vide = note globale');
  const pc2 = planClientsQuestionnaires([Q1, Q2], [{ ...cli[0], notes: pc[0].maj.notes, satisfaction: 4 }]);
  verif(pc2.length === 0, 'satisfaction déjà saisie jamais écrasée ; rejouer ne réécrit rien');
  const f = fauxSupabase({ prospects: [], activities: [], clients: cli.map((c) => ({ ...c })) });
  const r = await makeStore({ sb: f.sb }).questionnaires([Q1, Q2]);
  const maj = f.ops.find((o) => o[0] === 'update' && o[1] === 'clients');
  verif(r.clients === 1 && maj && maj[2] === 'c9' && Object.keys(maj[3]).sort().join() === 'avis,questionnaire,satisfaction', 'écriture : fiche client mise à jour (cases Retours et Avis + satisfaction seulement, notes intactes)');
}

// --- Fiche client : cases « Retours du questionnaire » et « Avis du client » (colonnes, 30/11/2026) ---
{
  const av = avisDuQuestionnaire({ ...Q1, anecdote: '  Le  fou rire au buzzer ' });
  verif(av === 'Ce qui les a le plus marqués : « Le quiz »\nAnecdote : « Le fou rire au buzzer »\nÀ améliorer : « Plus de place »\n— Camille Robert (RH), questionnaire du 24/11/2026'
    && avisDuQuestionnaire({ ...Q1, marque: '', ameliorer: null, anecdote: '' }) === '', 'avis : leurs mots tels quels (espaces nettoyés), qui et quand ; rien écrit = case vide');
  const qc = questionnairePourClient({ ...Q1, email: 'camille@acme.fr', entreprise: 'ACME', activites: [], salles: ['PSYCHIATRIC'] });
  verif(!('email' in qc) && !('entreprise' in qc) && !('activites' in qc) && qc.salles[0] === 'PSYCHIATRIC' && qc.nps === 9 && qc.autorisations.photos.length === 2 && qc.avis_auto.startsWith('Ce qui les a'), 'colonne questionnaire : la réponse sans l’e-mail ni les champs vides, + avis proposé');
  verif(memeJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }, { a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }) && !memeJson({ a: 1 }, { a: 2 }) && memeJson(null, undefined), 'comparaison jsonb insensible à l’ordre des clés');
  const nb = 'Rappeler en janvier\n\n⟦Hub⟧\n— Hub : 2 devis\n⟦/Hub⟧\n\n' + blocQuestionnaire(Q1);
  verif(retirerBlocQuestionnaire(nb) === 'Rappeler en janvier\n\n⟦Hub⟧\n— Hub : 2 devis\n⟦/Hub⟧' && retirerBlocQuestionnaire(blocQuestionnaire(Q1)) === '' && retirerBlocQuestionnaire('sans bloc\n') === 'sans bloc\n', 'bloc questionnaire retiré des notes du client, le reste intact');

  const cli = [{ id: 'c9', societe: 'ACME NORMANDIE', notes: nb, satisfaction: null, questionnaire: null, avis: null }];
  const p1 = planClientsQuestionnaires([Q1], cli, { colonnes: true });
  verif(p1.length === 1 && memeJson(p1[0].maj.questionnaire, questionnairePourClient(Q1)) && p1[0].maj.avis === avisDuQuestionnaire(Q1) && p1[0].maj.notes === 'Rappeler en janvier\n\n⟦Hub⟧\n— Hub : 2 devis\n⟦/Hub⟧' && p1[0].maj.satisfaction === 5,
    'colonnes : réponse dans la case Retours, avis prérempli, bloc retiré des notes, satisfaction vide remplie');
  const apres = { ...cli[0], ...p1[0].maj, questionnaire: JSON.parse(JSON.stringify(stableInverse(p1[0].maj.questionnaire))) };
  verif(planClientsQuestionnaires([Q1], [apres], { colonnes: true }).length === 0, 'synchro suivante : rien de réécrit, même si la base renvoie les clés dans un autre ordre');
  verif(planClientsQuestionnaires([Q1], [{ ...apres, avis: 'Super équipe, merci ! (dit au téléphone)' }], { colonnes: true }).length === 0, 'avis tapé par l’équipe : jamais écrasé');
  verif(planClientsQuestionnaires([Q1], [{ ...apres, avis: '' }], { colonnes: true }).length === 0, 'avis vidé exprès : reste vide pour cette réponse');
  const pNouv = planClientsQuestionnaires([Q1, { ...Q2, marque: 'Le briefing' }], [apres], { colonnes: true });
  verif(pNouv.length === 1 && pNouv[0].maj.avis.includes('« Le briefing »') && pNouv[0].maj.questionnaire.id === Q2.id && !('satisfaction' in pNouv[0].maj), 'nouvelle réponse : case Retours et avis proposé remplacés (avis jamais modifié par l’équipe), satisfaction déjà là');
  const pGarde = planClientsQuestionnaires([Q1, Q2], [{ ...apres, avis: 'Texte de l’équipe' }], { colonnes: true });
  verif(pGarde.length === 1 && !('avis' in pGarde[0].maj) && pGarde[0].maj.questionnaire.id === Q2.id, 'nouvelle réponse mais avis réécrit par l’équipe : avis gardé, case Retours à jour');
  verif(planClientsQuestionnaires([Q1], [{ ...cli[0], notes: 'manuel' }])[0].maj.notes.includes('⟦Questionnaire⟧'), 'sans les colonnes : bloc dans les notes, comme avant');

  // Supabase sans les colonnes (SQL pas encore passé) : repli sur le bloc de notes, pas d'erreur.
  const fSans = fauxSupabase({ prospects: [], activities: [], clients: [{ id: 'c9', societe: 'ACME NORMANDIE', notes: 'manuel', satisfaction: 4 }] });
  const fromOrig = fSans.sb.from;
  fSans.sb.from = (t) => { const o = fromOrig(t); if (t !== 'clients') return o; const sel = o.select; return { ...o, select: (cols) => (/questionnaire/.test(cols || '') ? { range: async () => ({ data: null, error: { message: 'column clients.questionnaire does not exist' } }) } : sel(cols)) }; };
  const rs = await makeStore({ sb: fSans.sb }).questionnaires([Q1]);
  const majS = fSans.ops.find((o) => o[0] === 'update' && o[1] === 'clients');
  verif(rs.colonnes === false && rs.clients === 1 && majS && Object.keys(majS[3]).join() === 'notes' && majS[3].notes.includes('⟦Questionnaire⟧'), 'base sans colonnes : repli signalé (colonnes = false), bloc de notes écrit');
  const fAvec = fauxSupabase({ prospects: [], activities: [], clients: [{ id: 'c9', societe: 'ACME NORMANDIE', notes: 'manuel', satisfaction: 4, questionnaire: null, avis: null }] });
  const ra = await makeStore({ sb: fAvec.sb }).questionnaires([Q1]);
  const majA = fAvec.ops.find((o) => o[0] === 'update' && o[1] === 'clients');
  verif(ra.colonnes === true && majA && Object.keys(majA[3]).sort().join() === 'avis,questionnaire' && majA[3].questionnaire.id === Q1.id, 'base avec colonnes : case Retours + avis écrits, notes du client intactes');
}
// --- Mails déjà envoyés par le Hub et relances automatiques à venir (14/12/2026) : « ne jamais harceler » ---
{
  const { devisAvecContacts, planHistorique, resumePourAssistant, idsDejaNotes: idsMails, descriptionContact } = await import('../lib/contacts-hub.mjs');
  const T = Date.parse('2026-12-14T15:00:00Z');
  const reponse = { contacts_ok: true, devis: [
    { reference: 'HD-2026-0030', societe: 'HR PATH', est_societe: true, client_email: 'x@hrpath.fr',
      contacts: [
        { id: 'n_h1_1', le: '2026-12-13T09:00:00Z', canal: 'telephone', quoi: 'Relance par téléphone', note: 'attend son CSE', auto: false, par: 'Polar' },
        { id: 'm_a1', le: '2026-12-12T09:00:00Z', canal: 'email', quoi: 'Devis bientôt expiré', auto: true },
        { id: 'm_a2', le: '2026-12-16T09:00:00Z', canal: 'email', quoi: 'Rappel', auto: false, par: 'Allan', prevu: true },
      ],
      mails_prevus: [{ id: 'p_expired', le: '2026-12-15T23:00:00Z', canal: 'email', quoi: 'Devis expiré', auto: true, prevu: true }] },
    { reference: 'HD-2026-0031', societe: 'INCONNUE SAS', est_societe: true, contacts: [{ id: 'm_b1', le: '2026-12-10T09:00:00Z', canal: 'email', quoi: 'Devis envoyé', auto: false, par: 'Jules' }], mails_prevus: [] },
    { reference: 'HD-2026-0032', societe: 'VIDE', contacts: [], mails_prevus: [] },
    { reference: '2026-D0001', societe: 'ANCIEN' }, // pont plus ancien ou devis non suivi : pas de champ contacts
  ] };
  const liste = devisAvecContacts(reponse);
  verif(liste.length === 3 && !liste.some((d) => d.reference === '2026-D0001'), 'devis sans champ « contacts » ignorés');
  const prospects = [{ id: 7, societe: 'HR Path' }];
  const plan = planHistorique(liste, { prospects, dejaNotes: idsMails([{ description: '📧 Hub · … [m_a1]' }]), maintenant: T });
  verif(plan.activites.length === 1 && plan.activites[0].prospect_id === 7 && plan.activites[0].action_type === 'mail_hub' && plan.activites[0].created_at === '2026-12-13T09:00:00Z',
    'historique : une seule entrée nouvelle (relance notée), sur la bonne fiche, datée du contact');
  verif(plan.deja === 1 && plan.prevus === 1 && plan.sans_fiche === 1, `déjà notée sautée, mail prévu jamais écrit dans l’historique, entreprise sans fiche comptée (${JSON.stringify(plan)})`);
  verif(plan.activites[0].user_email === 'robot@gamedoor41', 'écrit au nom du robot : aucune XP (Synergia ignore robot@)');
  verif(/^📞 Hub · Relance par téléphone \(par Polar\) · devis HD-2026-0030 · noté le 13\/12\/2026 — attend son CSE \[n_h1_1\]$/.test(plan.activites[0].description), `texte de l’entrée (${plan.activites[0].description})`);
  verif(planHistorique(liste, { prospects, dejaNotes: idsMails([...plan.activites, { description: '📧 Hub · … [m_a1]' }]), maintenant: T }).activites.length === 0, 'deuxième passage : rien de nouveau (une seule fois par contact)');
  verif(/^📧 Hub · Devis bientôt expiré \(automatique\) · devis X · envoyé le 12\/12\/2026 \[m_a1\]$/.test(descriptionContact(liste[0].contacts[1], 'X')), 'mail automatique : « automatique », « envoyé le »');
  const r = resumePourAssistant(liste, { maintenant: T });
  verif(r.ok === true && Object.keys(r.devis).join() === 'HD-2026-0030,HD-2026-0031', 'résumé : seulement les devis avec des contacts ou des relances à venir');
  verif(r.devis['HD-2026-0030'].cle === normSociete('HR PATH') && r.devis['HD-2026-0030'].prevus.length === 1 && r.devis['HD-2026-0030'].contacts.length === 3, 'résumé : clé de l’entreprise, contacts et relances à venir');
  verif(!JSON.stringify(r).includes('hrpath.fr') && !JSON.stringify(r).includes('attend son CSE'), 'résumé : ni adresse ni note (seulement dates, libellés, auteurs)');
  verif(resumePourAssistant([], { ok: false }).ok === false, 'résumé : lecture du Hub en échec signalée');
}

function stableInverse(v) { return Array.isArray(v) ? v.map(stableInverse) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().reverse().map((k) => [k, stableInverse(v[k])])) : v; }

// --- Appels et mails notés dans le CRM → Hub (14/12/2026, lib/contacts-crm.mjs) ---
{
  const { contactsParDevis, delaiDesReglages } = await import('../lib/contacts-crm.mjs');
  const { envoyerContactsCrm } = await import('../lib/hub.mjs');
  const M = Date.parse('2026-12-14T12:00:00Z'), JJ = 86400000;
  const activites = [
    { action_type: 'appel', user_email: 'jules@gamedoor41.fr', prospect_nom: 'Acme SAS', created_at: new Date(M - 3 * JJ).toISOString() },
    { action_type: 'email', user_email: 'jules@gamedoor41.fr', prospect_nom: 'ACME', created_at: new Date(M - JJ).toISOString() },
    { action_type: 'mail_hub', user_email: 'robot@gamedoor41', prospect_nom: 'Beta', created_at: new Date(M - JJ).toISOString() },
    { action_type: 'appel', user_email: 'robot@gamedoor41', prospect_nom: 'Gamma', created_at: new Date(M - JJ).toISOString() },
    { action_type: 'appel', user_email: 'jules@gamedoor41.fr', prospect_nom: 'Delta', created_at: new Date(M - 40 * JJ).toISOString() },
    { action_type: 'note', user_email: 'jules@gamedoor41.fr', prospect_nom: 'Epsilon', created_at: new Date(M - JJ).toISOString() },
  ];
  const devisC = [
    { reference: 'HD-2026-0001', societe: 'ACME', statut: 'pending' }, { reference: 'HD-2026-0002', societe: 'Acme', statut: 'expired' },
    { reference: '2026-D0100', societe: 'ACME', statut: 'completed' }, { reference: 'HD-2026-0003', societe: 'Beta', statut: 'pending' },
    { reference: 'HD-2026-0004', societe: 'Gamma', statut: 'pending' }, { reference: 'HD-2026-0005', societe: 'Delta', statut: 'pending' },
  ];
  const figes = new Set(['completed', 'refunded', 'cancelled', 'failed']);
  const rc = contactsParDevis({ devis: devisC, activites, figes, maintenant: M });
  verif(JSON.stringify(Object.keys(rc.contacts).sort()) === JSON.stringify(['HD-2026-0001', 'HD-2026-0002']) && rc.contacts['HD-2026-0001'] === new Date(M - JJ).toISOString(),
    `contacts du CRM → Hub : dernier appel/mail par entreprise (nom normalisé), devis ouverts et expirés seulement ; ni mails du Hub, ni robot, ni plus de 30 j, ni notes (${JSON.stringify(rc)})`);
  verif(rc.stats.contacts_notes === 2 && rc.stats.entreprises_contactees === 1 && rc.stats.devis === 2, 'contacts du CRM → Hub : compteurs (nombres seulement)');
  verif(delaiDesReglages(null) === 7 && delaiDesReglages({ delai_jours: 0 }) === 0 && delaiDesReglages({ delai_jours: '10' }) === 10 && delaiDesReglages({ delai_jours: 500 }) === 60 && delaiDesReglages({}) === 7,
    'délai sans relance : 7 j par défaut, 0 = coupé, réglage du CRM repris');
  let vuC = null;
  const fauxC = async (url, opt) => { vuC = { url, opt }; return new Response(JSON.stringify({ ok: true, nombre: 2, ignores: 0, delai_jours: 7 }), { status: 200 }); };
  const cleC = paire.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const repC = await envoyerContactsCrm({ contacts: rc.contacts, delai_jours: 7, url: 'https://hub.test/', cle: cleC, fetchImpl: fauxC });
  const hC = vuC.opt.headers;
  verif(repC.ok && vuC.url === 'https://hub.test/api/pont/crm-contacts' && JSON.parse(vuC.opt.body).delai_jours === 7 && verify(null, Buffer.from(`${hC['X-Pont-Horodatage']}.${vuC.opt.body}`), paire.publicKey, Buffer.from(hC['X-Pont-Signature'], 'base64')),
    'contacts du CRM → Hub : POST signé vers /api/pont/crm-contacts');
  let errC = null, appelsC = 0;
  await envoyerContactsCrm({ contacts: {}, delai_jours: 7, url: 'https://hub.test', cle: cleC, fetchImpl: async () => { appelsC++; return new Response(JSON.stringify({ erreur: 'Not Found' }), { status: 404 }); } }).catch((e) => { errC = e; });
  verif(errC && /404/.test(errC.message) && appelsC === 1, 'contacts du CRM → Hub : Hub pas encore à jour (404) → erreur claire, sans nouvel essai');
}
console.log(`\n${ok} vérifications réussies, ${ko} en échec`); process.exit(ko ? 1 : 0);
