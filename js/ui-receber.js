/* ERP · ui-receber.js — a lista do contas a receber.
   O que foi faturado, o que já entrou, o que está atrasado e quanto
   ficou pelo caminho em retenção e glosa. */
window.ERP = window.ERP || {};

ERP.receber = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  const CAMPOS = ['rc-busca', 'rc-comp', 'rc-de', 'rc-ate', 'rc-centro', 'rc-status'];
  /* Quantos meses de previsão de faturamento a tela alcança. O número
     vem do store (`S.mesesPrevisaoReceber()`), que é quem gera as
     linhas — dois lugares com o mesmo número viram dois números
     diferentes na primeira mudança. */
  const MESES_PREVISTOS = S.mesesPrevisaoReceber();

  function montar() {
    const porUni = {};
    /* Projeto desativado não desaparece do filtro se já tem título
       lançado nele — senão não tem como achar de novo um recebimento
       residual de um projeto encerrado (o caso de "pode aparecer
       resíduo pago em algum momento"). */
    const comHistorico = new Set(S.contasReceber().map(function (r) { return r.centro; }));
    D.centros.filter(function (c) { return c.ativo || comHistorico.has(c.id); }).forEach(function (c) {
      const u = c.unidade || 'Estruturais';
      (porUni[u] = porUni[u] || []).push(c);
    });
    /* v317: grupo de nota única (o GHC fatura todos os setores numa
       nota só) entra como opção própria — filtrar por um setor não
       achava a nota, e não havia como pedir o grupo inteiro. */
    const grupos = {};
    D.centros.filter(function (c) { return c.grupo_faturamento && (c.ativo || comHistorico.has(c.id)); })
      .forEach(function (c) { grupos[c.grupo_faturamento] = (grupos[c.grupo_faturamento] || 0) + 1; });
    const nomesGrupo = Object.keys(grupos).filter(function (g) { return grupos[g] > 1; }).sort();
    U.el('rc-centro').innerHTML = '<option value="">Todos os projetos</option>' +
      (nomesGrupo.length ? '<optgroup label="Grupos de nota única">' + nomesGrupo.map(function (g) {
        return '<option value="grupo:' + U.esc(g) + '">' + U.esc(g) + ' (todos os setores)</option>';
      }).join('') + '</optgroup>' : '') +
      Object.keys(porUni).sort().map(function (u) {
        return '<optgroup label="' + U.esc(u) + '">' + porUni[u].map(function (c) {
          return '<option value="' + c.id + '">' + U.esc(c.curto || c.nome) +
            (!c.ativo ? ' (inativo)' : '') + '</option>';
        }).join('') + '</optgroup>';
      }).join('');
    CAMPOS.forEach(function (id) { U.el(id).addEventListener('input', render); });
    /* a lista com busca avisa a escolha por `change`, não por `input` */
    ['rc-centro', 'rc-status'].forEach(function (id) { U.el(id).addEventListener('change', render); });
    U.el('rc-limpar').addEventListener('click', function () {
      CAMPOS.forEach(function (id) { U.setVal(id, ''); });
      U.setVal('rc-status', 'aberto');
      render();
    });
    U.el('rc-exportar').addEventListener('click', function () {
      /* Quando há NF a conferir, o painel de conferência aparece ANTES
         da lista e a exportação pegava a tabela errada. Pega a última
         tabela da área, que é sempre a lista. */
      const tabelas = document.querySelectorAll('#rc-saida table');
      const t = tabelas[tabelas.length - 1];
      const dados = ERP.exportar.deTabela(t);
      if (!dados || !dados.linhas.length) return ERP.app.aviso('Nada para exportar com esses filtros.', 'erro');
      ERP.exportar.abrir(Object.assign({ nome: 'contas-a-receber', titulo: 'Contas a receber' }, dados));
    });
  }

  const filtros = () => ({
    busca: U.val('rc-busca'), comp: U.val('rc-comp'), de: U.val('rc-de'),
    ate: U.val('rc-ate'), centro: U.val('rc-centro'), status: U.val('rc-status')
  });

  /* Quatro situações, e a etiqueta diz de onde o número veio:
     previsto (previsão confirmada), faturado (nota emitida), recebido
     (dinheiro na conta) e substituído (a previsão que a nota trocou). */
  function rotulo(r) {
    /* A linha calculada na hora (v133) diz com todas as letras que é
       estimativa, e em que etapa da esteira ela está. Sem isso ela
       ficaria lado a lado com previsão CONFIRMADA usando o mesmo selo
       "previsto", e as duas são coisas diferentes: uma o financeiro
       fechou, a outra ainda é o número do cadastro do projeto. */
    if (r.previsao) {
      const txt = { confirmado: 'previsto · valor confirmado',
        autorizado: 'previsto · autorizado pelo órgão',
        liberado: 'previsto · liberado para emissão' }[r.etapa_previsao]
        || 'previsto (estimativa)';
      return '<span class="badge b-pendente">' + txt + '</span>' +
        '<div class="sub">ainda não faturado</div>';
    }
    if (r.status === 'recebido') {
      return '<span class="badge b-pago">recebido ' + U.fData(r.recebido_em) + '</span>' +
        (r.glosa_real > 0.004 ? '<div class="sub">glosa ' + U.brl(r.glosa_real) + '</div>' : '') +
        (r.divergencia_retencao ? '<div class="sub erro">retenção divergente: previsto ' +
          U.brl(r.divergencia_retencao.retido_previsto) + ', real ' +
          U.brl(r.divergencia_retencao.retido_real) + '</div>' : '');
    }
    if (r.status === 'previsto') {
      if (r.conferir) return '<span class="badge b-aguardando">conferir vínculo</span>';
      /* Valor que a responsável pela produtividade confirmou no
         fechamento: falta só a NF, o número já é firme. */
      return r.valor_confirmado_produtividade
        /* Selo próprio: com o verde de "pago" a lista dava a impressão
           de que o dinheiro já entrou. */
        /* O rótulo acompanha a ETAPA da esteira: confirmar o valor não
           é autorizar, e autorizar não é liberar. Dizer "falta a NF"
           logo após o fechamento dava a entender que bastava emitir. */
        ? (function () {
            const et = S.etapaDaPrevisao(S.previsaoDe(r.centro, r.competencia));
            const txt = { confirmado: 'aguardando autorização do órgão',
              autorizado: 'autorizado — aguardando liberação',
              liberado: 'liberado para emissão de NF' }[et] || 'valor confirmado';
            return '<span class="badge b-aguardando">' + txt + '</span>';
          })()
        : '<span class="badge b-pendente">previsto</span>';
    }
    if (r.status === 'substituido') return '<span class="badge b-cancelado">substituído pela nota</span>';
    if (r.status === 'cancelado') return '<span class="badge b-cancelado">cancelado</span>';
    /* v317: recebido em parte com selo próprio — "faturado" com o
       recebido em letra miúda passava por título intocado. */
    if (r.valor_recebido > 0.004) {
      return '<span class="badge b-parcial">recebido em parte' + (r.recebido_em ? ' ' + U.fData(r.recebido_em) : '') + '</span>' +
        '<div class="sub">recebido ' + U.brl(r.valor_recebido) + '</div>' +
        '<div class="sub"><b>falta ' + U.brl(S.saldoReceberDe(r)) + '</b></div>';
    }
    return '<span class="badge b-aberto">faturado</span>';
  }

  /* A nota chegou e pode estar substituindo uma previsão. Quem decide
     é você: por inteiro, parcial (a previsão vira resíduo) ou nenhum
     dos dois. Enquanto pende, a previsão não entra nas somas — o
     número que vale é o da nota. */
  function painelVinculos() {
    const vs = S.vinculosPendentes();
    if (!vs.length) return '';
    return '<div class="card" style="margin:0 0 12px;border-color:var(--blue)">' +
      '<h2 style="font-size:13px;margin:0 0 4px">' + vs.length +
        ' vínculo(s) de faturamento a conferir</h2>' +
      '<div class="ajuda">A nota bateu com uma previsão do mesmo projeto e competência. ' +
      'Confirme o que ela é: <b>substitui a previsão</b> inteira, é <b>faturamento parcial</b> (a previsão fica com o resto) ' +
      'ou <b>não tem relação</b>. ' +
      'Até você decidir, a previsão fica fora das somas.</div>' +
      /* OS DOIS LADOS ESCRITOS POR INTEIRO.

         A coluna "Previsão" trazia o número interno dela —
         "PREV-037-202610" — que parece código de nota fiscal e não
         diz nada sobre o que está sendo comparado. Quem decide o
         vínculo precisa ver, dos dois lados, QUAL PROJETO e QUAL
         COMPETÊNCIA, porque é exatamente aí que a sugestão
         automática erra: nota emitida com a competência do mês
         seguinte, ou projeto com duas previsões abertas no mês. */
      '<table style="margin-top:8px"><thead><tr>' +
      '<th>Previsão sugerida</th><th class="num">Previsto</th>' +
      '<th>Nota emitida</th><th class="num">Faturado</th>' +
      '<th class="num">Diferença</th></tr></thead><tbody>' +
      vs.map(function (v) {
        const cp = D.centro(v.previsto.centro) || {};
        const cn = D.centro(v.nota.centro) || {};
        const mesmoProjeto = v.previsto.centro === v.nota.centro || !!v.cobre_projeto;
        const mesmaComp = v.previsto.competencia === v.nota.competencia;
        const lado = function (c, r, alerta) {
          return '<td><b>' + U.esc(c.curto || c.nome || '— sem projeto —') + '</b>' +
            '<div class="sub' + (alerta ? ' erro' : '') + '">' + U.fComp(r.competencia) +
            (r.numero ? ' · ' + U.esc(r.numero) : '') + '</div></td>';
        };
        return '<tr>' +
          lado(cp, v.previsto, false) +
          '<td class="num">' + U.brl(v.previsto.valor_liquido) + '</td>' +
          /* Projeto ou competência diferentes acendem em vermelho do
             lado da NOTA: é o sinal de que a sugestão pode estar
             errada, e é a hora de trocar a previsão em vez de
             aceitar. */
          (v.do_grupo
            ? '<td><b>' + U.esc(v.nota.grupo_faturamento || cn.curto || '') + '</b>' +
              '<div class="sub' + (mesmaComp ? '' : ' erro') + '">' + U.fComp(v.nota.competencia) +
              (v.nota.numero ? ' · ' + U.esc(v.nota.numero) : '') + ' · parte de ' + U.esc(cp.curto || '') +
              ' na nota de ' + U.brl(v.nota.valor_bruto) + '</div></td>'
            : lado(cn, v.nota, !mesmoProjeto || !mesmaComp)) +
          '<td class="num">' + U.brl(v.do_grupo ? v.nota_liquido : v.nota.valor_liquido) + '</td>' +
          '<td class="num"' + (Math.abs(v.diferenca) > 0.05 ? ' style="color:var(--amber)"' : '') + '>' +
            (v.diferenca ? U.brl(v.diferenca) : '—') + '</td></tr>' +
          /* v324: os botões numa linha PRÓPRIA, embaixo, quebrando
             linha se precisar. Numa sexta coluna eles empurravam a
             tabela para fora da janela e ficavam escondidos. */
          '<tr class="vinc-acoes"><td colspan="5" style="padding-top:2px">' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px">' +
            '<button class="btn-sm btn-aprovar" data-vinc-int="' + v.previsto.id + '" title="a nota ocupa o lugar desta previsão">Substituir previsão</button>' +
            '<button class="btn-sm" data-vinc-parc="' + v.previsto.id + '">Faturamento parcial</button>' +
            '<button class="btn-sm" data-vinc-troca="' + v.nota.id + '" ' +
              'title="a sugestão não é esta previsão — escolher outra">Trocar previsão</button>' +
            '<button class="btn-sm btn-cancelar" data-vinc-nao="' + v.previsto.id + '">Não tem relação</button>' +
            (S.pode('cancelar') ? '<button class="btn-sm btn-cancelar" data-vinc-canc="' + v.nota.id + '" ' +
              'title="a nota foi cancelada na prefeitura: tira o lançamento">NF cancelada</button>' : '') +
          '</div></td></tr>' +
          ((!mesmoProjeto || !mesmaComp)
            ? '<tr><td colspan="5" class="sub erro" style="padding-top:0">' +
              (mesmoProjeto ? '' : 'Projeto diferente dos dois lados. ') +
              (mesmaComp ? '' : 'Competência diferente dos dois lados. ') +
              'Confira antes de aceitar — ou use <b>Trocar previsão</b>.</td></tr>'
            : '');
      }).join('') + '</tbody></table></div>';
  }

  /* CANCELAR UM DOCUMENTO (NF ou fatura). Uma janela só, chamada da
     lista do contas a receber, do painel de vínculos e da esteira do
     faturamento (v206): o XML de uma nota que depois foi cancelada na
     prefeitura ficava esperando vínculo, sem porta de saída ali. */
  function cancelarDocumento(id, depois, motivoSugerido) {
    const doc = S.st.receber.find(function (x) { return x.id === id; }) || {};
    ERP.app.modal({
      titulo: 'Cancelar ' + (doc.origem === 'fatura' ? 'fatura ' : 'NF ') + U.esc(doc.numero || ''),
      fecharTxt: 'Voltar',
      corpo: '<div class="resumo-linha"><span>Cliente</span><span class="v">' + U.esc(doc.cliente_nome || '') + '</span></div>' +
        '<div class="resumo-linha"><span>Projeto · competência</span><span class="v">' +
          U.esc((D.centro(doc.centro) || {}).curto || '—') + ' · ' + U.fComp(doc.competencia) + '</span></div>' +
        '<div class="resumo-linha"><span>Valor</span><span class="v">' + U.brl(doc.valor_bruto || 0) + '</span></div>' +
        '<div class="ajuda">O lançamento sai das somas e do contas a receber. A previsão que este documento ' +
          'substituiu volta a valer, e a competência fica livre pra emitir outro documento.</div>' +
        '<label for="rc-cm">Motivo *</label><input id="rc-cm" value="' + U.esc(motivoSugerido || '') +
          '" placeholder="ex.: NF cancelada na prefeitura">',
      acoes: [{ txt: 'Cancelar documento', cls: 'btn-cancelar', fn: function () {
        const r2 = S.cancelarReceber(id, U.val('rc-cm'));
        if (r2.erro) return ERP.app.aviso(r2.erro, 'erro');
        ERP.app.fecharModal();
        ERP.app.atualizarContadores();
        if (depois) depois();
        ERP.app.aviso('Documento cancelado. A previsão do projeto voltou a valer.', 'ok');
      } }]
    });
  }

  /* ESCOLHER OUTRA PREVISÃO. Até aqui só dava para aceitar ou
     recusar a sugestão, e recusar deixa a previsão inteira de pé
     somando por fora do faturamento real. */
  function trocarPrevisao(notaId) {
    const r = S.previsoesParaVincular(notaId);
    if (ERP.app.erroDoRetorno(r)) return;
    const nota = r.nota;
    ERP.app.modal({
      titulo: 'Previsão da NF ' + U.esc(nota.numero || ''),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="resumo-linha"><span>Nota</span><span class="v">' +
          U.esc((D.centro(nota.centro) || {}).curto || '—') + ' · ' + U.fComp(nota.competencia) +
          ' · ' + U.brl(nota.valor_liquido) + '</span></div>' +
        '<div class="ajuda">Previsões em aberto do mesmo projeto (ou dos projetos do grupo), de ' +
          U.fComp(r.de) + ' a ' + U.fComp(r.ate) + '. A escolhida passa a ser a que esta nota ' +
          'substitui; a anterior volta a valer inteira.</div>' +
        (r.previsoes.length
          ? '<table style="margin-top:8px"><thead><tr><th>Projeto</th><th>Competência</th>' +
            '<th class="num">Previsto</th><th class="num">Diferença</th><th></th></tr></thead><tbody>' +
            r.previsoes.map(function (p) {
              return '<tr' + (p.atual ? ' class="sel"' : '') + '><td>' + U.esc(p.projeto) + '</td>' +
                '<td class="mono">' + U.fComp(p.competencia) + '</td>' +
                '<td class="num">' + U.brl(p.valor_liquido) + '</td>' +
                '<td class="num"' + (Math.abs(p.diferenca) > 0.05 ? ' style="color:var(--amber)"' : '') + '>' +
                  (p.diferenca ? U.brl(p.diferenca) : '—') + '</td>' +
                '<td class="acoes">' + (p.atual
                  ? '<span class="badge b-aprovado">é a sugerida</span>'
                  : '<button class="btn-sm btn-aprovar" data-troca-pv="' + p.id + '">Usar esta</button>') +
                '</td></tr>';
            }).join('') + '</tbody></table>'
          : '<div class="ajuda erro">Nenhuma previsão em aberto neste projeto por perto desta ' +
            'competência. Se a previsão existe em outro projeto, corrija o projeto da nota antes.</div>'),
      acoes: [],
      aoAbrir: function () {
        document.querySelectorAll('[data-troca-pv]').forEach(function (b) {
          b.addEventListener('click', function () {
            const res = S.vincularNotaAPrevisao(notaId, this.dataset.trocaPv);
            if (ERP.app.erroDoRetorno(res)) return;
            ERP.app.fecharModal();
            render();
            ERP.app.atualizarContadores();
            ERP.app.aviso('Vínculo agora é com a previsão de ' +
              U.fComp(res.previsao.competencia) + '. Confirme o que a nota é.', 'ok');
          });
        });
      }
    });
  }

  /* v250: SEMPRE PERGUNTAR. Ao entrar uma nota (importação, RPS,
     Emissor Nacional, informar à mão) que encontrou previsão do mesmo
     projeto ou do mesmo cliente, a pergunta abre na hora — antes ela
     só esperava no painel do contas a receber, e quem não abria o
     módulo nunca via. */
  function perguntarVinculos(depois) {
    const painel = painelVinculos();
    if (!painel) { if (depois) depois(); return false; }
    ERP.app.modal({
      titulo: 'Substituir a previsão pelo valor faturado?',
      corpo: '<div id="rc-vinc-modal">' + painel + '</div>',
      fecharTxt: 'Decidir depois',
      acoes: [],
      aoAbrir: function () {
        const atualizar = function () {
          try { render(); } catch (_e) { /* módulo fechado */ }
          const resto = painelVinculos();
          if (!resto || !U.el('rc-vinc-modal')) { ERP.app.fecharModal(); if (depois) depois(); return; }
          U.el('rc-vinc-modal').innerHTML = resto;
          ligarVinculos(U.el('rc-vinc-modal'), atualizar);
        };
        ligarVinculos(U.el('rc-vinc-modal'), atualizar);
      }
    });
    return true;
  }

  function ligarVinculos(boxModal, depoisModal) {
    const box = boxModal || U.el('rc-saida');
    const agir = (attr, fn, msg) => box.querySelectorAll('[' + attr + ']').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = fn(this.getAttribute(attr));
        if (ERP.app.erroDoRetorno(r)) return;
        if (depoisModal) depoisModal(); else render();
        ERP.app.atualizarContadores();
        ERP.app.aviso(msg, 'ok');
      });
    });
    agir('data-vinc-int', function (id) { return S.confirmarSubstituicao(id, {}); },
      'Previsão substituída pela nota.');
    agir('data-vinc-parc', function (id) { return S.confirmarSubstituicao(id, { parcial: true }); },
      'Faturamento parcial: a previsão ficou com o resíduo.');
    agir('data-vinc-nao', S.recusarVinculo,
      'Vínculo recusado. A previsão continua valendo inteira.');
    box.querySelectorAll('[data-vinc-troca]').forEach(function (b) {
      b.addEventListener('click', function () { trocarPrevisao(this.dataset.vincTroca); });
    });
    box.querySelectorAll('[data-vinc-canc]').forEach(function (b) {
      b.addEventListener('click', function () { cancelarDocumento(this.dataset.vincCanc, render, 'NF cancelada na prefeitura'); });
    });
  }

  /* ── BAIXA EM GRUPO (v306) ────────────────────────────
     Notas antigas importadas com meses inteiros já pagos: uma baixa
     por nota, nota a nota, é tarde perdida. Marca (ou "marcar todos"
     depois de filtrar a competência) e baixa todas de uma vez, pelo
     saldo de cada uma, numa conta e numa data — ou na data de
     vencimento de cada uma, que é o que costuma valer para o passado. */
  const selRc = new Set();
  const baixavel = r => r.status === 'faturado' && S.saldoReceberDe(r) > 0.004;
  function barraLote(lista) {
    if (!S.pode('pagar')) return '';
    const marcados = lista.filter(function (r) { return selRc.has(r.id); });
    if (!marcados.length) return '';
    const tot = Math.round(marcados.reduce(function (t, r) { return t + S.saldoReceberDe(r); }, 0) * 100) / 100;
    return '<div class="barra-lote" style="display:flex">' +
      '<span class="conta">' + marcados.length + ' título(s) marcado(s) · saldo ' + U.brl(tot) + '</span>' +
      '<button class="btn-sm btn-pagar" id="rc-baixar-lote">Baixar marcados…</button>' +
      '<button class="btn-sm" id="rc-desmarcar">Desmarcar</button></div>';
  }
  function ligarSelecao(lista) {
    const saida = U.el('rc-saida');
    saida.querySelectorAll('[data-rc-sel]').forEach(function (cb) {
      cb.addEventListener('change', function () { this.checked ? selRc.add(this.dataset.rcSel) : selRc.delete(this.dataset.rcSel); render(); });
    });
    if (U.el('rc-chk-todos')) U.el('rc-chk-todos').addEventListener('change', function () {
      const marcar = this.checked;
      lista.filter(baixavel).forEach(function (r) { marcar ? selRc.add(r.id) : selRc.delete(r.id); });
      render();
    });
    if (U.el('rc-desmarcar')) U.el('rc-desmarcar').addEventListener('click', function () { selRc.clear(); render(); });
    if (U.el('rc-baixar-lote')) U.el('rc-baixar-lote').addEventListener('click', function () {
      baixarEmLote(lista.filter(function (r) { return selRc.has(r.id); }));
    });
  }
  function baixarEmLote(alvos) {
    if (!alvos.length) return;
    const tot = Math.round(alvos.reduce(function (t, r) { return t + S.saldoReceberDe(r); }, 0) * 100) / 100;
    const comps = {};
    alvos.forEach(function (r) { comps[r.competencia] = true; });
    const ativas = D.bancos.filter(function (b) { return b.ativo !== false; });
    ERP.app.modal({
      titulo: 'Baixar ' + alvos.length + ' título(s) em grupo', fecharTxt: 'Cancelar',
      corpo:
        '<div class="resumo-linha"><span>Títulos</span><span class="v">' + alvos.length + '</span></div>' +
        '<div class="resumo-linha"><span>Competência(s)</span><span class="v">' + Object.keys(comps).sort().map(U.fComp).join(', ') + '</span></div>' +
        '<div class="resumo-linha"><span><b>Total a baixar (saldo de cada um)</b></span><span class="v"><b>' + U.brl(tot) + '</b></span></div>' +
        '<label style="margin-top:10px">Data do crédito</label>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center"><input type="radio" name="rbl-data" value="venc" checked style="width:auto"> ' +
          'a data de vencimento de cada nota</label>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center"><input type="radio" name="rbl-data" value="fixa" style="width:auto"> ' +
          'a mesma data para todas: <input type="date" id="rbl-dia" value="' + U.hoje() + '" style="width:auto;margin-left:6px"></label>' +
        '<label for="rbl-banco" style="margin-top:8px">Conta de crédito *</label><select id="rbl-banco"><option value="">Escolher…</option>' +
          ativas.map(function (b) { return '<option value="' + b.id + '">' + U.esc(b.apelido || b.nome || b.id) + '</option>'; }).join('') + '</select>' +
        '<div class="ajuda">Cada título é baixado pelo saldo dele e fica quitado. Recebimento parcial, com glosa ou em ' +
          'várias datas continua sendo pelo Baixar de cada nota.</div>',
      acoes: [{ txt: 'Baixar ' + alvos.length + ' título(s)', cls: 'btn-pagar', fn: function () {
        const banco = U.val('rbl-banco');
        if (!banco) return ERP.app.aviso('Escolha a conta de crédito.', 'erro');
        const modo = (document.querySelector('[name="rbl-data"]:checked') || {}).value;
        const dia = U.val('rbl-dia');
        if (modo === 'fixa' && !dia) return ERP.app.aviso('Informe a data do crédito.', 'erro');
        let ok = 0; const erros = [];
        alvos.forEach(function (r) {
          const saldo = S.saldoReceberDe(r);
          if (!(saldo > 0.004)) return;
          const data = modo === 'fixa' ? dia : (r.vencimento || dia || U.hoje());
          const res = S.receberBaixas(r.id, { pagamentos: [{ data: data, valor: saldo, banco: banco }], decisao: 'quitar' });
          if (res.erro) erros.push('NF ' + (r.numero || r.id) + ': ' + res.erro); else ok++;
        });
        ERP.app.fecharModal();
        selRc.clear();
        render();
        ERP.app.atualizarContadores();
        ERP.app.aviso(ok + ' título(s) baixado(s).' + (erros.length ? ' Não baixados: ' + erros.slice(0, 4).join('; ') +
          (erros.length > 4 ? '…' : '') : ''), erros.length ? 'erro' : 'ok');
      } }]
    });
  }

  function render() {
    const lista = S.listarReceber(filtros());
    /* Número que aparece mais de uma vez entre os documentos vivos: só
       esses são perguntados se estão em dobro (a pergunta varre o
       contas a receber, e não precisa ser feita linha a linha). */
    const vezesNum = {};
    S.contasReceber().forEach(function (x) {
      if (['nota', 'fatura'].indexOf(x.origem) < 0 || ['cancelado', 'substituido'].indexOf(x.status) > -1) return;
      const k = String(x.numero || '').trim();
      if (k) vezesNum[k] = (vezesNum[k] || 0) + 1;
    });
    const todas = S.contasReceber();
    const hoje = U.hoje();
    const abertas = todas.filter(S.receberAberto);
    const previstos = abertas.filter(function (r) { return r.status === 'previsto'; });
    /* CONFIRMADO E PREVISTO EM CAIXAS SEPARADAS, e nunca somados num
       número só. São doze meses de estimativa de um lado e título
       existente do outro; juntar os dois daria um total enorme que
       não responde nenhuma pergunta — nem "quanto tenho a receber de
       verdade", nem "quanto espero faturar". */
    const estimadas = S.previsaoFaturamentoComoReceber();
    /* Mesmo critério do alerta e da lista (S.receberVencido): a regra
       própria daqui contava título SEM vencimento como vencido, e o
       cartão mostrava valor que não aparecia em lista nenhuma. */
    const vencidas = abertas.filter(function (r) { return S.receberVencido(r, hoje); });
    /* v317: recebimento parcial também é dinheiro que entrou */
    const recebidas = todas.filter(function (r) {
      return r.status === 'recebido' || (['previsto', 'faturado'].indexOf(r.status) > -1 && (r.valor_recebido || 0) > 0.004); });
    const soma = (arr, campo) => Math.round(arr.reduce(function (s, r) { return s + (r[campo] || 0); }, 0) * 100) / 100;
    /* Saldo restante, não o líquido inteiro — um título com recebimento
       parcial (resíduo mantido em aberto) continua "aberto", mas não
       pode contar o valor cheio: o que já entrou não é mais "a
       receber". */
    const somaSaldo = arr => Math.round(arr.reduce(function (s, r) { return s + S.saldoReceberDe(r); }, 0) * 100) / 100;

    U.el('rc-aberto').textContent = U.brl(somaSaldo(abertas));
    U.el('rc-aberto-pe').textContent = abertas.length + ' título(s)' +
      (previstos.length ? ' · ' + previstos.length + ' ainda previsto(s), ' +
        U.brl(somaSaldo(previstos)) : '');
    /* O número que faltava na tela: o mesmo que o fluxo de caixa já
       mostrava e que aqui aparecia como zero. */
    U.el('rc-previsto').textContent = U.brl(somaSaldo(estimadas));
    U.el('rc-previsto-pe').textContent = estimadas.length + ' linha(s) · '
      + MESES_PREVISTOS + ' meses à frente · ainda sem nota';
    U.el('rc-vencido').textContent = U.brl(somaSaldo(vencidas));
    U.el('rc-vencido').style.color = vencidas.length ? 'var(--red)' : '';
    U.el('rc-vencido-pe').textContent = vencidas.length + ' após a previsão' +
      (vencidas.length ? ' · mais antiga ' + U.fData(vencidas.map(function (r) { return r.vencimento; }).sort()[0]) : '');
    /* Atalho do cartão de vencidas: joga o filtro direto pra lista de
       atrasadas, que é a visão que o financeiro usa pra cobrar. */
    const btnAtr = U.el('rc-ver-atrasadas');
    if (btnAtr && !btnAtr.dataset.ligado) {
      btnAtr.dataset.ligado = '1';
      btnAtr.addEventListener('click', function () {
        U.setVal('rc-status', 'atrasado');
        U.setVal('rc-comp', ''); U.setVal('rc-de', ''); U.setVal('rc-ate', '');
        render();
      });
    }
    if (btnAtr) btnAtr.style.display = vencidas.length ? '' : 'none';
    U.el('rc-recebido').textContent = U.brl(soma(recebidas, 'valor_recebido'));
    U.el('rc-recebido-pe').textContent = recebidas.length + ' recebimento(s)';
    const glosa = Math.round(recebidas.reduce(function (s, r) { return s + (r.glosa_real > 0 ? r.glosa_real : 0); }, 0) * 100) / 100;
    U.el('rc-retido').textContent = U.brl(soma(todas, 'valor_retido') + glosa);
    U.el('rc-retido-pe').textContent = 'retido ' + U.brl(soma(todas, 'valor_retido')) +
      (glosa ? ' · glosa ' + U.brl(glosa) : '');

    const painel = painelVinculos();

    if (!lista.length) {
      U.el('rc-saida').innerHTML = painel +
        '<div class="vazio"><strong>Nada com esses filtros.</strong>' +
        'O contas a receber é alimentado pelo módulo Faturamento, ao importar o pacote de notas do portal.</div>';
      ligarVinculos();
      return;
    }

    const podeLote = S.pode('pagar');
    const baixaveis = lista.filter(baixavel);
    /* o que saiu da tela (filtro mudou) sai da seleção */
    Array.from(selRc).forEach(function (id) { if (!baixaveis.some(function (r) { return r.id === id; })) selRc.delete(id); });
    U.el('rc-saida').innerHTML = painel +
      barraLote(lista) +
      '<table class="rc-tab"><thead><tr>' +
      (podeLote ? '<th class="rc-chk"><input type="checkbox" id="rc-chk-todos" style="width:auto" title="marcar todos os que dá para baixar"' +
        (baixaveis.length && baixaveis.every(function (r) { return selRc.has(r.id); }) ? ' checked' : '') + '></th>' : '') +
      '<th>Cliente</th><th class="num">Líquido</th><th>Previsão</th>' +
      '<th>NF</th><th>Projeto</th><th>Comp.</th><th class="num">Bruto</th><th class="num">Retido</th>' +
      '<th>Situação</th><th></th></tr></thead><tbody>' +
      lista.map(function (r) {
        const c = D.centro(r.centro) || {};
        const atraso = r.status !== 'recebido' && r.vencimento < hoje
          ? U.diasEntre(r.vencimento, hoje) : 0;
        return '<tr' + (selRc.has(r.id) ? ' class="sel"' : '') + '>' +
          (podeLote ? '<td class="rc-chk">' + (baixavel(r)
            ? '<input type="checkbox" style="width:auto" data-rc-sel="' + r.id + '"' + (selRc.has(r.id) ? ' checked' : '') + '>' : '') + '</td>' : '') +
          '<td class="desc" title="' + U.esc(r.discriminacao.slice(0, 300)) + '">' + U.esc(r.cliente_nome) + '</td>' +
          '<td class="num">' + U.brl(r.valor_liquido) + '</td>' +
          '<td class="mono">' + U.fData(r.vencimento) +
            (atraso ? ' <span class="atraso">' + atraso + 'd</span>' : '') + '</td>' +
          '<td class="mono">' + U.esc(r.numero) +
            (r.origem === 'previsao' ? '<div class="sub">' +
              (r.valor_confirmado_produtividade ? 'confirmado na produtividade' : 'da previsão') + '</div>' : '') + '</td>' +
          ((r.rateio_centros || []).length > 1 && r.grupo_faturamento
            ? '<td class="rc-proj" title="nota única do grupo, rateada entre ' + r.rateio_centros.length + ' setores">' +
              U.esc(r.grupo_faturamento) + '<div class="sub">' + r.rateio_centros.length + ' setores</div></td>'
            : '<td class="rc-proj" title="' + U.esc(c.curto || c.nome || '') + '">' + U.esc(c.curto || '—') + '</td>') +
          '<td class="mono">' + U.fComp(r.competencia) +
            (r.competencia_presumida ? '<div class="sub">presumida</div>' : '') +
            (r.competencia_nf && r.competencia_nf !== r.competencia
              ? '<div class="sub" title="A NF saiu com outra competência, a pedido do cliente">NF: ' + U.fComp(r.competencia_nf) + '</div>' : '') + '</td>' +
          '<td class="num">' + U.brl(r.valor_bruto) + '</td>' +
          '<td class="num">' + U.brl(r.valor_retido) +
            '<div class="sub">' + ({ cadastro: 'do cadastro', projeto: 'do projeto' }[r.retencao_origem] || 'da nota') + '</div>' +
            /* v250: cliente com retenção cadastrada e título sem retenção —
               a conciliação procurava o bruto e o banco paga o líquido. */
            (function () {
              const sug = S.pode('faturar') ? S.retencaoSugerida(r) : null;
              return sug !== null ? '<button class="btn-sm" data-ret-cad="' + r.id + '" title="o cadastro do cliente manda reter ' +
                U.brl(sug) + ' — recalcula o líquido">' + (r.valor_retido > 0.004 ? 'Recalcular: ' : 'Reter ') + U.brl(sug) + '</button>' : '';
            })() + '</td>' +
          '<td class="rc-sit">' + rotulo(r) +
            (r.observacao ? '<div class="sub" title="' + U.esc(r.observacao) + '">' + U.esc(r.observacao) + '</div>' : '') + '</td>' +
          '<td class="acoes"><div class="rc-acoes">' + (r.status === 'faturado' && S.pode('pagar')
            ? '<button class="btn-sm btn-pagar" data-baixar="' + r.id + '">Baixar</button>' : '') +
            (S.podeEditarReceber(r)
              ? '<button class="btn-sm" data-editar-rec="' + r.id + '">' + (r.status === 'recebido' ? 'Competência' : 'Editar') + '</button>' : '') +
            /* v362: estornar o recebimento (baixa errada, conciliação errada) */
            ((r.baixas || []).length && S.pode('estornar')
              ? '<button class="btn-sm" data-estornar-rec="' + r.id + '" title="desfaz a baixa e devolve a linha do extrato para pendente">Estornar recebimento</button>' : '') +
            /* v264: ver a nota — o arquivo anexado ou, sem ele (nota
               importada do TXT/XML da prefeitura), o espelho. */
            (ERP.espelhoNfse && ERP.espelhoNfse.temNota(r)
              ? '<button class="btn-sm" data-rc-nf="' + r.id + '" title="' + (r.arquivo && r.arquivo.path ? 'abrir a NF anexada'
                : 'espelho da NF montado com os dados importados') + '">Ver NF</button>' : '') +
            /* v250: nota sem previsão amarrada pode escolher qual previsão
               ela substitui — inclusive de outro projeto do cliente. */
            (['nota', 'fatura'].indexOf(r.origem) > -1 && r.status === 'faturado' && (r.valor_recebido || 0) <= 0.004 &&
              S.pode('faturar') && !S.contasReceber().some(function (x) { return x.conferir === r.id; }) &&
              ((S.previsoesParaVincular(r.id).previsoes || []).length > 0)
              ? '<button class="btn-sm" data-vinc-troca="' + r.id + '" title="escolher a previsão que esta nota substitui">Vincular previsão</button>' : '') +
            /* Cancelar NF/fatura emitida errada: não existia, e o único
               jeito era mudar a competência — a previsão substituída
               ficava presa e o mês continuava bloqueado pra nova
               emissão. */
            (['nota', 'fatura'].indexOf(r.origem) > -1 && r.status !== 'recebido' && r.status !== 'cancelado' &&
              (r.valor_recebido || 0) <= 0.004 && S.pode('cancelar')
              ? '<button class="btn-sm btn-cancelar" data-cancelar-rec="' + r.id + '">Cancelar</button>' : '') +
            /* LANÇADA EM DOBRO: tirar o registro repetido é de quem
               fatura, sem precisar do Cancelar de diretoria. */
            (['nota', 'fatura'].indexOf(r.origem) > -1 && r.status !== 'recebido' && r.status !== 'cancelado' &&
              r.status !== 'substituido' && (r.valor_recebido || 0) <= 0.004 && S.pode('faturar') &&
              (vezesNum[String(r.numero || '').trim()] || 0) > 1 &&
              (S.notasDoFaturamento(r.centro, r.competencia).find(function (n) { return n.id === r.id; }) || {}).em_dobro
              ? '<button class="btn-sm btn-cancelar" data-dobro-rec="' + r.id + '" ' +
                'title="esta NF está lançada mais de uma vez — tira este lançamento e a nota fica no outro">Tirar dobro</button>'
              : '') + '</div></td>' +
        '</tr>';
      }).join('') + '</tbody></table>';
    ligarSelecao(lista);

    U.el('rc-saida').querySelectorAll('[data-ret-cad]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r2 = S.aplicarRetencaoDoCadastro(this.dataset.retCad);
        if (ERP.app.erroDoRetorno(r2)) return;
        render();
        ERP.app.aviso('Retenção recalculada pelo cadastro: líquido agora ' + U.brl(r2.receber.valor_liquido) + '.', 'ok');
      });
    });
    U.el('rc-saida').querySelectorAll('[data-cancelar-rec]').forEach(function (b) {
      b.addEventListener('click', function () { cancelarDocumento(this.dataset.cancelarRec, render); });
    });
    U.el('rc-saida').querySelectorAll('[data-dobro-rec]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.dobroRec;
        const doc = S.contasReceber().find(function (x) { return x.id === id; }) || {};
        ERP.app.modal({
          titulo: 'Tirar lançamento em dobro · NF ' + U.esc(doc.numero || ''),
          fecharTxt: 'Voltar',
          corpo: '<div class="ajuda">A NF ' + U.esc(doc.numero || '') + ' está lançada mais de uma vez. ' +
            'Este lançamento sai e a nota continua no outro, uma vez só. A nota fiscal não é cancelada.</div>' +
            '<div class="resumo-linha"><span>Valor</span><span class="v">' + U.brl(doc.valor_bruto || 0) + '</span></div>',
          acoes: [{ txt: 'Tirar este lançamento', cls: 'btn-cancelar', fn: function () {
            const r2 = S.removerNotaRepetida(id, 'retirado pelo contas a receber');
            if (r2.erro) return ERP.app.aviso(r2.erro, 'erro');
            ERP.app.fecharModal();
            ERP.app.atualizarContadores();
            render();
            ERP.app.aviso('Lançamento repetido retirado. A NF continua lançada uma vez.', 'ok');
          } }]
        });
      });
    });
    U.el('rc-saida').querySelectorAll('[data-baixar]').forEach(function (b) {
      b.addEventListener('click', function () { ERP.faturamento.baixar(this.dataset.baixar, render); });
    });
    U.el('rc-saida').querySelectorAll('[data-rc-nf]').forEach(function (b) {
      b.addEventListener('click', function () { ERP.espelhoNfse.abrir(this.dataset.rcNf); });
    });
    U.el('rc-saida').querySelectorAll('[data-editar-rec]').forEach(function (b) {
      b.addEventListener('click', function () { abrirEditar(this.dataset.editarRec); });
    });
    U.el('rc-saida').querySelectorAll('[data-estornar-rec]').forEach(function (b) {
      b.addEventListener('click', function () { abrirEstorno(this.dataset.estornarRec); });
    });
    ligarVinculos();
  }

  /* v362: ESTORNAR RECEBIMENTO. Mostra cada baixa (data, valor, conta)
     para escolher qual sai; a linha do extrato que a gerou volta para
     pendente, pronta para ser conciliada no título certo. */
  function abrirEstorno(id) {
    const r = S.contasReceber().find(function (x) { return x.id === id; });
    if (!r || !(r.baixas || []).length) return;
    const nomeBanco = function (b) { const x = D.bancos.find(function (k) { return k.id === b; }); return x ? x.nome : '—'; };
    ERP.app.modal({
      titulo: 'Estornar recebimento · ' + (r.numero ? 'NF ' + r.numero : '') + ' · ' + U.esc(r.cliente_nome || ''),
      corpo: '<div class="ajuda">Escolha a baixa que sai. O título volta a ficar em aberto nesse valor e a linha do extrato ' +
          'que deu a baixa volta para pendente na conciliação.</div>' +
        '<table class="rel"><thead><tr><th></th><th>Data</th><th>Conta</th><th class="num">Valor (R$)</th><th>Por</th></tr></thead><tbody>' +
        r.baixas.map(function (b, i) {
          return '<tr><td><input type="checkbox" data-est-idx="' + i + '"' + (i === r.baixas.length - 1 ? ' checked' : '') + '></td>' +
            '<td>' + U.fData(b.data) + '</td><td>' + U.esc(nomeBanco(b.banco)) + '</td><td class="num">' + U.num(b.valor) + '</td>' +
            '<td class="sub">' + U.esc(b.usuario || '') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<label for="rce-est-mot">Motivo</label><input id="rce-est-mot" placeholder="ex.: conciliei no título errado">',
      acoes: [{ txt: 'Estornar', cls: 'btn-aprovar', fn: function () {
        const idx = Array.from(document.querySelectorAll('#modal-fundo [data-est-idx]')).filter(function (x) { return x.checked; })
          .map(function (x) { return +x.dataset.estIdx; });
        if (!U.val('rce-est-mot')) return ERP.app.aviso('Diga o motivo do estorno.', 'erro');
        const res = S.estornarRecebimento(id, false, { indices: idx, motivo: U.val('rce-est-mot') });
        if (ERP.app.erroDoRetorno(res)) return;
        ERP.app.fecharModal(); render();
        ERP.app.aviso('Estornado ' + U.brl(res.estornado) + (res.linhas_liberadas ? ' — a linha do extrato voltou para pendente.' : '.'), 'ok');
      } }]
    });
  }

  function abrirEditar(id) {
    const r = S.contasReceber().find(function (x) { return x.id === id; });
    if (!r) return;
    const porUni = {};
    /* O projeto atual do título entra na lista mesmo se estiver
       inativo — senão o select mostra outro projeto "selecionado" por
       acaso (o primeiro da lista) e salvar sem mexer nesse campo troca
       o projeto do título sem ninguém perceber. */
    D.centros.filter(function (c) { return c.ativo || c.id === r.centro; }).forEach(function (c) {
      const u = c.unidade || 'Estruturais';
      (porUni[u] = porUni[u] || []).push(c);
    });
    const rec = r.status === 'recebido';
    const trava = rec ? ' disabled' : '';
    ERP.app.modal({
      titulo: 'Editar título · NF ' + r.numero,
      corpo:
        '<div class="ajuda" style="margin-bottom:8px">' + (rec
          ? 'Título já recebido: dá para mudar só a <b>competência</b>. Número, cliente, projeto e vencimento ' +
            'só estornando o recebimento.'
          : 'Pra corrigir um erro de lançamento — competência, vencimento, número ou projeto errado.') + '</div>' +
        '<div class="row2"><div><label>Cliente</label><input id="rce-cliente" value="' + U.esc(r.cliente_nome) + '"' + trava + '></div>' +
        '<div><label>Nº da NF</label><input id="rce-numero" value="' + U.esc(r.numero) + '"' + trava + '></div></div>' +
        '<label>Projeto</label><select id="rce-centro"' + trava + '>' +
          Object.keys(porUni).sort().map(function (u) {
            return '<optgroup label="' + U.esc(u) + '">' + porUni[u].map(function (c) {
              return '<option value="' + c.id + '"' + (r.centro === c.id ? ' selected' : '') + '>' +
                U.esc(c.curto || c.nome) + (!c.ativo ? ' (inativo)' : '') + '</option>';
            }).join('') + '</optgroup>';
          }).join('') + '</select>' +
        '<div class="row2"><div><label>Competência</label><input type="month" id="rce-comp" value="' +
          U.esc(r.competencia) + '"></div>' +
        '<div><label>Vencimento</label><input type="date" id="rce-venc" value="' + U.esc(r.vencimento) + '"' + trava + '></div></div>',
      acoes: [{ txt: 'Salvar alterações', cls: 'btn-aprovar', fn: function () {
        const res = S.editarReceber(id, rec ? { competencia: U.val('rce-comp') } : {
          cliente_nome: U.val('rce-cliente'), numero: U.val('rce-numero'),
          centro: U.val('rce-centro'), competencia: U.val('rce-comp'), vencimento: U.val('rce-venc')
        });
        if (res.erro) return ERP.app.aviso(res.erro, 'erro');
        ERP.app.fecharModal();
        render();
        ERP.app.aviso(res.n ? res.n + ' campo(s) alterado(s).' : 'Nada mudou.', 'ok');
      } }]
    });
  }

  /* "Recebido" é esta tela com o filtro de situação já em recebido —
     o menu chama por aqui em vez de criar outra lista. */
  function abrirAba(aba) {
    U.setVal('rc-status', aba === 'recebidas' ? 'recebido' : 'aberto');
    render();
  }

  return { montar: montar, render: render, abrirAba: abrirAba, cancelarDocumento: cancelarDocumento,
    perguntarVinculos: perguntarVinculos };
})();
