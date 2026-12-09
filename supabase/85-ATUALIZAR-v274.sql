-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v274 — DP envia RPA, guias e benefícios ao financeiro
--
-- Rode UMA VEZ, no SQL Editor do Supabase. Pode rodar de novo sem
-- estragar nada. (Rode antes o 84, se ainda não rodou.)
--
-- O QUE MUDA
--   1. Novo tipo de cadastro: "autonomo" (prestador de RPA).
--   2. O DP cadastra e altera prestador de RPA.
--   3. O DP lança, vê e cancela (enquanto não pago) os títulos que
--      ele mesmo manda ao financeiro (origem 'dp': RPA, guia,
--      benefício) — e nenhum outro título do financeiro.
--   4. O DP marca como "substituída" a guia prevista pela folha
--      quando manda a guia real (já podia editar as da folha).
--   5. Retenção (INSS/IRRF/ISS) do RPA entra nas retenções do mês.
--   6. Arquivos do DP ficam em notas-pagar/dp/… — o DP sobe e lê só
--      os dessa pasta.
--   7. Correção de segurança nas regras "do próprio" (SQL 83).
--   8. Excluir título lançado em dobro (diretoria, sócio, admin).
-- ══════════════════════════════════════════════════════════════════

-- 1. tipo "autonomo"
alter table credores drop constraint if exists credores_tipo_valido;
alter table credores add constraint credores_tipo_valido check (
  tipo is null or tipo in ('fornecedor', 'medico', 'funcionario', 'orgao', 'socio', 'outro', 'autonomo'));

-- 2. prestador de RPA
drop policy if exists dp_criar_autonomo on credores;
create policy dp_criar_autonomo on credores for insert
  with check ((select tem_nivel('dp', 'M')) and tipo = 'autonomo' and coalesce(dados_aprovados, false) = false);
drop policy if exists dp_editar_autonomo on credores;
create policy dp_editar_autonomo on credores for update
  using ((select tem_nivel('dp', 'M')) and tipo = 'autonomo')
  with check (tipo = 'autonomo');

-- 3. títulos e parcelas que o DP manda
drop policy if exists dp_envio_ver_titulos on titulos;
create policy dp_envio_ver_titulos on titulos for select
  using ((select tem_nivel('dp', 'V')) and origem = 'dp');
drop policy if exists dp_envio_criar_titulos on titulos;
create policy dp_envio_criar_titulos on titulos for insert
  with check ((select tem_nivel('dp', 'M')) and origem = 'dp' and tipo_titulo in ('rpa', 'guia', 'beneficio'));
drop policy if exists dp_envio_editar_titulos on titulos;
create policy dp_envio_editar_titulos on titulos for update
  using ((select tem_nivel('dp', 'M')) and origem = 'dp')
  with check (origem = 'dp' and tipo_titulo in ('rpa', 'guia', 'beneficio'));

drop policy if exists dp_envio_ver_parcelas on parcelas;
create policy dp_envio_ver_parcelas on parcelas for select
  using ((select tem_nivel('dp', 'V')) and origem = 'dp');
drop policy if exists dp_envio_criar_parcelas on parcelas;
create policy dp_envio_criar_parcelas on parcelas for insert
  with check ((select tem_nivel('dp', 'M')) and origem = 'dp' and tipo_titulo in ('rpa', 'guia', 'beneficio')
              and status in ('previsto', 'aberto', 'cancelado'));
drop policy if exists dp_envio_editar_parcelas on parcelas;
create policy dp_envio_editar_parcelas on parcelas for update
  using ((select tem_nivel('dp', 'M')) and origem = 'dp')
  -- o DP manda e cancela; quem efetiva e paga é o financeiro
  with check (origem = 'dp' and status in ('previsto', 'cancelado'));

-- 5. retenção do RPA
drop policy if exists dp_envio_ver_retencoes on retencoes_registradas;
create policy dp_envio_ver_retencoes on retencoes_registradas for select
  using ((select tem_nivel('dp', 'V')) and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'dp'));
drop policy if exists dp_envio_criar_retencoes on retencoes_registradas;
create policy dp_envio_criar_retencoes on retencoes_registradas for insert
  with check ((select tem_nivel('dp', 'M')) and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'dp'));
drop policy if exists dp_envio_editar_retencoes on retencoes_registradas;
create policy dp_envio_editar_retencoes on retencoes_registradas for update
  using ((select tem_nivel('dp', 'M')) and guia_id is null
         and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'dp'));

-- 6. arquivos do DP
drop policy if exists npg_dp_subir on storage.objects;
create policy npg_dp_subir on storage.objects for insert
  with check (bucket_id = 'notas-pagar' and name like 'dp/%' and (select tem_nivel('dp', 'M')));
drop policy if exists npg_dp_ler on storage.objects;
create policy npg_dp_ler on storage.objects for select
  using (bucket_id = 'notas-pagar' and name like 'dp/%' and (select tem_nivel('dp', 'V')));

-- 7. CORREÇÃO DE SEGURANÇA nas políticas "do próprio" (SQL 83)
-- O "with check" delas conferia só "é do usuário", sem a marca do
-- perfil. Como o Postgres junta os "with check" de todas as políticas,
-- qualquer perfil que já pudesse mexer numa linha por outra regra
-- podia gravar nela qualquer valor se tivesse criado o título (ex.: o
-- DP marcando como pago o que ele mesmo lançou). Agora a marca do
-- perfil é exigida dos dois lados.
alter policy proprios_editar_titulos on titulos
  with check ((select tem_acao('so_proprios_financeiro')) and (select tem_nivel_matriz('financeiro', 'M'))
              and criado_por_id = (select app_usuario()));
alter policy proprios_editar_parcelas on parcelas
  with check ((select tem_acao('so_proprios_financeiro')) and (select tem_nivel_matriz('financeiro', 'M'))
              and titulo_do_usuario(titulo_id));
alter policy proprios_editar_contratos on contratos
  with check ((select tem_acao('so_proprios_contratos')) and (select tem_nivel_matriz('contratos', 'M'))
              and criado_por_id = (select app_usuario()));

-- 8. EXCLUIR TÍTULO (lançado em dobro ou por engano)
-- Só quem cancela lançamento, e só sem nenhum pagamento (nem estornado)
-- e sem retenção que já entrou em guia. As parcelas e retenções vão
-- junto (cascata do próprio banco).
create or replace function titulo_excluivel(tid text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from parcelas p join pagamentos g on g.parcela_id = p.id where p.titulo_id = tid)
     and not exists (select 1 from retencoes_registradas r where r.titulo_id = tid and r.guia_id is not null)
     and not exists (select 1 from guias_retencao gr where gr.titulo_id = tid)
$$;
grant execute on function titulo_excluivel(text) to authenticated;

drop policy if exists excluir_titulo on titulos;
create policy excluir_titulo on titulos for delete
  using (((select tem_acao('cancelar')) or (select tem_acao('admin')))
         and (select tem_nivel('financeiro', 'M')) and titulo_excluivel(id));
drop policy if exists excluir_parcela_do_titulo on parcelas;
create policy excluir_parcela_do_titulo on parcelas for delete
  using (((select tem_acao('cancelar')) or (select tem_acao('admin')))
         and (select tem_nivel('financeiro', 'M')) and not parcela_tem_pagamento(id));
drop policy if exists excluir_retencao_do_titulo on retencoes_registradas;
create policy excluir_retencao_do_titulo on retencoes_registradas for delete
  using (((select tem_acao('cancelar')) or (select tem_acao('admin')))
         and (select tem_nivel('financeiro', 'M')) and guia_id is null);

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case
  when (select count(*) from pg_policies where policyname in
         ('dp_criar_autonomo', 'dp_envio_criar_titulos', 'dp_envio_criar_parcelas',
          'dp_envio_criar_retencoes', 'npg_dp_subir', 'excluir_titulo')) = 6
   and exists (select 1 from pg_constraint where conname = 'credores_tipo_valido'
                and pg_get_constraintdef(oid) like '%autonomo%')
  then 'ok — o DP já pode mandar RPA, guias e benefícios ao financeiro'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
