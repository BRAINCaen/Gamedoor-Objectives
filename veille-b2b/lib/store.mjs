// Accès Supabase du robot (clé service_role, comme sync-devis). Règles :
//  · un signal déjà vu n'est JAMAIS réécrit : upsert sur `cle` avec ignoreDuplicates (un signal écarté par Jules reste écarté) ;
//  · prospects, clients et devis sont seulement LUS (pages de 1000) ;
//  · le journal crm_veille_runs ne doit jamais bloquer le robot.
import { createClient } from '@supabase/supabase-js';

const PAGE = 1000;

export const tableAbsente = (error) => !!error && (error.code === '42P01' || error.code === 'PGRST205'
  || /does not exist|could not find the table|schema cache/i.test(String(error.message || '')));
const colonneAbsente = (error) => !!error && (error.code === '42703' || /column .* does not exist|could not find the .* column/i.test(String(error.message || '')));

/** Client Supabase si les secrets sont là ; sinon null (travail hors ligne / dry-run local). */
export function creerStore({ sb = null, env = process.env } = {}) {
  if (!sb) {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return null;
    sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
  }

  async function toutLire(table, colonnes, filtre = (q) => q, ordre = 'id') {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await filtre(sb.from(table).select(colonnes)).order(ordre, { ascending: true }).range(from, from + PAGE - 1);
      if (error) { const e = new Error(`${table} : ${error.message}`); e.supabase = error; throw e; }
      out.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    return out;
  }

  /** Rend la liste des tables absentes parmi `tables`. */
  async function tablesAbsentes(tables) {
    const manquantes = [];
    for (const t of tables) {
      // select('*') : crm_reglages n'a pas de colonne id (sa clé est « cle »).
      // Pas de requête HEAD : PostgREST répond alors 404 sans corps, et supabase-js en fait un 204 SANS erreur
      // (la table manquante passerait inaperçue). Un GET d'une ligne renvoie bien l'erreur PGRST205.
      const { error } = await sb.from(t).select('*').limit(1);
      if (tableAbsente(error)) manquantes.push(t);
      else if (error) throw new Error(`${t} : ${error.message}`);
    }
    return manquantes;
  }

  /** Valeur jsonb d'un réglage (crm_reglages), ou null si la ligne ou la table manque. */
  async function lireReglage(cle) {
    const { data, error } = await sb.from('crm_reglages').select('valeur').eq('cle', cle).maybeSingle();
    if (error) { if (tableAbsente(error)) return null; throw new Error(`crm_reglages : ${error.message}`); }
    return data ? data.valeur : null;
  }

  /** Fiches du CRM pour le rapprochement. La colonne prospects.siren n'existe qu'après sql/5 : sans elle, par nom seulement. */
  async function chargerFiches() {
    let prospects, avecSiren = true;
    try { prospects = await toutLire('prospects', 'id,societe,siren'); }
    catch (e) {
      if (!colonneAbsente(e.supabase)) throw e;
      avecSiren = false; prospects = await toutLire('prospects', 'id,societe');
    }
    const clients = await toutLire('clients', 'id,societe,derniere_visite');
    return { prospects, clients, avecSiren };
  }

  /** Parmi `cles`, celles déjà présentes dans `table` (lots de 100). */
  async function clesConnues(table, cles) {
    const connues = new Set();
    for (let i = 0; i < cles.length; i += 100) {
      const lot = cles.slice(i, i + 100);
      const { data, error } = await sb.from(table).select('cle').in('cle', lot);
      if (error) throw new Error(`${table} : ${error.message}`);
      for (const r of data || []) connues.add(r.cle);
    }
    return connues;
  }

  /** Insère les lignes NOUVELLES ; une clé existante est laissée telle quelle. Rend le nombre de lignes créées. */
  async function inserer(table, lignes) {
    let crees = 0;
    for (let i = 0; i < lignes.length; i += 200) {
      const { data, error } = await sb.from(table).upsert(lignes.slice(i, i + 200), { onConflict: 'cle', ignoreDuplicates: true }).select('cle');
      if (error) throw new Error(`${table} : ${error.message}`);
      crees += (data || []).length;
    }
    return crees;
  }

  async function debutRun(rapport) {
    const { data, error } = await sb.from('crm_veille_runs').insert({ status: 'running', rapport: rapport || null }).select('id').single();
    return error ? null : data.id;
  }
  async function finRun(id, { status, rapport, message }) {
    if (!id) return;
    await sb.from('crm_veille_runs').update({ status, rapport: rapport || null, message: message || null, finished_at: new Date().toISOString() }).eq('id', id);
  }

  /**
   * Coût IA (euros) d'un robot depuis le 1er du mois : radar = rapport.ia.cout_eur ; veille = coût de la recherche des
   * opportunités par le web (rapport.sources.opportunites_web.cout_eur). Chaque robot a son propre plafond.
   */
  async function coutIaDuMois(aujourdhui, robot = 'radar') {
    const debut = `${String(aujourdhui).slice(0, 7)}-01T00:00:00Z`;
    const { data, error } = await sb.from('crm_veille_runs').select('rapport').gte('started_at', debut);
    if (error) { if (tableAbsente(error)) return 0; throw new Error(`crm_veille_runs : ${error.message}`); }
    const cout = (rap) => (robot === 'veille' ? rap.sources && rap.sources.opportunites_web && rap.sources.opportunites_web.cout_eur : rap.ia && rap.ia.cout_eur);
    return (data || []).reduce((s, r) => s + ((r.rapport && r.rapport.robot === robot && Number(cout(r.rapport))) || 0), 0);
  }

  /** Faits déjà signalés depuis une date, toutes sources (« entreprise — type ») : donnés à la recherche IA pour qu'elle ne
   *  les renvoie pas. */
  async function faitsSignales(depuis, limite = 150) {
    const { data, error } = await sb.from('crm_signaux').select('societe,type').gte('cree_le', `${depuis}T00:00:00Z`)
      .order('id', { ascending: false }).limit(limite);
    if (error) return [];
    return [...new Set((data || []).filter((x) => x.societe).map((x) => `${x.societe} — ${x.type || 'autre'}`))];
  }

  /** Devis perdus (radar) : sociétés, statuts donnés, événement depuis `depuis`. */
  async function lireDevisPerdus(statuts, depuis, jusqua) {
    return toutLire('devis', 'reference,societe,est_societe,statut,date_evenement,date_creation,produits,nb_joueurs',
      (q) => q.in('statut', statuts).eq('est_societe', true).gte('date_evenement', depuis).lte('date_evenement', jusqua), 'reference');
  }

  /** Adresses (url) déjà présentes dans le radar : données à la recherche IA pour qu'elle ne les renvoie pas. */
  async function urlsRadar(limite = 80) {
    const { data, error } = await sb.from('crm_team_buildings').select('url').not('url', 'is', null).order('id', { ascending: false }).limit(limite);
    if (error) return [];
    return (data || []).map((r) => r.url);
  }

  return { tablesAbsentes, lireReglage, chargerFiches, clesConnues, inserer, debutRun, finRun, coutIaDuMois, faitsSignales, lireDevisPerdus, urlsRadar };
}
