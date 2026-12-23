-- ════════════════════════════════════════════════════════════════
-- 96 · SEGURANÇA — alertas do Supabase (e-mail de 20/12/2026)
--
-- 1) relatorio_extra (alerta CRÍTICO "Table publicly accessible")
--    Tabela de trabalho que o script 40 criou para um relatório de
--    conferência. Está VAZIA e nenhuma tela usa. Sai.
--
-- 2) hab_documento_vigente (alerta "Security Definer View")
--    A lista dos documentos de habilitação rodava com o poder do dono
--    do banco: passava por cima das regras da tabela hab_documento —
--    inclusive a de documento de sócio (ver_doc_socio) — e estava
--    liberada até para quem NÃO está logado (anon). Os arquivos (PDF)
--    nunca ficaram expostos (o bucket é privado); expostos estavam
--    nome, número e validade dos documentos.
--    Agora a view roda com as regras de QUEM consulta: só vê quem tem
--    acesso à Habilitação, e documento de sócio só com ver_doc_socio.
--
-- Não mexe em nenhum lançamento. Pode rodar mais de uma vez.
-- ════════════════════════════════════════════════════════════════
begin;

drop table if exists public.relatorio_extra;

alter view public.hab_documento_vigente set (security_invoker = true);
revoke all on public.hab_documento_vigente from anon;
grant select on public.hab_documento_vigente to authenticated;

-- conferência: se algo não ficou como deveria, desfaz tudo
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'relatorio_extra') then
    raise exception 'relatorio_extra ainda existe';
  end if;
  if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relname = 'hab_documento_vigente'
                    and 'security_invoker=true' = any (c.reloptions)) then
    raise exception 'hab_documento_vigente não ficou com security_invoker';
  end if;
  if has_table_privilege('anon', 'public.hab_documento_vigente', 'SELECT') then
    raise exception 'anon ainda lê hab_documento_vigente';
  end if;
end $$;

commit;

select 'ok — relatorio_extra removida; hab_documento_vigente respeita as regras de acesso e não abre para anônimo' as resultado;
