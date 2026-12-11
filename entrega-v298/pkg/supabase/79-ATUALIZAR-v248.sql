-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v248 — emissão de NFS-e pelo Emissor Nacional (gov.br)
--
-- Rode UMA VEZ, no SQL Editor do Supabase do sistema real. Pode rodar
-- de novo sem estragar nada.
--
-- O QUE CRIA
--
-- 1. nfse_certificados — o certificado A1 de cada empresa, CIFRADO.
--    Ninguém lê esta tabela pelo navegador: não há política de acesso
--    para usuário nenhum. Só a função `nfse-nacional`, que roda no
--    servidor do Supabase, lê e grava — e é ela que assina a nota.
--
-- 2. nfse_numeracao + proximo_dps() — o número da DPS. A Sefin recusa
--    número repetido na mesma série; a reserva é atômica, então duas
--    pessoas emitindo ao mesmo tempo nunca pegam o mesmo número.
--
-- 3. nfse_emissoes — trilha de cada envio (DPS, resposta, chave da
--    nota). Leitura liberada para quem está logado; gravação só pela
--    função.
-- ══════════════════════════════════════════════════════════════════

create table if not exists nfse_certificados (
  empresa          text primary key references empresas (id),
  cnpj_certificado text not null,
  titular          text,
  valido_ate       timestamptz,
  pfx_cifrado      text not null,
  senha_cifrada    text not null,
  enviado_em       timestamptz not null default now(),
  enviado_por      text
);
alter table nfse_certificados enable row level security;
revoke all on nfse_certificados from anon, authenticated;

create table if not exists nfse_numeracao (
  empresa  text not null references empresas (id),
  serie    text not null,
  ultimo   bigint not null default 0,
  primary key (empresa, serie)
);
alter table nfse_numeracao enable row level security;
revoke all on nfse_numeracao from anon, authenticated;

create or replace function proximo_dps(p_empresa text, p_serie text, p_minimo bigint default 1)
returns bigint language plpgsql as $$
declare n bigint;
begin
  insert into nfse_numeracao (empresa, serie, ultimo)
       values (p_empresa, p_serie, greatest(coalesce(p_minimo, 1), 1))
  on conflict (empresa, serie) do update
       set ultimo = greatest(nfse_numeracao.ultimo + 1, coalesce(p_minimo, 1))
  returning ultimo into n;
  return n;
end $$;
revoke all on function proximo_dps(text, text, bigint) from public, anon, authenticated;

create table if not exists nfse_emissoes (
  id             bigint generated always as identity primary key,
  empresa        text not null references empresas (id),
  ambiente       text not null,
  id_dps         text not null,
  situacao       text not null,          -- enviada | autorizada | rejeitada | erro
  chave          text,
  numero_nfse    text,
  referencia     text,                   -- centro|competência ou grupo do ERP
  dps_xml        text,
  nfse_xml       text,
  resposta       jsonb,
  criado_em      timestamptz not null default now(),
  criado_por     text
);
create unique index if not exists nfse_emissoes_dps_autorizada
  on nfse_emissoes (id_dps) where situacao = 'autorizada';
create index if not exists nfse_emissoes_empresa on nfse_emissoes (empresa, criado_em desc);
alter table nfse_emissoes enable row level security;
revoke insert, update, delete on nfse_emissoes from anon, authenticated;
grant select on nfse_emissoes to authenticated;
drop policy if exists nfse_emissoes_ler on nfse_emissoes;
create policy nfse_emissoes_ler on nfse_emissoes for select to authenticated using (true);

-- A função do servidor entra como service_role: garante o acesso dela
-- mesmo que as permissões padrão do projeto tenham sido mexidas.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on nfse_certificados, nfse_numeracao, nfse_emissoes to service_role;
    grant execute on function proximo_dps(text, text, bigint) to service_role;
  end if;
end $$;


-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select
  case when to_regclass('public.nfse_certificados') is not null
        and to_regclass('public.nfse_numeracao') is not null
        and to_regclass('public.nfse_emissoes') is not null
        and exists (select 1 from pg_proc where proname = 'proximo_dps')
       then 'ok — emissão pelo Emissor Nacional pronta no banco'
       else 'FALTOU ALGO — me mande esta tela' end as resultado;
