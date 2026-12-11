-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v272 — perfil de lançamento com acesso recortado
--
-- Rode UMA VEZ, no SQL Editor do Supabase do sistema real. Pode rodar
-- de novo sem estragar nada.
--
-- O QUE MUDA
--   1. Três recortes de perfil, que o BANCO confere (não só a tela):
--      · ação "so_proprios_financeiro": no financeiro, o perfil só
--        lança conta a pagar e só enxerga os títulos que ELE lançou;
--      · ação "so_proprios_contratos": em contratos, só os que ele
--        cadastrou;
--      · projetos do perfil (Administração › Perfis): no faturamento,
--        só os projetos marcados.
--      Com o recorte, o nível do módulo na matriz deixa de abrir a
--      tabela inteira — só as políticas "do próprio" respondem.
--   2. Fornecedor novo cadastrado no lançamento (dados a aprovar).
--   3. Balde "ativos" para os documentos da baixa de equipamento.
--   4. Chamado pela etiqueta exige nome e telefone de quem abre.
--   5. O perfil "Lançamento de contas a pagar", pronto para usar.
--
-- Nada muda para os perfis que não têm essas marcas.
-- ══════════════════════════════════════════════════════════════════

-- ── colunas novas ─────────────────────────────────────────────────
alter table perfis    add column if not exists projetos jsonb not null default '[]'::jsonb;
alter table contratos add column if not exists criado_por_id text;

-- ── funções ───────────────────────────────────────────────────────
-- O nível da matriz, sem recorte (o que tem_nivel era até a v271).
create or replace function tem_nivel_matriz(modulo text, nivel char)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select position(nivel in niveis) > 0
       from matriz_acesso
      where perfil = app_perfil() and matriz_acesso.modulo = tem_nivel_matriz.modulo),
    false)
$$;

-- Projetos do perfil de quem está logado ([] = todos).
create or replace function projetos_do_perfil()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select p.projetos from perfis p join usuarios u on u.perfil = p.id
                    where u.auth_id = auth.uid()), '[]'::jsonb)
$$;

-- O módulo está recortado para este perfil? (o administrador nunca)
create or replace function modulo_restrito(modulo text)
returns boolean language sql stable security definer set search_path = public as $$
  select not tem_acao('admin') and (
    (modulo = 'financeiro'  and tem_acao('so_proprios_financeiro')) or
    (modulo = 'contratos'   and tem_acao('so_proprios_contratos')) or
    (modulo = 'faturamento' and jsonb_array_length(projetos_do_perfil()) > 0))
$$;

create or replace function projeto_permitido(centro text)
returns boolean language sql stable security definer set search_path = public as $$
  select jsonb_array_length(projetos_do_perfil()) = 0 or projetos_do_perfil() ? centro
$$;

-- tem_nivel passa a respeitar o recorte: recortado, o módulo só abre
-- pelas políticas "do próprio" abaixo.
create or replace function tem_nivel(modulo text, nivel char)
returns boolean language sql stable security definer set search_path = public as $$
  select tem_nivel_matriz(modulo, nivel) and not modulo_restrito(modulo)
$$;

-- Título lançado por quem está logado.
create or replace function titulo_do_usuario(tid text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from titulos t where t.id = tid and t.criado_por_id = app_usuario())
$$;
create or replace function parcela_do_usuario(pid text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from parcelas p join titulos t on t.id = p.titulo_id
                  where p.id = pid and t.criado_por_id = app_usuario())
$$;

grant execute on function tem_nivel_matriz(text, char), projetos_do_perfil(), modulo_restrito(text),
  projeto_permitido(text), titulo_do_usuario(text), parcela_do_usuario(text) to authenticated;

-- ── financeiro "só os próprios" ──────────────────────────────────
-- condição comum: tem a marca e o financeiro em M na matriz
drop policy if exists proprios_ver_titulos on titulos;
create policy proprios_ver_titulos on titulos for select
  using (tem_acao('so_proprios_financeiro') and criado_por_id = app_usuario());
drop policy if exists proprios_criar_titulos on titulos;
create policy proprios_criar_titulos on titulos for insert
  with check (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M') and criado_por_id = app_usuario());
drop policy if exists proprios_editar_titulos on titulos;
create policy proprios_editar_titulos on titulos for update
  using (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M') and criado_por_id = app_usuario())
  with check (criado_por_id = app_usuario());

drop policy if exists proprios_ver_parcelas on parcelas;
create policy proprios_ver_parcelas on parcelas for select
  using (tem_acao('so_proprios_financeiro') and titulo_do_usuario(titulo_id));
drop policy if exists proprios_criar_parcelas on parcelas;
create policy proprios_criar_parcelas on parcelas for insert
  with check (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M') and titulo_do_usuario(titulo_id));
drop policy if exists proprios_editar_parcelas on parcelas;
create policy proprios_editar_parcelas on parcelas for update
  using (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M') and titulo_do_usuario(titulo_id))
  with check (titulo_do_usuario(titulo_id));

-- pagamento: só ver (para o histórico dizer "pago"); quem paga é o financeiro
drop policy if exists proprios_ver_pagamentos on pagamentos;
create policy proprios_ver_pagamentos on pagamentos for select
  using (tem_acao('so_proprios_financeiro') and parcela_do_usuario(parcela_id));

-- retenção informada no lançamento
drop policy if exists proprios_ver_retencoes on retencoes_registradas;
create policy proprios_ver_retencoes on retencoes_registradas for select
  using (tem_acao('so_proprios_financeiro') and titulo_do_usuario(titulo_id));
drop policy if exists proprios_criar_retencoes on retencoes_registradas;
create policy proprios_criar_retencoes on retencoes_registradas for insert
  with check (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M') and titulo_do_usuario(titulo_id));
drop policy if exists proprios_editar_retencoes on retencoes_registradas;
create policy proprios_editar_retencoes on retencoes_registradas for update
  using (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M') and titulo_do_usuario(titulo_id));

-- fornecedor: vê fornecedores, órgãos e "outros" (não médico, sócio
-- nem funcionário, que têm dado pessoal) e cadastra novo, com os
-- dados de pagamento a aprovar.
drop policy if exists proprios_ver_fornecedores on credores;
create policy proprios_ver_fornecedores on credores for select
  using (tem_acao('so_proprios_financeiro') and coalesce(tipo, 'fornecedor') in ('fornecedor', 'orgao', 'outro'));
drop policy if exists proprios_criar_fornecedor on credores;
create policy proprios_criar_fornecedor on credores for insert
  with check (tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M')
              and coalesce(tipo, 'fornecedor') in ('fornecedor', 'orgao', 'outro')
              and coalesce(dados_aprovados, false) = false);

-- arquivos das notas a pagar: sobe, e lê o que ele mesmo subiu
drop policy if exists npg_proprios_subir on storage.objects;
create policy npg_proprios_subir on storage.objects for insert
  with check (bucket_id = 'notas-pagar' and tem_acao('so_proprios_financeiro') and tem_nivel_matriz('financeiro', 'M'));
drop policy if exists npg_proprios_ler on storage.objects;
create policy npg_proprios_ler on storage.objects for select
  using (bucket_id = 'notas-pagar' and tem_acao('so_proprios_financeiro') and owner_id = auth.uid()::text);

-- ── contratos "só os próprios" ───────────────────────────────────
drop policy if exists proprios_ver_contratos on contratos;
create policy proprios_ver_contratos on contratos for select
  using (tem_acao('so_proprios_contratos') and criado_por_id = app_usuario());
drop policy if exists proprios_criar_contratos on contratos;
create policy proprios_criar_contratos on contratos for insert
  with check (tem_acao('so_proprios_contratos') and tem_nivel_matriz('contratos', 'M') and criado_por_id = app_usuario());
drop policy if exists proprios_editar_contratos on contratos;
create policy proprios_editar_contratos on contratos for update
  using (tem_acao('so_proprios_contratos') and tem_nivel_matriz('contratos', 'M') and criado_por_id = app_usuario())
  with check (criado_por_id = app_usuario());

drop policy if exists ct_proprios_subir on storage.objects;
create policy ct_proprios_subir on storage.objects for insert
  with check (bucket_id = 'contratos' and tem_acao('so_proprios_contratos') and tem_nivel_matriz('contratos', 'M'));
drop policy if exists ct_proprios_ler on storage.objects;
create policy ct_proprios_ler on storage.objects for select
  using (bucket_id = 'contratos' and tem_acao('so_proprios_contratos') and owner_id = auth.uid()::text);

-- o cliente e o fornecedor do contrato precisam aparecer na tela
drop policy if exists recorte_ver_clientes on clientes;
create policy recorte_ver_clientes on clientes for select
  using (tem_acao('so_proprios_contratos') or tem_acao('so_proprios_financeiro')
         or jsonb_array_length(projetos_do_perfil()) > 0);

-- ── faturamento só dos projetos do perfil ────────────────────────
drop policy if exists recorte_ver_receber on receber;
create policy recorte_ver_receber on receber for select
  using (modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'V') and projeto_permitido(centro));
drop policy if exists recorte_criar_receber on receber;
create policy recorte_criar_receber on receber for insert
  with check (modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'M') and projeto_permitido(centro));
drop policy if exists recorte_editar_receber on receber;
create policy recorte_editar_receber on receber for update
  using (modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'M') and projeto_permitido(centro))
  with check (projeto_permitido(centro));

drop policy if exists recorte_ver_previsoes on previsoes;
create policy recorte_ver_previsoes on previsoes for select
  using (modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'V') and projeto_permitido(centro));
drop policy if exists recorte_criar_previsoes on previsoes;
create policy recorte_criar_previsoes on previsoes for insert
  with check (modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'M') and projeto_permitido(centro));
drop policy if exists recorte_editar_previsoes on previsoes;
create policy recorte_editar_previsoes on previsoes for update
  using (modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'M') and projeto_permitido(centro))
  with check (projeto_permitido(centro));

-- o PDF da nota dos projetos dele (o caminho só se conhece pela nota)
drop policy if exists fat_recorte_ler on storage.objects;
create policy fat_recorte_ler on storage.objects for select
  using (bucket_id = 'faturamento' and modulo_restrito('faturamento') and tem_nivel_matriz('faturamento', 'V'));

-- ── documentos da baixa de ativo ─────────────────────────────────
insert into storage.buckets (id, name, public)
values ('ativos', 'ativos', false)
on conflict (id) do nothing;

drop policy if exists atv_arq_ler on storage.objects;
create policy atv_arq_ler on storage.objects for select
  using (bucket_id = 'ativos' and tem_nivel('ativos', 'V'));
drop policy if exists atv_arq_subir on storage.objects;
create policy atv_arq_subir on storage.objects for insert
  with check (bucket_id = 'ativos' and tem_nivel('ativos', 'M'));
drop policy if exists atv_arq_apagar on storage.objects;
create policy atv_arq_apagar on storage.objects for delete
  using (bucket_id = 'ativos' and tem_nivel('ativos', 'M'));

-- ── chamado pela etiqueta: nome e telefone obrigatórios ──────────
drop policy if exists chamado_criar on chamados;
create policy chamado_criar on chamados
  for insert to anon, authenticated
  with check (
    length(btrim(descricao)) between 5 and 2000
    and length(btrim(coalesce(contato_nome, ''))) between 3 and 120
    and length(regexp_replace(coalesce(contato_fone, ''), '\D', '', 'g')) between 10 and 13
    and length(coalesce(contato_fone, '')) <= 40
    and length(coalesce(local_informado, '')) <= 200
    and situacao = 'aberto'
    and atendido_por is null
    and resposta is null
  );

-- ── o perfil pronto ──────────────────────────────────────────────
insert into perfis (id, nome, sistema, acoes)
values ('lancamento_pagar', 'Lançamento de contas a pagar', false,
        '["lancar", "so_proprios_financeiro", "so_proprios_contratos"]'::jsonb)
on conflict (id) do update set acoes = (
  select jsonb_agg(distinct x) from jsonb_array_elements(perfis.acoes || excluded.acoes) x);

insert into matriz_acesso (perfil, modulo, niveis) values
  ('lancamento_pagar', 'financeiro',  'VM'),
  ('lancamento_pagar', 'contratos',   'VM'),
  ('lancamento_pagar', 'faturamento', 'V'),
  ('lancamento_pagar', 'ativos',      'VM')
on conflict (perfil, modulo) do nothing;

-- ── NUMERAÇÃO DE IDS: o bloco da sessão podia estourar ────────────
-- O sistema reservava 200 números por sessão e seguia contando além
-- deles. Quem criava muitos registros numa sessão (a importação do
-- histórico cria milhares) usava números que o banco depois entregava
-- a outra pessoa — e o cadastro dela era recusado por id repetido.
-- 1) reservar_ids passa a aceitar blocos grandes (importação);
create or replace function reservar_ids(qtd int)
returns bigint language plpgsql security definer set search_path = public as $$
declare inicio bigint;
begin
  if app_usuario() is null then
    raise exception 'sem usuário autenticado';
  end if;
  if qtd is null or qtd < 1 or qtd > 100000 then
    raise exception 'quantidade fora do intervalo (1 a 100000)';
  end if;
  update sequencia set valor = valor + qtd where id = 1
    returning valor - qtd + 1 into inicio;
  return inicio;
end $$;
revoke all on function reservar_ids(int) from public, anon;
grant execute on function reservar_ids(int) to authenticated;

-- 2) avancar_sequencia: só ANDA para frente (nunca devolve número);
create or replace function avancar_sequencia(ate bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  if app_usuario() is null then
    raise exception 'sem usuário autenticado';
  end if;
  update sequencia set valor = greatest(valor, ate) where id = 1 returning valor into v;
  return v;
end $$;
revoke all on function avancar_sequencia(bigint) from public, anon;
grant execute on function avancar_sequencia(bigint) to authenticated;

-- 3) reparo único: põe a sequência acima de TODO id já gravado.
do $$
declare r record; m bigint := 0; x bigint;
begin
  for r in select c.table_name from information_schema.columns c
             join information_schema.tables t
               on t.table_schema = c.table_schema and t.table_name = c.table_name
            where c.table_schema = 'public' and c.column_name = 'id'
              and c.data_type = 'text' and t.table_type = 'BASE TABLE'
  loop
    execute format($q$select coalesce(max(substring(id from '([0-9]{1,15})$')::bigint), 0)
                      from %I where id ~ '^[A-Za-z_]*[0-9]{1,15}$'$q$, r.table_name) into x;
    m := greatest(m, x);
  end loop;
  update sequencia set valor = greatest(valor, m + 1000) where id = 1;
end $$;

-- a API passa a enxergar as colunas novas na hora
notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select
  case when (select count(*) from pg_policies where policyname in
              ('proprios_ver_titulos', 'proprios_criar_fornecedor', 'proprios_ver_contratos',
               'recorte_ver_receber', 'atv_arq_subir', 'chamado_criar')) = 6
        and exists (select 1 from perfis where id = 'lancamento_pagar')
        and exists (select 1 from pg_proc where proname = 'avancar_sequencia')
       then 'ok — perfil "Lançamento de contas a pagar" criado; escolha os projetos dele em Administração › Perfis'
       else 'FALTOU ALGO — me mande esta tela' end as resultado;
