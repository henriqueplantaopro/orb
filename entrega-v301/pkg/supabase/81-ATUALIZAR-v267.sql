-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v267 — diretoria de produtividade: médico, cliente e projeto
--
-- Rode UMA VEZ, no SQL Editor do Supabase do sistema real. Pode rodar
-- de novo sem estragar nada.
--
-- 1. Ação nova "Incluir e alterar clientes e projetos"
--    (cadastrar_clientes). Dá cliente e projeto SEM dar o resto dos
--    Cadastros (fornecedor, banco, empresa, plano de contas). O banco
--    passa a aceitar a gravação de quem tem a ação — no projeto, só
--    centro do tipo projeto (matriz e filial continuam com Cadastros M).
--    A Diretoria de produtividade recebe a ação aqui; para dar a outro
--    perfil, marque em Administração › Perfis.
--
-- 2. Médico pelo pagamento antecipado: reafirma as políticas que deixam
--    quem tem Produtividade em M incluir e alterar credor do tipo
--    médico (eram do SQL 72). Se o 72 já estava aplicado, nada muda.
--
-- Excluir cliente ou projeto continua com o administrador.
-- ══════════════════════════════════════════════════════════════════

grant select, insert, update on clientes, centros, credores to authenticated;

-- ── 1. cliente e projeto pela ação ────────────────────────────────
drop policy if exists criar_clientes_acao on clientes;
create policy criar_clientes_acao on clientes
  for insert with check (tem_acao('cadastrar_clientes'));

drop policy if exists editar_clientes_acao on clientes;
create policy editar_clientes_acao on clientes
  for update using (tem_acao('cadastrar_clientes'))
  with check (tem_acao('cadastrar_clientes'));

drop policy if exists criar_projetos_acao on centros;
create policy criar_projetos_acao on centros
  for insert with check (tem_acao('cadastrar_clientes') and tipo = 'projeto');

drop policy if exists editar_projetos_acao on centros;
create policy editar_projetos_acao on centros
  for update using (tem_acao('cadastrar_clientes') and tipo = 'projeto')
  with check (tem_acao('cadastrar_clientes') and tipo = 'projeto');

-- a diretoria de produtividade recebe a ação
update perfis
   set acoes = coalesce(acoes, '[]'::jsonb) || '["cadastrar_clientes"]'::jsonb
 where id = 'produtividade_dir'
   and not (coalesce(acoes, '[]'::jsonb) ? 'cadastrar_clientes');

-- ── 2. médico pela produtividade (reafirma o SQL 72) ──────────────
drop policy if exists criar_credores_produtividade on credores;
create policy criar_credores_produtividade on credores
  for insert with check (tem_nivel('produtividade', 'M') and tipo = 'medico');

drop policy if exists editar_credores_produtividade on credores;
create policy editar_credores_produtividade on credores
  for update using (tem_nivel('produtividade', 'M') and tipo = 'medico')
  with check (tem_nivel('produtividade', 'M') and tipo = 'medico');

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select
  case
    when (select count(*) from pg_policies
           where policyname in ('criar_clientes_acao','editar_clientes_acao','criar_projetos_acao',
                                'editar_projetos_acao','criar_credores_produtividade',
                                'editar_credores_produtividade')) < 6
      then 'FALTOU ALGO — me mande esta tela'
    when not exists (select 1 from perfis where id = 'produtividade_dir')
      then 'ok no banco — mas não achei o perfil produtividade_dir: marque a ação em Administração › Perfis'
    when exists (select 1 from perfis where id = 'produtividade_dir' and acoes ? 'cadastrar_clientes')
      then 'ok — a diretoria de produtividade cadastra médico, cliente e projeto'
    else 'FALTOU ALGO — me mande esta tela'
  end as resultado;
