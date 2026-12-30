/* ERP · ui-produtividade.js — importação do fechamento do PegaPlantão.
   Lê a aba PRODUTIVIDADE (projeto, período, plantões por médico) e a aba
   FINANCEIRO (razão social, documento, chave PIX), agrupa por médico +
   setor + tipo e gera as contas a pagar em lote.
   Entrada e saída de cada plantão são descartadas de propósito: o que
   entra no financeiro é a soma por setor e tipo. */
window.ERP = window.ERP || {};

ERP.produtividade = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let lote = null;   // resultado da leitura
  let partesPendentes = [];   // v304: as outras partes do mesmo arquivo (Cálculo Iron: FUP, APS)
  let loteAberto = null;
  let fLote = {};   // filtros da aba de lançamentos
  let soFicaramParaTras = true; /* v268: abre filtrado */
  /* v316: projetos abertos na aba Pendentes. Começa tudo fechado —
     a lista de médicos de todos os projetos juntos não se lia. */
  const ppAbertos = new Set();   // aba Pendentes: só quem ficou de fora de fechamento já pago   // id do lote (já lançado) aberto no detalhe

  /* ── HISTÓRICO (v269) ───────────────────────────────────
     Só o administrador. Lê a aba "Lançar" da planilha de histórico
     (Código · Projeto · Competência · Médico · CRM · Plantões · Horas ·
     Valor · Origem), mostra o que vai entrar por projeto e mês e só
     então grava. */
  let histLinhas = null, histArquivo = '';
  function desenharHistorico() {
    const box = U.el('pr-historico');
    if (!box) return;
    if (!S.pode('admin')) { box.innerHTML = ''; return; }
    const pv = histLinhas ? S.previaHistoricoProdutividade(histLinhas) : null;
    const rot = { importar: '<span class="badge b-pago">vai entrar</span>', ja_existe: '<span class="badge">já existe — pula</span>',
      sem_projeto: '<span class="badge b-reprovado">projeto não encontrado</span>',
      competencia_fechada: '<span class="badge b-reprovado">competência fechada</span>',
      competencia_invalida: '<span class="badge b-reprovado">competência inválida</span>' };
    const entra = pv ? pv.filter(function (g) { return g.situacao === 'importar'; }) : [];
    const soma = function (arr) { return Math.round(arr.reduce(function (a, g) { return a + g.valor; }, 0) * 100) / 100; };
    box.innerHTML = '<details class="card" style="margin-top:18px;padding:10px 14px"' + (pv ? ' open' : '') + '>' +
      '<summary><b>Importar histórico de produtividade</b> <span class="sub">— administrador · planilha "Histórico produtividade" (aba Lançar)</span></summary>' +
      '<div class="ajuda">Cada projeto × competência vira um fechamento <b>histórico</b>, confirmado, com os títulos já ' +
        'quitados como "pago fora do sistema": o custo entra no resultado da competência, mas nada vai para contas a pagar, ' +
        'remessa, conciliação ou caixa. Projeto e competência que já têm fechamento ficam de fora. Para desfazer, cancele o fechamento histórico.</div>' +
      '<input type="file" id="pr-hist-arq" accept=".xlsx" style="border:none;padding:0;width:auto">' +
      (pv ? '<div class="ajuda" style="margin-top:8px">' + U.esc(histArquivo) + ': ' + pv.length + ' projeto(s) × competência · ' +
          entra.length + ' vão entrar (' + U.brl(soma(entra)) + ') · ' + (pv.length - entra.length) + ' ficam de fora</div>' +
        '<div class="tabela-rolagem" style="max-height:420px;overflow:auto"><table><thead><tr><th>Projeto</th><th>Competência</th>' +
          '<th class="num">Médicos</th><th class="num">Sem detalhe</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody>' +
          pv.map(function (g) {
            return '<tr><td class="desc">' + U.esc(g.projeto || g.codigo) + '</td><td class="mono">' + U.fComp(g.competencia) + '</td>' +
              '<td class="num">' + g.medicos + '</td><td class="num">' + (g.sem_detalhe ? U.brl(g.sem_detalhe) : '—') + '</td>' +
              '<td class="num">' + U.brl(g.valor) + '</td><td>' + (rot[g.situacao] || g.situacao) + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
        '<div class="ap-acoes" style="margin-top:8px"><button class="btn-linha" id="pr-hist-ok"' + (entra.length ? '' : ' disabled') +
          '>Importar ' + entra.length + ' fechamento(s) históricos</button> <button class="btn-sm" id="pr-hist-limpar">Descartar</button></div>'
        : '') +
      '</details>';
    U.el('pr-hist-arq').addEventListener('change', function (e) {
      const arq = e.target.files && e.target.files[0];
      if (!arq) return;
      const leitor = new FileReader();
      leitor.onload = function () {
        try {
          const wb = XLSX.read(new Uint8Array(leitor.result), { type: 'array' });
          const aba = wb.Sheets['Lançar'] || wb.Sheets['Lancar'];
          if (!aba) return ERP.app.aviso('A planilha não tem a aba "Lançar".', 'erro');
          const rows = XLSX.utils.sheet_to_json(aba, { defval: '' });
          const num = function (v) { return typeof v === 'number' ? v : U.parseValor(String(v || '')) || 0; };
          const comp = function (v) {
            const t = String(v || '').trim(); const m = t.match(/^(\d{2})\/(\d{4})$/);
            return m ? m[2] + '-' + m[1] : t;
          };
          histLinhas = rows.map(function (r) {
            return { codigo: String(r['Código'] || '').trim(), projeto: String(r['Projeto no sistema'] || r['Projeto'] || '').trim(),
              competencia: comp(r['Competência']), medico: String(r['Médico'] || '').trim(), crm: String(r['CRM'] || '').trim(),
              plantoes: num(r['Plantões']), horas: num(r['Horas']), valor: num(r['Valor (R$)'] || r['Valor']),
              origem: String(r['Origem'] || '').trim() };
          }).filter(function (l) { return l.competencia && l.valor > 0; });
          histArquivo = arq.name;
          desenharHistorico();
        } catch (err) { ERP.app.aviso('Não consegui ler a planilha: ' + err.message, 'erro'); }
      };
      leitor.readAsArrayBuffer(arq);
    });
    if (U.el('pr-hist-limpar')) U.el('pr-hist-limpar').addEventListener('click', function () { histLinhas = null; desenharHistorico(); });
    if (U.el('pr-hist-ok')) U.el('pr-hist-ok').addEventListener('click', function () {
      ERP.app.modal({
        titulo: 'Importar histórico de produtividade',
        corpo: '<p>Vão entrar <b>' + entra.length + ' fechamento(s)</b>, ' + U.brl(soma(entra)) + ', já quitados como pago fora do sistema. ' +
          'Médicos que não existem no cadastro são criados (só nome e CRM).</p>',
        acoes: [{ txt: 'Importar', cls: 'btn-aprovar', fn: async function () {
          /* v272: reserva no banco os números que a importação vai
             usar ANTES de criar os registros — milhares de ids de uma
             vez passariam do bloco da sessão e colidiriam com o de
             outra pessoa. */
          if (ERP.persistencia && ERP.persistencia.reservarIds) {
            const ok = await ERP.persistencia.reservarIds(Math.min(100000, histLinhas.length * 12 + 500));
            if (!ok) return ERP.app.aviso('Não consegui reservar a numeração no banco. Rode o 83-ATUALIZAR-v272.sql e tente de novo.', 'erro');
          }
          const r = S.importarHistoricoProdutividade(histLinhas, { arquivo: histArquivo });
          if (ERP.app.erroDoRetorno(r)) return;
          ERP.app.fecharModal();
          histLinhas = null; desenharHistorico();
          if (ERP.contas && ERP.contas.render) ERP.contas.render();
          ERP.app.aviso(r.feitos.length + ' fechamento(s) históricos importados · ' + r.novos_medicos + ' médico(s) cadastrados. ' +
            'São milhares de linhas: não feche a aba até o sistema terminar de gravar (cerca de 1 minuto)' +
            (r.erros.length ? ' · ' + r.erros.length + ' erro(s): ' + r.erros.slice(0, 3).join(' | ') : ''), r.erros.length ? 'erro' : 'ok');
        } }]
      });
    });
  }

  function montar() {
    desenharHistorico();
    U.el('pr-arquivo').addEventListener('change', abrir);
    if (U.el('pr-fechar')) U.el('pr-fechar').addEventListener('click', fecharArquivo);
    document.querySelectorAll('#pr-nav button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('#pr-nav button').forEach(function (x) {
          x.setAttribute('aria-pressed', x === b);
        });
        U.el('pr-aba-importar').style.display = b.dataset.praba === 'importar' ? '' : 'none';
        U.el('pr-aba-lotes').style.display = b.dataset.praba === 'lotes' ? '' : 'none';
        U.el('pr-aba-cobertura').style.display = b.dataset.praba === 'cobertura' ? '' : 'none';
        U.el('pr-aba-pendentes').style.display = b.dataset.praba === 'pendentes' ? '' : 'none';
        if (b.dataset.praba === 'importar') desenharHistorico();
        if (b.dataset.praba !== 'importar' && alvoImport) { alvoImport = null; desenharAlvo(); }
        if (b.dataset.praba === 'pendentes') renderPendentes();
        if (b.dataset.praba === 'lotes') { loteAberto = null; renderLotes(); }
        if (b.dataset.praba === 'cobertura') renderCobertura();
      });
    });
    document.querySelectorAll('#pr-sub [data-prsub]').forEach(function (b) {
      b.addEventListener('click', function () { abrirSub(b.dataset.prsub); });
    });
    atualizarAlerta();
  }

  function abrirSub(qual) {
    document.querySelectorAll('#pr-sub [data-prsub]').forEach(function (x) {
      x.setAttribute('aria-selected', x.dataset.prsub === qual ? 'true' : 'false');
    });
    U.el('pr-sub-prod').style.display = qual === 'prod' ? '' : 'none';
    U.el('pr-sub-antec').style.display = qual === 'antec' ? '' : 'none';
    if (qual === 'antec') renderAntecipados();
  }

  /* ── PAGAMENTOS ANTECIPADOS (v216) ───────────────────────
     A diretoria pede o pagamento de um médico antes do fechamento:
     busca o médico (ou cadastra), escolhe projeto, competência e
     valor. O pedido vira título a pagar; o financeiro paga e concilia;
     aqui se vê o que já saiu. */
  let pa = { sel: null, fComp: '', fSit: '', aberto: false, ocultarCanc: true };
  const PA_CAMPOS = ['pa-nome', 'pa-doc', 'pa-razao', 'pa-forma', 'pa-tipo-chave', 'pa-pix', 'pa-banco', 'pa-agencia', 'pa-conta'];
  function renderAntecipados() {
    const box = U.el('pr-sub-antec');
    if (!box) return;
    const podeLancar = S.podeMover('produtividade');
    const projetos = projetosAntecipado();
    box.innerHTML =
      /* v217: o formulário fica guardado atrás de "Lançar pagamento" —
         a tela abre na lista do que já foi pedido e pago. */
      (podeLancar ? '<div style="margin:0 0 10px"><button class="btn-aprovar" id="pa-abrir"' +
          (pa.aberto ? ' style="display:none"' : '') + '>+ Lançar pagamento</button></div>' +
        '<div id="pa-form" class="pa-form"' + (pa.aberto ? '' : ' style="display:none"') + '>' +
        '<h2>Novo pedido de pagamento<span class="sub">antes do fechamento do mês</span></h2>' +
        '<label for="pa-busca">Médico</label>' +
        '<div style="position:relative"><input id="pa-busca" autocomplete="off" placeholder="Digite parte do nome ou do CPF/CNPJ…">' +
          '<div id="pa-res" class="pa-res" style="display:none"></div></div>' +
        '<div id="pa-quem" class="ajuda"></div>' +
        '<div class="row2"><div><label for="pa-nome">Nome *</label><input id="pa-nome"></div>' +
          '<div><label for="pa-doc">CPF ou CNPJ *</label><input id="pa-doc" inputmode="numeric"></div></div>' +
        '<div class="row2"><div><label for="pa-razao">Razão social (se tiver)</label><input id="pa-razao"></div>' +
          '<div><label for="pa-forma">Recebe por *</label><select id="pa-forma"><option value="pix">PIX</option>' +
            '<option value="ted">Transferência (banco, agência e conta)</option></select></div></div>' +
        '<div class="row2" id="pa-linha-pix"><div><label for="pa-tipo-chave">Tipo de chave</label><select id="pa-tipo-chave">' +
            ['CPF', 'CNPJ', 'E-mail', 'Telefone', 'Aleatória'].map(function (t) { return '<option>' + t + '</option>'; }).join('') +
          '</select></div><div><label for="pa-pix">Chave PIX *</label><input id="pa-pix"></div></div>' +
        '<div class="row3" id="pa-linha-ted" style="display:none"><div><label for="pa-banco">Banco *</label><input id="pa-banco"></div>' +
          '<div><label for="pa-agencia">Agência *</label><input id="pa-agencia"></div>' +
          '<div><label for="pa-conta">Conta *</label><input id="pa-conta"></div></div>' +
        '<div class="row3"><div><label for="pa-centro">Projeto *</label><select id="pa-centro"><option value="">Escolher…</option>' +
            projetos.map(function (c) { return '<option value="' + c.id + '">' + U.esc((c.codigo ? c.codigo + ' · ' : '') + (c.curto || c.nome)) + '</option>'; }).join('') +
          '</select></div>' +
          '<div><label for="pa-comp">Competência *</label><input type="month" id="pa-comp" value="' + U.mesAtual() + '"></div>' +
          '<div><label for="pa-valor">Valor a pagar agora (R$) *</label><input id="pa-valor" class="num" inputmode="decimal"></div></div>' +
        '<div class="row2"><div><label for="pa-venc">Pagar em</label><input type="date" id="pa-venc" value="' + U.hoje() + '"></div>' +
          '<div><label for="pa-obs">Observação</label><input id="pa-obs" placeholder="opcional"></div></div>' +
        '<div style="margin-top:10px"><button class="btn-aprovar" id="pa-salvar">Pedir pagamento</button> ' +
          '<button class="btn-sm" id="pa-limpar">Limpar</button> ' +
          '<button class="btn-sm" id="pa-fechar">Fechar</button></div></div>'
        : '<div class="ajuda">Seu perfil acompanha os pagamentos antecipados; quem pede é a produtividade.</div>') +
      '<h2>Pagamentos antecipados<span class="sub">o pago é o que a conciliação do banco confirmou</span></h2>' +
      '<div class="filtros" style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">' +
        '<div><label for="pa-f-comp">Competência</label><input type="month" id="pa-f-comp" value="' + U.esc(pa.fComp) + '"></div>' +
        '<div><label for="pa-f-sit">Situação</label><select id="pa-f-sit">' +
          [['', 'Todas'], ['a_pagar', 'A pagar'], ['pago', 'Pagos'], ['parcial', 'Pagos em parte'], ['cancelado', 'Cancelados']].map(function (o) {
            return '<option value="' + o[0] + '"' + (pa.fSit === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
        '</select></div>' +
        /* v219: cancelado (pedido de teste, pedido desistido) sai da
           vista por padrão; desmarcando, ou filtrando "Cancelados", volta. */
        '<label style="font-weight:400;display:flex;gap:6px;align-items:center;margin:0 0 8px">' +
          '<input type="checkbox" id="pa-f-canc" style="width:auto"' + (pa.ocultarCanc ? ' checked' : '') + '> Ocultar cancelados</label>' +
        '</div>' +
      '<div id="pa-lista"></div>';
    if (podeLancar) ligarFormAntecipado();
    U.el('pa-f-comp').addEventListener('change', function () { pa.fComp = this.value; listaAntecipados(); });
    U.el('pa-f-sit').addEventListener('change', function () { pa.fSit = this.value; listaAntecipados(); });
    U.el('pa-f-canc').addEventListener('change', function () { pa.ocultarCanc = this.checked; listaAntecipados(); });
    listaAntecipados();
  }

  /* v217: TODO projeto ativo. O filtro "tem repasse" deixava a lista
     vazia quando o cadastro do projeto não diz o tipo de serviço. */
  function projetosAntecipado() {
    let lista = D.centros.filter(function (c) { return c.tipo === 'projeto' && c.ativo !== false; });
    if (!lista.length) lista = D.centros.filter(function (c) { return c.ativo !== false; });
    /* v282: perfil com projetos escolhidos só pede nos projetos dele */
    lista = lista.filter(function (c) { return (!S.projetoVisivelProdutividade || S.projetoVisivelProdutividade(c.id)); });
    return lista.slice().sort(function (a, b) { return String(a.curto || a.nome).localeCompare(String(b.curto || b.nome), 'pt-BR'); });
  }
  /* v218: A LISTA DE PROJETOS É MONTADA NA HORA DE BUSCAR, não na de
     desenhar a aba. Na base de produção o carregamento é longo: aberta
     a aba antes de os projetos chegarem, o seletor nascia vazio e ficava
     assim — "Nada encontrado com \"\"" — até alguém recarregar a página. */
  function reabastecerProjetos(sel) {
    if (!sel) return;
    const ps = projetosAntecipado();
    if (sel.options.length - 1 === ps.length) return;
    const atual = sel.value;
    sel.innerHTML = '<option value="">Escolher…</option>' + ps.map(function (c) {
      return '<option value="' + c.id + '"' + (c.id === atual ? ' selected' : '') + '>' +
        U.esc((c.codigo ? c.codigo + ' · ' : '') + (c.curto || c.nome)) + '</option>'; }).join('');
  }

  function listaAntecipados() {
    const box = U.el('pa-lista');
    if (!box) return;
    const lista = S.pagamentosAntecipados({ competencia: pa.fComp || undefined, situacao: pa.fSit || undefined })
      .filter(function (x) { return !(pa.ocultarCanc && pa.fSit !== 'cancelado' && x.situacao === 'cancelado'); });
    const SIT = { a_pagar: 'a pagar', pago: 'pago', parcial: 'pago em parte', cancelado: 'cancelado' };
    const total = function (k) { return lista.filter(function (x) { return x.situacao !== 'cancelado'; })
      .reduce(function (t, x) { return Math.round((t + (x[k] || 0)) * 100) / 100; }, 0); };
    box.innerHTML = !lista.length
      ? '<div class="sub" style="margin:10px 0">Nenhum pagamento antecipado' + (pa.fComp ? ' em ' + U.fComp(pa.fComp) : '') + '.</div>'
      : '<div class="resumo-linha"><span>Pedido</span><span class="v">' + U.brl(total('valor')) + '</span></div>' +
        '<div class="resumo-linha"><span>Pago (conciliado)</span><span class="v">' + U.brl(total('pago')) + '</span></div>' +
        '<table class="tabela" id="pa-tab"><colgroup><col style="width:110px"><col><col style="width:16%"><col style="width:100px">' +
          '<col style="width:130px"><col style="width:130px"><col style="width:150px"><col style="width:100px"></colgroup><thead><tr><th>Pedido em</th><th>Médico</th><th>Projeto</th><th>Competência</th>' +
          '<th class="num">Valor</th><th class="num">Pago</th><th>Situação</th><th></th></tr></thead><tbody>' +
        lista.map(function (x) {
          const pagoTxt = x.pagamentos.length
            ? x.pagamentos.map(function (p) { return U.fData(p.data); }).join(', ') + (x.conciliado ? ' · conciliado' : '')
            : '';
          return '<tr' + (x.situacao === 'cancelado' ? ' class="cancelada"' : '') + '>' +
            '<td class="mono">' + (x.pedido_em ? U.fData(U.dataLocal(x.pedido_em)) : '—') +
              (x.pedido_por ? '<div class="sub">' + U.esc(String(x.pedido_por).split(' ')[0]) + '</div>' : '') + '</td>' +
            '<td>' + U.esc(x.credor.nome) + (x.credor.documento ? '<div class="sub mono">' + U.esc(x.credor.documento) + '</div>' : '') +
              (x.obs ? '<div class="sub">' + U.esc(x.obs) + '</div>' : '') + '</td>' +
            '<td>' + U.esc(x.projeto.curto || x.projeto.nome || '') + '</td>' +
            '<td class="mono">' + U.fComp(x.competencia) + '</td>' +
            '<td class="num">' + U.brl(x.valor) + '</td>' +
            '<td class="num">' + (x.pago ? U.brl(x.pago) : '—') + '</td>' +
            '<td><span class="badge ' + (x.situacao === 'pago' ? 'b-pago' : x.situacao === 'cancelado' ? 'b-cancelado' : 'b-aberto') + '">' +
              SIT[x.situacao] + '</span>' + (pagoTxt ? '<div class="sub">' + pagoTxt + '</div>' : '') + '</td>' +
            '<td>' + (x.situacao === 'a_pagar' && S.podeMover('produtividade')
              ? '<button class="btn-sm" data-pa-canc="' + x.parcela_id + '">Cancelar</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>';
    box.querySelectorAll('[data-pa-canc]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.paCanc;
        ERP.app.modal({ titulo: 'Cancelar pedido de pagamento', fecharTxt: 'Voltar',
          corpo: '<label for="pa-motivo">Motivo *</label><input id="pa-motivo">',
          acoes: [{ txt: 'Cancelar pedido', cls: 'btn-cancelar', fn: function () {
            const r = S.cancelarPagamentoAntecipado(id, U.val('pa-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); listaAntecipados(); ERP.app.aviso('Pedido cancelado.', 'ok');
          } }] });
      });
    });
  }

  function preencherMedico(c) {
    pa.sel = c ? c.id : null;
    const v = function (id, x) { if (U.el(id)) U.el(id).value = x || ''; };
    v('pa-nome', c && c.nome); v('pa-doc', c && c.documento); v('pa-razao', c && c.razao_social);
    v('pa-forma', c && c.forma_pagamento === 'ted' ? 'ted' : 'pix');
    v('pa-pix', c && c.pix); v('pa-banco', c && c.banco); v('pa-agencia', c && c.agencia); v('pa-conta', c && c.conta_bancaria);
    if (c && c.tipo_chave && U.el('pa-tipo-chave')) {
      const op = Array.from(U.el('pa-tipo-chave').options).find(function (o) {
        return o.text.toLowerCase().replace(/[^a-z]/g, '') === String(c.tipo_chave).toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''); });
      if (op) U.el('pa-tipo-chave').value = op.value;
    }
    trocarForma();
    U.el('pa-quem').innerHTML = c
      ? 'Médico já cadastrado: <b>' + U.esc(c.nome) + '</b>. Os dados abaixo vêm do cadastro — o que você mudar é gravado nele.'
      : 'Médico novo: preencha os dados e ele é cadastrado ao pedir o pagamento.';
  }
  function trocarForma() {
    const ted = U.val('pa-forma') === 'ted';
    U.el('pa-linha-pix').style.display = ted ? 'none' : '';
    U.el('pa-linha-ted').style.display = ted ? '' : 'none';
  }
  function ligarFormAntecipado() {
    const busca = U.el('pa-busca'), res = U.el('pa-res');
    const selProj = U.el('pa-centro');
    U.selectComBusca(selProj, { placeholder: 'Digite parte do nome ou o código…' });
    /* Captura no envoltório: roda ANTES de a busca desenhar a lista. */
    const caixaProj = selProj.parentNode;
    ['focus', 'input', 'keydown', 'mousedown'].forEach(function (ev) {
      caixaProj.addEventListener(ev, function () { reabastecerProjetos(selProj); }, true);
    });
    U.el('pa-forma').addEventListener('change', trocarForma);
    const semAc = function (t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); };
    busca.addEventListener('input', function () {
      const q = semAc(this.value).trim(), dig = this.value.replace(/\D/g, '');
      if (q.length < 2) { res.style.display = 'none'; return; }
      const achados = D.credores.filter(function (c) {
        if (c.tipo !== 'medico' || c.ativo === false) return false;
        return semAc(c.nome).indexOf(q) > -1 || semAc(c.razao_social).indexOf(q) > -1 ||
          (dig.length >= 3 && String(c.documento || '').replace(/\D/g, '').indexOf(dig) > -1);
      }).slice(0, 12);
      res.innerHTML = achados.map(function (c) {
        return '<div class="pa-op" data-pa-cr="' + c.id + '">' + U.esc(c.nome) +
          (c.documento ? ' <span class="sub mono">' + U.esc(c.documento) + '</span>' : '') + '</div>';
      }).join('') + '<div class="pa-op pa-novo" data-pa-cr="">+ Não está na lista — cadastrar novo médico</div>';
      res.style.display = '';
      res.querySelectorAll('[data-pa-cr]').forEach(function (o) {
        o.addEventListener('mousedown', function (e) {
          e.preventDefault();
          const c = this.dataset.paCr ? D.credor(this.dataset.paCr) : null;
          preencherMedico(c);
          if (!c) U.setVal('pa-nome', busca.value.replace(/\d/g, '').trim());
          busca.value = c ? c.nome : '';
          res.style.display = 'none';
        });
      });
    });
    busca.addEventListener('blur', function () { setTimeout(function () { res.style.display = 'none'; }, 150); });
    U.el('pa-limpar').addEventListener('click', function () { pa.sel = null; pa.aberto = true; renderAntecipados(); });
    U.el('pa-fechar').addEventListener('click', function () { pa.sel = null; pa.aberto = false; renderAntecipados(); });
    U.el('pa-abrir').addEventListener('click', function () {
      pa.aberto = true;
      U.el('pa-form').style.display = ''; this.style.display = 'none';
      const b = U.el('pa-busca'); if (b) b.focus();
    });
    let enviando = false;
    U.el('pa-salvar').addEventListener('click', function () {
      if (enviando) return;
      const dadosMed = {
        id: pa.sel || undefined, nome: U.val('pa-nome'), documento: U.val('pa-doc'), razao_social: U.val('pa-razao'),
        forma_pagamento: U.val('pa-forma'), tipo_chave: U.val('pa-tipo-chave'), pix: U.val('pa-pix'),
        banco: U.val('pa-banco'), agencia: U.val('pa-agencia'), conta_bancaria: U.val('pa-conta')
      };
      if (!U.val('pa-centro')) return ERP.app.aviso('Escolha o projeto.', 'erro');
      if (!(U.parseValor(U.val('pa-valor')) > 0)) return ERP.app.aviso('Informe o valor a pagar.', 'erro');
      enviando = true;
      try {
        const m = S.salvarMedico(dadosMed);
        if (ERP.app.erroDoRetorno(m)) return;
        const r = S.solicitarPagamentoAntecipado({ credor: m.credor.id, centro: U.val('pa-centro'),
          competencia: U.val('pa-comp'), valor: U.parseValor(U.val('pa-valor')), venc: U.val('pa-venc'), obs: U.val('pa-obs') });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.aviso('Pagamento pedido: ' + U.esc(m.credor.nome) + ' · ' + U.brl(r.titulo.valor_total) +
          (m.novo ? ' — médico cadastrado.' : '.') + ' Já está no contas a pagar do financeiro.', 'ok');
        pa.sel = null; pa.aberto = false;
        renderAntecipados();
      } finally { enviando = false; }
    });
    preencherMedico(null);
    U.el('pa-quem').innerHTML = '';
  }

  /* Contador na aba "Cobertura" — só liga a partir do dia 11, olhando
     pra competência do mês anterior. É pra lembrar sozinho do que
     ainda falta chegar, sem precisar abrir a aba pra descobrir. */
  function atualizarAlerta() {
    const p = S.produtividadePendente();
    const el = U.el('pr-alerta');
    if (!el) return;
    if (p.faltando.length) {
      el.textContent = p.faltando.length;
      el.style.display = '';
    } else {
      el.style.display = 'none';
    }
  }

  /* ── cobertura por projeto ───────────────────────────────
     Todo projeto marcado como produtividade, cruzado com os lotes já
     lançados numa competência — pra saber quem ainda não mandou o
     arquivo, sem precisar caçar um por um. */
  function renderCobertura() {
    const pend = S.produtividadePendente();
    const compPadrao = pend.competencia || U.mesAtual();
    if (!U.el('pr-cob-comp')) {
      U.el('pr-aba-cobertura').innerHTML =
        '<div class="ajuda" style="margin-bottom:10px">Todo projeto marcado como produtividade, e se já tem ' +
        'ou não tem lote lançado naquela competência. O contador na aba só liga a partir do dia 11, olhando ' +
        'pra competência do mês anterior — antes disso o arquivo pode simplesmente ainda não ter chegado.</div>' +
        '<div class="f" style="max-width:220px"><label for="pr-cob-comp">Competência</label>' +
        '<input type="month" id="pr-cob-comp" value="' + compPadrao + '"></div>' +
        '<div id="pr-cob-tabela"></div>';
      U.el('pr-cob-comp').addEventListener('change', desenharCobertura);
    }
    desenharCobertura();
  }

  function ligarCobertura() {
    const st = U.el('pr-cob-status');
    if (st) st.addEventListener('change', function () { cobStatus = this.value; desenharCobertura(); });
    document.querySelectorAll('[data-cob-importar]').forEach(function (b) {
      b.addEventListener('click', function () { importarDaCobertura(this.dataset.cobImportar, U.val('pr-cob-comp')); });
    });
    /* v234: projeto que não teve produtividade NESTE MÊS sai da
       pendência (e do alerta de atraso), com o motivo registrado. */
    document.querySelectorAll('[data-cob-semmes]').forEach(function (b) {
      b.addEventListener('click', function () {
        const centro = this.dataset.cobSemmes, comp = U.val('pr-cob-comp');
        const c = D.centro(centro) || {};
        ERP.app.modal({
          titulo: 'Sem produtividade neste mês',
          corpo: '<div class="ajuda"><b>' + U.esc(c.curto || c.nome || '') + '</b> · ' + U.fComp(comp) +
            '. O projeto deixa de aparecer como pendente só nesta competência — nos outros meses continua ' +
            'sendo cobrado. Dá para desfazer, e se a produtividade chegar depois é só importar.</div>' +
            '<label for="cob-sm-motivo">Por quê?</label>' +
            '<input id="cob-sm-motivo" placeholder="ex.: contrato suspenso, sem escala no mês, projeto encerrado">',
          acoes: [{ txt: 'Confirmar', cls: 'btn-aprovar', fn: function () {
            const r = S.marcarSemProdutividadeMes(centro, comp, U.val('cob-sm-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); desenharCobertura();
            atualizarAlerta(); if (ERP.app.atualizarContadores) ERP.app.atualizarContadores();
            ERP.app.aviso((c.curto || c.nome) + ' marcado sem produtividade em ' + U.fComp(comp) + '.', 'ok');
          } }]
        });
        setTimeout(function () { const i = U.el('cob-sm-motivo'); if (i) i.focus(); }, 50);
      });
    });
    document.querySelectorAll('[data-cob-desfaz]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = S.desmarcarSemProdutividadeMes(this.dataset.cobDesfaz, U.val('pr-cob-comp'));
        if (ERP.app.erroDoRetorno(r)) return;
        desenharCobertura();
        atualizarAlerta(); if (ERP.app.atualizarContadores) ERP.app.atualizarContadores();
        ERP.app.aviso('Desfeito — o projeto voltou a aparecer como pendente.', 'ok');
      });
    });
    const b2 = U.el('pr-cob-todos');
    if (b2) {
      b2.addEventListener('click', function () {
        cobTodos = !cobTodos;
        desenharCobertura();
      });
    }
  }

  /* A cobertura abre com TODOS os projetos. Quem olha esta tela
     quer saber o que falta — e o que falta pode ser justamente um
     projeto que ninguém marcou como de produtividade. Filtrar por
     padrão esconde exatamente o caso que a tela existe para
     encontrar. */
  let cobTodos = true;
  /* Filtro de situação da cobertura (v176): '' todos · 'lancado' ·
     'sem' (esperado e não lançado) · 'nao_tem' (não marcado). */
  let cobStatus = '';

  /* ── IMPORTAR A PARTIR DA COBERTURA (v176) ──────────────
     Da linha do projeto que está sem produtividade, um clique leva
     à importação já com o projeto escolhido — sem trocar de aba,
     voltar e procurar o projeto numa lista de sessenta. O projeto
     escolhido aqui vale sobre o palpite tirado do nome do arquivo;
     a competência do arquivo continua mandando (é o que o arquivo
     diz), e a da cobertura só entra se o arquivo não trouxer uma. */
  let alvoImport = null;   // { centro, comp }
  function desenharAlvo() {
    const box = U.el('pr-alvo');
    if (!box) return;
    if (!alvoImport) { box.innerHTML = ''; return; }
    const c = D.centro(alvoImport.centro) || {};
    box.innerHTML = '<div class="aviso" style="margin:0 0 8px" id="pr-alvo-aviso">Importando a produtividade de <b>' +
      U.esc(c.curto || c.nome || '') + '</b> · ' + U.fComp(alvoImport.comp) + ', escolhido na Cobertura. ' +
      'Escolha o arquivo abaixo. <button class="btn-ghost" id="pr-alvo-limpar">Não é deste projeto</button></div>';
    U.el('pr-alvo-limpar').addEventListener('click', function () {
      alvoImport = null; desenharAlvo();
      if (lote) render();
    });
  }
  function importarDaCobertura(centro, comp) {
    alvoImport = { centro: centro, comp: comp };
    document.querySelector('#pr-nav [data-praba="importar"]').click();
    desenharAlvo();
    /* Já com um arquivo na tela de outro projeto: a prévia passa a
       mostrar o projeto escolhido. */
    if (lote) render();
    const arq = U.el('pr-arquivo');
    if (arq) { arq.value = ''; try { arq.click(); } catch (e) {} }
  }

  function desenharCobertura() {
    const comp = U.val('pr-cob-comp');
    etapasCache = null;   // dados podem ter mudado desde o último desenho
    const todasLinhas = S.coberturaProdutividade(comp, cobTodos);
    const linhas = todasLinhas.filter(function (x) {
      if (cobStatus === 'lancado') return !!x.lote;
      if (cobStatus === 'sem') return x.esperado && !x.lote && !x.sem_no_mes;
      if (cobStatus === 'mes') return !x.lote && x.sem_no_mes;
      if (cobStatus === 'nao_tem') return !x.esperado && !x.lote && !x.sem_no_mes;
      return true;
    });
    /* Falta = esperado e não lançado. Projeto de locação não entra
       na conta, senão o número "faltando" assusta sem motivo. */
    const faltando = todasLinhas.filter(function (x) { return x.esperado && !x.lote && !x.sem_no_mes; }).length;
    const semNoMes = todasLinhas.filter(function (x) { return !x.lote && x.sem_no_mes; }).length;
    const extras = todasLinhas.filter(function (x) { return !x.esperado && x.lote; }).length;
    const podeImportar = S.podeMover('produtividade') || S.pode('lancar');
    U.el('pr-cob-tabela').innerHTML =
      '<div class="filtros" style="margin:6px 0">' +
        '<div class="f"><label for="pr-cob-status">Situação</label><select id="pr-cob-status">' +
          [['', 'todas'], ['lancado', 'lançado'], ['sem', 'sem produtividade'], ['mes', 'não teve neste mês'], ['nao_tem', 'não tem produtividade']]
            .map(function (o) {
              return '<option value="' + o[0] + '"' + (o[0] === cobStatus ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') + '</select></div>' +
        '<button class="btn-sm" id="pr-cob-todos" style="align-self:flex-end">' +
          (cobTodos ? 'Ver só os com produtividade' : 'Ver TODOS os projetos') + '</button>' +
      '</div>' +
      '<div class="ajuda" style="margin:6px 0">' + linhas.length + ' projeto(s)' +
      (cobStatus ? ' nesta situação, de ' + todasLinhas.length : '') +
      (cobTodos ? ' (todos os ativos)' : ' com produtividade') + ' — ' +
      (faltando ? '<b>' + faltando + ' sem produtividade lançada</b> nesta competência.'
                : 'todos os esperados já lançados nesta competência.') +
      (semNoMes ? ' ' + semNoMes + ' marcado(s) como sem produtividade neste mês.' : '') +
      (extras ? ' ' + extras + ' projeto(s) lançaram sem estar marcados como de produtividade — ' +
        'vale conferir a marcação no cadastro.' : '') + '</div>' +
      /* A autorização do órgão fica AQUI, ao lado do fechamento: quem
         lança a produtividade é quem fala com o hospital e recebe o
         ofício. Antes só existia na esteira do faturamento, que é a
         tela de outra pessoa. */
      /* A etapa do faturamento aparece aqui só como INFORMAÇÃO — a
         ação (autorização do órgão) mora no módulo Faturamento, que é
         de quem cuida disso. Voltar à produtividade pra tratar
         faturamento não faz sentido. */
      '<table><thead><tr><th>Projeto</th><th>Unidade</th><th>Situação</th>' +
      '<th class="num">Médicos</th><th class="num">Valor</th>' +
      '<th>Faturamento</th>' + (podeImportar ? '<th></th>' : '') + '</tr></thead><tbody>' +
      linhas.map(function (x) {
        const c = D.centro(x.centro) || {};
        /* Vermelho só no que é falta de verdade: esperado e não
           lançado. Pintar projeto de locação de vermelho faria a
           tela parecer cheia de problema todo mês. */
        const falta = x.esperado && !x.lote && !x.sem_no_mes;
        return '<tr' + (falta ? ' class="atrasada"' : '') + '>' +
          '<td class="desc">' + U.esc(c.curto || c.nome) + '</td>' +
          '<td class="sub">' + U.esc(c.unidade || '—') + '</td>' +
          '<td>' + (x.lote
            ? '<span class="badge b-pago">lançado</span>' +
              (x.qtd_lotes > 1 ? ' <span class="sub">' + x.qtd_lotes + ' fechamentos</span>' : '')
            : x.sem_no_mes
              ? '<span class="badge b-aguardando">não teve neste mês</span>' +
                '<div class="sub">' + U.esc(x.sem_no_mes_motivo) +
                  (x.sem_no_mes_por ? ' · ' + U.esc(x.sem_no_mes_por) : '') +
                  (x.sem_no_mes_em ? ' em ' + U.fData(U.dataLocal(x.sem_no_mes_em)) : '') + '</div>'
            : x.esperado
              ? '<span class="badge b-reprovado">sem produtividade</span>'
              : '<span class="badge b-aguardando">não tem produtividade</span>') + '</td>' +
          '<td class="num">' + (x.lote ? x.medicos : '—') + '</td>' +
          '<td class="num">' + (x.lote ? U.brl(x.valor) : '—') + '</td>' +
          '<td>' + etapaFat(x.centro, comp) + '</td>' +
          (podeImportar ? '<td class="acoes">' + (x.lote ? ''
            : x.sem_no_mes
              ? '<button class="btn-sm" data-cob-desfaz="' + x.centro + '">Desfazer</button>'
              : '<button class="btn-sm" data-cob-importar="' + x.centro + '">Importar produtividade</button>' +
                (x.esperado ? '<button class="btn-sm" data-cob-semmes="' + x.centro + '">Não teve neste mês</button>' : '')) +
            '</td>' : '') +
          '</tr>';
      }).join('') + '</tbody></table>' +
      '<div class="ajuda">A autorização do órgão e a liberação para emitir a NF ficam em ' +
        '<b>Faturamento › Esteira</b>.</div>';
    ligarCobertura();
  }

  const ETAPA_TXT = {
    previsao: { t: 'sem valor confirmado', c: 'sit-cancelado' },
    confirmado: { t: 'aguardando autorização do órgão', c: 'sit-parcial' },
    autorizado: { t: 'autorizado — aguardando liberação', c: 'sit-parcial' },
    liberado: { t: 'liberado para emissão de NF', c: 'sit-pago' },
    faturado: { t: 'faturado', c: 'sit-pago' },
    /* Faltava esta. Um projeto marcado "Não tem faturamento" na
       competência (há um em outubro) fazia `ETAPA_TXT[...]` dar
       undefined, a tela inteira quebrava no meio do desenho e a
       Cobertura ficava parada na competência anterior — parecia
       travada. Não era lentidão: era erro. */
    sem_faturamento: { t: 'sem faturamento no mês', c: 'sit-cancelado' }
  };

  /* A etapa de cada projeto vem de UMA esteira da competência,
     montada uma vez por desenho da tela. Era uma esteira inteira POR
     LINHA — sessenta projetos, sessenta esteiras — e a tela travava
     na competência com mais movimento. */
  let etapasCache = null;
  function etapaFat(centro, comp) {
    if (!etapasCache || etapasCache.comp !== comp) {
      const mapa = {};
      S.esteiraFaturamento({ competencia: comp, incluir_inativos: true }).forEach(function (l) {
        (l.eh_grupo ? l.especialidades : [l]).forEach(function (e) { mapa[e.centro] = l; });
      });
      etapasCache = { comp: comp, mapa: mapa };
    }
    const linha = etapasCache.mapa[centro];
    /* Etapa que a tela não conhece (uma nova, no futuro) aparece pelo
       próprio nome — nunca derruba a lista inteira. */
    const etapa = (linha || {}).etapa || 'previsao';
    const e = ETAPA_TXT[etapa] || { t: String(etapa).replace(/_/g, ' '), c: 'sit-lancado' };
    return '<span class="badge ' + e.c + '">' + e.t + '</span>' +
      (linha && linha.protocolo ? '<div class="sub">' + U.esc(linha.protocolo) + '</div>' : '');
  }

  /* ── lotes já lançados ───────────────────────────────────
     Cada importação vira um cartão: projeto, competência, quantos
     médicos e quanto somou. Clicar abre o detalhe por médico — mesma
     composição por setor/tipo que já existe no contas a pagar, só que
     aqui reunida pelo lote inteiro, não por título avulso. */
  /* Situação do repasse ao médico, em três níveis (o gestor quer ver de
     relance quem ainda não recebeu): lançado, pago em parte, pago. */
  /* Qual bloqueio pega esta parcela. O bloqueio é lançado por
     MÉDICO no fechamento, e a parcela é do médico — mas a situação
     só olhava o pagamento, então quem foi bloqueado aparecia como
     "lançado", igual a quem vai receber. É o oposto do que a tela
     precisa mostrar: o bloqueado é justamente o que exige
     decisão. */
  function bloqueioDa(p, l) {
    if (!l || !l.bloqueios) return null;
    const nome = (ERP.lancamento.nomeCredor(p.credor) || '').trim().toLowerCase();
    return l.bloqueios.find(function (b) {
      if (b.liberado_em) return null;
      return (b.credor && b.credor === p.credor) ||
        String(b.medico || '').trim().toLowerCase() === nome;
    }) || null;
  }

  function situacaoParcela(p, l) {
    if (p.status === 'cancelado') return { cls: 'sit-cancelado', txt: 'cancelado' };
    const bl = bloqueioDa(p, l);
    if (bl) {
      return { cls: 'sit-bloqueado', txt: 'bloqueado', bloqueio: bl,
        motivo: bl.motivo || '' };
    }
    const pago = S.pagoDe(p.id);
    if (p.status === 'pago' || S.saldoDe(p) <= 0.004) return { cls: 'sit-pago', txt: 'pago' };
    if (pago > 0.004) return { cls: 'sit-parcial', txt: 'pago parcialmente' };
    return { cls: 'sit-lancado', txt: 'sem pagamento' };
  }
  function situacaoLote(l) {
    if (l.cancelado) return { cls: 'sit-cancelado', txt: 'cancelado' };
    const ps = S.parcelasDoLoteVivas(l);
    if (!ps.length) return { cls: 'sit-cancelado', txt: 'sem títulos' };
    /* v268: "algum pagamento" é dinheiro que SAIU pelo médico do
       fechamento — não abatimento de pago a mais nem quitação sem
       caixa. Com a conciliação corrigida (estornada e refeita na
       competência certa), o fechamento voltava a 0 pagos e seguia
       "pago parcialmente (0/22)". Quem recebeu tudo à vista conta
       como pago. */
    const q = (S.quitadosAVistaDoLote ? S.quitadosAVistaDoLote(l) : []).length;
    const pagos = ps.filter(function (p) { return S.saldoDe(p) <= 0.004; }).length + q;
    const total = ps.length + q;
    const emCaixa = function (p) {
      return S.pagamentosDe(p.id).some(function (pg) { return (pg.valor || 0) > 0.004; });
    };
    const comAlgum = ps.filter(function (p) { return S.saldoDe(p) > 0.004 && emCaixa(p); }).length;
    if (pagos === total) return { cls: 'sit-pago', txt: 'pago' };
    if (pagos > q || comAlgum > 0) {
      return { cls: 'sit-parcial', txt: 'pago parcialmente (' + pagos + '/' + total + ' pagos' +
        (comAlgum ? ' · ' + comAlgum + ' em parte' : '') + ')' };
    }
    return { cls: 'sit-lancado', txt: 'sem pagamento' };
  }
  /* v233: filtro de situação com MAIS DE UMA escolha. "Sem pagamento"
     + "Pago parcialmente" = tudo que está em aberto; "Pago
     parcialmente" + "Pago" = projetos que já tiveram algum pagamento.
     Nada marcado = todas. */
  const SIT_LOTE = [['lancado', 'Sem pagamento'], ['parcial', 'Pago parcialmente'], ['pago', 'Pago']];

  /* Quem ainda não recebeu a produtividade. O filtro que interessa de
     verdade: médicos que ficaram de fora de um fechamento onde os
     colegas JÁ receberam — normalmente é cadastro incompleto ou uma
     remessa que saiu sem eles. */
  function renderPendentes() {
    const lotes = S.lotesProdutividade().filter(function (l) { return !l.cancelado; });
    const linhas = [];
    lotes.forEach(function (l) {
      const ps = S.todasParcelas().filter(function (p) { return l.titulo_ids.indexOf(p.titulo_id) > -1 && p.status !== 'cancelado'; });
      const loteTevePagamento = ps.some(function (p) {
        return S.pagamentosDe(p.id).some(function (pg) { return (pg.valor || 0) > 0.004; }); });
      ps.forEach(function (p) {
        const saldo = S.saldoDe(p);
        if (saldo <= 0.004) return;
        const cred = D.credor(p.credor) || {};
        const forma = S.formaDoCredor(p.credor);
        const trava = [];
        if (!cred.documento) trava.push('sem CPF/CNPJ');
        if (!forma) trava.push('sem forma de pagamento');
        else if (forma.codigo === 'pix' && !cred.pix) trava.push('sem chave PIX');
        if (p.aprovacao === 'pendente') trava.push('aguardando aprovação');
        linhas.push({ p: p, lote: l, saldo: saldo, pago: S.pagoDe(p.id), loteTevePagamento: loteTevePagamento, trava: trava });
      });
    });
    /* A ORDEM DA LISTA É A ORDEM DO TRABALHO.

       Quatro grupos, do que precisa de gente para o que já está
       resolvido:

         1. não classificado e "outro" — ninguém disse ainda se esse
            médico emite nota. É decisão humana, e enquanto não for
            tomada o sistema não cobra nada dele: se ficasse no fim
            da lista, não seria tomada nunca.
         2. PJ sem nota — a cobrança que está aberta.
         3. PJ com nota — conferido.
         4. SCP — não deve nota, não há o que fazer.

       Dentro de cada grupo valem os critérios de sempre (quem ficou
       para trás num fechamento já pago primeiro, depois competência
       e saldo), que são sobre urgência de PAGAMENTO. Esta ordem é
       sobre pendência de DOCUMENTO, e por isso vem antes: pagar sem
       a nota é o que já acontece hoje; o que falta é não esquecer
       da nota depois. */
    const ordemNf = function (x) {
      const regime = S.regimeDoCredor(x.p.credor);
      if (!S.regimeExigeNota(regime)) return (regime === 'scp') ? 4 : 1;
      return S.temNota(x.p) ? 3 : 2;
    };
    linhas.sort(function (a, b) {
      return ordemNf(a) - ordemNf(b) ||
        (b.loteTevePagamento ? 1 : 0) - (a.loteTevePagamento ? 1 : 0) ||
        a.lote.competencia.localeCompare(b.lote.competencia) || b.saldo - a.saldo;
    });
    const mostrar = soFicaramParaTras ? linhas.filter(function (x) { return x.loteTevePagamento; }) : linhas;
    const total = Math.round(mostrar.reduce(function (a, x) { return a + x.saldo; }, 0) * 100) / 100;

    U.el('pr-aba-pendentes').innerHTML =
      '<h2>Médicos sem pagamento de produtividade<span class="sub">repasse lançado com saldo em aberto</span></h2>' +
      '<div class="ap-acoes">' +
        '<button class="btn-sm' + (soFicaramParaTras ? ' btn-aprovar' : '') + '" id="pp-so-atras">' +
          (soFicaramParaTras ? 'Ver todos os pendentes' : 'Só quem ficou para trás em fechamento já pago (' +
            linhas.filter(function (x) { return x.loteTevePagamento; }).length + ')') + '</button>' +
      '</div>' +
      '<div class="ajuda">' + mostrar.length + ' médico(s) · ' + U.brl(total) + ' em aberto' +
        (mostrar.length ? ' · clique no projeto para ver os médicos · ' +
          '<a href="#" id="pp-abrir-todos">abrir todos</a> · <a href="#" id="pp-fechar-todos">fechar todos</a>' : '') + '</div>' +
      (mostrar.length
        ? '<table><thead><tr><th>Médico</th><th>Regime</th><th>Projeto</th><th>Competência</th><th class="num">Valor</th>' +
          '<th class="num">Pago</th><th class="num">Falta</th><th>Situação</th><th>Trava</th><th></th></tr></thead><tbody>' +
          /* v268: AGRUPADO POR PROJETO — os médicos soltos, de todos os
             projetos misturados, não se liam. Cada projeto abre com o
             nome, quantos e quanto falta; a ordem de dentro é a de
             sempre. */
          (function () {
            const grupos = {}, ordem = [];
            mostrar.forEach(function (x) {
              const c = D.centro(x.lote.centro) || {};
              const k = c.curto || c.nome || '—';
              if (!grupos[k]) { grupos[k] = []; ordem.push(k); }
              grupos[k].push(x);
            });
            ordem.sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
            return ordem.map(function (k) {
              const g = grupos[k];
              const tot = Math.round(g.reduce(function (a, x) { return a + x.saldo; }, 0) * 100) / 100;
              const ab = ppAbertos.has(k);
              /* v316: o projeto é uma linha só; os médicos ficam
                 escondidos e aparecem ao clicar. O cabeçalho já diz o
                 que importa sem abrir: quantos, quanto falta e quantas
                 notas estão faltando. */
              const faltaNf = g.filter(function (x) {
                return S.regimeExigeNota(S.regimeDoCredor(x.p.credor)) && !S.temNota(x.p); }).length;
              const travados = g.filter(function (x) { return x.trava.length; }).length;
              return '<tr class="cn-grupo pp-grupo" data-pp-proj="' + U.esc(k) + '" style="cursor:pointer" title="' +
                  (ab ? 'Esconder' : 'Ver') + ' os médicos deste projeto"><td colspan="6"><b>' + (ab ? '▾ ' : '▸ ') + U.esc(k) +
                  '</b> <span class="sub">· ' + g.length + ' médico(s)' +
                  (faltaNf ? ' · ' + faltaNf + ' sem NF' : '') + (travados ? ' · ' + travados + ' com trava' : '') +
                  '</span></td><td class="num"><b>' + U.brl(tot) + '</b></td><td colspan="3"></td></tr>' +
                (ab ? g.map(linhaPendente).join('') : '');
            }).join('');
          })() + '</tbody></table>'
        : '<div class="vazio"><strong>Ninguém pendente.</strong>' + (soFicaramParaTras
            ? 'Ninguém ficou para trás em fechamento já pago. "Ver todos os pendentes" mostra o resto.'
            : 'Toda produtividade lançada já foi paga.') + '</div>');
    function linhaPendente(x) {
            const c = D.centro(x.lote.centro) || {};
            const s = situacaoParcela(x.p);
            const regime = S.regimeDoCredor(x.p.credor);
            const exigeNf = S.regimeExigeNota(regime);
            return '<tr><td class="desc">' + U.esc(ERP.lancamento.nomeCredor(x.p.credor) || '—') + '</td>' +
              /* O regime aparece com a MESMA cor do botão da nota:
                 quem exige e está sem fica vermelho dos dois lados,
                 e a linha se lê de uma vez só. "Não classificado"
                 usa o selo de pendência porque é pendência — de
                 cadastro, não de nota. */
              '<td>' + (regime === 'scp'
                ? '<span class="badge">SCP</span>'
                : exigeNf
                  ? '<span class="badge ' + (S.temNota(x.p) ? 'b-pago' : 'b-reprovado') + '">PJ</span>'
                  : '<span class="badge b-pendente" title="Classifique o médico em Cadastros › Médicos. ' +
                    'Enquanto não for, não cobra nota.">' +
                    U.esc(regime ? S.rotuloRegime(regime) : 'Não classificado') + '</span>') + '</td>' +
              '<td class="desc">' + U.esc(c.curto || c.nome || '—') + '</td>' +
              '<td class="mono">' + U.fComp(x.lote.competencia) + '</td>' +
              '<td class="num">' + U.brl(x.p.valor) + '</td>' +
              '<td class="num">' + (x.pago > 0.004 ? U.brl(x.pago) : '—') + '</td>' +
              '<td class="num">' + U.brl(x.saldo) + '</td>' +
              '<td><span class="badge ' + s.cls + '">' + s.txt + '</span>' +
                (x.loteTevePagamento ? '<div class="sub">colegas do mesmo fechamento já receberam</div>' : '') + '</td>' +
              '<td class="sub">' + (x.trava.length ? U.esc(x.trava.join(' · ')) : '—') + '</td>' +
              '<td class="acoes">' +
                /* O botão da nota aqui é o mesmo do contas a pagar —
                   mesma janela, mesma sugestão de retenção. Quem
                   trabalha a produtividade não precisa trocar de
                   módulo para anexar a nota que acabou de chegar. */
                (exigeNf
                  ? '<button class="btn-sm ' + (S.temNota(x.p) ? 'btn-nf-ok' : 'btn-nf-falta') +
                    '" data-lp-nf="' + x.p.id + '">' + (S.temNota(x.p) ? 'NF ok' : 'Falta NF') + '</button> '
                  : '<button class="btn-sm btn-nf-na" data-lp-nf="' + x.p.id + '">NF —</button> ') +
                '<button class="btn-sm" data-lp-medico="' + x.p.id + '">' + rotuloComposicao(x.p) + '</button>' +
                botaoQuitar(x.p) + '</td></tr>';
    }
    document.querySelectorAll('#pr-aba-pendentes [data-lp-quitar]').forEach(function (b) {
      b.addEventListener('click', function () { quitarSaldo(this.dataset.lpQuitar, function () { renderPendentes(); }); });
    });
    document.querySelectorAll('#pr-aba-pendentes [data-lp-medico]').forEach(function (b) {
      b.addEventListener('click', function () { detalheMedico(this.dataset.lpMedico); });
    });
    document.querySelectorAll('#pr-aba-pendentes [data-lp-nf]').forEach(function (b) {
      b.addEventListener('click', function () {
        /* Redesenha ao fechar: a nota que acabou de entrar muda a
           cor do botão e o lugar da linha na lista. Sem isto, a
           pessoa anexa a nota e a tela continua dizendo que falta. */
        ERP.contas.abrirNF(this.dataset.lpNf, function () { renderPendentes(); });
      });
    });
    document.querySelectorAll('#pr-aba-pendentes [data-pp-proj]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        const k = this.dataset.ppProj;
        if (ppAbertos.has(k)) ppAbertos.delete(k); else ppAbertos.add(k);
        renderPendentes();
      });
    });
    if (U.el('pp-abrir-todos')) U.el('pp-abrir-todos').addEventListener('click', function (e) {
      e.preventDefault();
      document.querySelectorAll('#pr-aba-pendentes [data-pp-proj]').forEach(function (tr) { ppAbertos.add(tr.dataset.ppProj); });
      renderPendentes();
    });
    if (U.el('pp-fechar-todos')) U.el('pp-fechar-todos').addEventListener('click', function (e) {
      e.preventDefault(); ppAbertos.clear(); renderPendentes();
    });
    if (U.el('pp-so-atras')) U.el('pp-so-atras').addEventListener('click', function () { soFicaramParaTras = !soFicaramParaTras; renderPendentes(); });
  }

  function renderLotes() {
    const todos = S.lotesProdutividade();
    /* Com 40 lançamentos por mês, em meio ano a tela vira uma lista
       ingovernável — daí os filtros por competência, projeto, data de
       importação e situação. */
    const comps = todos.map(function (l) { return l.competencia; })
      .filter(function (v, i, a) { return a.indexOf(v) === i; }).sort().reverse();
    const projs = todos.map(function (l) { return l.centro; })
      .filter(function (v, i, a) { return a.indexOf(v) === i; })
      .map(function (id) { return D.centro(id) || { id: id, curto: id }; })
      .sort(function (a, b) { return String(a.curto || a.nome).localeCompare(String(b.curto || b.nome)); });

    /* CANCELADOS E SUBSTITUÍDOS FICAM ESCONDIDOS POR PADRÃO (v173):
       cada substituição deixa o fechamento anterior na lista, e com
       o tempo eles eram metade da tela. Continuam no histórico — a
       caixa "Ocultar" desmarcada mostra todos. */
    /* Só o que foi CANCELADO (a substituição cancela o anterior).
       "Sem títulos" não entra: é cabeçalho órfão, uma anomalia que
       precisa ser vista para ser substituída. */
    const morto = function (l) { return !!l.cancelado; };
    const ocultar = !fLote.mostrarCanc;
    let escondidos = 0;
    const lotes = todos.filter(function (l) {
      if (fLote.comp && l.competencia !== fLote.comp) return false;
      if (fLote.centro && l.centro !== fLote.centro) return false;
      const dataImp = U.dataLocal(l.criado_em);
      if (fLote.de && dataImp < fLote.de) return false;
      if (fLote.ate && dataImp > fLote.ate) return false;
      if (fLote.sit && fLote.sit.length) {
        const s = situacaoLote(l);
        if (fLote.sit.indexOf(s.cls.replace('sit-', '')) < 0) return false;
      }
      if (fLote.busca) {
        const c = D.centro(l.centro) || {};
        const alvo = ((c.curto || '') + ' ' + (c.nome || '') + ' ' + (l.criado_por || '') + ' ' + l.competencia).toLowerCase();
        if (alvo.indexOf(fLote.busca.toLowerCase()) < 0) return false;
      }
      if (ocultar && morto(l)) { escondidos++; return false; }
      return true;
    });
    /* v268: os quatro números que importam, por linha e no total. */
    const resumos = {};
    lotes.forEach(function (l) { resumos[l.id] = S.resumoDoLote(l); });
    const somaR = function (k) {
      return Math.round(lotes.filter(function (l) { return !l.cancelado; })
        .reduce(function (a, l) { return a + resumos[l.id][k]; }, 0) * 100) / 100;
    };
    const totalValor = somaR('produtividade');

    U.el('pr-aba-lotes').innerHTML =
      '<div class="filtros">' +
        '<div class="f"><label for="lp-f-comp">Competência</label><select id="lp-f-comp"><option value="">Todas</option>' +
          comps.map(function (c) { return '<option value="' + c + '"' + (fLote.comp === c ? ' selected' : '') + '>' + U.fComp(c) + '</option>'; }).join('') + '</select></div>' +
        '<div class="f"><label for="lp-f-proj">Projeto</label><select id="lp-f-proj"><option value="">Todos</option>' +
          projs.map(function (c) { return '<option value="' + c.id + '"' + (fLote.centro === c.id ? ' selected' : '') + '>' + U.esc(c.curto || c.nome) + '</option>'; }).join('') + '</select></div>' +
        '<div class="f"><label for="lp-f-de">Importado de</label><input type="date" id="lp-f-de" value="' + (fLote.de || '') + '"></div>' +
        '<div class="f"><label for="lp-f-ate">até</label><input type="date" id="lp-f-ate" value="' + (fLote.ate || '') + '"></div>' +
        '<div class="f"><span class="rotulo">Situação</span><div class="f-marcas" id="lp-f-sit">' +
          SIT_LOTE.map(function (o) {
            const on = (fLote.sit || []).indexOf(o[0]) > -1;
            return '<label class="' + (on ? 'sel' : '') + '"><input type="checkbox" value="' + o[0] + '"' +
              (on ? ' checked' : '') + '> ' + o[1] + '</label>';
          }).join('') + '</div></div>' +
        '<div class="f"><label for="lp-f-busca">Buscar</label><input id="lp-f-busca" placeholder="projeto, quem importou…" value="' + U.esc(fLote.busca || '') + '"></div>' +
        '<button class="btn-sm" id="lp-f-limpar" style="align-self:flex-end">Limpar</button>' +
        '<button class="btn-linha" id="lp-relatorio" style="align-self:flex-end">Relatórios</button>' +
        '<label style="font-weight:400;display:flex;gap:6px;align-items:center;align-self:flex-end;margin:0 0 6px">' +
          '<input type="checkbox" id="lp-f-ocultar" style="width:auto"' + (ocultar ? ' checked' : '') + '> ' +
          'Ocultar produtividades canceladas ou substituídas</label>' +
      '</div>' +
      '<div class="ajuda">' + lotes.length + ' de ' + todos.length + ' lançamento(s)' +
        (escondidos ? ' · ' + escondidos + ' cancelado(s) ou substituído(s) oculto(s)' : '') + '</div>' +
      (lotes.length ? '<div class="pr-totais">' +
          '<div><span>Produtividade total</span><b>' + U.brl(totalValor) + '</b></div>' +
          '<div><span>Já pago</span><b>' + U.brl(somaR('pago')) + '</b></div>' +
          '<div><span>Líquido a pagar</span><b>' + U.brl(somaR('a_pagar')) + '</b></div>' +
          '<div><span>Liberado para pagamento</span><b>' + U.brl(somaR('liberado')) + '</b>' +
            (somaR('bloqueado') > 0.004 ? '<em>' + U.brl(somaR('bloqueado')) + ' bloqueado</em>' : '') + '</div>' +
        '</div>' : '') +
      (lotes.length ? '<table class="pr-lotes"><thead><tr><th>Importado em</th><th>Projeto</th><th>Competência</th>' +
        '<th class="num">Médicos</th><th class="num">Produtividade</th><th class="num">Pago</th>' +
        '<th class="num">A pagar</th><th class="num">Liberado</th><th>Situação</th><th></th></tr></thead><tbody>' +
        lotes.map(function (l) {
          const c = D.centro(l.centro) || {};
          const s = situacaoLote(l);
          const r = resumos[l.id];
          const conf = S.confirmacaoDoLote(l);
          /* v383: custo de outro mês de um lançamento de vários meses —
             linha só informativa; tudo se faz no lançamento principal. */
          if (l.parte_de) {
            const pr = todos.find(function (x) { return x.id === l.parte_de; }) || {};
            return '<tr class="' + (l.cancelado ? '' : conf.confirmado ? 'pr-conf' : 'pr-naoconf') + '">' +
              '<td class="mono">' + U.fData(U.dataLocal(l.criado_em)) + '<div class="sub">' + U.esc(l.criado_por) + '</div></td>' +
              '<td class="desc">' + U.esc(c.curto || c.nome || '—') + '</td>' +
              '<td class="mono">' + U.fComp(l.competencia) + '</td>' +
              '<td class="num">' + (l.medicos || 0) + '</td>' +
              '<td class="num">' + U.brl(l.valor_produtividade || l.valor) + '</td>' +
              '<td class="num">—</td><td class="num">—</td><td class="num">—</td>' +
              '<td><span class="badge ' + (l.cancelado ? 'b-cancelado' : 'b-pendente') + '">' +
                (l.cancelado ? 'cancelado' : 'custo deste mês') + '</span>' +
                '<div class="sub">pago no lançamento de ' + (pr.competencia ? U.fComp(pr.competencia) : '—') + '</div></td>' +
              '<td class="acoes"></td></tr>';
          }
          /* v268: confirmado em verde claro, aguardando em amarelo claro
             — a linha inteira, para ler a lista de relance. */
          return '<tr class="' + (l.cancelado ? '' : conf.confirmado ? 'pr-conf' : 'pr-naoconf') + '">' +
            '<td class="mono">' + U.fData(U.dataLocal(l.criado_em)) +
            '<div class="sub">' + U.esc(l.criado_por) + '</div></td>' +
            '<td class="desc">' + U.esc(c.curto || c.nome || '—') + '</td>' +
            '<td class="mono">' + U.fComp(l.competencia) + '</td>' +
            '<td class="num">' + r.medicos + '</td>' +
            '<td class="num">' + U.brl(r.produtividade) + '</td>' +
            '<td class="num">' + U.brl(r.pago) + '</td>' +
            '<td class="num">' + U.brl(r.a_pagar) + '</td>' +
            '<td class="num">' + U.brl(r.liberado) + (r.bloqueado > 0.004 ? '<div class="sub erro">' + U.brl(r.bloqueado) + ' bloqueado</div>' : '') + '</td>' +
            /* A CONFIRMAÇÃO da produtividade é o que destrava o
               pagamento: enquanto não vem, o valor é número de
               trabalho e o financeiro não paga. A função existia no
               sistema e não tinha tela nenhuma — quem precisava
               confirmar não tinha onde. */
            '<td><span class="badge ' + s.cls + '">' + s.txt +
              (l.cancelado_parcial && !l.cancelado ? ' · cancelado em parte' : '') + '</span>' +
              (!l.cancelado
                ? (conf.confirmado
                    ? '<div class="sub" title="' + U.esc(conf.por || '') + '">✓ ' + (conf.auto ? 'confirmada pela conciliação em ' : 'confirmada em ') +
                      U.fData(U.dataLocal(conf.em)) + '</div>'
                    : (function () {
                        const sl = S.situacaoLoteProdutividade(l);
                        return '<div class="sub" style="color:var(--amber,#8a6d00)" data-lp-sit="' + l.id + '">' +
                          U.esc(sl.situacao) + '</div>';
                      })())
                : '') + '</td>' +
            '<td class="acoes"><button class="btn-sm ' + (l.cancelado ? '' : conf.confirmado ? 'btn-conf' : 'btn-naoconf') +
              '" data-lp-ver="' + l.id + '">' +
              (loteAberto === l.id ? 'Fechar' : 'Ver detalhe') + '</button>' +
              (!l.cancelado && S.notasHerdaveis && S.notasHerdaveis(l.centro, l.competencia, l.titulo_ids || []).length
                ? '<button class="btn-sm" data-lp-herdar="' + l.id + '" title="Trazer as NFs que estavam anexadas no fechamento substituído">Trazer NFs do anterior</button>' : '') +
              (S.arquivoDoFechamento({ lote: l.id })
                ? '<button class="btn-sm" data-lp-arq="' + l.id + '" title="Abrir o arquivo que gerou este fechamento">Ver arquivo</button>' : '') +
              (!l.cancelado && !conf.confirmado && S.pode('confirmar_produtividade')
                ? '<button class="btn-sm btn-aprovar" data-lp-confirmar="' + l.id + '">' +
                  'Confirmar fechamento</button>' : '') +
              (!l.cancelado && l.confirmado_em && S.pode('confirmar_produtividade')
                ? '<button class="btn-sm" data-lp-desconfirmar="' + l.id + '">Desfazer confirmação</button>' : '') +
              (!l.cancelado ? (S.podeCorrigirProdutividade()
                  ? '<button class="btn-sm" data-lp-editar="' + l.id + '">Editar</button>'
                  : '<button class="btn-sm" data-lp-fat="' + l.id + '">Valor a faturar</button>') +
                '<button class="btn-sm btn-cancelar" data-lp-cancelar="' + l.id + '">Cancelar</button>' : '') +
              '</td></tr>' +
            (loteAberto === l.id ? detalheLote(l) : '');
        }).join('') + '</tbody></table>'
        : '<div class="vazio"><strong>Nenhum lançamento com esses filtros.</strong>Limpe os filtros para ver todos.</div>');
    ligarLotes();
  }

  /* Detalhe do lote: o que importa é médico, plantões, horas, valor e
     principalmente a situação. Cliente, projeto e setor saíram daqui —
     projeto e competência já estão na linha do lote, e o setor abre no
     detalhe do médico (botão "Plantões"). */
  /* Os itens da parcela dizem de que formato ela veio: plantão (setor ×
     tipo, com horas) ou procedimento (especialidade × procedimento,
     só quantidade). Lançamento antigo, sem a marca, é plantão. */
  /* v174: além de plantão e procedimento, LAUDO (radiologia). Os
     dois últimos são contados por quantidade, sem horas. */
  const VOC = {
    plantao: { sing: 'plantão', plur: 'plantões', Plur: 'Plantões', colA: 'Setor', colB: 'Tipo' },
    procedimento: { sing: 'procedimento', plur: 'procedimentos', Plur: 'Procedimentos', colA: 'Especialidade', colB: 'Procedimento' },
    laudo: { sing: 'laudo', plur: 'laudos', Plur: 'Laudos', colA: 'Projeto', colB: 'Prioridade' },
    atendimento: { sing: 'item', plur: 'itens', Plur: 'Itens', colA: 'Projeto', colB: 'Composição' }
  };
  const UNIDADE_DO_FORMATO = { procedimentos: 'procedimento', laudos: 'laudo', repasse: 'atendimento', equipe: 'plantao' };
  const vocDoArquivo = function (L) { return VOC[UNIDADE_DO_FORMATO[(L || {}).formato] || 'plantao']; };
  const unidadeDa = function (p) {
    const it = (p && p.itens) || [];
    if (!it.length) return 'plantao';
    const u = it[0].unidade || 'plantao';
    return VOC[u] && it.every(function (i) { return (i.unidade || 'plantao') === u; }) ? u : 'plantao';
  };
  /* "Sem horas": a composição é por quantidade (procedimento ou laudo). */
  const ehProcedimento = function (p) { return unidadeDa(p) !== 'plantao'; };
  const rotuloComposicao = function (p) { return VOC[unidadeDa(p)].Plur; };

  /* ── RELATÓRIO DOS LANÇAMENTOS (v235) ────────────────────
     Para descobrir quem AINDA NÃO RECEBEU de cada produtividade.
     Escolhe-se um ou mais projetos, a competência e a situação do
     médico; marcam-se os lançamentos, e cada um sai numa aba do
     Excel — sempre com a situação, o valor da produtividade, o pago
     e o saldo de cada médico. */
  let fRel = null;
  const SIT_MED = [['sem', 'Sem pagamento'], ['parcial', 'Pago parcialmente'], ['pago', 'Pago']];
  /* Situação do médico pelo PAGAMENTO (o bloqueio vai na observação:
     bloqueado também é "não recebeu"). */
  function sitMedico(p) {
    if (p.status === 'cancelado') return { k: 'cancelado', txt: 'Cancelado' };
    if (p.status === 'pago' || S.saldoDe(p) <= 0.004) return { k: 'pago', txt: 'Pago' };
    if (S.pagoDe(p.id) > 0.004) return { k: 'parcial', txt: 'Pago parcialmente' };
    return { k: 'sem', txt: 'Sem pagamento' };
  }
  /* v344: os dados bancários de cada médico saem SEMPRE no relatório
     do projeto — PIX (tipo e chave) ou banco, agência e conta. */
  function bancarioDe(cred) {
    cred = cred || {};
    const pix = !!String(cred.pix || '').trim();
    const ted = !!(cred.banco || cred.agencia || cred.conta_bancaria);
    return {
      forma: cred.forma_pagamento === 'pix' || (pix && !ted) ? 'PIX'
        : cred.forma_pagamento === 'ted' || ted ? 'Transferência' : 'não cadastrado',
      tipo_chave: pix ? (cred.tipo_chave || '') : '',
      chave: pix ? String(cred.pix).trim() : '',
      banco: cred.banco || '', agencia: cred.agencia || '', conta_bancaria: cred.conta_bancaria || ''
    };
  }
  function linhasDoLote(l, sits) {
    return S.todasParcelas().filter(function (p) { return l.titulo_ids.indexOf(p.titulo_id) > -1; })
      .map(function (p) {
        const sm = sitMedico(p);
        const cred = D.credor(p.credor) || {};
        const pgs = S.pagamentosDe(p.id);
        const ult = pgs.map(function (x) { return x.data; }).sort().pop() || '';
        const emCurso = Math.round(S.emCursoDe(p.id).reduce(function (a, x) { return a + (x.valor || 0); }, 0) * 100) / 100;
        const bl = bloqueioDa(p, l);
        const pago = sm.k === 'cancelado' ? 0 : Math.round(S.pagoDe(p.id) * 100) / 100;
        return Object.assign(bancarioDe(cred), {
          medico: cred.nome || ERP.lancamento.nomeCredor(p.credor) || '', documento: cred.documento || '',
          sit: sm.k, situacao: sm.txt, valor: p.valor, pago: pago, em_curso: emCurso,
          saldo: sm.k === 'cancelado' ? 0 : S.saldoDe(p), ultimo: ult ? U.fData(ult) : '',
          obs: [bl && sm.k !== 'pago' ? 'bloqueado' + (bl.motivo ? ': ' + bl.motivo : '') : '',
            sm.k === 'cancelado' ? (p.sem_pagamento ? 'sem pagamento decidido' : 'título cancelado') +
              (p.sem_pagamento && p.sem_pagamento.motivo ? ': ' + p.sem_pagamento.motivo : '') : '',
            emCurso > 0 ? 'pagamento em andamento (solicitado, ainda não pago)' : '']
            .filter(Boolean).join(' · ')
        });
      })
      /* v268: quem recebeu tudo à vista também é produtividade do mês */
      .concat(S.quitadosAVistaDoLote(l).map(function (q) {
        const cred = (q.credor && D.credor(q.credor)) || {};
        return Object.assign(bancarioDe(cred), { medico: q.medico, documento: cred.documento || '', sit: 'pago', situacao: 'Pago antecipado',
          valor: q.valor, pago: q.pago, em_curso: 0, saldo: 0, ultimo: '', obs: 'recebeu à vista — sem título no fechamento' });
      }))
      .filter(function (x) { return !sits.length || sits.indexOf(x.sit) > -1; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico, 'pt-BR', { sensitivity: 'base' }); });
  }
  function abrirRelatorio() {
    const todos = S.lotesProdutividade().filter(function (l) { return !l.cancelado; });
    if (!todos.length) return ERP.app.aviso('Nenhuma produtividade lançada.', 'erro');
    fRel = fRel || { centros: fLote.centro ? [fLote.centro] : [], comp: fLote.comp || '', sits: ['sem', 'parcial'], marcados: null };
    const projs = todos.map(function (l) { return l.centro; })
      .filter(function (v, i, a) { return a.indexOf(v) === i; })
      .map(function (id) { return D.centro(id) || { id: id, curto: id }; })
      .sort(function (a, b) { return String(a.curto || a.nome).localeCompare(String(b.curto || b.nome), 'pt-BR'); });
    const comps = todos.map(function (l) { return l.competencia; })
      .filter(function (v, i, a) { return a.indexOf(v) === i; }).sort().reverse();
    ERP.app.modal({
      titulo: 'Relatório de produtividade',
      fecharTxt: 'Cancelar',
      corpo: '<div class="ajuda">Escolha os projetos, a competência e a situação dos médicos. Cada lançamento ' +
          'marcado sai numa aba do Excel, com a situação, o valor, o pago e o saldo de cada médico.</div>' +
        '<div class="filtros" style="margin-top:8px">' +
          '<div class="f"><label for="rl-comp">Competência</label><select id="rl-comp"><option value="">Todas</option>' +
            comps.map(function (c) { return '<option value="' + c + '"' + (fRel.comp === c ? ' selected' : '') + '>' + U.fComp(c) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="f"><span class="rotulo">Situação do médico</span><div class="f-marcas" id="rl-sit">' +
            SIT_MED.map(function (o) {
              const on = fRel.sits.indexOf(o[0]) > -1;
              return '<label class="' + (on ? 'sel' : '') + '"><input type="checkbox" value="' + o[0] + '"' + (on ? ' checked' : '') + '> ' + o[1] + '</label>';
            }).join('') + '</div><div class="sub">nenhuma marcada = todos os médicos</div></div>' +
        '</div>' +
        '<label for="rl-busca">Projetos</label>' +
        '<input id="rl-busca" placeholder="buscar projeto…" style="margin-bottom:4px">' +
        '<div style="display:flex;gap:6px;margin-bottom:4px"><button class="btn-sm" id="rl-proj-todos">Marcar todos</button>' +
          '<button class="btn-sm" id="rl-proj-nenhum">Nenhum</button><span class="sub" style="align-self:center">nenhum marcado = todos</span></div>' +
        '<div id="rl-projs" class="f-marcas" style="max-height:150px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:6px;padding:6px">' +
          projs.map(function (c) {
            const on = fRel.centros.indexOf(c.id) > -1;
            return '<label class="' + (on ? 'sel' : '') + '" data-nome="' + U.esc(String(c.curto || c.nome || '').toLowerCase()) + '">' +
              '<input type="checkbox" value="' + c.id + '"' + (on ? ' checked' : '') + '> ' + U.esc(c.curto || c.nome) + '</label>';
          }).join('') + '</div>' +
        '<label style="margin-top:10px">Lançamentos (cada um vira uma aba)</label>' +
        '<div id="rl-lotes"></div>',
      acoes: [{ txt: 'Gerar relatório', cls: 'btn-aprovar', fn: gerarRelatorio }],
      aoAbrir: function () {
        const caixas = function (id) {
          return Array.prototype.slice.call(document.querySelectorAll('#' + id + ' input:checked')).map(function (c) { return c.value; });
        };
        const ler = function () {
          fRel.comp = U.val('rl-comp'); fRel.sits = caixas('rl-sit'); fRel.centros = caixas('rl-projs');
          document.querySelectorAll('#rl-sit label, #rl-projs label').forEach(function (lb) {
            lb.classList.toggle('sel', lb.querySelector('input').checked); });
        };
        const desenharLotes = function () {
          const lotes = lotesDoRelatorio();
          if (fRel.marcados === null) fRel.marcados = {};
          U.el('rl-lotes').innerHTML = lotes.length
            ? '<div style="display:flex;gap:6px;margin-bottom:4px"><button class="btn-sm" id="rl-lt-todos">Marcar todos</button>' +
                '<button class="btn-sm" id="rl-lt-nenhum">Nenhum</button></div>' +
              '<div style="max-height:220px;overflow:auto"><table><thead><tr><th></th><th>Projeto</th><th>Competência</th>' +
              '<th class="num">Médicos</th><th class="num">Valor</th><th class="num">Saldo a pagar</th></tr></thead><tbody>' +
              lotes.map(function (l) {
                const c = D.centro(l.centro) || {};
                const on = fRel.marcados[l.id] !== false;
                const ps = S.todasParcelas().filter(function (p) { return l.titulo_ids.indexOf(p.titulo_id) > -1 && p.status !== 'cancelado'; });
                const saldo = Math.round(ps.reduce(function (a, p) { return a + S.saldoDe(p); }, 0) * 100) / 100;
                return '<tr><td><input type="checkbox" style="width:auto" data-rl-lote="' + l.id + '"' + (on ? ' checked' : '') + '></td>' +
                  '<td class="desc">' + U.esc(c.curto || c.nome || '—') + (l.arquivo ? '<div class="sub">' + U.esc(l.arquivo) + '</div>' : '') + '</td>' +
                  '<td class="mono">' + U.fComp(l.competencia) + '</td><td class="num">' + l.medicos + '</td>' +
                  '<td class="num">' + U.brl(l.valor) + '</td><td class="num">' + U.brl(saldo) + '</td></tr>';
              }).join('') + '</tbody></table></div>'
            : '<div class="vazio"><strong>Nenhum lançamento com esses filtros.</strong></div>';
          document.querySelectorAll('[data-rl-lote]').forEach(function (c) {
            c.addEventListener('change', function () { fRel.marcados[this.dataset.rlLote] = this.checked; });
          });
          const marcaTodos = function (v) { return function () {
            lotesDoRelatorio().forEach(function (l) { fRel.marcados[l.id] = v; }); desenharLotes(); }; };
          if (U.el('rl-lt-todos')) { U.el('rl-lt-todos').addEventListener('click', marcaTodos(true));
            U.el('rl-lt-nenhum').addEventListener('click', marcaTodos(false)); }
        };
        U.el('rl-comp').addEventListener('change', function () { ler(); desenharLotes(); });
        document.querySelectorAll('#rl-sit input, #rl-projs input').forEach(function (c) {
          c.addEventListener('change', function () { ler(); desenharLotes(); });
        });
        U.el('rl-busca').addEventListener('input', function () {
          const q = this.value.trim().toLowerCase();
          document.querySelectorAll('#rl-projs label').forEach(function (lb) {
            lb.style.display = !q || lb.dataset.nome.indexOf(q) > -1 ? '' : 'none'; });
        });
        const marcaProj = function (v) { return function () {
          document.querySelectorAll('#rl-projs label').forEach(function (lb) {
            if (lb.style.display !== 'none') lb.querySelector('input').checked = v; });
          ler(); desenharLotes(); }; };
        U.el('rl-proj-todos').addEventListener('click', marcaProj(true));
        U.el('rl-proj-nenhum').addEventListener('click', marcaProj(false));
        desenharLotes();
      }
    });
  }
  function lotesDoRelatorio() {
    return S.lotesProdutividade().filter(function (l) {
      if (l.cancelado) return false;
      if (fRel.comp && l.competencia !== fRel.comp) return false;
      if (fRel.centros.length && fRel.centros.indexOf(l.centro) < 0) return false;
      return true;
    }).sort(function (a, b) {
      const ca = D.centro(a.centro) || {}, cb = D.centro(b.centro) || {};
      return String(ca.curto || ca.nome || '').localeCompare(String(cb.curto || cb.nome || ''), 'pt-BR') ||
        String(b.competencia).localeCompare(String(a.competencia));
    });
  }
  function gerarRelatorio() {
    const lotes = lotesDoRelatorio().filter(function (l) { return (fRel.marcados || {})[l.id] !== false; });
    if (!lotes.length) return ERP.app.aviso('Marque ao menos um lançamento.', 'erro');
    gerarRelatorioDe(lotes, fRel.sits.slice(), fRel.comp ? U.fComp(fRel.comp) : 'Todas', fRel.comp || 'todas');
  }
  /* A geração em si, para quem tem a lista de lançamentos na mão —
     a aba de Lançamentos e a conciliação bancária (v235). */
  function gerarRelatorioDe(lotes, sits, compTxt, compArq) {
    const sitTxt = sits.length ? SIT_MED.filter(function (o) { return sits.indexOf(o[0]) > -1; })
      .map(function (o) { return o[1]; }).join(', ') : 'Todas';
    const e = D.empresa || {};
    const emitido = ['Emitido em', U.fData(U.hoje()) + ' por ' + ((S.usuario() || {}).nome || '')];
    /* simetria: toda coluna de valor com a mesma largura */
    const W = 16;
    const colunas = [
      { titulo: 'Médico', largura: 38, valor: x => x.medico },
      { titulo: 'CPF/CNPJ', largura: 18, valor: x => x.documento },
      { titulo: 'Situação', largura: 18, valor: x => x.situacao },
      { titulo: 'Valor da produtividade', largura: W, tipo: 'numero', valor: x => x.valor },
      { titulo: 'Valor pago', largura: W, tipo: 'numero', valor: x => x.pago },
      { titulo: 'Em pagamento', largura: W, tipo: 'numero', valor: x => x.em_curso },
      { titulo: 'Saldo a pagar', largura: W, tipo: 'numero', valor: x => x.saldo },
      { titulo: 'Último pagamento', largura: 14, tipo: 'data', valor: x => x.ultimo },
      { titulo: 'Forma de pagamento', largura: 14, valor: x => x.forma },
      { titulo: 'Tipo de chave PIX', largura: 14, valor: x => x.tipo_chave },
      { titulo: 'Chave PIX', largura: 30, valor: x => x.chave },
      { titulo: 'Banco', largura: 14, valor: x => x.banco },
      { titulo: 'Agência', largura: 10, valor: x => x.agencia },
      { titulo: 'Conta', largura: 16, valor: x => x.conta_bancaria },
      { titulo: 'Observação', largura: 40, valor: x => x.obs }
    ];
    const soma = (ls, k) => Math.round(ls.reduce(function (a, x) { return a + (x[k] || 0); }, 0) * 100) / 100;
    const resumo = [];
    const abas = lotes.map(function (l) {
      const c = D.centro(l.centro) || {};
      const nome = c.curto || c.nome || 'Projeto';
      const ls = linhasDoLote(l, sits);
      const conta = function (k) { return ls.filter(function (x) { return x.sit === k; }).length; };
      const cf = S.confirmacaoDoLote(l);
      const conf = cf.confirmado ? (cf.auto ? 'confirmado pela conciliação em ' : 'confirmado em ') + U.fData(U.dataLocal(cf.em)) +
        (!cf.auto && cf.por ? ' por ' + cf.por : '') : 'NÃO confirmado (previsto)';
      resumo.push({ projeto: nome, comp: U.fComp(l.competencia), arquivo: l.arquivo || '', fechamento: conf,
        medicos: ls.length, sem: conta('sem'), parcial: conta('parcial'), pagos: conta('pago'),
        valor: soma(ls, 'valor'), pago: soma(ls, 'pago'), em_curso: soma(ls, 'em_curso'), saldo: soma(ls, 'saldo') });
      return {
        titulo: nome + ' ' + U.fComp(l.competencia),
        colunas: colunas, linhas: ls,
        cabecalho: [[e.nome || 'HJM Dom Pedro', '', 'CNPJ', e.cnpj || ''],
          ['Produtividade — ' + nome + ' · ' + U.fComp(l.competencia)],
          ['Arquivo', l.arquivo || '—'], ['Fechamento', conf], ['Situação dos médicos', sitTxt], emitido],
        rodape: [[], ['Médicos no relatório', String(ls.length)],
          ['Sem pagamento', String(conta('sem'))], ['Pago parcialmente', String(conta('parcial'))], ['Pago', String(conta('pago'))]]
          .concat(conta('cancelado') ? [['Cancelado', String(conta('cancelado'))]] : [])
          .concat([[], ['Valor da produtividade', soma(ls, 'valor')], ['Valor pago', soma(ls, 'pago')],
            ['Em pagamento', soma(ls, 'em_curso')], ['Saldo a pagar', soma(ls, 'saldo')]])
      };
    });
    const colResumo = [
      { titulo: 'Projeto', largura: 30, valor: x => x.projeto },
      { titulo: 'Competência', largura: 12, valor: x => x.comp },
      { titulo: 'Fechamento', largura: 30, valor: x => x.fechamento },
      { titulo: 'Médicos', largura: 10, tipo: 'inteiro', valor: x => x.medicos },
      { titulo: 'Sem pagamento', largura: 10, tipo: 'inteiro', valor: x => x.sem },
      { titulo: 'Pago parcialmente', largura: 10, tipo: 'inteiro', valor: x => x.parcial },
      { titulo: 'Pagos', largura: 10, tipo: 'inteiro', valor: x => x.pagos },
      { titulo: 'Valor da produtividade', largura: W, tipo: 'numero', valor: x => x.valor },
      { titulo: 'Valor pago', largura: W, tipo: 'numero', valor: x => x.pago },
      { titulo: 'Em pagamento', largura: W, tipo: 'numero', valor: x => x.em_curso },
      { titulo: 'Saldo a pagar', largura: W, tipo: 'numero', valor: x => x.saldo }
    ];
    const cabResumo = [[e.nome || 'HJM Dom Pedro', '', 'CNPJ', e.cnpj || ''],
      ['Produtividade — resumo dos lançamentos'],
      ['Competência', compTxt], ['Situação dos médicos', sitTxt], emitido];
    const rodResumo = [[], ['Lançamentos', String(resumo.length)],
      ['Valor da produtividade', soma(resumo, 'valor')], ['Valor pago', soma(resumo, 'pago')],
      ['Em pagamento', soma(resumo, 'em_curso')], ['Saldo a pagar', soma(resumo, 'saldo')]];
    ERP.app.fecharModal();
    const nomeArq = 'produtividade-' + compArq + '-' + U.hoje();
    if (abas.length === 1) {
      const a = abas[0];
      return ERP.exportar.abrir({ nome: nomeArq, titulo: a.titulo, subtitulo: 'Situação: ' + sitTxt,
        colunas: a.colunas, linhas: a.linhas, cabecalho: a.cabecalho, rodape: a.rodape });
    }
    /* Mais de um: a primeira aba é o RESUMO (qual produtividade ainda
       tem saldo), e depois uma aba por lançamento. PDF e CSV levam o
       resumo. */
    ERP.exportar.abrir({
      nome: nomeArq, titulo: 'Resumo', subtitulo: 'Situação: ' + sitTxt,
      colunas: colResumo, linhas: resumo, cabecalho: cabResumo, rodape: rodResumo,
      abas: [{ titulo: 'Resumo', colunas: colResumo, linhas: resumo, cabecalho: cabResumo, rodape: rodResumo }].concat(abas)
    });
  }

  /* Entrada para outras telas (a conciliação): já vem com os
     lançamentos escolhidos; aqui só se escolhe a situação dos médicos. */
  function relatorioDe(lotes) {
    if (!lotes || !lotes.length) return ERP.app.aviso('Marque ao menos uma produtividade.', 'erro');
    let sits = ['sem', 'parcial'];
    ERP.app.modal({
      titulo: 'Relatório de produtividade',
      fecharTxt: 'Cancelar',
      corpo: '<div class="ajuda">' + lotes.length + ' produtividade(s) marcada(s) — cada uma sai numa aba do Excel, ' +
          'com a situação, o valor, o pago e o saldo de cada médico.</div>' +
        '<div class="f" style="margin-top:8px"><span class="rotulo">Situação do médico</span><div class="f-marcas" id="rl-sit">' +
          SIT_MED.map(function (o) {
            const on = sits.indexOf(o[0]) > -1;
            return '<label class="' + (on ? 'sel' : '') + '"><input type="checkbox" value="' + o[0] + '"' + (on ? ' checked' : '') + '> ' + o[1] + '</label>';
          }).join('') + '</div><div class="sub">nenhuma marcada = todos os médicos</div></div>' +
        '<ul style="margin:8px 0 0 18px">' + lotes.map(function (l) {
          const c = D.centro(l.centro) || {};
          return '<li>' + U.esc(c.curto || c.nome || '—') + ' · ' + U.fComp(l.competencia) +
            (l.arquivo ? ' <span class="sub">' + U.esc(l.arquivo) + '</span>' : '') + '</li>';
        }).join('') + '</ul>',
      acoes: [{ txt: 'Gerar relatório', cls: 'btn-aprovar', fn: function () {
        const comps = lotes.map(function (l) { return l.competencia; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
        gerarRelatorioDe(lotes, sits, comps.length === 1 ? U.fComp(comps[0]) : comps.map(U.fComp).join(', '),
          comps.length === 1 ? comps[0] : 'varias');
      } }],
      aoAbrir: function () {
        document.querySelectorAll('#rl-sit input').forEach(function (c) {
          c.addEventListener('change', function () {
            sits = Array.prototype.slice.call(document.querySelectorAll('#rl-sit input:checked')).map(function (x) { return x.value; });
            this.parentNode.classList.toggle('sel', this.checked);
          });
        });
      }
    });
  }

  function detalheLote(l) {
    const ids = Array.isArray(l.titulo_ids) ? l.titulo_ids : [];
    const parcelas = S.todasParcelas().filter(function (p) { return ids.indexOf(p.titulo_id) > -1; });
    /* ── DETALHE VAZIO TEM DE DIZER POR QUE ─────────────────

       O lançamento guarda a lista dos títulos que ele gerou. Quando
       nenhum deles aparece aqui, a tela mostrava uma tabela vazia —
       e "vazio" pode ser duas coisas muito diferentes: o repasse não
       chegou ao banco, ou chegou e este perfil não o vê. As duas
       pedem providências opostas, e nenhuma delas é olhar mais
       forte para a tabela.

       Foi o que aconteceu com os quatro fechamentos de outubro: a
       gerência de produtividade não tinha permissão de gravar
       `titulos` nem `parcelas` (são do módulo Financeiro), então o
       cabeçalho do lote foi para o banco e os médicos não. Quem
       lançou continuava vendo tudo — estava na memória do navegador
       dela —, e quem abriu depois viu uma lista vazia sem uma
       palavra de explicação. */
    if (!parcelas.length) {
      /* QUEM DECIDE ENTRE AS DUAS CAUSAS É O SISTEMA, NÃO ELE.
         A versão anterior listava as duas e deixava a escolha para
         quem estava lendo — e as duas pedem providências opostas.
         Mas o cliente SABE qual é: se este perfil vê o módulo
         Financeiro, ele veria os títulos caso existissem; então
         não existem. Mostrar as duas hipóteses quando uma delas é
         verificável aqui é empurrar o diagnóstico para o usuário. */
      const veFin = S.veModulo('financeiro');
      return '<tr><td colspan="10" style="background:#fafbfc;padding:10px 8px">' +
        '<div class="aviso" style="border-left-color:var(--red)">' +
        '<b>Este lançamento aponta para ' + ids.length + ' título(s), e nenhum deles está aqui.</b> ' +
        (veFin
          ? 'Seu perfil vê o módulo Financeiro, onde os títulos moram — então não é falta de ' +
            'acesso seu: os títulos não chegaram ao banco quando este fechamento foi importado.' +
            '<div class="sub" style="margin-top:6px">O valor do cabeçalho (' + U.brl(l.valor) +
            ' · ' + l.medicos + ' médico(s)) é o que foi lançado. Para recuperar: <b>importe o ' +
            'mesmo arquivo de novo</b> neste projeto e competência — o sistema vai oferecer ' +
            '<b>Substituir o fechamento anterior</b>, que cancela este cabeçalho vazio e lança ' +
            'os médicos. Não cancele antes de importar: sem o arquivo em mãos, cancelar apaga ' +
            'o único registro que sobrou.</div>'
          : 'Seu perfil <b>não vê</b> o módulo Financeiro, onde os títulos moram — pode ser só ' +
            'isso, e não falta de lançamento.' +
            '<div class="sub" style="margin-top:6px">Antes de refazer qualquer coisa, peça a ' +
            'alguém que vê o Financeiro para abrir este mesmo detalhe. Se para essa pessoa os ' +
            'médicos aparecerem, o lançamento está certo e o que falta é acesso, em ' +
            'Administração › Perfis.</div>') +
        '</div></td></tr>';
    }
    const unidadesLote = parcelas.map(unidadeDa).filter(function (u, i, a) { return a.indexOf(u) === i; });
    const vocLote = VOC[unidadesLote.length === 1 ? unidadesLote[0] : 'plantao'];
    return '<tr><td colspan="10" style="background:#fafbfc;padding:10px 8px">' +
      '<table style="margin:0"><thead><tr><th>Médico</th>' +
      '<th class="num">' + vocLote.Plur + '</th><th class="num">Horas</th><th class="num">Valor</th>' +
      '<th class="num">Pago</th><th>Situação</th><th>Como recebe</th><th></th></tr></thead><tbody>' +
      /* v286: primeiro quem ainda não recebeu nada, depois os pagos em
         parte, depois os pagos (cancelados por último); dentro de cada
         grupo, ordem alfabética do médico. */
      parcelas.map(function (p) {
        const pg = S.pagoDe(p.id);
        const grupo = p.status === 'cancelado' ? 3
          : p.status === 'pago' || (pg > 0.004 && pg >= (p.valor || 0) - 0.004) ? 2
          : pg > 0.004 ? 1 : 0;
        return { p: p, g: grupo, n: String(ERP.lancamento.nomeCredor(p.credor) || '') };
      }).sort(function (a, b) {
        return a.g - b.g || a.n.localeCompare(b.n, 'pt-BR', { sensitivity: 'base' });
      }).map(function (x) { return x.p; }).map(function (p) {
        const itens = p.itens || [];
        const qtd = itens.reduce(function (s, i) { return s + (i.qtd || 0); }, 0);
        const min = itens.reduce(function (s, i) { return s + (i.minutos || 0); }, 0);
        const s = situacaoParcela(p, l);
        const pago = S.pagoDe(p.id);
        return '<tr><td class="desc">' + U.esc(ERP.lancamento.nomeCredor(p.credor) || '—') + '</td>' +
          '<td class="num">' + qtd + '</td>' +
          '<td class="num">' + (ehProcedimento(p) ? '—' : Math.floor(min / 60) + 'h' + String(min % 60).padStart(2, '0')) + '</td>' +
          '<td class="num">' + U.brl(p.valor) + (function () {
            /* v313: com retenção na NF do PJ, o valor da linha já é o
               líquido — mostra de onde ele vem. */
            const rt = S.retencaoDoTitulo(p.id);
            return rt && rt.retido > 0.004
              ? '<div class="sub">NF ' + U.brl(rt.bruto) + ' − retido ' + U.brl(rt.retido) + '</div>' : '';
          })() + '</td>' +
          '<td class="num">' + (pago > 0.004 ? U.brl(pago) : '—') + '</td>' +
          '<td><span class="badge ' + s.cls + '">' + s.txt + '</span>' +
            (s.motivo ? '<div class="sub">' + U.esc(s.motivo) + '</div>' : '') +
            /* De quem é a confirmação: do fechamento todo, só deste
               médico, ou de ninguém ainda (v177). */
            (l.cancelado || S.confirmacaoDoLote(l).confirmado ? ''
              : p.confirmado_em
                ? '<div class="sub" data-lp-conf-ind="' + p.id + '">✓ confirmado só este médico</div>'
                : '<div class="sub" style="color:var(--amber,#8a6d00)">aguardando confirmação</div>') + '</td>' +
          /* ── COMO RECEBE, AQUI ─────────────────────────────────
             O impedimento de pagamento era descoberto duas telas
             depois, no contas a pagar, por quem não tem o arquivo
             do fechamento na mão para resolver. Quem confere o
             fechamento é quem sabe o PIX do médico. */
          (function () {
            const cr = D.credor(p.credor) || {};
            const imp = S.impedimentos(p) || [];
            const bancario = imp.filter(function (e) {
              return /chave PIX|forma de pagamento|banco, agência/.test(e); });
            const pod = S.podeMover('produtividade') || S.pode('lancar');
            if (!bancario.length) {
              return '<td class="desc"><div class="sub">' +
                (cr.forma_pagamento === 'ted'
                  ? 'banco ' + U.esc(cr.banco || '') + ' ag. ' + U.esc(cr.agencia || '')
                  : cr.pix
                    ? U.esc(cr.pix) + ' · ' + U.esc(NOME_TIPO_PIX[cr.tipo_chave] || cr.tipo_chave || 'tipo?')
                    : '—') + '</div>' +
                (pod ? '<button class="btn-ghost" data-lp-banco="' + p.id + '">trocar</button>' : '') +
                '</td>';
            }
            return '<td class="desc"><span class="badge b-cancelado">sem como pagar</span>' +
              '<div class="sub">' + U.esc(bancario.join('; ')) + '</div>' +
              (pod ? '<button class="btn-sm btn-cancelar" data-lp-banco="' + p.id + '">' +
                'Incluir dados bancários</button>' : '') + '</td>';
          })() +
          '<td class="acoes"><button class="btn-sm" data-lp-medico="' + p.id + '">' + rotuloComposicao(p) + '</button>' +
            /* v285: a NF do médico PJ entra já no lançamento, por quem
               lança a produtividade — vai junto para o contas a pagar. */
            (S.regimeExigeNota(S.regimeDoCredor(p.credor)) && (S.podeMover('produtividade') || S.pode('lancar'))
              ? ' <button class="btn-sm ' + (S.temNota(p) ? 'btn-nf-ok' : 'btn-nf-falta') + '" data-lt-nf="' + p.id + '">' +
                (S.temNota(p) ? 'NF ok' : 'Incluir NF') + '</button>'
              : '') +
            (!l.cancelado && !S.confirmacaoDoLote(l).confirmado && S.pode('confirmar_produtividade')
              ? (p.confirmado_em
                  ? (pago > 0.004 ? '' : ' <button class="btn-sm" data-lp-desconf-med="' + p.id + '" data-lote="' + l.id +
                      '">Desfazer confirmação</button>')
                  : ' <button class="btn-sm btn-aprovar" data-lp-conf-med="' + p.id + '" data-lote="' + l.id +
                    '">Confirmar só este</button>')
              : '') +
            /* BLOQUEAR E DESBLOQUEAR AQUI, os dois.
               Só o "Liberar" existia, e só aparecia em quem já
               estava bloqueado — então bloquear por falta de
               contrato só era possível no instante da importação, e
               quem descobre o contrato pendente descobre depois. */
            (S.podeMover('produtividade') || S.pode('lancar')
              ? (s.bloqueio
                  ? ' <button class="btn-sm btn-aprovar" data-lp-liberar="' + p.id + '" ' +
                    'data-lote="' + l.id + '">Desbloquear</button>'
                  : (pago > 0.004
                      ? ''
                      : ' <button class="btn-sm btn-cancelar" data-lp-bloquear="' + p.id + '" ' +
                        'data-lote="' + l.id + '">Bloquear</button>'))
              : '') +
            botaoQuitar(p) +
          '</td></tr>';
      }).join('') +
      /* v268: quem recebeu tudo à vista — sem título, mas parte do
         fechamento: produtividade, pago e saldo zero. */
      S.quitadosAVistaDoLote(l).map(function (q) {
        return '<tr><td class="desc">' + U.esc(q.medico) + '</td><td class="num">—</td><td class="num">—</td>' +
          '<td class="num">' + U.brl(q.valor) + '</td><td class="num">' + U.brl(q.pago) + '</td>' +
          '<td><span class="badge sit-pago">pago antecipado</span><div class="sub">recebeu tudo à vista — sem título neste fechamento</div></td>' +
          '<td></td><td></td></tr>';
      }).join('') + '</tbody></table></td></tr>';
  }

  /* v268: saldo que não vai ser pago (retenção na NF do PJ, centavos,
     acordo) se quita com justificativa — sem isso o médico ficava
     "pendente" para sempre. */
  function botaoQuitar(p) {
    if (!(S.pode('pagar') || S.pode('admin')) || p.status === 'cancelado') return '';
    const sd = S.saldoDe(p);
    if (!(sd > 0.004) || S.emCursoDe(p.id).length) return '';
    return ' <button class="btn-sm" data-lp-quitar="' + p.id + '" title="Dar quitação do saldo de ' + U.brl(sd) +
      ' com justificativa (retenção na NF, centavos, acordo)">Quitar saldo</button>';
  }
  function quitarSaldo(pid, depois) {
    const p = S.parcela(pid);
    if (!p) return;
    const sd = S.saldoDe(p);
    const regime = S.regimeDoCredor(p.credor);
    const M = S.MOTIVOS_QUITACAO;
    ERP.app.modal({
      titulo: 'Quitar o saldo de ' + (ERP.lancamento.nomeCredor(p.credor) || 'médico'),
      corpo: '<p>Valor ' + U.brl(p.valor) + ', pago ' + U.brl(p.valor - sd) + ' — saldo de <b>' + U.brl(sd) + '</b>. ' +
          'A quitação fecha o saldo sem dinheiro saindo do banco: entra como desconto, com o motivo, ' +
          'e o médico deixa de constar como pendente.</p>' +
        '<label for="qs-tipo">Motivo</label><select id="qs-tipo">' + Object.keys(M).map(function (k) {
          return '<option value="' + k + '"' + ((S.regimeExigeNota(regime) ? k === 'retencao' : k === 'arredondamento' && sd < 1) ? ' selected' : '') +
            '>' + U.esc(M[k]) + '</option>'; }).join('') + '</select>' +
        '<label for="qs-just">Justificativa</label><input id="qs-just" placeholder="ex.: NF 123 com IR e ISS retidos">' +
        '<div class="ajuda">Para desfazer: estorne o pagamento "Quitação" no contas a pagar.</div>',
      acoes: [{ txt: 'Quitar ' + U.brl(sd), cls: 'btn-aprovar', fn: function () {
        const r = S.quitarSaldoComJustificativa(pid, { tipo: U.val('qs-tipo'), justificativa: U.val('qs-just') });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Saldo de ' + U.brl(r.valor) + ' quitado.', 'ok');
        if (depois) depois();
      } }]
    });
  }

  /* Drill-down do médico: o que ele fez naquele fechamento, por setor e
     tipo de plantão, e como está o pagamento. */
  function detalheMedico(parcelaId) {
    const p = S.parcela(parcelaId);
    if (!p) return;
    const itens = p.itens || [];
    const pagos = S.pagamentosDe ? S.pagamentosDe(parcelaId) : [];
    const s = situacaoParcela(p);
    ERP.app.modal({
      titulo: (ERP.lancamento.nomeCredor(p.credor) || 'Médico') + ' · ' + U.fComp(p.comp),
      corpo:
        '<div class="resumo-linha"><span>Situação</span><span class="v"><span class="badge ' + s.cls + '">' + s.txt + '</span></span></div>' +
        '<div class="resumo-linha"><span>Valor do repasse</span><span class="v">' + U.brl(p.valor) + '</span></div>' +
        '<div class="resumo-linha"><span>Pago até agora</span><span class="v">' + U.brl(S.pagoDe(parcelaId)) + '</span></div>' +
        '<div class="resumo-linha"><span>Saldo</span><span class="v">' + U.brl(S.saldoDe(p)) + '</span></div>' +
        (ehProcedimento(p)
          /* PROCEDIMENTOS: a quantidade de cada um, sem horas. */
          ? '<h3 style="font-size:12px;margin:14px 0 4px">' + VOC[unidadeDa(p)].Plur + ' deste fechamento</h3>' +
            '<table class="parcelas"><thead><tr><th>' + VOC[unidadeDa(p)].colA + '</th><th>' + VOC[unidadeDa(p)].colB + '</th>' +
            '<th class="num">Qtd.</th><th class="num">Valor</th></tr></thead><tbody>' +
            itens.map(function (i) {
              return '<tr><td class="desc">' + U.esc(i.setor || '—') + '</td><td>' + U.esc(i.tipo || '—') + '</td>' +
                '<td class="num">' + (i.qtd || 0) + '</td><td class="num">' + U.brl(i.valor || 0) + '</td></tr>';
            }).join('') +
            '<tr><td colspan="2"><b>Total</b></td><td class="num"><b>' +
              itens.reduce(function (t, i) { return t + (i.qtd || 0); }, 0) + '</b></td><td class="num"><b>' +
              U.brl(p.valor) + '</b></td></tr></tbody></table>'
          : '') +
        (ehProcedimento(p) ? '' : '<h3 style="font-size:12px;margin:14px 0 4px">Plantões deste fechamento</h3>') +
        (ehProcedimento(p) ? '' : itens.length
          ? '<table class="parcelas"><thead><tr><th>Setor</th><th>Tipo</th><th class="num">Plantões</th>' +
            '<th class="num">Horas</th><th class="num">Valor</th></tr></thead><tbody>' +
            itens.map(function (i) {
              return '<tr><td class="desc">' + U.esc(i.setor || '—') + '</td><td>' + U.esc(i.tipo || '—') + '</td>' +
                '<td class="num">' + (i.qtd || 0) + '</td>' +
                '<td class="num">' + Math.floor((i.minutos || 0) / 60) + 'h' + String((i.minutos || 0) % 60).padStart(2, '0') + '</td>' +
                '<td class="num">' + U.brl(i.valor || 0) + '</td></tr>';
            }).join('') +
            '<tr><td colspan="4"><b>Total</b></td><td class="num"><b>' + U.brl(p.valor) + '</b></td></tr>' +
            '</tbody></table>'
          : '<div class="ajuda">Sem composição por setor/tipo neste lançamento.</div>')
    });
  }

  function ligarLotes() {
    document.querySelectorAll('#pr-aba-lotes [data-lp-quitar]').forEach(function (b) {
      b.addEventListener('click', function () { quitarSaldo(this.dataset.lpQuitar, function () { renderLotes(); }); });
    });
    /* CONFIRMAR O FECHAMENTO: a mão da produtividade dizendo "este
       valor é o certo, pode pagar". Sem isso o financeiro não
       libera, e o médico espera. */
    document.querySelectorAll('[data-lp-confirmar]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const id = this.dataset.lpConfirmar;
        const l = S.st.lotesProdutividade.find(function (x) { return x.id === id; });
        if (!l) return;
        const sit = S.situacaoLoteProdutividade(l);
        const c = D.centro(l.centro) || {};

        ERP.app.modal({
          titulo: 'Confirmar fechamento · ' + (c.curto || c.nome),
          fecharTxt: 'Cancelar',
          corpo:
            '<div class="resumo-linha"><span>Competência</span><span class="v">' +
              U.fComp(l.competencia) + '</span></div>' +
            '<div class="resumo-linha"><span>Médicos</span><span class="v">' + l.medicos + '</span></div>' +
            '<div class="resumo-linha"><span>Valor total</span><span class="v">' +
              U.brl(l.valor) + '</span></div>' +
            (sit.bloqueados
              ? '<div class="aviso" style="margin-top:10px;border-left-color:var(--red)">' +
                '<b>' + sit.bloqueados + ' médico(s) com pagamento bloqueado:</b> ' +
                U.esc(sit.medicos_bloqueados.join(', ')) + '. Eles ficam FORA da remessa de ' +
                'pagamento. Libere antes, ou confirme ciente disso.</div>' +
                '<label class="marcar" style="margin-top:8px"><input type="checkbox" id="cf-ciente">' +
                '<span>Estou ciente de que esses médicos não serão pagos agora</span></label>'
              : '') +
            '<div class="ajuda" style="margin-top:10px">Confirmar é dizer que este valor é o ' +
            'fidedigno. A partir daqui o financeiro pode pagar — antes disso, não.</div>' +
            '<div id="cf-erro"></div>',
          acoes: [{ txt: 'Confirmar fechamento', cls: 'btn-aprovar', fn: function () {
            const erro = U.el('cf-erro');
            const ciente = U.el('cf-ciente') ? U.el('cf-ciente').checked : false;
            const r = S.confirmarLoteProdutividade(id, { ciente_bloqueios: ciente });
            if (r.erro) {
              if (erro) erro.innerHTML = '<div class="login-erro">' + U.esc(r.erro) + '</div>';
              return;
            }
            ERP.app.fecharModal();
            ERP.app.aviso('Fechamento confirmado — liberado para pagamento.', 'ok');
            render();
          } }]
        });
      });
    });

    /* Liberar o pagamento do médico direto na conferência. */
    document.querySelectorAll('[data-lp-liberar]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const pid = this.dataset.lpLiberar;
        const loteId = this.dataset.lote;
        const p = S.todasParcelas().find(function (x) { return x.id === pid; });
        if (!p) return;
        const nome = ERP.lancamento.nomeCredor(p.credor) || 'o médico';
        ERP.app.modal({
          titulo: 'Liberar pagamento de ' + nome,
          fecharTxt: 'Cancelar',
          corpo: '<label for="lb-motivo">Por que está liberando?</label>' +
            '<input id="lb-motivo" placeholder="ex.: documento entregue, escala conferida">' +
            /* Desbloquear não basta quando o fechamento ainda não foi
               confirmado: o médico continuaria sem poder ser pago. */
            (function () {
              const l = S.st.lotesProdutividade.find(function (x) { return x.id === loteId; }) || {};
              if (l.confirmado_em || p.confirmado_em) return '';
              return S.pode('confirmar_produtividade')
                ? '<label class="marcar" style="margin-top:8px"><input type="checkbox" id="lb-confirmar" checked>' +
                  '<span>Confirmar também a produtividade de ' + U.esc(nome) + ' (só dele) — sem isso o ' +
                  'fechamento ainda não confirmado continua segurando o pagamento</span></label>'
                : '<div class="aviso" style="margin-top:8px">O fechamento ainda não foi confirmado: mesmo ' +
                  'desbloqueado, ' + U.esc(nome) + ' só pode ser pago depois da confirmação da gestão.</div>';
            })() +
            '<div class="ajuda">Fica na trilha junto com o motivo do bloqueio: quem olhar ' +
            'depois precisa entender por que o pagamento foi travado e por que foi solto.</div>' +
            '<div id="lb-erro"></div>',
          acoes: [{ txt: 'Liberar', cls: 'btn-aprovar', fn: function () {
            const motivo = U.val('lb-motivo').trim();
            const erro = U.el('lb-erro');
            if (!motivo) {
              if (erro) erro.innerHTML = '<div class="login-erro">Informe o motivo.</div>';
              return;
            }
            const r = S.liberarPagamentoMedico(loteId, p.titulo_id, motivo);
            if (r.erro) {
              if (erro) erro.innerHTML = '<div class="login-erro">' + U.esc(r.erro) + '</div>';
              return;
            }
            let conf = null;
            if (U.el('lb-confirmar') && U.el('lb-confirmar').checked) conf = S.confirmarMedicoProdutividade(loteId, p.titulo_id);
            ERP.app.fecharModal();
            ERP.app.aviso('Pagamento de ' + nome + ' desbloqueado' +
              (conf && conf.ok ? ' e confirmado — já pode ser pago.' : conf && conf.erro ? ', mas a confirmação falhou: ' + conf.erro : '.'),
              conf && conf.erro ? 'erro' : 'ok');
            /* `render()` desenha a PRÉVIA da importação, que aqui
               não existe: ela sai no primeiro `if (!L) return`. A
               liberação acontecia e a tela ficava igual, mostrando
               "bloqueado" — até alguém trocar de aba. */
            renderLotes();
          } }]
        });
      });
    });

    /* CONFIRMAR / DESFAZER um médico só (v177). */
    document.querySelectorAll('[data-lp-conf-med]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const p = S.todasParcelas().find(function (x) { return x.id === b2.dataset.lpConfMed; });
        if (!p) return;
        const nome = ERP.lancamento.nomeCredor(p.credor) || 'o médico';
        ERP.app.modal({
          titulo: 'Confirmar só ' + nome, fecharTxt: 'Cancelar',
          corpo: '<div class="ajuda">Libera para pagamento <b>apenas</b> ' + U.esc(nome) + ' (' + U.brl(p.valor) +
            '). Os outros médicos deste fechamento continuam aguardando a confirmação.</div>' +
            (p.bloqueio_pagamento ? '<div class="aviso" style="margin-top:8px">' + U.esc(nome) + ' está com o pagamento ' +
              '<b>bloqueado</b>: confirmado, só sai depois de desbloquear.</div>' : ''),
          acoes: [{ txt: 'Confirmar só este médico', cls: 'btn-aprovar', fn: function () {
            const r = S.confirmarMedicoProdutividade(b2.dataset.lote, p.titulo_id);
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal();
            ERP.app.aviso('Produtividade de ' + nome + ' confirmada' + (r.bloqueado ? ' (segue bloqueada até desbloquear).' : ' — já pode ser pago.'), 'ok');
            renderLotes();
          } }]
        });
      });
    });
    document.querySelectorAll('[data-lp-desconf-med]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const p = S.todasParcelas().find(function (x) { return x.id === b2.dataset.lpDesconfMed; });
        if (!p) return;
        const r = S.desfazerConfirmacaoMedico(b2.dataset.lote, p.titulo_id);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.aviso('Confirmação de ' + (ERP.lancamento.nomeCredor(p.credor) || 'o médico') + ' desfeita.', 'ok');
        renderLotes();
      });
    });
    /* DESFAZER A CONFIRMAÇÃO DO FECHAMENTO, mantendo quem precisar. */
    document.querySelectorAll('[data-lp-desconfirmar]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const l = S.st.lotesProdutividade.find(function (x) { return x.id === b2.dataset.lpDesconfirmar; });
        if (!l) return;
        const c = D.centro(l.centro) || {};
        const meds = (l.titulo_ids || []).map(function (tid) {
          const ps = S.todasParcelas().filter(function (x) { return x.titulo_id === tid && ['cancelado', 'substituido'].indexOf(x.status) < 0; });
          if (!ps.length) return null;
          const andou = ps.some(function (x) { return x.status === 'pago' || S.pagoDe(x.id) > 0.004 || (S.emCursoDe ? S.emCursoDe(x.id).length : 0); });
          return { tid: tid, nome: ERP.lancamento.nomeCredor(ps[0].credor) || '—',
            valor: ps.reduce(function (a, x) { return a + x.valor; }, 0), andou: andou,
            /* já tinha confirmação só dele antes do fechamento inteiro: vem marcado */
            individual: ps.every(function (x) { return !!x.confirmado_em; }) };
        }).filter(Boolean);
        ERP.app.modal({
          titulo: 'Desfazer confirmação · ' + (c.curto || c.nome) + ' · ' + U.fComp(l.competencia), fecharTxt: 'Cancelar',
          corpo: '<div class="ajuda">O fechamento volta a <b>aguardar confirmação</b>. Marque quem continua ' +
            'confirmado (liberado para pagar). Quem já foi pago ou está em pagamento continua confirmado — não dá ' +
            'para desconfirmar o que já saiu.</div>' +
            '<table id="dc-medicos"><thead><tr><th></th><th>Médico</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody>' +
            meds.map(function (m) {
              return '<tr><td><input type="checkbox" style="width:auto" data-dc-manter="' + m.tid + '"' +
                (m.andou ? ' checked disabled' : m.individual ? ' checked' : '') + '></td><td class="desc">' + U.esc(m.nome) + '</td>' +
                '<td class="num">' + U.brl(m.valor) + '</td><td class="sub">' + (m.andou ? 'pago ou em pagamento' : '—') + '</td></tr>';
            }).join('') + '</tbody></table>' +
            '<label for="dc-motivo">Por que está desfazendo?</label>' +
            '<input id="dc-motivo" placeholder="ex.: confirmei o fechamento só para conciliar uma médica">',
          acoes: [{ txt: 'Desfazer confirmação', cls: 'btn-cancelar', fn: function () {
            const manter = Array.from(document.querySelectorAll('[data-dc-manter]:checked:not(:disabled)'))
              .map(function (x) { return x.dataset.dcManter; });
            const r = S.desconfirmarLoteProdutividade(l.id, { motivo: U.val('dc-motivo'), manter: manter });
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal();
            const ficam = r.mantidos.concat(r.forcados);
            ERP.app.aviso('Confirmação desfeita. ' + (ficam.length ? 'Continuam confirmados: ' + ficam.join(', ') + '. ' : '') +
              r.voltaram + ' voltaram a aguardar.', 'ok');
            renderLotes();
          } }]
        });
      });
    });

    document.querySelectorAll('[data-lt-nf]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        ERP.contas.abrirNF(this.dataset.ltNf, function () { renderLotes(); }, { incluir: true });
      });
    });

    /* BLOQUEAR depois de lançado. Antes só havia o caminho na
       importação: descobrir o contrato pendente no dia seguinte
       significava não ter onde segurar o pagamento. */
    document.querySelectorAll('[data-lp-bloquear]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const pid = this.dataset.lpBloquear;
        const loteId = this.dataset.lote;
        const p = S.todasParcelas().find(function (x) { return x.id === pid; });
        if (!p) return;
        const nome = ERP.lancamento.nomeCredor(p.credor) || 'o médico';
        ERP.app.modal({
          titulo: 'Bloquear pagamento de ' + nome,
          fecharTxt: 'Cancelar',
          corpo: '<div class="ajuda">O lançamento continua valendo — o custo existe —, mas este ' +
            'médico fica FORA da remessa de pagamento até alguém liberar aqui mesmo.</div>' +
            '<label for="bl-motivo">Por que está bloqueando?</label>' +
            '<input id="bl-motivo" placeholder="ex.: contrato não assinado, check-ins não confirmados">' +
            '<div id="bl-erro"></div>',
          acoes: [{ txt: 'Bloquear pagamento', cls: 'btn-cancelar', fn: function () {
            const motivo = U.val('bl-motivo').trim();
            const erro = U.el('bl-erro');
            if (!motivo) {
              if (erro) erro.innerHTML = '<div class="login-erro">Informe o motivo. ' +
                'Bloqueio sem motivo é o médico esperando sem ninguém saber por quê.</div>';
              return;
            }
            const r = S.bloquearPagamentoMedico(loteId, { titulo_id: p.titulo_id, motivo: motivo });
            if (r.erro) {
              if (erro) erro.innerHTML = '<div class="login-erro">' + U.esc(r.erro) + '</div>';
              return;
            }
            ERP.app.fecharModal();
            ERP.app.aviso('Pagamento de ' + nome + ' bloqueado.', 'ok');
            renderLotes();
          } }]
        });
      });
    });

    /* Dados bancários do médico, no lançamento já feito. Mesmo
       formulário da prévia; aqui o cadastro existe, então grava
       direto pelo store. */
    document.querySelectorAll('[data-lp-banco]').forEach(function (b2) {
      b2.addEventListener('click', function () {
        const pid = this.dataset.lpBanco;
        const p = S.todasParcelas().find(function (x) { return x.id === pid; });
        if (!p) return;
        const cr = D.credor(p.credor);
        if (!cr) return ERP.app.aviso('Este lançamento está sem cadastro de credor.', 'erro');
        formularioBancario({
          nome: cr.nome, credor: cr,
          ajuda: 'O que for gravado aqui vale para a remessa e para os próximos fechamentos, ' +
            'e fica na trilha com o valor anterior.',
          aoGravar: function (dados) {
            const r = S.informarDadosBancarios(cr.id, dados);
            if (!r.erro) { ERP.contas.render(); renderLotes(); }
            return r;
          }
        });
      });
    });

    ['lp-f-comp', 'lp-f-proj', 'lp-f-de', 'lp-f-ate', 'lp-f-sit', 'lp-f-busca'].forEach(function (id) {
      const el = U.el(id);
      if (!el) return;
      const ev = id === 'lp-f-busca' ? 'input' : 'change';
      el.addEventListener(ev, function () {
        const sit = Array.prototype.slice.call(document.querySelectorAll('#lp-f-sit input:checked'))
          .map(function (c) { return c.value; });
        fLote = { comp: U.val('lp-f-comp'), centro: U.val('lp-f-proj'), de: U.val('lp-f-de'),
          ate: U.val('lp-f-ate'), sit: sit, busca: U.val('lp-f-busca'), mostrarCanc: fLote.mostrarCanc };
        renderLotes();
        if (id === 'lp-f-busca' && U.el('lp-f-busca')) { U.el('lp-f-busca').focus(); }
      });
    });
    if (U.el('lp-f-ocultar')) U.el('lp-f-ocultar').addEventListener('change', function () {
      fLote.mostrarCanc = !this.checked; renderLotes();
    });
    document.querySelectorAll('[data-lp-editar]').forEach(function (b) {
      b.addEventListener('click', function () { editarLote(this.dataset.lpEditar); });
    });
    if (U.el('lp-f-limpar')) U.el('lp-f-limpar').addEventListener('click', function () { fLote = {}; renderLotes(); });
    if (U.el('lp-relatorio')) U.el('lp-relatorio').addEventListener('click', abrirRelatorio);
    document.querySelectorAll('[data-lp-fat]').forEach(function (b) {
      b.addEventListener('click', function () {
        const l = S.lotesProdutividade().find(function (x) { return x.id === this.dataset.lpFat; }.bind(this));
        if (l) perguntarFaturamento(l.centro, l.competencia, l.valor, l);
      });
    });
    document.querySelectorAll('[data-lp-medico]').forEach(function (b) {
      b.addEventListener('click', function () { detalheMedico(this.dataset.lpMedico); });
    });
    document.querySelectorAll('[data-lp-herdar]').forEach(function (b) {
      b.addEventListener('click', function () {
        const l = S.lotesProdutividade().find(function (x) { return x.id === b.dataset.lpHerdar; });
        if (!l) return;
        const lista = S.notasHerdaveis(l.centro, l.competencia, l.titulo_ids || []);
        ERP.app.modal({
          titulo: 'Trazer NFs do fechamento substituído',
          fecharTxt: 'Cancelar',
          corpo: '<div class="ajuda">Estes médicos tinham NF ou documento anexado no fechamento cancelado de ' +
            U.fComp(l.competencia) + '. A NF passa para o título atual de cada um; o fechamento antigo fica como está.</div>' +
            '<table><thead><tr><th>Médico</th><th>NF</th><th class="num">Antes</th><th class="num">Agora</th></tr></thead><tbody>' +
            lista.map(function (h) {
              const mudou = Math.abs(h.valor - h.de.valor) > 0.004;
              return '<tr><td><span class="corta" style="--corta:220px">' + U.esc((D.credor(h.titulo.credor) || {}).nome || '') + '</span></td>' +
                '<td class="mono">' + U.esc((h.de.parcela && h.de.parcela.doc) || (h.docs.length ? h.docs.length + ' doc.' : '—')) + '</td>' +
                '<td class="num">' + U.brl(h.de.valor) + '</td><td class="num"' + (mudou ? ' style="color:var(--red,#962d22)"' : '') + '>' +
                U.brl(h.valor) + '</td></tr>';
            }).join('') + '</tbody></table>',
          acoes: [{ txt: 'Trazer ' + lista.length + ' NF(s)', cls: 'btn-aprovar', fn: function () {
            const r = S.herdarNotasDoFechamentoAnterior(l.centro, l.competencia, l.titulo_ids || []);
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); renderLotes();
            ERP.app.aviso(r.n + ' médico(s) com a NF de volta' +
              (r.valor_mudou.length ? ' — valor mudou em ' + r.valor_mudou.length + ', confira' : '') + '.', 'ok');
          } }]
        });
      });
    });
    document.querySelectorAll('[data-lp-arq]').forEach(function (b) {
      b.addEventListener('click', function () { ERP.app.verArquivoFechamento(S.arquivoDoFechamento({ lote: this.dataset.lpArq })); });
    });
    document.querySelectorAll('[data-lp-ver]').forEach(function (b) {
      b.addEventListener('click', function () {
        loteAberto = loteAberto === this.dataset.lpVer ? null : this.dataset.lpVer;
        renderLotes();
      });
    });
    document.querySelectorAll('[data-lp-cancelar]').forEach(function (b) {
      b.addEventListener('click', function () { cancelarLote(this.dataset.lpCancelar); });
    });
  }

  /* ── EDITAR O LANÇAMENTO (v173) ──────────────────────────
     Dia do repasse, natureza, valor a faturar (ou "ainda não sei —
     vale a previsão") e observação, sem cancelar e lançar de novo.
     Projeto e competência não mudam aqui: trocar um dos dois é outro
     fechamento — o caminho é substituir. */
  /* v355: DATA DO REPASSE x RECEBIMENTO. Mudou a data do repasse:
     se a data prevista do recebimento nunca foi informada, ela vai
     junto (e a tela avisa); se já foi, a tela pergunta. */
  function fatJunto(pref) {
    const x = document.querySelector('[name="' + pref + '-fat-junto"]:checked');
    return x ? x.value === 'sim' : undefined;
  }
  function perguntaRecebimento(idCampo, idBox, centroFn, compFn, inicial) {
    const campo = U.el(idCampo), box = U.el(idBox);
    if (!campo || !box) return;
    const pref = idCampo.split('-')[0];
    const desenhar = function () {
      const nova = campo.value, centro = centroFn(), comp = compFn();
      if (!nova || !centro || !comp || (inicial !== undefined && nova === inicial())) { box.innerHTML = ''; box.dataset.para = ''; return; }
      const sit = S.situacaoDatasFaturamento(centro, comp);
      const chave = nova + '|' + centro + '|' + comp;
      if (box.dataset.para === chave) return;
      box.dataset.para = chave;
      if (sit.nota_emitida || sit.recebimento === nova) { box.innerHTML = ''; return; }
      if (!sit.recebimento_informado) {
        box.innerHTML = '<div class="ajuda">A data prevista do recebimento deste faturamento ainda não foi informada — ' +
          'ela passa a ser ' + U.fData(nova) + ', junto com o repasse.</div>';
        return;
      }
      box.innerHTML = '<fieldset style="border:1px solid var(--line2);padding:8px 10px;margin:8px 0 0">' +
        '<legend style="font-size:11.5px;padding:0 4px">Previsão do recebimento</legend>' +
        '<div class="ajuda" style="margin-top:0">O recebimento deste faturamento está previsto para ' + U.fData(sit.recebimento) +
          '. Alterar também a data prevista do recebimento?</div>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:4px 0 2px"><input type="radio" name="' + pref + '-fat-junto" value="sim" checked style="width:auto"> ' +
          'Sim, prever o recebimento para ' + U.fData(nova) + '</label>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:2px 0"><input type="radio" name="' + pref + '-fat-junto" value="nao" style="width:auto"> ' +
          'Não, manter em ' + U.fData(sit.recebimento) + ' (o repasse fica com data própria)</label></fieldset>';
    };
    campo.addEventListener('change', desenhar);
    campo.addEventListener('input', desenhar);
    desenhar();
    return desenhar;
  }

  function editarLote(id) {
    const l = S.lotesProdutividade().find(function (x) { return x.id === id; });
    if (!l) return;
    const c = D.centro(l.centro) || {};
    const ps = S.todasParcelas().filter(function (p) {
      return (l.titulo_ids || []).indexOf(p.titulo_id) > -1 && ['cancelado', 'substituido'].indexOf(p.status) < 0;
    });
    const abertas = ps.filter(function (p) { return p.status !== 'pago' && S.pagoDe(p.id) <= 0.004; });
    /* a data que mais aparece entre as que ainda podem mudar */
    const vencs = {};
    (abertas.length ? abertas : ps).forEach(function (p) { if (p.venc) vencs[p.venc] = (vencs[p.venc] || 0) + 1; });
    const vencAtual = Object.keys(vencs).sort(function (a, b) { return vencs[b] - vencs[a]; })[0] || '';
    const contaAtual = (ps[0] || {}).conta || '3.01';
    const pv = S.previsaoDe(l.centro, l.competencia);
    const confirmado = !!pv && pv.status === 'confirmada_prod';
    const andou = pv && (pv.autorizado_em || pv.liberado_em);
    const previsto = confirmado
      ? (pv.faturamento_previsto !== undefined && pv.faturamento_previsto !== null ? pv.faturamento_previsto : (c.prev_faturamento || 0))
      : (pv ? pv.faturamento : (c.prev_faturamento || 0));
    const grupo = c.grupo_faturamento || null;
    ERP.app.modal({
      titulo: 'Editar lançamento · ' + (c.curto || c.nome || '') + ' · ' + U.fComp(l.competencia),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">' + l.medicos + ' médico(s) · ' + U.brl(l.valor) + ' de repasse.</div>' +
        /* v340: competência errada se corrige aqui, sem reimportar. */
        '<label for="le-comp">Competência</label><input type="month" id="le-comp" value="' + U.esc(l.competencia) + '">' +
        '<div class="ajuda" id="le-comp-aviso">Muda a competência de todos os títulos deste fechamento, pagos inclusive. ' +
          'Pagamento, vencimento e conciliação ficam como estão.</div>' +
        /* v301: projeto errado com pagamento feito — troca aqui. */
        '<label for="le-proj">Projeto</label><select id="le-proj">' +
          D.centros.filter(function (x) {
            return x.tipo === 'projeto' && (x.ativo !== false || x.id === l.centro) && S.projetoVisivelProdutividade(x.id);
          }).sort(function (a, b) { return (a.curto || a.nome || '').localeCompare(b.curto || b.nome || '', 'pt-BR'); })
          .map(function (x) {
            return '<option value="' + x.id + '"' + (x.id === l.centro ? ' selected' : '') + '>' + U.esc(x.curto || x.nome) + '</option>';
          }).join('') + '</select>' +
        '<div id="le-proj-aviso"></div>' +
        '<label for="le-venc">Data do repasse</label>' +
        '<input type="date" id="le-venc" value="' + vencAtual + '">' +
        '<div id="le-venc-fat"></div>' +
        '<div class="ajuda">' + (abertas.length === ps.length ? 'Vale para os ' + ps.length + ' lançamento(s).'
          : 'Muda só os ' + abertas.length + ' que ainda não foram pagos; ' + (ps.length - abertas.length) +
            ' já pago(s) ficam como estão.') + ' O que estiver em pagamento (na aprovação ou na remessa) também fica.</div>' +
        '<label for="le-conta">Natureza</label><select id="le-conta">' +
          D.plano.filter(function (p) { return p.nivel === 2 && (p.pai === '3' || p.pai === '4'); }).map(function (p) {
            return '<option value="' + p.cod + '"' + (p.cod === contaAtual ? ' selected' : '') + '>' +
              U.esc(p.cod + ' ' + p.nome) + '</option>';
          }).join('') + '</select>' +
        '<fieldset class="le-fat" style="border:1px solid var(--line2);padding:8px 10px;margin:10px 0 0">' +
          '<legend style="font-size:11.5px;padding:0 4px">Valor a faturar' + (grupo ? ' desta especialidade' : '') + '</legend>' +
          (andou
            ? '<div class="ajuda">Este faturamento já foi ' + (pv.liberado_em ? 'liberado' : 'autorizado') + ' (' +
              U.brl(pv.faturamento) + '). Para mudar o valor, desfaça na Esteira do faturamento.</div>'
            : '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:2px 0">' +
                '<input type="radio" name="le-modo" value="confirmar" style="width:auto"' + (confirmado ? ' checked' : '') + '> ' +
                'Valor confirmado:</label>' +
              '<input class="num" id="le-fat" inputmode="decimal" value="' +
                U.num(confirmado ? pv.faturamento : (previsto || 0)) + '"' + (confirmado ? '' : ' disabled') + '>' +
              '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:8px 0 2px">' +
                '<input type="radio" name="le-modo" value="previsao" style="width:auto"' + (confirmado ? '' : ' checked') + '> ' +
                'Ainda não sei — deixar para depois e usar a previsão da aba Faturamento (' + U.brl(previsto || 0) + ')</label>' +
              '<div class="ajuda">' + (confirmado
                ? 'Hoje está confirmado em <b>' + U.brl(pv.faturamento) + '</b>.'
                : 'Hoje não há valor confirmado: vale a previsão.') + '</div>') +
        '</fieldset>' +
        '<label for="le-obs">Observação</label><input id="le-obs" value="' + U.esc(l.observacao || '') + '">',
      aoAbrir: function () {
        perguntaRecebimento('le-venc', 'le-venc-fat', function () { return l.centro; }, function () { return l.competencia; }, function () { return vencAtual; });
        /* Trocando o projeto: explica o que muda e, se o valor a
           faturar deste mês foi confirmado por este fechamento,
           pergunta para qual projeto ele vai. */
        const avisoProj = function () {
          const box = U.el('le-proj-aviso');
          const novo = U.val('le-proj');
          if (!box) return;
          if (!novo || novo === l.centro) { box.innerHTML = ''; return; }
          const cn = D.centro(novo) || {};
          const pagos = ps.length - abertas.length;
          let html = '<div class="aviso-linha" style="margin:6px 0">Os ' + ps.length + ' lançamento(s) passam para <b>' +
            U.esc(cn.curto || cn.nome || '') + '</b>' + (pagos ? ', inclusive os ' + pagos + ' já pago(s) — pagamento e ' +
            'conciliação não mudam, só o projeto do custo' : '') + '.</div>';
          if (confirmado && !andou) {
            html += '<div class="ajuda" style="margin-top:4px"><b>O valor a faturar confirmado deste mês (' + U.brl(pv.faturamento) +
              ') está em ' + U.esc(c.curto || c.nome || '') + '.</b> Ele é de qual projeto?</div>' +
              '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:2px 0">' +
                '<input type="radio" name="le-fat-dest" value="levar" style="width:auto"> Levar para ' + U.esc(cn.curto || cn.nome || '') + '</label>' +
              '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:2px 0">' +
                '<input type="radio" name="le-fat-dest" value="ficar" style="width:auto"> Deixar em ' + U.esc(c.curto || c.nome || '') +
                ' (é o faturamento de lá)</label>';
          } else if (confirmado && andou) {
            html += '<div class="ajuda">O faturamento deste mês em ' + U.esc(c.curto || c.nome || '') + ' já foi ' +
              (pv.liberado_em ? 'liberado' : 'autorizado') + ' e fica onde está.</div>';
          }
          box.innerHTML = html;
          const fs = document.querySelector('.le-fat');
          if (fs) fs.style.display = 'none';
        };
        if (U.el('le-proj')) U.el('le-proj').addEventListener('change', function () {
          avisoProj();
          if (this.value === l.centro) { const fs = document.querySelector('.le-fat'); if (fs) fs.style.display = ''; }
        });
        document.querySelectorAll('[name="le-modo"]').forEach(function (r) {
          r.addEventListener('change', function () {
            const campo = U.el('le-fat');
            if (campo) { campo.disabled = this.value !== 'confirmar'; if (!campo.disabled) campo.focus(); }
          });
        });
      },
      acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
        const projNovo = U.el('le-proj') ? U.val('le-proj') : l.centro;
        const trocaProj = projNovo && projNovo !== l.centro;
        const compNova = U.val('le-comp');
        if (compNova && compNova !== l.competencia) {
          if (trocaProj) return ERP.app.aviso('Troque o projeto e a competência em duas vezes — uma de cada vez.', 'erro');
          const compAnt = l.competencia;
          const valorConf = confirmado && !andou ? pv.faturamento : null;
          const r = S.editarLoteProdutividade(l.id, { competencia: compNova,
            vencimento: U.val('le-venc') || undefined, conta: U.val('le-conta'), observacao: U.val('le-obs'), faturamento_junto: fatJunto('le') });
          if (ERP.app.erroDoRetorno(r)) return;
          /* O valor a faturar confirmado por este fechamento vai junto
             para o mês certo. */
          if (valorConf) {
            const rv = S.voltarFaturamentoParaPrevisao(l.centro, compAnt);
            if (rv.erro) r.mudou.push('o valor a faturar NÃO foi junto (' + rv.erro + ')');
            else {
              const rf = S.confirmarFaturamentoProdutividade({ centro: l.centro, competencia: compNova,
                faturamento: valorConf, produtividade: l.valor, lote: l.id, forcar: true });
              r.mudou.push(rf.erro ? 'o valor a faturar NÃO foi junto (' + rf.erro + ')' : 'valor a faturar ' + U.brl(valorConf) + ' foi junto');
            }
          }
          return fimEditar(r);
        }
        let destFat = null;
        if (trocaProj && confirmado && !andou) {
          const de = document.querySelector('[name="le-fat-dest"]:checked');
          if (!de) return ERP.app.aviso('Diga se o valor a faturar confirmado vai junto para o novo projeto ou fica.', 'erro');
          destFat = de.value;
        }
        if (trocaProj) {
          /* Com troca de projeto, o bloco de valor a faturar some da
             tela — a pergunta acima substitui ele. */
          if (destFat === 'levar') {
            const valorConf = pv.faturamento;
            const centroAnt = l.centro;
            const r = S.editarLoteProdutividade(l.id, { centro: projNovo,
              vencimento: U.val('le-venc') || undefined, conta: U.val('le-conta'), observacao: U.val('le-obs'), faturamento_junto: fatJunto('le') });
            if (ERP.app.erroDoRetorno(r)) return;
            const rv = S.voltarFaturamentoParaPrevisao(centroAnt, l.competencia);
            if (rv.erro) {
              r.mudou.push('o valor a faturar NÃO foi junto (' + rv.erro + ')');
              return fimEditar(r);
            }
            const rf = S.confirmarFaturamentoProdutividade({ centro: projNovo, competencia: l.competencia,
              faturamento: valorConf, produtividade: l.valor, lote: l.id, forcar: true });
            if (ERP.app.erroDoRetorno(rf)) return;
            r.mudou.push('valor a faturar ' + U.brl(valorConf) + ' foi junto');
            return fimEditar(r);
          }
          const r = S.editarLoteProdutividade(l.id, { centro: projNovo,
            vencimento: U.val('le-venc') || undefined, conta: U.val('le-conta'), observacao: U.val('le-obs'), faturamento_junto: fatJunto('le') });
          if (ERP.app.erroDoRetorno(r)) return;
          return fimEditar(r);
        }
        const modoEl = document.querySelector('[name="le-modo"]:checked');
        const modo = modoEl ? modoEl.value : null;
        let valorFat = null;
        if (modo === 'confirmar') {
          valorFat = U.parseValor(U.val('le-fat'));
          if (!(valorFat > 0)) return ERP.app.aviso('Informe o valor a faturar, ou escolha "Ainda não sei".', 'erro');
        }
        const r = S.editarLoteProdutividade(l.id, {
          vencimento: U.val('le-venc') || undefined, conta: U.val('le-conta'), observacao: U.val('le-obs'), faturamento_junto: fatJunto('le')
        });
        if (ERP.app.erroDoRetorno(r)) return;
        const feito = r.mudou.slice();
        if (modo === 'confirmar' && (!confirmado || Math.abs(valorFat - pv.faturamento) > 0.004)) {
          const rf = S.confirmarFaturamentoProdutividade({ centro: l.centro, competencia: l.competencia,
            faturamento: valorFat, produtividade: l.valor, lote: l.id, forcar: true });
          if (ERP.app.erroDoRetorno(rf)) return;
          feito.push('valor a faturar ' + U.brl(valorFat));
        } else if (modo === 'previsao' && confirmado) {
          const rv = S.voltarFaturamentoParaPrevisao(l.centro, l.competencia);
          if (ERP.app.erroDoRetorno(rv)) return;
          feito.push('valor a faturar voltou à previsão (' + U.brl(rv.previsto) + ')');
        }
        r.mudou = feito;
        fimEditar(r);
      } }]
    });
    function fimEditar(r) {
      const feito = r.mudou || [];
      ERP.app.fecharModal();
      renderLotes();
      ERP.contas.render();
      ERP.app.atualizarContadores();
      ERP.app.aviso(feito.length ? 'Lançamento atualizado: ' + feito.join(', ') + '.' +
          (r.venc_mantidos ? ' ' + r.venc_mantidos + ' já pago(s) ou em pagamento mantiveram a data.' : '')
        : 'Nada foi alterado.', feito.length ? 'ok' : 'erro');
    }
  }

  function cancelarLote(id) {
    ERP.app.modal({
      titulo: 'Cancelar lote de produtividade',
      corpo: '<div class="ajuda" style="margin-bottom:8px">Cancela todos os títulos deste lote. A ' +
        'produtividade não é editável de propósito — pra corrigir um arquivo lançado errado, cancela o ' +
        'lote inteiro e importa de novo.</div>' +
        '<label>Motivo</label><textarea id="lp-motivo" placeholder="Ex.: arquivo errado, médicos a mais"></textarea>',
      acoes: [{ txt: 'Cancelar lote', cls: 'btn-cancelar', fn: function () {
        const motivo = U.val('lp-motivo');
        if (!motivo) return ERP.app.aviso('Informe o motivo.', 'erro');
        const r = S.cancelarLoteProdutividade(id, motivo, false);
        if (r.erro) {
          ERP.app.fecharModal();
          if (r.jaPagas) return perguntarForcar(id, motivo, r);
          return ERP.app.aviso(r.erro, 'erro');
        }
        ERP.app.fecharModal();
        ERP.app.aviso('Lote cancelado.' + (r.confirmacao_desfeita
          ? ' A confirmação do valor a faturar deste projeto também foi desfeita.' : ''), 'ok');
        ERP.contas.render();
        atualizarAlerta();
        renderLotes();
      } }]
    });
  }

  /* Pagamento em lote de produtividade é raro de cancelar depois de
     pago — por isso este caminho pede uma confirmação a mais, em vez
     de já vir embutido no cancelamento comum. Não é pra virar rotina. */
  function perguntarForcar(id, motivo, r) {
    ERP.app.modal({
      titulo: 'Este fechamento já teve pagamento',
      corpo: '<div class="ajuda erro">' + U.esc(r.erro) + '</div>' +
        (S.pode('admin')
          ? '<div class="ajuda">Você tem perfil de administrador e pode autorizar. Descreva a autorização: ' +
            'quem pediu, por quê e o que será feito com os valores já pagos. As parcelas já pagas NÃO são ' +
            'canceladas — elas viram correção manual (estorno do pagamento ou acerto no próximo fechamento).</div>' +
            '<label>Autorização *</label><input id="pr-aut" placeholder="ex.: autorizado por Fellype — erro de ' +
            'carga do arquivo; acerto do Dr. X no fechamento de outubro">'
          : '<div class="ajuda">Seu perfil não autoriza esta alteração. Peça ao administrador.</div>'),
      acoes: S.pode('admin') ? [{ txt: 'Autorizar e cancelar o que ainda não foi pago', cls: 'btn-cancelar', fn: function () {
        const r2 = S.cancelarLoteProdutividade(id, U.val('pr-aut') || motivo, true);
        if (r2.erro) return ERP.app.aviso(r2.erro, 'erro');
        ERP.app.fecharModal();
        /* Com parcela paga de fora, o lote fica PARCIALMENTE cancelado
           — dizer "Lote cancelado" escondia isso. */
        ERP.app.aviso(r2.parcial
          ? 'Lote cancelado EM PARTE: ' + r2.puladas + ' parcela(s) já paga(s) continuam valendo e precisam ser ' +
            'tratadas na mão (estorno do pagamento).'
          : 'Lote cancelado.' + (r2.confirmacao_desfeita
            ? ' A confirmação do valor a faturar também foi desfeita.' : ''),
          r2.parcial ? 'erro' : 'ok');
        ERP.contas.render();
        atualizarAlerta();
        renderLotes();
      } }] : []
    });
  }

  /* ── leitura ────────────────────────────────────────────*/
  /* ── O À VISTA QUE O SISTEMA JÁ CONHECE (v215) ───────────
     Para cada médico com "Pagamento à vista" na planilha, procura o
     pagamento lançado na conciliação com o projeto e a competência
     escolhidos. Achou: mostra valor e data (ou valores e datas, se foi
     em partes), para conferir com a planilha. Não achou: não diz nada
     daquele médico — a falta de registro não é erro de quem lança. */
  function achadosVista(L, centro, comp) {
    if (!L || !L.vista || !centro || !comp) return [];
    return Object.keys(L.vista).map(function (k) {
      const pg = (L.pagto || {})[k] || {};
      const nome = ((L.medicos || {})[k] || {}).nome || k;
      const pags = S.pagamentosAVista({ centro: centro, competencia: comp, documento: pg.documento, nome: nome });
      if (!pags.length) return null;
      const soma = Math.round(pags.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
      return { chave: k, medico: nome, planilha: L.vista[k], pagamentos: pags, soma: soma };
    }).filter(Boolean);
  }
  function desenharAchadosVista() {
    const box = U.el('pr-vista-achados');
    if (!box) return;
    const ach = achadosVista(lote, U.val('pr-centro'), U.val('pr-comp'));
    box.innerHTML = ach.length
      ? '<div style="margin-top:6px"><b>Pagamentos à vista registrados no sistema</b> (projeto e competência escolhidos):' +
          '<ul style="margin:4px 0 0 18px;padding:0">' + ach.map(function (a) {
            const bate = Math.abs(a.soma - a.planilha) < 0.01;
            return '<li>' + U.esc(a.medico) + ': ' + a.pagamentos.map(function (x) {
                return U.brl(x.valor) + ' em ' + U.fData(x.data); }).join(' + ') +
              (a.pagamentos.length > 1 ? ' = ' + U.brl(a.soma) : '') +
              (bate ? ' <span class="sub">— confere com a planilha</span>'
                : ' <span class="erro">— a planilha diz ' + U.brl(a.planilha) + '</span>') + '</li>';
          }).join('') + '</ul></div>'
      : '';
  }

  /* ── FECHAR SEM LANÇAR (v215) ───────────────────────────
     Subiu a planilha e não vai lançar: descarta a leitura e tudo o que
     foi marcado na prévia (bloqueios, dados bancários, respostas) e
     devolve a tela limpa, como se nada tivesse sido aberto. */
  function fecharArquivo() {
    lote = null; partesPendentes = [];
    alvoImport = null; desenharAlvo();
    complementar = null; zerosAceitos = null;
    Object.keys(bloqueiosPre).forEach(function (k) { delete bloqueiosPre[k]; });
    Object.keys(motivosPre).forEach(function (k) { delete motivosPre[k]; });
    Object.keys(bancariosPre).forEach(function (k) { delete bancariosPre[k]; });
    const arq = U.el('pr-arquivo'); if (arq) arq.value = '';
    const saida = U.el('pr-saida'); if (saida) saida.innerHTML = '';
    mostrarFechar();
  }
  function mostrarFechar() {
    const b = U.el('pr-fechar'); if (b) b.style.display = lote ? '' : 'none';
  }

  function abrir(e) {
    const arq = e.target.files && e.target.files[0];
    if (!arq) return;
    if (/\.pdf$/i.test(arq.name)) return abrirPdf(arq);
    const leitor = new FileReader();
    leitor.onload = function () {
      try {
        const wb = XLSX.read(new Uint8Array(leitor.result), { type: 'array' });
        lote = ler(wb, arq.name);
        partesPendentes = (lote && lote.proximas_partes) || [];
        if (lote) delete lote.proximas_partes;
        /* Veio da Cobertura e o arquivo não traz período: vale o mês
           da linha que foi clicada. */
        if (alvoImport && !lote.competencia) lote.competencia = alvoImport.comp;
        complementar = null;   // arquivo novo: a pergunta do complemento volta a valer
        zerosAceitos = null;   // e a dos médicos com valor zerado também
        render();
      } catch (err) {
        /* ARQUIVO RECUSADO LIMPA A TELA.

           A prévia do arquivo ANTERIOR continuava no lugar: quem
           subia um arquivo que o leitor recusa via a tabela cheia,
           com o aviso vermelho sumindo depois de alguns segundos, e
           tinha tudo para clicar em "gerar" achando que era o
           arquivo novo — lançando o fechamento do mês errado, do
           hospital errado. Recusou, a tela fica vazia e diz por quê,
           que é o estado honesto. */
        lote = null;
        complementar = null;
        const saida = U.el('pr-saida');
        if (saida) {
          saida.innerHTML = '<div class="aviso" style="margin:10px 0">' +
            '<b>Não consegui ler este arquivo.</b><br>' + U.esc(err.message) + '</div>';
        }
        ERP.app.aviso('Não consegui ler este arquivo: ' + err.message, 'erro');
      }
    };
    leitor.readAsArrayBuffer(arq);
  }

  /* Linhas do PDF COMO APARECEM NA TELA. O relatório do EPACS é uma
     página deitada (/Rotate 90): pelas coordenadas cruas do pdf.js, as
     "linhas" saem como colunas. Passando cada fragmento pela matriz da
     página (viewport), a linha volta a ser linha. */
  function linhasDoPdf(buffer) {
    const lib = window.pdfjsLib;
    if (!lib) return Promise.reject(new Error('o leitor de PDF não carregou — recarregue a página (Ctrl+F5).'));
    const worker = window.pdfjsWorker ? Promise.resolve() : new Promise(function (ok) {
      const sc = document.createElement('script');
      sc.src = 'js/vendor/pdf.worker.js'; sc.onload = ok; sc.onerror = ok;
      document.head.appendChild(sc);
    });
    return worker.then(function () {
      return lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
    }).then(function (doc) {
      const fila = [];
      for (let i = 1; i <= doc.numPages; i++) {
        fila.push(doc.getPage(i).then(function (pg) {
          const vp = pg.getViewport({ scale: 1 });
          return pg.getTextContent().then(function (tc) {
            const fr = tc.items.filter(function (it) { return it.str && it.str.trim() && it.transform; })
              .map(function (it) {
                const m = lib.Util.transform(vp.transform, it.transform);
                return { txt: it.str.trim(), x: m[4], y: m[5] };
              }).sort(function (a, b) { return a.y - b.y || a.x - b.x; });
            const ls = [];
            fr.forEach(function (f) {
              const u = ls[ls.length - 1];
              if (u && Math.abs(u.y - f.y) <= 2) u.frag.push(f); else ls.push({ y: f.y, frag: [f] });
            });
            return ls.map(function (l) {
              l.frag.sort(function (a, b) { return a.x - b.x; });
              return { pagina: pg.pageNumber, txt: l.frag.map(function (f) { return f.txt; }).join(' ') };
            });
          });
        }));
      }
      return Promise.all(fila).then(function (pgs) { return { linhas: [].concat.apply([], pgs) }; });
    });
  }

  /* v335: PDF — por enquanto, só o relatório analítico do EPACS. */
  function abrirPdf(arq) {
    const saida = U.el('pr-saida');
    if (saida) saida.innerHTML = '<div class="ajuda" style="margin:10px 0">Lendo o PDF…</div>';
    const recusar = function (err) {
      lote = null; complementar = null;
      if (saida) saida.innerHTML = '<div class="aviso" style="margin:10px 0"><b>Não consegui ler este arquivo.</b><br>' +
        U.esc(err.message) + '</div>';
      ERP.app.aviso('Não consegui ler este arquivo: ' + err.message, 'erro');
    };
    arq.arrayBuffer().then(function (buf) {
      return linhasDoPdf(buf);
    }).then(function (lido) {
      lote = lerEpacsPdf(lido, arq.name);
      lote.arquivo_file = arq;   // v339: vai junto com os títulos
      /* Só no EPACS: acha o projeto pela palavra da unidade. */
      if (!centroSugerido(lote.projeto)) lote.centro_destino = centroPorPalavra(lote.projeto) || undefined;
      partesPendentes = [];
      if (alvoImport && !lote.competencia) lote.competencia = alvoImport.comp;
      complementar = null; zerosAceitos = null;
      render();
    }).catch(recusar);
  }

  const txt = v => (v === null || v === undefined ? '' : String(v).trim());
  // raw:true — o valor vem como número da célula, sem passar pela máscara
  const linhasDe = (wb, nome) => XLSX.utils.sheet_to_json(wb.Sheets[nome],
    { header: 1, raw: true, defval: '' });

  /* O nome da aba varia — PRODUTIVIDADE, ANESTESIA, CLINICA… — então a
     escolha é pelo CONTEÚDO: a aba de plantões é a que tem a linha de
     cabeçalho com Setor, Entrada e Saída; a financeira é a que tem
     Profissional e Chave Pix. */
  /* TODAS as abas de plantões, não a primeira.

     O arquivo do hospital separa o detalhe por especialidade:
     AMBULATÓRIO, OBSTETRICIA, USG — cada uma com a mesma estrutura,
     cada uma com os seus médicos. A leitura pegava a PRIMEIRA que
     casasse e parava.

     No fechamento de HPM de agosto/setembro isso significava ler a
     aba AMBULATÓRIO, com um médico, e ignorar as outras duas, com
     dezenove. A tela oferecia "Gerar 1 lançamento" para um
     fechamento de vinte médicos.

     Não era silencioso de todo — a conferência contra a aba
     FINANCEIRO acusava a diferença de valor. Mas acusava como
     divergência de CENTAVOS acusaria, e a resposta certa para
     "faltam dezenove médicos" não é um número vermelho: é ler as
     três abas.

     As abas entram em sequência, e o parser já trata cada bloco
     ("nome do médico" seguido das linhas dele) por conta própria —
     é a mesma coisa que uma aba só com tudo dentro. Médico que
     aparece em duas especialidades soma as duas, que é o certo:
     ele recebe um título com a produtividade inteira do mês. */
  function acharAbas(wb) {
    let financeiro = null;
    const plantoes = [];
    const nomesPlantoes = [];
    wb.SheetNames.forEach(function (n) {
      const l = linhasDe(wb, n);
      const cabecalhos = l.slice(0, 20).map(function (r) {
        return r.map(function (v) { return txt(v).toLowerCase(); }).join('|');
      }).join(' ');
      if (!financeiro && /profissional/.test(cabecalhos) &&
          /(chave pix|documento)/.test(cabecalhos)) { financeiro = l; return; }
      /* ── ABA SEM COLUNA DE HORÁRIO TAMBÉM É ABA DE PLANTÕES ──

         Exigir "entrada" ou "saída" descartava a aba COORDENAÇÃO
         inteira: ela tem só "Setor | Tipo | Valor", porque
         coordenação não tem plantão. A planilha do SAMU traz
         REGULAÇÃO, USA 02, USA 04 e COORDENAÇÃO — as três primeiras
         entravam e a quarta sumia sem um aviso, levando junto os
         R$ 2.000,00 do coordenador.

         O que define uma aba de lançamento é ter SETOR e VALOR; as
         colunas de horário são o que distingue plantão de
         coordenação, e isso quem resolve é o leitor, linha a
         linha. */
      if (/setor/.test(cabecalhos) && /valor/.test(cabecalhos)) {
        plantoes.push.apply(plantoes, l);
        nomesPlantoes.push(n);
      }
    });
    // sobrou uma aba só: ela é a de plantões
    if (!plantoes.length) {
      const outra = wb.SheetNames.find(function (n) { return linhasDe(wb, n) !== financeiro; });
      if (outra && wb.SheetNames.length > 1) {
        plantoes.push.apply(plantoes, linhasDe(wb, outra));
        nomesPlantoes.push(outra);
      }
    }
    return { plantoes: plantoes.length ? plantoes : null, financeiro: financeiro,
             abasPlantoes: nomesPlantoes };
  }
  // aceita número da célula ou texto no formato brasileiro
  function valorNum(v) {
    if (typeof v === 'number') return Math.round(v * 100) / 100;
    return U.parseValor(txt(v));
  }
  // "04:00" (texto) ou fração de dia (célula de hora) -> minutos
  function minutos(h) {
    if (typeof h === 'number') return Math.round(h * 24 * 60);
    const m = txt(h).match(/^(\d+):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : 0;
  }
  const hhmm = min => Math.floor(min / 60) + 'h' + (min % 60 ? String(min % 60).padStart(2, '0') : '');
  const chaveNome = n => txt(n).toLowerCase().replace(/\s+/g, ' ');

  /* O tipo da chave PIX vem escrito na planilha, mas quem manda é o
     CONTEÚDO da chave: planilha com "Email" e chave de CPF (ou o
     contrário) gera remessa recusada pelo banco — ou, pior, paga na
     chave errada. Aqui o tipo é deduzido da chave e só usa o que a
     planilha diz quando as duas coisas combinam. */
  function tipoDaChavePix(chave) {
    const v = String(chave || '').trim();
    if (!v) return '';
    if (v.indexOf('@') > -1) return 'email';
    const so = v.replace(/\D/g, '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return 'aleatoria';
    if (v.charAt(0) === '+' || so.length === 13 || (so.length === 11 && v.indexOf('(') > -1)) return 'telefone';
    /* 11 dígitos crus são CPF OU celular com DDD: aqui o conteúdo não
       decide, e quem desempata é o que a planilha declarou. */
    if (so.length === 11) return v.indexOf('.') > -1 ? 'cpf' : 'cpf_ou_telefone';
    if (so.length === 14) return 'cnpj';
    if (so.length === 10 || so.length === 12) return 'telefone';
    return '';
  }

  const NOME_TIPO_PIX = { email: 'e-mail', telefone: 'telefone', cpf: 'CPF', cnpj: 'CNPJ',
    aleatoria: 'chave aleatória' };

  /* Normaliza o par (chave, tipo) da planilha e diz se houve
     divergência, para a tela avisar em vez de gravar calado. */
  function normalizarPix(pg) {
    const chave = String(pg.pix || '').trim();
    const declarado = String(pg.tipo_chave || '').trim().toLowerCase()
      .replace('e-mail', 'email').replace('telefone/celular', 'telefone')
      .replace('celular', 'telefone').replace('aleatória', 'aleatoria').replace('aleatoria', 'aleatoria');
    let real = tipoDaChavePix(chave);
    let ambiguo = false;
    if (real === 'cpf_ou_telefone') {
      ambiguo = true;
      real = (declarado === 'telefone' || declarado === 'cpf') ? declarado : 'cpf';
    }
    return {
      pix: chave,
      tipo_chave: real || declarado,
      divergente: !!(chave && declarado && real && !ambiguo && real !== declarado),
      declarado: declarado
    };
  }

  /* Acento fora, para comparar cabeçalho e nome de mês sem depender
     de como foram digitados ("Duração"/"Duracao", "Março"/"Marco"). */
  const semAcento = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  /* ── O CABEÇALHO MANDA, NÃO A POSIÇÃO ──────────────────

     O leitor contava colunas a partir do "Setor": Duração em
     col0+4, Valor em col0+5. Funcionava enquanto todo arquivo
     tivesse o mesmo desenho. A planilha de NEONATOLOGIA do HMSA tem
     "Início" e "Fim" a mais, e com isso a Duração era lida da
     coluna "Entrada" e o Valor da coluna "Saída" — todo plantão
     entraria zerado, com hora errada, sem nada acusar.

     Pior: o cabeçalho muda DENTRO do mesmo arquivo. O primeiro
     bloco daquela planilha é a coordenação, com "Setor | Tipo |
     Valor" e nenhuma coluna de horário; os outros médicos têm o
     cabeçalho completo. Por isso o mapa é refeito a cada cabeçalho
     encontrado, e não uma vez no começo. */
  function mapearColunas(cab) {
    const limpo = v => semAcento(txt(v)).toLowerCase().replace(/\s+/g, ' ').trim();
    const achar = function () {
      const alts = Array.prototype.slice.call(arguments);
      return (cab || []).findIndex(function (v) {
        const t = limpo(v);
        return t && alts.some(function (x) { return t === x || t.indexOf(x) === 0; });
      });
    };
    return { setor: achar('setor'), tipo: achar('tipo'), duracao: achar('duracao'),
      valor: achar('valor'), inicio: achar('inicio'), fim: achar('fim'),
      entrada: achar('entrada'), saida: achar('saida') };
  }

  const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7,
    agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
    jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
  const doisDig = n => String(n).padStart(2, '0');

  /* A competência sai da data FINAL do período. */
  function compDeData(d) {
    const pf = String(d || '').split('/');
    if (pf.length === 3) {
      const ano = pf[2].length === 2 ? '20' + pf[2] : pf[2];
      return ano + '-' + pf[1].padStart(2, '0');
    }
    if (pf.length === 2) {
      /* Período sem ano ("01/07 a 31/07") — assume o ano corrente; se
         isso jogar a competência pro futuro, é do ano anterior:
         produtividade é sempre de um período que já aconteceu, nunca
         de um mês que ainda não chegou. */
      const anoAtual = U.mesAtual().slice(0, 4);
      const mes = pf[1].padStart(2, '0');
      const c = anoAtual + '-' + mes;
      return c > U.mesAtual() ? (Number(anoAtual) - 1) + '-' + mes : c;
    }
    return '';
  }

  /* ── O PERÍODO, EM QUALQUER DAS FORMAS QUE OS ARQUIVOS USAM ──

     Só o intervalo de datas era aceito ("21/08/2026 - 20/09/2026",
     como escreve o arquivo da HPM). A planilha do HMSA escreve
     "OUTUBRO 2026", e como o leitor usava o período como PORTEIRA —
     nada era lido antes de achá-lo —, o arquivo inteiro passava sem
     uma linha ser lida e a tela respondia "0 lançamento(s)". Quatro
     mensagens de erro, uma causa só. */
  function lerPeriodo(t) {
    t = txt(t).trim();
    if (!t) return null;
    let m = t.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s*(?:~|-|a|at[eé])\s*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/i);
    if (m) { const c = compDeData(m[2]); return c ? { texto: t, competencia: c } : null; }
    /* A flag `i` faltava, e com ela o "DE" MAIÚSCULO não casava:
       "OUTUBRO DE 2026" — que é como o arquivo do SAMU escreve —
       passava direto, e o sistema dizia que não achou competência
       nenhuma. "outubro de 2026" em minúsculas funcionava, o que
       torna o defeito ainda mais difícil de acreditar. */
    m = t.match(/^([A-Za-zÀ-ÿ]{3,12})\s*(?:[\/ ]\s*)?(?:de\s+)?(\d{4})$/i);
    if (m) {
      const n = MESES[semAcento(m[1]).toLowerCase()];
      if (n) return { texto: t, competencia: m[2] + '-' + doisDig(n) };
    }
    m = t.match(/^(\d{1,2})\/(\d{4})$/);
    if (m && +m[1] >= 1 && +m[1] <= 12) return { texto: t, competencia: m[2] + '-' + doisDig(+m[1]) };
    return null;
  }

  /* Recalcula a contagem de plantões a partir da classificação de
     cada grupo. Uma implementação só, usada na leitura e de novo a
     cada reclassificação na tela — contagem que se soma em dois
     lugares diverge no primeiro clique. */
  /* ── O TOTAL IMPRESSO É UM SÓ, MESMO QUANDO APARECE DUAS VEZES ──

     Os rodapés eram SOMADOS: certo quando cada aba imprime o total da
     sua especialidade, errado quando o arquivo imprime o mesmo total
     duas vezes ("Total da produtividade" e "Total geral", ou o total
     de cada bloco e o geral embaixo). Uma produtividade de R$ 100 mil
     aparecia com "total impresso" de R$ 200 mil, ao lado da soma e do
     financeiro de R$ 100 mil — e quem lançava achava que eram 200.

     Regra: se a soma dos rodapés bate com o que foi lido, vale a
     soma (abas de especialidade); senão, se um rodapé sozinho bate,
     vale ele (é o total geral); senão, se todos os rodapés são o
     mesmo número, ele é o total repetido; só sobrando divergência
     de verdade é que a soma aparece — em vermelho. */
  function totalDosRodapes(lista, soma) {
    const r2 = v => Math.round(v * 100) / 100;
    if (!lista.length) return 0;
    const somaR = r2(lista.reduce(function (t, v) { return t + v; }, 0));
    if (Math.abs(somaR - soma) <= 0.01) return somaR;
    const igual = lista.find(function (v) { return Math.abs(v - soma) <= 0.01; });
    if (igual !== undefined) return r2(igual);
    if (lista.every(function (v) { return Math.abs(v - lista[0]) <= 0.01; })) return r2(lista[0]);
    /* Blocos + total geral que não batem com o lido: o maior é o geral. */
    const maior = Math.max.apply(null, lista);
    if (Math.abs(r2(somaR - maior) - maior) <= 0.01) return r2(maior);
    return somaR;
  }

  function aplicarClasse(grupos, medicos) {
    const lista = Array.isArray(grupos)
      ? grupos : Object.keys(grupos).map(function (k) { return grupos[k]; });
    Object.keys(medicos).forEach(function (k) { medicos[k].plantoes = 0; });
    lista.forEach(function (g) {
      g.plantoes = g.coordenacao ? 0 : (g.linhas_origem || 0);
      const md = medicos[chaveNome(g.medico)];
      if (md) md.plantoes += g.plantoes;
    });
  }

  /* ══ FORMATO DE PROCEDIMENTOS (Dr Consulta e afins) ════════════

     Projetos em que o médico ganha por PROCEDIMENTO, não por plantão.
     O arquivo tem duas abas:
       • PRODUTIVIDADE — um bloco por médico ("Nome — CRM RJ-…"), com
         Data | Código | Paciente | Procedimento | Repasse, e TOTAL;
       • FINANCEIRO — uma linha por médico: CRM, CPF, Chave PIX,
         quantidade, Valor a pagar e Status do contrato ("SCP |
         ASSINADO"); e um RESUMO com o total de repasse.

     A saída é a MESMA estrutura do leitor de plantões — grupos de
     médico × (setor, tipo) com quantidade e valor —, para que títulos,
     travas, bloqueio e confirmação sigam pelo caminho já provado.
     Aqui o "setor" é a especialidade e o "tipo" é o procedimento; a
     quantidade é quantas vezes ele aparece no bloco do médico.

     O NOME DO PACIENTE NÃO É LIDO. A coluna existe no arquivo, mas a
     produtividade só precisa de quantos procedimentos de cada tipo; o
     ERP protege dado de paciente (a coluna `paciente` é fechada), e
     guardá-lo aqui no meio dos itens do título abriria um caminho em
     volta dessa proteção. */
  const semAc = function (v) { return semAcento(txt(v)).toLowerCase().replace(/\s+/g, ' ').trim(); };
  function linhaCabProcedimentos(linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('procedimento') > -1 && c.indexOf('repasse') > -1;
  }
  function ehProcedimentos(wb) {
    return wb.SheetNames.some(function (n) {
      return linhasDe(wb, n).slice(0, 40).some(linhaCabProcedimentos);
    });
  }
  function lerProcedimentos(wb, arquivo) {
    let projeto = '', especialidade = '', periodo = '', competenciaLida = '';
    let totalArquivo = 0, totalResumo = 0, procResumo = 0;
    const totaisProc = [];
    const grupos = {}, medicos = {}, pagto = {}, abasLidas = [];
    const compsDasDatas = {};

    /* Títulos do topo de cada aba: projeto, especialidade, período. */
    wb.SheetNames.forEach(function (nome) {
      linhasDe(wb, nome).slice(0, 8).forEach(function (r) {
        r.forEach(function (v) {
          const t = txt(v).replace(/\s+/g, ' ');
          if (!t) return;
          const p = lerPeriodo(t);
          if (p) { if (!periodo) { periodo = p.texto; competenciaLida = p.competencia; } return; }
          let m = t.match(/^FINANCEIRO\s*-\s*(.+?)[\s-]*$/i);
          if (m && !projeto) { projeto = m[1].trim(); return; }
          m = t.match(/^PROCEDIMENTOS?\s*-\s*(.+?)[\s-]*$/i);
          if (m && !especialidade) especialidade = m[1].trim();
        });
      });
    });

    /* Aba(s) de procedimentos. */
    wb.SheetNames.forEach(function (nome) {
      const l = linhasDe(wb, nome);
      if (!l.slice(0, 40).some(linhaCabProcedimentos)) return;
      abasLidas.push(nome);
      let medico = null, crm = '', cols = null;
      l.forEach(function (linha) {
        const cheias = [];
        (linha || []).forEach(function (v, j) { if (txt(v) !== '') cheias.push(j); });
        if (!cheias.length) return;
        if (linhaCabProcedimentos(linha)) {
          const c = linha.map(semAc);
          cols = { data: c.indexOf('data'), proc: c.indexOf('procedimento'), valor: c.indexOf('repasse') };
          return;
        }
        const primeira = txt(linha[cheias[0]]);
        /* Total geral do arquivo: o número na coluna do repasse (ou o
           último número da linha, se o cabeçalho ainda não apareceu). */
        if (/^TOTAL GERAL$/i.test(semAcento(primeira))) {
          let v = cols && cols.valor > -1 ? valorNum(linha[cols.valor]) : 0;
          if (!v) for (let k = linha.length - 1; k >= 0; k--) { v = valorNum(linha[k]); if (v) break; }
          if (v) totaisProc.push(v);
          totalArquivo = Math.round((totalArquivo + v) * 100) / 100;
          return;
        }
        if (/^TOTAL\b/i.test(semAcento(primeira))) return;          // rodapé do bloco
        /* Nome do médico: uma célula só, "Nome — CRM RJ-…". */
        if (cheias.length === 1) {
          const m = primeira.match(/^(.*?)\s+[—–-]+\s+CRM\b\s*:?\s*(.*)$/i);
          if (m) {
            medico = m[1].trim(); crm = m[2].trim();
            medicos[chaveNome(medico)] = medicos[chaveNome(medico)] ||
              { nome: medico, crm: crm, total: 0, plantoes: 0 };
          }
          return;
        }
        if (!medico || !cols || cols.proc < 0) return;
        const proc = txt(linha[cols.proc]).replace(/\s+/g, ' ');
        if (!proc) return;
        const val = cols.valor > -1 ? valorNum(linha[cols.valor]) : 0;
        /* A data do atendimento ("28/10/2026, 12:30") diz a competência
           quando o cabeçalho não diz — e denuncia procedimento de outro
           mês misturado no fechamento. */
        if (cols.data > -1) {
          const d = String(txt(linha[cols.data])).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
          if (d) { const cp = d[3] + '-' + doisDig(+d[2]); compsDasDatas[cp] = (compsDasDatas[cp] || 0) + 1; }
        }
        const setor = especialidade || 'Procedimentos';
        const k = medico + '||' + setor + '||' + proc;
        const gr = grupos[k] = grupos[k] || { medico: medico, crm: crm, setor: setor, tipo: proc,
          linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0,
          coordenacao: false, coordenacao_sugerida: false };
        gr.linhas_origem++;
        gr.valor = Math.round((gr.valor + val) * 100) / 100;
        const md = medicos[chaveNome(medico)];
        md.total = Math.round((md.total + val) * 100) / 100;
      });
    });
    aplicarClasse(grupos, medicos);

    /* Aba FINANCEIRO: um médico por linha, e o RESUMO embaixo. */
    wb.SheetNames.forEach(function (nome) {
      const l = linhasDe(wb, nome);
      let m = null;
      l.forEach(function (linha) {
        const c = (linha || []).map(semAc);
        if (c.indexOf('medico') > -1 && (c.indexOf('valor a pagar') > -1 || c.indexOf('chave pix') > -1)) {
          const ach = function (nomeCol) { return c.indexOf(nomeCol); };
          m = { nome: ach('medico'), crm: ach('crm'), cpf: ach('cpf'), pix: ach('chave pix'),
            qtd: c.findIndex(function (v) { return v.indexOf('proc') === 0; }),
            valor: ach('valor a pagar'), status: c.findIndex(function (v) { return v.indexOf('status') === 0; }) };
          return;
        }
        /* RESUMO: rótulo numa célula, número na seguinte. */
        const rot = c.findIndex(function (v) { return v === 'total de repasse' || v.indexOf('n de procedimentos') === 0 || v.indexOf('no de procedimentos') === 0 || v.indexOf('nº de procedimentos') === 0; });
        if (rot > -1) {
          let n = 0;
          for (let k = rot + 1; k < linha.length; k++) { n = valorNum(linha[k]); if (n) break; }
          if (c[rot] === 'total de repasse') totalResumo = n; else procResumo = n;
          return;
        }
        if (!m) return;
        const nomeMed = txt(linha[m.nome]);
        if (!nomeMed || /^(TOTAL|RESUMO)/i.test(semAcento(nomeMed))) return;
        const status = m.status > -1 ? txt(linha[m.status]) : '';
        pagto[chaveNome(nomeMed)] = {
          observacao: status,
          regime: S.regimeDeTexto(status),
          razao_social: '',
          crm: m.crm > -1 ? txt(linha[m.crm]) : '',
          documento: m.cpf > -1 ? txt(linha[m.cpf]) : '',
          tipo_chave: '',
          pix: m.pix > -1 ? txt(linha[m.pix]) : '',
          valor: m.valor > -1 ? valorNum(linha[m.valor]) : 0,
          qtd_arquivo: m.qtd > -1 ? valorNum(linha[m.qtd]) : 0
        };
      });
    });

    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || a.tipo.localeCompare(b.tipo); });
    const soma = Math.round(linhas.reduce(function (s, l) { return s + l.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(Object.keys(pagto).reduce(function (s, k) { return s + pagto[k].valor; }, 0) * 100) / 100;
    const qtdLida = linhas.reduce(function (s, l) { return s + l.linhas_origem; }, 0);
    totalArquivo = totalDosRodapes(totaisProc, soma);

    /* Sem período no cabeçalho, a competência sai das DATAS dos
       atendimentos — é o arquivo dizendo, não um palpite. */
    const compsDatas = Object.keys(compsDasDatas).sort(function (a, b) { return compsDasDatas[b] - compsDasDatas[a]; });
    if (!competenciaLida && compsDatas.length) competenciaLida = compsDatas[0];
    const competencia = competenciaLida || '';
    const foraDoMes = Object.keys(compsDasDatas).filter(function (c) { return c !== competencia; })
      .reduce(function (s, c) { return s + compsDasDatas[c]; }, 0);

    /* O que mais o arquivo imprime e precisa bater com a soma. */
    const conferencias = [];
    if (totalResumo > 0) conferencias.push({ rotulo: 'Resumo · total de repasse', valor: totalResumo, dinheiro: true,
      diverge: Math.abs(totalResumo - soma) > 0.01 });
    if (procResumo > 0) conferencias.push({ rotulo: 'Resumo · nº de procedimentos', valor: procResumo, dinheiro: false,
      diverge: procResumo !== qtdLida });

    return {
      formato: 'procedimentos',
      arquivo: arquivo, projeto: projeto, especialidade: especialidade,
      /* A referência do título leva a ESPECIALIDADE: o mesmo projeto
         manda um arquivo por especialidade no mesmo mês, e sem ela os
         arquivos teriam a mesma referência e pareceriam repetidos. */
      ref_projeto: especialidade ? projeto + ' ' + especialidade : projeto,
      unidade: projeto, periodo: periodo || (competencia ? U.fComp(competencia) : ''),
      competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto,
      abasPlantoes: abasLidas,
      periodo_ausente: !competencia,
      soma: soma, somaFin: somaFin, totalArquivo: totalArquivo,
      conferencias: conferencias, qtd_procedimentos: qtdLida,
      fora_do_mes: foraDoMes
    };
  }

  /* ── HONORÁRIOS DE LAUDOS (RADIOLOGIA) — v174 ───────────

     Um médico por linha na aba FINANCEIRO: CRM, dados do PIX, total
     de laudos, valor e a quantidade por prioridade (Normal, Urgência,
     Emergência), com a tarifa de cada uma impressa logo acima do
     cabeçalho. Embaixo, um bloco COORDENAÇÃO com quem recebe por
     coordenar e o valor, e o TOTAL PRODUTIVIDADE.

     SÓ A ABA FINANCEIRO É LIDA. A outra aba é o relatório analítico
     do PACS, exame por exame, com o NOME DO PACIENTE em cada linha —
     não entra no sistema, nem para conferir. */
  const cabLaudos = function (linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('profissional') > -1 && c.some(function (v) { return v.indexOf('total de laudos') === 0; });
  };
  function ehLaudos(wb) {
    return wb.SheetNames.some(function (n) { return linhasDe(wb, n).slice(0, 15).some(cabLaudos); });
  }
  function lerLaudos(wb, arquivo) {
    const aba = wb.SheetNames.find(function (n) { return linhasDe(wb, n).slice(0, 15).some(cabLaudos); });
    const l = linhasDe(wb, aba);
    const iCab = l.findIndex(cabLaudos);
    const cab = l[iCab].map(semAc);
    const col = function (nome) { return cab.findIndex(function (v) { return v.indexOf(nome) === 0; }); };
    const c = { nome: col('profissional'), crm: col('crm'), tipo: col('documento'), cpf: col('cpf'),
      pix: col('chave pix'), qtd: col('total de laudos'), valor: col('valor') };
    /* As prioridades são as colunas depois do Valor; a tarifa de cada
       uma, quando o arquivo traz, está na linha de cima. */
    const prioridades = [];
    for (let j = c.valor + 1; j < cab.length; j++) {
      if (!cab[j]) continue;
      const tarifa = iCab > 0 ? valorNum((l[iCab - 1] || [])[j]) : 0;
      prioridades.push({ col: j, nome: txt(l[iCab][j]).trim(), tarifa: tarifa });
    }
    /* Topo: projeto e período. */
    let projeto = '', periodo = '', competencia = '';
    l.slice(0, iCab).forEach(function (r) {
      (r || []).forEach(function (v) {
        const t = txt(v).replace(/\s+/g, ' ').trim();
        if (!t) return;
        const p = lerPeriodo(t);
        if (p) { if (!periodo) { periodo = p.texto; competencia = p.competencia; } return; }
        if (/^gerado em\b/i.test(t) || /^FINANCEIRO$/i.test(t) || /^\d+([.,]\d+)?$/.test(t)) return;
        if (!projeto) projeto = t;
      });
    });
    const grupos = {}, medicos = {}, pagto = {}, notas = [];
    let modo = 'laudos', totalArquivo = 0, qtdImpressa = 0, valorImpresso = 0, qtdLida = 0;
    const limparNome = function (v) { return txt(v).replace(/^\s*\d+\s*[-.)]?\s+/, '').replace(/\s+/g, ' ').trim(); };
    const grupo = function (medico, crm, tipo, coord) {
      const k = medico + '||' + tipo;
      return grupos[k] = grupos[k] || { medico: medico, crm: crm, setor: projeto || 'Laudos', tipo: tipo,
        linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: !!coord, coordenacao_sugerida: false };
    };
    for (let i = iCab + 1; i < l.length; i++) {
      const r = l[i] || [];
      const cel = r.map(semAc);
      if (!cel.some(Boolean)) continue;
      if (cel.indexOf('coordenacao') > -1) { modo = 'coord'; continue; }
      /* TOTAL PRODUTIVIDADE: o último número da linha. */
      if (cel.some(function (v) { return v === 'total' || v.indexOf('total produtividade') === 0; }) &&
          cel.some(function (v) { return v.indexOf('produtividade') > -1; })) {
        for (let k = r.length - 1; k >= 0; k--) { const n = valorNum(r[k]); if (n) { totalArquivo = n; break; } }
        modo = 'fim';
        continue;
      }
      if (modo === 'fim') { const t = txt(r.find(function (v) { return txt(v); })); if (t) notas.push(t.trim()); continue; }
      const medico = limparNome(r[c.nome]);
      if (!medico) {
        /* Linha sem nome e com números: o total do bloco de laudos. */
        if (modo === 'laudos' && c.qtd > -1 && valorNum(r[c.qtd])) {
          qtdImpressa = valorNum(r[c.qtd]); valorImpresso = valorNum(r[c.valor]);
        }
        continue;
      }
      const crm = c.crm > -1 ? txt(r[c.crm]).trim() : '';
      const valor = valorNum(r[c.valor]);
      const md = medicos[chaveNome(medico)] = medicos[chaveNome(medico)] || { nome: medico, crm: crm, total: 0, plantoes: 0 };
      if (!md.crm && crm) md.crm = crm;
      md.total = Math.round((md.total + valor) * 100) / 100;
      if (modo === 'coord') {
        const g = grupo(medico, crm, 'Coordenação', true);
        g.linhas_origem++; g.valor = Math.round((g.valor + valor) * 100) / 100;
      } else {
        const total = c.qtd > -1 ? valorNum(r[c.qtd]) : 0;
        qtdLida += total;
        /* Por prioridade, com o valor pela tarifa; o que a tarifa não
           explica vira uma linha de AJUSTE, à vista — não some na soma. */
        let explicado = 0, somaQtd = 0;
        const comTarifa = prioridades.length && prioridades.every(function (p) { return p.tarifa > 0; });
        prioridades.forEach(function (p) {
          const q = valorNum(r[p.col]);
          if (!q) return;
          somaQtd += q;
          const g = grupo(medico, crm, 'Laudos · ' + p.nome, false);
          g.linhas_origem += q;
          const v = comTarifa ? Math.round(q * p.tarifa * 100) / 100 : 0;
          g.valor = Math.round((g.valor + v) * 100) / 100;
          explicado += v;
        });
        if (!prioridades.length || !comTarifa || somaQtd !== total) {
          /* Sem tarifa (ou quantidades que não fecham): uma linha só,
             com o total de laudos e o valor do arquivo. */
          Object.keys(grupos).forEach(function (k) {
            if (grupos[k].medico === medico && !grupos[k].coordenacao) delete grupos[k];
          });
          const g = grupo(medico, crm, 'Laudos', false);
          g.linhas_origem += total; g.valor = Math.round((g.valor + valor) * 100) / 100;
        } else {
          const dif = Math.round((valor - explicado) * 100) / 100;
          if (Math.abs(dif) > 0.004) {
            const g = grupo(medico, crm, 'Ajuste', false);
            g.valor = Math.round((g.valor + dif) * 100) / 100;
          }
        }
      }
      /* Pagamento: a coluna "Documento" deste arquivo é o TIPO da
         chave PIX (CPF, CELULAR, EMAIL); o documento é a coluna CPF. */
      const ja = pagto[chaveNome(medico)];
      if (ja) { ja.valor = Math.round((ja.valor + valor) * 100) / 100; continue; }
      pagto[chaveNome(medico)] = {
        observacao: '', regime: S.regimeDeTexto(''), razao_social: '', crm: crm,
        documento: c.cpf > -1 ? txt(r[c.cpf]).trim() : '',
        tipo_chave: c.tipo > -1 ? txt(r[c.tipo]).trim() : '',
        pix: c.pix > -1 ? txt(r[c.pix]).trim() : '',
        valor: valor
      };
    }
    aplicarClasse(grupos, medicos);
    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || a.tipo.localeCompare(b.tipo); });
    const soma = Math.round(linhas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(Object.keys(pagto).reduce(function (t, k) { return t + pagto[k].valor; }, 0) * 100) / 100;
    const somaLaudos = Math.round(linhas.filter(function (x) { return !x.coordenacao; })
      .reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const conferencias = [];
    if (qtdImpressa) conferencias.push({ rotulo: 'Total de laudos impresso', valor: qtdImpressa, dinheiro: false,
      diverge: qtdImpressa !== qtdLida });
    if (valorImpresso) conferencias.push({ rotulo: 'Valor dos laudos impresso', valor: valorImpresso, dinheiro: true,
      diverge: Math.abs(valorImpresso - somaLaudos) > 0.01 });
    return {
      formato: 'laudos', arquivo: arquivo, projeto: projeto, especialidade: '', ref_projeto: projeto,
      unidade: projeto, periodo: periodo, competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto, abasPlantoes: [aba],
      periodo_ausente: !competencia,
      soma: soma, somaFin: somaFin, totalArquivo: totalArquivo,
      conferencias: conferencias, qtd_procedimentos: qtdLida, fora_do_mes: 0, notas: notas
    };
  }

  /* ══ LAUDOS COM HONORÁRIOS + RT + COORDENAÇÃO (v385) ══════════

     Modelo "Produtividade Médica LAUDOS Tomografia" (Santa Casa –
     Radiologista) a partir de set/2026: a aba Financeiro passou a ter
     Médico · CRM · CPF/documento · Transação · Tipo de chave · Chave
     Pix · Laudos · Honorários · RT · Coordenação · Total · Cadastro. O
     PIX de cada um é o TOTAL; honorários, RT e coordenação entram como
     itens do mesmo título — os três são custo do projeto.

     A aba do mês ("Setembro 2026") traz Normal/Urgente/Emergência por
     médico e as tarifas em "Parâmetros": quando a conta fecha com os
     honorários, a composição sai por prioridade; senão, os laudos
     entram numa linha só, com o valor da aba Financeiro. */
  const cabLaudosHon = function (linha) {
    const c = (linha || []).map(semAc);
    return c.some(function (v) { return v === 'medico' || v === 'profissional'; }) &&
      c.some(function (v) { return v === 'laudos' || v.indexOf('total de laudos') === 0; }) &&
      c.some(function (v) { return v.indexOf('honorarios') === 0; });
  };
  function ehLaudosHon(wb) {
    return wb.SheetNames.some(function (n) { return linhasDe(wb, n).slice(0, 15).some(cabLaudosHon); });
  }
  function lerLaudosHon(wb, arquivo) {
    const aba = wb.SheetNames.find(function (n) { return linhasDe(wb, n).slice(0, 15).some(cabLaudosHon); });
    const l = linhasDe(wb, aba);
    const iCab = l.findIndex(cabLaudosHon);
    const cab = l[iCab].map(semAc);
    const col = function (re) { return cab.findIndex(function (v) { return re.test(v); }); };
    const c = { nome: col(/^(medico|profissional)$/), crm: col(/^crm/), cpf: col(/^(cpf|documento)/), tipo: col(/^tipo de chave/),
      pix: col(/^chave pix/), qtd: col(/^(laudos|total de laudos)/), hon: col(/^honorarios/), rt: col(/^rt\b/),
      coord: col(/^coordenacao/), total: col(/^total/), cad: col(/^cadastro|^observ/) };
    let projeto = '', periodo = '', competencia = '';
    l.slice(0, iCab).forEach(function (r) {
      (r || []).forEach(function (v) {
        const t = txt(v).replace(/\s+/g, ' ').trim();
        if (!t) return;
        const p = lerPeriodo(t);
        if (p) { if (!periodo) { periodo = p.texto; competencia = p.competencia; } return; }
        if (/^financeiro$/i.test(t) || /^repasse de/i.test(t)) return;
        if (!projeto) projeto = t;
      });
    });
    /* prioridades e tarifas da aba do mês */
    const tarifa = {}, porPrior = {};
    wb.SheetNames.forEach(function (n) {
      if (n === aba) return;
      const ls = linhasDe(wb, n);
      ls.forEach(function (r) {
        r = r || [];
        r.forEach(function (v, j) {
          const k = semAc(v);
          if ((k === 'normal' || k === 'urgente' || k === 'emergencia') && valorNum(r[j + 1]) > 0 && valorNum(r[j + 1]) < 1000 &&
              !tarifa[k]) tarifa[k] = valorNum(r[j + 1]);
        });
      });
      const iM = ls.findIndex(function (r) { const x = (r || []).map(semAc); return x[0] === 'medico' && x.indexOf('normal') > -1; });
      if (iM < 0) return;
      const h = ls[iM].map(semAc);
      const ci = { n: h.indexOf('normal'), u: h.indexOf('urgente'), e: h.indexOf('emergencia') };
      for (let i = iM + 1; i < ls.length; i++) {
        const r = ls[i] || [];
        const nm = txt(r[0]).trim();
        if (!nm || /^total|^valor|^rt|^coord/i.test(semAc(nm))) break;
        porPrior[nm] = { normal: valorNum(r[ci.n]), urgente: valorNum(r[ci.u]), emergencia: valorNum(r[ci.e]) };
      }
    });
    const prioDe = function (medico) {
      const tk = semAc(medico).split(/\s+/);
      const nome = Object.keys(porPrior).find(function (k) {
        const kk = semAc(k).split(/\s+/);
        return kk[0] === tk[0] && kk.slice(1).some(function (w) { return tk.indexOf(w) > -1 || tk.some(function (t) { return t.slice(0, 4) === w.slice(0, 4); }); });
      });
      if (nome) return porPrior[nome];
      /* "ALEXANDRE NORUEGA" (aba do mês) × "Alexandre Noguera" (Financeiro):
         o primeiro nome só, quando é único, decide */
      const mesmos = Object.keys(porPrior).filter(function (k) { return semAc(k).split(/\s+/)[0] === tk[0]; });
      return mesmos.length === 1 ? porPrior[mesmos[0]] : null;
    };
    const grupos = {}, medicos = {}, pagto = {};
    const grupo = function (medico, crm, setor, tipo, coord) {
      const k = medico + '||' + setor + '||' + tipo;
      return grupos[k] = grupos[k] || { medico: medico, crm: crm, setor: setor, tipo: tipo,
        linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: !!coord, coordenacao_sugerida: false };
    };
    let qtdLida = 0, imp = null;
    const notas = [];
    const ROT = { normal: 'Normal', urgente: 'Urgente', emergencia: 'Emergência' };
    for (let i = iCab + 1; i < l.length; i++) {
      const r = l[i] || [];
      const medico = txt(r[c.nome]).replace(/\s+/g, ' ').trim();
      if (!medico) continue;
      if (/^total/i.test(semAc(medico))) {
        imp = { qtd: valorNum(r[c.qtd]), hon: valorNum(r[c.hon]), rt: c.rt > -1 ? valorNum(r[c.rt]) : 0,
          coord: c.coord > -1 ? valorNum(r[c.coord]) : 0, total: c.total > -1 ? valorNum(r[c.total]) : 0 };
        break;
      }
      const crm = c.crm > -1 ? txt(r[c.crm]).trim() : '';
      const qtd = c.qtd > -1 ? valorNum(r[c.qtd]) : 0;
      const hon = valorNum(r[c.hon]);
      const rt = c.rt > -1 ? valorNum(r[c.rt]) : 0;
      const coord = c.coord > -1 ? valorNum(r[c.coord]) : 0;
      const total = c.total > -1 && valorNum(r[c.total]) ? valorNum(r[c.total]) : Math.round((hon + rt + coord) * 100) / 100;
      if (Math.abs(hon + rt + coord - total) > 0.01) notas.push(medico + ': honorários + RT + coordenação ≠ total da linha');
      qtdLida += qtd;
      /* laudos por prioridade, quando a conta fecha com os honorários */
      const pr = prioDe(medico);
      const fecha = pr && ['normal', 'urgente', 'emergencia'].every(function (k) { return !pr[k] || tarifa[k]; }) &&
        pr.normal + pr.urgente + pr.emergencia === qtd &&
        Math.abs(pr.normal * (tarifa.normal || 0) + pr.urgente * (tarifa.urgente || 0) + pr.emergencia * (tarifa.emergencia || 0) - hon) < 0.01;
      if (qtd || hon) {
        if (fecha) {
          ['normal', 'urgente', 'emergencia'].forEach(function (k) {
            if (!pr[k]) return;
            const g = grupo(medico, crm, 'Laudos', ROT[k]);
            g.linhas_origem += pr[k]; g.valor = Math.round((g.valor + pr[k] * tarifa[k]) * 100) / 100;
          });
        } else {
          const g = grupo(medico, crm, 'Laudos', 'Laudos');
          g.linhas_origem += qtd; g.valor = Math.round((g.valor + hon) * 100) / 100;
        }
      }
      if (rt) { const g = grupo(medico, crm, 'Responsável técnico (RT)', 'RT', true); g.linhas_origem++; g.valor = Math.round((g.valor + rt) * 100) / 100; }
      if (coord) { const g = grupo(medico, crm, 'Coordenação', 'Coordenação', true); g.linhas_origem++; g.valor = Math.round((g.valor + coord) * 100) / 100; }
      const md = medicos[chaveNome(medico)] = medicos[chaveNome(medico)] || { nome: medico, crm: crm, total: 0, plantoes: 0 };
      md.total = Math.round((md.total + total) * 100) / 100;
      const obs = c.cad > -1 ? txt(r[c.cad]).trim() : '';
      pagto[chaveNome(medico)] = { observacao: obs, regime: S.regimeDeTexto(obs), razao_social: '', crm: crm,
        documento: c.cpf > -1 ? txt(r[c.cpf]).trim() : '', tipo_chave: c.tipo > -1 ? txt(r[c.tipo]).trim() : '',
        pix: c.pix > -1 ? txt(r[c.pix]).trim() : '', valor: total };
    }
    aplicarClasse(grupos, medicos);
    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || (a.coordenacao - b.coordenacao) || a.tipo.localeCompare(b.tipo); });
    const soma = Math.round(linhas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(Object.keys(pagto).reduce(function (t, k) { return t + pagto[k].valor; }, 0) * 100) / 100;
    const somaDe = function (f) { return Math.round(linhas.filter(f).reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100; };
    const conferencias = [];
    if (imp) {
      conferencias.push({ rotulo: 'Laudos (total impresso)', valor: imp.qtd, dinheiro: false, diverge: imp.qtd !== qtdLida });
      conferencias.push({ rotulo: 'Honorários', valor: imp.hon, dinheiro: true, diverge: Math.abs(imp.hon - somaDe(function (x) { return !x.coordenacao; })) > 0.01 });
      if (imp.rt) conferencias.push({ rotulo: 'RT', valor: imp.rt, dinheiro: true, diverge: Math.abs(imp.rt - somaDe(function (x) { return x.tipo === 'RT'; })) > 0.01 });
      if (imp.coord) conferencias.push({ rotulo: 'Coordenação', valor: imp.coord, dinheiro: true, diverge: Math.abs(imp.coord - somaDe(function (x) { return x.tipo === 'Coordenação'; })) > 0.01 });
    }
    return {
      formato: 'laudos', arquivo: arquivo, projeto: projeto, especialidade: '', ref_projeto: projeto,
      unidade: projeto, periodo: periodo, competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto, abasPlantoes: [aba],
      periodo_ausente: !competencia, titulo_unico: true,
      soma: soma, somaFin: somaFin, totalArquivo: imp ? imp.total : 0,
      conferencias: conferencias, qtd_procedimentos: qtdLida, fora_do_mes: 0, notas: notas
    };
  }

  /* Só aparece quando o arquivo traz mais de um mês. Para o arquivo de
     um mês só, a tela fica exatamente como era. */
  function blocoMultiComp(L) {
    if (!L || !L.multi) return '';
    const comps = L.competencias || [];
    const pessoas = {};
    L.linhas.forEach(function (x) {
      const p = pessoas[x.medico] = pessoas[x.medico] || {};
      p[x.comp] = Math.round(((p[x.comp] || 0) + x.valor) * 100) / 100;
    });
    const tot = {};
    const cab = '<tr><th>Pagar a</th>' + comps.map(function (c) { return '<th class="num">' + U.fComp(c) + '</th>'; }).join('') +
      '<th class="num">Um lançamento</th></tr>';
    const corpo = Object.keys(pessoas).sort().map(function (n) {
      let t = 0;
      return '<tr><td class="desc">' + U.esc(n) + '</td>' + comps.map(function (c) {
        const v = pessoas[n][c] || 0; t += v; tot[c] = (tot[c] || 0) + v;
        return '<td class="num">' + (v ? U.brl(v) : '—') + '</td>';
      }).join('') + '<td class="num"><b>' + U.brl(Math.round(t * 100) / 100) + '</b></td></tr>';
    }).join('');
    const rod = '<tr><td><b>Total</b></td>' + comps.map(function (c) {
      return '<td class="num"><b>' + U.brl(Math.round((tot[c] || 0) * 100) / 100) + '</b></td>'; }).join('') +
      '<td class="num"><b>' + U.brl(L.soma) + '</b></td></tr>';
    return '<div class="aviso" style="margin:10px 0">' +
      '<label style="display:flex;gap:7px;align-items:center;font-weight:600">' +
      '<input type="checkbox" id="pr-multi" checked style="width:auto"> Arquivo com mais de uma competência (' +
      comps.map(U.fComp).join(', ') + ')</label>' +
      '<div class="ajuda">Marcado: cada médico recebe <b>um</b> lançamento, com o valor total, e o custo vai para o ' +
      'resultado de cada mês conforme a tabela. O vencimento e a competência do pagamento são os de ' +
      U.fComp(comps[comps.length - 1]) + '. Desmarcado: tudo entra na competência escolhida acima.</div>' +
      (L.multi_erro ? '<div class="erro" style="margin-top:6px">A conta por mês não fecha: ' + U.esc(L.multi_erro.join('; ')) +
        '. Corrija o arquivo antes de lançar.</div>' : '') +
      '<table style="margin-top:6px"><thead>' + cab + '</thead><tbody>' + corpo + rod + '</tbody></table></div>';
  }

  /* ══ VÁRIAS COMPETÊNCIAS NUM ARQUIVO SÓ (v383) ════════════════

     Modelo do HGB/PATE Oftalmologia "Julho a Setembro/2026": uma aba
     de PAGAMENTO (Nome completo · CRM · CPF · Tipo de PIX · Chave PIX
     · Valor a pagar · Situação contratual) e abas de DETALHE com
     Competência (ou Data) · Beneficiário · Repasse. O que se paga é UM
     valor por pessoa; o que vai para o resultado é o de cada mês.

     O beneficiário do detalhe nem sempre é quem recebe: a
     instrumentadora e a ADM entram no bloco "COMPOSIÇÃO DO REPASSE AO
     DR. DIOGO" e são pagas por ele. O leitor segue esse bloco.

     A soma do detalhe de cada pessoa tem de fechar com o "Valor a
     pagar" dela — se não fecha, o arquivo não é lido como várias
     competências (melhor parar do que lançar o mês errado). */
  const PALAVRAS_VAZIAS_MC = ['dr', 'dra', 'de', 'da', 'do', 'das', 'dos', 'e'];
  const tokensMC = function (n) {
    return semAc(n).replace(/[^a-z ]/g, ' ').split(/\s+/).filter(function (w) {
      return w.length >= 3 && PALAVRAS_VAZIAS_MC.indexOf(w) < 0; });
  };
  const cabPagtoMC = function (r) {
    const c = (r || []).map(semAc);
    return c.some(function (v) { return v === 'nome completo' || v === 'profissional' || v === 'nome'; }) &&
      c.some(function (v) { return v.indexOf('valor a pagar') === 0; });
  };
  const cabDetMC = function (r) {
    const c = (r || []).map(semAc);
    return c.some(function (v) { return v.indexOf('beneficiario') === 0; }) &&
      c.some(function (v) { return v.indexOf('repasse') === 0; }) &&
      c.some(function (v) { return v.indexOf('competencia') === 0 || v === 'data'; }) &&
      /* o quadro-resumo ("Repasse por competência") não tem valor
         unitário — é total, não detalhe, e somaria o mês duas vezes */
      c.some(function (v) { return v.indexOf('valor unit') === 0; });
  };
  function dataMC(v) {
    if (v instanceof Date) return v;
    if (typeof v === 'number' && v > 20000) return new Date(Math.round((v - 25569) * 86400000));
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(txt(v));
    return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : null;
  }
  function ehMultiComp(wb) {
    let pg = false, det = false;
    wb.SheetNames.forEach(function (n) {
      const l = linhasDe(wb, n).slice(0, 40);
      if (l.some(cabPagtoMC)) pg = true;
      if (l.some(cabDetMC)) det = true;
    });
    return pg && det;
  }
  function lerMultiComp(wb, arquivo) {
    let ano = 0, titulo = '';
    const pagto = {}, medicos = {}, pessoas = [], composicao = [];
    const detalhes = [];
    wb.SheetNames.forEach(function (nome) {
      const l = linhasDe(wb, nome);
      l.slice(0, 6).forEach(function (r) {
        (r || []).forEach(function (v) {
          const t = txt(v); const a = /\b(20\d{2})\b/.exec(t);
          if (a && !ano) { ano = +a[1]; titulo = t; }
        });
      });
      let c = null, modo = '', dono = '';
      l.forEach(function (r) {
        r = r || [];
        const cel = r.map(semAc);
        const primeiro = cel.find(function (v) { return v && v !== 'x'; }) || '';
        if (cabPagtoMC(r)) {
          const col = function (re) { return cel.findIndex(function (v) { return re.test(v); }); };
          c = { nome: col(/^(nome completo|profissional|nome)$/), crm: col(/^crm|^registro/), cpf: col(/^cpf|^documento/),
            tipo: col(/^tipo de (pix|chave)/), pix: col(/^chave pix/), valor: col(/^valor a pagar/), sit: col(/^situacao/) };
          modo = 'pagto'; return;
        }
        if (cabDetMC(r)) {
          const col = function (re) { return cel.findIndex(function (v) { return re.test(v); }); };
          c = { comp: col(/^competencia/), data: col(/^data$/), benef: col(/^beneficiario/), cat: col(/^categoria/),
            exec: col(/^medico executor/), qtd: col(/^procedimentos$|^periodos$/), unit: col(/^valor unit/),
            fixo: col(/^fixo/), rep: col(/^repasse/) };
          modo = 'det'; return;
        }
        const comp = /^composicao do repasse ao (.+)$/.exec(primeiro);
        if (comp) { modo = 'comp'; dono = comp[1]; c = null; return; }
        if (/^(total|diferenca|repasse por competencia|producao|conferencia|justificativa|atendimentos)/.test(primeiro) ||
            (r.filter(function (v) { return txt(v) !== ''; }).length === 1 && primeiro.length > 60)) {
          if (modo === 'det' && /^total/.test(primeiro)) { modo = ''; c = null; }
          if (modo === 'pagto' && /^total/.test(primeiro)) { modo = ''; c = null; }
          if (modo === 'comp' && /^total/.test(primeiro)) { modo = ''; }
          if (/^(repasse por competencia|producao|conferencia|justificativa)/.test(primeiro)) { modo = ''; c = null; }
          return;
        }
        if (modo === 'pagto' && c) {
          const nm = txt(r[c.nome]).replace(/\s+/g, ' ');
          const v = valorNum(r[c.valor]);
          if (!nm || !v) return;
          const sit = c.sit > -1 ? txt(r[c.sit]) : '';
          pessoas.push({ nome: nm, valor: v, tokens: tokensMC(nm) });
          medicos[chaveNome(nm)] = { nome: nm, crm: c.crm > -1 ? txt(r[c.crm]) : '', total: v, plantoes: 0 };
          pagto[chaveNome(nm)] = { observacao: sit, regime: S.regimeDeTexto(sit), razao_social: '',
            crm: c.crm > -1 ? txt(r[c.crm]) : '', documento: c.cpf > -1 ? txt(r[c.cpf]) : '',
            tipo_chave: c.tipo > -1 ? txt(r[c.tipo]) : '', pix: c.pix > -1 ? txt(r[c.pix]) : '', valor: v };
          return;
        }
        if (modo === 'comp') {
          const rot = txt(r.find(function (v) { return txt(v) && semAc(v) !== 'x'; }) || '');
          if (rot && !/^repasse$/i.test(rot)) composicao.push({ dono: dono, tokens: tokensMC(rot.split(/[–-]/)[0]), rotulo: rot });
          return;
        }
        if (modo === 'det' && c) {
          const benef = txt(r[c.benef]);
          const rep = valorNum(r[c.rep]);
          if (!benef || !rep) return;
          let compX = '';
          if (c.comp > -1) {
            const mes = MESES[semAc(r[c.comp]).split(/[\s/]/)[0]];
            if (mes && ano) compX = ano + '-' + doisDig(mes);
          }
          if (!compX && c.data > -1) {
            const d = dataMC(r[c.data]);
            if (d) compX = d.getUTCFullYear() + '-' + doisDig(d.getUTCMonth() + 1);
          }
          if (!compX) return;
          const cat = c.cat > -1 ? txt(r[c.cat]) : (c.data > -1 ? 'Ambulatório' : '');
          const exec = c.exec > -1 ? txt(r[c.exec]) : '';
          detalhes.push({ comp: compX, benef: benef, cat: cat, exec: exec, valor: rep,
            qtd: c.qtd > -1 ? valorNum(r[c.qtd]) : 0, unit: c.unit > -1 ? valorNum(r[c.unit]) : 0,
            fixo: c.fixo > -1 ? valorNum(r[c.fixo]) : 0, aba: nome });
        }
      });
    });
    /* quem recebe cada linha do detalhe */
    const casa = function (tk) {
      return pessoas.filter(function (p) {
        const comuns = tk.filter(function (w) { return p.tokens.indexOf(w) > -1; });
        return comuns.length >= Math.min(2, tk.length) && tk.length && p.tokens.indexOf(tk[0]) > -1;
      });
    };
    const avisos = [];
    const grupos = {};
    detalhes.forEach(function (d) {
      const tk = tokensMC(d.benef.split(/[–-]/)[0]);
      let quem = casa(tk);
      let via = '';
      if (quem.length !== 1) {
        const cp = composicao.find(function (x) { return x.tokens.length && tk.length && x.tokens[0] === tk[0]; });
        if (cp) { quem = casa(tokensMC(cp.dono)); via = cp.rotulo; }
      }
      if (quem.length !== 1) { avisos.push('Não sei a quem pagar "' + d.benef + '" (' + U.fComp(d.comp) + ', ' + U.brl(d.valor) + ')'); return; }
      const p = quem[0];
      const setor = via ? ('Repasse via ' + p.nome.split(' ')[0] + ' — ' + d.benef) : d.benef;
      const tipo = U.fComp(d.comp) + ' · ' + (d.cat || 'Repasse') + (d.exec && semAc(d.exec) !== semAc(d.benef) ? ' (' + d.exec + ')' : '');
      const k = p.nome + '||' + d.comp + '||' + setor + '||' + tipo;
      const g = grupos[k] = grupos[k] || { medico: p.nome, crm: (medicos[chaveNome(p.nome)] || {}).crm || '', setor: setor,
        tipo: tipo, comp: d.comp, linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: false, coordenacao_sugerida: false };
      g.plantoes += d.qtd || 0;
      g.linhas_origem += d.qtd || 0;
      g.valor = Math.round((g.valor + d.valor) * 100) / 100;
    });
    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || a.comp.localeCompare(b.comp) || a.setor.localeCompare(b.setor); });
    /* a conta tem de fechar, pessoa a pessoa */
    pessoas.forEach(function (p) {
      const soma = Math.round(linhas.filter(function (x) { return x.medico === p.nome; })
        .reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
      if (Math.abs(soma - p.valor) > 0.01) avisos.push(p.nome + ': detalhe por mês soma ' + U.brl(soma) + ', a aba de pagamento diz ' + U.brl(p.valor));
    });
    const comps = linhas.reduce(function (a, x) { if (a.indexOf(x.comp) < 0) a.push(x.comp); return a; }, []).sort();
    const soma = Math.round(linhas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(pessoas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const proj = titulo.split('|')[0];
    return {
      formato: 'procedimentos', arquivo: arquivo, projeto: proj.trim(), especialidade: '',
      ref_projeto: proj.trim(), unidade: proj.trim(),
      periodo: comps.length ? U.fComp(comps[0]) + ' a ' + U.fComp(comps[comps.length - 1]) : '',
      competencia: comps[comps.length - 1] || '', periodo_ausente: !comps.length,
      multi: comps.length > 1, competencias: comps,
      linhas: linhas, medicos: medicos, pagto: pagto, abasPlantoes: [],
      soma: soma, somaFin: somaFin, totalArquivo: somaFin,
      conferencias: [{ rotulo: 'Aba de pagamento (valor a pagar)', valor: somaFin, dinheiro: true, diverge: Math.abs(somaFin - soma) > 0.01 }],
      fora_do_mes: 0, titulo_unico: true,
      qtd_procedimentos: linhas.reduce(function (t, x) { return t + (x.plantoes || 0); }, 0),
      notas: avisos.length ? ['Conferir: ' + avisos.join('; ')] : [],
      multi_erro: avisos.length ? avisos : null
    };
  }

  /* ══ PROCEDIMENTOS POR QUANTIDADE — UM MÉDICO POR LINHA (v380) ══

     Modelo do PATE/HGB ("FINANCEIRO · PATE - HGB · outubro DE 2026 ·
     UROLOGIA"): uma aba só, uma linha por médico e por tipo de
     procedimento — Profissional, Registro Profissional, Documento,
     Transação, Tipo (da chave), Chave Pix, Qtde de Procedimentos, Tipo
     de procedimento, Valor Unitário, Valor e Total (o regime: "SCP |
     BAIXADO"). Não há procedimento a procedimento: a quantidade e o
     valor já vêm somados.

     A especialidade é a linha de texto sozinha acima de cada cabeçalho
     (UROLOGIA); o arquivo pode trazer mais de um bloco. A linha sem
     nome logo abaixo é o total do bloco, e "TOTAL DA PRODUTIVIDADE" é o
     total do arquivo — os dois são conferidos contra a soma lida. */
  const cabProcQtd = function (linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('profissional') > -1 &&
      c.some(function (v) { return /^(qtde?|quantidade)\.? de procedimentos?/.test(v); }) &&
      c.some(function (v) { return v.indexOf('tipo de procedimento') === 0; });
  };
  function ehProcQtd(wb) {
    return wb.SheetNames.some(function (n) { return linhasDe(wb, n).slice(0, 30).some(cabProcQtd); });
  }
  function lerProcQtd(wb, arquivo) {
    let projeto = '', periodo = '', competencia = '';
    const grupos = {}, medicos = {}, pagto = {}, abas = [], especialidades = [];
    let totalArquivo = 0, qtdLida = 0, qtdImpressa = 0, valorImpresso = 0, qtdTotalImp = 0;
    const avisosUnit = [];
    wb.SheetNames.forEach(function (nome) {
      const l = linhasDe(wb, nome);
      if (!l.slice(0, 30).some(cabProcQtd)) return;
      abas.push(nome);
      let c = null, esp = '', ultimoTexto = '';
      for (let i = 0; i < l.length; i++) {
        const r = l[i] || [];
        const cel = r.map(semAc);
        const cheias = [];
        r.forEach(function (v, j) { if (txt(v) !== '') cheias.push(j); });
        if (!cheias.length) continue;
        if (cabProcQtd(r)) {
          const col = function (re) { return cel.findIndex(function (v) { return re.test(v); }); };
          c = { nome: col(/^profissional/), crm: col(/^registro|^crm/), cpf: col(/^documento|^cpf/),
            tipo: col(/^tipo$/), pix: col(/^chave pix/), qtd: col(/^(qtde?|quantidade)\.? de procedimentos?/),
            proc: col(/^tipo de procedimento/), unit: col(/^valor unit/), valor: col(/^valor$/),
            status: col(/^total$|^status|^situacao|^regime/) };
          esp = ultimoTexto;
          if (esp && especialidades.indexOf(esp) < 0) especialidades.push(esp);
          continue;
        }
        /* TOTAL DA PRODUTIVIDADE: o último número da linha é o valor, o
           anterior a ele a quantidade. */
        const rotTotal = cel.find(function (v) { return v.indexOf('total da produtividade') === 0 || v.indexOf('total geral') === 0; });
        if (rotTotal) {
          const nums = r.map(valorNum).filter(function (n) { return n; });
          if (nums.length) totalArquivo = Math.round((totalArquivo + nums[nums.length - 1]) * 100) / 100;
          if (nums.length > 1) qtdTotalImp += nums[nums.length - 2];
          continue;
        }
        if (!c) {
          /* Topo: projeto e período (o "FINANCEIRO" é rótulo). */
          cheias.forEach(function (j) {
            const t = txt(r[j]).replace(/\s+/g, ' ').trim();
            const p = lerPeriodo(t);
            if (p) { if (!periodo) { periodo = p.texto; competencia = p.competencia; } return; }
            if (/^FINANCEIRO$/i.test(t) || /^\d+([.,]\d+)?$/.test(t)) return;
            if (!projeto) { projeto = t; return; }
            ultimoTexto = t;
          });
          continue;
        }
        const medico = txt(r[c.nome]).replace(/\s+/g, ' ').trim();
        if (!medico) {
          /* linha só com números: total do bloco */
          if (c.qtd > -1 && valorNum(r[c.qtd])) { qtdImpressa += valorNum(r[c.qtd]); valorImpresso += c.valor > -1 ? valorNum(r[c.valor]) : 0; }
          else if (cheias.length === 1 && !valorNum(r[cheias[0]])) ultimoTexto = txt(r[cheias[0]]).trim();
          continue;
        }
        if (cheias.length === 1) { ultimoTexto = medico; continue; }   // título de um novo bloco
        if (/^(TOTAL|RESUMO)/i.test(semAcento(medico))) continue;
        const crm = c.crm > -1 ? txt(r[c.crm]).trim() : '';
        const qtd = c.qtd > -1 ? valorNum(r[c.qtd]) : 0;
        const unit = c.unit > -1 ? valorNum(r[c.unit]) : 0;
        let valor = c.valor > -1 ? valorNum(r[c.valor]) : 0;
        if (!valor && qtd && unit) valor = Math.round(qtd * unit * 100) / 100;
        const proc = (c.proc > -1 ? txt(r[c.proc]).replace(/\s+/g, ' ').trim() : '') || 'Procedimentos';
        if (qtd && unit && Math.abs(Math.round(qtd * unit * 100) / 100 - valor) > 0.01) {
          avisosUnit.push(medico + ': ' + qtd + ' × ' + U.brl(unit) + ' ≠ ' + U.brl(valor));
        }
        qtdLida += qtd;
        const setor = esp || projeto || 'Procedimentos';
        const k = medico + '||' + setor + '||' + proc;
        const g = grupos[k] = grupos[k] || { medico: medico, crm: crm, setor: setor, tipo: proc,
          linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: false, coordenacao_sugerida: false };
        g.linhas_origem += qtd;
        g.valor = Math.round((g.valor + valor) * 100) / 100;
        const md = medicos[chaveNome(medico)] = medicos[chaveNome(medico)] || { nome: medico, crm: crm, total: 0, plantoes: 0 };
        if (!md.crm && crm) md.crm = crm;
        md.total = Math.round((md.total + valor) * 100) / 100;
        const status = c.status > -1 ? txt(r[c.status]).trim() : '';
        const ja = pagto[chaveNome(medico)];
        if (ja) { ja.valor = Math.round((ja.valor + valor) * 100) / 100; ja.qtd_arquivo += qtd; continue; }
        pagto[chaveNome(medico)] = {
          observacao: status, regime: S.regimeDeTexto(status), razao_social: '', crm: crm,
          documento: c.cpf > -1 ? txt(r[c.cpf]).trim() : '',
          tipo_chave: c.tipo > -1 ? txt(r[c.tipo]).trim() : '',
          pix: c.pix > -1 ? txt(r[c.pix]).trim() : '',
          valor: valor, qtd_arquivo: qtd
        };
      }
    });
    aplicarClasse(grupos, medicos);
    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || a.tipo.localeCompare(b.tipo); });
    const soma = Math.round(linhas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(Object.keys(pagto).reduce(function (t, k) { return t + pagto[k].valor; }, 0) * 100) / 100;
    const conferencias = [];
    if (qtdImpressa) conferencias.push({ rotulo: 'Procedimentos (total do bloco)', valor: qtdImpressa, dinheiro: false, diverge: qtdImpressa !== qtdLida });
    if (valorImpresso) conferencias.push({ rotulo: 'Valor (total do bloco)', valor: Math.round(valorImpresso * 100) / 100, dinheiro: true,
      diverge: Math.abs(valorImpresso - soma) > 0.01 });
    if (qtdTotalImp) conferencias.push({ rotulo: 'Total de procedimentos impresso', valor: qtdTotalImp, dinheiro: false, diverge: qtdTotalImp !== qtdLida });
    const especialidade = especialidades.join(' / ');
    return {
      formato: 'procedimentos', arquivo: arquivo, projeto: projeto, especialidade: especialidade,
      ref_projeto: especialidade ? projeto + ' ' + especialidade : projeto,
      unidade: projeto, periodo: periodo || (competencia ? U.fComp(competencia) : ''), competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto, abasPlantoes: abas,
      periodo_ausente: !competencia,
      soma: soma, somaFin: somaFin, totalArquivo: totalArquivo,
      conferencias: conferencias, qtd_procedimentos: qtdLida, fora_do_mes: 0,
      notas: avisosUnit.length ? ['Quantidade × valor unitário não fecha: ' + avisosUnit.join('; ')] : []
    };
  }

  /* ══ REPASSE CALCULADO POR PROFISSIONAL (Cálculo Iron) — v194 ═══

     O arquivo já vem com a conta feita, em duas abas que importam:
       • CÁLCULOS — uma linha por profissional: atendimentos de dia de
         semana e de fim de semana (quantidade e valor), plantões
         noturnos (quantidade e valor), FUP, APS, Coordenação e o
         "Valor repasse";
       • FINANCEIRO — CPF, tipo e chave PIX e o valor a transferir.

     SÓ ESSAS DUAS ABAS SÃO LIDAS. As outras (PA, FUP, APS…) são o
     relatório atendimento a atendimento, com o código de cada
     paciente — não entram no sistema, nem para conferir.

     A composição de cada profissional vira os itens do título (como os
     plantões e os procedimentos), e o que as colunas não explicam vira
     uma linha de AJUSTE à vista, em vez de sumir na soma. */
  const cabRepasse = function (linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('profissional') > -1 && c.indexOf('valor repasse') > -1 && c.indexOf('chave pix') < 0;
  };
  const cabFinRepasse = function (linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('profissional') > -1 && c.indexOf('chave pix') > -1 && c.indexOf('valor repasse') > -1;
  };
  function ehRepasse(wb) {
    const tem = function (f) {
      return wb.SheetNames.some(function (n) { return linhasDe(wb, n).slice(0, 10).some(f); });
    };
    /* v304: a aba Financeiro é opcional — o Cálculo Iron de nov/26
       veio só com Cálculos (e as abas de origem PA, FUP, APS). */
    return tem(cabRepasse);
  }
  const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  /* "Cálculo Iron - Out 26.xlsx" → 2026-10. O arquivo não escreve o
     período em lugar nenhum (as células de primeiro e último registro
     vêm com erro de fórmula); o nome é o que ele diz. A tela ainda
     mostra a competência para conferir. */
  function competenciaDoNome(arquivo) {
    const t = semAcento(String(arquivo || '')).toLowerCase();
    const m = t.match(/\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*[\s_.\-\/]*(\d{4}|\d{2})\b/);
    if (!m) return '';
    const ano = m[2].length === 2 ? '20' + m[2] : m[2];
    return ano + '-' + doisDig(MESES_ABREV.indexOf(m[1]) + 1);
  }
  /* v304: O CÁLCULO IRON PAGA TRÊS PROJETOS.
     A coluna FUP é do projeto IRON TRAINERS - FUP (013), a APS do
     IRON TRAINERS - AGP (015), e todo o resto — atendimentos, plantões
     noturnos e coordenação — do IRON TRAINERS - Enfermagem (012).
     O projeto é achado pelo CÓDIGO, e pelo nome se o código mudar. */
  const PARTES_IRON = [
    { parte: 'ENF', rotulo: 'Enfermagem', codigo: '012', nome: /enferm/ },
    { parte: 'FUP', rotulo: 'FUP', codigo: '013', nome: /\bfup\b/ },
    { parte: 'APS', rotulo: 'APS', codigo: '015', nome: /\b(agp|aps)\b/ }
  ];
  const parteDaColuna = function (nomeCol) {
    const n = semAc(nomeCol);
    if (/\bfup\b/.test(n)) return 'FUP';
    if (/\baps\b/.test(n)) return 'APS';
    return 'ENF';
  };
  function centroIron(p) {
    const iron = D.centros.filter(function (c) { return c.tipo === 'projeto' && /\biron\b/.test(semAc(c.nome || c.curto || '')); });
    const porCod = iron.filter(function (c) { return String(c.codigo || '').replace(/^0+/, '') === p.codigo.replace(/^0+/, ''); });
    if (porCod.length === 1) return porCod[0].id;
    const porNome = iron.filter(function (c) { return p.nome.test(semAc((c.curto || '') + ' ' + (c.nome || ''))); });
    return porNome.length === 1 ? porNome[0].id : '';
  }
  function lerRepasse(wb, arquivo) {
    const abaCalc = wb.SheetNames.find(function (n) { return linhasDe(wb, n).slice(0, 10).some(cabRepasse); });
    const abaFin = wb.SheetNames.find(function (n) { return linhasDe(wb, n).slice(0, 10).some(cabFinRepasse); }) || null;
    const projeto = String(arquivo || '').replace(/\.[a-z0-9]+$/i, '')
      .replace(/[\s_\-]*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*[\s_.\-\/]*(\d{4}|\d{2})\s*$/i, '')
      .replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || 'Repasse';
    const competencia = competenciaDoNome(arquivo);
    const limpo = function (v) { return txt(v).replace(/\s+/g, ' ').trim(); };

    /* ── CÁLCULOS ── */
    const l = linhasDe(wb, abaCalc);
    const iCab = l.findIndex(cabRepasse);
    const cab = l[iCab].map(function (v) { return limpo(v); });
    const cabN = l[iCab].map(semAc);
    const super_ = iCab > 0 ? (l[iCab - 1] || []).map(function (v) { return limpo(v); }) : [];
    const cNome = cabN.indexOf('profissional'), cTotal = cabN.indexOf('valor repasse');
    /* Cada componente: uma coluna com título. Se a coluna da direita
       não tem título, a do título é a QUANTIDADE e a da direita o
       VALOR (atendimentos e plantões); senão, é só o valor (FUP, APS,
       Coordenação). O título da linha de cima (Atendimentos,
       Plantões) entra no nome só dos pares. */
    const comps = [];
    for (let j = cNome + 1; j < cTotal; j++) {
      if (!cab[j]) continue;
      const par = j + 1 < cTotal && !cab[j + 1];
      let grupoAcima = '';
      if (par) for (let k = j; k > cNome; k--) { if (super_[k]) { grupoAcima = super_[k]; break; } }
      comps.push({ nome: (grupoAcima ? grupoAcima + ' · ' : '') + cab[j], qtd: par ? j : -1, val: par ? j + 1 : j,
        coordenacao: /^coordenacao/.test(cabN[j]), parte: parteDaColuna(cab[j]) });
    }
    const grupos = {}, medicos = {}, pagto = {}, notas = [];
    let totalArquivo = 0, qtdLida = 0;
    for (let i = iCab + 1; i < l.length; i++) {
      const r = l[i] || [];
      const nome = limpo(r[cNome]);
      if (!nome) continue;
      if (/^total/i.test(semAcento(nome))) { totalArquivo = valorNum(r[cTotal]) || totalArquivo; break; }
      const repasse = valorNum(r[cTotal]);
      const md = medicos[chaveNome(nome)] = medicos[chaveNome(nome)] || { nome: nome, crm: '', total: 0, plantoes: 0 };
      md.total = Math.round((md.total + repasse) * 100) / 100;
      let explicado = 0;
      comps.forEach(function (c) {
        const v = valorNum(r[c.val]);
        const q = c.qtd > -1 ? valorNum(r[c.qtd]) : 0;
        if (!v && !q) return;
        const k = nome + '||' + c.nome;
        const g = grupos[k] = grupos[k] || { medico: nome, crm: '', setor: projeto, tipo: c.nome,
          linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: c.coordenacao, coordenacao_sugerida: false,
          parte: c.parte, quantidade: 0 };
        if (c.qtd > -1) g.quantidade += q;
        g.linhas_origem += c.qtd > -1 ? q : (v ? 1 : 0);
        g.valor = Math.round((g.valor + v) * 100) / 100;
        explicado += v;
        if (c.qtd > -1) qtdLida += q;
      });
      const dif = Math.round((repasse - explicado) * 100) / 100;
      if (Math.abs(dif) > 0.004) {
        const k = nome + '||Ajuste';
        const g = grupos[k] = grupos[k] || { medico: nome, crm: '', setor: projeto, tipo: 'Ajuste',
          linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: false, coordenacao_sugerida: false, parte: 'ENF' };
        g.valor = Math.round((g.valor + dif) * 100) / 100;
        notas.push(nome + ': as colunas somam ' + U.brl(explicado) + ' e o repasse é ' + U.brl(repasse) +
          ' — a diferença entrou como Ajuste.');
      }
    }
    aplicarClasse(grupos, medicos);

    /* ── FINANCEIRO ── (opcional desde a v304) */
    const f = abaFin ? linhasDe(wb, abaFin) : [];
    const iF = abaFin ? f.findIndex(cabFinRepasse) : -1;
    const cf = iF > -1 ? f[iF].map(semAc) : [];
    const col = function (n) { return cf.indexOf(n); };
    const m = { nome: col('profissional'), cpf: col('cpf'), tipo: col('tipo pix'), pix: col('chave pix'), valor: col('valor repasse') };
    for (let i = iF + 1; iF > -1 && i < f.length; i++) {
      const r = f[i] || [];
      const nome = limpo(r[m.nome]);
      if (!nome || /^total/i.test(semAcento(nome))) continue;
      const tipo = m.tipo > -1 ? limpo(r[m.tipo]) : '';
      let pix = m.pix > -1 ? limpo(r[m.pix]) : '';
      /* Chave que é CPF e veio como NÚMERO perdeu o zero da frente no
         Excel (05725993310 virou 5725993310): completa para 11. */
      if (/^cpf$/i.test(semAcento(tipo)) && /^\d{9,10}$/.test(pix)) pix = pix.padStart(11, '0');
      if (/^e-?mail$/i.test(semAcento(tipo)) && pix && !/@[^@\s]+\.[^@\s]+$/.test(pix)) {
        notas.push(nome + ': a chave PIX de e-mail "' + pix + '" está sem o ponto depois do @ — confira no cadastro antes de pagar.');
      }
      const doc = m.cpf > -1 ? limpo(r[m.cpf]) : '';
      if (!doc) notas.push(nome + ': sem CPF no arquivo — o cadastro é criado assim e o CPF entra depois.');
      const valor = valorNum(r[m.valor]);
      const ja = pagto[chaveNome(nome)];
      if (ja) { ja.valor = Math.round((ja.valor + valor) * 100) / 100; continue; }
      pagto[chaveNome(nome)] = { observacao: '', regime: S.regimeDeTexto(''), razao_social: '', crm: '',
        documento: doc, tipo_chave: tipo, pix: pix, valor: valor };
    }

    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || a.tipo.localeCompare(b.tipo); });
    const soma = Math.round(linhas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const somaFin = abaFin ? Math.round(Object.keys(pagto).reduce(function (t, k) { return t + pagto[k].valor; }, 0) * 100) / 100 : soma;
    const L0 = {
      formato: 'repasse', titulo_unico: true, arquivo: arquivo, projeto: projeto, especialidade: '', ref_projeto: projeto,
      unidade: projeto, periodo: competencia ? U.fComp(competencia) : '', competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto, abasPlantoes: [abaCalc],
      periodo_ausente: !competencia, sem_financeiro: !abaFin,
      soma: soma, somaFin: somaFin, totalArquivo: totalArquivo,
      conferencias: [], qtd_procedimentos: qtdLida, fora_do_mes: 0, notas: notas
    };
    /* Arquivo com colunas FUP ou APS: um lançamento por projeto, cada
       um com os seus valores. O mesmo profissional pode aparecer nos
       três — cada parte tem a sua referência, então não é duplicidade. */
    const partesNoArquivo = PARTES_IRON.filter(function (p) {
      return linhas.some(function (x) { return x.parte === p.parte && x.valor > 0; });
    });
    if (!partesNoArquivo.some(function (p) { return p.parte !== 'ENF'; })) return L0;
    const partes = partesNoArquivo.map(function (p, i) {
      const ls = linhas.filter(function (x) { return x.parte === p.parte; });
      const meds = {}, pg = {};
      ls.forEach(function (x) {
        const k = chaveNome(x.medico);
        const md = meds[k] = meds[k] || Object.assign({}, medicos[k] || { nome: x.medico, crm: '' }, { total: 0 });
        md.total = Math.round((md.total + x.valor) * 100) / 100;
      });
      Object.keys(meds).forEach(function (k) {
        if (pagto[k]) pg[k] = Object.assign({}, pagto[k], { valor: meds[k].total });
      });
      const somaP = Math.round(ls.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
      return Object.assign({}, L0, {
        linhas: ls, medicos: meds, pagto: pg, soma: somaP, somaFin: somaP, totalArquivo: somaP,
        projeto: projeto + ' · ' + p.rotulo, ref_projeto: projeto + ' ' + p.rotulo,
        centro_destino: centroIron(p), parte: p.rotulo, parte_num: i + 1, partes_total: partesNoArquivo.length,
        total_geral: totalArquivo || soma,
        notas: i === 0 ? notas : []
      });
    });
    return partes[0] && Object.assign(partes[0], { proximas_partes: partes.slice(1) });
  }

  /* ── FORMATO "EQUIPE" (v230): lista de plantões por profissional ──

     Equipe multidisciplinar do PATE (enfermagem, instrumentação,
     administrativo): não tem escala com Setor/Entrada/Saída. A aba de
     produtividade traz UMA LINHA POR PROFISSIONAL — cargo, CPF, a
     quantidade de plantões (coluna H), valor unitário, adicionais,
     saldo do mês anterior e o total a pagar. A aba FINANCEIRO traz
     Nome, Pix e o valor a pagar (coluna C), que é o que vai para o
     pagamento. As duas se conferem, como nos outros formatos.

     Reconhecido pelo cabeçalho, não pela posição: "Profissional" e
     uma coluna "Plantões …" numa aba; "Nome", "Pix" e um valor a
     pagar na outra. Se o cabeçalho mudar de nome, valem as colunas H
     (plantões) e C (valor) que a planilha usa hoje. */
  const cabEquipe = function (linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('profissional') > -1 && c.some(function (x) { return /^plantoes\b/.test(x); }) &&
      c.indexOf('setor') < 0 && c.indexOf('entrada') < 0;
  };
  const cabFinEquipe = function (linha) {
    const c = (linha || []).map(semAc);
    return c.indexOf('nome') > -1 && c.some(function (x) { return /^(chave )?pix$/.test(x); }) &&
      c.some(function (x) { return /a pagar|^valor$|^valor total/.test(x); });
  };
  function ehEquipe(wb) {
    const tem = function (f) {
      return wb.SheetNames.some(function (n) { return linhasDe(wb, n).slice(0, 12).some(f); });
    };
    return tem(cabEquipe) && tem(cabFinEquipe);
  }
  /* "CPF/Telefone | Banco: Nubank" → o tipo da chave. Número de 11
     dígitos declarado "CPF/Telefone" é desempatado pelo CPF da pessoa:
     igual ao CPF, é CPF; diferente, é o celular. */
  function tipoPixEquipe(declarado, pix, cpf) {
    const d = semAc(String(declarado || '').split('|')[0]);
    const so = String(pix || '').replace(/\D/g, '');
    if (/mail/.test(d)) return 'email';
    if (/aleat/.test(d)) return 'aleatoria';
    if (/cnpj/.test(d)) return 'cnpj';
    const fala = { cpf: /cpf/.test(d), tel: /telefone|celu/.test(d) };
    if (fala.cpf && fala.tel) return so && so === String(cpf || '').replace(/\D/g, '') ? 'cpf' : 'telefone';
    if (fala.tel) return 'telefone';
    if (fala.cpf) return 'cpf';
    return '';
  }
  function lerEquipe(wb, arquivo) {
    const abaProd = wb.SheetNames.find(function (n) { return linhasDe(wb, n).slice(0, 12).some(cabEquipe); });
    const abaFin = wb.SheetNames.find(function (n) { return linhasDe(wb, n).slice(0, 12).some(cabFinEquipe); });
    const limpo = function (v) { return txt(v).replace(/\s+/g, ' ').trim(); };
    const notas = [];

    /* ── PRODUTIVIDADE ── */
    const l = linhasDe(wb, abaProd);
    const iCab = l.findIndex(cabEquipe);
    const cab = l[iCab].map(semAc);
    const acha = function (re, padrao) {
      const i = cab.findIndex(function (x) { return re.test(x); });
      return i > -1 ? i : (padrao === undefined ? -1 : padrao);
    };
    const c = {
      nome: cab.indexOf('profissional'), cargo: acha(/^cargo$|^funcao$/), cpf: acha(/^cpf$/),
      qtd: acha(/^plantoes\b/, 7), unit: acha(/^valor unitario/), adic: acha(/^adicionais|^diferenca/),
      prod: acha(/^producao/), saldo: acha(/^saldo .*anterior|^saldo (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/),
      total: acha(/^total a pagar/), pix: acha(/chave pix/), tipo: acha(/^tipo/)
    };
    /* Título "PATE | EQUIPE MULTIDISCIPLINAR | OUTUBRO 2026": projeto,
       equipe e mês. Sem título, o nome do arquivo diz o mês. */
    let titulo = '';
    for (let i = 0; i < iCab && !titulo; i++) titulo = limpo((l[i] || []).find(function (v) { return limpo(v); }) || '');
    const partes = titulo.split('|').map(function (x) { return x.trim(); }).filter(Boolean);
    const competencia = competenciaDoNome(titulo) || competenciaDoNome(arquivo);
    const projeto = partes.length > 1 ? partes[0] : String(arquivo || '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').trim();
    const equipe = partes.length > 2 ? partes[1] : '';

    const grupos = {}, medicos = {}, daProd = {};
    let totalArquivo = 0, qtdLida = 0;
    const semProducao = [];
    const add = function (nome, tipo, q, v) {
      const k = nome + '||' + tipo;
      const g = grupos[k] = grupos[k] || { medico: nome, crm: '', setor: equipe || projeto, tipo: tipo,
        linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: false, coordenacao_sugerida: false };
      g.linhas_origem += q; g.plantoes += q;
      g.valor = Math.round((g.valor + v) * 100) / 100;
    };
    for (let i = iCab + 1; i < l.length; i++) {
      const r = l[i] || [];
      const nome = limpo(r[c.nome]);
      if (!nome) continue;
      if (/^total/i.test(semAcento(nome))) { totalArquivo = valorNum(r[c.total]) || totalArquivo; break; }
      const q = valorNum(r[c.qtd]);
      const unit = c.unit > -1 ? valorNum(r[c.unit]) : 0;
      const adic = c.adic > -1 ? valorNum(r[c.adic]) : 0;
      const prod = c.prod > -1 ? valorNum(r[c.prod]) : Math.round((q * unit + adic) * 100) / 100;
      const saldo = c.saldo > -1 ? valorNum(r[c.saldo]) : 0;
      const total = c.total > -1 && txt(r[c.total]) !== '' ? valorNum(r[c.total]) : Math.round((prod + saldo) * 100) / 100;
      daProd[chaveNome(nome)] = { cpf: c.cpf > -1 ? limpo(r[c.cpf]) : '', pix: c.pix > -1 ? limpo(r[c.pix]) : '',
        tipo: c.tipo > -1 ? limpo(r[c.tipo]) : '', total: total };
      if (!(total > 0.004)) { semProducao.push(nome); continue; }
      const cargo = c.cargo > -1 ? limpo(r[c.cargo]) : '';
      const md = medicos[chaveNome(nome)] = medicos[chaveNome(nome)] || { nome: nome, crm: '', total: 0, plantoes: 0 };
      md.total = Math.round((md.total + total) * 100) / 100;
      md.plantoes += q;
      qtdLida += q;
      const base = Math.round((prod - adic) * 100) / 100;
      if (q || base) add(nome, 'Plantões' + (cargo ? ' · ' + cargo : ''), q, base);
      if (Math.abs(adic) > 0.004) add(nome, 'Adicionais / diferença', 0, adic);
      if (Math.abs(saldo) > 0.004) add(nome, 'Saldo do mês anterior', 0, saldo);
      const dif = Math.round((total - prod - saldo) * 100) / 100;
      if (Math.abs(dif) > 0.004) {
        add(nome, 'Ajuste', 0, dif);
        notas.push(nome + ': plantões, adicionais e saldo somam ' + U.brl(prod + saldo) + ' e o total a pagar é ' +
          U.brl(total) + ' — a diferença entrou como Ajuste.');
      }
      if (q && unit && Math.abs(q * unit + adic - prod) > 0.01) {
        notas.push(nome + ': ' + q + ' plantão(ões) × ' + U.brl(unit) + ' + adicionais não dá a produção de ' + U.brl(prod) + ' — confira.');
      }
    }
    if (semProducao.length) {
      notas.push(semProducao.length + ' profissional(is) sem valor a pagar no mês ficaram de fora: ' + semProducao.join(', ') + '.');
    }
    aplicarClasse(grupos, medicos);

    /* ── FINANCEIRO ── */
    const pagto = {};
    const f = linhasDe(wb, abaFin);
    const iF = f.findIndex(cabFinEquipe);
    const cf = f[iF].map(semAc);
    const mF = {
      nome: cf.indexOf('nome'),
      pix: cf.findIndex(function (x) { return /^(chave )?pix$/.test(x); }),
      valor: (function () { const i = cf.findIndex(function (x) { return /a pagar|^valor$|^valor total/.test(x); }); return i > -1 ? i : 2; })()
    };
    for (let i = iF + 1; i < f.length; i++) {
      const r = f[i] || [];
      const nome = limpo(r[mF.nome]);
      if (!nome || /^total/i.test(semAcento(nome))) continue;
      const dp = daProd[chaveNome(nome)] || {};
      const cpf = dp.cpf && /\d/.test(dp.cpf) ? dp.cpf : '';
      /* A chave como foi digitada na planilha vem com sobras: o banco
         colado depois ("…@yahoo.com.br - Itaú"), espaço no meio do
         celular, CPF que perdeu o zero da frente no Excel. Limpa o que
         é claro e avisa o que não dá para adivinhar. */
      let pix = (limpo(r[mF.pix]) || dp.pix || '').replace(/\s+-\s+.*$/, '').trim();
      const tipoDecl = semAc(String(dp.tipo || '').split('|')[0]);
      if (/telefone|celu/.test(tipoDecl) && /^[\d\s()+-]+$/.test(pix)) pix = pix.replace(/[\s()-]/g, '');
      if (/cpf/.test(tipoDecl) && !/telefone|celu/.test(tipoDecl) && /^\d{9,10}$/.test(pix)) pix = pix.padStart(11, '0');
      if (/aleat/.test(tipoDecl) && pix && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pix)) {
        notas.push(nome + ': a chave aleatória "' + pix + '" está fora do formato (8-4-4-4-12 letras a-f e números) — confira antes de pagar.');
      }
      if (/@(gamil|gmial|gmai|hotmal|hotmial|outlok)\./i.test(pix)) {
        notas.push(nome + ': a chave de e-mail "' + pix + '" parece ter erro de digitação no domínio — confira antes de pagar.');
      }
      const valor = valorNum(r[mF.valor]);
      if (!daProd[chaveNome(nome)]) notas.push(nome + ': está no Financeiro e não na aba de produtividade.');
      if (!cpf) notas.push(nome + ': sem CPF no arquivo — o cadastro é criado assim e o CPF entra depois.');
      const ja = pagto[chaveNome(nome)];
      if (ja) { ja.valor = Math.round((ja.valor + valor) * 100) / 100; continue; }
      pagto[chaveNome(nome)] = { observacao: dp.tipo || '', regime: S.regimeDeTexto(''), razao_social: '', crm: '',
        documento: cpf, tipo_chave: tipoPixEquipe(dp.tipo, pix, cpf), pix: pix, valor: valor };
    }

    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) { return a.medico.localeCompare(b.medico) || a.tipo.localeCompare(b.tipo); });
    const soma = Math.round(linhas.reduce(function (t, x) { return t + x.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(Object.keys(pagto).reduce(function (t, k) { return t + pagto[k].valor; }, 0) * 100) / 100;
    return {
      formato: 'equipe', titulo_unico: true, arquivo: arquivo, projeto: projeto, especialidade: equipe,
      ref_projeto: projeto, unidade: projeto, periodo: competencia ? U.fComp(competencia) : '', competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto, abasPlantoes: [abaProd],
      periodo_ausente: !competencia,
      soma: soma, somaFin: somaFin, totalArquivo: totalArquivo,
      conferencias: [], qtd_procedimentos: qtdLida, fora_do_mes: 0, notas: notas
    };
  }

  /* ══ RELATÓRIO ANALÍTICO DO EPACS (PDF) — v335 ═════════════════

     "Relatório analítico de exames por médico" do sistema EPACS. O
     valor vem zerado (R$ 0,00): o arquivo serve para CONTAR os laudos
     de cada médico por prioridade. O valor de cada laudo é o do
     cadastro do projeto (Valor por laudo pago ao médico) e é aplicado
     na prévia, conforme o projeto escolhido.

     SÓ O QUADRO-RESUMO É LIDO — a linha por médico e modalidade com
     LDO NOR | LDO URG | LDO EMER — e as linhas "Total de Exames <médico>",
     que trazem o nome inteiro (no quadro ele vem cortado). As páginas
     exame a exame têm o NOME DO PACIENTE e não entram em nada. */
  const PRIOR_LAUDO = [
    { k: 'normal', rotulo: 'Laudos normais', curto: 'normal', col: 0 },
    { k: 'emergencia', rotulo: 'Laudos de emergência', curto: 'emergência', col: 2 },
    { k: 'urgencia', rotulo: 'Laudos urgentes', curto: 'urgente', col: 1 }
  ];
  function ehEpacs(texto) {
    const t = semAcento(texto || '').toUpperCase();
    return t.indexOf('EPACS') > -1 && t.indexOf('RELATORIO ANALITICO DE EXAMES POR MEDICO') > -1;
  }
  function lerEpacsPdf(lido, arquivo) {
    const linhas = (lido.linhas || []).map(function (l) { return l.txt.replace(/\s+/g, ' ').trim(); });
    const todo = linhas.join('\n');
    if (!ehEpacs(todo)) {
      throw new Error('este PDF não é o "Relatório analítico de exames por médico" do EPACS. ' +
        'Em PDF, só esse relatório é lido; os outros fechamentos são em Excel.');
    }
    /* Período e unidade, do cabeçalho */
    let competencia = '', periodo = '';
    const mp = todo.match(/Per[ií]odo:\s*(\d{2})\/(\d{2})\/(\d{4})[^\n|]*?at[ée]\s*(\d{2})\/(\d{2})\/(\d{4})/i);
    if (mp) { competencia = mp[3] + '-' + mp[2]; periodo = mp[1] + '/' + mp[2] + '/' + mp[3] + ' a ' + mp[4] + '/' + mp[5] + '/' + mp[6]; }
    const mu = todo.match(/Unidade:\s*([^\n\[|]+)/i);
    const projeto = mu ? mu[1].replace(/\s+/g, ' ').trim() : 'Laudos';
    /* Nomes inteiros: "Total de Exames MANUELA SABOIA MOURA DE ALENCAR: 75" */
    const nomes = [];
    linhas.forEach(function (l) {
      const m = l.match(/^Total de Exames\s+(.+?):\s*\d+/i);
      if (!m) return;
      const n = m[1].trim();
      if (/^[A-Z]{1,4}$/.test(n)) return;                       // modalidade (MG, TC…)
      if (semAc(n).indexOf(semAc(projeto)) === 0) return;        // a unidade
      if (nomes.indexOf(n) < 0) nomes.push(n);
    });
    const nomeInteiro = function (cortado) {
      const alvo = semAc(cortado);
      let melhor = '', tam = 0;
      nomes.forEach(function (n) {
        const p = semAc(n).split(' ');
        for (let k = p.length; k >= 2; k--) {
          const pref = p.slice(0, k).join(' ');
          if ((alvo === pref || alvo.slice(-pref.length - 1) === ' ' + pref || alvo.indexOf(' ' + pref + ' ') > -1 || alvo.indexOf(pref) === 0) && pref.length > tam) {
            melhor = n; tam = pref.length; break;
          }
        }
      });
      return melhor;
    };
    /* Quadro-resumo: depois do cabeçalho com "LDO NOR", até "Total Geral". */
    const iCab = linhas.findIndex(function (l) { return /LDO\s+NOR/i.test(l) && /LDO\s+URG/i.test(l); });
    if (iCab < 0) throw new Error('não achei no PDF o quadro-resumo por médico (colunas LDO NOR, LDO URG, LDO EMER).');
    const grupos = {}, medicos = {}, pagto = {};
    let qtdLida = 0, qtdImpressa = 0;
    const modalidades = [];
    const brutos = [];
    for (let i = iCab + 1; i < linhas.length; i++) {
      const l = linhas[i];
      /* "1 POLICLINICA LUSMAR MANUELA SABOIA MOURA DE MG 75 0 0 75 0 0 160 0 0" */
      const m = l.match(/^(?:\d+\s+)?(.*?)\s+([A-Z]{1,4})\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/);
      if (/^Total Geral/i.test(l)) {
        const t = l.match(/(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/);
        if (t) qtdImpressa = (+t[4]) + (+t[5]) + (+t[6]);
        break;
      }
      if (!m) continue;
      brutos.push({ meio: m[1], mod: m[2], ldo: [+m[6], +m[7], +m[8]] });
      if (modalidades.indexOf(m[2]) < 0) modalidades.push(m[2]);
    }
    if (!brutos.length) throw new Error('o quadro-resumo do PDF não tem nenhum médico.');
    const variasMod = modalidades.length > 1;
    brutos.forEach(function (b) {
      let medico = nomeInteiro(b.meio);
      if (!medico) {
        /* Sem a linha de total com o nome inteiro: tira a instituição
           (a parte do nome da unidade que o quadro imprime) e fica com
           o que sobra, cortado como veio. */
        const pu = semAc(projeto).split(' ');
        const pm = b.meio.split(' ');
        let k = 0;
        while (k < pm.length && pu.indexOf(semAc(pm[k])) > -1) k++;
        medico = pm.slice(k).join(' ').trim() || b.meio;
      }
      const md = medicos[chaveNome(medico)] = medicos[chaveNome(medico)] || { nome: medico, crm: '', total: 0, plantoes: 0 };
      PRIOR_LAUDO.forEach(function (p) {
        const q = b.ldo[p.col];
        const tipo = p.rotulo + (variasMod ? ' · ' + b.mod : '');
        const k = medico + '||' + tipo;
        const g = grupos[k] = grupos[k] || { medico: medico, crm: '', setor: projeto, tipo: tipo, prioridade: p.k,
          linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0, coordenacao: false, coordenacao_sugerida: false };
        g.linhas_origem += q;
        qtdLida += q;
      });
      if (!pagto[chaveNome(medico)]) {
        pagto[chaveNome(medico)] = { observacao: '', regime: S.regimeDeTexto(''), razao_social: '', crm: '',
          documento: '', tipo_chave: '', pix: '', valor: 0 };
      }
    });
    aplicarClasse(grupos, medicos);
    const ordem = { normal: 0, emergencia: 1, urgencia: 2 };
    const lista = Object.keys(grupos).map(function (k) { return grupos[k]; }).sort(function (a, b) {
      return a.medico.localeCompare(b.medico) || a.tipo.replace(/^.*·\s*/, '').localeCompare(b.tipo.replace(/^.*·\s*/, '')) * (variasMod ? 1 : 0) ||
        ordem[a.prioridade] - ordem[b.prioridade];
    });
    const conferencias = [];
    if (qtdImpressa) conferencias.push({ rotulo: 'Total de laudos impresso', valor: qtdImpressa, dinheiro: false,
      diverge: qtdImpressa !== qtdLida });
    return {
      formato: 'laudos', origem_pdf: 'epacs', tarifa_do_projeto: true, sem_financeiro: true,
      arquivo: arquivo, projeto: projeto, especialidade: '', ref_projeto: projeto,
      unidade: projeto, periodo: periodo, competencia: competencia,
      linhas: lista, medicos: medicos, pagto: pagto, abasPlantoes: ['PDF EPACS'],
      periodo_ausente: !competencia,
      soma: 0, somaFin: 0, totalArquivo: 0,
      conferencias: conferencias, qtd_procedimentos: qtdLida, fora_do_mes: 0,
      notas: ['Relatório do EPACS: o arquivo não traz valor — vale o valor por laudo informado acima (vem do cadastro do projeto).']
    };
  }
  /* Valor = quantidade × valor por laudo do projeto escolhido. Roda a
     cada desenho da prévia: trocar o projeto troca o valor. */
  function aplicarTarifas(L, centroId) {
    const c = (centroId && D.centro(centroId)) || {};
    /* O que foi digitado na prévia vale por cima do cadastro. */
    const t = Object.assign({}, c.tarifas_laudo || {}, L.tarifas_lote || {});
    L.tarifas_usadas = t;
    let falta = false;
    L.linhas.forEach(function (g) {
      const v = t[g.prioridade] || 0;
      if (g.linhas_origem > 0 && !(v > 0)) falta = true;
      g.valor = Math.round(g.linhas_origem * v * 100) / 100;
    });
    Object.keys(L.medicos).forEach(function (k) { L.medicos[k].total = 0; });
    Object.keys(L.pagto).forEach(function (k) { L.pagto[k].valor = 0; });
    L.linhas.forEach(function (g) {
      const k = chaveNome(g.medico);
      if (L.medicos[k]) L.medicos[k].total = Math.round((L.medicos[k].total + g.valor) * 100) / 100;
      if (L.pagto[k]) L.pagto[k].valor = Math.round((L.pagto[k].valor + g.valor) * 100) / 100;
    });
    L.soma = Math.round(L.linhas.reduce(function (s, g) { return s + g.valor; }, 0) * 100) / 100;
    L.somaFin = L.soma;
    L.tarifa_falta = falta;
    L.tarifa_centro = c.id || '';
  }

  function ler(wb, arquivo) {
    if (ehMultiComp(wb)) return lerMultiComp(wb, arquivo);
    if (ehLaudosHon(wb)) return lerLaudosHon(wb, arquivo);
    if (ehEquipe(wb)) return lerEquipe(wb, arquivo);
    if (ehRepasse(wb)) return lerRepasse(wb, arquivo);
    if (ehLaudos(wb)) return lerLaudos(wb, arquivo);
    if (ehProcedimentos(wb)) return lerProcedimentos(wb, arquivo);
    if (ehProcQtd(wb)) return lerProcQtd(wb, arquivo);
    const abas = acharAbas(wb);
    const prod = abas.plantoes;
    if (!prod) {
      throw new Error('não achei a aba com os plantões (preciso de colunas Setor, Entrada e Saída)');
    }

    /* A coluna onde tudo começa muda de arquivo para arquivo: em uns o
       Setor está na coluna B, em outros na A. Descobre pelo cabeçalho. */
    /* ── NÃO EXISTE "A COLUNA" QUANDO SÃO VÁRIAS ABAS ──────

       Havia um `col0` só, achado na primeira linha com "Setor" e
       usado no arquivo inteiro. Funciona com uma aba; com várias,
       não: cada aba pode começar numa coluna diferente, e começa.
       Na planilha do SAMU, o leitor entrega REGULAÇÃO a partir da
       coluna B (que vira o índice 0) e COORDENAÇÃO a partir da
       coluna A. Com um índice só, a aba de coordenação era lida uma
       coluna à esquerda: o título "COORDENAÇÃO SAMU" entrava como
       se fosse um médico, e o David — o coordenador de verdade,
       R$ 2.000,00 — não entrava de jeito nenhum.

       Então nada mais é lido por índice fixo. As colunas de
       lançamento saem do cabeçalho do bloco, e a linha do nome do
       médico é reconhecida pela FORMA dela: uma célula só, seguida
       de uma linha com duas ou mais. */
    const cheiasDe = function (linha) {
      const c = [];
      (linha || []).forEach(function (v, j) { if (txt(v) !== '') c.push(j); });
      return c;
    };
    /* A próxima linha com conteúdo tem duas ou mais células? É isso
       que separa o NOME DO MÉDICO (seguido do cabeçalho do bloco ou
       direto dos lançamentos) do TÍTULO DA ABA, que é seguido de
       outro título sozinho. */
    const abreBloco = function (i) {
      for (let k = i + 1; k < prod.length && k <= i + 6; k++) {
        const c = cheiasDe(prod[k]);
        if (!c.length) continue;
        return c.length >= 2;
      }
      return false;
    };

    /* ── O PERÍODO, ANTES DE QUALQUER COISA, E EM VARREDURA PRÓPRIA ──

       Ele era porteira: o laço só começava a ler depois de encontrar
       uma linha no formato de intervalo de datas. Arquivo que
       escreve o período de outro jeito atravessava inteiro sem uma
       linha lida, e a tela dizia "0 lançamento(s)" sem dizer por
       quê. Agora a busca é uma varredura à parte, aceita as formas
       conhecidas, e NÃO ACHAR É MOTIVO DE RECUSA — não de silêncio. */
    let projeto = '', unidade = '', periodo = '', competenciaLida = '', totalArquivo = 0;
    const totaisImpressos = [];
    /* O CABEÇALHO NUNCA TRAVA A IMPORTAÇÃO (v212). Período e nome do
       projeto são conveniência: a competência e o centro de custo quem
       escolhe é a pessoa, na tela. Se a leitura do cabeçalho quebrar
       por qualquer motivo — formato novo do Pega Plantão, célula
       estranha —, o arquivo segue sem eles e a tela pede os dois. */
    try {
    for (let i = 0; i < prod.length && !periodo; i++) {
      const linha = prod[i] || [];
      for (let j = 0; j < linha.length; j++) {
        const achou = lerPeriodo(linha[j]);
        if (!achou) continue;
        periodo = achou.texto;
        competenciaLida = achou.competencia;
        /* O projeto é a linha de texto logo acima do período. No modelo
           novo do Pega Plantão (nov/2026) o período vem NA MESMA LINHA
           do projeto, à direita dele: então primeiro se olha à esquerda
           na própria linha; só sem nada ali é que se sobe. "gerado em…"
           é carimbo do relatório, não projeto. */
        const ehCarimbo = function (t) {
          return /^gerado em/i.test(t) || t.toUpperCase().indexOf('PRODUTIVIDADE') > -1 || !!lerPeriodo(t) ||
            /^mostrando per[ií]odo/i.test(t) ||
            /^(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s*(de\s*)?\d{4}$/i.test(t);
        };
        for (let jj = 0; jj < j && !projeto; jj++) {
          const t = txt(linha[jj]);
          if (t && !ehCarimbo(t)) projeto = t;
        }
        for (let k = i - 1; k >= 0 && !projeto; k--) {
          /* v212: sobrava aqui um `col0` da versão de índice fixo — que
             não existe mais. Bastava a célula exatamente acima do período
             estar vazia (o título mesclado começa noutra coluna) para o
             arquivo inteiro cair com "col0 is not defined". Agora, sem
             nada na mesma coluna, vale a primeira célula cheia da linha. */
          const cheias = cheiasDe(prod[k]);
          const acima = txt((prod[k] || [])[j]) || (cheias.length ? txt(prod[k][cheias[0]]) : '');
          if (acima && !ehCarimbo(acima)) { projeto = acima; break; }
        }
        break;
      }
    }
    /* ── NÃO ACHAR O PERÍODO NÃO É MOTIVO DE RECUSA ────────

       A v160 passou a RECUSAR o arquivo sem período, para não
       importar calado na competência errada. Resolveu o silêncio e
       criou um beco: planilha cujo cabeçalho escreve a data de um
       jeito que o sistema não conhece não entra de jeito nenhum, e
       quem está fechando o mês fica sem saída.

       O meio-termo é deixar a pessoa dizer. O arquivo é lido
       inteiro, a competência fica VAZIA e marcada, e a tela pede
       que ela seja escolhida antes de gerar qualquer coisa. Nem
       adivinhação, nem porta fechada. */
    } catch (e) {
      if (window.console) console.warn('Cabeçalho da produtividade não lido:', e && e.message);
      periodo = ''; competenciaLida = '';
    }
    const periodoAusente = !periodo;
    // a aba financeira costuma trazer o hospital acima da especialidade
    if (abas.financeiro) {
      const topo = abas.financeiro.slice(0, 6)
        .map(function (r) { return txt(r[0]) || txt(r[1]) || txt(r[2]); })
        .filter(function (v) { return v && !/^FINANCEIRO$/i.test(v.trim()) && !lerPeriodo(v); });
      if (topo.length) unidade = topo[0];
    }

    const grupos = {};   // medico|setor|tipo
    const medicos = {};  // nome -> { crm, total }
    const ignoradas = [];   // v288: linhas com número no lugar do tipo
    let medico = null, crm = '';
    /* O mapa de colunas do bloco em que estamos. Começa vazio: nada é
       lido como plantão antes de um cabeçalho dizer onde cada coisa
       está. */
    let cols = null;

    prod.forEach(function (linha, i) {
      /* LINHA DE CABEÇALHO: refaz o mapa e segue. Acontece a cada
         médico, e nesta planilha o primeiro bloco tem cabeçalho
         diferente dos outros. */
      const mapa = mapearColunas(linha);
      if (mapa.setor > -1 && mapa.valor > -1) { cols = mapa; return; }

      const cheias = cheiasDe(linha);
      if (!cheias.length) return;
      /* O SETOR sai do cabeçalho do bloco — MENOS quando a linha tem
         uma célula só. Aí a célula preenchida é a que importa, seja
         qual for a coluna: é a linha do nome do médico, e ela vem
         ANTES do cabeçalho do bloco dele, então o `cols` que vale
         naquele instante ainda é o do bloco anterior — de outra
         aba, que pode começar noutra coluna. Foi assim que o nome
         do coordenador saiu vazio. */
      const iSetor = cheias.length === 1 ? cheias[0]
        : (cols && cols.setor > -1 ? cols.setor : cheias[0]);
      const b = txt(linha[iSetor]);
      /* SEM COLUNA "TIPO" (v174). A coordenação da anestesia vem só
         com "Setor | Valor": sem plantão, sem horário, sem tipo. O
         leitor exigia o tipo e descartava as linhas — o arquivo dava
         "0 lançamentos". Sem a coluna, o tipo sai do próprio setor:
         se ele diz coordenação, é coordenação. */
      const semColTipo = !!cols && cols.tipo < 0;
      /* O VALOR FORA DA COLUNA DO CABEÇALHO (v207). Na Ginecologia do
         HMSA o bloco da coordenação vem com o cabeçalho "Setor | Valor"
         colado à esquerda (Valor na 3ª coluna), mas o valor da linha
         sai na 9ª, embaixo do "Valor" dos blocos de plantão. Lido só
         pela coluna do cabeçalho, o valor dava zero e a linha da
         coordenação era descartada — na Neonatologia, com o cabeçalho
         completo, a mesma coordenação era reconhecida. Com a célula
         do cabeçalho vazia e UM número na linha, é ele o valor. */
      const valorDaLinha = function () {
        if (!cols || cols.valor < 0) return 0;
        if (txt(linha[cols.valor]) !== '') {
          /* Texto que não é número ("21/10/2026~…") não é dinheiro. */
          const bruto = linha[cols.valor];
          if (typeof bruto !== 'number' && !/^-?\s*(R\$)?\s*[\d.,]+$/.test(txt(bruto))) return 0;
          return valorNum(bruto);
        }
        const nums = cheias.filter(function (j) {
          return j !== iSetor && j !== cols.tipo &&
            (typeof linha[j] === 'number' || /^-?\s*(R\$)?\s*[\d.,]+$/.test(txt(linha[j]))) && valorNum(linha[j]) !== 0;
        });
        return nums.length === 1 ? valorNum(linha[nums[0]]) : 0;
      };
      const c = cols && cols.tipo > -1 ? txt(linha[cols.tipo])
        : (semColTipo && b && cheias.length >= 2 && valorDaLinha() !== 0
            ? (/coordena/i.test(semAcento(b)) ? 'Coordenação' : 'Sem tipo') : '');
      const temDuracao = !!(cols && (
        (cols.duracao > -1 && txt(linha[cols.duracao]) !== '') ||
        (cols.entrada > -1 && txt(linha[cols.entrada]) !== '') ||
        (cols.inicio > -1 && txt(linha[cols.inicio]) !== '')));
      /* SOMA os totais, não guarda o último.

         Cada aba de especialidade imprime o seu "Total da
         produtividade" no rodapé. Lendo as três abas, atribuir em
         vez de somar deixaria a conferência comparando o total do
         arquivo INTEIRO com o total impresso só da ÚLTIMA aba — e
         acusando divergência em todo fechamento que tem mais de uma
         especialidade, justamente os que estão certos. */
      /* O TOTAL IMPRESSO, ONDE QUER QUE ELE ESTEJA NA LINHA.

         Era procurado numa coluna fixa e com um texto só ("Total da
         produtividade"). A planilha do HMSA escreve "Total Geral"
         noutra coluna, e por isso o total de 265.500 que está lá no
         rodapé não era visto — a tela dizia "total impresso não vem
         no arquivo" com ele impresso. Agora procura o texto em
         qualquer célula da linha e pega o valor pela coluna do
         cabeçalho. */
      const ehTotalGeral = linha.some(function (v) {
        const t = semAcento(txt(v)).toUpperCase();
        return t.indexOf('TOTAL DA PRODUTIVIDADE') > -1 || /^TOTAL GERAL\s*:?$/.test(t.trim());
      });
      if (ehTotalGeral) {
        const vt = cols && cols.valor > -1 ? valorNum(linha[cols.valor]) : 0;
        if (vt) totaisImpressos.push(vt);
        totalArquivo = Math.round((totalArquivo + vt) * 100) / 100;
        return;
      }
      /* CABEÇALHO DE ABA NÃO É MÉDICO.

         Lendo várias abas em sequência, o cabeçalho da segunda e da
         terceira ("gerado em …", "PRODUTIVIDADE MÉDICA", o período)
         chega aqui depois de o período já ter sido achado na
         primeira, e cai na regra de "texto sozinho na linha = nome
         do médico". Nenhum deles chega a ganhar plantão — o nome de
         verdade vem antes da primeira linha de plantão —, mas ficar
         na lista de médicos faz a contagem mentir para quem vier
         ler. */
      if (/^gerado em\b/i.test(b) || /^PRODUTIVIDADE\b/i.test(b) || lerPeriodo(b)) {
        /* v214: cabeçalho de aba nova = acabou o médico da aba anterior.
           No HPM o cabeçalho da 2ª aba traz o período espalhado pelas
           colunas ("ULTRASSONOGRAFIA | 21/10/2026~20/11/2026 | …"); com
           a Zenilda — última da aba anterior — ainda "aberta", a linha
           virou um plantão dela de R$ 21,00 (o "21" do dia 21/10). */
        if (/^gerado em\b/i.test(b) || /^PRODUTIVIDADE\b/i.test(b)) medico = null;
        return;
      }
      if (cols && [cols.tipo, cols.valor].some(function (j) { return j > -1 && !!lerPeriodo(linha[j]); })) return;
      /* NOME DO MÉDICO: uma célula só, e logo abaixo uma linha com
         duas ou mais. O título da aba ("COORDENAÇÃO SAMU") também
         vem sozinho, mas é seguido de outro título sozinho — e era
         por isso que ele entrava na lista de médicos. */
      if (cheias.length === 1 && abreBloco(i) && b.indexOf('*para validar') !== 0) {
        /* O CRM PODE TER ESPAÇO DENTRO — e tem.

           "Edson de Jesus Rocha  -  29213 /CE" é como o arquivo de
           HPM escreve. Exigindo que o CRM fosse um pedaço sem
           espaço nenhum, a separação simplesmente não acontecia: o
           nome do médico ficava sendo a linha inteira, com o traço
           e o CRM colados.

           A consequência não era cosmética. O nome colado não casa
           com o da aba FINANCEIRO, então aquele médico ficava sem
           CPF, sem chave PIX e sem regime — e `garantirCredor`, não
           achando ninguém com aquele nome, criava um cadastro NOVO
           a cada fechamento. Um médico impagável, duplicado todo
           mês, por causa de um espaço.

           O que separa é o traço cercado de espaços; o que vem
           depois é CRM, com espaço ou sem. */
        const m = b.match(/^(.*?)\s+-+\s+(.+?)\s*$/);
        medico = m ? m[1].trim() : b;
        crm = m ? m[2].trim() : '';
        medicos[chaveNome(medico)] = medicos[chaveNome(medico)] || { nome: medico, crm: crm, total: 0, plantoes: 0 };
        return;
      }
      if (!medico || !b || !c || !cols) return;                   // linha de total do bloco
      /* ── TIPO QUE É NÚMERO NÃO É PLANTÃO (v288) ─────────────

         No bloco da Daniela (GHC, out/2026) o valor do plantão foi
         digitado à mão por cima da fórmula, e sobraram linhas com
         contas soltas: na coluna Tipo, "82.88194444444444"; na de
         valor, metade disso. O leitor tomou cada uma como um plantão
         e a médica de R$ 1.250,00 saiu com R$ 1.537,72. Tipo de
         plantão é texto ("Fim de Semana Diurno", "Noturno 12h");
         célula só com número ali é resto de cálculo. A linha fica de
         fora e a tela lista o que foi deixado, para conferir. */
      if (cols.tipo > -1 && (typeof linha[cols.tipo] === 'number' || /^-?\s*[\d.,]+\s*$/.test(c))) {
        ignoradas.push({ medico: medico, setor: b, tipo: c, valor: valorDaLinha() });
        return;
      }
      const min = cols.duracao > -1 ? minutos(linha[cols.duracao]) : 0;
      const val = valorDaLinha();
      /* ── LINHA COM VALOR E SEM HORÁRIO É COORDENAÇÃO ───────

         Pagamento sem plantão: nem início, nem fim, nem duração, e
         um valor. É remuneração de coordenação, e contá-la como
         plantão erra a quantidade de plantões do médico e do
         fechamento. Fica SUGERIDO, não decidido: a tela mostra a
         linha marcada e deixa reclassificar antes de gerar. */
      const semHorario = !temDuracao && min === 0 && val !== 0;
      const k = medico + '||' + b + '||' + c;
      const gr = grupos[k] = grupos[k] || { medico: medico, crm: crm, setor: b, tipo: c,
        linhas_origem: 0, plantoes: 0, minutos: 0, valor: 0,
        /* `coordenacao` é o que vale agora e muda no clique;
           `coordenacao_sugerida` é o que o arquivo disse e não muda —
           é ela que decide se a tela oferece o botão de trocar. */
        coordenacao: semHorario, coordenacao_sugerida: semHorario };
      gr.linhas_origem++;
      gr.minutos += min;
      gr.valor = Math.round((gr.valor + val) * 100) / 100;
      const md = medicos[chaveNome(medico)];
      md.total = Math.round((md.total + val) * 100) / 100;
    });

    /* A contagem de plantões é DERIVADA da classificação, não somada
       durante a leitura: reclassificar uma linha na tela tem de
       mudar a contagem sem reler o arquivo. */
    aplicarClasse(grupos, medicos);

    // aba FINANCEIRO: dados de pagamento do credor
    const fin = abas.financeiro || [];
    const pagto = {};
    let cabFin = -1;
    fin.forEach(function (l, i) {
      if (cabFin < 0 && l.some(function (v) { return txt(v) === 'Profissional'; })) cabFin = i;
    });
    /* ── O CABEÇALHO SE REPETE, E DESLOCADO ────────────────

       A aba FINANCEIRO tem mais de um bloco, e cada um traz o seu
       cabeçalho. No arquivo do SAMU o segundo — o da coordenação —
       está UMA COLUNA À DIREITA do primeiro: "Profissional" na C em
       vez da B, "Valor" na L em vez da K.

       Lendo o cabeçalho uma vez só, o bloco de baixo era lido pelas
       colunas do de cima: o nome do coordenador caía numa célula
       vazia, a linha era descartada por não ter nome, e os
       R$ 2.000,00 dele sumiam da conferência — que então acusava
       divergência contra o total impresso no próprio arquivo, que
       estava certo.

       Então o mapa é refeito a cada cabeçalho, como já é nas abas
       de plantão. É a mesma regra, pelo mesmo motivo. */
    const mapaFin = function (linha) {
      const cab = (linha || []).map(function (v) { return txt(v).replace(/\s+/g, ' '); });
      const col = function (nome) { return cab.findIndex(function (v) { return v.toLowerCase().indexOf(nome) === 0; }); };
      return {
        nome: col('profissional'), razao: col('razão'), crm: col('crm'),
        doc: col('documento'), tipo: col('tipo'),
        val: col('valor') > -1 ? col('valor') : col('total da produtividade'),
        /* v206: "Pagamento à vista" (já pago) e "Resto à pagar". */
        vista: col('pagamento'), resto: col('resto'),
        /* v214: "Desconto de Tributos NF" (HPM) — o que fica retido
           na NF do médico. O resto à pagar já vem sem ele. */
        desc: col('desconto'), rotuloDesc: col('desconto') > -1 ? cab[col('desconto')] : '',
        obs: col('observa'),
        pix: cab.findIndex(function (v) { return v.toLowerCase().indexOf('pix') > -1; })
      };
    };
    const ehCabFin = function (linha) {
      return (linha || []).some(function (v) { return txt(v) === 'Profissional'; });
    };
    /* Fora do `if`: o total é usado lá embaixo, depois do bloco. */
    let totalFinanceiro = 0;
    let temVista = false;
    let temDesc = false, rotuloDesc = '';
    let totalSemRotulo = 0, lidosNoBloco = false, totalDoBloco = false;
    if (cabFin >= 0) {
      let m = mapaFin(fin[cabFin]);
      for (let i = cabFin + 1; i < fin.length; i++) {
        /* Outro cabeçalho: refaz o mapa e segue. */
        if (ehCabFin(fin[i])) { m = mapaFin(fin[i]); lidosNoBloco = false; totalDoBloco = false; continue; }
        /* ── O TOTAL DO ARQUIVO MORA AQUI ──────────────────

           Ele era somado só dos rodapés das abas de plantão. Na
           planilha do SAMU a aba de coordenação fecha com um total
           SEM rótulo, então aquele bloco ficava de fora e a
           conferência comparava 301.200 contra 299.200 — acusando
           divergência num arquivo que fecha certo.

           A aba FINANCEIRO traz o total geral do fechamento, com
           rótulo. Quando ele existe, é ele que vale: é o número que
           quem fechou a planilha conferiu. */
        if (fin[i].some(function (v) {
              return semAcento(txt(v)).toUpperCase().indexOf('TOTAL DA PRODUTIVIDADE') > -1; })) {
          /* O ÚLTIMO NÚMERO DA LINHA, não a coluna do cabeçalho.

             No HMSA a linha do total põe o número uma coluna à
             direita de "Valor", e na coluna do cabeçalho está a
             CONTAGEM DE HORAS — 62 dias e 1h48, que o Excel entrega
             como 62,075. Lendo pela coluna, o "total do arquivo"
             virava R$ 62,08: dinheiro vindo de uma contagem de
             horas, exatamente o defeito que a v160 corrigiu noutro
             ponto. O último número da linha acerta nos dois
             arquivos. */
          let tg = 0;
          for (let k = fin[i].length - 1; k >= 0; k--) {
            const n = valorNum(fin[i][k]);
            if (n > 0) { tg = n; break; }
          }
          if (tg > 0) totalFinanceiro = tg;
          continue;
        }
        const nome = txt(fin[i][m.nome]);
        /* v214: o HPM fecha a aba Financeiro com a linha de total SEM
           rótulo — só os números embaixo das colunas. Linha sem nome,
           com número na coluna da produtividade, depois de ter lido
           médicos: é o total. */
        if (!nome) {
          /* Um por bloco (plantões, coordenação…), e eles SOMAM: no
             HMSA o bloco de plantões fecha em 255.500 e o da
             coordenação em 10.000. Total COM rótulo, se houver, manda. */
          const vt = m.val > -1 && typeof fin[i][m.val] === 'number' ? fin[i][m.val] : 0;
          if (vt > 0 && lidosNoBloco && !totalDoBloco) {
            totalSemRotulo = Math.round((totalSemRotulo + vt) * 100) / 100;
            totalDoBloco = true;
          }
          continue;
        }
        lidosNoBloco = true;
        /* ── O QUE NÃO É MÉDICO NÃO ENTRA COMO MÉDICO ──────────

           A aba tem mais de um bloco (plantões e coordenação), cada
           um com o SEU cabeçalho e um rodapé de total. Lendo da
           primeira linha de "Profissional" até o fim, três coisas
           caíam na lista como se fossem gente: o título do segundo
           bloco ("COORDENAÇÃO"), o cabeçalho repetido
           ("Profissional") e a linha "TOTAL DA PRODUTIVIDADE:".

           A última não era só feia. O nome dela cai na coluna
           Profissional, e na coluna de Valor daquela linha está a
           célula de HORAS — 62 dias e 1h48, que o Excel entrega
           como 62,075. O total do arquivo entrou com R$ 62,08 a
           mais, vindo de uma contagem de horas. */
        const nomeLimpo = semAcento(nome).toUpperCase().replace(/[^A-Z ]/g, '').trim();
        if (nomeLimpo.indexOf('TOTAL') === 0 || nomeLimpo === 'PROFISSIONAL' ||
            nomeLimpo === 'COORDENACAO' || nomeLimpo === 'SUBTOTAL') continue;
        const obsLinha = m.obs > -1 ? txt(fin[i][m.obs]) : '';
        const valLinha = m.val > -1 ? valorNum(fin[i][m.val]) : 0;
        /* ── PAGAMENTO À VISTA JÁ FEITO NÃO SE PAGA DE NOVO (v206) ──
           A aba traz Valor da produtividade, Pagamento à vista e Resto
           à pagar. O à vista JÁ SAIU; lançar a produtividade cheia
           pagaria duas vezes. O que entra no contas a pagar é o resto.
           Quando a coluna Resto vem vazia, é produtividade − à vista. */
        const vistaLinha = m.vista > -1 ? Math.max(0, valorNum(fin[i][m.vista]) || 0) : 0;
        if (vistaLinha > 0) temVista = true;
        /* ── O RESTO À PAGAR MANDA (v214) ─────────────────────
           Produtividade − à vista − resto = o que a planilha tirou por
           outro motivo (no HPM, "Desconto de Tributos NF"). Sem isso o
           título saía com a produtividade cheia e pagava o imposto
           retido ao médico. Resto vazio: não há desconto a tirar. */
        const restoCel = m.resto > -1 ? fin[i][m.resto] : '';
        const temResto = m.resto > -1 && txt(restoCel) !== '' && (typeof restoCel === 'number' || /^-?\s*(R\$)?\s*[\d.,]+$/.test(txt(restoCel)));
        const descLinha = temResto ? Math.max(0, Math.round((valLinha - vistaLinha - valorNum(restoCel)) * 100) / 100) : 0;
        if (descLinha > 0.004) { temDesc = true; if (m.rotuloDesc) rotuloDesc = m.rotuloDesc; }
        /* ── MESMO MÉDICO EM DOIS BLOCOS SOMA, NÃO SOBRESCREVE ──

           A Carolina recebe nos dois: R$ 18.000,00 de plantões e
           R$ 10.000,00 de coordenação. Guardando por nome, a
           segunda linha apagava a primeira e ela entrava com
           10.000 — R$ 18.000,00 a menos no total do arquivo, sem
           um aviso. O cadastro (CPF, PIX, regime) continua sendo o
           da primeira linha; o que soma é o dinheiro. */
        const ja = pagto[chaveNome(nome)];
        if (ja) {
          ja.valor = Math.round((ja.valor + valLinha) * 100) / 100;
          ja.vista = Math.round(((ja.vista || 0) + vistaLinha) * 100) / 100;
          ja.desc = Math.round(((ja.desc || 0) + descLinha) * 100) / 100;
          if (!ja.observacao) ja.observacao = obsLinha;
          continue;
        }
        pagto[chaveNome(nome)] = {
          observacao: obsLinha,
          /* O regime sai do texto por uma regra só, que mora no
             store: a tela não pode ter a sua própria ideia de o que
             é PJ, senão um dia a lista ordena por um critério e o
             contas a pagar cobra por outro. */
          regime: S.regimeDeTexto(obsLinha),
          /* Tudo pelo mapa do BLOCO, não pelo do primeiro cabeçalho:
             o bloco da coordenação está deslocado uma coluna. */
          razao_social: m.razao > -1 ? txt(fin[i][m.razao]) : '',
          crm: m.crm > -1 ? txt(fin[i][m.crm]) : '',
          documento: m.doc > -1 ? txt(fin[i][m.doc]) : '',
          tipo_chave: m.tipo > -1 ? txt(fin[i][m.tipo]) : '',
          pix: m.pix > -1 ? txt(fin[i][m.pix]) : '',
          valor: valLinha,
          vista: vistaLinha,
          desc: descLinha
        };
      }
    }

    const linhas = Object.keys(grupos).map(function (k) { return grupos[k]; })
      .sort(function (a, b) {
        return a.medico.localeCompare(b.medico) || a.setor.localeCompare(b.setor) || a.tipo.localeCompare(b.tipo);
      });
    const soma = Math.round(linhas.reduce(function (s, l) { return s + l.valor; }, 0) * 100) / 100;
    const somaFin = Math.round(Object.keys(pagto).reduce(function (s, k) { return s + pagto[k].valor; }, 0) * 100) / 100;

    /* A competência já saiu junto com o período, na varredura lá de
       cima: é uma conta só, feita onde o formato é reconhecido, em
       vez de duas interpretações do mesmo texto. */
    /* Sem período no arquivo a competência nasce VAZIA, para a
       gestora escolher — e não com o mês corrente, que seria um
       palpite com cara de certeza. */
    const competencia = competenciaLida || '';
    /* O total impresso na aba FINANCEIRO manda sobre a soma dos
       rodapés das abas de plantão, pelo motivo acima. */
    if (!(totalFinanceiro > 0) && totalSemRotulo > 0) totalFinanceiro = totalSemRotulo;
    if (totalFinanceiro > 0) totalArquivo = totalFinanceiro;
    else totalArquivo = totalDosRodapes(totaisImpressos, soma);

    /* À vista: o que se lança é a produtividade menos o que já foi
       pago. As conferências passam a comparar o RESTO: o total do
       rodapé da aba Financeiro, nesses arquivos, é o "Resto à pagar"
       (e, se for a produtividade cheia, desconta-se o à vista). */
    const vista = {};
    let vistaTotal = 0;
    if (temVista) {
      Object.keys(pagto).forEach(function (k) {
        if (!(pagto[k].vista > 0)) return;
        vista[k] = pagto[k].vista;
        vistaTotal = Math.round((vistaTotal + pagto[k].vista) * 100) / 100;
      });
    }
    const desconto = {};
    let descTotal = 0;
    if (temDesc) {
      Object.keys(pagto).forEach(function (k) {
        if (!(pagto[k].desc > 0)) return;
        desconto[k] = pagto[k].desc;
        descTotal = Math.round((descTotal + pagto[k].desc) * 100) / 100;
      });
    }
    const somaProd = soma;
    const fora = Math.round((vistaTotal + descTotal) * 100) / 100;
    const somaLancar = Math.round((soma - fora) * 100) / 100;
    if (fora > 0 && totalArquivo > 0 && Math.abs(totalArquivo - soma) < 0.01) {
      totalArquivo = Math.round((totalArquivo - fora) * 100) / 100;
    }

    return {
      arquivo: arquivo, projeto: projeto, unidade: unidade, periodo: periodo, competencia: competencia,
      linhas: linhas, medicos: medicos, pagto: pagto,
      vista: vista, vista_total: vistaTotal, soma_produtividade: somaProd,
      desconto: desconto, desconto_total: descTotal, desconto_rotulo: rotuloDesc || 'Desconto da aba Financeiro',
      /* Quais abas entraram — a tela mostra, e sem isso uma aba
         inteira some do fechamento sem ninguém notar. */
      abasPlantoes: abas.abasPlantoes || [],
      ignoradas: ignoradas,
      periodo_ausente: periodoAusente,
      soma: somaLancar, somaFin: Math.round((somaFin - fora) * 100) / 100, totalArquivo: totalArquivo
    };
  }

  /* Um pagamento por médico (é um PIX por médico), com a composição
     por setor e tipo pendurada como itens — o gestor abre o lançamento
     e vê de onde saiu cada real. */
  /* ── UM TÍTULO PARA PLANTÃO, OUTRO PARA COORDENAÇÃO ────

     A v160 passou a CLASSIFICAR a linha sem horário como
     coordenação, mas o pagamento continuava saindo num título só:
     os R$ 2.000,00 da coordenação do David entravam somados aos
     plantões dele, e não havia como pagar um sem o outro. É
     justamente o que a empresa precisa fazer — às vezes paga só a
     coordenação, às vezes só os plantões.

     Então a chave do agrupamento passa a ser MÉDICO + CLASSE. Quem
     só tem plantão continua com um título, como sempre; quem tem os
     dois passa a ter dois, cada um com a sua composição e o seu
     valor. */
  function porMedico(L) {
    const mapa = {};
    L.linhas.forEach(function (l) {
      /* TÍTULO ÚNICO quando o arquivo paga por pessoa: no Cálculo Iron
         a aba Financeiro traz UM valor por profissional (Thairiny,
         R$ 5.265,00 = R$ 15,00 de atendimentos + R$ 5.250,00 de
         coordenação) e é esse o PIX que sai. Dois títulos não batiam
         com a planilha nem com o extrato. A coordenação continua
         marcada no item, na composição. */
      const classe = l.coordenacao && !L.titulo_unico ? 'coordenacao' : 'plantao';
      const k = chaveNome(l.medico) + '||' + classe;
      const m = mapa[k] = mapa[k] || {
        medico: l.medico, crm: l.crm, classe: classe, itens: [], plantoes: 0, minutos: 0, valor: 0
      };
      if (l.comp) {
        m.partes = m.partes || {};
        m.partes[l.comp] = Math.round(((m.partes[l.comp] || 0) + l.valor) * 100) / 100;
      }
      m.itens.push({ setor: l.setor, tipo: l.tipo, qtd: l.plantoes, minutos: l.minutos, valor: l.valor, comp: l.comp || undefined,
        /* Gravada com o item: depois de lançado, é ela que diz ao
           detalhe do médico que aquilo é procedimento, não plantão. */
        unidade: UNIDADE_DO_FORMATO[L.formato] || 'plantao',
        coordenacao: !!l.coordenacao, coordenacao_sugerida: !!l.coordenacao_sugerida,
        chave: l.medico + '||' + l.setor + '||' + l.tipo });
      m.plantoes += l.plantoes;
      m.minutos += l.minutos;
      m.valor = Math.round((m.valor + l.valor) * 100) / 100;
    });
    const lista = Object.keys(mapa).map(function (k) { return mapa[k]; })
      .sort(function (a, b) {
        /* O mesmo médico sai junto, plantão primeiro — ler a lista
           com as duas linhas lado a lado é o que deixa claro que
           são dois pagamentos e não uma duplicidade. */
        const n = a.medico.localeCompare(b.medico);
        return n !== 0 ? n : (a.classe === 'coordenacao' ? 1 : -1);
      });
    return descontarAVista(L, lista).lancar;
  }

  /* ── O QUE JÁ FOI PAGO À VISTA SAI DO TÍTULO (v206) ──────
     Desconta, médico a médico, o "Pagamento à vista" da aba
     Financeiro: primeiro do título de plantões, o que sobrar do de
     coordenação. O desconto fica na composição como uma linha
     negativa ("Pagamento à vista — já pago"), para quem abrir o
     título ver de onde saiu o valor. Quem recebeu tudo à vista não
     gera título — aparece numa lista à parte na tela. */
  function descontarAVista(L, lista) {
    const vista = L.vista || {};
    const resto = {};
    Object.keys(vista).forEach(function (k) { resto[k] = vista[k]; });
    const restoDesc = {};
    Object.keys(L.desconto || {}).forEach(function (k) { restoDesc[k] = L.desconto[k]; });
    const quitados = [];
    const lancar = [];
    lista.forEach(function (m) {
      const k = chaveNome(m.medico);
      const falta = resto[k] || 0;
      if (falta > 0.004) {
        const tira = Math.min(falta, m.valor);
        resto[k] = Math.round((falta - tira) * 100) / 100;
        m.valor_produtividade = m.valor;
        m.vista = tira;
        m.valor = Math.round((m.valor - tira) * 100) / 100;
        m.itens = m.itens.concat([{ setor: 'Pagamento à vista', tipo: 'já pago — fora deste título', qtd: 0, minutos: 0,
          valor: -tira, unidade: m.itens.length ? m.itens[0].unidade : 'plantao', ajuste: true, a_vista: true,
          chave: m.medico + '||Pagamento à vista||' + m.classe }]);
        if (!(m.valor > 0.004)) { quitados.push(m); return; }
      }
      /* v214: o desconto da aba Financeiro (tributos retidos na NF)
         sai do mesmo jeito, com linha negativa própria. */
      const fd = restoDesc[k] || 0;
      if (fd > 0.004) {
        const tira = Math.min(fd, m.valor);
        restoDesc[k] = Math.round((fd - tira) * 100) / 100;
        if (m.valor_produtividade == null) m.valor_produtividade = m.valor;
        m.desconto_nf = tira;
        m.valor = Math.round((m.valor - tira) * 100) / 100;
        const rot = L.desconto_rotulo || 'Desconto da aba Financeiro';
        m.itens = m.itens.concat([{ setor: rot, tipo: 'retido — fora deste título', qtd: 0, minutos: 0,
          valor: -tira, unidade: m.itens.length ? m.itens[0].unidade : 'plantao', ajuste: true, desconto_nf: true,
          chave: m.medico + '||' + rot + '||' + m.classe }]);
        if (!(m.valor > 0.004)) { quitados.push(m); return; }
      }
      lancar.push(m);
    });
    Object.keys(restoDesc).forEach(function (k) { if (restoDesc[k] > 0.004) resto[k] = (resto[k] || 0) + restoDesc[k]; });
    /* À vista de quem não está nas abas de plantão: não há de onde
       descontar — a tela avisa. */
    const semDestino = Object.keys(resto).filter(function (k) { return resto[k] > 0.004; })
      .map(function (k) { return { chave: k, valor: resto[k] }; });
    return { lancar: lancar, quitados: quitados, sem_destino: semDestino };
  }

  /* ── DADOS BANCÁRIOS A MÃO ──────────────────────────────

     UM formulário, dois lugares: a prévia da importação (onde o
     cadastro do médico ainda não existe) e o detalhe do lançamento
     já feito (onde existe). Se fossem dois, um dia aceitariam coisas
     diferentes — e o que o banco recusa é igual nos dois.

     A validação não está aqui: está no store
     (`S.validarDadosBancarios`), que é a mesma regra que o contas a
     pagar usa para travar o pagamento. Um formulário que aceita o
     que o pagamento recusa não resolve nada, só muda o lugar onde a
     pessoa descobre. */
  function formularioBancario(opcoes) {
    const o = opcoes || {};
    const c = o.credor || {};
    const temBanco = !!(c.banco || c.agencia || c.conta_bancaria);
    const formaAtual = c.forma_pagamento === 'ted' || (temBanco && !c.pix) ? 'ted' : 'pix';
    ERP.app.modal({
      titulo: 'Dados bancários · ' + (o.nome || 'profissional'),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">' + (o.ajuda ||
          'O arquivo do fechamento não trouxe como este profissional recebe. ' +
          'Sem isso o pagamento fica travado e ele não entra na remessa.') + '</div>' +
        '<label for="db-forma">Como recebe</label>' +
        '<select id="db-forma">' +
          '<option value="pix"' + (formaAtual === 'pix' ? ' selected' : '') + '>PIX</option>' +
          '<option value="ted"' + (formaAtual === 'ted' ? ' selected' : '') + '>Transferência (banco, agência e conta)</option>' +
        '</select>' +
        '<div id="db-pix">' +
          '<div class="row2" style="margin-top:8px">' +
            '<div><label for="db-chave">Chave PIX</label>' +
              '<input id="db-chave" value="' + U.esc(c.pix || '') + '" ' +
              'placeholder="CPF, CNPJ, e-mail, telefone ou chave aleatória"></div>' +
            '<div><label for="db-tipo">Tipo da chave</label><select id="db-tipo">' +
              ['', 'CPF', 'CNPJ', 'Email', 'Telefone', 'Aleatoria'].map(function (t) {
                return '<option value="' + t + '"' + ((c.tipo_chave || '') === t ? ' selected' : '') +
                  '>' + (t || 'descobrir pela chave') + '</option>';
              }).join('') + '</select></div></div>' +
          '<div class="ajuda" id="db-tipo-nota"></div>' +
        '</div>' +
        '<div id="db-ted" style="display:none">' +
          '<div class="row3" style="margin-top:8px">' +
            '<div><label for="db-banco">Banco</label><input id="db-banco" value="' +
              U.esc(c.banco || '') + '" placeholder="nome ou número"></div>' +
            '<div><label for="db-ag">Agência</label><input id="db-ag" value="' +
              U.esc(c.agencia || '') + '" placeholder="com dígito, se tiver"></div>' +
            '<div><label for="db-conta">Conta</label><input id="db-conta" value="' +
              U.esc(c.conta_bancaria || '') + '" placeholder="com dígito"></div></div>' +
          '<div class="ajuda">O banco recusa a remessa inteira se faltar um dos três — ' +
            'não só a linha errada.</div>' +
        '</div>' +
        '<div id="db-erro"></div>',
      aoAbrir: function () {
        const troca = function () {
          const ted = U.val('db-forma') === 'ted';
          U.el('db-pix').style.display = ted ? 'none' : '';
          U.el('db-ted').style.display = ted ? '' : 'none';
        };
        U.el('db-forma').addEventListener('change', troca);
        troca();
        /* O TIPO DA CHAVE SAI DA CHAVE, não do que a pessoa marcou.
           É a mesma função que a importação usa (`tipoDaChavePix`):
           chave de CPF declarada como e-mail gera remessa recusada
           pelo banco — ou, pior, paga na chave de outra pessoa. */
        const aferir = function () {
          const chave = U.val('db-chave');
          const real = chave ? tipoDaChavePix(chave) : '';
          const nota = U.el('db-tipo-nota');
          if (!real) { nota.textContent = ''; return; }
          U.setVal('db-tipo', real);
          nota.textContent = 'Pela chave, o tipo é ' + (NOME_TIPO_PIX[real] || real) + '.';
        };
        U.el('db-chave').addEventListener('blur', aferir);
        aferir();
      },
      acoes: [{ txt: 'Gravar dados bancários', cls: 'btn-aprovar', fn: function () {
        const forma = U.val('db-forma');
        const dados = forma === 'ted'
          ? { forma_pagamento: 'ted', banco: U.val('db-banco'),
              agencia: U.val('db-ag'), conta_bancaria: U.val('db-conta') }
          : { forma_pagamento: 'pix', pix: U.val('db-chave'),
              tipo_chave: U.val('db-tipo') || tipoDaChavePix(U.val('db-chave')) };
        const v = S.validarDadosBancarios(dados);
        if (v.erro) {
          U.el('db-erro').innerHTML = '<div class="login-erro">' + U.esc(v.erro) + '</div>';
          return;
        }
        const r = o.aoGravar(dados);
        if (r && r.erro) {
          U.el('db-erro').innerHTML = '<div class="login-erro">' + U.esc(r.erro) + '</div>';
          return;
        }
        ERP.app.fecharModal();
        ERP.app.aviso('Dados bancários gravados.', 'ok');
      } }]
    });
  }

  /* O que falta para este profissional poder receber, contando o
     cadastro, o que o arquivo trouxe e o que foi digitado agora. É
     UMA conta, usada pela prévia e pelo detalhe: a prévia dizia
     "completa cadastro — chave PIX" olhando só o cadastro, e
     chamava de incompleto quem tinha a chave no arquivo, na linha
     de baixo. Era o aviso que mandou alguém reorganizar a planilha
     para resolver o que não era problema de planilha. */
  function faltaParaPagar(cad, pg, digitado) {
    const npx = normalizarPix(pg || {});
    const d = digitado || {};
    const fonte = function (campo, doArquivo) {
      if (d[campo]) return 'digitado';
      if (cad && cad[campo]) return 'cadastro';
      if (doArquivo) return 'arquivo';
      return '';
    };
    const pix = fonte('pix', npx.pix);
    const ted = (d.banco && d.agencia && d.conta_bancaria) ? 'digitado'
      : (cad && cad.banco && cad.agencia && cad.conta_bancaria) ? 'cadastro' : '';
    const doc = fonte('documento', (pg || {}).documento);
    const falta = [], completar = [];
    if (!pix && !ted) falta.push('como recebe (PIX ou banco/agência/conta)');
    /* SEM CPF COM PIX NÃO É "SEM COMO PAGAR". O PIX por chave de
       telefone, e-mail ou aleatória não leva o CPF; quem trava sem
       documento é a TED (a remessa volta). Com chave, o cadastro é
       criado e o CPF fica como pendência à vista, para completar
       depois — foi o caso de quatro profissionais do Cálculo Iron. */
    if (!doc) (pix && !ted ? completar : falta).push('CPF/CNPJ');
    return { falta: falta, completar: completar, pix: pix, ted: ted, doc: doc, chave: npx.pix,
             tipo_chave: npx.tipo_chave, divergente: npx.divergente, declarado: npx.declarado };
  }

  /* ── prévia ─────────────────────────────────────────────*/
  /* v337: sem nome igual nem apelido, tenta a PALAVRA que identifica
     a unidade ("POLICLINICA LUSMAR VERAS" → "SPDM - Lusmar"). Só vale
     quando um projeto só tem a palavra; empate não sugere nada. */
  const PALAVRA_GENERICA = ['POLICLINICA', 'HOSPITAL', 'MUNICIPAL', 'ESTADUAL', 'REGIONAL', 'CENTRO', 'CLINICA',
    'UNIDADE', 'SANTA', 'SAUDE', 'MEDICO', 'MEDICA', 'MEDICOS', 'LAUDOS', 'GERAL', 'PRONTO', 'ATENDIMENTO', 'MATERNIDADE'];
  function centroPorPalavra(projeto) {
    const pal = semAcento(txt(projeto)).toUpperCase().split(/[^A-Z0-9]+/)
      .filter(function (w) { return w.length >= 5 && PALAVRA_GENERICA.indexOf(w) < 0; });
    if (!pal.length) return '';
    const cand = D.centros.filter(function (c) {
      if (c.tipo !== 'projeto' || c.ativo === false) return false;
      if (S.projetoVisivelProdutividade && !S.projetoVisivelProdutividade(c.id)) return false;
      const nome = semAcento(txt(c.curto) + ' ' + txt(c.nome)).toUpperCase().split(/[^A-Z0-9]+/);
      return pal.some(function (w) { return nome.indexOf(w) > -1; });
    });
    return cand.length === 1 ? cand[0].id : '';
  }
  function centroSugerido(projeto) {
    const p = txt(projeto).toUpperCase();
    const achou = D.centros.find(function (c) {
      return p && (!S.projetoVisivelProdutividade || S.projetoVisivelProdutividade(c.id)) && (txt(c.curto).toUpperCase() === p || txt(c.codigo) === p ||
                   txt(c.nome).toUpperCase().indexOf(p) === 0 ||
                   /* v335: apelido de busca do projeto ("POLICLINICA LUSMAR VERAS") */
                   (c.aliases || []).some(function (a) { return txt(a).toUpperCase() === p; }));
    });
    return achou ? achou.id : '';
  }

  /* v335: no relatório do EPACS o valor sai do cadastro do projeto —
     aplica antes de desenhar e avisa quando o projeto não tem valor. */
  function render() {
    const L = lote;
    if (!L) return;
    const cc = (alvoImport && alvoImport.centro) || L.centro_destino || centroSugerido(L.projeto);
    if (L.tarifa_do_projeto) aplicarTarifas(L, cc);
    renderPrevia();
    if (L.tarifa_do_projeto) desenharTarifas(L, cc);
  }

  /* v336: VALOR POR LAUDO NA PRÓPRIA PRÉVIA.

     O relatório do EPACS não traz valor; o valor vem do cadastro do
     projeto, mas dá para digitar aqui mesmo (ex.: R$ 15,00 a
     mamografia). O total é recalculado na hora e, marcando a caixa,
     o valor fica gravado no projeto — no mês seguinte já vem pronto. */
  function desenharTarifas(L, cc) {
    const c = cc && D.centro(cc);
    const saida = U.el('pr-saida');
    if (!saida) return;
    const podeGravar = !!(c && S.acesso && S.acesso('cadastros').mover);
    const cad = (c && c.tarifas_laudo) || {};
    const mudou = PRIOR_LAUDO.some(function (p) {
      return (L.tarifas_lote || {})[p.k] !== undefined && Math.abs(((L.tarifas_lote || {})[p.k] || 0) - (cad[p.k] || 0)) > 0.004;
    });
    if (L.gravar_tarifas === undefined) L.gravar_tarifas = true;
    saida.insertAdjacentHTML('afterbegin',
      '<div class="' + (L.tarifa_falta ? 'aviso' : 'aviso-linha') + '" style="margin:8px 0" id="pr-tarifa-laudo">' +
      /* v337: os campos aparecem SEMPRE — antes, sem projeto escolhido,
         só havia o aviso "escolha o projeto", e o valor não tinha onde
         ser digitado. */
      ('<b>Valor por laudo</b> <span class="sub">— o PDF do EPACS não traz valor' +
            (L.tarifa_falta ? '; digite o valor das prioridades que têm laudo e aperte Tab' : '') +
            (!c ? '. Escolha também o centro de custo abaixo' : '') + '</span>' +
          '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-top:6px">' +
          PRIOR_LAUDO.map(function (p) {
            const qtd = L.linhas.filter(function (g) { return g.prioridade === p.k; })
              .reduce(function (a, g) { return a + g.linhas_origem; }, 0);
            return '<div style="width:150px"><label for="pr-tl-' + p.k + '">Laudo ' + p.curto +
              ' <span class="sub">(' + qtd + ')</span></label><input id="pr-tl-' + p.k + '" data-pr-tl="' + p.k +
              '" class="num" inputmode="decimal" value="' + U.num((L.tarifas_usadas || {})[p.k] || 0) + '"></div>';
          }).join('') +
          (podeGravar && mudou
            ? '<label style="display:flex;gap:6px;align-items:center;font-weight:400;margin-bottom:6px">' +
                '<input type="checkbox" id="pr-tl-gravar" style="width:auto"' + (L.gravar_tarifas ? ' checked' : '') + '>' +
                ' guardar no cadastro do projeto ' + U.esc(c.curto || c.nome) + '</label>'
            : (mudou ? '<span class="sub" style="margin-bottom:6px">' + (c ? 'vale só para este lançamento'
                : 'com o centro de custo escolhido, dá para guardar no cadastro do projeto') + '</span>' : '')) +
          '</div>') +
      '</div>');
    saida.querySelectorAll('[data-pr-tl]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        L.tarifas_lote = L.tarifas_lote || {};
        L.tarifas_lote[inp.dataset.prTl] = U.parseValor(inp.value) || 0;
        render();
        const prox = U.el(inp.id); if (prox) prox.focus();
      });
    });
    const gr = U.el('pr-tl-gravar');
    if (gr) gr.addEventListener('change', function () { L.gravar_tarifas = gr.checked; });
  }
  /* Na hora de lançar: grava no projeto o valor digitado na prévia,
     se a caixa estiver marcada (e quem lança pode mexer em cadastro). */
  function gravarTarifasNoProjeto(L, cc) {
    if (!L || !L.tarifa_do_projeto || !L.tarifas_lote || !L.gravar_tarifas) return;
    const c = cc && D.centro(cc);
    if (!c || !(S.acesso && S.acesso('cadastros').mover)) return;
    const novo = Object.assign({}, c.tarifas_laudo || {});
    let mudou = false;
    Object.keys(L.tarifas_lote).forEach(function (k) {
      const v = L.tarifas_lote[k] || 0;
      if (Math.abs(v - (novo[k] || 0)) > 0.004) { mudou = true; if (v > 0) novo[k] = v; else delete novo[k]; }
    });
    if (!mudou) return;
    c.tarifas_laudo = novo;
    S.logarCadastro('cadastro', c.id, 'valor por laudo na importação do EPACS: ' +
      PRIOR_LAUDO.map(function (p) { return p.curto + ' ' + U.brl(novo[p.k] || 0); }).join(', '), c.nome || c.curto || '');
  }

  function renderPrevia() {
    const L = lote;
    /* SEM ARQUIVO LIDO NÃO HÁ O QUE DESENHAR. A limpeza feita quando
       um arquivo é recusado zera o `lote`; sem esta saída, qualquer
       caminho que chame `render()` depois disso quebraria — e com
       ela, o pior que acontece é a tela ficar como está, nunca
       voltar a mostrar o arquivo anterior. */
    if (!L) return;
    const medicos = porMedico(L);
    const centro = (alvoImport && alvoImport.centro) || L.centro_destino || centroSugerido(L.projeto);
    /* TOTAL NÃO IMPRESSO NÃO É TOTAL ZERO.

       Nem todo fechamento traz a linha "Total da produtividade" no
       rodapé — o de HPM, por exemplo, não traz em nenhuma das três
       abas. Comparando contra zero, o aviso "os totais não fecham
       entre si" aparecia em TODO import desses arquivos, apontando
       uma divergência que não existe. Aviso que aparece sempre é
       aviso que se aprende a ignorar, e aí o dia em que os totais
       realmente não fecharem passa despercebido. */
    const temTotalImpresso = L.totalArquivo > 0;
    const divergeArquivo = temTotalImpresso && Math.abs(L.soma - L.totalArquivo) > 0.01;
    const divergeFin = Math.abs(L.soma - L.somaFin) > 0.01;
    /* Formato de procedimentos: a quantidade é de PROCEDIMENTOS, não de
       plantões, e não há horas. Um rótulo só, decidido aqui, para a
       tela inteira não misturar os dois vocabulários. */
    const proc = !!UNIDADE_DO_FORMATO[L.formato];   // por quantidade, sem horas
    const voc = vocDoArquivo(L);
    const extras = L.conferencias || [];
    const divergeExtra = extras.some(function (c) { return c.diverge; });

    setTimeout(mostrarFechar, 0);
    U.el('pr-saida').innerHTML =
      /* v304: arquivo de vários projetos — diz qual parte está na tela */
      (L.partes_total > 1
        ? '<div class="aviso-linha" style="margin:8px 0" id="pr-parte">Este arquivo paga <b>' + L.partes_total +
          ' projetos</b> (total ' + U.brl(L.total_geral) + '). Parte <b>' + L.parte_num + ' de ' + L.partes_total + ': ' +
          U.esc(L.parte) + '</b>' + (L.centro_destino ? '' : ' — <b class="erro">não achei o projeto desta parte; escolha abaixo</b>') +
          '. Ao gerar, a próxima parte abre sozinha.</div>'
        : '') +
      '<div class="pr-cab">' +
        '<div><label>Projeto no arquivo</label><input value="' +
          U.esc(L.projeto + (L.especialidade ? ' · ' + L.especialidade : '')) + '" disabled></div>' +
        '<div><label for="pr-centro">Centro de custo *</label><select id="pr-centro">' +
          '<option value="">Escolher…</option>' +
          /* EM ORDEM ALFABÉTICA, não de cadastro: os projetos de nota
             única (GHC - HGB …) ficam juntos, um embaixo do outro. A
             busca por texto vem por cima (U.selectComBusca). */
          D.centros.filter(function (c) { return c.ativo && (!S.projetoVisivelProdutividade || S.projetoVisivelProdutividade(c.id)); }).slice().sort(function (a, b) {
            return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt', { sensitivity: 'base', numeric: true });
          }).map(function (c) {
            return '<option value="' + c.id + '"' + (c.id === centro ? ' selected' : '') + '>' +
              U.esc(c.nome + ' · ' + c.codigo) + '</option>';
          }).join('') + '</select></div>' +
        '<div><label>Período</label><input value="' + U.esc(L.periodo) + '" disabled></div>' +
        '<div><label for="pr-comp">Competência' + (L.periodo_ausente ? ' *' : '') +
          '</label><input type="month" id="pr-comp" value="' + L.competencia + '"' +
          (L.periodo_ausente ? ' class="erro"' : '') + '></div>' +
        '<div><label for="pr-venc">Vencimento do repasse</label>' +
          '<input type="date" id="pr-venc" value="' + venctoSugerido(L.competencia, centro) + '">' +
          '<div class="ajuda" id="pr-venc-nota">' + textoVencto(centro) + '</div><div id="pr-venc-fat"></div></div>' +
        '<div><label for="pr-conta">Natureza</label><select id="pr-conta">' +
          D.plano.filter(function (p) { return p.nivel === 2 && (p.pai === '3' || p.pai === '4'); }).map(function (p) {
            return '<option value="' + p.cod + '"' + (p.cod === '3.01' ? ' selected' : '') + '>' +
              U.esc(p.cod + ' ' + p.nome) + '</option>';
          }).join('') + '</select></div>' +
        '<div><label for="pr-doc">Nº do título</label><input id="pr-doc" value="' + U.esc(refPadrao(L)) + '"></div>' +
      '</div>' +
      blocoMultiComp(L) +

      /* UM TOTAL SÓ, E AS CONFERÊNCIAS COMO CONFERÊNCIA.

         Eram três valores lado a lado — soma, aba Financeiro, total
         impresso —, cada um com "R$ 100.000,00": parecia uma conta de
         somar, e com o rodapé duplicado ainda aparecia R$ 200 mil. O
         que se lança é UM número; os outros dois só dizem se batem,
         e o valor deles aparece só quando não batem. */
      '<div class="pr-confere" id="pr-totais">' +
        '<span>Total a lançar <b>' + U.brl(L.soma) + '</b>' +
          (L.vista_total > 0 || L.desconto_total > 0 ? ' <span class="sub">(produtividade ' + U.brl(L.soma_produtividade) +
            (L.vista_total > 0 ? ' − pagamento à vista ' + U.brl(L.vista_total) : '') +
            (L.desconto_total > 0 ? ' − ' + U.esc((L.desconto_rotulo || 'desconto').toLowerCase()) + ' ' + U.brl(L.desconto_total) : '') +
            ')</span>' : '') + '</span>' +
        '<span>Aba Financeiro ' + (L.sem_financeiro ? '<span class="sub">não vem no arquivo</span>' : divergeFin
          ? '<b class="erro">' + U.brl(L.somaFin) + ' — diferença ' + U.brl(L.somaFin - L.soma) + '</b>'
          : '<b class="ok-conf">confere ✓</b>') + '</span>' +
        '<span>Total impresso no arquivo ' + (!temTotalImpresso ? '<span class="sub">não vem no arquivo</span>'
          : divergeArquivo
            ? '<b class="erro">' + U.brl(L.totalArquivo) + ' — diferença ' + U.brl(L.totalArquivo - L.soma) + '</b>'
            : '<b class="ok-conf">confere ✓</b>') + '</span>' +
        extras.map(function (c) {
          return '<span>' + U.esc(c.rotulo) + ' <b class="' + (c.diverge ? 'erro' : '') + '">' +
            (c.dinheiro ? U.brl(c.valor) : c.valor) + '</b></span>';
        }).join('') +
        '<span>' + medicos.length + ' lançamento(s) · ' +
          (proc ? L.qtd_procedimentos + ' ' + voc.sing + '(s) de ' + L.linhas.length + ' tipo(s)'
                : L.linhas.length + ' linha(s) de setor/tipo') + '</span>' +
      '</div>' +
      /* v206: o que já foi pago à vista, e quem fica de fora por isso. */
      (L.desconto_total > 0 ? '<div class="aviso" style="margin:10px 0" id="pr-desc"><b>Lançando o "Resto à pagar" da aba Financeiro.</b> ' +
          U.esc(L.desconto_rotulo) + ' somando ' + U.brl(L.desconto_total) + ' sai do título de cada médico e fica na composição ' +
          'como linha negativa — o médico recebe o resto, e o retido não é pago a ele.</div>' : '') +
      (L.vista_total > 0 ? (function () {
        const d = descontarAVista(L, (function () { const x = L.vista, y = L.desconto; L.vista = {}; L.desconto = {}; const l = porMedico(L); L.vista = x; L.desconto = y; return l; })());
        return '<div class="aviso" style="margin:10px 0" id="pr-vista"><b>Pagamento à vista já feito: ' + U.brl(L.vista_total) +
          '.</b> A aba Financeiro traz o que já foi pago à vista; esse valor sai do título de cada médico ' +
          '(fica na composição como "Pagamento à vista — já pago") e só o resto à pagar é lançado. ' +
          'No Resultado do projeto, o custo continua sendo a produtividade inteira (' + U.brl(L.soma_produtividade) + ').' +
          '<div id="pr-vista-achados"></div>' +
          (d.quitados.length ? '<div style="margin-top:4px">Recebeu tudo à vista — <b>não gera título</b>: ' +
            d.quitados.map(function (m) { return U.esc(m.medico) + ' (' + U.brl(m.vista) + ')'; }).join(', ') + '.</div>' : '') +
          (d.sem_destino.length ? '<div class="erro" style="margin-top:4px">Pagamento à vista de quem não está nas abas de ' +
            'plantão (não há de onde descontar): ' + d.sem_destino.map(function (x) {
              return U.esc((L.medicos[x.chave] || {}).nome || x.chave) + ' (' + U.brl(x.valor) + ')'; }).join(', ') +
            '. Confira o nome na aba Financeiro.</div>' : '') +
          '</div>';
      })() : '') +
      (alvoImport && L.competencia && L.competencia !== alvoImport.comp
        ? '<div class="aviso" style="margin:10px 0" id="pr-alvo-mes">O arquivo é de <b>' + U.fComp(L.competencia) +
          '</b>, e na Cobertura você clicou em ' + U.fComp(alvoImport.comp) + '. Vale o mês do arquivo — confira ' +
          'se é o arquivo certo.</div>' : '') +
      (function () {
        const rep = docsRepetidos(L);
        const ds = Object.keys(rep);
        if (!ds.length) return '';
        return '<div class="aviso" style="margin:10px 0;border-left-color:var(--red)" id="pr-doc-repetido">' +
          '<b>O mesmo CPF/CNPJ aparece para médicos diferentes:</b> ' + ds.map(function (d) {
            return U.esc(L.pagto[rep[d][0]].documento) + ' — ' + rep[d].map(function (k) {
              return U.esc((L.medicos[k] || {}).nome || k); }).join(' e ');
          }).join('; ') + '. Um deles está errado no arquivo. Ao lançar, esse CPF <b>não é usado</b> para ' +
          'identificar nem é gravado no cadastro de nenhum dos dois — cada um vai pelo nome. Confira com ' +
          'quem fechou e corrija o cadastro depois.</div>';
      })() +
      /* As observações escritas no pé do arquivo (tarifas, ajustes):
         é por elas que se entende uma linha de AJUSTE. */
      ((L.notas || []).length
        ? '<div class="ajuda" style="margin:8px 0" id="pr-notas"><b>Observações do arquivo:</b> ' +
          L.notas.map(function (n) { return U.esc(n); }).join(' · ') + '</div>'
        : '') +
      (proc && L.fora_do_mes
        ? '<div class="aviso" style="margin:10px 0"><b>' + L.fora_do_mes + ' procedimento(s) com data fora de ' +
          U.fComp(L.competencia) + '.</b> Eles entram neste fechamento como vieram — confira com quem fechou ' +
          'se pertencem mesmo a este mês.</div>'
        : '') +
      ((L.ignoradas || []).length
        ? '<div class="aviso" style="margin:10px 0"><b>' + L.ignoradas.length + ' linha(s) deixada(s) de fora:</b> ' +
          'a coluna Tipo tinha um número, não um tipo de plantão — costuma ser resto de fórmula ' +
          'depois de um valor digitado à mão. Confira no arquivo:<br>' +
          L.ignoradas.slice(0, 12).map(function (x) {
            return U.esc(x.medico) + ' · ' + U.esc(x.setor) + ' · tipo "' + U.esc(x.tipo) + '"' +
              (x.valor ? ' · ' + U.brl(x.valor) : '');
          }).join('<br>') + (L.ignoradas.length > 12 ? '<br>… e mais ' + (L.ignoradas.length - 12) : '') +
          '</div>'
        : '') +
      (L.periodo_ausente
        ? '<div class="aviso" style="margin:10px 0"><b>Não reconheci a competência no arquivo.</b> ' +
          'Procurei por "21/08/2026 - 20/09/2026", "OUTUBRO DE 2026" e "10/2026" em todas as ' +
          'células e não achei nenhuma. Li o resto normalmente — <b>escolha a competência acima</b> ' +
          'antes de gerar o financeiro.</div>'
        : '') +
      (divergeArquivo || divergeFin || divergeExtra
        ? '<div class="aviso" style="margin:10px 0">Os totais do arquivo não fecham entre si. ' +
          'O sistema vai lançar a soma dos ' + voc.plur + ' (' + U.brl(L.soma) +
          '); confira com quem fechou antes de aprovar.</div>'
        : '') +
      /* O PALPITE FICA À VISTA. Linha sem horário é quase sempre
         coordenação, mas "quase sempre" não é sempre — e classificar
         calado troca um erro silencioso por outro. */
      (function () {
        const semHora = L.linhas.filter(function (l) { return l.coordenacao_sugerida; });
        if (!semHora.length) return '';
        const comoCoord = semHora.filter(function (l) { return l.coordenacao; }).length;
        return '<div class="ajuda" style="margin:10px 0">' +
          (semHora.length === 1 ? 'Uma linha veio' : semHora.length + ' linhas vieram') +
          ' <b>com valor e sem horário</b>. ' +
          (comoCoord
            ? 'Classifiquei ' + (semHora.length === 1 ? 'como' : comoCoord + ' como') +
              ' <b>coordenação</b>, então ' + (comoCoord === 1 ? 'ela não conta' : 'elas não contam') +
              ' como plantão na quantidade. '
            : '') +
          'Se não for isso, o botão na linha do médico troca para plantão.</div>';
      })() +

      '<div class="tabela-rolagem" style="margin:10px -14px 0">' +
      '<table><thead><tr><th>Médico</th><th>CRM</th><th class="num">' + voc.Plur + '</th>' +
      '<th class="num">Horas</th><th class="num">Valor</th><th>Bloqueio de PG</th>' +
      '<th>Credor</th></tr></thead><tbody>' +
      medicos.map(function (m) {
        const pg = L.pagto[chaveNome(m.medico)] || {};
        const doc = String(pg.documento || '').replace(/\D/g, '');
        const cad = (doc && D.credores.find(function (c) {
            return String(c.documento || '').replace(/\D/g, '') === doc; })) ||
          D.credores.find(function (c) { return chaveNome(c.nome) === chaveNome(m.medico); });
        return '<tr>' +
          '<td class="desc" style="white-space:normal">' + U.esc(m.medico) +
            '<div class="itens-sub">' + m.itens.map(function (i) {
              /* LINHA SEM HORÁRIO: a sugestão aparece escrita e com o
                 botão de desfazer ao lado. Classificar calado seria
                 trocar um erro silencioso (contar como plantão) por
                 outro (contar como coordenação sem avisar). */
              if (i.coordenacao_sugerida) {
                return (i.coordenacao
                    ? '<span class="badge b-pendente">coordenação</span> '
                    : '<span class="badge b-aberto">plantão</span> ') +
                  U.esc(i.tipo) + ': ' + i.qtd + ' × ' + hhmm(i.minutos) + ' · ' + U.brl(i.valor) +
                  ' <button class="btn-ghost" data-pr-classe="' + U.esc(i.chave) + '" ' +
                  'title="esta linha veio sem horário; o sistema sugeriu coordenação">' +
                  (i.coordenacao ? 'é plantão' : 'é coordenação') + '</button>';
              }
              /* Procedimento: quantidade de cada um, sem horas. */
              if (proc) return U.esc(i.tipo) + ': <b>' + i.qtd + '</b> · ' + U.brl(i.valor);
              return U.esc(i.tipo) + ': ' + i.qtd + ' × ' + hhmm(i.minutos) + ' · ' + U.brl(i.valor);
            }).join(' &nbsp;|&nbsp; ') + '</div></td>' +
          '<td class="mono">' + U.esc(m.crm || pg.crm || '—') + '</td>' +
          '<td class="num">' + m.plantoes + '</td>' +
          '<td class="num">' + (proc ? '—' : hhmm(m.minutos)) + '</td>' +
          '<td class="num">' + U.brl(m.valor) + '</td>' +
          /* `S.pode('produtividade')` NÃO EXISTE: não está na matriz
             nem na lista de ações do perfil, então devolvia `false`
             para todo mundo, inclusive para a diretoria. A trava de
             pagamento só aparecia para quem tinha `lancar` — e quem
             cuida de produtividade, que é quem precisa dela, ficava
             sem. O certo é perguntar pelo nível de movimentação no
             módulo, como o resto da tela faz. */
          '<td>' + (S.podeMover('produtividade') || S.pode('lancar')
            ? '<label class="bloq-pg"><input type="checkbox" data-bloq="' + U.esc(chaveNome(m.medico)) +
              '"' + (bloqueiosPre[chaveNome(m.medico)] ? ' checked' : '') + '> bloquear</label>'
            : '') + '</td>' +
          /* ── A COLUNA LIA SÓ O CADASTRO ────────────────────────

             Dizia "completa cadastro — chave PIX" para quem já está
             cadastrado e tem a chave no ARQUIVO, uma linha abaixo na
             mesma tela. O coordenador caía nisso: médico antigo da
             casa, cadastrado como sócio sem chave PIX (ninguém nunca
             lhe pagou produtividade), com a chave ali na aba
             FINANCEIRO. A tela acusava falta, a importação ia
             preencher, e quem leu o aviso foi reorganizar a planilha.

             Agora a conta é uma só e considera as três fontes —
             cadastro, arquivo e o que foi digitado agora. Falta é só
             o que, somando tudo, continua faltando. */
          (function () {
            const f = faltaParaPagar(cad, pg, bancariosPre[chaveNome(m.medico)]);
            const dig = bancariosPre[chaveNome(m.medico)];
            const botao = '<button class="btn-sm btn-cancelar" data-pr-banco="' +
              U.esc(chaveNome(m.medico)) + '" title="informar como este profissional recebe">' +
              'Incluir dados bancários</button>';
            const comoRecebe = dig
              ? (dig.forma_pagamento === 'ted'
                  ? 'banco ' + U.esc(dig.banco) + ' ag. ' + U.esc(dig.agencia) + ' c/c ' + U.esc(dig.conta_bancaria)
                  : U.esc(dig.pix) + ' · ' + U.esc(NOME_TIPO_PIX[dig.tipo_chave] || dig.tipo_chave || 'tipo?'))
              : f.ted === 'cadastro'
                ? 'banco ' + U.esc(cad.banco) + ' ag. ' + U.esc(cad.agencia)
                : f.pix === 'cadastro'
                  ? U.esc(cad.pix) + ' · ' + U.esc(NOME_TIPO_PIX[cad.tipo_chave] || cad.tipo_chave || 'tipo?')
                  : f.chave
                    ? U.esc(f.chave) + ' · ' + U.esc(NOME_TIPO_PIX[f.tipo_chave] || f.tipo_chave || 'tipo?')
                    : '';
            const deOnde = dig ? 'digitado agora'
              : (f.pix === 'arquivo' || f.doc === 'arquivo') ? 'vem do arquivo' : '';
            return '<td>' +
              (f.falta.length
                ? '<span class="badge b-cancelado">sem como pagar</span>' +
                  '<div class="sub">falta ' + U.esc(f.falta.join(' e ')) + '</div>' +
                  '<div style="margin-top:4px">' + botao + '</div>'
                : (cad
                    ? '<span class="badge b-pago">cadastrado</span>'
                    : '<span class="badge b-pendente">médico novo</span>') +
                  (comoRecebe ? '<div class="sub">' + comoRecebe +
                    (deOnde ? ' <span class="ajuda">(' + deOnde + ')</span>' : '') + '</div>' : '') +
                  (f.completar.length
                    ? '<div class="sub erro">sem ' + U.esc(f.completar.join(' e ')) +
                      ' — paga pelo PIX; complete o cadastro depois</div>'
                    : '') +
                  (f.divergente
                    ? '<div class="erro">planilha diz ' + U.esc(f.declarado) + ', a chave é ' +
                      U.esc(NOME_TIPO_PIX[f.tipo_chave] || f.tipo_chave) + ' — vale a chave</div>'
                    : '') +
                  /* Deixa trocar mesmo quando está completo: médico
                     que mudou de banco é caso de todo mês, e o
                     cadastro de médico não abre em Cadastros. */
                  '<div style="margin-top:4px"><button class="btn-ghost" data-pr-banco="' +
                    U.esc(chaveNome(m.medico)) + '">trocar</button></div>') +
              '</td>';
          })() +
        '</tr>';
      }).join('') + '</tbody></table></div>' +

      '<div class="form-acoes" style="margin:14px -14px -14px">' +
        '<span class="ajuda" style="margin-right:auto">Um título por médico, com a composição ' +
        (proc ? 'por ' + voc.sing + ' ' : 'por setor e tipo ') +
        'no detalhe do lançamento. Tudo aguardando aprovação; reimportar o mesmo arquivo não duplica.</span>' +
        '<button class="btn-primary" id="pr-gerar" style="width:auto;margin:0">Gerar ' + medicos.length + ' lançamentos</button>' +
      '</div>';

    U.el('pr-gerar').addEventListener('click', gerar);
    /* RECLASSIFICAR A LINHA SEM HORÁRIO. Troca a classificação,
       refaz a contagem de plantões pela mesma função que a leitura
       usou, e redesenha — sem reler o arquivo. */
    document.querySelectorAll('[data-pr-classe]').forEach(function (b) {
      b.addEventListener('click', function () {
        const k = this.dataset.prClasse;
        const g = L.linhas.find(function (x) {
          return x.medico + '||' + x.setor + '||' + x.tipo === k; });
        if (!g) return;
        g.coordenacao = !g.coordenacao;
        aplicarClasse(L.linhas, L.medicos);
        render();
      });
    });
    /* O botão vermelho da coluna do credor: abre o formulário e
       guarda o que foi digitado para a hora de gerar. */
    document.querySelectorAll('[data-pr-banco]').forEach(function (b) {
      b.addEventListener('click', function () {
        const k = this.dataset.prBanco;
        const m2 = porMedico(L).find(function (x) { return chaveNome(x.medico) === k; });
        if (!m2) return;
        const pg2 = L.pagto[k] || {};
        const doc2 = String(pg2.documento || '').replace(/\D/g, '');
        const cad2 = (doc2 && D.credores.find(function (c) {
            return String(c.documento || '').replace(/\D/g, '') === doc2; })) ||
          D.credores.find(function (c) { return chaveNome(c.nome) === k; });
        formularioBancario({
          nome: m2.medico,
          credor: bancariosPre[k] || cad2 ||
            { pix: normalizarPix(pg2).pix, tipo_chave: normalizarPix(pg2).tipo_chave },
          aoGravar: function (dados) {
            bancariosPre[k] = dados;
            render();
            return { ok: true };
          }
        });
      });
    });
    document.querySelectorAll('[data-bloq]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        const k = this.dataset.bloq;
        if (!this.checked) { delete bloqueiosPre[k]; delete motivosPre[k]; return; }
        bloqueiosPre[k] = true;
        const self = this;
        ERP.app.modal({
          titulo: 'Bloquear pagamento',
          fecharTxt: 'Bloquear sem motivo',
          corpo: '<div class="ajuda">O lançamento é criado normalmente — o custo existe —, mas este médico ' +
            'fica fora da remessa de pagamento até alguém liberar na aba de lançamentos.</div>' +
            '<label>Motivo (opcional)</label>' +
            '<input id="bq-motivo" placeholder="ex.: contrato não assinado, check-ins não confirmados">',
          acoes: [{ txt: 'Bloquear', cls: 'btn-cancelar', fn: function () {
            motivosPre[k] = U.val('bq-motivo');
            ERP.app.fecharModal();
            self.parentElement.title = motivosPre[k] || 'bloqueado';
          } }]
        });
      });
    });
    // trocar o projeto ou a competência recalcula o vencimento
    U.selectComBusca(U.el('pr-centro'), { placeholder: 'Digite parte do nome ou o código…' });
    setTimeout(desenharAchadosVista, 0);
    ['pr-centro', 'pr-comp'].forEach(function (id) {
      U.el(id).addEventListener('change', function () {
        const cc = U.val('pr-centro');
        if (id === 'pr-centro' && lote && lote.tarifa_do_projeto) {
          lote.centro_destino = cc;   // o valor digitado na prévia continua valendo
          if (alvoImport) alvoImport.centro = cc;
          if (U.val('pr-comp')) lote.competencia = U.val('pr-comp');
          render();
          return;
        }
        desenharAchadosVista();
        U.setVal('pr-venc', venctoSugerido(U.val('pr-comp'), cc));
        U.el('pr-venc-nota').textContent = textoVencto(cc);
        if (redesenharFat) redesenharFat();
      });
    });
    const redesenharFat = perguntaRecebimento('pr-venc', 'pr-venc-fat', function () { return U.val('pr-centro'); },
      function () { return U.val('pr-comp'); }, function () { return venctoSugerido(U.val('pr-comp'), U.val('pr-centro')); });
  }

  /* O repasse do médico vence no dia em que o hospital paga: o vencimento
     sai do MESMO prazo que já alimenta a previsão de contas a receber —
     dias corridos a partir do fim da competência (prazoDe/dataPrevista).
     Antes esta função usava um esquema à parte (dia fixo do calendário,
     recebimento_dia/recebimento_mes_offset), que só existe quando o
     projeto foi criado pelo atalho "Novo projeto" do Faturamento — pra
     qualquer outro projeto, com prazo_dias já cadastrado certinho, caía
     no padrão embutido (dia 10 do mês seguinte) e ignorava o prazo real.
     Agora só cai no esquema de dia fixo quando o projeto NÃO tem
     prazo_dias — é o caso do projeto recém-criado por aquele atalho. */
  /* Confirmação do valor a faturar, no fechamento da produtividade.
     Sugere o valor da previsão do mês (ou a estimativa do cadastro do
     projeto) — quem fecha ajusta pro número real da medição. */
  function perguntarFaturamento(centro, comp, valorRepasse, lote, depois) {
    const c = D.centro(centro) || {};
    /* v205: projeto marcado "não tem faturamento" (a coordenação que
       se paga e não se cobra) não pergunta valor a faturar. */
    if (!D.temFaturamento(c)) {
      ERP.app.aviso((c.curto || c.nome || '') + ': projeto sem faturamento no cadastro — só o repasse foi lançado.', 'ok');
      if (depois) depois();
      return;
    }
    /* Especialidade de grupo (GHC-HGB): o faturamento é negociado em
       valor GLOBAL com o hospital, não por especialidade. Lançar a
       produtividade da anestesia pergunta o valor do grupo inteiro. */
    const grupo = c.grupo_faturamento || null;
    const irmaos = grupo ? S.projetosDoGrupo(grupo) : [centro];
    const pv = S.previsaoDe(centro, comp);
    const globalAtual = grupo
      ? Math.round(irmaos.reduce(function (t, id) {
          const p = S.previsaoDe(id, comp); return t + (p ? p.faturamento : 0); }, 0) * 100) / 100
      : (pv ? pv.faturamento : 0);
    const sugerido = (pv && pv.faturamento) || c.prev_faturamento || 0;
    const prodDoGrupo = grupo
      ? irmaos.reduce(function (t, id) {
          return t + S.fechamentosVivosDe(id, comp)
            .reduce(function (x, l) { return x + (l.valor || 0); }, 0); }, 0)
      : valorRepasse;
    ERP.app.modal({
      aoFechar: depois || null,
      titulo: 'Valor a faturar · ' + (grupo || c.curto || c.nome) + ' · ' + U.fComp(comp),
      fecharTxt: 'Depois',
      corpo:
        (grupo
          ? '<div class="aviso-linha">O ' + U.esc(grupo) + ' sai em <b>nota única</b> para ' +
            irmaos.length + ' especialidades, mas o valor é informado <b>por especialidade</b>: some-se o ' +
            'desta ao das outras para formar o faturamento do grupo.</div>'
          : '') +
        '<div class="ajuda">Produtividade lançada: ' + U.brl(valorRepasse) + ' de repasse aos médicos' +
          (grupo && prodDoGrupo > valorRepasse
            ? ' (' + U.brl(prodDoGrupo) + ' somando as especialidades do grupo já lançadas)' : '') + '. ' +
          'Informe quanto vai ser faturado nesta competência — o financeiro passa a trabalhar com ' +
          'esse número (status "valor confirmado", bem mais firme que a previsão) e ele já entra no contas a receber ' +
          'esperando só a NF.</div>' +
        '<label>Valor a faturar' + (grupo ? ' desta especialidade' : '') + ' (R$)</label>' +
        '<input class="num" id="pr-fat-valor" inputmode="decimal" value="' + U.num(sugerido) + '">' +
        (globalAtual ? '<div class="ajuda">' +
          (grupo ? 'Já confirmado no grupo neste mês: ' + U.brl(globalAtual) + ' (somando as especialidades).'
                 : 'Previsão atual do mês: ' + U.brl(globalAtual) + '.') + '</div>' : '') +
        '<label>Observação <span class="sub">(obrigatória para "Sem faturamento")</span></label>' +
        '<input id="pr-fat-obs" placeholder="glosa, mês parcial, acordo… ou por que não fatura">',
      /* "Confirmar valor" e nada mais: aqui não se fatura nada, e o
         botão antigo dava a entender que sim. */
      acoes: [{ txt: 'Sem faturamento', cls: 'btn-sm', fn: function () {
        /* Setor que é pago e não fatura no mês (há vários no GHC). O
           motivo é a observação — sem ela, daqui a três meses "sem
           faturamento" não se distingue de esquecimento. */
        const r = S.semFaturamentoDaProdutividade(centro, comp, U.val('pr-fat-obs'));
        if (r.erro) {
          U.el('pr-fat-obs').focus();
          return ERP.app.aviso(r.erro + (/Diga por que/.test(r.erro) ? ' Escreva no campo Observação.' : ''), 'erro');
        }
        ERP.app.fecharModal();
        ERP.app.atualizarContadores();
        ERP.app.aviso((c.curto || '') + ' marcado sem faturamento em ' + U.fComp(comp) +
          (grupo ? ' — não entra na nota única do grupo.' : '.'), 'ok');
      } }, { txt: 'Confirmar valor', cls: 'btn-aprovar', fn: function () {
        const valor = U.parseValor(U.val('pr-fat-valor'));
        /* Valor desta especialidade: as do grupo somam para formar o
           faturamento do HGB, que sai em nota única. */
        const r = S.confirmarFaturamentoProdutividade({
          centro: centro, competencia: comp, faturamento: valor,
          produtividade: valorRepasse, observacao: U.val('pr-fat-obs'), lote: lote ? lote.id : null
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.contas.render();
        ERP.app.atualizarContadores();
        ERP.app.aviso('Faturamento de ' + U.brl(r.previsao.faturamento) + ' confirmado' +
          (grupo ? ' para ' + (c.curto || '') + ' — entra na nota única do ' + grupo + '.'
                 : ' — já está no contas a receber esperando a NF.'), 'ok');
      } }]
    });
  }

  /* v135: esta funcao ERA a unica que conhecia projeto de dia fixo
     de recebimento, e por isso dava uma resposta que o resto do
     sistema nao dava. A regra mudou de casa para o store, onde todo
     mundo le dela; aqui ficou so o nome. */
  function venctoSugerido(comp, centroId) {
    /* v355: a data prevista do recebimento que a diretoria digitou vale
       mais que a regra do prazo — o repasse nasce nela. */
    if (comp && centroId && S.situacaoDatasFaturamento) {
      const sit = S.situacaoDatasFaturamento(centroId, comp);
      if (sit.recebimento_informado && sit.recebimento) return sit.recebimento;
    }
    return S.vencimentoPrevistoDe(comp, centroId);
  }
  /* O texto acompanha a mesma regra da data: se os dois nao sairem
     do mesmo lugar, a tela explica um criterio e aplica outro. */
  function textoVencto(centroId) {
    return S.origemDoPrazo(centroId).texto;
  }
  /* `ref_projeto` existe no formato de procedimentos: projeto +
     especialidade, porque o mesmo projeto manda um arquivo por
     especialidade. Nos arquivos de plantão não existe e nada muda. */
  const refPadrao = L => 'FECH-' + txt(L.ref_projeto || L.projeto).toUpperCase() + '-' + L.competencia;

  /* ── geração em lote ────────────────────────────────────
     Quando parte do arquivo já foi lançada, o sistema PERGUNTA: é
     fechamento complementar (entra de novo e será pago de novo) ou é o
     mesmo arquivo reimportado por engano (os repetidos ficam de fora)?
     Deixar automático transformaria uma reimportação acidental em
     pagamento em dobro. */
  /* Bloqueio de pagamento marcado ANTES de gerar os lançamentos:
     contrato não assinado, check-in não confirmado. O lançamento é
     criado do mesmo jeito (o custo existe), mas fica fora da remessa
     até alguém liberar. */
  const bloqueiosPre = {};
  const motivosPre = {};
  /* Dados bancários digitados na prévia, por médico. Valem no
     `garantirCredor`, na hora de gerar — antes disso não existe
     cadastro para gravar neles (o médico novo nasce ali). */
  const bancariosPre = {};

  let complementar = null;   // null = ainda não perguntado nesta importação; 'substituir' | true | false
  /* Resposta à pergunta dos médicos com valor ZERADO: null = ainda não
     perguntado nesta geração; true = lançar os outros e deixar esses
     de fora. Vale para UMA geração, como `complementar`. */
  let zerosAceitos = null;
  const valorZerado = function (m) { return !(m.valor > 0.004); };

  /* ── MÉDICO COM VALOR ZERADO: PERGUNTA ANTES, NO MEIO DA TELA ──

     Antes o título zerado era recusado um por um, e o único sinal era
     o aviso vermelho do canto, que some em segundos; a prévia ficava
     inteira na tela e parecia que nada tinha sido lançado. Valor zero
     no arquivo quase sempre é erro do arquivo — então a pergunta vem
     antes de gravar qualquer coisa: lançar os outros, ou voltar e
     corrigir o arquivo. */
  function perguntarZerados(zerados, total) {
    const todos = zerados.length === total;
    ERP.app.modal({
      titulo: zerados.length === 1 ? '1 médico está com valor zerado'
        : zerados.length + ' médicos estão com valor zerado',
      fecharTxt: 'Cancelar e corrigir o arquivo',
      corpo:
        '<div class="aviso" style="border-left-color:var(--red)">' +
          (todos ? '<b>Nenhum médico deste arquivo tem valor a receber.</b> Não há o que lançar — confira o arquivo.'
                 : 'Estes médicos vieram <b>sem valor</b> no arquivo. Se lançar agora, eles <b>ficam de fora</b> ' +
                   'deste fechamento; ' + (total - zerados.length === 1 ? 'o outro é lançado'
                   : 'os outros ' + (total - zerados.length) + ' são lançados') + ' normalmente.') +
        '</div>' +
        '<table id="pr-zerados"><thead><tr><th>Médico</th><th class="num">' +
          vocDoArquivo(lote).Plur + '</th><th class="num">Valor</th></tr></thead><tbody>' +
          zerados.map(function (m) {
            return '<tr><td class="desc">' + U.esc(m.medico) + (m.classe === 'coordenacao' ? ' <span class="sub">coordenação</span>' : '') +
              '</td><td class="num">' + (m.plantoes || 0) + '</td><td class="num erro">' + U.brl(m.valor || 0) + '</td></tr>';
          }).join('') + '</tbody></table>' +
        '<div class="ajuda">Para incluir esses médicos depois, corrija o arquivo e importe de novo como ' +
          '<b>complemento</b>.</div>',
      acoes: todos ? [] : [{ txt: 'Lançar sem esses médicos', cls: 'btn-aprovar', fn: function () {
        zerosAceitos = true;
        ERP.app.fecharModal();
        gerar();
      } }]
    });
  }

  /* O RESULTADO FICA NO MEIO DA TELA, deu certo ou não. Com algo
     lançado, a prévia sai (não há o que lançar duas vezes); com nada
     lançado, ela fica para corrigir. */
  function mostrarResultado(r) {
    const algum = r.feitos > 0;
    ERP.app.modal({
      titulo: !algum ? 'Nada foi lançado' : r.erros.length ? 'Lançamento realizado — com pendências' : 'Lançamento realizado',
      fecharTxt: r.fila.length ? 'Continuar' : 'OK',
      aoFechar: r.seguir,
      corpo:
        '<div class="lancamento-ok" id="pr-lancado">' +
        '<div class="resumo-linha"><span>Projeto</span><span class="v">' + U.esc(r.projeto) + '</span></div>' +
        (r.porMes
          ? '<div class="resumo-linha"><span>Pagamento na competência</span><span class="v">' + U.fComp(r.comp) + '</span></div>' +
            Object.keys(r.porMes).sort().map(function (c) {
              return '<div class="resumo-linha"><span>Custo de ' + U.fComp(c) + '</span><span class="v">' + U.brl(r.porMes[c]) + '</span></div>';
            }).join('')
          : '<div class="resumo-linha"><span>Competência</span><span class="v">' + U.fComp(r.comp) + '</span></div>') +
        '<div class="resumo-linha"><span>Lançamentos</span><span class="v">' + r.feitos + '</span></div>' +
        '<div class="resumo-linha"><span>Valor do repasse</span><span class="v">' + U.brl(r.valor) + '</span></div>' +
        (r.bloqueados ? '<div class="resumo-linha"><span>Com pagamento bloqueado</span><span class="v erro">' +
          r.bloqueados + '</span></div>' : '') +
        (r.zerados.length ? '<div class="resumo-linha"><span>Ficaram de fora (valor zerado)</span><span class="v erro">' +
          r.zerados.length + '</span></div><div class="ajuda">' +
          r.zerados.map(function (m) { return U.esc(m.medico); }).join(' · ') + '</div>' : '') +
        (r.erros.length
          ? '<div class="aviso" style="border-left-color:var(--red);margin-top:8px"><b>' +
            (r.erros.length === 1 ? '1 problema' : r.erros.length + ' problemas') + ':</b>' +
            '<ul class="pr-erros">' + r.erros.slice(0, 15).map(function (e) { return '<li>' + U.esc(e) + '</li>'; }).join('') +
            (r.erros.length > 15 ? '<li>e mais ' + (r.erros.length - 15) + '</li>' : '') + '</ul>' +
            (algum ? 'O que foi lançado está na aba de lançamentos. Para lançar o que faltou, corrija e importe ' +
                     'o arquivo de novo — os já lançados são reconhecidos e ficam de fora.'
                   : 'A prévia continua na tela para corrigir e lançar de novo.') + '</div>'
          : '') +
        (r.herdadas ? '<div class="resumo-linha"><span>NF mantida do fechamento substituído</span><span class="v">' +
          r.herdadas.n + ' médico(s)</span></div>' +
          (r.herdadas.valor_mudou.length ? '<div class="aviso" style="margin-top:4px"><b>Valor mudou — confira se a NF ainda vale:</b> ' +
            r.herdadas.valor_mudou.map(U.esc).join(' · ') + '</div>' : '') : '') +
        (r.complementares ? '<div class="ajuda">' + r.complementares + ' como complemento de fechamento já lançado.</div>' : '') +
        (r.repetidos ? '<div class="ajuda">' + r.repetidos + ' já existiam e foram ignorados.</div>' : '') +
        (r.novos || r.atualizados ? '<div class="ajuda">' +
          (r.novos ? r.novos + ' médico(s) cadastrado(s)' : '') + (r.novos && r.atualizados ? ' e ' : '') +
          (r.atualizados ? r.atualizados + ' atualizado(s) com dados bancários' : '') + '.</div>' : '') +
        (algum ? '<div class="ajuda">Os lançamentos estão em Financeiro › Contas a pagar' +
          (r.fila.length ? '. Em seguida: ' + (r.loteFeito ? 'o valor a faturar' : '') +
            (r.loteFeito && r.divergencias ? ' e ' : '') +
            (r.divergencias ? 'as divergências de cadastro' : '') : '') + '.</div>' : '') +
        '</div>'
    });
  }

  function gerar() {
    if (lote && lote.tarifa_do_projeto) gravarTarifasNoProjeto(lote, U.val('pr-centro'));
    const L = lote;
    /* ── QUEM FECHA A PRODUTIVIDADE PODE GERAR O FECHAMENTO ──

       A funcionária que lança a produtividade esbarrava em "Seu
       perfil não lança contas a pagar" e não conseguia fechar mês
       nenhum. A mensagem está certa sobre o perfil e errada sobre a
       ação: fechar a produtividade não é lançar um título avulso no
       contas a pagar — é registrar o repasse que ela acabou de
       conferir, e o pagamento ainda depende da liberação dela e do
       financeiro depois.

       O sistema já tem a válvula para isso (`_interno`, usada pelo
       comprador, que gera previsão sem ter `lancar`). O que faltava
       era usá-la aqui, conferindo ANTES a permissão que de fato
       corresponde: fechar a produtividade. */
    if (!S.podeMover('produtividade') && !S.pode('lancar')) {
      return ERP.app.aviso('Seu perfil não fecha a produtividade do mês.', 'erro');
    }
    const zerados = porMedico(L).filter(valorZerado);
    if (zerados.length && zerosAceitos !== true) return perguntarZerados(zerados, porMedico(L).length);
    /* A CHAVE AQUI TEM DE SER A MESMA QUE É GRAVADA.

       A v162 pôs a classe na referência do título (plantão e
       coordenação são dois títulos), e esta conferência ficou
       procurando a chave antiga, sem classe — que nunca existiu no
       banco. Resultado: nenhum médico era reconhecido como "já
       lançado", a pergunta sobre substituir o fechamento anterior
       não aparecia, e reimportar um arquivo CORRIGIDO não fazia
       nada — cada médico era recusado um por um como duplicado, com
       o aviso "N já existiam e foram ignorados", sem oferecer o
       caminho de substituir. */
    const jaLancados = porMedico(L).filter(function (m) {
      return S.refJaUsada([refPadrao(L), m.medico, m.classe].join('|'));
    });
    /* ── O CABEÇALHO ÓRFÃO TAMBÉM PRECISA DA PERGUNTA ──────

       Fechamento gravado sem os títulos (ver `fechamentosSemTitulos`)
       não é reconhecido por `jaLancados`: não há título para achar.
       Sem isto, reimportar o arquivo criaria um segundo cabeçalho ao
       lado do primeiro — dois lançamentos para a mesma competência,
       um vazio — e ninguém ofereceria o caminho de substituir, que é
       o certo aqui. */
    const centroPre = U.val('pr-centro'), compPre = U.val('pr-comp');
    if (centroPre && S.projetoVisivelProdutividade && !S.projetoVisivelProdutividade(centroPre)) {
      return ERP.app.aviso('Este projeto não está entre os seus.', 'erro');
    }
    const orfaos = (centroPre && compPre) ? S.fechamentosSemTitulos(centroPre, compPre) : [];
    if ((jaLancados.length || orfaos.length) && complementar === null) {
      const centroAtual = centroPre, compAtual = compPre;
      const vivos = centroAtual && compAtual ? S.fechamentosVivosDe(centroAtual, compAtual) : [];
      const valorVivo = vivos.reduce(function (s2, l) { return s2 + (l.valor || 0); }, 0);
      const medicosVivos = vivos.reduce(function (s2, l) { return s2 + (l.medicos || 0); }, 0);
      return ERP.app.modal({
        titulo: 'Já existe fechamento desta competência neste projeto',
        fecharTxt: 'Cancelar',
        corpo:
          '<div class="resumo-linha"><span>Já lançado</span><span class="v">' + medicosVivos +
            ' médico(s) · ' + U.brl(valorVivo) + '</span></div>' +
          '<div class="resumo-linha"><span>Neste arquivo</span><span class="v">' + porMedico(L).length +
            ' médico(s) · ' + U.brl(porMedico(L).reduce(function (s2, m) { return s2 + m.valor; }, 0)) +
            '</span></div>' +
          (orfaos.length
            ? '<div class="aviso" style="border-left-color:var(--red)"><b>' + orfaos.length +
              ' lançamento(s) desta competência estão no banco só pelo cabeçalho</b>, sem os ' +
              'médicos dentro — foi o que aconteceu com os fechamentos lançados antes da ' +
              'correção de permissão. <b>Substituir</b> é o caminho: cancela o cabeçalho vazio e ' +
              'lança este arquivo inteiro.</div>'
            : '') +
          '<div class="ajuda">' + jaLancados.length + ' médico(s) aparecem nos dois: ' +
            jaLancados.slice(0, 8).map(function (m) { return U.esc(m.medico); }).join(' · ') +
            (jaLancados.length > 8 ? ' · e mais ' + (jaLancados.length - 8) : '') + '</div>' +
          '<div class="ajuda"><b>Substituir</b> é o caso comum: o arquivo novo passa a valer inteiro. ' +
            'Quem saiu da lista deixa de receber, e quem teve o valor corrigido recebe o novo. Os ' +
            'lançamentos anteriores são cancelados e ficam no histórico.</div>' +
          '<div class="ajuda">Use <b>complemento</b> só quando o arquivo traz o que FALTOU (plantão que ' +
            'entrou depois): ali os valores se somam.</div>' +
          '<div class="ajuda"><b>Atualizar</b> é para o fechamento que já teve pagamento: compara médico a ' +
            'médico e mexe só no que mudou — quem não estava entra, quem teve o valor corrigido fica com o ' +
            'valor do arquivo (se o que já recebeu cobre o novo valor, fica pago; se recebeu MAIS, a diferença vira ' +
            'pago a mais aguardando devolução), quem é igual não muda, e quem saiu do arquivo é cancelado — ou, se ' +
            'já recebeu, fica com valor zero e o que recebeu aguardando devolução. Nada do que foi pago é desfeito.</div>',
        acoes: [
          { txt: 'Atualizar (mantém o que foi pago)', cls: 'btn-sm', fn: function () {
            complementar = 'atualizar'; ERP.app.fecharModal(); gerar(); } },
          { txt: 'Já foi lançado — pular repetidos', cls: 'btn-sm', fn: function () {
            complementar = false; ERP.app.fecharModal(); gerar(); } },
          { txt: 'É complemento — somar', cls: 'btn-sm', fn: function () {
            complementar = true; ERP.app.fecharModal(); gerar(); } },
          { txt: 'Substituir o fechamento anterior', cls: 'btn-aprovar', fn: function () {
            const r = S.substituirFechamento(centroAtual, compAtual,
              'novo arquivo ' + L.arquivo + ' lançado por ' + S.usuario().nome);
            if (ERP.app.erroDoRetorno(r)) return;
            complementar = false;   // depois de cancelar, nada mais é repetido
            ERP.app.fecharModal();
            ERP.app.aviso(r.cancelados + ' fechamento(s) anterior(es) cancelado(s). Lançando o novo…', 'ok');
            gerar();
          } }
        ]
      });
    }
    const centro = U.val('pr-centro');
    if (!centro) { ERP.app.aviso('Escolha o centro de custo do projeto.', 'erro'); return; }
    if (S.projetoVisivelProdutividade && !S.projetoVisivelProdutividade(centro)) {
      ERP.app.aviso('Este projeto não está entre os seus.', 'erro'); return;
    }
    /* A COMPETÊNCIA É OBRIGATÓRIA NA HORA DE GERAR, não na de ler.
       Sem este corte, o arquivo cuja data o sistema não reconheceu
       geraria o fechamento com competência vazia — e títulos sem
       competência não aparecem em relatório nenhum. */
    if (!U.val('pr-comp')) {
      ERP.app.aviso('Escolha a competência deste fechamento antes de gerar.', 'erro');
      const campo = U.el('pr-comp'); if (campo) campo.focus();
      return;
    }
    const comp = U.val('pr-comp'), venc = U.val('pr-venc'),
          conta = U.val('pr-conta'), doc = U.val('pr-doc');
    /* v383: arquivo de vários meses, com a marcação ligada */
    const multi = !!(L.multi && U.el('pr-multi') && U.el('pr-multi').checked);
    if (multi && L.multi_erro) {
      ERP.app.aviso('A conta por mês não fecha com a aba de pagamento — corrija o arquivo antes de lançar.', 'erro');
      return;
    }
    if (multi && comp !== L.competencias[L.competencias.length - 1]) {
      ERP.app.aviso('Num arquivo de vários meses, o pagamento sai na última competência (' +
        U.fComp(L.competencias[L.competencias.length - 1]) + '). Ajuste a competência ou desmarque a opção.', 'erro');
      return;
    }
    if (multi && complementar === 'atualizar') {
      ERP.app.aviso('Arquivo de vários meses não atualiza um fechamento existente: cancele o anterior e lance de novo.', 'erro');
      return;
    }
    const partesDe = function (m) {
      return (L.competencias || []).filter(function (c) { return m.partes && m.partes[c]; })
        .map(function (c) { return { comp: c, valor: m.partes[c] }; });
    };

    let feitos = 0, repetidos = 0, erros = [];
    const tituloIds = [];
    /* v289: modo ATUALIZAR — corrige os que existem, e só os que
       faltam passam pelo laço de criação, entrando no fechamento que
       já está lá. */
    let soEstes = null, loteAlvo = null;
    const atualizacao = { corrigidos: [], iguais: 0, quitados: 0, tirados: [], ficaram: [], recusas: [] };
    if (complementar === 'atualizar') {
      const vivos = S.fechamentosVivosDe(centro, comp);
      loteAlvo = vivos.length ? vivos[0].id : null;
      const idsVivos = [];
      vivos.forEach(function (l) { (l.titulo_ids || []).forEach(function (id) { if (idsVivos.indexOf(id) < 0) idsVivos.push(id); }); });
      const titulosVivos = idsVivos.map(function (id) { return S.st.titulos.find(function (x) { return x.id === id; }); }).filter(function (t) {
        return t && S.todasParcelas().some(function (p) {
          return p.titulo_id === t.id && ['cancelado', 'substituido'].indexOf(p.status) < 0;
        });
      });
      const usados = {};
      soEstes = {};
      const motivo = 'arquivo corrigido ' + L.arquivo + ' (' + S.usuario().nome + ')';
      porMedico(L).forEach(function (m) {
        if (valorZerado(m)) return;
        const refBase = [refPadrao(L), m.medico, m.classe].join('|');
        const deles = titulosVivos.filter(function (t) {
          return t.origem_ref === refBase || String(t.origem_ref || '').indexOf(refBase + '|c') === 0;
        });
        if (!deles.length) { soEstes[chaveNome(m.medico) + '|' + m.classe] = true; return; }
        deles.forEach(function (t) { usados[t.id] = true; });
        if (deles.length > 1) {
          atualizacao.recusas.push(m.medico + ': tem ' + deles.length + ' lançamentos (complementos) — ajuste à mão');
          return;
        }
        const r = S.corrigirValorProdutividade(deles[0].id, m.valor, motivo, m.itens);
        if (r.erro) atualizacao.recusas.push(m.medico + ': ' + r.erro);
        else if (r.igual) atualizacao.iguais++;
        else {
          atualizacao.corrigidos.push({ medico: m.medico, de: r.de, para: r.para, pago: r.pago,
            quitado: r.quitado && !r.pagoAMais, pagoAMais: r.pagoAMais });
          if (r.quitado) atualizacao.quitados++;
        }
      });
      titulosVivos.forEach(function (t) {
        if (usados[t.id]) return;
        const nome = (D.credor(t.credor) || {}).nome || t.descricao;
        const r = S.tirarDoFechamento(t.id, motivo);
        if (r.ok) atualizacao.tirados.push(nome);
        else if (r.pago) {
          /* v290: saiu do arquivo mas já recebeu — não era devido. O
             valor dele vai a zero e o que recebeu vira pago a mais
             aguardando devolução. */
          const rz = S.corrigirValorProdutividade(t.id, 0, motivo + ' — fora do arquivo corrigido');
          if (rz.erro) atualizacao.recusas.push(nome + ': ' + rz.erro);
          else if (rz.igual) atualizacao.iguais++;
          else atualizacao.corrigidos.push({ medico: nome, de: rz.de, para: 0, pago: rz.pago, quitado: false, pagoAMais: rz.pagoAMais });
        }
        else atualizacao.recusas.push(nome + ': ' + r.erro);
      });
    }
    const paresGerados = [];   // médico → título, para aplicar os bloqueios marcados
    const custoPorMes = {}, medicosPorMes = {};   // v383: arquivo de vários meses
    let valorLote = 0;
    let brutoLote = 0;   // v215: a produtividade inteira dos que entraram (custo do Resultado)
    let complementares = 0;
    novos = 0; atualizados = 0; divergencias = []; errosBancarios = [];
    docsRepetidosNoArquivo = docsRepetidos(L);
    loteEmGeracao = L;
    porMedico(L).forEach(function (m) {
      /* Zerado e aceito como "fica de fora": nem cadastro, nem título. */
      if (valorZerado(m)) return;
      if (soEstes && !soEstes[chaveNome(m.medico) + '|' + m.classe]) return;   // v289: já existia, foi corrigido acima
      const pg = L.pagto[chaveNome(m.medico)] || {};
      const credor = garantirCredor(m, pg);
      /* Fechamento COMPLEMENTAR do mesmo médico/projeto/competência é
         legítimo (plantão lançado depois, acerto). A chave ganha um
         sufixo quando já existe lançamento vivo daquele médico naquela
         competência — antes o sistema descartava com "já existia" e o
         médico ficava sem receber a diferença. */
      /* A CLASSE ENTRA NA CHAVE. Sem ela, o segundo título do mesmo
         médico (a coordenação) seria visto como repetição do
         primeiro e descartado com "já existia" — o coordenador
         receberia os plantões e perderia a coordenação, calado. */
      const refBase = [refPadrao(L), m.medico, m.classe].join('|');
      const ref = (S.refJaUsada(refBase) && (complementar === true || complementar === 'atualizar'))
        ? refBase + '|c' + S.proximoComplemento(refBase) : refBase;
      /* O REGIME VEM DO CADASTRO, que `garantirCredor` acabou de
         acertar — não da planilha. É a mesma fonte que a tela de
         Cadastros edita, então corrigir lá vale para o mês que vem
         sem depender de a planilha mudar. */
      const regime = S.regimeDoCredor(credor);
      const exigeNota = S.regimeExigeNota(regime);
      const r = S.criarTitulo({
        /* A permissão conferida foi a de fechar produtividade, logo
           acima — não a de lançar título avulso. */
        _interno: true,
        descricao: m.classe === 'coordenacao'
          ? 'Coordenação médica ' + U.fComp(comp)
          : UNIDADE_DO_FORMATO[L.formato]
            ? (L.formato === 'equipe' ? 'Produtividade da equipe ' : 'Produtividade médica ') +
              (multi ? U.fComp(L.competencias[0]) + ' a ' + U.fComp(comp) : U.fComp(comp)) + ' — ' + m.plantoes + ' ' +
              (m.plantoes > 1 ? vocDoArquivo(L).plur : vocDoArquivo(L).sing) +
              (L.especialidade ? ' · ' + L.especialidade : '')
            : 'Produtividade médica ' + U.fComp(comp) + ' — ' + m.plantoes +
              (m.plantoes > 1 ? ' plantões · ' : ' plantão · ') + hhmm(m.minutos),
        /* O CAMPO DE NF NASCE VAZIO, inclusive para o PJ.

           Antes ia aqui o número do FECHAMENTO ("FECH-HPM-2026-09"),
           igual para os vinte médicos do lote. Era o mesmo campo que
           a tela chama de "Número da NF" — então todo título de
           produtividade já nascia parecendo ter nota, e não havia
           como distinguir o que tinha nota do que não tinha.

           O número do fechamento não se perdeu: continua na
           `origem_ref` (que é o que impede o mesmo fechamento de
           entrar duas vezes) e na observação do título, visível no
           "Ver" do contas a pagar. O que ele deixa de ocupar é o
           campo da nota, que agora fica livre para o que ele diz
           ser — a nota do médico, quando chegar. */
        documento: '', tipo_titulo: 'medicao', credor: credor,
        /* NASCE MARCADO "SEM NF", e isso é o fato: não há nota
           nenhuma no momento do fechamento, para PJ nem para SCP.

           É também o que o lançamento exige — número do título ou a
           marcação, nunca os dois em branco. A marcação cai sozinha
           quando a nota é informada, e quem a mantém fora do alerta
           de "pago sem NF" é a dispensa, não ela: SCP fica de fora
           porque está dispensado, e o PJ fica dentro, que é o
           ponto. */
        sem_nf: true,
        /* Dispensa é o avesso de exigir, e é o que o resto do
           sistema já consulta (alerta de pago sem NF, filtros,
           relatórios). SCP, "outro" e não classificado nascem
           dispensados; PJ nasce devendo a nota. */
        nf_dispensada: !exigeNota,
        conta: conta, centro: centro, emissao: U.hoje(),
        origem: 'produtividade', origem_ref: ref,
        itens: m.itens,
        obs: 'Fechamento ' + L.arquivo + ' · período ' + L.periodo
      }, [{ num: 1, venc: venc, comp: comp, valor: m.valor,
            comp_partes: multi && !m.vista && !m.desconto_nf ? partesDe(m) : undefined }]);
      if (r.ok) {
        feitos++; tituloIds.push(r.titulo.id); valorLote += r.titulo.valor_total;
        if (multi) {
          (L.competencias || []).forEach(function (c) {
            const v = (m.partes && m.partes[c]) || 0;
            if (!v) return;
            custoPorMes[c] = Math.round(((custoPorMes[c] || 0) + v) * 100) / 100;
            medicosPorMes[c] = (medicosPorMes[c] || 0) + 1;
          });
        }
        brutoLote += multi ? ((m.partes && m.partes[comp]) || 0) : (m.valor_produtividade != null ? m.valor_produtividade : m.valor);
        paresGerados.push({ chave: chaveNome(m.medico), titulo_id: r.titulo.id });
        if (ref !== refBase) complementares++;
      } else if (r.duplicado) repetidos++;
      else erros.push(m.medico + ': ' + r.erro);
    });
    let loteFeito = null, bloqueadosFeitos = 0;
    if (tituloIds.length && loteAlvo) {
      const ri = S.incluirNoFechamento(loteAlvo, tituloIds, 'arquivo corrigido ' + L.arquivo);
      if (ri.erro) erros.push(ri.erro);
      Object.keys(bloqueiosPre).forEach(function (k) {
        const par = paresGerados.find(function (x) { return x.chave === k; });
        if (!par) return;
        const rb = S.bloquearPagamentoMedico(loteAlvo, { titulo_id: par.titulo_id, motivo: motivosPre[k] || '' });
        if (rb.ok) bloqueadosFeitos++;
      });
    } else if (tituloIds.length) {
      /* Quem recebeu tudo à vista não gera título, mas a produtividade
         dele é custo do projeto do mesmo jeito. */
      const semDesc = (function () { const x = L.vista, y = L.desconto; L.vista = {}; L.desconto = {};
        const l = porMedico(L); L.vista = x; L.desconto = y; return l; })();
      const quitados = descontarAVista(L, semDesc).quitados;
      quitados.forEach(function (m) { brutoLote += (m.valor_produtividade != null ? m.valor_produtividade : 0); });
      const achados = achadosVista(L, centro, comp);
      const lotReg = S.registrarLoteProdutividade({
        centro: centro, competencia: comp, arquivo: L.arquivo, periodo: L.periodo,
        titulo_ids: tituloIds, medicos: tituloIds.length, valor: valorLote,
        valor_produtividade: Math.round(brutoLote * 100) / 100,
        vista_total: L.vista_total || 0, desconto_total: L.desconto_total || 0,
        /* v268: quem recebeu tudo à vista fica no fechamento (lista,
           total e relatório), sem gerar título. */
        vista_quitados: quitados.map(function (m) {
          return { medico: m.medico, valor: m.valor_produtividade != null ? m.valor_produtividade : (m.vista || 0), vista: m.vista || 0 };
        }),
        vista_identificada: achados.map(function (a) {
          return { medico: a.medico, valor_planilha: a.planilha, pagamentos: a.pagamentos };
        })
      });
      /* Aplica os bloqueios marcados na conferência, antes de qualquer
         pagamento ser solicitado. */
      const loteId = (lotReg.lote || lotReg).id;
      /* v383: cada outro mês do arquivo vira um lote de CUSTO, ligado a
         este — o resultado de julho e de agosto enxerga o que é deles,
         e o pagamento continua um só, neste lote. */
      if (multi && loteId) {
        const principal = S.lotesProdutividade().find(function (x) { return x.id === loteId; }) || lotReg.lote || lotReg;
        if (principal) principal.competencias = L.competencias.slice();
        L.competencias.forEach(function (c) {
          if (c === comp || !custoPorMes[c]) return;
          const rl = S.registrarLoteProdutividade({
            centro: centro, competencia: c, arquivo: L.arquivo, periodo: L.periodo, parte_de: loteId,
            titulo_ids: [], medicos: medicosPorMes[c] || 0, valor: custoPorMes[c], valor_produtividade: custoPorMes[c],
            competencias: L.competencias
          });
          if (rl.erro) erros.push(U.fComp(c) + ': ' + rl.erro);
        });
      }
      let bloqueados = 0;
      Object.keys(bloqueiosPre).forEach(function (k) {
        const par = paresGerados.find(function (x) { return x.chave === k; });
        if (!par) return;
        const rb = S.bloquearPagamentoMedico(loteId, { titulo_id: par.titulo_id, motivo: motivosPre[k] || '' });
        if (rb.ok) bloqueados++;
      });
      bloqueadosFeitos = bloqueados;
      /* Fechou a produtividade: é aqui que a responsável informa quanto
         vai ser faturado do projeto. Esse número vale mais que a
         estimativa — vai pro contas a receber com status próprio. A
         pergunta entra na FILA de janelas, lá embaixo — antes ela abria
         por cima da janela de divergências e a escondia. */
      loteFeito = lotReg;
      /* v355: a data do repasse lançada leva (ou não) a do recebimento. */
      if (venc) {
        const al = S.alinharRecebimentoComRepasse(centro, comp, venc, fatJunto('pr'));
        if (al.recebimento) ERP.app.aviso('Data prevista do recebimento passou para ' + U.fData(venc) + ', junto com o repasse.', 'ok');
      }
    }

    /* v341: a NF que já estava anexada ao médico no fechamento
       substituído passa para o título novo dele. */
    let herdadas = null;
    if (tituloIds.length && S.herdarNotasDoFechamentoAnterior) {
      const rh = S.herdarNotasDoFechamentoAnterior(centro, comp, tituloIds);
      if (!rh.erro && rh.n) herdadas = rh;
    }

    /* v339: O PDF QUE GEROU O FECHAMENTO SOBE E FICA NOS TÍTULOS. Quem
       aprova abre o arquivo pelo título, pela aprovação ou pela lista
       de fechamentos. Se a subida falhar, os títulos ficam (já estão
       lançados) e o aviso diz como anexar depois. */
    if (L.arquivo_file && tituloIds.length && ERP.notasPagar && ERP.notasPagar.guardar) {
      const loteDoArq = loteFeito ? (loteFeito.lote || loteFeito).id : loteAlvo;
      const idsDoArq = tituloIds.slice();
      const arqOrig = L.arquivo_file;
      ERP.notasPagar.guardar(arqOrig, 'produtividade').then(function (g) {
        if (g.erro) {
          ERP.app.aviso('Os títulos foram lançados, mas o PDF do fechamento não subiu: ' + g.erro +
            ' Anexe pelo título (Contas a pagar › Nota fiscal › documentos).', 'erro');
          return;
        }
        const ra = S.anexarOrigemProdutividade(loteDoArq, idsDoArq, g.anexo);
        if (ra.erro) ERP.app.aviso('O PDF subiu, mas não ficou nos títulos: ' + ra.erro, 'erro');
      });
    }

    ERP.contas.render();
    ERP.app.atualizarContadores();
    atualizarAlerta();
    /* Recusa ao gravar dado bancário entra na mesma lista: calar
       isso faria o lançamento sair "com sucesso" e o médico seguir
       sem como receber. */
    errosBancarios.forEach(function (e) { erros.push(e); });

    /* ── AS JANELAS DO FIM, EM FILA ────────────────────────
       Eram três coisas abrindo ao mesmo tempo: o aviso do canto, a
       janela de divergências e, 0,4 s depois, a pergunta do
       faturamento — que abria POR CIMA das divergências e as fazia
       sumir sem ninguém ler. Agora uma abre quando a anterior fecha. */
    const fila = [];
    if (loteFeito) fila.push(function (seguir) { perguntarFaturamento(centro, comp, valorLote, loteFeito, seguir); });
    if (divergencias.length) fila.push(function (seguir) { avisarDivergencias(seguir); });
    const seguir = function () { const f = fila.shift(); if (f) f(seguir); };

    /* ── O RESULTADO NO MEIO DA TELA, E A TELA LIMPA ──────────

       O único sinal de que tinha dado certo era o aviso do canto,
       que some em segundos — e a prévia continuava ali, inteira, com
       o botão de gerar. Quem não viu o aviso ficava na dúvida e
       clicava de novo. Agora o resultado fica no centro até ser
       fechado — inclusive quando algo deu errado, que era justamente
       o caso em que só o aviso vermelho do canto aparecia —, e a
       prévia sai sempre que algo foi lançado. */
    const resumo = { projeto: L.projeto + (L.especialidade ? ' · ' + L.especialidade : ''),
      comp: comp, feitos: feitos, valor: valorLote, bloqueados: bloqueadosFeitos,
      complementares: complementares, repetidos: repetidos, novos: novos, atualizados: atualizados,
      zerados: zerados, erros: erros, fila: fila, seguir: seguir, loteFeito: !!loteFeito,
      divergencias: divergencias.length, herdadas: herdadas,
      porMes: multi ? custoPorMes : null };
    if (feitos > 0) {
      lote = null;
      mostrarFechar();
      alvoImport = null; desenharAlvo();
      Object.keys(bloqueiosPre).forEach(function (k) { delete bloqueiosPre[k]; });
      Object.keys(motivosPre).forEach(function (k) { delete motivosPre[k]; });
      Object.keys(bancariosPre).forEach(function (k) { delete bancariosPre[k]; });
      const saida = U.el('pr-saida');
      if (saida) {
        saida.innerHTML = '<div class="ajuda" style="margin:10px 0" id="pr-ultimo">Último lançamento: <b>' +
          U.esc(resumo.projeto) + ' · ' + U.fComp(comp) + '</b> — ' + feitos + ' lançamento(s), ' +
          U.brl(valorLote) + (erros.length ? ', com ' + erros.length + ' pendência(s)' : '') +
          '. Está na aba de lançamentos. Para lançar outro, escolha o arquivo acima.</div>';
      }
      /* v304: próxima parte do mesmo arquivo, com a mesma competência */
      if (partesPendentes.length) {
        const prox = partesPendentes.shift();
        prox.competencia = comp || prox.competencia;
        lote = prox; complementar = null; zerosAceitos = null;
        const anterior = saida ? saida.innerHTML : '';
        render();
        const s2 = U.el('pr-saida');
        if (s2 && anterior) s2.insertAdjacentHTML('afterbegin', anterior);
      }
    }
    if (complementar === 'atualizar') {
      const a = atualizacao;
      const mudou = feitos || a.corrigidos.length || a.tirados.length;
      if (mudou) { lote = null; mostrarFechar(); alvoImport = null; desenharAlvo(); }
      ERP.app.modal({
        titulo: 'Fechamento atualizado — ' + U.fComp(comp),
        fecharTxt: 'OK',
        corpo:
          (feitos ? '<div class="resumo-linha"><span>Incluído(s) no fechamento</span><span class="v">' + feitos +
            ' médico(s) · ' + U.brl(valorLote) + '</span></div>' : '') +
          (a.corrigidos.length ? '<div class="resumo-linha"><span>Valor corrigido</span><span class="v">' +
            a.corrigidos.length + ' médico(s)</span></div>' +
            '<div class="ajuda">' + a.corrigidos.map(function (c) {
              return U.esc(c.medico) + ': ' + U.brl(c.de) + ' → ' + U.brl(c.para) +
                (c.pago ? ' (já pago ' + U.brl(c.pago) + (c.pagoAMais ? ' — <b>pago a mais de ' + U.brl(c.pagoAMais) +
                  ', aguardando devolução</b>' : c.quitado ? ' — fica PAGO' : '') + ')' : '');
            }).join('<br>') + '</div>' : '') +
          '<div class="resumo-linha"><span>Sem mudança</span><span class="v">' + a.iguais + ' médico(s)</span></div>' +
          (a.tirados.length ? '<div class="resumo-linha"><span>Saíram do arquivo e foram cancelados</span><span class="v">' +
            a.tirados.length + '</span></div><div class="ajuda">' + a.tirados.map(U.esc).join(' · ') + '</div>' : '') +
          (a.corrigidos.some(function (c) { return c.pagoAMais; })
            ? '<div class="aviso">Quem recebeu mais do que o valor corrigido ficou com <b>pago a mais aguardando ' +
              'devolução</b> (Produtividade › Pagos a mais). Quando o dinheiro voltar, na Conciliação use ' +
              '"Buscar título" na entrada e escolha "Devolução".</div>' : '') +
          (a.recusas.concat(erros).length ? '<div class="aviso" style="border-left-color:var(--red)">' +
            a.recusas.concat(erros).map(U.esc).join('<br>') + '</div>' : '') +
          (feitos ? '<div class="ajuda">Quem foi pago por fora entra aberto no contas a pagar — a ' +
            'conciliação do extrato liga o pagamento a ele.</div>' : '')
      });
      ERP.contas.render(); ERP.app.atualizarContadores(); atualizarAlerta(); renderLotes && renderLotes();
    } else if (feitos > 0 || erros.length) mostrarResultado(resumo);
    else {
      ERP.app.aviso(repetidos ? repetidos + ' já existiam e foram ignorados — nada novo para lançar.'
        : 'Nada para lançar.', 'erro');
      seguir();
    }
    zerosAceitos = null;

    /* ── A RESPOSTA VALE PARA UMA GERAÇÃO, NÃO PARA A TELA ────

       "Substituir", "complemento" ou "pular repetidos" é uma decisão
       sobre ESTE fechamento. Ela só era esquecida quando um arquivo
       novo era lido — e o navegador não avisa nada quando a pessoa
       escolhe de novo o MESMO arquivo. Resultado medido: a diretora
       substituía um fechamento e, na importação seguinte, o sistema
       não perguntava nada, aplicava "pular repetidos" calado e dizia
       "0 lançamento(s) gerado(s), 36 já existiam e foram ignorados".

       Consumida a resposta, ela é esquecida; e o campo do arquivo é
       limpo, para que escolher o mesmo arquivo de novo seja lido de
       novo e a pergunta volte. */
    complementar = null;
    const campoArq = U.el('pr-arquivo');
    if (campoArq) campoArq.value = '';
  }

  /* O repasse sairia na chave antiga sem ninguém saber. */
  /* Qual campo do cadastro cada divergência conserta. O que não
     está aqui é aviso para conferir, não valor para copiar — e por
     isso não ganha botão. */
  const CAMPO_DA_DIVERGENCIA = {
    'CPF/CNPJ': 'documento',
    'chave PIX': 'pix',
    'regime (PJ/SCP)': 'regime'
  };

  /* A DECISÃO É DE QUEM CONFERE, COM DOIS BOTÕES QUE FECHAM.

     Antes: "Usar a do arquivo" no MEIO da tabela, que trocava e
     deixava a janela aberta, e embaixo — onde fica o "OK" de toda
     janela — "Manter o cadastro atual". Quem clicou no meio, viu a
     janela parada e clicou embaixo para fechar, achou que tinha
     confirmado o contrário do que fez (e quem só clicou embaixo
     manteve a chave velha sem perceber). Agora cada linha tem a
     caixa "trocar" e a decisão sai nos dois botões do rodapé, que
     fecham a janela. */
  function avisarDivergencias(depois) {
    const copiaveis = divergencias.map(function (d) { return !!CAMPO_DA_DIVERGENCIA[d.campo]; });
    const aplicar = function () {
      let n = 0;
      divergencias.forEach(function (d, ix) {
        const chk = document.querySelector('[data-div-usar="' + ix + '"]');
        if (!chk || !chk.checked) return;
        const c = D.credores.find(function (x) { return x.nome === d.medico; });
        const alvo = CAMPO_DA_DIVERGENCIA[d.campo];
        if (!c || !alvo) return;
        if (alvo === 'pix') {
          /* Chave nova leva o TIPO junto: chave aleatória gravada
             com o tipo "CPF" de antes é remessa recusada. */
          const r = S.informarDadosBancarios(c.id, { forma_pagamento: 'pix', pix: d.arquivo,
            tipo_chave: tipoDaChavePix(d.arquivo) });
          if (r.erro) { ERP.app.aviso(d.medico + ': ' + r.erro, 'erro'); return; }
        } else {
          c[alvo] = d.campo === 'regime (PJ/SCP)' ? S.regimeDeTexto(d.arquivo) : d.arquivo;
          S.logarCadastro('credor', c.id, 'trocou ' + d.campo + ' pela do arquivo',
            d.cadastro + ' → ' + d.arquivo);
        }
        n++;
      });
      return n;
    };
    ERP.app.modal({
      aoFechar: depois || null,
      titulo: divergencias.length + ' divergência(s) de cadastro',
      /* O "Fechar" padrão sai: com ele ao lado, eram três botões para
         duas respostas. Fechar pelo X ou Esc mantém o cadastro. */
      aoAbrir: function () { if (copiaveis.some(Boolean) && U.el('modal-fechar')) U.el('modal-fechar').style.display = 'none'; },
      corpo:
        '<div class="ajuda erro">O arquivo discorda do cadastro nestes pontos. Escolha qual vale — o ' +
        'repasse sai pelo que ficar no cadastro.</div>' +
        '<table><thead><tr><th>Médico</th><th>Campo</th><th>No cadastro</th><th>No arquivo</th>' +
        '<th>Trocar?</th></tr></thead><tbody>' +
        divergencias.map(function (d, ix) {
          return '<tr><td class="desc">' + U.esc(d.medico) + '</td>' +
            '<td>' + U.esc(d.campo) + '</td>' +
            '<td class="mono">' + U.esc(d.cadastro) + '</td>' +
            '<td class="mono">' + U.esc(d.arquivo) + '</td>' +
            /* SEM CAIXA no que não é um valor para copiar ("regime x
               documento" é aviso, não duas versões do mesmo campo). */
            '<td>' + (copiaveis[ix]
              ? '<input type="checkbox" data-div-usar="' + ix + '" checked style="width:auto" title="marcado: usa a do arquivo">'
              : '<span class="sub">confira o cadastro</span>') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        (copiaveis.some(Boolean)
          ? '<div class="ajuda">Desmarque a linha que deve continuar como está no cadastro.</div>' : ''),
      acoes: (copiaveis.some(Boolean) ? [
        { txt: 'Usar a do cadastro', cls: 'btn-sm', fn: function () {
          ERP.app.fecharModal();
          ERP.app.aviso('Mantido o cadastro — nada foi trocado.', 'ok');
        } },
        { txt: 'Usar a do arquivo', cls: 'btn-aprovar', fn: function () {
          const n = aplicar();
          ERP.app.fecharModal();
          ERP.app.aviso(n ? n + ' dado(s) trocado(s) pelo do arquivo — fica na trilha do cadastro.'
            : 'Nenhuma linha marcada — nada foi trocado.', 'ok');
        } }
      ] : [{ txt: 'Entendi', cls: 'btn-aprovar', fn: ERP.app.fecharModal }])
    });
  }

  /* O cadastro do médico vem do arquivo: a aba FINANCEIRO traz razão
     social, CRM, CPF/CNPJ e a chave PIX. Quem já existe é ATUALIZADO
     com o que faltava — é isso que faz a remessa sair sem retrabalho.
     A busca é por documento primeiro, depois por nome. */
  let novos = 0, atualizados = 0, divergencias = [];
  /* Recusa ao gravar o que foi digitado na prévia. Mora aqui, e
     não dentro do `gerar`, porque quem a produz é o
     `garantirCredor`; o `gerar` a junta às outras no fim. */
  let errosBancarios = [];

  /* ── O CPF SÓ IDENTIFICA SE FOR DA MESMA PESSOA (v174) ──

     O cadastro do médico era achado PRIMEIRO pelo CPF/CNPJ. No
     arquivo de radiologia de agosto, Alexandre e Elton vêm com o
     MESMO CPF: o primeiro criava o cadastro com ele, e o repasse do
     segundo caía no cadastro do primeiro — R$ 12.870,00 indo para o
     PIX de outro médico, sem aviso.

     Agora: CPF repetido entre nomes diferentes NO MESMO ARQUIVO não
     identifica ninguém (cada um vai pelo nome, e o CPF não é gravado
     em nenhum dos dois); e CPF que no cadastro é de OUTRA pessoa
     também não. "Outra pessoa" é primeiro e último nome diferentes —
     abreviação do meio ("Fabio Diniz B Fernandes") continua sendo a
     mesma pessoa. */
  let docsRepetidosNoArquivo = {};
  let loteEmGeracao = null;
  const L0 = function () { return loteEmGeracao; };
  function docsRepetidos(L) {
    const porDoc = {};
    Object.keys((L && L.pagto) || {}).forEach(function (k) {
      const d = String(L.pagto[k].documento || '').replace(/\D/g, '');
      if (d.length !== 11) return;   // CPF; CNPJ repetido pode ser a mesma empresa
      (porDoc[d] = porDoc[d] || []).push(k);
    });
    const r = {};
    Object.keys(porDoc).forEach(function (d) {
      const nomes = porDoc[d];
      const distintos = nomes.filter(function (n, i) {
        return !nomes.slice(0, i).some(function (o) { return mesmaPessoa(o, n); });
      });
      if (distintos.length > 1) r[d] = nomes;
    });
    return r;
  }
  /* Mesma pessoa = mesmo PRIMEIRO NOME, sem título ("Dr.", "Dra.").
     Sobrenome abreviado, "Junior", nome do meio que falta: tudo isso
     continua sendo a mesma pessoa. O que se quer pegar é o CPF de um
     médico colado na linha de OUTRO — e aí os nomes não têm nada em
     comum. */
  function mesmaPessoa(a, b) {
    const primeiro = function (n) {
      return semAcento(chaveNome(n)).replace(/[^a-z ]/g, ' ').split(/\s+/).filter(function (t) {
        return t && ['dr', 'dra', 'doutor', 'doutora'].indexOf(t) < 0;
      })[0] || '';
    };
    const pa = primeiro(a), pb = primeiro(b);
    return !!pa && pa === pb;
  }

  function garantirCredor(l, pg) {
    /* O que foi digitado na prévia manda sobre cadastro e arquivo:
       quem digitou agora sabe mais do que os dois. Aplicado pela
       função do store, que valida e registra na trilha — a tela não
       grava chave PIX por conta própria. */
    const digitado = bancariosPre[chaveNome(l.medico)];
    const aplicarDigitado = function (id) {
      if (!digitado || !id) return id;
      const r = S.informarDadosBancarios(id, digitado);
      if (r && r.erro) errosBancarios.push(l.medico + ': ' + r.erro);
      return id;
    };
    let doc = String(pg.documento || '').replace(/\D/g, '');
    if (doc && docsRepetidosNoArquivo[doc]) {
      divergencias.push({ medico: l.medico, campo: 'CPF/CNPJ repetido no arquivo',
        cadastro: 'não usado', arquivo: pg.documento + ' — também em ' + docsRepetidosNoArquivo[doc]
          .filter(function (n) { return n !== chaveNome(l.medico); }).map(function (n) {
            return (L0() && L0().medicos[n] ? L0().medicos[n].nome : n); }).join(', ') });
      pg = Object.assign({}, pg, { documento: '' });
      doc = '';
    }
    /* v268: quem é médico e fornecedor tem os DOIS cadastros, com o
       mesmo CPF/CNPJ. A produtividade só procura entre os médicos —
       achar o fornecedor punha o pagamento do plantão no cadastro de
       compras. */
    const ehMed = function (x) { return (x.tipo || 'medico') === 'medico'; };
    let c = doc ? D.credores.find(function (x) {
      return ehMed(x) && String(x.documento || '').replace(/\D/g, '') === doc; }) : null;
    /* Só CPF: CNPJ pode ser da empresa do médico, com outro nome. */
    if (c && doc.length === 11 && !mesmaPessoa(c.nome, l.medico) && !mesmaPessoa(c.razao_social, l.medico)) {
      divergencias.push({ medico: l.medico, campo: 'CPF/CNPJ de outro médico',
        cadastro: 'pertence a ' + c.nome, arquivo: pg.documento });
      pg = Object.assign({}, pg, { documento: '' });
      c = null;
    }
    if (!c) c = D.credores.find(function (x) { return ehMed(x) && chaveNome(x.nome) === chaveNome(l.medico); });

    if (c) {
      const mudou = [];
      /* DIVERGÊNCIA não é o mesmo que campo vazio.

         O sistema já não sobrescrevia o cadastro, o que está certo — mas
         também não avisava. Se o arquivo traz uma chave PIX ou um
         CPF/CNPJ diferente do cadastrado, o repasse sai na chave antiga
         e ninguém fica sabendo. Agora cada divergência é registrada e
         aparece na conferência da importação, para alguém decidir qual
         é a certa antes de gerar a remessa. */
      const so2 = v => String(v || '').replace(/\D/g, '');
      if (c.documento && pg.documento && so2(c.documento) !== so2(pg.documento)) {
        divergencias.push({ medico: c.nome, campo: 'CPF/CNPJ',
                            cadastro: c.documento, arquivo: pg.documento });
      }
      if (c.pix && pg.pix && String(c.pix).trim() !== String(pg.pix).trim()) {
        divergencias.push({ medico: c.nome, campo: 'chave PIX',
                            cadastro: c.pix, arquivo: pg.pix });
      }
      /* REGIME: o cadastro manda, a planilha avisa.

         Quem corrigiu o regime na mão uma vez não quer ver a
         correção desfeita pela planilha do mês seguinte — a
         planilha é digitada por outra pessoa, em outro sistema. Mas
         também não pode mudar calado: se o arquivo passou a dizer
         outra coisa, ou o médico virou PJ, alguém precisa olhar. */
      if (c.regime && pg.regime && c.regime !== pg.regime) {
        divergencias.push({ medico: c.nome, campo: 'regime (PJ/SCP)',
                            cadastro: S.rotuloRegime(c.regime),
                            arquivo: S.rotuloRegime(pg.regime) });
      }
      if (!c.regime && pg.regime) { c.regime = pg.regime; mudou.push('regime'); }
      /* PJ pago em CPF não emite nota, e é o tipo de coisa que só
         aparece quando a nota é cobrada e não vem. Aponta, não
         decide: trocar um erro de cadastro por um palpite do
         sistema torna o erro mais difícil de achar. */
      const choque = S.regimeBateComDocumento(c.regime, c.documento || pg.documento);
      if (choque) {
        divergencias.push({ medico: c.nome, campo: 'regime x documento',
                            cadastro: choque, arquivo: pg.observacao || '—' });
      }
      if (!c.documento && pg.documento) { c.documento = pg.documento; mudou.push('CPF/CNPJ'); }
      if (!c.pix && pg.pix) { c.pix = pg.pix; c.tipo_chave = pg.tipo_chave || ''; mudou.push('chave PIX'); }
      if (!c.crm && (l.crm || pg.crm)) { c.crm = l.crm || pg.crm; mudou.push('CRM'); }
      if (!c.razao_social && pg.razao_social) { c.razao_social = pg.razao_social; mudou.push('razão social'); }
      if (!c.forma_pagamento && pg.pix) { c.forma_pagamento = 'pix'; mudou.push('forma de pagamento'); }
      /* v245: NÃO troca o tipo de um cadastro que não é de médico
         (funcionário, fornecedor). Trocar era alterar cadastro alheio —
         o banco recusa isso ao perfil da produtividade, e a recusa
         derrubava a gravação dos médicos. Fica como está e avisa. */
      if (!c.tipo) c.tipo = 'medico';
      else if (c.tipo !== 'medico') {
        divergencias.push({ medico: c.nome, campo: 'tipo do cadastro',
          cadastro: 'cadastrado como ' + c.tipo, arquivo: 'na planilha de produtividade' });
      }
      if (mudou.length) atualizados++;
      return aplicarDigitado(c.id);
    }

    const id = 'cr' + Date.now().toString(36) + '-' + (D.credores.length + 1);
    D.credores.push({
      id: id, nome: l.medico, tipo: 'medico', ativo: true, conta_padrao: '3.01',
      /* Nasce com o regime que a planilha trouxe. Vazio quando ela
         não disse nada — e vazio segue a regra do SCP, sem cobrar
         nota, até alguém classificar. */
      regime: pg.regime || '',
      razao_social: pg.razao_social || '', crm: l.crm || pg.crm || '',
      documento: pg.documento || '',
      pix: normalizarPix(pg).pix, tipo_chave: normalizarPix(pg).tipo_chave,
      forma_pagamento: normalizarPix(pg).pix ? 'pix' : null
    });
    novos++;
    return aplicarDigitado(id);
  }

  return { montar: montar, ler: ler, historico: desenharHistorico, formularioBancario: function (o) { return formularioBancario(o); },
    relatorioDe: relatorioDe, editarLote: editarLote };
})();
