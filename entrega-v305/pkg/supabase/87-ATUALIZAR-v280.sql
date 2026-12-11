-- ══════════════════════════════════════════════════════════════════
-- ATUALIZAR v280 — perfil de lançamento passa a LANÇAR faturamento
--
-- Rode UMA VEZ, no SQL Editor do Supabase, DEPOIS do 86. Pode rodar de
-- novo sem estragar nada.
--
-- O QUE MUDA
--   1. Ação nova "lancar_faturamento": lança o valor do faturamento, o
--      texto da nota e os documentos — SEM liberar. Quem libera
--      (autoriza) continua sendo quem tem "autorizar_faturamento" (a
--      diretoria de produtividade).
--   2. O perfil "Lançamento de contas a pagar" ganha essa ação e passa a
--      MOVIMENTAR o faturamento (era só ver) — sempre só nos projetos
--      escolhidos para ele em Administração › Perfis.
--   3. Ele consegue subir os documentos do faturamento (balde
--      "faturamento").
--   4. TRAVA NO BANCO: quem tem o faturamento recortado por projeto não
--      consegue gravar autorização nem liberação, nem por fora da tela.
-- ══════════════════════════════════════════════════════════════════

-- 1 e 2. ação e matriz do perfil
update perfis set acoes = (
  select jsonb_agg(distinct x) from jsonb_array_elements(coalesce(acoes, '[]'::jsonb) || '["lancar_faturamento"]'::jsonb) x)
 where id = 'lancamento_pagar';

insert into matriz_acesso (perfil, modulo, niveis) values ('lancamento_pagar', 'faturamento', 'VM')
on conflict (perfil, modulo) do update set niveis = 'VM';

-- 3. documentos do faturamento (o recorte por projeto vale na tela e
--    nas tabelas; o arquivo só fica ligado ao faturamento dos projetos dele)
drop policy if exists fat_recorte_subir on storage.objects;
create policy fat_recorte_subir on storage.objects for insert
  with check (bucket_id = 'faturamento' and (select modulo_restrito('faturamento'))
              and (select tem_nivel_matriz('faturamento', 'M')));

-- 4. autorização e liberação: nunca por quem tem o faturamento recortado
create or replace function previsao_guarda_liberacao()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if modulo_restrito('faturamento') and (
       new.autorizado_em is distinct from old.autorizado_em or
       new.autorizado_por is distinct from old.autorizado_por or
       new.autorizado_valor is distinct from old.autorizado_valor or
       new.liberado_em is distinct from old.liberado_em or
       new.liberado_por is distinct from old.liberado_por) then
    raise exception 'A liberação do faturamento é de quem autoriza (diretoria de produtividade).';
  end if;
  return new;
end $$;
drop trigger if exists previsao_guarda_liberacao on previsoes;
create trigger previsao_guarda_liberacao before update on previsoes
  for each row execute function previsao_guarda_liberacao();

-- (só na ALTERAÇÃO: a gravação do sistema é "insere ou atualiza", e uma
--  trava na inserção barraria até a regravação de previsão já liberada)
drop trigger if exists previsao_guarda_liberacao_ins on previsoes;
drop function if exists previsao_guarda_liberacao_ins();

notify pgrst, 'reload schema';

-- ── CONFERÊNCIA (uma única saída) ─────────────────────────────────
select case
  when exists (select 1 from perfis where id = 'lancamento_pagar' and acoes ? 'lancar_faturamento')
   and exists (select 1 from matriz_acesso where perfil = 'lancamento_pagar' and modulo = 'faturamento' and niveis like '%M%')
   and exists (select 1 from pg_trigger where tgname = 'previsao_guarda_liberacao')
   and exists (select 1 from pg_policies where policyname = 'fat_recorte_subir')
  then 'ok — o perfil de lançamento lança faturamento; a liberação continua com a diretoria'
  else 'FALTOU ALGO — me mande esta tela' end as resultado;
