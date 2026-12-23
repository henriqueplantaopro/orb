-- ════════════════════════════════════════════════════════════════
-- 98 · Perfil que só lança o que é dele ("Lançamento de contas a
--      pagar") passa a EDITAR fornecedor — cliente e projeto seguem
--      só leitura.
--
-- Até aqui esse perfil podia CRIAR fornecedor (política
-- proprios_criar_fornecedor, sempre com dados_aprovados = false), mas
-- não corrigir o nome digitado errado depois.
--
-- A trava que importa é a do PAGAMENTO: quem lança o título não pode
-- trocar a chave PIX / banco de um fornecedor JÁ APROVADO — seria
-- desviar o pagamento sem segunda mão. Esses campos ela só altera
-- enquanto o fornecedor não foi aprovado (o que ela mesma cadastrou).
-- Também não aprova nem desaprova, e não muda o tipo do cadastro.
--
-- Não afeta nenhum outro perfil: a trava só age para quem tem a ação
-- so_proprios_financeiro e não tem Cadastros em M nem admin.
-- ════════════════════════════════════════════════════════════════
begin;

drop policy if exists proprios_editar_fornecedor on public.credores;
create policy proprios_editar_fornecedor on public.credores
  for update to authenticated
  using (
    (select tem_acao('so_proprios_financeiro'))
    and (select tem_nivel_matriz('financeiro', 'M'))
    and coalesce(tipo, 'fornecedor') = any (array['fornecedor', 'orgao', 'outro'])
  )
  with check (
    (select tem_acao('so_proprios_financeiro'))
    and (select tem_nivel_matriz('financeiro', 'M'))
    and coalesce(tipo, 'fornecedor') = any (array['fornecedor', 'orgao', 'outro'])
  );

create or replace function public.credores_trava_pagamento_proprios()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not tem_acao('so_proprios_financeiro') or tem_acao('admin') or tem_nivel('cadastros', 'M') then
    return new;
  end if;
  if new.tipo is distinct from old.tipo then
    raise exception 'Seu perfil não muda o tipo do cadastro.';
  end if;
  if new.dados_aprovados is distinct from old.dados_aprovados then
    raise exception 'Seu perfil não aprova nem desaprova dados bancários.';
  end if;
  if coalesce(old.dados_aprovados, false) and (
       new.pix is distinct from old.pix or new.tipo_chave is distinct from old.tipo_chave
    or new.forma_pagamento is distinct from old.forma_pagamento
    or new.banco is distinct from old.banco or new.agencia is distinct from old.agencia
    or new.conta is distinct from old.conta or new.conta_bancaria is distinct from old.conta_bancaria) then
    raise exception 'Dados de pagamento de fornecedor aprovado só mudam com quem tem Cadastros em M.';
  end if;
  return new;
end $$;

drop trigger if exists credores_trava_pagamento_proprios on public.credores;
create trigger credores_trava_pagamento_proprios
  before update on public.credores
  for each row execute function public.credores_trava_pagamento_proprios();

-- conferência
do $$
begin
  if not exists (select 1 from pg_policy where polname = 'proprios_editar_fornecedor') then
    raise exception 'política não criada';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'credores_trava_pagamento_proprios') then
    raise exception 'gatilho não criado';
  end if;
end $$;

commit;

select 'OK — 98 aplicado: lançamento de contas a pagar edita fornecedor; pagamento de aprovado travado' as resultado;
