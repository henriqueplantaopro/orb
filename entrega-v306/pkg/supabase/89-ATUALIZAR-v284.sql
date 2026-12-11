-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v284 — financeiro do perfil de lançamento "sem gravar"
--
-- Rode UMA VEZ, no SQL Editor do Supabase, DEPOIS do 88. Pode rodar de
-- novo sem estragar nada.
--
-- O PROBLEMA
--   O 88 deu a esse perfil a produtividade por projeto, e as regras
--   novas conferiam o projeto LINHA A LINHA: para cada título e cada
--   parcela, o banco ia buscar de novo a lista de projetos do perfil.
--   Com dezenas de milhares de parcelas, a leitura passava do tempo
--   limite e o financeiro ficava "sem gravar" — o mesmo tipo de
--   problema que o 84 resolveu para a assistente financeira. O 88
--   também tinha voltado a versão lenta de modulo_restrito.
--
-- A CORREÇÃO
--   A lista de projetos e a lista de títulos/parcelas permitidos são
--   calculadas UMA VEZ por consulta e reaproveitadas em todas as
--   linhas. As regras continuam exatamente as mesmas.
-- ══════════════════════════════════════════════════════════════════

-- recorte do perfil numa consulta só (versão do 84 + produtividade)
create or replace function modulo_restrito(modulo text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select not (p.acoes ? 'admin') and (
             (modulo = 'financeiro'  and p.acoes ? 'so_proprios_financeiro') or
             (modulo = 'contratos'   and p.acoes ? 'so_proprios_contratos') or
             (modulo in ('faturamento', 'produtividade') and jsonb_array_length(coalesce(p.projetos, '[]'::jsonb)) > 0))
      from perfis p join usuarios u on u.perfil = p.id
     where u.auth_id = auth.uid()), false)
$$;

-- os projetos do perfil como lista simples (vazia = todos)
create or replace function projetos_do_perfil_lista()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array(select jsonb_array_elements_text(projetos_do_perfil())), '{}'::text[])
$$;

-- títulos e parcelas de produtividade nos projetos do perfil, de uma vez
create or replace function titulos_prod_permitidos()
returns setof text language sql stable security definer set search_path = public as $$
  select distinct p.titulo_id from parcelas p
   where p.origem = 'produtividade' and p.centro = any ((select projetos_do_perfil_lista())::text[])
$$;
create or replace function parcelas_prod_permitidas()
returns setof text language sql stable security definer set search_path = public as $$
  select p.id from parcelas p
   where p.origem = 'produtividade' and p.centro = any ((select projetos_do_perfil_lista())::text[])
$$;
grant execute on function projetos_do_perfil_lista(), titulos_prod_permitidos(), parcelas_prod_permitidas() to authenticated;

-- ── as regras do 88, sem conta por linha ─────────────────────────
drop policy if exists recorte_ver_titulos_prod on titulos;
create policy recorte_ver_titulos_prod on titulos for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and origem = 'produtividade'
         and (criado_por_id = (select app_usuario()) or id in (select titulos_prod_permitidos())));
drop policy if exists recorte_editar_titulos_prod on titulos;
create policy recorte_editar_titulos_prod on titulos for update
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
         and origem = 'produtividade' and tipo_titulo = 'medicao'
         and (criado_por_id = (select app_usuario()) or id in (select titulos_prod_permitidos())))
  with check (origem = 'produtividade' and tipo_titulo = 'medicao');

drop policy if exists recorte_ver_pagamentos_prod on pagamentos;
create policy recorte_ver_pagamentos_prod on pagamentos for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and parcela_id in (select parcelas_prod_permitidas()));

-- toda regra que confere "projeto_permitido(coluna)" passa a usar a
-- lista calculada uma vez (receber, previsões, lotes, parcelas…)
do $$
declare
  p record; nu text; nc text; n int := 0;
  padrao constant text := '\mprojeto_permitido\(([a-z_]+)\)';
  troca  constant text := '(((SELECT cardinality(projetos_do_perfil_lista())) = 0) OR (\1 = ANY ((SELECT projetos_do_perfil_lista())::text[])))';
begin
  for p in select schemaname, tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    nu := case when p.qual is null then null else regexp_replace(p.qual, padrao, troca, 'g') end;
    nc := case when p.with_check is null then null else regexp_replace(p.with_check, padrao, troca, 'g') end;
    if nu is distinct from p.qual then
      execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, nu);
    end if;
    if nc is distinct from p.with_check then
      execute format('alter policy %I on %I.%I with check (%s)', p.policyname, p.schemaname, p.tablename, nc);
    end if;
    if nu is distinct from p.qual or nc is distinct from p.with_check then n := n + 1; end if;
  end loop;
  raise notice 'regras ajustadas: %', n;
end $$;

-- ── "só os próprios": leitura também sem conta por linha ────────
-- (a regra perguntava "este título é seu?" para cada parcela e cada
-- pagamento; agora a lista dos seus é feita uma vez)
create or replace function titulos_do_usuario()
returns setof text language sql stable security definer set search_path = public as $$
  select t.id from titulos t where t.criado_por_id = (select app_usuario())
$$;
create or replace function parcelas_do_usuario()
returns setof text language sql stable security definer set search_path = public as $$
  select p.id from parcelas p join titulos t on t.id = p.titulo_id where t.criado_por_id = (select app_usuario())
$$;
grant execute on function titulos_do_usuario(), parcelas_do_usuario() to authenticated;
do $$
declare p record; nu text; n int := 0;
begin
  for p in select schemaname, tablename, policyname, qual from pg_policies
            where schemaname = 'public' and cmd = 'SELECT' and qual ~ '\m(titulo_do_usuario|parcela_do_usuario)\(' loop
    nu := regexp_replace(p.qual, '\mtitulo_do_usuario\(([a-z_]+)\)', '(\1 IN (SELECT titulos_do_usuario()))', 'g');
    nu := regexp_replace(nu, '\mparcela_do_usuario\(([a-z_]+)\)', '(\1 IN (SELECT parcelas_do_usuario()))', 'g');
    if nu is distinct from p.qual then
      execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, nu);
      n := n + 1;
    end if;
  end loop;
  raise notice 'leituras "só os próprios" ajustadas: %', n;
end $$;

-- ── regras antigas da produtividade (SQL 36) com subconsulta por linha ──
-- "esta parcela é de um título de produtividade?" era perguntado linha
-- a linha, e a subconsulta passava de novo pelas regras de títulos e
-- parcelas — era o que mais pesava. Agora a lista vem pronta.
create or replace function titulos_de_produtividade()
returns setof text language sql stable security definer set search_path = public as $$
  select t.id from titulos t where t.origem in ('produtividade', 'procedimentos')
$$;
create or replace function parcelas_de_produtividade()
returns setof text language sql stable security definer set search_path = public as $$
  select p.id from parcelas p join titulos t on t.id = p.titulo_id
   where t.origem in ('produtividade', 'procedimentos')
$$;
grant execute on function titulos_de_produtividade(), parcelas_de_produtividade() to authenticated;
drop policy if exists ver_parcela_da_produtividade on parcelas;
create policy ver_parcela_da_produtividade on parcelas for select
  using ((select tem_nivel('produtividade', 'V')) and titulo_id in (select titulos_de_produtividade()));
drop policy if exists ver_pagamento_da_produtividade on pagamentos;
create policy ver_pagamento_da_produtividade on pagamentos for select
  using ((select tem_nivel('produtividade', 'V')) and parcela_id in (select parcelas_de_produtividade()));

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case
  when (select count(*) from pg_policies where schemaname = 'public'
         and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(projeto_permitido|titulo_prod_permitido|parcela_prod_permitida)\(') = 0
   and (select count(*) from pg_policies where schemaname = 'public' and cmd = 'SELECT'
         and qual ~ '(titulo_do_usuario|parcela_do_usuario)\(') = 0
   and (select prosrc from pg_proc where proname = 'modulo_restrito' limit 1) ~ 'auth.uid'
  then 'ok — leitura do financeiro sem conta por linha; abra o sistema de novo'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
