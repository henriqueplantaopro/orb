-- ════════════════════════════════════════════════════════════════
-- 97 · NOTA REPETIDA — o mesmo número escrito de outro jeito (v374)
--
-- A NF 54918 da Vertek entrou duas vezes: a Dayana lançou "54918/1"
-- (o /1 é a parcela), o Romário lançou "54918". A trava tirava a
-- barra e comparava "549181" com "54918" — não batia. E o lançamento
-- da Dayana tinha a chave da NF-e (que traz o número 54918 dentro),
-- mas a trava só comparava chave com chave.
--
-- Agora o número da nota vale de três jeitos, e basta um coincidir:
--   · o número inteiro (sem pontos, traços, "NF", zeros à esquerda);
--   · com barra, o número ANTES dela ("54918/1" → 54918);
--   · o número que está DENTRO da chave da NF-e (posições 26 a 34).
-- Só compara documento com número (3+ caracteres; "SEM NOTA" fica fora). Continua sendo AVISO
-- (quem lança confirma), exceto chave igual, que bloqueia como antes.
--
-- Não mexe em nenhum lançamento. Pode rodar mais de uma vez.
-- ════════════════════════════════════════════════════════════════
begin;

-- igual à que já existe no banco real (SQL 91); recriada aqui para o
-- script rodar também onde o 91 não foi aplicado
create or replace function public.nota_doc_normalizado(v text)
returns text language sql immutable as $$
  select case when x ~ '^[0-9]+$' then coalesce(nullif(ltrim(x, '0'), ''), '0') else x end
  from (select regexp_replace(
                 regexp_replace(upper(coalesce(v, '')), '[[:space:].\-/]', '', 'g'),
                 '^(NFSE|NFE|NF|N)([0-9])', '\2') as x) s
$$;

create or replace function public.nota_num_da_chave(ch text)
returns text language sql immutable set search_path = public as $$
  select case when regexp_replace(coalesce(ch, ''), '\D', '', 'g') ~ '^[0-9]{44}$'
              then coalesce(nullif(ltrim(substr(regexp_replace(ch, '\D', '', 'g'), 26, 9), '0'), ''), '0')
         end
$$;

-- números candidatos de um documento (+ chaves), já normalizados
create or replace function public.nota_numeros(p_doc text, p_chaves text[])
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct n) filter (where n is not null and length(n) >= 3 and n ~ '[0-9]'), '{}')
  from (
    select case when coalesce(p_doc, '') like '%/%'
                then nota_doc_normalizado(split_part(p_doc, '/', 1))
                else nota_doc_normalizado(p_doc) end as n
    union all
    select nota_num_da_chave(c) from unnest(coalesce(p_chaves, '{}'::text[])) c
  ) x
$$;

create or replace function public.nota_ja_lancada(p_chave text, p_doc text, p_credor text)
returns table(titulo_id text, doc text, fornecedor text, lancado_por text, lancado_em timestamp with time zone, por_chave boolean)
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
  novo as (
    select nota_numeros(p_doc, array[p_chave]) as nums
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
    cross join novo
    where cardinality(novo.nums) > 0
      and ( t.credor = a.id
         or (a.cnpj is not null and regexp_replace(coalesce(c.documento, ''), '\D', '', 'g') = a.cnpj)
         or (a.nome is not null and upper(trim(c.nome)) = a.nome) )
      and nota_numeros(t.doc, (select array_agg(p.chave) from parcelas p where p.titulo_id = t.id and p.chave is not null))
          && novo.nums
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

-- conferência com o caso real da Vertek: as duas formas viram o mesmo número
do $$
begin
  if not (nota_numeros('54918/1', null) && nota_numeros('54918', null)) then
    raise exception '54918/1 e 54918 deveriam coincidir';
  end if;
  if not (nota_numeros(null, array['35261122898875000195550010000549181744021587']) && nota_numeros('54918', null)) then
    raise exception 'o número de dentro da chave deveria coincidir com 54918';
  end if;
  if nota_numeros('549181', null) && nota_numeros('54918/1', null) then
    raise exception '549181 não é a mesma nota que 54918/1';
  end if;
end $$;

commit;

select 'ok — a trava reconhece 54918/1 = 54918 e o número de dentro da chave da NF-e' as resultado;
