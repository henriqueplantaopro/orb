/* ERP · ui-contratos.js — gestão de contratos.

   O contrato é a origem da receita: diz quanto cada linha de projeto
   fatura por mês, até quando vale e quando reajusta. Duas coisas
   importam mais que o cadastro em si — a vigência gritar antes de
   vencer, e o valor do contrato poder virar a previsão do mês. */
window.ERP = window.ERP || {};

ERP.contratos = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let filtro = 'vigentes';
  let parte = 'cliente';   // aba: contratos com clientes ou com fornecedores
  /* v280: o lado do contrato aberto no formulário. No de FORNECEDOR a
     linha pergunta o centro de custo (projeto ou despesa da empresa);
     no de CLIENTE pergunta o PROJETO, só entre os projetos. */
  let itensFornecedor = false;
  let abertos = new Set();

  function montar() {
    document.querySelectorAll('#ct-nav button').forEach(function (b) {
      b.addEventListener('click', function () { filtro = this.dataset.ct; render(); });
    });
    document.querySelectorAll('#ct-parte button').forEach(function (b) {
      b.addEventListener('click', function () { parte = this.dataset.parte; abertos.clear(); render(); });
    });
    U.el('ct-novo').addEventListener('click', function () { editar(null); });
    U.el('ct-aplicar').addEventListener('click', aplicarNasPrevisoes);
  }

  const nomeCliente = id => (D.clientes.find(function (c) { return c.id === id; }) || {}).nome || '—';
  const nomeFornecedor = id => (D.credor(id) || {}).nome || '—';
  /* Contrato de cliente é o que a empresa fatura; o de fornecedor é o
     que ela paga (aluguel, software, contabilidade, manutenção). Os
     dois moram no mesmo módulo, em abas separadas. */
  const ehFornecedor = c => (c.parte || 'cliente') === 'fornecedor';
  const nomeContraparte = c => ehFornecedor(c) ? nomeFornecedor(c.fornecedor) : nomeCliente(c.cliente);
  const rotTipo = t => D.TIPOS_CONTRATO[t] || t || '—';

  function render() {
    document.querySelectorAll('#ct-nav button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.ct === filtro);
    });
    document.querySelectorAll('#ct-parte button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.parte === parte);
    });
    const hoje = U.hoje();
    const todos = S.contratos({ parte: parte });
    const lista = todos.filter(function (c) {
      if (filtro === 'vigentes') return !c.encerrado && (!c.vigencia_fim || c.vigencia_fim >= hoje);
      if (filtro === 'vencendo') return !c.encerrado && c.vigencia_fim &&
        U.diasEntre(hoje, c.vigencia_fim) <= 90;
      if (filtro === 'reajuste') {
        if (c.encerrado || !c.reajuste_mes) return false;
        const d = U.diasEntre(hoje, c.reajuste_mes + '-01');
        return d <= 45;
      }
      if (filtro === 'encerrados') return c.encerrado || (c.vigencia_fim && c.vigencia_fim < hoje);
      return true;
    });
    const alertas = S.alertasContrato().filter(function (a2) {
      return ((a2.contrato.parte || 'cliente') === parte);
    });
    const mensal = lista.reduce(function (s, c) { return s + c.valor_mensal; }, 0);

    U.el('ct-saida').innerHTML =
      '<div class="pr-confere">' +
        '<span>Contratos <b>' + lista.length + ' de ' + todos.length + '</b></span>' +
        '<span>' + (parte === 'fornecedor' ? 'Despesa mensal contratada' : 'Valor mensal contratado') +
          ' <b>' + U.brl(mensal) + '</b></span>' +
        '<span>Ao ano <b>' + U.brl(Math.round(mensal * 12 * 100) / 100) + '</b></span>' +
        '<span>Alertas <b class="' + (alertas.length ? 'erro' : '') + '">' + alertas.length + '</b></span>' +
      '</div>' +
      blocoExemplos(todos) +
      blocoAlertas(alertas) +
      '<div class="tabela-rolagem" style="margin:10px -14px 0"><table><thead><tr>' +
      '<th style="width:18px"></th><th>Contrato</th><th>' +
      (parte === 'fornecedor' ? 'Fornecedor' : 'Cliente') + '</th><th>Tipo</th>' +
      '<th class="num">Valor mensal</th><th>Início</th><th>Fim da vigência</th>' +
      '<th>Reajuste</th><th>Situação</th><th></th>' +
      '</tr></thead><tbody>' +
      (lista.length ? lista.map(function (c) {
        const dias = c.vigencia_fim ? U.diasEntre(hoje, c.vigencia_fim) : null;
        const sit = c.encerrado ? { t: 'encerrado', c: 'b-cancelado' }
          : dias === null ? { t: 'sem vigência', c: 'b-pendente' }
          : dias < 0 ? { t: 'vencido há ' + Math.abs(dias) + 'd', c: 'b-reprovado' }
          : dias <= 30 ? { t: 'vence em ' + dias + 'd', c: 'b-reprovado' }
          : dias <= 90 ? { t: 'vence em ' + dias + 'd', c: 'b-pendente' }
          : { t: 'vigente', c: 'b-pago' };
        const aberto = abertos.has(c.id);
        return '<tr class="' + (c.encerrado ? 'cancelada' : '') + '" style="cursor:pointer" data-ct-ab="' + c.id + '">' +
          '<td class="sub">' + (aberto ? '▾' : '▸') + '</td>' +
          '<td class="desc">' + U.esc(c.numero) +
            (c.exemplo ? ' <span class="badge b-reprovado" title="vigência, índice e mês de reajuste ' +
              'não foram informados por você — são dados de exemplo">exemplo</span>' : '') +
            ((c.aditivos || []).length ? '<div class="sub">' + c.aditivos.length + ' aditivo(s)</div>' : '') + '</td>' +
          '<td class="desc">' + U.esc(nomeContraparte(c)) + '</td>' +
          '<td>' + U.esc(rotTipo(c.tipo)) + '</td>' +
          '<td class="num">' + U.brl(c.valor_mensal) + '</td>' +
          '<td class="mono">' + U.fData(c.vigencia_ini) + '</td>' +
          '<td class="mono">' + U.fData(c.vigencia_fim) + '</td>' +
          '<td>' + (c.reajuste_mes ? U.fComp(c.reajuste_mes) : '—') +
            (c.indice ? ' <span class="sub">' + U.esc(c.indice) + '</span>' : '') + '</td>' +
          '<td><span class="badge ' + sit.c + '">' + sit.t + '</span>' +
            (c.renovacao === 'automatica' ? '<div class="sub">renova automático</div>' : '') + '</td>' +
          '<td class="acoes">' +
            '<button class="btn-sm" data-ct-ed="' + c.id + '">Editar</button>' +
            '<button class="btn-sm" data-ct-ad="' + c.id + '">Aditivo</button></td></tr>' +
          (aberto ? detalhe(c) : '');
      }).join('')
        : '<tr><td colspan="10" class="vazio"><strong>Nenhum contrato neste filtro.</strong>' +
          'Cadastre pelo botão acima ou troque o filtro.</td></tr>') +
      '</tbody></table></div>' +
      '<div class="ajuda">Clique no contrato para abrir as linhas de projeto e o objeto. ' +
      'O valor mensal é a soma das linhas. Aditivo de prazo ' +
      'empurra a vigência; aditivo de valor reajusta as linhas pelo percentual e recalcula o mensal.</div>';

    ligar();
  }

  /* Contrato que veio do exemplo não pode ser confundido com dado real:
     os alertas dele valem tanto quanto a vigência que o gerou. */
  /* As linhas de projeto abrem para baixo em vez de virar coluna:
     com quatro linhas por contrato, a tabela ficava larga demais. */
  /* O que o contrato já mandou para o contas a pagar. Fica no
     detalhe, que abre para baixo — a coluna de ações já tem dois
     botões e um terceiro obrigaria a rolar a tabela de lado. */
  function blocoPagamentos(c) {
    if (c.parte !== 'fornecedor') return '';
    const cron = S.cronogramaContrato(c);
    const gerados = S.titulosDoContrato(c.id);
    const previstas = S.previsoesDoContrato(c.id).length;
    const total = cron.reduce(function (s, l) { return s + l.valor; }, 0);
    const podeGerar = S.podeMover('contratos') || S.pode('lancar') || S.pode('admin');
    return '<div style="margin-top:10px;padding-top:8px;border-top:1px solid #e6e9ee">' +
      '<b>Contas a pagar</b> · ' +
      (cron.length
        ? (c.pagamentos_variaveis
            ? 'cronograma digitado — ' + cron.length + ' parcela(s), ' + U.brl(total)
            : 'previsão mensal — ' + cron.length + ' parcela(s) ' +
              (c.vigencia_fim
                ? 'até ' + U.fData(c.vigencia_fim)
                : '<b>até ' + U.fData(cron[cron.length - 1].venc) + '</b> (contrato sem data de fim: ' +
                  'projeta doze meses à frente)') + ', ' + U.brl(total))
        /* DIZ QUAL CAMPO FALTA, em vez de um ou-outro que manda a
           pessoa abrir o cadastro para descobrir. */
        : '<span class="erro">não gera contas a pagar: ' +
          U.esc(S.porQueSemCronograma(c)) + '</span>') +
      (gerados.length
        ? '<div class="sub">Já lançado: ' + gerados.length + ' título(s), ' + previstas + ' ainda como previsão.</div>'
        : '<div class="sub">Ainda não lançado no financeiro.</div>') +
      (podeGerar && !c.encerrado && cron.length
        ? '<div class="ap-acoes"><button class="btn-sm btn-aprovar" data-ct-ger="' + c.id + '">' +
          (gerados.length ? 'Refazer previsões' : 'Gerar contas a pagar') + '</button></div>'
        : '') +
      '</div>';
  }

  function detalhe(c) {
    const itensC = c.itens || [];
    return '<tr><td></td><td colspan="9" style="background:#fafbfc;padding:10px 8px">' +
      (c.objeto ? '<div style="margin-bottom:8px"><b>Objeto:</b> ' + U.esc(c.objeto) + '</div>' : '') +
      '<table style="margin:0"><thead><tr><th>Projeto</th><th>Unidade</th><th>Tipo</th>' +
      '<th class="num">Valor mensal</th><th class="num">% do contrato</th></tr></thead><tbody>' +
      itensC.map(function (i) {
        const pj = D.centro(i.centro) || {};
        const parte = c.valor_mensal ? Math.round(i.valor / c.valor_mensal * 1000) / 10 : 0;
        return '<tr><td class="desc">' + U.esc(pj.curto || '?') + '</td>' +
          '<td>' + U.esc(pj.unidade || '—') + '</td>' +
          '<td class="sub">' + U.esc(D.TIPOS_SERVICO[pj.tipo_servico] || '—') + '</td>' +
          '<td class="num">' + U.brl(i.valor) + '</td>' +
          '<td class="num sub">' + U.num(parte) + '%</td></tr>';
      }).join('') +
      '<tr class="total"><td colspan="3">Total mensal</td>' +
      '<td class="num">' + U.brl(c.valor_mensal) + '</td><td></td></tr>' +
      '</tbody></table>' +
      ((c.aditivos || []).length
        ? '<div style="margin-top:8px"><b>Aditivos:</b><ul class="historico">' +
          c.aditivos.map(function (a) {
            return '<li>' + U.fData(a.data) + ' · ' + U.esc(a.numero) + ' · ' + U.esc(a.tipo) +
              (a.nova_vigencia ? ' — nova vigência ' + U.fData(a.nova_vigencia) : '') +
              (a.percentual ? ' — ' + U.num(a.percentual) + '%' : '') +
              (a.observacao ? ' · ' + U.esc(a.observacao) : '') + '</li>';
          }).join('') + '</ul></div>'
        : '') +
      (c.renovacao ? '<div class="ajuda">Renovação: ' + U.esc(c.renovacao) +
        (c.processo ? ' · processo ' + U.esc(c.processo) : '') +
        (c.forma_pagamento ? ' · pagamento por ' + U.esc(nomeForma(c.forma_pagamento)) : '') +
        '</div>'
        : (c.forma_pagamento
            ? '<div class="ajuda">Pagamento por ' + U.esc(nomeForma(c.forma_pagamento)) + '</div>' : '')) +
      blocoAnexos(c) +
      blocoPagamentos(c) +
      '</td></tr>';
  }

  const nomeForma = k =>
    (D.formasPagamento[k] && D.formasPagamento[k].nome) ||
    (k ? k.charAt(0).toUpperCase() + k.slice(1) : '');

  /* ── anexos do contrato ──────────────────────────────────
     O contrato assinado e a proposta vivem AQUI, no registro do
     contrato, e não numa pasta de rede que ninguém acha na hora da
     diligência. Mesma mecânica do cofre de habilitação: balde
     privado, link assinado de curta duração, nada público.

     A lista fica em `anexos`, uma coluna jsonb do próprio
     contrato — como `itens` e `aditivos`, que já são assim. Tabela
     nova exigiria mapa de sincronização, políticas próprias e um
     id a mais para manter; para um punhado de arquivos por
     contrato, o custo não se paga. */
  const TIPOS_ANEXO = [
    ['contrato', 'Contrato assinado'],
    ['proposta', 'Proposta'],
    ['aditivo', 'Aditivo'],
    ['edital', 'Edital / termo de referência'],
    ['outro', 'Outro']
  ];
  const nomeTipoAnexo = k =>
    (TIPOS_ANEXO.find(function (x) { return x[0] === k; }) || [k, k])[1];

  function blocoAnexos(c) {
    const lista = (c.anexos || []).slice().sort(function (x, y) {
      return String(y.em || '').localeCompare(String(x.em || ''));
    });
    const podeMexer = S.podeMover('contratos');
    return '<div style="margin-top:10px;padding-top:8px;border-top:1px solid #e6e9ee">' +
      '<b>Anexos</b>' +
      (podeMexer
        ? ' <button class="btn-sm" data-ct-anexar="' + U.esc(c.id) + '">+ anexar</button>' : '') +
      (lista.length
        ? '<ul class="historico">' + lista.map(function (an) {
            return '<li>' +
              '<span class="badge b-aguardando">' + U.esc(nomeTipoAnexo(an.tipo)) + '</span> ' +
              '<span class="mono">' + U.esc(an.nome) + '</span>' +
              (an.em ? ' <span class="sub">· ' + U.fData(String(an.em).slice(0, 10)) + '</span>' : '') +
              ' <button class="btn-sm" data-ct-ver="' + U.esc(c.id) + '|' + U.esc(an.id) + '">Ver</button>' +
              (podeMexer
                ? ' <button class="btn-sm btn-cancelar" data-ct-del="' + U.esc(c.id) + '|' +
                  U.esc(an.id) + '">Remover</button>' : '') +
              '</li>';
          }).join('') + '</ul>'
        : '<div class="sub">Nenhum arquivo anexado — o contrato assinado e a proposta entram aqui.</div>') +
      '</div>';
  }

  function anexar(id) {
    const c = S.contrato(id);
    if (!c) return;
    ERP.app.modal({
      titulo: 'Anexar ao contrato ' + U.esc(c.numero || ''),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="row2">' +
          '<div><label>O que é este arquivo *</label><select id="an-tipo">' +
            TIPOS_ANEXO.map(function (x) {
              return '<option value="' + x[0] + '">' + U.esc(x[1]) + '</option>';
            }).join('') + '</select></div>' +
          '<div><label>Arquivo *</label><input type="file" id="an-arq"></div>' +
        '</div>' +
        '<div class="ajuda" id="an-aviso">O arquivo fica guardado no servidor, em pasta privada: ' +
          'só quem tem o módulo de Contratos consegue abrir, e sempre por link temporário. ' +
          'PDF e imagem abrem na própria tela; os demais ficam para baixar.</div>',
      acoes: [{ txt: 'Anexar', cls: 'btn-aprovar', fn: function () { enviarAnexo(id); } }]
    });
  }

  /* v280: sobe vários arquivos de uma vez para o contrato (usado no
     próprio formulário). Mesmo balde e mesmo caminho do "+ anexar". */
  async function subirDocumentos(id, arquivos, tipo) {
    const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
    const res = { ok: 0, falhas: [] };
    if (!cli) { res.falhas.push('sem conexão com o servidor — anexe depois pelo "+ anexar"'); return res; }
    for (let i = 0; i < arquivos.length; i++) {
      const file = arquivos[i];
      const limpo = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
      const caminho = id + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '-' + limpo;
      try {
        const sub = await cli.storage.from('contratos').upload(caminho, file, { contentType: file.type || 'application/octet-stream' });
        if (sub.error) { res.falhas.push(file.name + ' (' + sub.error.message + ')'); continue; }
      } catch (e) { res.falhas.push(file.name + ' (' + (e.message || e) + ')'); continue; }
      const r = S.anexarAoContrato(id, { id: S.proximoId('ax'), tipo: tipo || 'outro', nome: file.name, path: caminho,
        tamanho: file.size, em: new Date().toISOString(), por: (S.usuario() || {}).nome || '' });
      if (r.erro) { res.falhas.push(file.name + ' (' + r.erro + ')'); continue; }
      res.ok++;
    }
    if (res.ok && ERP.persistencia && ERP.persistencia.sincronizar) { try { await ERP.persistencia.sincronizar(); } catch (_e) { /* tenta depois */ } }
    return res;
  }

  async function enviarAnexo(id) {
    const campo = U.el('an-arq');
    const file = campo && campo.files && campo.files[0];
    if (!file) return ERP.app.aviso('Escolha um arquivo.', 'erro');
    const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
    if (!cli) return ERP.app.aviso('Sem conexão com o banco — o anexo precisa do servidor.', 'erro');
    const c = S.contrato(id);
    if (!c) return;

    const aviso = U.el('an-aviso');
    if (aviso) aviso.textContent = 'enviando ' + file.name + '…';

    /* O nome do arquivo é limpo antes de virar caminho: acento,
       espaço e barra em nome de objeto no balde são fonte certa de
       arquivo que sobe e não abre. */
    const limpo = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
    const caminho = id + '/' + Date.now() + '-' +
      Math.random().toString(36).slice(2, 6) + '-' + limpo;

    const sub = await cli.storage.from('contratos')
      .upload(caminho, file, { contentType: file.type || 'application/octet-stream' });
    if (sub.error) {
      if (aviso) aviso.textContent = '';
      return ERP.app.aviso('Não enviou: ' + sub.error.message, 'erro');
    }

    const anexo = { id: S.proximoId('ax'), tipo: U.val('an-tipo') || 'outro',
      nome: file.name, path: caminho, tamanho: file.size,
      em: new Date().toISOString(), por: (S.usuario() || {}).nome || '' };
    const r = S.anexarAoContrato(id, anexo);
    if (ERP.app.erroDoRetorno(r)) return;
    ERP.app.fecharModal();
    render();
    ERP.app.aviso('Anexado ao contrato ' + (c.numero || '') + '.', 'ok');
  }

  function verAnexo(chave) {
    const p = String(chave).split('|');
    const c = S.contrato(p[0]);
    const an = ((c || {}).anexos || []).find(function (x) { return x.id === p[1]; });
    if (!an) return ERP.app.aviso('Anexo não encontrado.', 'erro');
    ERP.app.verDocumento({ bucket: 'contratos', path: an.path, nome: an.nome,
      titulo: nomeTipoAnexo(an.tipo) + ' · contrato ' + (c.numero || '') });
  }

  function removerAnexo(chave) {
    const p = String(chave).split('|');
    const c = S.contrato(p[0]);
    const an = ((c || {}).anexos || []).find(function (x) { return x.id === p[1]; });
    if (!an) return;
    ERP.app.modal({
      titulo: 'Remover anexo',
      fecharTxt: 'Cancelar',
      corpo: '<p>Remover <b>' + U.esc(an.nome) + '</b> do contrato ' +
        U.esc(c.numero || '') + '?</p>' +
        '<div class="ajuda">O arquivo sai do contrato e do servidor. Se ele for a única cópia do ' +
        'contrato assinado, não há como recuperá-lo depois.</div>',
      acoes: [{ txt: 'Remover', cls: 'btn-cancelar', fn: async function () {
        const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
        if (cli) await cli.storage.from('contratos').remove([an.path]);
        const r = S.removerAnexoDoContrato(c.id, an.id);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        render();
        ERP.app.aviso('Anexo removido.', 'ok');
      } }]
    });
  }

  /* ── EXCLUIR CONTRATO ────────────────────────────────────

     A função existia no store desde sempre, só para a administração,
     e não tinha botão em lugar nenhum da tela: um contrato lançado
     por engano — na aba errada, em duplicidade, com o número de
     outro — ficava no sistema para sempre. Antes de excluir, a tela
     diz o que vai embora junto: os anexos saem do servidor, e isso
     não volta. Título gerado o store recusa, e aí a saída é trocar o
     lado em vez de excluir. */
  function excluir(id) {
    const c = S.contrato(id);
    if (!c) return;
    const anexos = (c.anexos || []).filter(function (a) { return a.path; });
    const presos = S.titulosDoContrato(id) || [];
    ERP.app.modal({
      titulo: 'Excluir contrato ' + U.esc(c.numero || ''),
      fecharTxt: 'Cancelar',
      corpo: '<p>Excluir o contrato <b>' + U.esc(c.numero || '') + '</b> — ' +
          U.esc(nomeContraparte(c)) + '?</p>' +
        (presos.length
          ? '<div class="ajuda erro">Este contrato já gerou <b>' + presos.length +
            ' título(s)</b> no contas a pagar. Cancele os títulos primeiro. Se o problema é só o ' +
            'lado em que ele foi cadastrado, use <b>Este contrato é</b> no formulário em vez de ' +
            'excluir — o histórico se mantém.</div>'
          : '<div class="ajuda">Sai o contrato, as linhas de projeto, o cronograma e o histórico de ' +
            'aditivos.' + (anexos.length
              ? ' Os <b>' + anexos.length + ' arquivo(s) anexados saem também do servidor</b> — se o ' +
                'PDF assinado só existir aqui, não há como recuperá-lo.'
              : '') + ' Não há como desfazer.</div>' +
            '<div class="ajuda">Se o problema é só o lado em que ele foi cadastrado (cliente x ' +
            'fornecedor), use <b>Este contrato é</b> no formulário: o contrato troca de aba e o ' +
            'histórico se mantém.</div>'),
      acoes: presos.length ? [] : [{ txt: 'Excluir', cls: 'btn-cancelar', fn: async function () {
        /* O store decide ANTES de apagar arquivo nenhum: recusado,
           os anexos continuam onde estão. */
        const r = S.excluirContrato(id);
        if (ERP.app.erroDoRetorno(r)) return;
        const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
        if (cli && anexos.length) {
          try { await cli.storage.from('contratos').remove(anexos.map(function (a) { return a.path; })); }
          catch (e) { ERP.app.aviso('Contrato excluído, mas os arquivos continuam no servidor.', 'erro'); }
        }
        ERP.app.fecharModal();
        render();
        ERP.app.aviso('Contrato ' + (c.numero || '') + ' excluído.', 'ok');
      } }]
    });
  }

  function blocoExemplos(todos) {
    const ex = todos.filter(function (c) { return c.exemplo; });
    if (!ex.length) return '';
    return '<div class="aviso" style="margin:10px 0;border-left-color:var(--red)">' +
      '<b>' + ex.length + ' contrato(s) com dados de exemplo:</b> ' +
      ex.map(function (c) { return U.esc(c.numero); }).join(', ') + '. ' +
      'Número, processo e valor mensal vieram das notas e da sua tabela de previsões; ' +
      '<b>vigência, índice e mês de reajuste foram preenchidos para testar o alerta e não são reais</b>. ' +
      'Os avisos de vencimento desses contratos só valem depois que você editar e confirmar as datas — ' +
      'editar tira a marca de exemplo.</div>';
  }

  function blocoAlertas(alertas) {
    if (!alertas.length) return '';
    return '<div class="aviso" style="margin:10px 0">' +
      '<b>' + alertas.length + ' aviso(s) de contrato:</b><ul style="margin:6px 0 0 16px">' +
      alertas.map(function (a) {
        return '<li>' + U.esc(a.contrato.numero) +
          (a.contrato.exemplo ? ' <span class="badge b-reprovado">exemplo</span>' : '') +
          ' (' + U.esc(nomeContraparte(a.contrato).slice(0, 34)) + ' · ' +
            (ehFornecedor(a.contrato) ? 'fornecedor' : 'cliente') + ') ' + U.esc(a.texto) +
          ' — ' + U.brl(a.contrato.valor_mensal) + '/mês' +
          (a.contrato.exemplo ? ' (data não confirmada)' : '') + '</li>';
      }).join('') + '</ul></div>';
  }

  /* ── cadastro ───────────────────────────────────────────*/
  let itens = [];
  /* Cronograma de pagamentos variáveis. Vive ao lado de `itens`
     porque é a mesma história: lista editável que a tela monta e
     o store valida. */
  let parcelas = [];
  let montagem = {};   // v287: valores do "Montar parcelas" enquanto o formulário está aberto

  /* Cliente ou projeto que ainda não existe se cadastra daqui, sem
     perder o que já foi digitado: o formulário é guardado, o cadastro
     abre por cima e o contrato volta com tudo no lugar. */
  function lerRascunho() {
    lerItens();
    return {
      /* O LADO ENTRA NO RASCUNHO. Sem isso, trocar de cliente para
         fornecedor redesenhava o formulário com o lado antigo de
         volta — a troca não tinha como acontecer. */
      parte: U.el('ct-parte-sel') ? U.val('ct-parte-sel') : null,
      numero: U.val('ct-num'), tipo: U.val('ct-tipo'), processo: U.val('ct-proc'),
      cliente: U.el('ct-cli') ? U.val('ct-cli') : '',
      fornecedor: U.el('ct-forn') ? U.val('ct-forn') : '',
      conta: U.el('ct-conta') ? U.val('ct-conta') : '',
      objeto: U.val('ct-obj'),
      vigencia_ini: U.val('ct-ini'), vigencia_fim: U.val('ct-fim'),
      renovacao: U.val('ct-ren'), indice: U.val('ct-idx'), reajuste_mes: U.val('ct-reaj'),
      /* As condições comerciais também entram no rascunho: sem elas,
         usar "+ cadastrar cliente" no meio do contrato apagava
         vencimento, multa, juros, regras, garantia e contato. */
      forma_pagamento: U.val('ct-forma'),
      dia_vencimento: U.val('ct-dia-venc'), prazo_dias: U.val('ct-prazo'),
      dia_entrega_nf: U.val('ct-dia-nf'), multa_atraso_pct: U.val('ct-multa'),
      juros_mes_pct: U.val('ct-juros'), correcao_atraso: U.val('ct-corr'),
      regra_reajuste: U.val('ct-regra-reaj'), regra_renovacao: U.val('ct-regra-ren'),
      aviso_rescisao_dias: U.val('ct-aviso'), garantia: U.val('ct-garantia'),
      contato_cobranca: U.val('ct-contato'),
      observacao: U.val('ct-obs'), itens: itens.slice(),
      pagamentos_variaveis: U.el('ct-var') ? U.el('ct-var').checked : false,
      parcelas_previstas: parcelas.slice(),
      encerrado: U.el('ct-enc') ? U.el('ct-enc').checked : false
    };
  }

  function cadastrarDentro(tipo) {
    const rascunho = lerRascunho();
    if (tipo === 'cliente') {
      ERP.cadastros.editarCliente(null, function (novoId) {
        if (novoId) rascunho.cliente = novoId;         // já vem escolhido
        editar(idEmEdicao, rascunho);
      });
    } else {
      ERP.cadastros.editarProjeto(null, function (novoId) {
        if (novoId) {
          const vago = rascunho.itens.find(function (i) { return !i.centro; });
          if (vago) vago.centro = novoId;
          else rascunho.itens.push({ centro: novoId, valor: 0 });
        }
        editar(idEmEdicao, rascunho);
      });
    }
  }

  let idEmEdicao = null;

  function editar(id, rascunho) {
    idEmEdicao = id;
    /* Contrato novo herda a aba aberta; contrato existente manda no
       que é — a menos que a administração esteja justamente trocando
       o lado, e aí vale o que está escolhido no formulário. */
    const fornec = (rascunho && rascunho.parte)
      ? rascunho.parte === 'fornecedor'
      : (id ? (S.contrato(id) || {}).parte === 'fornecedor' : parte === 'fornecedor');
    const base = S.contrato(id);
    const c = rascunho ? Object.assign({}, base || {}, rascunho) : base;
    itensFornecedor = fornec;
    itens = (c && c.itens && c.itens.length)
      ? c.itens.map(function (i) { return { centro: i.centro, valor: i.valor }; })
      : [{ centro: '', valor: 0 }];
    montagem = {};
    parcelas = (c && c.parcelas_previstas && c.parcelas_previstas.length)
      ? c.parcelas_previstas.map(function (p) { return { venc: p.venc, valor: p.valor, obs: p.obs || '' }; })
      : [];

    ERP.app.modal({
      titulo: (id ? 'Contrato ' + (c ? c.numero : '') : 'Novo contrato') +
        (fornec ? ' · com fornecedor (a pagar)' : ' · com cliente (a faturar)'),
      corpo:
        '<div class="row3"><div><label>Número *</label><input id="ct-num" value="' + U.esc(c ? c.numero : '') + '"></div>' +
        '<div><label>Tipo</label><select id="ct-tipo">' +
          Object.keys(D.TIPOS_CONTRATO).map(function (k) {
            return '<option value="' + k + '"' + (c && c.tipo === k ? ' selected' : '') + '>' +
              U.esc(D.TIPOS_CONTRATO[k]) + '</option>';
          }).join('') + '</select></div>' +
        '<div><label>Processo / edital</label><input id="ct-proc" value="' + U.esc(c ? (c.processo || '') : '') + '"></div></div>' +
        /* CONTRATO CADASTRADO DO LADO ERRADO.

           O responsável por contratos lançou um contrato de
           FORNECEDOR dentro da aba de clientes. Até aqui o lado vinha
           da aba aberta e nunca mais mudava: o contrato ficava para
           sempre do lado errado, sem edição e sem exclusão. A troca é
           da administração, porque muda de que lado o dinheiro anda
           — e o store recusa a troca se o contrato já gerou título. */
        (id && S.pode('admin')
          ? '<div style="margin-top:8px"><label for="ct-parte-sel">Este contrato é</label>' +
            '<select id="ct-parte-sel">' +
              '<option value="cliente"' + (fornec ? '' : ' selected') + '>com CLIENTE — a empresa fatura (a receber)</option>' +
              '<option value="fornecedor"' + (fornec ? ' selected' : '') + '>com FORNECEDOR — a empresa paga (a pagar)</option>' +
            '</select>' +
            '<span class="sub">Trocar o lado troca a contraparte: o cliente (ou o fornecedor e a ' +
              'natureza da despesa) do lado antigo é apagado, e o formulário pede o do lado novo.</span></div>'
          : '') +
        (fornec
          /* Contrato de fornecedor: a contraparte é um credor e a
             despesa precisa de natureza (plano de contas) pra cair no
             lugar certo da DRE quando virar título. */
          ? '<div class="row2"><div><label>Fornecedor *</label><select id="ct-forn">' +
              '<option value="">Escolher…</option>' +
              D.credores.filter(function (x) { return x.ativo !== false && x.tipo !== 'medico' && x.tipo !== 'funcionario'; })
                .sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome)); })
                .map(function (x) {
                  return '<option value="' + x.id + '"' + (c && c.fornecedor === x.id ? ' selected' : '') + '>' +
                    U.esc(x.nome) + '</option>';
                }).join('') + '</select>' +
              /* Cadastrar o fornecedor aqui: contrato novo costuma
                 vir com fornecedor novo, e mandar sair da tela
                 perde tudo que já foi digitado. */
              (S.podeMover('cadastros') || S.podeMover('contratos')
                ? '<button type="button" class="btn-sm" id="ct-novo-forn" ' +
                  'style="margin-top:4px">+ cadastrar fornecedor</button>' : '') +
            '</div>' +
            '<div><label>Natureza da despesa *</label><select id="ct-conta">' +
              '<option value="">Escolher…</option>' +
              D.plano.filter(function (x) { return x.nivel === 2 && x.tipo !== 'receita'; }).map(function (x) {
                return '<option value="' + x.cod + '"' + (c && c.conta === x.cod ? ' selected' : '') + '>' +
                  U.esc(x.cod + ' ' + x.nome) + '</option>';
              }).join('') + '</select></div></div>'
          /* v272: quem não cadastra cliente (perfil de lançamento)
             escolhe só entre os que já existem. Cliente novo é pedido
             por fora a quem administra cadastros; o contrato espera. */
          : '<label>Cliente *' + (S.podeCadastrarClienteProjeto()
              ? ' <button class="btn-ghost" id="ct-novo-cli" type="button" ' +
                'style="float:right;padding:0">+ cadastrar cliente</button>' : '') +
            '</label><select id="ct-cli">' +
            '<option value="">Escolher…</option>' +
            /* v154: cliente inativo sai da lista, menos o que já
               está escolhido neste contrato — senão o select abriria
               em "Escolher…" e salvar apagaria o vínculo sozinho. */
            D.clientes.filter(function (x) {
              return x.ativo !== false || (c && c.cliente === x.id);
            }).map(function (x) {
              return '<option value="' + x.id + '"' + (c && c.cliente === x.id ? ' selected' : '') + '>' +
                U.esc(x.nome) + (x.ativo === false ? ' (inativo)' : '') + '</option>';
            }).join('') + '</select>' +
            (S.podeCadastrarClienteProjeto() ? '' :
              '<div class="ajuda">O cliente não está na lista? Peça o cadastro a quem cuida dos cadastros ' +
              'e volte aqui depois — o contrato só é salvo com cliente já cadastrado.</div>')) +
        '<label>Objeto</label><textarea id="ct-obj">' + U.esc(c ? (c.objeto || '') : '') + '</textarea>' +
        '<div class="row3"><div><label>Início da vigência *</label><input type="date" id="ct-ini" value="' +
          (c ? c.vigencia_ini : '') + '"></div>' +
        '<div><label>Fim da vigência *</label><input type="date" id="ct-fim" value="' +
          (c ? c.vigencia_fim : '') + '"></div>' +
        '<div><label>Renovação</label><select id="ct-ren">' +
          [['prorrogavel', 'prorrogável por aditivo'], ['automatica', 'automática'], ['nao', 'não renova']]
            .map(function (o) {
              return '<option value="' + o[0] + '"' + (c && c.renovacao === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') + '</select></div></div>' +
        '<div class="row2"><div><label>Índice de reajuste</label><select id="ct-idx">' +
          ['', 'IPCA', 'IGPM', 'INPC', 'IPCA-E', 'contratual'].map(function (t) {
            return '<option value="' + t + '"' + (c && c.indice === t ? ' selected' : '') + '>' + (t || '—') + '</option>';
          }).join('') + '</select></div>' +
        '<div><label>Mês do próximo reajuste</label><input type="month" id="ct-reaj" value="' +
          (c ? (c.reajuste_mes || '') : '') + '"></div></div>' +
        '<h2 style="font-size:12px;margin:14px 0 6px">Pagamento e reajuste previstos em contrato</h2>' +
        /* A FORMA DE PAGAMENTO é do contrato, não do credor: o
           mesmo hospital pode pagar um contrato por empenho e
           outro por boleto, e é no contrato que isso está escrito.
           No contrato de cliente ela diz como o dinheiro ENTRA; no
           de fornecedor, como SAI. */
        '<div class="row2">' +
          '<div><label>Forma de pagamento</label><select id="ct-forma">' +
            '<option value="">Não informada</option>' +
            Object.keys(D.formasPagamento).map(function (k) {
              return '<option value="' + k + '"' +
                (c && c.forma_pagamento === k ? ' selected' : '') + '>' +
                U.esc(D.formasPagamento[k].nome) + '</option>';
            }).join('') +
            /* Empenho e precatório não são formas de pagar do
               cadastro de credor — são do contrato público, e é
               aqui que precisam existir. */
            ['empenho', 'depósito judicial', 'outra'].map(function (k) {
              return '<option value="' + k + '"' +
                (c && c.forma_pagamento === k ? ' selected' : '') + '>' +
                U.esc(k.charAt(0).toUpperCase() + k.slice(1)) + '</option>';
            }).join('') + '</select></div>' +
          '<div><label>Dia de vencimento</label><input class="num" id="ct-dia-venc" inputmode="numeric" placeholder="ex.: 10" value="' +
            (c && c.dia_vencimento ? c.dia_vencimento : '') + '"></div></div>' +
        '<div class="row2">' +
          '<div><label>Prazo de pagamento (dias após a NF)</label><input class="num" id="ct-prazo" inputmode="numeric" value="' +
            (c && c.prazo_dias ? c.prazo_dias : '') + '"></div>' +
          '<div><label>Dia limite para entrega da NF</label><input class="num" id="ct-dia-nf" inputmode="numeric" placeholder="ex.: 5" value="' +
            (c && c.dia_entrega_nf ? c.dia_entrega_nf : '') + '"></div></div>' +
        '<div class="row3">' +
          '<div><label>Multa por atraso (%)</label><input class="num" id="ct-multa" inputmode="decimal" value="' +
            U.num(c ? (c.multa_atraso_pct || 0) : 0) + '"></div>' +
          '<div><label>Juros de mora (% ao mês)</label><input class="num" id="ct-juros" inputmode="decimal" value="' +
            U.num(c ? (c.juros_mes_pct || 0) : 0) + '"></div>' +
          '<div><label>Correção do atraso</label><select id="ct-corr">' +
            [['', '—'], ['ipca', 'IPCA'], ['igpm', 'IGPM'], ['selic', 'SELIC'], ['contratual', 'conforme contrato']]
              .map(function (o) { return '<option value="' + o[0] + '"' +
                (c && c.correcao_atraso === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
            '</select></div></div>' +
        '<div class="row2">' +
          '<div><label>Regra de reajuste</label><input id="ct-regra-reaj" placeholder="ex.: anual pelo IPCA, na data-base de assinatura" value="' +
            U.esc(c ? (c.regra_reajuste || '') : '') + '"></div>' +
          '<div><label>Regra de renovação</label><input id="ct-regra-ren" placeholder="ex.: automática por 12 meses, aviso 60 dias antes" value="' +
            U.esc(c ? (c.regra_renovacao || '') : '') + '"></div></div>' +
        '<div class="row3">' +
          '<div><label>Aviso prévio para rescisão (dias)</label><input class="num" id="ct-aviso" inputmode="numeric" value="' +
            (c && c.aviso_rescisao_dias ? c.aviso_rescisao_dias : '') + '"></div>' +
          '<div><label>Garantia contratual</label><input id="ct-garantia" placeholder="caução, seguro, fiança…" value="' +
            U.esc(c ? (c.garantia || '') : '') + '"></div>' +
          '<div><label>Contato do cliente para cobrança</label><input id="ct-contato" placeholder="nome / e-mail / telefone" value="' +
            U.esc(c ? (c.contato_cobranca || '') : '') + '"></div></div>' +
        '<h2 style="font-size:12px;margin:14px 0 6px">' +
          (fornec ? 'Centro de custo e valor mensal' : 'Projeto deste contrato e valor mensal') +
          (S.podeCadastrarClienteProjeto()
            ? '<button class="btn-ghost" id="ct-novo-pj" type="button" style="float:right;padding:0">' +
              '+ cadastrar projeto</button>' : '') + '</h2>' +
        '<div id="ct-itens"></div>' +
        /* O cronograma só existe no contrato que a empresa PAGA. No
           contrato de cliente o dinheiro entra pelo faturamento, que
           tem o seu próprio caminho. */
        (fornec
          ? '<h2 style="font-size:12px;margin:14px 0 6px">Programação de pagamento</h2>' +
            '<label style="display:flex;gap:7px;align-items:flex-start;font-weight:400">' +
              '<input type="checkbox" id="ct-var" style="width:auto;margin-top:3px"' +
              (c && c.pagamentos_variaveis ? ' checked' : '') + '> ' +
              '<span>Pagamentos variáveis — entrada + parcelas, ou datas e valores um a um<br>' +
              '<span class="sub">Sem marcar, o sistema prevê uma parcela por mês dentro da vigência, ' +
              'no dia de vencimento combinado, pelo valor mensal das linhas de projeto.</span></span></label>' +
            '<div id="ct-cron"></div>'
          : '') +
        /* v280: os documentos sobem no próprio cadastro (antes só
           dava depois de salvo, pelo "+ anexar" da lista). */
        (S.podeMover('contratos')
          ? '<h2 style="font-size:12px;margin:14px 0 6px">Documentos</h2>' +
            '<div class="row2"><div><label for="ct-doc-tipo">O que são</label><select id="ct-doc-tipo">' +
              TIPOS_ANEXO.map(function (x) { return '<option value="' + x[0] + '">' + U.esc(x[1]) + '</option>'; }).join('') +
              '</select></div>' +
            '<div><label for="ct-doc-arq">Arquivos</label><input type="file" id="ct-doc-arq" multiple></div></div>' +
            '<div class="ajuda">Sobem ao salvar o contrato. ' + ((c && (c.anexos || []).length)
              ? 'Este contrato já tem ' + c.anexos.length + ' arquivo(s) — ficam como estão.' : 'Contrato assinado, proposta, aditivo, edital…') + '</div>'
          : '') +
        '<label>Observação</label><textarea id="ct-obs">' + U.esc(c ? (c.observacao || '') : '') + '</textarea>' +
        (c ? '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
             '<input type="checkbox" id="ct-enc" style="width:auto"' + (c.encerrado ? ' checked' : '') + '> ' +
             'contrato encerrado</label>' : ''),
      acoes: (idEmEdicao && S.pode('admin')
        ? [{ txt: 'Excluir contrato', cls: 'btn-cancelar', fn: function () { excluir(idEmEdicao); } }]
        : []).concat([{ txt: idEmEdicao ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        lerItens();
        lerParcelas();
        const r = S.salvarContrato({
          pagamentos_variaveis: U.el('ct-var') ? U.el('ct-var').checked : false,
          parcelas_previstas: parcelas,
          id: idEmEdicao, numero: U.val('ct-num'), tipo: U.val('ct-tipo'),
          processo: U.val('ct-proc'),
          /* parte vem da aba (contrato novo) ou do próprio contrato */
          parte: fornec ? 'fornecedor' : 'cliente',
          cliente: U.el('ct-cli') ? U.val('ct-cli') : '',
          fornecedor: U.el('ct-forn') ? U.val('ct-forn') : '',
          conta: U.el('ct-conta') ? U.val('ct-conta') : '',
          objeto: U.val('ct-obj'),
          vigencia_ini: U.val('ct-ini'), vigencia_fim: U.val('ct-fim'),
          renovacao: U.val('ct-ren'), indice: U.val('ct-idx'), reajuste_mes: U.val('ct-reaj'),
          forma_pagamento: U.val('ct-forma') || null,
          dia_vencimento: parseInt(U.val('ct-dia-venc'), 10) || null,
          prazo_dias: parseInt(U.val('ct-prazo'), 10) || null,
          dia_entrega_nf: parseInt(U.val('ct-dia-nf'), 10) || null,
          multa_atraso_pct: U.parseValor(U.val('ct-multa')),
          juros_mes_pct: U.parseValor(U.val('ct-juros')),
          correcao_atraso: U.val('ct-corr'),
          regra_reajuste: U.val('ct-regra-reaj'), regra_renovacao: U.val('ct-regra-ren'),
          aviso_rescisao_dias: parseInt(U.val('ct-aviso'), 10) || null,
          garantia: U.val('ct-garantia'), contato_cobranca: U.val('ct-contato'),
          observacao: U.val('ct-obs'), itens: itens,
          encerrado: U.el('ct-enc') ? U.el('ct-enc').checked : false
        });
        if (ERP.app.erroDoRetorno(r)) return;
        /* v280: os arquivos escolhidos sobem agora, já com o contrato gravado */
        const docsEscolhidos = U.el('ct-doc-arq') && U.el('ct-doc-arq').files ? Array.prototype.slice.call(U.el('ct-doc-arq').files) : [];
        const tipoDocs = U.val('ct-doc-tipo') || 'contrato';
        ERP.app.fecharModal();
        if (docsEscolhidos.length) {
          subirDocumentos(r.contrato.id, docsEscolhidos, tipoDocs).then(function (res) {
            render();
            ERP.app.aviso(res.ok + ' documento(s) anexado(s) ao contrato ' + (r.contrato.numero || '') + '.' +
              (res.falhas.length ? ' NÃO entraram: ' + res.falhas.join(' · ') : ''), res.falhas.length ? 'erro' : 'ok');
          });
        }
        /* Trocou de lado: o contrato sai da aba aberta e vai para a
           outra. Sem dizer isso, a tela parece ter perdido o
           contrato que acabou de ser salvo. */
        const mudouDeLado = (r.contrato.parte || 'cliente') !== (fornec ? 'fornecedor' : 'cliente') ||
          (c && (c.parte || 'cliente') !== (r.contrato.parte || 'cliente'));
        ERP.app.aviso('Contrato salvo: ' + U.brl(r.contrato.valor_mensal) + '/mês.' +
          (mudouDeLado
            ? ' Agora é contrato com ' + (r.contrato.parte === 'fornecedor' ? 'FORNECEDOR' : 'CLIENTE') +
              ' — ele está na outra aba.'
            : ''), 'ok');
        if (mudouDeLado) { parte = r.contrato.parte === 'fornecedor' ? 'fornecedor' : 'cliente'; }
        render();
        /* O contrato dizia quanto e até quando, e nada disso chegava
           ao financeiro. Agora pergunta na hora — e não gera sozinho,
           porque gerar doze parcelas no contas a pagar sem avisar é
           pior que não gerar. */
        if (r.contrato.parte === 'fornecedor' && !r.contrato.encerrado &&
            !S.titulosDoContrato(r.contrato.id).length) {
          oferecerGeracao(r.contrato.id);
        }
      } }]),
      aoAbrir: function () {
        renderItens();
        renderCronograma();
        if (U.el('ct-var')) {
          U.el('ct-var').addEventListener('change', function () {
            lerParcelas();
            if (this.checked && !parcelas.length) parcelas = [{ venc: '', valor: 0, obs: '' }];
            renderCronograma();
          });
        }
        if (rascunho) {
          [['ct-dia-venc', 'dia_vencimento'], ['ct-prazo', 'prazo_dias'], ['ct-dia-nf', 'dia_entrega_nf'],
           ['ct-multa', 'multa_atraso_pct'], ['ct-juros', 'juros_mes_pct'], ['ct-corr', 'correcao_atraso'],
           ['ct-regra-reaj', 'regra_reajuste'], ['ct-regra-ren', 'regra_renovacao'],
           ['ct-aviso', 'aviso_rescisao_dias'], ['ct-garantia', 'garantia'],
           ['ct-contato', 'contato_cobranca'], ['ct-obs', 'observacao'],
           ['ct-num', 'numero'], ['ct-proc', 'processo'], ['ct-obj', 'objeto'],
           ['ct-ini', 'vigencia_ini'], ['ct-fim', 'vigencia_fim'], ['ct-reaj', 'reajuste_mes']
          ].forEach(function (par) {
            if (U.el(par[0]) && rascunho[par[1]] !== undefined && rascunho[par[1]] !== '') U.setVal(par[0], rascunho[par[1]]);
          });
        }
        /* Trocar o lado redesenha o formulário: o campo de cliente e
           o par fornecedor+natureza são blocos diferentes, e o que
           for digitado até aqui é preservado pelo rascunho. */
        if (U.el('ct-parte-sel')) {
          U.el('ct-parte-sel').addEventListener('change', function () {
            editar(idEmEdicao, lerRascunho());
          });
        }
        // no contrato de fornecedor não existe o botão de cadastrar cliente
        if (U.el('ct-novo-cli')) U.el('ct-novo-cli').addEventListener('click', function () { cadastrarDentro('cliente'); });
        if (U.el('ct-novo-pj')) U.el('ct-novo-pj').addEventListener('click', function () { cadastrarDentro('projeto'); });
      }
    });
  }

  function renderItens() {
    const box = U.el('ct-itens');
    const total = itens.reduce(function (s, i) { return s + (i.valor || 0); }, 0);
    const porUni = {};
    /* Projeto INATIVO que já está no contrato continua na lista (com
       a marca): antes ele não aparecia no select, e salvar o contrato
       apagava aquela linha — um contrato de R$ 70.000 caiu pra
       R$ 20.000 só por ser reaberto. */
    const usados = {};
    itens.forEach(function (i) { if (i.centro) usados[i.centro] = true; });

    /* Nem todo contrato é de projeto. Tarifa de banco, aluguel da
       filial, software da empresa inteira — nada disso pertence a
       um hospital específico, e obrigar a escolher um fazia o custo
       de todo mundo cair no projeto que a pessoa escolheu por
       falta de opção.

       Os quatro centros administrativos entram na lista, num grupo
       próprio no ALTO: é o que a pessoa procura quando o contrato
       não é de projeto.

       - Geral: despesa da empresa, sem endereço certo
       - Matriz SP, Filial RJ, Filial CE: despesa daquela casa

       A diferença entre eles não é o rateio — todos rateiam para
       os projetos —, é saber quanto cada casa custa. */
    const ADMIN = ['geral', 'matriz', 'filial'];
    /* v280: contrato com CLIENTE é sempre de um projeto — despesa da
       empresa não fatura. Quem só vê alguns projetos no faturamento
       escolhe entre eles. */
    const admins = !itensFornecedor ? [] : D.centros.filter(function (c) {
      return ADMIN.indexOf(c.tipo) > -1 && (c.ativo !== false || usados[c.id]);
    });
    if (admins.length) porUni['Sem projeto · despesa da empresa'] = admins;
    const meus = S.projetosDoPerfil ? S.projetosDoPerfil() : null;

    D.centros.filter(function (c) {
      return c.tipo === 'projeto' && (c.ativo || usados[c.id]) &&
        (itensFornecedor || !meus || meus.indexOf(c.id) > -1 || usados[c.id]);
    }).forEach(function (c) {
      (porUni[c.unidade || '—'] = porUni[c.unidade || '—'] || []).push(c);
    });
    box.innerHTML = itens.map(function (i, ix) {
      return '<div class="rateio-lin">' +
        '<select data-i="' + ix + '" data-c="centro"><option value="">' + (itensFornecedor ? 'Escolher centro de custo…' : 'Escolher projeto…') + '</option>' +
          /* O grupo administrativo vem PRIMEIRO: quem cadastra um
             contrato de banco procura por ele, e rolar a lista
             inteira de hospitais para achar "Geral" no fim é o
             caminho mais curto para escolher um projeto errado. */
          Object.keys(porUni).sort(function (a3, b3) {
            const adm = 'Sem projeto · despesa da empresa';
            if (a3 === adm) return -1;
            if (b3 === adm) return 1;
            return a3.localeCompare(b3, 'pt-BR');
          }).map(function (u) {
            return '<optgroup label="' + U.esc(u) + '">' + porUni[u].map(function (c) {
              return '<option value="' + c.id + '"' + (c.id === i.centro ? ' selected' : '') + '>' +
                U.esc(c.curto) + (c.codigo ? ' · ' + U.esc(c.codigo) : '') + (c.ativo ? '' : ' (inativo)') + '</option>';
            }).join('') + '</optgroup>';
          }).join('') + '</select>' +
        '<input class="num" data-i="' + ix + '" data-c="valor" inputmode="decimal" value="' + U.num(i.valor) + '">' +
        '<button class="btn-ghost" data-rem="' + ix + '" type="button">✕</button>' +
      '</div>';
    }).join('') +
    '<div class="rateio-pe"><button class="btn-sm" id="ct-add-item" type="button">+ outra linha</button>' +
      '<span class="soma">' + U.brl(total) + ' / mês</span></div>';

    box.querySelectorAll('select,input').forEach(function (e) {
      e.addEventListener('change', function () {
        lerItens();
        renderItens();
      });
    });
    /* v280: projeto / centro de custo com busca por texto */
    if (U.selectComBusca) {
      box.querySelectorAll('select[data-c="centro"]').forEach(function (sel) {
        U.selectComBusca(sel, { placeholder: itensFornecedor ? 'Digite o centro de custo ou o projeto…' : 'Digite o nome do projeto…', flutuante: true });
      });
    }
    box.querySelectorAll('[data-rem]').forEach(function (b) {
      b.addEventListener('click', function () {
        itens.splice(+this.dataset.rem, 1);
        if (!itens.length) itens = [{ centro: '', valor: 0 }];
        renderItens();
      });
    });
    /* Fornecedor novo sem sair do contrato. Nasce pendente de
       aprovação: quem cadastra aqui está montando o contrato, e
       conferir dados bancários é ato do financeiro. */
    const bNf = U.el('ct-novo-forn');
    if (bNf && !bNf.dataset.ligado) {
      bNf.dataset.ligado = '1';
      bNf.addEventListener('click', function () {
        ERP.app.modal({
          titulo: 'Cadastrar fornecedor',
          fecharTxt: 'Cancelar',
          corpo:
            '<label for="cf-nome">Razão social ou nome *</label>' +
            '<input id="cf-nome" placeholder="como está no contrato">' +
            '<div class="row2" style="margin-top:8px">' +
              '<div><label for="cf-doc">CNPJ ou CPF</label>' +
                '<input id="cf-doc" inputmode="numeric" placeholder="só números"></div>' +
              '<div><label for="cf-fone">Telefone</label>' +
                '<input id="cf-fone" placeholder="opcional"></div>' +
            '</div>' +
            '<div class="ajuda">Dados bancários ficam para o financeiro conferir antes do ' +
            'primeiro pagamento — o cadastro nasce pendente de aprovação.</div>' +
            '<div id="cf-erro"></div>',
          acoes: [{ txt: 'Cadastrar e usar', cls: 'btn-aprovar', fn: function () {
            const nome = U.val('cf-nome').trim();
            const erro = U.el('cf-erro');
            if (!nome) {
              if (erro) erro.innerHTML = '<div class="login-erro">Informe o nome.</div>';
              return;
            }
            const doc = String(U.val('cf-doc')).replace(/\D/g, '');
            const igual = D.credores.find(function (x) {
              if (x.tipo === 'medico' || x.tipo === 'funcionario') return false;
              return (doc && String(x.documento || '').replace(/\D/g, '') === doc) ||
                (x.nome || '').trim().toLowerCase() === nome.toLowerCase();
            });
            if (igual) {
              if (erro) {
                erro.innerHTML = '<div class="login-erro">Já existe: <b>' +
                  U.esc(igual.nome) + '</b>. Escolha esse na lista.</div>';
              }
              return;
            }
            const novo = {
              id: S.proximoId('cr'), nome: nome, tipo: 'fornecedor',
              documento: doc, telefone: U.val('cf-fone').trim(),
              ativo: true, origem: 'contrato', dados_aprovados: false
            };
            D.credores.push(novo);
            ERP.app.fecharModal();
            /* Reabre o contrato com o que já estava preenchido e o
               fornecedor novo escolhido. */
            const rasc = lerRascunho();
            rasc.fornecedor = novo.id;
            editar(idEmEdicao, rasc);
            ERP.app.aviso('Fornecedor cadastrado e escolhido.', 'ok');
          } }]
        });
      });
    }

    U.el('ct-add-item').addEventListener('click', function () {
      lerItens();
      itens.push({ centro: '', valor: 0 });
      renderItens();
    });
  }

  /* ── cronograma de pagamentos variáveis ─────────────────
     Uma linha por vencimento, com valor próprio. É o contrato que
     paga a cada 20 dias com as primeiras parcelas maiores — e para
     esse não há regra que o sistema deduza: quem lê o contrato
     digita. */
  function renderCronograma() {
    const box = U.el('ct-cron');
    if (!box) return;
    const ligado = U.el('ct-var') && U.el('ct-var').checked;
    if (!ligado) { box.innerHTML = ''; return; }
    const total = parcelas.reduce(function (s, p) { return s + (Number(p.valor) || 0); }, 0);
    /* v287: montar o cronograma de uma vez — valor total, entrada e
       número de parcelas; o sistema dilui o restante mês a mês (o
       centavo que sobra da divisão vai na última). Contrato de dois
       anos não pode custar 26 digitações. As linhas geradas continuam
       editáveis embaixo. */
    const m = montagem;
    box.innerHTML =
      '<div class="cartao" style="padding:10px;margin:6px 0;background:#fafbfc">' +
        '<div style="font-weight:600;margin-bottom:6px">Montar parcelas automaticamente</div>' +
        '<div class="grade-4" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px">' +
          '<div><label>Valor total do contrato</label><input class="num" inputmode="decimal" id="ctm-total" value="' + (m.total ? U.num(m.total) : '') + '"></div>' +
          '<div><label>Entrada (valor)</label><input class="num" inputmode="decimal" id="ctm-entrada" value="' + (m.entrada ? U.num(m.entrada) : '') + '" placeholder="0,00 = sem entrada"></div>' +
          '<div><label>Data da entrada</label><input type="date" id="ctm-dt-entrada" value="' + (m.dtEntrada || '') + '"></div>' +
          '<div><label>Nº de parcelas do restante</label><input type="number" min="1" max="360" id="ctm-n" value="' + (m.n || '') + '"></div>' +
          '<div><label>1º vencimento</label><input type="date" id="ctm-1venc" value="' + (m.primeiro || '') + '"></div>' +
          '<div><label>Intervalo</label><select id="ctm-int">' +
            [['1', 'mensal'], ['2', 'bimestral'], ['3', 'trimestral'], ['6', 'semestral'], ['12', 'anual']].map(function (o) {
              return '<option value="' + o[0] + '"' + (String(m.intervalo || 1) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') + '</select></div>' +
        '</div>' +
        '<div id="ctm-resumo" class="sub" style="margin:6px 0"></div>' +
        '<button class="btn-sm" type="button" id="ctm-gerar">Gerar parcelas</button>' +
      '</div>' +
      '<table style="margin:6px 0"><thead><tr>' +
      '<th style="width:140px">Vencimento</th><th class="num" style="width:140px">Valor</th>' +
      '<th>Observação</th><th style="width:34px"></th></tr></thead><tbody>' +
      parcelas.map(function (p, i) {
        return '<tr>' +
          '<td><input type="date" data-p="venc" data-i="' + i + '" value="' + (p.venc || '') + '"></td>' +
          '<td><input class="num" inputmode="decimal" data-p="valor" data-i="' + i + '" value="' +
            U.num(p.valor || 0) + '"></td>' +
          '<td><input data-p="obs" data-i="' + i + '" placeholder="entrada, medição 1…" value="' +
            U.esc(p.obs || '') + '"></td>' +
          '<td><button type="button" class="btn-sm btn-cancelar" data-p-rem="' + i + '">×</button></td></tr>';
      }).join('') +
      '<tr class="total"><td>' + parcelas.length + ' parcela(s)</td>' +
      '<td class="num">' + U.brl(total) + '</td><td colspan="2"></td></tr>' +
      '</tbody></table>' +
      '<div class="ap-acoes"><button class="btn-sm" type="button" id="ct-add-parc">+ parcela</button>' +
      '<span class="sub">As linhas de projeto acima definem o RATEIO por projeto; ' +
      'o cronograma define as datas e os valores.</span></div>';

    const lerMontagem = function () {
      montagem = {
        total: U.parseValor(U.val('ctm-total')), entrada: U.parseValor(U.val('ctm-entrada')),
        dtEntrada: U.val('ctm-dt-entrada'), n: parseInt(U.val('ctm-n'), 10) || 0,
        primeiro: U.val('ctm-1venc'), intervalo: parseInt(U.val('ctm-int'), 10) || 1
      };
      return montagem;
    };
    const resumir = function () {
      const x = lerMontagem(), resto = Math.round((x.total - x.entrada) * 100) / 100;
      let txt = '';
      if (x.total > 0 && resto > 0 && x.n > 0) {
        const cada = Math.floor(resto / x.n * 100) / 100;
        const ultima = Math.round((resto - cada * (x.n - 1)) * 100) / 100;
        const fim = x.primeiro ? U.addMeses(x.primeiro, (x.n - 1) * x.intervalo) : '';
        txt = (x.entrada > 0 ? 'Entrada de ' + U.brl(x.entrada) + (x.dtEntrada ? ' em ' + U.fData(x.dtEntrada) : '') + ' + ' : '') +
          x.n + ' parcela(s) de ' + U.brl(cada) + (ultima !== cada ? ' (a última de ' + U.brl(ultima) + ')' : '') +
          ' = restante de ' + U.brl(resto) + (fim ? ' · de ' + U.fData(x.primeiro) + ' a ' + U.fData(fim) : '');
      } else if (x.total > 0 && resto <= 0) {
        txt = 'A entrada é igual ou maior que o total — não sobra nada para parcelar.';
      }
      U.el('ctm-resumo').textContent = txt;
    };
    ['ctm-total', 'ctm-entrada', 'ctm-dt-entrada', 'ctm-n', 'ctm-1venc', 'ctm-int'].forEach(function (id) {
      U.el(id).addEventListener('input', resumir);
      U.el(id).addEventListener('change', resumir);
    });
    resumir();
    U.el('ctm-gerar').addEventListener('click', function () {
      const x = lerMontagem();
      const resto = Math.round((x.total - x.entrada) * 100) / 100;
      if (!(x.total > 0)) return ERP.app.aviso('Informe o valor total do contrato.', 'erro');
      if (x.entrada < 0) return ERP.app.aviso('A entrada não pode ser negativa.', 'erro');
      if (x.entrada > 0 && !x.dtEntrada) return ERP.app.aviso('Informe a data da entrada.', 'erro');
      if (!(resto > 0)) return ERP.app.aviso('A entrada é igual ou maior que o total — não sobra nada para parcelar.', 'erro');
      if (!(x.n >= 1)) return ERP.app.aviso('Informe o número de parcelas do restante.', 'erro');
      if (!x.primeiro) return ERP.app.aviso('Informe o 1º vencimento das parcelas.', 'erro');
      lerParcelas();
      const temAlgo = parcelas.some(function (p) { return p.venc || p.valor; });
      if (temAlgo && !window.confirm('Substituir as ' + parcelas.length + ' linha(s) do cronograma pelas parcelas montadas?')) return;
      const cada = Math.floor(resto / x.n * 100) / 100;
      const novas = [];
      if (x.entrada > 0) novas.push({ venc: x.dtEntrada, valor: x.entrada, obs: 'Entrada' });
      for (let i = 0; i < x.n; i++) {
        const valor = i === x.n - 1 ? Math.round((resto - cada * (x.n - 1)) * 100) / 100 : cada;
        novas.push({ venc: U.addMeses(x.primeiro, i * x.intervalo), valor: valor, obs: 'Parcela ' + (i + 1) + '/' + x.n });
      }
      parcelas = novas;
      renderCronograma();
      ERP.app.aviso(novas.length + ' linha(s) montadas — confira e salve o contrato.');
    });

    box.querySelectorAll('[data-p-rem]').forEach(function (b) {
      b.addEventListener('click', function () {
        lerParcelas();
        parcelas.splice(+this.dataset.pRem, 1);
        renderCronograma();
      });
    });
    /* O total só faz sentido se acompanhar a digitação. */
    box.querySelectorAll('[data-p="valor"]').forEach(function (inp) {
      inp.addEventListener('change', function () { lerParcelas(); renderCronograma(); });
    });
    U.el('ct-add-parc').addEventListener('click', function () {
      lerParcelas();
      /* A próxima linha nasce no mesmo intervalo das duas últimas —
         contrato a cada 20 dias não deveria custar 20 digitações de
         data. Com uma linha só, soma 30 dias. */
      const n = parcelas.length;
      let prox = '';
      if (n >= 2 && parcelas[n - 1].venc && parcelas[n - 2].venc) {
        prox = U.addDias(parcelas[n - 1].venc, U.diasEntre(parcelas[n - 2].venc, parcelas[n - 1].venc));
      } else if (n === 1 && parcelas[0].venc) {
        prox = U.addMeses(parcelas[0].venc, 1);
      }
      parcelas.push({ venc: prox, valor: n ? parcelas[n - 1].valor : 0, obs: '' });
      renderCronograma();
    });
  }

  function lerParcelas() {
    const box = U.el('ct-cron');
    if (!box) return;
    box.querySelectorAll('[data-p]').forEach(function (inp) {
      const i = +inp.dataset.i;
      if (!parcelas[i]) return;
      if (inp.dataset.p === 'valor') parcelas[i].valor = U.parseValor(inp.value);
      else parcelas[i][inp.dataset.p] = inp.value;
    });
  }

  /* ── gerar o contas a pagar do contrato ─────────────────*/
  function oferecerGeracao(id, forcar) {
    const c = S.contrato(id);
    if (!c) return;
    const linhas = S.cronogramaContrato(c);
    if (!linhas.length) {
      if (forcar) {
        ERP.app.aviso(c.pagamentos_variaveis
          ? 'O cronograma está vazio — edite o contrato e informe as parcelas.'
          : 'Sem valor mensal ou sem vigência: não há o que prever.', 'erro');
      }
      return;
    }
    const jaTem = S.titulosDoContrato(id).length;
    const previstas = S.previsoesDoContrato(id).length;
    const hoje = U.hoje();

    /* CONTRATO RETROATIVO.

       Um contrato que começou no ano passado e entra no sistema
       agora tem o cronograma inteiro, mas quase nada dele é
       compromisso futuro: a maior parte já foi paga pelo caminho
       antigo. Gerar tudo encheria o contas a pagar de dívida que
       não existe — e alguém teria de cancelar parcela por parcela
       ou, pior, pagaria de novo.

       As já VENCIDAS nascem marcadas como pagas, que é o palpite
       certo na maioria dos casos, e a pessoa desmarca as que de
       fato estão em aberto. O contrário — nascerem desmarcadas —
       faria o caso comum dar trabalho e o raro dar sossego. */
    const quitadas = {};
    linhas.forEach(function (l) { if (l.venc < hoje) quitadas[l.venc] = true; });
    const temVencida = linhas.some(function (l) { return l.venc < hoje; });

    function corpo() {
      const geradas = linhas.filter(function (l) { return !quitadas[l.venc]; });
      const total = geradas.reduce(function (s2, l) { return s2 + l.valor; }, 0);
      const fora = linhas.filter(function (l) { return quitadas[l.venc]; });
      const totalFora = fora.reduce(function (s2, l) { return s2 + l.valor; }, 0);
      return (jaTem
        ? '<div class="aviso" style="margin:0 0 10px">Este contrato já gerou lançamentos — ' +
          previstas + ' ainda como previsão. Gerar de novo <b>cancela as previsões</b> e ' +
          'refaz o cronograma. O que já foi efetivado ou pago não é tocado.</div>'
        : '') +
      '<div class="resumo-linha"><span>Fornecedor</span><span class="v">' +
        U.esc((D.credor(c.fornecedor) || {}).nome || '—') + '</span></div>' +
      '<div class="resumo-linha"><span>Programação</span><span class="v">' +
        (c.pagamentos_variaveis ? 'cronograma digitado' : 'mensal pela vigência') + '</span></div>' +
      '<div class="resumo-linha"><span><b>Vai lançar</b></span><span class="v"><b>' +
        geradas.length + ' parcela(s) · ' + U.brl(total) + '</b></span></div>' +
      (fora.length
        ? '<div class="resumo-linha"><span>Já pagas — não lança</span><span class="v">' +
          fora.length + ' parcela(s) · ' + U.brl(totalFora) + '</span></div>'
        : '') +
      (temVencida
        ? '<div class="aviso" style="margin:10px 0 6px">Este cronograma tem parcelas que já ' +
          'venceram. Elas vêm marcadas como <b>já pagas</b> — desmarque as que ainda estão em ' +
          'aberto. Só o que ficar desmarcado vai para o contas a pagar.</div>'
        : '') +
      '<div class="ap-acoes" style="margin:8px 0">' +
        '<button type="button" class="btn-sm" id="cg-nenhuma">Nenhuma paga</button>' +
        '<button type="button" class="btn-sm" id="cg-vencidas">Marcar as vencidas</button>' +
        '<button type="button" class="btn-sm" id="cg-todas">Todas pagas</button></div>' +
      '<table style="margin-top:4px"><thead><tr><th style="width:62px">Já paga</th>' +
      '<th style="width:34px">#</th><th>Vencimento</th><th>Competência</th>' +
      '<th class="num">Valor</th></tr></thead><tbody>' +
      linhas.map(function (l, i2) {
        const venceu = l.venc < hoje;
        return '<tr' + (quitadas[l.venc] ? ' class="cancelada"' : '') + '>' +
          '<td><input type="checkbox" data-cg="' + U.esc(l.venc) + '" style="width:auto"' +
            (quitadas[l.venc] ? ' checked' : '') + '></td>' +
          '<td class="sub">' + (i2 + 1) + '</td>' +
          '<td>' + U.fData(l.venc) +
            (venceu ? ' <span class="sub">vencida</span>' : '') + '</td>' +
          '<td class="sub">' + U.fComp(l.comp) + '</td>' +
          '<td class="num">' + U.brl(l.valor) + '</td></tr>';
      }).join('') +
      '</tbody></table>' +
      '<div class="ajuda">O que for lançado entra como <b>previsão</b>: aparece no fluxo de caixa ' +
      'e no orçamento, mas não pode ser pago antes de alguém efetivar com a nota do período na ' +
      'mão. As marcadas como já pagas ficam registradas no contrato — não somem, para quem abrir ' +
      'daqui a seis meses não achar que o contrato começa no meio.</div>';
    }

    /* Redesenha SÓ o corpo: o total "vai lançar" precisa acompanhar
       cada clique, senão a pessoa confirma sem saber quanto está
       entrando no contas a pagar. */
    function redesenhar() {
      const box = document.querySelector('.modal .corpo');
      if (!box) return;
      box.innerHTML = corpo();
      ligarQuitadas();
    }

    function ligarQuitadas() {
      document.querySelectorAll('[data-cg]').forEach(function (cb) {
        cb.addEventListener('change', function () {
          if (this.checked) quitadas[this.dataset.cg] = true;
          else delete quitadas[this.dataset.cg];
          redesenhar();
        });
      });
      const marcar = function (fn) {
        Object.keys(quitadas).forEach(function (k) { delete quitadas[k]; });
        linhas.forEach(function (l) { if (fn(l)) quitadas[l.venc] = true; });
        redesenhar();
      };
      if (U.el('cg-nenhuma')) U.el('cg-nenhuma').addEventListener('click', function () { marcar(function () { return false; }); });
      if (U.el('cg-vencidas')) U.el('cg-vencidas').addEventListener('click', function () { marcar(function (l) { return l.venc < hoje; }); });
      if (U.el('cg-todas')) U.el('cg-todas').addEventListener('click', function () { marcar(function () { return true; }); });
    }

    ERP.app.modal({
      titulo: 'Contas a pagar do contrato ' + U.esc(c.numero),
      fecharTxt: jaTem ? 'Fechar' : 'Agora não',
      corpo: corpo(),
      acoes: [{ txt: jaTem ? 'Refazer previsões' : 'Gerar previsões', cls: 'btn-aprovar', fn: function () {
        const r = S.gerarTitulosContrato(id, {
          refazer: !!jaTem,
          pular: Object.keys(quitadas)
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso(r.parcelas + ' previsão(ões) no contas a pagar · ' + U.brl(r.total) +
          (r.quitadas ? '. ' + r.quitadas + ' parcela(s) ficaram de fora por já estarem pagas.' : '.'),
          'ok');
        render();
      } }],
      aposAbrir: function () { ligarQuitadas(); }
    });
  }

  function lerItens() {
    const box = U.el('ct-itens');
    if (!box) return;
    box.querySelectorAll('[data-c="centro"]').forEach(function (s) {
      const i = +s.dataset.i;
      if (itens[i]) itens[i].centro = s.value;
    });
    box.querySelectorAll('[data-c="valor"]').forEach(function (s) {
      const i = +s.dataset.i;
      if (itens[i]) itens[i].valor = U.parseValor(s.value);
    });
  }

  /* ── aditivo ────────────────────────────────────────────*/
  function aditivo(id) {
    const c = S.contrato(id);
    if (!c) return;
    ERP.app.modal({
      titulo: 'Aditivo · contrato ' + c.numero,
      corpo:
        '<div class="resumo-linha"><span>Vigência atual</span><span class="v">' +
          U.fData(c.vigencia_ini) + ' a ' + U.fData(c.vigencia_fim) + '</span></div>' +
        '<div class="resumo-linha"><span>Valor mensal atual</span><span class="v">' + U.brl(c.valor_mensal) + '</span></div>' +
        '<div class="row3"><div><label>Número</label><input id="ad-num"></div>' +
        '<div><label>Data</label><input type="date" id="ad-data" value="' + U.hoje() + '"></div>' +
        '<div><label>Tipo</label><select id="ad-tipo">' +
          '<option value="prazo">prorrogação de prazo</option>' +
          '<option value="valor">reajuste de valor</option>' +
          '<option value="escopo">alteração de escopo</option></select></div></div>' +
        '<div class="row2"><div><label>Nova vigência (prazo)</label><input type="date" id="ad-vig"></div>' +
        '<div><label>Percentual (valor)</label><input id="ad-pct" class="num" inputmode="decimal" value="0,00"></div></div>' +
        '<label>Observação</label><textarea id="ad-obs"></textarea>' +
        '<div class="ajuda">Aditivo de prazo troca o fim da vigência; de valor aplica o percentual em ' +
        'todas as linhas do contrato. O histórico fica registrado.</div>' +
        ((c.aditivos || []).length
          ? '<h2 style="font-size:12px;margin:14px 0 6px">Aditivos já registrados</h2><ul class="historico">' +
            c.aditivos.map(function (a) {
              return '<li>' + U.fData(a.data) + ' · ' + U.esc(a.numero) + ' · ' + U.esc(a.tipo) +
                (a.nova_vigencia ? ' até ' + U.fData(a.nova_vigencia) : '') +
                (a.percentual ? ' · ' + U.num(a.percentual) + '%' : '') + '</li>';
            }).join('') + '</ul>'
          : ''),
      acoes: [{ txt: 'Registrar aditivo', cls: 'btn-aprovar', fn: function () {
        const r = S.addAditivo(id, {
          numero: U.val('ad-num'), tipo: U.val('ad-tipo'), data: U.val('ad-data'),
          nova_vigencia: U.val('ad-vig'), percentual: U.parseValor(U.val('ad-pct')),
          observacao: U.val('ad-obs')
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Aditivo registrado.', 'ok');
        render();
      } }]
    });
  }

  /* O contrato é a fonte do valor: joga o mensal nas previsões do mês,
     para a estimativa não ser digitada de novo. */
  /* Joga o valor dos contratos na previsão de faturamento do mês. Três
     cuidados que faltavam:
     - só contrato de CLIENTE (o de fornecedor é despesa; jogá-lo aqui
       virava receita no a receber);
     - só quem está VIGENTE na competência (antes gravava previsão em
       mês fora da vigência);
     - SOMA quando o mesmo projeto aparece em mais de um contrato, em
       vez do último apagar o anterior;
     - e nunca por cima do valor já confirmado pela produtividade, que
       é número de medição e vale mais que estimativa de contrato. */
  function aplicarNasPrevisoes() {
    const comp = U.val('ct-comp') || U.mesAtual();
    const ini = comp + '-01';
    const fim = U.addDias(U.compDe(U.addMeses(ini, 1)) + '-01', -1);
    const porCentro = {};
    const origem = {};
    S.contratos({ parte: 'cliente' }).forEach(function (c) {
      if (c.encerrado) return;
      if (c.vigencia_ini && c.vigencia_ini > fim) return;
      if (c.vigencia_fim && c.vigencia_fim < ini) return;
      (c.itens || []).forEach(function (i) {
        if (!i.valor || !D.centro(i.centro)) return;
        porCentro[i.centro] = Math.round(((porCentro[i.centro] || 0) + i.valor) * 100) / 100;
        (origem[i.centro] = origem[i.centro] || []).push(c.numero);
      });
    });

    let n = 0, protegidas = 0;
    Object.keys(porCentro).forEach(function (centro) {
      const atual = S.previsaoDe(centro, comp);
      if (atual && atual.status === 'confirmada_prod') { protegidas++; return; }
      const pj = D.centro(centro);
      const r = S.salvarPrevisao({
        centro: centro, competencia: comp, faturamento: porCentro[centro],
        produtividade: atual ? atual.produtividade : (pj.prev_repasse || 0),
        observacao: 'valor do(s) contrato(s) ' + origem[centro].join(', ')
      });
      if (r.ok) n++;
    });
    ERP.app.aviso(n + ' previsão(ões) de faturamento atualizada(s) para ' + U.fComp(comp) +
      ' com o valor dos contratos de cliente vigentes.' +
      (protegidas ? ' ' + protegidas + ' ficaram como estavam por já terem valor confirmado na produtividade.' : ''), 'ok');
  }

  function ligar() {
    const box = U.el('ct-saida');
    box.querySelectorAll('[data-ct-ab]').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('button')) return;      // botão de ação não expande
        const id = this.dataset.ctAb;
        abertos.has(id) ? abertos.delete(id) : abertos.add(id);
        render();
      });
    });
    box.querySelectorAll('[data-ct-ed]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); editar(this.dataset.ctEd); });
    });
    box.querySelectorAll('[data-ct-ad]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); aditivo(this.dataset.ctAd); });
    });
    box.querySelectorAll('[data-ct-ger]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); oferecerGeracao(this.dataset.ctGer, true); });
    });
    box.querySelectorAll('[data-ct-anexar]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); anexar(this.dataset.ctAnexar); });
    });
    box.querySelectorAll('[data-ct-ver]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); verAnexo(this.dataset.ctVer); });
    });
    box.querySelectorAll('[data-ct-del]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); removerAnexo(this.dataset.ctDel); });
    });
  }

  return { montar: montar, render: render };
})();
