-- ============================================================
-- ORB ERP · v360 (complemento) · o DP grava rescisão e férias e enxerga o que foi pago
-- ============================================================
-- As regras do banco só deixavam o perfil do DP gravar títulos de
-- FOLHA e de 13º. Rescisão e férias eram recusadas ("new row violates
-- row-level security policy for table titulos") — por isso nenhuma
-- rescisão nem férias lançada pelo DP chegou ao banco. A pensão
-- alimentícia descontada na folha (título tipo "pensao") também.
--
-- Este arquivo:
--   1. deixa o DP criar e alterar títulos/parcelas de folha, 13º,
--      rescisão e férias (com as guias, pensão e crédito do
--      trabalhador que nascem deles);
--   2. deixa o DP ver as parcelas desses títulos mesmo depois de
--      pagas pela conciliação (inclui o que o arquivo 93 fazia —
--      se você já rodou o 93, pode rodar este também).
--
-- Não altera nenhum lançamento — só quem pode gravar e ver o quê.
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo.
-- ============================================================

-- ── títulos ────────────────────────────────────────────────
drop policy if exists criar_titulos_dp on titulos;
create policy criar_titulos_dp on titulos for insert
  with check ((select tem_nivel('dp', 'M'))
              and origem in ('folha', 'decimo', 'rescisao', 'ferias')
              and tipo_titulo in ('folha', 'decimo', 'guia', 'rescisao', 'ferias', 'pensao', 'credito_trabalhador'));

drop policy if exists editar_titulos_dp on titulos;
create policy editar_titulos_dp on titulos for update
  using ((select tem_nivel('dp', 'M'))
         and origem in ('folha', 'decimo', 'rescisao', 'ferias'))
  with check ((select tem_nivel('dp', 'M'))
              and origem in ('folha', 'decimo', 'rescisao', 'ferias')
              and tipo_titulo in ('folha', 'decimo', 'guia', 'rescisao', 'ferias', 'pensao', 'credito_trabalhador'));

drop policy if exists ver_titulos_dp on titulos;
create policy ver_titulos_dp on titulos for select
  using ((select tem_nivel('dp', 'V'))
         and origem in ('folha', 'decimo', 'rescisao', 'ferias'));

-- ── parcelas ───────────────────────────────────────────────
drop policy if exists criar_parcelas_dp on parcelas;
create policy criar_parcelas_dp on parcelas for insert
  with check ((select tem_nivel('dp', 'M'))
              and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
                   or titulo_id in (select t.id from titulos t where t.origem in ('folha', 'decimo', 'rescisao', 'ferias'))));

drop policy if exists editar_parcelas_dp on parcelas;
create policy editar_parcelas_dp on parcelas for update
  using ((select tem_nivel('dp', 'M'))
         and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
              or titulo_id in (select t.id from titulos t where t.origem in ('folha', 'decimo', 'rescisao', 'ferias'))))
  with check ((select tem_nivel('dp', 'M'))
              and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
                   or titulo_id in (select t.id from titulos t where t.origem in ('folha', 'decimo', 'rescisao', 'ferias'))));

drop policy if exists ver_parcelas_dp on parcelas;
create policy ver_parcelas_dp on parcelas for select
  using ((select tem_nivel('dp', 'V'))
         and (origem in ('folha', 'decimo', 'rescisao', 'ferias')
              or titulo_id in (select t.id from titulos t where t.origem in ('folha', 'decimo', 'rescisao', 'ferias'))));

-- Conferência: devem aparecer as 6 regras.
select tablename, policyname, cmd from pg_policies
 where policyname in ('criar_titulos_dp','editar_titulos_dp','ver_titulos_dp','criar_parcelas_dp','editar_parcelas_dp','ver_parcelas_dp')
 order by 1, 2;
