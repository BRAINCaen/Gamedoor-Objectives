// Appels réseau de la veille : délai maximal par appel (AbortController), quelques reprises sur 429 / 5xx / coupure,
// et un limiteur de débit par service (l'Annuaire des entreprises accepte ~7 requêtes par seconde).
import { sleep } from './util.mjs';

export const AGENT = 'GAMEDOOR41-veille-b2b/1.0 (+https://github.com/BRAINCaen/Gamedoor-Objectives)';

export class ErreurHttp extends Error {
  constructor(message, statut) { super(message); this.statut = statut; }
}

/** Limiteur : au plus un appel tous les `intervalleMs` (les appels attendent leur tour, dans l'ordre). */
export function limiteur(intervalleMs) {
  let prochain = 0;
  return async () => {
    const maintenant = Date.now();
    const attente = Math.max(0, prochain - maintenant);
    prochain = Math.max(maintenant, prochain) + intervalleMs;
    if (attente) await sleep(attente);
  };
}

/**
 * fetch avec délai maximal et reprises. Rend la Response (statut 2xx) ; lève ErreurHttp sinon.
 * options : delaiMs (défaut 20 s), reprises (défaut 2), attendre (limiteur), fetchImpl (tests), + options de fetch.
 */
export async function appeler(url, { delaiMs = 20000, reprises = 2, attendre = null, fetchImpl = globalThis.fetch, ...opts } = {}) {
  let derniere;
  for (let essai = 0; essai <= reprises; essai++) {
    if (attendre) await attendre();
    const ctrl = new AbortController();
    const minuteur = setTimeout(() => ctrl.abort(), delaiMs);
    try {
      const r = await fetchImpl(url, { ...opts, headers: { 'User-Agent': AGENT, ...(opts.headers || {}) }, signal: ctrl.signal });
      if (r.ok) return r;
      const corps = await r.text().catch(() => '');
      derniere = new ErreurHttp(`HTTP ${r.status} sur ${new URL(url).host}${corps ? ` : ${corps.slice(0, 200)}` : ''}`, r.status);
      if (r.status !== 429 && r.status < 500) throw derniere;          // 4xx : inutile de réessayer
      const apres = Number(r.headers.get('retry-after'));
      await sleep(Number.isFinite(apres) && apres > 0 ? Math.min(apres, 10) * 1000 : 1500 * (essai + 1));
    } catch (e) {
      if (e instanceof ErreurHttp && e.statut && e.statut !== 429 && e.statut < 500) throw e;
      derniere = e.name === 'AbortError' ? new ErreurHttp(`délai dépassé (${Math.round(delaiMs / 1000)} s) sur ${new URL(url).host}`, 0) : e;
      if (essai < reprises) await sleep(1000 * (essai + 1));
    } finally {
      clearTimeout(minuteur);
    }
  }
  throw derniere;
}

export async function lireJSON(url, opts) { return (await appeler(url, opts)).json(); }
export async function lireTexte(url, opts) { return (await appeler(url, opts)).text(); }

/** URL avec paramètres (les valeurs nulles sont ignorées). */
export function urlAvec(base, params) {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params || {})) if (v !== null && v !== undefined && v !== '') u.searchParams.set(k, String(v));
  return u.toString();
}
