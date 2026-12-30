/* ERP · ui-faturamento.js — notas emitidas e contas a receber.

   Entra o pacote do portal da prefeitura (o ZIP do link que chega por
   e-mail, ou os TXT de dentro dele). O sistema lê as notas, confere os
   totais contra o próprio arquivo, deixa você amarrar cada tomador a um
   projeto e gera o contas a receber pelo LÍQUIDO — valor da nota menos
   as retenções que o tomador faz na fonte. */
window.ERP = window.ERP || {};

ERP.faturamento = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let lote = null;
  let mapa = {};       // documento do tomador -> centro de custo
  let comps = {};      // número da nota -> competência corrigida na tela
  /* v236: PROJETO POR NOTA. A escolha era guardada pelo CNPJ do
     tomador, e a Iron Trainers (quatro projetos, um CNPJ) não
     conseguia ter quatro notas em quatro projetos: mudar uma mudava
     todas. Agora cada nota guarda o seu; o "usar nas outras" é um
     clique explícito, não um efeito colateral. */
  let porNota = {};    // número da nota -> centro escolhido na tela
  const centroDaNota = n => porNota[kNota(n)] || mapa[n.tomador.documento] || sugerirCentro(n);
  let sel = new Set();

  const ROT_ORIGEM = {
    explicita: { txt: 'na nota', cls: 'b-pago' },
    periodo:   { txt: 'do período', cls: 'b-aprovado' },
    presumida: { txt: 'presumida', cls: 'b-pendente' }
  };
  const compDe = n => comps[kNota(n)] || n.competencia;
  /* v260: IDENTIDADE DA NOTA = EMPRESA + NÚMERO. O número recomeça em
     cada empresa (matriz Barueri, filial CE, Novaped): a NF 61 da HJM e
     a NF 61 da Novaped são notas diferentes. Tudo nesta tela que era
     guardado "por número" (marcação, projeto, competência) passa a ser
     guardado por esta chave. */
  function kNota(n) { return (n.documentoPrestador || '') + '|' + n.numero; }

  /* ══ SUBMÓDULOS: SERVIÇOS MÉDICOS × LOCAÇÕES ══════════════════

     O faturamento é um só, mas o trabalho não: nota de serviço médico
     e fatura de locação têm clientes, prazos e documentos diferentes,
     e misturadas na mesma lista uma esconde a outra. O submódulo é um
     FILTRO por cima de todas as abas — não oito telas duplicadas, que
     um dia passariam a calcular diferente.

     A regra de quem mora onde é UMA, no cadastro
     (`D.submoduloFaturamento`). O projeto sem classificação aparece
     nos DOIS, marcado, até alguém classificar — e o alerta do topo
     conta quantos são. Escondê-lo dos dois seria pior que misturar:
     a nota dele ficaria sem ninguém olhar. */
  let sub = 'medico';
  try { const g = localStorage.getItem('orb-fa-sub'); if (g === 'medico' || g === 'locacao') sub = g; } catch (e) { /* sem armazenamento: começa em Serviços médicos */ }
  const ROT_SUB = { medico: 'Serviços médicos', locacao: 'Locações' };
  /* O centro de uma linha, venha ela de onde vier: as listas trazem
     `centro` (id), algumas trazem `projeto` (objeto), e a esteira de
     nota única traz as `especialidades`. */
  function centrosDaLinha(x) {
    if (!x) return [];
    if (typeof x === 'string') return [x];
    if (Array.isArray(x.especialidades) && x.especialidades.length) {
      return x.especialidades.map(function (e) { return e.centro || (e.projeto && e.projeto.id); }).filter(Boolean);
    }
    const id = x.centro || (x.projeto && x.projeto.id) || (x.item && x.item.centro);
    return id ? [id] : [];
  }
  /* Esta linha pertence ao submódulo aberto? Sem classificação: sim,
     nos dois. Linha sem projeto nenhum (raro): também aparece — o
     filtro não pode ser o lugar onde algo some. */
  function noSub(x) {
    const ids = centrosDaLinha(x);
    if (!ids.length) return true;
    /* v284: perfil com projetos escolhidos só vê os dele, em toda
       lista do faturamento (status, previsões, cobertura, resultado…) */
    if (S.projetosDoPerfil && S.projetosDoPerfil() &&
        !ids.some(function (id) { return S.projetoVisivelFaturamento(id); })) return false;
    return ids.some(function (id) {
      const s = D.submoduloFaturamento(D.centro(id));
      return s === null || s === sub;
    });
  }
  const semClassificacao = function (id) { return D.submoduloFaturamento(D.centro(id)) === null; };
  /* Marca para pôr ao lado do nome do projeto nas listas. */
  function marcaSemClass(x) {
    return centrosDaLinha(x).some(semClassificacao)
      ? ' <span class="badge b-pendente" title="Este projeto não diz se é serviço médico ou locação — aparece nos dois submódulos até ser classificado.">sem classificação</span>'
      : '';
  }
  const projetosSemClass = function () {
    return D.centros.filter(function (c) { return c.tipo === 'projeto' && c.ativo && D.submoduloFaturamento(c) === null; });
  };

  function renderSub() {
    document.querySelectorAll('#fa-sub [data-fasub]').forEach(function (b) {
      b.setAttribute('aria-selected', b.dataset.fasub === sub ? 'true' : 'false');
    });
    /* "Fatura (locação sem NF)" só existe em Locações. */
    const bFat = document.querySelector('#fa-nav [data-faaba="fatura"]');
    if (bFat) bFat.style.display = sub === 'locacao' ? '' : 'none';
    const n = projetosSemClass().length;
    const box = U.el('fa-semclass');
    if (box) {
      box.className = n ? 'fa-semclass' : '';
      box.innerHTML = n
        ? '<span><b>' + n + ' projeto(s) sem classificação</b> — não dizem se são serviços médicos ou ' +
          'locações, então aparecem nos dois submódulos.</span>' +
          '<button class="btn-sm" id="fa-semclass-ver">Ver quais</button>'
        : '';
      if (n) U.el('fa-semclass-ver').addEventListener('click', verSemClassificacao);
    }
  }
  /* A lista dos sem classificação, com o ajuste ali mesmo para quem
     mexe em Cadastros; para quem não mexe, a lista e a quem pedir. */
  function verSemClassificacao() {
    const lista = projetosSemClass();
    const pode = S.podeCadastrarClienteProjeto();
    ERP.app.modal({
      titulo: lista.length + ' projeto(s) sem classificação',
      corpo:
        '<div class="ajuda">Cada projeto precisa dizer se é <b>serviços médicos</b> ou <b>locação</b> ' +
          '(ou venda de material, que fica junto das locações). Enquanto não diz, aparece nos dois submódulos.' +
          (pode ? '' : ' <b>Seu perfil não altera Cadastros</b> — peça a quem cuida dos cadastros para classificar.') +
        '</div>' +
        (lista.length
          ? '<table class="parcelas"><thead><tr><th>Projeto</th><th>Código</th><th>Classificação</th></tr></thead><tbody>' +
            lista.map(function (c) {
              return '<tr><td class="desc">' + U.esc(c.curto || c.nome) +
                  (c.nome && c.nome !== c.curto ? '<div class="sub">' + U.esc(c.nome) + '</div>' : '') + '</td>' +
                '<td class="mono">' + U.esc(c.codigo || '—') + '</td>' +
                '<td>' + (pode
                  ? '<select data-classif="' + c.id + '"><option value="">escolher…</option>' +
                    Object.keys(D.TIPOS_SERVICO).map(function (k) {
                      return '<option value="' + k + '">' + U.esc(D.TIPOS_SERVICO[k]) + '</option>';
                    }).join('') + '</select>'
                  : '<span class="sub">sem classificação</span>') + '</td></tr>';
            }).join('') + '</tbody></table>'
          : '<div class="vazio">Todos os projetos ativos estão classificados.</div>'),
      acoes: pode && lista.length ? [{ txt: 'Salvar classificação', cls: 'btn-aprovar', fn: function () {
        let feitos = 0;
        const erros = [];
        document.querySelectorAll('#modal-fundo [data-classif]').forEach(function (s) {
          if (!s.value) return;
          const r = S.classificarProjeto(s.dataset.classif, s.value);
          if (r.erro) erros.push(r.erro); else feitos++;
        });
        if (erros.length) { ERP.app.aviso(erros[0], 'erro'); return; }
        if (!feitos) { ERP.app.aviso('Escolha a classificação de pelo menos um projeto.', 'erro'); return; }
        ERP.app.fecharModal();
        ERP.app.aviso(feitos + ' projeto(s) classificado(s).', 'ok');
        redesenharAbaAtual();
      } }] : []
    });
  }
  function redesenharAbaAtual() {
    renderSub();
    atualizarAlertaFat();
    const ativa = document.querySelector('#fa-nav button[aria-pressed="true"]');
    const aba = ativa ? ativa.dataset.faaba : 'status';
    if (aba === 'fatura' && sub !== 'locacao') {
      /* Saiu de Locações com a aba de fatura aberta: volta ao Status. */
      document.querySelector('#fa-nav [data-faaba="status"]').click();
      return;
    }
    if (ativa) ativa.click();
  }

  function montar() {
    U.el('fa-arquivo').addEventListener('change', abrir);
    document.querySelectorAll('#fa-nav button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('#fa-nav button').forEach(function (x) {
          x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
        });
        U.el('fa-aba-notas').style.display = b.dataset.faaba === 'notas' ? '' : 'none';
        U.el('fa-aba-fatura').style.display = b.dataset.faaba === 'fatura' ? '' : 'none';
        U.el('fa-aba-cobertura').style.display = b.dataset.faaba === 'cobertura' ? '' : 'none';
        U.el('fa-aba-esteira').style.display = b.dataset.faaba === 'esteira' ? '' : 'none';
        U.el('fa-aba-rps').style.display = b.dataset.faaba === 'rps' ? '' : 'none';
        U.el('fa-aba-previsoes').style.display = b.dataset.faaba === 'previsoes' ? '' : 'none';
        U.el('fa-aba-status').style.display = b.dataset.faaba === 'status' ? '' : 'none';
        U.el('fa-aba-resultado').style.display = b.dataset.faaba === 'resultado' ? '' : 'none';
        if (b.dataset.faaba === 'notas' && ERP.loteNacional) ERP.loteNacional.render();
        if (b.dataset.faaba === 'status') renderStatus();
        if (b.dataset.faaba === 'resultado') renderResultado();
        if (b.dataset.faaba === 'fatura') renderFatura();
        if (b.dataset.faaba === 'cobertura') renderCobertura();
        if (b.dataset.faaba === 'esteira') renderEsteira();
        if (b.dataset.faaba === 'rps') renderRPS();
        /* Previsão de faturamento é assunto do faturamento: é dela que
           a esteira parte. Saiu do módulo financeiro. */
        if (b.dataset.faaba === 'previsoes') ERP.previsoes.render();
      });
    });
    document.querySelectorAll('#fa-sub [data-fasub]').forEach(function (b) {
      b.addEventListener('click', function () {
        sub = b.dataset.fasub;
        try { localStorage.setItem('orb-fa-sub', sub); } catch (e) { /* sem armazenamento: vale só nesta visita */ }
        redesenharAbaAtual();
      });
    });
    renderSub();
    atualizarAlertaFat();
    renderStatus();   // é a primeira aba
  }

  /* ── Status ─────────────────────────────────────────────
     Onde cada projeto está no ciclo do faturamento, do previsto ao
     recebido. É a tela de abertura do módulo: quem opera começa o dia
     olhando o que pede ação. */
  let stComp = '', stCentro = '', stStatus = '';
  const stAbertos = new Set();
  function renderStatus() {
    const box = U.el('fa-aba-status');
    if (!box) return;
    const lista = S.statusFaturamento({ competencia: stComp, centro: stCentro, status: stStatus }).filter(noSub);
    const doSub = S.statusFaturamento({ competencia: stComp, centro: stCentro }).filter(noSub);
    const conta = s => doSub.filter(function (l) { return l.status === s; }).length;
    box.innerHTML =
      '<h2>Status do faturamento<span class="sub">do previsto ao recebido, projeto a projeto</span>' +
        (S.pode('faturar')
          ? '<button class="btn-sm" id="st-complemento" style="float:right">+ Complemento de NF</button>' : '') +
      '</h2>' +
      '<div class="filtros">' +
        '<div class="f"><label for="st-comp">Competência</label>' +
          '<input type="month" id="st-comp" value="' + stComp + '" title="vazio = todas"></div>' +
        '<div class="f"><label for="st-centro">Projeto</label><select id="st-centro">' +
          '<option value="">todos</option>' +
          D.centros.filter(function (c) { return c.tipo === 'projeto' && c.ativo && noSub(c.id); })
            .sort(function (x, y) { return String(x.curto).localeCompare(String(y.curto), 'pt-BR'); })
            .map(function (c) {
              return '<option value="' + c.id + '"' + (c.id === stCentro ? ' selected' : '') + '>' +
                U.esc(c.curto) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="f"><label for="st-status">Status</label><select id="st-status">' +
          '<option value="">todos</option>' +
          ['sem_previsao', 'previsao', 'confirmado', 'autorizado', 'liberado', 'faturado', 'recebido_parcial', 'recebido']
            .map(function (s) {
              return '<option value="' + s + '"' + (s === stStatus ? ' selected' : '') + '>' +
                U.esc(S.NOME_STATUS_FAT[s]) + '</option>'; }).join('') +
        '</select></div>' +
      '</div>' +
      '<div class="pr-confere">' +
        /* "Sem previsão" entra no contador: é o número que diz
           quanto falta lançar antes de o mês poder fechar. */
        ['sem_previsao', 'previsao', 'confirmado', 'autorizado', 'liberado', 'faturado', 'recebido'].map(function (s) {
          return '<span>' + U.esc(S.NOME_STATUS_FAT[s]) + ' <b>' + conta(s) + '</b></span>';
        }).join('') +
      '</div>' +
      (lista.length
        ? '<div class="tabela-rolagem"><table><thead><tr><th>Projeto</th><th>Competência</th>' +
          '<th>Status do faturamento</th><th class="num">Valor</th><th>Notas</th>' +
          '<th class="num">Recebido</th><th class="num">Parado há</th></tr></thead><tbody>' +
          lista.map(function (l) {
            const badge = { sem_previsao: 'b-cancelado',
              liberado: 'b-aprovado', autorizado: 'b-aguardando', confirmado: 'b-aguardando',
              previsao: 'b-pendente', faturado: 'b-pago', recebido: 'b-pago',
              recebido_parcial: 'b-parcial' }[l.status] || 'b-pendente';
            const chG = l.eh_grupo ? l.grupo + '|' + l.competencia : '';
            const abertoG = l.eh_grupo && stAbertos.has(chG);
            return '<tr' + (l.eh_grupo ? ' class="cn-grupo" style="cursor:pointer" data-st-grupo="' + U.esc(chG) + '"' : '') + '><td class="desc">' +
                (l.eh_grupo ? (abertoG ? '▾ ' : '▸ ') : '') + U.esc(l.projeto.curto || l.projeto.nome) + marcaSemClass(l) +
                (l.eh_grupo ? '<div class="sub">nota única · ' + l.especialidades.length +
                  ' especialidades — clique para ' + (abertoG ? 'recolher' : 'ver o detalhe') + '</div>' : '') + '</td>' +
              '<td class="mono">' + U.fComp(l.competencia) + '</td>' +
              '<td><span class="badge ' + badge + '">' + U.esc(S.NOME_STATUS_FAT[l.status] || l.status) + '</span></td>' +
              /* Sem previsão lançada, mostra a estimativa do cadastro
                 em cinza: é o valor que a pessoa provavelmente vai
                 lançar, e tê-lo à vista poupa a consulta. */
              '<td class="num">' + (l.status === 'sem_previsao'
                ? '<span class="sub">' + (l.estimado ? U.brl(l.estimado) + ' estimado' : '—') + '</span>'
                : U.brl(l.faturado_bruto || l.valor)) + '</td>' +
              '<td class="sub">' + U.esc((l.notas || []).join(', ') || '—') + '</td>' +
              '<td class="num">' + (l.recebido ? U.brl(l.recebido) : '—') + '</td>' +
              '<td class="num sub">' + (['faturado', 'recebido'].indexOf(l.status) > -1 ? '—' : l.dias + ' dias') +
              '</td></tr>' +
              /* v244: o detalhe do grupo — cada setor com a sua etapa, o seu
                 valor (a parte da nota, ou o previsto) e as notas */
              (abertoG ? S.setoresDoGrupo(l.grupo, l.competencia).map(function (x) {
                const stS = x.faturado > 0 ? 'faturado' : x.sem_previsao ? 'sem_previsao' : x.etapa;
                return '<tr class="cn-no-grupo"><td class="desc" style="padding-left:24px">' + U.esc(x.projeto.curto || x.projeto.nome || x.centro) + '</td>' +
                  '<td class="mono">' + U.fComp(l.competencia) + '</td>' +
                  '<td><span class="sub">' + U.esc(S.NOME_STATUS_FAT[stS] || stS || '') + '</span></td>' +
                  '<td class="num">' + (x.valor ? U.brl(x.valor) : '—') +
                    (x.faturado > 0 ? '<div class="sub">parte da nota</div>' : x.previsto ? '<div class="sub">previsto</div>' : '') + '</td>' +
                  '<td class="sub">' + U.esc(x.notas.join(', ') || '—') + '</td><td class="num sub">—</td><td class="num sub">—</td></tr>';
              }).join('') : '');
          }).join('') + '</tbody></table></div>'
        : '<div class="vazio">Nada nesta combinação de filtros.</div>');
    if (U.el('st-complemento')) U.el('st-complemento').addEventListener('click', novoComplemento);
    U.el('st-comp').addEventListener('change', function () { stComp = this.value; renderStatus(); });
    U.el('st-centro').addEventListener('change', function () { stCentro = this.value; renderStatus(); });
    U.el('st-status').addEventListener('change', function () { stStatus = this.value; renderStatus(); });
    box.querySelectorAll('[data-st-grupo]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        const k = this.dataset.stGrupo; stAbertos.has(k) ? stAbertos.delete(k) : stAbertos.add(k); renderStatus();
      });
    });
  }

  /* Complemento de nota já faturada: faturei 2 milhões do HGB e chegou
     um relatório de mais 50 mil. */
  function novoComplemento() {
    const proj = D.centros.filter(function (c) { return c.tipo === 'projeto' && c.ativo && noSub(c.id); })
      .sort(function (x, y) { return String(x.curto).localeCompare(String(y.curto), 'pt-BR'); });
    ERP.app.modal({
      titulo: 'Complemento de faturamento',
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">Para o que ficou de fora de uma nota já emitida. A nota original não é tocada: ' +
          'isto vira uma cobrança nova, no mesmo projeto e competência, marcada como complemento.</div>' +
        '<div class="row2">' +
          '<div><label>Projeto *</label><select id="cp-centro">' +
            proj.map(function (c) {
              return '<option value="' + c.id + '">' + U.esc(c.curto) + '</option>'; }).join('') +
          '</select></div>' +
          '<div><label>Competência *</label><input type="month" id="cp-comp" value="' + U.mesAtual() + '"></div>' +
        '</div>' +
        '<div class="row3">' +
          '<div><label>Valor (R$) *</label><input class="num" id="cp-valor" inputmode="decimal" value="0,00"></div>' +
          '<div><label>Número da NF (se já tiver)</label><input id="cp-num"></div>' +
          '<div><label>Vencimento</label><input type="date" id="cp-venc" value="' + U.addDias(U.hoje(), 30) + '"></div>' +
        '</div>' +
        '<label>O que gerou o complemento *</label>' +
        '<textarea id="cp-motivo" rows="4" placeholder="ex.: relatório de plantões de agosto recebido após ' +
          'o fechamento — 14 plantões de clínica geral"></textarea>' +
        '<div class="ajuda">Este texto vai na discriminação da nota.</div>',
      acoes: [{ txt: 'Lançar complemento', cls: 'btn-aprovar', fn: function () {
        const r = S.lancarComplementoFaturamento({
          centro: U.val('cp-centro'), competencia: U.val('cp-comp'),
          valor: U.parseValor(U.val('cp-valor')), numero: U.val('cp-num'),
          vencimento: U.val('cp-venc'), motivo: U.val('cp-motivo')
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        renderStatus(); ERP.receber.render(); ERP.app.atualizarContadores();
        ERP.app.aviso('Complemento de ' + U.brl(r.receber.valor_bruto) + ' lançado no contas a receber.', 'ok');
      } }]
    });
  }

  /* ── Resultado ──────────────────────────────────────────
     O que sobra de cada projeto no mês: faturamento menos custo e
     impostos previstos. */
  /* A competência começa no MÊS CORRENTE e não pode ficar vazia:
     resultado somado de várias competências mistura mês fechado com
     mês em andamento, e a margem que sai disso não descreve nenhum
     dos dois. */
  let resComp = U.hoje().slice(0, 7), resCentro = '', resStatus = '';
  const resAbertos = new Set();
  /* v303: a composição (quem só paga e entra neste faturamento) fica
     recolhida; um clique na etiqueta "compõem" abre. */
  const resCompAbertos = new Set();
  /* v305: abre com o resultado POR CLIENTE; os projetos aparecem ao
     clicar no cliente. */
  const resClientesAbertos = new Set();
  /* Filtro de status do faturamento do Resultado (v176). "Já
     faturado" junta faturado e recebido (em parte ou todo): o que
     recebeu também foi faturado, e é isso que a pergunta quer. */
  const JA_FATURADO = ['faturado', 'recebido_parcial', 'recebido'];
  const casaStatusRes = function (l) {
    if (!resStatus) return true;
    if (resStatus === 'ja_faturado') return JA_FATURADO.indexOf(l.status) > -1;
    if (resStatus === 'nao_faturado') return JA_FATURADO.indexOf(l.status) < 0;
    return l.status === resStatus;
  };

  /* EXPORTAR O RESULTADO, no padrão dos relatórios (ERP.exportar):
     uma linha por projeto, com o cliente em coluna para filtrar no
     Excel — o agrupamento da tela vira a coluna "Cliente". */
  function exportarResultado(lista, porCliente, nomes) {
    const soma = campo => Math.round(lista.reduce(function (t, l) { return t + (l[campo] || 0); }, 0) * 100) / 100;
    const linhas = [];
    nomes.forEach(function (nome) {
      porCliente[nome].forEach(function (l) {
        linhas.push({
          cliente: nome,
          projeto: l.projeto.curto || l.projeto.nome,
          status_fat: S.NOME_STATUS_FAT[l.status] || l.status,
          status_prod: S.NOME_SITUACAO_PROD[l.prod_situacao] || '',
          faturamento: l.faturamento, custo: l.custo,
          tipo_custo: (l.so_paga ? 'só produtividade' : l.tipo_custo) + ((l.composicao || []).length
            ? ' (inclui ' + l.composicao.map(function (x) {
                return ((x.projeto && (x.projeto.curto || x.projeto.nome)) || x.centro) + (x.pct && x.pct < 100 ? ' ' + U.num(x.pct) + '%' : '') + ' ' + U.brl(x.valor); }).join('; ') + ')'
            : ''),
          impostos: l.impostos, impostos_pct: l.impostos_pct, lucro: l.lucro,
          margem: l.margem === null ? null : l.margem
        });
      });
    });
    const fat = soma('faturamento'), lucro = soma('lucro');
    const rotStatus = resStatus ? (U.el('res-status').selectedOptions[0] || {}).textContent : '';
    ERP.exportar.abrir({
      nome: 'resultado-' + resComp + (resStatus ? '-' + resStatus : ''),
      titulo: 'Resultado por cliente',
      /* Mesmo desenho dos relatórios: título, a linha do recorte e,
         embaixo, a tabela com filtro. */
      cabecalho: [['Resultado por cliente'], ['Competência ' + U.fComp(resComp) +
        (resCentro ? ' · projeto ' + ((D.centro(resCentro) || {}).curto || '') : '') +
        (rotStatus ? ' · status do faturamento: ' + rotStatus : '') +
        ' · ' + (sub === 'locacao' ? 'Locações' : 'Serviços médicos'), '', 'Projetos', linhas.length]],
      subtitulo: 'Competência ' + U.fComp(resComp) +
        (resCentro ? ' · projeto ' + ((D.centro(resCentro) || {}).curto || '') : '') +
        (rotStatus ? ' · status do faturamento: ' + rotStatus : '') +
        ' · ' + (sub === 'locacao' ? 'Locações' : 'Serviços médicos') +
        ' · ' + linhas.length + ' projeto(s)',
      colunas: [
        { campo: 'cliente', titulo: 'Cliente' },
        { campo: 'projeto', titulo: 'Projeto' },
        { campo: 'status_fat', titulo: 'Status do faturamento' },
        { campo: 'status_prod', titulo: 'Status da produtividade' },
        { campo: 'faturamento', titulo: 'Valor faturado', tipo: 'numero' },
        { campo: 'custo', titulo: 'Custo', tipo: 'numero' },
        { campo: 'tipo_custo', titulo: 'Tipo de custo' },
        { campo: 'impostos', titulo: 'Impostos', tipo: 'numero' },
        { campo: 'impostos_pct', titulo: 'Impostos %', tipo: 'numero' },
        { campo: 'lucro', titulo: 'Lucro direto', tipo: 'numero' },
        { campo: 'margem', titulo: 'Margem %', tipo: 'numero' }
      ],
      linhas: linhas,
      /* `rodape` é uma LISTA DE LINHAS: a do total vai alinhada às colunas. */
      rodape: [[], ['Total', linhas.length + ' projeto(s)', '', '', fat, soma('custo'), '', soma('impostos'), '',
        lucro, fat > 0 ? Math.round(lucro / fat * 1000) / 10 : '']]
    });
  }

  function renderResultado() {
    const box = U.el('fa-aba-resultado');
    if (!box) return;
    if (!resComp) resComp = U.hoje().slice(0, 7);
    const lista = S.resultadoFaturamento({ competencia: resComp, centro: resCentro }).filter(noSub)
      .filter(casaStatusRes);
    const som = campo => Math.round(lista.reduce(function (t, l) { return t + (l[campo] || 0); }, 0) * 100) / 100;
    const totFat = som('faturamento'), totLucro = som('lucro');

    /* ── agrupado por CLIENTE ──────────────────────────────
       É o cliente que paga a nota e com quem se negocia preço e
       prazo; projeto é o recorte interno. Vinte linhas de projeto
       soltas não respondem "quanto a AGIR me dá de margem", que é
       a pergunta de quem abre esta tela. */
    const porCliente = {};
    lista.forEach(function (l) {
      /* `clienteDoCentro` devolve o CLIENTE, não o id. Comparar o
         objeto com `x.id` nunca batia, e todo projeto caía em "Sem
         cliente vinculado" (v175). */
      /* A linha já diz de quem é (`cliente`) — e a linha de GRUPO
         (nota única, ex.: GHC) não tem projeto com id para procurar. */
      const cli = (l.cliente && (D.clientes || []).find(function (x) { return x.id === l.cliente; })) ||
        (l.projeto && l.projeto.id ? D.clienteDoCentro(l.projeto.id) : null);
      const chave = cli ? cli.nome : 'Sem cliente vinculado';
      (porCliente[chave] = porCliente[chave] || []).push(l);
    });
    const nomes = Object.keys(porCliente).sort(function (a, b) {
      /* O que não tem cliente vai para o fim: é pendência de
         cadastro, não um cliente chamado "Sem cliente". */
      if (a === 'Sem cliente vinculado') return 1;
      if (b === 'Sem cliente vinculado') return -1;
      return a.localeCompare(b, 'pt-BR');
    });

    const soma = (ls, campo) =>
      Math.round(ls.reduce(function (t, l) { return t + (l[campo] || 0); }, 0) * 100) / 100;

    box.innerHTML =
      '<h2>Resultado por cliente<span class="sub">faturamento menos custo e impostos previstos</span></h2>' +
      '<div class="filtros">' +
        '<div class="f"><label for="res-comp">Competência</label>' +
          '<input type="month" id="res-comp" value="' + resComp + '" required></div>' +
        '<div class="f"><label for="res-centro">Projeto</label><select id="res-centro">' +
          '<option value="">todos</option>' +
          D.centros.filter(function (c) { return c.tipo === 'projeto' && c.ativo && noSub(c.id); })
            .sort(function (x, y) { return String(x.curto).localeCompare(String(y.curto), 'pt-BR'); })
            .map(function (c) {
              return '<option value="' + c.id + '"' + (c.id === resCentro ? ' selected' : '') + '>' +
                U.esc(c.curto) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="f"><label for="res-status">Status do faturamento</label><select id="res-status">' +
          [['', 'todos'], ['ja_faturado', 'já faturado (faturado ou recebido)'], ['nao_faturado', 'ainda não faturado']]
            .concat(Object.keys(S.NOME_STATUS_FAT).map(function (k) { return [k, S.NOME_STATUS_FAT[k]]; }))
            .map(function (o) {
              return '<option value="' + o[0] + '"' + (o[0] === resStatus ? ' selected' : '') + '>' + U.esc(o[1]) + '</option>';
            }).join('') +
        '</select></div>' +
        '<button class="btn-sm" id="res-exportar" style="align-self:flex-end"' + (lista.length ? '' : ' disabled') +
          '>Exportar Excel</button>' +
      '</div>' +
      '<div class="pr-confere">' +
        '<span id="res-qtd">Projetos na tela <b>' + lista.length + '</b></span>' +
        '<span>Faturamento <b>' + U.brl(totFat) + '</b></span>' +
        '<span>Custo <b>' + U.brl(som('custo')) + '</b></span>' +
        '<span>Impostos <b>' + U.brl(som('impostos')) + '</b></span>' +
        '<span>Lucro direto <b class="' + (totLucro < 0 ? 'erro' : '') + '">' + U.brl(totLucro) + '</b></span>' +
        '<span>Margem <b>' + (totFat > 0 ? U.pct(Math.round(totLucro / totFat * 1000) / 10) : '—') + '</b></span>' +
      '</div>' +
      (lista.length
        ? '<div class="tabela-rolagem"><table class="tab-resultado"><thead><tr>' +
          '<th>Cliente / projeto</th><th>Faturamento</th><th>Produtividade</th>' +
          '<th class="num">Valor faturado</th><th class="num">Custo</th>' +
          '<th class="num">Impostos</th><th class="num">Lucro direto</th><th class="num">Margem</th>' +
          '</tr></thead><tbody>' +
          nomes.map(function (nome) {
            const ls = porCliente[nome];
            const f = soma(ls, 'faturamento'), lu = soma(ls, 'lucro');
            /* v302: quem só paga e compõe este faturamento, em linhas
               de apoio logo abaixo — o custo já está somado acima. */
            const etiquetaComp = function (comp, chave) {
              if (!(comp || []).length) return '';
              const tot = comp.reduce(function (t, x) { return t + (x.valor || 0); }, 0);
              const ab = resCompAbertos.has(chave);
              return '<div class="sub"><a href="#" data-res-comp="' + U.esc(chave) + '">' + (ab ? '▾ ' : '▸ ') +
                comp.length + ' produtividade(s) compõe(m) este faturamento · ' + U.brl(tot) + '</a></div>';
            };
            const linhasComposicao = function (comp, recuo, chave) {
              if (!resCompAbertos.has(chave)) return '';
              return (comp || []).map(function (x) {
                return '<tr class="res-compoe"><td class="desc sub" style="padding-left:' + recuo + 'px">↳ ' +
                    U.esc((x.projeto && (x.projeto.curto || x.projeto.nome)) || x.centro) +
                    '<div class="sub">só produtividade · compõe este faturamento' + (x.pct && x.pct < 100 ? ' (' + U.num(x.pct) + '% do custo)' : '') + '</div></td>' +
                  '<td></td><td class="sub">' + U.esc(S.NOME_SITUACAO_PROD[x.situacao] || '') + '</td>' +
                  '<td class="num sub">—</td><td class="num sub">' + U.brl(x.valor) + '<div class="sub">incluído no custo acima</div></td>' +
                  '<td></td><td></td><td></td></tr>';
              }).join('');
            };
            const cliAberto = resClientesAbertos.has(nome);
            return '<tr class="res-cliente" style="cursor:pointer" data-res-cliente="' + U.esc(nome) + '"><td class="desc">' +
                (cliAberto ? '▾ ' : '▸ ') + U.esc(nome) +
                '<div class="sub">' + ls.length + ' projeto(s) — clique para ' + (cliAberto ? 'recolher' : 'ver por projeto') + '</div></td>' +
              '<td></td><td></td>' +
              '<td class="num">' + U.brl(f) + '</td>' +
              '<td class="num">' + U.brl(soma(ls, 'custo')) + '</td>' +
              '<td class="num">' + U.brl(soma(ls, 'impostos')) + '</td>' +
              '<td class="num' + (lu < 0 ? ' erro' : '') + '">' + U.brl(lu) + '</td>' +
              '<td class="num">' + (f > 0 ? U.pct(Math.round(lu / f * 1000) / 10) : '—') + '</td></tr>' +
              (!cliAberto ? '' : ls.map(function (l) {
                const chR = l.eh_grupo ? l.grupo + '|' + l.competencia : '';
                const abertoR = l.eh_grupo && resAbertos.has(chR);
                return '<tr' + (l.eh_grupo ? ' class="cn-grupo" style="cursor:pointer" data-res-grupo="' + U.esc(chR) + '"' : '') +
                    '><td class="desc" style="padding-left:24px">' + (l.eh_grupo ? (abertoR ? '▾ ' : '▸ ') : '') +
                    U.esc(l.projeto.curto || l.projeto.nome) +
                    (l.eh_grupo ? '<div class="sub">nota única · ' + (l.especialidades || []).length + ' setores — clique para ' +
                      (abertoR ? 'recolher' : 'ver cada setor') + '</div>' : '') +
                    (!abertoR ? etiquetaComp(l.composicao, 'l|' + (chR || l.centro)) : '') +
                    (l.so_paga ? '<div class="sub erro">só produtividade' + (l.sem_pai
                      ? ' — falta dizer no cadastro de qual faturamento ela faz parte' : '') + '</div>' : '') + '</td>' +
                  '<td class="sub">' + U.esc(S.NOME_STATUS_FAT[l.status] || l.status) + '</td>' +
                  '<td class="sub" data-res-prod="' + l.prod_situacao + '">' +
                    U.esc(S.NOME_SITUACAO_PROD[l.prod_situacao] || '') + '</td>' +
                  '<td class="num">' + U.brl(l.faturamento) + '</td>' +
                  '<td class="num">' + U.brl(l.custo) +
                    '<div class="sub">' + U.esc(l.tipo_custo) + '</div></td>' +
                  '<td class="num sub">' + U.brl(l.impostos) +
                    ' <span class="sub">' + U.pct(l.impostos_pct) + '</span></td>' +
                  '<td class="num ' + (l.lucro < 0 ? 'erro' : '') + '">' + U.brl(l.lucro) + '</td>' +
                  '<td class="num">' + (l.margem === null ? '—' : U.pct(l.margem)) + '</td></tr>' +
                  /* no grupo fechado, a composição aparece aqui; aberto, em cada setor */
                  (!abertoR ? linhasComposicao(l.composicao, 44, 'l|' + (chR || l.centro)) : '') +
                  /* v244: cada setor do grupo, com a sua parte da nota */
                  (abertoR ? S.setoresDoResultado(l.grupo, l.competencia).map(function (x) {
                    const stS = x.faturado > 0 ? 'faturado' : x.sem_previsao ? 'sem_previsao' : x.etapa;
                    return '<tr class="cn-no-grupo"><td class="desc" style="padding-left:44px">' + U.esc(x.projeto.curto || x.projeto.nome || x.centro) +
                      etiquetaComp(x.composicao, 's|' + x.centro) + '</td>' +
                      '<td class="sub">' + U.esc(S.NOME_STATUS_FAT[stS] || stS || '') + '</td>' +
                      '<td class="sub">' + U.esc(S.NOME_SITUACAO_PROD[x.prod_situacao] || '') + '</td>' +
                      '<td class="num">' + U.brl(x.valor) + '</td>' +
                      '<td class="num">' + U.brl(x.produtividade) + '<div class="sub">produtividade</div></td>' +
                      '<td class="num sub">' + U.brl(x.impostos) + ' <span class="sub">' + U.pct(x.impostos_pct) + '</span></td>' +
                      '<td class="num ' + (x.lucro < 0 ? 'erro' : '') + '">' + U.brl(x.lucro) + '</td>' +
                      '<td class="num">' + (x.margem === null ? '—' : U.pct(x.margem)) + '</td></tr>' +
                      linhasComposicao(x.composicao, 64, 's|' + x.centro);
                  }).join('') : '');
              }).join(''));
          }).join('') + '</tbody></table></div>'
        : '<div class="vazio"><strong>Nada em ' + U.fComp(resComp) +
          (resStatus ? ' com esse status' : '') + '.</strong>' +
          (resStatus ? 'Troque o status do faturamento ou a competência.' : 'Escolha outra competência.') + '</div>');
    U.ajustarColunas(box);
    U.el('res-status').addEventListener('change', function () { resStatus = this.value; renderResultado(); });
    U.el('res-exportar').addEventListener('click', function () { exportarResultado(lista, porCliente, nomes); });
    U.el('res-comp').addEventListener('change', function () {
      /* O campo de mês pode ser esvaziado pelo teclado; esvaziado,
         ele volta para o mês corrente em vez de virar "todas". */
      resComp = this.value || U.hoje().slice(0, 7);
      renderResultado();
    });
    U.el('res-centro').addEventListener('change', function () { resCentro = this.value; renderResultado(); });
    box.querySelectorAll('[data-res-cliente]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        const k = this.dataset.resCliente; resClientesAbertos.has(k) ? resClientesAbertos.delete(k) : resClientesAbertos.add(k); renderResultado();
      });
    });
    box.querySelectorAll('[data-res-comp]').forEach(function (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopPropagation();   // não abre/fecha o grupo junto
        const k = this.dataset.resComp; resCompAbertos.has(k) ? resCompAbertos.delete(k) : resCompAbertos.add(k); renderResultado();
      });
    });
    box.querySelectorAll('[data-res-grupo]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        const k = this.dataset.resGrupo; resAbertos.has(k) ? resAbertos.delete(k) : resAbertos.add(k); renderResultado();
      });
    });
  }

  /* ── RPS em lote ────────────────────────────────────────
     O portal de Barueri converte arquivo de RPS em NF-e. É o caminho
     oficial: não guarda senha nossa, não quebra quando a prefeitura
     mexe no site e deixa rastro do que foi enviado. O sistema monta o
     arquivo com o que está LIBERADO na esteira; o envio e o retorno
     (número da NF-e) continuam passando por uma pessoa. */
  let rpsComp = '';   // vazio = todas as competências liberadas
  /* QUAIS COBRANÇAS ENTRAM NO ARQUIVO.

     O lote levava TODAS as prontas, sem escolha. Ele tem cinco
     faturamentos liberados e só um sai pela matriz por RPS — os
     outros quatro são emitidos à mão, no portal da prefeitura de
     onde o serviço foi prestado. Sem poder escolher, o único
     caminho era não gerar nada.

     Guarda a referência de cada item (`centro:pj01`, `grupo:GHC -
     HGB`), que é estável entre redesenhos; `null` significa "ainda
     não mexeu", e aí valem todas as prontas — o caso comum
     continua sendo um clique só. */
  let rpsSel = null;
  const refRps = i => i.referencia || (i.grupo ? 'grupo:' + i.grupo : 'centro:' + i.centro);
  const rpsEscolhido = (i, pronto) => pronto && (rpsSel === null || rpsSel.has(refRps(i)));

  const ehNacional = i => S.modoEmissaoNfse(S.empresaEmissora(i.centro, i.competencia)) === 'nacional';
  /* v253: empresa que emite no portal próprio da prefeitura (Fortaleza),
     à mão: não vai no arquivo de RPS nem na Sefin — a linha oferece a
     folha de emissão com os códigos do perfil. */
  const ehPortal = i => S.modoEmissaoNfse(S.empresaEmissora(i.centro, i.competencia)) === 'portal_manual';
  const foraDoArquivo = i => ehNacional(i) || ehPortal(i);

  function renderRPS() {
    const itens = S.itensParaRPS(rpsComp).filter(noSub);
    /* Lote já gerado aparece no submódulo se tiver ao menos um RPS dele. */
    const lotes = S.st.lotesRPS.filter(function (l) {
      return (!rpsComp || l.competencia === rpsComp) &&
        (!(l.rps || []).length || l.rps.some(noSub));
    });
    /* A CONFERÊNCIA OLHA A MESMA EMPRESA QUE O ARQUIVO VAI USAR.
       Olhando a cópia fixa, a tela dizia "pronto para gerar" com a
       inscrição da matriz enquanto o arquivo sairia com a da
       empresa do lote — e a recusa só aparecia no portal. */
    const quemEmite = S.empresaDoLoteRps(itens);
    const empRps = S.dadosDaEmpresaParaRps(quemEmite.empresa);
    const pend = itens.map(function (i) {
      const nac = ehNacional(i), portal = ehPortal(i);
      return { item: i, nacional: nac, portal: portal,
        falta: portal ? (S.perfilNfseDoItem(i) ? [] : ['a empresa não tem perfil de serviço — Cadastros › Empresas'])
          : nac ? S.pendenciasNacional(i) : ERP.rpsBarueri.pendencias(i, empRps) };
    });
    const prontos = pend.filter(function (p) { return !p.falta.length; });
    /* O que de fato vai no arquivo: pronto E escolhido. */
    const escolhidos = prontos.filter(function (p) { return rpsEscolhido(p.item, true); });
    const total = Math.round(escolhidos.reduce(function (a, p) { return a + p.item.valor; }, 0) * 100) / 100;
    /* v248: o arquivo de RPS é de Barueri; empresa do Emissor Nacional
       sai por outro botão, nota a nota, direto na Sefin. */
    const escNac = escolhidos.filter(function (p) { return p.nacional; });
    const escRps = escolhidos.filter(function (p) { return !p.nacional && !p.portal; });
    /* A empresa que vai no cabeçalho é a dos ESCOLHIDOS: o aviso de
       "notas de empresas diferentes" olhava o lote inteiro e
       acusava mistura que a escolha já tinha desfeito. */
    const quemEscolhido = S.empresaDoLoteRps(escRps.map(function (p) { return p.item; }));

    U.el('fa-aba-rps').innerHTML =
      '<h2>RPS em lote<span class="sub">gera o arquivo que o portal da prefeitura converte em NF-e</span></h2>' +
      '<div class="filtros"><div class="f"><label for="rps-comp">Competência</label>' +
        '<input type="month" id="rps-comp" value="' + rpsComp + '"></div>' +
        (rpsComp ? '<button class="btn-sm" id="rps-todas" style="align-self:flex-end">Todas as liberadas</button>' : '') +
        '<button class="btn-linha" id="rps-gerar" style="align-self:flex-end"' +
          (escRps.length ? '' : ' disabled title="Nenhuma cobrança de RPS (Barueri) marcada"') +
          '>Gerar arquivo (' + escRps.length + ' RPS)</button>' +
        (pend.some(function (p) { return p.nacional; })
          ? '<button class="btn-linha" id="rps-nacional" style="align-self:flex-end"' +
            (escNac.length ? '' : ' disabled title="Nenhuma cobrança do Emissor Nacional marcada"') +
            '>Emitir no Emissor Nacional (' + escNac.length + ')</button>' : '') +
        (prontos.length > 1
          ? '<button class="btn-sm" id="rps-todos" style="align-self:flex-end">Marcar todas</button>' +
            '<button class="btn-sm" id="rps-nenhum" style="align-self:flex-end">Desmarcar</button>'
          : '') + '</div>' +
        /* BOTÃO DESLIGADO TEM DE DIZER POR QUÊ. Clicar e não
           acontecer nada deixa a pessoa procurando defeito onde não
           há: o motivo está na coluna Situação, logo abaixo, mas
           ninguém liga uma coisa à outra sozinho. */
        (prontos.length ? '' :
          '<div class="ajuda">Nenhuma cobrança está pronta para virar RPS' +
          (pend.length ? ', e por isso o botão está desligado. O motivo de cada uma está na coluna ' +
            '<b>Situação</b> da tabela abaixo — em geral falta dado no cadastro do tomador.'
            : '. Libere uma cobrança no faturamento para que ela apareça aqui.') +
          '</div>') +
        (prontos.length && !escolhidos.length
          ? '<div class="ajuda">Nenhuma cobrança marcada. Marque na primeira coluna as que vão ' +
            'neste arquivo — as outras ficam aqui, esperando o próximo lote.</div>'
          : '') +
        (escolhidos.length && escolhidos.length < prontos.length
          ? '<div class="ajuda">O arquivo vai com <b>' + escolhidos.length + ' de ' + prontos.length +
            '</b> cobranças prontas. As não marcadas continuam liberadas e aparecem no próximo lote.</div>'
          : '') +
        (quemEscolhido.misturado
          ? '<div class="ajuda erro">As marcadas são de <b>' + quemEscolhido.empresas.length +
            ' empresas diferentes</b> (' + U.esc(quemEscolhido.empresas.map(S.apelidoEmpresa).join(', ')) +
            '). O arquivo de RPS é de um prestador só — desmarque até sobrar uma empresa.</div>'
          : '') +
      '<div class="pr-confere">' +
        '<span>Liberados para faturar <b>' + itens.length + '</b></span>' +
        '<span>Prontos <b>' + prontos.length + '</b></span>' +
        '<span>Com pendência <b class="' + (pend.length - prontos.length ? 'erro' : '') + '">' +
          (pend.length - prontos.length) + '</b></span>' +
        '<span>Valor do lote <b>' + U.brl(total) + '</b></span>' +
      '</div>' +
      (itens.length
        ? '<table><thead><tr><th style="width:24px"></th><th>Cobrança</th><th>Emite</th>' +
          '<th>Tomador</th><th class="num">Valor</th>' +
          '<th class="num">Retenções</th><th>Situação</th></tr></thead><tbody>' +
          pend.map(function (p) {
            const i = p.item;
            const ret = Math.round((i.retencoes || []).reduce(function (a, r) { return a + r.valor; }, 0) * 100) / 100;
            const marcado = rpsEscolhido(i, !p.falta.length);
            return '<tr' + (p.falta.length ? ' class="atrasada"' : (marcado ? '' : ' class="cancelada"')) + '>' +
              /* Com pendência não se marca: o item não pode ir no
                 arquivo de jeito nenhum, e uma caixa que não faz
                 nada é pior que caixa nenhuma. */
              '<td>' + (p.portal ? '<span class="sub" title="emitida no portal da prefeitura">—</span>' : p.falta.length
                ? '<span class="sub" title="falta cadastro — não pode ir no arquivo">—</span>'
                : '<input type="checkbox" style="width:auto" data-rps-sel="' + U.esc(refRps(i)) + '"' +
                  (marcado ? ' checked' : '') + '>') + '</td>' +
              '<td class="desc">' + U.esc(i.grupo ? 'Nota única · ' + i.grupo : (D.centro(i.centro) || {}).curto || '') +
                '<div class="sub">' + U.esc(String(i.discriminacao).slice(0, 70)) + '</div></td>' +
              /* POR QUAL CNPJ ESTA SAI. É a coluna que faltava para
                 ele escolher: sem ela, decidir quais marcar era
                 abrir a esteira e conferir uma a uma. */
              '<td class="sub">' + U.esc(S.apelidoEmpresa(S.empresaEmissora(i.centro, i.competencia))) +
                (p.nacional ? '<div class="sub">Emissor Nacional' + ((S.perfilNfseDoItem(i) || {}).nome ? ' · ' + U.esc(S.perfilNfseDoItem(i).nome) : '') + '</div>' : '') +
                (p.portal ? '<div class="sub">portal da prefeitura' + ((S.perfilNfseDoItem(i) || {}).nome ? ' · ' + U.esc(S.perfilNfseDoItem(i).nome) : '') + '</div>' : '') + '</td>' +
              '<td class="desc">' + U.esc(i.tomador_nome || '—') + '</td>' +
              '<td class="num">' + U.brl(i.valor) + '</td>' +
              '<td class="num sub">' + (ret ? U.brl(ret) : '—') + '</td>' +
              '<td>' + (p.falta.length
                ? '<span class="badge b-vencido">falta cadastro</span><div class="sub erro">' +
                  U.esc(p.falta.join(' · ')) + '</div>'
                : p.portal
                  ? '<button class="btn-sm" data-rps-folha="' + U.esc(i.centro + '|' + i.competencia) + '" ' +
                    'title="dados e códigos para digitar no portal da prefeitura">Folha de emissão</button>'
                  : '<span class="badge b-pago">pronto</span>') + '</td></tr>';
          }).join('') + '</tbody></table>'
        : '<div class="vazio"><strong>Nada liberado para faturar nesta competência.</strong>' +
          'A esteira precisa chegar em "liberado para emissão de NF".</div>') +
      (lotes.length
        ? '<h3 style="font-size:12px;margin:14px 0 4px">Lotes gerados</h3>' +
          '<table class="parcelas"><thead><tr><th>Remessa</th><th>RPS</th><th class="num">Valor</th>' +
          '<th>Situação</th><th></th></tr></thead><tbody>' + lotes.map(function (l) {
            return '<tr><td class="mono">' + U.esc(l.remessa) +
                '<div class="sub">' + U.fData(l.gerado_em) + ' por ' + U.esc(l.gerado_por) + '</div></td>' +
              '<td class="sub">' + l.rps.map(function (r) {
                return r.numero + (r.nf ? ' → NF ' + r.nf : ''); }).join(', ') + '</td>' +
              '<td class="num">' + U.brl(l.total) + '</td>' +
              '<td>' + (l.status === 'convertido'
                ? '<span class="badge b-pago">convertido</span>'
                : l.status === 'com_erro'
                  ? '<span class="badge b-vencido">arquivo com erros</span>'
                  : l.protocolo
                    ? '<span class="badge b-aguardando">enviado</span>'
                    : '<span class="badge b-aguardando">gerado, não enviado</span>') +
                (l.protocolo ? '<div class="sub">protocolo ' + U.esc(l.protocolo) +
                  (l.ambiente === 'homologacao' ? ' (homologação)' : '') + '</div>' : '') + '</td>' +
              '<td class="acoes">' +
                (l.status !== 'convertido'
                  ? '<button class="btn-sm" data-rps-prot="' + l.id + '">Protocolo</button> ' +
                    /* v156: importar é o caminho preferido — traz o
                       número, a data real, o código de autenticidade
                       e a chave do ADN. Digitar continua ali ao lado
                       para quando o arquivo não estiver à mão. */
                    '<button class="btn-sm btn-aprovar" data-rps-imp="' + l.id + '">Importar retorno</button> ' +
                    '<button class="btn-sm" data-rps-ret="' + l.id + '">Informar à mão</button>' : '') +
              '</td></tr>';
          }).join('') + '</tbody></table>'
        : '') +
      '<div class="ajuda">Fluxo: gerar o arquivo → enviar (no portal, em "Envio de Arquivo de RPS", ou ' +
        'pelo utilitário <b>envio-rps</b>, que fala direto com o web service usando o certificado A1) → ' +
        'guardar o protocolo → informar os números devolvidos. O contas a receber nasce nesse momento, ' +
        'com o número real da nota.</div>';
    ligarRPS();
  }

  function ligarRPS() {
    U.el('rps-comp').addEventListener('change', function () {
      rpsComp = this.value;
      /* Trocou de competência: a escolha era da lista anterior. */
      rpsSel = null;
      renderRPS();
    });
    if (U.el('rps-todas')) {
      U.el('rps-todas').addEventListener('click', function () { rpsComp = ''; rpsSel = null; renderRPS(); });
    }
    const prontasAgora = function () {
      const emp = S.dadosDaEmpresaParaRps(S.empresaDoLoteRps(S.itensParaRPS(rpsComp)).empresa);
      return S.itensParaRPS(rpsComp)
        .filter(function (i) { return !ehPortal(i) && !(ehNacional(i) ? S.pendenciasNacional(i) : ERP.rpsBarueri.pendencias(i, emp)).length; })
        .map(refRps);
    };
    if (U.el('rps-todos')) {
      U.el('rps-todos').addEventListener('click', function () { rpsSel = null; renderRPS(); });
    }
    if (U.el('rps-nenhum')) {
      U.el('rps-nenhum').addEventListener('click', function () { rpsSel = new Set(); renderRPS(); });
    }
    document.querySelectorAll('[data-rps-sel]').forEach(function (cx) {
      cx.addEventListener('change', function () {
        /* Primeira mexida: parte de todas marcadas, que é o que a
           tela estava mostrando. */
        if (rpsSel === null) rpsSel = new Set(prontasAgora());
        if (this.checked) rpsSel.add(this.dataset.rpsSel);
        else rpsSel.delete(this.dataset.rpsSel);
        renderRPS();
      });
    });
    document.querySelectorAll('[data-rps-folha]').forEach(function (b) {
      b.addEventListener('click', function () { pdfEmissaoManual(this.dataset.rpsFolha); });
    });
    if (U.el('rps-nacional')) {
      U.el('rps-nacional').addEventListener('click', function () {
        const marcados = S.itensParaRPS(rpsComp).filter(function (i) {
          return (rpsSel === null || rpsSel.has(refRps(i))) && ehNacional(i) && !S.pendenciasNacional(i).length;
        });
        emitirNacional(marcados);
      });
    }
    if (U.el('rps-gerar')) {
      U.el('rps-gerar').addEventListener('click', function () {
        /* A EMPRESA DO LOTE VEM DO CADASTRO, não da cópia escrita
           no código — é o que faz corrigir a inscrição municipal em
           Cadastros › Empresas chegar ao arquivo. */
        /* SÓ AS MARCADAS. Levava todas as prontas, e com isso o
           lote de cinco saía inteiro quando só uma devia sair. */
        const todos = S.itensParaRPS(rpsComp).filter(function (i) {
          return (rpsSel === null || rpsSel.has(refRps(i))) && !foraDoArquivo(i);
        });
        const quem = S.empresaDoLoteRps(todos);
        /* UM ARQUIVO, UM PRESTADOR. O cabeçalho do RPS tem uma
           inscrição só: misturar emitentes num lote produziria um
           arquivo em que metade das notas sai no CNPJ errado — e a
           prefeitura aceitaria, porque o cabeçalho estaria válido. */
        if (quem.misturado) {
          return ERP.app.aviso('Este lote tem notas de ' + quem.empresas.length +
            ' empresas diferentes (' + quem.empresas.map(S.apelidoEmpresa).join(', ') +
            '). O arquivo de RPS é de um prestador só — gere um lote por empresa, ' +
            'filtrando na esteira.', 'erro');
        }
        /* v247: empresa que emite pelo Emissor Nacional não usa o
           arquivo de RPS de Barueri — sairia no layout errado. */
        if (S.modoEmissaoNfse(quem.empresa) === 'nacional') {
          return ERP.app.aviso(S.apelidoEmpresa(quem.empresa) + ' emite pelo Emissor Nacional (gov.br), ' +
            'não por arquivo de RPS. Por enquanto, emita no portal com a folha "Emissão manual" de cada ' +
            'nota; a emissão direta pelo sistema entra na próxima etapa.', 'erro');
        }
        const emp = S.dadosDaEmpresaParaRps(quem.empresa);
        const itens = todos.filter(function (i) {
          return !ERP.rpsBarueri.pendencias(i, emp).length;
        });
        const remessa = U.hoje().replace(/-/g, '') + String(S.st.lotesRPS.length + 1).padStart(3, '0');
        const r = ERP.rpsBarueri.gerar(itens, emp, { remessa: remessa, numero_inicial: proximoRPS() });
        if (ERP.app.erroDoRetorno(r)) return;
        const nome = 'rps-' + rpsComp + '-' + remessa + '.txt';
        ERP.rpsBarueri.baixar(nome, r.conteudo);
        S.registrarLoteRPS({ competencia: rpsComp, remessa: remessa, arquivo_nome: nome,
          rps: r.rps, total_servicos: r.total_servicos });
        renderRPS();
        ERP.app.aviso('Arquivo gerado com ' + r.rps.length + ' RPS. Envie no portal e depois informe os ' +
          'números da NF-e aqui.', 'ok');
      });
    }
    U.el('fa-aba-rps').querySelectorAll('[data-rps-ret]').forEach(function (b) {
      b.addEventListener('click', function () { informarNFe(this.dataset.rpsRet); });
    });
    U.el('fa-aba-rps').querySelectorAll('[data-rps-imp]').forEach(function (b) {
      b.addEventListener('click', function () { importarRetorno(this.dataset.rpsImp); });
    });
    U.el('fa-aba-rps').querySelectorAll('[data-rps-prot]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.rpsProt;
        const lote = S.st.lotesRPS.find(function (l) { return l.id === id; });
        ERP.app.modal({
          titulo: 'Envio ao portal · remessa ' + lote.remessa,
          fecharTxt: 'Cancelar',
          corpo: '<div class="ajuda">Depois de enviar o arquivo (pelo portal ou pelo utilitário ' +
              '<b>envio-rps</b>), guarde aqui o protocolo e a situação que a prefeitura devolveu. ' +
              'É o que amarra o arquivo às notas que saíram dele.</div>' +
            '<div class="row3">' +
              '<div><label>Protocolo *</label><input id="rp-prot" value="' + U.esc(lote.protocolo || '') + '"></div>' +
              '<div><label>Situação</label><select id="rp-sit">' +
                [['', '—'], ['-2', 'aguardando'], ['-1', 'processando'], ['0', 'validado'],
                 ['1', 'importado (NF-e geradas)'], ['2', 'com erros']].map(function (o) {
                  return '<option value="' + o[0] + '"' + (lote.situacao_portal === o[0] ? ' selected' : '') +
                    '>' + o[1] + '</option>'; }).join('') + '</select></div>' +
              '<div><label>Ambiente</label><select id="rp-amb">' +
                '<option value="producao">Produção</option>' +
                '<option value="homologacao"' + (lote.ambiente === 'homologacao' ? ' selected' : '') +
                '>Homologação</option></select></div>' +
            '</div>',
          acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
            const r = S.registrarProtocoloRPS(id, { protocolo: U.val('rp-prot'),
              situacao: U.val('rp-sit'), ambiente: U.val('rp-amb') });
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); renderRPS(); ERP.app.aviso('Envio registrado.', 'ok');
          } }]
        });
      });
    });
  }

  /* A numeração do RPS é controlada pela prefeitura e não pode repetir:
     continua de onde o último lote parou. */
  function proximoRPS() {
    let maior = 0;
    S.st.lotesRPS.forEach(function (l) {
      l.rps.forEach(function (r) { if (r.numero > maior) maior = r.numero; });
    });
    return maior + 1;
  }

  /* v156: IMPORTAR O RETORNO DO PORTAL.

     O número da NF-e era digitado de volta, um por um, lendo o
     arquivo que a prefeitura devolve. Junto com o número se perdiam
     a data real de emissão (a nota ficava com "hoje"), o código de
     autenticidade e a chave de acesso do Ambiente Nacional — três
     coisas que o arquivo já traz.

     Confere ANTES de converter, e mostra o que achou: arquivo de
     outro lote ou de outra empresa cria título com número de nota
     que não é desse faturamento, e isso não se descobre olhando. */
  function importarRetorno(loteId) {
    const lote = S.st.lotesRPS.find(function (l) { return l.id === loteId; });
    if (!lote) return;
    const ent = document.createElement('input');
    ent.type = 'file';
    ent.accept = '.txt,.TXT,text/plain';
    ent.addEventListener('change', function () {
      const arq = ent.files && ent.files[0];
      if (!arq) return;
      const leitor = new FileReader();
      leitor.onload = function () {
        const r = ERP.rpsBarueri.lerRetorno(String(leitor.result || ''));
        if (ERP.app.erroDoRetorno(r)) return;
        conferirRetorno(lote, r, arq.name);
      };
      /* O arquivo vem em Latin-1, como o que mandamos: lido como
         UTF-8, cada acento do nome do tomador vira caractere
         quebrado. */
      leitor.readAsText(arq, 'ISO-8859-1');
    });
    ent.click();
  }

  function conferirRetorno(lote, r, nomeArq) {
    const porRps = {};
    lote.rps.forEach(function (x) { porRps[String(x.numero)] = x; });
    const casam = [], sobram = [], jaFeitos = [], canceladas = [];
    r.notas.forEach(function (n) {
      const rps = porRps[String(n.rps)];
      if (!rps) { sobram.push(n); return; }
      if (n.situacao === 'C') { canceladas.push(n); return; }
      if (rps.nf) { jaFeitos.push(n); return; }
      casam.push(n);
    });
    const faltam = lote.rps.filter(function (x) {
      return !x.nf && !casam.some(function (n) { return String(n.rps) === String(x.numero); });
    });
    const remessaDiverge = String(r.remessa || '') !== String(lote.remessa || '');

    ERP.app.modal({
      titulo: 'Retorno do portal · remessa ' + lote.remessa,
      fecharTxt: 'Fechar',
      corpo:
        '<div class="ajuda">Arquivo: <b>' + U.esc(nomeArq) + '</b> · remessa ' +
          U.esc(r.remessa || '—') + ' · inscrição ' + U.esc(r.inscricao || '—') + '</div>' +
        (remessaDiverge
          ? '<div class="aviso" style="margin:8px 0"><b>Este arquivo é de outra remessa</b> ' +
            '(' + U.esc(r.remessa || '—') + '), e este lote é a ' + U.esc(lote.remessa) + '. ' +
            'Importar criaria títulos com nota de outro faturamento. Confira no portal qual ' +
            'arquivo você baixou.</div>'
          : '') +
        (sobram.length
          ? '<div class="ajuda" style="margin-top:6px">' + sobram.length + ' nota(s) do arquivo não ' +
            'pertencem a este lote e vão ser ignoradas: RPS ' +
            U.esc(sobram.map(function (n) { return n.rps; }).join(', ')) + '.</div>'
          : '') +
        (canceladas.length
          ? '<div class="ajuda" style="margin-top:6px">' + canceladas.length + ' nota(s) vieram ' +
            'canceladas no arquivo e não entram.</div>'
          : '') +
        (jaFeitos.length
          ? '<div class="ajuda" style="margin-top:6px">' + jaFeitos.length + ' RPS já tinham ' +
            'NF-e registrada e não vão ser mexidos.</div>'
          : '') +
        '<table class="parcelas" style="margin-top:8px"><thead><tr><th>RPS</th><th>Cobrança</th>' +
        '<th class="num">Valor</th><th>NF-e</th><th>Emissão</th><th>Código</th></tr></thead><tbody>' +
        casam.map(function (n) {
          const rps = porRps[String(n.rps)];
          return '<tr><td class="mono">' + n.rps + '</td>' +
            '<td class="desc">' + U.esc(rps.tomador || '') + '</td>' +
            '<td class="num">' + U.brl(rps.valor) + '</td>' +
            '<td class="mono"><b>' + U.esc(n.nf) + '</b></td>' +
            '<td>' + U.esc(U.fData(dataDoArquivo(n.emissao))) + '</td>' +
            '<td class="mono sub">' + U.esc(n.codigo_verificacao || '—') + '</td></tr>';
        }).join('') +
        faltam.map(function (x) {
          return '<tr style="opacity:.55"><td class="mono">' + x.numero + '</td>' +
            '<td class="desc">' + U.esc(x.tomador || '') + '</td>' +
            '<td class="num">' + U.brl(x.valor) + '</td>' +
            '<td colspan="3" class="sub">não veio neste arquivo</td></tr>';
        }).join('') +
        '</tbody></table>' +
        (casam.length ? '' : '<div class="ajuda" style="margin-top:8px">Nenhuma nota deste arquivo ' +
          'entra neste lote. Nada vai ser registrado.</div>'),
      acoes: casam.length && !remessaDiverge
        ? [{ txt: 'Registrar ' + casam.length + ' NF-e', cls: 'btn-aprovar', fn: function () {
            const mapa = {};
            casam.forEach(function (n) {
              mapa[porRps[String(n.rps)].numero] = {
                nf: n.nf, serie: n.serie, emissao: dataDoArquivo(n.emissao),
                codigo_verificacao: n.codigo_verificacao, nf_chave: n.nf_chave
              };
            });
            const res = S.converterLoteRPS(lote.id, mapa);
            if (ERP.app.erroDoRetorno(res)) return;
            ERP.app.fecharModal();
            renderRPS();
            atualizarAlertaFat();
            ERP.app.aviso(res.convertidos + ' NF-e registrada(s) a partir do arquivo.' +
              (res.erros.length ? ' ' + res.erros.length + ' com erro: ' + res.erros[0] : ''),
              res.erros.length ? 'erro' : 'ok');
          } }]
        : []
    });
  }

  /* AAAAMMDD do arquivo para o formato de data do sistema. */
  const dataDoArquivo = d => {
    const s = String(d || '').replace(/\D/g, '');
    return s.length === 8 ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) : U.hoje();
  };

  /* ── EMISSÃO PELO EMISSOR NACIONAL (v248) ───────────────
     Nota a nota: reserva o número da DPS no servidor, monta a DPS aqui,
     e a função do Supabase assina com o certificado e envia à Sefin. A
     resposta é a própria NFS-e: em produção, o contas a receber nasce
     na hora, com número e chave. Em produção restrita, é só teste. */
  function textoFixoDe(i) {
    return String((S.perfilNfseDoItem(i) || {}).texto_complementar || '').trim();
  }
  function emitirNacional(itens) {
    if (!itens.length) return;
    const emps = {};
    itens.forEach(function (i) { emps[S.empresaEmissora(i.centro, i.competencia)] = true; });
    const ambientes = Object.keys(emps).map(function (id) { return S.empresaParaDps(id).ambiente; });
    const producao = ambientes.indexOf('producao') > -1;
    const total = Math.round(itens.reduce(function (a, i) { return a + i.valor; }, 0) * 100) / 100;
    ERP.app.modal({
      titulo: 'Emitir ' + itens.length + ' NFS-e no Emissor Nacional',
      corpo:
        '<div class="' + (producao ? 'aviso' : 'ajuda') + '">' + (producao
          ? '<b>PRODUÇÃO</b> — as notas saem com valor fiscal, em nome de ' +
            U.esc(Object.keys(emps).map(S.apelidoEmpresa).join(', ')) + '. Cancelar depois é um pedido à Sefin.'
          : '<b>Produção restrita (teste)</b> — as notas não têm valor fiscal e o contas a receber não é tocado. ' +
            'Quando estiver tudo certo, troque o ambiente em Cadastros › Empresas.') + '</div>' +
        '<table class="parcelas"><thead><tr><th>Cobrança</th><th>Tomador</th><th>Perfil</th><th class="num">Valor</th></tr></thead><tbody>' +
        itens.map(function (i, k) {
          return '<tr><td class="desc">' + U.esc(i.grupo ? 'Nota única · ' + i.grupo : (D.centro(i.centro) || {}).curto || '') +
            '<div class="sub">' + U.fComp(i.competencia) + '</div></td>' +
            '<td class="desc">' + U.esc(i.tomador_nome) + '</td>' +
            '<td class="sub">' + U.esc((S.perfilNfseDoItem(i) || {}).nome || '—') + '</td>' +
            '<td class="num">' + U.brl(i.valor) + '</td></tr>' +
            /* v326: O TEXTO QUE VAI NA NOTA, inteiro, antes de emitir.
               E o texto fixo do perfil (isenção, dados bancários) só vai
               se for marcado aqui — começa DESMARCADO. */
            '<tr><td colspan="4" style="padding-top:0">' +
              '<div class="sub" style="margin-bottom:2px">Descrição que vai na nota:</div>' +
              '<div class="nn-desc">' + U.esc(ERP.dpsNacional.limpoTexto(i.discriminacao || '', 2000)) + '</div>' +
              (textoFixoDe(i)
                ? '<label class="nn-tf"><input type="checkbox" data-nn-tf="' + k + '" style="width:auto;margin-top:3px"> ' +
                  '<span>Incluir no fim o texto fixo do perfil <b>' + U.esc((S.perfilNfseDoItem(i) || {}).nome || '') + '</b>:' +
                  '<span class="nn-desc" style="display:block;margin-top:3px">' + U.esc(textoFixoDe(i)) + '</span></span></label>'
                : '') +
              /* v342: COMPETÊNCIA DA NOTA diferente da do sistema. */
              (function () {
                const cli = D.clienteDoCentro(i.centro) || {};
                const marcado = !!(i.competencia_nf || cli.nf_comp_emissao);
                const mes = i.competencia_nf || U.hoje().slice(0, 7);
                return '<label class="nn-tf" style="margin-top:6px"><input type="checkbox" data-nn-cnf="' + k + '" style="width:auto;margin-top:3px"' +
                    (marcado ? ' checked' : '') + '> <span>Competência da NF diferente do sistema' +
                    (cli.nf_comp_emissao ? ' <span class="sub">(o cadastro do cliente exige o mês da emissão)</span>' : '') +
                    '</span></label>' +
                  '<div data-nn-cnfbox="' + k + '" style="display:' + (marcado ? 'flex' : 'none') + ';gap:10px;align-items:flex-end;flex-wrap:wrap;margin:4px 0 0 22px">' +
                    '<div style="width:170px"><label>Competência na NF</label><input type="month" data-nn-cnfm="' + k + '" value="' + U.esc(mes) + '"></div>' +
                    '<div class="sub" data-nn-cnftx="' + k + '" style="margin-bottom:8px"></div>' +
                    (cli.id && !cli.nf_comp_emissao ? '<label style="display:flex;gap:6px;align-items:center;font-weight:400;margin-bottom:6px">' +
                      '<input type="checkbox" data-nn-cnfcli="' + k + '" style="width:auto"> sempre assim para ' + U.esc(cli.apelido || cli.nome || 'este cliente') + '</label>' : '') +
                  '</div>';
              })() +
            '</td></tr>';
        }).join('') + '</tbody><tfoot><tr><td colspan="3">Total</td><td class="num">' + U.brl(total) + '</td></tr></tfoot></table>' +
        (producao ? '<label style="display:flex;gap:6px;align-items:flex-start;margin-top:10px;font-weight:400">' +
          '<input type="checkbox" id="nn-confirma" style="width:auto;margin-top:3px"> Conferi tomador, valor e perfil — ' +
          'pode emitir com valor fiscal.</label>' : '') +
        '<div id="nn-progresso" class="ajuda"></div>',
      aoAbrir: function () {
        const texto = function (k) {
          const i = itens[k], m = document.querySelector('[data-nn-cnfm="' + k + '"]'), tx = document.querySelector('[data-nn-cnftx="' + k + '"]');
          if (!m || !tx) return;
          const dNf = ERP.dpsNacional.dataCompetencia(m.value, U.hoje());
          tx.innerHTML = 'Na NF: <b>' + U.fData(dNf) + '</b> · no ORB continua <b>' + U.fComp(i.competencia) + '</b>';
        };
        itens.forEach(function (i, k) {
          const cb = document.querySelector('[data-nn-cnf="' + k + '"]'), box = document.querySelector('[data-nn-cnfbox="' + k + '"]');
          const m = document.querySelector('[data-nn-cnfm="' + k + '"]');
          if (cb && box) cb.addEventListener('change', function () { box.style.display = cb.checked ? 'flex' : 'none'; });
          if (m) m.addEventListener('change', function () { texto(k); });
          texto(k);
        });
      },
      acoes: [{ txt: 'Emitir', cls: 'btn-aprovar', fn: function () {
        /* v342: competência da NF — validada antes de qualquer envio. */
        for (let k = 0; k < itens.length; k++) {
          const cb = document.querySelector('[data-nn-cnf="' + k + '"]');
          const m = document.querySelector('[data-nn-cnfm="' + k + '"]');
          if (cb && cb.checked) {
            if (!m || !/^\d{4}-\d{2}$/.test(m.value)) return ERP.app.aviso('Informe a competência da NF (mês/ano) de ' + U.esc(itens[k].tomador_nome) + '.', 'erro');
            if (m.value > U.hoje().slice(0, 7)) return ERP.app.aviso('A competência da NF não pode ser depois do mês da emissão.', 'erro');
          }
        }
        itens.forEach(function (i, k) {
          const cb = document.querySelector('[data-nn-cnf="' + k + '"]');
          const m = document.querySelector('[data-nn-cnfm="' + k + '"]');
          i.competencia_nf = cb && cb.checked && m && m.value !== i.competencia ? m.value : null;
          const sempre = document.querySelector('[data-nn-cnfcli="' + k + '"]');
          if (sempre && sempre.checked && cb && cb.checked) {
            const cli = D.clienteDoCentro(i.centro);
            if (cli && !cli.nf_comp_emissao) S.salvarCliente(cli.id, { nome: cli.nome, documento: cli.documento, nf_comp_emissao: true });
          }
        });
        if (producao && !(U.el('nn-confirma') && U.el('nn-confirma').checked)) {
          return ERP.app.aviso('Marque a conferência antes de emitir em produção.', 'erro');
        }
        const btn = document.querySelector('.modal .btn-aprovar');
        if (btn) btn.disabled = true;
        itens.forEach(function (i, k) {
          const cb = document.querySelector('[data-nn-tf="' + k + '"]');
          i.incluir_texto_fixo = !!(cb && cb.checked);
        });
        processarEmissaoNacional(itens, function (msg) { const el = U.el('nn-progresso'); if (el) el.innerHTML = msg; })
          .then(function (res) { ERP.app.fecharModal(); renderRPS(); mostrarResultadoNacional(res); });
      } }]
    });
  }

  async function processarEmissaoNacional(itens, progresso) {
    const P = ERP.persistencia;
    const res = [];
    for (let k = 0; k < itens.length; k++) {
      const i = itens[k];
      const empId = S.empresaEmissora(i.centro, i.competencia);
      const e = S.empresaParaDps(empId);
      progresso('Emitindo ' + (k + 1) + ' de ' + itens.length + ' — ' + U.esc(i.tomador_nome) + '…');
      const reserva = await P.chamarNfse({ acao: 'reservar', empresa: empId, ambiente: e.ambiente, serie: e.serie, minimo: e.prox });
      if (reserva.erro) { res.push({ item: i, erro: reserva.erro }); if (reserva.nao_publicada) break; continue; }
      const dps = ERP.dpsNacional.montar({ empresa: e, perfil: S.perfilNfseDoItem(i), ambiente: e.ambiente, serie: e.serie,
        numero: reserva.numero, item: Object.assign({}, i, { local_prestacao: S.localDaPrestacao(i) }) });
      if (dps.erros) { res.push({ item: i, erro: dps.erros.join(' · ') }); continue; }
      const r = await P.chamarNfse({ acao: 'emitir', empresa: empId, ambiente: e.ambiente, dps_xml: dps.xml, referencia: refRps(i) + '|' + i.competencia });
      if (!r.ok) {
        res.push({ item: i, erro: r.erro || (r.erros || []).map(ERP.dpsNacional.textoRejeicao).join(' · ') || ('Sefin respondeu ' + r.status), dps: dps.id });
        continue;
      }
      const lida = ERP.nfse.ler(r.nfse_xml || '');
      const nota = (lida.notas || [])[0] || { chave: r.chave, numero: r.numero, emissao: U.hoje() };
      /* v324: segunda trava (a primeira está no servidor). A nota que
         voltou tem de ser DESTE tomador e DESTE valor — senão não entra
         no contas a receber. Foi assim que a NF 93 (outro cliente,
         R$ 900, de novembro) virou o faturamento do IPADE. */
      const docItem = String(i.tomador_documento || '').replace(/\D/g, '');
      if (nota.tomador_doc !== undefined && ((docItem && nota.tomador_doc && nota.tomador_doc !== docItem) ||
          (nota.valor_servicos && Math.abs(nota.valor_servicos - i.valor) > 0.01))) {
        res.push({ item: i, erro: 'A Sefin devolveu a NFS-e ' + (nota.numero || '') + ', que é de outro tomador/valor (' +
          (nota.tomador_doc || '?') + ' · ' + U.brl(nota.valor_servicos || 0) + '). Nada foi lançado. Avise o suporte.' });
        continue;
      }
      const reg = S.registrarNfseNacional(i, nota, { ambiente: e.ambiente });
      if (reg.receber && r.nfse_xml) await ERP.espelhoNfse.guardarXml(reg.receber.id, r.nfse_xml);   // v278
      res.push({ item: i, ok: true, nota: nota, ambiente: e.ambiente, xml: r.nfse_xml, aviso: reg.erro || null, alertas: r.alertas || [],
        pulados: r.numeros_pulados || [] });
      /* v278: a API de PDF do portal nacional foi suspensa (NT 008/2026):
         o DANFSe é gerado pelo sistema a partir do XML guardado na nota. */
    }
    ERP.app.atualizarContadores();
    if (res.some(function (x) { return x.ok; }) && ERP.persistencia.sincronizar) {
      try { await ERP.persistencia.sincronizar(); } catch (_e) { /* a gravação normal tenta de novo */ }
    }
    return res;
  }

  function mostrarResultadoNacional(res) {
    const okN = res.filter(function (x) { return x.ok; }).length;
    ERP.app.modal({
      titulo: okN + ' de ' + res.length + ' NFS-e emitida(s)',
      corpo: '<table class="parcelas"><thead><tr><th>Cobrança</th><th>Resultado</th><th></th></tr></thead><tbody>' +
        res.map(function (x, k) {
          return '<tr><td class="desc">' + U.esc(x.item.tomador_nome) + '<div class="sub">' + U.brl(x.item.valor) + '</div></td>' +
            '<td>' + (x.ok
              ? '<span class="badge b-pago">NFS-e ' + U.esc(x.nota.numero) + (x.ambiente === 'producao' ? '' : ' (teste)') + '</span>' +
                '<div class="sub mono" style="word-break:break-all">' + U.esc(x.nota.chave) + '</div>' +
                (x.aviso ? '<div class="sub erro">' + U.esc(x.aviso) + '</div>' : '') +
                (x.pulados && x.pulados.length ? '<div class="sub">O número de DPS ' + U.esc(x.pulados.join(', ')) +
                  ' já tinha sido usado no portal; o sistema pulou para o próximo livre.</div>' : '') +
                (x.alertas.length ? '<div class="sub">' + U.esc(JSON.stringify(x.alertas).slice(0, 300)) + '</div>' : '')
              : '<span class="badge b-vencido">recusada</span><div class="sub erro">' + U.esc(x.erro) + '</div>') + '</td>' +
            '<td class="acoes">' + (x.ok && x.xml ? '<button class="btn-sm" data-nn-xml="' + k + '">XML</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>',
      aoAbrir: function () {
        document.querySelectorAll('[data-nn-xml]').forEach(function (b) {
          b.addEventListener('click', function () {
            const x = res[Number(this.dataset.nnXml)];
            const blob = new Blob([x.xml], { type: 'text/xml' });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
            a.download = 'NFSe-' + x.nota.chave + '.xml'; a.click();
          });
        });
      }
    });
  }

  function informarNFe(loteId) {
    const lote = S.st.lotesRPS.find(function (l) { return l.id === loteId; });
    ERP.app.modal({
      titulo: 'Retorno do portal · remessa ' + lote.remessa,
      fecharTxt: 'Fechar',
      corpo: '<div class="ajuda">Informe o número da NF-e que a prefeitura gerou para cada RPS. ' +
          'O título no contas a receber é criado agora, com o número real da nota.</div>' +
        '<table class="parcelas"><thead><tr><th>RPS</th><th>Cobrança</th><th class="num">Valor</th>' +
        '<th>Número da NF-e</th></tr></thead><tbody>' +
        lote.rps.map(function (r) {
          return '<tr><td class="mono">' + r.numero + '</td>' +
            '<td class="desc">' + U.esc(r.tomador || '') + '</td>' +
            '<td class="num">' + U.brl(r.valor) + '</td>' +
            '<td>' + (r.nf ? '<span class="mono">' + U.esc(r.nf) + '</span>'
              : '<input data-nf="' + r.numero + '" placeholder="ex.: 128455">') + '</td></tr>';
        }).join('') + '</tbody></table>',
      acoes: [{ txt: 'Registrar', cls: 'btn-aprovar', fn: function () {
        const numeros = {};
        document.querySelectorAll('[data-nf]').forEach(function (i) {
          if (i.value.trim()) numeros[+i.dataset.nf] = i.value.trim();
        });
        const r = S.converterLoteRPS(loteId, numeros);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        renderRPS();
        atualizarAlertaFat();
        ERP.app.aviso(r.convertidos + ' NF-e registrada(s).' +
          (r.erros.length ? ' ' + r.erros.length + ' com erro: ' + r.erros[0] : ''), r.erros.length ? 'erro' : 'ok');
      } }]
    });
  }

  /* ── esteira do faturamento ─────────────────────────────
     Onde cada competência de cada projeto está, do previsto ao
     faturado, com o carimbo de quem fez cada etapa. Ordem: mais atrás
     na esteira e parado há mais tempo primeiro; faturado no fim. */
  /* A esteira abre na competência do MÊS CORRENTE, e não em
     "todas". Faturamento se acompanha mês a mês: a lista de todas
     as competências junta o que está fechado com o que está em
     andamento, e o número que a pessoa olha deixa de querer dizer
     alguma coisa. */
  /* A ESTEIRA ABRE NO MÊS ANTERIOR, e não no corrente: dia 3 de
     novembro não há o que faturar de novembro — o que está em cima
     da mesa é outubro. Abrindo no mês corrente, a tela abria quase
     vazia e a primeira ação de todo dia era trocar a competência. */
  let fEst = { competencia: '', etapa: '',
    sem_doc: false, anteriores: false, falta_enviar: false, busca: '' };

  /* BUSCA NA ESTEIRA (v172). Com muitos projetos, achar o que vai ser
     faturado era rolar a tela e procurar no olho. Casa com qualquer
     pedaço do nome do projeto (curto ou completo), do grupo e das
     especialidades dele, do cliente (nome, nome curto, razão social)
     e do CNPJ do cliente — acento e maiúscula não importam, e no CNPJ
     a pontuação também não ("58600", "05.029.600" e "0502960000"
     acham o mesmo). */
  const semAcentoBusca = t => String(t || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function textoDaBusca(l) {
    const partes = [];
    const doCentro = function (id) {
      const c = D.centro(id) || {};
      partes.push(c.nome, c.curto, c.grupo_faturamento);
      const cl = D.clienteDoCentro(id) || {};
      /* o nome do cliente já vem na linha; daqui sai o CNPJ */
      partes.push(cl.razao_social, cl.documento, cl.cnpj);
    };
    if (l.projeto) partes.push(l.projeto.nome, l.projeto.curto, l.projeto.rotulo_grupo);
    partes.push(l.grupo, l.cliente_nome, l.cliente_curto);
    if (l.centro) doCentro(l.centro);
    (l.especialidades || []).forEach(function (e) { if (e && e.centro) doCentro(e.centro); });
    const txt = semAcentoBusca(partes.filter(Boolean).join(' '));
    return { txt: txt, dig: txt.replace(/\D/g, '') };
  }
  function casaBusca(l) {
    const q = semAcentoBusca(fEst.busca).trim();
    if (!q) return true;
    const t = textoDaBusca(l);
    /* Cada palavra tem de aparecer (em qualquer ordem): "spdm mogi". */
    return q.split(/\s+/).every(function (p) {
      if (t.txt.indexOf(p) > -1) return true;
      /* Pedaço de CNPJ: só números e pontuação, com 3+ dígitos. */
      const d = p.replace(/\D/g, '');
      return /^[\d.\/-]+$/.test(p) && d.length >= 3 && t.dig.indexOf(d) > -1;
    });
  }
  /* Quantas competências para trás contam como ATRASADO. Dia 01/11,
     com 2, é setembro para trás. */
  const COMPETENCIAS_DE_ATRASO = 2;
  const ETAPAS_NOME = { previsao: 'Previsão', confirmado: 'Valor confirmado',
    autorizado: 'Autorizado pelo órgão', liberado: 'Liberado p/ faturar', faturado: 'Faturado',
    sem_faturamento: 'Sem faturamento neste mês — decidido, não esquecido' };
  /* Versão curta para o cabeçalho da esteira, que tem oito colunas e
     precisa caber na tela sem rolagem lateral. */
  const ETAPAS_CURTO = { previsao: 'Previsto', confirmado: 'Confirm.',
    autorizado: 'Autoriz.', liberado: 'Liberado', faturado: 'Faturado',
    sem_faturamento: 'Sem fat.' };
  /* A PROGRESSÃO e o FILTRO são listas diferentes.

     `ORDEM_ETAPAS` é o caminho que o faturamento percorre, e é dele
     que saem as colunas de valor e as bolinhas de etapa cumprida.
     "Sem faturamento" não é um degrau desse caminho — é sair dele —,
     então entra só na barra de filtros, no fim, depois do separador.
     Posta na progressão, ela viraria uma coluna de valor a mais numa
     tabela que já ocupa a largura da tela, e uma bolinha que nunca
     acende. */
  const ORDEM_ETAPAS = ['previsao', 'confirmado', 'autorizado', 'liberado', 'faturado'];

  /* v272: só indicativo — quem confirma é a baixa no contas a
     receber (marcar como recebido) ou a conciliação do extrato. */
  function seloRecebimento(r) {
    const m = { pago: ['b-pago', 'pago'], parcial: ['b-aguardando', 'pago parcialmente'], aberto: ['b-aberto', 'em aberto'] }[r];
    return m ? '<span class="badge ' + m[0] + '" title="situação do recebimento — confirmada pela baixa ou pela conciliação">' + m[1] + '</span>' : '';
  }
  function renderEsteira() {
    if (!fEst.competencia) fEst.competencia = S.competenciaDeslocada(1);
    const todas = S.esteiraFaturamento({}).filter(noSub);

    /* O QUE ESTÁ NA TELA, antes do filtro de etapa — é sobre ESTE
       conjunto que as contagens falam. Contando sobre todas as
       competências, o número da etiqueta prometia uma coisa e o
       clique entregava outra: "Previsão (71)" com setenta e um de
       todos os meses, e a lista mostrando os quatro do mês aberto. */
    /* "A ENVIAR" ATRAVESSA A COMPETÊNCIA, como "sem documento" e como
       "anteriores": a nota esquecida é justamente a do mês que
       ninguém está mais olhando. Filtrar dentro do mês aberto
       responderia outra pergunta. */
    /* PROJETO E CLIENTE INATIVOS NÃO APARECEM MAIS.

       Some da lista, mas não some da tela: `ocultos` é o que a
       esteira escondeu, e dele sai a linha que diz quantos foram e
       quais ainda têm faturamento em aberto. Inativar não pode ser
       um jeito de perder nota emitida e não enviada. */
    const ocultos = S.inativosNaEsteira({ competencia: fEst.competencia, filtro: noSub });
    const incl = fEst.inativos ? true : undefined;
    const base = (fEst.anteriores
      ? S.esteiraFaturamento({ anteriores: COMPETENCIAS_DE_ATRASO, incluir_inativos: incl,
          sem_documento: fEst.sem_doc, falta_enviar: fEst.falta_enviar })
      /* v264: "Sem documento" também atravessa a competência — a
         etiqueta já contava todas, e a lista mostrava só o mês aberto. */
      : (fEst.falta_enviar || fEst.sem_doc
          ? S.esteiraFaturamento({ falta_enviar: fEst.falta_enviar || undefined, incluir_inativos: incl, sem_documento: fEst.sem_doc })
          : S.esteiraFaturamento({ competencia: fEst.competencia,
              incluir_inativos: incl, sem_documento: fEst.sem_doc }))).filter(noSub)
      /* A busca entra ANTES das contagens: os números das etapas
         falam do que está na tela. */
      .filter(casaBusca);
    const conta = {};
    ORDEM_ETAPAS.concat(['sem_faturamento']).forEach(function (e) {
      conta[e] = base.filter(function (l) { return l.etapa === e; }).length;
    });
    const lista = (fEst.etapa
      ? base.filter(function (l) { return l.etapa === fEst.etapa; }) : base)
      /* v272: situação do recebimento (pago / parcial / em aberto) */
      .filter(function (l) { return !fEst.receb || l.recebimento === fEst.receb; });
    /* v264: o que os botões "marcar todas" vão alcançar — exatamente o
       que está na tela (competência, busca, etapa e filtros). */
    loteEsteira.semDoc = lista.filter(function (l) { return l.sem_documento; });
    loteEsteira.aEnviar = lista.filter(function (l) { return l.etapa === 'faturado' && !l.enviado_cliente_em; });
    const podeLote = S.podeMover('faturamento');

    /* As duas contagens que ela pediu, e que não dependem do mês
       aberto: o que está confirmado sem documento, e o que ficou
       para trás de duas competências sem fechar. */
    const semDoc = todas.filter(function (l) { return l.sem_documento; }).length;
    /* FATURADAS E AINDA NÃO ENVIADAS. Conta sobre TODAS as
       competências, como "sem documento": a nota esquecida é
       justamente a do mês que ninguém está mais olhando. */
    const aEnviar = todas.filter(function (l) { return l.falta_enviar; }).length;
    const atrasadas = S.esteiraFaturamento({ anteriores: COMPETENCIAS_DE_ATRASO }).filter(noSub).length;
    const limiteAtraso = S.competenciaDeslocada(COMPETENCIAS_DE_ATRASO);

    const comps = todas.map(function (l) { return l.competencia; })
      .filter(function (c, i, a) { return a.indexOf(c) === i; }).sort().reverse();

    const passo = function (l, etapa) {
      const feito = ORDEM_ETAPAS.indexOf(l.etapa) >= ORDEM_ETAPAS.indexOf(etapa);
      const quando = { confirmado: l.confirmado_em, autorizado: l.autorizado_em,
        liberado: l.liberado_em, faturado: l.faturado_em }[etapa];
      const quem = { confirmado: l.confirmado_por, autorizado: l.autorizado_por, liberado: l.liberado_por }[etapa];
      return '<td class="et' + (feito ? ' et-ok' : '') + '">' +
        (feito ? '✓' : '·') +
        (feito && quando ? '<div class="sub">' + U.fData(quando) + '</div>' : '') +
        (feito && quem ? '<div class="sub">' + U.esc(String(quem).split(' ')[0]) + '</div>' : '') +
        (etapa === 'faturado' && l.recebimento ? '<div>' + seloRecebimento(l.recebimento) + '</div>' : '') + '</td>';
    };

    U.el('fa-aba-esteira').innerHTML =
      '<h2>Esteira do faturamento<span class="sub">confirmar o valor não é autorizar, e autorizar não é liberar</span></h2>' +
      '<div class="filtros">' +
        '<div class="f"><label for="es-comp">Competência</label><select id="es-comp"' +
          (fEst.anteriores || fEst.falta_enviar ? ' disabled' : '') + '>' +
          /* Sem a opção "Todas": uma competência por vez, sempre. E
             o mês corrente entra na lista mesmo quando ainda não
             tem nada lançado — senão a tela abriria vazia e sem
             dizer por quê. */
          (comps.indexOf(fEst.competencia) < 0 ? [fEst.competencia] : []).concat(comps)
            .map(function (c) {
              return '<option value="' + c + '"' + (fEst.competencia === c ? ' selected' : '') + '>' +
                U.fComp(c) + '</option>';
            }).join('') + '</select></div>' +
        '<div class="f"><label for="es-receb">Recebimento</label><select id="es-receb">' +
          [['', 'todos'], ['aberto', 'em aberto'], ['parcial', 'pago parcialmente'], ['pago', 'pago']].map(function (o) {
            const n = o[0] ? base.filter(function (l) { return l.recebimento === o[0]; }).length : null;
            return '<option value="' + o[0] + '"' + ((fEst.receb || '') === o[0] ? ' selected' : '') + '>' + o[1] +
              (n !== null ? ' (' + n + ')' : '') + '</option>';
          }).join('') + '</select></div>' +
        '<div class="f f-busca"><label for="es-busca">Buscar projeto</label>' +
          '<input id="es-busca" type="search" autocomplete="off" ' +
          'placeholder="nome do projeto, do cliente ou CNPJ" value="' + U.esc(fEst.busca) + '"></div>' +
      '</div>' +
      /* AS ETAPAS LADO A LADO, e não num menu suspenso. Elas são
         seis: cabem numa linha, e escolher entre seis coisas
         visíveis é um clique, contra três num menu que esconde as
         opções até ser aberto. A contagem que antes só decorava
         virou o próprio botão. */
      '<div class="es-chips">' +
        '<button class="chip' + (!fEst.etapa ? ' sel' : '') + '" data-es-etapa="">Todas' +
          '<b>' + base.length + '</b></button>' +
        ORDEM_ETAPAS.map(function (e) {
          return '<button class="chip' + (fEst.etapa === e ? ' sel' : '') +
            '" data-es-etapa="' + e + '" title="' + ETAPAS_NOME[e] + '">' +
            ETAPAS_CURTO[e] + '<b' + (conta[e] && e !== 'faturado' ? ' class="erro"' : '') + '>' +
            conta[e] + '</b></button>';
        }).join('') +
        '<button class="chip' + (fEst.etapa === 'sem_faturamento' ? ' sel' : '') +
          '" data-es-etapa="sem_faturamento" title="' + ETAPAS_NOME.sem_faturamento + '">' +
          ETAPAS_CURTO.sem_faturamento + '<b>' + (conta.sem_faturamento || 0) + '</b></button>' +
        '<span class="es-sep"></span>' +
        /* AS DUAS PENDÊNCIAS QUE ELA PEDIU. Atravessam o filtro de
           competência de propósito: são justamente o que escapa de
           olhar um mês por vez. */
        '<button class="chip chip-falta' + (fEst.sem_doc ? ' sel' : '') + '" data-es-semdoc ' +
          'title="valor confirmado, nenhum documento anexado e ninguém marcou que este caso não tem">' +
          'Sem documento<b>' + semDoc + '</b></button>' +
        /* A ENVIAR fica ao lado de SEM DOCUMENTO: são as duas
           pendências que sobrevivem ao faturamento, e as duas se
           perdem de vista pelo mesmo motivo — o mês fechou e
           ninguém olha mais para ele. */
        '<button class="chip chip-falta' + (fEst.falta_enviar ? ' sel' : '') + '" data-es-enviar ' +
          'title="nota emitida e ainda não enviada ao cliente">' +
          'A enviar<b>' + aEnviar + '</b></button>' +
        '<button class="chip chip-atraso' + (fEst.anteriores ? ' sel' : '') + '" data-es-atraso ' +
          'title="não fechados de ' + U.fComp(limiteAtraso) + ' para trás">' +
          'Anteriores<b>' + atrasadas + '</b></button>' +
        /* O botão dos inativos só existe quando há inativo escondido:
           chip zerado numa barra de seis é ruído. */
        (ocultos.total
          ? '<button class="chip' + (fEst.inativos ? ' sel' : '') + '" data-es-inativos ' +
            'title="projetos ou clientes inativados — escondidos da esteira">' +
            'Inativos<b' + (ocultos.abertos ? ' class="erro"' : '') + '>' + ocultos.total + '</b></button>'
          : '') +
      '</div>' +
      /* ESCONDIDO NÃO É PERDIDO. Se um inativo ainda tem faturamento
         em aberto, a tela diz quais são — pelo nome — em vez de
         deixar a nota emitida desaparecer junto com o cadastro. */
      (ocultos.total && !fEst.inativos
        ? '<div class="ajuda' + (ocultos.abertos ? ' erro' : '') + '">' +
          'Escondi <b>' + ocultos.total + '</b> ' +
          (ocultos.total === 1 ? 'faturamento de projeto ou cliente inativo'
            : 'faturamentos de projetos ou clientes inativos') + '. ' +
          (ocultos.abertos
            ? '<b>' + ocultos.abertos + (ocultos.abertos === 1 ? ' ainda tem' : ' ainda têm') +
              ' coisa em aberto</b>: ' + U.esc(ocultos.nomes.slice(0, 6).join(', ')) +
              (ocultos.nomes.length > 6 ? ' e mais ' + (ocultos.nomes.length - 6) : '') + '. '
            : 'Nenhum deles tem pendência. ') +
          'O botão <b>Inativos</b> acima mostra todos.</div>'
        : '') +
      (fEst.busca.trim()
        ? '<div class="ajuda' + (base.length ? '' : ' erro') + '">' +
          (base.length
            ? 'Mostrando só o que casa com <b>' + U.esc(fEst.busca.trim()) + '</b>: ' + base.length +
              (base.length === 1 ? ' linha' : ' linhas') + '. '
            : 'Nada casa com <b>' + U.esc(fEst.busca.trim()) + '</b> ' +
              (fEst.anteriores || fEst.falta_enviar || fEst.sem_doc ? 'nesta visão' : 'em ' + U.fComp(fEst.competencia)) +
              '. Confira a competência, o submódulo ou os filtros acima. ') +
          '<button class="btn-ghost" data-es-limpa-busca>Limpar busca</button></div>'
        : '') +
      (fEst.inativos
        ? '<div class="ajuda">Mostrando também os <b>inativos</b>, marcados na lista. ' +
          'Clique em <b>Inativos</b> de novo para esconder.</div>'
        : '') +
      (fEst.anteriores
        ? '<div class="ajuda erro">Mostrando o que ficou para trás: faturamentos de <b>' +
          U.fComp(limiteAtraso) + ' para trás</b> que ainda não fecharam. A competência fica ' +
          'desligada enquanto esta visão está ativa.</div>'
        : '') +
      (fEst.sem_doc
        ? '<div class="ajuda">Mostrando só os que estão <b>sem documento</b>. Anexe a AF ou a escala, ' +
          'ou marque que este faturamento não tem documento — aí ele sai desta conta.' +
          (podeLote && loteEsteira.semDoc.length ? barraLote('semdoc') : '') + '</div>'
        : '') +
      (fEst.falta_enviar
        ? '<div class="ajuda">Mostrando só as notas <b>emitidas e ainda não enviadas ao cliente</b>. ' +
          'O botão <b>Enviar</b> na linha mostra o que vai no pacote e registra o envio.' +
          (podeLote && loteEsteira.aEnviar.length ? barraLote('env') : '') + '</div>'
        : '') +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr>' +
        /* Cabeçalhos curtos e colunas de etapa estreitas: eram quatro
           títulos longos ("Autorizado pelo órgão", "Liberado p/
           faturar") empurrando a tabela para fora da tela, e cada um
           guarda só uma data ou um visto. O nome completo fica no
           `title`, para quem passar o mouse. */
        /* A PRODUTIVIDADE saiu desta aba. Ela tem estágio e valor
           próprios, que não são os do faturamento, e lado a lado as
           duas colunas de valor eram lidas como se fossem a mesma
           coisa. O acompanhamento da produtividade está na aba
           Previsões e no módulo de Produtividade. */
        '<th class="col-proj">Projeto</th><th class="col-cliente">Cliente</th><th class="col-cnpj">CNPJ do cliente</th>' +
        '<th class="col-comp">Comp.</th>' +
        '<th class="num col-val">Valor</th>' +
        ORDEM_ETAPAS.slice(1).map(function (e) {
          return '<th class="num col-etapa" title="' + ETAPAS_NOME[e] + '">' +
            ETAPAS_CURTO[e] + '</th>';
        }).join('') +
        '<th class="num col-parado">Parado</th><th class="col-acoes"></th></tr></thead><tbody>' +
        (lista.length ? lista.map(function (l) {
          const atrasado = l.etapa !== 'faturado' && l.dias > 15;
          return '<tr data-es-ref="' + U.esc(l.eh_grupo ? 'g:' + l.grupo + '|' + l.competencia : l.centro + '|' + l.competencia) + '"' +
            (l.inativo ? ' class="cancelada"' : atrasado ? ' class="atrasada"' : '') +
            (l.eh_grupo ? ' data-abre-linha="' + U.esc(l.grupo + '|' + l.competencia) + '"' : '') + '>' +
            /* UMA LINHA DE APOIO, não duas. O emitente nasceu na v141
               numa linha própria embaixo do nome, e com isso TODA
               linha da esteira passou a ocupar três alturas de
               texto: a tabela inteira cresceu um terço para dizer,
               em quase todas as linhas, a mesma coisa ("HJM
               Matriz"). Unidade e emitente cabem na mesma linha. */
            '<td class="desc col-proj">' + caixaLote(l) +
              (l.eh_grupo
                ? '<button class="btn-ghost" data-est-exp="' + U.esc(l.grupo + '|' + l.competencia) + '" ' +
                    'title="ver especialidades">' + (expandidos[l.grupo + '|' + l.competencia] ? '▾' : '▸') + '</button> ' +
                  U.esc(l.projeto.curto)
                : U.esc(l.projeto.curto || l.projeto.nome)) + marcaSemClass(l) +
              (l.inativo ? ' <span class="badge b-pendente">inativo</span>' : '') +
              /* POR QUAL CNPJ ESTA NOTA SAI.

                 Antes o CNPJ emitente não estava escrito em lugar
                 nenhum da tela e a nota saía pela matriz sem
                 ninguém ter decidido isso. */
              '<div class="sub">' + [
                /* Texto curto de propósito: a linha de apoio divide
                   o espaço com o emitente, e passando de uma linha
                   a esteira inteira volta a crescer. O detalhe
                   completo fica no `title`. */
                /* "global" saiu daqui também: o que é único no grupo
                   é a NOTA, não o valor. Dizer "global" ao lado de um
                   total que é soma de setores é a confusão que fez
                   alguém digitar o valor negociado inteiro numa
                   especialidade só. */
                /* O RÓTULO DO GRUPO vive aqui agora. O nome da
                   linha passou a ser o do cliente, e dois grupos do
                   mesmo cliente ficariam indistinguíveis sem ele. */
                l.eh_grupo
                  ? '<span title="nota única do grupo — ' + (l.valor_global ? 'um valor global para o grupo todo'
                      : 'o valor é a soma dos setores') +
                    (l.especialidades.length < (l.total_especialidades || 0)
                      ? ' · ' + l.especialidades.length + ' com lançamento no mês' : '') + '">' +
                    U.esc(l.projeto.rotulo_grupo || '') + ' · nota única · ' +
                    (l.total_especialidades || l.especialidades.length) + ' setores</span>'
                  : '',
                linhaEmitente(l)
              ].filter(Boolean).join(' · ') + '</div></td>' +
            /* DE QUEM É. Era a informação que faltava na tela: o
               projeto aparecia com a `unidade` do cadastro embaixo
               do nome, que não é o cliente e frequentemente não é
               nada ("Fortaleza" embaixo do PRISIONAL, que é da
               Polícia Militar do Ceará). O nome inteiro fica no
               `title`, porque razão social de cliente passa de
               sessenta caracteres e a esteira não rola de lado. */
            '<td class="col-cliente"' +
              (l.cliente_nome ? ' title="' + U.esc(l.cliente_nome) + '"' : '') + '>' +
              /* NA LINHA DE GRUPO A CÉLULA FICA VAZIA: o nome da
                 linha JÁ É o do cliente, e repeti-lo ao lado lê como
                 defeito. O que distingue dois grupos do mesmo
                 cliente é o rótulo, que está na linha de apoio. */
              (l.eh_grupo ? ''
                : l.cliente_curto ? U.esc(l.cliente_curto)
                : '<span class="sub">sem cliente</span>') + '</td>' +
            /* CNPJ DO CLIENTE (v203) — também na linha de grupo: a nota
               única sai para um CNPJ só, e é ele que precisa ser
               conferido antes de faturar. */
            celulaCnpj(l) +
            '<td class="mono">' + U.fComp(l.competencia) + '</td>' +
            /* Em que pé está a produtividade, e o valor que corresponde
               a esse estágio — sem misturar estimativa com o que já é
               firme. */

            /* Estimativa editável na própria esteira: quem opera o
               faturamento corrige o número sem sair da tela. Depois de
               confirmado, o valor deixa de ser estimativa e só muda
               pelo caminho da confirmação. */
            '<td class="num">' +
              /* NO GRUPO NÃO SE DIGITA O TOTAL.

                 Esta célula era um campo também na linha do grupo —
                 e o campo gravava em `l.centro`, que é UMA
                 especialidade (a primeira com valor). Quem digitava
                 o valor negociado do GHC inteiro jogava os dois
                 milhões na cardiologia e lia embaixo, em letra
                 miúda, "global do grupo". O valor do grupo é a SOMA
                 dos setores: aqui ele só se lê, e cada setor se
                 digita na sua própria linha (botão ▸). */
              (l.eh_grupo && l.valor_global && podeEditarEstimativa() && !l.confirmado_em && l.etapa !== 'faturado'
                ? '<input class="num est-inline" data-est-glob="' + U.esc(l.grupo + '|' + l.competencia) +
                    '" inputmode="decimal" value="' + U.num(l.valor || 0) + '" title="valor global do grupo — Enter para salvar">'
                : l.eh_grupo
                ? '<b>' + U.brl(l.valor) + '</b>'
                : (podeEditarEstimativa() && !l.confirmado_em && l.etapa !== 'faturado'
                    ? '<input class="num est-inline" data-est-val="' + U.esc(l.centro + '|' + l.competencia) +
                        '" inputmode="decimal" value="' + U.num(l.valor || 0) + '" ' +
                        'title="estimativa — Enter para salvar">'
                    : U.brl(l.valor))) +
              (l.eh_grupo
                ? '<div class="sub">' + (l.valor_global ? 'valor global · ' : 'soma de ') +
                  (l.total_especialidades || l.especialidades.length) + ' setores</div>'
                : '') +
              (l.documentos.length ? '<div class="sub">' + U.esc(l.documentos.join(', ')) + '</div>' : '') +
              /* O MESMO NÚMERO DUAS VEZES é a mesma nota lançada em
                 dobro — e o valor da linha dobra junto. Dizer na linha
                 é o que leva alguém a cancelar a repetida. */
              (function () {
                const rep = l.documentos.filter(function (n, i) { return n && l.documentos.indexOf(n) !== i; });
                /* Botão, não só aviso: cancelar nota é de diretoria, e quem
                   lançou em dobro ficava sem como desfazer. */
                return rep.length
                  ? '<div><button class="btn-sm btn-nf-falta" data-est-dup="' + U.esc(l.centro + '|' + l.competencia) +
                    '" title="o valor desta linha está contando a nota duas vezes — clique para tirar o lançamento repetido">' +
                    'NF ' + U.esc(rep.join(', ')) + ' lançada em dobro</button></div>'
                  : '';
              })() + '</td>' +
            passo(l, 'confirmado') + passo(l, 'autorizado') + passo(l, 'liberado') + passo(l, 'faturado') +
            '<td class="num' + (atrasado ? ' erro' : ' sub') + '">' +
              (l.etapa === 'faturado' ? '—' : l.dias + ' dias') + '</td>' +
            /* A célula dos botões ancorada à direita, como no contas
               a pagar: `<td class="col-acoes"><div class="acoes">`.
               Era `<td class="acoes">`, e a classe num `td` aplica
               `display:flex` — a célula deixava de ser célula e
               aparecia deslocada da própria linha, como um retângulo
               branco solto. */
            '<td class="col-acoes"><div class="acoes">' + acoesEsteira(l) + '</div></td></tr>' +
            /* As especialidades do grupo aparecem como filhas: a
               produtividade de cada uma continua visível, mas nenhuma
               delas fatura sozinha. */
            (l.eh_grupo && expandidos[l.grupo + '|' + l.competencia]
              ? l.especialidades.map(function (e) {
                  /* O VALOR DO SETOR SE DIGITA AQUI. Era só leitura,
                     e a única caixa de digitar ficava na linha do
                     grupo — isto é, não havia caminho nenhum para
                     informar quanto foi negociado por setor sem
                     abrir o modal de confirmação. */
                  return '<tr class="sub-linha"><td class="desc" style="padding-left:28px">' +
                    '<span class="sub">' + U.esc(e.projeto.curto) + '</span></td>' +
                    /* Vazia de propósito: o cliente é o do grupo, na
                       linha de cima. Repetir em cada setor encheria
                       a coluna de seis vezes o mesmo nome. */
                    '<td class="col-cliente"></td><td class="col-cnpj"></td>' +
                    '<td class="mono sub">' + U.fComp(e.competencia) + '</td>' +
                    '<td class="num">' +
                      /* v211: no grupo de valor global o setor não tem
                         valor próprio — só a produtividade dele. */
                      (l.valor_global ? '<span class="sub">no valor global</span>'
                      : podeEditarEstimativa() && !e.confirmado_em && e.etapa !== 'faturado'
                        ? '<input class="num est-inline" data-est-val="' +
                            U.esc(e.centro + '|' + e.competencia) + '" inputmode="decimal" value="' +
                            U.num(e.valor || 0) + '" title="valor deste setor — Enter para salvar">'
                        : '<span class="sub">' + U.brl(e.valor) + '</span>') + '</td>' +
                    '<td colspan="4" class="sub">' + U.esc(ETAPAS_NOME[e.etapa] || e.etapa) + '</td>' +
                    '<td class="num sub">' + (e.etapa === 'faturado' ? '—' : e.dias + ' dias') + '</td>' +
                    '<td class="sub">' + (l.valor_global ? 'nota do grupo' : 'soma no grupo') + '</td></tr>';
                }).join('')
              : '');
        }).join('')
          : '<tr><td colspan="9" class="vazio"><strong>Nada na esteira nesta competência.</strong></td></tr>') +
      '</tbody></table></div>' +
      '<div class="ajuda">Linha em vermelho está parada há mais de 15 dias na mesma etapa. ' +
        'Quem confirma o fechamento registra a autorização do órgão; a liberação é de quem responde pelo ' +
        'faturamento — e só depois dela a NF ou a fatura pode sair.</div>';
    ligarEsteira();
    atualizarAlertaFat();   // mantém o contador da aba em dia
  }

  const expandidos = {};
  /* Precisa ser avaliado A CADA render: calculado uma vez só, o campo
     continuava editável depois de trocar para um perfil de consulta. */
  const podeEditarEstimativa = function () {
    return S.pode('autorizar_faturamento') || S.pode('admin') || S.pode('cancelar');
  };

  /* Digitar o valor confirmado e autorizar de uma vez. Sem produtividade
     lançada o sistema avisa e pede confirmação, mas deixa seguir: há
     contrato que fatura por disponibilidade. */
  /* QUEM VAI SER FATURADO (v203). Nome e CNPJ do tomador em destaque
     nas janelas que levam à nota, para não faturar o cliente errado. */
  function celulaCnpj(l) {
    if (!l.cliente) return '<td class="col-cnpj sub">—</td>';
    return '<td class="col-cnpj mono"' + (l.cliente_nome ? ' title="' + U.esc(l.cliente_nome) + '"' : '') + '>' +
      (l.cliente_documento ? U.esc(U.cnpj(l.cliente_documento)) : '<span class="erro">sem CNPJ</span>') + '</td>';
  }
  function blocoClienteFaturado(cli, competencia) {
    cli = cli || {};
    /* v343: o cliente que só aceita NF com a competência do mês da
       emissão aparece AQUI, em toda janela de faturamento. */
    const avisoComp = cli.nf_comp_emissao
      ? '<div class="aviso" style="margin:6px 0 0;padding:6px 8px">Este cliente <b>só aceita NF com a competência do mês da emissão</b>. ' +
          'Na emissão pelo Emissor Nacional a nota sai com a data do dia' +
          (competencia ? '; no ORB o faturamento continua em <b>' + U.fComp(competencia) + '</b>' : '') + '.</div>'
      : '';
    return '<div class="cliente-faturado' + (!cli.nome || !cli.documento ? ' erro' : '') + '">' + avisoComp +
      '<div class="sub">Cliente que vai ser faturado</div>' +
      (cli.nome
        ? '<div class="nome">' + U.esc(cli.nome) + '</div>' +
          '<div class="mono">' + (cli.documento ? 'CNPJ ' + U.esc(U.cnpj(cli.documento))
            : 'sem CNPJ no cadastro do cliente — complete em Cadastros › Clientes antes de faturar') + '</div>'
        : '<div class="nome">nenhum cliente amarrado a este projeto</div>' +
          '<div>Amarre o cliente no cadastro do projeto antes de faturar.</div>') +
      '</div>';
  }
  const clienteDaRef = (centro) => D.clienteDoCentro(centro) || null;

  function confirmarEAutorizar(ref) {
    const par = ref.split('|');
    const l = S.esteiraFaturamento({ centro: par[0], competencia: par[1], sem_agrupar: true })[0] || {};
    const linhaGrupo = S.esteiraFaturamento({ competencia: par[1] })
      .find(function (x) { return x.eh_grupo && x.especialidades.some(function (e) { return e.centro === par[0]; }); });
    /* A CHAVE do grupo é `grupo` (o rótulo gravado no projeto, ex.
       "GHC - HGB"); `projeto.curto` é o NOME DO CLIENTE, só para a
       tela. Usar o nome como chave fazia o sistema procurar projetos
       do grupo "Grupo Hospitalar Conceição", que não existe: a janela
       abria com R$ 0,00, sem os setores, e confirmar dava "Nenhum
       projeto no grupo de faturamento". */
    const grupo = linhaGrupo ? linhaGrupo.grupo : null;
    const nomeGrupo = linhaGrupo ? (linhaGrupo.projeto.curto || grupo) : null;
    /* No grupo, a produtividade é a de TODOS os setores — a nota é
       uma só. Lida só no setor da linha, a janela dizia "nenhuma"
       com a anestesia do mesmo grupo fechada. */
    const lotes = (grupo ? S.projetosDoGrupo(grupo) : [par[0]]).reduce(function (acc, id) {
      return acc.concat(S.fechamentosVivosDe(id, par[1])); }, []);
    const prod = lotes.reduce(function (t, x) { return t + (x.valor || 0); }, 0);
    /* v205: projeto marcado "não tem produtividade" não pede a
       confirmação de valor sem fechamento — é o normal dele. */
    const naoTemProd = (grupo ? S.projetosDoGrupo(grupo) : [par[0]])
      .every(function (id) { return !D.temRepasse(D.centro(id)); });
    /* TODAS as especialidades do grupo, não só as que lançaram
       produtividade no mês: a nota cobre o grupo inteiro, e uma
       especialidade fora da lista é uma que ninguém vai conseguir
       faturar. Para cada uma, o valor que já está previsto serve de
       ponto de partida. */
    const especialidadesDoGrupo = !grupo ? [] :
      S.projetosDoGrupo(grupo).map(function (id) {
        const pv = S.previsaoDe(id, par[1]);
        const st2 = S.statusProdutividade(id, par[1]);
        return { centro: id, projeto: D.centro(id) || { curto: id },
                 valor: pv ? pv.faturamento : 0, prodValor: st2 ? st2.valor : 0 };
      }).sort(function (a, b) {
        return String(a.projeto.curto || '').localeCompare(String(b.projeto.curto || ''), 'pt-BR');
      });
    const totalEspecialidades = especialidadesDoGrupo
      .reduce(function (t, e) { return Math.round((t + (e.valor || 0)) * 100) / 100; }, 0);
    const global = !!(grupo && S.grupoValorGlobal(grupo));
    /* O texto da nota COMO ESTÁ AGORA, e o que o sistema monta
       sozinho agora. Capturados na abertura de propósito: o padrão
       inclui o protocolo, e se a comparação fosse feita depois de
       gravar a autorização, o texto automático pareceria ter sido
       escrito à mão — e congelaria. */
    /* v280: perfil que lança sem liberar */
    const soLanca = S.pode('lancar_faturamento') && !S.pode('autorizar_faturamento');
    const discInicial = S.discriminacaoDaNota(par[0], par[1], grupo, '');
    const discPadrao = S.discriminacaoPadrao(par[0], par[1], grupo, '');
    const anxConf = listaAnexos('es-conf');
    /* v347: O PROTOCOLO JÁ GRAVADO VEM NO CAMPO. Ele era gravado (na
       revisão ou numa confirmação anterior) mas este campo abria
       sempre vazio — a diretoria redigitava o mesmo protocolo em
       todo lançamento, achando que tinha se perdido. */
    const dosProt = S.dossieFaturamento(par[0], par[1]) || {};
    const protAtual = dosProt.erro ? '' : (dosProt.protocolo || '');
    ERP.app.modal({
      titulo: (soLanca ? 'Lançar faturamento · ' : 'Confirmar valor e autorizar · ') + U.esc(nomeGrupo || (l.projeto || {}).curto || ''),
      fecharTxt: 'Cancelar',
      corpo:
        blocoClienteFaturado(clienteDaRef(par[0]), par[1]) +
        '<div class="resumo-linha"><span>Competência</span><span class="v">' + U.fComp(par[1]) + '</span></div>' +
        (grupo ? '<div class="resumo-linha"><span>Faturamento</span><span class="v">nota única · ' +
          U.esc(nomeGrupo) + (nomeGrupo !== grupo ? ' <span class="sub">(' + U.esc(grupo) + ')</span>' : '') +
          '</span></div>' : '') +
        '<div class="resumo-linha"><span>Produtividade lançada</span><span class="v' +
          (lotes.length || naoTemProd ? '' : ' erro') + '">' +
          (lotes.length ? U.brl(prod) + ' em ' + lotes.length + ' fechamento(s)'
            : naoTemProd ? 'não tem — projeto só fatura (cadastro)' : 'nenhuma') + '</span></div>' +
        (lotes.length || naoTemProd ? ''
          : '<div class="aviso-linha erro">Não há produtividade lançada para este projeto nesta ' +
            'competência. Se o valor vem de medição do órgão ou de contrato por disponibilidade, marque ' +
            'abaixo; se o fechamento ainda não foi lançado, lance antes.</div>' +
            '<label style="font-weight:400"><input type="checkbox" id="es-sem-prod" style="width:auto"> ' +
            'confirmo o valor sem produtividade lançada</label>') +
        /* GRUPO: UMA LINHA POR ESPECIALIDADE.

           O campo único pedia o total e o sistema repartia por peso
           adivinhado. Agora o número vem setor a setor, que é como
           ele é negociado — e o total é a soma, calculada na tela
           enquanto se digita. */
        (grupo && global
          ? '<div class="parcelas" style="margin-top:10px">' +
              '<div class="cab" style="grid-template-columns:1fr 150px">' +
                '<span>Projeto do grupo</span><span class="num">Produtividade</span></div>' +
              especialidadesDoGrupo.map(function (e) {
                return '<div class="lin" style="grid-template-columns:1fr 150px">' +
                  '<span>' + U.esc(e.projeto.curto || e.projeto.nome) + '</span>' +
                  '<span class="num">' + (e.prodValor ? U.brl(e.prodValor) : '—') + '</span></div>';
              }).join('') +
            '</div>' +
            '<div class="row2" style="margin-top:8px">' +
              '<div><label>Valor global do grupo (R$) *</label>' +
                '<input class="num" id="es-valor-global" inputmode="decimal" value="' + U.num(totalEspecialidades) + '"></div>' +
              '<div><label>Protocolo / referência do órgão</label>' +
                '<input id="es-conf-prot" value="' + U.esc(protAtual) + '" placeholder="ex.: Ofício 55/2026 — medição agosto"></div></div>' +
            '<div class="ajuda">Um valor só para o grupo. Na nota, ele se reparte entre os projetos na ' +
              'proporção da produtividade de cada um.</div>'
        : grupo
          ? '<div class="parcelas" style="margin-top:10px">' +
              '<div class="cab" style="grid-template-columns:1fr 150px">' +
                '<span>Especialidade</span><span class="num">Valor a faturar</span></div>' +
              especialidadesDoGrupo.map(function (e, ix) {
                return '<div class="lin" style="grid-template-columns:1fr 150px">' +
                  '<span>' + U.esc(e.projeto.curto || e.projeto.nome) +
                    (e.prodValor ? '<div class="sub">produtividade ' + U.brl(e.prodValor) + '</div>' : '') +
                  '</span>' +
                  '<input class="num" data-esp-val="' + ix + '" data-esp-centro="' + U.esc(e.centro) +
                    '" inputmode="decimal" value="' + U.num(e.valor || 0) + '">' +
                  '</div>';
              }).join('') +
              '<div class="rodape"><span class="sub">a nota é única — este é o total dela</span>' +
                '<span class="dif ok" id="es-esp-total">' + U.brl(totalEspecialidades) + '</span></div>' +
            '</div>' +
            '<div class="row2" style="margin-top:8px"><div></div>' +
              '<div><label>Protocolo / referência do órgão</label>' +
                '<input id="es-conf-prot" value="' + U.esc(protAtual) + '" placeholder="ex.: Ofício 55/2026 — medição agosto"></div></div>'
          : '<div class="row2">' +
              '<div><label>Valor confirmado a faturar (R$) *</label>' +
                '<input class="num" id="es-valor" inputmode="decimal" value="' +
                U.num(l.valor || (l.previsao || {}).faturamento || 0) + '"></div>' +
              '<div><label>Protocolo / referência do órgão</label>' +
                '<input id="es-conf-prot" value="' + U.esc(protAtual) + '" placeholder="ex.: Ofício 55/2026 — medição agosto"></div>' +
            '</div>') +
        /* A DISCRIMINAÇÃO JÁ VEM PREENCHIDA com o que vai sair se
           ninguém escrever nada. Em branco, a pessoa não tinha como
           saber que o sistema escreveria um texto por ela. */
        '<label>Discriminação — o texto que vai na NF</label>' +
        '<textarea id="es-conf-obs" rows="5" placeholder="competência, ofício, medição, plantões, ' +
          'o que o tomador exige ver na nota">' + U.esc(discInicial) + '</textarea>' +
        avisoTextoAnterior(par[0], par[1], grupo, discInicial) +
        /* OS DOCUMENTOS QUE VÃO JUNTO. A AF do órgão e o relatório
           de escala chegam agora, junto com o valor — e não no dia
           de montar o e-mail para o cliente.

           Só para quem MOVIMENTA faturamento, que é a mesma regra
           que o servidor aplica ao arquivo: um campo oferecido a
           quem o banco vai recusar é um campo que mente. */
        (S.podeMover('faturamento')
          ? '<div class="row2" style="margin-top:8px">' +
              '<div style="grid-column:1/-1"><label>Anexar documentos do faturamento</label>' +
                anxConf.html + '</div>' +
            '</div>'
          : '') +
        (soLanca
          ? '<div class="ajuda" id="es-conf-aviso">Você lança o valor, o texto da nota e os documentos. ' +
            '<b>A liberação para faturar é da diretoria de produtividade</b> — o faturamento fica como ' +
            '"aguarda liberação" até ela autorizar.</div>'
          : '<div class="ajuda" id="es-conf-aviso">A AF do órgão, o relatório de escala e a medição vão ' +
          'junto com a nota no envio ao cliente — guardados aqui, saem daqui. Dá para anexar mais ' +
          'depois, em <b>Ver / editar</b>. Ao autorizar, o faturamento já fica liberado para o RPS ' +
          'em lote — não precisa de uma segunda pessoa.</div>'),
      acoes: soLanca
        ? [{ txt: 'Lançar faturamento', cls: 'btn-aprovar', fn: function () { aplicar(false); } }]
        : [
        { txt: 'Só confirmar o valor', cls: 'btn-sm', fn: function () { aplicar(false); } },
        { txt: 'Confirmar e autorizar', cls: 'btn-aprovar', fn: function () { aplicar(true); } }
      ],
      aoAbrir: function () {
        anxConf.ligar();
        /* O total do grupo acompanha a digitação. Só no fim ele
           apareceria tarde: quem reparte um valor negociado precisa
           ver a soma fechar enquanto reparte. */
        const somar = function () {
          const t = Array.prototype.slice.call(document.querySelectorAll('[data-esp-val]'))
            .reduce(function (a, e) {
              return Math.round((a + U.parseValor(e.value)) * 100) / 100; }, 0);
          const el = U.el('es-esp-total');
          if (el) el.textContent = U.brl(t);
        };
        document.querySelectorAll('[data-esp-val]').forEach(function (e) {
          e.addEventListener('input', somar);
        });
      }
    });
    function lerEspecialidades() {
      return Array.prototype.slice.call(document.querySelectorAll('[data-esp-val]'))
        .map(function (e) {
          return { centro: e.dataset.espCentro, valor: U.parseValor(e.value) };
        });
    }

    /* O TEXTO DA NOTA E O ANEXO, depois que o valor passou. Nesta
       ordem de propósito: se o valor for recusado, não fica anexo
       órfão nem texto gravado para um faturamento que não existe.

       O texto só é gravado quando é DIFERENTE do que o sistema
       monta sozinho — assim a frase automática continua
       acompanhando o protocolo e a composição em vez de congelar. */
    async function gravarTextoEAnexo() {
      const escrito = U.val('es-conf-obs').trim();
      const intocado = escrito === String(discInicial).trim();
      const eraDoSistema = String(discInicial).trim() === String(discPadrao).trim();
      S.definirDiscriminacao(par[0], par[1], intocado && eraDoSistema ? '' : escrito);
      const lista = anxConf.itens();
      if (!lista.length) return { ok: true };
      const falhou = [];
      let n = 0;
      for (let i = 0; i < lista.length; i++) {
        const sub = await subirArquivo(lista[i].file, par[0] + '-' + par[1], 'es-conf-aviso');
        if (sub.erro) { falhou.push(lista[i].file.name); continue; }
        const r = S.anexarAoFaturamento(par[0], par[1], Object.assign({ tipo: lista[i].tipo || 'outro' }, sub.anexo));
        if (r.erro) { falhou.push(lista[i].file.name); continue; }
        n++;
      }
      return { ok: true, anexou: n ? n + ' documento(s)' : '',
        aviso: falhou.length ? 'Valor gravado, mas NÃO entraram: ' + falhou.join(', ') : '' };
    }

    let aplicando = false;
    async function aplicar(autorizar) {
      /* v216: um clique só — o segundo, enquanto o anexo sobe,
         anexava o mesmo arquivo de novo. */
      if (aplicando) return;
      aplicando = true;
      document.querySelectorAll('#modal-fundo button').forEach(function (b) { b.disabled = true; });
      try { return await aplicarAgora(autorizar); }
      finally {
        aplicando = false;
        document.querySelectorAll('#modal-fundo button').forEach(function (b) { b.disabled = false; });
      }
    }
    async function aplicarAgora(autorizar) {
      /* No grupo, a confirmação é das SETE de uma vez — e ou passam
         todas ou não passa nenhuma. Depois dela, a autorização
         continua sendo o caminho de sempre, por uma especialidade:
         a etapa é do conjunto. */
      if (grupo) {
        const r = global
          ? S.valorGlobalDoGrupo(grupo, par[1], U.parseValor(U.val('es-valor-global')), { confirmar: true })
          : S.confirmarFaturamentoEspecialidades(grupo, par[1], lerEspecialidades(), {});
        if (ERP.app.erroDoRetorno(r)) return;
        S.gravarProtocoloFaturamento(par[0], par[1], U.val('es-conf-prot'));   // v347: sempre na âncora do grupo
        if (autorizar) {
          /* Autoriza por uma especialidade COM VALOR: a etapa do
             grupo é a menor entre elas, e autorizar uma que ficou
             em zero não moveria o grupo. */
          const comValor = (r.partes || [])[0];
          const a = S.autorizarFaturamento((comValor || {}).centro || par[0], par[1],
            { protocolo: U.val('es-conf-prot'), sem_produtividade: true });
          if (a.erro) {
            ERP.app.aviso('Valores confirmados, mas a autorização não passou: ' + a.erro, 'erro');
            ERP.app.fecharModal(); renderEsteira(); return;
          }
        }
        const extra = await gravarTextoEAnexo();
        ERP.app.fecharModal();
        renderEsteira();
        ERP.receber.render();
        ERP.app.aviso((autorizar ? 'Autorizado. ' : '') + (global ? 'Valor global do grupo ' + U.brl(r.total) + '.'
          : 'Total do grupo ' + U.brl(r.total) + ' em ' + r.partes.length + ' especialidade(s).') +
          (extra.anexou ? ' ' + extra.anexou + ' anexado(s).' : '') +
          (extra.aviso ? ' ' + extra.aviso : ''), extra.aviso ? 'erro' : 'ok');
        return;
      }
      const r = S.confirmarEAutorizarFaturamento({
        centro: par[0], competencia: par[1],
        faturamento: U.parseValor(U.val('es-valor')),
        autorizar: autorizar,
        confirmar_sem_produtividade: U.el('es-sem-prod') ? U.el('es-sem-prod').checked : true,
        protocolo: U.val('es-conf-prot')
      });
      if (ERP.app.erroDoRetorno(r)) return;
      const extra = await gravarTextoEAnexo();
      ERP.app.fecharModal();
      renderEsteira();
      ERP.receber.render();
      ERP.app.aviso((autorizar
        ? 'Valor confirmado e faturamento autorizado — já liberado para o RPS em lote.'
        : 'Valor confirmado.') +
        (extra.anexou ? ' ' + extra.anexou + ' anexado(s).' : '') +
        (extra.aviso ? ' ' + extra.aviso : ''), extra.aviso ? 'erro' : 'ok');
    }
  }

  /* O emitente da linha, em uma linha de texto. Marcado quando é
     EXCEÇÃO da competência: regra e exceção lidas igual seriam o
     mesmo que não mostrar nada. */
  function linhaEmitente(l) {
    if (!l.centro) return '';
    const emp = S.empresaEmissora(l.centro, l.competencia);
    const origem = S.origemDaEmpresaEmissora(l.centro, l.competencia);
    const excecao = origem === 'escolhido nesta competência';
    const podeTrocar = l.etapa !== 'faturado' &&
      (S.pode('faturar') || S.pode('autorizar_faturamento') || S.pode('admin'));
    return '<span title="origem: ' + U.esc(origem) + '">emite: ' +
      '<b' + (excecao ? ' class="erro"' : '') + '>' + U.esc(S.apelidoEmpresa(emp)) + '</b>' +
      (excecao ? ' <span class="badge b-aguardando">exceção do mês</span>' : '') +
      (podeTrocar
        ? ' <button class="btn-ghost" data-est-emp="' + U.esc(l.centro + '|' + l.competencia) +
          '" title="trocar o CNPJ que emite esta nota">trocar</button>'
        : '') + '</span>';
  }

  /* Trocar o emitente de UMA competência. O cadastro do cliente
     continua como está — é exceção, não mudança de regra. */
  function trocarEmitente(ref) {
    const par = ref.split('|');
    const c = D.centro(par[0]) || {};
    const atual = S.empresaEmissora(par[0], par[1]);
    const origem = S.origemDaEmpresaEmissora(par[0], par[1]);
    const cli = D.clienteDoCentro(par[0]);
    ERP.app.modal({
      titulo: 'CNPJ que emite a nota · ' + U.esc(c.curto || c.nome || ''),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="resumo-linha"><span>Competência</span><span class="v">' + U.fComp(par[1]) + '</span></div>' +
        '<div class="resumo-linha"><span>Cliente</span><span class="v">' +
          U.esc(cli ? cli.nome : '— sem cliente amarrado —') + '</span></div>' +
        '<div class="resumo-linha"><span>Hoje emite</span><span class="v">' +
          U.esc(S.apelidoEmpresa(atual)) + ' <span class="sub">(' + U.esc(origem) + ')</span></span></div>' +
        (c.grupo_faturamento
          ? '<div class="ajuda">A nota do grupo <b>' + U.esc(c.grupo_faturamento) + '</b> é única: a ' +
            'escolha vale para todas as especialidades dele nesta competência.</div>'
          : '') +
        '<label style="margin-top:10px" for="emp-nova">Emitir esta competência por</label>' +
        '<select id="emp-nova">' +
          '<option value="">— seguir o cadastro (' + U.esc(S.apelidoEmpresa(
            cli && cli.empresa ? cli.empresa : S.empresaDoCentro(par[0]))) + ') —</option>' +
          D.empresas.filter(function (e) { return e.ativo !== false; }).map(function (e) {
            const pv = S.previsaoDe(par[0], par[1]);
            const marcado = pv && pv.empresa_emissora === e.id;
            return '<option value="' + e.id + '"' + (marcado ? ' selected' : '') + '>' +
              U.esc(e.apelido + ' · ' + e.cnpj) + '</option>';
          }).join('') + '</select>' +
        '<div class="ajuda">Para mudar de vez, troque no cadastro do cliente — ali vale para todo mês.</div>',
      acoes: [{ txt: 'Gravar', cls: 'btn-aprovar', fn: function () {
        const r = S.definirEmpresaEmissora(par[0], par[1], U.val('emp-nova') || null);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        renderEsteira();
        ERP.app.aviso(r.empresa
          ? 'Esta competência passa a emitir por ' + S.apelidoEmpresa(r.empresa) + '.'
          : 'Volta a seguir o cadastro.', 'ok');
      } }]
    });
  }

  /* ── SUBSTITUIR A NF ───────────────────────────────────
     O órgão pediu alteração: a nota emitida é cancelada e outra
     entra no lugar. A janela mostra qual nota sai, e pergunta de
     onde vem a que entra — do portal (já emitida fora) ou de um RPS
     novo gerado pelo sistema. */
  /* NF CANCELADA NA PREFEITURA (v206). Se o faturamento tem mais de
     uma nota, pergunta qual; depois é o mesmo cancelamento do contas
     a receber (motivo obrigatório, previsão volta a valer). */
  function nfCancelada(ref) {
    const par = String(ref).split('|');
    const d = S.dossieFaturamento(par[0], par[1]);
    if (ERP.app.erroDoRetorno(d)) return;
    const docs = d.documentos || [];
    if (!docs.length) return ERP.app.aviso('Não há nota lançada neste faturamento.', 'erro');
    const depois = function () { render(); };
    if (docs.length === 1) return ERP.receber.cancelarDocumento(docs[0].id, depois, 'NF cancelada na prefeitura');
    ERP.app.modal({
      titulo: 'Qual NF foi cancelada?',
      corpo: '<div class="ajuda">Este faturamento tem ' + docs.length + ' notas. Escolha a que foi cancelada.</div>' +
        docs.map(function (x) {
          return '<div class="resumo-linha"><span>NF ' + U.esc(x.numero || '—') + (x.serie ? '/' + U.esc(x.serie) : '') +
            ' · ' + U.fData(x.emissao) + ' · ' + U.brl(x.valor) + '</span><span class="v">' +
            '<button class="btn-sm btn-cancelar" data-nfc-doc="' + x.id + '">Esta</button></span></div>';
        }).join(''),
      aoAbrir: function () {
        document.querySelectorAll('[data-nfc-doc]').forEach(function (b) {
          b.addEventListener('click', function () {
            const id = this.dataset.nfcDoc; ERP.app.fecharModal();
            ERP.receber.cancelarDocumento(id, depois, 'NF cancelada na prefeitura');
          });
        });
      }
    });
  }

  function substituirNF(ref) {
    const par = String(ref).split('|');
    const d = S.dossieFaturamento(par[0], par[1]);
    if (ERP.app.erroDoRetorno(d)) return;
    const atuais = d.documentos || [];
    if (!atuais.length) return ERP.app.aviso('Não há nota emitida neste faturamento.', 'erro');
    const sai = atuais.map(function (x) {
      return 'NF ' + (x.numero || '—') + (x.serie ? '/' + x.serie : '') +
        ' · ' + U.fData(x.emissao) + ' · ' + U.brl(x.valor); }).join('<br>');
    const valorAtual = atuais.reduce(function (a, x) { return a + (x.valor || 0); }, 0);
    let arquivo = null;

    const corpoFora =
      '<div class="row3" style="margin-top:8px">' +
        '<div><label>Número da NF nova *</label><input id="sb-num"></div>' +
        '<div><label>Série</label><input id="sb-serie"></div>' +
        '<div><label>Emissão *</label><input type="date" id="sb-emissao" value="' + U.hoje() + '"></div>' +
      '</div>' +
      '<div class="row3">' +
        '<div><label>Valor (R$) *</label><input class="num" id="sb-valor" inputmode="decimal" value="' +
          U.num(valorAtual) + '"></div>' +
        '<div><label>Vencimento</label><input type="date" id="sb-venc"></div>' +
        '<div><label>Chave de acesso</label><input id="sb-chave" placeholder="se houver"></div>' +
      '</div>' +
      '<label style="margin-top:8px">Arquivo da nota nova (PDF ou XML) *</label>' +
      '<input type="file" id="sb-arq" accept=".pdf,.xml,.jpg,.jpeg,.png" style="border:none;padding:0">';

    ERP.app.modal({
      titulo: 'Substituir NF · ' +
        U.esc((D.centro(par[0]) || {}).curto || (D.centro(par[0]) || {}).nome || '') +
        ' · ' + U.fComp(par[1]),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="aviso">Sai do faturamento:<br><b>' + sai + '</b></div>' +
        '<div class="ajuda">A nota que sai é cancelada no contas a receber, com o motivo registrado, ' +
        'e as previsões que ela havia abatido voltam a valer. Nota que já teve recebimento não pode ' +
        'ser substituída: estorne antes.</div>' +
        '<label style="margin-top:10px">Motivo *</label>' +
        '<input id="sb-motivo" placeholder="ex.: órgão pediu alteração da discriminação">' +
        '<label style="margin-top:10px">A nota nova vem de onde?</label>' +
        '<select id="sb-modo">' +
          '<option value="fora">Já foi emitida fora — vou informar os dados</option>' +
          '<option value="rps">O sistema gera um RPS novo — volta para liberado</option>' +
        '</select>' +
        '<div id="sb-fora">' + corpoFora + '</div>' +
        '<div id="sb-rps" style="display:none" class="ajuda">O faturamento volta para <b>liberado</b> e ' +
          'entra de novo na geração de RPS em lote, como se fosse a primeira emissão.</div>' +
        '<div class="ajuda" id="sb-aviso"></div>',
      aoAbrir: function () {
        const modo = U.el('sb-modo');
        if (!modo) return;
        modo.addEventListener('change', function () {
          const fora = this.value === 'fora';
          U.el('sb-fora').style.display = fora ? '' : 'none';
          U.el('sb-rps').style.display = fora ? 'none' : '';
        });
      },
      acoes: [{ txt: 'Substituir', cls: 'btn-cancelar', fn: async function () {
        const modo = U.val('sb-modo');
        if (modo === 'fora') {
          const arq = U.el('sb-arq').files && U.el('sb-arq').files[0];
          if (arq) {
            const sub = await subirArquivo(arq, par[0] + '-' + par[1], 'sb-aviso');
            if (sub.erro) return ERP.app.aviso(sub.erro, 'erro');
            arquivo = sub.anexo;
          }
        }
        const r = S.substituirNotaFaturamento({
          centro: par[0], competencia: par[1], motivo: U.val('sb-motivo'), modo: modo,
          numero: U.val('sb-num'), serie: U.val('sb-serie'), emissao: U.val('sb-emissao'),
          vencimento: U.val('sb-venc'), valor: U.parseValor(U.val('sb-valor')),
          chave: U.val('sb-chave'), arquivo: arquivo
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        renderEsteira();
        atualizarAlertaFat();
        ERP.receber.render();
        ERP.app.aviso(r.modo === 'rps'
          ? 'NF ' + r.canceladas.join(', ') + ' cancelada. O faturamento voltou para liberado — ' +
            'gere o RPS novo na aba RPS em lote.'
          : 'NF ' + r.canceladas.join(', ') + ' substituída pela NF ' +
            ((r.receber || {}).numero || '') + '.', 'ok');
      } }]
    });
  }

  function depoisDeMexerNoReceber() {
    renderEsteira();
    atualizarAlertaFat();
    if (ERP.receber && ERP.receber.render) ERP.receber.render();
  }

  /* A MESMA NF LANÇADA DUAS VEZES: a lista dos lançamentos dela, para
     escolher qual sai. A nota continua viva no outro. */
  function notaEmDobro(ref) {
    const par = ref.split('|');
    const notas = S.notasDoFaturamento(par[0], par[1]).filter(function (n) { return n.em_dobro; });
    if (!notas.length) return ERP.app.aviso('Não há lançamento em dobro neste faturamento.', 'ok');
    /* Sugere tirar o MAIS NOVO que não recebeu: o primeiro lançamento
       é o que as conferências e o histórico já conhecem. */
    const quando = function (n) { const t = n.criado_em ? new Date(n.criado_em).getTime() : 0; return isFinite(t) ? t : 0; };
    const ordem = notas.slice().sort(function (a, b) { return quando(a) - quando(b); });
    const sugerido = ordem.filter(function (n) { return !n.recebido; }).slice(-1)[0];
    ERP.app.modal({
      titulo: 'NF lançada em dobro · ' + U.fComp(par[1]),
      fecharTxt: 'Voltar',
      corpo:
        '<div class="ajuda">A mesma nota entrou mais de uma vez no contas a receber, e o faturamento está ' +
        'somando todas. Escolha o lançamento que sai — a nota continua no outro, uma vez só. Isto não cancela ' +
        'a nota fiscal na prefeitura.</div>' +
        '<table style="margin-top:8px"><thead><tr><th>NF</th><th>Lançada em</th><th>Por</th>' +
        '<th class="num">Valor</th><th>Arquivo</th><th></th></tr></thead><tbody>' +
        ordem.map(function (n) {
          return '<tr><td>' + U.esc(n.numero) + (n.serie ? ' · ' + U.esc(n.serie) : '') +
            '<div class="sub">' + U.esc(n.grupo || n.projeto) + '</div></td>' +
            '<td>' + (n.criado_em ? U.fData(U.dataLocal(n.criado_em)) : '—') + '</td>' +
            '<td>' + U.esc(String(n.criado_por || '—').split(' ')[0]) + '</td>' +
            '<td class="num">' + U.brl(n.valor) + '</td>' +
            '<td>' + (n.tem_arquivo ? 'anexado' : '—') + '</td>' +
            '<td class="col-acoes"><div class="acoes">' + (n.recebido ? '<span class="sub">recebida</span>'
              : '<label style="display:inline-flex;gap:4px;align-items:center;margin:0"><input type="radio" name="dup-sai" value="' +
                n.id + '"' + (sugerido && sugerido.id === n.id ? ' checked' : '') + '> sai</label>') +
            '</div></td></tr>';
        }).join('') + '</tbody></table>',
      acoes: [{ txt: 'Tirar o lançamento marcado', cls: 'btn-cancelar', fn: function () {
        const marc = document.querySelector('input[name="dup-sai"]:checked');
        if (!marc) return ERP.app.aviso('Marque o lançamento que sai.', 'erro');
        const r = S.removerNotaRepetida(marc.value, 'retirado pela esteira do faturamento');
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        depoisDeMexerNoReceber();
        ERP.app.aviso('Lançamento repetido retirado. A NF continua lançada uma vez.', 'ok');
      } }]
    });
  }

  /* NOVA PREVISÃO DE RECEBIMENTO para as notas do faturamento — no
     grupo, a nota única; num projeto com complemento, cada uma. */
  function previsaoRecebimento(ref) {
    const par = ref.split('|');
    const notas = S.notasDoFaturamento(par[0], par[1]).filter(function (n) { return !n.recebido; });
    if (!notas.length) return ERP.app.aviso('Não há nota a receber neste faturamento.', 'ok');
    ERP.app.modal({
      titulo: 'Previsão de recebimento · ' + U.fComp(par[1]),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">A data em que o órgão deve pagar. É ela que o fluxo de caixa e o contas a ' +
        'receber usam; a troca fica no histórico da nota.</div>' +
        '<table style="margin-top:8px"><thead><tr><th>NF</th><th class="num">Valor</th>' +
        '<th>Previsão atual</th><th>Nova previsão</th></tr></thead><tbody>' +
        notas.map(function (n) {
          return '<tr><td>' + U.esc(n.numero) + '<div class="sub">' + U.esc(n.grupo || n.projeto) + '</div></td>' +
            '<td class="num">' + U.brl(n.valor) + '</td>' +
            '<td>' + (n.vencimento ? U.fData(n.vencimento) : '—') + '</td>' +
            '<td><input type="date" data-venc-nova="' + n.id + '" value="' + U.esc(n.vencimento) + '"></td></tr>';
        }).join('') + '</tbody></table>' +
        '<label style="margin-top:8px">Motivo / de onde veio a informação</label>' +
        '<input id="venc-motivo" placeholder="ex.: órgão informou pagamento em 15/12">',
      acoes: [{ txt: 'Salvar previsão', cls: 'btn-aprovar', fn: function () {
        let n = 0;
        const campos = Array.from(document.querySelectorAll('[data-venc-nova]'));
        for (let i = 0; i < campos.length; i++) {
          const atual = notas.find(function (x) { return x.id === campos[i].dataset.vencNova; }) || {};
          if (!campos[i].value || campos[i].value === atual.vencimento) continue;
          const r = S.alterarPrevisaoRecebimento(campos[i].dataset.vencNova, campos[i].value, U.val('venc-motivo'));
          if (ERP.app.erroDoRetorno(r)) return;
          n += r.n || 0;
        }
        ERP.app.fecharModal();
        depoisDeMexerNoReceber();
        ERP.app.aviso(n ? 'Previsão de recebimento alterada.' : 'Nada mudou.', 'ok');
      } }]
    });
  }

  /* A nota que já foi emitida em outro lugar entra aqui e fecha o
     faturamento. Os dados vêm do documento que a pessoa tem na
     mão; o sistema só confere o que pode conferir. */
  function anexarNFEmitida(ref) {
    const par = ref.split('|');
    const c = D.centro(par[0]) || {};
    const l = S.esteiraFaturamento({ centro: par[0], competencia: par[1], sem_agrupar: true })[0] || {};
    const grupo = c.grupo_faturamento || null;
    const linhaGrupo = grupo ? S.esteiraFaturamento({ competencia: par[1] })
      .find(function (x) { return x.eh_grupo && x.grupo === grupo; }) : null;
    const sugerido = grupo ? (linhaGrupo || {}).valor : (l.valor || (l.previsao || {}).faturamento || 0);
    const emp = D.empresaPor(S.empresaEmissora(par[0], par[1])) || {};
    /* CLIENTE QUE SÓ RECEBE FATURA: a janela é a mesma, o documento
       não. Chamar de "NF" o que ele vai anexar faz a pessoa
       procurar um número de nota que não existe. */
    const soFatura = S.clienteSoFatura(par[0]);
    const DOC = soFatura ? 'fatura' : 'NF';
    let arquivo = null;
    ERP.app.modal({
      titulo: 'Anexar ' + DOC + (soFatura ? '' : ' emitida') + ' · ' +
        U.esc(grupo || c.curto || c.nome || ''),
      fecharTxt: 'Cancelar',
      corpo:
        blocoClienteFaturado(clienteDaRef(par[0])) +
        (soFatura
          ? '<div class="ajuda">Este cliente <b>não recebe nota fiscal</b>: o que fecha o ' +
            'faturamento dele é a fatura. Informe os dados do documento e anexe o arquivo.</div>'
          : '<div class="ajuda">Para a nota que foi emitida <b>fora deste sistema</b> — pelo portal da ' +
            'prefeitura da filial, por exemplo. Informe os dados do documento e anexe o arquivo: ' +
            'é o que fecha este faturamento.</div>') +
        '<div class="resumo-linha"><span>Competência</span><span class="v">' + U.fComp(par[1]) + '</span></div>' +
        (grupo ? '<div class="resumo-linha"><span>Faturamento</span><span class="v">único do grupo ' +
          U.esc(grupo) + ' — a nota é rateada entre as especialidades</span></div>' : '') +
        '<div class="resumo-linha"><span>Emitida por</span><span class="v">' +
          U.esc(emp.apelido || '—') + ' <span class="sub">' + U.esc(emp.cnpj || '') + '</span></span></div>' +
        '<div class="row3" style="margin-top:8px">' +
          '<div><label>Número da ' + DOC + ' *</label><input id="nfe-num"></div>' +
          '<div><label>Série</label><input id="nfe-serie"></div>' +
          '<div><label>Emissão *</label><input type="date" id="nfe-emissao" value="' + U.hoje() + '"></div>' +
        '</div>' +
        '<div class="row3">' +
          '<div><label>Valor da ' + DOC + ' (R$) *</label><input class="num" id="nfe-valor" inputmode="decimal" value="' +
            U.num(sugerido || 0) + '"></div>' +
          '<div><label>Vencimento</label><input type="date" id="nfe-venc"></div>' +
          /* Chave de acesso é de NF-e: fatura não tem. O campo
             continua existindo escondido para o código que o lê. */
          (soFatura ? '<div></div><input type="hidden" id="nfe-chave" value="">'
            : '<div><label>Chave de acesso</label><input id="nfe-chave" placeholder="se houver"></div>') +
        '</div>' +
        '<label>Discriminação (como saiu na ' + DOC + ')</label>' +
        '<textarea id="nfe-disc" rows="3" placeholder="o texto que consta no documento">' +
          U.esc(S.discriminacaoDaNota(par[0], par[1], grupo, '')) + '</textarea>' +
        avisoTextoAnterior(par[0], par[1], grupo, S.discriminacaoDaNota(par[0], par[1], grupo, '')) +
        '<label style="margin-top:8px">Arquivo da ' + DOC + ' (PDF ou XML) *</label>' +
        '<input type="file" id="nfe-arq" accept=".pdf,.xml,.jpg,.jpeg,.png" style="border:none;padding:0">' +
        '<div class="ajuda" id="nfe-aviso">O valor sugerido é o que a esteira confirmou. Se a ' + DOC +
          ' saiu por outro valor, informe o do documento — é ele que vai para o contas a receber.</div>',
      acoes: [{ txt: 'Anexar e fechar o faturamento', cls: 'btn-aprovar', fn: async function () {
        const arq = U.el('nfe-arq').files && U.el('nfe-arq').files[0];
        if (arq) {
          /* O arquivo vai para o balde privado, como todo documento
             do sistema. Na v141 ele era gravado em base64 dentro do
             próprio título do a receber: funcionava, e carregava um
             PDF inteiro em toda abertura do contas a receber. */
          const sub = await subirArquivo(arq, par[0] + '-' + par[1], 'nfe-aviso');
          if (sub.erro) return ERP.app.aviso(sub.erro, 'erro');
          arquivo = sub.anexo;
        }
        const r = S.anexarNotaEmitida({
          centro: par[0], competencia: par[1],
          numero: U.val('nfe-num'), serie: U.val('nfe-serie'),
          emissao: U.val('nfe-emissao'), vencimento: U.val('nfe-venc'),
          valor: U.parseValor(U.val('nfe-valor')), chave: U.val('nfe-chave'),
          discriminacao: U.val('nfe-disc'), arquivo: arquivo
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        renderEsteira();
        atualizarAlertaFat();
        ERP.receber.render();
        ERP.app.aviso(DOC + ' ' + r.receber.numero + ' anexada — faturamento fechado (' +
          U.brl(r.receber.valor_bruto) + ').' + (r.aviso ? ' ' + r.aviso : ''), 'ok');
      } }]
    });
  }

  /* v261: aviso de que o texto veio da nota do mês anterior. Só
     aparece quando é ele que está no campo (ninguém escreveu nada
     para esta competência ainda). */
  function avisoTextoAnterior(centro, competencia, grupo, textoNoCampo) {
    const a = S.discriminacaoDoMesAnterior ? S.discriminacaoDoMesAnterior(centro, competencia, grupo) : null;
    if (!a || String(textoNoCampo || '').trim() !== String(a.texto).trim()) return '';
    const trocou = a.texto !== a.texto_original;
    return '<div class="aviso-linha" style="margin-top:6px">Texto copiado da ' +
      (a.fonte === 'nota' ? (a.numero ? 'NF ' + U.esc(a.numero) + ' ' : 'nota ') : 'descrição ') +
      'de ' + U.fComp(a.competencia) + ' deste projeto' +
      (trocou ? ', com as datas e os meses já passados para ' + U.fComp(competencia) : '') +
      '. Confira plantões, quantidades e o que mudou no mês antes de seguir.</div>';
  }

  /* ── o arquivo vai para o balde privado ──────────────────
     Mesma mecânica dos anexos de contrato e do cofre de
     habilitação: balde privado, link assinado de curta duração,
     nada público. O registro guarda o caminho, nunca o arquivo. */
  const BALDE_FAT = 'faturamento';
  const loteEsteira = { semDoc: [], aEnviar: [] };
  /* v265: a escolha é LINHA A LINHA. "Todas ou nada" não servia: das 68
     notas, 63 se marcam de uma vez e as outras 5 ainda vão receber
     documento. Caixa em cada linha, "marcar todas" / "desmarcar" para
     começar de um lado, e o botão age só nas marcadas. */
  const selEst = new Set();
  const refEst = l => l.centro + '|' + l.competencia;
  const elegivelLote = l => (fEst.sem_doc && l.sem_documento) || (fEst.falta_enviar && l.etapa === 'faturado' && !l.enviado_cliente_em);
  function caixaLote(l) {
    if (!(fEst.sem_doc || fEst.falta_enviar) || !S.podeMover('faturamento') || !elegivelLote(l)) return '';
    return '<input type="checkbox" style="width:auto;margin-right:6px" data-es-sel="' + U.esc(refEst(l)) + '"' +
      (selEst.has(refEst(l)) ? ' checked' : '') + ' title="incluir na marcação em lote">';
  }
  const marcadosDe = lista => lista.filter(function (l) { return selEst.has(refEst(l)); });
  function barraLote(tipo) {
    const lista = tipo === 'semdoc' ? loteEsteira.semDoc : loteEsteira.aEnviar;
    const n = marcadosDe(lista).length;
    return '<div class="ap-acoes" style="margin-top:6px">' +
      '<button class="btn-sm" data-es-lote-todas="' + tipo + '">Marcar todas (' + lista.length + ')</button>' +
      '<button class="btn-sm" data-es-lote-nenhuma="' + tipo + '">Desmarcar</button>' +
      '<button class="btn-sm btn-aprovar" data-es-lote-' + (tipo === 'semdoc' ? 'semdoc' : 'env') + (n ? '' : ' disabled') + '>' +
        (tipo === 'semdoc' ? 'Marcar as <b data-es-lote-n>' + n + '</b> selecionadas como "não tem documento"'
          : 'Marcar as <b data-es-lote-n>' + n + '</b> selecionadas como enviadas') + '</button></div>';
  }
  async function subirArquivo(file, pasta, idAviso) {
    const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
    if (!cli) {
      return { erro: 'Sem conexão com o banco — o arquivo precisa do servidor para ser guardado.' };
    }
    const aviso = idAviso ? U.el(idAviso) : null;
    if (aviso) aviso.textContent = 'enviando ' + file.name + '…';
    /* Nome limpo: acento, espaço e barra em nome de objeto no balde
       são fonte certa de arquivo que sobe e não abre. */
    const limpo = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
    const caminho = String(pasta).replace(/[^\w.\-]+/g, '_') + '/' +
      Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '-' + limpo;
    const sub = await cli.storage.from(BALDE_FAT)
      .upload(caminho, file, { contentType: file.type || 'application/octet-stream' });
    if (sub.error) {
      if (aviso) aviso.textContent = '';
      return { erro: 'Não enviou: ' + sub.error.message };
    }
    return { anexo: { nome: file.name, path: caminho, tamanho: file.size,
      tipo_arquivo: file.type || '' } };
  }

  /* ── ver e editar o faturamento antes de emitir ──────────
     A gestora, a diretoria e quem responde pela produtividade
     lançam o valor, escrevem o texto da nota e autorizam — tudo
     dentro de modais que fecham. Desta tela em diante, o que foi
     lançado se olha de novo, inteiro, e se corrige.

     O que ela mostra é exatamente o que vai sair: a discriminação
     daqui é a mesma que o gerador de RPS escreve no arquivo. */
  /* "Sem classificação" É A PRIMEIRA e é o padrão: classificar é
     útil para quem procura depois, e não pode ser condição para
     guardar o arquivo. */
  const TIPOS_ANEXO_FAT = [
    ['outro', 'Sem classificação'],
    ['af', 'Autorização de fornecimento (AF)'],
    ['escala', 'Relatório de escala'],
    ['medicao', 'Medição / relatório do órgão'],
    ['oficio', 'Ofício / e-mail de autorização'],
    /* v157: só alguns clientes exigem, mas quando exigem a nota não
       vale sem ele — por isso é tipo próprio e não "Sem
       classificação". */
    ['boleto', 'Boleto']
  ];

  /* v325: LISTA DE ANEXOS, UM DOCUMENTO POR VEZ.
     Era um <input multiple> só: escolher de novo SUBSTITUÍA o que já
     estava escolhido (o navegador faz assim), e a única forma de mandar
     dois era marcar os dois na mesma pasta — com uma classificação só
     para todos. Agora cada arquivo entra numa linha própria, com a sua
     classificação e um ✕ para tirar; o campo de escolher fica sempre
     embaixo, vazio, pronto para o próximo — de qualquer pasta. */
  /* Sugestão de classificação pelo nome do arquivo — só sugere; a
     pessoa troca na linha se não for. Sem pista, fica "Sem classificação". */
  function tipoPeloNome(nome) {
    const n = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/boleto/.test(n)) return 'boleto';
    if (/escala/.test(n)) return 'escala';
    if (/medic|relatorio/.test(n)) return 'medicao';
    if (/oficio|e-?mail|autoriza/.test(n)) return 'oficio';
    if (/(^|[^a-z])af([^a-z]|$)|fornecimento/.test(n)) return 'af';
    return 'outro';
  }

  function listaAnexos(pref) {
    const itens = [];
    const opcoes = function (sel) {
      return TIPOS_ANEXO_FAT.map(function (x) {
        return '<option value="' + x[0] + '"' + (x[0] === sel ? ' selected' : '') + '>' + U.esc(x[1]) + '</option>';
      }).join('');
    };
    function desenhar() {
      const el = U.el(pref + '-lista');
      if (!el) return;
      el.innerHTML = itens.length
        ? itens.map(function (it, i) {
            return '<div class="anx-linha">' +
              '<span class="corta anx-nome" title="' + U.esc(it.file.name) + '">' + U.esc(it.file.name) + '</span>' +
              '<select data-anx-tipo="' + i + '">' + opcoes(it.tipo) + '</select>' +
              '<button type="button" class="btn-sm btn-cancelar" data-anx-tirar="' + i + '" title="tirar este arquivo">✕</button>' +
            '</div>';
          }).join('')
        : '';
      el.querySelectorAll('[data-anx-tipo]').forEach(function (s2) {
        s2.addEventListener('change', function () { itens[+this.getAttribute('data-anx-tipo')].tipo = this.value; });
      });
      el.querySelectorAll('[data-anx-tirar]').forEach(function (b2) {
        b2.addEventListener('click', function () { itens.splice(+this.getAttribute('data-anx-tirar'), 1); desenhar(); });
      });
      const rot = U.el(pref + '-rot');
      if (rot) rot.textContent = itens.length ? '+ Anexar mais (' + itens.length + ' na lista)' : 'Escolher arquivos';
    }
    return {
      /* v346: VÁRIOS DE UMA VEZ E ARRASTANDO. O faturamento do HGB
         tem 16 arquivos; um por vez era burocracia. Agora: marcar
         vários na janela de escolher (Ctrl/Shift) OU arrastar da pasta
         para a área tracejada. Cada um continua numa linha própria,
         com a sua classificação — e escolher de novo SOMA à lista. */
      html: '<div id="' + pref + '-zona" class="anx-zona">' +
          '<div id="' + pref + '-lista" class="anx-lista"></div>' +
          '<label class="btn-sm anx-escolher" style="display:inline-block;cursor:pointer;margin-top:4px">' +
            '<span id="' + pref + '-rot">Escolher arquivos</span>' +
            '<input type="file" multiple id="' + pref + '-arq" style="display:none"></label>' +
          '<span class="ajuda" style="margin-left:8px">ou arraste os arquivos para cá (vários de uma vez)</span>' +
        '</div>',
      ligar: function () {
        const inp = U.el(pref + '-arq');
        if (!inp) return;
        const juntar = function (files) {
          const rep = [];
          Array.prototype.slice.call(files || []).forEach(function (f) {
            /* o mesmo arquivo duas vezes é engano, não intenção */
            if (itens.some(function (it) { return it.file.name === f.name && it.file.size === f.size; })) rep.push(f.name);
            else itens.push({ file: f, tipo: tipoPeloNome(f.name) });
          });
          if (rep.length) ERP.app.aviso(rep.join(', ') + ' já ' + (rep.length > 1 ? 'estavam' : 'estava') + ' na lista.', 'erro');
          desenhar();
        };
        inp.addEventListener('change', function () { juntar(this.files); this.value = ''; });
        const zona = U.el(pref + '-zona');
        if (zona) {
          ['dragenter', 'dragover'].forEach(function (ev) {
            zona.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); zona.classList.add('anx-sobre'); });
          });
          zona.addEventListener('dragleave', function (e) {
            if (!zona.contains(e.relatedTarget)) zona.classList.remove('anx-sobre');
          });
          zona.addEventListener('drop', function (e) {
            e.preventDefault(); e.stopPropagation();
            zona.classList.remove('anx-sobre');
            juntar(e.dataTransfer && e.dataTransfer.files);
          });
          zona.__juntar = juntar;
        }
        /* Soltou fora da área tracejada? O navegador abriria o PDF por
           cima do ORB e o que estava na tela se perdia. Com uma área de
           anexos aberta, o arquivo vai para ela; sem área, só não abre. */
        if (!window.__anxSoltarGlobal) {
          window.__anxSoltarGlobal = true;
          const temArquivo = function (e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') > -1; };
          window.addEventListener('dragover', function (e) { if (temArquivo(e)) e.preventDefault(); });
          window.addEventListener('drop', function (e) {
            if (!temArquivo(e)) return;
            e.preventDefault();
            const zonas = document.querySelectorAll('.anx-zona');
            const z = zonas[zonas.length - 1];
            if (z && z.__juntar) z.__juntar(e.dataTransfer.files);
          });
        }
      },
      itens: function () { return itens.slice(); }
    };
  }


  /* v216: O QUE FOI DIGITADO NÃO SE PERDE AO ANEXAR. Anexar (e
     remover) abre outra janela por cima, e a revisão era redesenhada
     do zero com os dados gravados — a descrição da NF voltava ao texto
     do sistema, o vencimento ao de antes. Antes de sair, guarda-se o
     rascunho; ao voltar, ele é posto de novo nos campos. */
  function rascunhoDaRevisao() {
    const r = {};
    ['rv-disc', 'rv-prot', 'rv-venc', 'rv-global'].forEach(function (id) { if (U.el(id)) r[id] = U.el(id).value; });
    r.setores = {};
    document.querySelectorAll('[data-rv-setor]').forEach(function (e) { r.setores[e.dataset.rvSetor] = e.value; });
    return r;
  }
  function aplicarRascunho(r) {
    if (!r) return;
    ['rv-disc', 'rv-prot', 'rv-venc', 'rv-global'].forEach(function (id) {
      if (U.el(id) && r[id] !== undefined && !U.el(id).readOnly) U.el(id).value = r[id];
    });
    document.querySelectorAll('[data-rv-setor]').forEach(function (e) {
      if (r.setores && r.setores[e.dataset.rvSetor] !== undefined) {
        e.value = r.setores[e.dataset.rvSetor];
        e.dispatchEvent(new Event('input'));
      }
    });
  }

  /* v343: leva o faturamento inteiro para outra competência. */
  function mudarCompetenciaFaturamento(centro, competencia, d) {
    const nome = (d && (d.grupo || (d.projeto || {}).curto)) || (D.centro(centro) || {}).curto || '';
    ERP.app.modal({
      titulo: 'Mudar a competência · ' + U.esc(nome),
      fecharTxt: 'Cancelar',
      corpo: '<div class="ajuda">Vai tudo junto para o mês escolhido, no mesmo projeto e cliente: valor, documentos, ' +
          'texto da nota, autorização e a nota/fatura já lançada no contas a receber' + (d && d.grupo ? ', de todos os setores do grupo' : '') + '. ' +
          'O fechamento da produtividade não vai junto — ele muda em Produtividade › Lançamentos › Editar.</div>' +
        '<div class="row2"><div><label>De</label><input value="' + U.fComp(competencia) + '" disabled></div>' +
        '<div><label for="mc-para">Para</label><input type="month" id="mc-para"></div></div>' +
        '<label for="mc-motivo">Motivo</label><input id="mc-motivo" placeholder="ex.: lançado no mês errado">',
      acoes: [{ txt: 'Mudar competência', cls: 'btn-aprovar', fn: function () {
        const para = U.val('mc-para');
        if (!para) return ERP.app.aviso('Escolha a competência de destino.', 'erro');
        const r = S.moverCompetenciaFaturamento({ centro: centro, de: competencia, para: para, motivo: U.val('mc-motivo') });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); ERP.app.fecharModal();
        ERP.app.aviso('Faturamento movido de ' + U.fComp(competencia) + ' para ' + U.fComp(para) + ' (' +
          r.previsoes + ' previsão(ões), ' + r.receber + ' título(s) do a receber).', 'ok');
        if (typeof renderEsteira === 'function') renderEsteira(); else ERP.app.redesenharModulo && ERP.app.redesenharModulo();
      } }]
    });
  }

  function revisarFaturamento(ref, rascunho) {
    const par = String(ref).split('|');
    const d = S.dossieFaturamento(par[0], par[1]);
    if (d.erro) return ERP.app.aviso(d.erro, 'erro');
    const edita = d.pode_editar;
    /* v356: a data prevista do recebimento segue editável com nota emitida. */
    const editaVenc = edita || d.pode_editar_vencimento;
    let gravado = false, sujo = !!rascunho, ultimo = null;
    /* Quem altera o VALOR tem guarda própria (é medição, não texto):
       a mesma do store, para a tela não oferecer o que ele recusa. */
    /* `pode('produtividade')` NÃO EXISTE COMO AÇÃO.
       `pode()` procura o nome na matriz e, não achando, na lista de
       ações do perfil — e 'produtividade' não está em nenhuma das
       duas listas oficiais: é MÓDULO, não ação. Funcionava por
       acidente, porque dois perfis de origem têm a palavra na lista
       de ações deles; para qualquer perfil criado na tela de
       Administração a resposta era `false`, sem jeito de conceder.
       Pergunta certa é pelo NÍVEL do módulo, que a matriz concede e
       revoga — e para quem já podia nada muda: todos os perfis que
       tinham a ação têm M em Produtividade. */
    const editaSetor = !!d.grupo && !d.travado_por_nota &&
      (S.pode('faturar') || S.pode('lancar') || S.podeMover('produtividade'));
    /* v242: GRUPO DE VALOR GLOBAL (o mutirão PATE). A grade por setor
       mostrava o valor inteiro num setor e zero nos outros — que é
       como o valor global fica guardado (no projeto principal) —, com
       o rodapé "soma dos setores". Parecia lançado num projeto só. No
       global, a tela mostra UM valor, e os setores só como a parte de
       cada um na nota (pela produtividade). */
    const global = !!d.grupo && S.grupoValorGlobal(d.grupo);
    const partesNota = global ? S.ratearNoGrupo(d.grupo, d.competencia, d.valor) : [];
    const naoEdita = !edita
      ? (d.travado_por_nota
          ? 'A nota já foi emitida: o que está escrito aqui é o que foi para o documento. ' +
            'Para mudar, cancele a nota.'
          : 'Seu perfil vê o faturamento, mas não altera o que vai na nota.')
      : '';

    const linha = (rotulo, valor) =>
      '<div class="resumo-linha"><span>' + rotulo + '</span><span class="v">' + valor + '</span></div>';
    const carimbo = (rotulo, em, por) =>
      '<div class="resumo-linha"><span>' + rotulo + '</span><span class="v">' +
        (em ? U.fData(em) + (por ? ' <span class="sub">por ' + U.esc(String(por).split(' ')[0]) +
          '</span>' : '') : '<span class="sub">—</span>') + '</span></div>';

    ERP.app.modal({
      titulo: 'Faturamento · ' + U.esc(d.grupo || d.projeto.curto || d.projeto.nome || '') +
        ' · ' + U.fComp(d.competencia),
      fecharTxt: 'Fechar',
      corpo:
        blocoClienteFaturado(d.cliente, d.competencia) +
        (naoEdita ? '<div class="ajuda">' + naoEdita + '</div>' : '') +
        linha('Emite esta nota', '<b>' + U.esc(d.empresa_apelido) + '</b> <span class="sub">(' +
          U.esc(d.empresa_origem) + ')</span>') +
        linha('Etapa', U.esc(ETAPAS_NOME[d.etapa] || d.etapa)) +
        /* v350: o VALOR A FATURAR se corrige aqui também (projeto fora
           de grupo; o grupo tem a grade por setor logo abaixo). */
        (edita && !d.grupo
          ? '<div class="resumo-linha"><span>Valor a faturar</span><span class="v">' +
              '<input class="num" id="rv-valor" inputmode="decimal" style="width:160px" value="' + U.num(d.valor || 0) + '"></span></div>'
          : linha('Valor a faturar', '<b>' + U.brl(d.valor) + '</b>')) +
        linha('Produtividade lançada', d.lotes
          ? U.brl(d.produtividade) + ' <span class="sub">em ' + d.lotes + ' fechamento(s)</span>'
          : '<span class="erro">nenhuma</span>') +

        /* A COMPOSIÇÃO. No grupo é o que mais se procura aqui: qual
           especialidade entrou com quanto nesta nota única. */
        /* O VALOR DE CADA SETOR, DIGITÁVEL AQUI.

           Esta grade era só leitura, e embaixo dela dizia "para
           corrigir, use Corrigir valor na esteira" — onde o único
           campo que existia era o do TOTAL do grupo. Quem abria para
           repartir os dois milhões do GHC por setor não tinha,
           em nenhuma das duas telas, onde digitar o valor de um
           setor. O total do grupo deixou de ser campo: é a soma
           que aparece no rodapé, acompanhando a digitação. */
        (global
          ? '<div class="parcelas" style="margin-top:10px">' +
              '<div class="lin" style="grid-template-columns:1fr 160px"><span><b>Valor global do grupo</b>' +
                '<div class="sub">um valor só para o conjunto — nenhum setor tem valor próprio</div></span>' +
                (editaSetor
                  ? '<span class="num"><input class="num" id="rv-global" inputmode="decimal" value="' + U.num(d.valor || 0) + '"></span>'
                  : '<span class="num"><b>' + U.brl(d.valor) + '</b></span>') + '</div>' +
              '<div class="cab" style="grid-template-columns:1fr 130px 130px;margin-top:6px">' +
                '<span>Setor</span><span class="num">Produtividade</span><span class="num">Parte na nota</span></div>' +
              d.partes.map(function (p) {
                const pn = partesNota.find(function (x) { return x.centro === p.centro; });
                return '<div class="lin" style="grid-template-columns:1fr 130px 130px">' +
                  '<span>' + U.esc(p.projeto.curto || p.projeto.nome || '') + '</span>' +
                  '<span class="num sub">' + (p.produtividade ? U.brl(p.produtividade) : '—') + '</span>' +
                  '<span class="num">' + (pn ? U.brl(pn.valor) : '—') + '</span></div>';
              }).join('') +
            '</div>' +
            '<div class="ajuda">A nota é única, pelo valor global. Na nota, ele é repartido entre os setores na ' +
              'proporção da produtividade de cada um' + (partesNota.length ? '' : ' — sem produtividade lançada ainda, ' +
              'fica inteiro no primeiro projeto do grupo') + '.</div>'
          : d.grupo
          ? '<div class="parcelas" style="margin-top:10px">' +
              '<div class="cab" style="grid-template-columns:1fr 130px 130px">' +
                '<span>Setor</span><span class="num">A faturar</span>' +
                '<span class="num">Produtividade</span></div>' +
              d.partes.map(function (p) {
                return '<div class="lin" style="grid-template-columns:1fr 130px 130px">' +
                  '<span>' + U.esc(p.projeto.curto || p.projeto.nome || '') + '</span>' +
                  (editaSetor
                    ? '<span class="num"><input class="num" data-rv-setor="' + U.esc(p.centro) +
                      '" inputmode="decimal" value="' + U.num(p.valor || 0) + '" ' +
                      'title="valor negociado deste setor"></span>'
                    : '<span class="num">' + U.brl(p.valor) + '</span>') +
                  '<span class="num sub">' + (p.produtividade ? U.brl(p.produtividade) : '—') + '</span>' +
                  '</div>';
              }).join('') +
              '<div class="rodape"><span class="sub">a nota é única — o total dela é a soma dos setores' +
                '</span><span class="dif ok" id="rv-setor-total">' + U.brl(d.valor) + '</span></div>' +
            '</div>' +
            '<div class="ajuda">' + (editaSetor
              ? 'O valor é negociado por setor: digite cada um e o total da nota se forma pela soma. ' +
                'Não existe campo para o valor global — ele seria repartido por palpite, e é esse ' +
                'número que vai para o resultado de cada projeto.'
              : (d.travado_por_nota
                  ? 'A nota já foi emitida: para mudar o valor de um setor, cancele a nota primeiro.'
                  : 'Seu perfil vê a composição, mas não altera o valor dos setores.')) + '</div>'
          : '') +

        /* O TEXTO QUE VAI NA NOTA. É a pergunta que ele fez: "o que
           foi escrito para descrição da NF?". */
        '<label style="margin-top:12px">Discriminação — o texto que vai na NF</label>' +
        '<textarea id="rv-disc" rows="5"' + (edita ? '' : ' readonly') + ' placeholder="' +
          'competência, ofício, medição, plantões — o que o tomador exige ver na nota">' +
          U.esc(d.discriminacao) + '</textarea>' +
        /* O TEXTO LANÇADO ANTES DA ATUALIZAÇÃO, quando existe. Era
           onde o sistema parecia ter comido o que a pessoa escreveu:
           o texto continuava no banco, no campo antigo, e a tela
           mostrava a frase automática por cima dele. */
        (d.discriminacao_candidata
          ? '<div class="aviso-linha" style="margin-top:6px">' +
              '<b>Há outro texto lançado neste faturamento</b>, no campo de observação, antes da ' +
              'atualização que separou os dois campos. Confira se é ele que deve ir na nota:' +
              '<div class="mono" style="white-space:normal;margin:6px 0;padding:6px;' +
                'background:#fff;border:1px solid var(--line);border-radius:3px;font-size:11px">' +
                U.esc(d.discriminacao_candidata) + '</div>' +
              (edita ? '<button class="btn-sm" id="rv-usar-antigo">Usar este texto na nota</button>' : '') +
            '</div>'
          : '') +
        /* A FOLHA DE EMISSÃO sai daqui também: esta é a tela onde a
           pessoa confere os dados, e emitir à mão é o que ela faz em
           seguida quando a nota não sai pelo sistema. */
        '<div class="ajuda" style="margin-top:6px">Vai emitir esta nota no portal da prefeitura, à ' +
          'mão? <button class="btn-sm" id="rv-pdf">Gerar folha de emissão (PDF)</button> ' +
          '<span class="sub">— cliente, CNPJ emissor, valor, retenções e a descrição, ' +
          'na ordem em que o portal pergunta.</span></div>' +
        '<div class="ajuda">' +
          (d.discriminacao_origem === 'escrita'
            ? 'Este texto foi <b>escrito à mão</b> e é o que sai no arquivo de RPS.'
            : d.discriminacao_origem === 'antiga'
              ? 'Este texto foi <b>lançado antes da atualização</b>, no campo da autorização — está ' +
                'sendo usado na nota. Grave aqui para fixá-lo no campo novo.'
            : d.discriminacao_origem === 'anterior'
              ? 'Este texto veio da <b>nota do mês anterior deste projeto</b>, com a competência já trocada. ' +
                'Ajuste o que mudou e grave para fixá-lo nesta competência.'
              : 'Ninguém escreveu nada ainda: este é o texto que o <b>sistema monta sozinho</b>. ' +
                'O que for digitado aqui passa a valer no lugar dele.') +
          (edita && d.discriminacao_origem !== 'sistema'
            ? ' <button class="btn-ghost" id="rv-padrao">voltar ao texto do sistema</button>' : '') +
        '</div>' +

        '<div class="row2" style="margin-top:8px">' +
          '<div><label>Protocolo / referência do órgão</label>' +
            '<input id="rv-prot"' + (edita ? '' : ' readonly') + ' value="' + U.esc(d.protocolo) +
            '" placeholder="ex.: Ofício 55/2026 — medição agosto"></div>' +
          '<div><label>Data prevista do recebimento <span class="sub">(opcional)</span></label>' +
            '<input type="date" id="rv-venc"' + (editaVenc ? '' : ' readonly') + ' value="' +
            U.esc(d.vencimento_informado ? d.vencimento : '') + '">' +
            '<div class="ajuda">' + (d.vencimento_informado ? 'Informada — vale mais que ' +
                (d.travado_por_nota ? 'o vencimento da nota (' + U.fData(d.vencimento_nota) + ')' : 'o prazo do cadastro (' + U.fData(d.vencimento_cadastro) + ')') +
                '. Apague para voltar ao automático.'
              : 'Em branco, segue ' + (d.travado_por_nota ? 'o vencimento da nota: ' + U.fData(d.vencimento_nota)
                : 'o prazo do cadastro do projeto/cliente: ' + U.fData(d.vencimento_cadastro)) + '.') + '</div></div>' +
        '</div>' +
        /* v355: mudou o vencimento e há repasse lançado → pergunta. */
        '<div id="rv-venc-prod"></div>' +

        (d.retencoes.length
          ? '<div class="ajuda">Retenções previstas: ' + d.retencoes.map(function (r) {
              return U.esc(r.tributo) + ' ' + U.num(r.aliquota) + '% (' + U.brl(r.valor) + ')';
            }).join(' · ') + '</div>'
          : '<div class="ajuda">Sem retenção cadastrada para este tomador.</div>') +

        /* OS DOCUMENTOS QUE VÃO JUNTO COM A NOTA. */
        '<div style="margin-top:12px;padding-top:8px;border-top:1px solid #e6e9ee">' +
          '<b>Documentos deste faturamento</b>' +
          (S.podeMover('faturamento')
            ? ' <button class="btn-sm" id="rv-anexar">+ anexar</button>' : '') +
          (d.anexos.length || d.documentos.length
            ? ' <button class="btn-sm" id="rv-baixar">Baixar tudo</button>' : '') +
          '<div class="ajuda">A nota não vai sozinha para o cliente: a AF do órgão, o relatório de ' +
            'escala e a medição vão junto. Guardados aqui, saem daqui — ninguém precisa procurar no ' +
            'e-mail de quem montou o envio.</div>' +
          (d.documentos.length
            ? '<ul class="historico">' + d.documentos.map(function (doc) {
                return '<li><span class="badge b-pago">NF ' + U.esc(doc.numero || '') + '</span> ' +
                  (doc.arquivo && doc.arquivo.path
                    ? '<span class="mono">' + U.esc(doc.arquivo.nome) + '</span> ' +
                      '<button class="btn-sm" data-rv-ver="' + U.esc(doc.arquivo.path) + '|' +
                      U.esc(doc.arquivo.nome) + '">Ver</button>'
                    : ((doc.xml && doc.xml.path) || doc.xml_texto
                      ? '<button class="btn-sm" data-rv-espelho="' + U.esc(doc.id) + '">Ver NF</button> <span class="sub">PDF gerado do XML</span>'
                      : '<button class="btn-sm" data-rv-espelho="' + U.esc(doc.id) + '" title="espelho montado com os dados da nota ' +
                      '(o PDF não veio na importação)">Ver NF</button> <span class="sub">espelho — sem arquivo anexado</span>')) +
                  /* v281: o XML da nota, para baixar quando quiser */
                  ((doc.xml && doc.xml.path) || doc.xml_texto
                    ? ' <button class="btn-sm" data-rv-xml="' + U.esc(doc.id) + '">Baixar XML</button>' : '') +
                  ' <span class="sub">· ' + U.brl(doc.valor) + '</span></li>';
              }).join('') + '</ul>'
            : '') +
          (d.anexos.length
            ? '<ul class="historico">' + d.anexos.map(function (an) {
                return '<li><span class="badge b-aguardando">' + U.esc(S.nomeTipoAnexoFat(an.tipo)) +
                  '</span> <span class="mono">' + U.esc(an.nome) + '</span>' +
                  (an.em ? ' <span class="sub">· ' + U.fData(String(an.em).slice(0, 10)) +
                    (an.por ? ' por ' + U.esc(String(an.por).split(' ')[0]) : '') + '</span>' : '') +
                  ' <button class="btn-sm" data-rv-ver="' + U.esc(an.path) + '|' + U.esc(an.nome) +
                  '">Ver</button>' +
                  (S.podeMover('faturamento') && !d.travado_por_nota
                    ? ' <button class="btn-sm btn-cancelar" data-rv-del="' + U.esc(an.id) +
                      '">Remover</button>' : '') + '</li>';
              }).join('') + '</ul>'
            : '<div class="sub">Nenhum documento anexado.</div>') +
        '</div>' +

        '<div style="margin-top:12px;padding-top:8px;border-top:1px solid #e6e9ee">' +
          '<b>Quem fez o quê</b>' +
          carimbo('Valor confirmado', d.confirmado_em, d.confirmado_por) +
          carimbo('Autorizado pelo órgão', d.autorizado_em, d.autorizado_por) +
          carimbo('Liberado para faturar', d.liberado_em, d.liberado_por) +
        '</div>' +
        (d.historico.length
          ? '<div style="margin-top:10px"><b>Histórico</b><ul class="historico">' +
              d.historico.slice(0, 12).map(function (e) {
                /* `e.em` é um Date, e `String(Date).slice(0,10)` dá
                   "Tue Nov 03" — data em inglês, no formato errado,
                   numa casa em que data é sempre dd/mm/aaaa.
                   `dataLocal` converte antes de formatar. */
                return '<li><span class="sub">' + U.fData(U.dataLocal(e.em)) + '</span> ' +
                  U.esc(e.acao) + ' <span class="sub">— ' + U.esc(e.usuario || '') +
                  (e.detalhe ? ' · ' + U.esc(String(e.detalhe).slice(0, 110)) : '') + '</span></li>';
              }).join('') + '</ul></div>'
          : ''),
      acoes: (S.podeMover('faturamento') || S.pode('autorizar_faturamento') ? [{ txt: 'Mudar competência', cls: 'btn-sm', fn: function () {
          mudarCompetenciaFaturamento(par[0], par[1], d);
        } }] : []).concat(editaVenc
        ? [{ txt: 'Gravar alterações', cls: 'btn-aprovar', fn: function () {
            if (gravar(lerRevisao(), false)) { gravado = true; ERP.app.fecharModal(); }
          } }]
        : []),
      /* v350: FECHAR NÃO PERDE O QUE FOI DIGITADO. A diretoria escrevia a
         descrição e o protocolo, fechava no X ou em "Fechar" (sem clicar
         em Gravar) e, ao abrir "Confirmar valor e autorizar", nada estava
         lá. Agora, fechar com alteração grava sozinho. */
      aoFechar: editaVenc ? function () {
        if (gravado || !sujo) return;
        gravado = true;
        if (gravar(ultimo, true)) ERP.app.aviso('Alterações do faturamento gravadas ao fechar.', 'ok');
      } : null,
      aoAbrir: function () {
        ligarRevisao(par, d); aplicarRascunho(rascunho);
        perguntaRepasse(par, d);
        ultimo = lerRevisao();
        const marcar = function () { sujo = true; ultimo = lerRevisao(); };
        document.querySelectorAll('#rv-disc, #rv-prot, #rv-venc, #rv-valor, #rv-global, [data-rv-setor]').forEach(function (e) {
          e.addEventListener('input', marcar); e.addEventListener('change', marcar);
        });
      }
    });

    function lerRevisao() {
      return {
        disc: U.el('rv-disc') ? U.val('rv-disc') : null,
        prot: U.el('rv-prot') ? U.val('rv-prot') : null,
        venc: U.el('rv-venc') ? U.val('rv-venc') : null,
        prodJunto: (function () { const x = document.querySelector('[name="rv-prod-junto"]:checked'); return x ? x.value === 'sim' : undefined; })(),
        valor: U.el('rv-valor') ? U.val('rv-valor') : null,
        global: U.el('rv-global') ? U.val('rv-global') : null,
        setores: Array.prototype.slice.call(document.querySelectorAll('[data-rv-setor]'))
          .map(function (e) { return { centro: e.dataset.rvSetor, valor: U.parseValor(e.value) }; })
      };
    }
    function gravar(v, silencioso) {
      /* v356: com nota emitida, só a data prevista do recebimento muda. */
      if (!edita) {
        const atual = d.vencimento_informado ? d.vencimento : '';
        if (v.venc === null || (v.venc || '') === atual) { if (!silencioso) ERP.app.aviso('Nada mudou.', 'ok'); return true; }
        const rn = S.definirPrevisaoRecebimento(par[0], par[1], v.venc || '', v.prodJunto);
        if (rn.erro) { ERP.app.aviso((silencioso ? 'Não gravou ao fechar: ' : '') + rn.erro, 'erro'); return false; }
        renderEsteira(); ERP.receber.render();
        if (!silencioso) ERP.app.aviso('Gravado: ' + rn.mudou.join(', ') + '.', 'ok');
        return true;
      }
      const erro = function (r) {
        if (!r || !r.erro) return false;
        ERP.app.aviso((silencioso ? 'Não gravou ao fechar: ' : '') + r.erro, 'erro');
        return true;
      };
      /* v350: valor a faturar do projeto (fora de grupo) */
      if (v.valor !== null && !d.grupo) {
        const nv = U.parseValor(v.valor);
        if (Math.abs(nv - (d.valor || 0)) > 0.004) {
          const rv = S.alterarValorFaturamento(par[0], par[1], nv);
          if (erro(rv)) return false;
          v.valorMudou = true;
        }
      }
            /* O VALOR POR SETOR PRIMEIRO, e tudo-ou-nada: se ele for
               recusado (nota emitida, setor fora do grupo), nada mais
               é gravado — senão o texto da nota ficaria descrevendo
               uma composição que não passou. */
            if (editaSetor && global) {
              const vg = U.parseValor(v.global);
              if (v.global !== null && Math.abs(vg - (d.valor || 0)) > 0.004) {
                const rg = S.valorGlobalDoGrupo(d.grupo, par[1], vg);
                if (erro(rg)) return false;
              }
            } else if (editaSetor) {
              const setores = v.setores;
              const mudou = setores.some(function (x) {
                const p = (d.partes || []).find(function (y) { return y.centro === x.centro; });
                return !p || Math.abs(x.valor - (p.valor || 0)) > 0.004;
              });
              if (mudou) {
                const rs = S.valoresPorSetor(d.grupo, par[1], setores, {});
                if (erro(rs)) return false;
              }
            }
            const r = S.editarFaturamento({
              centro: par[0], competencia: par[1],
              /* Texto igual ao que o sistema monta sozinho não vira
                 texto escrito: senão, a frase do sistema congelaria
                 na previsão e pararia de acompanhar o protocolo e a
                 composição quando eles mudassem. */
              discriminacao: v.disc === null ? undefined
                : (String(v.disc).trim() === String(d.discriminacao_padrao).trim() ? '' : String(v.disc).trim()),
              protocolo: v.prot === null ? undefined : v.prot,
              vencimento: v.venc === null ? undefined : v.venc,
              produtividade_junto: v.prodJunto
            });
            if (erro(r)) return false;
            renderEsteira();
            ERP.receber.render();
            if (!silencioso) {
              const dpois = S.dossieFaturamento(par[0], par[1]);
              const itens = (v.valorMudou ? ['valor a faturar'] : []).concat(r.mudou || []);
              ERP.app.aviso((itens.length ? 'Gravado: ' + itens.join(', ') + '.' : 'Nada mudou.') +
                (d.grupo && !dpois.erro ? ' Total do ' + d.grupo + ': ' + U.brl(dpois.valor) + '.' : ''), 'ok');
            }
            return true;
    }
  }

  /* v355: DATA DO RECEBIMENTO x REPASSE. Mudou o vencimento previsto e
     a produtividade da competência já foi lançada: a pergunta aparece
     logo abaixo do campo — "o repasse vai junto?". Fica na própria
     janela (e não num aviso por cima) para valer também quando a
     janela grava sozinha ao fechar. */
  function perguntaRepasse(par, d) {
    const campo = U.el('rv-venc'), box = U.el('rv-venc-prod');
    if (!campo || !box || campo.readOnly) return;
    const sit = S.situacaoDatasFaturamento(par[0], par[1]);
    const desenhar = function () {
      const nova = campo.value;
      const efetiva = nova || (d.travado_por_nota ? d.vencimento_nota : d.vencimento_cadastro);
      if (!sit.produtividade_aberta || efetiva === sit.recebimento) { box.innerHTML = ''; box.dataset.para = ''; return; }
      if (box.dataset.para === efetiva) return;
      box.dataset.para = efetiva;
      const atual = sit.data_produtividade;
      box.innerHTML = '<fieldset style="border:1px solid var(--line2);padding:8px 10px;margin:8px 0 0">' +
        '<legend style="font-size:11.5px;padding:0 4px">Pagamento da produtividade</legend>' +
        '<div class="ajuda" style="margin-top:0">A produtividade desta competência já foi lançada (' + sit.produtividade_aberta +
          ' título(s) em aberto' + (atual ? ', previstos para ' + U.fData(atual) : '') + '). Alterar também a previsão do pagamento?</div>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:4px 0 2px"><input type="radio" name="rv-prod-junto" value="sim" checked style="width:auto"> ' +
          'Sim, pagar os médicos em ' + U.fData(efetiva) + (nova ? '' : ' (prazo automático)') + '</label>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin:2px 0"><input type="radio" name="rv-prod-junto" value="nao" style="width:auto"> ' +
          'Não, manter' + (atual ? ' em ' + U.fData(atual) : ' a data atual') + '</label>' +
        '<div class="ajuda">Títulos já pagos ou em pagamento não mudam.</div></fieldset>';
    };
    campo.addEventListener('change', desenhar);
    campo.addEventListener('input', desenhar);
    desenhar();
  }

  function ligarRevisao(par, d) {
    /* A SOMA ACOMPANHA A DIGITAÇÃO. Quem reparte um valor negociado
       precisa ver o total fechar enquanto reparte — no fim ele
       apareceria tarde, depois de gravar. */
    const somarSetores = function () {
      const t = Array.prototype.slice.call(document.querySelectorAll('[data-rv-setor]'))
        .reduce(function (a, e) { return Math.round((a + U.parseValor(e.value)) * 100) / 100; }, 0);
      const el = U.el('rv-setor-total');
      if (el) el.textContent = U.brl(t);
    };
    document.querySelectorAll('[data-rv-setor]').forEach(function (e) {
      e.addEventListener('input', somarSetores);
    });
    const padrao = U.el('rv-padrao');
    if (padrao) {
      padrao.addEventListener('click', function () {
        const t = U.el('rv-disc');
        if (t) { t.value = d.discriminacao_padrao; t.focus(); }
      });
    }
    document.querySelectorAll('[data-rv-espelho]').forEach(function (b) {
      b.addEventListener('click', function () { ERP.espelhoNfse.abrir(this.dataset.rvEspelho); });
    });
    document.querySelectorAll('[data-rv-xml]').forEach(function (b) {
      b.addEventListener('click', function () { ERP.espelhoNfse.baixarXml(this.dataset.rvXml); });
    });
    document.querySelectorAll('[data-rv-ver]').forEach(function (b) {
      b.addEventListener('click', function () {
        const p = this.dataset.rvVer.split('|');
        ERP.app.verDocumento({ bucket: BALDE_FAT, path: p[0], nome: p[1],
          titulo: 'Faturamento · ' + U.fComp(par[1]) });
      });
    });
    document.querySelectorAll('[data-rv-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.rvDel;
        const an = (d.anexos || []).find(function (x) { return x.id === id; });
        const rasc = rascunhoDaRevisao();
        ERP.app.modal({
          titulo: 'Remover documento',
          fecharTxt: 'Voltar',
          corpo: '<p>Remover <b>' + U.esc((an || {}).nome || '') + '</b> deste faturamento?</p>' +
            '<div class="ajuda">O arquivo sai do faturamento e do servidor. Se ele for a única cópia ' +
            'da AF, não há como recuperá-la depois.</div>',
          acoes: [{ txt: 'Remover', cls: 'btn-cancelar', fn: async function () {
            const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
            if (cli && an && an.path) await cli.storage.from(BALDE_FAT).remove([an.path]);
            const r = S.removerAnexoDoFaturamento(par[0], par[1], id);
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal();
            revisarFaturamento(par.join('|'), rasc);
            /* Removeu o último documento: o alerta tem de ACENDER
               de novo, pela mesma razão que apaga ao anexar. */
            renderEsteira();
            atualizarAlertaFat();
            ERP.app.aviso('Documento removido.', 'ok');
          } }]
        });
      });
    });
    const anexar = U.el('rv-anexar');
    if (anexar) {
      anexar.addEventListener('click', function () { anexarAoFaturamento(par, rascunhoDaRevisao()); });
    }
    const baixar = U.el('rv-baixar');
    if (baixar) {
      baixar.addEventListener('click', function () { baixarPacote(par); });
    }
    const folha = U.el('rv-pdf');
    if (folha) {
      folha.addEventListener('click', function () { pdfEmissaoManual(par.join('|')); });
    }
    const antigo = U.el('rv-usar-antigo');
    if (antigo) {
      antigo.addEventListener('click', function () {
        const t = U.el('rv-disc');
        if (t) { t.value = d.discriminacao_candidata; t.focus(); }
        ERP.app.aviso('Texto copiado para o campo. Confira e grave para que ele vá na nota.', 'ok');
      });
    }
  }

  /* VÁRIOS ARQUIVOS DE UMA VEZ, e sem obrigar a classificar. Quem
     monta o envio ao cliente tem a AF, a escala e a medição na
     mesma pasta: escolher um, classificar, gravar, abrir de novo —
     três vezes — é trabalho que o sistema estava criando. A
     classificação continua existindo para quem quiser usá-la, como
     escolha, não como pedágio. */
  function anexarAoFaturamento(par, rascunho) {
    /* v216: UM ENVIO POR VEZ. O botão seguia ativo enquanto o arquivo
       subia; um segundo clique (ou o Enter) mandava o mesmo arquivo de
       novo, e ele entrava duas vezes. */
    let enviando = false;
    const anx = listaAnexos('ax');
    ERP.app.modal({
      titulo: 'Anexar ao faturamento · ' + U.fComp(par[1]),
      fecharTxt: 'Cancelar',
      corpo:
        '<label>Documentos *</label>' + anx.html +
        '<div class="ajuda">Escolha <b>vários de uma vez</b> (Ctrl ou Shift na janela de arquivos) ou ' +
          '<b>arraste</b> da pasta. Cada um ganha uma linha com a sua classificação; dá para somar arquivos ' +
          'de outras pastas escolhendo de novo.</div>' +
        /* v157: o cliente que exige boleto é lembrado AQUI, que é
           onde a nota está sendo anexada — e não depois, quando o
           financeiro liga perguntando por ele. */
        (S.faltaBoleto(par[0], par[1])
          ? '<div class="aviso" style="margin-top:8px"><b>Este cliente exige boleto</b> junto com a ' +
            'nota, e ainda não há boleto neste faturamento. Anexe-o agora, classificando como ' +
            '<b>Boleto</b>.</div>'
          : '') +
        '<div class="ajuda" id="ax-aviso">Os arquivos ficam em pasta privada no servidor: abrem por ' +
          'link temporário, para quem tem o módulo de Faturamento. São eles que vão junto com a nota ' +
          'no envio ao cliente.</div>',
      aoAbrir: function () { anx.ligar(); },
      acoes: [{ txt: 'Anexar', cls: 'btn-aprovar', fn: async function () {
        if (enviando) return;
        const lista = anx.itens();
        const arquivos = lista.map(function (x) { return x.file; });
        if (!arquivos.length) return ERP.app.aviso('Escolha ao menos um arquivo.', 'erro');
        enviando = true;
        document.querySelectorAll('#modal-fundo button').forEach(function (b) { b.disabled = true; });
        const falhou = [];
        let n = 0;
        /* UM DE CADA VEZ, e o que falhar é nomeado. Subir tudo em
           paralelo e dizer "deu erro" deixaria a pessoa sem saber
           quais entraram — e ela reenviaria os que já estavam lá. */
        for (let i = 0; i < arquivos.length; i++) {
          const f = arquivos[i];
          const aviso = U.el('ax-aviso');
          if (aviso) aviso.textContent = 'enviando ' + (i + 1) + ' de ' + arquivos.length + '…';
          const sub = await subirArquivo(f, par[0] + '-' + par[1], null);
          if (sub.erro) { falhou.push(f.name + ' (' + sub.erro + ')'); continue; }
          const r = S.anexarAoFaturamento(par[0], par[1], Object.assign({ tipo: lista[i].tipo || 'outro' }, sub.anexo));
          if (r.erro) { falhou.push(f.name + ' (' + r.erro + ')'); continue; }
          n++;
        }
        ERP.app.fecharModal();
        revisarFaturamento(par.join('|'), rascunho);
        /* ANEXOU, O ALERTA TEM DE APAGAR.

           Só o modal de revisão era redesenhado. A esteira atrás
           dele continuava dizendo "Falta doc." e o contador do topo
           continuava com o número de antes — e assim o pedido de
           documento ficava aceso para sempre, inclusive na lista de
           pendências, depois de o documento estar anexado. Quem
           olha a tela não tem como saber que já resolveu. */
        renderEsteira();
        atualizarAlertaFat();
        ERP.app.aviso(n + ' documento(s) anexado(s)' +
          (falhou.length ? '. NÃO entraram: ' + falhou.join(' · ') : '.'),
          falhou.length ? 'erro' : 'ok');
      } }]
    });
  }

  /* BAIXAR O PACOTE: a nota mais o que vai junto com ela, num ZIP.

     Era um link assinado por peça, abertos em sequência, com o
     comentário de que "é o que o navegador permite sem pedir ao
     servidor que monte um .zip". Não é: o navegador BLOQUEIA
     downloads automáticos consecutivos da mesma página — o primeiro
     passa e os outros são descartados em silêncio. Na prática,
     "Baixar tudo" entregava um arquivo só, e ainda dizia
     "4 arquivo(s) baixado(s)", porque contava os cliques e não os
     downloads.

     Agora os arquivos são buscados, juntados num .zip aqui mesmo
     (o JSZip já está no projeto, é o mesmo que lê os lotes de NF) e
     entregues como UM download — que é o que o navegador permite de
     verdade. O que não vier é NOMEADO no aviso, em vez de sumir da
     contagem. */
  async function baixarPacote(par) {
    const p = S.pacoteDoFaturamento(par[0], par[1]);
    if (ERP.app.erroDoRetorno(p)) return;
    if (!p.pecas.length) {
      return ERP.app.aviso('Não há arquivo para baixar neste faturamento' +
        (p.nota_sem_arquivo ? ' — a nota foi emitida pelo sistema e não tem PDF anexado.' : '.'), 'erro');
    }
    const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
    const soLocais = p.pecas.every(function (x) { return !x.path && x.texto; });
    if (!cli && !soLocais) return ERP.app.aviso('Sem conexão com o banco — os arquivos ficam no servidor.', 'erro');
    if (typeof JSZip === 'undefined') {
      return ERP.app.aviso('O componente de compactação não carregou — recarregue a página (Ctrl+F5).', 'erro');
    }

    ERP.app.aviso('Montando o pacote com ' + p.pecas.length + ' arquivo(s)…', 'ok');
    const zip = new JSZip();
    const falhou = [];
    const usados = {};
    let n = 0;
    for (const peca of p.pecas) {
      try {
        /* v281: XML da NFS-e — vai o XML e, se a nota não tem PDF
           anexado, o DANFSe gerado dele. */
        if (peca.tipo === 'xml') {
          let texto = peca.texto || '';
          if (!texto && peca.path && cli) {
            const rx = await cli.storage.from(peca.bucket || BALDE_FAT).download(peca.path);
            texto = rx && rx.data ? await rx.data.text() : '';
          }
          if (!texto) { falhou.push(peca.nome); continue; }
          zip.file(peca.nome, texto);
          n++;
          if (peca.gerar_danfse) {
            const g = ERP.danfseNfse.gerar(texto, { cancelada: peca.status === 'cancelado', substituida: peca.status === 'substituido' });
            if (g.ok) { zip.file('NFSe-' + (peca.numero || g.numero || '') + '.pdf', g.pdf.blob()); n++; }
            else falhou.push('PDF da NF ' + (peca.numero || '') + ' (' + g.erro + ')');
          }
          continue;
        }
        const r = await cli.storage.from(BALDE_FAT).download(peca.path);
        if (r.error || !r.data) { falhou.push(peca.nome); continue; }
        /* Dois anexos com o mesmo nome de arquivo — acontece, e
           muito, com "documento.pdf" — se sobrescreveriam dentro do
           zip, e o pacote sairia com menos arquivos do que diz ter,
           calado. */
        let nome = peca.nome || 'documento';
        if (usados[nome]) {
          const ponto = nome.lastIndexOf('.');
          const base = ponto > 0 ? nome.slice(0, ponto) : nome;
          const ext = ponto > 0 ? nome.slice(ponto) : '';
          nome = base + ' (' + (++usados[peca.nome]) + ')' + ext;
        } else { usados[peca.nome] = 1; }
        zip.file(nome, r.data);
        n++;
      } catch (e) { falhou.push(peca.nome); }
    }
    if (!n) {
      return ERP.app.aviso('Nenhum arquivo pôde ser baixado do servidor: ' +
        falhou.join(' · '), 'erro');
    }

    const c = D.centro(par[0]) || {};
    const nomeZip = U.slug((c.curto || c.nome || 'faturamento') + '-' + U.fComp(par[1])) + '.zip';
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = nomeZip; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 20000);

    ERP.app.aviso(nomeZip + ' — ' + n + ' arquivo(s)' +
      (falhou.length ? '. NÃO entraram: ' + falhou.join(' · ') : '') +
      (p.nota_sem_arquivo ? '. A nota emitida pelo sistema não tem PDF anexado.' : '.'),
      falhou.length ? 'erro' : 'ok');
  }

  /* ── a folha de emissão manual ───────────────────────────
     A nota que não sai pelo sistema sai no portal da prefeitura, à
     mão, por alguém que precisa dos dados na frente. Esta folha é
     esses dados, na ordem em que o portal pergunta — e vem da
     mesma fonte do arquivo de RPS, para que a nota digitada seja
     igual à que o sistema teria emitido. */
  function pdfEmissaoManual(ref) {
    const par = String(ref).split('|');
    const e = S.dadosParaEmissaoManual(par[0], par[1]);
    if (ERP.app.erroDoRetorno(e)) return;
    const d = e.dossie, it = e.item, pr = e.prestador;
    /* v253: o texto fixo do perfil (isenção, dados bancários) entra no
       fim da descrição, igual ao que a DPS levaria. */
    if (['nacional', 'portal_manual'].indexOf(S.modoEmissaoNfse(d.empresa)) > -1 && ERP.dpsNacional) {
      it.discriminacao = ERP.dpsNacional.descricaoComTexto(it.discriminacao, S.perfilNfseDoItem(it));
    }
    /* O documento do tomador fica guardado só com os dígitos; no
       portal ele é digitado com máscara, e conferir um CNPJ de
       catorze dígitos corridos contra a tela é onde o erro entra. */
    const doc = function (v) {
      const s = String(v || '').replace(/\D/g, '');
      if (s.length === 14) return s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
      if (s.length === 11) return s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
      return v || '';
    };

    const p = ERP.pdf.doc({ orientacao: 'retrato' });
    const x0 = p.margem, x1 = p.largura - p.margem;
    let y = p.margem + 10;

    /* Cabeçalho. A marca identifica o documento; o aviso embaixo
       dela impede o mal-entendido que destruiria a confiança nele:
       isto NÃO é nota fiscal e não vale como uma. */
    p.marca(x0, y - 10);
    p.texto(x1, y, 'EMISSÃO MANUAL DE NF', { tam: 12, negrito: true, alinhar: 'direita' });
    y += 13;
    p.texto(x1, y, d.grupo || d.projeto.curto || d.projeto.nome || '',
      { tam: 9, alinhar: 'direita' });
    y += 11;
    p.texto(x1, y, 'Competência ' + U.fComp(d.competencia), { tam: 8, cinza: 0.4, alinhar: 'direita' });
    y += 14;
    p.retangulo(x0, y, x1 - x0, 16, { preenchimento: 0.94, borda: false });
    p.texto(x0 + 6, y + 11, 'Documento de apoio para digitar a nota no portal. Não é nota fiscal ' +
      'e não substitui nenhuma.', { tam: 8, cinza: 0.3 });
    y += 26;

    const secao = function (titulo) {
      if (y > p.altura - p.margem - 80) { p.novaPagina(); y = p.margem + 12; }
      p.texto(x0, y, titulo, { tam: 9, negrito: true });
      y += 4;
      p.linha(x0, y, x1, y, { cinza: 0.55 });
      y += 12;
    };
    const campo = function (rotulo, valor, alerta) {
      if (y > p.altura - p.margem - 30) { p.novaPagina(); y = p.margem + 12; }
      p.texto(x0, y, rotulo, { tam: 8, cinza: 0.45, largura: 150 });
      const txt = String(valor === undefined || valor === null || valor === '' ? '—' : valor);
      y = p.paragrafo(x0 + 155, y, txt, { tam: 9, largura: x1 - x0 - 155,
        negrito: !!alerta, cinza: alerta ? 0 : undefined });
      y += 2;
    };

    /* 1. QUEM EMITE. Primeiro de propósito: é o campo que o portal
       pergunta antes de tudo, e o que saiu errado na v141. */
    secao('1 · QUEM EMITE A NOTA (prestador)');
    campo('Empresa', S.apelidoEmpresa(d.empresa) + '  (' + d.empresa_origem + ')');
    campo('Razão social', pr.nome);
    campo('CNPJ', pr.cnpj);
    campo('Inscrição municipal', pr.inscricao_municipal ||
      'NÃO CADASTRADA — procure antes de emitir', !pr.inscricao_municipal);
    campo('Município', (pr.municipio || '') + (pr.uf ? ' / ' + pr.uf : ''));
    y += 6;

    /* 2. PARA QUEM. */
    secao('2 · PARA QUEM (tomador)');
    campo('Nome', it.tomador_nome);
    campo('CNPJ / CPF', it.tomador_documento ? doc(it.tomador_documento) : '');
    campo('Endereço', [it.tomador_endereco, it.tomador_numero, it.tomador_complemento]
      .filter(Boolean).join(', '));
    campo('Bairro', it.tomador_bairro);
    campo('Cidade / UF', (it.tomador_cidade || '') + (it.tomador_uf ? ' / ' + it.tomador_uf : ''));
    campo('CEP', it.tomador_cep);
    campo('E-mail', it.tomador_email);
    y += 6;

    /* 3. O QUE EMITIR. */
    secao('3 · O QUE EMITIR');
    campo('Valor da nota', U.brl(d.valor));
    campo('Competência', U.fComp(d.competencia));
    campo('Vencimento previsto', d.vencimento ? U.fData(d.vencimento) : '');
    const cadE = D.empresaPor(d.empresa) || {};
    const nfN = cadE.nfse || {};
    if (nfN.modo === 'nacional' || nfN.modo === 'portal_manual') {
      /* v253: os códigos vêm do PERFIL de serviço do projeto (ou o
         padrão da empresa) — são os mesmos que a DPS levaria. */
      const pf = S.perfilNfseDoItem(it);
      campo('Onde emitir', nfN.modo === 'nacional' ? 'Emissor Nacional — www.nfse.gov.br/EmissorNacional'
        : 'Portal da prefeitura de ' + (cadE.municipio || pr.municipio || '') + (cadE.uf ? '/' + cadE.uf : ''));
      if (!pf) campo('Códigos do serviço', 'NÃO CONFIGURADO — Cadastros › Empresas › perfis de serviço', true);
      else {
        const TRIB = { 1: 'Tributável', 2: 'Imunidade', 3: 'Exportação de serviço', 4: 'Não incidência' };
        campo('Perfil', pf.nome);
        campo('Código de tributação nacional', pf.ctrib_nac);
        if (pf.ctrib_mun) campo('Código de tributação municipal', pf.ctrib_mun);
        if (pf.nbs) campo('Código da NBS', pf.nbs);
        campo('Tributação do ISS', TRIB[pf.trib_issqn || 1] || pf.trib_issqn);
        if (pf.cst_piscofins) campo('PIS/COFINS (CST)', pf.cst_piscofins +
          (pf.aliq_pis != null ? ' · PIS ' + U.num(pf.aliq_pis) + '% · COFINS ' + U.num(pf.aliq_cofins || 0) + '%' : ''));
        if (pf.cst_ibscbs || pf.class_trib) campo('IBS/CBS (CST / cClassTrib)', (pf.cst_ibscbs || '—') + ' / ' + (pf.class_trib || '—'));
        if (pf.ind_op) campo('Indicador de operação', pf.ind_op);
      }
    } else {
      campo('Código do serviço', (e.servico.codigo_servico || '') +
        '   (LC 116 · item 4.07 — serviços médicos)');
    }
    campo('Local da prestação', e.servico.local_prestacao === '1'
      ? 'no município do prestador' : 'informe conforme o contrato');
    campo('Protocolo do órgão', d.protocolo);
    y += 6;

    /* 4. RETENÇÕES. O número que mais dá trabalho de refazer: nota
       emitida com retenção errada vira cancelamento. */
    secao('4 · RETENÇÕES');
    if (!e.retencoes.length) {
      p.texto(x0, y, 'Nenhuma retenção cadastrada para este tomador — confirme com o financeiro ' +
        'antes de emitir.', { tam: 9, largura: x1 - x0 });
      y += 16;
    } else {
      p.texto(x0, y, 'Tributo', { tam: 8, negrito: true, cinza: 0.45 });
      p.texto(x0 + 200, y, 'Alíquota', { tam: 8, negrito: true, cinza: 0.45, alinhar: 'direita' });
      p.texto(x0 + 330, y, 'Valor', { tam: 8, negrito: true, cinza: 0.45, alinhar: 'direita' });
      y += 12;
      e.retencoes.forEach(function (r) {
        p.texto(x0, y, r.tributo, { tam: 9 });
        p.texto(x0 + 200, y, U.num(r.aliquota) + '%', { tam: 9, alinhar: 'direita' });
        p.texto(x0 + 330, y, U.brl(r.valor), { tam: 9, alinhar: 'direita' });
        y += 12;
      });
      y += 2; p.linha(x0, y, x0 + 330, y, { cinza: 0.6 }); y += 12;
      p.texto(x0, y, 'Total retido', { tam: 9, negrito: true });
      p.texto(x0 + 330, y, U.brl(e.retido), { tam: 9, negrito: true, alinhar: 'direita' });
      y += 13;
      p.texto(x0, y, 'Líquido a receber', { tam: 9, negrito: true });
      p.texto(x0 + 330, y, U.brl(e.liquido), { tam: 9, negrito: true, alinhar: 'direita' });
      y += 18;
    }

    /* 5. A DESCRIÇÃO, inteira. É o campo que mais some no caminho
       entre quem escreve e quem digita. */
    secao('5 · DESCRIÇÃO / DISCRIMINAÇÃO DA NOTA');
    p.texto(x0, y, 'Copie o texto abaixo para o campo de discriminação do portal:',
      { tam: 8, cinza: 0.45 });
    y += 13;
    /* A caixa é desenhada ANTES do texto (senão ele fica por baixo),
       então a altura tem de ser contada antes: mesma quebra que o
       `paragrafo` vai aplicar, com a mesma medida de largura. */
    const larguraTxt = x1 - x0 - 12;
    let linhas = 1, atual = '';
    String(it.discriminacao || '').split(/\s+/).filter(Boolean).forEach(function (w) {
      const tent = atual ? atual + ' ' + w : w;
      if (atual && p.larguraTexto(tent, 9) > larguraTxt) { linhas++; atual = w; }
      else atual = tent;
    });
    p.retangulo(x0, y - 10, x1 - x0, linhas * 12 + 8, { preenchimento: 0.97 });
    y = p.paragrafo(x0 + 6, y, it.discriminacao, { tam: 9, largura: larguraTxt });
    y += 14;

    /* 6. COMPOSIÇÃO, quando a nota cobre um grupo. */
    if (d.grupo && d.partes.length > 1) {
      secao('6 · COMPOSIÇÃO DA NOTA POR ESPECIALIDADE');
      d.partes.forEach(function (parte) {
        if (!(parte.valor > 0)) return;
        if (y > p.altura - p.margem - 30) { p.novaPagina(); y = p.margem + 12; }
        p.texto(x0, y, parte.projeto.curto || parte.projeto.nome || '', { tam: 9, largura: 300 });
        p.texto(x0 + 330, y, U.brl(parte.valor), { tam: 9, alinhar: 'direita' });
        y += 12;
      });
      y += 2; p.linha(x0, y, x0 + 330, y, { cinza: 0.6 }); y += 12;
      p.texto(x0, y, 'Total da nota', { tam: 9, negrito: true });
      p.texto(x0 + 330, y, U.brl(d.valor), { tam: 9, negrito: true, alinhar: 'direita' });
      y += 18;
    }

    /* 7. O QUE FALTA. Em vez de a pessoa descobrir no meio do
       preenchimento que o cadastro não tem o CEP do tomador. */
    const faltas = (ERP.rpsBarueri && ERP.rpsBarueri.pendencias)
      ? ERP.rpsBarueri.pendencias(it, pr) : [];
    if (faltas.length) {
      secao('ATENÇÃO · DADOS QUE FALTAM NO CADASTRO');
      y = p.paragrafo(x0, y, 'O portal vai pedir, e o sistema não tem: ' + faltas.join(' · ') +
        '. Procure antes de começar, ou complete em Cadastros.',
        { tam: 9, largura: x1 - x0 });
      y += 10;
    }

    /* 8. DEPOIS DE EMITIR. Fecha o laço: sem isto o faturamento
       fica parado em "liberado" dizendo que falta emitir o que já
       foi emitido. */
    if (y > p.altura - p.margem - 70) { p.novaPagina(); y = p.margem + 12; }
    secao('DEPOIS DE EMITIR');
    y = p.paragrafo(x0, y, 'Volte à esteira do faturamento, nesta mesma linha, e use ' +
      '"Anexar NF emitida": informe número, série, valor e a chave, e anexe o arquivo da nota. ' +
      'É isso que fecha este faturamento e lança o título no contas a receber. Enquanto não for ' +
      'feito, a linha continua em "liberado para faturar".', { tam: 9, largura: x1 - x0 });

    /* Rodapé: quem gerou e quando. A folha vai circular fora do
       sistema, e daqui a um mês alguém vai precisar saber se o que
       está na mão dela ainda é o número vigente. */
    const rod = p.altura - p.margem + 2;
    p.linha(x0, rod - 10, x1, rod - 10, { cinza: 0.75 });
    /* A versão vem como "v142 · 03/11/2026"; só o número interessa
       aqui, porque a data já está na frase. */
    const versao = String((ERP.config || {}).versao || '').split('·')[0].trim();
    p.texto(x0, rod, 'Gerado por ' + ((S.usuario() || {}).nome || '') + ' em ' +
      U.fData(U.hoje()) + (versao ? ' · ORB ' + versao : ''), { tam: 7, cinza: 0.5 });
    p.texto(x1, rod, 'Confira na esteira antes de emitir — o valor pode ter mudado',
      { tam: 7, cinza: 0.5, alinhar: 'direita' });

    p.salvar('emissao-' + (d.grupo || d.projeto.curto || '').replace(/[^\w]+/g, '-') +
      '-' + d.competencia + '.pdf');
  }

  /* O DOCUMENTO DO FATURAMENTO, pela linha da esteira. Duas saídas,
     porque são as duas respostas verdadeiras: anexar o que existe,
     ou dizer que este caso não tem documento. A terceira — deixar
     como está — continua valendo, e é por isso que o valor não
     ficou travado esperando. */
  function documentoDoFaturamento(ref) {
    const par = String(ref).split('|');
    const d = S.dossieFaturamento(par[0], par[1]);
    if (ERP.app.erroDoRetorno(d)) return;
    const dispensado = !!(d.anexos.length === 0 && d.documento_dispensado);
    const podeMexer = S.podeMover('faturamento');
    ERP.app.modal({
      titulo: 'Documento do faturamento · ' + U.esc(d.grupo || d.projeto.curto || '') +
        ' · ' + U.fComp(d.competencia),
      fecharTxt: 'Fechar',
      corpo:
        '<div class="resumo-linha"><span>Valor confirmado</span><span class="v">' +
          U.brl(d.valor) + '</span></div>' +
        '<div class="resumo-linha"><span>Etapa</span><span class="v">' +
          U.esc(ETAPAS_NOME[d.etapa] || d.etapa) + '</span></div>' +
        /* v363: A NOTA EMITIDA também aparece aqui — antes era preciso
           abrir "Ver / editar" e descer a janela para achá-la. */
        (d.documentos.length
          ? '<div style="margin-top:8px"><b>Nota emitida</b></div><ul class="historico">' + d.documentos.map(function (doc) {
              const temXml = (doc.xml && doc.xml.path) || doc.xml_texto;
              return '<li><span class="badge b-pago">' + (doc.origem === 'fatura' ? 'Fatura ' : 'NF ') + U.esc(doc.numero || '') + '</span> ' +
                '<span class="sub">' + U.brl(doc.valor) + (doc.emissao ? ' · ' + U.fData(doc.emissao) : '') + '</span> ' +
                (doc.arquivo && doc.arquivo.path
                  ? '<button class="btn-sm" data-dc-ver="' + U.esc(doc.arquivo.path) + '|' + U.esc(doc.arquivo.nome || 'nota') + '">Ver NF</button>'
                  : '<button class="btn-sm" data-dc-espelho="' + U.esc(doc.id) + '">Ver NF</button>' +
                    ' <span class="sub">' + (temXml ? 'PDF gerado do XML' : 'espelho — sem arquivo anexado') + '</span>') +
                (temXml ? ' <button class="btn-sm" data-dc-xml="' + U.esc(doc.id) + '">Baixar XML</button>' : '') + '</li>';
            }).join('') + '</ul>'
          : '') +
        (d.anexos.length
          ? '<div style="margin-top:8px"><b>Documentos anexados</b></div><ul class="historico">' + d.anexos.map(function (an) {
              return '<li><span class="badge b-aguardando">' + U.esc(S.nomeTipoAnexoFat(an.tipo)) +
                '</span> <span class="mono">' + U.esc(an.nome) + '</span>' +
                (an.path ? ' <button class="btn-sm" data-dc-ver="' + U.esc(an.path) + '|' + U.esc(an.nome) + '">Ver</button>' : '') + '</li>';
            }).join('') + '</ul>'
          : '<div class="ajuda' + (dispensado ? '' : ' erro') + '">' +
            (dispensado
              ? 'Marcado como faturamento <b>sem documento</b>' +
                (d.documento_dispensado_por ? ' por ' + U.esc(d.documento_dispensado_por) : '') +
                (d.documento_dispensado_em ? ' em ' + U.fData(d.documento_dispensado_em) : '') + '.'
              : 'Nenhum documento anexado. O valor seguiu assim mesmo, para não travar o ' +
                'financeiro — mas enquanto ficar assim este faturamento conta como pendência.') +
            '</div>') +
        (podeMexer && !d.anexos.length && !dispensado
          ? '<label style="margin-top:8px">Motivo <span class="sub">(se for marcar que não tem documento)</span></label>' +
            '<input id="doc-motivo" placeholder="ex.: contrato por disponibilidade, sem medição do órgão">'
          : ''),
      aposAbrir: function () {
        const fundo = U.el('modal-fundo');
        if (!fundo) return;
        fundo.querySelectorAll('[data-dc-ver]').forEach(function (b) {
          b.addEventListener('click', function () {
            const p = this.dataset.dcVer.split('|');
            ERP.app.verDocumento({ bucket: BALDE_FAT, path: p[0], nome: p[1], titulo: 'Faturamento · ' + U.fComp(par[1]) });
          });
        });
        fundo.querySelectorAll('[data-dc-espelho]').forEach(function (b) {
          b.addEventListener('click', function () { ERP.espelhoNfse.abrir(this.dataset.dcEspelho); });
        });
        fundo.querySelectorAll('[data-dc-xml]').forEach(function (b) {
          b.addEventListener('click', function () { ERP.espelhoNfse.baixarXml(this.dataset.dcXml); });
        });
      },
      acoes: (podeMexer
        ? [{ txt: d.anexos.length ? 'Anexar mais' : 'Anexar documento', cls: 'btn-aprovar',
             fn: function () { ERP.app.fecharModal(); anexarAoFaturamento(par); } }]
          .concat(d.anexos.length ? [] : [dispensado
            ? { txt: 'Voltar a exigir documento', cls: 'btn-sm', fn: function () {
                const r = S.dispensarDocumentoFaturamento(par[0], par[1], false);
                if (ERP.app.erroDoRetorno(r)) return;
                ERP.app.fecharModal(); renderEsteira();
                ERP.app.aviso('Volta a contar como pendência de documento.', 'ok');
              } }
            : { txt: 'Este faturamento não tem documento', cls: 'btn-sm', fn: function () {
                const r = S.dispensarDocumentoFaturamento(par[0], par[1], true, U.val('doc-motivo'));
                if (ERP.app.erroDoRetorno(r)) return;
                ERP.app.fecharModal(); renderEsteira();
                ERP.app.aviso('Marcado como faturamento sem documento — sai da lista de pendências.', 'ok');
              } }])
        : [])
    });
  }

  /* ── A NOTA FOI AO CLIENTE? ─────────────────────────────

     O envio sai daqui porque é daqui que sai o pacote: a nota mais
     a AF e a escala, que o cliente exige juntas. A tela mostra o
     que vai no envio antes de marcar — marcar "enviada" com a AF
     faltando é registrar um envio incompleto. */
  function envioAoCliente(ref) {
    const par = String(ref).split('|');
    const d = S.dossieFaturamento(par[0], par[1]);
    if (ERP.app.erroDoRetorno(d)) return;
    const podeMexer = S.podeMover('faturamento');
    const jaEnviado = !!(d.previsao_envio && d.previsao_envio.em);
    const env = d.previsao_envio || {};
    ERP.app.modal({
      titulo: 'Envio ao cliente · ' + U.esc(d.grupo || d.projeto.curto || '') +
        ' · ' + U.fComp(d.competencia),
      fecharTxt: 'Fechar',
      corpo:
        '<div class="resumo-linha"><span>Cliente</span><span class="v">' +
          U.esc(d.cliente ? d.cliente.nome : '— sem cliente amarrado —') + '</span></div>' +
        '<div class="resumo-linha"><span>Valor faturado</span><span class="v">' +
          U.brl(d.valor) + '</span></div>' +
        /* O QUE VAI NO ENVIO, listado antes de marcar. */
        '<div style="margin-top:10px"><b>O que vai junto</b>' +
          (d.documentos.length
            ? '<ul class="historico">' + d.documentos.map(function (doc) {
                return '<li><span class="badge b-pago">NF ' + U.esc(doc.numero || '') + '</span> ' +
                  '<span class="sub">' + U.brl(doc.valor) + '</span></li>';
              }).join('') + '</ul>'
            : '<div class="ajuda erro">Nenhuma nota emitida neste faturamento.</div>') +
          (d.anexos.length
            ? '<ul class="historico">' + d.anexos.map(function (an) {
                return '<li><span class="badge b-aguardando">' + U.esc(S.nomeTipoAnexoFat(an.tipo)) +
                  '</span> <span class="mono">' + U.esc(an.nome) + '</span></li>';
              }).join('') + '</ul>'
            : '<div class="ajuda">Nenhum documento anexado — o cliente costuma exigir a AF ou a ' +
              'escala junto da nota. Dá para baixar o pacote em <b>Ver / editar</b>.</div>') +
          /* v157: o boleto que falta é dito AQUI, antes de marcar
             como enviada — depois de marcada, ninguém volta. */
          (S.faltaBoleto(par[0], par[1])
            ? '<div class="aviso" style="margin-top:8px"><b>Falta o boleto.</b> Este cliente exige ' +
              'boleto junto com a nota, e ele ainda não foi anexado. Anexe em <b>Ver / editar</b> ' +
              'antes de enviar.</div>'
            : '') +
        '</div>' +
        (jaEnviado
          ? '<div class="ajuda" style="margin-top:8px">Marcada como <b>enviada ao cliente</b> em ' +
            U.fData(env.em) + (env.por ? ' por ' + U.esc(String(env.por).split(' ')[0]) : '') +
            (env.como ? '.<br>Por: ' + U.esc(env.como) : '.') + '</div>'
          : (podeMexer
              ? '<label style="margin-top:10px">Como foi enviada <span class="sub">(e-mail, portal, ' +
                'protocolo — é o que se procura quando o cliente diz que não recebeu)</span></label>' +
                '<input id="env-como" placeholder="ex.: e-mail faturamento@cliente.com.br em 03/11, protocolo 4471">'
              : '')),
      acoes: (podeMexer
        ? [jaEnviado
            ? { txt: 'Desfazer o envio', cls: 'btn-sm', fn: function () {
                const r = S.marcarEnvioAoCliente(par[0], par[1], false);
                if (ERP.app.erroDoRetorno(r)) return;
                ERP.app.fecharModal(); renderEsteira();
                ERP.app.aviso('Volta a contar como nota a enviar.', 'ok');
              } }
            : { txt: 'Marcar como enviada ao cliente', cls: 'btn-aprovar', fn: function () {
                const r = S.marcarEnvioAoCliente(par[0], par[1], true, U.val('env-como'));
                if (ERP.app.erroDoRetorno(r)) return;
                ERP.app.fecharModal(); renderEsteira();
                ERP.app.aviso('Marcada como enviada ao cliente.', 'ok');
              } }]
        : [])
    });
  }

  /* ── UM CAMINHO SÓ PARA "NÃO TEM FATURAMENTO" ───────────

     A decisão pode ser tomada em dois lugares — na esteira, onde o
     trabalho acontece, e na aba Cobertura, onde se vê o mês inteiro.
     O formulário é o mesmo, e tem de ser: o da Cobertura não pedia
     motivo, e marca sem motivo é o que, meses depois, não se
     distingue de esquecimento. Dois formulários viram duas regras
     no primeiro mês em que alguém mexer num deles. */
  function marcarSemFaturamento(centros, comp, nome, depois) {
    ERP.app.modal({
      titulo: 'Sem faturamento · ' + nome + ' · ' + U.fComp(comp),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">Esta competência sai da esteira como <b>sem faturamento</b>: ' +
        'deixa de aparecer como pendência e de contar no alerta do mês. O projeto continua ' +
        'ativo e volta a faturar na competência seguinte.' +
        (centros.length > 1
          ? ' <b>São ' + centros.length + ' especialidades deste grupo</b>, porque a nota do ' +
            'grupo é uma só.' : '') + '</div>' +
        '<label for="sf-motivo">Por que não tem faturamento?</label>' +
        '<input id="sf-motivo" placeholder="ex.: mutirão não realizado, órgão não autorizou o mês">' +
        '<div class="ajuda">Previsto que já virou título a receber é cancelado junto.</div>' +
        '<div id="sf-erro"></div>',
      acoes: [{ txt: 'Marcar sem faturamento', cls: 'btn-cancelar', fn: function () {
        const motivo = U.val('sf-motivo').trim();
        const erro = U.el('sf-erro');
        if (!motivo) {
          if (erro) erro.innerHTML = '<div class="login-erro">Informe o motivo. ' +
            'Sem ele, daqui a três meses isto é indistinguível de esquecimento.</div>';
          return;
        }
        const falhas = [];
        centros.forEach(function (cc) {
          const r = S.marcarPrevisoes(comp, 'encerrada', cc, motivo);
          if (r && r.erro) falhas.push(r.erro);
        });
        if (falhas.length) {
          if (erro) erro.innerHTML = '<div class="login-erro">' + U.esc(falhas[0]) + '</div>';
          return;
        }
        ERP.app.fecharModal();
        if (depois) depois();
        ERP.app.aviso(nome + ' · ' + U.fComp(comp) + ': marcado como sem faturamento.', 'ok');
      } }]
    });
  }

  function acoesEsteira(l) {
    const ref = l.centro + '|' + l.competencia;
    /* VER E EDITAR O QUE FOI LANÇADO, em toda linha e em toda etapa.
       Era o que faltava: o valor dava para ver na esteira, mas a
       descrição que vai na nota, o protocolo, a composição por
       especialidade e os documentos tinham sido digitados dentro de
       um modal que fechou e não abria mais. */
    const rever = '<button class="btn-sm" data-est-rev="' + ref + '" ' +
      'title="ver tudo que foi lançado neste faturamento">Ver / editar</button>';
    /* O DOCUMENTO QUE FALTA, na própria linha e em vermelho. O valor
       seguiu sem ele para não travar o financeiro — o que não pode é
       a falta sumir de vista até alguém procurar. Verde quando já
       tem; apagado quando alguém disse que este caso não tem. */
    const doc = l.sem_documento
      ? ' <button class="btn-sm btn-nf-falta" data-est-doc="' + ref + '" ' +
        'title="confirmado sem documento — anexe a AF ou a escala, ou marque que não tem">' +
        'Falta doc.</button>'
      : ((l.anexos || l.notas)
          ? ' <button class="btn-sm btn-nf-ok" data-est-doc="' + ref + '" ' +
            'title="' + (l.notas ? l.notas + ' nota(s) emitida(s)' + (l.anexos ? ' e ' : '') : '') +
              (l.anexos ? l.anexos + ' documento(s) anexado(s)' : '') + '">Doc. ' + ((l.anexos || 0) + (l.notas || 0)) + '</button>'
          : (l.documento_dispensado
              ? ' <button class="btn-sm btn-nf-na" data-est-doc="' + ref + '" ' +
                'title="marcado como faturamento sem documento">sem doc.</button>'
              : ''));
    /* Quem cuida de produtividade e faturamento digita o valor e
       autoriza no mesmo gesto — e a liberação vai junto. */
    /* ── NÃO TEM FATURAMENTO NESTE MÊS ─────────────────────

       Projeto cujo faturamento não é certo todo mês — mutirão que
       não houve, plantão que o órgão não autorizou, contrato entre
       renovações — ficava na esteira como "Previsto" até o fim dos
       tempos, cobrando providência de quem olhasse e inflando a
       lista de atrasados. A decisão existia no sistema, escondida
       na aba Cobertura; aqui, onde o trabalho acontece, não havia
       como dizê-la.

       Só nas etapas em que ainda não há nota: a partir de
       "autorizado" existe faturamento, e dizer que não tem seria
       apagar o que já andou. */
    const semFat = ' <button class="btn-sm" data-est-semfat="' + ref + '" ' +
      'title="este projeto não fatura nesta competência — sai da lista de pendências">' +
      'Não tem faturamento</button>';
    if (l.etapa === 'sem_faturamento') {
      return rever +
        ' <span class="badge b-cancelado" title="' +
          U.esc(l.sem_faturamento_motivo || 'sem motivo registrado') + '">sem faturamento</span>' +
        (l.sem_faturamento_motivo
          ? ' <span class="ajuda">' + U.esc(l.sem_faturamento_motivo) + '</span>' : '') +
        (S.pode('faturar') || S.pode('autorizar_faturamento')
          ? ' <button class="btn-sm btn-aprovar" data-est-voltafat="' + ref + '">Voltar a faturar</button>'
          : '');
    }
    if (l.etapa === 'previsao' && S.pode('autorizar_faturamento')) {
      return rever + doc +
        ' <button class="btn-sm btn-aprovar" data-est-conf="' + ref + '">Confirmar valor e autorizar</button>' +
        semFat;
    }
    /* v280: quem LANÇA o faturamento sem liberar (perfil de lançamento):
       informa o valor, o texto da nota e os documentos; a autorização,
       que libera para faturar, fica com a diretoria de produtividade. */
    if ((l.etapa === 'previsao' || l.etapa === 'confirmado') && S.pode('lancar_faturamento') && !S.pode('autorizar_faturamento') &&
        (!S.projetoVisivelFaturamento || S.projetoVisivelFaturamento(String(ref).split('|')[0]))) {
      return rever + doc +
        ' <button class="btn-sm' + (l.etapa === 'previsao' ? ' btn-aprovar' : '') + '" data-est-conf="' + ref + '">' +
          (l.etapa === 'previsao' ? 'Lançar faturamento' : 'Corrigir lançamento') + '</button>' +
        (l.etapa === 'confirmado' ? ' <span class="badge b-aguardando" title="a diretoria de produtividade autoriza e libera">aguarda liberação da diretoria</span>' : '');
    }
    if (l.etapa === 'confirmado' && S.pode('autorizar_faturamento')) {
      return rever + doc +
        ' <button class="btn-sm" data-est-conf="' + ref + '">Corrigir valor</button>' +
        /* CONFIRMADO NÃO TINHA VOLTA. Era o estado em que o
           faturamento ficava preso: o valor já é firme, a edição
           está travada, e o único Desfazer da tela estava nas
           etapas de cima. */
        ' <button class="btn-sm" data-est-des="confirmado|' + ref + '">Desfazer</button>' +
        ' <button class="btn-sm btn-aprovar" data-est-aut="' + ref + '">Autorizar</button>' +
        semFat;
    }
    if (l.etapa === 'autorizado') {
      return rever + doc +
        (S.podeDesfazerFaturamento(l.centro, l.competencia)
          ? ' <button class="btn-sm" data-est-des="autorizado|' + ref + '">Desfazer</button>' : '') +
        (S.pode('liberar_faturamento')
          ? ' <button class="btn-sm btn-aprovar" data-est-lib="' + ref + '">Liberar</button>' : '');
    }
    if (l.etapa === 'liberado') {
      /* NOTA EMITIDA FORA entra por aqui. A do Ceará sai pelo
         portal da prefeitura de lá, não pelo RPS deste sistema — e
         sem este caminho o faturamento ficava parado em "liberado"
         para sempre, dizendo que falta emitir o que já foi
         emitido. */
      /* SEM ETIQUETA DE SITUAÇÃO AQUI. "pronto para faturar" era
         uma frase solta espremida em três linhas; virou etiqueta; e
         com a folha de emissão na mesma célula, os quatro botões
         passaram a empurrar a tabela 81px para fora da tela — e
         esta casa não rola de lado. A etapa já está dita duas
         vezes: na coluna "Liberado", com data e nome, e no filtro
         do topo. A terceira era a que não cabia. */
      /* CLIENTE QUE SÓ RECEBE FATURA não tem NF nenhuma: nem a folha
         para digitar no portal da prefeitura, nem o anexo da nota.
         O que fecha o faturamento dele é a FATURA. */
      const soFatura = !!l.so_fatura;
      return rever + doc +
        /* A FOLHA PARA EMITIR À MÃO fica na linha liberada, que é
           onde a pessoa está quando vai emitir — e ao lado de
           "Anexar NF emitida", que é o passo seguinte dela. */
        (soFatura ? ''
          : ' <button class="btn-sm" data-est-pdf="' + ref + '" ' +
            'title="PDF com os dados para digitar a nota no portal da prefeitura">Emitir à mão</button>') +
        (S.podeDesfazerFaturamento(l.centro, l.competencia)
          ? ' <button class="btn-sm" data-est-des="liberado|' + ref + '">Desfazer</button>' : '') +
        (S.pode('faturar') && soFatura && sub === 'locacao'
          ? ' <button class="btn-sm btn-aprovar" data-est-emitfat="' + ref + '" ' +
            'title="montar a fatura de locação com os itens do projeto">Emitir fatura</button>' : '') +
        (S.pode('faturar')
          ? ' <button class="btn-sm btn-aprovar" data-est-nf="' + ref + '" ' +
            (soFatura
              ? 'title="este cliente não recebe nota fiscal — anexe a fatura e feche o faturamento">Anexar fatura</button>'
              : 'title="anexar a NF emitida fora do sistema e fechar o faturamento">Anexar NF</button>')
          : '');
    }
    if (l.etapa === 'previsao') {
      return rever + doc + ' <span class="badge b-aberto" title="o fechamento da produtividade ainda não veio">' +
        'aguarda produtividade</span>' +
        (S.pode('faturar') ? semFat : '');
    }
    /* FATURADO AINDA NÃO É ENVIADO. A nota sai do sistema e vai ao
       cliente por e-mail, portal ou protocolo, junto da AF e da
       escala — e até aqui nada disso deixava rastro: "faturado"
       dizia a mesma coisa no dia da emissão e três semanas depois.
       Avermelhado enquanto não foi; verde com a data depois. */
    if (l.etapa === 'faturado') {
      return rever + doc + (l.enviado_cliente_em
        ? ' <button class="btn-sm btn-nf-ok" data-est-env="' + ref + '" title="enviado ao cliente em ' +
          U.fData(l.enviado_cliente_em) + (l.enviado_cliente_como ? ' · ' + U.esc(l.enviado_cliente_como) : '') +
          (l.enviado_cliente_por ? ' · por ' + U.esc(String(l.enviado_cliente_por).split(' ')[0]) : '') +
          '">Enviada</button>'
        : ' <button class="btn-sm btn-nf-falta" data-est-env="' + ref + '" ' +
          'title="nota emitida e ainda não enviada ao cliente">Enviar</button>') +
        /* O ÓRGÃO PEDE ALTERAÇÃO E A NOTA TEM DE SER REFEITA.
           Sem este botão, o caminho era cancelar pelo contas a
           receber — e o faturamento continuava "faturado", preso a
           um documento que não existe mais. */
        /* PREVISÃO DE RECEBIMENTO: o órgão manda data nova e o fluxo
           de caixa precisa dela. Fica na linha, com a data à vista. */
        (S.pode('faturar')
          ? ' <button class="btn-sm" data-est-venc="' + ref + '" ' +
            'title="alterar a data prevista de recebimento">' +
            (l.recebimento_previsto ? 'Receb. ' + U.fData(l.recebimento_previsto) : 'Data de receb.') + '</button>'
          : '') +
        (S.pode('faturar') && S.pode('cancelar')
          ? ' <button class="btn-sm" data-est-sub="' + ref + '" ' +
            'title="cancelar esta NF e emitir outra no lugar">Substituir NF</button>' : '') +
        /* v206: NF cancelada na prefeitura, sem outra no lugar — tira o
           lançamento e o faturamento volta à etapa anterior. */
        (S.pode('cancelar')
          ? ' <button class="btn-sm btn-cancelar" data-est-nfcanc="' + ref + '" ' +
            'title="a NF foi cancelada: tira o lançamento (o faturamento volta para emitir de novo)">NF cancelada</button>' : '');
    }
    return rever + doc;
  }

  function ligarEsteira() {
    const box = U.el('fa-aba-esteira');
    box.querySelectorAll('[data-est-emp]').forEach(function (b) {
      b.addEventListener('click', function () { trocarEmitente(this.dataset.estEmp); });
    });
    box.querySelectorAll('[data-est-nf]').forEach(function (b) {
      b.addEventListener('click', function () { anexarNFEmitida(this.dataset.estNf); });
    });
    box.querySelectorAll('[data-est-emitfat]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.estEmitfat.split('|');
        fatSel.centro = par[0]; fatSel.comp = par[1]; fatSel.centroCarregado = null; fatSel.doc = null;
        const aba = document.querySelector('#fa-nav [data-faaba="fatura"]');
        if (aba) aba.click();
      });
    });
    box.querySelectorAll('[data-est-sub]').forEach(function (b) {
      b.addEventListener('click', function () { substituirNF(this.dataset.estSub); });
    });
    box.querySelectorAll('[data-est-nfcanc]').forEach(function (b) {
      b.addEventListener('click', function () { nfCancelada(this.dataset.estNfcanc); });
    });
    box.querySelectorAll('[data-est-dup]').forEach(function (b) {
      b.addEventListener('click', function () { notaEmDobro(this.dataset.estDup); });
    });
    box.querySelectorAll('[data-est-venc]').forEach(function (b) {
      b.addEventListener('click', function () { previsaoRecebimento(this.dataset.estVenc); });
    });
    box.querySelectorAll('[data-est-rev]').forEach(function (b) {
      b.addEventListener('click', function () { revisarFaturamento(this.dataset.estRev); });
    });
    box.querySelectorAll('[data-est-pdf]').forEach(function (b) {
      b.addEventListener('click', function () { pdfEmissaoManual(this.dataset.estPdf); });
    });
    box.querySelectorAll('[data-est-doc]').forEach(function (b) {
      b.addEventListener('click', function () { documentoDoFaturamento(this.dataset.estDoc); });
    });
    box.querySelectorAll('[data-est-env]').forEach(function (b) {
      b.addEventListener('click', function () { envioAoCliente(this.dataset.estEnv); });
    });
    /* AS ETAPAS LADO A LADO. Um clique troca a etapa; clicar na que
       já está escolhida volta para "Todas". */
    box.querySelectorAll('[data-es-etapa]').forEach(function (b) {
      b.addEventListener('click', function () {
        const e = this.dataset.esEtapa;
        fEst.etapa = (fEst.etapa === e && e) ? '' : e;
        renderEsteira();
      });
    });
    /* v265: caixas por linha — sem redesenhar a tela a cada clique (a
       lista é longa e a rolagem voltaria ao topo); só o número do botão
       muda. */
    const atualizarLote = function () {
      ['semdoc', 'env'].forEach(function (t) {
        const b = box.querySelector('[data-es-lote-' + t + ']');
        if (!b) return;
        const n = marcadosDe(t === 'semdoc' ? loteEsteira.semDoc : loteEsteira.aEnviar).length;
        b.disabled = !n;
        const nb = b.querySelector('[data-es-lote-n]'); if (nb) nb.textContent = n;
      });
    };
    box.querySelectorAll('[data-es-sel]').forEach(function (c) {
      c.addEventListener('change', function () {
        this.checked ? selEst.add(this.dataset.esSel) : selEst.delete(this.dataset.esSel);
        atualizarLote();
      });
      c.addEventListener('click', function (e) { e.stopPropagation(); });
    });
    box.querySelectorAll('[data-es-lote-todas]').forEach(function (b) {
      b.addEventListener('click', function () {
        (this.dataset.esLoteTodas === 'semdoc' ? loteEsteira.semDoc : loteEsteira.aEnviar)
          .forEach(function (l) { selEst.add(refEst(l)); });
        box.querySelectorAll('[data-es-sel]').forEach(function (c) { c.checked = selEst.has(c.dataset.esSel); });
        atualizarLote();
      });
    });
    box.querySelectorAll('[data-es-lote-nenhuma]').forEach(function (b) {
      b.addEventListener('click', function () {
        (this.dataset.esLoteNenhuma === 'semdoc' ? loteEsteira.semDoc : loteEsteira.aEnviar)
          .forEach(function (l) { selEst.delete(refEst(l)); });
        box.querySelectorAll('[data-es-sel]').forEach(function (c) { c.checked = selEst.has(c.dataset.esSel); });
        atualizarLote();
      });
    });
    /* v264: MARCAR TODAS DE UMA VEZ — para quem importou as notas do
       ano inteiro e precisa dizer que já foram enviadas e que não há
       documento para anexar. Vale para o que está na tela. */
    if (box.querySelector('[data-es-lote-semdoc]')) {
      box.querySelector('[data-es-lote-semdoc]').addEventListener('click', function () {
        const alvo = marcadosDe(loteEsteira.semDoc);
        if (!alvo.length) return;
        ERP.app.modal({
          titulo: 'Marcar ' + alvo.length + ' faturamento(s) selecionado(s) como sem documento',
          fecharTxt: 'Cancelar',
          corpo: '<p>Os <b>' + alvo.length + '</b> faturamentos marcados saem da pendência de documento ' +
              '(ficam como "sem doc."). Dá para desfazer um a um, no botão da linha.</p>' +
            '<label for="lt-motivo">Motivo <span class="sub">(vale para todos)</span></label>' +
            '<input id="lt-motivo" placeholder="ex.: notas importadas do portal — sem AF a anexar">',
          acoes: [{ txt: 'Marcar todos', cls: 'btn-aprovar', fn: function () {
            const motivo = U.val('lt-motivo');
            let n = 0; const erros = [];
            alvo.forEach(function (l) {
              const r = S.dispensarDocumentoFaturamento(l.centro, l.competencia, true, motivo);
              if (!(r && r.erro)) selEst.delete(refEst(l));
              if (r && r.erro) erros.push(((l.projeto || {}).curto || l.centro) + ' ' + U.fComp(l.competencia) + ': ' + r.erro);
              else n++;
            });
            ERP.app.fecharModal(); renderEsteira();
            ERP.app.aviso(n + ' marcado(s) como sem documento' + (erros.length ? '. ' + erros.length + ' não: ' + erros[0] : '.'),
              erros.length ? 'erro' : 'ok');
          } }]
        });
      });
    }
    if (box.querySelector('[data-es-lote-env]')) {
      box.querySelector('[data-es-lote-env]').addEventListener('click', function () {
        const alvo = marcadosDe(loteEsteira.aEnviar);
        if (!alvo.length) return;
        ERP.app.modal({
          titulo: 'Marcar ' + alvo.length + ' nota(s) como enviadas ao cliente',
          fecharTxt: 'Cancelar',
          corpo: '<p>As <b>' + alvo.length + '</b> notas marcadas passam a contar como enviadas, com a data de hoje. ' +
              'Dá para desfazer uma a uma, no botão "Enviada" da linha.</p>' +
            '<label for="lt-como">Como foram enviadas <span class="sub">(vale para todas)</span></label>' +
            '<input id="lt-como" placeholder="ex.: enviadas na época pelo portal / e-mail — registro em lote">',
          acoes: [{ txt: 'Marcar todas', cls: 'btn-aprovar', fn: function () {
            const como = U.val('lt-como') || 'marcado em lote';
            let n = 0; const erros = [];
            alvo.forEach(function (l) {
              const r = S.marcarEnvioAoCliente(l.centro, l.competencia, true, como);
              if (!(r && r.erro)) selEst.delete(refEst(l));
              if (r && r.erro) erros.push(((l.projeto || {}).curto || l.centro) + ' ' + U.fComp(l.competencia) + ': ' + r.erro);
              else n++;
            });
            ERP.app.fecharModal(); renderEsteira();
            ERP.app.aviso(n + ' marcada(s) como enviadas' + (erros.length ? '. ' + erros.length + ' não: ' + erros[0] : '.'),
              erros.length ? 'erro' : 'ok');
          } }]
        });
      });
    }
    if (box.querySelector('[data-es-semdoc]')) {
      box.querySelector('[data-es-semdoc]').addEventListener('click', function () {
        fEst.sem_doc = !fEst.sem_doc;
        renderEsteira();
      });
    }
    if (box.querySelector('[data-es-enviar]')) {
      box.querySelector('[data-es-enviar]').addEventListener('click', function () {
        fEst.falta_enviar = !fEst.falta_enviar;
        /* A pergunta é sobre nota JÁ emitida: deixar "esconder os já
           faturados" ligado esvaziaria a lista justamente ao ligar
           este filtro. */
        if (fEst.falta_enviar) { fEst.etapa = ''; }
        renderEsteira();
      });
    }
    if (box.querySelector('[data-es-atraso]')) {
      box.querySelector('[data-es-atraso]').addEventListener('click', function () {
        fEst.anteriores = !fEst.anteriores;
        /* A visão de atraso é de VÁRIOS meses: a etapa escolhida
           para um mês não quer dizer nada aqui. */
        if (fEst.anteriores) fEst.etapa = '';
        renderEsteira();
      });
    }
    if (box.querySelector('[data-es-inativos]')) {
      box.querySelector('[data-es-inativos]').addEventListener('click', function () {
        fEst.inativos = !fEst.inativos;
        renderEsteira();
      });
    }
    box.querySelectorAll('[data-est-exp]').forEach(function (b) {
      b.addEventListener('click', function () {
        const k = this.dataset.estExp;
        expandidos[k] = !expandidos[k];
        renderEsteira();
      });
    });
    box.querySelectorAll('[data-est-val]').forEach(function (inp) {
      const salvar = function () {
        const par = inp.dataset.estVal.split('|');
        const valor = U.parseValor(inp.value);
        const antes = U.parseValor(inp.defaultValue);
        if (Math.abs(valor - antes) < 0.004) return;
        const r = S.editarEstimativaEsteira({ centro: par[0], competencia: par[1], faturamento: valor });
        if (r.erro) { inp.value = U.num(antes); return ERP.app.aviso(r.erro, 'erro'); }
        renderEsteira();
        /* A mensagem dizia "estimativa global do grupo atualizada"
           quando o retorno trouxesse `grupo` — e nunca traz: o valor
           é sempre de um projeto. Dizer "global" onde o valor é de um
           setor era a própria confusão que este campo criava. */
        const g = (D.centro(par[0]) || {}).grupo_faturamento;
        ERP.app.aviso('Valor de ' + U.esc((D.centro(par[0]) || {}).curto || par[0]) +
          ' atualizado para ' + U.brl(valor) + '.' +
          (g ? ' O total do ' + g + ' é a soma dos setores.' : ''), 'ok');
      };
      inp.addEventListener('blur', salvar);
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    });
    box.querySelectorAll('[data-est-glob]').forEach(function (inp) {
      const salvar = function () {
        const par = inp.dataset.estGlob.split('|');
        const valor = U.parseValor(inp.value);
        const antes = U.parseValor(inp.defaultValue);
        if (Math.abs(valor - antes) < 0.004) return;
        const r = S.valorGlobalDoGrupo(par[0], par[1], valor);
        if (r.erro) { inp.value = U.num(antes); return ERP.app.aviso(r.erro, 'erro'); }
        renderEsteira();
        ERP.app.aviso('Valor global do ' + U.esc(par[0]) + ' atualizado para ' + U.brl(valor) + '.', 'ok');
      };
      inp.addEventListener('blur', salvar);
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    });
    box.querySelectorAll('[data-est-conf]').forEach(function (b) {
      b.addEventListener('click', function () { confirmarEAutorizar(this.dataset.estConf); });
    });
    U.el('es-comp').addEventListener('change', function () { fEst.competencia = this.value; renderEsteira(); });
    if (U.el('es-receb')) U.el('es-receb').addEventListener('change', function () { fEst.receb = this.value; renderEsteira(); });
    /* A tela é redesenhada inteira; sem devolver o foco, cada letra
       digitada tiraria o cursor da caixa. */
    const busca = U.el('es-busca');
    if (busca) {
      let espera = null;
      busca.addEventListener('input', function () {
        const v = this.value;
        clearTimeout(espera);
        espera = setTimeout(function () {
          fEst.busca = v;
          renderEsteira();
          const b = U.el('es-busca');
          if (b) { b.focus(); try { b.setSelectionRange(b.value.length, b.value.length); } catch (e) {} }
        }, 180);
      });
    }
    box.querySelectorAll('[data-es-limpa-busca]').forEach(function (b) {
      b.addEventListener('click', function () { fEst.busca = ''; renderEsteira(); });
    });

    box.querySelectorAll('[data-est-aut]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.estAut.split('|');
        const l = S.esteiraFaturamento({ centro: par[0], competencia: par[1] })[0] || {};
        const gr = (D.centro(par[0]) || {}).grupo_faturamento || null;
        const discInicial = S.discriminacaoDaNota(par[0], par[1], gr, '');
        const discPadrao = S.discriminacaoPadrao(par[0], par[1], gr, '');
        ERP.app.modal({
          titulo: 'Autorização do órgão · ' + U.esc((l.projeto || {}).curto || ''),
          fecharTxt: 'Cancelar',
          corpo: '<div class="resumo-linha"><span>Competência</span><span class="v">' + U.fComp(par[1]) + '</span></div>' +
            '<div class="resumo-linha"><span>Valor confirmado</span><span class="v">' + U.brl(l.valor || 0) + '</span></div>' +
            '<div class="ajuda">Registre como o órgão autorizou este valor — ofício, e-mail, ata de ' +
            'medição. Sem isso, faturar é risco de glosa — mas o faturamento <b>não fica parado ' +
            'por causa do protocolo</b>: dá para registrar a autorização agora e preencher o ' +
            'número quando ele chegar, em <b>Ver / editar</b>.</div>' +
            '<div class="row2">' +
              /* O CAMPO VEM PREENCHIDO COM O QUE JÁ ESTÁ GRAVADO.
                 Vinha vazio mesmo numa competência já autorizada:
                 quem reabria não via o número registrado, digitava
                 outro parecido e o sistema recusava dizendo que já
                 estava autorizado por um protocolo que a tela não
                 mostrava. Campo vazio que esconde o valor gravado é
                 convite a divergir dele. */
              '<div><label>Protocolo / referência</label><input id="es-prot" value="' +
                U.esc(l.protocolo || '') + '" placeholder="ex.: Ofício 55/2026 — medição agosto"></div>' +
              '<div><label>Data da autorização</label><input type="date" id="es-data" value="' +
                (l.autorizado_em ? U.dataLocal(l.autorizado_em) : U.hoje()) + '"></div></div>' +
            (l.protocolo
              ? '<div class="ajuda">Já autorizado pelo protocolo <b>' + U.esc(l.protocolo) +
                '</b>. Trocando o número aqui, o anterior fica no histórico deste faturamento.</div>'
              : '') +
            /* Aqui entra o texto que vai na DISCRIMINAÇÃO da nota, e
               às vezes é longo: competência, ofício, medição, relação
               de plantões. Campo de uma linha não servia — e, vazio,
               não dizia que o sistema escreveria um texto no lugar. */
            '<label>Discriminação — o texto que vai na NF</label>' +
            '<textarea id="es-obs" rows="5">' + U.esc(discInicial) + '</textarea>' +
            avisoTextoAnterior(par[0], par[1], gr, discInicial),
          acoes: [{ txt: 'Registrar autorização', cls: 'btn-aprovar', fn: function () {
            const escrito = U.val('es-obs').trim();
            const intocado = escrito === String(discInicial).trim();
            const eraDoSistema = String(discInicial).trim() === String(discPadrao).trim();
            const r = S.autorizarFaturamento(par[0], par[1], { protocolo: U.val('es-prot'),
              data: U.val('es-data') });
            if (ERP.app.erroDoRetorno(r)) return;
            S.definirDiscriminacao(par[0], par[1], intocado && eraDoSistema ? '' : escrito);
            ERP.app.fecharModal(); renderEsteira(); atualizarAlertaFat();
            ERP.app.aviso('Autorização registrada — já liberado para o RPS em lote.', 'ok');
          } }]
        });
      });
    });

    box.querySelectorAll('[data-est-lib]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.estLib.split('|');
        const liberar = function (forcar) {
          const r = S.liberarFaturamento(par[0], par[1], { forcar: forcar, observacao: '' });
          if (r.erro && r.divergencia && !forcar) {
            return ERP.app.modal({
              titulo: 'O valor mudou depois da autorização',
              fecharTxt: 'Voltar',
              corpo: '<div class="ajuda erro">' + U.esc(r.erro) + '</div>',
              acoes: [{ txt: 'Liberar assim mesmo', cls: 'btn-cancelar', fn: function () {
                ERP.app.fecharModal(); liberar(true); } }]
            });
          }
          if (ERP.app.erroDoRetorno(r)) return;
          renderEsteira(); atualizarAlertaFat();
          ERP.app.aviso('Liberado para faturar.', 'ok');
        };
        liberar(false);
      });
    });

    /* NÃO TEM FATURAMENTO: pede o motivo e marca a competência.
       O motivo não é burocracia — é o que, três meses depois,
       distingue "foi decidido" de "ninguém fez". */
    box.querySelectorAll('[data-est-semfat]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.estSemfat.split('|');
        const l = S.esteiraFaturamento({ competencia: par[1] })
          .find(function (x) { return (x.centro === par[0]) || (x.eh_grupo && x.centro === par[0]); });
        /* Grupo de nota única: a decisão vale para as especialidades
           todas, senão a nota do grupo continuaria sendo cobrada. */
        const centros = (l && l.eh_grupo && l.especialidades)
          ? l.especialidades.map(function (e) { return e.centro; })
          : [par[0]];
        marcarSemFaturamento(centros, par[1],
          l ? (l.projeto.curto || l.projeto.nome) : par[0], function () {
            renderEsteira(); atualizarAlertaFat(); ERP.app.atualizarContadores();
          });
      });
    });
    box.querySelectorAll('[data-est-voltafat]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.estVoltafat.split('|');
        const r = S.marcarPrevisoes(par[1], 'estimada', par[0]);
        if (ERP.app.erroDoRetorno(r)) return;
        renderEsteira(); atualizarAlertaFat(); ERP.app.atualizarContadores();
        ERP.app.aviso('Competência reaberta: o projeto volta a faturar.', 'ok');
      });
    });
    box.querySelectorAll('[data-est-des]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.estDes.split('|');
        /* O BOTÃO DIZ O QUE VAI TIRAR, ANTES DE SER CLICADO.

           Ele agora volta até previsto de uma vez; uma janela que
           só pedisse "motivo" esconderia que a autorização e a
           confirmação do valor saem junto com a liberação. */
        const fora = S.oQueDesfazer(par[1], par[2]) || [];
        ERP.app.modal({
          titulo: 'Voltar este faturamento para previsto',
          fecharTxt: 'Voltar',
          corpo:
            (fora.length
              ? '<div class="aviso" style="margin-bottom:10px">Sai: <b>' + U.esc(fora.join(', ')) +
                '</b>. O faturamento volta para <b>previsto</b> e pode ser editado de novo.</div>'
              : '<div class="aviso" style="margin-bottom:10px">Este faturamento já está em previsto.</div>') +
            '<div class="ajuda">Nada do que foi incluído se perde: o valor, o protocolo da autorização, ' +
            'os documentos anexados e a discriminação continuam gravados. O que sai são os carimbos ' +
            'das etapas, que são o que impede a edição.</div>' +
            '<label style="margin-top:10px">Motivo *</label>' +
            '<input id="es-motivo" placeholder="ex.: órgão pediu revisão da medição">',
          acoes: [{ txt: 'Voltar para previsto', cls: 'btn-cancelar', fn: function () {
            const r = S.desfazerEtapaFaturamento(par[1], par[2], par[0], U.val('es-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); renderEsteira(); atualizarAlertaFat();
            ERP.app.aviso('Voltou para previsto — desfeito: ' +
              (r.desfeitas || []).join(', ') + '.', 'ok');
          } }]
        });
      });
    });
  }

  /* Nota única do grupo: um documento, rateado entre os projetos na
     proporção do que cada um confirmou na produtividade. */
  function notaDoGrupo(grupo) {
    const base = S.baseDoGrupo(grupo, covComp);
    const previa = S.ratearNoGrupo(grupo, covComp, base.total_confirmado || base.total_previsto);
    ERP.app.modal({
      titulo: 'Nota única · ' + grupo + ' · ' + U.fComp(covComp),
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">' + base.confirmados + ' de ' + base.projetos + ' projeto(s) com produtividade ' +
          'confirmada. O valor da nota é rateado entre eles na proporção do confirmado — cada especialidade ' +
          'fica com a sua parte no resultado.</div>' +
        (base.completo ? '' : '<div class="ajuda erro">Ainda faltam projetos confirmar o fechamento. ' +
          'Dá pra emitir assim mesmo, mas a base fica incompleta.</div>') +
        '<table class="parcelas"><thead><tr><th>Projeto</th><th class="num">Base</th>' +
          '<th class="num">Parte da nota</th></tr></thead><tbody>' +
          base.itens.map(function (i) {
            const p = previa.find(function (x) { return x.centro === i.centro; });
            return '<tr><td class="desc">' + U.esc((i.projeto || {}).curto || '') +
                '<div class="sub">' + U.esc(i.etapa) + '</div></td>' +
              '<td class="num">' + U.brl(i.confirmado !== null ? i.confirmado : i.previsto) + '</td>' +
              '<td class="num">' + (p ? U.brl(p.valor) : '—') + '</td></tr>';
          }).join('') + '</tbody></table>' +
        '<div class="row3" style="margin-top:8px">' +
          '<div><label>Número da NF *</label><input id="ng-num"></div>' +
          '<div><label>Valor total (R$) *</label><input class="num" id="ng-valor" inputmode="decimal" value="' +
            U.num(base.total_confirmado || base.total_previsto) + '"></div>' +
          '<div><label>Emissão</label><input type="date" id="ng-emissao" value="' + U.hoje() + '"></div>' +
        '</div>' +
        '<label>Vencimento</label><input type="date" id="ng-venc">',
      acoes: [{ txt: 'Lançar nota única', cls: 'btn-aprovar', fn: function () {
        const r = S.faturarGrupo({ grupo: grupo, competencia: covComp, numero: U.val('ng-num'),
          valor: U.parseValor(U.val('ng-valor')), emissao: U.val('ng-emissao'), vencimento: U.val('ng-venc') });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); renderCobertura(); atualizarAlertaFat();
        ERP.app.aviso('Nota única lançada e rateada entre ' + r.partes.length + ' projeto(s).', 'ok');
      } }]
    });
  }

  /* ── fatura de locação (sem NF) ─────────────────────────
     Contrato de locação em que o cliente não exige NF: o faturamento
     sai por fatura. Dá pra emitir aqui ou anexar a fatura que já foi
     feita por fora.

     v319: a tabela é a do modelo que a HJM manda aos clientes — item,
     especificação, quantidade, marca, unidade, valor unitário e total,
     com seções ("Aditivo I") e subtotal de cada uma. Os itens vêm
     sugeridos do Ativo (o que está alocado no projeto), da última
     fatura e do cadastro do projeto; quem fatura muda, tira e inclui
     (do Ativo, do estoque ou em branco). */
  let fatSel = { centro: '', comp: U.mesAtual(), itens: [], arquivo: null, doc: null };

  const ultimoDiaDoMes = function (comp) {
    const p = String(comp || '').split('-').map(Number);
    if (!p[0] || !p[1]) return '';
    const d = new Date(Date.UTC(p[0], p[1], 0));
    return d.toISOString().slice(0, 10);
  };
  function docPadraoFatura(centro, comp) {
    const c = D.centro(centro) || {};
    const ult = S.ultimaFaturaDoProjeto(centro);
    const ant = (ult && ult.fatura_doc) || {};
    const emp = D.empresaPor(S.empresaEmissora(centro, comp)) || {};
    const bancos = D.bancos.filter(function (b) { return b.ativo !== false && (!b.empresa || b.empresa === emp.id); });
    const pz = S.prazoDe(centro, (D.clienteDoCentro(centro) || {}).documento) || {};
    const hoje = U.hoje();
    return {
      numero: S.proximoNumeroFatura(centro, hoje),
      emissao: hoje,
      vencimento: S.dataPrevista(comp, pz.dias) || '',
      periodo_ini: comp ? comp + '-01' : '',
      periodo_fim: ultimoDiaDoMes(comp),
      local: ant.local || 'Rio de Janeiro',
      banco: (ant.banco && bancos.some(function (b) { return b.id === ant.banco; })) ? ant.banco : ((bancos[0] || {}).id || ''),
      _emp: emp.id, _c: c.id
    };
  }
  function carregarSugestao() {
    const sug = S.sugestaoItensFatura(fatSel.centro);
    fatSel.itens = sug.itens;
    fatSel.sugestao = sug;
    fatSel.centroCarregado = fatSel.centro;
  }

  function renderFatura() {
    const box = U.el('fa-aba-fatura');
    const projetos = D.centros.filter(function (c) { return c.ativo && c.tipo === 'projeto' && noSub(c.id); })
      .sort(function (a, b) { return String(a.curto || a.nome).localeCompare(String(b.curto || b.nome)); });
    if (!fatSel.centro) {
      const loc = projetos.find(function (c) { return S.clienteSoFatura(c.id); }) ||
        projetos.find(function (c) { return c.tipo_servico === 'locacao'; });
      fatSel.centro = loc ? loc.id : (projetos[0] || {}).id || '';
    }
    const c = D.centro(fatSel.centro) || {};
    if (fatSel.centroCarregado !== fatSel.centro) carregarSugestao();
    if (!fatSel.doc || fatSel.doc._c !== fatSel.centro || fatSel.doc._comp !== fatSel.comp) {
      fatSel.doc = docPadraoFatura(fatSel.centro, fatSel.comp);
      fatSel.doc._comp = fatSel.comp;
    }
    const doc = fatSel.doc;
    const cli = D.clienteDoCentro(fatSel.centro) || {};
    const dc = S.documentoCobrancaDe(fatSel.centro);
    const emp = D.empresaPor(S.empresaEmissora(fatSel.centro, fatSel.comp)) || {};
    const bancos = D.bancos.filter(function (b) { return b.ativo !== false && (!b.empresa || b.empresa === emp.id); });
    const totalDe = function (lista) {
      return Math.round(lista.reduce(function (a, i) { return a + (i.qtd || 0) * (i.valor_unit || 0); }, 0) * 100) / 100;
    };
    const total = totalDe(fatSel.itens);
    const jaTem = S.contasReceber().filter(function (r) {
      return r.centro === fatSel.centro && r.competencia === fatSel.comp &&
        ['nota', 'fatura'].indexOf(r.origem) > -1 && r.status !== 'cancelado';
    });
    const sug = fatSel.sugestao || { ativos: 0 };
    const nAtivo = fatSel.itens.filter(function (i) { return i.origem === 'ativo'; }).length;
    const nAnt = fatSel.itens.filter(function (i) { return i.origem === 'fatura_anterior'; }).length;
    const nCad = fatSel.itens.filter(function (i) { return i.origem === 'cadastro'; }).length;
    const ORIG = { ativo: 'Ativo', fatura_anterior: 'fatura anterior', cadastro: 'cadastro do projeto', estoque: 'estoque', manual: 'incluído' };
    const secoes = [];
    fatSel.itens.forEach(function (i) { if (i.secao && secoes.indexOf(i.secao) < 0) secoes.push(i.secao); });

    /* opções para incluir: o Ativo inteiro (de qualquer projeto) e os produtos do estoque */
    const opcoesIncluir = '<option value="">Incluir item…</option>' +
      '<option value="branco">— linha em branco —</option>' +
      S.ativos().filter(function (a) { return a.status !== 'devolucao'; })
        .map(function (a) {
          const pj = a.projeto ? (D.centro(a.projeto) || {}).curto : '';
          return '<option value="at:' + a.id + '">Ativo · ' + U.esc(a.descricao) + (a.marca ? ' · ' + U.esc(a.marca) : '') +
            (a.qtd > 1 ? ' · ' + U.num(a.qtd) + ' un.' : '') + (pj ? ' · ' + U.esc(pj) : '') + '</option>';
        }).join('') +
      (D.produtos || []).filter(function (p) { return p.ativo !== false; }).map(function (p) {
        return '<option value="pr:' + p.id + '">Estoque · ' + U.esc(p.descricao) + (p.unidade ? ' · ' + U.esc(p.unidade) : '') + '</option>';
      }).join('');

    let n = 0;
    const linhasTabela = fatSel.itens.map(function (i, idx) {
      n++;
      const menos = i.qtd_contratada !== undefined && i.qtd < i.qtd_contratada;
      const vt = Math.round((i.qtd || 0) * (i.valor_unit || 0) * 100) / 100;
      return '<tr>' +
        '<td class="num sub">' + n + '</td>' +
        '<td><input data-fi="secao|' + idx + '" list="fi-secoes" value="' + U.esc(i.secao || '') + '" placeholder="contrato" style="width:90px"></td>' +
        '<td><input data-fi="descricao|' + idx + '" value="' + U.esc(i.descricao || '') + '" style="min-width:220px">' +
          '<div class="sub">' + U.esc(ORIG[i.origem] || '') + ((i.ativo_ids || []).length ? ' · ' + i.ativo_ids.length + ' ativo(s)' : '') + '</div></td>' +
        '<td><input data-fi="marca|' + idx + '" value="' + U.esc(i.marca || '') + '" style="width:130px"></td>' +
        '<td><input data-fi="unidade|' + idx + '" value="' + U.esc(i.unidade || 'UNIDADE') + '" style="width:80px"></td>' +
        '<td><input class="num" data-fi="qtd|' + idx + '" inputmode="decimal" value="' + U.num(i.qtd || 0) + '" style="width:60px"></td>' +
        '<td><input class="num" data-fi="valor_unit|' + idx + '" inputmode="decimal" value="' + U.num(i.valor_unit || 0) + '" style="width:100px"></td>' +
        '<td class="num">' + (vt ? U.brl(vt) : '—') + '</td>' +
        '<td><input data-fi="observacao|' + idx + '" placeholder="' + (menos ? 'por que reduziu?' : '—') + '" value="' +
          U.esc(i.observacao || '') + '"' + (menos ? ' style="border-color:var(--red)"' : '') + '></td>' +
        '<td><button class="btn-sm" data-fi-tirar="' + idx + '" title="tirar este item da fatura">✕</button></td></tr>';
    }).join('');
    const subtotais = (function () {
      const grupos = [];
      fatSel.itens.forEach(function (i) {
        const k = i.secao || '';
        let g = grupos.find(function (x) { return x.k === k; });
        if (!g) { g = { k: k, itens: [] }; grupos.push(g); }
        g.itens.push(i);
      });
      if (grupos.length < 2) return '';
      return grupos.map(function (g) {
        return '<tr><td colspan="7" class="sub">Subtotal ' + U.esc(g.k || 'contrato') + '</td><td class="num">' +
          U.brl(totalDe(g.itens)) + '</td><td colspan="2"></td></tr>';
      }).join('');
    })();

    box.innerHTML =
      '<h2>Fatura de locação<span class="sub">para contrato em que não se emite NF</span></h2>' +
      '<div class="filtros">' +
        '<div class="f"><label for="fa-fat-proj">Projeto</label><select id="fa-fat-proj">' +
          projetos.map(function (x) {
            return '<option value="' + x.id + '"' + (x.id === fatSel.centro ? ' selected' : '') + '>' +
              U.esc(x.curto || x.nome) + (S.clienteSoFatura(x.id) ? '' : x.tipo_servico === 'locacao' ? ' (emite NF)' : ' (não é locação)') + '</option>';
          }).join('') + '</select></div>' +
        '<div class="f"><label for="fa-fat-comp">Competência</label><input type="month" id="fa-fat-comp" value="' + fatSel.comp + '"></div>' +
      '</div>' +
      (fatSel.centro
        ? '<div class="resumo-linha"><span>Emitido por</span><span class="v">' +
            U.esc(emp.apelido || '—') + ' <span class="sub">' + U.esc(emp.cnpj || '') + ' · ' +
            U.esc(S.origemDaEmpresaEmissora(fatSel.centro, fatSel.comp)) + '</span></span></div>' +
          '<div class="resumo-linha"><span>Locatária</span><span class="v">' + U.esc(cli.nome || '—') +
            ' <span class="sub">' + U.esc(cli.documento || '') + '</span></span></div>' +
          '<div class="resumo-linha"><span>Documento de cobrança</span><span class="v">' +
            (dc.so_fatura ? 'só fatura' : '<span class="erro">nota fiscal</span>') +
            ' <span class="sub">' + (dc.origem === 'projeto' ? 'definido no projeto' : 'do cadastro do cliente') + '</span></span></div>'
        : '') +
      (!dc.so_fatura && fatSel.centro ? '<div class="ajuda erro">Este projeto está como <b>nota fiscal</b>. Se ele é cobrado só por fatura, ' +
        'marque em Cadastros › Projetos › Documento de cobrança: "Só fatura".</div>' : '') +
      (jaTem.length ? '<div class="ajuda erro">Este projeto já tem ' + jaTem.length +
        ' documento(s) de faturamento em ' + U.fComp(fatSel.comp) + ' (' +
        jaTem.map(function (r) { return U.esc(r.numero); }).join(', ') + ').</div>' : '') +
      '<h2 style="font-size:12px;margin:14px 0 6px">Dados do documento</h2>' +
      '<div class="row3">' +
        '<div><label for="fd-numero">Fatura nº</label><input id="fd-numero" value="' + U.esc(doc.numero) + '"></div>' +
        '<div><label for="fd-emissao">Emissão</label><input type="date" id="fd-emissao" value="' + doc.emissao + '"></div>' +
        '<div><label for="fd-venc">Vencimento</label><input type="date" id="fd-venc" value="' + doc.vencimento + '"></div>' +
      '</div>' +
      '<div class="row3">' +
        '<div><label for="fd-ini">Equipamentos locados de</label><input type="date" id="fd-ini" value="' + doc.periodo_ini + '"></div>' +
        '<div><label for="fd-fim">até</label><input type="date" id="fd-fim" value="' + doc.periodo_fim + '"></div>' +
        '<div><label for="fd-local">Local (assinatura)</label><input id="fd-local" value="' + U.esc(doc.local) + '"></div>' +
      '</div>' +
      '<label for="fd-banco">Conta para pagamento</label><select id="fd-banco">' +
        (bancos.length ? '' : '<option value="">— nenhuma conta da empresa emissora cadastrada —</option>') +
        bancos.map(function (b) {
          return '<option value="' + b.id + '"' + (b.id === doc.banco ? ' selected' : '') + '>' + U.esc(textoPagamento(b, emp)) + '</option>';
        }).join('') + '</select>' +
      '<h2 style="font-size:12px;margin:14px 0 6px">Itens</h2>' +
      '<div class="ajuda">' +
        (fatSel.itens.length
          ? 'Sugerido de ' + [nAtivo ? nAtivo + ' item(ns) do Ativo alocado(s) no projeto' : '',
              nAnt ? nAnt + ' da fatura anterior' + (sug.ultima ? ' (' + U.esc(sug.ultima.numero) + ' · ' + U.fComp(sug.ultima.competencia) + ')' : '') : '',
              nCad ? nCad + ' do cadastro do projeto' : ''].filter(Boolean).join(', ') + '. Mude o que precisar, tire ou inclua itens. '
          : '') +
        (!sug.ativos ? 'Nenhum equipamento do Ativo está neste projeto: em <b>Ativos</b>, use <b>Movimentar</b> com destino neste projeto ' +
          'e a fatura passa a vir com eles. ' : '') +
        'Para separar um aditivo, escreva a seção (ex.: "Aditivo I") nos itens dele: o PDF dá o subtotal de cada uma.</div>' +
      '<datalist id="fi-secoes">' + secoes.concat(['Aditivo I', 'Aditivo II']).filter(function (v, i, a) { return a.indexOf(v) === i; })
        .map(function (v) { return '<option value="' + U.esc(v) + '">'; }).join('') + '</datalist>' +
      '<div style="overflow-x:auto"><table class="parcelas"><thead><tr><th class="num">Item</th><th>Seção</th><th>Especificação</th><th>Marca</th>' +
        '<th>Unidade</th><th class="num">Quant.</th><th class="num">Valor unit.</th><th class="num">Valor total</th>' +
        '<th>Observação (se reduziu)</th><th></th></tr></thead><tbody>' +
        linhasTabela + subtotais +
        '<tr><td colspan="7"><b>Total da fatura</b></td><td class="num"><b>' + U.brl(total) + '</b></td><td colspan="2"></td></tr>' +
      '</tbody></table></div>' +
      '<div class="filtros" style="margin-top:6px"><div class="f" style="min-width:320px"><label for="fi-incluir">Incluir</label>' +
        '<select id="fi-incluir">' + opcoesIncluir + '</select></div>' +
        '<div class="f"><label>&nbsp;</label><button class="btn-sm" id="fi-recarregar" title="desfaz as mudanças e volta à sugestão">Voltar à sugestão</button></div></div>' +
      '<label style="margin-top:10px" for="fa-fat-obs">Observação da fatura</label><input id="fa-fat-obs" placeholder="opcional — sai no documento">' +
      '<div class="ap-acoes" style="margin-top:10px">' +
        '<button class="btn-sm" id="fa-fat-ver"' + (total > 0 ? '' : ' disabled') + '>Ver PDF antes de emitir</button>' +
        '<button class="btn-linha" id="fa-fat-emitir"' + (total > 0 ? '' : ' disabled') + '>Emitir fatura e lançar no a receber</button>' +
        '<button class="btn-sm" id="fa-fat-anexar">Anexar fatura já existente</button>' +
      '</div>' +
      '<input type="file" id="fa-fat-arq" accept=".pdf,.jpg,.jpeg,.png" style="display:none">';

    const lerDoc = function () {
      doc.numero = U.val('fd-numero').trim(); doc.emissao = U.val('fd-emissao'); doc.vencimento = U.val('fd-venc');
      doc.periodo_ini = U.val('fd-ini'); doc.periodo_fim = U.val('fd-fim'); doc.local = U.val('fd-local').trim();
      doc.banco = U.val('fd-banco');
    };
    ['fd-numero', 'fd-emissao', 'fd-venc', 'fd-ini', 'fd-fim', 'fd-local', 'fd-banco'].forEach(function (id) {
      U.el(id).addEventListener('change', lerDoc);
    });
    U.el('fd-emissao').addEventListener('change', function () {
      /* a data da emissão é o começo do número: muda junto, se ninguém mexeu nele */
      const sugeridoAntes = S.proximoNumeroFatura(fatSel.centro, doc._emissaoNum || U.hoje());
      if (!doc.numero || doc.numero === sugeridoAntes) {
        doc.numero = S.proximoNumeroFatura(fatSel.centro, this.value);
        U.el('fd-numero').value = doc.numero;
      }
      doc._emissaoNum = this.value;
    });
    U.el('fa-fat-proj').addEventListener('change', function () { fatSel.centro = this.value; renderFatura(); });
    U.el('fa-fat-comp').addEventListener('change', function () { fatSel.comp = this.value; renderFatura(); });
    box.querySelectorAll('[data-fi]').forEach(function (inp) {
      const par = inp.dataset.fi.split('|');
      const campo = par[0], idx = +par[1];
      const numerico = campo === 'qtd' || campo === 'valor_unit';
      inp.addEventListener(numerico ? 'change' : 'input', function () {
        fatSel.itens[idx][campo] = numerico ? U.parseValor(this.value) : this.value;
        if (numerico || campo === 'secao') { lerDoc(); renderFatura(); }
      });
      if (campo === 'secao') inp.addEventListener('change', function () { lerDoc(); renderFatura(); });
    });
    box.querySelectorAll('[data-fi-tirar]').forEach(function (b) {
      b.addEventListener('click', function () { lerDoc(); fatSel.itens.splice(+this.dataset.fiTirar, 1); renderFatura(); });
    });
    U.el('fi-incluir').addEventListener('change', function () {
      const v = this.value;
      if (!v) return;
      lerDoc();
      const secaoAtual = (fatSel.itens[fatSel.itens.length - 1] || {}).secao || '';
      if (v === 'branco') {
        fatSel.itens.push({ descricao: '', marca: '', unidade: 'UNIDADE', qtd: 1, valor_unit: 0, secao: secaoAtual, observacao: '', ativo_ids: [], origem: 'manual' });
      } else if (v.indexOf('at:') === 0) {
        const a = S.ativo(v.slice(3)) || {};
        const qtd = Number(a.qtd) || 1;
        const ant = S.sugestaoItensFatura(fatSel.centro).itens.find(function (i) {
          return String(i.descricao).toUpperCase() === String(a.descricao || '').replace(/\s*\(\d+\s+de\s+\d+\)\s*$/i, '').toUpperCase() && i.valor_unit > 0;
        });
        fatSel.itens.push({ descricao: String(a.descricao || '').replace(/\s*\(\d+\s+de\s+\d+\)\s*$/i, ''), marca: a.marca || '',
          unidade: 'UNIDADE', qtd: qtd, qtd_contratada: qtd,
          valor_unit: a.valor_locacao > 0 ? Math.round(a.valor_locacao / qtd * 100) / 100 : (ant ? ant.valor_unit : 0),
          secao: secaoAtual, observacao: '', ativo_ids: [a.id], origem: 'ativo' });
      } else if (v.indexOf('pr:') === 0) {
        const p = (D.produtos || []).find(function (x) { return x.id === v.slice(3); }) || {};
        fatSel.itens.push({ descricao: p.descricao || '', marca: '', unidade: (p.unidade || 'UNIDADE').toUpperCase(), qtd: 1,
          valor_unit: 0, secao: secaoAtual, observacao: '', ativo_ids: [], origem: 'estoque' });
      }
      renderFatura();
    });
    U.el('fi-recarregar').addEventListener('click', function () { lerDoc(); carregarSugestao(); renderFatura(); });
    U.el('fa-fat-ver').addEventListener('click', function () {
      lerDoc();
      const prev = montarReceberDaTela();
      if (prev) pdfFatura(prev, { previa: true });
    });
    U.el('fa-fat-emitir').addEventListener('click', function () { lerDoc(); emitir(null); });
    U.el('fa-fat-anexar').addEventListener('click', function () { U.el('fa-fat-arq').click(); });
    U.el('fa-fat-arq').addEventListener('change', function (e) {
      const arq = e.target.files && e.target.files[0];
      if (!arq) return;
      const fr = new FileReader();
      fr.onload = function () { perguntarDadosDoAnexo({ nome: arq.name, dados: fr.result }); };
      fr.readAsDataURL(arq);
    });

    function docParaGravar() {
      return { periodo_ini: doc.periodo_ini, periodo_fim: doc.periodo_fim, local: doc.local, banco: doc.banco };
    }
    /* o que a tela vai gerar, com a cara do recebível — para a prévia */
    function montarReceberDaTela() {
      const itens = fatSel.itens.filter(function (i) { return String(i.descricao || '').trim(); }).map(function (i) {
        return Object.assign({}, i, { valor: Math.round((i.qtd || 0) * (i.valor_unit || 0) * 100) / 100 });
      });
      return { numero: doc.numero || S.proximoNumeroFatura(fatSel.centro, doc.emissao), emissao: doc.emissao,
        vencimento: doc.vencimento, competencia: fatSel.comp, centro: fatSel.centro,
        empresa: S.empresaEmissora(fatSel.centro, fatSel.comp), cliente_nome: cli.nome || '', cliente_doc: cli.documento || '',
        valor_bruto: totalDe(itens), itens_fatura: itens, observacao: U.val('fa-fat-obs'), fatura_doc: docParaGravar() };
    }

    /* Fatura feita por fora: o arquivo não diz número, valor nem data —
       antes o anexo entrava com o valor do contrato cheio. */
    function perguntarDadosDoAnexo(arquivo) {
      ERP.app.modal({
        titulo: 'Anexar fatura já existente',
        fecharTxt: 'Cancelar',
        corpo: '<div class="ajuda">Arquivo: <b>' + U.esc(arquivo.nome) + '</b>. ' +
            'Informe os dados do documento — é o que vai pro contas a receber.</div>' +
          '<div class="row3">' +
            '<div><label>Número da fatura *</label><input id="fa-anx-num"></div>' +
            '<div><label>Valor (R$) *</label><input class="num" id="fa-anx-valor" inputmode="decimal"></div>' +
            '<div><label>Emissão *</label><input type="date" id="fa-anx-data" value="' + U.hoje() + '"></div>' +
          '</div>' +
          '<label>Vencimento</label><input type="date" id="fa-anx-venc">',
        acoes: [{ txt: 'Anexar e lançar', cls: 'btn-aprovar', fn: function () {
          emitir(arquivo, { numero: U.val('fa-anx-num'), valor_anexo: U.parseValor(U.val('fa-anx-valor')),
            emissao: U.val('fa-anx-data'), vencimento: U.val('fa-anx-venc') });
        } }]
      });
    }

    function emitir(arquivo, dadosAnexo) {
      if (!arquivo) {
        const semObs = fatSel.itens.filter(function (i) {
          return i.qtd_contratada !== undefined && i.qtd < i.qtd_contratada && !String(i.observacao || '').trim();
        });
        if (semObs.length) {
          return ERP.app.aviso('Explique na observação por que "' + semObs[0].descricao + '" está com quantidade menor que a sugerida.', 'erro');
        }
        if (!doc.vencimento) return ERP.app.aviso('Informe o vencimento — ele sai no documento.', 'erro');
      }
      const r = S.emitirFatura(Object.assign({
        centro: fatSel.centro, competencia: fatSel.comp, itens: fatSel.itens,
        observacao: U.val('fa-fat-obs'), arquivo: arquivo
      }, arquivo ? {} : { numero: doc.numero, emissao: doc.emissao, vencimento: doc.vencimento, fatura_doc: docParaGravar() },
      dadosAnexo || {}));
      if (ERP.app.erroDoRetorno(r)) return;
      if (arquivo) ERP.app.fecharModal();
      if (!arquivo) pdfFatura(r.receber);
      ERP.contas.render();
      ERP.app.atualizarContadores();
      fatSel.centroCarregado = null;
      fatSel.doc = null;
      renderFatura();
      ERP.app.aviso((arquivo ? 'Fatura anexada' : 'Fatura ' + r.receber.numero + ' emitida') +
        ' e lançada no contas a receber (' + U.brl(r.receber.valor_bruto) + ').', 'ok');
    }
  }

  /* "Pix pelo CNPJ 34.958.609/0001-90 | Bradesco | Agência 1785 | Conta corrente 39464-5" */
  function textoPagamento(b, emp) {
    if (!b) return '';
    const nomeB = (S.CODIGO_BANCO || {})[String(b.banco || '').replace(/\D/g, '').padStart(3, '0')] || b.apelido || '';
    const semZero = function (v) { return String(v || '').replace(/^0+(?=\d)/, ''); };
    const cnpj = (emp && emp.cnpj) || (b.cnpj ? U.cnpj ? U.cnpj(b.cnpj) : b.cnpj : '');
    return [cnpj ? 'Pix pelo CNPJ ' + cnpj : '', nomeB,
      b.agencia ? 'Agência ' + semZero(b.agencia) : '',
      b.conta ? 'Conta corrente ' + semZero(b.conta) + (b.conta_dv ? '-' + b.conta_dv : '') : ''].filter(Boolean).join('  |  ');
  }

  /* Nome da empresa como ela escreve nos documentos: o cadastro guarda
     a razão social da Receita (maiúscula, sem acento). */
  function nomeNoDocumento(emp) {
    if (emp && emp.nome_documento) return emp.nome_documento;
    if (/^34\.?958\.?609/.test((emp && emp.cnpj) || '')) return 'HJM Dom Pedro Gestão e Serviços em Saúde Ltda.';
    return (emp && emp.nome) || '';
  }

  const MESES_EXT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const dataExtenso = function (iso) {
    const p = String(iso || '').split('-').map(Number);
    return p[2] ? p[2] + ' de ' + MESES_EXT[p[1] - 1] + ' de ' + p[0] : '';
  };
  const compExtenso = function (comp) {
    const p = String(comp || '').split('-').map(Number);
    return p[1] ? MESES_EXT[p[1] - 1] + ' de ' + p[0] : '';
  };

  /* PDF DA FATURA, no modelo que a HJM manda aos clientes: faixa azul
     com o logotipo, locadora e locatária, período, a tabela com seções
     e subtotais, o valor e o vencimento em destaque e a conta para
     pagamento. */
  function pdfFatura(r, opcoes) {
    opcoes = opcoes || {};
    const emp = D.empresaPor(r.empresa) || D.empresa || {};
    const fd = r.fatura_doc || {};
    const banco = D.bancos.find(function (b) { return b.id === fd.banco; }) || null;
    const d = ERP.pdf.doc({ orientacao: 'retrato', margem: 34 });
    const x0 = d.margem, x1 = d.largura - d.margem;
    const AZUL = (ERP.logoHjm && ERP.logoHjm.faixa) || [0.051, 0.188, 0.267];
    const CAB = [0.184, 0.443, 0.588];     // cabeçalho da tabela
    const LINHA = [0.851, 0.918, 0.957];   // linhas da tabela
    const SUB = [0.722, 0.835, 0.902];     // linhas de total
    const CAIXA = [0.925, 0.945, 0.961];   // caixa do valor
    let y = 0;
    const faixa = function () {
      d.retangulo(0, 0, d.largura, 74, { cor: AZUL, borda: false });
      if (ERP.logoHjm && ERP.logoHjm.jpeg) {
        const h = 36, w = h * ERP.logoHjm.largura / ERP.logoHjm.altura;
        d.imagemJpeg(x0 + 4, 19, w, h, ERP.logoHjm);
      } else {
        d.texto(x0 + 4, 44, nomeNoDocumento(emp), { tam: 13, negrito: true, cor: [1, 1, 1] });
      }
      d.texto(x1, 34, 'CNPJ: ' + (emp.cnpj || ''), { tam: 8.5, alinhar: 'direita', cor: [1, 1, 1] });
      if (emp.matriz !== false && /^34\.?958\.?609\/?0001/.test(emp.cnpj || '')) {
        d.texto(x1, 45, 'CONTATO: 800 522 1002', { tam: 8.5, negrito: true, alinhar: 'direita', cor: [1, 1, 1] });
        d.texto(x1, 55, 'Alameda Itapecuru, 645, Alphaville Barueri/SP', { tam: 6.5, alinhar: 'direita', cor: [0.553, 0.776, 0.247] });
      }
    };
    faixa();
    y = 108;
    if (opcoes.previa) d.textoGirado(d.largura / 2, d.altura / 2, 'PRÉVIA — NÃO EMITIDA', { tam: 46, angulo: 35, cinza: 0.88, negrito: true });
    d.texto(x0, y, 'Fatura de locação de equipamentos', { tam: 19, negrito: true }); y += 18;
    d.texto(x0, y, 'Fatura nº ' + (r.numero || ''), { tam: 10.5, negrito: true });
    d.texto(x1, y, 'Competência de ' + compExtenso(r.competencia), { tam: 10.5, alinhar: 'direita' }); y += 26;
    d.texto(x0, y, 'LOCADORA', { tam: 9.5, negrito: true }); y += 13;
    d.texto(x0, y, nomeNoDocumento(emp) + '  |  CNPJ ' + (emp.cnpj || ''), { tam: 9.5 }); y += 20;
    d.texto(x0, y, 'LOCATÁRIA', { tam: 9.5, negrito: true }); y += 13;
    d.texto(x0, y, r.cliente_nome || '', { tam: 9.5, largura: x1 - x0 }); y += 12;
    if (r.cliente_doc) { d.texto(x0, y, 'CNPJ ' + (U.cnpj ? U.cnpj(r.cliente_doc) : r.cliente_doc), { tam: 9.5 }); y += 12; }
    y += 12;
    if (fd.periodo_ini && fd.periodo_fim) {
      d.texto(x0, y, 'Equipamentos locados de ' + U.fData(fd.periodo_ini) + ' a ' + U.fData(fd.periodo_fim), { tam: 10.5, negrito: true });
      y += 12;
    }

    /* colunas: item, especificação, quant, marca, unidade, valor unit., valor total */
    const W = x1 - x0;
    const col = [0.04, 0.375, 0.05, 0.225, 0.07, 0.115, 0.125].map(function (f) { return f * W; });
    const xs = [x0];
    col.forEach(function (w, i) { xs.push(xs[i] + w); });
    const ALT = 11;
    const cabecalho = function () {
      d.retangulo(x0, y, W, ALT + 2, { cor: CAB, borda: false });
      const t = ['ITEM', 'ESPECIFICAÇÃO', 'QUANT', 'MARCA', 'UNIDADE', 'VALOR UNITÁRIO', 'VALOR TOTAL'];
      t.forEach(function (s, i) { d.texto(xs[i] + col[i] / 2, y + 9, s, { tam: 6.2, negrito: true, alinhar: 'centro', cor: [1, 1, 1] }); });
      y += ALT + 2;
    };
    const quebra = function (precisa) {
      if (y + precisa > d.altura - d.margem - 20) { d.novaPagina(); faixa(); y = 100; cabecalho(); }
    };
    const grades = function (yTop, h) {
      xs.forEach(function (x) { d.linha(x, yTop, x, yTop + h, { cinza: 1, espessura: 0.6 }); });
    };
    y += 4;
    cabecalho();
    const grupos = [];
    (r.itens_fatura || []).forEach(function (i) {
      const k = i.secao || '';
      let g = grupos.find(function (x) { return x.k === k; });
      if (!g) { g = { k: k, itens: [] }; grupos.push(g); }
      g.itens.push(i);
    });
    let num = 0;
    const linhaTotal = function (rotulo, valor, forte) {
      quebra(ALT);
      d.retangulo(x0, y, W, ALT, { cor: SUB, borda: false });
      grades(y, ALT);
      d.texto(xs[1] + col[1] / 2, y + 8, rotulo, { tam: 6.8, negrito: true, alinhar: 'centro' });
      d.texto(xs[7] - 3, y + 8, U.brl(valor), { tam: forte ? 7.2 : 6.8, negrito: true, alinhar: 'direita' });
      y += ALT;
    };
    grupos.forEach(function (g, gi) {
      if (gi > 0) { y += 6; quebra(ALT * 3); cabecalho(); }
      g.itens.forEach(function (i) {
        quebra(ALT);
        num++;
        d.retangulo(x0, y, W, ALT, { cor: LINHA, borda: false });
        grades(y, ALT);
        const vt = Math.round((i.qtd || 0) * (i.valor_unit || 0) * 100) / 100;
        d.texto(xs[0] + col[0] / 2, y + 8, String(num), { tam: 6.5, negrito: true, alinhar: 'centro' });
        d.texto(xs[1] + 3, y + 8, String(i.descricao || '').toUpperCase(), { tam: 6.3, negrito: true, largura: col[1] - 6 });
        d.texto(xs[2] + col[2] / 2, y + 8, U.num(i.qtd || 0).replace(/,00$/, ''), { tam: 6.5, negrito: true, alinhar: 'centro' });
        d.texto(xs[3] + 3, y + 8, String(i.marca || '').toUpperCase(), { tam: 6.3, negrito: true, largura: col[3] - 6 });
        d.texto(xs[4] + col[4] / 2, y + 8, String(i.unidade || 'UNIDADE').toUpperCase(), { tam: 6.3, negrito: true, alinhar: 'centro' });
        d.texto(xs[5] + 3, y + 8, 'R$', { tam: 6.3, negrito: true });
        d.texto(xs[6] - 3, y + 8, U.num(i.valor_unit || 0), { tam: 6.5, negrito: true, alinhar: 'direita' });
        d.texto(xs[6] + 3, y + 8, 'R$', { tam: 6.3, negrito: true });
        d.texto(xs[7] - 3, y + 8, vt ? U.num(vt) : '-', { tam: 6.5, negrito: true, alinhar: 'direita' });
        y += ALT;
      });
      const tg = Math.round(g.itens.reduce(function (a, i) { return a + (i.qtd || 0) * (i.valor_unit || 0); }, 0) * 100) / 100;
      linhaTotal(gi === 0 ? 'VALOR TOTAL' : 'VALOR TOTAL ' + String(g.k).toUpperCase(), tg);
    });
    if (grupos.length > 1) { y += 2; linhaTotal('NOVO TOTAL', r.valor_bruto, true); }

    /* itens que saíram com menos do que o sugerido: o motivo vai junto */
    const reduzidos = (r.itens_fatura || []).filter(function (i) { return i.observacao && String(i.observacao).trim(); });
    y += 16;
    if (reduzidos.length) {
      quebra(14 + reduzidos.length * 10);
      reduzidos.forEach(function (i) {
        y = d.paragrafo(x0, y, String(i.descricao).toUpperCase() + ': ' + i.observacao, { tam: 7.5, cinza: 0.35, largura: W });
      });
      y += 6;
    }
    quebra(150);
    d.texto(x0, y, 'Esta fatura refere-se à locação de equipamentos, sem operadores ou serviços técnicos.', { tam: 10 }); y += 14;
    if (r.observacao) { y = d.paragrafo(x0, y, r.observacao, { tam: 9, cinza: 0.3, largura: W }); }
    y += 12;
    d.retangulo(x0, y, W, 62, { cor: CAIXA, borda: false });
    d.texto(x0 + 16, y + 20, 'VALOR TOTAL', { tam: 9, negrito: true });
    d.texto(x0 + 16, y + 46, U.brl(r.valor_bruto), { tam: 20, negrito: true });
    d.texto(x1 - 16, y + 20, 'VENCIMENTO', { tam: 9, negrito: true, alinhar: 'direita' });
    d.texto(x1 - 16, y + 46, U.fData(r.vencimento), { tam: 20, negrito: true, alinhar: 'direita' });
    y += 86;
    if (banco) {
      d.texto(x0, y, 'Pagamento', { tam: 11, negrito: true }); y += 16;
      d.texto(x0, y, textoPagamento(banco, emp), { tam: 9.5 }); y += 13;
      d.texto(x0, y, 'Favorecida  ' + nomeNoDocumento(emp), { tam: 9.5 }); y += 13;
    }
    y += 22;
    d.texto(x1, y, (fd.local ? fd.local + ', ' : '') + dataExtenso(r.emissao), { tam: 9.5, alinhar: 'direita' });
    d.salvar((opcoes.previa ? 'previa-' : '') + 'fatura-' + String(r.numero || '').replace(/[^\w.-]+/g, '_') + '.pdf');
  }

  /* ── cobertura de faturamento ───────────────────────────
     Mesma lógica da cobertura da produtividade: numa competência,
     quem já faturou e quem ainda não. */
  let covComp = null;
  /* v244: linhas da Cobertura — projeto, e grupo de nota única (abre ao clicar) */
  const COB_ROT = {
    faturado: { t: 'faturado', c: 'sit-pago' },
    aguardando_nf: { t: 'aguardando autorização do órgão', c: 'sit-parcial' },
    aguardando_liberacao: { t: 'autorizado — aguardando liberação', c: 'sit-parcial' },
    liberado: { t: 'liberado para emissão de NF', c: 'sit-parcial' },
    sem_faturamento: { t: 'nada lançado ainda', c: 'sit-lancado' },
    encerrado: { t: 'sem faturamento neste mês', c: 'sit-cancelado' },
    sem_base_no_grupo: { t: 'sem produtividade no mês', c: 'sit-neutro' },
    faturado_no_grupo: { t: 'coberto pela nota do grupo', c: 'sit-pago' }
  };
  const covAbertos = new Set();
  function linhaCob(x, noGrupo) {
    const r = COB_ROT[x.situacao];
    return '<tr' + (noGrupo ? ' class="cn-no-grupo"' : '') + '><td class="desc"' + (noGrupo ? ' style="padding-left:24px"' : '') + '>' +
        U.esc(x.projeto.curto || x.projeto.nome) + marcaSemClass(x) +
        '<div class="sub">' + U.esc(x.projeto.unidade || '') + '</div></td>' +
      '<td><span class="badge ' + r.c + '">' + r.t + '</span>' +
        (x.confirmado_por ? '<div class="sub">por ' + U.esc(x.confirmado_por) + '</div>' : '') + '</td>' +
      '<td class="num sub">' + (x.previsto ? U.brl(x.previsto) : '—') + '</td>' +
      '<td class="num">' + (x.confirmado !== null ? U.brl(x.confirmado) : '—') + '</td>' +
      '<td class="num">' + (x.faturado ? U.brl(x.faturado) : '—') + '</td>' +
      '<td class="num' + (x.falta_faturar > 0 ? ' erro' : ' sub') + '">' +
        (x.falta_faturar > 0 ? U.brl(x.falta_faturar) : '—') + '</td>' +
      '<td class="mono">' + (x.docs.length ? U.esc(x.docs.map(function (r2) { return r2.numero; }).join(', ')) : '—') + '</td>' +
      /* "Não fatura nesta competência": encerra só ESTE projeto no mês.
         Projeto de grupo sem base não precisa de ação: a nota do grupo
         resolve. */
      '<td class="acoes">' + (['faturado', 'sem_base_no_grupo', 'faturado_no_grupo'].indexOf(x.situacao) > -1 ? ''
        : x.encerrado
          ? '<button class="btn-sm" data-reabrir="' + x.centro + '">Voltar a faturar</button>'
          : '<button class="btn-sm" data-encerrar="' + x.centro + '">Não tem faturamento</button>') + '</td></tr>';
  }
  function linhaGrupoCob(g, xs) {
    const soma = k => Math.round(xs.reduce(function (a, x) { return a + (x[k] || 0); }, 0) * 100) / 100;
    const conf = xs.some(function (x) { return x.confirmado !== null; }) ? soma('confirmado') : null;
    const notas = S.notasDoGrupo(g, covComp);
    const pendente = notas.some(function (r) { return S.rateioAFazer(r); });
    const ordS = ['aguardando_nf', 'aguardando_liberacao', 'liberado', 'sem_faturamento', 'faturado', 'faturado_no_grupo', 'sem_base_no_grupo', 'encerrado'];
    const sit = notas.length ? 'faturado'
      : xs.map(function (x) { return x.situacao; }).sort(function (a, b) { return ordS.indexOf(a) - ordS.indexOf(b); })[0];
    const rt = COB_ROT[sit] || COB_ROT.sem_faturamento;
    const fat = Math.round(notas.reduce(function (a, r) { return a + (r.valor_bruto || 0); }, 0) * 100) / 100;
    const falta = soma('falta_faturar');
    const aberto = covAbertos.has(g);
    const setores = aberto ? S.setoresDoGrupo(g, covComp) : [];
    return '<tr class="cn-grupo" data-cov-grupo="' + U.esc(g) + '" style="cursor:pointer"><td class="desc"><b>' + (aberto ? '▾ ' : '▸ ') + U.esc(g) + '</b>' +
        '<div class="sub">nota única · ' + xs.length + ' setor(es) — clique para ' + (aberto ? 'recolher' : 'ver os setores') + '</div></td>' +
      '<td><span class="badge ' + rt.c + '">' + rt.t + '</span>' +
        (pendente ? '<div><span class="badge b-reprovado">rateio a definir</span></div>' : '') + '</td>' +
      '<td class="num sub">' + (soma('previsto') ? U.brl(soma('previsto')) : '—') + '</td>' +
      '<td class="num">' + (conf !== null ? U.brl(conf) : '—') + '</td>' +
      '<td class="num"><b>' + (fat ? U.brl(fat) : '—') + '</b></td>' +
      '<td class="num' + (falta > 0 && !fat ? ' erro' : ' sub') + '">' + (falta > 0 && !fat ? U.brl(falta) : '—') + '</td>' +
      '<td class="mono">' + (notas.length ? U.esc(notas.map(function (r) { return r.numero; }).filter(Boolean).join(', ')) : '—') + '</td>' +
      '<td></td></tr>' +
      (aberto
        ? xs.slice().sort(function (a, b) { return String(a.projeto.curto).localeCompare(String(b.projeto.curto), 'pt-BR'); })
            .map(function (x) { return linhaCob(x, true); }).join('') +
          notas.map(function (r) {
            const edita = S.pode('faturar') || S.pode('lancar');
            const parte = id => { const p = (r.rateio_centros || []).find(function (x) { return x.centro === id; }); return p ? p.valor : 0; };
            const vale = !S.rateioAFazer(r);
            return '<tr class="cn-no-grupo"><td colspan="8" style="padding:8px 14px 12px 24px">' +
              '<div class="aviso-linha' + (vale ? '' : ' erro') + '" style="margin:0 0 6px"><b>NF ' + U.esc(r.numero || '—') + '</b> · ' +
                U.brl(r.valor_bruto) + ' · ' + (vale ? 'valor de cada setor (vai para o resultado de cada projeto)'
                  : 'rateio a definir — digite o valor de cada setor; até lá ela está inteira em um setor só') + '</div>' +
              '<table class="parcelas" style="max-width:560px"><thead><tr><th>Setor</th><th class="num">Previsto</th>' +
                '<th class="num">Valor na nota</th></tr></thead><tbody>' +
              setores.map(function (st2) {
                return '<tr><td class="desc">' + U.esc(st2.projeto.curto || st2.projeto.nome || st2.centro) + '</td>' +
                  '<td class="num sub">' + (st2.previsto ? U.brl(st2.previsto) : '—') + '</td>' +
                  '<td class="num">' + (edita
                    ? '<input class="num" style="width:130px" data-rat-nota="' + r.id + '" data-rat-centro="' + st2.centro + '" inputmode="decimal" value="' +
                      U.num(vale ? parte(st2.centro) : 0) + '">'
                    : U.brl(parte(st2.centro))) + '</td></tr>';
              }).join('') +
              '</tbody></table>' +
              (edita ? '<div style="margin-top:6px"><span class="sub" data-rat-soma="' + r.id + '"></span> ' +
                '<button class="btn-sm btn-aprovar" data-rat-gravar="' + r.id + '">Gravar valores dos setores</button></div>' : '') +
              '</td></tr>';
          }).join('')
        : '');
  }
  function renderCobertura() {
    const box = U.el('fa-aba-cobertura');
    if (!covComp) {
      const d = new Date();
      covComp = new Date(Date.UTC(d.getFullYear(), d.getMonth() - 1, 1)).toISOString().slice(0, 7);
    }
    const linhas = S.coberturaFaturamento(covComp).filter(noSub);
    const rot = {
      faturado: { t: 'faturado', c: 'sit-pago' },
      /* O rótulo acompanha a etapa: confirmar o valor não é autorizar,
         e autorizar não é liberar. */
      aguardando_nf: { t: 'aguardando autorização do órgão', c: 'sit-parcial' },
      aguardando_liberacao: { t: 'autorizado — aguardando liberação', c: 'sit-parcial' },
      liberado: { t: 'liberado para emissão de NF', c: 'sit-parcial' },
      /* OS DOIS ROTULOS ESTAVAM TROCADOS DE SENTIDO.

         `sem_faturamento`, aqui, é o caso em que NADA foi lançado
         ainda — a competência está em branco. E `encerrado` é a
         decisão explícita de que aquele mês não tem faturamento. A
         tela chamava o primeiro de "sem faturamento" e o segundo de
         "encerrado sem faturar": quem lia entendia o contrário, e a
         providência de cada um é oposta (um é trabalho a fazer, o
         outro é assunto resolvido). */
      sem_faturamento: { t: 'nada lançado ainda', c: 'sit-lancado' },
      encerrado: { t: 'sem faturamento neste mês', c: 'sit-cancelado' },
      /* Projeto de um grupo sem produtividade no mês não deve nota: a
         especialidade simplesmente não teve plantão. Cobrar NF dele era
         pedir documento que o hospital não emite. */
      sem_base_no_grupo: { t: 'sem produtividade no mês', c: 'sit-neutro' },
      faturado_no_grupo: { t: 'coberto pela nota do grupo', c: 'sit-pago' }
    };
    /* Quem está num grupo conta UMA vez (a nota é uma só), e projeto
       sem base no mês não conta. */
    const vistos = {};
    const faltam = linhas.filter(function (x) {
      if (['aguardando_nf', 'aguardando_liberacao', 'liberado', 'sem_faturamento'].indexOf(x.situacao) < 0) return false;
      if (!x.grupo) return true;
      if (vistos[x.grupo]) return false;
      vistos[x.grupo] = true;
      return true;
    });
    box.innerHTML =
      '<h2>Cobertura de faturamento<span class="sub">quem já faturou a competência e quem ainda não</span></h2>' +
      '<div class="filtros"><div class="f"><label for="fa-cov-comp">Competência</label>' +
        '<input type="month" id="fa-cov-comp" value="' + covComp + '"></div></div>' +
      /* O gestor quer o MONTANTE: quanto se espera faturar no mês e
         quanto ainda falta sair em nota. O valor esperado é o mais
         firme que existe — faturado, senão confirmado, senão previsto. */
      '<div class="pr-confere">' +
        '<span>Previsto <b>' + U.brl(Math.round(linhas.reduce(function (a, x) { return a + x.previsto; }, 0) * 100) / 100) + '</b></span>' +
        '<span>Confirmado <b>' + U.brl(Math.round(linhas.reduce(function (a, x) { return a + (x.confirmado || 0); }, 0) * 100) / 100) + '</b></span>' +
        '<span>Faturado <b>' + U.brl(Math.round(linhas.reduce(function (a, x) { return a + x.faturado; }, 0) * 100) / 100) + '</b></span>' +
        '<span>Falta faturar <b class="' + (linhas.some(function (x) { return x.falta_faturar > 0; }) ? 'erro' : '') + '">' +
          U.brl(Math.round(linhas.reduce(function (a, x) { return a + x.falta_faturar; }, 0) * 100) / 100) + '</b></span>' +
      '</div>' +
      '<div class="' + (faltam.length ? 'ajuda erro' : 'dif ok') + '">' +
        (faltam.length ? faltam.length + ' faturamento(s) pendente(s) em ' + U.fComp(covComp) +
          ' — grupo de faturamento conta como um só. Se o projeto não fatura nesta competência, ' +
          'marque "Não fatura neste mês".'
          : 'Todos os projetos ativos com faturamento lançado em ' + U.fComp(covComp) + '.') + '</div>' +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr><th>Projeto</th><th>Situação</th>' +
        '<th class="num">Previsto</th><th class="num">Confirmado</th><th class="num">Faturado</th>' +
        '<th class="num">Falta faturar</th><th>Documento</th><th></th></tr></thead><tbody>' +
      (function () {
        /* v244: O GRUPO É UMA LINHA. As especialidades do GHC apareciam
           soltas, cada uma com a sua parte da nota — e a nota única
           antiga, importada sem rateio, caía inteira numa delas. Agora o
           grupo mostra o total; clicar abre os setores e, para cada nota
           do grupo, o valor de cada setor (o rateio que vai para o
           resultado). */
        const ord = { aguardando_nf: 0, aguardando_liberacao: 1, liberado: 2, sem_faturamento: 3,
          faturado: 4, faturado_no_grupo: 5, sem_base_no_grupo: 6, encerrado: 7 };
        const ordenadas = linhas.slice().sort(function (a, b) {
          return ord[a.situacao] - ord[b.situacao] ||
            String(a.projeto.curto).localeCompare(String(b.projeto.curto));
        });
        const feitos = {};
        return ordenadas.map(function (x) {
          if (!x.grupo) return linhaCob(x, false);
          if (feitos[x.grupo]) return '';
          feitos[x.grupo] = true;
          return linhaGrupoCob(x.grupo, linhas.filter(function (y) { return y.grupo === x.grupo; }));
        }).join('');
      })() + '</tbody></table></div>' +
      /* Grupos de faturamento (uma nota para vários projetos) ganham um
         resumo próprio: é por ele que o gestor decide emitir a nota. */
      (function () {
        const grupos = linhas.map(function (x) { return x.grupo; })
          .filter(function (g, i, a) { return g && a.indexOf(g) === i; });
        if (!grupos.length) return '';
        return '<h3 style="font-size:12px;margin:14px 0 4px">Faturamento único (nota que cobre vários projetos)</h3>' +
          '<table class="parcelas"><thead><tr><th>Grupo</th><th class="num">Projetos confirmados</th>' +
          '<th class="num">Base confirmada</th><th class="num">Faturado</th><th class="num">Falta</th>' +
          '<th></th></tr></thead><tbody>' + grupos.map(function (g) {
            const base = S.baseDoGrupo(g, covComp);
            const doGrupo = linhas.filter(function (x) { return x.grupo === g; });
            const fat = Math.round(doGrupo.reduce(function (a, x) { return a + x.faturado; }, 0) * 100) / 100;
            const falta = Math.round(doGrupo.reduce(function (a, x) { return a + x.falta_faturar; }, 0) * 100) / 100;
            return '<tr><td class="desc">' + U.esc(g) +
                '<div class="sub">' + base.projetos + ' projeto(s) · produtividade lançada por projeto</div></td>' +
              '<td class="num' + (base.completo ? '' : ' erro') + '">' + base.confirmados + ' de ' + base.projetos + '</td>' +
              '<td class="num">' + U.brl(base.total_confirmado) + '</td>' +
              '<td class="num">' + U.brl(fat) + '</td>' +
              '<td class="num' + (falta > 0 ? ' erro' : '') + '">' + U.brl(falta) + '</td>' +
              '<td class="acoes">' + (falta > 0 && S.pode('faturar')
                ? '<button class="btn-sm btn-aprovar" data-fat-grupo="' + U.esc(g) + '">Lançar nota única</button>' : '') +
              '</td></tr>';
          }).join('') + '</tbody></table>';
      })();
    box.querySelectorAll('[data-fat-grupo]').forEach(function (b) {
      b.addEventListener('click', function () { notaDoGrupo(this.dataset.fatGrupo); });
    });
    U.el('fa-cov-comp').addEventListener('change', function () { covComp = this.value; renderCobertura(); });
    box.querySelectorAll('[data-cov-grupo]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        const g = this.dataset.covGrupo;
        covAbertos.has(g) ? covAbertos.delete(g) : covAbertos.add(g);
        renderCobertura();
      });
    });
    const somaRateio = function (id) {
      const el = box.querySelector('[data-rat-soma="' + id + '"]');
      if (!el) return;
      const r = S.contasReceber().find(function (x) { return x.id === id; }) || {};
      const t = Array.prototype.slice.call(box.querySelectorAll('[data-rat-nota="' + id + '"]'))
        .reduce(function (a, e) { return Math.round((a + U.parseValor(e.value)) * 100) / 100; }, 0);
      const dif = Math.round(((r.valor_bruto || 0) - t) * 100) / 100;
      el.innerHTML = 'Soma ' + U.brl(t) + (Math.abs(dif) <= 0.01 ? ' <span class="dif ok">fecha com a nota</span>'
        : ' <span class="erro">' + (dif > 0 ? 'faltam ' : 'passa ') + U.brl(Math.abs(dif)) + '</span>');
    };
    box.querySelectorAll('[data-rat-nota]').forEach(function (e) {
      e.addEventListener('click', function (ev) { ev.stopPropagation(); });
      e.addEventListener('input', function () { somaRateio(this.dataset.ratNota); });
    });
    box.querySelectorAll('[data-rat-soma]').forEach(function (e) { somaRateio(e.dataset.ratSoma); });
    box.querySelectorAll('[data-rat-gravar]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.ratGravar;
        const partes = Array.prototype.slice.call(box.querySelectorAll('[data-rat-nota="' + id + '"]'))
          .map(function (e) { return { centro: e.dataset.ratCentro, valor: U.parseValor(e.value) }; });
        const r = S.definirRateioNota(id, partes);
        if (ERP.app.erroDoRetorno(r)) return;
        renderCobertura();
        ERP.app.aviso('Valores dos setores gravados na NF ' + (r.receber.numero || '') + '.', 'ok');
      });
    });
    box.querySelectorAll('[data-encerrar]').forEach(function (b) {
      b.addEventListener('click', function () {
        const cc = this.dataset.encerrar;
        const c = ERP.dados.centro(cc) || {};
        marcarSemFaturamento([cc], covComp, c.curto || c.nome || cc, function () {
          renderCobertura(); atualizarAlertaFat(); ERP.app.atualizarContadores();
        });
      });
    });
    box.querySelectorAll('[data-reabrir]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = S.marcarPrevisoes(covComp, 'estimada', this.dataset.reabrir);
        if (ERP.app.erroDoRetorno(r)) return;
        renderCobertura(); atualizarAlertaFat(); ERP.app.atualizarContadores();
        ERP.app.aviso('Competência reaberta para este projeto.', 'ok');
      });
    });
  }

  /* v371: AÇÕES PENDENTES DE QUEM ESTÁ NA TELA. Fica entre as abas e
     a página, em todas as abas: pisca por 5 segundos quando o módulo
     abre e depois fica fixo em laranja. Cada item leva à linha dele
     na esteira — sem precisar procurar competência por competência. */
  let piscarAte = 0;
  function renderAcoesPend(piscar) {
    const box = U.el('fa-acoes-pend');
    if (!box) return;
    const itens = S.acoesFaturamentoDoUsuario ? S.acoesFaturamentoDoUsuario() : [];
    if (!itens.length) { box.innerHTML = ''; return; }
    if (piscar) piscarAte = Date.now() + 5000;
    const resta = piscarAte - Date.now();
    const MAX = 12;
    const porAcao = {};
    itens.forEach(function (i) { porAcao[i.acao] = (porAcao[i.acao] || 0) + 1; });
    box.innerHTML = '<div class="fa-pend' + (resta > 0 ? ' piscando' : '') + '" role="alert">' +
      '<div class="fa-pend-t">⚠ ' + (itens.length === 1 ? '1 faturamento esperando você' : itens.length + ' faturamentos esperando você') +
        ' <span class="sub">' + Object.keys(porAcao).map(function (k) { return porAcao[k] + ' para ' + k; }).join(' · ') + '</span></div>' +
      '<div class="fa-pend-l">' + itens.slice(0, MAX).map(function (i, n) {
        return '<button class="fa-pend-i" data-fa-pend="' + n + '" title="abrir na esteira">' +
          '<b>' + U.esc(i.nome) + '</b> · ' + U.fComp(i.competencia) + ' · ' + U.brl(i.valor) +
          ' <span class="sub">— ' + U.esc(i.acao) + '</span></button>';
      }).join('') +
      (itens.length > MAX ? '<span class="sub">e mais ' + (itens.length - MAX) + '…</span>' : '') + '</div></div>';
    if (resta > 0) {
      clearTimeout(renderAcoesPend._t);
      renderAcoesPend._t = setTimeout(function () {
        const el = box.querySelector('.fa-pend'); if (el) el.classList.remove('piscando');
      }, resta);
    }
    box.querySelectorAll('[data-fa-pend]').forEach(function (b) {
      b.addEventListener('click', function () { irParaPendencia(itens[+this.dataset.faPend]); });
    });
  }
  function irParaPendencia(i) {
    if (!i) return;
    /* o item pode ser do outro submódulo (locação x serviço médico) */
    const s2 = D.submoduloFaturamento(D.centro(i.centro));
    if (s2 && s2 !== sub) {
      sub = s2;
      try { localStorage.setItem('orb-fa-sub', sub); } catch (e) { /* sem armazenamento */ }
      renderSub();
    }
    fEst.competencia = i.competencia; fEst.etapa = ''; fEst.sem_doc = false; fEst.anteriores = false;
    fEst.falta_enviar = false; fEst.busca = ''; fEst.receb = '';
    document.querySelector('#fa-nav [data-faaba="esteira"]').click();
    setTimeout(function () {
      const tr = document.querySelector('#fa-aba-esteira tr[data-es-ref="' + i.ref.replace(/"/g, '\\"') + '"]');
      if (!tr) return;
      tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
      tr.classList.add('es-destaque');
      setTimeout(function () { tr.classList.remove('es-destaque'); }, 4000);
    }, 60);
  }
  function atualizarAlertaFat() {
    renderAcoesPend(false);
    /* Os contadores das abas falam do submódulo aberto: "Esteira 12"
       em Locações tem de ser a esteira das locações. */
    const nEst = S.esteiraFaturamento({ pendentes: true }).filter(noSub).length;
    const cont = U.el('fa-esteira-n');
    if (cont) { cont.textContent = nEst; cont.style.display = nEst ? '' : 'none'; }
    const el = U.el('fa-alerta');
    if (!el) return;
    const p = S.faturamentoPendente();
    const n = (p.faltando || []).filter(noSub).length;
    el.style.display = n ? '' : 'none';
    el.textContent = n;
  }

  /* ── entrada: ZIP ou TXT ────────────────────────────────*/
  function abrir(e) {
    const arqs = Array.prototype.slice.call(e.target.files || []);
    if (!arqs.length) return;
    U.el('fa-saida').innerHTML = '<div class="ajuda">Lendo ' + arqs.length + ' arquivo(s)…</div>';

    Promise.all(arqs.map(function (a) {
      if (/\.zip$/i.test(a.name)) {
        if (!window.JSZip) return Promise.resolve([{ nome: a.name, erro: 'descompactador não carregado' }]);
        return JSZip.loadAsync(a).then(function (z) {
          const dentro = [];
          z.forEach(function (caminho, f) { if (!f.dir && /\.(txt|xml)$/i.test(caminho)) dentro.push(f); });
          return Promise.all(dentro.map(function (f) {
            return f.async('string').then(function (t) { return { nome: f.name, conteudo: t }; });
          }));
        });
      }
      return a.text().then(function (t) { return [{ nome: a.name, conteudo: t }]; });
    })).then(function (grupos) {
      const arquivos = [].concat.apply([], grupos).filter(function (x) { return x.conteudo; });
      if (!arquivos.length) {
        U.el('fa-saida').innerHTML = '<div class="vazio"><strong>Nenhum TXT encontrado.</strong>' +
          'O pacote do portal traz um arquivo por dia de emissão.</div>';
        return;
      }
      /* XML da NFS-e e TXT do portal caem na MESMA tela: o leitor de
         XML devolve o lote no formato que o resto daqui já espera. */
      const xmls = arquivos.filter(function (x) { return /^\s*<\?xml|<Nfse|<InfNfse/i.test(x.conteudo); });
      if (xmls.length) {
        const lidos = xmls.map(function (x) {
          const r = ERP.nfse.ler(x.conteudo);
          return r.erro ? { erro: x.nome + ': ' + r.erro, notas: [] } : r;
        });
        const falhas = lidos.filter(function (x) { return x.erro; }).map(function (x) { return x.erro; });
        /* v332: o .zip do download em lote (Faturamento › Notas do portal)
           entra direto aqui. Dois cuidados:
           1. a nota cancelada/substituída vem marcada no NOME do arquivo
              ("(CANCELADA)") — o XML da nota não diz isso, quem diz é o
              evento, que já foi lido na hora de baixar;
           2. as notas RECEBIDAS (prestador de fora do grupo) são despesa,
              não faturamento: ficam fora do contas a receber. */
        lidos.forEach(function (r, i) {
          if (/\((CANCELADA|SUBSTITU[ÍI]DA)\)/i.test(xmls[i].nome)) {
            (r.notas || []).forEach(function (n) { n.cancelada = true; });
          }
        });
        const doGrupo = (D.empresas || []).map(function (e) { return String(e.cnpj || '').replace(/\D/g, ''); }).filter(Boolean);
        let recebidas = 0;
        lidos.forEach(function (r) {
          if (!r.notas || r.padrao !== 'nacional') return;
          const antes = r.notas.length;
          r.notas = r.notas.filter(function (n) { return !n.prestador_doc || doGrupo.indexOf(n.prestador_doc) >= 0; });
          recebidas += antes - r.notas.length;
        });
        if (recebidas) falhas.push(recebidas + ' nota(s) recebida(s) de fornecedores ficaram de fora — são despesa, não faturamento.');
        const todas = [].concat.apply([], lidos.map(function (x) { return x.notas || []; }));
        if (!todas.length) {
          U.el('fa-saida').innerHTML = '<div class="vazio"><strong>Nenhuma NFS-e no arquivo.</strong>' +
            (falhas.length ? '<div class="sub">' + U.esc(falhas.join(' · ')) + '</div>' : '') + '</div>';
          return;
        }
        lote = ERP.nfse.comoLote({ notas: todas }, xmls.map(function (x) { return x.nome; }).join(', '));
        lote.problemas = falhas;
        lote.arquivos = xmls.length;
        comps = {}; porNota = {};
        sel = new Set(lote.notas.filter(function (n) { return !n.cancelada; })
          .map(kNota));
        render();
        return;
      }
      lote = ERP.nfseEmitidas.consolidar(arquivos);
      lote.arquivos = arquivos.length;
      comps = {}; porNota = {};
      sel = new Set(lote.notas.filter(function (n) { return !n.cancelada; }).map(kNota));
      render();
    }).catch(function (err) {
      ERP.app.aviso('Não consegui abrir o pacote: ' + err.message, 'erro');
    });
  }

  /* ── sugestão de projeto ────────────────────────────────
     Primeiro o que o usuário escolheu nesta tela, depois o projeto
     padrão do cadastro do cliente, e só então o palpite pelos apelidos
     do projeto no nome do tomador ou na discriminação. */
  const clientePorDoc = doc => D.clientePorDoc(doc);

  const semAcento = s => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function casa(centro, alvo, campo) {
    return (centro[campo || 'aliases'] || []).some(function (k) {
      const kk = semAcento(k).trim();
      return kk.length > 2 && alvo.indexOf(kk) > -1;
    });
  }

  /* Duas etapas, porque o hospital tem várias linhas de contrato:
     1. o CLIENTE diz de qual unidade é a nota (por CNPJ);
     2. dentro daquela unidade, a ESPECIALIDADE na discriminação diz qual
        linha — anestesia, neo, pediatria, tomografia, e assim por diante.
     Sem cliente cadastrado, cai no palpite global pelos apelidos. */
  function sugerirCentro(nota) {
    if (mapa[nota.tomador.documento]) return mapa[nota.tomador.documento];
    const alvo = semAcento(nota.discriminacao + ' ' + nota.tomador.nome);
    const cli = clientePorDoc(nota.tomador.documento);

    if (cli && cli.centro_padrao) {
      const base = D.centro(cli.centro_padrao);
      const unidade = base ? base.unidade : null;
      if (unidade) {
        const irmas = D.centros.filter(function (c) { return c.ativo && c.unidade === unidade; });
        // só apelidos de LINHA aqui: os de cliente casariam com todas as irmãs
        const preciso = irmas.find(function (c) { return casa(c, alvo, 'aliases_linha'); });
        if (preciso) return preciso.id;
      }
      /* v237: cliente cujo projeto padrão fatura em nota única de
         grupo (GHC): a sugestão é o grupo inteiro, não uma especialidade */
      if (base && base.grupo_faturamento) return 'grupo:' + base.grupo_faturamento;
      return cli.centro_padrao;
    }

    const achado = D.centros.filter(function (c) { return c.ativo && c.tipo === 'projeto'; })
      .find(function (c) { return casa(c, alvo); }) ||
      /* nota antiga: o projeto pode já estar inativo */
      D.centros.filter(function (c) { return !c.ativo && c.tipo === 'projeto'; })
        .find(function (c) { return casa(c, alvo); });
    return achado ? achado.id : '';
  }

  /* ── retenção: manda o cadastro do cliente ──────────────
     O que vem destacado na NF é só um palpite — na maioria dos
     contratos a retenção real é outra. Com alíquotas cadastradas, o
     sistema calcula sobre o bruto e ignora o que a nota diz. */
  function retencaoDe(nota) {
    /* Prioridade: percentual do PROJETO (é por contrato), depois as
       alíquotas do cliente, e só então o que vem destacado na NF. */
    const esc0 = centroDaNota(nota);
    const centro = /^grupo:/.test(esc0 || '') ? D.centro(S.principalDoGrupo(esc0.slice(6))) : D.centro(esc0);
    /* v250: CNPJ do tomador que não bate com o cadastro (filial, digitado
       diferente) não pode zerar a retenção: vale o cliente do projeto. */
    const cli = clientePorDoc(nota.tomador.documento) || (centro ? D.clienteDoCentro(centro.id) : null);
    const proprias = centro ? S.retencoesNotaDoProjeto(centro) : [];
    if (centro && S.retencaoPropriaDoProjeto(centro)) {
      const itensP = proprias.map(function (r) {
        return { tributo: r.tributo, aliquota: Number(r.aliquota), valor: Math.round(nota.valor * Number(r.aliquota)) / 100 };
      });
      return { origem: 'projeto', cliente: cli, retencoes: itensP,
        total: Math.round(itensP.reduce(function (s2, r) { return s2 + r.valor; }, 0) * 100) / 100 };
    }
    if (centro && centro.retencao_pct && !centro.retencoes_nota) {
      const v = Math.round(nota.valor * centro.retencao_pct) / 100;
      return {
        origem: 'projeto', cliente: cli,
        retencoes: [{ tributo: 'Retenção ' + U.num(centro.retencao_pct) + '%', aliquota: centro.retencao_pct, valor: v }],
        total: v
      };
    }
    if (cli && (cli.retencoes || []).length) {
      const itens = cli.retencoes.map(function (r) {
        return { tributo: r.tributo, aliquota: r.aliquota,
                 valor: Math.round(nota.valor * r.aliquota) / 100 };
      });
      return {
        origem: 'cadastro', cliente: cli, retencoes: itens,
        total: Math.round(itens.reduce(function (s, r) { return s + r.valor; }, 0) * 100) / 100
      };
    }
    return {
      origem: cli ? 'nota_sem_cadastro' : 'nota_sem_cliente',
      cliente: cli, retencoes: nota.retencoes, total: nota.valorRetido
    };
  }
  /* Quando a nota traz o líquido assinado pela prefeitura
     (`valorLiquido`, vindo do XML), é ele que vale: recalcular como
     valor − retenções ignora desconto incondicionado e deduções. */
  const liquidoDe = n => n.valorLiquido > 0
    ? n.valorLiquido
    : Math.round((n.valor - retencaoDe(n).total) * 100) / 100;

  /* v248: a NFS-e nacional tem chave de 50 dígitos — é por ela que
     se reconhece, porque o número (39, 44…) recomeça em cada empresa e
     colidiria com as notas de Barueri. */
  /* v260: GRAVE — o número sozinho confundia empresas: a NF 61 da HJM
     aparecia como "já no contas a receber" (e travada) porque existia a
     NF 61 da Novaped. Agora a nota só é a mesma se: tiver a mesma chave
     (padrão nacional), o mesmo código de verificação, ou o mesmo número
     da mesma empresa e do mesmo tomador. */
  const soDig = x => String(x || '').replace(/\D/g, '');
  const empresaDoTitulo = r => r.empresa || (r.centro && S.empresaEmissora ? S.empresaEmissora(r.centro, r.competencia) : null);
  const mesmaNota = function (r, n) {
    if (n.padrao === 'nacional' && n.chave) return r.nf_chave === n.chave;
    if (String(r.numero || '') !== String(n.numero || '')) return false;
    if (r.nf_padrao === 'nacional' && r.nf_chave && /^\d{50}$/.test(r.nf_chave)) return false;   // nacional só casa pela chave
    /* Mesmo código de verificação: é a mesma nota, sem discussão. Código
       diferente não prova nada — o retorno do RPS de Barueri guarda outro
       campo como chave —, então aí seguem as outras conferências. */
    const vn = String(n.chave || n.verificacao || '').trim().toUpperCase(), vr = String(r.nf_chave || '').trim().toUpperCase();
    if (vn && vr && vn === vr) return true;
    const ne = (empresaDaNota(n) || {}).id;
    /* Empresa GRAVADA no título (desde a v248) decide. Título antigo não
       tem empresa: aí quem decide é o tomador; a empresa deduzida do
       projeto só entra quando nem o tomador dá para comparar. */
    if (ne && r.empresa && ne !== r.empresa) return false;
    const tn = soDig(n.tomador && n.tomador.documento), tr = soDig(r.cliente_doc);
    if (tn && tr) return tn === tr;
    if (ne && !r.empresa) { const re = empresaDoTitulo(r); if (re && re !== ne) return false; }
    return true;
  };
  const jaLancada = n => S.contasReceber().some(function (r) { return mesmaNota(r, n); });
  const empresaDaNota = n => (D.empresas || []).find(function (e) {
    return n.documentoPrestador && String(e.cnpj || '').replace(/\D/g, '') === n.documentoPrestador; }) || null;
  /* v237: nota JÁ LANÇADA mostra o projeto que ficou no contas a
     receber. Depois de recarregar a página, a tela perdia a escolha e
     voltava a adivinhar — e a adivinhação aparecia em branco para o
     projeto inativo, como se a nota tivesse ficado sem projeto. */
  function projetoLancado(n) {
    const r = S.contasReceber().find(function (x) { return mesmaNota(x, n); }) || {};
    if (r.grupo_faturamento) return '<span>Nota única · ' + U.esc(r.grupo_faturamento) + '</span>' +
      '<div class="sub">rateada em ' + ((r.rateio_centros || []).length || 1) + ' projeto(s)</div>';
    const c = D.centro(r.centro);
    return c ? '<span>' + U.esc(c.curto || c.nome) + '</span>' + (c.ativo ? '' : '<div class="sub">inativo</div>')
      : '<span class="sub">—</span>';
  }

  /* v224: AGRUPADO POR CLIENTE, como no cadastro de projetos, com os
     projetos de cada cliente embaixo — antes era por unidade (cidade),
     e o cliente não aparecia. Aqui entram também os projetos INATIVOS:
     esta tela importa notas antigas, emitidas quando o projeto ainda
     rodava. Os centros estruturais (Matriz, filiais) vão no fim. */
  function opcoesProjeto(sel2) {
    const nomeCli = function (c) { const cl = D.clienteDoCentro ? D.clienteDoCentro(c.id) : null; return cl ? (cl.nome || '') : ''; };
    const opt = function (c) {
      return '<option value="' + c.id + '"' + (c.id === sel2 ? ' selected' : '') + '>' +
        U.esc(c.curto || c.nome) + (c.ativo ? '' : ' · inativo') + '</option>';
    };
    const porCli = {};
    D.centros.filter(function (c) { return c.tipo === 'projeto'; }).forEach(function (c) {
      const k = nomeCli(c) || 'Sem cliente no cadastro';
      (porCli[k] = porCli[k] || []).push(c);
    });
    const nomes = Object.keys(porCli).sort(function (a, b) {
      if ((a === 'Sem cliente no cadastro') !== (b === 'Sem cliente no cadastro')) return a === 'Sem cliente no cadastro' ? 1 : -1;
      return U.porNome({ nome: a }, { nome: b });
    });
    const estruturais = D.centros.filter(function (c) { return c.tipo !== 'projeto' && c.ativo; });
    /* v237: NOTA ÚNICA DO GRUPO (o GHC: uma nota para todas as
       especialidades). Aparece no alto do cliente, antes dos projetos. */
    const optGrupos = function (lista) {
      const gs = {};
      lista.forEach(function (c) { if (c.grupo_faturamento) (gs[c.grupo_faturamento] = gs[c.grupo_faturamento] || []).push(c); });
      return Object.keys(gs).sort().map(function (g) {
        const v = 'grupo:' + g;
        return '<option value="' + U.esc(v) + '"' + (v === sel2 ? ' selected' : '') + '>Nota única · ' + U.esc(g) +
          ' (' + gs[g].length + ' projetos)</option>';
      }).join('');
    };
    return nomes.map(function (k) {
      return '<optgroup label="' + U.esc(k) + '">' + optGrupos(porCli[k]) + porCli[k].sort(function (a, b) {
        return (b.ativo ? 1 : 0) - (a.ativo ? 1 : 0) || U.porNome({ nome: a.curto || a.nome }, { nome: b.curto || b.nome });
      }).map(opt).join('') + '</optgroup>';
    }).join('') +
      (estruturais.length ? '<optgroup label="Estruturais">' + estruturais.map(opt).join('') + '</optgroup>' : '');
  }

  /* ── tela ───────────────────────────────────────────────*/
  function render() {
    const L = lote;
    if (!L) return;
    const validas = L.notas.filter(function (n) { return !n.cancelada; });
    const marcadas = validas.filter(function (n) { return sel.has(kNota(n)) && !jaLancada(n); });
    const somaSel = Math.round(marcadas.reduce(function (s, n) { return s + liquidoDe(n); }, 0) * 100) / 100;
    const retEfetiva = Math.round(validas.reduce(function (s, n) { return s + retencaoDe(n).total; }, 0) * 100) / 100;
    const semCadastro = validas.filter(function (n) {
      const o = retencaoDe(n).origem;
      return o === 'nota_sem_cadastro' || o === 'nota_sem_cliente';
    }).length;

    U.el('fa-saida').innerHTML =
      '<div class="pr-confere">' +
        '<span>Período <b>' + U.fData(L.periodoIni) + ' a ' + U.fData(L.periodoFim) + '</b></span>' +
        '<span>Notas <b>' + validas.length + (L.canceladas ? ' + ' + L.canceladas + ' cancelada(s)' : '') + '</b></span>' +
        '<span>Faturado <b>' + U.brl(L.total) + '</b></span>' +
        '<span>Retido na fonte <b>' + U.brl(retEfetiva) + '</b></span>' +
        '<span>Líquido a receber <b>' + U.brl(Math.round((L.total - retEfetiva) * 100) / 100) + '</b></span>' +
        '<span>Confere com o arquivo <b class="' + (L.confereTrailer ? '' : 'erro') + '">' +
          (L.confereTrailer ? 'sim' : 'NÃO') + '</b></span>' +
      '</div>' +
      resumoCompetencia(validas) +
      (semCadastro
        ? '<div class="aviso" style="margin:10px 0"><b>Retenção:</b> ' + semCadastro +
          ' nota(s) estão usando o que veio destacado na NF, que costuma não ser a retenção real do ' +
          'contrato. Configure as alíquotas no cliente (botão ao lado de cada tomador) — o cálculo passa ' +
          'a sair do cadastro, sobre o valor bruto.</div>'
        : '') +
      (L.problemas.length
        ? '<div class="aviso" style="margin:10px 0">' + L.problemas.map(U.esc).join('<br>') + '</div>' : '') +

      blocoTomadores(validas) +

      '<div class="ap-acoes">' +
        '<button class="btn-sm" id="fa-novo-projeto">+ Novo projeto</button>' +
        '<button class="btn-sm" id="fa-todos">Marcar todas</button>' +
        '<button class="btn-sm" id="fa-nada">Desmarcar</button>' +
        '<button class="btn-linha" id="fa-gerar"' + (marcadas.length ? '' : ' disabled') + '>' +
          'Gerar ' + marcadas.length + ' conta(s) a receber · ' + U.brl(somaSel) + '</button>' +
      '</div>' +

      '<div class="tabela-rolagem" style="margin:0 -14px">' +
      '<table><thead><tr><th style="width:24px"></th><th>NF</th><th>Emissão</th><th>Tomador</th>' +
      '<th>Projeto</th><th>Comp.</th><th class="num">Valor</th><th class="num">Retido</th>' +
      '<th class="num">Líquido</th><th>Situação</th></tr></thead><tbody>' +
      L.notas.map(function (n) {
        const lancada = jaLancada(n);
        const centro = centroDaNota(n);
        const ret = retencaoDe(n);
        /* outras notas do mesmo cliente ainda sem escolha própria */
        const irmas = porNota[kNota(n)] ? L.notas.filter(function (o) {
          return o !== n && !o.cancelada && !jaLancada(o) && !porNota[kNota(o)] &&
            o.tomador.documento === n.tomador.documento;
        }).length : 0;
        return '<tr class="' + (n.cancelada ? 'cancelada' : (sel.has(kNota(n)) && !lancada ? 'sel' : '')) + '">' +
          '<td>' + (n.cancelada || lancada ? '' :
            '<input type="checkbox" style="width:auto" data-nf="' + U.esc(kNota(n)) + '"' +
            (sel.has(kNota(n)) ? ' checked' : '') + '>') + '</td>' +
          '<td class="mono">' + U.esc(n.numero) + '</td>' +
          '<td class="mono">' + U.fData(n.emissao) + '</td>' +
          '<td class="desc" title="' + U.esc(n.discriminacao.slice(0, 300)) + '">' +
            U.esc(n.tomador.nome) + '<div class="sub">' + U.esc(n.tomador.documento) + ' · ' +
            U.esc(n.tomador.cidade) + '/' + U.esc(n.tomador.uf) + '</div></td>' +
          '<td>' + (n.cancelada ? '—' : lancada ? projetoLancado(n) :
            '<select data-centro-nf="' + U.esc(kNota(n)) + '" style="min-width:200px">' +
              '<option value="">Escolher…</option>' +
              opcoesProjeto(centro) + '</select>' +
            (irmas ? '<div><button class="btn-ghost" data-centro-irmas="' + U.esc(kNota(n)) + '">Usar nas outras ' + irmas +
              ' nota(s) deste cliente</button></div>' : '')) + '</td>' +
          '<td>' + (n.cancelada
            ? '<span class="mono">' + U.fComp(n.competencia) + '</span>'
            : '<input type="month" data-comp="' + U.esc(kNota(n)) + '" value="' + compDe(n) + '" style="min-width:112px">' +
              '<div><span class="badge ' + (ROT_ORIGEM[n.competenciaOrigem] || {}).cls + '">' +
                ((ROT_ORIGEM[n.competenciaOrigem] || {}).txt || '?') + '</span>' +
              (n.competenciaConflito ? ' <span class="badge b-reprovado" title="o período aponta ' +
                U.fComp(n.competenciaConflito) + '">divergente</span>' : '') + '</div>') + '</td>' +
          '<td class="num">' + U.brl(n.valor) + '</td>' +
          '<td class="num">' + (ret.total ? U.brl(ret.total) : '—') +
            '<div class="sub">' + (ret.retencoes.length ? ret.retencoes.map(function (r) { return r.tributo; }).join(' ') : 'sem retenção') + '</div>' +
            '<div><span class="badge ' + (ret.origem === 'nota_sem_cadastro' || ret.origem === 'nota_sem_cliente'
                ? 'b-pendente' : 'b-pago') + '">' +
              ({ projeto: 'do projeto', cadastro: 'do cliente' }[ret.origem] || 'da nota') + '</span></div></td>' +
          '<td class="num">' + U.brl(Math.round((n.valor - ret.total) * 100) / 100) + '</td>' +
          '<td>' + (n.cancelada
            ? '<span class="badge b-cancelado">cancelada</span>'
            : lancada ? '<span class="badge b-pago">no contas a receber</span>'
            : '<span class="badge b-aberto">a lançar</span>') + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>' +
      listaReceber();

    U.el('fa-saida').querySelectorAll('[data-nf]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        this.checked ? sel.add(this.dataset.nf) : sel.delete(this.dataset.nf);
        render();
      });
    });
    U.el('fa-saida').querySelectorAll('[data-comp]').forEach(function (i) {
      i.addEventListener('change', function () {
        comps[this.dataset.comp] = this.value;
        render();
      });
    });
    U.el('fa-saida').querySelectorAll('[data-centro-nf]').forEach(function (s2) {
      if (U.selectComBusca) U.selectComBusca(s2, { placeholder: 'Digite o nome do projeto…', flutuante: true });
      s2.addEventListener('change', function () {
        porNota[this.dataset.centroNf] = this.value;   // só esta nota
        render();
      });
    });
    U.el('fa-saida').querySelectorAll('[data-centro-irmas]').forEach(function (b) {
      b.addEventListener('click', function () {
        const base = L.notas.find(function (x) { return kNota(x) === this.dataset.centroIrmas; }.bind(this));
        if (!base) return;
        L.notas.forEach(function (o) {
          if (o !== base && !o.cancelada && !jaLancada(o) && !porNota[kNota(o)] &&
              o.tomador.documento === base.tomador.documento) porNota[kNota(o)] = porNota[kNota(base)];
        });
        render();
      });
    });
    U.el('fa-todos').addEventListener('click', function () {
      validas.forEach(function (n) { if (!jaLancada(n)) sel.add(kNota(n)); });
      render();
    });
    U.el('fa-nada').addEventListener('click', function () { sel.clear(); render(); });
    U.el('fa-gerar').addEventListener('click', gerar);
    /* Usa o cadastro COMPLETO de projeto (o mesmo de Cadastros): o
       formulário curto daqui criava projeto sem cliente, sem tipo de
       serviço e sem impostos, furando a regra de todo projeto ter
       cliente. */
    U.el('fa-novo-projeto').addEventListener('click', function () {
      if (ERP.cadastros && ERP.cadastros.editarProjeto) {
        ERP.cadastros.editarProjeto(null, function () { render(); });
      } else novoProjeto();
    });
    U.el('fa-saida').querySelectorAll('[data-cliente]').forEach(function (b) {
      b.addEventListener('click', function () { abrirCliente(this.dataset.cliente); });
    });
    (U.el('fa-saida').querySelectorAll('[data-receber]') || []).forEach(function (b) {
      b.addEventListener('click', function () { baixar(this.dataset.receber); });
    });
  }

  /* Competência é o campo que mais erra, porque não existe no layout:
     vem escrita na discriminação. Aqui fica claro de onde cada uma saiu
     e o que precisa de conferência antes de gerar. */
  function resumoCompetencia(validas) {
    const cont = { explicita: 0, periodo: 0, presumida: 0 };
    validas.forEach(function (n) { cont[n.competenciaOrigem] = (cont[n.competenciaOrigem] || 0) + 1; });
    const conflitos = validas.filter(function (n) { return n.competenciaConflito; });
    const partes = [];
    if (cont.explicita) partes.push(cont.explicita + ' dita na nota');
    if (cont.periodo) partes.push(cont.periodo + ' deduzida do período');
    if (cont.presumida) partes.push(cont.presumida + ' presumida (mês anterior à emissão)');
    return '<div class="aviso" style="margin:10px 0">' +
      '<b>Competência:</b> ' + partes.join(', ') + '. ' +
      (cont.presumida
        ? 'A competência não existe no layout do arquivo — vem escrita na discriminação. ' +
          'Corrija na coluna Comp. antes de gerar; quem emite a nota deveria sempre declarar o mês.'
        : 'Todas as competências vieram da própria nota.') +
      (conflitos.length
        ? '<br><b>Divergência:</b> ' + conflitos.map(function (n) {
            return 'NF ' + n.numero + ' diz ' + U.fComp(n.competencia) +
              ' mas o período aponta ' + U.fComp(n.competenciaConflito);
          }).join('; ') + '.'
        : '') + '</div>';
  }

  function blocoTomadores(validas) {
    const por = {};
    validas.forEach(function (n) {
      const k = n.tomador.documento;
      por[k] = por[k] || { nome: n.tomador.nome, n: 0, v: 0, liq: 0 };
      por[k].n++; por[k].v += n.valor; por[k].liq += n.valorLiquido;
    });
    const ids = Object.keys(por).sort(function (a, b) { return por[b].v - por[a].v; });
    return '<h2 style="font-size:12px;margin:16px 0 8px">Por tomador</h2>' +
      '<table><tbody>' + ids.map(function (k) {
        const cli = clientePorDoc(k);
        const cfg = cli && (cli.retencoes || []).length;
        return '<tr><td class="desc">' + U.esc(por[k].nome) + '<div class="sub">' + U.esc(k) + '</div></td>' +
          '<td class="num">' + por[k].n + ' nota(s)</td>' +
          '<td class="num">' + U.brl(Math.round(por[k].v * 100) / 100) + '</td>' +
          '<td>' + (cfg
            ? '<span class="badge b-pago">retenção cadastrada</span><div class="sub">' +
              cli.retencoes.map(function (r) { return r.tributo + ' ' + U.num(r.aliquota) + '%'; }).join(' · ') + '</div>'
            : '<span class="badge b-pendente">sem cadastro</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-cliente="' + U.esc(k) + '">Retenções</button></td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* Projeto que ainda não existe se cadastra aqui, sem sair da tela. */
  function novoProjeto() {
    ERP.app.modal({
      titulo: 'Novo projeto',
      corpo:
        '<label>Nome do projeto</label><input id="np-nome" placeholder="Ex.: Hospital Municipal de Magé">' +
        '<div class="row2"><div><label>Apelido (aparece nas listas)</label><input id="np-curto"></div>' +
        '<div><label>Código</label><input id="np-codigo" inputmode="numeric"></div></div>' +
        '<div class="row2"><div><label>Dia do recebimento</label>' +
          '<input id="np-dia" type="number" min="1" max="31" value="15"></div>' +
        '<div><label>Mês do recebimento</label><select id="np-mes">' +
          '<option value="1">mês seguinte à competência</option>' +
          '<option value="2">dois meses depois</option>' +
          '<option value="0">mesmo mês</option></select></div></div>' +
        '<label>Apelidos para reconhecimento automático</label>' +
        '<input id="np-aliases" placeholder="separados por vírgula — ex.: MAGÉ, HMM">' +
        '<div class="ajuda">O sistema usa esses apelidos para achar o projeto no nome do tomador da NF ' +
        'e no arquivo de produtividade.</div>',
      acoes: [{ txt: 'Cadastrar projeto', cls: 'btn-aprovar', fn: function () {
        const nome = U.val('np-nome');
        if (!nome) return ERP.app.aviso('Informe o nome do projeto.', 'erro');
        const cod = U.val('np-codigo') ||
          String(D.centros.filter(function (c) { return c.tipo === 'projeto'; }).length + 1).padStart(3, '0');
        const id = 'p' + cod + '-' + Date.now().toString(36);
        D.centros.push({
          id: id, nome: nome, curto: U.val('np-curto') || nome.slice(0, 18),
          codigo: cod, tipo: 'projeto', ativo: true,
          recebimento_dia: parseInt(U.val('np-dia'), 10) || 15,
          recebimento_mes_offset: parseInt(U.val('np-mes'), 10),
          aliases: U.val('np-aliases').split(',').map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length; })
        });
        ERP.app.fecharModal();
        ERP.app.aviso('Projeto "' + nome + '" cadastrado. Já aparece nas listas.', 'ok');
        render();
      } }]
    });
  }

  /* Alíquotas de retenção do cliente: é daqui que sai a retenção. */
  function abrirCliente(doc) {
    /* v152: `lote` é nulo até alguém importar um XML. A função já
       previa nota ausente; faltava prever lote ausente, e assim ela
       serve também para corrigir a retenção de um cliente sem ter
       nota nenhuma na mão. */
    const nota = ((lote && lote.notas) || [])
      .find(function (n) { return n.tomador.documento === doc; }) || { tomador: {} };
    const cli = clientePorDoc(doc);
    const atuais = {};
    (cli && cli.retencoes ? cli.retencoes : []).forEach(function (r) { atuais[r.tributo] = r.aliquota; });
    const daNota = {};
    (nota.retencoes || []).forEach(function (r) {
      daNota[r.tributo] = nota.valor ? Math.round(r.valor / nota.valor * 10000) / 100 : 0;
    });
    const TRIB = ['ISS', 'IRRF', 'PIS', 'COFINS', 'CSLL', 'INSS'];

    ERP.app.modal({
      titulo: 'Retenções de ' + (nota.tomador.nome || doc),
      corpo:
        '<div class="ajuda" style="margin-bottom:8px">Alíquota em % sobre o valor bruto da nota. Deixe zero no ' +
        'que o cliente não retém. Com isto preenchido, o sistema para de usar o que vem destacado na NF.</div>' +
        '<div class="row3">' + TRIB.map(function (t) {
          return '<div><label>' + t + ' (%)</label><input id="rt-' + t + '" class="num" inputmode="decimal" value="' +
            U.num(atuais[t] || 0) + '">' +
            (daNota[t] ? '<div class="ajuda">na NF: ' + U.num(daNota[t]) + '%</div>' : '') + '</div>';
        }).join('') + '</div>' +
        '<label>Projeto padrão deste cliente</label><select id="rt-centro">' +
          '<option value="">Nenhum</option>' +
          D.centros.filter(function (c) { return c.ativo; }).map(function (c) {
            return '<option value="' + c.id + '"' +
              ((cli && cli.centro_padrao === c.id) ? ' selected' : '') + '>' + U.esc(c.curto || c.nome) + '</option>';
          }).join('') + '</select>',
      acoes: [{ txt: 'Salvar cadastro', cls: 'btn-aprovar', fn: function () {
        const retencoes = TRIB.map(function (t) {
          return { tributo: t, aliquota: U.parseValor(U.val('rt-' + t)) };
        }).filter(function (r) { return r.aliquota > 0; });
        /* v152: PELO STORE, não direto na memória. Era aqui que a
           retenção cadastrada se perdia: o formulário escrevia no
           objeto vivo e nunca chamava o store — e é a chamada ao
           store que agenda a gravação no banco. O mesmo defeito já
           tinha sido corrigido em Cadastros › Clientes e sobreviveu
           aqui, porque a regra morava em dois lugares. */
        const res = S.salvarRetencoesCliente(doc, retencoes,
          U.val('rt-centro') || null, nota.tomador.nome);
        if (ERP.app.erroDoRetorno(res)) return;
        ERP.app.fecharModal();
        ERP.app.aviso(retencoes.length
          ? 'Retenções salvas: ' + retencoes.map(function (r) { return r.tributo + ' ' + U.num(r.aliquota) + '%'; }).join(', ') + '.'
          : 'Cliente salvo sem retenção.', 'ok');
        render();
      } }]
    });
  }

  /* ── geração ────────────────────────────────────────────*/
  function gerar() {
    const alvo = lote.notas.filter(function (n) {
      return !n.cancelada && sel.has(kNota(n)) && !jaLancada(n);
    });
    let feitas = 0, semProjeto = 0, aConferir = 0, erros = [];
    alvo.forEach(function (n) {
      const centro = centroDaNota(n);
      if (!centro) { semProjeto++; return; }
      const ret = retencaoDe(n);
      if (/^grupo:/.test(centro)) {
        const rg = S.faturarGrupo({
          grupo: centro.slice(6), competencia: compDe(n), valor: n.valor,
          numero: n.numero, emissao: n.emissao, nf_chave: n.chave || n.verificacao,
          cliente_doc: n.tomador.documento, cliente_nome: n.tomador.nome,
          discriminacao: n.discriminacao,
          valor_retido: ret.total, retencoes: ret.retencoes, retencao_origem: ret.origem,
          competencia_presumida: n.competenciaPresumida && !comps[kNota(n)],
          forcar_sem_liberacao: true, sem_base_no_principal: true
        });
        if (rg.ok && n.xml && rg.receber) ERP.espelhoNfse.guardarXml(rg.receber.id, n.xml);   // v278: DANFSe sai do XML
        if (rg.ok) feitas++; else erros.push('NF ' + n.numero + ': ' + rg.erro);
        return;
      }
      const r = S.criarReceber({
        numero: n.numero, nf_chave: n.chave || n.verificacao, emissao: n.emissao,
        empresa: (empresaDaNota(n) || {}).id || undefined, nf_padrao: n.padrao || undefined,
        cliente_doc: n.tomador.documento, cliente_nome: n.tomador.nome,
        centro: centro, conta: '1.01',
        competencia: compDe(n),
        competencia_presumida: n.competenciaPresumida && !comps[kNota(n)],
        vencimento: previsaoDe(centro, compDe(n), n.tomador.documento),
        valor_bruto: n.valor,
        valor_retido: ret.total, retencoes: ret.retencoes, retencao_origem: ret.origem,
        glosa_prevista: 0, discriminacao: n.discriminacao,
        /* v236: NOTA JÁ EMITIDA NO PORTAL é fato — entra no contas a
           receber mesmo sem produtividade, sem previsão ou com a esteira
           parada (nota antiga não vai ter fechamento). A trava da
           esteira segura a EMISSÃO de nota nova, não o registro da que
           já existe. */
        forcar_sem_liberacao: true
      });
      if (r.ok && n.xml && r.receber) ERP.espelhoNfse.guardarXml(r.receber.id, n.xml);   // v278: DANFSe sai do XML
      if (r.ok) { feitas++; aConferir += (r.aConferir || 0); }
      else erros.push('NF ' + n.numero + ': ' + r.erro);
    });
    sel.clear();
    render();
    ERP.app.atualizarContadores();
    ERP.app.aviso(feitas + ' conta(s) a receber gerada(s)' +
      (aConferir ? '. ' + aConferir + ' bateu(ram) com previsão e esperam conferência em Contas a receber' : '') +
      (semProjeto ? ', ' + semProjeto + ' sem projeto definido (escolha na coluna Projeto)' : '') +
      (erros.length ? '. ' + erros[0] : '.'), semProjeto || erros.length ? 'erro' : 'ok');
  }

  // prazo em dias a partir do fim da competência, do cliente ou do projeto
  function previsaoDe(centroId, comp, clienteDoc) {
    const pz = S.prazoDe(centroId, clienteDoc);
    return S.dataPrevista(comp || U.mesAtual(), pz.dias);
  }

  /* ── contas a receber já geradas ────────────────────────
     Usa listarReceber (e não contasReceber) de propósito: o filtro
     padrão tira substituído e cancelado. Antes, a previsão que a nota
     tinha acabado de substituir continuava na lista — e, pior, entrava
     no total de "A receber", inflando o mês inteiro. */
  function listaReceber() {
    /* "já geradas" é o título deste painel, e previsão não é gerada:
       ela é calculada na hora e não tem linha no banco. Desde a v133
       `listarReceber` mistura as duas coisas para a TELA do contas a
       receber; aqui, onde se dá baixa e se emite nota, só entra o que
       existe de verdade — senão apareceria um botão "Baixar" para um
       título que não existe. */
    const rs = S.listarReceber({}).filter(function (r) { return !r.previsao; });
    if (!rs.length) return '';
    const aberto = rs.filter(S.receberAberto)
      .reduce(function (s, r) { return s + r.valor_liquido; }, 0);
    const recebido = rs.reduce(function (s, r) { return s + (r.valor_recebido || 0); }, 0);
    return '<h2 style="font-size:12px;margin:18px 0 8px">Contas a receber</h2>' +
      '<div class="pr-confere"><span>A receber <b>' + U.brl(aberto) + '</b></span>' +
      '<span>Recebido <b>' + U.brl(recebido) + '</b></span></div>' +
      '<div class="tabela-rolagem" style="margin:8px -14px 0"><table><thead><tr>' +
      '<th>NF</th><th>Cliente</th><th>Projeto</th><th>Comp.</th><th>Previsão</th>' +
      '<th class="num">Bruto</th><th class="num">Retido</th><th class="num">Líquido</th>' +
      '<th>Situação</th><th></th></tr></thead><tbody>' +
      rs.map(function (r) {
        const c = D.centro(r.centro) || {};
        return '<tr><td class="mono">' + U.esc(r.numero) + '</td>' +
          '<td class="desc">' + U.esc(r.cliente_nome) + '</td>' +
          '<td>' + U.esc(c.curto || '—') + '</td>' +
          '<td class="mono">' + U.fComp(r.competencia) + '</td>' +
          '<td class="mono">' + U.fData(r.vencimento) + '</td>' +
          '<td class="num">' + U.brl(r.valor_bruto) + '</td>' +
          '<td class="num">' + U.brl(r.valor_retido) + '</td>' +
          '<td class="num">' + U.brl(r.valor_liquido) + '</td>' +
          '<td>' + situacao(r) + '</td>' +
          '<td class="acoes">' + (r.status !== 'recebido' && S.pode('pagar')
            ? '<button class="btn-sm btn-pagar" data-receber="' + r.id + '">Baixar</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* A etiqueta tem que dizer o que a linha é. Estava fixa em
     "faturado" para tudo que não fosse recebido, então previsão
     confirmada aparecia como nota emitida. */
  function situacao(r) {
    if (r.status === 'recebido') {
      return '<span class="badge b-pago">recebido ' + U.fData(r.recebido_em) + '</span>' +
        (r.glosa_real > 0.004 ? '<div class="sub">glosa ' + U.brl(r.glosa_real) + '</div>' : '');
    }
    if (r.status === 'previsto') return '<span class="badge b-pendente">previsto</span>';
    return '<span class="badge b-aberto">faturado</span>';
  }

  /* Recebimento abaixo do líquido esperado não tem resposta certa
     sozinha — mostra os números num modal de verdade, com Quitar,
     Manter resíduo, e o X/Fechar de sempre pra quem preferir não
     decidir agora (corrigir o faturamento, lançar uma glosa manual,
     e voltar depois). */
  /* Em qual conta o dinheiro entrou. Sem isso a baixa não pertence a
     saldo nenhum — e somá-la em todos foi o defeito corrigido na
     integração. As contas da empresa do título vêm primeiro, mas as
     outras continuam escolhíveis: recebimento na conta errada
     acontece e precisa poder ser registrado como foi. */
  function opcoesConta(r) {
    const emp = S.empresaDoCentro(r.centro);
    const ativas = D.bancos.filter(function (b) { return b.ativo !== false; });
    const daEmpresa = ativas.filter(function (b) { return emp && b.empresa === emp; });
    const outras = ativas.filter(function (b) { return daEmpresa.indexOf(b) < 0; });
    const opt = function (b) {
      return '<option value="' + b.id + '">' + U.esc(b.apelido || b.nome || b.id) + '</option>';
    };
    if (!daEmpresa.length) return ativas.map(opt).join('');
    return daEmpresa.map(opt).join('') +
      (outras.length ? '<optgroup label="Outras empresas do grupo">' +
        outras.map(opt).join('') + '</optgroup>' : '');
  }

  /* ── BAIXA COM VÁRIOS PAGAMENTOS (v224) ────────────────
     A nota pode ter sido paga em 2 ou 3 vezes. Cada pagamento é uma
     linha (data, valor LÍQUIDO que caiu no banco, conta); "Adicionar
     pagamento" abre outra. Antes de registrar, a pessoa diz se ainda
     CONSTA SALDO EM ABERTO — o título continua a receber pelo que
     falta — ou se a nota está quitada e a diferença é glosa. A
     retenção de cada pagamento é a proporção do que ele quitou: é o
     número que vai para o imposto do mês do recebimento. */
  function baixar(id, depois) {
    const r = S.contasReceber().find(function (x) { return x.id === id; });
    if (!r) return;
    const jaRec = Math.round((r.valor_recebido || 0) * 100) / 100;
    const saldo = S.saldoReceberDe(r);
    let n = 0;
    const linhaPg = function (i, valor) {
      return '<div class="rb-pg row3" data-pg="' + i + '" style="align-items:end">' +
        '<div><label>Data do crédito</label><input type="date" class="rb-data" value="' + U.hoje() + '"></div>' +
        '<div><label>Valor líquido recebido</label><input class="num rb-valor" value="' + (valor ? U.num(valor) : '') + '"></div>' +
        '<div style="display:flex;gap:6px;align-items:end"><div style="flex:1"><label>Conta de crédito *</label>' +
          '<select class="rb-banco">' + opcoesConta(r) + '</select></div>' +
          (i > 0 ? '<button type="button" class="btn-sm btn-cancelar rb-tirar" title="tirar este pagamento">✕</button>' : '') +
        '</div></div>';
    };
    ERP.app.modal({
      titulo: 'Baixar recebimento · NF ' + r.numero,
      corpo:
        '<div class="resumo-linha"><span>Cliente</span><span class="v">' + U.esc(r.cliente_nome) + '</span></div>' +
        '<div class="resumo-linha"><span>Bruto</span><span class="v">' + U.brl(r.valor_bruto) + '</span></div>' +
        '<div class="resumo-linha"><span>Retido na fonte</span><span class="v">' + U.brl(r.valor_retido) + '</span></div>' +
        '<div class="resumo-linha"><span>Líquido da nota</span><span class="v">' + U.brl(r.valor_liquido) + '</span></div>' +
        (jaRec > 0.004
          ? '<div class="resumo-linha"><span>Já recebido</span><span class="v">' + U.brl(jaRec) + '</span></div>' +
            '<div class="resumo-linha"><span><b>Saldo a receber</b></span><span class="v"><b>' + U.brl(saldo) + '</b></span></div>'
          : '') +
        '<div id="rb-pgs" style="margin-top:8px">' + linhaPg(n++, saldo) + '</div>' +
        '<button type="button" class="btn-sm" id="rb-mais" style="margin-top:6px">+ Adicionar pagamento</button>' +
        '<div id="rb-resumo" style="margin-top:10px"></div>' +
        '<div id="rb-decide" style="margin-top:8px;display:none">' +
          '<label style="font-weight:400;display:flex;gap:6px;align-items:flex-start"><input type="radio" name="rb-dec" value="residual" checked style="width:auto;margin-top:3px">' +
            '<span><b>Consta saldo em aberto</b> — <span id="rb-resta-txt"></span> continua a receber deste cliente</span></label>' +
          '<label style="font-weight:400;display:flex;gap:6px;align-items:flex-start;margin-top:4px"><input type="radio" name="rb-dec" value="quitar" style="width:auto;margin-top:3px">' +
            '<span><b>Nota quitada</b> — a diferença é glosa ou desconto do cliente, não há mais nada a receber</span></label>' +
        '</div>',
      aoAbrir: function () {
        const pgs = U.el('rb-pgs');
        const ler = function () {
          return Array.from(pgs.querySelectorAll('.rb-pg')).map(function (div) {
            const v = div.querySelector('.rb-valor').value;
            return { data: div.querySelector('.rb-data').value, valor: v.trim() === '' ? null : U.parseValor(v),
              banco: div.querySelector('.rb-banco').value };
          });
        };
        const atualizar = function () {
          const ls = ler();
          const tot = Math.round(ls.reduce(function (a, p) { return a + (isFinite(p.valor) && p.valor > 0 ? p.valor : 0); }, 0) * 100) / 100;
          const resta = Math.round((saldo - tot) * 100) / 100;
          const ret = S.retencoesDoRecebimento ? S.retencoesDoRecebimento(r, Math.min(tot, saldo)) : null;
          U.el('rb-resumo').innerHTML =
            '<div class="resumo-linha"><span>Total destes pagamentos</span><span class="v">' + U.brl(tot) + '</span></div>' +
            (ret && ret.total > 0.004
              ? '<div class="resumo-linha"><span>Retenção correspondente</span><span class="v">' + U.brl(ret.total) +
                '<div class="sub">' + Object.keys(ret.por).map(function (k) { return k + ' ' + U.brl(ret.por[k]); }).join(' · ') + '</div></span></div>'
              : '') +
            '<div class="resumo-linha"><span>' + (resta > 0.004 ? 'Falta receber' : resta < -0.004 ? 'Acima do líquido' : 'Saldo') +
              '</span><span class="v' + (resta > 0.004 ? ' erro' : '') + '">' + U.brl(Math.abs(resta)) + '</span></div>';
          const abaixo = tot > 0 && resta > 0.004;
          U.el('rb-decide').style.display = abaixo ? '' : 'none';
          if (abaixo) U.el('rb-resta-txt').textContent = U.brl(resta);
        };
        pgs.addEventListener('input', atualizar);
        pgs.addEventListener('change', atualizar);
        pgs.addEventListener('click', function (e) {
          const b = e.target.closest ? e.target.closest('.rb-tirar') : null;
          if (b) { b.closest('.rb-pg').remove(); atualizar(); }
        });
        U.el('rb-mais').addEventListener('click', function () {
          const ls = ler();
          const tot = ls.reduce(function (a, p) { return a + (p.valor > 0 ? p.valor : 0); }, 0);
          const resta = Math.max(0, Math.round((saldo - tot) * 100) / 100);
          /* o primeiro vem com o saldo inteiro; ao abrir um segundo, quem
             paga em partes já sabe o valor de cada uma — campo vazio */
          pgs.insertAdjacentHTML('beforeend', linhaPg(n++, null));
          const nova = pgs.lastElementChild;
          nova.querySelector('.rb-banco').value = (ls[ls.length - 1] || {}).banco || nova.querySelector('.rb-banco').value;
          nova.querySelector('.rb-valor').placeholder = resta > 0 ? 'falta ' + U.num(resta) : '';
          nova.querySelector('.rb-valor').focus();
          atualizar();
        });
        atualizar();
      },
      acoes: [{ txt: 'Registrar recebimento', cls: 'btn-pagar', fn: function () {
        const pagamentos = Array.from(U.el('rb-pgs').querySelectorAll('.rb-pg')).map(function (div) {
          const v = div.querySelector('.rb-valor').value;
          return { data: div.querySelector('.rb-data').value, valor: v.trim() === '' ? null : U.parseValor(v),
            banco: div.querySelector('.rb-banco').value };
        }).filter(function (p) { return p.valor !== null; });
        if (pagamentos.some(function (p) { return !p.banco; })) return ERP.app.aviso('Escolha a conta de crédito de cada pagamento.', 'erro');
        const dec = (document.querySelector('input[name="rb-dec"]:checked') || {}).value || 'residual';
        /* v320: acima do líquido (retenção menor / nota cheia) — ou
           retenção maior — pergunta imposto a imposto, na mesma janela
           da conciliação */
        const gravar = function (dd) {
          const res = S.receberBaixas(id, Object.assign({ pagamentos: pagamentos, decisao: dec },
            dd ? { decisao: dd.decisao, retencoes_reais: dd.retencoes_reais } : {}));
          if (res.decidir && ERP.conciliacao && ERP.conciliacao.perguntarRecebimento) {
            return ERP.conciliacao.perguntarRecebimento(res, gravar);
          }
          if (ERP.app.erroDoRetorno(res)) return;
          ERP.app.fecharModal();
          ERP.app.aviso(res.n + ' pagamento(s) registrado(s).' +
            (res.resta > 0.004 ? ' Continua a receber ' + U.brl(res.resta) + ' desta nota.'
              : res.glosa > 0.004 ? ' Nota quitada, com glosa de ' + U.brl(res.glosa) + '.' : ' Nota quitada.'), 'ok');
          if (lote) render();
          if (depois) depois();
          ERP.app.atualizarContadores();
        };
        gravar();
      } }]
    });
  }

  return { montar: montar, renderAcoesPend: renderAcoesPend, documentoDoFaturamento: documentoDoFaturamento, render: render, baixar: baixar, emitirNacional: emitirNacional, renderCobertura: renderCobertura,
    /* A aba Previsões mora em ui-previsoes.js e usa o MESMO filtro —
       uma regra, não duas. */
    noSubmodulo: noSub, marcaSemClassificacao: marcaSemClass,
    /* Refeito ao abrir o módulo: o alerta depende dos projetos, que
       chegam do banco depois da montagem. Junto, os contadores. */
    renderSub: function () { renderSub(); atualizarAlertaFat(); },
    submodulo: function () { return sub; },
    renderStatus: renderStatus, renderResultado: renderResultado, atualizarAlertaFat: atualizarAlertaFat,
    /* v152: exposta para que a prova consiga ABRIR esta janela e
       clicar em Salvar. O defeito das retenções perdidas estava
       exatamente aqui — no que a tela faz ao salvar, não no store,
       que estava certo. Prova que chama o store direto não vê esse
       defeito: foi o que deixou ele passar. */
    abrirCliente: abrirCliente, revisarFaturamento: revisarFaturamento, confirmarEAutorizar: confirmarEAutorizar };
})();
