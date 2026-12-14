// Petits outils PURS partagés par la veille B2B et le radar team building (aucun accès réseau).
import { createHash } from 'node:crypto';

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Sans accents, en majuscules, ponctuation remplacée par des espaces, espaces simples. Pour chercher un nom DANS un texte. */
export function motsMaj(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/[’'`]/g, ' ').replace(/[^A-Z0-9&]+/g, ' ').trim().replace(/\s+/g, ' ');
}

/** Minuscules sans accents, ponctuation retirée : pour comparer des textes (mots-clés, extraits « mot pour mot »). */
export function texteNormal(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[’'`]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

/**
 * Nom d'entreprise normalisé pour le RAPPROCHEMENT : formes juridiques, accents et ponctuation retirés.
 * IDENTIQUE à impNorm du CRM et à normSociete de sync-devis/lib/csv.mjs (vérifié par les tests) : sans ça une même
 * entreprise ne serait pas reconnue d'un outil à l'autre.
 */
export function normSociete(s) {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/\b(SAS|SARL|SA|EURL|SASU|EI|SCI|ASSOCIATION|ASSO|CSE|CE|GROUPE|GROUP|FRANCE)\b/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

/** SIREN à 9 chiffres (espaces retirés) ou null. */
export function siren(s) {
  const d = String(s || '').replace(/\s/g, '');
  return /^\d{9}$/.test(d) ? d : null;
}

/** Entités HTML courantes (BOAMP écrit « Département de l&#039;Oise », Google Actualités échappe ses titres). */
export function decoderEntites(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

/** 'YYYY-MM-DD' (jour de Paris) d'une date ou d'un texte ISO ; null si invalide. */
export function isoJour(d) {
  if (!d) return null;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const x = d instanceof Date ? d : new Date(d);
  if (isNaN(x)) return null;
  return new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(x);
}

/** '2026-12-09' -> '09/12/2026' */
export function dateFR(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** Date lisible selon sa précision : « 14/02/2026 », « février 2026 », « 2026 ». */
export function dateSelonPrecision(iso, precision) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  if (precision === 'annee') return m[1];
  if (precision === 'mois') return `${MOIS[+m[2] - 1]} ${m[1]}`;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Nombre de jours entiers entre deux dates ISO (b - a). */
export function joursEntre(a, b) {
  const x = Date.parse(`${isoJour(a)}T12:00:00Z`), y = Date.parse(`${isoJour(b)}T12:00:00Z`);
  return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 86400000);
}

/** Date ISO décalée de n jours (n négatif = dans le passé). */
export function ajouterJours(iso, n) {
  const x = new Date(`${isoJour(iso)}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/** Date ISO décalée de n mois. */
export function ajouterMois(iso, n) {
  const x = new Date(`${isoJour(iso)}T12:00:00Z`);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x.toISOString().slice(0, 10);
}

export const empreinte = (s, n = 16) => createHash('sha1').update(String(s)).digest('hex').slice(0, n);

/** Première lettre en majuscule, le reste tel quel. */
export const majuscule = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Coupe un texte à n caractères sur une fin de mot, avec « … ». */
export function couper(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const c = t.slice(0, n);
  return `${c.slice(0, Math.max(c.lastIndexOf(' '), n - 15)).trim().replace(/[\s,;:.…-]+$/, '')}…`;
}

/** Ponctuation doublée par une variable qui finit déjà par un point (« A.C.V.F.. ») ou par « … » (« crèmerie…. »). */
export const ponctuationPropre = (s) => String(s).replace(/…\./g, '…').replace(/([^.])\.\.(?!\.)/g, '$1.');

/** « 1 offre », « 7 offres » */
export const pluriel = (n, mot, motPluriel = `${mot}s`) => `${n} ${n > 1 ? motPluriel : mot}`;

/** Liste lisible : « A », « A et B », « A, B et C ». */
export function liste(xs) {
  const a = (xs || []).filter(Boolean);
  if (a.length <= 1) return a[0] || '';
  return `${a.slice(0, -1).join(', ')} et ${a[a.length - 1]}`;
}

/**
 * Remplit un modèle « Bonjour {societe} ». Une variable INCONNUE (null / absente) fait sauter la phrase qui la contient :
 * jamais de trou ni de « undefined » dans un texte. Une variable vide ('') est acceptée (morceau facultatif).
 */
export function remplir(modele, vars) {
  const phrases = String(modele || '').split(/(?<=[.!?])\s+/);
  return phrases.filter((p) => [...p.matchAll(/\{(\w+)\}/g)].every(([, k]) => vars[k] !== undefined && vars[k] !== null))
    .map((p) => p.replace(/\{(\w+)\}/g, (_, k) => String(vars[k])))
    .join(' ').replace(/\s{2,}/g, ' ').replace(/\s+([,.])/g, '$1').trim();
}
