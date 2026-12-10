-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v273 — leitura do financeiro estourando o tempo
--
-- Rode UMA VEZ, no SQL Editor do Supabase. Pode rodar de novo sem
-- estragar nada.
--
-- O PROBLEMA
--   Depois do 83 (v272), abrir o sistema dava "titulos, parcelas,
--   linhas: canceling statement due to statement timeout".
--
--   As regras de acesso (RLS) chamam funções como tem_nivel(...) e
--   tem_acao(...). Escritas soltas na política, o Postgres roda a
--   função UMA VEZ POR LINHA da tabela. Com milhares de títulos isso
--   já custava; a v272 deixou tem_nivel mais cara (ela passou a
--   conferir o recorte do perfil) e somou políticas novas — a leitura
--   ficou ~6x mais lenta e passou do limite de tempo.
--
-- A CORREÇÃO
--   Toda chamada dessas funções com argumentos fixos passa a ser
--   escrita como (select função(...)). O Postgres então calcula a
--   resposta UMA VEZ POR CONSULTA e reaproveita em todas as linhas.
--   As regras continuam exatamente as mesmas — só muda quantas vezes
--   a pergunta é feita. (É a recomendação oficial do Supabase.)
-- ══════════════════════════════════════════════════════════════════

do $$
declare
  p record;
  -- função de acesso chamada só com constantes: tem_nivel('x'::text, 'V'::bpchar), app_usuario()
  padrao constant text :=
    '\m(tem_nivel_matriz|tem_nivel|tem_acao|modulo_restrito|app_usuario|app_perfil|projetos_do_perfil)\(((''[^'']*''::[a-z ]+(, )?)*)\)';
  ja_feito constant text :=
    '\( SELECT (tem_nivel_matriz|tem_nivel|tem_acao|modulo_restrito|app_usuario|app_perfil|projetos_do_perfil)\(';
  novo_using text; novo_check text; n int := 0;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
      from pg_policies
     where schemaname = 'public'
  loop
    novo_using := p.qual; novo_check := p.with_check;
    if novo_using is not null and novo_using !~ ja_feito then
      novo_using := regexp_replace(novo_using, padrao, '( SELECT \1(\2))', 'g');
    end if;
    if novo_check is not null and novo_check !~ ja_feito then
      novo_check := regexp_replace(novo_check, padrao, '( SELECT \1(\2))', 'g');
    end if;
    if novo_using is distinct from p.qual then
      execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, novo_using);
    end if;
    if novo_check is distinct from p.with_check then
      execute format('alter policy %I on %I.%I with check (%s)', p.policyname, p.schemaname, p.tablename, novo_check);
    end if;
    if novo_using is distinct from p.qual or novo_check is distinct from p.with_check then n := n + 1; end if;
  end loop;
  raise notice 'políticas ajustadas: %', n;
end $$;

-- tem_nivel e modulo_restrito numa consulta só (cada chamada que
-- sobrar fica mais barata também)
create or replace function modulo_restrito(modulo text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select not (p.acoes ? 'admin') and (
             (modulo = 'financeiro'  and p.acoes ? 'so_proprios_financeiro') or
             (modulo = 'contratos'   and p.acoes ? 'so_proprios_contratos') or
             (modulo = 'faturamento' and jsonb_array_length(coalesce(p.projetos, '[]'::jsonb)) > 0))
      from perfis p join usuarios u on u.perfil = p.id
     where u.auth_id = auth.uid()), false)
$$;

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case
  when (select sum(regexp_count(t, '\m(tem_nivel|tem_acao)\(''')) - sum(regexp_count(t, 'SELECT (tem_nivel|tem_acao)\('''))
          from (select coalesce(qual, '') || ' ' || coalesce(with_check, '') as t
                  from pg_policies where schemaname = 'public') x) = 0
  then 'ok — regras de acesso calculadas uma vez por consulta; abra o sistema de novo'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
