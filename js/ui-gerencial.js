/* ═══════════════════════════════════════════════════════════
   GERENCIAL (v353) — painel executivo, curva ABC, faturado x
   recebido, consumo dos contratos, fluxo de 13 semanas e detalhe
   de projeto, no layout aprovado em 21/12/2026.

   Tudo é LEITURA: nada aqui grava lançamento. Os números saem das
   mesmas fontes dos outros relatórios —
     · resultado direto: o DRE gerencial por competência
       (`ERP.dreGerencial`), SEM a linha de despesas gerais rateadas,
       já com o pessoal por competência (v352);
     · faturado x recebido: o contas a receber (notas, faturas e
       avulsos), com retenção separada de glosa;
     · contratos: o módulo de Contratos (os com cliente);
     · fluxo: o fluxo diário do caixa (`S.fluxoDiario`), somado por
       semana.
   ═══════════════════════════════════════════════════════════ */
window.ERP = window.ERP || {};
ERP.gerencial = (function () {
  const S = ERP.store, D = ERP.dados, U = ERP.util;

  let tela = 'executivo';
  const f = { tipo: 'mes', comp: '', empresa: '', cliente: '', projeto: '', de: '', ate: '' };
  /* v354: "desconsiderar vencidos" com exceções — `sel` são as chaves
     (`r:`/`p:`/`pp:`) que a pessoa marcou para o fluxo considerar. */
  const venc = { sem: false, sel: [] };
  let abc = { base: 'fat', visao: 'cliente' };
  let contratoSel = 0;
  /* v368: comparativo — itens escolhidos ('c:<cliente>' ou 'p:<projeto>') */
  const cmp = { sel: [] };
  let memo = { chave: '', dados: {} };

  /* ── formatação ─────────────────────────────────────── */
  const num = v => U.num(Math.round((v || 0) * 100) / 100);
  const brl = v => 'R$ ' + num(v);
  const pct = v => (isFinite(v) ? (Math.round(v * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '0,0') + '%';
  /* Em MILHARES, sem sufixo (o cabeçalho diz "valores em R$ mil"):
     com " mil" em cada célula as treze colunas não cabiam. */
  const mil = v => (Math.round((v || 0) / 100) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const esc = U.esc;
  const proxMes = c => U.compDe(U.addMeses(c + '-01', 1));
  const mesAnt = (c, n) => U.compDe(U.addMeses(c + '-01', -(n || 1)));
  function meses(de, ate) {
    const out = [];
    let m = de;
    while (m && m <= ate && out.length < 240) { out.push(m); m = proxMes(m); }
    return out;
  }
  const curta = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : '—';
  const NOME_MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const rotMes = c => NOME_MES[+c.slice(5) - 1] + (c.slice(5) === '01' ? '/' + c.slice(2, 4) : '');

  /* ── período e recorte ───────────────────────────────── */
  function periodo() {
    const c = f.comp || U.mesAtual();
    if (f.tipo === 'ano') return { de: c.slice(0, 4) + '-01', ate: c.slice(0, 4) + '-12', rot: 'Ano ' + c.slice(0, 4) };
    if (f.tipo === 'trimestre') {
      const t = Math.floor((+c.slice(5) - 1) / 3);
      const de = c.slice(0, 4) + '-' + String(t * 3 + 1).padStart(2, '0');
      return { de: de, ate: mesAnt(de, -2), rot: (t + 1) + 'º trimestre de ' + c.slice(0, 4) };
    }
    /* v354: período livre — o detalhe de projeto era sempre de 12
       meses, qualquer que fosse o filtro. */
    if (f.tipo === '12m') return { de: mesAnt(c, 11), ate: c, rot: 'Últimos 12 meses até ' + U.fComp(c) };
    if (f.tipo === 'livre') {
      const de = f.de || c, ate = f.ate && f.ate >= de ? f.ate : de;
      return { de: de, ate: ate, rot: de === ate ? U.fComp(de) : U.fComp(de) + ' a ' + U.fComp(ate) };
    }
    return { de: c, ate: c, rot: U.fComp(c) };
  }
  function periodoAnterior() {
    const p = periodo();
    const n = meses(p.de, p.ate).length;
    return { de: mesAnt(p.de, n), ate: mesAnt(p.ate, n) };
  }
  const empresaDe = c => (c && c.empresa) || 'emp1';
  function projetos() {
    return D.centros.filter(function (c) {
      if (c.tipo !== 'projeto') return false;
      if (f.empresa && empresaDe(c) !== f.empresa) return false;
      if (f.cliente && c.cliente !== f.cliente) return false;
      if (f.projeto && c.id !== f.projeto) return false;
      return true;
    });
  }
  const nomeCentro = id => { const c = D.centro(id); return c ? (c.curto || c.nome) : '—'; };
  const nomeCliente = id => { const c = D.clientes.find(x => x.id === id); return c ? (c.apelido || c.nome) : 'Sem cliente'; };

  /* ── resultado direto (sem rateio) ───────────────────── */
  function chaveMemo() {
    return [S.todasParcelas().length, S.contasReceber().length, (S.todosPagamentos() || []).length, f.empresa].join('|');
  }
  function cache(k, fn) {
    const ch = chaveMemo();
    if (memo.chave !== ch) memo = { chave: ch, dados: {} };
    if (!(k in memo.dados)) memo.dados[k] = fn();
    return memo.dados[k];
  }
  /* v367: FATURAMENTO CONFIRMADO SEM NF ENTRA NO GERENCIAL.
     O valor confirmado pela produtividade vira um "previsto" no a
     receber; o gerencial só contava nota emitida, e o mês ficava com
     o custo médico e faturamento zero (o IJF de 10/2026). Entra como
     receita da competência, com o imposto estimado do projeto, e as
     telas mostram à parte quanto disso ainda não tem NF. Quando a nota
     sai, o previsto passa a "substituído" e deixa de contar. */
  function previstosSemNota() {
    return cache('prevsn', function () {
      const comNota = {};
      S.contasReceber().forEach(function (r) {
        if (['nota', 'fatura', 'avulso'].indexOf(r.origem) < 0 || ['cancelado', 'substituido'].indexOf(r.status) > -1) return;
        comNota[r.centro + '|' + r.competencia] = true;
        (r.rateio_centros || []).forEach(function (x) { comNota[x.centro + '|' + r.competencia] = true; });
      });
      return S.contasReceber().filter(function (r) {
        if (!(r.origem === 'previsao' && r.status === 'previsto' && r.competencia && (r.valor_bruto || 0) > 0 &&
          !comNota[r.centro + '|' + r.competencia])) return false;
        /* v369: previsão de projeto (ou cliente) INATIVO é resíduo de
           contrato encerrado — não é faturamento a vir. Eram R$ 1,4 mi
           em 10/2026 (HMMQ Novaped, IBD SAMU, HMTSM…), que inflavam o
           gerencial em relação ao Resultado do faturamento. Nota emitida
           de projeto inativo continua contando: essa é receita real. */
        const c = D.centro(r.centro);
        if (!c || c.ativo === false) return false;
        const cli = D.clientes.find(x => x.id === c.cliente);
        return !(cli && cli.ativo === false);
      });
    });
  }
  function receberGerencial() {
    return cache('recg', function () {
      return S.contasReceber().concat(previstosSemNota().map(function (r) {
        return Object.assign({}, r, { origem: 'nota', status: 'faturado', valor_recebido: 0, baixas: [], previsto_sem_nf: true });
      }));
    });
  }
  function dre(de, ate, centros) {
    return cache('dre|' + de + '|' + ate + '|' + (centros ? centros.join(',') : '*'), function () {
      const r = ERP.dreGerencial.calcular({
        plano: D.plano, centros: D.centros, clientes: D.clientes,
        parcelas: S.parcelasComPessoal(S.todasParcelas(), de, ate), pagamentos: S.todosPagamentos(),
        receber: receberGerencial(), ativos: S.st.ativos, depreciacaoPorProjeto: S.depreciacaoPorProjeto
      }, { de: de, ate: ate, regime: 'competencia', centros: centros || null });
      if (r.erro) return null;
      const l = id => r.linhas.find(x => x.id === id) || { valores: {}, total: 0 };
      const rec = l('receita'), imp = l('imposto'), cus = l('custo'), dir = l('direta');
      const porMes = {};
      r.meses.forEach(function (m) {
        const fat = rec.valores[m] || 0, i = imp.valores[m] || 0, c = cus.valores[m] || 0, d = dir.valores[m] || 0;
        porMes[m] = { fat: fat, tax: i, prod: c, direct: d, lucro: fat - i - c - d };
      });
      const fat = rec.total, tax = imp.total, prod = cus.total, direct = dir.total;
      /* quanto do faturamento ainda é previsão confirmada, sem NF */
      const alvo = centros ? new Set(centros) : null;
      const semNf = previstosSemNota().reduce(function (t, x) {
        if (x.competencia < de || x.competencia > ate) return t;
        if (alvo && !alvo.has(x.centro)) return t;
        if (!alvo && !(D.centro(x.centro))) return t;
        return t + (x.valor_bruto || 0);
      }, 0);
      return { fat: fat, tax: tax, prod: prod, direct: direct, lucro: fat - tax - prod - direct, porMes: porMes, semNf: Math.round(semNf * 100) / 100 };
    });
  }
  /* Faturamento PREVISTO (previsão confirmada que ainda não virou nota)
     no período, por projeto — para o status previsto x confirmado. */
  function previstoPorCentro(de, ate) {
    return cache('prev|' + de + '|' + ate, function () {
      const o = {};
      S.contasReceber().forEach(function (r) {
        if (r.origem !== 'previsao' || r.status !== 'previsto') return;
        if (!r.competencia || r.competencia < de || r.competencia > ate) return;
        o[r.centro] = (o[r.centro] || 0) + (r.valor_bruto || 0);
      });
      return o;
    });
  }
  function porProjeto(de, ate) {
    return projetos().map(function (c) {
      const r = dre(de, ate, [c.id]) || { fat: 0, tax: 0, prod: 0, direct: 0, lucro: 0, semNf: 0 };
      return { id: c.id, name: c.curto || c.nome, client: nomeCliente(c.cliente), clienteId: c.cliente || '',
        fat: r.fat, tax: r.tax, prod: r.prod, direct: r.direct, lucro: r.lucro,
        margin: r.fat ? r.lucro / r.fat * 100 : 0, previsto: r.semNf || 0 };
    }).filter(p => Math.abs(p.fat) + Math.abs(p.prod) + Math.abs(p.direct) + p.previsto > 0.004);
  }
  function porCliente(lista) {
    const g = {};
    lista.forEach(function (p) {
      const k = p.clienteId || '—';
      const a = g[k] = g[k] || { id: k, name: p.client, fat: 0, tax: 0, prod: 0, direct: 0, lucro: 0, previsto: 0, projetos: [] };
      ['fat', 'tax', 'prod', 'direct', 'lucro', 'previsto'].forEach(x => { a[x] += p[x]; });
      a.projetos.push(p.id);
    });
    return Object.keys(g).map(k => Object.assign(g[k], { margin: g[k].fat ? g[k].lucro / g[k].fat * 100 : 0 }));
  }
  const totalEmpresa = (de, ate) => {
    const ids = projetos().map(c => c.id);
    return dre(de, ate, ids.length ? ids : ['__nenhum__']);
  };

  /* ── faturado x recebido ─────────────────────────────── */
  const NOTA = r => ['nota', 'fatura', 'avulso'].indexOf(r.origem) > -1 && ['cancelado', 'substituido'].indexOf(r.status) < 0 && !r.conferir;
  function noRecorte(r) {
    if (f.empresa && (r.empresa || empresaDe(D.centro(r.centro))) !== f.empresa) return false;
    if (f.projeto && r.centro !== f.projeto) return false;
    if (f.cliente) { const c = D.centro(r.centro); if (!c || c.cliente !== f.cliente) return false; }
    return true;
  }
  function quitada(r) { return r.status === 'recebido'; }
  function linhaReceber(r) {
    const bruto = r.valor_bruto || 0, ret = r.valor_retido || 0;
    const liq = bruto - ret;
    const rec = r.valor_recebido || 0;
    let glosa = r.glosa_real || 0;
    if (!glosa && quitada(r) && liq - rec > 0.01) glosa = liq - rec;
    const aberto = quitada(r) ? 0 : Math.max(0, liq - rec - glosa);
    const vencido = aberto > 0 && r.vencimento && r.vencimento < U.hoje();
    return { bruto: bruto, ret: ret, liq: liq, rec: rec, glosa: glosa, aVencer: vencido ? 0 : aberto, vencido: vencido ? aberto : 0 };
  }
  function faturadoRecebido(de, ate) {
    const g = {};
    S.contasReceber().forEach(function (r) {
      if (!NOTA(r) || !noRecorte(r) || !r.competencia || r.competencia < de || r.competencia > ate) return;
      const c = D.centro(r.centro);
      const cli = (c && c.cliente) ? nomeCliente(c.cliente) : (r.cliente_nome || 'Sem cliente');
      const k = cli + '|' + r.competencia;
      const a = g[k] = g[k] || { cliente: cli, comp: r.competencia, bruto: 0, ret: 0, liq: 0, rec: 0, glosa: 0, aVencer: 0, vencido: 0, centros: {} };
      const l = linhaReceber(r);
      Object.keys(l).forEach(x => { a[x] += l[x]; });
      a.centros[r.centro] = 1;
    });
    return Object.keys(g).map(k => g[k]).sort((a, b) => b.comp.localeCompare(a.comp) || b.bruto - a.bruto);
  }
  function aging() {
    const faixas = [0, 0, 0, 0, 0];
    const hoje = U.hoje();
    S.contasReceber().forEach(function (r) {
      if (!NOTA(r) || !noRecorte(r) || quitada(r)) return;
      const l = linhaReceber(r);
      const v = l.aVencer + l.vencido;
      if (!(v > 0.004)) return;
      const d = r.vencimento ? U.diasEntre(r.vencimento, hoje) : 0;
      faixas[d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4] += v;
    });
    return faixas;
  }
  function prazoContratual(r) {
    const cli = D.clientes.find(x => r.cliente_doc && String(x.documento || '').replace(/\D/g, '') === String(r.cliente_doc).replace(/\D/g, ''));
    const c = D.centro(r.centro);
    return (cli && cli.prazo_dias) || (c && c.prazo_dias) || 30;
  }
  function prazosPorCliente() {
    const g = {};
    const desde = U.addDias(U.hoje(), -365);
    S.contasReceber().forEach(function (r) {
      if (!NOTA(r) || !noRecorte(r) || !quitada(r) || !r.recebido_em || r.recebido_em < desde || !r.competencia) return;
      const fimComp = U.addDias(proxMes(r.competencia) + '-01', -1);
      const dias = Math.max(0, U.diasEntre(fimComp, String(r.recebido_em).slice(0, 10)));
      const c = D.centro(r.centro);
      const cli = (c && c.cliente) ? nomeCliente(c.cliente) : (r.cliente_nome || 'Sem cliente');
      const a = g[cli] = g[cli] || { cliente: cli, peso: 0, soma: 0, somaPrazo: 0 };
      const p = r.valor_bruto || 1;
      a.peso += p; a.soma += dias * p; a.somaPrazo += prazoContratual(r) * p;
    });
    return Object.keys(g).map(k => ({ cliente: k, real: Math.round(g[k].soma / g[k].peso), contrato: Math.round(g[k].somaPrazo / g[k].peso), peso: g[k].peso }))
      .sort((a, b) => b.peso - a.peso);
  }
  function recebidoNoPeriodo(de, ate) {
    let s = 0;
    S.contasReceber().forEach(function (r) {
      if (!NOTA(r) || !noRecorte(r)) return;
      (r.baixas || []).forEach(function (b) {
        const m = String(b.data || '').slice(0, 7);
        if (m >= de && m <= ate && !b.estornado) s += b.valor || 0;
      });
      if (!(r.baixas || []).length && r.recebido_em) {
        const m = String(r.recebido_em).slice(0, 7);
        if (m >= de && m <= ate) s += r.valor_recebido || 0;
      }
    });
    return s;
  }

  /* ── contratos ───────────────────────────────────────── */
  function nMeses(ini, fim) {
    if (!ini || !fim) return 0;
    return meses(ini.slice(0, 7), fim.slice(0, 7)).length;
  }
  function contratos() {
    const hoje = U.hoje(), compHoje = U.mesAtual();
    return (S.contratos ? S.contratos({}) : (S.st.contratos || [])).filter(function (c) {
      if (c.encerrado || (c.parte || 'cliente') !== 'cliente') return false;
      const centros = (c.itens || []).map(i => i.centro);
      if (f.projeto && centros.indexOf(f.projeto) < 0) return false;
      if (f.cliente && c.cliente !== f.cliente) return false;
      if (f.empresa && !centros.some(id => empresaDe(D.centro(id)) === f.empresa)) return false;
      return true;
    }).map(function (c) {
      const centros = (c.itens || []).map(i => i.centro);
      const ini = c.vigencia_ini, fim = c.vigencia_fim;
      const total = nMeses(ini, fim);
      const valor = c.valor_global > 0 ? c.valor_global : (c.valor_mensal || 0) * total;
      let fat = 0;
      const porMes = {};
      S.contasReceber().forEach(function (r) {
        if (!NOTA(r) || centros.indexOf(r.centro) < 0 || !r.competencia) return;
        if (ini && r.competencia < ini.slice(0, 7)) return;
        if (fim && r.competencia > fim.slice(0, 7)) return;
        fat += r.valor_bruto || 0;
        porMes[r.competencia] = (porMes[r.competencia] || 0) + (r.valor_bruto || 0);
      });
      const decorridos = Math.max(1, nMeses(ini, hoje < (fim || hoje) ? hoje : fim));
      const ritmo = fat / decorridos;
      const saldo = valor - fat;
      const restantes = fim ? Math.max(0, nMeses(compHoje + '-01', fim) - 1) : 12;
      let esgota = '';
      if (valor > 0 && ritmo > 0) {
        const mesesSaldo = saldo / ritmo;
        esgota = mesesSaldo <= 0 ? compHoje : U.compDe(U.addMeses(compHoje + '-01', Math.max(0, Math.ceil(mesesSaldo) - 1)));
      }
      const consumo = valor > 0 ? fat / valor * 100 : 0;
      const dias = fim ? U.diasEntre(hoje, fim) : null;
      const reajPend = c.reajuste_mes && c.reajuste_mes + '-01' < hoje;
      const alertas = [];
      if (dias !== null && dias < 0) alertas.push(['critical', 'Vigência vencida há ' + Math.abs(dias) + ' dias e o contrato segue ativo']);
      if (valor > 0 && esgota && fim && esgota < fim.slice(0, 7)) alertas.push(['critical', 'Saldo esgota antes do fim da vigência']);
      if (consumo > 90) alertas.push(['attention', 'Consumo acima de 90%']);
      if (dias !== null && dias >= 0 && dias < 90 && (!c.renovacao || c.renovacao === 'nao' || c.renovacao === 'prorrogavel')) alertas.push(['attention', 'Vence em menos de 90 dias sem renovação']);
      if (reajPend) alertas.push(['attention', 'Reajuste com data-base vencida']);
      const nivel = alertas.some(a => a[0] === 'critical') ? 2 : alertas.length ? 1 : 0;
      return { c: c, numero: c.numero || '—', cliente: nomeCliente(c.cliente), projeto: centros.map(nomeCentro).join(', '),
        ini: ini, fim: fim, dias: dias, valor: valor, valorEstimado: !(c.valor_global > 0), fat: fat, saldo: saldo,
        consumo: consumo, ritmo: ritmo, esgota: esgota, reajuste: c.reajuste_mes ? (reajPend ? 'Pendente' : U.fComp(c.reajuste_mes)) : '—',
        reajPend: reajPend, renovacao: ({ prorrogavel: 'Prorrogável', automatica: 'Renova sozinho', nao: 'Não renova' })[c.renovacao] || '', alertas: alertas, nivel: nivel, porMes: porMes, restantes: restantes };
    }).sort((a, b) => b.nivel - a.nivel || (a.esgota || '9999').localeCompare(b.esgota || '9999') || (a.dias || 9e9) - (b.dias || 9e9));
  }

  /* ── fluxo de 13 semanas ─────────────────────────────── */
  function categoria(it) {
    if (it.tipo === 'entrada') return it.previsto ? 'rec_prev' : 'rec_conf';
    const g = String(it.conta || '').split('.')[0];
    if (it.origem === 'produtividade' || g === '3') return 'medicos';
    if (g === '2') return 'impostos';
    if (g === '4') return 'folha';
    if (g === '9' || g === '10') return 'outros';
    return 'fornecedores';
  }
  function fluxo13() {
    return cache('fluxo|' + f.empresa + '|' + venc.sem + '|' + venc.sel.join(','), function () {
      const fl = S.fluxoDiario({ dias: 91, empresa: f.empresa || undefined,
        sem_vencidos: venc.sem, vencidos_incluir: venc.sem ? venc.sel : null });
      const semanas = [];
      for (let i = 0; i < 13; i++) {
        const ls = fl.linhas.slice(i * 7, i * 7 + 7);
        const s = { n: i + 1, ini: ls[0].data, fim: ls[ls.length - 1].data, cat: {}, prev: {},
          saldoIni: i === 0 ? fl.saldo_inicial : semanas[i - 1].saldoFim, saldoFim: ls[ls.length - 1].saldo };
        ls.forEach(function (l) {
          l.itens.forEach(function (it) {
            const k = categoria(it);
            s.cat[k] = (s.cat[k] || 0) + it.valor;
            if (it.previsto) s.prev[k] = (s.prev[k] || 0) + it.valor;
          });
        });
        semanas.push(s);
      }
      return { semanas: semanas, saldoInicial: fl.saldo_inicial, minimo: (S.st.parametros || {}).saldo_minimo || 0 };
    });
  }

  /* ── componentes visuais ─────────────────────────────── */
  function spark(vals) {
    if (!vals || vals.length < 2) return '';
    const mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    const pts = vals.map((v, i) => (i * 60 / (vals.length - 1)).toFixed(1) + ',' + (25 - (mx === mn ? 10 : (v - mn) / (mx - mn) * 20)).toFixed(1)).join(' ');
    return '<svg class="spark" viewBox="0 0 60 28"><polyline points="' + pts + '"/></svg>';
  }
  function delta(atual, antes, invertido, pontos) {
    if (antes === null || antes === undefined || !isFinite(antes)) return { txt: 'sem base anterior', dir: 'neutral' };
    let d, txt;
    if (pontos) { d = atual - antes; txt = (d >= 0 ? '+' : '−') + pct(Math.abs(d)).replace('%', ' p.p.'); }
    else { if (!antes) return { txt: 'sem base anterior', dir: 'neutral' }; d = (atual - antes) / Math.abs(antes) * 100; txt = (d >= 0 ? '+' : '−') + pct(Math.abs(d)); }
    const bom = invertido ? d <= 0 : d >= 0;
    return { txt: txt, dir: Math.abs(d) < 0.05 ? 'neutral' : (bom ? 'up' : 'down'), seta: d >= 0 ? '↑' : '↓' };
  }
  function kpi(label, valor, dl, serie, sub) {
    dl = dl || { txt: '', dir: 'neutral' };
    return '<div class="kpi-card">' + spark(serie) + '<div class="kpi-label">' + esc(label) + '</div>' +
      '<div class="kpi-value' + (String(valor).length > 14 ? ' compact' : '') + '">' + valor + '</div>' +
      '<div class="kpi-foot">' + (dl.txt ? '<span class="delta ' + dl.dir + '">' + (dl.seta || '→') + ' ' + dl.txt + '</span>' : '') +
      '<span>' + esc(sub === undefined ? 'vs. período anterior' : sub) + '</span></div></div>';
  }
  function insights(lista) {
    lista = lista.filter(Boolean);
    if (!lista.length) return '';
    return '<div class="insights"><div class="insights-title">✦ Destaques</div>' + lista.slice(0, 4).map(function (x) {
      return '<div class="insight ' + x[0] + '"' + (x[2] ? ' data-gx-ir="' + x[2] + '"' : '') + '><span class="ico">' +
        (x[0] === 'danger' ? '▲' : x[0] === 'warning' ? '◆' : '✦') + '</span><span>' + x[1] + '</span></div>';
    }).join('') + '</div>';
  }
  const secao = (titulo, sub, corpo, extra, cls) =>
    '<div class="section' + (cls ? ' ' + cls : '') + '"><div class="section-head"><div><div class="section-title">' + titulo + '</div>' +
    (sub ? '<div class="section-sub">' + sub + '</div>' : '') + '</div>' + (extra || '') + '</div>' + corpo + '</div>';
  const vazio = txt => '<div class="gx-vazio">' + esc(txt) + '</div>';
  const statusLeg = '<div class="legend-status"><span class="chip confirmed">Confirmado</span><span class="chip forecast">Previsto</span></div>';

  function graficoBarrasLinha(v1, v2, labels) {
    const w = 650, h = 205, left = 38, base = 166, n = v1.length || 1, step = (w - left - 10) / n;
    /* Escala com o NEGATIVO dentro: lucro negativo num mês desenhava a
       linha abaixo do eixo, fora do quadro. */
    const todos = v1.concat(v2);
    const max = Math.max(1, Math.max.apply(null, todos)) * 1.15;
    const min = Math.min(0, Math.min.apply(null, todos)) * 1.15;
    const esc0 = 125 / (max - min);
    const y = v => base - (v - min) * esc0;
    const zero = y(0);
    let s = [0, 1, 2, 3].map(i => '<line x1="' + left + '" x2="' + w + '" y1="' + (base - i * 40) + '" y2="' + (base - i * 40) + '" stroke="#edf0f2"/>').join('') +
      (min < 0 ? '<line x1="' + left + '" x2="' + w + '" y1="' + zero + '" y2="' + zero + '" stroke="#b9c4cb"/>' : '');
    v1.forEach(function (v, i) {
      const x = left + i * step + 5, top = Math.min(y(v), zero), bh = Math.abs(y(v) - zero);
      s += '<rect x="' + x + '" y="' + top + '" width="' + (step * 0.48) + '" height="' + bh + '" rx="3" fill="#a7bdc8"><title>' + labels[i] + ': ' + brl(v) + '</title></rect>';
    });
    s += '<polyline points="' + v2.map((v, i) => (left + i * step + step * 0.29) + ',' + y(v)).join(' ') + '" fill="none" stroke="#1f3a4d" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>';
    v2.forEach(function (v, i) { s += '<circle cx="' + (left + i * step + step * 0.29) + '" cy="' + y(v) + '" r="3" fill="#1f3a4d"><title>' + labels[i] + ': ' + brl(v) + '</title></circle>'; });
    labels.forEach(function (l, i) { s += '<text x="' + (left + i * step + step * 0.28) + '" y="185" text-anchor="middle" font-size="9" fill="#71808a">' + l + '</text>'; });
    return '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '">' + s + '</svg>';
  }

  /* ── telas ───────────────────────────────────────────── */
  function telaExecutivo() {
    const p = periodo(), pa = periodoAnterior();
    const t = totalEmpresa(p.de, p.ate) || { fat: 0, lucro: 0, prod: 0 };
    const ta = totalEmpresa(pa.de, pa.ate) || { fat: 0, lucro: 0, prod: 0 };
    const de12 = mesAnt(p.ate, 11);
    const t12 = totalEmpresa(de12, p.ate) || { porMes: {} };
    const ms = meses(de12, p.ate);
    const sFat = ms.map(m => (t12.porMes[m] || {}).fat || 0), sLuc = ms.map(m => (t12.porMes[m] || {}).lucro || 0);
    const margem = t.fat ? t.lucro / t.fat * 100 : 0, margemA = ta.fat ? ta.lucro / ta.fat * 100 : null;
    const cm = t.fat ? t.prod / t.fat * 100 : 0, cmA = ta.fat ? ta.prod / ta.fat * 100 : null;
    const recebido = recebidoNoPeriodo(p.de, p.ate), recebidoA = recebidoNoPeriodo(pa.de, pa.ate);
    const fr = faturadoRecebido(p.de, p.ate);
    const brutoP = fr.reduce((s, r) => s + r.bruto, 0), glosaP = fr.reduce((s, r) => s + r.glosa, 0);
    const prazos = prazosPorCliente();
    const pesoT = prazos.reduce((s, x) => s + x.peso, 0);
    const prazoMedio = pesoT ? Math.round(prazos.reduce((s, x) => s + x.real * x.peso, 0) / pesoT) : 0;
    const ag = aging();
    const lista = porProjeto(p.de, p.ate);
    const clis = porCliente(lista).sort((a, b) => b.fat - a.fat);
    const top5 = t.fat ? clis.slice(0, 5).reduce((s, x) => s + x.fat, 0) / clis.reduce((s, x) => s + x.fat, 0) * 100 : 0;
    const fl = fluxo13();
    const fimFl = fl.semanas[12].saldoFim;
    const menor = fl.semanas.reduce((m, s) => s.saldoFim < m.saldoFim ? s : m, fl.semanas[0]);
    const cts = contratos();
    const ctCrit = cts.filter(c => c.alertas.some(x => /esgota/.test(x[1]))).length, ctReaj = cts.filter(c => c.reajPend).length;
    const melhores = lista.filter(x => x.fat > 0).sort((a, b) => b.margin - a.margin);
    const topo = melhores.slice(0, 5), fundo = melhores.length > 5 ? melhores.slice(-5).reverse() : [];

    const kpis = [
      kpi('Faturamento', brl(t.fat), delta(t.fat, ta.fat), sFat.slice(-7)),
      kpi('Lucro direto', brl(t.lucro), delta(t.lucro, ta.lucro), sLuc.slice(-7)),
      kpi('Margem direta', pct(margem), delta(margem, margemA, false, true)),
      kpi('Custo médico / fat.', pct(cm), delta(cm, cmA, true, true)),
      kpi('Recebido no período', brl(recebido), delta(recebido, recebidoA)),
      kpi('Glosa sobre faturado', pct(brutoP ? glosaP / brutoP * 100 : 0), null, null, brl(glosaP) + ' no período'),
      kpi('Prazo médio real', prazoMedio + ' dias', null, null, 'recebimentos dos últimos 12 meses'),
      kpi('Inadimplência +90d', brl(ag[4]), null, null, 'em aberto há mais de 90 dias'),
      kpi('Top 5 clientes', pct(top5), null, null, 'do faturamento do período'),
      kpi('Caixa projetado · 13 sem.', brl(fimFl), null, null, 'saldo ao fim da 13ª semana')
    ].join('');
    const topCli = clis.slice().sort((a, b) => b.lucro - a.lucro)[0];
    const ins = insights([
      topCli && t.lucro > 0 ? ['success', esc(topCli.name) + ' concentra ' + pct(topCli.lucro / t.lucro * 100) + ' do lucro direto.', 'abc'] : null,
      ctCrit ? ['warning', ctCrit + ' contrato(s) podem esgotar o valor antes do fim da vigência.', 'contratos'] : null,
      fl.minimo && menor.saldoFim < fl.minimo ? ['danger', 'Semana ' + menor.n + ' fica ' + brl(fl.minimo - menor.saldoFim) + ' abaixo do saldo mínimo.', 'fluxo'] : null,
      menor.saldoFim < 0 ? ['danger', 'Semana ' + menor.n + ' projeta saldo negativo: ' + brl(menor.saldoFim) + '.', 'fluxo'] : null,
      ag[4] > 0 ? ['warning', brl(ag[4]) + ' em aberto há mais de 90 dias.', 'recebimentos'] : null
    ]);
    const margens = topo.concat(fundo).map(function (x, i) {
      const ruim = i >= topo.length;
      return '<div class="gx-mbar" data-gx-proj="' + x.id + '" title="' + esc(x.name + ' · ' + x.client) + '"><span>' +
        (i === 0 ? '↑ ' : i === topo.length ? '↓ ' : '') + esc(x.name) + '</span><div class="progress' + (ruim ? ' critical' : '') + '"><span style="width:' +
        Math.max(4, Math.min(100, Math.abs(x.margin) / 40 * 100)) + '%' + (ruim ? ';background:#c56d60' : '') + '"></span></div><b class="' +
        (x.margin < 0 || ruim ? 'negative' : 'positive') + '">' + pct(x.margin) + '</b></div>';
    }).join('');
    return '<div class="kpi-grid">' + kpis + '</div>' + ins +
      '<div class="grid-2">' +
        secao('Faturamento x lucro direto', 'Últimos 12 meses · competência · sem rateio de despesas gerais',
          '<div class="section-body">' + graficoBarrasLinha(sFat, sLuc, ms.map(rotMes)) +
          '<div class="legend"><span><i class="dot" style="background:#9bb2bf"></i>Faturamento</span><span><i class="dot" style="background:#1f3a4d"></i>Lucro direto</span></div></div>',
          '<span class="tag-note">Notas emitidas · confirmado</span>') +
        secao('Margem direta por projeto', melhores.length > 5 ? '5 melhores e 5 menores margens' : 'Projetos do período',
          '<div class="section-body">' + (margens || vazio('Nenhum projeto com faturamento no período.')) + '</div>', '<span class="tag-note">Clique para abrir o projeto</span>') +
      '</div>' +
      '<div class="grid-even">' +
        secao('Contratos em alerta', '', '<div class="mini-summary" data-gx-ir="contratos"><span class="bubble red">!</span><div><strong>' + ctCrit +
          ' contrato(s) podem esgotar o valor</strong><small>Projeção anterior ao fim da vigência · ver consumo</small></div><span style="margin-left:auto">→</span></div>' +
          '<div class="mini-summary" data-gx-ir="contratos"><span class="bubble">◷</span><div><strong>' + ctReaj + ' reajuste(s) aguardam aplicação</strong><small>Data-base vencida · risco de margem</small></div><span style="margin-left:auto">→</span></div>',
          '<span class="chip ' + (ctCrit ? 'critical' : ctReaj ? 'attention' : 'confirmed') + '">' + (ctCrit + ctReaj) + ' ações</span>') +
        secao('Fluxo de caixa · atenção', '', '<div class="mini-summary" data-gx-ir="fluxo"><span class="bubble' + (menor.saldoFim < fl.minimo ? ' red' : '') + '">↓</span><div><strong>Menor saldo: semana ' + menor.n +
          '</strong><small>' + brl(menor.saldoFim) + ' · ' + U.fData(menor.ini) + ' a ' + U.fData(menor.fim) + '</small></div><span style="margin-left:auto">→</span></div>' +
          '<div class="mini-summary" data-gx-ir="fluxo"><span class="bubble">↗</span><div><strong>Saldo final em 13 semanas: ' + brl(fimFl) + '</strong><small>Inclui recebimentos e despesas previstos · ver projeção</small></div><span style="margin-left:auto">→</span></div>',
          '<span class="chip ' + (menor.saldoFim < (fl.minimo || 0) ? 'critical' : 'confirmed') + '">' + (menor.saldoFim < (fl.minimo || 0) ? 'Crítico' : 'Regular') + '</span>') +
      '</div>';
  }

  function telaABC() {
    const p = periodo();
    const lista = porProjeto(p.de, p.ate);
    let arr = (abc.visao === 'cliente' ? porCliente(lista) : lista).slice();
    const k = abc.base === 'fat' ? 'fat' : 'lucro';
    arr = arr.filter(x => x[k] > 0 || abc.base === 'lucro').sort((a, b) => b[k] - a[k]);
    const totalPos = arr.reduce((s, x) => s + Math.max(0, x[k]), 0) || 1;
    let cum = 0;
    arr = arr.map(function (x) {
      const share = Math.max(0, x[k]) / totalPos * 100;
      const antes = cum; cum += share;
      return Object.assign({}, x, { share: share, cum: Math.min(100, cum), cls: antes < 80 ? 'A' : antes < 95 ? 'B' : 'C' });
    });
    const tot = { fat: 0, prod: 0, tax: 0, direct: 0, lucro: 0, previsto: 0 };
    arr.forEach(x => Object.keys(tot).forEach(z => { tot[z] += x[z]; }));
    const cnt = c => arr.filter(x => x.cls === c).length;
    const somaCls = c => arr.filter(x => x.cls === c).reduce((s, x) => s + Math.max(0, x[k]), 0);
    const alvo = arr.filter(x => x.cls === 'A' && x.fat > 0);
    const ruins = alvo.filter(x => x.margin < (tot.fat ? tot.lucro / tot.fat * 100 : 0) - 5);
    const kpis = [
      kpi('Base selecionada', brl(abc.base === 'fat' ? tot.fat : tot.lucro), null, null, abc.base === 'fat' ? 'faturamento do período' : 'lucro direto do período'),
      kpi('Classe A', cnt('A') + ' ' + (abc.visao === 'cliente' ? 'cliente(s)' : 'projeto(s)'), null, null, pct(somaCls('A') / totalPos * 100) + ' da base'),
      kpi('Classe B', cnt('B') + ' ' + (abc.visao === 'cliente' ? 'cliente(s)' : 'projeto(s)'), null, null, pct(somaCls('B') / totalPos * 100) + ' da base'),
      kpi('Classe C', cnt('C') + ' ' + (abc.visao === 'cliente' ? 'cliente(s)' : 'projeto(s)'), null, null, pct(somaCls('C') / totalPos * 100) + ' da base')
    ].join('');
    const ins = insights([
      ruins.length ? ['warning', ruins.length + ' item(ns) da classe A têm margem mais de 5 p.p. abaixo da média: ' + ruins.slice(0, 3).map(x => esc(x.name)).join(', ') + '.', ''] : null,
      arr.some(x => x.lucro < 0) ? ['danger', arr.filter(x => x.lucro < 0).length + ' item(ns) com lucro direto negativo no período.', ''] : null,
      tot.previsto > 0 ? ['warning', brl(tot.previsto) + ' do faturamento do período é valor confirmado ainda sem NF (marcado com "+prev.").', ''] : null
    ]);
    const w = 900, h = 210, left = 35, base = 170, n = arr.length || 1, step = (w - left - 20) / n;
    const max = Math.max(1, Math.max.apply(null, arr.map(x => Math.max(0, x[k])).concat([1])));
    let bars = '', linha = '', labs = '';
    arr.forEach(function (x, i) {
      const xx = left + i * step + 2, bh = Math.max(0, x[k]) / max * 105;
      const sh = x.cls === 'A' ? '#e5f2e9' : x.cls === 'B' ? '#fff3d6' : '#edf0f2';
      bars += '<rect x="' + xx + '" y="28" width="' + Math.max(0.5, step - 1) + '" height="142" fill="' + sh + '" opacity=".75"/>' +
        '<rect x="' + (xx + step * 0.15) + '" y="' + (base - bh) + '" width="' + (step * 0.7) + '" height="' + bh + '" rx="2" fill="#9db6c4"><title>' + esc(x.name) + ': ' + brl(x[k]) + '</title></rect>';
      linha += (xx + step * 0.5) + ',' + (base - x.cum / 100 * 125) + ' ';
      if (i % Math.ceil(n / 12) === 0) labs += '<text x="' + (xx + step * 0.5) + '" y="187" text-anchor="middle" font-size="8" fill="#64717a">' + (i + 1) + '</text>';
    });
    const pareto = arr.length ? '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '">' +
      [0, 1, 2, 3].map(i => '<line x1="' + left + '" x2="' + w + '" y1="' + (base - i * 40) + '" y2="' + (base - i * 40) + '" stroke="#e8ecef"/>').join('') +
      bars + '<polyline points="' + linha + '" fill="none" stroke="#1f3a4d" stroke-width="2.5" stroke-linejoin="round"/>' + labs +
      '<text x="8" y="18" font-size="9" fill="#64717a">' + (abc.base === 'fat' ? 'Faturamento' : 'Lucro direto') + '</text>' +
      '<text x="' + (w - 5) + '" y="18" text-anchor="end" font-size="9" fill="#64717a">% acumulado</text></svg>' : vazio('Nada faturado no período.');
    const tg = (id, on, txt, attr) => '<button class="toggle' + (on ? ' active' : '') + '" ' + attr + '>' + txt + '</button>';
    const linhas = arr.map(function (x, i) {
      const prev = x.previsto > 0.004;
      return '<tr' + (abc.visao === 'projeto' ? ' data-gx-proj="' + x.id + '"' : (x.projetos && x.projetos.length === 1 ? ' data-gx-proj="' + x.projetos[0] + '"' : '')) + '>' +
        '<td>' + (i + 1) + '</td><td><span class="chip class-' + x.cls.toLowerCase() + '">' + x.cls + '</span></td>' +
        '<td title="' + esc(x.name + (abc.visao === 'projeto' ? ' · ' + x.client : '')) + '">' + esc(x.name) +
          (prev ? ' <span class="chip forecast" title="' + esc('Inclui valor confirmado ainda sem NF: ' + brl(x.previsto)) + '">+prev.</span>' : '') + '</td>' +
        '<td class="num">' + num(x.fat) + '</td><td class="num">' + num(x.prod) + '</td><td class="num">' + num(x.tax) + '</td><td class="num">' + num(x.direct) + '</td>' +
        '<td class="num' + (x.lucro < 0 ? ' negative' : '') + '">' + (x.lucro < 0 ? '⚠ ' : '') + num(x.lucro) + '</td>' +
        '<td class="num' + (x.margin < 0 ? ' negative' : '') + '">' + pct(x.margin) + '</td><td class="num">' + pct(x.share) + '</td><td class="num">' + pct(x.cum) + '</td></tr>';
    }).join('');
    return '<div class="kpi-grid">' + kpis + '</div>' + ins +
      secao('Pareto · participação acumulada', 'A: até 80% · B: 80–95% · C: 95–100%',
        '<div class="section-body">' + pareto + '<div class="legend"><span><i class="dot" style="background:#9db6c4"></i>Valor da base</span><span>— % acumulado</span>' +
        '<span style="background:#e5f2e9;padding:2px 5px">Classe A</span><span style="background:#fff3d6;padding:2px 5px">Classe B</span><span style="background:#edf0f2;padding:2px 5px">Classe C</span></div></div>',
        '<div class="abc-controls no-print"><span class="muted" style="font-size:10px">Base:</span>' +
          tg('', abc.base === 'fat', 'Faturamento', 'data-gx-base="fat"') + tg('', abc.base === 'lucro', 'Lucro direto', 'data-gx-base="lucro"') +
          '<span style="width:7px"></span>' + tg('', abc.visao === 'cliente', 'Por cliente', 'data-gx-visao="cliente"') + tg('', abc.visao === 'projeto', 'Por projeto', 'data-gx-visao="projeto"') + '</div>',
        'gx-mb') +
      secao('Composição do resultado direto', 'Lucro direto = faturamento − produtividade (custos dos serviços) − impostos − custos diretos do projeto · sem rateio de despesas gerais',
        '<div class="table-wrap"><table class="gx-t"><colgroup><col style="width:3%"><col style="width:5%"><col style="width:20%"><col span="5" style="width:9%"><col span="3" style="width:7.33%"></colgroup>' +
        '<thead><tr><th>#</th><th>Classe</th><th>' + (abc.visao === 'cliente' ? 'Cliente' : 'Projeto') + '</th><th class="num">Faturamento</th><th class="num">Produtividade</th><th class="num">Impostos</th><th class="num">Custos dir.</th><th class="num">Lucro direto</th><th class="num">Margem</th><th class="num">% total</th><th class="num">% acum.</th></tr></thead>' +
        '<tbody>' + (linhas || '<tr><td colspan="11">' + vazio('Nada no período.') + '</td></tr>') + '</tbody>' +
        '<tfoot><tr><td colspan="3">TOTAL · ' + arr.length + ' ' + (abc.visao === 'cliente' ? 'clientes' : 'projetos') + '</td><td class="num">' + num(tot.fat) + '</td><td class="num">' + num(tot.prod) +
        '</td><td class="num">' + num(tot.tax) + '</td><td class="num">' + num(tot.direct) + '</td><td class="num">' + num(tot.lucro) + '</td><td class="num">' + pct(tot.fat ? tot.lucro / tot.fat * 100 : 0) +
        '</td><td class="num">100,0%</td><td class="num">100,0%</td></tr></tfoot></table></div>', statusLeg);
  }

  function telaRecebimentos() {
    const p = periodo(), pa = periodoAnterior();
    const rows = faturadoRecebido(p.de, p.ate);
    const soma = (lst, k) => lst.reduce((s, r) => s + r[k], 0);
    const rowsA = faturadoRecebido(pa.de, pa.ate);
    const ag = aging(), agT = ag.reduce((s, v) => s + v, 0);
    const prazos = prazosPorCliente().slice(0, 6);
    const glosaPct = soma(rows, 'bruto') ? soma(rows, 'glosa') / soma(rows, 'bruto') * 100 : 0;
    const kpis = [
      kpi('Faturado bruto', brl(soma(rows, 'bruto')), delta(soma(rows, 'bruto'), soma(rowsA, 'bruto'))),
      kpi('Líquido esperado', brl(soma(rows, 'liq')), delta(soma(rows, 'liq'), soma(rowsA, 'liq')), null, 'bruto − retenções na fonte'),
      kpi('Recebido', brl(soma(rows, 'rec')), delta(soma(rows, 'rec'), soma(rowsA, 'rec')), null, 'das competências do período'),
      kpi('Glosa identificada', brl(soma(rows, 'glosa')), null, null, pct(glosaPct) + ' do bruto')
    ].join('');
    const pior = rows.filter(r => r.bruto > 0).sort((a, b) => b.glosa / b.bruto - a.glosa / a.bruto)[0];
    const ins = insights([
      pior && pior.glosa > 0 ? ['warning', esc(pior.cliente) + ' registra glosa de ' + pct(pior.glosa / pior.bruto * 100) + ' em ' + U.fComp(pior.comp) + '.', ''] : null,
      ag[4] > 0 ? ['danger', brl(ag[4]) + ' permanecem em aberto há mais de 90 dias.', ''] : null,
      prazos.find(x => x.real > x.contrato + 10) ? ['warning', esc(prazos.find(x => x.real > x.contrato + 10).cliente) + ' paga, em média, ' +
        (prazos.find(x => x.real > x.contrato + 10).real - prazos.find(x => x.real > x.contrato + 10).contrato) + ' dias depois do prazo do contrato.', ''] : null
    ]);
    // empilhado dos últimos 6 meses
    const ms = meses(mesAnt(p.ate, 5), p.ate);
    const stk = ms.map(function (m) {
      const r = faturadoRecebido(m, m);
      return [soma(r, 'rec'), soma(r, 'ret'), soma(r, 'aVencer') + soma(r, 'vencido'), soma(r, 'glosa')];
    });
    const mx = Math.max(1, Math.max.apply(null, stk.map(v => v.reduce((s, x) => s + x, 0)))) * 1.1;
    let svg = '';
    const cores = ['#1c6440', '#8ba8b8', '#e0b75e', '#962d22'], nomes = ['Recebido', 'Retido', 'Em aberto', 'Glosa'];
    stk.forEach(function (v, i) {
      const x = 42 + i * 84; let y = 150;
      v.forEach(function (n, j) {
        const bh = n / mx * 125; y -= bh;
        if (bh > 0) svg += '<rect x="' + x + '" y="' + y + '" width="42" height="' + bh + '" fill="' + cores[j] + '" rx="1"><title>' + rotMes(ms[i]) + ' · ' + nomes[j] + ': ' + brl(n) + '</title></rect>';
      });
      svg += '<text x="' + (x + 21) + '" y="168" text-anchor="middle" font-size="9" fill="#64717a">' + rotMes(ms[i]) + '</text>';
    });
    const grafico = '<svg class="chart-svg" viewBox="0 0 580 180">' + [0, 1, 2, 3].map(i => '<line x1="30" x2="560" y1="' + (150 - i * 40) + '" y2="' + (150 - i * 40) + '" stroke="#edf0f2"/>').join('') + svg + '</svg>';
    const mxP = Math.max(60, Math.max.apply(null, prazos.map(x => Math.max(x.real, x.contrato)).concat([1])));
    const termos = prazos.length ? prazos.map(function (x) {
      return '<div class="gx-prazo"><span title="' + esc(x.cliente) + '">' + esc(x.cliente) + '</span><div class="gx-prazo-b"><div style="width:' + (x.real / mxP * 100) + '%;top:0;background:#1f3a4d"></div>' +
        '<div style="width:' + (x.contrato / mxP * 100) + '%;bottom:0;background:#a9c1cd"></div></div><b class="' + (x.real > x.contrato + 5 ? 'negative' : '') + '">' + x.real + ' / ' + x.contrato + ' d</b></div>';
    }).join('') + '<div class="note">Barra escura: prazo real (do fim da competência ao recebimento) · barra clara: prazo do cadastro.</div>' : vazio('Sem recebimentos nos últimos 12 meses.');
    const pc = v => agT ? Math.round(v / agT * 1000) / 10 : 0;
    const agCores = ['#537b91', '#c5a04c', '#b98237', '#b85b43', '#962d22'];
    const agingHtml = '<div class="aging">' + ag.map((v, i) => pc(v) > 0 ? '<div style="width:' + pc(v) + '%;background:' + agCores[i] + '" title="' + brl(v) + '">' + (pc(v) >= 6 ? pct(pc(v)) : '') + '</div>' : '').join('') + '</div>' +
      '<div class="aging-labels">' + ['A vencer', '1–30', '31–60', '61–90', '+90 dias'].map((t, i) => '<span>' + t + '<b' + (i === 4 && ag[4] > 0 ? ' class="negative"' : '') + '>' + brl(ag[i]) + '</b></span>').join('') + '</div>';
    const linhas = rows.map(function (r) {
      const gp = r.bruto ? r.glosa / r.bruto * 100 : 0;
      const ids = Object.keys(r.centros);
      return '<tr' + (ids.length === 1 ? ' data-gx-proj="' + ids[0] + '"' : '') + '><td title="' + esc(r.cliente) + '">' + esc(r.cliente) + ' <span class="muted">· ' + U.fComp(r.comp) + '</span></td>' +
        '<td class="num">' + num(r.bruto) + '</td><td class="num">' + num(r.ret) + '</td><td class="num">' + num(r.liq) + '</td><td class="num">' + num(r.rec) + '</td>' +
        '<td class="num">' + num(r.liq - r.rec) + '</td><td class="num">' + num(r.aVencer) + '</td><td class="num' + (r.vencido > 0 ? ' negative' : '') + '">' + num(r.vencido) + '</td>' +
        '<td class="num' + (gp > 3 ? ' negative' : '') + '">' + num(r.glosa) + ' · ' + pct(gp) + '</td></tr>';
    }).join('');
    return '<div class="kpi-grid">' + kpis + '</div>' + ins +
      '<div class="grid-2">' +
        secao('Composição mensal do faturamento', 'Recebido, retenções, em aberto e glosa · últimos 6 meses', '<div class="section-body">' + grafico +
          '<div class="legend">' + nomes.map((n, i) => '<span><i class="dot" style="background:' + cores[i] + '"></i>' + n + '</span>').join('') + '</div></div>') +
        secao('Prazo médio de recebimento', 'Prazo real x prazo do cadastro · dias', '<div class="section-body">' + termos + '</div>') +
      '</div><div class="grid-even">' +
        secao('Aging do contas a receber', 'Saldo em aberto por faixa de vencimento · todas as competências', '<div class="section-body">' + agingHtml + '</div>', '<b class="strong">' + brl(agT) + '</b>') +
        secao('Conceitos que não se confundem', '', '<div class="section-body"><div class="gx-conceito"><span class="chip forecast">Retenção</span><div class="note"><b>Imposto retido pelo cliente.</b> Reduz o líquido a receber, mas é recolhimento tributário — vira crédito, não perda.</div></div>' +
          '<div class="gx-conceito"><span class="chip critical">Glosa</span><div class="note"><b>Desconto não justificado.</b> O que o cliente pagou a menos do que o líquido esperado (ou a glosa registrada na nota) — sujeito a contestação.</div></div></div>') +
      '</div>' +
      secao('Faturado x recebido · por cliente e competência', 'Retenções na fonte: IR, CSLL, PIS, COFINS, INSS e ISS · notas emitidas (confirmado)',
        '<div class="table-wrap"><table class="gx-t"><colgroup><col style="width:20%"><col span="8" style="width:10%"></colgroup><thead><tr><th>Cliente · competência</th><th class="num">Faturado bruto</th><th class="num">Retenções</th>' +
        '<th class="num">Líquido esperado</th><th class="num">Recebido</th><th class="num">Diferença</th><th class="num">Aberto a vencer</th><th class="num">Aberto vencido</th><th class="num">Glosa · %</th></tr></thead><tbody>' +
        (linhas || '<tr><td colspan="9">' + vazio('Nenhuma nota no período.') + '</td></tr>') + '</tbody><tfoot><tr><td>TOTAL</td><td class="num">' + num(soma(rows, 'bruto')) + '</td><td class="num">' + num(soma(rows, 'ret')) +
        '</td><td class="num">' + num(soma(rows, 'liq')) + '</td><td class="num">' + num(soma(rows, 'rec')) + '</td><td class="num">' + num(soma(rows, 'liq') - soma(rows, 'rec')) + '</td><td class="num">' + num(soma(rows, 'aVencer')) +
        '</td><td class="num">' + num(soma(rows, 'vencido')) + '</td><td class="num">' + num(soma(rows, 'glosa')) + ' · ' + pct(glosaPct) + '</td></tr></tfoot></table></div>', statusLeg);
  }

  function graficoConsumo(ct) {
    if (!ct) return vazio('Selecione um contrato.');
    const ms = meses((ct.ini || U.mesAtual()).slice(0, 7), (ct.fim || U.addMeses(U.hoje(), 12)).slice(0, 7));
    if (!ms.length || !(ct.valor > 0)) return vazio('Contrato sem valor contratado — informe o valor global no cadastro do contrato.');
    const w = 560, h = 175, base = 145, left = 35, step = 500 / Math.max(1, ms.length - 1);
    const y = v => base - Math.min(1.15, v / ct.valor) * 100;
    let ac = 0;
    const hojeC = U.mesAtual();
    const real = [], proj = [];
    ms.forEach(function (m, i) {
      if (m <= hojeC) { ac += ct.porMes[m] || 0; real.push((left + i * step) + ',' + y(ac)); }
      else { if (!proj.length && real.length) proj.push(real[real.length - 1]); ac += ct.ritmo; proj.push((left + i * step) + ',' + y(ac)); }
    });
    const labs = ms.map((m, i) => i % Math.ceil(ms.length / 8) === 0 ? '<text x="' + (left + i * step) + '" y="163" font-size="8" fill="#64717a" text-anchor="middle">' + rotMes(m) + '</text>' : '').join('');
    return '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '"><rect x="' + left + '" y="30" width="500" height="115" fill="#f5f7f8"/>' +
      '<line x1="' + left + '" x2="540" y1="' + y(ct.valor) + '" y2="' + y(ct.valor) + '" stroke="#c18a24" stroke-width="2"/>' +
      '<polyline points="' + real.join(' ') + '" fill="none" stroke="#1f3a4d" stroke-width="2.5"/>' +
      (proj.length > 1 ? '<polyline points="' + proj.join(' ') + '" fill="none" stroke="#1f3a4d" stroke-width="2.5" stroke-dasharray="5 4"/>' : '') + labs +
      '<text x="535" y="' + (y(ct.valor) - 6) + '" text-anchor="end" font-size="9" fill="#7f5c11">Limite contratado · ' + brl(ct.valor) + '</text></svg>';
  }
  function telaContratos() {
    const cts = contratos();
    const ativos = cts.length;
    const valor = cts.reduce((s, c) => s + c.valor, 0), fat = cts.reduce((s, c) => s + c.fat, 0);
    const crit = cts.filter(c => c.nivel === 2).length, aten = cts.filter(c => c.nivel === 1).length;
    const kpis = [
      kpi('Contratos ativos', String(ativos), null, null, 'com clientes'),
      kpi('Valor contratado', brl(valor), null, null, cts.some(c => c.valorEstimado) ? 'parte estimada pelo valor mensal' : 'soma dos contratos'),
      kpi('Consumo acumulado', pct(valor ? fat / valor * 100 : 0), null, null, brl(fat) + ' faturados'),
      kpi('Contratos em alerta', String(crit + aten), null, null, crit + ' crítico(s) / ' + aten + ' atenção')
    ].join('');
    const ins = insights([
      cts.filter(c => c.alertas.some(x => /esgota/.test(x[1]))).length ? ['danger', cts.filter(c => c.alertas.some(x => /esgota/.test(x[1]))).length + ' contrato(s) têm projeção de esgotamento antes do fim da vigência.', ''] : null,
      cts.filter(c => c.dias !== null && c.dias < 0).length ? ['danger', cts.filter(c => c.dias !== null && c.dias < 0).length + ' contrato(s) com vigência vencida e ainda ativos — renove ou encerre no módulo Contratos.', ''] : null,
      cts.filter(c => c.reajPend).length ? ['warning', cts.filter(c => c.reajPend).length + ' reajuste(s) pendentes após a data-base.', ''] : null,
      cts.filter(c => c.dias !== null && c.dias >= 0 && c.dias < 90).length ? ['warning', cts.filter(c => c.dias !== null && c.dias >= 0 && c.dias < 90).map(c => esc(c.cliente)).slice(0, 2).join(', ') + ' vence(m) em menos de 90 dias.', ''] : null,
      cts.some(c => c.valorEstimado) ? ['warning', 'Contrato sem valor global cadastrado usa valor mensal × meses de vigência — confira no módulo Contratos.', ''] : null
    ]);
    if (contratoSel >= cts.length) contratoSel = 0;
    const sel = cts[contratoSel];
    const linhas = cts.map(function (c, i) {
      const al = c.alertas[0];
      return '<tr data-gx-ct="' + i + '"' + (i === contratoSel ? ' class="gx-sel"' : '') + '><td><b>' + esc(c.numero) + '</b></td><td title="' + esc(c.cliente) + '">' + esc(c.cliente) + '</td><td title="' + esc(c.projeto) + '">' + esc(c.projeto) + '</td>' +
        '<td title="' + (c.ini ? U.fData(c.ini) : '—') + ' a ' + (c.fim ? U.fData(c.fim) : 'indeterminado') + '">' + curta(c.ini) + ' – ' + (c.fim ? curta(c.fim) : 'indeterm.') + '</td><td class="num' + (c.dias !== null && c.dias < 90 ? ' negative' : '') + '">' + (c.dias === null ? '—' : c.dias) + '</td>' +
        '<td class="num"' + (c.valorEstimado ? ' title="estimado: valor mensal × meses"' : '') + '>' + num(c.valor) + (c.valorEstimado ? '*' : '') + '</td><td class="num">' + num(c.fat) + '</td><td class="num' + (c.saldo < 0 ? ' negative' : '') + '">' + num(c.saldo) + '</td>' +
        '<td><div class="gx-prog"><div class="progress ' + (c.consumo > 95 ? 'critical' : c.consumo > 90 ? 'high' : '') + '"><span style="width:' + Math.min(100, c.consumo) + '%"></span></div><b>' + pct(c.consumo) + '</b></div></td>' +
        '<td>' + (c.esgota ? U.fComp(c.esgota) : '—') + '</td><td>' + (c.reajuste === '—' ? '<span class="muted">—</span>' : '<span class="chip ' + (c.reajPend ? 'pending' : 'applied') + '">' + esc(c.reajuste) + '</span>') + '</td>' +
        '<td><span class="chip ' + (c.nivel === 2 ? 'critical' : c.nivel ? 'attention' : 'confirmed') + '" title="' + esc(c.alertas.map(a => a[1]).join(' · ')) + '">' +
        esc(al ? (c.nivel === 2 ? 'Crítico' : 'Atenção') : (c.renovacao || 'Regular')) + '</span></td></tr>';
    }).join('');
    return '<div class="kpi-grid">' + kpis + '</div>' + ins +
      secao('Consumo e vigência dos contratos', 'Ordenação: criticidade, esgotamento projetado e vencimento · * valor estimado pelo valor mensal',
        '<div class="table-wrap"><table class="gx-t"><colgroup><col style="width:8%"><col style="width:11%"><col style="width:10%"><col style="width:10%"><col style="width:5%"><col span="3" style="width:9%"><col style="width:9%"><col style="width:6%"><col style="width:7%"><col style="width:7%"></colgroup>' +
        '<thead><tr><th>Nº contrato</th><th>Cliente</th><th>Projeto</th><th>Vigência</th><th class="num">Dias</th><th class="num">Contratado</th><th class="num">Faturado</th><th class="num">Saldo</th><th>% consumido</th><th>Esgota em</th><th>Reajuste</th><th>Alerta</th></tr></thead>' +
        '<tbody>' + (linhas || '<tr><td colspan="12">' + vazio('Nenhum contrato com cliente cadastrado. Cadastre em Contratos › Com clientes (a faturar), com vigência e valor.') + '</td></tr>') + '</tbody></table></div>',
        '<div class="legend-status"><span class="chip critical">Crítico</span><span class="chip attention">Atenção</span><span class="chip confirmed">Regular</span></div>', 'gx-mb') +
      '<div class="grid-even">' +
        secao('Contrato selecionado · consumo acumulado', sel ? esc(sel.numero + ' · ' + sel.projeto + ' · ' + sel.cliente) : '', '<div class="section-body">' + graficoConsumo(sel) +
          '<div class="legend"><span><i class="dot" style="background:#1f3a4d"></i>Faturado acumulado</span><span>┄┄ Projeção pelo ritmo médio</span><span><i class="dot" style="background:#c18a24"></i>Limite contratado</span></div></div>',
          sel ? '<span class="chip ' + (sel.nivel === 2 ? 'critical' : sel.nivel ? 'attention' : 'confirmed') + '">' + (sel.nivel === 2 ? 'Projeção crítica' : sel.nivel ? 'Atenção' : 'Regular') + '</span>' : '') +
        secao('Regras de alerta automático', '', '<div class="section-body note gx-regras"><div><span class="chip critical">Crítico</span> Saldo esgota antes do fim da vigência.</div><div><span class="chip attention">Atenção</span> Consumo superior a 90% do valor contratado.</div>' +
          '<div><span class="chip attention">Atenção</span> Vencimento em menos de 90 dias sem renovação.</div><div><span class="chip attention">Atenção</span> Data-base vencida e reajuste não aplicado.</div></div>') +
      '</div>';
  }

  function telaFluxo() {
    const fl = fluxo13();
    const sem = fl.semanas;
    const minimo = fl.minimo || 0;
    const menor = sem.reduce((m, s) => s.saldoFim < m.saldoFim ? s : m, sem[0]);
    const kpis = [
      kpi('Saldo inicial', brl(fl.saldoInicial), null, null, 'Posição em ' + U.fData(U.hoje())),
      kpi('Menor saldo', brl(menor.saldoFim), null, null, 'Semana ' + menor.n),
      kpi('Saldo final projetado', brl(sem[12].saldoFim), delta(sem[12].saldoFim, fl.saldoInicial), null, 'no horizonte de 13 semanas'),
      kpi('Saldo mínimo', brl(minimo), null, null, S.pode('admin') ? 'clique para definir' : 'parâmetro financeiro')
    ].join('');
    const abaixo = sem.filter(s => s.saldoFim < minimo);
    const ins = insights([
      abaixo.length ? ['danger', 'Semana ' + menor.n + ' cai para ' + brl(menor.saldoFim) + (minimo ? ', abaixo do mínimo de ' + brl(minimo) : '') + '.', ''] : null,
      sem.some(s => s.saldoFim < 0) ? ['danger', 'Saldo negativo projetado a partir da semana ' + sem.find(s => s.saldoFim < 0).n + '.', ''] : null,
      abaixo.length ? ['warning', 'Reforce a cobrança dos recebimentos previstos para as semanas ' + abaixo.slice(0, 3).map(s => s.n).join(', ') + '.', ''] : null,
      !minimo ? ['warning', 'Saldo mínimo não definido — os alertas de semana crítica dependem dele.', ''] : null
    ]);
    const cats = [['ENTRADAS', [['Recebimentos confirmados', 'rec_conf', 1], ['Recebimentos previstos', 'rec_prev', 1]]],
      ['SAÍDAS', [['Médicos · produtividade', 'medicos', -1], ['Impostos', 'impostos', -1], ['Pessoal', 'folha', -1], ['Fornecedores', 'fornecedores', -1], ['Outros', 'outros', -1]]]];
    let html = '<thead><tr><th>Movimentação</th>' + sem.map(s => '<th><span class="week-head">S' + s.n + '</span><span class="week-date">' + s.ini.slice(8) + '/' + s.ini.slice(5, 7) + '–' + s.fim.slice(8) + '/' + s.fim.slice(5, 7) + '</span></th>').join('') + '<th>Total</th></tr></thead><tbody>';
    html += '<tr><td><b>Saldo inicial</b></td>' + sem.map(s => '<td title="' + brl(s.saldoIni) + '">' + mil(s.saldoIni) + '</td>').join('') + '<td title="' + brl(fl.saldoInicial) + '">' + mil(fl.saldoInicial) + '</td></tr>';
    cats.forEach(function (g) {
      html += '<tr class="group-row"><td colspan="15">' + g[0] + '</td></tr>';
      g[1].forEach(function (r) {
        const tot = sem.reduce((s, x) => s + (x.cat[r[1]] || 0), 0);
        html += '<tr><td>' + r[0] + '</td>' + sem.map(function (x) {
          const v = (x.cat[r[1]] || 0) * r[2], pv = x.prev[r[1]] || 0;
          const prev = Math.abs(v) > 0 && pv >= Math.abs(v) / 2;
          return '<td class="' + (prev ? 'forecast-cell' : '') + '" title="' + brl(v) + (pv ? ' · previsto ' + brl(pv) : '') + '"><span class="cell-val">' + (v ? mil(v) : '·') + '</span></td>';
        }).join('') + '<td title="' + brl(tot * r[2]) + '">' + mil(tot * r[2]) + '</td></tr>';
      });
    });
    html += '<tr class="total-row"><td>Saldo final</td>' + sem.map(s => '<td class="' + (s.saldoFim < minimo ? 'low' : '') + '" title="' + brl(s.saldoFim) + '">' + mil(s.saldoFim) + '</td>').join('') + '<td title="' + brl(sem[12].saldoFim) + '">' + mil(sem[12].saldoFim) + '</td></tr>';
    if (minimo) html += '<tr><td>Saldo mínimo</td>' + sem.map(() => '<td title="' + brl(minimo) + '">' + mil(minimo) + '</td>').join('') + '<td>' + mil(minimo) + '</td></tr>';
    html += '</tbody>';
    const vals = sem.map(s => s.saldoFim).concat([minimo, fl.saldoInicial]);
    const mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals), rng = (mx - mn) || 1;
    const lo = mn - rng * 0.1, hi = mx + rng * 0.1;
    const y = v => 155 - (v - lo) / (hi - lo) * 120;
    const pts = sem.map((s, i) => (35 + i * 43) + ',' + y(s.saldoFim)).join(' ');
    const grafico = '<svg class="chart-svg" viewBox="0 0 600 190">' +
      (minimo ? '<rect x="35" y="' + y(minimo) + '" width="540" height="' + Math.max(0, 155 - y(minimo)) + '" fill="#faeae8" opacity=".65"/><line x1="35" x2="575" y1="' + y(minimo) + '" y2="' + y(minimo) + '" stroke="#962d22" stroke-dasharray="5 4" stroke-width="1.5"/>' : '') +
      '<polyline points="' + pts + '" fill="none" stroke="#1f3a4d" stroke-width="2.5" stroke-linejoin="round"/>' +
      sem.map((s, i) => '<circle cx="' + (35 + i * 43) + '" cy="' + y(s.saldoFim) + '" r="3.5" fill="' + (s.saldoFim < minimo ? '#962d22' : '#1f3a4d') + '"><title>S' + s.n + ': ' + brl(s.saldoFim) + '</title></circle>').join('') +
      sem.map((s, i) => i % 2 === 0 ? '<text x="' + (35 + i * 43) + '" y="176" text-anchor="middle" font-size="8" fill="#64717a">S' + s.n + '</text>' : '').join('') + '</svg>';
    const cob = minimo ? Math.max(0, Math.min(100, menor.saldoFim / minimo * 100)) : 100;
    return '<div class="kpi-grid">' + kpis + '</div>' + ins +
      secao('Fluxo de caixa projetado · 13 semanas', 'Valores em R$ mil · passe o mouse para ver o valor exato · ' +
          (venc.sem ? (venc.sel.length ? 'só os vencidos escolhidos entram, na 1ª semana' : 'vencidos desconsiderados') : 'vencidos entram na 1ª semana') +
          ' · a produtividade acompanha a data prevista do recebimento',
        '<div class="gx-venc no-print"><label class="gx-chk"><input type="checkbox" id="gx-sem-venc"' + (venc.sem ? ' checked' : '') + '> Desconsiderar vencidos</label>' +
          (venc.sem ? '<button class="btn small" id="gx-venc-escolher">Escolher vencidos a considerar' + (venc.sel.length ? ' (' + venc.sel.length + ' marcados)' : '') + '</button>' : '') + '</div>' +
        '<div class="table-wrap"><table class="flow-table gx-t">' + html + '</table></div>',
        '<div class="legend-status"><span class="chip confirmed">Confirmado · normal</span><span class="chip forecast">Previsto · itálico</span></div>', 'gx-mb') +
      '<div class="grid-even">' +
        secao('Evolução do saldo final', minimo ? 'Linha de saldo mínimo: ' + brl(minimo) : 'Saldo mínimo não definido',
          '<div class="section-body">' + grafico + '<div class="legend"><span><i class="dot" style="background:#1f3a4d"></i>Saldo final</span><span><i class="dot" style="background:#962d22"></i>Abaixo do mínimo</span></div></div>') +
        secao('Semana de menor saldo', '', '<div class="section-body"><div class="gx-grande' + (menor.saldoFim < minimo ? ' negative' : '') + '">' + brl(menor.saldoFim) + '</div>' +
          '<div class="note">' + U.fData(menor.ini) + ' a ' + U.fData(menor.fim) + (minimo ? ' · ' + (menor.saldoFim < minimo ? brl(minimo - menor.saldoFim) + ' abaixo' : brl(menor.saldoFim - minimo) + ' acima') + ' do mínimo definido.' : '.') + '</div>' +
          (minimo ? '<div class="progress ' + (cob < 100 ? 'critical' : '') + '" style="height:9px;margin:14px 0 7px"><span style="width:' + cob + '%"></span></div><div class="note">Cobertura de ' + pct(cob) + ' do saldo mínimo.</div>' : '') +
          (S.pode('admin') ? '<div class="gx-minimo no-print"><label>Saldo mínimo (R$)</label><input id="gx-minimo" inputmode="decimal" value="' + num(minimo) + '"><button class="btn small" id="gx-minimo-ok">Gravar</button></div>' : '') +
          '</div>', '<span class="chip ' + (menor.saldoFim < minimo ? 'critical' : 'confirmed') + '">Semana ' + menor.n + '</span>') +
      '</div>';
  }

  /* v366: DETALHE COM VISÃO GLOBAL. Sem projeto escolhido, a tela
     mostra o recorte inteiro (todas as empresas, um CNPJ, um cliente)
     com o detalhamento clicável por empresa, cliente e projeto. Antes
     abria sempre no maior projeto, e "Todos" mostrava um só. */
  const nomeEmpresa = id => { const e = (D.empresas || []).find(x => x.id === id); return e ? (e.apelido || e.nome) : id; };
  /* Parte da nota que cabe ao recorte: a nota única do grupo (GHC)
     é dividida pelo valor de cada setor no rateio. */
  function fracaoNota(r, ids) {
    const rat = (r.rateio_centros || []).filter(x => x && x.centro);
    if (rat.length) {
      const tot = rat.reduce((t, x) => t + (Number(x.valor) || 0), 0);
      const dentro = rat.filter(x => ids[x.centro]);
      if (!dentro.length) return 0;
      if (!(tot > 0)) return dentro.length / rat.length;
      return dentro.reduce((t, x) => t + (Number(x.valor) || 0), 0) / tot;
    }
    return ids[r.centro] ? 1 : 0;
  }
  /* v370: NOTA ÚNICA DE GRUPO COM RATEIO A DEFINIR. Enquanto ninguém
     reparte a nota entre os setores (Faturamento › Cobertura), ela fica
     inteira num setor e os outros aparecem com faturamento zero. O
     gerencial não inventa a divisão — avisa, com o caminho. */
  function notasSemRateio(de, ate, ids) {
    return S.contasReceber().filter(function (r) {
      if (!NOTA(r) || !r.competencia || r.competencia < de || r.competencia > ate) return false;
      if (!S.rateioAFazer || !S.rateioAFazer(r)) return false;
      return D.centros.some(c => c.grupo_faturamento === r.grupo_faturamento && ids[c.id]) || ids[r.centro];
    });
  }
  function avisoSemRateio(lista) {
    if (!lista.length) return null;
    const grupos = {};
    lista.forEach(r => { (grupos[r.grupo_faturamento] = grupos[r.grupo_faturamento] || []).push('NF ' + (r.numero || '—') + ' (' + U.fComp(r.competencia) + ', ' + brl(r.valor_bruto) + ')'); });
    return Object.keys(grupos).map(g => 'Nota única do grupo ' + g + ' sem o valor de cada setor: ' + grupos[g].join(', ') +
      '. Ela está inteira em um setor e os outros aparecem com faturamento zero — reparta em Faturamento › Cobertura, na competência da nota, abrindo o grupo.');
  }
  const centrosSemRateio = lista => { const o = {}; lista.forEach(r => D.centros.forEach(c => { if (c.grupo_faturamento === r.grupo_faturamento) o[c.id] = true; })); return o; };
  function telaProjeto() {
    if (f.projeto) return blocoRecorte([f.projeto], { unico: f.projeto });
    const lista = projetos();
    if (!lista.length) return vazio('Nenhum projeto neste recorte.');
    const p = periodo();
    const proj = porProjeto(p.de, p.ate);
    const idsT = {}; lista.forEach(c => { idsT[c.id] = true; });
    const semRat = centrosSemRateio(notasSemRateio(p.de, p.ate, idsT));
    let titulo, eyebrow, sub;
    if (f.cliente) {
      eyebrow = 'Visão analítica · cliente'; titulo = 'Cliente · ' + nomeCliente(f.cliente);
      sub = lista.length + ' projeto(s)' + (f.empresa ? ' · ' + nomeEmpresa(f.empresa) : ' · todas as empresas');
    } else if (f.empresa) {
      const e = (D.empresas || []).find(x => x.id === f.empresa) || {};
      eyebrow = 'Visão analítica · empresa'; titulo = 'Empresa · ' + nomeEmpresa(f.empresa);
      sub = (e.cnpj ? 'CNPJ ' + e.cnpj + ' · ' : '') + lista.length + ' projeto(s)';
    } else {
      eyebrow = 'Visão analítica · consolidado'; titulo = 'Visão global · todas as empresas';
      sub = lista.length + ' projetos · ' + (D.empresas || []).filter(e => e.ativo !== false).length + ' CNPJs';
    }
    /* Tabela de detalhamento: cada linha leva ao nível de baixo. */
    const soma = (rows, chave, nome) => {
      const g = {};
      rows.forEach(function (x) {
        const k = chave(x);
        const a = g[k] = g[k] || { id: k, name: nome(k, x), fat: 0, tax: 0, prod: 0, direct: 0, lucro: 0, previsto: 0, n: 0 };
        ['fat', 'tax', 'prod', 'direct', 'lucro', 'previsto'].forEach(c => { a[c] += x[c]; });
        a.n++;
      });
      return Object.keys(g).map(k => g[k]).sort((a, b) => b.fat - a.fat);
    };
    const tabela = (tit, rows, attr, rotN) => {
      if (!rows.length) return '';
      const tot = rows.reduce((t, x) => { ['fat', 'prod', 'tax', 'direct', 'lucro'].forEach(c => { t[c] += x[c]; }); return t; }, { fat: 0, prod: 0, tax: 0, direct: 0, lucro: 0 });
      const linha = (x, cls, a) => '<tr' + (cls ? ' class="' + cls + '"' : '') + (a || '') + '><td title="' + esc(x.name) + '">' + esc(x.name) +
        (x.previsto > 0.004 ? ' <span class="chip forecast" title="inclui valor confirmado ainda sem NF: ' + brl(x.previsto) + '">+ prev. sem NF</span>' : '') +
        (semRat[x.id] ? ' <span class="chip critical" title="nota única do grupo sem o valor de cada setor">rateio a definir</span>' : '') + '</td>' +
        (rotN ? '<td class="num">' + (x.n === undefined ? '' : x.n) + '</td>' : '') +
        ['fat', 'prod', 'tax', 'direct', 'lucro'].map(c => '<td class="num' + (c === 'lucro' && x[c] < 0 ? ' negative' : '') + '">' + num(x[c]) + '</td>').join('') +
        '<td class="num">' + (x.fat ? pct(x.lucro / x.fat * 100) : '—') + '</td></tr>';
      return secao(tit, 'Clique na linha para abrir o detalhe', '<div class="section-body"><table class="gx-t gx-det"><colgroup><col style="width:' + (rotN ? 24 : 30) + '%">' +
        (rotN ? '<col style="width:6%">' : '') + '<col style="width:12%"><col style="width:12%"><col style="width:11%"><col style="width:11%"><col style="width:12%"><col style="width:12%"></colgroup>' +
        '<thead><tr><th>' + tit.split(' · ')[0].replace('Por ', '') + '</th>' + (rotN ? '<th class="num">' + rotN + '</th>' : '') +
        '<th class="num">Faturamento</th><th class="num">Produtividade</th><th class="num">Impostos</th><th class="num">Custos diretos</th><th class="num">Lucro direto</th><th class="num">Margem</th></tr></thead><tbody>' +
        rows.map(x => linha(x, '', ' ' + attr + '="' + esc(x.id) + '"')).join('') + '</tbody>' +
        '<tfoot>' + linha(Object.assign({ name: 'Total', previsto: 0 }, tot, { n: undefined }), 'gx-forte') + '</tfoot></table></div>', '', 'gx-largo');
    };
    let det = '';
    if (!f.empresa && !f.cliente) det += tabela('Por empresa (CNPJ)', soma(proj, x => empresaDe(D.centro(x.id)), k => nomeEmpresa(k)), 'data-gx-emp', 'Proj.');
    if (!f.cliente) det += tabela('Por cliente', soma(proj, x => x.clienteId || '—', (k, x) => x.client), 'data-gx-cli', 'Proj.');
    det += tabela('Por projeto', proj.slice().sort((a, b) => b.fat - a.fat), 'data-gx-proj-sel', '');
    return blocoRecorte(lista.map(c => c.id), { titulo: titulo, eyebrow: eyebrow, sub: sub }) + det;
  }
  /* Gaveta (Curva ABC etc.): um projeto só. */
  function blocoProjeto(id, gaveta) { return blocoRecorte([id], { unico: id, gaveta: gaveta }); }
  function blocoRecorte(idsLista, o) {
    o = o || {};
    const unico = o.unico || null, gaveta = !!o.gaveta;
    const id = unico;
    const ids = {}; idsLista.forEach(x => { ids[x] = true; });
    const c = unico ? (D.centro(unico) || {}) : {};
    const p = periodo();
    const de12 = p.de;
    const r12 = dre(de12, p.ate, idsLista.length ? idsLista : ['__nenhum__']) || { fat: 0, prod: 0, tax: 0, direct: 0, lucro: 0, porMes: {}, semNf: 0 };
    const nMeses = meses(de12, p.ate).length;
    const ms = meses(nMeses < 6 ? mesAnt(p.ate, 5) : de12, p.ate);
    const rotPer = nMeses === 1 ? U.fComp(p.ate) : U.fComp(de12) + ' a ' + U.fComp(p.ate);
    const fat = [], rec = [];
    const notas = S.contasReceber().filter(r => NOTA(r) && fracaoNota(r, ids) > 0);
    ms.forEach(function (m) {
      let a = 0, b = 0;
      notas.forEach(function (r) { if (r.competencia === m) { const fr = fracaoNota(r, ids); const l = linhaReceber(r); a += l.bruto * fr; b += l.rec * fr; } });
      fat.push(a); rec.push(b);
    });
    const ct = unico ? contratos().find(x => (x.c.itens || []).some(i => i.centro === id)) : null;
    const pr = r12.fat ? r12.prod / r12.fat * 100 : 0;
    const margem = r12.fat ? r12.lucro / r12.fat * 100 : 0;
    const k = '<div class="kpi-grid">' + [
      kpi('Faturamento · período', brl(r12.fat), null, ms.map(m => (r12.porMes[m] || {}).fat || 0).slice(-7), rotPer + (r12.semNf > 0.004 ? ' · ' + brl(r12.semNf) + ' sem NF' : '')),
      kpi('Lucro direto', brl(r12.lucro), null, ms.map(m => (r12.porMes[m] || {}).lucro || 0).slice(-7), 'sem rateio'),
      kpi('Margem direta', pct(margem), null, null, rotPer),
      kpi('Custo médico / fat.', pct(pr), null, null, rotPer)
    ].join('') + '</div>';
    const linhaDre = (t, v, forte) => '<tr' + (forte ? ' class="gx-forte"' : '') + '><td>' + t + '</td><td class="num' + (forte ? (v < 0 ? ' negative' : ' positive') : '') + '">' + num(v) + '</td><td class="num">' + (r12.fat ? pct(v / r12.fat * 100) : '—') + '</td></tr>';
    const dreHtml = '<table class="gx-t"><colgroup><col style="width:52%"><col style="width:26%"><col style="width:22%"></colgroup><thead><tr><th>Indicador</th><th class="num">Valor</th><th class="num">% receita</th></tr></thead><tbody>' +
      (r12.semNf > 0.004
        ? linhaDre('Faturamento', r12.fat) +
          '<tr class="gx-sub"><td>&nbsp;&nbsp;↳ com NF emitida</td><td class="num">' + num(r12.fat - r12.semNf) + '</td><td class="num">' + (r12.fat ? pct((r12.fat - r12.semNf) / r12.fat * 100) : '—') + '</td></tr>' +
          '<tr class="gx-sub gx-prev"><td>&nbsp;&nbsp;↳ confirmado, sem NF <span class="chip forecast">previsto</span></td><td class="num">' + num(r12.semNf) + '</td><td class="num">' + (r12.fat ? pct(r12.semNf / r12.fat * 100) : '—') + '</td></tr>'
        : linhaDre('Faturamento', r12.fat)) + linhaDre('(−) Produtividade médica', r12.prod) + linhaDre('(−) Impostos sobre faturamento', r12.tax) +
      linhaDre('(−) Custos diretos', r12.direct) + linhaDre('<b>Lucro direto</b>', r12.lucro, true) + '</tbody></table><div class="note" style="margin-top:8px">Despesas gerais e administrativas não rateadas neste demonstrativo.</div>';
    const ctHtml = ct ? '<div class="drawer-kpis"><div><b>' + brl(ct.valor) + '</b><small>Valor contratado' + (ct.valorEstimado ? ' (estimado)' : '') + '</small></div><div><b>' + brl(ct.fat) +
      '</b><small>Faturado acumulado</small></div><div><b class="' + (ct.saldo < 0 ? 'negative' : '') + '">' + brl(ct.saldo) + '</b><small>Saldo disponível</small></div></div>' +
      '<div class="progress ' + (ct.consumo > 90 ? 'critical' : '') + '" style="height:9px;margin:15px 0 7px"><span style="width:' + Math.min(100, ct.consumo) + '%"></span></div>' +
      '<div class="note">' + pct(ct.consumo) + ' consumido · ritmo médio de ' + brl(ct.ritmo) + '/mês' + (ct.esgota ? ' · esgotamento estimado em ' + U.fComp(ct.esgota) : '') + '.</div>'
      : vazio('Sem contrato com cliente cadastrado para este projeto.');
    const alertas = [];
    if (ct) ct.alertas.forEach(a => alertas.push(a));
    if (margem < 0) alertas.push(['critical', 'Lucro direto negativo em ' + rotPer + '.']);
    const aberto = notas.filter(r => !quitada(r)).reduce((s, r) => s + linhaReceber(r).vencido * fracaoNota(r, ids), 0);
    if (aberto > 0) alertas.push(['attention', brl(aberto) + ' vencidos a receber ' + (unico ? 'deste projeto' : 'neste recorte') + '.']);
    (avisoSemRateio(notasSemRateio(p.de, p.ate, ids)) || []).forEach(t => alertas.unshift(['critical', t]));
    if (!unico) {
      const neg = porProjeto(p.de, p.ate).filter(x => ids[x.id] && x.lucro < 0).sort((a, b) => a.lucro - b.lucro);
      neg.slice(0, 5).forEach(x => alertas.push(['critical', x.name + ': lucro direto de ' + brl(x.lucro) + ' em ' + rotPer + '.']));
      if (neg.length > 5) alertas.push(['critical', 'e mais ' + (neg.length - 5) + ' projeto(s) com lucro direto negativo.']);
    }
    const alHtml = alertas.length ? alertas.map(a => '<div><span class="chip ' + a[0] + '">' + (a[0] === 'critical' ? 'Crítico' : 'Atenção') + '</span> ' + esc(a[1]) + '</div>').join('') : '<div class="note">Nenhum alerta ' + (unico ? 'para este projeto' : 'neste recorte') + '.</div>';
    /* Caminho de volta: global › empresa › cliente › projeto */
    const migalha = [];
    if (f.empresa || f.cliente || f.projeto) migalha.push('<a href="#" data-gx-subir="global">Visão global</a>');
    if (f.empresa && (f.cliente || f.projeto)) migalha.push('<a href="#" data-gx-subir="empresa">' + esc(nomeEmpresa(f.empresa)) + '</a>');
    if (f.cliente && f.projeto) migalha.push('<a href="#" data-gx-subir="cliente">' + esc(nomeCliente(f.cliente)) + '</a>');
    const cab = '<div class="page-head" style="margin-top:2px"><div>' +
      (migalha.length ? '<div class="gx-migalha">← ' + migalha.join(' › ') + '</div>' : '') +
      (unico
        ? '<div class="eyebrow">Visão analítica · unidade econômica</div><h1>Projeto · ' + esc(c.curto || c.nome || '') + '</h1>' +
          '<div class="subtitle">' + esc(nomeCliente(c.cliente)) + (ct ? ' · Contrato ' + esc(ct.numero) : '') + ' · ' + esc(nomeEmpresa(empresaDe(c))) + '</div>'
        : '<div class="eyebrow">' + esc(o.eyebrow || '') + '</div><h1>' + esc(o.titulo || '') + '</h1><div class="subtitle">' + esc(o.sub || '') + '</div>') +
      '</div></div>';
    return (gaveta ? '' : cab) + k +
      '<div class="grid-even">' +
        secao('DRE direto · ' + rotPer, 'Sem rateio de despesas administrativas e gerais', '<div class="section-body">' + dreHtml + '</div>') +
        secao('Faturado x recebido', 'Por competência · notas emitidas' + (nMeses < 6 ? ' · últimos 6 meses para contexto' : ''), '<div class="section-body">' + graficoBarrasLinha(fat, rec, ms.map(rotMes)) +
          '<div class="legend"><span><i class="dot" style="background:#9bb2bf"></i>Faturado</span><span><i class="dot" style="background:#1f3a4d"></i>Recebido</span></div></div>') +
      '</div><div class="grid-even">' +
        (!unico ? secao('Alertas e providências', '', '<div class="section-body note gx-regras">' + alHtml + '</div>') + '</div>' : secao('Contrato · consumo e vigência', ct ? 'Início: ' + (ct.ini ? U.fData(ct.ini) : '—') + ' · Fim: ' + (ct.fim ? U.fData(ct.fim) : 'indeterminado') : '', '<div class="section-body">' + ctHtml + '</div>') +
        secao('Alertas e providências', '', '<div class="section-body note gx-regras">' + alHtml + '</div>') +
      '</div>');
  }

  /* ── COMPARATIVO (v368) ──────────────────────────────────
     O resultado global da empresa (ou do CNPJ do filtro) e, ao lado,
     os clientes e projetos que a pessoa escolher, com quanto cada um
     representa do global. A soma da seleção não conta duas vezes um
     projeto escolhido junto com o cliente dele. */
  function projetosDaEmpresa() {
    return D.centros.filter(c => c.tipo === 'projeto' && (!f.empresa || empresaDe(c) === f.empresa));
  }
  function idsDoItem(k) {
    const base = projetosDaEmpresa();
    if (k.slice(0, 2) === 'c:') return base.filter(c => (c.cliente || '—') === k.slice(2)).map(c => c.id);
    return base.filter(c => c.id === k.slice(2)).map(c => c.id);
  }
  function nomeDoItem(k) {
    if (k.slice(0, 2) === 'c:') return 'Cliente · ' + nomeCliente(k.slice(2));
    const c = D.centro(k.slice(2)) || {};
    return c.curto || c.nome || k.slice(2);
  }
  function resultadoDe(ids, de, ate) {
    const r = ids.length ? dre(de, ate, ids) : null;
    return r || { fat: 0, prod: 0, direct: 0, tax: 0, lucro: 0, semNf: 0 };
  }
  function telaComparar() {
    const p = periodo();
    const todos = projetosDaEmpresa().map(c => c.id);
    const g = resultadoDe(todos, p.de, p.ate);
    cmp.sel = cmp.sel.filter(k => idsDoItem(k).length);
    const itens = cmp.sel.map(k => ({ k: k, nome: nomeDoItem(k), r: resultadoDe(idsDoItem(k), p.de, p.ate), n: idsDoItem(k).length }));
    const uniao = Array.from(new Set([].concat.apply([], cmp.sel.map(idsDoItem))));
    const selR = resultadoDe(uniao, p.de, p.ate);
    const resto = {}; ['fat', 'prod', 'direct', 'tax', 'lucro', 'semNf'].forEach(x => { resto[x] = (g[x] || 0) - (selR[x] || 0); });
    /* Participação: sobre base negativa ou zero a porcentagem perde o
       sentido (um projeto lucrativo sairia negativo) — mostra "—". */
    const part = (v, t) => {
      if (!(t > 0.004)) return '—';
      const x = v / t * 100;
      return pct(Math.abs(x) < 0.05 ? 0 : x);
    };
    const COLS = [['fat', 'Faturamento'], ['prod', 'Produtividade'], ['direct', 'Custos diretos'], ['tax', 'Impostos'], ['lucro', 'Lucro direto']];
    const linha = (nome, r, cls, k, sub) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td title="' + esc(nome) + '">' + esc(nome) +
        (sub ? '<div class="sub">' + sub + '</div>' : '') +
        (r.semNf > 0.004 ? ' <span class="chip forecast" title="inclui ' + brl(r.semNf) + ' confirmado sem NF">+ prev. sem NF</span>' : '') + '</td>' +
      COLS.map(c => '<td class="num' + (c[0] === 'lucro' && r.lucro < 0 ? ' negative' : '') + '">' + num(r[c[0]]) + '</td>').join('') +
      '<td class="num">' + (r.fat ? pct(r.lucro / r.fat * 100) : '—') + '</td>' +
      '<td class="num">' + part(r.fat, g.fat) + '</td><td class="num">' + part(r.lucro, g.lucro) + '</td>' +
      '<td class="acoes">' + (k ? '<button class="btn-sm" data-gx-cmp-tira="' + esc(k) + '" title="Tirar da comparação">×</button>' : '') + '</td></tr>';
    const cab = '<thead><tr><th>Recorte</th>' + COLS.map(c => '<th class="num">' + c[1] + '</th>').join('') +
      '<th class="num">Margem</th><th class="num">% do fat. global</th><th class="num">% do lucro global</th><th></th></tr></thead>';
    const cols = '<colgroup><col style="width:22%"><col style="width:9.5%"><col style="width:9.5%"><col style="width:9%"><col style="width:9%"><col style="width:9.5%"><col style="width:7%"><col style="width:8.5%"><col style="width:8.5%"><col style="width:4%"></colgroup>';
    const idsSel = {}; uniao.forEach(x => { idsSel[x] = true; });
    const avRat = avisoSemRateio(notasSemRateio(p.de, p.ate, idsSel)) || [];
    const empNome = f.empresa ? nomeEmpresa(f.empresa) : 'todas as empresas';
    const avisoLucro = g.lucro > 0.004 ? '' : ' · lucro direto global negativo ou zero: a participação no lucro fica "—"';
    let corpo = linha('Resultado global · ' + empNome, g, 'gx-forte', '', todos.length + ' projetos');
    itens.forEach(it => { corpo += linha(it.nome, it.r, '', it.k, it.k.slice(0, 2) === 'c:' ? it.n + ' projeto(s)' : nomeCliente((D.centro(it.k.slice(2)) || {}).cliente)); });
    if (itens.length > 1) corpo += linha('Seleção (soma, sem duplicar)', selR, 'gx-forte gx-selsoma', '', uniao.length + ' projeto(s)');
    if (itens.length) corpo += linha('Restante da empresa', resto, 'gx-sub', '', (todos.length - uniao.length) + ' projeto(s)');
    /* barras: participação no faturamento e no lucro */
    const barra = (rot, v, t) => {
      const w = t > 0.004 ? Math.max(0, Math.min(100, v / t * 100)) : 0;
      return '<div class="gx-cmp-bar"><span class="rot">' + rot + '</span><span class="trilho"><i style="width:' + w + '%"></i></span><b>' + part(v, t) + '</b></div>';
    };
    const graf = itens.length ? itens.map(it => '<div class="gx-cmp-item"><div class="nome" title="' + esc(it.nome) + '">' + esc(it.nome) + '</div>' +
        barra('Faturamento', it.r.fat, g.fat) + barra('Lucro direto', it.r.lucro, g.lucro) + '</div>').join('') +
        (itens.length > 1 ? '<div class="gx-cmp-item gx-cmp-soma"><div class="nome">Seleção (soma)</div>' + barra('Faturamento', selR.fat, g.fat) + barra('Lucro direto', selR.lucro, g.lucro) + '</div>' : '')
      : '';
    const escolher = '<button class="btn primary" id="gx-cmp-add">+ Escolher clientes / projetos</button>' +
      (cmp.sel.length ? ' <button class="btn" id="gx-cmp-limpa">Limpar seleção</button>' : '');
    return '<div class="gx-cmp-topo">' + escolher + '<span class="note">Período: ' + esc(p.rot) + ' · ' + esc(empNome) +
        ' · faturamento inclui valor confirmado ainda sem NF (marcado)' + esc(avisoLucro) + '</span></div>' +
      (avRat.length ? '<div class="gx-regras" style="margin-bottom:10px">' + avRat.map(t => '<div><span class="chip critical">Atenção</span> ' + esc(t) + '</div>').join('') + '</div>' : '') +
      secao('Resultado direto · global x selecionados', 'Sem rateio de despesas administrativas e gerais', '<div class="section-body"><table class="gx-t gx-cmp">' + cols + cab + '<tbody>' + corpo + '</tbody></table></div>') +
      (itens.length ? secao('Quanto representam no resultado global', '', '<div class="section-body">' + graf + '</div>', '', 'gx-largo')
        : '<div class="gx-vazio" style="margin-top:14px">Escolha clientes ou projetos para comparar com o resultado global.</div>');
  }
  function escolherComparacao() {
    const base = projetosDaEmpresa();
    const sel = new Set(cmp.sel);
    const clis = {};
    base.forEach(c => { const k = c.cliente || '—'; (clis[k] = clis[k] || []).push(c); });
    const ordem = Object.keys(clis).sort((a, b) => nomeCliente(a).localeCompare(nomeCliente(b), 'pt-BR'));
    let html = '';
    ordem.forEach(function (k) {
      const ps = clis[k].sort((a, b) => (a.curto || a.nome).localeCompare(b.curto || b.nome, 'pt-BR'));
      const nc = nomeCliente(k);
      html += '<div class="gx-esc-cli" data-busca="' + esc((nc + ' ' + ps.map(c => c.curto || c.nome).join(' ')).toLowerCase()) + '">' +
        '<label class="gx-esc-l"><input type="checkbox" data-gx-esc="c:' + esc(k) + '"' + (sel.has('c:' + k) ? ' checked' : '') + '> <b>' + esc(nc) + '</b> <span class="sub">cliente inteiro · ' + ps.length + ' projeto(s)</span></label>' +
        ps.map(c => '<label class="gx-esc-l gx-esc-p" data-busca="' + esc((nc + ' ' + (c.curto || c.nome)).toLowerCase()) + '"><input type="checkbox" data-gx-esc="p:' + esc(c.id) + '"' + (sel.has('p:' + c.id) ? ' checked' : '') + '> ' + esc(c.curto || c.nome) + '</label>').join('') +
        '</div>';
    });
    ERP.app.modal({
      titulo: 'Clientes e projetos para comparar', largo: true, fecharTxt: 'Cancelar',
      corpo: '<input id="gx-esc-busca" placeholder="Buscar cliente ou projeto…" style="width:100%;margin-bottom:8px">' +
        '<div class="note" style="margin-bottom:6px">Marque o cliente inteiro ou projetos soltos. A soma da seleção não conta duas vezes o mesmo projeto.</div>' +
        '<div class="gx-esc">' + html + '</div>',
      acoes: [{ txt: 'Comparar', cls: 'btn-aprovar', fn: function () {
        cmp.sel = Array.from(document.querySelectorAll('#modal-fundo [data-gx-esc]')).filter(x => x.checked).map(x => x.dataset.gxEsc);
        ERP.app.fecharModal(true);
        render();
      } }],
      aposAbrir: function () {
        U.el('gx-esc-busca').addEventListener('input', function () {
          const q = this.value.trim().toLowerCase();
          document.querySelectorAll('#modal-fundo .gx-esc-cli').forEach(function (b) {
            const algum = !q || b.dataset.busca.indexOf(q) > -1;
            b.style.display = algum ? '' : 'none';
            b.querySelectorAll('.gx-esc-p').forEach(l => { l.style.display = !q || l.dataset.busca.indexOf(q) > -1 || nomeBate(b, q) ? '' : 'none'; });
          });
        });
        const nomeBate = (b, q) => (b.querySelector('b').textContent || '').toLowerCase().indexOf(q) > -1;
        U.el('gx-esc-busca').focus();
      }
    });
  }

  /* ── montagem ────────────────────────────────────────── */
  const TITULOS = { executivo: 'Painel executivo', abc: 'Curva ABC · faturamento e lucro direto', recebimentos: 'Faturado x recebido',
    contratos: 'Consumo dos contratos', fluxo: 'Fluxo de caixa projetado · 13 semanas', projeto: 'Detalhe de projeto', comparar: 'Comparativo · global x clientes e projetos' };
  const NAV = [['Visão gerencial'], ['executivo', '▦', 'Painel executivo'], ['abc', '◒', 'Curva ABC'], ['recebimentos', '↗', 'Faturado x recebido'],
    ['contratos', '▤', 'Consumo dos contratos'], ['fluxo', '⌁', 'Fluxo de caixa · 13 sem.'], ['Análise'], ['projeto', '◫', 'Detalhe de projeto'], ['comparar', '⇄', 'Comparativo']];

  function filtros() {
    const projs = D.centros.filter(c => c.tipo === 'projeto' && (!f.empresa || empresaDe(c) === f.empresa) && (!f.cliente || c.cliente === f.cliente))
      .sort((a, b) => (a.curto || a.nome).localeCompare(b.curto || b.nome));
    const clis = D.clientes.filter(cl => D.centros.some(c => c.tipo === 'projeto' && c.cliente === cl.id)).sort((a, b) => (a.apelido || a.nome).localeCompare(b.apelido || b.nome));
    const emps = (D.empresas || []).filter(e => e.ativo !== false);
    const semPeriodo = tela === 'fluxo' || tela === 'contratos';
    return '<div class="filters no-print">' +
      (semPeriodo ? '' :
        '<div class="field"><label>Período</label><select id="gx-tipo" data-sem-busca><option value="mes"' + (f.tipo === 'mes' ? ' selected' : '') + '>Mês</option><option value="trimestre"' + (f.tipo === 'trimestre' ? ' selected' : '') + '>Trimestre</option><option value="ano"' + (f.tipo === 'ano' ? ' selected' : '') + '>Ano</option>' +
          '<option value="12m"' + (f.tipo === '12m' ? ' selected' : '') + '>Últimos 12 meses</option><option value="livre"' + (f.tipo === 'livre' ? ' selected' : '') + '>De / até</option></select></div>' +
        (f.tipo === 'livre'
          ? '<div class="field"><label>De</label><input type="month" id="gx-de" value="' + (f.de || f.comp || U.mesAtual()) + '" style="width:140px"></div>' +
            '<div class="field"><label>Até</label><input type="month" id="gx-ate" value="' + (f.ate || f.de || f.comp || U.mesAtual()) + '" style="width:140px"></div>'
          : '<div class="field"><label>' + (f.tipo === '12m' ? 'Até a competência' : 'Competência') + '</label><input type="month" id="gx-comp" value="' + (f.comp || U.mesAtual()) + '" style="width:140px"></div>')) +
      '<div class="field"><label>Empresa</label><select id="gx-emp" data-sem-busca><option value="">Todas</option>' + emps.map(e => '<option value="' + e.id + '"' + (f.empresa === e.id ? ' selected' : '') + '>' + esc(e.apelido || e.nome) + '</option>').join('') + '</select></div>' +
      (tela === 'fluxo' || tela === 'comparar' ? '' : '<div class="field search"><label>Cliente</label><select id="gx-cli"><option value="">Todos</option>' + clis.map(c => '<option value="' + c.id + '"' + (f.cliente === c.id ? ' selected' : '') + '>' + esc(c.apelido || c.nome) + '</option>').join('') + '</select></div>' +
      '<div class="field search"><label>Projeto</label><select id="gx-proj"><option value="">Todos</option>' + projs.map(c => '<option value="' + c.id + '"' + (f.projeto === c.id ? ' selected' : '') + '>' + esc(c.curto || c.nome) + '</option>').join('') + '</select></div>') +
      '<div class="actions"><button class="btn" id="gx-excel">⇩ Exportar Excel</button><button class="btn primary" id="gx-pdf">⇩ Exportar PDF</button></div></div>';
  }

  function render() {
    const box = U.el('gx-raiz');
    if (!box) return;
    if (!f.comp) f.comp = U.mesAtual();
    const t0 = performance.now();
    let corpo;
    try {
      corpo = tela === 'executivo' ? telaExecutivo() : tela === 'abc' ? telaABC() : tela === 'recebimentos' ? telaRecebimentos()
        : tela === 'contratos' ? telaContratos() : tela === 'fluxo' ? telaFluxo() : tela === 'comparar' ? telaComparar() : telaProjeto();
    } catch (e) {
      console.error(e);
      corpo = vazio('Não foi possível montar este relatório: ' + e.message);
    }
    const p = periodo();
    const sub = tela === 'fluxo' ? 'Projeção semana a semana a partir de ' + U.fData(U.hoje())
      : tela === 'contratos' ? 'Situação em ' + U.fData(U.hoje())
      : (tela === 'executivo' ? 'Desempenho operacional e financeiro · ' : 'Análise gerencial · ') + p.rot;
    box.innerHTML = '<div class="gx-shell"><aside class="sidebar">' + NAV.map(function (n) {
        if (n.length === 1) return '<div class="nav-label">' + n[0] + '</div>';
        return '<button class="nav-btn' + (tela === n[0] ? ' active' : '') + '" data-gx-ir="' + n[0] + '"><span class="nav-icon">' + n[1] + '</span>' + n[2] + '</button>';
      }).join('') + '<div class="sidebar-foot">ORB · Sistema de Gestão Integrada<br>Dados de ' + U.fData(U.hoje()) + '</div></aside>' +
      '<main class="gx-main">' + (tela === 'projeto' ? '' : '<div class="page-head"><div><div class="eyebrow">Inteligência financeira · visão consolidada</div><h1>' + TITULOS[tela] + '</h1><div class="subtitle">' + esc(sub) + '</div></div>' +
        '<div class="head-meta"><span class="chip confirmed">● Dados atualizados</span><span>' + U.fData(U.hoje()) + '</span></div></div>') +
      filtros() + '<section class="screen active">' + corpo + '</section>' +
      '<div class="page-foot"><span>Fonte: financeiro, faturamento e produtividade médica · competência</span><span>ORB | ' + String(Object.keys(TITULOS).indexOf(tela) + 1).padStart(2, '0') + '</span></div></main></div>' +
      '<div class="drawer-backdrop" id="gx-gaveta"><aside class="drawer"><div class="drawer-head"><div><div class="eyebrow">Análise individual</div><h2 id="gx-g-tit"></h2><div class="subtitle" id="gx-g-sub"></div></div><button class="close" id="gx-g-fecha">×</button></div><div id="gx-g-corpo"></div></aside></div>';
    ligar();
    const ms = performance.now() - t0;
    if (ms > 800) console.info('[ORB desempenho] gerencial ' + tela + ': ' + Math.round(ms) + 'ms');
  }

  function abrirProjeto(id) {
    const c = D.centro(id); if (!c) return;
    U.el('gx-g-tit').textContent = c.curto || c.nome;
    U.el('gx-g-sub').textContent = nomeCliente(c.cliente) + ' · ' + periodo().rot;
    U.el('gx-g-corpo').innerHTML = blocoProjeto(id, true);
    U.el('gx-gaveta').classList.add('open');
  }
  function fecharGaveta() { const g = U.el('gx-gaveta'); if (g) g.classList.remove('open'); }

  function exportar() {
    let melhor = null;
    document.querySelectorAll('#gx-raiz .screen table').forEach(function (t) {
      const d = ERP.exportar.deTabela(t);
      if (d && d.linhas.length && (!melhor || d.linhas.length > melhor.linhas.length)) melhor = d;
    });
    if (!melhor) return ERP.app.aviso('Nada para exportar nesta tela.', 'erro');
    const e = D.empresa || {};
    ERP.exportar.abrir(Object.assign({
      nome: 'gerencial-' + tela, titulo: TITULOS[tela],
      cabecalho: [[TITULOS[tela]], [e.nome || ''], [tela === 'fluxo' || tela === 'contratos' ? 'Posição em ' + U.fData(U.hoje()) : periodo().rot],
        ['Emitido em ' + U.fData(U.hoje()) + ' por ' + ((S.usuario() || {}).nome || '')]]
    }, melhor));
  }

  /* ── VENCIDOS A CONSIDERAR (v354) ──────────────────────
     Lista do que está vencido e em aberto; a pessoa marca o que o
     fluxo deve considerar. Marcar um recebimento marca junto a
     produtividade que o acompanha (para não projetar a entrada sem o
     repasse dela); desmarcar a produtividade em separado continua
     possível. */
  function escolherVencidos() {
    const v = S.vencidosDoFluxo({ empresa: f.empresa || undefined });
    const sel = new Set(venc.sel);
    const vinc = {};
    v.vinculadas.forEach(function (it) { vinc[it.chave] = it; });
    const linha = (it, cls, extra) => '<tr class="' + (cls || '') + '" data-busca="' + esc((it.nome + ' ' + (it.projeto || '') + ' ' + (it.numero || '')).toLowerCase()) + '">' +
      '<td style="width:34px"><input type="checkbox" data-gv="' + esc(it.chave) + '"' + (extra || '') + (sel.has(it.chave) ? ' checked' : '') + '></td>' +
      '<td class="gv-nome" title="' + esc(it.nome) + '">' + (cls === 'gv-filho' ? '↳ ' : '') + esc(it.nome) + (it.previsto ? ' <i>(previsto)</i>' : '') + '</td>' +
      '<td style="width:90px">' + (it.comp ? U.fComp(it.comp) : '—') + '</td>' +
      '<td style="width:96px">' + U.fData(it.venc_titulo || it.venc) + '</td>' +
      '<td class="num" style="width:120px">' + num(it.valor) + '</td></tr>';
    const cab = t => '<thead><tr><th></th><th>' + t + '</th><th>Competência</th><th>Vencimento</th><th class="num">Valor (R$)</th></tr></thead>';
    let ent = '';
    v.entradas.forEach(function (it) {
      ent += linha(it, 'gv-pai', ' data-gv-filhos="' + esc(it.filhos.join(' ')) + '"');
      it.filhos.forEach(function (k) { if (vinc[k]) ent += linha(vinc[k], 'gv-filho'); });
    });
    const sai = v.saidas.map(it => linha(it)).join('');
    const tot = (lst) => lst.reduce((s, x) => s + x.valor, 0);
    const corpo = '<div class="note" style="margin-bottom:8px">Marque o que o fluxo deve considerar (entra na 1ª semana). Ao marcar um recebimento, a produtividade dele é marcada junto — dá para desmarcar em separado.</div>' +
      '<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input id="gv-busca" placeholder="Buscar por cliente, projeto, médico…" style="flex:1">' +
      '<button class="btn-sm" id="gv-todos">Marcar todos</button><button class="btn-sm" id="gv-nenhum">Desmarcar todos</button></div>' +
      '<h4 style="margin:10px 0 4px">A receber vencido · ' + v.entradas.length + ' títulos · R$ ' + num(tot(v.entradas)) + '</h4>' +
      (v.entradas.length ? '<table class="tabela gv-t">' + cab('Cliente / produtividade vinculada') + '<tbody>' + ent + '</tbody></table>' : '<div class="note">Nenhum recebimento vencido.</div>') +
      '<h4 style="margin:14px 0 4px">A pagar vencido · ' + v.saidas.length + ' títulos · R$ ' + num(tot(v.saidas)) + '</h4>' +
      (v.saidas.length ? '<table class="tabela gv-t">' + cab('Credor') + '<tbody>' + sai + '</tbody></table>' : '<div class="note">Nenhum pagamento vencido.</div>');
    ERP.app.modal({
      titulo: 'Vencidos a considerar no fluxo', corpo: corpo, largo: true, fecharTxt: 'Cancelar',
      acoes: [{ txt: 'Aplicar', fn: function () {
        venc.sel = Array.from(document.querySelectorAll('#modal-fundo [data-gv]')).filter(x => x.checked).map(x => x.dataset.gv);
        venc.sem = true;
        ERP.app.fecharModal(true);
        render();
      } }],
      aposAbrir: function () {
        const fundo = U.el('modal-fundo');
        const caixa = k => fundo.querySelector('[data-gv="' + (window.CSS && CSS.escape ? CSS.escape(k) : k) + '"]');
        fundo.querySelectorAll('[data-gv-filhos]').forEach(function (cb) {
          cb.addEventListener('change', function () {
            this.dataset.gvFilhos.split(' ').filter(Boolean).forEach(k => { const c = caixa(k); if (c) c.checked = cb.checked; });
          });
        });
        const visiveis = () => Array.from(fundo.querySelectorAll('[data-gv]')).filter(x => x.closest('tr').style.display !== 'none');
        U.el('gv-todos').addEventListener('click', () => visiveis().forEach(x => { x.checked = true; }));
        U.el('gv-nenhum').addEventListener('click', () => visiveis().forEach(x => { x.checked = false; }));
        U.el('gv-busca').addEventListener('input', function () {
          const q = this.value.trim().toLowerCase();
          fundo.querySelectorAll('.gv-t tbody tr').forEach(tr => { tr.style.display = !q || tr.dataset.busca.indexOf(q) > -1 ? '' : 'none'; });
        });
      }
    });
  }

  function ligar() {
    const raiz = U.el('gx-raiz');
    raiz.querySelectorAll('[data-gx-ir]').forEach(b => b.addEventListener('click', function () { tela = this.dataset.gxIr; render(); window.scrollTo(0, 0); }));
    raiz.querySelectorAll('[data-gx-proj]').forEach(b => b.addEventListener('click', function () { abrirProjeto(this.dataset.gxProj); }));
    raiz.querySelectorAll('[data-gx-emp]').forEach(b => b.addEventListener('click', function () { f.empresa = this.dataset.gxEmp; f.cliente = ''; f.projeto = ''; render(); window.scrollTo(0, 0); }));
    raiz.querySelectorAll('[data-gx-cli]').forEach(b => b.addEventListener('click', function () { f.cliente = this.dataset.gxCli === '—' ? '' : this.dataset.gxCli; f.projeto = ''; render(); window.scrollTo(0, 0); }));
    raiz.querySelectorAll('[data-gx-proj-sel]').forEach(b => b.addEventListener('click', function () { f.projeto = this.dataset.gxProjSel; render(); window.scrollTo(0, 0); }));
    raiz.querySelectorAll('[data-gx-subir]').forEach(b => b.addEventListener('click', function (e) {
      e.preventDefault();
      const n = this.dataset.gxSubir;
      if (n === 'global') { f.empresa = ''; f.cliente = ''; f.projeto = ''; }
      else if (n === 'empresa') { f.cliente = ''; f.projeto = ''; }
      else f.projeto = '';
      render(); window.scrollTo(0, 0);
    }));
    raiz.querySelectorAll('[data-gx-base]').forEach(b => b.addEventListener('click', function () { abc.base = this.dataset.gxBase; render(); }));
    raiz.querySelectorAll('[data-gx-visao]').forEach(b => b.addEventListener('click', function () { abc.visao = this.dataset.gxVisao; render(); }));
    raiz.querySelectorAll('[data-gx-ct]').forEach(b => b.addEventListener('click', function () { contratoSel = +this.dataset.gxCt; render(); }));
    const on = (id, ev, fn) => { const e = U.el(id); if (e) e.addEventListener(ev, fn); };
    on('gx-tipo', 'change', function () {
      f.tipo = this.value;
      if (f.tipo === 'livre' && !f.de) { const p0 = { de: f.comp || U.mesAtual() }; f.de = p0.de; f.ate = p0.de; }
      render();
    });
    on('gx-de', 'change', function () { if (this.value) { f.de = this.value; if (!f.ate || f.ate < f.de) f.ate = f.de; render(); } });
    on('gx-ate', 'change', function () { if (this.value) { f.ate = this.value; if (!f.de || f.de > f.ate) f.de = f.ate; render(); } });
    on('gx-sem-venc', 'change', function () {
      venc.sem = this.checked;
      render();
      if (venc.sem) escolherVencidos();
    });
    on('gx-venc-escolher', 'click', escolherVencidos);
    on('gx-comp', 'change', function () { if (this.value) { f.comp = this.value; render(); } });
    on('gx-emp', 'change', function () { f.empresa = this.value; f.projeto = ''; render(); });
    on('gx-cli', 'change', function () { f.cliente = this.value; f.projeto = ''; render(); });
    on('gx-proj', 'change', function () { f.projeto = this.value; render(); });
    on('gx-excel', 'click', exportar);
    on('gx-cmp-add', 'click', escolherComparacao);
    on('gx-cmp-limpa', 'click', function () { cmp.sel = []; render(); });
    raiz.querySelectorAll('[data-gx-cmp-tira]').forEach(b => b.addEventListener('click', function () { const k = this.dataset.gxCmpTira; cmp.sel = cmp.sel.filter(x => x !== k); render(); }));
    on('gx-pdf', 'click', function () {
      /* A4 deitado só nesta impressão: um @page fixo no CSS mudaria
         a impressão de todo o resto do sistema. */
      const st = document.createElement('style');
      st.id = 'gx-pagina'; st.textContent = '@page{size:A4 landscape;margin:10mm}';
      document.head.appendChild(st);
      document.body.classList.add('gx-imprimindo');
      window.print();
      setTimeout(function () { document.body.classList.remove('gx-imprimindo'); const x = U.el('gx-pagina'); if (x) x.remove(); }, 800);
    });
    on('gx-g-fecha', 'click', fecharGaveta);
    on('gx-gaveta', 'click', function (e) { if (e.target === this) fecharGaveta(); });
    on('gx-minimo-ok', 'click', function () {
      const r = S.salvarParametros({ saldo_minimo: U.parseValor(U.val('gx-minimo')) });
      if (ERP.app.erroDoRetorno(r)) return;
      memo = { chave: '', dados: {} };
      ERP.app.aviso('Saldo mínimo gravado.', 'ok');
      render();
    });
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') fecharGaveta(); });

  return { render: render, abrirProjeto: abrirProjeto, _calc: { cmp: cmp, telaComparar: telaComparar, venc: venc, escolherVencidos: escolherVencidos, porProjeto: porProjeto, faturadoRecebido: faturadoRecebido, contratos: contratos, fluxo13: fluxo13, aging: aging, periodo: periodo, filtro: f } };
})();
