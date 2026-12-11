-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v282 — perfil de lançamento passa a LANÇAR produtividade
--
-- Rode UMA VEZ, no SQL Editor do Supabase, DEPOIS do 87. Pode rodar de
-- novo sem estragar nada.
--
-- O QUE MUDA
--   1. O perfil "Lançamento de contas a pagar" ganha o módulo
--      Produtividade (ver e movimentar) — lança o fechamento do mês,
--      bloqueia médico, pede pagamento antecipado. NÃO confirma o
--      fechamento: isso é a Aprovação do módulo, da diretoria de
--      produtividade.
--   2. Os projetos escolhidos para o perfil em Administração › Perfis
--      passam a valer também na produtividade: ele só vê e só lança
--      nos projetos dele.
--   3. TRAVA NO BANCO: quem tem a produtividade recortada por projeto
--      não consegue gravar a confirmação do fechamento (nem do médico),
--      nem por fora da tela.
-- ══════════════════════════════════════════════════════════════════

-- 1. matriz do perfil (se alguém já deu M pela tela, fica como está)
insert into matriz_acesso (perfil, modulo, niveis) values ('lancamento_pagar', 'produtividade', 'VM')
on conflict (perfil, modulo) do update set niveis = 'VM'
 where matriz_acesso.niveis not like '%M%';

-- 2. o recorte por projeto vale para a produtividade
create or replace function modulo_restrito(modulo text)
returns boolean language sql stable security definer set search_path = public as $$
  select not tem_acao('admin') and (
    (modulo = 'financeiro'    and tem_acao('so_proprios_financeiro')) or
    (modulo = 'contratos'     and tem_acao('so_proprios_contratos')) or
    (modulo in ('faturamento', 'produtividade') and jsonb_array_length(projetos_do_perfil()) > 0))
$$;

-- título de produtividade com alguma parcela num projeto permitido
-- (função "definer": lê as parcelas sem passar pelas regras delas,
-- senão título → parcela → título entraria em laço)
create or replace function titulo_prod_permitido(tid text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from parcelas p
                  where p.titulo_id = tid and p.origem = 'produtividade' and projeto_permitido(p.centro))
$$;
create or replace function parcela_prod_permitida(pid text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from parcelas p
                  where p.id = pid and p.origem = 'produtividade' and projeto_permitido(p.centro))
$$;
grant execute on function titulo_prod_permitido(text), parcela_prod_permitida(text) to authenticated;

-- ── fechamentos (lotes) ──────────────────────────────────────────
drop policy if exists recorte_ver_lotes_prod on lotes_produtividade;
create policy recorte_ver_lotes_prod on lotes_produtividade for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and projeto_permitido(centro));
drop policy if exists recorte_criar_lotes_prod on lotes_produtividade;
create policy recorte_criar_lotes_prod on lotes_produtividade for insert
  with check ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
              and projeto_permitido(centro));
drop policy if exists recorte_editar_lotes_prod on lotes_produtividade;
create policy recorte_editar_lotes_prod on lotes_produtividade for update
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
         and projeto_permitido(centro))
  with check (projeto_permitido(centro));

-- ── títulos do repasse ───────────────────────────────────────────
drop policy if exists recorte_ver_titulos_prod on titulos;
create policy recorte_ver_titulos_prod on titulos for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and origem = 'produtividade'
         and (criado_por_id = (select app_usuario()) or titulo_prod_permitido(id)));
drop policy if exists recorte_criar_titulos_prod on titulos;
create policy recorte_criar_titulos_prod on titulos for insert
  with check ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
              and origem = 'produtividade' and tipo_titulo = 'medicao'
              and criado_por_id = (select app_usuario()));
drop policy if exists recorte_editar_titulos_prod on titulos;
create policy recorte_editar_titulos_prod on titulos for update
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
         and origem = 'produtividade' and tipo_titulo = 'medicao'
         and (criado_por_id = (select app_usuario()) or titulo_prod_permitido(id)))
  with check (origem = 'produtividade' and tipo_titulo = 'medicao');

-- ── parcelas do repasse ──────────────────────────────────────────
drop policy if exists recorte_ver_parcelas_prod on parcelas;
create policy recorte_ver_parcelas_prod on parcelas for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and origem = 'produtividade' and projeto_permitido(centro));
drop policy if exists recorte_criar_parcelas_prod on parcelas;
create policy recorte_criar_parcelas_prod on parcelas for insert
  with check ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
              and origem = 'produtividade' and projeto_permitido(centro));
drop policy if exists recorte_editar_parcelas_prod on parcelas;
create policy recorte_editar_parcelas_prod on parcelas for update
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
         and origem = 'produtividade' and projeto_permitido(centro))
  with check (origem = 'produtividade' and projeto_permitido(centro));

-- pagamentos dessas parcelas: só ver ("pago" / "a pagar" no fechamento)
drop policy if exists recorte_ver_pagamentos_prod on pagamentos;
create policy recorte_ver_pagamentos_prod on pagamentos for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and parcela_prod_permitida(parcela_id));

-- ── cadastro do médico (o arquivo do fechamento traz e atualiza) ──
drop policy if exists recorte_ver_medicos on credores;
create policy recorte_ver_medicos on credores for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and tipo = 'medico');
drop policy if exists recorte_criar_medicos on credores;
create policy recorte_criar_medicos on credores for insert
  with check ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
              and tipo = 'medico');
drop policy if exists recorte_editar_medicos on credores;
create policy recorte_editar_medicos on credores for update
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
         and tipo = 'medico')
  with check (tipo = 'medico');

-- ── 3. confirmação: nunca por quem tem a produtividade recortada ──
create or replace function lote_guarda_confirmacao()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not modulo_restrito('produtividade') then return new; end if;
  if tg_op = 'INSERT' then
    -- upsert de um fechamento que já existe: quem decide é o UPDATE
    if exists (select 1 from lotes_produtividade where id = new.id) then return new; end if;
    if coalesce(new.confirmado, false) or new.confirmado_em is not null
       or coalesce(new.extra->>'confirmado_por_id', '') <> '' then
      raise exception 'Seu perfil lança a produtividade, mas não confirma o fechamento — isso é da diretoria de produtividade.';
    end if;
  elsif new.confirmado is distinct from old.confirmado
     or new.confirmado_em is distinct from old.confirmado_em
     or new.confirmado_por is distinct from old.confirmado_por
     or (new.extra->>'confirmado_por_id') is distinct from (old.extra->>'confirmado_por_id') then
    raise exception 'Seu perfil lança a produtividade, mas não confirma o fechamento — isso é da diretoria de produtividade.';
  end if;
  return new;
end $$;
drop trigger if exists lote_guarda_confirmacao on lotes_produtividade;
create trigger lote_guarda_confirmacao before insert or update on lotes_produtividade
  for each row execute function lote_guarda_confirmacao();

create or replace function parcela_guarda_confirmacao()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.origem, '') <> 'produtividade' or not modulo_restrito('produtividade') then return new; end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from parcelas where id = new.id) then return new; end if;
    if coalesce(new.extra->>'confirmado_em', '') <> '' then
      raise exception 'Seu perfil lança a produtividade, mas não confirma o médico — isso é da diretoria de produtividade.';
    end if;
  elsif (new.extra->>'confirmado_em') is distinct from (old.extra->>'confirmado_em') then
    raise exception 'Seu perfil lança a produtividade, mas não confirma o médico — isso é da diretoria de produtividade.';
  end if;
  return new;
end $$;
drop trigger if exists parcela_guarda_confirmacao on parcelas;
create trigger parcela_guarda_confirmacao before insert or update on parcelas
  for each row execute function parcela_guarda_confirmacao();

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select
  case when (select count(*) from pg_policies where policyname in
              ('recorte_ver_lotes_prod', 'recorte_ver_titulos_prod', 'recorte_ver_parcelas_prod',
               'recorte_ver_pagamentos_prod', 'recorte_ver_medicos')) = 5
        and exists (select 1 from pg_trigger where tgname = 'lote_guarda_confirmacao')
        and exists (select 1 from matriz_acesso where perfil = 'lancamento_pagar'
                     and modulo = 'produtividade' and niveis like '%M%')
       then 'ok — o perfil "Lançamento de contas a pagar" lança produtividade nos projetos dele, sem confirmar'
       else 'FALTOU ALGO — me mande esta tela' end as resultado;
