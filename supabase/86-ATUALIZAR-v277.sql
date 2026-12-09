-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v277 — excluir título também pela assistente financeira
--
-- Rode UMA VEZ, no SQL Editor do Supabase, DEPOIS do 85. Pode rodar de
-- novo sem estragar nada.
--
-- O QUE MUDA
--   1. Ação nova "excluir_titulo" (Excluir título lançado). Quem tem a
--      ação — além de diretoria, sócio e administração — exclui título
--      sem pagamento, com justificativa; tudo fica na trilha.
--   2. O perfil "Assistente financeiro" ganha a ação.
--   As regras continuam: só título sem nenhum pagamento (nem
--   estornado), sem retenção em guia, e com o financeiro em M.
-- ══════════════════════════════════════════════════════════════════

drop policy if exists excluir_titulo on titulos;
create policy excluir_titulo on titulos for delete
  using (((select tem_acao('excluir_titulo')) or (select tem_acao('cancelar')) or (select tem_acao('admin')))
         and (select tem_nivel('financeiro', 'M')) and titulo_excluivel(id));
drop policy if exists excluir_parcela_do_titulo on parcelas;
create policy excluir_parcela_do_titulo on parcelas for delete
  using (((select tem_acao('excluir_titulo')) or (select tem_acao('cancelar')) or (select tem_acao('admin')))
         and (select tem_nivel('financeiro', 'M')) and not parcela_tem_pagamento(id));
drop policy if exists excluir_retencao_do_titulo on retencoes_registradas;
create policy excluir_retencao_do_titulo on retencoes_registradas for delete
  using (((select tem_acao('excluir_titulo')) or (select tem_acao('cancelar')) or (select tem_acao('admin')))
         and (select tem_nivel('financeiro', 'M')) and guia_id is null);

update perfis set acoes = (
  select jsonb_agg(distinct x) from jsonb_array_elements(coalesce(acoes, '[]'::jsonb) || '["excluir_titulo"]'::jsonb) x)
 where id = 'assistente';

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case
  when exists (select 1 from pg_policies where policyname = 'excluir_titulo' and qual like '%excluir_titulo%')
   and exists (select 1 from perfis where id = 'assistente' and acoes ? 'excluir_titulo')
  then 'ok — a assistente financeira já pode excluir título (com justificativa, na trilha)'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
