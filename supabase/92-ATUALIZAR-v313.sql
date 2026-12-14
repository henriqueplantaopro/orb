-- ============================================================
-- ORB ERP · v313 · retenção na NF do médico PJ, pela produtividade
-- ============================================================
-- Quem lança a produtividade já anexa a NF do médico PJ (v285). Agora
-- também informa a retenção de imposto da nota (IR, ISS…): o título do
-- médico passa a valer o líquido e o retido vai para as guias.
--
-- A tabela de retenções só aceitava o financeiro. Estas políticas
-- abrem para a produtividade APENAS as retenções de títulos de
-- produtividade — e, para o perfil com recorte de projetos, só dos
-- projetos que ele enxerga. Retenção que já virou guia não se mexe.
--
-- Rodar uma vez no SQL Editor do Supabase. Pode rodar de novo.
-- ============================================================

-- perfil de produtividade "inteiro"
drop policy if exists prod_ver_retencoes on retencoes_registradas;
create policy prod_ver_retencoes on retencoes_registradas for select
  using ((select tem_nivel('produtividade', 'V'))
         and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'produtividade'));

drop policy if exists prod_criar_retencoes on retencoes_registradas;
create policy prod_criar_retencoes on retencoes_registradas for insert
  with check ((select tem_nivel('produtividade', 'M')) and guia_id is null
              and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'produtividade'));

drop policy if exists prod_editar_retencoes on retencoes_registradas;
create policy prod_editar_retencoes on retencoes_registradas for update
  using ((select tem_nivel('produtividade', 'M')) and guia_id is null
         and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'produtividade'))
  with check (guia_id is null
              and exists (select 1 from titulos t where t.id = titulo_id and t.origem = 'produtividade'));

-- perfil de produtividade com recorte de projetos
drop policy if exists recorte_ver_retencoes_prod on retencoes_registradas;
create policy recorte_ver_retencoes_prod on retencoes_registradas for select
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'V'))
         and exists (select 1 from parcelas p where p.titulo_id = retencoes_registradas.titulo_id
                     and p.origem = 'produtividade'
                     and ((select cardinality(projetos_do_perfil_lista())) = 0
                          or p.centro = any ((select projetos_do_perfil_lista())::text[]))));

drop policy if exists recorte_criar_retencoes_prod on retencoes_registradas;
create policy recorte_criar_retencoes_prod on retencoes_registradas for insert
  with check ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
              and guia_id is null
              and exists (select 1 from parcelas p where p.titulo_id = retencoes_registradas.titulo_id
                          and p.origem = 'produtividade'
                          and ((select cardinality(projetos_do_perfil_lista())) = 0
                               or p.centro = any ((select projetos_do_perfil_lista())::text[]))));

drop policy if exists recorte_editar_retencoes_prod on retencoes_registradas;
create policy recorte_editar_retencoes_prod on retencoes_registradas for update
  using ((select modulo_restrito('produtividade')) and (select tem_nivel_matriz('produtividade', 'M'))
         and guia_id is null
         and exists (select 1 from parcelas p where p.titulo_id = retencoes_registradas.titulo_id
                     and p.origem = 'produtividade'
                     and ((select cardinality(projetos_do_perfil_lista())) = 0
                          or p.centro = any ((select projetos_do_perfil_lista())::text[]))))
  with check (guia_id is null);

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case
  when (select count(*) from pg_policies where tablename = 'retencoes_registradas' and policyname in
         ('prod_ver_retencoes', 'prod_criar_retencoes', 'prod_editar_retencoes',
          'recorte_ver_retencoes_prod', 'recorte_criar_retencoes_prod', 'recorte_editar_retencoes_prod')) = 6
  then 'ok — a produtividade já pode informar retenção na NF do médico PJ'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
