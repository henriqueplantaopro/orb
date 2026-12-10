-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v285 — NF do médico PJ anexada pela produtividade
--
-- Rode UMA VEZ, no SQL Editor do Supabase, DEPOIS do 89. Pode rodar de
-- novo sem estragar nada.
--
-- O QUE MUDA
--   Quem lança a produtividade (a diretoria de produtividade, a
--   gerência, o perfil de lançamento nos projetos dele) passa a poder
--   SUBIR e ABRIR o arquivo da NF do médico PJ. O arquivo vai para a
--   pasta "produtividade/" das notas a pagar — o financeiro continua
--   vendo todas as notas, como sempre. Ninguém da produtividade passa a
--   ver as outras notas do contas a pagar.
-- ══════════════════════════════════════════════════════════════════

drop policy if exists npg_prod_subir on storage.objects;
create policy npg_prod_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'notas-pagar' and name like 'produtividade/%'
              and (select tem_nivel_matriz('produtividade', 'M')));

drop policy if exists npg_prod_ler on storage.objects;
create policy npg_prod_ler on storage.objects for select to authenticated
  using (bucket_id = 'notas-pagar' and name like 'produtividade/%'
         and (select tem_nivel_matriz('produtividade', 'V')));

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case when (select count(*) from pg_policies where schemaname = 'storage'
                   and policyname in ('npg_prod_subir', 'npg_prod_ler')) = 2
  then 'ok — a produtividade anexa a NF do médico PJ'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
