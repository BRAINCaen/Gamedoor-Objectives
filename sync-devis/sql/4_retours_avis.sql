-- CRM GAMEDOOR·41 — fiche client : retours et avis (30/11/2026)
-- Supabase → SQL Editor → coller → Run. Sans risque : n'ajoute que des colonnes vides, ne touche à aucune donnée ;
-- le relancer ne fait rien (if not exists).
--   questionnaire : la dernière réponse au questionnaire entreprises (écrite par la synchro, case « Retours du questionnaire »)
--   retours       : les retours notés par l'équipe (appel, mail, sur place…)
--   avis          : l'avis du client, avec ses mots (prérempli par la synchro depuis le questionnaire, modifiable)
alter table public.clients add column if not exists questionnaire jsonb;
alter table public.clients add column if not exists retours text;
alter table public.clients add column if not exists avis text;
