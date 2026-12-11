-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v262 — cadastro de natureza pela tela
--
-- Rode UMA VEZ, no SQL Editor do Supabase do sistema real. Pode rodar
-- de novo sem estragar nada.
--
-- O plano de naturezas (plano_contas) só aceitava gravação de quem
-- movimenta os CADASTROS. A partir da v262, quem lança no Financeiro
-- cadastra a natureza que falta na hora do lançamento — e o sistema
-- deixa quem movimenta o FINANCEIRO OU os Cadastros. Esta atualização
-- faz o banco aceitar a mesma regra: sem ela, a tela deixaria e o
-- banco recusaria (o erro de alçada que não pode se repetir).
--
-- Excluir natureza continua sem política: ninguém apaga conta do
-- plano pela aplicação.
-- ══════════════════════════════════════════════════════════════════

grant select, insert, update on plano_contas to authenticated;

drop policy if exists criar_plano_contas_financeiro on plano_contas;
create policy criar_plano_contas_financeiro on plano_contas
  for insert with check (tem_nivel('financeiro', 'M'));

drop policy if exists editar_plano_contas_financeiro on plano_contas;
create policy editar_plano_contas_financeiro on plano_contas
  for update using (tem_nivel('financeiro', 'M'))
  with check (tem_nivel('financeiro', 'M'));

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select
  case when exists (select 1 from pg_policies
                     where tablename = 'plano_contas' and policyname = 'criar_plano_contas_financeiro')
       then 'ok — natureza pode ser cadastrada por quem movimenta o Financeiro ou os Cadastros'
       else 'FALTOU ALGO — me mande esta tela' end as resultado;
