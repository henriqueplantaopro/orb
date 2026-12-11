-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v271 — a folha grava cada lançamento
--
-- Rode UMA VEZ, no SQL Editor do Supabase do sistema real. Pode rodar
-- de novo sem estragar nada.
--
-- O que se digitava na folha (HE, noturno, faltas, VT, VR, descontos)
-- vivia só na tela até o fechamento: F5, troca de computador ou fim
-- do dia, e sumia. A partir da v271 cada lançamento grava aqui — uma
-- linha por competência e funcionário — e a folha reabre com tudo.
-- Ao fechar a folha, as linhas daquela competência são apagadas.
--
-- Mesma alçada da folha: DP em M e a ação "ver dados pessoais".
-- ══════════════════════════════════════════════════════════════════

create table if not exists folha_rascunhos (
  id             text primary key,
  competencia    text not null,
  funcionario    text not null,
  ajustes        jsonb not null default '{}'::jsonb,
  atualizado_por text,
  atualizado_em  timestamptz default now(),
  extra          jsonb not null default '{}'::jsonb
);
create index if not exists folha_rascunhos_comp on folha_rascunhos (competencia);

alter table folha_rascunhos enable row level security;
grant select, insert, update, delete on folha_rascunhos to authenticated;

drop policy if exists ver_folha_rascunhos on folha_rascunhos;
create policy ver_folha_rascunhos on folha_rascunhos
  for select using (tem_nivel('dp', 'V') and tem_acao('ver_dados_pessoais'));

drop policy if exists mexer_folha_rascunhos on folha_rascunhos;
create policy mexer_folha_rascunhos on folha_rascunhos
  for all using (tem_nivel('dp', 'M') and tem_acao('ver_dados_pessoais'))
  with check (tem_nivel('dp', 'M') and tem_acao('ver_dados_pessoais'));

-- tempo real: a outra pessoa com a folha aberta vê o lançamento chegar
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and tablename = 'folha_rascunhos') then
    alter publication supabase_realtime add table folha_rascunhos;
  end if;
end $$;

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select
  case when exists (select 1 from pg_policies
                     where tablename = 'folha_rascunhos' and policyname = 'mexer_folha_rascunhos')
       then 'ok — a folha passa a gravar cada lançamento'
       else 'FALTOU ALGO — me mande esta tela' end as resultado;
