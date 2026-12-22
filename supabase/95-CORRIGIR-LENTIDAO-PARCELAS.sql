-- ============================================================
-- ORB ERP · correção urgente · Financeiro "sem gravar" (parcelas não carregam)
-- ============================================================
-- O arquivo 94 deu ao DP a visão das parcelas pelo título com uma
-- subconsulta à tabela de títulos DENTRO da regra de acesso. O banco
-- passou a refazer essa consulta (com as regras de acesso dos títulos)
-- para cada uma das ~7 mil parcelas: a leitura das parcelas estoura o
-- tempo limite ("statement timeout") e o Financeiro abre "sem gravar".
--
-- Correção: a lista de títulos do DP vira uma função calculada UMA vez
-- por consulta. Mesmas permissões do arquivo 94 — só fica rápido.
-- Não altera nenhum lançamento. Rodar no SQL Editor do Supabase.
-- ============================================================

create or replace function titulos_do_dp() returns text[]
  language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}'::text[]) from titulos
   where origem in ('folha', 'decimo', 'rescisao', 'ferias')
$$;
revoke all on function titulos_do_dp() from public;
grant execute on function titulos_do_dp() to authenticated;

drop policy if exists ver_parcelas_dp on parcelas;
create policy ver_parcelas_dp on parcelas for select
  using ((select tem_nivel('dp', 'V'))
         and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
              or titulo_id = any ((select titulos_do_dp())::text[])));

drop policy if exists criar_parcelas_dp on parcelas;
create policy criar_parcelas_dp on parcelas for insert
  with check ((select tem_nivel('dp', 'M'))
              and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
                   or titulo_id = any ((select titulos_do_dp())::text[])));

drop policy if exists editar_parcelas_dp on parcelas;
create policy editar_parcelas_dp on parcelas for update
  using ((select tem_nivel('dp', 'M'))
         and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
              or titulo_id = any ((select titulos_do_dp())::text[])))
  with check ((select tem_nivel('dp', 'M'))
              and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
                   or titulo_id = any ((select titulos_do_dp())::text[])));

-- Conferência: as 3 regras devem citar titulos_do_dp.
select policyname, cmd, position('titulos_do_dp' in coalesce(qual, with_check)) > 0 as rapida
  from pg_policies where tablename = 'parcelas' and policyname like '%parcelas_dp' order by 1;
