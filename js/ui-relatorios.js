/* ERP · ui-relatorios.js — os relatórios que saem de graça quando a
   competência e o caixa são guardados separados. */
window.ERP = window.ERP || {};

ERP.relatorios = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let atual = 'aPagarReceber';   // os dois do financeiro vêm primeiro

  function montar() {
    U.el('rel-tipo').addEventListener('change', function () { atual = this.value; render(); });
    U.el('rel-exportar').addEventListener('click', () => {
      /* v294: os relatórios com exportação própria vão direto para
         ela — cada um confere se tem o que exportar. Antes passavam
         pela conferência da PRIMEIRA tabela da tela: na movimentação
         bancária essa é a da primeira conta, e quando ela não teve
         movimento no dia o sistema dizia "nada para exportar" com as
         outras contas cheias na tela. */
      if (atual === 'faturamento') return exportarFaturamento();
      if (atual === 'aPagarReceber' || atual === 'pagasRecebidas') return exportarPeriodo();
      if (atual === 'mutuos') return exportarMutuos();
      if (atual === 'lancamentos') return exportarLancamentos();
      if (atual === 'movBancaria') return exportarMovBancaria();
      /* Nos outros, a tabela com mais linhas é a do relatório. */
      let dados = null;
      document.querySelectorAll('#rel-saida table').forEach(function (t) {
        const d = ERP.exportar.deTabela(t);
        if (d && d.linhas.length && (!dados || d.linhas.length > dados.linhas.length)) dados = d;
      });
      if (!dados || !dados.linhas.length) return ERP.app.aviso('Nada para exportar neste relatório.', 'erro');
      /* LEGENDA EM TODO RELATÓRIO: nome, empresa e período. Os dois
         relatórios de contas já tinham; os outros saíam como uma
         tabela solta, e quem recebia não sabia de que empresa nem de
         que período era aquilo. */
      const e = D.empresa || {};
      ERP.exportar.abrir(Object.assign({
        nome: 'relatorio-' + atual,
        titulo: NOMES[atual] || 'Relatório',
        cabecalho: [
          [NOMES[atual] || 'Relatório'],
          [e.nome || '' + (e.cnpj ? ' · CNPJ ' + e.cnpj : '')],
          [periodoTexto()],
          ['Emitido em ' + U.fData(U.hoje()) + ' por ' + ((S.usuario() || {}).nome || '')]
        ]
      }, dados));
    });
    U.el('rel-imprimir').addEventListener('click', () => window.print());
  }

  function render() {
    if (U.el('rel-tipo').value !== atual) U.el('rel-tipo').value = atual;
    U.el('rel-saida').innerHTML =
      atual === 'gerencial' ? timbrado(ger.regime === 'caixa'
          ? 'o que de fato entrou e saiu em cada mês'
          : 'o resultado do período, com a despesa da casa rateada pelo faturamento') +
        filtrosGerencial() + dreGerencial() :
      atual === 'dre'       ? timbrado('o que entrou e saiu por competência') + filtrosMes() + dre() :
      atual === 'empresas'  ? timbrado('resultado por empresa do grupo') + filtrosMes() + porEmpresa() :
      atual === 'centro'    ? timbrado('quanto cada centro consumiu no mês') + filtrosMes() + porCentro() :
      atual === 'lancamentos' ? timbrado('todo o contas a pagar da competência — pago, em aberto e previsto — linha a linha, para conferir a classificação') +
        filtrosMes(filtrosLanc()) + lancamentos() :
      atual === 'fluxo'     ? timbrado('caixa realizado e previsto, dia a dia dentro do período') + filtrosPeriodo() + fluxo() :
      atual === 'fluxoCompleto' ? timbrado('a planilha com fórmulas, para abrir no Excel e mexer') +
        fluxoCompleto() :
      atual === 'setortipo' ? timbrado('produtividade por setor e tipo de plantão') + filtrosMes() + porSetorTipo() :
      atual === 'fluxoDiario' ? timbrado('os próximos dias, com o saldo andando dia a dia') + fluxoDiario() :
      atual === 'aPagarReceber' ? timbrado('o que vence no período, com saldo corrido') + aPagarReceber() :
      atual === 'pagasRecebidas' ? timbrado('o que foi baixado no período') + pagasRecebidas() :
      atual === 'movBancaria' ? timbrado('tudo o que passou pela conta, linha a linha do extrato, para bater com o banco') +
        filtrosPeriodo(filtroBancoRel()) + movBancaria() :
      atual === 'mutuos' ? timbrado('quanto uma empresa do grupo deve à outra, e o que mudou no período') +
        filtrosPeriodo() + mutuos() :
      atual === 'faturamento' ? timbrado('quais projetos foram faturados, quais não, e quanto deu') +
        filtrosFaturamento() + faturamentoPorProjeto() :
      atual === 'fatEmissao' ? timbrado('as notas emitidas no período, por dia de emissão') +
        filtrosPeriodo() + fatPorEmissao() :
      atual === 'fatCompetencia' ? timbrado('o previsto, o faturado e o que falta faturar no mês') +
        filtrosCompetencia() + fatPorCompetencia() :
      atual === 'comparativoProd' ? timbrado('quanto a produtividade pesa sobre o faturamento, mês a mês') +
        filtrosComparativo() + comparativo() :
                               timbrado('receita, custo e margem por projeto') + filtrosMes() + projeto();
    if (['dre', 'empresas', 'centro', 'setortipo', 'projeto', 'lancamentos'].indexOf(atual) >= 0) ligarFiltrosMes();
    if (atual === 'lancamentos') ligarFiltrosLanc();
    if (atual === 'gerencial') ligarGerencial();
    if (atual === 'setortipo') ligarFiltrosSetorTipo();
    if (atual === 'faturamento') ligarFiltrosFaturamento();
    if (atual === 'fatCompetencia') ligarFiltrosCompetencia();
    if (atual === 'comparativoProd') ligarFiltrosComparativo();
    if (atual === 'fluxoCompleto') ligarFluxoCompleto();
    /* Este não tem tabela: exportar e imprimir não têm o que pegar, e
       botão que não faz nada é botão que ensina a desconfiar. */
    const semTabela = atual === 'fluxoCompleto';
    ['rel-exportar', 'rel-imprimir'].forEach(function (id) {
      if (U.el(id)) U.el(id).style.display = semTabela ? 'none' : '';
    });
    ligarPeriodo();   // o período vale pra todos os relatórios agora
    if (U.el('fd-dias')) {
      U.el('fd-dias').addEventListener('change', function () { fdDias = +this.value; render(); });
      U.el('fd-sem-venc').addEventListener('change', function () { fdSemVencidos = this.checked; render(); });
      U.el('fd-saldo').addEventListener('change', function () { fdSaldo = U.parseValor(this.value); render(); });
    }
    /* As colunas de número são todas iguais entre si, e a largura
       dessa igualdade sai do espaço que existe: com treze colunas
       (doze meses e o total) a tabela saía pela direita da tela. */
    U.ajustarColunas(U.el('rel-saida'));
  }

  /* Base dos relatórios de resultado, já recortada pelo PERÍODO: antes
     DRE, centro de custo e projeto mostravam a base inteira, sem
     nenhuma forma de recortar. O recorte é por COMPETÊNCIA, que é como
     esses três leem o mundo. */
  const compIni = () => U.compDe(per.de);
  const compFim = () => U.compDe(per.ate);
  /* PREVISÃO NÃO É FATO (v133).

     Os três relatórios que leem daqui — DRE por competência, Total
     por centro de custo e Resultado por projeto — respondem "o que
     aconteceu". Previsão de despesa, porém, cria parcela DE VERDADE
     em `st.parcelas`, com status 'previsto', e `todasParcelas` não
     filtra status nenhum: o aluguel previsto até 2027 entrava no
     resultado como se já fosse custo incorrido, inflando o custo de
     todo centro e de todo projeto que tivesse previsão lançada.

     O DRE gerencial já se defendia sozinho (`dre-gerencial.js`:
     "Previsão não é fato: entra no fluxo de caixa projetado, não no
     resultado"). Os outros três não — e divergiam dele, cada um
     dando um número diferente para a mesma pergunta.

     Previsão continua inteira nos relatórios de CAIXA, que é onde
     ela responde alguma coisa. */
  const validas = () => S.todasParcelas().filter(function (p) {
    return p.status !== 'cancelado' && p.status !== 'previsto' &&
      (p.comp || '') >= compIni() && (p.comp || '') <= compFim();
  });

  /* ── relatórios do financeiro por período ───────────────
     No formato da planilha que o financeiro já usa: um arquivo por
     relatório, com uma aba só, cabeçalho com período (e saldo bancário,
     no de projeção) e os totais no rodapé. */
  let per = { de: U.mesAtual() + '-01', ate: U.compDe(U.addMeses(U.mesAtual() + '-01', 1)) + '-01' };
  per.ate = U.addDias(per.ate, -1);

  /* Timbrado padrão: empresa, nome do relatório e período. Antes cada
     relatório começava direto na tabela, e o arquivo impresso não dizia
     de que empresa nem de que período era. */
  const NOMES = {
    aPagarReceber: 'Contas a pagar e a receber', pagasRecebidas: 'Contas pagas e recebidas', mutuos: 'Mútuo entre empresas',
    movBancaria: 'Movimentação bancária',
    fluxoDiario: 'Fluxo de caixa diário',
    gerencial: 'DRE gerencial',
    dre: 'DRE por competência', empresas: 'Resultado por empresa', centro: 'Total por centro de custo',
    projeto: 'Resultado por projeto', fluxo: 'Fluxo de caixa',
    lancamentos: 'Lançamentos por centro de custo e natureza',
    fluxoCompleto: 'Fluxo de caixa completo (Excel)', setortipo: 'Custos por setor/tipo',
    faturamento: 'Faturamento por projeto',
    fatEmissao: 'Faturamento por data de emissão',
    fatCompetencia: 'Faturado x a faturar por competência',
    comparativoProd: 'Produtividade sobre faturamento — comparativo'
  };
  /* No relatório de faturamento o recorte pode ser por competência —
     mostrar "Período: 01/10 a 31/10" ali confundiria com o filtro
     geral, que não é o que está valendo. */
  /* A competência é "aaaa-mm"; o cabeçalho fala em dia. O último
     dia do mês sai do próprio calendário (dia 0 do mês seguinte), e
     não de uma tabela de 28/30/31 que esquece fevereiro bissexto. */
  const primeiroDiaDe = comp => String(comp || U.mesAtual()) + '-01';
  const ultimoDiaDe = function (comp) {
    const p = String(comp || U.mesAtual()).split('-');
    const d = new Date(Number(p[0]), Number(p[1]), 0);
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  };
  const periodoTexto = () => {
    if (atual === 'fluxoCompleto') {
      if (!fcPer.de && !fcPer.ate) return 'Período: tudo — realizado inteiro e previsto à frente';
      return 'Período: ' + (fcPer.de ? U.fData(fcPer.de) : 'início') + ' a ' +
        (fcPer.ate ? U.fData(fcPer.ate) : 'sem limite');
    }
    if (atual === 'faturamento' && fatModo === 'competencia') return 'Competência ' + U.fComp(fatComp);
    if (atual === 'fatCompetencia') return 'Competência ' + U.fComp(fatComp);
    if (atual === 'comparativoProd') {
      return 'Comparando ' + U.fComp(compA) + ' com ' + U.fComp(compB) +
        ' · alerta acima de ' + U.num(limAlerta) + ' ponto(s)';
    }
    /* O DRE GERENCIAL TEM RECORTE PRÓPRIO, por competência, e era o
       único com filtro próprio sem ramo aqui: a tabela obedecia o
       De/Até escolhido e o cabeçalho continuava imprimindo o
       período do filtro geral do módulo. Num relatório que sai para
       contador e para órgão, o cabeçalho mentindo sobre o período
       é pior do que não ter cabeçalho. */
    if (atual === 'gerencial') {
      const ini = primeiroDiaDe(ger.de);
      const fim = ultimoDiaDe(ger.ate);
      return 'Período: ' + U.fData(ini) + ' a ' + U.fData(fim) +
        ' · regime de ' + (ger.regime === 'caixa' ? 'caixa' : 'competência');
    }
    return 'Período: ' + U.fData(per.de) + ' a ' + U.fData(per.ate);
  };
  function timbrado(sub) {
    const e = D.empresa || {};
    return '<div class="rel-timbre">' +
      /* A marca encabeça todo relatório. Documento que sai da
         empresa sem identificação vira papel solto na mesa de quem
         recebe — e esses relatórios vão para hospital, contador e
         órgão público. */
      '<div class="marca-doc">' + ERP.marca.img({ altura: 23 }) + '</div>' +
      '<div class="rel-emp">' + U.esc(e.nome || 'HJM Dom Pedro') +
        (e.cnpj ? '<span class="sub"> · CNPJ ' + U.esc(e.cnpj) + '</span>' : '') + '</div>' +
      '<h2 style="margin:2px 0 0">' + U.esc(NOMES[atual] || 'Relatório') +
        '<span class="sub">' + U.esc(sub || '') + '</span></h2>' +
      '<div class="sub">' + periodoTexto() + ' · emitido em ' + U.fData(U.hoje()) +
        ' por ' + U.esc((S.usuario() || {}).nome || '') + '</div></div>';
  }

  /* Os atalhos mudam com o relatório: nos que olham para frente (o que
     vence) faz sentido "Hoje" e "Próximos 30 dias"; no que olha para
     trás (o que foi baixado), o atalho útil é "Mês anterior". */
  /* ── faturamento por projeto ────────────────────────────
     Dois modos de recorte, porque as duas perguntas existem: por
     COMPETÊNCIA (o mês de referência do serviço, que é como o
     contrato e a prefeitura leem) e por PERÍODO DE EMISSÃO (para
     conferir contra o livro fiscal — "o que saiu de nota entre 10 e
     20", que pode misturar competências). */
  let fatModo = 'competencia';
  let fatComp = U.mesAtual();
  /* Comparativo: dois meses e o limite do alerta. O padrão compara o
     mês atual com o anterior, que é a leitura que o financeiro faz
     todo mês. */
  let compA = U.compDe(U.addMeses(U.mesAtual() + '-01', -1));
  let compB = U.mesAtual();
  let limAlerta = 3;
  let fatCliente = '';

  function filtrosFaturamento() {
    /* POR CLIENTE, não por unidade. A unidade é texto livre do
       cadastro e tinha dezessete valores de naturezas diferentes —
       cidade, sigla de hospital e nome de cliente na mesma lista.
       Quem abre este relatório quer o faturamento de um cliente. */
    const clientes = (D.clientes || []).slice()
      .sort(function (x, y) { return U.porNome(x, y); });
    return '<div class="filtros">' +
      '<div class="f"><label for="fat-modo">Recorte</label><select id="fat-modo">' +
        '<option value="competencia"' + (fatModo === 'competencia' ? ' selected' : '') +
          '>Por competência</option>' +
        '<option value="periodo"' + (fatModo === 'periodo' ? ' selected' : '') +
          '>Por data de emissão</option>' +
      '</select></div>' +
      (fatModo === 'competencia'
        ? '<div class="f"><label for="fat-comp">Competência</label>' +
          '<input type="month" id="fat-comp" value="' + fatComp + '"></div>' +
          '<button class="btn-sm" id="fat-mes-ant">Mês anterior</button>'
        : '<div class="f"><label for="fat-de">De</label><input type="date" id="fat-de" value="' +
            per.de + '"></div>' +
          '<div class="f"><label for="fat-ate">Até</label><input type="date" id="fat-ate" value="' +
            per.ate + '"></div>' +
          '<button class="btn-sm" id="fat-30">Últimos 30 dias</button>') +
      '<div class="f"><label for="fat-cliente">Cliente</label><select id="fat-cliente">' +
        '<option value="">todos</option>' +
        clientes.map(function (cl) {
          return '<option value="' + U.esc(cl.id) + '"' + (fatCliente === cl.id ? ' selected' : '') +
            ' title="' + U.esc(cl.nome || '') + '">' +
            U.esc(S.nomeCurtoCliente(cl)) + '</option>';
        }).join('') + '</select></div>' +
      '</div>';
  }

  function ligarFiltrosFaturamento() {
    /* `liga` serve a selects e caixas; campos de DATA usam
       `U.ligarData`, que não redesenha no meio da digitação. */
    const liga = (id, fn) => { const e = U.el(id); if (e) e.addEventListener('change', fn); };
    const ligaData = (id, fn) => U.ligarData(id, fn);
    const clica = (id, fn) => { const e = U.el(id); if (e) e.addEventListener('click', fn); };
    liga('fat-modo', function () { fatModo = this.value; render(); });
    liga('fat-comp', function () { fatComp = this.value; render(); });
    liga('fat-cliente', function () { fatCliente = this.value; render(); });
    ligaData('fat-de', function () { per.de = this.value; render(); });
    ligaData('fat-ate', function () { per.ate = this.value; render(); });
    clica('fat-mes-ant', function () {
      fatComp = U.compDe(U.addMeses(fatComp + '-01', -1)); render();
    });
    clica('fat-30', function () {
      per.ate = U.hoje(); per.de = U.addDias(U.hoje(), -30); render();
    });
  }

  /* Exportação no mesmo formato do resto: uma aba, cabeçalho com o
     recorte, totais no rodapé. Projeto sem nota sai com a célula
     VAZIA, não com zero — zero somaria no Excel. */
  function exportarFaturamento() {
    const r = fatModo === 'periodo'
      ? S.relatorioFaturamento({ de: per.de, ate: per.ate, cliente: fatCliente || undefined })
      : S.relatorioFaturamento({ competencia: fatComp, cliente: fatCliente || undefined });
    if (ERP.app.erroDoRetorno(r)) return;
    const porComp = r.modo === 'competencia';
    const colunas = [
      { campo: 'unidade', titulo: 'Unidade' },
      { campo: 'projeto', titulo: 'Projeto' },
      { campo: 'cliente', titulo: 'Cliente' },
      { campo: 'empresa', titulo: 'Empresa' },
      { campo: 'notas', titulo: 'Nota(s)' },
      { campo: 'faturado', titulo: 'Faturado', tipo: 'numero' },
      { campo: 'liquido', titulo: 'Líquido', tipo: 'numero' }
    ].concat(porComp ? [
      { campo: 'previsto', titulo: 'Previsto', tipo: 'numero' },
      { campo: 'diferenca', titulo: 'Diferença', tipo: 'numero' }
    ] : []).concat([{ campo: 'situacao', titulo: 'Situação' }]);
    const linhas = r.linhas.map(function (l) {
      const base = {
        unidade: l.unidade, projeto: l.projeto, cliente: l.cliente, empresa: l.empresa,
        notas: l.numeros.join(', '),
        faturado: l.faturou ? l.valor_bruto : null,
        liquido: l.faturou ? l.valor_liquido : null,
        situacao: l.faturou ? 'faturado' : 'sem nota'
      };
      if (porComp) {
        base.previsto = l.previsto > 0 ? l.previsto : null;
        base.diferenca = l.faturou && l.diferenca !== null ? l.diferenca : null;
      }
      return base;
    });
    ERP.exportar.abrir({
      nome: 'faturamento-' + (porComp ? fatComp : per.de + '_a_' + per.ate),
      titulo: 'Faturamento por projeto',
      subtitulo: (porComp ? 'Competência ' + U.fComp(fatComp)
          : 'Emissão de ' + U.fData(per.de) + ' a ' + U.fData(per.ate)) +
        ' · ' + r.faturados + ' de ' + r.projetos + ' projeto(s) faturado(s) · total ' +
        U.brl(r.total_bruto),
      colunas: colunas, linhas: linhas,
      /* `rodape` é uma LISTA DE LINHAS. Passada como uma linha só, cada
         valor do total saía numa linha própria, empilhado na coluna A
         (v176). */
      rodape: [[], ['Total', '', '', '', r.documentos + ' documento(s)',
        r.total_bruto, r.total_liquido].concat(porComp ? [r.total_previsto, ''] : []).concat([''])]
    });
  }

  function faturamentoPorProjeto() {
    const r = fatModo === 'periodo'
      ? S.relatorioFaturamento({ de: per.de, ate: per.ate, cliente: fatCliente || undefined })
      : S.relatorioFaturamento({ competencia: fatComp, cliente: fatCliente || undefined });
    if (r.erro) return '<div class="vazio"><strong>' + U.esc(r.erro) + '</strong></div>';
    if (!r.linhas.length) {
      return '<div class="vazio"><strong>Nenhum projeto nesse recorte.</strong></div>';
    }

    const porCompetencia = r.modo === 'competencia';
    /* Agrupa por unidade, que é como o gestor lê a carteira. */
    const unidades = [];
    r.linhas.forEach(function (l) {
      const u = l.unidade || '(sem unidade)';
      let g = unidades.find(function (x) { return x.nome === u; });
      if (!g) { g = { nome: u, linhas: [] }; unidades.push(g); }
      g.linhas.push(l);
    });

    const colunas = 6 + (porCompetencia ? 2 : 0);
    const linhaProjeto = function (l) {
      /* Projeto sem nota aparece com TRAÇO, não com zero: zero é um
         valor faturado, traço é ausência de nota. */
      const traco = '<span class="sub">—</span>';
      return '<tr' + (l.faturou ? '' : ' class="g"') + '>' +
        '<td class="desc">' + U.esc(l.projeto) +
          (l.grupo ? '<div class="sub">grupo ' + U.esc(l.grupo) + '</div>' : '') + '</td>' +
        '<td class="sub">' + U.esc(l.cliente) + '</td>' +
        '<td class="sub">' + (l.numeros.length ? U.esc(l.numeros.join(', ')) : traco) + '</td>' +
        '<td class="num">' + (l.faturou ? U.brl(l.valor_bruto) : traco) + '</td>' +
        '<td class="num">' + (l.faturou ? U.brl(l.valor_liquido) : traco) + '</td>' +
        (porCompetencia
          ? '<td class="num">' + (l.previsto > 0 ? U.brl(l.previsto) : traco) + '</td>' +
            '<td class="num">' + (l.faturou && l.diferenca !== null
              ? '<span class="' + (Math.abs(l.diferenca) < 0.01 ? 'sub'
                  : (l.diferenca < 0 ? 'erro' : '')) + '">' + U.brl(l.diferenca) + '</span>'
              : traco) + '</td>'
          : '') +
        '<td>' + (l.faturou
          ? '<span class="badge b-pago">faturado</span>'
          : '<span class="badge b-pendente">sem nota</span>') + '</td></tr>';
    };

    return '<div class="pr-confere">' +
        '<span>Projetos <b>' + r.projetos + '</b></span>' +
        '<span>Faturados <b>' + r.faturados + '</b></span>' +
        '<span>Sem nota <b>' + r.nao_faturados + '</b></span>' +
        '<span>Documentos <b>' + r.documentos + '</b></span>' +
        '<span>Total faturado <b>' + U.brl(r.total_bruto) + '</b></span>' +
        (porCompetencia && r.total_nao_faturado > 0
          ? '<span>Previsto sem nota <b>' + U.brl(r.total_nao_faturado) + '</b></span>' : '') +
      '</div>' +
      '<div class="tabela-rolagem"><table><thead><tr>' +
        '<th>Projeto</th><th>Cliente</th><th>Nota(s)</th>' +
        '<th class="num" style="width:130px">Faturado</th>' +
        '<th class="num" style="width:130px">Líquido</th>' +
        (porCompetencia
          ? '<th class="num" style="width:130px">Previsto</th>' +
            '<th class="num" style="width:120px">Diferença</th>'
          : '') +
        '<th style="width:110px">Situação</th></tr></thead><tbody>' +
      unidades.map(function (g) {
        const somaUn = Math.round(g.linhas.reduce(function (a, l) {
          return a + l.valor_bruto; }, 0) * 100) / 100;
        const faturadosUn = g.linhas.filter(function (l) { return l.faturou; }).length;
        return '<tr><td class="g" colspan="' + colunas + '" style="font-weight:650;background:#f2f4f5">' +
            U.esc(g.nome) + ' · ' + faturadosUn + ' de ' + g.linhas.length + ' faturado(s) · ' +
            U.brl(somaUn) + '</td></tr>' +
          g.linhas.map(linhaProjeto).join('');
      }).join('') +
      '<tr><td colspan="3"><b>Total</b></td>' +
        '<td class="num"><b>' + U.brl(r.total_bruto) + '</b></td>' +
        '<td class="num"><b>' + U.brl(r.total_liquido) + '</b></td>' +
        (porCompetencia
          ? '<td class="num"><b>' + U.brl(r.total_previsto) + '</b></td><td></td>'
          : '') +
        '<td></td></tr>' +
      '</tbody></table></div>' +
      '<div class="ajuda">Projeto sem nota no recorte aparece com traço, não com zero — zero seria ' +
      'um valor faturado. ' +
      (porCompetencia
        ? 'A competência é o mês de referência do serviço, que é como o contrato e a prefeitura leem.'
        : 'O recorte é pela data de EMISSÃO da nota, então pode misturar competências — é o modo ' +
          'de conferir contra o livro fiscal.') +
      ' Nota de grupo de faturamento entra em cada projeto pela parte do rateio; o total conta o ' +
      'documento uma vez só.</div>';
  }


  /* ── Faturamento por data de emissão ───────────────────────────
     Responde "o que eu emiti entre tal e tal data". A competência
     fica ao lado porque nota de novembro pode ser de outubro, e a
     conferência com o contador empaca justamente aí. */
  function fatPorEmissao() {
    const r = S.faturamentoPorEmissao(per.de, per.ate);
    if (!r.linhas.length) return vazio('Nenhuma nota emitida neste período.');

    let html = '<table class="rel"><thead><tr>' +
      '<th>Emissão</th><th>Documento</th><th>Projeto</th><th>Cliente</th>' +
      '<th>Competência</th><th>Vencimento</th>' +
      '<th class="num">Bruto</th><th class="num">Retido na fonte</th>' +
      '<th class="num">Líquido</th><th>Situação</th></tr></thead><tbody>';

    let diaAtual = '';
    r.linhas.forEach(function (l) {
      /* Uma linha de dia quando a data muda: o relatório é lido
         procurando "o que saiu no dia tal". */
      if (l.emissao !== diaAtual) {
        diaAtual = l.emissao;
        const doDia = r.linhas.filter(function (x) { return x.emissao === diaAtual; });
        const somaDia = doDia.reduce(function (a, x) { return a + x.bruto; }, 0);
        html += '<tr class="grupo"><td colspan="6"><b>' + U.fData(l.emissao) + '</b>' +
          '<span class="sub"> · ' + doDia.length + ' nota(s)</span></td>' +
          '<td class="num"><b>' + U.num(somaDia) + '</b></td><td colspan="3"></td></tr>';
      }
      html += '<tr><td class="sub">' + U.fData(l.emissao) + '</td>' +
        '<td>' + U.esc(l.numero || '—') + '</td>' +
        '<td>' + U.esc(l.projeto) + '</td>' +
        '<td class="sub">' + U.esc(l.cliente || '—') + '</td>' +
        '<td>' + U.esc(l.competencia ? U.fComp(l.competencia) : '—') + '</td>' +
        '<td class="sub">' + (l.vencimento ? U.fData(l.vencimento) : '—') + '</td>' +
        '<td class="num">' + U.num(l.bruto) + '</td>' +
        '<td class="num sub">' + (l.retido ? U.num(l.retido) : '—') + '</td>' +
        '<td class="num">' + U.num(l.liquido) + '</td>' +
        '<td>' + U.esc(l.status) + '</td></tr>';
    });
    html += '<tr class="total"><td colspan="6">Total — ' + r.linhas.length + ' nota(s)</td>' +
      '<td class="num">' + U.num(r.bruto) + '</td>' +
      '<td class="num">' + U.num(r.retido) + '</td>' +
      '<td class="num">' + U.num(r.liquido) + '</td><td></td></tr>';
    html += '</tbody></table>' +
      '<div class="ajuda">Data de emissão é o que fecha com o livro fiscal. A competência ao lado ' +
      'mostra a que mês o serviço pertence — e elas divergem sempre que a nota é emitida no mês ' +
      'seguinte ao da prestação.</div>';
    return html;
  }

  /* ── Faturado x a faturar, por competência ─────────────────────
     O que importa não é o que saiu, é o que FALTA sair. Projeto sem
     nota aparece primeiro, com o valor previsto. */
  function fatPorCompetencia() {
    const r = S.faturamentoPorCompetencia(fatComp);
    if (!r.linhas.length) return vazio('Nenhum projeto com previsão ou nota nesta competência.');

    const naoFaturados = r.linhas.filter(function (l) { return !l.faturado; });
    let html = '';
    if (naoFaturados.length) {
      html += '<div class="aviso"><b>' + naoFaturados.length + ' projeto(s) sem nota nesta ' +
        'competência</b>, somando ' + U.brl(r.a_faturar) + ' previstos. Eles aparecem no topo ' +
        'da lista.</div>';
    }
    html += '<table class="rel"><thead><tr><th>Projeto</th>' +
      '<th class="num">Previsto</th><th class="num">Faturado</th>' +
      '<th class="num">Diferença</th><th class="num">Notas</th>' +
      '<th>Última emissão</th><th>Situação</th><th>Etapa</th></tr></thead><tbody>';

    r.linhas.forEach(function (l) {
      const semNota = !l.faturado;
      html += '<tr' + (semNota ? ' style="background:var(--amber-bg,#fdf6e3)"' : '') + '>' +
        '<td>' + U.esc(l.projeto) + '</td>' +
        '<td class="num">' + (l.previsto ? U.num(l.previsto) : '—') + '</td>' +
        '<td class="num">' + (l.faturado ? U.num(l.faturado) : '—') + '</td>' +
        '<td class="num"' + (Math.abs(l.diferenca) > 0.01 ? ' style="color:var(--red)"' : '') + '>' +
          (Math.abs(l.diferenca) > 0.01 ? U.num(l.diferenca) : '—') + '</td>' +
        '<td class="num sub">' + (l.notas || '—') + '</td>' +
        '<td class="sub">' + (l.ultima_emissao ? U.fData(l.ultima_emissao) : '—') + '</td>' +
        '<td>' + (semNota ? '<span class="badge b-aberto">não faturado</span>'
          : '<span class="badge b-aprovado">' + U.esc(l.situacao) + '</span>') + '</td>' +
        '<td class="sub">' + U.esc(l.etapa || '—') + '</td></tr>';
    });
    html += '<tr class="total"><td>Total</td>' +
      '<td class="num">' + U.num(r.previsto) + '</td>' +
      '<td class="num">' + U.num(r.faturado) + '</td>' +
      '<td class="num">' + U.num(r.faturado - r.previsto) + '</td>' +
      '<td colspan="4"></td></tr></tbody></table>' +
      '<div class="ajuda">Previsto vem da previsão do mês; faturado é a soma das notas com aquela ' +
      'competência. <b>A faturar: ' + U.brl(r.a_faturar) + '</b> — é o que ainda não virou nota ' +
      'e precisa sair antes do fechamento.</div>';
    return html;
  }

  /* ── Comparativo de produtividade sobre faturamento ────────────
     A conta que interessa é o percentual. Faturamento sobe e desce
     com o volume; o que diz se o projeto está indo bem é a fatia que
     vai para os médicos. */
  function comparativo() {
    const r = S.comparativoProdutividade(compA, compB, limAlerta);
    if (!r.linhas.length) return vazio('Nenhum projeto com movimento nas duas competências.');

    let html = '';
    if (r.com_alerta) {
      html += '<div class="aviso"><b>' + r.com_alerta + ' projeto(s) com variação acima de ' +
        U.num(limAlerta) + ' ponto(s)</b> entre ' + U.fComp(compA) + ' e ' + U.fComp(compB) +
        '. Vermelho: a produtividade passou a pesar mais sobre o faturamento (margem menor). ' +
        'Azul: passou a pesar menos — confira se há produtividade ainda não lançada.</div>';
    }
    /* Cabeçalho em UMA linha, com a competência dentro do título de
       cada coluna. Duas linhas com `colspan` ficam bonitas na tela e
       quebram na exportação — a planilha não tem como saber a que
       mês pertence cada coluna. */
    html += '<table class="rel"><thead><tr><th>Projeto</th>' +
      '<th class="num">Faturamento ' + U.fComp(compA) + '</th>' +
      '<th class="num">Produtividade ' + U.fComp(compA) + '</th>' +
      '<th class="num">% ' + U.fComp(compA) + '</th>' +
      '<th class="num">Faturamento ' + U.fComp(compB) + '</th>' +
      '<th class="num">Produtividade ' + U.fComp(compB) + '</th>' +
      '<th class="num">% ' + U.fComp(compB) + '</th>' +
      '<th class="num">Variação</th></tr></thead><tbody>';

    r.linhas.forEach(function (l) {
      /* A cor sai da mesma regra que a planilha usa: nunca duas
         definições do que é um desvio. */
      const cor = l.alerta === 'piorou' ? 'background:#fbe9e7'
        : l.alerta === 'melhorou' ? 'background:#e3f2fd' : '';
      html += '<tr><td>' + U.esc(l.projeto) + '</td>' +
        '<td class="num">' + (l.fat_a ? U.num(l.fat_a) : '—') + '</td>' +
        '<td class="num">' + (l.prod_a ? U.num(l.prod_a) : '—') + '</td>' +
        '<td class="num">' + (l.pct_a === null ? '—' : U.num(l.pct_a) + '%') + '</td>' +
        '<td class="num">' + (l.fat_b ? U.num(l.fat_b) : '—') + '</td>' +
        '<td class="num">' + (l.prod_b ? U.num(l.prod_b) : '—') + '</td>' +
        '<td class="num"' + (cor ? ' style="' + cor + ';font-weight:650"' : '') + '>' +
          (l.pct_b === null ? '—' : U.num(l.pct_b) + '%') + '</td>' +
        '<td class="num"' + (cor ? ' style="' + cor + '"' : '') + '>' +
          (l.dif_pct === null ? '—'
            : (l.dif_pct > 0 ? '+' : '') + U.num(l.dif_pct) + ' p.p.') + '</td></tr>';
    });
    html += '<tr class="total"><td>Total</td>' +
      '<td class="num">' + U.num(r.fat_a) + '</td><td class="num">' + U.num(r.prod_a) + '</td>' +
      '<td class="num">' + (r.pct_a === null ? '—' : U.num(r.pct_a) + '%') + '</td>' +
      '<td class="num">' + U.num(r.fat_b) + '</td><td class="num">' + U.num(r.prod_b) + '</td>' +
      '<td class="num">' + (r.pct_b === null ? '—' : U.num(r.pct_b) + '%') + '</td>' +
      '<td class="num">' + (r.pct_a === null || r.pct_b === null ? '—'
        : (r.pct_b - r.pct_a > 0 ? '+' : '') + U.num(r.pct_b - r.pct_a) + ' p.p.') +
      '</td></tr></tbody></table>' +
      '<div class="ajuda">O percentual é produtividade dividida por faturamento. Projeto sem nota ' +
      'no mês entra pelo valor previsto, senão a comparação ficaria vazia justamente no mês ' +
      'corrente. Variação em pontos percentuais (p.p.): de 85% para 89% são 4 p.p.</div>';
    return html;
  }

  /* ── Filtros das telas novas ───────────────────────────────── */
  function filtrosCompetencia() {
    return '<div class="filtros">' +
      '<div class="f"><label for="fc-comp">Competência</label>' +
        '<input type="month" id="fc-comp" value="' + fatComp + '"></div>' +
      '<button class="btn-sm" id="fc-mes-ant">Mês anterior</button>' +
      '<button class="btn-sm" id="fc-mes-atual">Mês atual</button>' +
      '</div>';
  }

  function ligarFiltrosCompetencia() {
    const e = U.el('fc-comp');
    if (e) e.addEventListener('change', function () { fatComp = this.value; render(); });
    const ant = U.el('fc-mes-ant');
    if (ant) ant.addEventListener('click', function () {
      fatComp = U.compDe(U.addMeses(fatComp + '-01', -1)); render();
    });
    const at = U.el('fc-mes-atual');
    if (at) at.addEventListener('click', function () { fatComp = U.mesAtual(); render(); });
  }

  function filtrosComparativo() {
    return '<div class="filtros">' +
      '<div class="f"><label for="cp-a">Competência base</label>' +
        '<input type="month" id="cp-a" value="' + compA + '"></div>' +
      '<div class="f"><label for="cp-b">Comparar com</label>' +
        '<input type="month" id="cp-b" value="' + compB + '"></div>' +
      '<div class="f"><label for="cp-lim">Alerta acima de (p.p.)</label>' +
        '<input class="num" id="cp-lim" inputmode="decimal" value="' + U.num(limAlerta) + '" ' +
        'style="width:90px"></div>' +
      '<button class="btn-sm" id="cp-trocar">Inverter os meses</button>' +
      '</div>';
  }

  function ligarFiltrosComparativo() {
    const a = U.el('cp-a');
    if (a) a.addEventListener('change', function () { compA = this.value; render(); });
    const b = U.el('cp-b');
    if (b) b.addEventListener('change', function () { compB = this.value; render(); });
    const l = U.el('cp-lim');
    if (l) l.addEventListener('change', function () {
      const v = U.parseValor(this.value);
      /* Limite zero marcaria tudo e limite enorme não marcaria nada:
         nos dois casos o relatório deixa de ajudar. */
      limAlerta = (isFinite(v) && v > 0 && v <= 50) ? v : 3;
      render();
    });
    const t = U.el('cp-trocar');
    if (t) t.addEventListener('click', function () {
      const x = compA; compA = compB; compB = x; render();
    });
  }

  /* ── período em MESES INTEIROS, para os relatórios de resultado
     Receita, custo e margem de 05/10 a 13/10 não descrevem nada: a
     receita do mês inteiro é confrontada com nove dias de custo, e
     a margem que sai disso é ficção. O recorte por dia continua
     onde faz sentido — o que vence esta semana, o que foi baixado
     ontem, as notas emitidas num intervalo —, e sai de onde o
     número só fecha com o mês fechado.

     Por baixo o período continua sendo de data a data: o que muda é
     que as pontas são sempre o primeiro e o último dia de um mês.
     Assim nada do que lê `per.de` e `per.ate` precisou mudar. */
  const primeiroDia = mes => mes + '-01';
  const ultimoDia = function (mes) {
    const [a, m] = mes.split('-').map(Number);
    return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  };

  function filtrosMes(extra) {
    const de = (per.de || U.mesAtual()).slice(0, 7);
    const ate = (per.ate || U.mesAtual()).slice(0, 7);
    return '<div class="filtros">' +
      '<div class="f"><label for="rm-de">De</label>' +
        '<input type="month" id="rm-de" value="' + de + '"></div>' +
      '<div class="f"><label for="rm-ate">Até</label>' +
        '<input type="month" id="rm-ate" value="' + ate + '"></div>' +
      '<button class="btn-sm" id="rm-mes">Mês atual</button>' +
      '<button class="btn-sm" id="rm-mes-ant">Mês anterior</button>' +
      '<button class="btn-sm" id="rm-ano">Ano todo</button>' +
      (extra || '') +
      '<div class="ajuda" style="flex-basis:100%;margin:4px 0 0">O recorte é por mês fechado: ' +
      'resultado de meio mês confronta a receita do mês inteiro com o custo de alguns dias.</div>' +
      '</div>';
  }

  function ligarFiltrosMes() {
    const re = function () { render(); };
    const liga = function (id, fn) { const e = U.el(id); if (e) e.addEventListener('change', fn); };
    const clica = function (id, fn) { const e = U.el(id); if (e) e.addEventListener('click', fn); };
    liga('rm-de', function () {
      if (!this.value) return;
      per.de = primeiroDia(this.value);
      if (per.ate < per.de) per.ate = ultimoDia(this.value);
      re();
    });
    liga('rm-ate', function () {
      if (!this.value) return;
      per.ate = ultimoDia(this.value);
      if (per.de > per.ate) per.de = primeiroDia(this.value);
      re();
    });
    clica('rm-mes', function () {
      per.de = primeiroDia(U.mesAtual()); per.ate = ultimoDia(U.mesAtual()); re();
    });
    clica('rm-mes-ant', function () {
      const m = U.addMeses(U.mesAtual() + '-01', -1).slice(0, 7);
      per.de = primeiroDia(m); per.ate = ultimoDia(m); re();
    });
    clica('rm-ano', function () {
      const ano = U.mesAtual().slice(0, 4);
      per.de = ano + '-01-01'; per.ate = ano + '-12-31'; re();
    });
  }

  function filtrosPeriodo(extra) {
    const olhaParaFrente = atual === 'aPagarReceber';
    const olhaParaTras = atual === 'pagasRecebidas' || atual === 'movBancaria';
    return '<div class="filtros">' +
      '<div class="f"><label for="rp-de">De</label><input type="date" id="rp-de" value="' + per.de + '"></div>' +
      '<div class="f"><label for="rp-ate">Até</label><input type="date" id="rp-ate" value="' + per.ate + '"></div>' +
      (olhaParaFrente ? '<button class="btn-sm" id="rp-hoje">Hoje</button>' : '') +
      '<button class="btn-sm" id="rp-mes">Mês atual</button>' +
      (olhaParaTras ? '<button class="btn-sm" id="rp-mes-ant">Mês anterior</button>' : '') +
      /* Num relatório do que já foi baixado, "próximos 30 dias" traz
         sempre uma tela vazia: ali o atalho é para trás. */
      (olhaParaTras
        ? '<button class="btn-sm" id="rp-30-tras">Últimos 30 dias</button>'
        : '<button class="btn-sm" id="rp-30">Próximos 30 dias</button>') +
      (extra || '') + '</div>';
  }

  function ligarPeriodo() {
    ['rp-de', 'rp-ate'].forEach(function (id) {
      if (U.el(id)) U.el(id).addEventListener('change', function () {
        per = { de: U.val('rp-de'), ate: U.val('rp-ate') };
        render();
      });
    });
    if (U.el('rp-mes')) U.el('rp-mes').addEventListener('click', function () {
      const ini = U.mesAtual() + '-01';
      per = { de: ini, ate: U.addDias(U.compDe(U.addMeses(ini, 1)) + '-01', -1) };
      render();
    });
    if (U.el('rp-hoje')) U.el('rp-hoje').addEventListener('click', function () {
      per = { de: U.hoje(), ate: U.hoje() };
      render();
    });
    if (U.el('rp-mes-ant')) U.el('rp-mes-ant').addEventListener('click', function () {
      const ini = U.compDe(U.addMeses(U.mesAtual() + '-01', -1)) + '-01';
      per = { de: ini, ate: U.addDias(U.mesAtual() + '-01', -1) };
      render();
    });
    if (U.el('rp-30')) U.el('rp-30').addEventListener('click', function () {
      per = { de: U.hoje(), ate: U.addDias(U.hoje(), 30) };
      render();
    });
    if (U.el('rp-30-tras')) U.el('rp-30-tras').addEventListener('click', function () {
      per = { de: U.addDias(U.hoje(), -30), ate: U.hoje() };
      render();
    });
    if (U.el('rp-exportar')) U.el('rp-exportar').addEventListener('click', exportarPeriodo);
    if (U.el('rp-exportar-bancos')) U.el('rp-exportar-bancos').addEventListener('click', exportarPorBanco);
    if (U.el('rp-banco')) U.el('rp-banco').addEventListener('change', function () {
      relBanco = this.value; render();
    });
  }

  /* A SITUAÇÃO EM COLUNA PRÓPRIA (v133).
     Antes, "previsto" era uma linha miúda escondida dentro da célula
     de Forma PG — invisível na tela e perdida na exportação, onde
     virava parte do texto da forma de pagamento. Quem lê um
     relatório de contas a pagar e a receber precisa saber, por
     linha, o que é compromisso firmado e o que é estimativa. */
  const situacaoDaLinha = l => (l.previsto ? 'Previsto' : 'Confirmado');

  const COLS_PREVISTO = [
    { titulo: 'Tipo', largura: 10, valor: l => l.tipo },
    { titulo: 'Situação', largura: 12, valor: situacaoDaLinha },
    { titulo: 'Mov.', largura: 7, valor: l => l.mov },
    { titulo: 'Documento', largura: 16, valor: l => l.documento },
    { titulo: 'Forma PG', largura: 16, valor: l => l.forma },
    { titulo: 'Fornecedor', largura: 30, valor: l => l.contraparte },
    { titulo: 'Descrição', largura: 38, valor: l => l.descricao },
    /* Competência é data: sai 10/2026, não 2026-10. O banco guarda
       AAAA-MM porque ordena certo; a tela e o arquivo mostram no
       formato de quem lê. */
    { titulo: 'Competência', largura: 12, valor: l => U.fComp(l.competencia) },
    { titulo: 'Emissão', largura: 12, tipo: 'data', valor: l => l.emissao ? U.fData(l.emissao) : '' },
    { titulo: 'Vencimento', largura: 12, tipo: 'data', valor: l => U.fData(l.vencimento) },
    { titulo: 'Parcela', largura: 9, valor: l => l.parcela },
    /* A v182 pôs aqui as colunas de juros — por engano: este é o
       relatório do que ainda VAI ser pago e recebido, as linhas não
       têm título/juros/pago, e as colunas saíam em branco. Elas são
       do relatório de pagas e recebidas, logo abaixo. */
    { titulo: 'Valor da parcela', largura: 16, tipo: 'numero', valor: l => l.valor },
    { titulo: 'Saldo', largura: 16, tipo: 'numero', valor: l => l.saldo }
  ];

  /* AS MESMAS COLUNAS DO CONTAS PAGAS (v191), na mesma ordem: um
     arquivo se lê pelo outro. As datas ficam juntas — vencimento e
     pagamento lado a lado — logo antes dos valores; e os valores são
     três, que é o que bate com o extrato e diz quanto foi de encargo
     no mês: o título, os juros/multa e o que saiu do banco.

     A emissão saiu: quem confere caixa olha vencimento e pagamento. */
  const retDe = (l, t) => l.ret && l.ret.por[t] ? l.ret.por[t] : 0;
  const COLS_REALIZADO = [
    { titulo: 'Tipo', largura: 9, valor: l => l.tipo },
    { titulo: 'Documento', largura: 16, valor: l => l.documento },
    { titulo: 'Descrição', largura: 38, valor: l => l.descricao },
    { titulo: 'Fornecedor / cliente', largura: 30, valor: l => l.contraparte },
    { titulo: 'CNPJ/CPF', largura: 18, valor: l => l.cnpj ? U.cnpj(l.cnpj) : '' },
    { titulo: 'Tipo do título', largura: 12, valor: l => l.tipo_titulo || '' },
    { titulo: 'Natureza', largura: 30, valor: l => l.natureza || '' },
    { titulo: 'Conta', largura: 10, valor: l => l.conta || '' },
    { titulo: 'Centro de custo', largura: 22, valor: l => l.centro || '' },
    { titulo: 'Projeto', largura: 22, valor: l => l.projeto || '' },
    /* Competência é data: sai 10/2026, não 2026-10. */
    { titulo: 'Competência', largura: 12, valor: l => U.fComp(l.competencia) },
    { titulo: 'Parcela', largura: 9, valor: l => l.parcela },
    { titulo: 'Forma PG', largura: 16, valor: l => l.forma },
    /* Banco e empresa em coluna: é o que a contabilidade usa para
       separar o movimento por conta e por CNPJ. */
    { titulo: 'Banco', largura: 22, valor: l => l.banco || '' },
    { titulo: 'Empresa', largura: 18, valor: l => l.empresa || '' },
    { titulo: 'Aprovação', largura: 12, valor: l => l.aprovacao || '' },
    /* v201: o NÚMERO da nota (antes dizia só "nº informado"). */
    { titulo: 'Nº da NF', largura: 12, valor: l => l.nf || '' },
    { titulo: 'NF', largura: 14, valor: l => l.nf_situacao || '' },
    { titulo: 'Vencimento', largura: 12, tipo: 'data', valor: l => l.vencimento ? U.fData(l.vencimento) : '' },
    { titulo: 'Data do PG', largura: 12, tipo: 'data', valor: l => U.fData(l.baixa) },
    /* Retenções (v201): bruto da nota − retido = valor do título. Na
       entrada é o que o cliente reteve; na saída, o que retivemos do
       fornecedor e recolhemos por ele. */
    { titulo: 'Valor bruto', largura: 15, tipo: 'numero', valor: l => l.ret ? l.ret.bruto : l.principal },
    { titulo: 'ISS retido', largura: 13, tipo: 'numero', valor: l => retDe(l, 'ISS') },
    { titulo: 'IRRF retido', largura: 13, tipo: 'numero', valor: l => retDe(l, 'IRRF') },
    { titulo: 'PIS retido', largura: 13, tipo: 'numero', valor: l => retDe(l, 'PIS') },
    { titulo: 'COFINS retido', largura: 13, tipo: 'numero', valor: l => retDe(l, 'COFINS') },
    { titulo: 'CSLL retido', largura: 13, tipo: 'numero', valor: l => retDe(l, 'CSLL') },
    { titulo: 'INSS retido', largura: 13, tipo: 'numero', valor: l => retDe(l, 'INSS') },
    { titulo: 'Outras retenções', largura: 13, tipo: 'numero', valor: l => retDe(l, 'Outros') },
    { titulo: 'Total retido', largura: 14, tipo: 'numero', valor: l => l.ret ? l.ret.total : 0 },
    { titulo: 'Valor do título', largura: 15, tipo: 'numero', valor: l => l.principal },
    { titulo: 'Juros/multa', largura: 15, tipo: 'numero', valor: l => l.juros || 0 },
    { titulo: 'Desconto', largura: 15, tipo: 'numero', valor: l => l.desconto || 0 },
    { titulo: 'Valor pago', largura: 15, tipo: 'numero', valor: l => l.valor },
    { titulo: 'Dias de atraso', largura: 12, tipo: 'numero',
      valor: l => l.vencimento && l.baixa > l.vencimento ? U.diasEntre(l.vencimento, l.baixa) : 0 }
  ];


  /* Conta escolhida no relatório de pagas e recebidas. Vazio = todas,
     com o banco aparecendo em coluna. */
  let relBanco = '';

  function filtroBancoRel() {
    return '<div class="f"><label for="rp-banco">Banco</label><select id="rp-banco">' +
      '<option value="">todos os bancos</option>' +
      D.bancos.filter(function (b) { return b.ativo; }).map(function (b) {
        const e = D.empresaPor(b.empresa);
        return '<option value="' + b.id + '"' + (relBanco === b.id ? ' selected' : '') + '>' +
          U.esc(b.apelido) + (e ? ' · ' + U.esc(e.apelido) : '') + '</option>';
      }).join('') + '</select></div>';
  }

  /* Um arquivo por conta, que é como a contabilidade recebe: cada CNPJ
     lança o seu movimento, e um arquivo só com tudo junto obriga
     alguém a separar à mão do outro lado. */
  function exportarPorBanco() {
    const periodo = 'Período: ' + U.fData(per.de) + ' a ' + U.fData(per.ate);
    const contas = D.bancos.filter(function (b) { return b.ativo; }).map(function (b) {
      return { banco: b, r: S.contasPagasERecebidas(per.de, per.ate, { banco: b.id }) };
    }).filter(function (x) { return x.r.linhas.length; });
    if (!contas.length) return ERP.app.aviso('Nada a exportar neste período.', 'erro');
    const total = S.contasPagasERecebidas(per.de, per.ate);
    const somaContas = contas.reduce(function (s, x) { return s + x.r.linhas.length; }, 0);

    ERP.app.modal({
      titulo: 'Exportar por banco', fecharTxt: 'Fechar',
      corpo: '<p class="ajuda">Um arquivo por conta, com a empresa e o CNPJ no cabeçalho.</p>' +
        '<table><thead><tr><th>Conta</th><th>Empresa</th><th class="num">Lançamentos</th>' +
        '<th class="num">Pago</th><th class="num">Recebido</th><th></th></tr></thead><tbody>' +
        contas.map(function (x, i) {
          const e = D.empresaPor(x.banco.empresa) || {};
          return '<tr><td>' + U.esc(x.banco.apelido) + '</td>' +
            '<td class="sub">' + U.esc(e.apelido || '') + '</td>' +
            '<td class="num">' + x.r.linhas.length + '</td>' +
            '<td class="num">' + U.brl(x.r.total_pago) + '</td>' +
            '<td class="num">' + U.brl(x.r.total_recebido) + '</td>' +
            '<td><button class="btn-sm" data-exp="' + i + '">Baixar</button></td></tr>';
        }).join('') + '</tbody></table>' +
        (somaContas < total.linhas.length
          ? '<div class="aviso-linha erro">' + (total.linhas.length - somaContas) + ' lançamento(s) do ' +
            'período estão sem conta identificada e não entram em nenhum dos arquivos. ' +
            'Aparecem no relatório completo, com o banco em branco.</div>'
          : ''),
      depois: function () {
        document.querySelectorAll('[data-exp]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            const x = contas[+this.dataset.exp];
            const e = D.empresaPor(x.banco.empresa) || {};
            ERP.exportar.abrir({
              nome: 'movimento-' + U.slug(x.banco.apelido) + '-' + per.de + '-a-' + per.ate,
              titulo: 'Movimento — ' + x.banco.apelido,
              colunas: COLS_REALIZADO, linhas: x.r.linhas,
              cabecalho: [['Movimento bancário — ' + x.banco.apelido],
                [periodo, '', 'Empresa', (e.apelido || '') + ' · ' + (e.cnpj || '')]],
              rodape: [[], ['Recebido', x.r.total_recebido], ['Pago', x.r.total_pago],
                ['Resultado do caixa', x.r.resultado]]
            });
          });
        });
      }
    });
  }

  /* Fluxo diário: começa no saldo bancário de hoje e anda dia a dia.
     A caixa de "desconsiderar vencidos" existe para o caso real de
     atrasado em negociação, que não vai sair amanhã. */
  let fdDias = 10, fdSemVencidos = false, fdSaldo = null;
  function fluxoDiario() {
    const f = S.fluxoDiario({ dias: fdDias, sem_vencidos: fdSemVencidos, saldo_inicial: fdSaldo });
    /* O saldo de partida é o do GRUPO: somar as contas ativas, não a
       primeira. */
    const resumoContas = S.saldoBancarioAtual() || {};
    const qtdContas = (resumoContas.contas || []).length;
    return '<div class="filtros">' +
        '<div class="f"><label for="fd-saldo">Saldo de partida (R$)</label>' +
          '<input class="num" id="fd-saldo" inputmode="decimal" value="' + U.num(f.saldo_inicial) + '"></div>' +
        '<div class="f"><label for="fd-dias">Dias</label><select id="fd-dias">' +
          [7, 10, 15, 30].map(function (d) {
            return '<option value="' + d + '"' + (fdDias === d ? ' selected' : '') + '>' + d + ' dias</option>';
          }).join('') + '</select></div>' +
        '<label style="align-self:flex-end;font-weight:400"><input type="checkbox" id="fd-sem-venc" ' +
          'style="width:auto"' + (fdSemVencidos ? ' checked' : '') + '> desconsiderar vencidos</label>' +
      '</div>' +
      '<div class="pr-confere">' +
        '<span>Saldo hoje <b>' + U.brl(f.saldo_inicial) + '</b>' +
          (qtdContas ? ' <span class="sub">' + qtdContas +
            (qtdContas === 1 ? ' conta' : ' contas somadas') + '</span>' : '') + '</span>' +
        '<span>Menor saldo do período <b class="' + (f.menor_saldo < 0 ? 'erro' : '') + '">' +
          U.brl(f.menor_saldo) + '</b></span>' +
        /* Quanto do buraco é previsto (folha, guias): parte da
           projeção ainda não é título vencido. */
        (f.previsto_saida > 0.004 || f.previsto_entrada > 0.004
          ? '<span>Dentro disso, previsto <b>\u2212 ' + U.brl(f.previsto_saida) + '</b>' +
            (f.previsto_entrada > 0.004 ? ' <b>+ ' + U.brl(f.previsto_entrada) + '</b>' : '') + '</span>'
          : '') +
        (f.primeiro_negativo
          ? '<span class="erro">falta dinheiro a partir de <b>' + U.fData(f.primeiro_negativo) + '</b></span>'
          : '<span>o caixa não fica negativo no período</span>') +
      '</div>' +
      '<table class="rel"><thead><tr><th>Dia</th><th class="num">Entradas</th><th class="num">Saídas</th>' +
        '<th class="num">Saldo no fim do dia</th><th>O que pesa no dia</th></tr></thead><tbody>' +
        '<tr class="total"><td>Saldo de partida</td><td class="num">—</td><td class="num">—</td>' +
          '<td class="num">' + U.num(f.saldo_inicial) + '</td><td class="sub">saldo bancário de hoje</td></tr>' +
        f.linhas.map(function (l) {
          const maiores = l.itens.slice().sort(function (a2, b2) { return b2.valor - a2.valor; }).slice(0, 2);
          return '<tr' + (l.negativo ? ' class="atrasada"' : '') + '>' +
            '<td class="mono">' + U.fData(l.data) + (l.hoje ? ' <span class="sub">hoje</span>' : '') + '</td>' +
            '<td class="num">' + (l.entradas ? U.num(l.entradas) : '—') + '</td>' +
            '<td class="num">' + (l.saidas ? U.num(l.saidas) : '—') + '</td>' +
            '<td class="num' + (l.negativo ? ' erro' : '') + '">' + U.num(l.saldo) + '</td>' +
            '<td class="sub">' + (maiores.length
              ? U.esc(maiores.map(function (i) {
                  return (i.tipo === 'saida' ? '\u2212 ' : '+ ') + U.brl(i.valor) + ' ' + String(i.descricao).slice(0, 26);
                }).join(' · ')) + (l.itens.length > 2 ? ' · e mais ' + (l.itens.length - 2) : '')
              : '—') + '</td></tr>';
        }).join('') +
      '</tbody></table>' +
      '<div class="ajuda">O saldo de partida vem do saldo bancário informado (Financeiro › Saldo ' +
        'bancário) ou, na falta dele, do último extrato mais as baixas posteriores — e pode ser trocado ' +
        'aqui para simular. Parcela vencida entra no dia de hoje, porque é quando sai se houver dinheiro.</div>';
  }

  function aPagarReceber() {
    const r = S.contasAPagarEReceber(per.de, per.ate);
    return filtrosPeriodo('<button class="btn-sm" id="rp-exportar" style="align-self:flex-end">Exportar</button>') +
      '<div class="pr-confere">' +
        '<span>Saldo bancário hoje <b>' + U.brl(r.saldo_banco) + '</b></span>' +
        '<span>Entradas <b>' + U.brl(r.total_entradas) + '</b></span>' +
        '<span>Saídas <b>' + U.brl(r.total_saidas) + '</b></span>' +
        '<span>Saldo projetado <b class="' + (r.saldo_final < 0 ? 'erro' : '') + '">' + U.brl(r.saldo_final) + '</b></span>' +
      '</div>' +
      (r.saldo_final < 0 ? '<div class="ajuda erro">O saldo projetado fica negativo dentro do período — ' +
        'olhe a coluna Saldo para ver em que dia isso acontece.</div>' : '') +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table class="tab-apr"><thead><tr>' +
        COLS_PREVISTO.map(function (c) {
          return '<th' + (c.tipo === 'numero' ? ' class="num"' : '') + '>' + c.titulo + '</th>';
        }).join('') + '</tr></thead><tbody>' +
        /* A primeira linha é o saldo de partida, como na planilha do
           financeiro — sem ela a coluna Saldo não faz sentido. */
        '<tr><td>Saldo</td><td class="sub">—</td><td>Sim</td><td colspan="8" class="sub">saldo bancário em ' + U.fData(U.hoje()) + '</td>' +
          '<td class="num">—</td><td class="num"><b>' + U.brl(r.saldo_banco) + '</b></td></tr>' +
        (r.linhas.length ? r.linhas.map(function (l) {
          return '<tr' + (l.saldo < 0 ? ' class="atrasada"' : '') + '>' +
            '<td>' + l.tipo + '</td>' +
            /* Texto puro, sem selo: o selo tem recheio e borda, e com
               treze colunas ele empurrava a tabela 416px para fora da
               caixa — e esta tela não rola de lado. A cor distingue o
               bastante. */
            '<td class="sub"' + (l.previsto ? ' style="color:var(--laranja,#b45309)"' : '') + '>' +
              situacaoDaLinha(l) + '</td>' +
            '<td class="sub">' + l.mov + '</td>' +
            '<td class="mono">' + U.esc(l.documento || '—') + '</td>' +
            '<td class="sub">' + U.esc(l.forma) + '</td>' +
            '<td class="desc">' + U.esc(l.contraparte) + '</td>' +
            '<td class="desc">' + U.esc(l.descricao) + '</td>' +
            '<td class="mono sub">' + U.esc(l.competencia) + '</td>' +
            '<td class="mono">' + (l.emissao ? U.fData(l.emissao) : '—') + '</td>' +
            '<td class="mono">' + U.fData(l.vencimento) + '</td>' +
            '<td class="sub">' + l.parcela + '</td>' +
            '<td class="num">' + U.brl(l.valor) + '</td>' +
            '<td class="num' + (l.saldo < 0 ? ' erro' : '') + '">' + U.brl(l.saldo) + '</td></tr>';
        }).join('')
          : '<tr><td colspan="13" class="vazio"><strong>Nada vencendo neste período.</strong></td></tr>') +
      '</tbody></table></div>' +
      '<div class="ajuda"><b>Confirmado</b> é título lançado: nota, contrato ou folha fechada. ' +
      '<b>Previsto</b> ainda não existe como título — é a previsão de despesa, a previsão de folha ' +
      'e a previsão de faturamento dos projetos. Os dois entram no saldo projetado, porque os dois ' +
      'vão mexer no caixa; a coluna Situação diz qual é qual.</div>';
  }

  /* Na tela, as colunas que cabem sem rolar para o lado; o Excel
     leva todas (COLS_REALIZADO). Os três valores ficam lado a lado —
     título, juros/multa e pago — que é o que bate com o extrato. */
  const COLS_TELA_REALIZADO = [
    { t: 'Tipo', h: l => '<td>' + l.tipo + '</td>' },
    { t: 'NF / doc.', h: l => '<td class="mono">' + U.esc(l.nf || l.documento || '—') + '</td>' },
    { t: 'Fornecedor', h: l => '<td class="desc">' + U.esc(l.contraparte) +
      '<div class="sub">' + U.esc(l.descricao || '') + '</div></td>' },
    { t: 'Parcela', h: l => '<td class="sub">' + l.parcela + '</td>' },
    { t: 'Vencimento', h: l => '<td class="mono">' + (l.vencimento ? U.fData(l.vencimento) : '—') + '</td>' },
    { t: 'Data do PG', h: l => '<td class="mono">' + U.fData(l.baixa) + '</td>' },
    { t: 'Bruto', num: true, h: l => '<td class="num">' + U.num(l.ret ? l.ret.bruto : l.principal) + '</td>' },
    { t: 'Retido', num: true, h: l => '<td class="num' + (l.ret ? '' : ' sub') + '"' + (l.ret ? ' title="' +
      Object.keys(l.ret.por).map(function (k) { return k + ' ' + U.num(l.ret.por[k]); }).join(' · ') + '"' : '') + '>' +
      (l.ret ? U.num(l.ret.total) + '<div class="sub">' + Object.keys(l.ret.por).join(', ') + '</div>' : '—') + '</td>' },
    { t: 'Valor do título', num: true, h: l => '<td class="num">' + U.num(l.principal) + '</td>' },
    { t: 'Juros/multa', num: true, h: l => '<td class="num' + (l.juros > 0 ? '' : ' sub') + '">' +
      (l.juros > 0 ? U.num(l.juros) : '—') + '</td>' },
    { t: 'Valor pago', num: true, h: l => '<td class="num">' + U.num(l.valor) + '</td>' },
    { t: 'Banco', h: l => '<td class="sub">' + U.esc(l.banco || '') + '</td>' }
  ];

  const detRet = x => Object.keys(x.por).length ? ' <span class="sub">(' +
    Object.keys(x.por).map(function (k) { return k + ' ' + U.num(x.por[k]); }).join(' · ') + ')</span>' : '';
  function pagasRecebidas() {
    const r = S.contasPagasERecebidas(per.de, per.ate, { banco: relBanco });
    return filtrosPeriodo(filtroBancoRel() +
        '<button class="btn-sm" id="rp-exportar" style="align-self:flex-end">Exportar</button>' +
        '<button class="btn-sm" id="rp-exportar-bancos" style="align-self:flex-end" ' +
          'title="Um arquivo por conta, do jeito que a contabilidade pede">Exportar por banco</button>') +
      '<div class="pr-confere">' +
        '<span>Recebido <b>' + U.brl(r.total_recebido) + '</b></span>' +
        '<span>Pago <b>' + U.brl(r.total_pago) + '</b></span>' +
        '<span>dos quais juros/multa <b>' + U.brl(r.total_juros) + '</b></span>' +
        '<span>Resultado do caixa <b class="' + (r.resultado < 0 ? 'erro' : '') + '">' + U.brl(r.resultado) + '</b></span>' +
      '</div>' +
      ((r.retido_recebido.total || r.retido_pago.total) ? '<div class="pr-confere" style="font-size:12px">' +
        '<span>Retido pelos clientes (recebimentos) <b>' + U.brl(r.retido_recebido.total) + '</b>' + detRet(r.retido_recebido) + '</span>' +
        '<span>Retido dos fornecedores (pagamentos) <b>' + U.brl(r.retido_pago.total) + '</b>' + detRet(r.retido_pago) + '</span>' +
      '</div>' : '') +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table class="rel"><thead><tr>' +
        COLS_TELA_REALIZADO.map(function (c) {
          return '<th' + (c.num ? ' class="num"' : '') + '>' + c.t + '</th>';
        }).join('') + '</tr></thead><tbody>' +
        (r.linhas.length ? r.linhas.map(function (l) {
          return '<tr>' + COLS_TELA_REALIZADO.map(function (c) { return c.h(l); }).join('') + '</tr>';
        }).join('')
          : '<tr><td colspan="' + COLS_TELA_REALIZADO.length + '" class="vazio"><strong>Nenhuma baixa neste período.</strong></td></tr>') +
      '</tbody></table></div>';
  }

  /* ── mútuo entre as empresas do grupo ───────────────────
     Saldo ACUMULADO por par de empresas: o anterior ao período, o que
     aumentou e diminuiu a dívida dentro dele, e o saldo final — já
     compensado (o que a contabilidade lança é a diferença). Embaixo,
     cada operação: transferência entre as contas, mútuo conciliado
     pelo extrato e nota de uma empresa paga pela conta da outra. */
  const ORIGEM_MUTUO = l => l.origem_registro === 'extrato' ? 'conciliação'
    : l.tipo === 'transferencia' ? 'transferência' : 'baixa manual';
  /* ── MOVIMENTAÇÃO BANCÁRIA (v199) ──────────────────────
     O "Contas pagas e recebidas" lista título baixado; resgate de
     aplicação, mútuo, transferência e tarifa ignorada não são título e
     não aparecem lá. Este lista o EXTRATO: cada linha que o banco
     mandou, com o saldo correndo e o que foi feito com ela — é o que
     se põe ao lado do extrato do banco para bater. */
  const TIPOS_MOV = ['Recebimento', 'Pagamento', 'Aplicação', 'Resgate de aplicação', 'Mútuo', 'Transferência entre contas',
    'Ignorada', 'Pendente', 'Conciliada'];
  function movBancaria() {
    const contas = S.movimentacaoBancaria({ de: per.de, ate: per.ate, banco: relBanco || null });
    if (!contas.length) {
      return '<div class="vazio"><strong>Nenhum extrato importado' + (relBanco ? ' nesta conta' : '') + '.</strong> ' +
        'A movimentação bancária sai dos extratos importados na Conciliação.</div>';
    }
    const NUM = 'style="width:120px"';
    return contas.map(function (c) {
      const difs = c.arquivos.filter(function (a) { return a.diferenca !== null && Math.abs(a.diferenca) > 0.01; });
      return '<h3 style="margin:16px 0 4px">' + U.esc(c.conta) + (c.empresa ? ' <span class="sub">· ' + U.esc(c.empresa) + '</span>' : '') + '</h3>' +
        '<div class="pr-confere"><span>Saldo em ' + U.fData(U.addDias(per.de, -1)) + ' <b>' + U.brl(c.saldo_inicial) + '</b></span>' +
          '<span>Entradas <b>' + U.brl(c.entradas) + '</b></span><span>Saídas <b>' + U.brl(c.saidas) + '</b></span>' +
          '<span>Saldo em ' + U.fData(per.ate) + ' <b>' + U.brl(c.saldo_final) + '</b></span>' +
          '<span' + (c.pendentes ? ' class="erro"' : '') + '>Pendentes de conciliar <b>' + c.pendentes + '</b></span></div>' +
        (c.por_tipo.length ? '<div class="pr-confere" style="font-size:12px">' +
          TIPOS_MOV.map(function (t) {
            const k = c.por_tipo.find(function (x) { return x.tipo === t; });
            if (!k) return '';
            return '<span>' + t + ' (' + k.n + ')' + (k.entradas ? ' <b>+' + U.num(k.entradas) + '</b>' : '') +
              (k.saidas ? ' <b>−' + U.num(k.saidas) + '</b>' : '') + '</span>';
          }).join('') + '</div>' : '') +
        ((c.aplicado || c.resgatado) ? '<div class="pr-confere" style="font-size:12px"><span>Aplicações financeiras no período <b>' +
          U.num(c.aplicado) + '</b></span><span>Resgates <b>' + U.num(c.resgatado) + '</b></span>' +
          '<span>Líquido aplicado <b>' + U.num(Math.round((c.aplicado - c.resgatado) * 100) / 100) + '</b></span></div>' : '') +
        (c.manuais ? '<div class="aviso-linha">' + c.manuais + ' linha(s) incluída(s) à mão porque o arquivo do banco não trouxe — ' +
          'marcadas na coluna Histórico.</div>' : '') +
        conferenciaSaldo(c, difs) +
        '<div class="tabela-rolagem" style="margin:0 -14px"><table class="rel mov-banc" data-conta="' + U.esc(c.banco) + '"><thead><tr>' +
          '<th style="width:90px">Data</th><th>Classificação</th><th>NF / doc.</th><th>Fornecedor / cliente</th><th>Vencimento</th>' +
          '<th class="num" ' + NUM + '>Bruto</th><th class="num" ' + NUM + '>Retido</th><th class="num" ' + NUM + '>Valor do título</th>' +
          '<th class="num" ' + NUM + '>Juros/multa</th><th class="num" ' + NUM + '>Entrada</th><th class="num" ' + NUM + '>Saída</th>' +
          '<th class="num" ' + NUM + '>Saldo</th></tr></thead><tbody>' +
        (c.linhas.length ? c.linhas.map(function (l) {
          const rel = l.rel && l.rel.length ? l.rel : [{ tipo: l.entrada ? 'Entrada' : 'Saída', principal: l.entrada || l.saida, valor: l.entrada || l.saida, juros: 0 }];
          return rel.map(function (r, i) {
            const ult = i === rel.length - 1;
            return '<tr' + (l.nao_soma ? ' class="sub"' : '') + '><td class="mono">' + (i ? '' : U.fData(l.data)) + '</td>' +
              '<td class="' + (l.situacao === 'pendente' ? 'erro' : '') + '">' + (i ? '' : U.esc(l.tipo)) + '</td>' +
              '<td class="mono">' + U.esc(r.nf || r.documento || '') + '</td>' +
              '<td class="desc">' + U.esc(r.contraparte || '') + (r.descricao && r.descricao !== l.memo ? '<div class="sub">' + U.esc(r.descricao) + '</div>' : '') +
                (i ? '' : '<div class="sub">banco: ' + U.esc(l.memo) + '</div>') +
                (!i && l.manual ? '<div class="sub erro">incluída à mão' + (l.manual.confirmada ? ' · confirmada no arquivo ' + U.esc(l.manual.confirmada) : '') +
                  (l.manual.motivo ? ' — ' + U.esc(l.manual.motivo) : '') + '</div>' : '') + '</td>' +
              '<td class="mono">' + (r.vencimento ? U.fData(r.vencimento) : '') + '</td>' +
              '<td class="num">' + U.num(r.ret ? r.ret.bruto : r.principal) + '</td>' +
              '<td class="num' + (r.ret ? '' : ' sub') + '">' + (r.ret ? U.num(r.ret.total) : '—') + '</td>' +
              '<td class="num">' + U.num(r.principal) + '</td>' +
              '<td class="num' + (r.juros > 0 ? '' : ' sub') + '">' + (r.juros > 0 ? U.num(r.juros) : '—') + '</td>' +
              '<td class="num">' + (r.tipo === 'Entrada' ? U.num(r.valor) : '') + '</td>' +
              '<td class="num">' + (r.tipo === 'Saída' ? U.num(r.valor) : '') + '</td>' +
              '<td class="num">' + (ult ? (l.nao_soma ? 'não soma' : U.num(l.saldo)) : '') + '</td></tr>';
          }).join('');
        }).join('') : '<tr><td colspan="12" class="vazio">Sem movimento no período.</td></tr>') +
        '</tbody></table></div>';
    }).join('') +
    '<div class="ajuda">Saldo de partida: o saldo informado pelo banco no último arquivo que terminou antes do período, ' +
      'mais as linhas entre ele e o início do período. Linha "Pendente" ainda não foi classificada na Conciliação ' +
      '(por isso não aparece no Contas pagas e recebidas).</div>';
  }

  /* Conferência entre os saldos que o banco informou em cada arquivo:
     de um dia de saldo ao seguinte, o movimento de TODAS as linhas da
     conta no intervalo tem de explicar a mudança. */
  function conferenciaSaldo(c, difs) {
    const pts = c.arquivos.filter(function (a) { return a.calculado !== null; });
    if (!pts.length) return '';
    const NUM = 'style="width:120px"';
    return '<details class="mov-conf"' + (difs.length ? ' open' : '') + ' style="margin:6px 0">' +
      '<summary class="' + (difs.length ? 'erro' : 'sub') + '" style="cursor:pointer">Conferência com o saldo do banco: ' +
        (difs.length ? difs.length + ' intervalo(s) não fecham' : 'todos os intervalos fecham ✓') + '</summary>' +
      '<table class="rel"><thead><tr><th>De</th><th>Até</th><th class="num" ' + NUM + '>Saldo do banco antes</th>' +
        '<th class="num" ' + NUM + '>Entradas</th><th class="num" ' + NUM + '>Saídas</th><th class="num" ' + NUM + '>Calculado</th>' +
        '<th class="num" ' + NUM + '>Saldo do banco</th><th class="num" ' + NUM + '>Diferença</th></tr></thead><tbody>' +
      pts.map(function (a) {
        const ruim = Math.abs(a.diferenca) > 0.01;
        return '<tr><td class="mono">' + U.fData(a.data_anterior) + '</td><td class="mono">' + U.fData(a.data_saldo) +
          '<div class="sub">' + U.esc(a.arquivo || '') + '</div></td>' +
          '<td class="num">' + U.num(a.saldo_anterior) + '</td><td class="num">' + U.num(a.entradas) + '</td>' +
          '<td class="num">' + U.num(a.saidas) + '</td><td class="num">' + U.num(a.calculado) + '</td>' +
          '<td class="num">' + U.num(a.saldo_banco) + '</td>' +
          '<td class="num' + (ruim ? ' erro' : '') + '"><b>' + (ruim ? U.num(a.diferenca) : '✓') + '</b></td></tr>';
      }).join('') + '</tbody></table>' +
      (difs.length ? '<div class="ajuda">Diferença num intervalo = há lançamento no extrato do banco entre essas duas datas que ' +
        'não está no sistema (o arquivo não trouxe — por exemplo, aplicação automática) ou linha a mais. Compare com o extrato ' +
        'em tela do banco e, se faltar, use "Incluir lançamento que o arquivo não trouxe" na Conciliação. ' +
        'O saldo é o do momento em que o arquivo foi baixado: lançamento do mesmo dia feito depois do download também ' +
        'aparece como diferença.</div>' : '') +
      '</details>';
  }

  /* EXPORTAÇÃO DA MOVIMENTAÇÃO (v202): as MESMAS colunas do Contas
     pagas e recebidas, mais a classificação, o histórico do banco e
     entrada/saída/saldo. Uma aba com todos os bancos e uma por banco
     que teve movimento no período. Cópia ignorada e linha de saldo do
     banco não são movimento e não saem. */
  const COLS_MOV = [COLS_REALIZADO[0], { titulo: 'Classificação', largura: 24, valor: l => l.classificacao || '' }]
    .concat(COLS_REALIZADO.slice(1))
    .concat([
      { titulo: 'Histórico do banco', largura: 40, valor: l => l.historico || '' },
      { titulo: 'Entrada', largura: 15, tipo: 'numero', valor: l => l.entrada },
      { titulo: 'Saída', largura: 15, tipo: 'numero', valor: l => l.saida },
      { titulo: 'Saldo da conta', largura: 16, tipo: 'numero', valor: l => l.saldo_conta }
    ]);
  function linhasExportMov(c) {
    const out = [];
    c.linhas.forEach(function (l) {
      if (l.nao_soma) return;
      /* v294: linha ainda não conciliada sai também, como na tela —
         antes só entrava no Excel o que tinha título amarrado. */
      const rel = l.rel && l.rel.length ? l.rel
        : [{ tipo: l.entrada ? 'Entrada' : 'Saída', principal: l.entrada || l.saida, valor: l.entrada || l.saida, juros: 0,
             contraparte: '', descricao: l.situacao === 'pendente' ? 'não conciliada' : '' }];
      rel.forEach(function (r, i) {
        out.push(Object.assign({}, r, {
          classificacao: l.tipo + (l.manual ? ' (incluída à mão)' : ''),
          historico: l.memo, banco: c.conta, empresa: r.empresa || c.empresa,
          entrada: r.tipo === 'Entrada' ? r.valor : null, saida: r.tipo === 'Saída' ? r.valor : null,
          saldo_conta: i === rel.length - 1 ? l.saldo : null, _data: l.data, _id: l.id
        }));
      });
    });
    return out;
  }
  function exportarMovBancaria() {
    const contas = S.movimentacaoBancaria({ de: per.de, ate: per.ate, banco: relBanco || null });
    if (!contas.length) return ERP.app.aviso('Nenhum extrato importado para exportar.', 'erro');
    const periodo = 'Período: ' + U.fData(per.de) + ' a ' + U.fData(per.ate);
    const saldoAnt = c => ({ tipo: '', classificacao: 'Saldo anterior', historico: '', banco: c.conta, empresa: c.empresa,
      baixa: U.addDias(per.de, -1), principal: null, valor: null, juros: null, desconto: null, ret: null,
      entrada: null, saida: null, saldo_conta: c.saldo_inicial, parcela: '' });
    const rodapeDe = c => [[], ['Saldo anterior', c.saldo_inicial], ['Entradas', c.entradas], ['Saídas', c.saidas],
      ['Saldo final', c.saldo_final]].concat(c.aplicado || c.resgatado
        ? [['Aplicações', c.aplicado], ['Resgates', c.resgatado]] : []);
    const comMov = contas.filter(function (c) { return linhasExportMov(c).length; });
    const todas = [];
    contas.forEach(function (c) { linhasExportMov(c).forEach(function (l) { todas.push(l); }); });
    todas.sort(function (a, b) { return (a._data + a.banco + a._id).localeCompare(b._data + b.banco + b._id); });
    const abaTodos = {
      titulo: 'Todos os bancos', colunas: COLS_MOV,
      linhas: contas.map(saldoAnt).concat(todas),
      cabecalho: [['Movimentação bancária — todos os bancos'], [periodo]],
      rodape: [[]].concat(contas.map(function (c) {
        return [c.conta + (c.empresa ? ' · ' + c.empresa : ''), 'saldo anterior', c.saldo_inicial, 'entradas', c.entradas,
          'saídas', c.saidas, 'saldo final', c.saldo_final];
      })).concat([['Total', '', '', 'entradas', Math.round(contas.reduce(function (a, c) { return a + c.entradas; }, 0) * 100) / 100,
        'saídas', Math.round(contas.reduce(function (a, c) { return a + c.saidas; }, 0) * 100) / 100]])
    };
    const abas = [abaTodos].concat(comMov.map(function (c) {
      return { titulo: c.conta, colunas: COLS_MOV, linhas: [saldoAnt(c)].concat(linhasExportMov(c)),
        cabecalho: [['Movimentação bancária — ' + c.conta + (c.empresa ? ' · ' + c.empresa : '')], [periodo]],
        rodape: rodapeDe(c) };
    }));
    const conta = relBanco ? (D.banco(relBanco) || {}) : null;
    ERP.exportar.abrir({
      nome: 'movimentacao-bancaria-' + (conta ? U.slug(conta.apelido) + '-' : '') + per.de + '-a-' + per.ate,
      titulo: 'Movimentação bancária' + (conta ? ' — ' + conta.apelido : ''),
      colunas: COLS_MOV, linhas: abaTodos.linhas, cabecalho: abaTodos.cabecalho, rodape: abaTodos.rodape,
      abas: abas
    });
  }

  function mutuos() {
    const r = S.relatorioMutuos(per.de, per.ate);
    const total = r.saldos.reduce(function (a, x) { return a + x.saldo; }, 0);
    return '<div class="pr-confere"><span>Saldo em aberto em ' + U.fData(per.ate) + ' <b>' + U.brl(total) + '</b></span>' +
        '<span>Operações no período <b>' + r.linhas.length + '</b></span></div>' +
      '<table class="rel"><thead><tr><th>Quem deve</th><th>A quem</th>' +
        '<th class="num">Saldo anterior</th><th class="num">Aumentou</th><th class="num">Diminuiu</th>' +
        '<th class="num">Saldo final</th></tr></thead><tbody>' +
        (r.saldos.length ? r.saldos.map(function (x) {
          return '<tr><td class="desc">' + U.esc(x.devedora_nome) + '</td><td>' + U.esc(x.credora_nome) + '</td>' +
            '<td class="num">' + U.num(x.anterior) + '</td><td class="num">' + U.num(x.aumentou) + '</td>' +
            '<td class="num">' + U.num(x.diminuiu) + '</td><td class="num"><b>' + U.num(x.saldo) + '</b></td></tr>';
        }).join('') : '<tr><td colspan="6" class="vazio"><strong>Nenhum mútuo entre as empresas até ' +
          U.fData(per.ate) + '.</strong></td></tr>') +
      '</tbody></table>' +
      (r.linhas.length
        ? '<h3 style="font-size:13px;margin:18px 0 6px">Operações do período</h3>' +
          '<table class="rel"><thead><tr><th>Data</th><th>Deve</th><th>A quem</th><th>Operação</th>' +
          '<th>Origem</th><th class="num">Valor</th></tr></thead><tbody>' +
          r.linhas.map(function (l) {
            return '<tr><td class="mono">' + U.fData(l.data) + '</td><td>' + U.esc(l.devedora_nome) + '</td>' +
              '<td>' + U.esc(l.credora_nome) + '</td><td class="desc">' + U.esc(l.descricao) + '</td>' +
              '<td class="sub">' + ORIGEM_MUTUO(l) + '</td><td class="num">' + U.num(l.valor) + '</td></tr>';
          }).join('') + '</tbody></table>'
        : '') +
      '<div class="ajuda">O mútuo nasce de três jeitos: transferência entre contas de empresas diferentes ' +
        '(Saldo bancário), linha do extrato classificada como "Mútuo" na conciliação, e nota de uma empresa ' +
        'paga pela conta da outra. Quem manda o dinheiro vira credora.</div>';
  }

  function exportarMutuos() {
    const r = S.relatorioMutuos(per.de, per.ate);
    if (!r.saldos.length && !r.linhas.length) return ERP.app.aviso('Nenhum mútuo para exportar.', 'erro');
    const periodo = 'Período: ' + U.fData(per.de) + ' a ' + U.fData(per.ate);
    const linhas = r.saldos.map(function (x) {
      return { tipo: 'Saldo', data: '', deve: x.devedora_nome, credora: x.credora_nome,
        descricao: 'Anterior ' + U.num(x.anterior) + ' · aumentou ' + U.num(x.aumentou) +
          ' · diminuiu ' + U.num(x.diminuiu), origem: '', valor: x.saldo };
    }).concat(r.linhas.map(function (l) {
      return { tipo: 'Operação', data: l.data, deve: l.devedora_nome, credora: l.credora_nome,
        descricao: l.descricao, origem: ORIGEM_MUTUO(l), valor: l.valor };
    }));
    ERP.exportar.abrir({
      nome: 'mutuo-entre-empresas-' + per.de + '-a-' + per.ate,
      titulo: 'Mútuo entre empresas',
      colunas: [
        { titulo: 'Tipo', largura: 10, valor: l => l.tipo },
        { titulo: 'Data', largura: 12, tipo: 'data', valor: l => l.data ? U.fData(l.data) : '' },
        { titulo: 'Quem deve', largura: 22, valor: l => l.deve },
        { titulo: 'A quem', largura: 22, valor: l => l.credora },
        { titulo: 'Descrição', largura: 50, valor: l => l.descricao },
        { titulo: 'Origem', largura: 14, valor: l => l.origem },
        { titulo: 'Valor', largura: 16, tipo: 'numero', valor: l => l.valor }
      ],
      linhas: linhas,
      cabecalho: [['Relatório de mútuo entre empresas do grupo'], [periodo]],
      rodape: [[], ['Saldo em aberto em ' + U.fData(per.ate),
        Math.round(r.saldos.reduce(function (a, x) { return a + x.saldo; }, 0) * 100) / 100]]
    });
  }

  /* Cada relatório sai NUM ARQUIVO, com uma aba só — foi o pedido. */
  function exportarPeriodo() {
    const periodo = 'Período: ' + U.fData(per.de) + ' a ' + U.fData(per.ate);
    if (atual === 'aPagarReceber') {
      const r = S.contasAPagarEReceber(per.de, per.ate);
      if (!r.linhas.length) return ERP.app.aviso('Nada a exportar neste período.', 'erro');
      /* O saldo de partida vai como primeira LINHA, igual à planilha
         modelo: sem ele a coluna Saldo começa do nada. */
      const linhas = [{ tipo: 'Saldo', mov: 'Sim', documento: '', forma: '', contraparte: '',
        descricao: 'Saldo bancário em ' + U.fData(U.hoje()), competencia: '', emissao: '', vencimento: '',
        parcela: '', valor: null, saldo: r.saldo_banco }].concat(r.linhas);
      ERP.exportar.abrir({
        nome: 'contas-a-pagar-e-receber-' + per.de + '-a-' + per.ate,
        titulo: 'Contas a pagar e receber',
        colunas: COLS_PREVISTO, linhas: linhas,
        cabecalho: [['Relatório contas a pagar e a receber'], [periodo, '', 'Saldo bancário', r.saldo_banco]],
        rodape: [[], ['Entradas', r.total_entradas], ['Saídas', r.total_saidas], ['Saldo projetado', r.saldo_final]]
      });
      return;
    }
    const r = S.contasPagasERecebidas(per.de, per.ate, { banco: relBanco });
    if (!r.linhas.length) return ERP.app.aviso('Nada a exportar neste período.', 'erro');
    const conta = relBanco ? (D.banco(relBanco) || {}) : null;
    const emp = conta ? (D.empresaPor(conta.empresa) || {}) : null;
    ERP.exportar.abrir({
      nome: 'contas-pagas-e-recebidas-' +
        (conta ? U.slug(conta.apelido) + '-' : '') + per.de + '-a-' + per.ate,
      titulo: 'Contas pagas e recebidas' + (conta ? ' — ' + conta.apelido : ''),
      colunas: COLS_REALIZADO, linhas: r.linhas,
      cabecalho: [['Relatório contas pagas e recebidas' + (conta ? ' — ' + conta.apelido : '')],
        conta ? [periodo, '', 'Empresa', (emp.apelido || '') + ' · ' + (emp.cnpj || '')] : [periodo]],
      rodape: [[], ['Recebido', r.total_recebido], ['Pago', r.total_pago], ['dos quais juros/multa', r.total_juros],
        ['Resultado do caixa', r.resultado],
        ['Retido pelos clientes (recebimentos)', r.retido_recebido.total],
        ['Retido dos fornecedores (pagamentos)', r.retido_pago.total]]
    });
  }

  /* 1. DRE por competência.

     Antes isto não era um DRE: começava no grupo 2 e terminava em
     "Total de saídas por competência" — sem receita, sem margem, sem
     resultado. Era um relatório de despesas com nome de demonstrativo,
     e quem lesse o rodapé achava que aquele total era o resultado do
     mês.

     Duas linhas também não pertenciam ao resultado e estavam dentro
     dele: retirada de sócio é distribuição de lucro, não despesa; e a
     parcela de empréstimo é, na maior parte, amortização de dívida —
     quem é despesa ali é o juro. Como o sistema não separa principal de
     juro dentro de 9.02, o grupo inteiro desceu para baixo da linha, e
     a tela pede que o juro seja lançado em 9.03 ou 9.04, onde ele conta
     como despesa financeira de verdade.

     A receita vem do contas a receber (só nota emitida, não previsão),
     pelo BRUTO, com a retenção como dedução — que é como o DRE se
     monta. */
  const FORA_DO_RESULTADO = ['9.02'];

  /* Resultado por CNPJ e o consolidado do grupo. O consolidado não é a
     soma: operação entre as próprias empresas é eliminada, senão
     receita e despesa aparecem infladas no mesmo valor. */
  function porEmpresa() {
    const a = S.apuracaoPorEmpresa({ de: per.de, ate: per.ate });
    const c = a.consolidado;
    const linha = e =>
      '<tr><td class="desc">' + U.esc(e.apelido) +
        '<div class="sub mono">' + U.esc(e.cnpj) + '</div></td>' +
      '<td class="num">' + U.brl(e.receita) + '</td>' +
      '<td class="num">' + U.brl(e.despesa) + '</td>' +
      '<td class="num sub">' + (e.depreciacao ? U.num(e.depreciacao) : '—') + '</td>' +
      '<td class="num ' + (e.resultado < 0 ? 'erro' : '') + '">' + U.brl(e.resultado) + '</td>' +
      '<td class="num">' + (e.margem === null ? '—' : U.pct(e.margem)) + '</td>' +
      '<td class="num sub">' + (e.intragrupo_receita || e.intragrupo_despesa
        ? U.brl(e.intragrupo_receita) + ' / ' + U.brl(e.intragrupo_despesa) : '—') + '</td></tr>';
    return '<table class="rel"><thead><tr><th>Empresa</th><th class="num">Receita</th>' +
        '<th class="num">Despesa</th>' +
        '<th class="num" title="Equipamento alocado em projeto da empresa. Não é desembolso: ' +
          'o dinheiro saiu na compra.">Depreciação</th>' +
        '<th class="num">Resultado</th><th class="num">Margem</th>' +
        '<th class="num">Intragrupo (rec/desp)</th></tr></thead><tbody>' +
        a.empresas.map(linha).join('') +
        '<tr style="border-top:2px solid var(--ink)"><td class="desc"><b>Consolidado do grupo</b>' +
          '<div class="sub">sem as operações entre as empresas</div></td>' +
        '<td class="num"><b>' + U.brl(c.receita) + '</b>' +
          (c.eliminacao_receita ? '<div class="sub">bruto ' + U.brl(c.receita_bruta) + '</div>' : '') + '</td>' +
        '<td class="num"><b>' + U.brl(c.despesa) + '</b>' +
          (c.eliminacao_despesa ? '<div class="sub">bruto ' + U.brl(c.despesa_bruta) + '</div>' : '') + '</td>' +
        '<td class="num sub">' + (c.depreciacao ? U.num(c.depreciacao) : '—') + '</td>' +
        '<td class="num ' + (c.resultado < 0 ? 'erro' : '') + '"><b>' + U.brl(c.resultado) + '</b></td>' +
        '<td class="num"><b>' + (c.margem === null ? '—' : U.pct(c.margem)) + '</b></td>' +
        '<td class="num sub">' + (c.eliminacao_receita || c.eliminacao_despesa
          ? '−' + U.brl(c.eliminacao_receita) + ' / −' + U.brl(c.eliminacao_despesa) : '—') + '</td></tr>' +
      '</tbody></table>' +
      (a.conta_corrente.length
        ? '<h3 style="font-size:12px;margin:14px 0 4px">Conta corrente entre as empresas</h3>' +
          '<table><thead><tr><th>Devedora</th><th>Credora</th><th class="num">Valor</th>' +
          '<th class="num">Lançamentos</th></tr></thead><tbody>' +
          a.conta_corrente.map(function (x) {
            return '<tr><td>' + U.esc(x.devedora_nome) + '</td><td>' + U.esc(x.credora_nome) + '</td>' +
              '<td class="num">' + U.brl(x.valor) + '</td><td class="num sub">' + x.itens + '</td></tr>';
          }).join('') + '</tbody></table>' +
          '<div class="ajuda">Uma empresa pagou obrigação da outra (NF em nome de uma, paga pela conta ' +
            'da outra). Custo de projeto de uma empresa com NF em nome da outra é classificação e não ' +
            'aparece aqui.</div>'
        : '') +
      '<div class="ajuda">Receita pela empresa do projeto; despesa repartida pelo rateio, então conta ' +
        'dividida entre centros de empresas diferentes já se divide entre os CNPJs. ' +
        '<b>Depreciação</b> fica em coluna própria porque não é título a pagar: é o equipamento ' +
        'alocado em projeto da empresa se pagando mês a mês. Ela entra no resultado — a compra, não, ' +
        'senão o mesmo bem custaria duas vezes.</div>';
  }

  /* ── DRE GERENCIAL ──────────────────────────────────────
     O DRE do jeito que a empresa lê, e não do jeito que o plano de
     contas organiza: receita, imposto, custo direto, despesa do
     projeto, despesa da casa rateada, lucro.

     Três coisas que o DRE por competência ao lado não faz:

     - RATEIA a despesa que não é de projeto nenhum (matriz, filial,
       sem centro) pelo faturamento de cada projeto. Sem isso, o
       projeto parece mais lucrativo do que é e a matriz parece um
       buraco sem explicação.
     - Mostra por CAIXA também — o que de fato entrou e saiu —, que
       é outra pergunta: não "a operação deu lucro?", mas "sobrou
       dinheiro?".
     - Põe os INVESTIMENTOS abaixo da linha. É o que responde ao mês
       que deu lucro e não deixou caixa.

     A conta mora em `js/dre-gerencial.js`, compartilhado com o
     aplicativo de celular, para os dois não divergirem. */
  let ger = { de: U.mesAtual(), ate: U.mesAtual(), regime: 'competencia',
              cliente: '', centros: [], abertas: {} };

  function filtrosGerencial() {
    const clientes = (D.clientes || []).slice()
      .sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome), 'pt-BR'); });
    const projetos = D.centros.filter(function (c) {
      return c.tipo === 'projeto' && (c.ativo !== false || ger.centros.indexOf(c.id) >= 0);
    }).filter(function (c) {
      return !ger.cliente || c.cliente === ger.cliente;
    }).sort(function (a, b) {
      return String(a.curto || a.nome).localeCompare(String(b.curto || b.nome), 'pt-BR');
    });
    return '<div class="filtros">' +
      '<div class="f"><label for="dg-de">De</label>' +
        '<input type="month" id="dg-de" value="' + ger.de + '"></div>' +
      '<div class="f"><label for="dg-ate">Até</label>' +
        '<input type="month" id="dg-ate" value="' + ger.ate + '"></div>' +
      '<div class="f"><label for="dg-regime">Regime</label><select id="dg-regime">' +
        '<option value="competencia"' + (ger.regime === 'competencia' ? ' selected' : '') +
          '>Competência (DRE)</option>' +
        '<option value="caixa"' + (ger.regime === 'caixa' ? ' selected' : '') +
          '>Caixa (entrou e saiu)</option></select></div>' +
      '<div class="f"><label for="dg-cli">Cliente</label><select id="dg-cli">' +
        '<option value="">— todos —</option>' +
        clientes.map(function (c) {
          return '<option value="' + c.id + '"' + (ger.cliente === c.id ? ' selected' : '') + '>' +
            U.esc(c.nome) + '</option>'; }).join('') + '</select></div>' +
      '<div class="f"><label for="dg-pj">Projeto</label><select id="dg-pj">' +
        '<option value="">— ' + (ger.cliente ? 'todos do cliente' : 'a empresa inteira') + ' —</option>' +
        projetos.map(function (c) {
          return '<option value="' + c.id + '"' + (ger.centros[0] === c.id ? ' selected' : '') + '>' +
            U.esc(c.curto || c.nome) + '</option>'; }).join('') + '</select></div>' +
      '<button class="btn-sm" id="dg-ano">Ano todo</button>' +
      '<button class="btn-sm" id="dg-mes">Mês atual</button>' +
      '</div>';
  }

  function ligarGerencial() {
    const re = function () { render(); };
    if (U.el('dg-de')) U.el('dg-de').addEventListener('change', function () { ger.de = this.value; re(); });
    if (U.el('dg-ate')) U.el('dg-ate').addEventListener('change', function () { ger.ate = this.value; re(); });
    if (U.el('dg-regime')) U.el('dg-regime').addEventListener('change', function () { ger.regime = this.value; re(); });
    if (U.el('dg-cli')) U.el('dg-cli').addEventListener('change', function () {
      ger.cliente = this.value; ger.centros = []; re();
    });
    if (U.el('dg-pj')) U.el('dg-pj').addEventListener('change', function () {
      ger.centros = this.value ? [this.value] : []; re();
    });
    if (U.el('dg-ano')) U.el('dg-ano').addEventListener('click', function () {
      const ano = U.mesAtual().slice(0, 4);
      ger.de = ano + '-01'; ger.ate = ano + '-12'; re();
    });
    if (U.el('dg-mes')) U.el('dg-mes').addEventListener('click', function () {
      ger.de = U.mesAtual(); ger.ate = U.mesAtual(); re();
    });
    /* Abrir e fechar a composição de cada linha, como na planilha. */
    document.querySelectorAll('[data-dg-abre]').forEach(function (b) {
      b.addEventListener('click', function () {
        const k = this.dataset.dgAbre;
        ger.abertas[k] = !ger.abertas[k];
        render();
      });
    });
  }

  function dreGerencial() {
    if (!ERP.dreGerencial) return vazio('Módulo de cálculo não carregado.');
    const r = ERP.dreGerencial.calcular({
      plano: D.plano, centros: D.centros, clientes: D.clientes,
      /* v352: na competência, o pessoal entra pelo custo do mês com
         provisões (folha fechada ou estimativa pelo cadastro). */
      parcelas: ger.regime === 'caixa' ? S.todasParcelas() : S.parcelasComPessoal(S.todasParcelas(), ger.de, ger.ate),
      pagamentos: S.todosPagamentos(),
      receber: S.contasReceber(), ativos: S.st.ativos,
      depreciacaoPorProjeto: S.depreciacaoPorProjeto
    }, { de: ger.de, ate: ger.ate, regime: ger.regime,
         cliente: ger.cliente, centros: ger.centros });

    if (r.erro) return vazio(r.erro);
    if (!r.meses.length) return vazio('Escolha um período.');

    const cols = r.meses;
    const cel = (v, cls) => '<td class="num' + (cls ? ' ' + cls : '') + '">' +
      (Math.abs(v) > 0.004 ? U.num(v) : '') + '</td>';

    let html = '<table class="rel"><thead><tr><th style="min-width:230px">Descrição</th>' +
      cols.map(function (m) { return '<th class="num">' + U.fComp(m) + '</th>'; }).join('') +
      '<th class="num">Total</th></tr></thead><tbody>';

    r.linhas.forEach(function (l) {
      const temDetalhe = l.detalhe && cols.some(function (m) { return (l.detalhe[m] || []).length; });
      const aberta = ger.abertas[l.id];
      html += '<tr class="' + (l.tipo === 'total' ? 'total' : l.tipo === 'receita' ? 'g' : '') + '">' +
        '<td>' + (temDetalhe
          ? '<button class="btn-ghost" data-dg-abre="' + l.id + '" style="padding:0;margin-right:6px">' +
            (aberta ? '▾' : '▸') + '</button>' : '<span style="margin-right:18px"></span>') +
        U.esc(l.rotulo) + '</td>' +
        cols.map(function (m) { return cel(l.valores[m], l.tipo === 'total' ? 'total' : ''); }).join('') +
        cel(l.total, l.tipo === 'total' ? 'total' : '') + '</tr>';

      if (!aberta || !temDetalhe) return;
      /* A composição, agrupada por natureza + projeto — uma linha por
         lançamento numa DRE de 46 milhões seria ilegível. */
      const agrup = {};
      cols.forEach(function (m) {
        (l.detalhe[m] || []).forEach(function (i) {
          const k = (i.conta_nome || '—') + ' | ' + (i.centro_nome || '—');
          const a = agrup[k] = agrup[k] || { rot: k, por: {}, total: 0 };
          a.por[m] = (a.por[m] || 0) + i.valor;
          a.total += i.valor;
        });
      });
      Object.keys(agrup).sort(function (a, b) { return agrup[b].total - agrup[a].total; })
        .forEach(function (k) {
          const a = agrup[k];
          const partes = a.rot.split(' | ');
          html += '<tr><td style="padding-left:30px" class="sub">' +
            U.esc(partes[0]) + ' <span class="sub">· ' + U.esc(partes[1]) + '</span></td>' +
            cols.map(function (m) { return cel(a.por[m] || 0); }).join('') +
            cel(Math.round(a.total * 100) / 100) + '</tr>';
        });
    });

    /* Margem e investimentos, abaixo da linha. */
    if (r.margem !== null) {
      html += '<tr><td class="sub">Margem sobre a receita</td>' +
        cols.map(function () { return '<td></td>'; }).join('') +
        '<td class="num sub">' + U.num(r.margem) + '%</td></tr>';
    }
    const inv = r.investimentos;
    const invAberto = ger.abertas.investimento;
    const temInv = cols.some(function (m) { return (inv.detalhe[m] || []).length; });
    html += '<tr><td colspan="' + (cols.length + 2) + '" style="padding-top:14px"></td></tr>';
    html += '<tr class="g"><td>' + (temInv
      ? '<button class="btn-ghost" data-dg-abre="investimento" style="padding:0;margin-right:6px">' +
        (invAberto ? '▾' : '▸') + '</button>' : '<span style="margin-right:18px"></span>') +
      U.esc(inv.rotulo) + '</td>' +
      cols.map(function (m) { return cel(inv.valores[m], 'g'); }).join('') + cel(inv.total, 'g') + '</tr>';
    if (invAberto && temInv) {
      cols.forEach(function (m) {
        (inv.detalhe[m] || []).forEach(function (i) {
          html += '<tr><td style="padding-left:30px" class="sub">' + U.esc(i.rotulo) +
            ' <span class="sub">· ' + U.esc(i.centro_nome) + '</span></td>' +
            cols.map(function (c2) { return cel(c2 === m ? i.valor : 0); }).join('') +
            cel(i.valor) + '</tr>';
        });
      });
    }
    html += '</tbody></table>';

    if (inv.observacao) {
      html += '<div class="ajuda" style="margin-top:10px">' + U.esc(inv.observacao) + '</div>';
    }
    if (r.observacao_imposto) {
      html += '<div class="ajuda" style="margin-top:10px">' + U.esc(r.observacao_imposto) + '</div>';
    }
    /* Quando há filtro, a régua do rateio precisa estar à vista:
       senão o número da despesa geral é um valor que apareceu. */
    if (r.alvo) {
      const comFilial = cols.some(function (m) {
        return ((r.rateio[m] || {}).bolsos || []).some(function (b) { return b.bolso !== 'casa'; });
      });
      const linhasR = cols.map(function (m) {
        const x = r.rateio[m] || {};
        /* v327: com filial que tem clientes próprios, cada bolso tem a
           sua régua — mostra as duas, senão o número não fecha. */
        if (comFilial && (x.bolsos || []).length) {
          return U.fComp(m) + ': ' + x.bolsos.map(function (b) {
            return b.nome + ' ' + U.num(b.pct) + '%';
          }).join(', ');
        }
        return U.fComp(m) + ': ' + U.num(x.pct || 0) + '%';
      }).join(' · ');
      html += '<div class="ajuda">Despesa geral rateada pelo faturamento do período: ' +
        U.esc(linhasR) + '. O que não é de projeto nenhum (matriz, filial, sem centro) ' +
        'entra aqui nessa proporção' +
        (comFilial ? '; a despesa da filial marcada no cadastro de clientes é rateada só entre ' +
          'os projetos dos clientes que ela atende' : '') + '.</div>';
    }
    if (ger.regime === 'caixa') {
      html += '<div class="ajuda">No regime de caixa a depreciação não entra — ela não é desembolso. ' +
        'O dinheiro do equipamento saiu na compra, e aparece em investimentos.</div>';
    }
    return html;
  }

  function dre() {
    const desp = {};      // cod -> {mes -> valor}
    const meses = new Set();

    /* Guia de retenção reúne NFs de naturezas diferentes num título só
       (pra bater com o pagamento único da prefeitura/Receita); a parcela
       traz a composição em contas_rateio e cada parte volta pra sua
       linha da DRE. */
    S.parcelasComPessoal(validas(), compIni(), compFim()).forEach(p => {
      const partes = (p.contas_rateio && p.contas_rateio.length) ? p.contas_rateio : [{ conta: p.conta, valor: p.valor }];
      partes.forEach(pt => {
        const cod = pt.conta || '—';
        desp[cod] = desp[cod] || {};
        desp[cod][p.comp] = (desp[cod][p.comp] || 0) + pt.valor;
      });
      meses.add(p.comp);
    });
    // juros e multa entram na competência do pagamento
    S.todosPagamentos().forEach(pg => {
      const extra = pg.juros + pg.multa;
      if (extra <= 0) return;
      const m = U.compDe(pg.data);
      /* Também recortado: era daqui que vinham as colunas de meses
         fora do período pedido. */
      if (m < compIni() || m > compFim()) return;
      desp[D.contaJuros] = desp[D.contaJuros] || {};
      desp[D.contaJuros][m] = (desp[D.contaJuros][m] || 0) + extra;
      meses.add(m);
    });

    // receita: nota emitida, por competência, bruto e retido
    const rec = {}, ded = {};
    /* O recorte do período valia só para a despesa: a receita de
       TODOS os meses entrava, criando coluna e lucro fantasma nos
       meses de fora. E `fatura` (locação) e `avulso` são faturamento
       real tanto quanto a nota — ficavam fora do DRE enquanto
       apareciam no contas a receber, que é o relatório ao lado. */
    S.contasReceber().filter(function (r) {
      return ['nota', 'fatura', 'avulso'].indexOf(r.origem) > -1 && !r.conferir &&
        ['cancelado', 'substituido'].indexOf(r.status) < 0 &&
        (r.competencia || '') >= compIni() && (r.competencia || '') <= compFim();
    }).forEach(function (r) {
      const m = r.competencia;
      if (!m) return;
      rec[m] = (rec[m] || 0) + r.valor_bruto;
      ded[m] = (ded[m] || 0) + r.valor_retido;
      meses.add(m);
    });

    /* DEPRECIAÇÃO: custo do mês que não nasce de título nenhum, e por
       isso não entrava neste DRE — que lê parcelas. O mês em que só
       há depreciação também é mês: entra nas colunas, senão o custo
       existe e não tem onde aparecer. */
    const dep = S.depreciacaoNoPeriodo(per.de, per.ate);
    Object.keys(dep.porMes).forEach(function (m) { if (dep.porMes[m]) meses.add(m); });

    const cols = Array.from(meses).sort();
    if (!cols.length) return vazio('Nenhum lançamento para consolidar.');

    const soma = obj => cols.reduce((s2, m) => s2 + (obj[m] || 0), 0);
    const cel = (v, cls) => '<td class="num' + (cls ? ' ' + cls : '') + '">' +
      (v ? U.num(v) : '') + '</td>';
    const linhaTotal = (rot, obj, cls) => '<tr class="' + (cls || '') + '"><td>' + rot + '</td>' +
      cols.map(m => cel(obj[m] || 0, cls)).join('') + cel(soma(obj), cls) + '</tr>';

    /* soma por grupo do plano, devolvendo {mes -> valor} */
    function porGrupo(g) {
      const out = {};
      D.plano.filter(x => x.pai === g.cod && desp[x.cod]).forEach(f => {
        cols.forEach(m => { out[m] = (out[m] || 0) + (desp[f.cod][m] || 0); });
      });
      return out;
    }

    let html = '<table class="rel"><thead><tr><th>Conta</th>' +
      cols.map(m => '<th class="num">' + U.fComp(m) + '</th>').join('') +
      '<th class="num">Total</th></tr></thead><tbody>';

    // ── receita ──
    html += linhaTotal('Receita bruta de serviços', rec, 'g');
    html += linhaTotal('(−) Retenções na fonte', ded, '');

    /* IMPOSTOS PRÓPRIOS (grupo 2 do plano) entram aqui, como dedução
       da receita bruta. Antes o laço de despesas pulava `deducao` e o
       bloco "abaixo da linha" só recolhia não operacional — resultado:
       ISS, PIS/COFINS, IRPJ/CSLL e parcelamento tributário não
       apareciam em lugar nenhum do DRE, e o resultado operacional saía
       superestimado nesse valor.

       Não confundir com a linha acima: "retenções na fonte" é imposto
       que o TOMADOR retém da nossa nota; este é o que a empresa
       recolhe. */
    const gruposDeducao = D.plano.filter(g => g.nivel === 1 && g.tipo === 'deducao');
    const impostos = {};
    cols.forEach(m => { impostos[m] = 0; });
    gruposDeducao.forEach(g => {
      D.plano.filter(x => x.pai === g.cod && desp[x.cod]).forEach(f => {
        cols.forEach(m => { impostos[m] += (desp[f.cod][m] || 0); });
      });
    });
    if (cols.some(m => Math.abs(impostos[m]) > 0.004)) {
      gruposDeducao.forEach(g => {
        const filhos = D.plano.filter(x => x.pai === g.cod && desp[x.cod]);
        if (!filhos.length) return;
        const somaG = {};
        filhos.forEach(f => cols.forEach(m => { somaG[m] = (somaG[m] || 0) + (desp[f.cod][m] || 0); }));
        html += '<tr><td class="g">(−) ' + U.esc(g.cod + ' · ' + g.nome) + '</td>' +
          cols.map(m => cel(somaG[m], 'g')).join('') + cel(soma(somaG), 'g') + '</tr>';
        filhos.forEach(f => {
          html += '<tr><td style="padding-left:22px">' + U.esc(f.cod + ' ' + f.nome) + '</td>' +
            cols.map(m => cel(desp[f.cod][m])).join('') + cel(soma(desp[f.cod])) + '</tr>';
        });
      });
    }

    const liq = {};
    cols.forEach(m => { liq[m] = (rec[m] || 0) - (ded[m] || 0) - (impostos[m] || 0); });
    html += linhaTotal('= Receita líquida', liq, 'total');

    // ── custos e despesas, grupo a grupo ──
    const acumulado = {}; cols.forEach(m => { acumulado[m] = liq[m]; });
    let margem = null;

    /* A depreciação vem antes dos grupos do plano porque é custo
       DIRETO: o equipamento está num projeto, e é lá que ele custa.
       Vindo antes, ela entra na margem de contribuição — que é o
       mesmo lugar onde o DRE gerencial a põe. Os dois relatórios
       passam a responder a mesma pergunta com o mesmo número. */
    if (Math.abs(dep.total) > 0.004) {
      const depMes = {};
      cols.forEach(m => { depMes[m] = dep.porMes[m] || 0; });
      html += '<tr><td class="g">(−) Depreciação de equipamento alocado ' +
        '<span class="sub">não é desembolso — vem do módulo de Ativos</span></td>' +
        cols.map(m => cel(depMes[m], 'g')).join('') + cel(soma(depMes), 'g') + '</tr>';
      cols.forEach(m => { acumulado[m] -= depMes[m]; });
    }

    D.plano.filter(g => g.nivel === 1).forEach(g => {
      if (g.tipo === 'receita' || g.tipo === 'deducao') return;
      const foraDoResultado = g.tipo === 'nao_operacional';
      const filhos = D.plano.filter(x => x.pai === g.cod && desp[x.cod])
        .filter(x => !foraDoResultado && FORA_DO_RESULTADO.indexOf(x.cod) < 0);
      if (!filhos.length) return;

      const somaG = {};
      filhos.forEach(f => cols.forEach(m => { somaG[m] = (somaG[m] || 0) + (desp[f.cod][m] || 0); }));
      html += '<tr><td class="g">(−) ' + U.esc(g.cod + ' · ' + g.nome) + '</td>' +
        cols.map(m => cel(somaG[m], 'g')).join('') + cel(soma(somaG), 'g') + '</tr>';
      filhos.forEach(f => {
        html += '<tr><td style="padding-left:22px">' + U.esc(f.cod + ' ' + f.nome) + '</td>' +
          cols.map(m => cel(desp[f.cod][m])).join('') + cel(soma(desp[f.cod])) + '</tr>';
      });
      cols.forEach(m => { acumulado[m] -= (somaG[m] || 0); });

      /* Referência de provisão de férias/13º — só pra despesas com
         pessoal (grupo 4), e só informativa: NÃO soma no total do
         grupo nem no resultado. É 1/12 avos por mês de cada
         funcionário ativo, pra mostrar o custo espalhado ao longo do
         ano — sem ela, um mês com férias ou 13º de fato pago mostra o
         custo inteiro de uma vez, e os outros meses mostram menos do
         que realmente custa manter a equipe. Os valores já pagos (nas
         linhas 4.05 e 4.06 acima) continuam sendo o que entra no
         resultado de verdade; isto aqui é só pra enxergar a
         distorção. */
      /* v352: as provisões de 13º e férias já estão DENTRO das linhas
         4.05 e 4.06 (1/12 por mês, com encargos). Aqui só se diz de
         onde veio o custo de cada mês: folha fechada ou estimativa. */
      if (g.cod === '4') {
        const est = S.mesesPessoalEstimados(cols[0], cols[cols.length - 1]);
        html += '<tr><td colspan="' + (cols.length + 2) + '" class="sub" style="padding-left:22px">' +
          'Pessoal por competência: salário + encargos + 1/12 de 13º e de férias + 1/3, pague-se quando for. ' +
          (est.length ? 'Estimado pelo cadastro (sem folha fechada): <b>' + est.map(U.fComp).join(', ') + '</b>. ' : '') +
          'Benefícios seguem pelos títulos da operadora.</td></tr>';
      }

      // depois dos custos diretos, a margem de contribuição
      if (g.tipo === 'custo' && margem === null) {
        margem = {}; cols.forEach(m => { margem[m] = acumulado[m]; });
        html += linhaTotal('= Margem de contribuição', margem, 'total');
      }
    });

    html += linhaTotal('= Resultado operacional', acumulado, 'total');

    // ── abaixo da linha: o que não é resultado ──
    const fora = {};
    let temFora = false;
    D.plano.filter(x => x.nivel === 2).forEach(x => {
      const g = D.plano.find(y => y.cod === x.pai) || {};
      const conta = g.tipo === 'nao_operacional' || FORA_DO_RESULTADO.indexOf(x.cod) > -1;
      if (!conta || !desp[x.cod]) return;
      temFora = true;
      cols.forEach(m => { fora[m] = (fora[m] || 0) + (desp[x.cod][m] || 0); });
    });

    if (temFora) {
      html += '<tr><td class="g">Movimentações que não são resultado</td>' +
        cols.map(() => '<td class="num g"></td>').join('') + '<td class="num g"></td></tr>';
      D.plano.filter(x => x.nivel === 2).forEach(x => {
        const g = D.plano.find(y => y.cod === x.pai) || {};
        const conta = g.tipo === 'nao_operacional' || FORA_DO_RESULTADO.indexOf(x.cod) > -1;
        if (!conta || !desp[x.cod]) return;
        html += '<tr><td style="padding-left:22px">' + U.esc(x.cod + ' ' + x.nome) + '</td>' +
          cols.map(m => cel(desp[x.cod][m])).join('') + cel(soma(desp[x.cod])) + '</tr>';
      });
      const caixa = {}; cols.forEach(m => { caixa[m] = acumulado[m] - (fora[m] || 0); });
      html += linhaTotal('= Resultado depois de retiradas e amortização', caixa, 'total');
    }

    return html + '</tbody></table>' +
      '<div class="ajuda">Regime de competência: a despesa aparece no mês de referência do serviço, ' +
      'não na data do pagamento. Juros e multa de atraso entram na competência em que foram pagos. ' +
      'A receita sai das notas emitidas, pelo bruto, com a retenção como dedução.</div>' +
      (Math.abs(dep.total) > 0.004
        ? '<div class="ajuda">A depreciação é a única linha que não vem de título: ela sai do ' +
          'módulo de Ativos, pelo equipamento alocado em cada projeto. Para o mesmo bem não custar ' +
          'duas vezes, a <b>compra</b> do equipamento tem de estar classificada como investimento ' +
          '(abaixo da linha), e não numa conta de custo.</div>'
        : '') +
      (temFora
        ? '<div class="ajuda">Retirada de sócio é distribuição de lucro e a parcela de empréstimo é, ' +
          'em boa parte, amortização de dívida — nenhuma das duas é despesa, e por isso ficam abaixo ' +
          'da linha. O sistema não separa principal de juro dentro de 9.02: lance o juro em ' +
          '9.03 ou 9.04 para que ele conte como despesa financeira.</div>'
        : '');
  }

  /* ── v327: LANÇAMENTOS POR CENTRO E NATUREZA ────────────
     Para CONFERIR a classificação: todo o contas a pagar da
     competência, uma linha por pedaço (natureza × centro, quando a
     parcela é rateada), com o status dito — pago, em aberto,
     previsto. Diferente do DRE, aqui a previsão APARECE (marcada),
     porque o que se quer é ver tudo o que está lançado. Só o
     cancelado e o substituído ficam fora. */
  const lanc = { centro: '', conta: '', status: '', busca: '' };
  const ST_LANC = { pago: 'pago', aberto: 'em aberto', parcial: 'pago em parte', previsto: 'previsto' };
  function linhasLancamentos() {
    const nomeConta = cod => ((D.plano || []).find(function (x) { return x.cod === cod; }) || {}).nome || '';
    const out = [];
    const titPorId = {};
    (S.st.titulos || []).forEach(function (t) { titPorId[t.id] = t; });
    S.todasParcelas().forEach(function (p) {
      if (p.status === 'cancelado' || p.status === 'substituido') return;
      if ((p.comp || '') < compIni() || (p.comp || '') > compFim()) return;
      const nat = (p.contas_rateio && p.contas_rateio.length)
        ? p.contas_rateio.map(function (x) { return { conta: x.conta, valor: Number(x.valor) || 0 }; })
        : [{ conta: p.conta, valor: Number(p.valor) || 0 }];
      const cen = (p.rateio && p.rateio.length) ? p.rateio : [{ centro: p.centro, pct: 100 }];
      const credor = (D.credor(p.credor) || {}).nome || '';
      nat.forEach(function (n) {
        cen.forEach(function (c) {
          const ctr = D.centro(c.centro) || {};
          out.push({
            id: p.id, comp: p.comp, venc: p.venc, pago_em: p.pago_em || '',
            credor: S.nomeCredorVisivel ? S.nomeCredorVisivel(p, credor) : credor,
            descricao: p.descricao || '', conta: n.conta || '', conta_nome: nomeConta(n.conta),
            centro: c.centro || '', centro_nome: ctr.curto || ctr.nome || (c.centro ? c.centro : 'sem centro'),
            centro_tipo: ctr.tipo || '', pct: Number(c.pct) || 0,
            valor: Math.round(n.valor * (Number(c.pct) || 0)) / 100,
            status: p.status, status_txt: ST_LANC[p.status] || p.status || '',
            empresa: ((D.empresaPor && D.empresaPor(p.empresa || (titPorId[p.titulo_id] || {}).empresa_tomadora)) || {}).apelido || '',
            criado_por: p.criado_por || '', doc: p.doc || ''
          });
        });
      });
    });
    const b = String(lanc.busca || '').toLowerCase();
    return out.filter(function (l) {
      if (lanc.centro && l.centro !== lanc.centro) return false;
      if (lanc.conta && String(l.conta).indexOf(lanc.conta) !== 0) return false;
      if (lanc.status && l.status !== lanc.status) return false;
      if (b && (l.credor + ' ' + l.descricao).toLowerCase().indexOf(b) < 0) return false;
      return true;
    }).sort(function (x, y) {
      return (x.comp || '').localeCompare(y.comp || '') || x.centro_nome.localeCompare(y.centro_nome) ||
        String(x.conta).localeCompare(String(y.conta)) || (y.valor - x.valor);
    });
  }
  function filtrosLanc() {
    return '<div class="f"><label for="lc-centro">Centro de custo</label><select id="lc-centro">' +
        '<option value="">Todos</option>' + (D.centros || []).slice().sort(function (a, b) {
          return String(a.curto || a.nome).localeCompare(String(b.curto || b.nome)); }).map(function (c) {
          return '<option value="' + c.id + '"' + (lanc.centro === c.id ? ' selected' : '') + '>' +
            U.esc(c.curto || c.nome) + (c.ativo === false ? ' (encerrado)' : '') + '</option>';
        }).join('') + '</select></div>' +
      '<div class="f"><label for="lc-conta">Natureza</label><select id="lc-conta">' +
        '<option value="">Todas</option>' + (D.plano || []).map(function (x) {
          return '<option value="' + U.esc(x.cod) + '"' + (lanc.conta === x.cod ? ' selected' : '') + '>' +
            U.esc(x.cod + ' ' + x.nome) + '</option>';
        }).join('') + '</select></div>' +
      '<div class="f"><label for="lc-status">Status</label><select id="lc-status">' +
        '<option value="">Todos</option>' + Object.keys(ST_LANC).map(function (k) {
          return '<option value="' + k + '"' + (lanc.status === k ? ' selected' : '') + '>' + ST_LANC[k] + '</option>';
        }).join('') + '</select></div>' +
      '<div class="f"><label for="lc-busca">Fornecedor ou descrição</label>' +
        '<input id="lc-busca" value="' + U.esc(lanc.busca) + '" placeholder="digite para filtrar"></div>';
  }
  function ligarFiltrosLanc() {
    [['lc-centro', 'centro'], ['lc-conta', 'conta'], ['lc-status', 'status']].forEach(function (x) {
      const e = U.el(x[0]); if (e) e.addEventListener('change', function () { lanc[x[1]] = this.value; render(); });
    });
    const bu = U.el('lc-busca');
    if (bu) bu.addEventListener('change', function () { lanc.busca = this.value; render(); });
  }
  const MAX_LANC_TELA = 600;
  function lancamentos() {
    const ls = linhasLancamentos();
    if (!ls.length) return vazio('Nenhum lançamento na competência e nos filtros escolhidos.');
    const soma = function (f) { return Math.round(ls.filter(f).reduce(function (s, l) { return s + l.valor * 100; }, 0)) / 100; };
    const tot = soma(function () { return true; });
    /* Resumo por centro × status, para bater o olho antes da lista. */
    const porCentro = {};
    ls.forEach(function (l) {
      const k = l.centro_nome;
      const o = porCentro[k] = porCentro[k] || { pago: 0, aberto: 0, previsto: 0, total: 0 };
      const ch = l.status === 'previsto' ? 'previsto' : (l.status === 'pago' ? 'pago' : 'aberto');
      o[ch] += l.valor; o.total += l.valor;
    });
    let html = '<table class="rel"><thead><tr><th>Centro de custo</th><th class="num">Pago</th>' +
      '<th class="num">Em aberto</th><th class="num">Previsto</th><th class="num">Total</th></tr></thead><tbody>' +
      Object.keys(porCentro).sort(function (a, b) { return porCentro[b].total - porCentro[a].total; }).map(function (k) {
        const o = porCentro[k];
        return '<tr><td><div class="corta">' + U.esc(k) + '</div></td><td class="num">' + U.num(o.pago) + '</td>' +
          '<td class="num">' + U.num(o.aberto) + '</td><td class="num">' + U.num(o.previsto) + '</td>' +
          '<td class="num">' + U.num(o.total) + '</td></tr>';
      }).join('') +
      '<tr class="total"><td>Total</td><td class="num">' + U.num(soma(function (l) { return l.status === 'pago'; })) + '</td>' +
      '<td class="num">' + U.num(soma(function (l) { return l.status !== 'pago' && l.status !== 'previsto'; })) + '</td>' +
      '<td class="num">' + U.num(soma(function (l) { return l.status === 'previsto'; })) + '</td>' +
      '<td class="num">' + U.num(tot) + '</td></tr></tbody></table>';
    html += '<h3 style="font-size:13px;margin:18px 0 6px">Linha a linha (' + ls.length + ')</h3>' +
      '<table class="rel"><thead><tr><th>Comp.</th><th>Venc.</th><th>Fornecedor</th><th>Descrição</th>' +
      '<th>Natureza</th><th>Centro de custo</th><th>Status</th><th class="num">Valor</th></tr></thead><tbody>' +
      ls.slice(0, MAX_LANC_TELA).map(function (l) {
        return '<tr><td class="mono">' + U.fComp(l.comp) + '</td><td class="mono">' + U.fData(l.venc) + '</td>' +
          '<td><div class="corta" title="' + U.esc(l.credor) + '">' + U.esc(l.credor) + '</div></td>' +
          '<td><div class="corta" title="' + U.esc(l.descricao) + '">' + U.esc(l.descricao) + '</div></td>' +
          '<td><div class="corta" title="' + U.esc(l.conta + ' ' + l.conta_nome) + '">' + U.esc(l.conta + ' ' + l.conta_nome) + '</div></td>' +
          '<td><div class="corta" title="' + U.esc(l.centro_nome) + '">' + U.esc(l.centro_nome) +
            (l.pct && l.pct < 100 ? ' <span class="sub">' + U.num(l.pct) + '%</span>' : '') + '</div></td>' +
          '<td class="sub">' + U.esc(l.status_txt) + '</td>' +
          '<td class="num">' + U.num(l.valor) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (ls.length > MAX_LANC_TELA
        ? '<div class="ajuda">A tela mostra as ' + MAX_LANC_TELA + ' primeiras linhas. <b>Exportar</b> leva todas ' +
          '(' + ls.length + '), com data de pagamento, empresa e quem lançou.</div>' : '') +
      '<div class="ajuda">Entra tudo o que está no contas a pagar com competência no período — pago, em aberto e ' +
        '<b>previsto</b> (marcado). Parcela rateada aparece numa linha por centro, com a porcentagem. O DRE, ' +
        'ao contrário, deixa a previsão de fora: ele mostra o que aconteceu.</div>';
    return html;
  }
  function exportarLancamentos() {
    const ls = linhasLancamentos();
    if (!ls.length) return ERP.app.aviso('Nada a exportar nestes filtros.', 'erro');
    ERP.exportar.abrir({
      nome: 'lancamentos-por-centro-e-natureza-' + compIni() + '-a-' + compFim(),
      titulo: 'Lançamentos por centro e natureza',
      colunas: [
        { titulo: 'Competência', largura: 11, valor: l => U.fComp(l.comp) },
        { titulo: 'Vencimento', largura: 12, tipo: 'data', valor: l => U.fData(l.venc) },
        { titulo: 'Pago em', largura: 12, tipo: 'data', valor: l => l.pago_em ? U.fData(l.pago_em) : '' },
        { titulo: 'Status', largura: 12, valor: l => l.status_txt },
        { titulo: 'Fornecedor', largura: 34, valor: l => l.credor },
        { titulo: 'Descrição', largura: 50, valor: l => l.descricao },
        { titulo: 'Natureza', largura: 9, valor: l => l.conta },
        { titulo: 'Nome da natureza', largura: 28, valor: l => l.conta_nome },
        { titulo: 'Centro de custo', largura: 28, valor: l => l.centro_nome },
        { titulo: 'Tipo do centro', largura: 10, valor: l => l.centro_tipo },
        { titulo: '% do rateio', largura: 10, tipo: 'numero', valor: l => l.pct },
        { titulo: 'Valor', largura: 15, tipo: 'numero', valor: l => l.valor },
        { titulo: 'Empresa', largura: 14, valor: l => l.empresa },
        { titulo: 'Documento', largura: 14, valor: l => l.doc },
        { titulo: 'Lançado por', largura: 18, valor: l => l.criado_por },
        { titulo: 'Id da parcela', largura: 12, valor: l => l.id }
      ],
      linhas: ls,
      cabecalho: [['Lançamentos por centro de custo e natureza — pago, em aberto e previsto'],
        ['Competência ' + U.fComp(compIni()) + ' a ' + U.fComp(compFim())]],
      rodape: [[], ['Total', Math.round(ls.reduce(function (s, l) { return s + l.valor * 100; }, 0)) / 100]]
    });
  }

  /* 2. Total por centro de custo */
  function porCentro() {
    const acc = {};
    const pega = id => (acc[id] = acc[id] || { total: 0, aberto: 0, pago: 0, n: 0, dep: 0 });
    validas().forEach(p => {
      (p.rateio || []).forEach(function (rt) {
        const c = pega(rt.centro);
        c.total += Math.round(p.valor * rt.pct) / 100;
        c.aberto += (p.status === 'aberto' || p.status === 'parcial') ? Math.round(S.saldoDe(p) * rt.pct) / 100 : 0;
        c.pago += Math.round(S.caixaDe(p.id) * rt.pct) / 100;
        c.n++;
      });
    });

    /* DEPRECIAÇÃO DO EQUIPAMENTO ALOCADO. Em coluna própria, ao lado
       do que veio de parcela: o centro que opera com R$ 680.000 de
       equipamento consome isso mês a mês e aparecia aqui como se nada
       custasse. Não entra em "em aberto" nem em "pago" — não há o que
       pagar: o desembolso foi na compra. */
    const dep = S.depreciacaoNoPeriodo(per.de, per.ate);
    Object.keys(dep.porCentro).forEach(function (id) { pega(id).dep = dep.porCentro[id]; });

    const ids = Object.keys(acc);
    if (!ids.length) return vazio('Nenhum lançamento para consolidar.');

    const custoDe = v => Math.round((v.total + v.dep) * 100) / 100;
    const t = { total: 0, aberto: 0, pago: 0, n: 0, dep: 0 };
    let html = '<table class="rel"><thead><tr><th>Centro de custo</th><th>Tipo</th>' +
      '<th class="num">Parcelas</th><th class="num">Total (competência)</th>' +
      '<th class="num" title="Equipamento alocado no centro, mês a mês. Não é desembolso.">' +
        'Depreciação</th>' +
      '<th class="num">Custo no período</th>' +
      '<th class="num">Em aberto</th><th class="num">Pago</th></tr></thead><tbody>';
    ids.sort((a, b) => custoDe(acc[b]) - custoDe(acc[a])).forEach(id => {
      const c = D.centro(id) || { nome: '—', tipo: '' }, v = acc[id];
      ['total', 'aberto', 'pago', 'n', 'dep'].forEach(k => t[k] += v[k]);
      html += '<tr><td>' + U.esc(c.nome) + (c.ativo === false ? ' <span class="sub">(encerrado)</span>' : '') + '</td>' +
        '<td>' + U.esc(c.tipo) + '</td><td class="num">' + v.n + '</td>' +
        '<td class="num">' + U.num(v.total) + '</td>' +
        '<td class="num sub">' + (v.dep ? U.num(v.dep) : '—') + '</td>' +
        '<td class="num">' + U.num(custoDe(v)) + '</td>' +
        '<td class="num">' + U.num(v.aberto) + '</td>' +
        '<td class="num">' + U.num(v.pago) + '</td></tr>';
    });
    html += '<tr class="total"><td colspan="2">Total</td><td class="num">' + t.n + '</td>' +
      '<td class="num">' + U.num(t.total) + '</td>' +
      '<td class="num">' + U.num(t.dep) + '</td>' +
      '<td class="num">' + U.num(custoDe(t)) + '</td>' +
      '<td class="num">' + U.num(t.aberto) + '</td>' +
      '<td class="num">' + U.num(t.pago) + '</td></tr></tbody></table>' +
      '<div class="ajuda">Parcelas, em aberto e pago vêm do contas a pagar e conciliam com o banco. ' +
        'A <b>depreciação</b> não: ela é o equipamento alocado no centro se pagando mês a mês, sem ' +
        'título nenhum. Por isso a coluna é separada — e "custo no período" é a soma das duas.</div>';
    return html;
  }

  /* 3. Fluxo de caixa: os dois lados e o saldo acumulado.
        Entradas vêm do contas a receber (recebido = realizado,
        previsão = previsto); saídas, do contas a pagar. Meses sem
        movimento aparecem, senão a série fica mentirosa. */
  /* ── FLUXO DE CAIXA COMPLETO (planilha com fórmulas) ────
     Era um botão em destaque na barra, ao lado de "Exportar", e
     disputava a atenção com o relatório que estivesse aberto. Virou
     um item do seletor como os outros: quem quer a planilha a
     escolhe, e quem não quer não tropeça nela.

     O período nasce VAZIO de propósito. "Fluxo completo" quer dizer
     o realizado inteiro mais o previsto à frente; obrigar a escolher
     datas para ver o todo seria pedir que ele adivinhasse as pontas. */
  let fcPer = { de: '', ate: '' };

  function fluxoCompleto() {
    const temFiltro = !!(fcPer.de || fcPer.ate);
    return '<div class="filtros">' +
      '<div class="f"><label for="fc-de">De</label>' +
        '<input type="date" id="fc-de" value="' + fcPer.de + '"></div>' +
      '<div class="f"><label for="fc-ate">Até</label>' +
        '<input type="date" id="fc-ate" value="' + fcPer.ate + '"></div>' +
      '<button class="btn-sm" id="fc-tudo"' + (temFiltro ? '' : ' disabled') + '>Sem filtro (tudo)</button>' +
      '<button class="btn-sm" id="fc-ano">Este ano</button>' +
      '<button class="btn-linha" id="fc-gerar" style="align-self:flex-end">Gerar Excel</button>' +
      '<div class="ajuda" style="flex-basis:100%;margin:4px 0 0">' +
        (temFiltro
          ? 'Com datas, o recorte vale para as duas abas, e o previsto vai até a data final.'
          : 'Sem datas: o realizado inteiro e seis meses de previsto — o fluxo completo.') +
      '</div></div>' +
      '<div class="ajuda" style="margin-top:12px">' +
        'Sai um arquivo com <b>fórmulas de verdade</b>, não um retrato: trocar "S" por "N" na ' +
        'coluna <b>Pagar?</b> do Fluxo previsto zera aquela saída e refaz o saldo acumulado dali ' +
        'para baixo. O Resumo puxa das duas abas por SUMIFS e acompanha.' +
      '</div>' +
      '<div class="ajuda">Abas: Instruções, Fluxo realizado, Fluxo previsto, Resumo fluxo, ' +
        'Contas a pagar, A receber-Recebido e Previsões.</div>';
  }

  function ligarFluxoCompleto() {
    const liga = function (id, fn) { const e = U.el(id); if (e) e.addEventListener('change', fn); };
    const clica = function (id, fn) { const e = U.el(id); if (e) e.addEventListener('click', fn); };
    liga('fc-de', function () { fcPer.de = this.value; render(); });
    liga('fc-ate', function () { fcPer.ate = this.value; render(); });
    clica('fc-tudo', function () { fcPer = { de: '', ate: '' }; render(); });
    clica('fc-ano', function () {
      const ano = U.hoje().slice(0, 4);
      fcPer = { de: ano + '-01-01', ate: ano + '-12-31' };
      render();
    });
    clica('fc-gerar', function () {
      if (fcPer.de && fcPer.ate && fcPer.de > fcPer.ate) {
        return ERP.app.aviso('A data inicial é posterior à final.', 'erro');
      }
      ERP.exportarFluxo.gerar({ de: fcPer.de, ate: fcPer.ate });
    });
  }

  function fluxo() {
    const ent = {}, entP = {}, sai = {}, saiP = {};
    const bota = (obj, mes, v) => { if (mes) obj[mes] = Math.round(((obj[mes] || 0) + v) * 100) / 100; };

    /* Recorte por DIA exato, não por mês inteiro: "de 10/09 a 05/10" era
       impossível antes, e o fluxo sempre abria a competência toda. Os
       meses das pontas entram só com o que cai dentro do período. */
    const dentro = d => !!d && d >= per.de && d <= per.ate;
    S.todosPagamentos().forEach(function (pg) {
      if (!dentro(pg.data)) return;
      bota(sai, U.compDe(pg.data), pg.valor + pg.juros + pg.multa);
    });
    /* Vencido em mês passado ainda não saiu do caixa.

       Jogar o previsto na competência do vencimento fazia 07 e 08/2026
       aparecerem com saída prevista já descontada do saldo acumulado —
       como se aquilo tivesse sido pago. O dinheiro vai sair, mas vai
       sair de hoje em diante. Então o que venceu e não foi pago é
       trazido para o mês corrente, marcado como atrasado. */
    const mesCorrente = U.mesAtual();
    const paraFrente = venc => {
      const m = U.compDe(venc);
      return (!m || m < mesCorrente) ? mesCorrente : m;
    };
    let atrasadoS = 0, atrasadoE = 0;

    /* Retenção de NF ainda sem guia fechada também vai sair do caixa —
       entra como saída prevista no mês seguinte ao da competência (é
       quando a guia vence). Antes só aparecia depois de alguém clicar
       "Fechar guia". */
    S.retencoesPendentes().forEach(function (rt) {
      const nf = S.todasParcelas().find(function (p) { return p.titulo_id === rt.titulo_id; });
      if (nf && nf.status === 'cancelado') return;
      const venc = U.compDe(U.addMeses(rt.competencia + '-01', 1)) + '-20';
      if (!dentro(venc) && !(venc < per.de && dentro(U.hoje()))) return;
      bota(saiP, paraFrente(venc), rt.valor);
    });
    S.todasParcelas().filter(function (p) { return p.status !== 'cancelado'; }).forEach(function (p) {
      if (['aberto', 'parcial', 'previsto', 'aguardando', 'autorizado', 'enviado'].indexOf(p.status) > -1) {
        /* Previsto é recortado pelo VENCIMENTO (quando o dinheiro sai),
           não pela competência — no fluxo é a data do caixa que manda.
           Vencido é trazido pra frente, então também conta se o mês
           corrente estiver dentro do período. */
        if (!dentro(p.venc) && !(p.venc < per.de && dentro(U.hoje()))) return;
        const m = paraFrente(p.venc);
        if (m !== U.compDe(p.venc)) atrasadoS += S.saldoDe(p);
        bota(saiP, m, S.saldoDe(p));
      }
    });
    S.contasReceber().forEach(function (r) {
      /* Recebido total OU parcial: o que já entrou vai pro realizado do
         mês em que entrou. O que falta — zero, se já quitou tudo —
         continua no previsto, só que pelo saldo, não pelo líquido
         inteiro. Antes, um recebimento parcial ficava fora do
         realizado (o dinheiro que já chegou não aparecia em lugar
         nenhum) e o previsto continuava com o valor cheio mesmo depois
         de parte já ter entrado. */
      const recebido = r.valor_recebido || 0;
      if (recebido > 0.004 && dentro(r.recebido_em)) bota(ent, U.compDe(r.recebido_em), recebido);
      if (r.status !== 'recebido' && S.receberAberto(r)) {
        const restante = S.saldoReceberDe(r);
        if (restante > 0.004 &&
            (dentro(r.vencimento) || (r.vencimento < per.de && dentro(U.hoje())))) {
          const m = paraFrente(r.vencimento);
          if (m !== U.compDe(r.vencimento)) atrasadoE += restante;
          bota(entP, m, restante);
        }
      }
    });

    /* Previsão estimada: o real SUBSTITUI a estimativa, não abate.
       Emitida a nota da competência, o faturamento é aquele — faturar
       menos que o previsto é faturamento abaixo do previsto, não saldo
       a faturar. Então a previsão só entra no fluxo enquanto não há
       realizado para aquele projeto e competência. O mesmo vale para o
       repasse: fechamento importado substitui a estimativa. */
    /* UM GERADOR SÓ (v133). Este relatório percorria apenas
       `S.previsoes()` — o que alguém salvou — enquanto o exportador
       do fluxo completo percorria todos os projetos ativos, caindo
       na estimativa do cadastro onde não houvesse linha salva. Os
       dois relatórios de fluxo davam números diferentes para o mesmo
       projeto no mesmo dia. Agora leem da mesma regra.

       A janela vai em competências, e `previsoesDeProjeto` sabe que
       mês passado sem previsão salva não ganha estimativa inventada. */
    S.previsoesDeProjeto({ de: U.compDe(per.de), ate: U.compDe(per.ate) })
      .forEach(function (pr) {
        if (!dentro(pr.data)) return;
        if (pr.faturamento) bota(entP, U.compDe(pr.data), pr.faturamento);
        if (pr.produtividade) bota(saiP, U.compDe(pr.data), pr.produtividade);
      });
    S.previsoesDespesa().forEach(function (pv) {
      if (!dentro(pv.data)) return;
      const res = S.residuoDespesa(pv);
      if (res) bota(saiP, U.compDe(pv.data), res);
    });

    const meses = Object.keys(ent).concat(Object.keys(entP), Object.keys(sai), Object.keys(saiP))
      .filter(function (m) { return m; });
    if (!meses.length) return vazio('Sem movimento previsto nem realizado.');

    // preenche os meses vazios entre o primeiro e o último
    const ord = meses.sort();
    const serie = [];
    let cur = ord[0], fim = ord[ord.length - 1];
    while (cur <= fim && serie.length < 60) {
      serie.push(cur);
      const p = cur.split('-');
      const d = new Date(Date.UTC(+p[0], +p[1], 1));
      cur = d.toISOString().slice(0, 7);
    }

    const inicial = S.saldoInicial();
    let saldo = inicial;
    let te = 0, tep = 0, ts = 0, tsp = 0;

    let html = '<div class="ajuda" style="margin-bottom:8px">Saldo inicial de ' + U.brl(inicial) +
      (S.saldoInicialEm() ? ' em ' + U.fData(S.saldoInicialEm()) : '') +
      ', somando as contas bancárias cadastradas.</div>' +
      (atrasadoS || atrasadoE
        ? '<div class="ajuda">O que venceu e não foi pago ou recebido entra em ' + U.fComp(mesCorrente) +
          ', não no mês do vencimento — o dinheiro só sai (ou entra) de hoje em diante. ' +
          (atrasadoS ? 'Saídas atrasadas: ' + U.brl(atrasadoS) + '. ' : '') +
          (atrasadoE ? 'Entradas atrasadas: ' + U.brl(atrasadoE) + '.' : '') + '</div>'
        : '') +
      '<table class="rel"><thead><tr><th>Mês</th>' +
      '<th class="num">Entradas realizadas</th><th class="num">Entradas previstas</th>' +
      '<th class="num">Saídas realizadas</th><th class="num">Saídas previstas</th>' +
      '<th class="num">Resultado do mês</th><th class="num">Saldo acumulado</th></tr></thead><tbody>';

    /* corta a cauda de meses vazios no fim: linha de 0,00 até 2027 não
       informa nada e esconde o que interessa */
    while (serie.length > 1) {
      const m = serie[serie.length - 1];
      if ((ent[m] || 0) || (entP[m] || 0) || (sai[m] || 0) || (saiP[m] || 0)) break;
      serie.pop();
    }

    serie.forEach(function (m) {
      const e = ent[m] || 0, ep = entP[m] || 0, s = sai[m] || 0, sp = saiP[m] || 0;
      const res = Math.round((e + ep - s - sp) * 100) / 100;
      saldo = Math.round((saldo + res) * 100) / 100;
      te += e; tep += ep; ts += s; tsp += sp;
      html += '<tr><td class="mono">' + U.fComp(m) + '</td>' +
        '<td class="num">' + (e ? U.num(e) : '') + '</td>' +
        '<td class="num">' + (ep ? U.num(ep) : '') + '</td>' +
        '<td class="num">' + (s ? U.num(s) : '') + '</td>' +
        '<td class="num">' + (sp ? U.num(sp) : '') + '</td>' +
        '<td class="num"' + (res < 0 ? ' style="color:var(--red);font-weight:650"' : '') + '>' +
          U.num(res) + '</td>' +
        '<td class="num"' + (saldo < 0 ? ' style="color:var(--red);font-weight:700"' : '') + '>' + U.num(saldo) + '</td></tr>';
    });

    html += '<tr class="total"><td>Total</td>' +
      '<td class="num">' + U.num(te) + '</td><td class="num">' + U.num(tep) + '</td>' +
      '<td class="num">' + U.num(ts) + '</td><td class="num">' + U.num(tsp) + '</td>' +
      '<td class="num">' + U.num(te + tep - ts - tsp) + '</td>' +
      '<td class="num">' + U.num(saldo) + '</td></tr></tbody></table>' +
      '<div class="ajuda">Realizado é o que passou pelo banco: pagamento liquidado e recebimento baixado. ' +
      'Previsto usa o vencimento do que está em aberto e a previsão de recebimento de cada projeto. ' +
      'Saldo negativo aparece em vermelho — é a data em que o caixa fura.</div>';
    return html;
  }

  /* 4. Resultado por projeto: agora com os dois lados. */
  function projeto() {
    const acc = {};
    const pega = id => (acc[id] = acc[id] || { faturado: 0, retido: 0, direto: 0, indireto: 0, recebido: 0, depreciacao: 0 });

    /* Depreciação do equipamento alocado entra como custo do projeto,
       mês a mês: capital imobilizado num contrato custa àquele
       contrato, mesmo sem nota no mês. Sem isso, locação e projeto
       remunerado por laudo aparecem com margem que não têm. */
    let comp = compIni();
    while (comp <= compFim()) {
      S.depreciacaoPorProjeto(comp).forEach(function (d) { pega(d.centro).depreciacao += d.valor; });
      comp = U.compDe(U.addMeses(comp + '-01', 1));
    }

    S.parcelasComPessoal(validas(), compIni(), compFim()).forEach(function (p) {   // v352
      const partes = (p.contas_rateio && p.contas_rateio.length) ? p.contas_rateio : [{ conta: p.conta, valor: p.valor }];
      partes.forEach(function (pt) {
        const tipo = D.tipoDre(pt.conta);
        (p.rateio || []).forEach(function (rt) {
          const c = D.centro(rt.centro);
          if (!c || c.tipo !== 'projeto') return;
          const v = Math.round(pt.valor * rt.pct) / 100;
          if (tipo === 'custo') pega(rt.centro).direto += v;
          else pega(rt.centro).indireto += v;
        });
      });
    });
    S.contasReceber().forEach(function (r) {
      const c = D.centro(r.centro);
      if (!c || c.tipo !== 'projeto') return;
      const a = pega(r.centro);
      a.faturado += r.valor_bruto;
      a.retido += r.valor_retido;
      a.recebido += (r.valor_recebido || 0);
      /* v305: o imposto usa a alíquota vigente na competência da nota */
      const ck = r.competencia || String(r.emissao || '').slice(0, 7);
      a.porComp = a.porComp || {};
      const pc = a.porComp[ck] = a.porComp[ck] || { faturado: 0, retido: 0 };
      pc.faturado += r.valor_bruto || 0; pc.retido += r.valor_retido || 0;
    });

    /* O imposto de cada projeto, pela regra do imposto efetivo. O
       custo direto recebe o EXCEDENTE da retenção: quando o cliente
       retém acima da alíquota devida, a diferença não volta e pesa
       no resultado daquele contrato. */
    Object.keys(acc).forEach(function (id) {
      const v = acc[id];
      const comps = Object.keys(v.porComp || {});
      const i = comps.length > 1
        ? comps.reduce(function (t, k) {
            const x = S.impostoSobreFaturamento(id, v.porComp[k].faturado, v.porComp[k].retido || 0, k);
            t.imposto_efetivo = Math.round((t.imposto_efetivo + x.imposto_efetivo) * 100) / 100;
            t.excedente = Math.round((t.excedente + x.excedente) * 100) / 100;
            t.obs = t.obs || x.obs;
            return t;
          }, { imposto_efetivo: 0, excedente: 0, obs: '' })
        : S.impostoSobreFaturamento(id, v.faturado, v.retido || 0, comps[0]);
      v.imposto = i.imposto_efetivo;
      v.excedente = i.excedente;
      v.imposto_obs = i.obs;
      if (i.excedente > 0) v.direto += i.excedente;
    });

    const ids = Object.keys(acc);
    if (!ids.length) return vazio('Nenhum projeto com movimento.');

    const t = { faturado: 0, retido: 0, imposto: 0, excedente: 0,
      direto: 0, indireto: 0, recebido: 0, depreciacao: 0 };
    let html = '<table class="rel"><thead><tr><th>Projeto</th><th class="num">Faturado</th>' +
      /* "Retido" respondia a pergunta errada: o que sai do caixa é o
         imposto devido, e a retenção é só a forma de pagamento. O
         total a recolher é o mesmo com ou sem retenção — e quando o
         cliente retém mais que o devido, o excedente é custo do
         projeto. */
      '<th class="num" title="Imposto devido sobre o faturamento, retido ou por guia">' +
      'Imposto s/ faturamento</th>' +
      '<th class="num">Custos diretos</th><th class="num">Outras despesas</th>' +
      '<th class="num">Depreciação</th>' +
      '<th class="num">Resultado</th><th class="num">Margem de contribuição</th>' +
      '<th class="num">Recebido</th></tr></thead><tbody>';

    ids.sort(function (a, b) { return acc[b].faturado - acc[a].faturado; }).forEach(function (id) {
      const c = D.centro(id) || {}, v = acc[id];
      Object.keys(t).forEach(function (k) { t[k] += v[k]; });
      /* Depreciação entra no resultado como custo não-caixa: é o que
         faz um projeto de locação (ou de exame por laudo) mostrar a
         margem real, com o equipamento se pagando ao longo da vida
         útil. */
      v.depreciacao = Math.round(v.depreciacao * 100) / 100;
      const res = Math.round((v.faturado - v.direto - v.indireto - v.depreciacao) * 100) / 100;
      /* Margem de 100% não é margem boa: é projeto sem custo lançado.
         Dizer "100%" em treze de quinze projetos transforma o relatório
         num gerador de números falsos. E o que a conta mede é margem de
         CONTRIBUIÇÃO direta — não tem rateio de estrutura. */
      const semCusto = !v.direto && !v.indireto && !v.depreciacao;
      const margem = (v.faturado && !semCusto) ? Math.round(res / v.faturado * 1000) / 10 : null;
      html += '<tr><td>' + U.esc(c.curto || c.nome) + '</td>' +
        '<td class="num">' + (v.faturado ? U.num(v.faturado) : '—') + '</td>' +
        '<td class="num"' + (v.imposto_obs ? ' title="' + U.esc(v.imposto_obs) + '"' : '') + '>' +
          (v.imposto ? U.num(v.imposto) : '—') +
          (v.excedente ? '<div class="sub" style="color:var(--red)">retenção ' +
            U.num(v.excedente) + ' acima</div>' : '') + '</td>' +
        '<td class="num">' + (v.direto ? U.num(v.direto) : '—') + '</td>' +
        '<td class="num">' + (v.indireto ? U.num(v.indireto) : '—') + '</td>' +
        '<td class="num sub">' + (v.depreciacao ? U.num(v.depreciacao) : '—') + '</td>' +
        '<td class="num"' + (res < 0 ? ' style="color:var(--red);font-weight:650"' : '') + '>' +
          U.num(res) + '</td>' +
        '<td class="num"' + (margem !== null && margem < 0 ? ' style="color:var(--red);font-weight:650"' : '') + '>' +
          (semCusto ? '<span class="sub">sem custo lançado</span>'
            : margem === null ? '—' : U.num(margem) + '%') + '</td>' +
        '<td class="num">' + (v.recebido ? U.num(v.recebido) : '—') + '</td></tr>';
    });

    const resT = Math.round((t.faturado - t.direto - t.indireto - t.depreciacao) * 100) / 100;
    html += '<tr class="total"><td>Total</td>' +
      '<td class="num">' + U.num(t.faturado) + '</td><td class="num">' + U.num(t.imposto) + '</td>' +
      '<td class="num">' + U.num(t.direto) + '</td><td class="num">' + U.num(t.indireto) + '</td>' +
      '<td class="num">' + U.num(t.depreciacao) + '</td>' +
      '<td class="num">' + U.num(resT) + '</td>' +
      '<td class="num">' + (t.faturado ? U.num(Math.round(resT / t.faturado * 1000) / 10) + '%' : '—') + '</td>' +
      '<td class="num">' + U.num(t.recebido) + '</td></tr></tbody></table>' +
      '<div class="ajuda">Faturado é o bruto da nota. <b>Imposto sobre faturamento</b> é o que a empresa recolhe sobre ele — o mesmo valor com ou sem retenção na fonte, porque a retenção é forma de pagamento, não desconto. Quando o cliente retém <b>acima</b> da alíquota devida, o excedente não volta: ele entra nos custos diretos do projeto e aparece marcado na coluna. Margem de contribuição é direta, sem rateio de estrutura.</div>';
    return html;
  }

  const vazio = t => '<div class="vazio"><strong>' + t + '</strong>Lance algo na aba Contas a pagar.</div>';

  /* 5. Custos de produtividade por projeto, setor e tipo — pago e a
     pagar. Três filtros em cascata: projeto sempre, setor opcional
     (some os tipos que não existem ali), tipo só depois de escolher o
     setor. Com setor e tipo escolhidos, em vez de um número só, mostra
     as parcelas por trás dele — é o que faz o relatório servir pra
     conferir, não só pra somar. */
  let filtroST = { centro: '', setor: '', tipo: '' };

  function porSetorTipo() {
    const projetos = D.centros.filter(function (c) { return c.tipo === 'projeto' && D.temRepasse(c); })
      .sort(function (a, b) { return (a.curto || a.nome).localeCompare(b.curto || b.nome, 'pt-BR'); });
    if (!projetos.length) return vazio('Nenhum projeto com produtividade cadastrado.');
    /* A lista traz as UNIDADES (projeto mãe) antes dos projetos: quem
       quer "tudo da AGIR" não precisa mais escolher setor por setor. */
    const unidades = S.unidadesComProdutividade();
    const valido = filtroST.centro &&
      (projetos.some(function (c) { return c.id === filtroST.centro; }) || unidades.indexOf(filtroST.centro) > -1);
    if (!valido) filtroST.centro = unidades.length ? unidades[0] : projetos[0].id;
    const opcoesProjeto =
      (unidades.length ? '<optgroup label="Unidade inteira (todos os projetos)">' + unidades.map(function (un) {
        return '<option value="' + U.esc(un) + '"' + (filtroST.centro === un ? ' selected' : '') + '>' +
          U.esc(un) + ' — todos</option>';
      }).join('') + '</optgroup>' : '') +
      '<optgroup label="Projeto">' + projetos.map(function (c) {
        return '<option value="' + c.id + '"' + (filtroST.centro === c.id ? ' selected' : '') + '>' +
          U.esc(c.curto || c.nome) + '</option>';
      }).join('') + '</optgroup>';

    const setores = S.setoresTiposDe(filtroST.centro);
    if (filtroST.setor && !setores.some(function (s) { return s.setor === filtroST.setor; })) filtroST.setor = '';
    const opcoesSetor = '<option value="">todos os setores</option>' + setores.map(function (s) {
      return '<option value="' + U.esc(s.setor) + '"' + (filtroST.setor === s.setor ? ' selected' : '') + '>' +
        U.esc(s.setor) + '</option>';
    }).join('');

    const setorAtual = setores.find(function (s) { return s.setor === filtroST.setor; });
    const tiposDisp = setorAtual ? setorAtual.tipos : [];
    if (filtroST.tipo && tiposDisp.indexOf(filtroST.tipo) === -1) filtroST.tipo = '';
    const opcoesTipo = '<option value="">todos os tipos</option>' + tiposDisp.map(function (t) {
      return '<option value="' + U.esc(t) + '"' + (filtroST.tipo === t ? ' selected' : '') + '>' + U.esc(t) + '</option>';
    }).join('');

    const filtros = '<div class="row3" style="margin-bottom:12px">' +
      '<div><label>Projeto ou unidade</label><select id="st-projeto">' + opcoesProjeto + '</select></div>' +
      '<div><label>Setor</label><select id="st-setor">' + opcoesSetor + '</select></div>' +
      '<div><label>Tipo</label><select id="st-tipo"' + (!filtroST.setor ? ' disabled' : '') + '>' + opcoesTipo + '</select></div>' +
    '</div>';

    const r = S.custosPorSetorTipo(filtroST.centro, filtroST.setor, filtroST.tipo, per.de, per.ate);
    const chaves = Object.keys(r.grupos).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
    if (!chaves.length) return filtros + vazio('Nenhum lançamento de produtividade para esse filtro.');

    let html = filtros;
    if (filtroST.setor && filtroST.tipo) {
      const totalPago = Math.round(r.detalhe.reduce(function (s, d) { return s + (d.status === 'pago' ? d.valor : 0); }, 0) * 100) / 100;
      const totalAberto = Math.round(r.detalhe.reduce(function (s, d) { return s + (d.status !== 'pago' ? d.valor : 0); }, 0) * 100) / 100;
      html += '<div class="pr-confere" style="margin-bottom:10px">' +
        '<span>Pago <b>' + U.brl(totalPago) + '</b></span>' +
        '<span>A pagar <b>' + U.brl(totalAberto) + '</b></span>' +
        '<span>Total <b>' + U.brl(Math.round((totalPago + totalAberto) * 100) / 100) + '</b></span></div>' +
        '<table class="rel"><thead><tr><th>Médico</th><th>Competência</th><th>Situação</th>' +
        '<th class="num">Valor</th><th>Vencimento</th><th>Baixa</th></tr></thead><tbody>' +
        r.detalhe.sort(function (a, b) { return (a.competencia || '').localeCompare(b.competencia || ''); })
          .map(function (d) {
            return '<tr><td class="desc">' + U.esc(d.credor) + '</td><td class="mono">' + U.fComp(d.competencia) + '</td>' +
              '<td><span class="badge b-' + d.status + '">' + U.esc(d.status) + '</span></td>' +
              '<td class="num">' + U.brl(d.valor) + '</td>' +
              '<td class="mono">' + U.fData(d.venc) + '</td>' +
              '<td class="mono">' + (d.pago_em ? U.fData(d.pago_em) : '—') + '</td></tr>';
          }).join('') + '</tbody></table>';
    } else {
      const rotulo = filtroST.setor ? 'Tipo' : 'Setor';
      let tPago = 0, tAberto = 0;
      html += '<table class="rel"><thead><tr><th>' + rotulo + '</th><th class="num">Pago</th>' +
        '<th class="num">A pagar</th><th class="num">Total</th></tr></thead><tbody>' +
        chaves.map(function (k) {
          const g = r.grupos[k];
          tPago = Math.round((tPago + g.pago) * 100) / 100;
          tAberto = Math.round((tAberto + g.aberto) * 100) / 100;
          return '<tr><td>' + U.esc(k) + '</td><td class="num">' + U.brl(g.pago) + '</td>' +
            '<td class="num">' + U.brl(g.aberto) + '</td>' +
            '<td class="num">' + U.brl(Math.round((g.pago + g.aberto) * 100) / 100) + '</td></tr>';
        }).join('') +
        '<tr class="total"><td>Total</td><td class="num">' + U.brl(tPago) + '</td>' +
        '<td class="num">' + U.brl(tAberto) + '</td>' +
        '<td class="num">' + U.brl(Math.round((tPago + tAberto) * 100) / 100) + '</td></tr></tbody></table>' +
        '<div class="ajuda">' + (filtroST.setor ? 'Escolha um tipo acima pra ver as parcelas por trás do número.'
          : 'Escolha um setor acima pra abrir por tipo.') + '</div>';
    }
    return html;
  }

  function ligarFiltrosSetorTipo() {
    if (U.el('st-projeto')) U.el('st-projeto').addEventListener('change', function () {
      filtroST = { centro: this.value, setor: '', tipo: '' };
      render();
    });
    if (U.el('st-setor')) U.el('st-setor').addEventListener('change', function () {
      filtroST.setor = this.value; filtroST.tipo = '';
      render();
    });
    if (U.el('st-tipo')) U.el('st-tipo').addEventListener('change', function () {
      filtroST.tipo = this.value;
      render();
    });
  }

  return { montar, render };
})();
