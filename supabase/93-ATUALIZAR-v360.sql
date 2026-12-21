-- ============================================================
-- ORB ERP · v360 · o DP volta a enxergar a folha e o 13º já pagos
-- ============================================================
-- A parcela prevista da folha/13º, ao ser paga pela conciliação,
-- ganhava a origem "previsao_efetivada" — e a política do DP só
-- deixava ver parcelas de origem folha/décimo. O 13º pago sumia
-- para o perfil do DP (a rescisão do Pedro Henrique não descontou
-- a 2ª parcela por isso). O sistema parou de trocar a origem
-- (v360); esta política passa a olhar também a origem do TÍTULO,
-- o que devolve ao DP as parcelas efetivadas antes.
--
-- Não altera nenhum lançamento — só quem pode ver o quê.
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo.
-- ============================================================

drop policy if exists ver_parcelas_dp on parcelas;
create policy ver_parcelas_dp on parcelas
  for select using (
    (select tem_nivel('dp', 'V'))
    and (origem in ('folha', 'decimo')
         or titulo_id in (select t.id from titulos t where t.origem in ('folha', 'decimo')))
  );

-- Conferência: deve listar a política nova.
select policyname, cmd from pg_policies where tablename = 'parcelas' and policyname = 'ver_parcelas_dp';
