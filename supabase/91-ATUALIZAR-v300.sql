-- ============================================================
-- ORB ERP · v300 · nota fiscal repetida checada NO SERVIDOR
-- ============================================================
-- A checagem de nota já lançada rodava só com o que estava na tela de
-- quem lança. O perfil de lançamento de contas a pagar enxerga apenas
-- os próprios lançamentos — então a nota que outra pessoa já lançou
-- (matriz × filial) não aparecia para ele, e entrava em dobro.
--
-- Esta função olha TODOS os títulos, mas devolve só o mínimo para
-- avisar: número do documento, fornecedor, quem lançou e quando. Nada
-- de valor, parcela, rateio ou anexo do título de outra pessoa.
--
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo.
-- ============================================================

create or replace function public.nota_doc_normalizado(v text)
returns text language sql immutable as $$
  select case when x ~ '^[0-9]+$' then coalesce(nullif(ltrim(x, '0'), ''), '0') else x end
  from (select regexp_replace(
                 regexp_replace(upper(coalesce(v, '')), '[[:space:].\-/]', '', 'g'),
                 '^(NFSE|NFE|NF|N)([0-9])', '\2') as x) s
$$;

create or replace function public.nota_ja_lancada(p_chave text, p_doc text, p_credor text)
returns table (titulo_id text, doc text, fornecedor text, lancado_por text, lancado_em timestamptz, por_chave boolean)
language sql stable security definer set search_path = public as $$
  with alvo as (
    select c.id, nullif(regexp_replace(coalesce(c.documento, ''), '\D', '', 'g'), '') as cnpj,
           nullif(upper(trim(c.nome)), '') as nome
    from credores c where c.id = p_credor
  ),
  vivos as (
    select t.* from titulos t
    where exists (select 1 from parcelas p where p.titulo_id = t.id and coalesce(p.status, '') <> 'cancelado')
  ),
  por_chave as (
    select distinct on (t.id) t.id, t.doc, t.credor, t.criado_por, t.criado_em, true as pc
    from parcelas p join vivos t on t.id = p.titulo_id
    where coalesce(p_chave, '') <> '' and p.chave = p_chave and coalesce(p.status, '') <> 'cancelado'
  ),
  por_doc as (
    select t.id, t.doc, t.credor, t.criado_por, t.criado_em, false as pc
    from vivos t
    left join credores c on c.id = t.credor
    cross join (select * from alvo union all select p_credor, null, null where not exists (select 1 from alvo)) a
    where coalesce(p_doc, '') ~ '[0-9]'
      and nota_doc_normalizado(t.doc) = nota_doc_normalizado(p_doc)
      and nota_doc_normalizado(p_doc) <> ''
      and ( t.credor = a.id
         or (a.cnpj is not null and regexp_replace(coalesce(c.documento, ''), '\D', '', 'g') = a.cnpj)
         or (a.nome is not null and upper(trim(c.nome)) = a.nome) )
  )
  select x.id, x.doc, (select nome from credores where id = x.credor), x.criado_por, x.criado_em, bool_or(x.pc)
  from (select * from por_chave union all select * from por_doc) x
  where auth.uid() is not null
  group by x.id, x.doc, x.credor, x.criado_por, x.criado_em
  order by bool_or(x.pc) desc, x.criado_em
  limit 5
$$;

revoke all on function public.nota_ja_lancada(text, text, text) from public, anon;
grant execute on function public.nota_ja_lancada(text, text, text) to authenticated;

select 'v300 ok — checagem de nota repetida no servidor' as resultado;
