/* ERP · ui-contas.js — lista de contas a pagar, aprovação, baixa,
   cancelamento e histórico de cada parcela. */
window.ERP = window.ERP || {};

ERP.contas = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let selecionadas = new Set();
  let abaContas = 'apagar';   // 'apagar' | 'pagas'

  const rotOrigem = { manual: 'Manual', produtividade: 'Produtividade', nota_fiscal: 'NF de compra', recorrente: 'Recorrente' };
  /* Guia com várias naturezas de origem (contas_rateio): texto com a
     composição, pra lista, detalhe e exportações não mostrarem só a
     natureza principal. */
  function naturezasTexto(p) {
    if (!p.contas_rateio || p.contas_rateio.length < 2) return null;
    return p.contas_rateio.map(function (x) {
      return x.conta + ' ' + ((D.conta(x.conta) || {}).nome || '') + ' ' + U.brl(x.valor);
    }).join(' + ');
  }
  const rotStatus = { aberto: 'Em aberto', parcial: 'Parcial',
                      aguardando: 'Aguardando aprovação do pagamento',
                      autorizado: 'Aprovado — vai na remessa',
                      enviado: 'No banco', pago: 'Pago', cancelado: 'Cancelado',
                      previsto: 'Previsto', substituido: 'Substituído pelo título' };
  const rotAprov = { pendente: 'Aguardando', aprovado: 'Aprovado', reprovado: 'Reprovado' };
  /* Mostrado dentro da linha, sem rolar a tela pro lado: a versão
     completa continua no title do badge "travado". */
  const impedimentoCurto = msg => ({
    'credor sem forma de pagamento no cadastro': 'completar cadastro',
    'credor não cadastrado': 'completar cadastro',
    'cadastro sem chave PIX': 'completar cadastro',
    'cadastro sem CPF/CNPJ': 'completar cadastro'
  })[msg] || msg;

  /* Saldo em conta — vem do último extrato conciliado, conferido
     contra o que a movimentação daquele extrato deveria dar. Usado
     aqui e na tela de aprovação de pagamentos: é lá que a diretora
     mais precisa saber quanto tem em caixa antes de autorizar. */
  function atualizarMetricaSaldo() {
    if (!U.el('m-saldo')) return;
    const saldos = S.saldosAtuais();
    const box = U.el('m-saldo-box');
    if (!saldos.length) { if (box) box.style.display = 'none'; return; }
    if (box) box.style.display = '';
    const s = saldos[0];
    if (s.status === 'bloqueado') {
      U.el('m-saldo').textContent = 'bloqueado';
      U.el('m-saldo').style.color = 'var(--red)';
      U.el('m-saldo-pe').innerHTML = '<span class="erro">diferença de ' + U.brl(Math.abs(s.divergencia)) +
        ' entre o arquivo e o conciliado</span>';
    } else {
      U.el('m-saldo').textContent = U.brl(s.valor);
      U.el('m-saldo').style.color = '';
      U.el('m-saldo-pe').innerHTML = (s.data ? 'em ' + U.fData(s.data) : '') +
        (s.status === 'alerta' ? ' · <span class="erro">divergência de ' + U.brl(Math.abs(s.divergencia)) + '</span>' : '');
    }
  }

  /* Mesma informação, em HTML pronto pra embutir numa tela que monta
     string em vez de ter elementos fixos (a de aprovação de pagamento). */
  function saldoBancarioResumoHTML() {
    const saldos = S.saldosAtuais();
    if (!saldos.length) return '';
    return '<div class="pr-confere" style="margin-bottom:10px">' +
      saldos.map(function (s) {
        if (s.status === 'bloqueado') {
          return '<span>' + U.esc(s.nome) + ' <b class="erro">saldo bloqueado — diferença de ' +
            U.brl(Math.abs(s.divergencia)) + ' entre o arquivo e o conciliado; confira antes de aprovar</b></span>';
        }
        return '<span>' + U.esc(s.nome) + ' <b>' + U.brl(s.valor) + '</b>' +
          (s.data ? ' <span class="sub">em ' + U.fData(s.data) + '</span>' : '') +
          (s.status === 'alerta'
            ? ' <span class="sub erro">divergência de ' + U.brl(Math.abs(s.divergencia)) + ' com o conciliado</span>'
            : '') + '</span>';
      }).join('') + '</div>';
  }
  const rotTipo = { nf: 'NF', fatura: 'Fatura', boleto: 'Boleto', recibo: 'Recibo',
                    guia: 'Guia', medicao: 'Medição', adiantamento: 'Adiant.' };

  // só o número referencial na coluna Título; o resto vive na dica e no "Ver"
  function refCurta(doc) {
    doc = String(doc || '—');
    return doc.length > 12 ? doc.slice(0, 12) + '…' : doc;
  }

  const CAMPOS_FILTRO = ['flt-comp', 'flt-centro', 'flt-conta', 'flt-status', 'flt-anexo', 'flt-credor', 'flt-origem', 'flt-por',
    'flt-de', 'flt-ate', 'flt-baixa-de', 'flt-baixa-ate', 'flt-busca'];

  /* "Selecionar todos" marca tudo o que dá para marcar e ignora o resto —
     nunca fica desabilitado por causa de uma linha travada. */
  function podeSelecionar(p) {
    /* Previsão de folha não é linha do banco: não existe id para
       pagar, aprovar ou editar. Fora da seleção antes de qualquer
       outra regra. */
    if (p.previsao) return false;
    // título previsto é lembrete de caixa, não obrigação: não se paga
    if (p.status === 'previsto' || p.status === 'substituido') return false;
    /* Cadastro incompleto não impede mais selecionar nem aprovar: a
       trava é na remessa. Antes, o título ficava fora do fluxo inteiro
       por falta de um dado que só o banco exige — e o código de barras
       do boleto, digitado cedo, vencia antes da aprovação sair. */
    return S.pode('pagar') && p.status !== 'cancelado' && p.status !== 'pago' &&
      !S.emCursoDe(p.id).length && S.saldoDe(p) > 0;
  }

  /* Filtro enxuto por padrão: data resolve a maioria das buscas. O
     resto abre no botão, e fica aberto se já houver algo preenchido. */
  function ligarPesquisaAvancada() {
    const btn = U.el('flt-avancada');
    if (!btn) return;
    const caixa = U.el('flt-mais');
    const usado = ['flt-credor', 'flt-busca', 'flt-comp', 'flt-centro', 'flt-conta', 'flt-anexo', 'flt-origem', 'flt-por']
      .some(function (id) { return U.val(id); });
    if (usado) { caixa.style.display = ''; btn.setAttribute('aria-expanded', 'true'); }
    btn.addEventListener('click', function () {
      const aberto = caixa.style.display !== 'none';
      caixa.style.display = aberto ? 'none' : '';
      btn.setAttribute('aria-expanded', String(!aberto));
      btn.textContent = aberto ? 'Pesquisa avançada' : 'Esconder filtros';
    });
  }

  function montar() {
    ligarPesquisaAvancada();
    opcoesOrigem();
    if (U.el('flt-avancada')) U.el('flt-avancada').addEventListener('click', opcoesOrigem);
    U.el('flt-centro').innerHTML = '<option value="">Todos os centros</option>' +
      D.centros.map(c => '<option value="' + c.id + '">' + U.esc(c.codigo + ' · ' + c.nome) + (c.ativo ? '' : ' (encerrado)') + '</option>').join('');
    U.el('flt-conta').innerHTML = '<option value="">Todas as contas</option>' +
      D.plano.filter(p => p.nivel === 1 && p.tipo !== 'receita').map(g =>
        '<option value="' + g.cod + '">' + U.esc(g.cod + ' · ' + g.nome) + '</option>' +
        D.plano.filter(s => s.pai === g.cod).map(s =>
          '<option value="' + s.cod + '">&nbsp;&nbsp;&nbsp;' + U.esc(s.cod + ' ' + s.nome) + '</option>').join('')
      ).join('');

    /* Busca com respiro. Sem isto, cada tecla refazia filtro, soma e
       tabela inteira — "MedTech" travava a tela por três quartos de
       segundo. Os outros filtros são select e botão, e respondem na
       hora. */
    let debounce = null;
    CAMPOS_FILTRO.forEach(function (id) {
      const e = U.el(id);
      const ehTexto = e.tagName === 'INPUT' && e.type !== 'date';
      e.addEventListener('input', function () {
        selecionadas.clear();
        mostrando = PAGINA;
        if (!ehTexto) return render();
        clearTimeout(debounce);
        debounce = setTimeout(render, 160);
      });
    });
    U.el('flt-limpar').addEventListener('click', limpar);
    U.el('lote-aprovar').addEventListener('click', aprovarLote);
    U.el('lote-pagar').addEventListener('click', abrirLotePagar);
    U.el('lote-baixa-manual').addEventListener('click', function () {
      const ids = Array.from(selecionadas).filter(function (id) { const p = S.parcela(id); return p && baixavelManual(p); });
      if (ids.length) abrirBaixaManual(ids);
    });
    U.el('lote-vencidas').addEventListener('click', selecionarVencidas);
    U.el('lote-limpar').addEventListener('click', () => { selecionadas.clear(); render(); });
    U.el('btn-exportar-contas').addEventListener('click', exportar);
    const bImp = U.el('btn-importar-contas');
    if (bImp) {
      bImp.style.display = S.pode('lancar') ? '' : 'none';
      bImp.addEventListener('click', importarPlanilha);
    }
    U.el('btn-imprimir-contas').addEventListener('click', function () { window.print(); });
    document.querySelectorAll('#ct-aba-nav button').forEach(function (b) {
      b.addEventListener('click', function () { aplicarAba(this.dataset.ctaba); });
    });
    U.setVal('flt-status', 'apagar');
    aplicarPadraoDeVencimento();
    U.el('chk-todas').addEventListener('change', function () {
      selecionadas.clear();
      if (this.checked) {
        const lista = listarFiltrado();
        const podem = lista.filter(podeSelecionar);
        podem.forEach(function (p) { selecionadas.add(p.id); });
        const fora = lista.length - podem.length;
        ERP.app.aviso(podem.length + ' marcada(s)' +
          (fora ? ', ' + fora + ' fora da seleção (travada, já em pagamento, paga ou cancelada)' : '') + '.', 'ok');
      }
      render();
    });
  }

  /* Duas abas na mesma tela em vez de mais um valor no filtro de
     situação: "a pagar" filtra por vencimento, "pagas" filtra por data
     da baixa — são perguntas diferentes ("o que vence quando" vs "o
     que já saiu quando"), e misturar os dois filtros no mesmo par de
     campos confundia qual data cada um estava usando. */
  function estadoDaAba(aba) {
    abaContas = aba;
    document.querySelectorAll('#ct-aba-nav button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.ctaba === aba);
    });
    const pagas = aba === 'pagas';
    U.el('f-venc-de').style.display = pagas ? 'none' : '';
    U.el('f-venc-ate').style.display = pagas ? 'none' : '';
    U.el('f-baixa-de').style.display = pagas ? '' : 'none';
    U.el('f-baixa-ate').style.display = pagas ? '' : 'none';
    U.el('f-status').style.display = pagas ? 'none' : '';
    const thB = U.el('th-banco');
    if (thB) thB.style.display = pagas ? '' : 'none';
    if (U.el('th-baixa')) U.el('th-baixa').style.display = pagas ? '' : 'none';
    U.setVal('flt-de', ''); U.setVal('flt-ate', '');
    U.setVal('flt-baixa-de', ''); U.setVal('flt-baixa-ate', '');
    U.setVal('flt-status', pagas ? 'pago' : 'apagar');
    /* E O TETO DE 30 DIAS VOLTA AQUI.
       Esta funcao roda toda vez que se entra no Financeiro (o
       `abrirModulo` chama `abrirAba('contas')`), e as duas linhas
       acima limpam as datas. Poe-lo so no `montar()` nao bastava:
       o `montar()` roda uma vez, na abertura do sistema, e a
       primeira visita ao Financeiro ja apagava o que ele tinha
       posto. Este e o caminho de verdade. */
    aplicarPadraoDeVencimento();
    /* O filtro de NF não é dono de nenhuma aba — sem resetar aqui, o
       atalho do painel ("Sem NF") ficava ligado pra sempre depois de
       usado uma vez, e continuava filtrando silenciosamente mesmo
       depois de trocar de aba sem ninguém perceber por quê. */
    U.setVal('flt-anexo', '');
    U.setVal('flt-credor', '');
    selecionadas.clear();
    mostrando = PAGINA;
  }
  function aplicarAba(aba) { estadoDaAba(aba); render(); }

  /* ── COMO A TELA ABRE ────────────────────────────────
     Esta e a tela mais usada no dia a dia, e a pergunta de todo dia
     e "o que vence daqui a pouco". Sem limite de data ela abria com
     doze meses de previsao de folha e de vale pela frente — a conta
     do mes que importa ficava enterrada.

     Entao o vencimento ja vem preenchido: DE vazio (vencido tambem
     tem de aparecer, e vencido e o que mais importa) e ATE em hoje
     + 30 dias. Para ver mais longe, basta apagar ou esticar a data.

     Nao vale para a aba de PAGAS: ali se olha para tras, e um teto
     no futuro esconderia tudo. */
  const DIAS_A_FRENTE = 30;
  function limiteDeVencimento() { return U.addDias(U.hoje(), DIAS_A_FRENTE); }
  function aplicarPadraoDeVencimento() {
    if (abaContas === 'pagas') return;
    U.setVal('flt-de', '');
    U.setVal('flt-ate', limiteDeVencimento());
  }

  function limpar() {
    CAMPOS_FILTRO.forEach(id => U.setVal(id, ''));
    U.setVal('flt-status', abaContas === 'pagas' ? 'pago' : 'apagar');   // a tela abre pelo que falta pagar
    /* "Limpar" devolve a tela ao estado em que ela abre, e o teto de
       30 dias faz parte desse estado. Quem quer ver o ano inteiro
       apaga a data — e ai ela fica apagada, porque limpar de novo so
       repoe o padrao, nao atrapalha quem ja escolheu outra coisa. */
    aplicarPadraoDeVencimento();
    selecionadas.clear();
    render();
  }

  /* v306: origem do título (contrato, produtividade, folha…) e quem
     lançou — filtrados aqui, por cima da lista do store. Na origem
     "Contrato" dá para escolher o contrato. */
  function listarFiltrado() {
    const o = U.el('flt-origem') ? U.val('flt-origem') : '';
    const por = U.el('flt-por') ? U.val('flt-por') : '';
    const lista = S.listar(filtros());
    if (!o && !por) return lista;
    return lista.filter(function (p) {
      const x = S.origemDoTitulo(p);
      if (o) {
        if (o.indexOf('contrato:') === 0) { if (x.contrato_id !== o.slice(9)) return false; }
        else if (x.grupo !== o) return false;
      }
      return !por || x.por === por;
    });
  }
  function opcoesOrigem() {
    const sel = U.el('flt-origem'), selPor = U.el('flt-por');
    if (!sel) return;
    const vO = sel.value, vP = selPor ? selPor.value : '';
    const grupos = {}, pessoas = {}, contratos = {};
    S.todasParcelas().forEach(function (p) {
      const x = S.origemDoTitulo(p);
      grupos[x.grupo] = true;
      if (x.por) pessoas[x.por] = true;
      if (x.contrato_id) contratos[x.contrato_id] = x.detalhe || x.contrato_id;
    });
    sel.innerHTML = '<option value="">Todas</option>' +
      Object.keys(grupos).sort(function (a, b) { return (S.NOME_GRUPO_ORIGEM[a] || a).localeCompare(S.NOME_GRUPO_ORIGEM[b] || b, 'pt-BR'); })
        .map(function (g) { return '<option value="' + g + '">' + U.esc(S.NOME_GRUPO_ORIGEM[g] || g) + '</option>'; }).join('') +
      (Object.keys(contratos).length ? '<optgroup label="Contrato específico">' + Object.keys(contratos)
        .sort(function (a, b) { return String(contratos[a]).localeCompare(String(contratos[b]), 'pt-BR', { numeric: true }); })
        .map(function (id) { return '<option value="contrato:' + U.esc(id) + '">Contrato ' + U.esc(contratos[id]) + '</option>'; }).join('') +
        '</optgroup>' : '');
    sel.value = vO;
    if (selPor) {
      selPor.innerHTML = '<option value="">Todos</option>' + Object.keys(pessoas).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); })
        .map(function (n) { return '<option value="' + U.esc(n) + '">' + U.esc(n) + '</option>'; }).join('');
      selPor.value = vP;
    }
  }

  const filtros = () => ({
    empresa: U.val('flt-empresa'),
    banco: U.val('flt-banco'),
    comp: U.val('flt-comp'), centro: U.val('flt-centro'), conta: U.val('flt-conta'),
    status: abaContas === 'pagas' ? 'pago' : U.val('flt-status'), anexo: U.val('flt-anexo'),
    de: U.val('flt-de'), ate: U.val('flt-ate'),
    baixaDe: U.val('flt-baixa-de'), baixaAte: U.val('flt-baixa-ate'), busca: U.val('flt-busca'),
    /* O campo agora é texto: converte o nome digitado no id do
       fornecedor. Pedaço do nome também serve, desde que só um bata. */
    credor: credorDigitado()
  });

  /* Lista de fornecedores do filtro: só quem tem título, com a
     quantidade ao lado — a lista inteira de credores seria grande
     demais pra achar alguém. */
  /* Empresas do grupo no filtro — montado uma vez, na abertura. */
  /* Conta bancária no filtro — só faz sentido na aba de pagas, que é
     onde existe pagamento com banco. */
  function preencherFiltroBanco() {
    const sel = U.el('flt-banco');
    if (!sel) return;
    const caixa = U.el('f-flt-banco');
    if (caixa) caixa.style.display = abaContas === 'pagas' ? '' : 'none';
    if (abaContas !== 'pagas' && sel.value) { sel.value = ''; }
    /* refeito quando o número de contas muda (conta nova cadastrada) */
    if (sel.dataset.pronto === String(D.bancos.length)) return;
    const jaLigado = !!sel.dataset.pronto, atualB = sel.value;
    sel.innerHTML = '<option value="">todos os bancos</option>' +
      D.bancos.filter(function (b) { return b.ativo; }).map(function (b) {
        const e = D.empresaPor(b.empresa);
        return '<option value="' + b.id + '">' + U.esc(b.apelido) +
          (e ? ' · ' + U.esc(e.apelido) : '') + '</option>';
      }).join('');
    sel.value = atualB;
    sel.dataset.pronto = String(D.bancos.length);
    if (!jaLigado) sel.addEventListener('change', render);
  }

  function preencherFiltroEmpresa() {
    preencherFiltroBanco();
    const sel = U.el('flt-empresa');
    if (!sel || sel.dataset.pronto) return;
    sel.innerHTML = '<option value="">todas as empresas</option>' +
      D.empresas.filter(function (e) { return e.ativo; }).map(function (e) {
        return '<option value="' + e.id + '">' + U.esc(e.apelido) + '</option>';
      }).join('');
    sel.dataset.pronto = '1';
    sel.addEventListener('change', render);
  }

  function preencherFiltroCredor() {
    preencherFiltroEmpresa();
    const sel = U.el('flt-credor');
    if (!sel) return;
    const atual = sel.value;
    /* O contador mostra quantos títulos daquele fornecedor existem NA
       ABA aberta (a pagar ou pagas) — antes somava tudo e o número não
       batia com a lista. */
    const conta = {};
    S.todasParcelas().forEach(function (p) {
      if (p.status === 'cancelado' || !p.credor) return;
      const pago = p.status === 'pago';
      if (abaContas === 'pagas' ? !pago : pago) return;
      conta[p.credor] = (conta[p.credor] || 0) + 1;
    });
    const itens = Object.keys(conta).map(function (id) {
      return { id: id, nome: (D.credor(id) || {}).nome || id, n: conta[id] };
    }).sort(function (a, b) { return a.nome.localeCompare(b.nome); });
    if (atual && !itens.some(function (x) { return x.id === atual; })) {
      // fornecedor sem título nesta aba: mantém na lista pra não zerar a escolha
      const cr = D.credor(atual);
      if (cr) itens.unshift({ id: atual, cred: cr, nome: cr.nome, n: 0 });
    }
    /* Virou campo de digitar com sugestão: com centenas de fornecedores
       cadastrados, rolar uma lista inteira é inviável. O valor digitado
       casa por nome, e o filtro aceita pedaço do nome. */
    const dl = U.el('lista-credores');
    if (dl) {
      dl.innerHTML = itens.map(function (x) {
        return '<option value="' + U.esc(x.nome) + '">' + x.n + ' título(s)</option>';
      }).join('');
    }
  }

  /* Nome digitado → id do fornecedor. Casa exato primeiro; na falta,
     aceita um único fornecedor que contenha o texto. */
  function credorDigitado() {
    const txt = (U.val('flt-credor') || '').trim().toLowerCase();
    if (!txt) return '';
    const exato = D.credores.find(function (c) { return String(c.nome).toLowerCase() === txt; });
    if (exato) return exato.id;
    const parciais = D.credores.filter(function (c) {
      return String(c.nome).toLowerCase().indexOf(txt) > -1; });
    return parciais.length === 1 ? parciais[0].id : '__texto__' + txt;
  }

  const PAGINA = 300;
  let mostrando = PAGINA;
  /* Quais fechamentos estão abertos na tela (some ao trocar de filtro,
     de propósito: o padrão é a lista compacta). */
  const gruposAbertos = new Set();

  function render() {
    preencherFiltroCredor();
    const lista = listarFiltrado();
    /* Não volta para a 1ª página quando o "Mostrar mais" passa do total
       (ex.: 1.112 lançamentos → o último clique pede 1.200). Trocar de
       filtro ou de aba já zera a paginação. */
    U.el('chk-todas').disabled = false;   // nunca desabilita: marca o que dá
    if (!selecionadas.size) U.el('chk-todas').checked = false;
    const hoje = U.hoje();

    /* ── CONFIRMADO E PREVISTO NUNCA SOMAM JUNTOS ───────
       A tela mistura, na mesma lista, obrigação assumida e
       estimativa. É assim que ela serve para planejar — mas um
       total único somando as duas seria um número em que não se
       pode confiar nem para pagar nem para prever. Então são
       caixas separadas, e a palavra "previsto" aparece na caixa,
       não só na linha. */
    const confirmadas = lista.filter(p => !p.previsao && p.status !== 'previsto' &&
      p.status !== 'cancelado' && p.status !== 'substituido' && p.status !== 'pago');
    const previstas = lista.filter(p => p.previsao || p.status === 'previsto');
    const soma = l => l.reduce((t, p) => t + S.saldoDe(p), 0);
    const vencido = soma(confirmadas.filter(p => p.venc < hoje));
    const aVencer = soma(confirmadas.filter(p => p.venc >= hoje));
    const previsto = soma(previstas);
    const daFolha = previstas.filter(p => p.previsao).length;
    const pend = lista.filter(p => p.aprovacao === 'pendente' && p.status !== 'cancelado');

    /* Uma caixa, um número. O texto comprido com a conta do dia saiu:
       quem quer a projeção tem o fluxo de caixa diário nos relatórios. */
    const banco = S.saldoBancarioAtual ? S.saldoBancarioAtual() : null;
    const caixa = function (rot, valor, det, classe) {
      return '<div class="saldo-dia' + (classe ? ' ' + classe : '') + '">' +
        '<div class="rot">' + rot + '</div>' +
        '<div class="valor">' + U.brl(valor) + '</div>' +
        '<div class="det">' + det + '</div></div>';
    };
    const extra = U.el('cp-totais');
    if (extra) {
      extra.innerHTML = abaContas === 'pagas' ? '' :
        caixa('Vencido', vencido,
          vencido > 0 ? 'confirmado e já no prazo' : 'nada vencido', 'cx-vencido') +
        caixa('A vencer', aVencer, 'confirmado, ainda no prazo') +
        caixa('Previsto', previsto,
          daFolha ? daFolha + ' linha(s) de folha · sai no fechamento'
                  : 'estimativa, não é obrigação', 'cx-previsto');
    }
    U.el('cp-resumo').innerHTML =
      '<div class="rot">Saldo bancário do grupo</div>' +
      '<div class="valor">' + (banco && banco.valor !== null ? U.brl(banco.valor) : '—') + '</div>' +
      /* O total é a soma das contas ativas; a data é a da conta mais
         atrasada, porque um total só vale até onde a última conferência
         alcançou. A composição fica no title. */
      '<div class="det" title="' + (banco && banco.contas
        ? U.esc(banco.contas.map(function (c) { return c.nome + ': ' + U.brl(c.valor); }).join(' · '))
        : '') + '">' + (banco && banco.contas
        ? banco.contas.length + (banco.contas.length === 1 ? ' conta' : ' contas somadas') +
          (banco.data ? ' · a mais atrasada em ' + U.fData(banco.data) : '')
        : (banco && banco.data ? 'em ' + U.fData(banco.data) : 'sem saldo informado')) + '</div>';

    const btnAprov = U.el('lote-aprovar');
    if (btnAprov) btnAprov.style.display = (pend.length && S.pode('aprovar')) ? '' : 'none';

    // barra de ação em lote: aprovar lançamentos e/ou solicitar pagamento
    const barra = U.el('barra-lote');
    const escolhidas = Array.from(selecionadas).map(function (id) { return S.parcela(id); }).filter(Boolean);
    const paraPagar = escolhidas.filter(function (p) {
      return p.status !== 'pago' && !S.emCursoDe(p.id).length;
    });
    const podeVencidas = S.pode('pagar') && S.aptasParaSolicitar().some(function (p) { return p.venc <= hoje; });

    if (selecionadas.size || podeVencidas) {
      barra.style.display = 'flex';
      const soma = escolhidas.reduce(function (s, p) { return s + S.saldoDe(p); }, 0);
      U.el('lote-conta').textContent = selecionadas.size
        ? selecionadas.size + ' selecionada(s) · ' + U.brl(soma)
        : 'Nada selecionado';
      U.el('lote-vencidas').style.display = podeVencidas ? '' : 'none';
      U.el('lote-pagar').style.display = (paraPagar.length && S.pode('pagar')) ? '' : 'none';
      U.el('lote-pagar').textContent = 'Solicitar pagamento de ' + paraPagar.length;
      const paraBaixa = escolhidas.filter(baixavelManual);
      U.el('lote-baixa-manual').style.display = paraBaixa.length && S.podeBaixaManual() ? '' : 'none';
      U.el('lote-baixa-manual').textContent = 'Baixa manual de ' + paraBaixa.length;
      U.el('lote-limpar').style.display = selecionadas.size ? '' : 'none';
    } else {
      barra.style.display = 'none';
    }

    renderValesBaixados();
    const tb = U.el('tbody-contas');
    if (!lista.length) {
      tb.innerHTML = '<tr><td colspan="11" class="vazio"><strong>Nada com esses filtros.</strong>' +
        'Ajuste o período ou limpe os filtros para ver todos os lançamentos.</td></tr>';
      return;
    }

    /* A tabela mostra uma página por vez. Desenhar 6.240 linhas de uma
       vez custava ~900 ms e ninguém rola seis mil linhas: os totais
       acima continuam somando TUDO que o filtro pegou, que é o número
       que importa. */
    const visiveis = lista.slice(0, mostrando);
    /* Fechamento de produtividade vira UMA linha que abre. Um
       fechamento de anestesia tem dezenas de médicos, e a lista virava
       uma parede de linhas iguais; aqui o grupo mostra o total e o
       número de médicos, e quem quiser abre para escolher um, alguns
       ou todos. O pagamento continua individual por médico. */
    const agr = S.agruparRepasses(visiveis);
    const emGrupo = {};
    agr.grupos.forEach(function (g) { g.parcelas.forEach(function (p) { emGrupo[p.id] = g.chave; }); });
    const linhaGrupo = function (g) {
      const aberto = gruposAbertos.has(g.chave);
      const marcados = g.selecionaveis.filter(function (p) { return selecionadas.has(p.id); }).length;
      const todos = g.selecionaveis.length > 0 && marcados === g.selecionaveis.length;
      return '<tr class="linha-grupo' + (marcados ? ' sel' : '') + '">' +
        '<td>' + (g.selecionaveis.length
          ? '<input type="checkbox" style="width:auto" data-grupo-sel="' + g.chave + '"' +
            (todos ? ' checked' : '') + (marcados && !todos ? ' data-parcial="1"' : '') + '>'
          : '') + '</td>' +
        '<td class="desc" title="' + U.esc(S.nomeDoGrupo(g)) + '"><div class="corta corta-forn"><button class="btn-abrir" data-grupo="' + g.chave + '">' +
          (aberto ? '▾' : '▸') + '</button> <b>' + U.esc(S.nomeDoGrupo(g)) + '</b></div>' +
          '<div class="sub" style="white-space:normal;max-width:190px">' + g.medicos + (g.dp ? ' títulos' : ' médicos') +
            (marcados ? ' · ' + marcados + ' selecionado(s)' : '') +
            (g.em_curso ? ' · ' + g.em_curso + ' aguardando aprovação' : '') +
            (g.bloqueados ? ' · <span class="erro">' + g.bloqueados + ' bloqueado(s) pela produtividade</span>' : '') +
            (g.aguardando_confirmacao ? ' · <b>fechamento ainda não confirmado pela produtividade</b>' : '') +
            (g.sem_fechamento ? ' · <span class="erro">fechamento de produtividade não encontrado</span>' : '') +
            (g.pagas ? ' · ' + g.pagas + ' pago(s)' : '') + '</div></td>' +
        '<td class="sub" title="' + U.esc((g.projeto || {}).curto || '') + '"><div class="corta" style="max-width:104px">' + U.esc(g.projeto ? (g.projeto.curto || '') : (g.varios_centros ? 'vários centros' : '')) + '</div></td>' +
        '<td class="num">' + U.brl(g.valor) + '</td>' +
        '<td class="num">' + U.brl(g.saldo) + '</td>' +
        '<td class="mono">' + U.fData(g.venc) + '</td>' +
        /* v320: as duas colunas que só aparecem em "pagas" (data da
           baixa e banco) faltavam aqui — a linha do grupo ficava com
           as células deslocadas uma casa para a esquerda. */
        '<td class="col-baixa"' + (abaContas === 'pagas' ? '' : ' style="display:none"') + '></td>' +
        '<td class="col-banco"' + (abaContas === 'pagas' ? '' : ' style="display:none"') + '></td>' +
        '<td class="mono sub" title="' + U.esc(g.doc) + '">' + U.esc(refCurta(g.doc)) + '</td>' +
        '<td class="desc sub" style="white-space:normal;max-width:200px">' + (g.dp ? 'Departamento pessoal — um título por funcionário, mais as guias' : 'Fechamento de produtividade — pagamento individual por médico') + '</td>' +
        '<td class="col-situacao"><span class="badge b-aberto">' + g.medicos + ' títulos</span></td>' +
        '<td class="col-acoes"><div class="acoes">' +
          '<button class="btn-sm" data-grupo="' + g.chave + '">' + (aberto ? 'Fechar' : (g.dp ? 'Ver títulos' : 'Ver médicos')) + '</button>' +
        '</div></td></tr>';
    };

    const html = [];
    /* Os grupos aparecem no lugar da primeira parcela deles, para a
       ordem da lista (vencimento, valor) continuar valendo. */
    const jaDesenhado = {};
    visiveis.forEach(function (p) {
      const k = emGrupo[p.id];
      if (!k) { html.push(linhaParcela(p)); return; }
      const g = agr.grupos.find(function (x) { return x.chave === k; });
      if (!jaDesenhado[k]) {
        jaDesenhado[k] = true;
        html.push(linhaGrupo(g));
      }
      if (gruposAbertos.has(k)) html.push(linhaParcela(p, true));
    });
    tb.innerHTML = html.join('') +
      (lista.length > visiveis.length
        ? '<tr><td colspan="11" style="text-align:center;padding:10px">' +
          '<button class="btn-sm" id="ct-mais">Mostrar mais ' +
          Math.min(PAGINA, lista.length - visiveis.length) + ' de ' +
          (lista.length - visiveis.length) + ' restantes</button></td></tr>'
        : '');

    function linhaParcela(p, dentroDeGrupo) {
      const saldo = S.saldoDe(p);
      const atraso = (p.status === 'aberto' || p.status === 'parcial') && p.venc < hoje ? U.diasEntre(p.venc, hoje) : 0;
      const centro = D.centro(p.centro) || {};
      const conta = D.conta(p.conta) || {};
      const podeAprovarLanc = p.aprovacao === 'pendente' && p.status !== 'cancelado' && S.pode('aprovar');
      const trava = p.previsao
        ? ['previsão calculada da folha — vira título quando a folha de ' +
           U.fComp(p.comp) + ' for fechada']
        : p.status === 'previsto'
        ? ['previsão de despesa — lance o título quando a conta chegar']
        : p.status === 'substituido' ? [] : S.impedimentos(p);
      /* A caixa de seleção segue a mesma regra do botão Pagar: falta de
         dado bancário não tira o título da seleção em lote (era por
         isso que "marcar vencidas e de hoje" pulava justamente os que
         precisavam de atenção). A trava vive na remessa. */
      /* A trava da produtividade (fechamento por confirmar, médico
         bloqueado) tira a parcela da seleção — a mesma regra que o
         envio aplica. Antes a lista deixava marcar e o erro só vinha
         no envio; e quando o fechamento não era visível, nem vinha. */
      const travaProd = p.status === 'pago' || p.status === 'cancelado' ? null : S.travaDaProdutividade(p);
      const podeSolicitar = S.pode('pagar') && p.aprovacao === 'aprovado' &&
        p.status !== 'cancelado' && p.status !== 'pago' && !S.emCursoDe(p.id).length &&
        saldo > 0 && !travaProd;
      const podeSel = podeAprovarLanc || podeSolicitar;
      const centros = (p.rateio || []).map(function (r) {
        return ((D.centro(r.centro) || {}).curto || '?') + ((p.rateio || []).length > 1 ? ' ' + U.num(r.pct) + '%' : '');
      }).join(' · ');
      const titulo = S.descricaoVisivel(p) +
        (p.doc ? ' · título ' + p.doc : '') +
        (naturezasTexto(p) ? ' · naturezas: ' + naturezasTexto(p) : (conta.cod ? ' · ' + conta.cod + ' ' + conta.nome : '')) +
        (centros ? ' · ' + centros : '') +
        ' · comp. ' + U.fComp(p.comp) + ' · emissão ' + U.fData(p.emissao) +
        (S.obsVisivel(p) ? ' · ' + S.obsVisivel(p) : '');

      return '<tr class="' + (selecionadas.has(p.id) ? 'sel ' : '') +
        (dentroDeGrupo ? 'linha-filha ' : '') + (p.previsao ? 'linha-previsao ' : '') +
        (p.status === 'cancelado' ? 'cancelada' : '') + '">' +
        '<td>' + (podeSel
          ? '<input type="checkbox" style="width:auto" data-sel="' + p.id + '"' + (selecionadas.has(p.id) ? ' checked' : '') + '>'
          : '') + '</td>' +
        (function () {
          const nome = S.nomeCredorVisivel(p, ERP.lancamento.nomeCredor(p.credor) || '—');
          return '<td class="desc" title="' + U.esc(nome) + '"><div class="corta corta-forn">' + U.esc(nome) + '</div></td>';
        })() +
        '<td class="sub" title="' + U.esc(centros || '') + '"><div class="corta" style="max-width:104px">' + U.esc(centros || '—') + '</div></td>' +
        '<td class="num">' + U.brl(p.valor) + '</td>' +
        '<td class="num">' + (p.status === 'cancelado' ? '—' : U.brl(saldo)) + '</td>' +
        '<td class="mono">' + U.fData(p.venc) + (atraso ? ' <span class="atraso">' + atraso + 'd</span>' : '') +
          /* v266: a competência do título embaixo do vencimento — título
             igual em meses diferentes só se distingue por ela. */
          (p.comp ? '<div class="sub" title="competência">comp. ' + U.fComp(p.comp) + '</div>' : '') + '</td>' +
        '<td class="mono col-baixa"' + (abaContas === 'pagas' ? '' : ' style="display:none"') + '>' +
          (p.pago_em ? U.fData(p.pago_em) : '—') + '</td>' +
        /* Por qual conta saiu o dinheiro: a contabilidade pede o
           movimento separado por banco, e a busca do dia a dia é achar
           o pagamento de uma conta específica. */
        '<td class="sub col-banco"' + (abaContas === 'pagas' ? '' : ' style="display:none"') + '>' +
          (function () {
            const b = S.bancoDaParcela(p);
            const c = b ? (D.banco(b) || {}) : null;
            if (!c) return '—';
            const e = D.empresaPor(c.empresa);
            return '<div class="corta" style="max-width:76px" title="' + U.esc(c.apelido + (e ? ' · ' + e.apelido : '')) + '">' +
              U.esc(c.apelido) + '</div>';
          })() + '</td>' +
        '<td class="mono" title="' + U.esc(p.doc || '') + '"><div class="corta" style="max-width:72px">' + U.esc(refCurta(p.doc)) +
          (p.total > 1 ? ' <span class="sub">' + p.num + '/' + p.total + '</span>' : '') + '</div></td>' +
        '<td class="desc" title="' + U.esc(titulo) + '"><div class="corta corta-desc">' + U.esc(S.descricaoVisivel(p)) + '</div>' +
          (function () {
            /* v306: de onde veio e quem lançou */
            const x = S.origemDoTitulo(p);
            if (x.grupo === 'previsao') return '';
            return '<div class="sub corta corta-desc" data-origem="' + x.grupo + '">' + U.esc(x.rotulo + (x.detalhe ? ' ' + x.detalhe : '')) +
              (x.por ? ' · ' + U.esc(x.por) : '') + '</div>';
          })() + '</td>' +
        /* A coluna de situação era a mais larga da tabela e empurrava
           os botões para fora da tela. O detalhe do que falta foi para
           o title (aparece ao passar o mouse) e para a ficha do
           título; aqui fica só o selo. */
        '<td class="col-situacao"><span class="badge b-' + p.status + '"' +
          (p.previsao ? ' title="' + U.esc(trava.join(' · ')) + '"' : '') + '>' +
          rotStatus[p.status] + '</span>' +
          /* A tag da produtividade: "bloqueado" em vermelho (aparece mesmo
             com o fechamento confirmado) ou o fechamento por confirmar.
             O motivo inteiro fica ao passar o mouse. */
          (travaProd
            ? '<div><span class="badge ' + (travaProd.tipo === 'bloqueado' ? 'b-reprovado' : 'b-pendente') +
              '" data-trava-prod="' + travaProd.tipo + '" title="' + U.esc(travaProd.texto) + '">' +
              U.esc(travaProd.curto) + '</span></div>'
            : '') +
          /* "falta p/ remessa" é sobre título que VAI para o banco e
             está com cadastro incompleto. Previsão de folha não vai
             para remessa nenhuma: o selo acusaria uma pendência que
             não existe, e mandaria a pessoa procurar o que corrigir
             num cadastro que está certo. A explicação fica no selo
             "Previsto", ao passar o mouse. */
          (p.previsao || !trava.length || p.status === 'pago' || p.status === 'cancelado'
            ? ''
            : '<div><span class="badge b-aguardando" title="' + U.esc(trava.join(' · ')) +
              '">falta p/ remessa</span></div>') +
          /* O número da NF já aparece na coluna "Série / título": aqui
             repetir "NF 4471 (sem arquivo)" só alargava a coluna. Fica
             um selo curto, com o detalhe no title. */
          (S.pagoSemNota(p) ? '<div class="sub erro">pago sem NF</div>'
            : (p.sem_nf && p.status !== 'cancelado' ? '<div class="sub">sem NF</div>'
              : (p.doc && !p.arquivo && !p.chave && p.status !== 'cancelado'
                ? '<div class="sub" title="NF ' + U.esc(p.doc) + ' sem arquivo anexado">sem anexo</div>' : ''))) + '</td>' +
        '<td class="col-acoes"><div class="acoes">' + acoes(p, trava) + '</div></td>' +
      '</tr>';
    }

    if (U.el('ct-mais')) {
      U.el('ct-mais').addEventListener('click', function () { mostrando += PAGINA; render(); });
    }
    /* Abrir e fechar o grupo, e marcar o grupo inteiro de uma vez. */
    tb.querySelectorAll('[data-grupo]').forEach(function (b) {
      b.addEventListener('click', function () {
        const k = this.dataset.grupo;
        gruposAbertos.has(k) ? gruposAbertos.delete(k) : gruposAbertos.add(k);
        render();
      });
    });
    tb.querySelectorAll('[data-grupo-sel]').forEach(function (chk) {
      if (chk.dataset.parcial) chk.indeterminate = true;
      chk.addEventListener('change', function () {
        const g = agr.grupos.find(function (x) { return x.chave === this.dataset.grupoSel; }.bind(this));
        if (!g) return;
        g.selecionaveis.forEach(function (p) {
          this.checked ? selecionadas.add(p.id) : selecionadas.delete(p.id);
        }.bind(this));
        render();
      });
    });

    tb.querySelectorAll('[data-sel]').forEach(chk => {
      chk.addEventListener('change', function () {
        this.checked ? selecionadas.add(this.dataset.sel) : selecionadas.delete(this.dataset.sel);
        render();
      });
    });
    tb.querySelectorAll('[data-acao]').forEach(b => {
      b.addEventListener('click', function () {
        const { acao, id } = this.dataset;
        ({ aprovar: aprovarUma, reprovar: abrirReprovar,
           pagar: function (pid) {
             /* retido sem discriminar: discrimina primeiro, e a baixa abre em seguida */
             if (S.retencaoADiscriminar(S.parcela(pid)) > 0.004) return abrirDiscriminar(pid, function () { abrirBaixa(pid); });
             abrirBaixa(pid);
           },
           discriminar: function (pid) { abrirDiscriminar(pid); },
           'baixa-manual': function (pid) { abrirBaixaManual([pid]); },
           autorizar: autorizarUm, desfazer: desfazerSolicitacao,
           editar: abrirEditar, efetivar: abrirEfetivar, reclassificar: abrirReclassificar,
           cancelar: abrirCancelar, ver: abrirDetalhe, nf: abrirNF,
           'baixar-vale': abrirBaixarVale })[acao](id);
      });
    });
  }

  /* ── O QUE FOI BAIXADO, E COMO VOLTAR ────────────────
     O botão "Já lancei" tira a linha e ela não volta sozinha. Sem
     um lugar para ver o que foi baixado, um clique errado vira um
     buraco silencioso no fluxo que ninguém acha depois. */
  function renderValesBaixados() {
    const caixa = U.el('cp-vales-baixados');
    if (!caixa) return;
    const lista = (S.st.vales_baixados || []).slice()
      .sort(function (a, b) { return String(b.competencia).localeCompare(String(a.competencia)); });
    if (!lista.length || abaContas === 'pagas') { caixa.innerHTML = ''; return; }
    const podeMexer = S.pode('lancar');
    caixa.innerHTML =
      '<div class="card" style="margin-top:12px">' +
      '<h2 style="font-size:14px">Previsões de vale baixadas' +
        '<span class="sub">meses que você marcou como já lançados</span></h2>' +
      '<div class="ajuda">Estes meses não entram mais na previsão do contas a pagar. ' +
        'Desfazendo, a previsão volta na hora.</div>' +
      '<table class="parcelas"><thead><tr><th>Competência</th><th>Benefício</th>' +
        '<th>Observação</th><th>Quem baixou</th><th></th></tr></thead><tbody>' +
      lista.map(function (v) {
        return '<tr><td class="mono">' + U.fComp(v.competencia) + '</td>' +
          '<td>' + (v.beneficio === 'vt' ? 'Vale-transporte' : 'Vale-refeição') + '</td>' +
          '<td>' + U.esc(v.observacao || '—') + '</td>' +
          '<td class="sub">' + U.esc(v.baixado_por || '—') +
            (v.baixado_em ? ' · ' + U.fData(String(v.baixado_em).slice(0, 10)) : '') + '</td>' +
          '<td>' + (podeMexer
            ? '<button class="btn-sm" data-reativar="' + U.esc(v.beneficio + ':' + v.competencia) +
              '">Desfazer</button>'
            : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    caixa.querySelectorAll('[data-reativar]').forEach(function (b) {
      b.addEventListener('click', function () {
        const partes = this.dataset.reativar.split(':');
        const r = S.reativarVale(partes[0], partes[1]);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.aviso('Previsão de ' + (partes[0] === 'vt' ? 'vale-transporte' : 'vale-refeição') +
          ' de ' + U.fComp(partes[1]) + ' voltou para o contas a pagar.', 'ok');
        render();
      });
    });
  }

  /* ── "JÁ LANCEI": a baixa da previsão de vale ────────
     Confirma antes de agir, porque a linha some da tela e a
     pessoa precisa saber que dá para desfazer e onde. */
  function abrirBaixarVale(chave) {
    const partes = String(chave).split(':');
    const ben = partes[0], comp = partes[1];
    const nome = ben === 'vt' ? 'vale-transporte' : 'vale-refeição';
    ERP.app.modal({
      titulo: 'Baixar a previsão de ' + nome,
      corpo:
        '<div class="ajuda">A previsão de <b>' + U.esc(nome) + '</b> de <b>' +
          U.fComp(comp) + '</b> sai do contas a pagar e não volta — nem ' +
          'depois de recarregar. Use quando os boletos das operadoras já ' +
          'estiverem lançados, ou quando a despesa já tiver sido paga.</div>' +
        '<div class="ajuda">Os títulos que você lançar continuam onde estão: ' +
          'esta baixa só tira a <i>estimativa</i>, para o mês não contar duas ' +
          'vezes. Dá para desfazer na lista logo abaixo da tabela.</div>' +
        '<label>Observação <span class="sub">(opcional — ex.: "3 boletos Rio Card + 1 SP")</span></label>' +
        '<input id="bv-obs" placeholder="o que foi lançado no lugar">',
      acoes: [{ txt: 'Baixar a previsão', cls: 'btn-aprovar', fn: function () {
        const r = S.baixarVale(ben, comp, U.val('bv-obs'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Previsão de ' + nome + ' de ' + U.fComp(comp) +
          ' baixada. Para voltar atrás, use a lista abaixo da tabela.', 'ok');
        render();
      } }]
    });
  }

  // Na linha, só a ação principal + "Ver". Reprovar, cancelar e estornar
  // ficam dentro do detalhe, para a tabela não precisar de rolagem lateral.
  function acoes(p, trava) {
    const b = [];
    /* PREVISÃO DE FOLHA NÃO TEM BOTÃO, e é de propósito.
       "Efetivar" e "Editar" trabalham sobre um título do banco, e
       aqui não existe título: os dois dariam erro de parcela não
       encontrada. E não é o caminho mesmo — esta linha sai sozinha
       quando a folha do mês fecha, substituída pelos títulos de
       verdade. Quem quiser mudar o número muda o cadastro do
       funcionário, que é de onde ele vem. */
    /* PREVISAO DE FOLHA: um botao so, e so no vale.

       Salario, FGTS e guias saem sozinhos quando a folha fecha —
       nao ha o que clicar. O vale e outra histaria: ele nao nasce
       do fechamento, nasce de um boleto da operadora que chega
       depois, e que as vezes sao tres (o VT vem por regiao). Como
       o sistema nao tem como saber quais titulos avulsos sao o
       vale daquele mes, quem diz e quem lancou. */
    if (p.previsao) {
      const ben = /transporte/i.test(p.descricao) ? 'vt'
                : /refei/i.test(p.descricao) ? 'vr' : null;
      if (ben && S.pode('lancar')) {
        return btn('Já lancei', 'btn-aprovar', 'baixar-vale', ben + ':' + p.comp);
      }
      return '<span class="sub">sai no fechamento</span>';
    }
    trava = trava || S.impedimentos(p);
    if (p.status !== 'cancelado') {
      if (p.status === 'aguardando') {
        if (S.pode('aprovar')) b.push(btn('Aprovar pagto', 'btn-pagar', 'autorizar', p.id));
        if (S.pode('pagar')) b.push(btn('Desfazer', 'btn-cancelar', 'desfazer', p.id));
      } else if (p.status !== 'pago' && p.status !== 'autorizado' &&
                 p.status !== 'enviado' && p.status !== 'previsto' && S.pode('pagar') &&
                 /* A produtividade segura (fechamento por confirmar ou
                    médico bloqueado): sem botão — a tag na situação diz
                    por quê. Falta de dado bancário é outra coisa e não
                    esconde o botão; essa só barra na remessa. */
                 !S.travaDaProdutividade(p)) {
        /* Falta de dado bancário não esconde mais o botão: o título
           segue para aprovação e só é barrado na geração da remessa. */
        b.push(btn('Pagar', 'btn-pagar', 'pagar', p.id));
      }
      /* PREVISÃO NÃO SE PAGA — efetiva-se. A previsão de luz é de
         R$ 2.000 e a conta vem R$ 2.300; quem clicava em "Pagar"
         batia em "passa do saldo da parcela" e não tinha como
         corrigir, porque a tela da baixa não mexe no valor do
         título. "Efetivar" é a tela que pergunta o valor real da
         conta, e era ela que a pessoa precisava — mas "Pagar"
         aparecia ao lado e parecia o caminho. */
      if (p.status === 'previsto' && S.pode('lancar')) {
        b.push(btn('Efetivar', 'btn-aprovar', 'efetivar', p.id));
      }
      /* Editar vale também na previsão: corrigir o valor de uma
         previsão errada é diferente de efetivá-la, e antes não
         havia caminho nenhum — a previsão só podia virar título
         com o valor que alguém chutou meses atrás. */
      if (S.pode('lancar') && p.status !== 'pago' &&
          p.status !== 'substituido' && !S.emCursoDe(p.id).length) {
        b.push(btn('Editar', '', 'editar', p.id));
      }
      /* v328: pago se reclassifica (competência, natureza, centro). */
      if (S.pode('lancar') && p.status === 'pago' && !S.tituloSigiloso(p)) {
        b.push(btn('Reclassificar', '', 'reclassificar', p.id));
      }
    }
    /* NF fica disponível SEMPRE, inclusive em título já pago: a nota
       costuma chegar depois do pagamento, e antes não havia por onde
       informar sem reabrir o título. */
    /* O BOTÃO DA NOTA DIZ TRÊS COISAS PELA COR.

       Quem olha o contas a pagar precisa saber, sem abrir nada, de
       quem ainda falta nota. A informação existia (a dispensa está
       gravada no título), mas só aparecia depois de pago, no alerta
       de "pago sem NF" — tarde demais para cobrar o médico.

         vermelho — exige nota e não tem. É o PJ pendente.
         verde    — exige nota e já tem. Conferido, fecha o assunto.
         apagado  — não exige. SCP e tudo que, por natureza, não tem
                    nota: tarifa bancária, guia de imposto.

       O botão continua clicável nos três casos: o apagado existe
       porque alguém pode querer anexar um comprovante mesmo sem
       obrigação, e tirar o clique seria decidir por essa pessoa.
       E nenhum deles trava pagamento — a cor cobra, não impede. */
    if (p.status !== 'cancelado') {
      const temNf = S.temNota(p);
      const exigeNf = !S.dispensaNota(p);
      b.push(exigeNf
        ? (temNf
            ? btn('NF ok', 'btn-nf-ok', 'nf', p.id)
            : btn('Falta NF', 'btn-nf-falta', 'nf', p.id))
        : btn(temNf ? 'NF' : 'NF —', 'btn-nf-na', 'nf', p.id));
    }
    /* v315: pagamento feito fora do sistema — baixa direto. */
    if (baixavelManual(p) && S.podeBaixaManual()) b.push(btn('Baixa manual', '', 'baixa-manual', p.id));
    /* v314: retenção lançada só pelo total — quem paga discrimina. */
    if (p.status !== 'cancelado' && p.status !== 'pago' && S.retencaoADiscriminar(p) > 0.004 && (S.pode('pagar') || S.pode('lancar'))) {
      b.push(btn('Discriminar retenção', 'btn-nf-falta', 'discriminar', p.id));
    }
    b.push(btn('Ver', '', 'ver', p.id));
    return b.join('');
  }

  const btn = (txt, cls, acao, id) =>
    '<button class="btn-sm ' + cls + '" data-acao="' + acao + '" data-id="' + id + '">' + txt + '</button>';

  /* ── nota fiscal do título ──────────────────────────────
     Ver, anexar e informar o número a QUALQUER momento (inclusive
     depois de pago — a nota quase sempre chega depois do pagamento).
     A marcação "Sem NF" é o que alimenta o alerta da página inicial, e
     ela cai sozinha quando o número ou o arquivo é informado. */
  /* `aoSalvar` existe para a produtividade, que abre esta mesma
     janela e precisa redesenhar a SUA lista depois — a nota que
     entra muda a cor do botão e o lugar da linha lá. */
  function abrirNF(id, aoSalvar, opcoes) {
    const p = S.parcela(id);
    if (!p) return;
    /* v285: aberto para INCLUIR a nota (botão do lançamento da
       produtividade): o "Sem NF" do repasse PJ vem desmarcado. */
    const incluir = !!(opcoes && opcoes.incluir) && !S.temNota(p);
    let arquivoNovo;   // undefined = não mexeu
    /* Retenções lidas do XML anexado, quando ele traz. Ficam aqui
       enquanto a janela está aberta e só são gravadas se a pessoa
       mandar — sugestão que se aplica sozinha é decisão disfarçada
       de conveniência. */
    let retSugeridas = null;

    /* POR QUE A SUGESTÃO PODE NÃO PODER SER APLICADA.

       Informar retenção MUDA O VALOR da parcela (o fornecedor passa
       a receber o líquido), e isso é impossível depois que o
       dinheiro saiu. Como aqui o pagamento costuma sair antes da
       nota chegar — é o caso normal, e no caso dos médicos é regra
       —, a janela precisa saber dizer "li estas retenções e não
       posso lançá-las", em vez de recusar no fim com um erro. */
    const impedimentoRetencao = function () {
      const atual = S.parcela(id);
      if (!atual) return 'parcela não encontrada';
      if (atual.status === 'pago') return 'a parcela já foi paga';
      if (S.pagoDe(id) > 0.004) return 'a parcela tem baixa parcial';
      if (!S.podeInformarRetencao(atual)) return 'seu perfil não informa retenção';
      if (S.emCursoDe(id).length) return 'há pagamento em andamento';
      return null;
    };

    /* v313: RETENÇÃO DIGITADA, NÃO SÓ LIDA DO XML.

       A NF do médico PJ chega em PDF quase sempre, e a retenção (IR,
       ISS…) só estava ao alcance de quem anexava XML. Sem ela, o
       título ficava com o valor cheio e o pagamento do líquido não
       batia na conciliação — e a saída era reimportar a produtividade,
       perdendo as NFs já anexadas dos outros médicos.

       Aqui a pessoa digita o retido por tributo; o XML, quando há,
       só preenche os campos. A tela mostra bruto, retido e o que o
       médico/fornecedor passa a receber antes de salvar. */
    const TRIBS = ['IRRF', 'ISS', 'INSS', 'PIS', 'COFINS', 'CSLL'];
    const retAtual = S.retencaoDoTitulo(id) || { bruto: p.valor, retido: 0, liquido: p.valor, por_tributo: {}, em_guia: false };
    const lerCampos = function () {
      const discr = TRIBS.map(function (t) { return { tributo: t, valor: U.parseValor(U.val('nf-ret-' + t) || '0') || 0 }; })
        .filter(function (r) { return r.valor > 0.004; });
      if (discr.length) return discr;
      /* v314: sem discriminar — só o total. O financeiro distribui
         por tributo na hora de pagar. */
      const tot = U.parseValor(U.val('nf-ret-total') || '0') || 0;
      return tot > 0.004 ? [{ tributo: 'A_DISCRIMINAR', valor: tot }] : [];
    };
    let leituraPdf = null;   // o que a leitura do PDF disse, para a tela explicar
    const mudouRet = function () {
      const novos = lerCampos();
      const a = retAtual.por_tributo;
      if (novos.length !== Object.keys(a).length) return true;
      return novos.some(function (r) { return Math.abs((a[r.tributo] || 0) - r.valor) > 0.004; });
    };
    const resumoRet = function () {
      const el = U.el('nf-ret-resumo');
      if (!el) return;
      const soma = Math.round(lerCampos().reduce(function (a, r) { return a + r.valor; }, 0) * 100) / 100;
      const liq = Math.round((retAtual.bruto - soma) * 100) / 100;
      el.innerHTML = 'Valor da nota (bruto) <b>' + U.brl(retAtual.bruto) + '</b> · retido <b>' + U.brl(soma) +
        '</b> · ' + (p.origem === 'produtividade' ? 'o médico' : 'o fornecedor') + ' recebe <b' +
        (liq <= 0 ? ' style="color:var(--red,#962d22)"' : '') + '>' + U.brl(liq) + '</b>';
    };
    const blocoRetencao = function () {
      const cx = U.el('nf-ret-box');
      if (!cx) return;
      const trava = retAtual.em_guia ? 'a retenção já foi recolhida em guia' : impedimentoRetencao();
      const sugeridas = retSugeridas && retSugeridas.length ? retSugeridas : null;
      const valorDe = function (t) {
        if (sugeridas) {
          return sugeridas.filter(function (r) { return r.tributo === t; })
            .reduce(function (a, r) { return a + r.valor; }, 0);
        }
        return retAtual.por_tributo[t] || 0;
      };
      cx.innerHTML =
        '<div class="nf-lida" style="margin-top:10px"><b>Retenção de impostos na nota</b>' +
          (sugeridas ? ' <span class="sub">— preenchida pela leitura da nota; confira</span>' : '') +
          (leituraPdf && !leituraPdf.reconhecido
            ? '<div class="ajuda" style="color:var(--amber,#8a6d00)">Não reconheci os tributos retidos nesta nota (' +
              U.esc(leituraPdf.motivo || 'leiaute diferente') + ').' +
              (leituraPdf.total > 0.004 ? ' O total das retenções que a nota mostra (' + U.brl(leituraPdf.total) +
                ') já está no campo "Total retido".' : ' Se houver retenção, digite o total retido.') +
              ' O financeiro discrimina por tributo na hora de pagar.</div>' : '') +
          (leituraPdf && leituraPdf.reconhecido && !sugeridas
            ? '<div class="ajuda">Li a nota: sem retenção de impostos.</div>' : '') +
          (leituraPdf && leituraPdf.bruto > 0.004 && Math.abs(leituraPdf.bruto - retAtual.bruto) > 0.01
            ? '<div class="ajuda" style="color:var(--red,#962d22)">Atenção: a nota é de ' + U.brl(leituraPdf.bruto) +
              ' e o valor a pagar neste título é ' + U.brl(retAtual.bruto) + '. Confira antes de salvar.</div>' : '') +
          (trava
            ? '<div class="ajuda">Não dá para mexer na retenção agora porque ' + U.esc(trava) + '.' +
              (retAtual.retido > 0.004 ? ' Retido hoje: ' + U.brl(retAtual.retido) + '.' : '') + '</div>'
            : '<div class="row3" style="margin-top:6px">' + TRIBS.map(function (t) {
                const v = valorDe(t);
                return '<div><label for="nf-ret-' + t + '" style="font-weight:400">' + t + '</label>' +
                  '<input class="num" id="nf-ret-' + t + '" inputmode="decimal" placeholder="0,00" value="' +
                  (v > 0.004 ? U.num(v) : '') + '"></div>';
              }).join('') + '</div>' +
              '<div class="row3" style="margin-top:6px"><div><label for="nf-ret-total" style="font-weight:400">' +
                'Total retido (sem discriminar)</label><input class="num" id="nf-ret-total" inputmode="decimal" placeholder="0,00" value="' +
                (function () {
                  if (sugeridas) return '';
                  if (leituraPdf && !leituraPdf.reconhecido && leituraPdf.total > 0.004) return U.num(leituraPdf.total);
                  const g = retAtual.por_tributo.A_DISCRIMINAR || 0;
                  return g > 0.004 ? U.num(g) : '';
                })() + '"></div>' +
                '<div style="grid-column:span 2" class="ajuda">Use quando não souber quanto é de cada imposto. ' +
                'Preencher os campos acima limpa este, e vice-versa.</div></div>' +
              '<div class="ajuda" id="nf-ret-resumo" style="margin-top:6px"></div>') +
        '</div>';
      if (!trava) {
        cx.querySelectorAll('input').forEach(function (inp) {
          inp.addEventListener('input', function () {
            /* um jeito ou outro: discriminado OU total */
            if (inp.id === 'nf-ret-total') { if (inp.value.trim()) TRIBS.forEach(function (t) { U.setVal('nf-ret-' + t, ''); }); }
            else if (inp.value.trim()) U.setVal('nf-ret-total', '');
            resumoRet();
          });
        });
        resumoRet();
      }
    };

    /* Lê o XML para saber se tem retenção. Só XML: do PDF não se
       extrai isso com confiança, e um palpite sobre imposto retido
       vira guia errada. */
    const lerRetencoesDoArquivo = function (arq) {
      leituraPdf = null;
      /* v314: a NFS-e do médico vem em PDF (DANFSe nacional, leiaute
         fixo) — os tributos retidos são lidos da própria nota. */
      if (/\.pdf$/i.test(arq.name) && ERP.danfe && ERP.danfe.retencoesNFSe) {
        retSugeridas = null;
        const este = arq;
        arq.arrayBuffer().then(function (buf) { return ERP.danfe.retencoesNFSe(buf); }).then(function (r) {
          const atual = U.el('nf-arq') && U.el('nf-arq').files && U.el('nf-arq').files[0];
          if (atual !== este) return;            // trocou de arquivo no meio da leitura
          leituraPdf = r || null;
          retSugeridas = r && r.reconhecido && r.retencoes.length ? r.retencoes : null;
          blocoRetencao();
        }, function () { leituraPdf = { reconhecido: false, motivo: 'não consegui ler o PDF' }; blocoRetencao(); });
        return;
      }
      if (!/\.xml$/i.test(arq.name)) { retSugeridas = null; return blocoRetencao(); }
      const fr = new FileReader();
      fr.onload = function () {
        let nf = null;
        try { nf = ERP.nfe.ler(fr.result, {}); } catch (e) { nf = null; }
        retSugeridas = (nf && !nf.erro && (nf.retencoes || []).length)
          ? nf.retencoes.map(function (r) { return { tributo: r.tributo, valor: r.valor }; })
          : null;
        /* Número e chave da própria nota, quando os campos estão
           vazios: quem anexou o XML já disse qual é a nota, e
           digitar de novo o que o arquivo diz é convite a erro. */
        if (nf && !nf.erro) {
          if (nf.numero && !U.val('nf-doc')) U.setVal('nf-doc', nf.numero);
          if (nf.chave && !U.val('nf-chave')) U.setVal('nf-chave', nf.chave);
        }
        blocoRetencao();
      };
      fr.readAsText(arq);
    };

    const anexo = S.anexoDaParcela(p);
    const listaDocs = function () {
      const ds = S.documentosDoTitulo(p.titulo_id) || [];
      return ds.length
        ? ds.map(function (d) {
            return '<div class="resumo-linha"><span>' + U.esc(({ boleto: 'Boleto', nf: 'Nota fiscal', recibo: 'Recibo',
                contrato: 'Contrato / pedido', fechamento: 'Arquivo do fechamento', outro: 'Outro' })[d.tipo] || d.tipo || 'Documento') + ' · ' + U.esc(d.nome) + '</span>' +
              '<span class="v"><button class="btn-sm" data-doc-ver="' + U.esc(d.id) + '">Abrir</button></span></div>';
          }).join('')
        : '<div class="ajuda">Nenhum outro documento.</div>';
    };
    ERP.app.modal({
      titulo: 'Nota fiscal · ' + U.esc(S.descricaoVisivel(p)),
      fecharTxt: 'Fechar',
      corpo:
        (S.pagoSemNota(p)
          ? '<div class="ajuda erro">Este título já foi pago e está marcado como sem NF. ' +
            'Informe o número (ou anexe o arquivo) pra tirar do alerta.</div>' : '') +
        '<div class="row2">' +
          '<div><label>Número da NF</label><input id="nf-doc" value="' + U.esc(p.doc || '') + '"></div>' +
          '<div><label>Chave de acesso (44 dígitos)</label><input id="nf-chave" value="' + U.esc(p.chave || '') + '"></div>' +
        '</div>' +
        '<label style="font-weight:400;margin-top:6px"><input type="checkbox" id="nf-sem" data-trava-nf="nf-doc" style="width:auto"' +
          (p.sem_nf && !incluir ? ' checked' : '') + '> Sem NF (some do alerta só quando o número for informado)</label>' +
        '<label style="margin-top:10px">Arquivo da nota (PDF ou XML)</label>' +
        (anexo && !anexo.so_nome
          ? '<div class="resumo-linha"><span>' + U.esc(anexo.nome) + '</span>' +
            '<span class="v"><button class="btn-sm btn-aprovar" id="nf-abrir">Abrir</button> ' +
            '<button class="btn-sm" id="nf-baixar" title="Baixa o arquivo exatamente como foi anexado">Baixar</button> ' +
            '<button class="btn-sm btn-cancelar" id="nf-remover">Remover</button></span></div>'
          : anexo
            ? '<div class="ajuda erro">' + U.esc(anexo.nome) + ' — só o NOME deste arquivo ficou gravado; o arquivo ' +
              'não chegou ao servidor. Anexe o arquivo de novo abaixo.</div>'
            : '<div class="ajuda">Nenhum arquivo anexado.</div>') +
        '<input type="file" id="nf-arq" accept=".pdf,.xml,.jpg,.jpeg,.png" style="border:none;padding:0;margin-top:6px">' +
        '<div id="nf-ret-box"></div>' +
        /* v272: os outros documentos do título — boleto, recibo… */
        '<label style="margin-top:12px">Outros documentos</label>' +
        '<div id="nf-docs-lista">' + listaDocs() + '</div>' +
        '<div class="row2" style="align-items:end;margin-top:6px"><div><select id="nf-doc-tipo">' +
          '<option value="boleto">Boleto</option><option value="nf">Nota fiscal (PDF)</option><option value="recibo">Recibo</option>' +
          '<option value="contrato">Contrato / pedido</option><option value="outro">Outro</option></select></div>' +
          '<div><input type="file" id="nf-doc-arq" multiple style="border:none;padding:0"></div></div>' +
        '<div class="ajuda">O documento escolhido aqui é anexado na hora, sem precisar salvar.</div>',
      acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
        const salvar = function () {
          const r = S.informarNF(id, {
            documento: U.val('nf-doc'), chave: U.val('nf-chave'),
            sem_nf: U.el('nf-sem').checked,
            arquivo: arquivoNovo === undefined ? undefined : arquivoNovo
          });
          if (ERP.app.erroDoRetorno(r)) return;
          /* A RETENÇÃO VAI DEPOIS DA NOTA, e o que der errado nela
             não desfaz a nota: são dois fatos independentes, e
             perder o anexo por causa de uma retenção recusada
             obrigaria a anexar tudo de novo. O recado é separado. */
          let avisoRet = '';
          if (U.el('nf-ret-' + TRIBS[0]) && mudouRet()) {
            const rr = S.informarRetencao(id, { retencoes: lerCampos(), valor_bruto: retAtual.bruto,
              documento: U.val('nf-doc') || undefined });
            avisoRet = rr.erro
              ? ' A nota foi salva, mas a retenção não: ' + rr.erro
              : rr.retido > 0.004
                ? ' Retenção de ' + U.brl(rr.retido) + ' lançada — ' + (p.origem === 'produtividade' ? 'o médico' : 'o fornecedor') +
                  ' recebe ' + U.brl(rr.liquido) + '.' +
                  (lerCampos().some(function (r) { return r.tributo === 'A_DISCRIMINAR'; })
                    ? ' O financeiro discrimina por tributo antes de pagar.' : '')
                : ' Retenção retirada — volta a receber ' + U.brl(rr.liquido) + '.';
          }
          ERP.app.fecharModal();
          ERP.app.atualizarContadores();
          render();
          if (typeof aoSalvar === 'function') aoSalvar();
          ERP.app.aviso((S.pagoSemNota(r.parcela) ? 'Salvo — o título continua no alerta de pago sem NF.'
            : 'Dados da nota salvos.') + avisoRet, 'ok');
        };
        const arq = U.el('nf-arq').files && U.el('nf-arq').files[0];
        if (!arq) return salvar();
        ERP.notasPagar.guardar(arq, p.origem === 'produtividade' ? 'produtividade' : null).then(function (g) {
          if (g.erro) return ERP.app.aviso(g.erro + ' Nada foi salvo — tente de novo.', 'erro');
          arquivoNovo = g.anexo; salvar();
        });
      } }],
      aoAbrir: function () {
        const ligarDocs = function () { document.querySelectorAll('[data-doc-ver]').forEach(function (b) {
          if (b.dataset.ligado) return; b.dataset.ligado = '1';
          b.addEventListener('click', function () {
            const d = S.documentosDoTitulo(p.titulo_id).find(function (x) { return x.id === b.dataset.docVer; });
            if (!d) return;
            if (d.path) return ERP.app.verDocumento({ bucket: ERP.notasPagar.BALDE, path: d.path, nome: d.nome, titulo: d.nome });
            ERP.notasPagar.conteudo(d).then(function (r) {
              if (r.erro) { ERP.app.aviso(r.erro, 'erro'); return; }
              window.open(URL.createObjectURL(r.blob), '_blank');
            });
          });
        }); };
        ligarDocs();
        blocoRetencao();
        if (U.el('nf-doc-arq')) U.el('nf-doc-arq').addEventListener('change', async function () {
          const tipo = U.val('nf-doc-tipo') || 'outro';
          const fs = Array.prototype.slice.call(this.files || []);
          for (let i = 0; i < fs.length; i++) {
            const g = await ERP.notasPagar.guardar(fs[i], p.origem === 'produtividade' ? 'produtividade' : null);
            if (g.erro) return ERP.app.aviso(g.erro, 'erro');
            const r = S.anexarDocumentoTitulo(p.titulo_id, Object.assign({ tipo: tipo }, g.anexo));
            if (ERP.app.erroDoRetorno(r)) return;
          }
          /* v297: a lista se refaz NO LUGAR. Fechar e reabrir a tela
             jogava fora o que ainda não tinha sido salvo — a NF
             escolhida no campo de cima, o número e a chave lidos
             dela. Quem anexava a NF e depois um boleto perdia a NF. */
          this.value = '';
          if (U.el('nf-docs-lista')) { U.el('nf-docs-lista').innerHTML = listaDocs(); ligarDocs(); }
          ERP.app.aviso(fs.length + ' documento(s) anexado(s).' +
            (U.el('nf-arq') && U.el('nf-arq').files && U.el('nf-arq').files.length
              ? ' A nota fiscal escolhida acima só fica gravada quando você clicar em Salvar.' : ''), 'ok');
        });
        if (U.el('nf-abrir')) U.el('nf-abrir').addEventListener('click', function () { verNota(p); });
        if (U.el('nf-baixar')) U.el('nf-baixar').addEventListener('click', function () { ERP.notasPagar.baixarOriginal(p); });
        if (U.el('nf-remover')) U.el('nf-remover').addEventListener('click', function () {
          arquivoNovo = null;
          retSugeridas = null;
          blocoRetencao();
          this.closest('.resumo-linha').innerHTML = '<span class="sub">arquivo será removido ao salvar</span>';
        });
        /* A leitura é na ESCOLHA do arquivo, não no salvar: a
           retenção que a nota traz tem de aparecer antes de a
           pessoa decidir, senão não é sugestão, é surpresa. */
        if (U.el('nf-arq')) U.el('nf-arq').addEventListener('change', function () {
          const a = this.files && this.files[0];
          if (a) lerRetencoesDoArquivo(a);
          else { retSugeridas = null; blocoRetencao(); }
        });
      }
    });
  }

  /* Abrir o anexo. PDF e imagem abrem direto; XML vira um PDF de
     visualização — ninguém consegue conferir uma nota lendo XML cru, e
     o arquivo fica claramente marcado como leitura do XML, não como a
     DANFE/nota oficial. */
  async function verNota(p) {
    const an = S.anexoDaParcela(p);
    if (!an) return ERP.app.aviso('Sem arquivo anexado.', 'erro');
    const ehXml = /\.xml$/i.test(an.nome) || /application\/xml|text\/xml/.test(String(an.dados || '').slice(0, 40));
    /* A janela abre ANTES de buscar o arquivo: aberta depois de uma
       espera, o navegador a trata como pop-up e bloqueia. */
    const w = ehXml ? null : window.open('', '_blank');
    if (!ehXml && !w) return ERP.app.aviso('O navegador bloqueou a abertura. Libere pop-ups pra este arquivo.', 'erro');
    const c = await ERP.notasPagar.conteudo(an);
    if (c.erro) { if (w) w.close(); return ERP.app.aviso(c.erro, 'erro'); }
    if (!ehXml) {
      const url = URL.createObjectURL(c.blob);
      w.document.write('<iframe src="' + url + '" style="border:0;position:fixed;inset:0;width:100%;height:100%"></iframe>');
      w.document.title = an.nome;
      return;
    }
    let texto = '';
    try { texto = await c.blob.text(); }
    catch (e) { return ERP.app.aviso('Não consegui ler o XML anexado.', 'erro'); }
    const nf = ERP.nfe.ler(texto, { cnpjEmpresa: (D.empresa || {}).cnpj });
    if (nf.erro) return ERP.app.aviso('XML não reconhecido: ' + nf.erro, 'erro');
    pdfDoXml(nf, p);
  }

  function pdfDoXml(nf, p) {
    const d = ERP.pdf.doc({ orientacao: 'retrato' });
    const x0 = d.margem, x1 = d.largura - d.margem;
    let y = d.margem + 12;

    d.retangulo(x0, d.margem - 6, x1 - x0, 26, { preenchimento: 0.93, borda: true });
    d.texto(x0 + 8, y, 'VISUALIZAÇÃO GERADA A PARTIR DO XML', { tam: 11, negrito: true });
    y += 11;
    d.texto(x0 + 8, y, 'Não é a DANFE nem a nota oficial — é uma leitura do arquivo XML anexado ao título, ' +
      'montada pelo sistema para conferência.', { tam: 7.5, cinza: 0.35, largura: x1 - x0 - 16 });
    y += 24;

    const linha = function (rot, val, negrito) {
      if (val === undefined || val === null || val === '') return;
      d.texto(x0, y, rot, { tam: 8.5, cinza: 0.4 });
      d.texto(x0 + 120, y, String(val), { tam: 9, negrito: !!negrito, largura: x1 - x0 - 120 });
      y += 13;
    };
    d.texto(x0, y, nf.rotulo || 'Documento fiscal', { tam: 12, negrito: true }); y += 16;
    linha('Número / série', (nf.numero || '') + (nf.serie ? ' / ' + nf.serie : ''), true);
    linha('Emissão', nf.emissao ? U.fData(nf.emissao) : '');
    linha('Chave de acesso', nf.chave ? nf.chave.replace(/(\d{4})/g, '$1 ').trim() : '');
    linha('Natureza da operação', nf.natureza);
    y += 6;
    d.linha(x0, y, x1, y, { cinza: 0.6 }); y += 14;
    d.texto(x0, y, 'Emitente', { tam: 10, negrito: true }); y += 14;
    linha('Nome', (nf.emitente || {}).nome);
    linha('CNPJ/CPF', (nf.emitente || {}).documento ? U.cnpj(nf.emitente.documento) : '');
    linha('Município / UF', [(nf.emitente || {}).municipio, (nf.emitente || {}).uf].filter(Boolean).join(' / '));
    if ((nf.destinatario || {}).nome) {
      y += 4; d.texto(x0, y, 'Destinatário', { tam: 10, negrito: true }); y += 14;
      linha('Nome', nf.destinatario.nome);
      linha('CNPJ/CPF', nf.destinatario.documento ? U.cnpj(nf.destinatario.documento) : '');
    }

    if ((nf.itens || []).length) {
      y += 8; d.linha(x0, y, x1, y, { cinza: 0.6 }); y += 14;
      d.texto(x0, y, 'Itens', { tam: 10, negrito: true }); y += 14;
      d.texto(x0, y, 'Descrição', { tam: 8, negrito: true });
      d.texto(x0 + 300, y, 'Qtd', { tam: 8, negrito: true, alinhar: 'direita' });
      d.texto(x0 + 380, y, 'Unit.', { tam: 8, negrito: true, alinhar: 'direita' });
      d.texto(x1, y, 'Total', { tam: 8, negrito: true, alinhar: 'direita' });
      y += 3; d.linha(x0, y, x1, y, { cinza: 0.8 }); y += 11;
      nf.itens.slice(0, 30).forEach(function (i) {
        if (y > d.altura - 120) { d.novaPagina(); y = d.margem + 12; }
        d.texto(x0, y, i.descricao || '', { tam: 8, largura: 290 });
        d.texto(x0 + 300, y, U.num(i.qtd || 0) + (i.unidade ? ' ' + i.unidade : ''), { tam: 8, alinhar: 'direita' });
        d.texto(x0 + 380, y, U.brl(i.valorUnit || i.valor_unit || 0), { tam: 8, alinhar: 'direita' });
        d.texto(x1, y, U.brl(i.valor || 0), { tam: 8, alinhar: 'direita' });
        y += 11;
      });
      if (nf.itens.length > 30) {
        d.texto(x0, y, '… e mais ' + (nf.itens.length - 30) + ' item(ns) no XML.', { tam: 8, cinza: 0.4 });
        y += 12;
      }
    }

    if ((nf.retencoes || []).length) {
      y += 8; d.texto(x0, y, 'Retenções', { tam: 10, negrito: true }); y += 14;
      nf.retencoes.forEach(function (r) { linha(r.tributo, U.brl(r.valor)); });
    }

    y += 8; d.linha(x0, y, x1, y, { cinza: 0.6 }); y += 16;
    d.texto(x1, y, 'Valor do documento: ' + U.brl(nf.valor || 0), { tam: 12, negrito: true, alinhar: 'direita' });
    y += 18;
    d.texto(x0, y, 'Título no sistema: ' + S.descricaoVisivel(p) + ' · vencimento ' + U.fData(p.venc) +
      ' · ' + U.brl(p.valor), { tam: 8, cinza: 0.4, largura: x1 - x0 });
    d.salvar('nf-' + (nf.numero || p.doc || p.id) + '-visualizacao-xml.pdf');
    ERP.app.aviso('Visualização do XML gerada em PDF.', 'ok');
  }

  /* ── aprovação ─────────────────────────────────────────*/
  function aprovarUma(id) {
    const r = S.aprovar([id]);
    if (ERP.app.erroDoRetorno(r)) return;
    ERP.app.aviso('Aprovado.', 'ok');
    depois();
  }
  function aprovarLote() {
    const r = S.aprovar(Array.from(selecionadas));
    if (ERP.app.erroDoRetorno(r)) return;
    ERP.app.aviso(r.n + ' parcela(s) aprovada(s).', 'ok');
    selecionadas.clear();
    depois();
  }

  function desfazerSolicitacao(id) {
    const pg = S.aguardandoDe(id)[0];
    if (!pg) return ERP.app.aviso('Não há solicitação aguardando aprovação nesta parcela.', 'erro');
    const r = S.cancelarSolicitacao(pg.id);
    if (ERP.app.erroDoRetorno(r)) return;
    ERP.app.aviso('Solicitação desfeita — a parcela saiu da fila de aprovação.', 'ok');
    depois();
  }

  /* Solicitação em lote: o jeito que o dia a dia funciona. */
  function abrirLotePagar() {
    const alvos = Array.from(selecionadas).map(function (id) { return S.parcela(id); })
      .filter(function (p) { return p && p.aprovacao === 'aprovado' && p.status !== 'pago' && !S.emCursoDe(p.id).length; });
    if (!alvos.length) return ERP.app.aviso('Nenhuma das selecionadas pode ser paga agora.', 'erro');
    const soma = alvos.reduce(function (s, p) { return s + S.saldoDe(p); }, 0);

    ERP.app.modal({
      titulo: 'Solicitar pagamento de ' + alvos.length + ' parcela(s)',
      corpo:
        '<div class="resumo-linha"><span>Total</span><span class="v">' + U.brl(soma) + '</span></div>' +
        '<div class="row2"><div><label>Data de pagamento</label><input type="date" id="lp-data" value="' + U.hoje() + '"></div>' +
        '<div><label>Conta de saída</label><select id="lp-banco">' +
          D.bancos.map(function (b) { return '<option value="' + b.id + '">' + U.esc(b.apelido) + '</option>'; }).join('') +
        '</select></div></div>' +
        '<div class="ajuda" style="margin-top:8px">A forma de pagamento de cada parcela vem do ' +
        'cadastro do credor: ' + resumoFormas(alvos) + '. ' +
        'Juros e multa, quando houver, você lança na parcela individualmente. ' +
        'Nada sai do caixa: as solicitações vão para a fila da diretoria e, depois de aprovadas, ' +
        'para a aba de remessa bancária.</div>',
      acoes: [{ txt: 'Enviar para aprovação', cls: 'btn-pagar', fn: function () {
        const r = S.solicitarLote(alvos.map(function (p) { return p.id; }), {
          data: U.val('lp-data'), banco: U.val('lp-banco')
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        selecionadas.clear();
        ERP.app.aviso(r.n + ' pagamento(s) solicitado(s), ' + U.brl(r.valor) +
          ' — aguardando aprovação da diretoria.' + (r.erros.length ? ' ' + r.erros.length + ' não entraram.' : ''), 'ok');
        depois();
      } }]
    });
  }

  function resumoFormas(alvos) {
    const cont = {};
    alvos.forEach(function (p) {
      const f = S.formaDoCredor(p.credor);
      const k = f ? f.nome : 'sem forma';
      cont[k] = (cont[k] || 0) + 1;
    });
    return Object.keys(cont).map(function (k) { return cont[k] + ' por ' + k; }).join(', ');
  }

  function selecionarVencidas() {
    const alvo = listarFiltrado().filter(function (p) {
      return podeSelecionar(p) && p.venc <= U.hoje();
    });
    alvo.forEach(function (p) { selecionadas.add(p.id); });
    ERP.app.aviso(alvo.length + ' parcela(s) vencida(s) ou de hoje marcada(s).', 'ok');
    render();
  }

  function autorizarUm(id) {
    const pg = S.aguardandoDe(id)[0];
    if (!pg) return ERP.app.aviso('Não há pagamento aguardando autorização nesta parcela.', 'erro');
    const r = S.autorizarPagamento([pg.id]);
    if (ERP.app.erroDoRetorno(r)) return;
    ERP.app.aviso('Pagamento autorizado.', 'ok');
    depois();
  }

  /* Pagamento aprovado (ou já no arquivo) volta um passo: sai do
     arquivo, volta para aprovação ou volta ao contas a pagar. */
  function abrirVoltarPagamento(pagId, depois) {
    const pg = S.pagamento(pagId);
    if (!pg) return;
    const par = S.parcela(pg.parcela_id) || {};
    const enviado = pg.situacao === 'enviado';
    const op = function (v, titulo, sub, marcado) {
      return '<label style="font-weight:400;display:flex;gap:8px;align-items:flex-start;margin:6px 0">' +
        '<input type="radio" name="vp-dest" value="' + v + '" style="width:auto;margin-top:3px"' + (marcado ? ' checked' : '') + '>' +
        '<span><b>' + titulo + '</b><br><span class="sub">' + sub + '</span></span></label>';
    };
    ERP.app.modal({
      titulo: 'Voltar etapa · ' + U.esc(S.nomeCredorVisivel(par, ERP.lancamento.nomeCredor(par.credor))),
      corpo:
        '<div class="resumo-linha"><span>Valor</span><span class="v">' + U.brl(pg.valor + pg.juros + pg.multa) + '</span></div>' +
        '<div class="resumo-linha"><span>Situação</span><span class="v">' +
          (enviado ? 'no arquivo de remessa (enviado ao banco)' : 'aprovado — na fila da remessa') + '</span></div>' +
        (enviado ? '<div class="aviso">Se o arquivo já foi transmitido ao banco, cancele também o agendamento ' +
          'no internet banking — o sistema não alcança o banco.</div>' : '') +
        (enviado ? op('fila', 'Tirar do arquivo', 'Volta para a fila da remessa, ainda aprovado. Entra no próximo arquivo.', true) : '') +
        op('aprovacao', 'Desfazer a aprovação', 'Volta para "aguardando aprovação" — a diretoria aprova de novo.', !enviado) +
        op('cancelar', 'Voltar ao contas a pagar', 'Desfaz a solicitação: a parcela fica em aberto para corrigir, ' +
          'trocar a forma de pagamento ou cancelar o título.', false) +
        '<label for="vp-motivo">Motivo</label><textarea id="vp-motivo" placeholder="Ex.: favorecido errado"></textarea>',
      acoes: [{ txt: 'Voltar etapa', cls: 'btn-cancelar', fn: function () {
        const d = document.querySelector('input[name="vp-dest"]:checked');
        const r = S.voltarPagamento(pagId, d ? d.value : '', U.val('vp-motivo'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso({ fila: 'Pagamento tirado do arquivo — voltou para a fila da remessa.',
          aprovacao: 'Aprovação desfeita — o pagamento voltou para aprovação.',
          cancelar: 'Solicitação desfeita — a parcela voltou ao contas a pagar.' }[d.value], 'ok');
        if (typeof depois === 'function') depois();
        try { render(); } catch (e) { /* tela fechada */ }
      } }]
    });
  }

  function abrirRecusarPagamento(pagId) {
    ERP.app.modal({
      titulo: 'Recusar pagamento',
      corpo: '<div class="ajuda" style="margin-bottom:8px">A parcela volta ao estado anterior e continua em aberto.</div>' +
             '<label>Motivo</label><textarea id="mo-motivo" placeholder="Ex.: valor divergente do fechamento"></textarea>',
      acoes: [{ txt: 'Recusar pagamento', cls: 'btn-cancelar', fn: () => {
        const r = S.recusarPagamento(pagId, U.val('mo-motivo'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); ERP.app.aviso('Pagamento recusado — a parcela voltou para a fila.', 'ok'); depois();
      } }]
    });
  }

  function abrirReprovar(id) {
    ERP.app.modal({
      titulo: 'Reprovar lançamento',
      corpo: '<label>Motivo</label><textarea id="mo-motivo" placeholder="O que precisa ser corrigido"></textarea>' +
             '<div class="ajuda">O motivo volta para quem lançou. Nada é apagado.</div>',
      acoes: [{ txt: 'Reprovar', cls: 'btn-cancelar', fn: () => {
        const r = S.reprovar(id, U.val('mo-motivo'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); ERP.app.aviso('Reprovado.', 'ok'); depois();
      } }]
    });
  }

  /* Confirmação do pagamento entre empresas do grupo. Mostra quem
     paga, quem deve, e deixa registrar — ou voltar atrás e escolher
     outra conta. */
  function confirmarCruzamento(id, dados, r, depois) {
    const cz = r.cruzamento || {};
    ERP.app.modal({
      titulo: 'Pagamento entre empresas do grupo',
      /* Fechar pelo X ou pelo Esc continua cancelando. O botão de
         voltar está nas ações, com o que o nome dele promete:
         reabre a baixa com o que já estava digitado. */
      fecharTxt: 'Cancelar a baixa',
      corpo:
        '<div class="destaque">' +
          '<div class="resumo-linha"><span>Nota em nome de</span><span class="v">' +
            U.esc(cz.tomadora_nome || '—') + '</span></div>' +
          '<div class="resumo-linha"><span>Pagamento sai da conta de</span><span class="v">' +
            U.esc(cz.pagadora_nome || '—') + '</span></div>' +
          '<div class="resumo-linha"><span>Valor</span><span class="v">' +
            U.brl(dados.valor + dados.juros + dados.multa) + '</span></div>' +
        '</div>' +
        '<div class="ajuda">Confirmando, o sistema registra uma <b>conta corrente</b> entre as ' +
        'duas empresas: a ' + U.esc(cz.pagadora_nome || '') + ' passa a ter a receber da ' +
        U.esc(cz.tomadora_nome || '') + '. Isso não é classificação de custo, e não substitui ' +
        'o acerto entre elas.</div>' +
        '<label>Observação (opcional)</label>' +
        '<input id="cz-obs" placeholder="Ex.: acerto na transferência do dia 30">',
      acoes: [{ txt: '← Voltar e trocar a conta', cls: 'btn-sm', fn: function () {
        /* Reabre a baixa com data, valores e comprovante como
           estavam. Antes este botão fechava tudo e devolvia para a
           lista: quem errou a conta perdia o que tinha digitado e
           precisava redigitar. */
        ERP.app.fecharModal();
        abrirBaixa(id, dados);
      } }, { txt: 'Confirmar e registrar o mútuo', cls: 'btn-pagar', fn: function () {
        const obs = U.val('cz-obs');
        const d2 = Object.assign({}, dados, { confirmar_cruzamento: true });
        if (obs) d2.obs = obs;
        const r2 = S.registrarPagamento(id, d2);
        if (r2.erro) return ERP.app.aviso(r2.erro, 'erro');
        ERP.app.fecharModal();
        ERP.app.aviso('Pagamento solicitado, com a conta corrente entre as empresas registrada.', 'ok');
        if (depois) depois();
      } }]
    });
  }

  /* ── baixa ─────────────────────────────────────────────*/
  /* `antes` traz o que a pessoa já tinha digitado, quando ela volta
     da confirmação do pagamento entre empresas. Sem isso, voltar
     significava redigitar data, valores e comprovante. */
  function abrirBaixa(id, antes) {
    const p = S.parcela(id);
    const saldo = S.saldoDe(p);
    const ant = antes || {};
    ERP.app.modal({
      titulo: 'Solicitar pagamento',
      corpo:
        '<div class="resumo-linha"><span>' + U.esc(S.descricaoVisivel(p)) + (p.total > 1 ? ' · ' + p.num + '/' + p.total : '') + '</span>' +
          '<span class="v">' + U.brl(p.valor) + '</span></div>' +
        '<div class="resumo-linha"><span>Saldo em aberto</span><span class="v">' + U.brl(saldo) + '</span></div>' +
        '<div class="row2"><div><label>Data do pagamento</label><input type="date" id="pg-data" value="' +
          (ant.data || U.hoje()) + '"></div>' +
        '<div><label>Valor pago (principal)</label><input id="pg-valor" class="num" inputmode="decimal" value="' +
          U.num(ant.valor !== undefined ? ant.valor : saldo) + '"></div></div>' +
        '<div class="row3"><div><label>Juros</label><input id="pg-juros" class="num" inputmode="decimal" value="' +
          U.num(ant.juros || 0) + '"></div>' +
        '<div><label>Multa</label><input id="pg-multa" class="num" inputmode="decimal" value="' +
          U.num(ant.multa || 0) + '"></div>' +
        '<div><label>Desconto</label><input id="pg-desc" class="num" inputmode="decimal" value="' +
          U.num(ant.desconto || 0) + '"></div></div>' +
        '<div class="row2"><div><label>Conta de saída</label><select id="pg-banco">' +
          /* A empresa dona da conta vai junto, como em Conciliação e
             Saldo. É neste campo que a pessoa decide algo que vira
             conta corrente entre empresas — era o único lugar onde
             ela não via de quem é a conta. */
          D.bancos.map(b => '<option value="' + b.id + '"' +
            (ant.banco === b.id ? ' selected' : '') + '>' + U.esc(b.apelido) +
            (b.empresa ? ' · ' + U.esc((D.empresaPor(b.empresa) || {}).apelido || '') : '') +
            '</option>').join('') +
        '</select></div>' +
        '<div><label>Forma (do cadastro do credor)</label>' +
          '<input value="' + U.esc((S.formaDoCredor(p.credor) || {}).nome || 'não configurada') + '" disabled></div></div>' +
        '<label>Comprovante / autenticação</label><input id="pg-doc" placeholder="opcional" value="' +
          U.esc(ant.doc || '') + '">' +
        '<div class="destaque" id="pg-resumo"></div>',
      /* Voltando da confirmação, o foco vai direto para a conta de
         saída: é o campo que a pessoa veio trocar. */
      aoAbrir2: true,
      acoes: [{ txt: 'Enviar para autorização', cls: 'btn-pagar', fn: () => {
        /* Lê os campos ANTES de abrir qualquer outro modal: o
           modal de confirmação substitui este, e aí os campos já
           não existem mais no DOM. */
        const dados = {
          data: U.val('pg-data'), valor: U.parseValor(U.val('pg-valor')),
          juros: U.parseValor(U.val('pg-juros')), multa: U.parseValor(U.val('pg-multa')),
          desconto: U.parseValor(U.val('pg-desc')), banco: U.val('pg-banco'),
          doc: U.val('pg-doc')
        };
        const r = S.registrarPagamento(id, dados);

        /* Conta corrente entre empresas: o store recusa e devolve o
           vínculo. Antes disto o aviso aparecia e NÃO havia como
           confirmar — clicar de novo só repetia o aviso, e o
           pagamento nunca entrava. Regra pela metade trava o
           trabalho sem proteger nada. */
        if (r.erro && r.cruzamento) return confirmarCruzamento(id, dados, r, depois);

        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Pagamento solicitado. Aguardando aprovação da diretoria ou do sócio.', 'ok');
        depois();
      } }],
      aoAbrir: () => {
        /* Voltando da confirmação do pagamento entre empresas, o foco
           vai direto para a conta de saída: é o campo que a pessoa
           veio trocar. */
        if (antes && U.el('pg-banco')) U.el('pg-banco').focus();
        // ao digitar desconto, o principal cai para saldo - desconto:
        // é o desconto que quita o resto, sem sair do caixa
        U.el('pg-desc').addEventListener('change', function () {
          const dd = U.parseValor(this.value);
          const novo = Math.max(0, Math.round((saldo - dd) * 100) / 100);
          U.setVal('pg-valor', U.num(novo));
          calc();
        });
        const calc = () => {
          const v = U.parseValor(U.val('pg-valor')), j = U.parseValor(U.val('pg-juros')),
                m = U.parseValor(U.val('pg-multa')), d = U.parseValor(U.val('pg-desc'));
          const resta = Math.round((saldo - v - d) * 100) / 100;
          U.el('pg-resumo').innerHTML =
            '<div class="resumo-linha"><span>Sai do banco</span><span class="v">' + U.brl(v + j + m) + '</span></div>' +
            '<div class="resumo-linha"><span>Quita da parcela</span><span class="v">' + U.brl(v + d) +
              (d > 0 ? ' <span class="sub">(' + U.brl(v) + ' + ' + U.brl(d) + ' de desconto)</span>' : '') + '</span></div>' +
            '<div class="resumo-linha"><span>Saldo depois desta baixa</span><span class="v">' + U.brl(resta) + '</span></div>' +
            '<div class="ajuda">A solicitação vai para a diretoria aprovar e, depois, para a remessa bancária. ' +
            'Nada sai do caixa antes disso.</div>' +
            (j + m > 0 ? '<div class="ajuda">Juros e multa vão para “' + D.contaJuros + ' ' + (D.conta(D.contaJuros)||{}).nome + '” na competência ' +
              U.fComp(U.val('pg-data')) + ', não na competência da parcela.</div>' : '');
        };
        ['pg-valor', 'pg-juros', 'pg-multa', 'pg-desc', 'pg-data'].forEach(i => U.el(i).addEventListener('input', calc));
        calc();
      }
    });
  }

  /* ── edição do lançamento ──────────────────────────────*/
  const umaLinhaRateio = (centroId, pct) =>
    '<div class="lin" style="grid-template-columns:2fr 90px 26px">' +
      '<select data-rt-centro>' + ERP.lancamento.opcoesCentro(centroId) + '</select>' +
      '<input class="num" data-rt-pct inputmode="decimal" value="' + U.num(pct) + '">' +
      '<button class="btn-ghost" type="button" data-rt-rem>✕</button></div>';

  const linhasRateio = p => {
    const rt = (p.rateio && p.rateio.length) ? p.rateio : [{ centro: p.centro, pct: 100 }];
    return '<div class="parcelas">' + rt.map(function (r) {
      return umaLinhaRateio(r.centro, r.pct); }).join('') + '</div>';
  };

  /* v328: RECLASSIFICAR TÍTULO PAGO. Só o que não mexe no dinheiro:
     competência, natureza, centro de custo, descrição e observação.
     Valor, fornecedor e datas ficam à vista, mas travados. */
  function abrirReclassificar(id) {
    const p = S.parcela(id);
    if (!p) return;
    const grupos = D.plano.filter(function (g) { return g.nivel === 1 && g.tipo !== 'receita'; });
    const opConta = grupos.map(function (g) {
      return '<optgroup label="' + U.esc(g.cod + ' · ' + g.nome) + '">' +
        D.plano.filter(function (s) { return s.pai === g.cod; }).map(function (s) {
          return '<option value="' + s.cod + '"' + (s.cod === p.conta ? ' selected' : '') + '>' +
            U.esc(s.cod + ' ' + s.nome) + '</option>';
        }).join('') + '</optgroup>';
    }).join('');
    ERP.app.modal({
      titulo: 'Reclassificar título pago',
      corpo:
        '<div class="pr-confere" style="margin:0 0 10px">' +
          '<span>' + U.esc((D.credor(p.credor) || {}).nome || '—') + '</span>' +
          '<span>Valor <b>' + U.brl(p.valor) + '</b></span>' +
          '<span>Pago em <b>' + U.fData(p.pago_em) + '</b></span>' +
          '<span>Venc. ' + U.fData(p.venc) + '</span></div>' +
        '<div class="ajuda" style="margin:0 0 8px">Valor, fornecedor e datas ficam como estão — para mudá-los, ' +
          'estorne o pagamento. Aqui muda a classificação, e a alteração fica no histórico.</div>' +
        '<label>Descrição</label><input id="ed-desc" value="' + U.esc(p.descricao || '') + '">' +
        '<div class="row2"><div><label>Competência</label><input type="month" id="ed-comp" value="' + (p.comp || '') + '"></div>' +
        '<div><label>Natureza</label><select id="ed-conta">' + opConta + '</select></div></div>' +
        '<label>Centro de custo</label>' +
        '<div id="ed-rateio">' + linhasRateio(p) + '</div>' +
        '<div class="ap-acoes"><button class="btn-sm" type="button" id="ed-rateio-add">+ dividir com outro centro</button>' +
          '<span class="sub" id="ed-rateio-soma"></span></div>' +
        '<label>Observação</label><textarea id="ed-obs">' + U.esc(p.obs || '') + '</textarea>',
      aoAbrir: function () {
        const somar = function () {
          const t = Array.from(document.querySelectorAll('[data-rt-pct]'))
            .reduce(function (a, e) { return a + U.parseValor(e.value); }, 0);
          const el = U.el('ed-rateio-soma');
          el.textContent = 'soma ' + U.num(Math.round(t * 100) / 100) + '%';
          el.className = Math.abs(t - 100) < 0.01 ? 'sub' : 'sub erro';
        };
        const ligar = function () {
          document.querySelectorAll('[data-rt-pct]').forEach(function (e) { e.addEventListener('input', somar); });
          document.querySelectorAll('[data-rt-rem]').forEach(function (b) {
            b.addEventListener('click', function () {
              if (document.querySelectorAll('#ed-rateio .lin').length <= 1) return ERP.app.aviso('Tem de sobrar um centro.', 'erro');
              this.closest('.lin').remove(); somar();
            });
          });
        };
        U.el('ed-rateio-add').addEventListener('click', function () {
          U.el('ed-rateio').insertAdjacentHTML('beforeend', umaLinhaRateio('', 0)); ligar(); somar();
        });
        ligar(); somar();
      },
      acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
        const rateio = Array.from(document.querySelectorAll('#ed-rateio .lin')).map(function (l) {
          return { centro: l.querySelector('[data-rt-centro]').value, pct: U.parseValor(l.querySelector('[data-rt-pct]').value) };
        }).filter(function (r) { return r.centro && r.pct > 0; });
        const r = S.editarParcela(id, { descricao: U.val('ed-desc'), comp: U.val('ed-comp'),
          conta: U.val('ed-conta'), obs: U.val('ed-obs'), rateio: rateio });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso(r.n ? r.n + ' alteração(ões) salva(s): ' + r.mudou[0] : 'Nada mudou.', 'ok');
        depois();
      } }]
    });
  }

  function abrirEditar(id) {
    const p = S.parcela(id);
    if (S.tituloSigiloso(p)) {
      return ERP.app.aviso('Título de pessoal (folha, férias, 13º, rescisão, pensão ou guia de um funcionário) — ' +
        'só quem tem acesso a dados pessoais edita. Peça ao DP, à diretoria ou ao sócio.', 'erro');
    }
    let arquivoNovo;   // undefined = sem mudança; null = removido; {file, nome} = novo arquivo, sobe ao salvar
    const anexoEd = S.anexoDaParcela(p);
    const grupos = D.plano.filter(function (g) { return g.nivel === 1 && g.tipo !== 'receita'; });
    const opConta = grupos.map(function (g) {
      return '<optgroup label="' + U.esc(g.cod + ' · ' + g.nome) + '">' +
        D.plano.filter(function (s) { return s.pai === g.cod; }).map(function (s) {
          return '<option value="' + s.cod + '"' + (s.cod === p.conta ? ' selected' : '') + '>' +
            U.esc(s.cod + ' ' + s.nome) + '</option>';
        }).join('') + '</optgroup>';
    }).join('');
    const forma = S.formaDoCredor(p.credor);
    const ehBoleto = forma && (forma.codigo === 'boleto' || forma.codigo === 'guia');

    /* v275: o lançamento inteiro (valor da NF, quantidade de parcelas,
       troca de NF/boleto) abre no formulário de lançamento. */
    const inteiro = p.titulo_id ? S.podeReeditarTitulo(p.titulo_id) : { erro: '' };
    ERP.app.modal({
      titulo: 'Editar lançamento' + (p.total > 1 ? ' · parcela ' + p.num + '/' + p.total : ''),
      corpo:
        (inteiro.ok
          ? '<div class="aviso" style="margin:0 0 10px">Aqui você ajusta esta parcela. Para mudar o <b>valor da NF</b>, ' +
            'as parcelas ou trocar a NF e o boleto: <button type="button" class="btn-sm btn-aprovar" id="ed-inteiro" data-tit="' +
            U.esc(p.titulo_id) + '">Editar o lançamento inteiro</button></div>'
          : (inteiro.erro ? '<div class="ajuda" style="margin:0 0 10px">Edição do lançamento inteiro indisponível: ' + U.esc(inteiro.erro) + '</div>' : '')) +
        (S.impedimentos(p).length
          ? '<div class="aviso" style="margin:0 0 10px">Falta para entrar na remessa: ' +
            U.esc(S.impedimentos(p).join(' · ')) +
            '. O título pode ser aprovado assim mesmo — o dado é cobrado na hora de gerar o arquivo' +
            (forma ? '.' : ', e a forma de pagamento fica no cadastro do credor.') + '</div>'
          : '') +
        '<label>Descrição</label><input id="ed-desc" value="' + U.esc(p.descricao) + '">' +
        '<div class="row2"><div><label>Nº do título</label><input id="ed-doc" value="' + U.esc(p.doc || '') + '"></div>' +
        '<div><label>Valor (R$)</label><input id="ed-valor" class="num" inputmode="decimal" value="' + U.num(p.valor) + '"></div></div>' +
        '<div class="row2"><div><label>Competência</label><input type="month" id="ed-comp" value="' + (p.comp || '') + '"></div>' +
        '<div><label>Vencimento</label><input type="date" id="ed-venc" value="' + (p.venc || '') + '"></div></div>' +
        '<label>Natureza</label><select id="ed-conta">' + opConta + '</select>' +
        '<label>Fornecedor</label><div style="display:flex;gap:6px">' +
        '<input id="ed-credor" list="dl-credores" style="flex:1" value="' +
          U.esc((D.credor(p.credor) || {}).nome || '') + '">' +
        '<button type="button" class="btn-sm" id="ed-novo-credor">+ cadastrar</button></div>' +
        /* Reclassificar centro de custo é rotina de fechamento, e antes
           não havia caminho nenhum: o texto mandava editar "pelo
           lançamento original", que não existe. */
        '<label>Centro de custo</label>' +
        '<div id="ed-rateio">' + linhasRateio(p) + '</div>' +
        '<div class="ap-acoes"><button class="btn-sm" type="button" id="ed-rateio-add">' +
          '+ dividir com outro centro</button>' +
          '<span class="sub" id="ed-rateio-soma"></span></div>' +
        (ehBoleto
          ? '<label>Código de barras / linha digitável</label>' +
            '<input id="ed-barras" inputmode="numeric" value="' + U.esc(p.linha_digitavel || p.codigo_barras || '') + '">' +
            '<div class="ajuda" id="ed-barras-info">' +
              (p.codigo_barras ? 'Atual: ' + U.esc(p.codigo_barras) : 'Sem código — o pagamento fica travado até informar.') +
            '</div>'
          : '') +
        '<label style="display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-weight:400">' +
          '<input type="checkbox" id="ed-nf-dispensada" style="width:auto;margin-top:3px"' +
            (p.nf_dispensada ? ' checked' : '') + '>' +
          '<span><b>Este pagamento não exige NF.</b><br><span class="sub">Já vem marcado assim pra ' +
          'produção médica (3.01) — desmarque pra informar a chave de acesso.</span></span></label>' +
        '<div id="ed-nf-box" style="display:' + (p.nf_dispensada ? 'none' : '') + '">' +
          '<label>Chave de acesso da NF</label>' +
          '<input id="ed-nf-chave" inputmode="numeric" maxlength="44" value="' + U.esc(p.chave || '') + '" ' +
          'placeholder="44 dígitos">' +
          '<label>Arquivo da NF (PDF ou XML)</label>' +
          '<input type="file" id="ed-nf-arquivo" accept=".pdf,.xml">' +
          '<div class="ajuda" id="ed-nf-arquivo-info">' +
            (anexoEd && !anexoEd.so_nome
              ? 'Anexado: ' + U.esc(anexoEd.nome) + ' <button type="button" class="btn-ghost" id="ed-nf-baixar" ' +
                'style="padding:0">baixar</button> — escolher outro substitui. ' +
                '<button type="button" class="btn-ghost" id="ed-nf-remover" style="padding:0">remover</button>'
              : anexoEd
                ? U.esc(anexoEd.nome) + ' — só o nome ficou guardado (lançado antes da v179). Anexe de novo. Até 5 MB.'
                : 'Até 5 MB.') +
          '</div>' +
        '</div>' +
        /* ── RETENÇÃO DE IMPOSTO (v136) ──────────────────
           A nota chega e só então se vê que o serviço tem retenção.
           Fica aqui, no Editar, porque é aqui que se mexe no título
           que já existe — e era o único caminho sem esse campo.

           A caixa mostra o BRUTO e o LÍQUIDO lado a lado enquanto
           se digita: retenção não é despesa a mais, é parte do
           bruto que vai para o governo em vez de ir para o
           fornecedor. Ver os dois números antes de salvar é o que
           impede alguém informar R$ 450 de retenção achando que o
           fornecedor continua recebendo os R$ 5.000. */
        '<label style="display:flex;gap:6px;align-items:flex-start;margin-top:10px">' +
          '<input type="checkbox" id="ed-ret-tem" style="width:auto;margin-top:3px"' +
            ((p.retencoes || []).length ? ' checked' : '') + '>' +
          '<span>Esta nota tem retenção de imposto' +
          '<span class="sub" style="display:block">O fornecedor recebe o valor da nota menos o ' +
          'retido; o retido vira guia a recolher em Financeiro → Retenções.</span></span></label>' +
        '<div id="ed-ret-box" style="display:' + ((p.retencoes || []).length ? '' : 'none') + '">' +
          '<label>Valor BRUTO da nota (R$)</label>' +
          '<input id="ed-ret-bruto" class="num" inputmode="decimal" value="' +
            U.num(p.valor_bruto || p.valor) + '">' +
          '<div class="ajuda">Deixe o valor da nota. O que o fornecedor recebe aparece abaixo.</div>' +
          '<div class="row2" style="margin-top:6px">' +
            ['ISS', 'IRRF', 'PIS', 'COFINS', 'CSLL', 'INSS'].map(function (t) {
              const ja = (p.retencoes || []).find(function (r) { return r.tributo === t; });
              return '<div><label>' + t + ' (R$)</label><input class="num" inputmode="decimal" ' +
                'data-ret="' + t + '" id="ed-ret-' + t + '" value="' +
                (ja ? U.num(ja.valor) : '') + '"></div>';
            }).join('') +
          '</div>' +
          '<div class="pr-confere" id="ed-ret-conta" style="margin-top:8px"></div>' +
        '</div>' +
        '<label>Observação</label><textarea id="ed-obs">' + U.esc(p.obs || '') + '</textarea>' +
        '<div class="ajuda" style="margin-top:8px">Reajuste, desconto negociado, NF corrigida, ' +
        'reclassificação de centro: toda alteração fica no histórico do lançamento, com o valor ' +
        'antigo e o novo.</div>',
      aoAbrir: function () {
        const somar = function () {
          const t = Array.from(document.querySelectorAll('[data-rt-pct]'))
            .reduce(function (a, e) { return a + U.parseValor(e.value); }, 0);
          const el = U.el('ed-rateio-soma');
          el.textContent = 'soma ' + U.num(Math.round(t * 100) / 100) + '%';
          el.className = Math.abs(t - 100) < 0.01 ? 'sub' : 'sub erro';
        };
        const ligar = function () {
          document.querySelectorAll('[data-rt-pct]').forEach(function (e) {
            e.addEventListener('input', somar);
          });
          document.querySelectorAll('[data-rt-rem]').forEach(function (b) {
            b.addEventListener('click', function () {
              const linhas = document.querySelectorAll('#ed-rateio .lin');
              if (linhas.length <= 1) return ERP.app.aviso('Tem de sobrar um centro.', 'erro');
              this.closest('.lin').remove();
              somar();
            });
          });
        };
        U.el('ed-rateio-add').addEventListener('click', function () {
          U.el('ed-rateio').insertAdjacentHTML('beforeend', umaLinhaRateio('', 0));
          ligar(); somar();
        });
        U.el('ed-novo-credor').addEventListener('click', function () {
          ERP.lancamento.abrirCadastroRapido(U.val('ed-credor'), function (id, nome) {
            U.setVal('ed-credor', nome);
          }, U.val('ed-conta'));
        });
        U.el('ed-nf-dispensada').addEventListener('change', function () {
          U.el('ed-nf-box').style.display = this.checked ? 'none' : '';
        });

        /* A CONTA NA TELA, enquanto se digita. Quem informa retenção
           precisa ver, antes de salvar, que o fornecedor passa a
           receber menos — senão descobre depois, no pagamento. */
        const contaRet = function () {
          const bruto = U.parseValor(U.val('ed-ret-bruto'));
          const retido = Array.from(document.querySelectorAll('[data-ret]'))
            .reduce(function (a, e) { return a + U.parseValor(e.value); }, 0);
          const liq = Math.round((bruto - retido) * 100) / 100;
          const cx = U.el('ed-ret-conta');
          if (!cx) return;
          cx.innerHTML =
            '<span>Nota <b>' + U.brl(bruto) + '</b></span>' +
            '<span>Retido <b>' + U.brl(Math.round(retido * 100) / 100) + '</b></span>' +
            '<span>Fornecedor recebe <b class="' + (liq <= 0 ? 'erro' : '') + '">' +
              U.brl(liq) + '</b></span>';
        };
        U.el('ed-ret-tem').addEventListener('change', function () {
          U.el('ed-ret-box').style.display = this.checked ? '' : 'none';
          if (this.checked) contaRet();
        });
        document.querySelectorAll('[data-ret]').forEach(function (e) {
          e.addEventListener('input', contaRet);
        });
        if (U.el('ed-ret-bruto')) U.el('ed-ret-bruto').addEventListener('input', contaRet);
        contaRet();
        if (U.el('ed-nf-arquivo')) {
          U.el('ed-nf-arquivo').addEventListener('change', function (e) {
            const arq = e.target.files && e.target.files[0];
            if (!arq) return;
            if (arq.size > 5 * 1024 * 1024) {
              ERP.app.aviso('Arquivo maior que 5 MB — reduza (ou comprima o PDF) antes de anexar.', 'erro');
              e.target.value = '';
              return;
            }
            arquivoNovo = { file: arq, nome: arq.name };
            U.el('ed-nf-arquivo-info').textContent = 'Vai anexar "' + arq.name + '" ao salvar.';
          });
        }
        if (U.el('ed-nf-baixar')) {
          U.el('ed-nf-baixar').addEventListener('click', function () { ERP.notasPagar.baixarOriginal(p); });
        }
        if (U.el('ed-nf-remover')) {
          U.el('ed-nf-remover').addEventListener('click', function () {
            arquivoNovo = null;
            U.el('ed-nf-arquivo-info').textContent = 'Anexo será removido ao salvar.';
          });
        }
        ligar(); somar();
      },
      acoes: [{ txt: 'Salvar alterações', cls: 'btn-aprovar', fn: function salvarEdicao() {
        /* O arquivo novo sobe primeiro; só com o caminho em mãos o
           título é gravado — título salvo apontando para arquivo que
           não chegou é anexo fantasma. */
        if (arquivoNovo && arquivoNovo.file) {
          ERP.notasPagar.guardar(arquivoNovo.file).then(function (g) {
            if (g.erro) return ERP.app.aviso(g.erro + ' Nada foi salvo — tente de novo.', 'erro');
            arquivoNovo = g.anexo; salvarEdicao();
          });
          return;
        }
        const nomeCr = U.val('ed-credor');
        const credorId = nomeCr ? S.credorPorNome(nomeCr, U.val('ed-conta')) : p.credor;
        const rateio = Array.from(document.querySelectorAll('#ed-rateio .lin')).map(function (l) {
          return { centro: l.querySelector('[data-rt-centro]').value,
                   pct: U.parseValor(l.querySelector('[data-rt-pct]').value) };
        }).filter(function (r) { return r.centro && r.pct > 0; });
        const nfDispensada = U.el('ed-nf-dispensada').checked;
        const dados = {
          descricao: U.val('ed-desc'), doc: U.val('ed-doc'),
          valor: U.parseValor(U.val('ed-valor')), comp: U.val('ed-comp'),
          venc: U.val('ed-venc'), conta: U.val('ed-conta'), obs: U.val('ed-obs'),
          credor: credorId, rateio: rateio,
          nf_dispensada: nfDispensada, chave: nfDispensada ? null : (U.val('ed-nf-chave') || null)
        };
        if (arquivoNovo !== undefined) dados.anexo = arquivoNovo || null;
        if (ehBoleto) {
          const bruto = U.val('ed-barras');
          if (bruto) {
            const lido = ERP.boleto.ler(bruto);
            if (lido.erro) return ERP.app.aviso(lido.erro, 'erro');
            dados.codigo_barras = lido.codigoBarras;
            dados.linha_digitavel = lido.linhaDigitavel || '';
          }
        }
        /* A RETENÇÃO VAI PRIMEIRO, e por uma razão: ela recalcula o
           valor da parcela (bruto − retido). Se a edição comum
           rodasse antes, ela gravaria o valor digitado no campo
           "Valor" e a retenção logo em seguida o sobrescreveria —
           duas regras mexendo no mesmo número, e a última ganhando
           por acaso da ordem. Com a retenção primeiro, o campo
           "Valor" deixa de ser enviado quando ela está ligada, e
           quem manda no número é uma coisa só. */
        const temRet = U.el('ed-ret-tem') && U.el('ed-ret-tem').checked;
        if (temRet) {
          const rr = S.informarRetencao(id, {
            valor_bruto: U.parseValor(U.val('ed-ret-bruto')),
            documento: dados.doc,
            retencoes: Array.from(document.querySelectorAll('[data-ret]')).map(function (e) {
              return { tributo: e.dataset.ret, valor: U.parseValor(e.value) };
            })
          });
          if (ERP.app.erroDoRetorno(rr)) return;
          delete dados.valor;
          var avisoRet = 'Retenção de ' + U.brl(rr.retido) + ' registrada — o fornecedor recebe ' +
            U.brl(rr.liquido) + ' e o imposto vira guia em Retenções.';
        }
        const r = S.editarParcela(id, dados);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso(temRet ? avisoRet
          : (r.n ? r.n + ' alteração(ões) salva(s): ' + r.mudou[0] : 'Nada mudou.'), 'ok');
        depois();
      } }]
    });
  }

  /* ── efetivar previsão ─────────────────────────────────
     A conta chegou: o título previsto recebe fornecedor, valor real,
     vencimento e código de barras, e vira título comum. Leitor USB
     funciona como teclado — basta clicar no campo e bipar o boleto. */
  function abrirEfetivar(id) {
    const p = S.parcela(id);
    const conta = D.conta(p.conta) || {};
    let lido = null;

    /* Tipos genéricos de conta a pagar avulsa. Um título que já nasceu
       com um tipo mais específico (folha, férias, 13º, rescisão — o
       módulo de Pessoal fecha assim) não é um desses quatro, e o
       dropdown não tinha opção pra manter o tipo original: a pessoa
       efetivava sem mexer no campo e o título virava "Fatura" sem
       querer, perdendo a classificação de origem. Agora, se o tipo
       atual não é um dos quatro genéricos, ele entra como a primeira
       opção (selecionada), e continua assim a menos que alguém troque
       de propósito. */
    const TIPOS_GENERICOS = { boleto: 'Boleto', fatura: 'Fatura', nf: 'NF', guia: 'Guia' };
    const TIPOS_ESPECIFICOS = { folha: 'Folha de pagamento', ferias: 'Férias', decimo: '13º salário', rescisao: 'Rescisão' };
    const opcoesTipo = [];
    if (p.tipo_titulo && !TIPOS_GENERICOS[p.tipo_titulo]) {
      opcoesTipo.push([p.tipo_titulo, (TIPOS_ESPECIFICOS[p.tipo_titulo] || p.tipo_titulo) + ' (manter)']);
    }
    Object.keys(TIPOS_GENERICOS).forEach(function (k) { opcoesTipo.push([k, TIPOS_GENERICOS[k]]); });

    ERP.app.modal({
      titulo: 'Efetivar previsão · ' + (S.descricaoVisivel(p) || ''),
      corpo:
        '<div class="resumo-linha"><span>Previsto</span><span class="v">' + U.brl(p.valor) +
          ' em ' + U.fData(p.venc) + '</span></div>' +
        '<div class="resumo-linha"><span>Natureza</span><span class="v">' +
          U.esc(p.conta + ' ' + (conta.nome || '')) + '</span></div>' +
        '<label>Fornecedor *</label><div style="display:flex;gap:6px">' +
        '<input id="ef-credor" list="dl-credores" style="flex:1" value="' +
          U.esc(p.credor ? (D.credor(p.credor) || {}).nome || '' : '') + '" ' +
          'placeholder="quem emitiu a conta">' +
        '<button type="button" class="btn-sm" id="ef-novo-credor">+ cadastrar</button></div>' +
        '<div id="ef-forma" class="ajuda"></div>' +
        '<div class="row3"><div><label>Valor da conta *</label>' +
          '<input id="ef-valor" class="num" inputmode="decimal" value="' + U.num(p.valor) + '"></div>' +
        '<div><label>Vencimento *</label><input type="date" id="ef-venc" value="' + (p.venc || '') + '"></div>' +
        '<div><label>Tipo</label><select id="ef-tipo">' +
          opcoesTipo.map(function (t) {
            return '<option value="' + t[0] + '">' + t[1] + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="row2"><div><label>Nº do documento</label><input id="ef-doc"></div>' +
        '<div><label>Competência</label><input type="month" id="ef-comp" value="' + (p.comp || '') + '"></div></div>' +
        '<div id="ef-barras-box" style="display:none">' +
          '<label>Código de barras / linha digitável</label>' +
          '<input id="ef-barras" inputmode="numeric" autocomplete="off" ' +
            'placeholder="passe o leitor no boleto ou digite os 47 dígitos">' +
          '<div class="ajuda">Leitor USB funciona como teclado: clique no campo e bipe. O sistema ' +
          'valida, extrai vencimento e valor do próprio código e guarda as 44 posições da remessa.</div>' +
          '<div id="ef-info"></div>' +
        '</div>' +
        /* ── RETENÇÃO (v136) ─────────────────────────────
           Este é O momento do caso: a previsão existia por um valor,
           a nota chegou, e só agora se vê que tem retenção. Antes o
           campo não existia em lugar nenhum fora do Lançamento. */
        '<label style="display:flex;gap:6px;align-items:flex-start;margin-top:10px">' +
          '<input type="checkbox" id="ef-ret-tem" style="width:auto;margin-top:3px">' +
          '<span>A nota tem retenção de imposto' +
          '<span class="sub" style="display:block">O "Valor da conta" acima passa a ser o BRUTO da ' +
          'nota; o fornecedor recebe o líquido e o retido vira guia em Financeiro → Retenções.' +
          '</span></span></label>' +
        '<div id="ef-ret-box" style="display:none">' +
          '<div class="row2">' +
            ['ISS', 'IRRF', 'PIS', 'COFINS', 'CSLL', 'INSS'].map(function (t) {
              return '<div><label>' + t + ' (R$)</label><input class="num" inputmode="decimal" ' +
                'data-efret="' + t + '" id="ef-ret-' + t + '"></div>';
            }).join('') +
          '</div>' +
          '<div class="pr-confere" id="ef-ret-conta" style="margin-top:8px"></div>' +
        '</div>',
      acoes: [{ txt: 'Efetivar título', cls: 'btn-aprovar', fn: function () {
        const nome = U.val('ef-credor');
        if (!nome) return ERP.app.aviso('Informe o fornecedor.', 'erro');
        const credorId = S.credorPorNome(nome, p.conta);
        const r = S.efetivarPrevisto(id, {
          credor: credorId, valor: U.parseValor(U.val('ef-valor')), venc: U.val('ef-venc'),
          comp: U.val('ef-comp'), doc: U.val('ef-doc'), tipo_titulo: U.val('ef-tipo'),
          codigo_barras: lido ? lido.codigoBarras : null,
          linha_digitavel: lido ? (lido.linhaDigitavel || '') : null
        });
        if (ERP.app.erroDoRetorno(r)) return;
        /* A retenção entra DEPOIS de efetivar, porque antes disso o
           título ainda é previsão: `informarRetencao` precisa de um
           título de verdade para pendurar a guia. O valor digitado
           em "Valor da conta" é o BRUTO, e é a retenção que o baixa
           para o líquido do fornecedor. */
        if (U.el('ef-ret-tem') && U.el('ef-ret-tem').checked) {
          const rr = S.informarRetencao(id, {
            valor_bruto: U.parseValor(U.val('ef-valor')),
            documento: U.val('ef-doc'),
            retencoes: Array.from(document.querySelectorAll('[data-efret]')).map(function (e) {
              return { tributo: e.dataset.efret, valor: U.parseValor(e.value) };
            })
          });
          if (ERP.app.erroDoRetorno(rr)) { depois(); return; }
          ERP.app.fecharModal();
          ERP.app.aviso('Título efetivado com retenção de ' + U.brl(rr.retido) +
            ' — o fornecedor recebe ' + U.brl(rr.liquido) +
            ' e o imposto vira guia em Retenções.', 'ok');
          depois();
          return;
        }
        ERP.app.fecharModal();
        if (r.exige_aprovacao) ERP.app.aviso('Título efetivado, mas o credor ou o valor mudou em relação ao previsto — voltou para aprovação antes do pagamento.', 'erro'); else
        ERP.app.aviso('Título efetivado' +
          (r.diferenca ? ' — ' + (r.diferenca > 0 ? 'R$ ' + U.num(r.diferenca) + ' acima'
                                                  : 'R$ ' + U.num(-r.diferenca) + ' abaixo') + ' do previsto'
                       : '') + '. Já entra na seleção de pagamento.', 'ok');
        depois();
      } }],
      aoAbrir: function () {
        /* O que o título precisa depende da FORMA do fornecedor: boleto e
           guia pedem código de barras; PIX, TED, débito e dinheiro não —
           o dado deles já está no cadastro. */
        /* Os três números na tela enquanto se digita, como no
           Editar: nota, retido e o que o fornecedor recebe. */
        const contaEfRet = function () {
          const bruto = U.parseValor(U.val('ef-valor'));
          const retido = Array.from(document.querySelectorAll('[data-efret]'))
            .reduce(function (a, e) { return a + U.parseValor(e.value); }, 0);
          const liq = Math.round((bruto - retido) * 100) / 100;
          const cx = U.el('ef-ret-conta');
          if (!cx) return;
          cx.innerHTML = '<span>Nota <b>' + U.brl(bruto) + '</b></span>' +
            '<span>Retido <b>' + U.brl(Math.round(retido * 100) / 100) + '</b></span>' +
            '<span>Fornecedor recebe <b class="' + (liq <= 0 ? 'erro' : '') + '">' +
              U.brl(liq) + '</b></span>';
        };
        U.el('ef-ret-tem').addEventListener('change', function () {
          U.el('ef-ret-box').style.display = this.checked ? '' : 'none';
          if (this.checked) contaEfRet();
        });
        document.querySelectorAll('[data-efret]').forEach(function (e) {
          e.addEventListener('input', contaEfRet);
        });
        if (U.el('ef-valor')) U.el('ef-valor').addEventListener('input', contaEfRet);

        const mostrarForma = function () {
          const nome = U.val('ef-credor');
          const cr = D.credores.find(function (x) {
            return x.nome.toUpperCase() === nome.toUpperCase(); });
          const box = U.el('ef-barras-box');
          if (!cr) {
            U.el('ef-forma').innerHTML = nome
              ? '<span class="sub">Fornecedor novo — é cadastrado ao efetivar, mas sem forma de ' +
                'pagamento o título nasce travado. Complete em Cadastros › Fornecedores depois.</span>'
              : '';
            box.style.display = 'none';
            return;
          }
          const f = S.formaDoCredor(cr.id);
          if (!f) {
            U.el('ef-forma').innerHTML = '<span class="erro">' + U.esc(cr.nome) +
              ' está sem forma de pagamento no cadastro: o título vai nascer travado. ' +
              'Configure em Cadastros › Fornecedores.</span>';
            box.style.display = 'none';
            return;
          }
          const precisaBarras = f.codigo === 'boleto' || f.codigo === 'guia';
          box.style.display = precisaBarras ? '' : 'none';
          U.el('ef-forma').innerHTML = 'Forma de pagamento: <b>' + U.esc(f.nome) + '</b>' +
            (f.codigo === 'pix'
              ? (cr.pix ? ' · chave ' + U.esc(cr.pix) + (cr.tipo_chave ? ' (' + U.esc(cr.tipo_chave) + ')' : '')
                        : ' <span class="erro">— sem chave PIX no cadastro</span>')
              : f.codigo === 'ted'
                ? (cr.documento ? ' · CPF/CNPJ ' + U.esc(cr.documento)
                                : ' <span class="erro">— sem CPF/CNPJ no cadastro</span>')
                : precisaBarras ? ' · informe o código de barras abaixo'
                : ' · não passa por remessa: o pagamento é confirmado na mão');
          if (precisaBarras && U.val('ef-tipo') !== 'guia') U.setVal('ef-tipo', 'boleto');
          if (!precisaBarras && U.val('ef-tipo') === 'boleto') U.setVal('ef-tipo', 'fatura');
        };
        U.el('ef-credor').addEventListener('change', mostrarForma);
        U.el('ef-credor').addEventListener('blur', mostrarForma);
        U.el('ef-novo-credor').addEventListener('click', function () {
          ERP.lancamento.abrirCadastroRapido(U.val('ef-credor'), function (id, nome) {
            U.setVal('ef-credor', nome);
          }, p.conta);
        });
        mostrarForma();

        const ler = function () {
          const bruto = U.val('ef-barras');
          if (!bruto) { lido = null; U.el('ef-info').innerHTML = ''; return; }
          const r = ERP.boleto.ler(bruto);
          if (r.erro) {
            lido = null;
            U.el('ef-info').innerHTML = '<div class="ajuda erro">' + U.esc(r.erro) + '</div>';
            return;
          }
          lido = r;
          if (r.valor > 0) U.setVal('ef-valor', U.num(r.valor));
          if (r.vencimento) U.setVal('ef-venc', r.vencimento);
          if (r.linhaDigitavel) U.setVal('ef-barras', ERP.boleto.formatar(r.linhaDigitavel));
          U.setVal('ef-tipo', r.tipo === 'arrecadacao' ? 'guia' : 'boleto');
          U.el('ef-info').innerHTML = '<div class="nf-lida">' +
            (r.tipo === 'arrecadacao' ? '<b>Guia de arrecadação</b>' : '<b>Boleto do banco ' + U.esc(r.banco) + '</b>') +
            (r.vencimento ? ' · vence ' + U.fData(r.vencimento) : '') + ' · ' + U.brl(r.valor) +
            '<div class="chave">' + U.esc(r.codigoBarras) + '</div></div>';
        };
        U.el('ef-barras').addEventListener('change', ler);
        U.el('ef-barras').addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); ler(); }   // o leitor manda Enter no fim
        });
        ERP.lancamento.atualizarCredores();
      }
    });
  }

  /* ── cancelamento ──────────────────────────────────────*/
  function abrirCancelar(id) {
    ERP.app.modal({
      titulo: 'Cancelar lançamento',
      corpo: '<div class="ajuda" style="margin-bottom:8px">Cancelar não apaga: a parcela some das somas e fica no histórico.</div>' +
             '<label>Motivo</label><textarea id="mo-motivo" placeholder="Ex.: lançado em duplicidade"></textarea>',
      acoes: [{ txt: 'Cancelar lançamento', cls: 'btn-cancelar', fn: () => {
        const r = S.cancelar(id, U.val('mo-motivo'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Lançamento cancelado.' + (r.aviso_retencao ? ' ' + r.aviso_retencao : ''), r.aviso_retencao ? 'erro' : 'ok');
        depois();
      } }]
    });
  }

  /* ── detalhe / histórico ───────────────────────────────*/
  function abrirDetalhe(id) {
    const p = S.parcela(id);
    const pagtos = S.pagamentosTodos(id);
    const evs = S.eventosDe(id);
    const conta = D.conta(p.conta) || {}, grupo = D.grupoDe(p.conta) || {};

    ERP.app.modal({
      titulo: 'Parcela ' + p.num + '/' + p.total + ' · ' + S.descricaoVisivel(p),
      corpo:
        '<div class="resumo-linha"><span>Credor</span><span class="v">' + U.esc(ERP.lancamento.nomeCredor(p.credor) || '—') + '</span></div>' +
        '<div class="resumo-linha"><span>Conta</span><span class="v">' + U.esc(naturezasTexto(p) || ((grupo.nome || '') + ' › ' + (conta.nome || '—'))) + '</span></div>' +
        '<div class="resumo-linha"><span>Título</span><span class="v">' + U.esc(p.doc || '—') + ' · ' +
          U.esc(rotTipo[p.tipo_titulo] || p.tipo_titulo || '') + '</span></div>' +
        '<div class="resumo-linha"><span>Emissão</span><span class="v">' + U.fData(p.emissao) + '</span></div>' +
        '<div class="resumo-linha"><span>Forma de pagamento</span><span class="v">' +
          U.esc((S.formaDoCredor(p.credor) || {}).nome || 'não configurada no cadastro do credor') + '</span></div>' +
        (p.codigo_barras ? '<div class="resumo-linha"><span>Código de barras</span>' +
          '<span class="v" style="font-size:11px;word-break:break-all">' + U.esc(p.codigo_barras) + '</span></div>' : '') +
        (S.impedimentos(p).length ? '<div class="ajuda">Falta para o arquivo do banco: ' +
          U.esc(S.impedimentos(p).join(' · ')) + '. Não impede aprovar.</div>' : '') +
        '<div class="resumo-linha"><span>Centro de custo</span><span class="v">' +
          (p.rateio || []).map(function (r) {
            return U.esc((D.centro(r.centro) || {}).nome || '—') + ' — ' + U.num(r.pct) + '% · ' +
                   U.brl(S.valorNoCentro(p, r.centro));
          }).join('<br>') + '</span></div>' +
        '<div class="resumo-linha"><span>Competência (DRE)</span><span class="v">' + U.fComp(p.comp) + '</span></div>' +
        '<div class="resumo-linha"><span>Vencimento (caixa previsto)</span><span class="v">' + U.fData(p.venc) + '</span></div>' +
        '<div class="resumo-linha"><span>Valor</span><span class="v">' + U.brl(p.valor) + '</span></div>' +
        '<div class="resumo-linha"><span>Saldo</span><span class="v">' + U.brl(S.saldoDe(p)) + '</span></div>' +
        (p.chave ? '<div class="resumo-linha"><span>Chave da NF</span><span class="v" style="font-size:11px;word-break:break-all">' + U.esc(p.chave) + '</span></div>' : '') +
        (S.anexoDaParcela(p) ? '<div class="resumo-linha"><span>Arquivo</span><span class="v">' + U.esc(S.anexoDaParcela(p).nome) + '</span></div>' : '') +
        (p.motivo ? '<div class="ajuda">Reprovado: ' + U.esc(p.motivo) + '</div>' : '') +
        (p.motivo_cancelamento ? '<div class="ajuda">Cancelado: ' + U.esc(p.motivo_cancelamento) + '</div>' : '') +
        composicao(p) + notaFiscal(p) +
        '<h2 style="margin-top:16px;font-size:12px">Pagamentos</h2>' +
        (pagtos.length ? '<table><tbody>' + pagtos.map(function (pg) {
          const rot = { aguardando: 'aguardando aprovação', autorizado: 'aprovado — na fila da remessa',
                        enviado: 'enviado ao banco', liquidado: 'liquidado',
                        recusado: 'recusado', cancelado: 'solicitação desfeita' };
          const cls = { aguardando: 'b-pendente', autorizado: 'b-aguardando', enviado: 'b-aguardando',
                        liquidado: 'b-pago', recusado: 'b-reprovado', cancelado: 'b-cancelado' };
          return '<tr' + (pg.estornado || pg.situacao === 'recusado' ? ' class="cancelada"' : '') + '>' +
          '<td class="mono">' + U.fData(pg.data) + '</td>' +
          '<td class="num">' + U.brl(pg.valor + pg.juros + pg.multa) + '</td>' +
          '<td>' + U.esc((D.banco(pg.banco) || {}).apelido || '—') +
            '<div class="sub">' + U.esc(pg.forma || '') +
            (pg.juros + pg.multa > 0 ? ' · juros/multa ' + U.brl(pg.juros + pg.multa) : '') + '</div>' +
            '<div><span class="badge ' + (cls[pg.situacao] || '') + '">' + (rot[pg.situacao] || pg.situacao) + '</span></div>' +
            (pg.motivo_recusa ? '<div class="sub">' + U.esc(pg.motivo_recusa) + '</div>' : '') +
            (pg.autorizado_por ? '<div class="sub">por ' + U.esc(pg.autorizado_por) + '</div>' : '') + '</td>' +
          '<td class="acoes">' + (pg.estornado ? '<span class="sub">estornado</span>'
            : pg.situacao === 'aguardando'
              ? (S.pode('aprovar')
                  ? '<button class="btn-sm btn-pagar" data-aut="' + pg.id + '">Aprovar</button>' +
                    '<button class="btn-sm btn-cancelar" data-rec="' + pg.id + '">Recusar</button>'
                  : (S.pode('pagar')
                      ? '<button class="btn-sm btn-cancelar" data-des="' + pg.id + '">Desfazer</button>'
                      : '<span class="sub">na fila da diretoria</span>'))
              : (pg.situacao === 'autorizado' || pg.situacao === 'enviado') && (S.pode('pagar') || S.pode('aprovar'))
                ? (S.pode('pagar') ? '<button class="btn-sm btn-pagar" data-liq="' + pg.id + '">Confirmar pagamento</button>' : '') +
                  '<button class="btn-sm btn-cancelar" data-volta-pg="' + pg.id + '">Voltar etapa</button>'
              : pg.situacao === 'liquidado' && S.pode('estornar')
                ? '<button class="btn-sm btn-cancelar" data-est="' + pg.id + '">Estornar</button>' : '') +
          '</td></tr>';
        }).join('') + '</tbody></table>'
          : '<div class="ajuda">Nenhum pagamento registrado.</div>') +
        '<h2 style="margin-top:16px;font-size:12px">Histórico</h2>' +
        '<ul class="historico">' + evs.map(e =>
          '<li>' + U.fDataHora(e.em) + ' · ' + U.esc(e.usuario) + ' ' + U.esc(e.acao) +
          (e.detalhe ? ' — ' + U.esc(e.detalhe) : '') + '</li>').join('') +
        '</ul>' + porQueNaoCancela(p),
      acoes: acoesDetalhe(p),
      aoAbrir: () => {
        document.querySelectorAll('[data-aut]').forEach(function (b) {
          b.addEventListener('click', function () {
            const r = S.autorizarPagamento([this.dataset.aut]);
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); ERP.app.aviso('Pagamento autorizado.', 'ok'); depois();
          });
        });
        document.querySelectorAll('[data-rec]').forEach(function (b) {
          b.addEventListener('click', function () { abrirRecusarPagamento(this.dataset.rec); });
        });
        document.querySelectorAll('[data-des]').forEach(function (b) {
          b.addEventListener('click', function () {
            const r = S.cancelarSolicitacao(this.dataset.des);
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); ERP.app.aviso('Solicitação desfeita.', 'ok'); depois();
          });
        });
        // pagamento fora do arquivo bancário (débito em conta, dinheiro, boleto)
        document.querySelectorAll('[data-liq]').forEach(function (b) {
          b.addEventListener('click', function () {
            const r = S.liquidar(this.dataset.liq, { data: U.hoje() });
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); ERP.app.aviso('Pagamento confirmado — baixa registrada.', 'ok'); depois();
          });
        });
        document.querySelectorAll('[data-volta-pg]').forEach(function (b) {
          b.addEventListener('click', function () { abrirVoltarPagamento(this.dataset.voltaPg, depois); });
        });
        document.querySelectorAll('[data-est]').forEach(b => b.addEventListener('click', function () {
          const motivo = prompt('Motivo do estorno:');
          if (!motivo) return;
          const r = S.estornar(this.dataset.est, motivo);
          if (ERP.app.erroDoRetorno(r)) return;
          ERP.app.fecharModal(); ERP.app.aviso('Pagamento estornado.', 'ok'); depois();
        }));
      }
    });
  }

  /* De onde saiu o valor: cada setor + tipo do fechamento.
     É o que permite agrupar o pagamento por médico sem perder rastro. */
  function composicao(p) {
    const itens = p.itens || [];
    if (!itens.length) return '';
    const hhmm = function (m) { return Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : ''); };
    const soma = itens.reduce(function (s, i) { return s + i.valor; }, 0);
    const dif = Math.round((p.valor - soma) * 100) / 100;
    return '<h2 style="margin-top:16px;font-size:12px">Composição do valor</h2>' +
      '<table><thead><tr><th>Setor</th><th>Tipo</th><th class="num">Plantões</th>' +
      '<th class="num">Horas</th><th class="num">Valor</th></tr></thead><tbody>' +
      itens.map(function (i) {
        return '<tr><td>' + U.esc(i.setor) + '</td><td>' + U.esc(i.tipo) + '</td>' +
          '<td class="num">' + i.qtd + '</td><td class="num">' + hhmm(i.minutos) + '</td>' +
          '<td class="num">' + U.brl(i.valor) + '</td></tr>';
      }).join('') +
      '<tr class="total"><td colspan="2">Total</td>' +
      '<td class="num">' + itens.reduce(function (s, i) { return s + i.qtd; }, 0) + '</td>' +
      '<td class="num">' + hhmm(itens.reduce(function (s, i) { return s + i.minutos; }, 0)) + '</td>' +
      '<td class="num">' + U.brl(soma) + '</td></tr></tbody></table>' +
      (Math.abs(dif) > 0.004 ? '<div class="ajuda erro">A composição difere ' + U.brl(dif) + ' do valor da parcela.</div>' : '');
  }

  /* O que veio do XML da nota: retenções e itens. As retenções explicam
     a diferença entre o valor do título e o que sai do caixa. */
  function notaFiscal(p) {
    const ret = p.retencoes || [], itens = p.nf_itens || [];
    if (!ret.length && !itens.length) return '';
    let html = '';
    if (ret.length) {
      /* Quem monta a conta é o store: ele sabe o bruto da nota, que
         fica gravado no título. A tela só desenha. */
      const nf = S.notaDaParcela(p.id) || {};
      html += '<h2 style="margin-top:16px;font-size:12px">Retenções da nota</h2>' +
        '<table><tbody>' +
        (nf.bruto_conhecido
          ? '<tr><td>Valor da nota (bruto)</td><td class="num">' + U.brl(nf.bruto) + '</td></tr>' : '') +
        ret.map(function (r) {
          return '<tr><td>' + U.esc(r.tributo) + '</td><td class="num">− ' + U.brl(r.valor) + '</td></tr>';
        }).join('') +
        '<tr class="total"><td>Total retido</td><td class="num">− ' + U.brl(nf.retido) + '</td></tr>' +
        '<tr class="total"><td>Líquido a pagar' +
          (nf.parcelas > 1 ? ' (em ' + nf.parcelas + ' parcelas)' : '') +
          '</td><td class="num">' + U.brl(nf.liquido) + '</td></tr>' +
        (nf.parcelas > 1
          ? '<tr><td>Esta parcela</td><td class="num">' + U.brl(nf.valor_desta) + '</td></tr>' : '') +
        '</tbody></table>' +
        (nf.bruto_conhecido === false
          ? '<div class="ajuda">O valor bruto da nota não foi informado no lançamento, então não dá ' +
            'para mostrar a conta inteira — só as retenções. Informe o bruto ao editar o título e ' +
            'esta tela passa a fechar sozinha.</div>'
          : nf.fecha === false
            ? '<div class="ajuda erro">Bruto menos retenções não bate com o que foi parcelado. ' +
              'Alguma coisa foi editada depois do lançamento — confira antes de pagar.</div>'
            : '<div class="ajuda">A retenção é informação da nota: quem recolhe é a empresa, em guia ' +
              'própria. O líquido acima é o que está no contas a pagar e o que sai do caixa.</div>');
    }
    if (itens.length) {
      html += '<h2 style="margin-top:16px;font-size:12px">Itens da nota</h2>' +
        '<table><tbody>' + itens.map(function (i) {
          return '<tr><td>' + U.esc(i.descricao) + (i.ncm ? '<div class="sub">NCM ' + U.esc(i.ncm) +
            (i.cfop ? ' · CFOP ' + U.esc(i.cfop) : '') + '</div>' : '') + '</td>' +
            '<td class="num">' + i.qtd + ' ' + U.esc(i.unidade || '') + '</td>' +
            '<td class="num">' + U.brl(i.valor) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    return html;
  }

  /* POR QUE O BOTÃO DE CANCELAR NÃO ESTÁ AQUI.

     Ele vivia escondido: quando não aparecia, não havia como
     saber se o lançamento não podia ser cancelado, se faltava
     permissão, ou se o botão estava em outro lugar. Botão ausente
     e ação impossível ficavam idênticos na tela — e a diferença
     entre as duas coisas é justamente o que a pessoa precisa
     saber para resolver.

     Agora, quando o botão não aparece, a tela diz o motivo e o
     que fazer. */
  function porQueNaoCancela(p) {
    if (p.status === 'cancelado') {
      return '<div class="ajuda">Este lançamento já foi cancelado' +
        (p.cancelado_por ? ' por ' + U.esc(p.cancelado_por) : '') +
        (p.motivo_cancelamento ? ' — ' + U.esc(p.motivo_cancelamento) : '') + '.</div>';
    }
    if (S.pagamentosDe(p.id).length) {
      return '<div class="ajuda">Para cancelar este lançamento é preciso <b>estornar o pagamento</b> ' +
        'primeiro, no quadro de pagamentos acima. Cancelar um título que já teve saída do banco ' +
        'deixaria o extrato com um pagamento sem título do outro lado.</div>';
    }
    if (S.emCursoDe(p.id).length) {
      return '<div class="ajuda">Há um pagamento em andamento. Desfaça ou recuse a solicitação ' +
        'antes de cancelar.</div>';
    }
    if (!S.pode('cancelar')) {
      const perfil = (S.perfilAtual() || {}).nome || '';
      return '<div class="ajuda">Seu perfil' + (perfil ? ' (' + U.esc(perfil) + ')' : '') +
        ' não cancela lançamento — quem cancela é a Diretoria, o Sócio ou a Administração. ' +
        'A permissão chama-se "Cancelar parcela" e é concedida em Administração › Perfis.</div>';
    }
    return '';
  }

  function acoesDetalhe(p) {
    const a = [];
    if (p.status === 'cancelado') return a;
    if (p.status === 'aguardando' && S.pode('aprovar')) {
      a.push({ txt: 'Aprovar pagamento', cls: 'btn-pagar', fn: () => { ERP.app.fecharModal(); autorizarUm(p.id); } });
    } else if (p.status !== 'pago' && p.status !== 'aguardando' &&
               p.status !== 'autorizado' && p.status !== 'enviado' && S.pode('pagar')) {
      a.push({ txt: 'Solicitar pagamento', cls: 'btn-pagar', fn: () => abrirBaixa(p.id) });
    }
    if (S.pode('cancelar') && !S.pagamentosDe(p.id).length) {
      a.push({ txt: 'Cancelar lançamento', cls: 'btn-cancelar', fn: () => abrirCancelar(p.id) });
    }
    /* v274: excluir o título inteiro (lançado em dobro, por engano). */
    if (p.titulo_id && S.podeExcluirTitulo(p.titulo_id).ok) {
      a.push({ txt: 'Excluir título', cls: 'btn-cancelar', fn: () => abrirExcluirTitulo(p.titulo_id) });
    }
    return a;
  }

  /* v275: botão "Editar o lançamento inteiro" (dentro do modal de edição) */
  document.addEventListener('click', function (e) {
    const b = e.target && e.target.closest && e.target.closest('#ed-inteiro');
    if (!b) return;
    ERP.app.fecharModal();
    ERP.lancamento.editarTitulo(b.dataset.tit);
  });

  function abrirExcluirTitulo(tituloId) {
    const c = S.podeExcluirTitulo(tituloId);
    if (ERP.app.erroDoRetorno(c)) return;
    const t = c.titulo;
    const total = c.parcelas.reduce(function (a, p) { return a + (p.valor || 0); }, 0);
    ERP.app.modal({
      titulo: 'Excluir título',
      fecharTxt: 'Voltar',
      corpo: '<div class="aviso-linha erro">O título some do sistema com todas as parcelas — não fica como cancelado. ' +
          'Use para lançamento feito em dobro ou por engano. A exclusão fica registrada na trilha.</div>' +
        '<div class="resumo-linha"><span>Fornecedor</span><span class="v">' + U.esc(ERP.lancamento.nomeCredor(t.credor) || '—') + '</span></div>' +
        '<div class="resumo-linha"><span>Documento</span><span class="v">' + U.esc(t.doc || '—') + '</span></div>' +
        '<div class="resumo-linha"><span>Descrição</span><span class="v">' + U.esc(t.descricao || '') + '</span></div>' +
        '<div class="resumo-linha"><span>Parcelas</span><span class="v">' + c.parcelas.length + ' · ' + U.brl(total) + '</span></div>' +
        '<table style="margin-top:6px"><tbody>' + c.parcelas.map(function (p) {
          return '<tr><td>' + p.num + '/' + p.total + '</td><td class="mono">' + U.fData(p.venc) + '</td><td class="num">' + U.brl(p.valor) +
            '</td><td>' + U.esc(p.status) + '</td></tr>'; }).join('') + '</tbody></table>' +
        '<label for="ex-tit-motivo">Justificativa *</label><input id="ex-tit-motivo" placeholder="ex.: NF lançada em dobro — fica a parcelada">' +
        '<div class="ajuda">Fica na Trilha de auditoria (Administração), com quem excluiu, quando e tudo o que o título tinha.</div>',
      acoes: [{ txt: 'Excluir título', cls: 'btn-cancelar', fn: function () {
        const r = S.excluirTitulo(tituloId, U.val('ex-tit-motivo'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        render(); ERP.app.atualizarContadores();
        ERP.app.aviso('Título excluído (' + r.n + ' parcela(s)).', 'ok');
      } }]
    });
  }

  /* Exportação do contas a pagar, tirada do DADO e não da tela.

     A versão raspada perdia justamente o que se usa numa planilha:
     centro de custo, natureza, competência e CNPJ não são colunas da
     tela, e o que ia era o texto formatado, que não soma. Aqui sai o
     filtro inteiro — não só a página visível —, com número como número
     e uma linha por rateio quando a parcela é dividida entre centros. */
  /* Uma extração só, três formatos (Excel, PDF e CSV) — o menu de
     exportação decide. Uma linha por centro do rateio, pra bater com a
     DRE de quem recebe o arquivo. */
  function colunasExportacao() {
    const hoje = U.hoje();
    /* Os pagamentos da parcela, somados uma vez por linha. */
    const memo = {};
    const pagos = function (l) {
      if (memo[l.p.id]) return memo[l.p.id];
      const pgs = S.pagamentosDe(l.p.id);
      const soma = k => pgs.reduce(function (t, g) { return t + (Number(g[k]) || 0); }, 0);
      const juros = soma('juros') + soma('multa');
      const ultima = pgs.map(function (g) { return g.data || ''; }).filter(Boolean).sort().slice(-1)[0] || l.p.pago_em || '';
      const unicos = a => a.filter(function (x, i) { return x && a.indexOf(x) === i; }).join(' + ');
      const f = S.formaDoCredor(l.p.credor);
      memo[l.p.id] = {
        juros: juros, desconto: soma('desconto'), saiu: soma('valor') + juros, data: ultima,
        banco: unicos(pgs.map(function (g) { return (D.banco(g.banco) || {}).apelido || ''; })),
        forma: unicos(pgs.map(function (g) { return g.forma || ''; })) || (pgs.length && f ? (f.nome || f.codigo || '') : '')
      };
      return memo[l.p.id];
    };
    const parte = (l, v) => Math.round((Number(v) || 0) * (l.rt.pct || 100)) / 100;
    return [
      { titulo: 'Documento', largura: 16, valor: l => l.p.doc || '' },
      { titulo: 'Descrição', largura: 40, valor: l => S.descricaoVisivel(l.p) },
      { titulo: 'Fornecedor', largura: 28, valor: l => S.nomeCredorVisivel(l.p, (D.credor(l.p.credor) || {}).nome || '') },
      /* Título de folha sai sem o CPF: o nome e a descrição já são
         mascarados, mas a coluna de documento imprimia o CPF em claro
         na mesma linha do valor — que é exatamente o par que o sigilo
         salarial existe para esconder. */
      { pdf: false, titulo: 'CNPJ/CPF', largura: 18, valor: l => {
        if (S.tituloSigiloso(l.p)) return '';
        const c = D.credor(l.p.credor) || {}; return c.documento ? U.cnpj(c.documento) : ''; } },
      { pdf: false, titulo: 'Tipo', largura: 12, valor: l => l.p.tipo_titulo || '' },
      { titulo: 'Natureza', largura: 30, valor: l => naturezasTexto(l.p) || (D.conta(l.p.conta) || {}).nome || '' },
      { pdf: false, titulo: 'Conta', largura: 10, valor: l => (l.p.contas_rateio && l.p.contas_rateio.length > 1)
          ? l.p.contas_rateio.map(x => x.conta).join('+') : (l.p.conta || '') },
      { titulo: 'Centro de custo', largura: 22, valor: l => (D.centro(l.rt.centro) || {}).curto || '' },
      { pdf: false, titulo: 'Projeto', largura: 22, valor: l => (D.centro(l.rt.centro) || {}).unidade || '' },
      { titulo: 'Competência', largura: 12, valor: l => l.p.comp ? U.fComp(l.p.comp) : '' },
      { pdf: false, titulo: 'Parcela', largura: 9, valor: l => l.p.num + '/' + (l.p.total || 1) },
      /* De onde e como saiu o dinheiro — o que se procura no extrato. */
      { pdf: false, titulo: 'Forma PG', largura: 16, valor: l => pagos(l).forma },
      { pdf: false, titulo: 'Banco', largura: 22, valor: l => pagos(l).banco },
      { titulo: 'Situação', largura: 14, valor: l => l.p.status || '' },
      { pdf: false, titulo: 'Aprovação', largura: 12, valor: l => l.p.aprovacao || '' },
      { pdf: false, titulo: 'NF', largura: 14, valor: l => l.p.arquivo ? 'arquivo anexado'
          : l.p.doc ? 'nº informado' : (l.p.sem_nf ? 'sem NF' : '—') },
      /* AS DATAS JUNTAS, LOGO ANTES DOS VALORES (v191): vencimento e
         pagamento lado a lado, que é como se confere atraso e juros.
         A emissão saiu — não é data de caixa. */
      { titulo: 'Vencimento', largura: 12, tipo: 'data', valor: l => U.fData(l.p.venc) },
      { titulo: 'Data do PG', largura: 12, tipo: 'data', valor: l => pagos(l).data ? U.fData(pagos(l).data) : '' },
      /* OS TRÊS VALORES, sempre. "Pago" era o que abateu o título —
         o boleto de 221,00 pago com juros por 225,56 saía 221,00, e o
         arquivo não batia com o extrato nem dizia quanto foi de
         encargo. Agora: o título, os juros/multa, o desconto e o que
         saiu do banco. Em título rateado, tudo na proporção do centro
         da linha — somar a coluna dá o total, sem dobrar. */
      { titulo: 'Valor do título', largura: 15, tipo: 'numero', valor: l => parte(l, l.p.valor) },
      { titulo: 'Juros/multa', largura: 13, tipo: 'numero', valor: l => parte(l, pagos(l).juros) },
      { pdf: false, titulo: 'Desconto', largura: 13, tipo: 'numero', valor: l => parte(l, pagos(l).desconto) },
      { titulo: 'Valor pago', largura: 15, tipo: 'numero', valor: l => parte(l, pagos(l).saiu) },
      { titulo: 'Saldo', largura: 13, tipo: 'numero', valor: l => parte(l, S.saldoDe(l.p)) },
      { pdf: false, titulo: '% do rateio', largura: 11, tipo: 'numero', valor: l => l.rt.pct },
      { pdf: false, titulo: 'Valor cheio do título', largura: 15, tipo: 'numero', valor: l => l.p.valor },
      /* Paga: quantos dias depois do vencimento saiu. Aberta: quantos
         dias já passou até hoje. */
      { titulo: 'Dias de atraso', largura: 12, tipo: 'numero', valor: l => {
          const d = pagos(l).data;
          if (l.p.status === 'pago' && d) return d > l.p.venc ? U.diasEntre(l.p.venc, d) : 0;
          return (l.p.status === 'aberto' || l.p.status === 'parcial') && l.p.venc < hoje
            ? U.diasEntre(l.p.venc, hoje) : 0; } }
    ];
  }

  function exportar() {
    const lista = listarFiltrado();
    if (!lista.length) return ERP.app.aviso('Nada para exportar com esses filtros.', 'erro');
    const linhas = [];
    lista.forEach(function (p) {
      const rateio = (p.rateio && p.rateio.length) ? p.rateio : [{ centro: p.centro, pct: 100 }];
      rateio.forEach(function (rt) { linhas.push({ p: p, rt: rt }); });
    });
    ERP.exportar.abrir({
      nome: abaContas === 'pagas' ? 'contas-pagas' : 'contas-a-pagar',
      titulo: abaContas === 'pagas' ? 'Contas pagas' : 'Contas a pagar',
      colunas: colunasExportacao(), linhas: linhas
    });
  }

  function depois() { ERP.app.atualizar(); }

  // usado pela sub-aba "Sem anexo" e pela tela de aprovação — sempre
  // parte de "A pagar": um atalho de pendência não deve herdar a aba
  // "Pagas" se foi essa a última usada.
  /* `aba` decide em qual das duas listas o atalho cai. O alerta de
     "pago sem NF" precisa da aba PAGAS: forçar sempre "a pagar" fazia o
     atalho abrir a lista de vencidos filtrada por NF, que não tem
     nenhum dos títulos do alerta. */
  function preFiltrar(campos, aba) {
    estadoDaAba(aba || 'apagar');
    Object.keys(campos).forEach(function (id) { U.setVal(id, campos[id]); });
    render();
  }

  /* Chamado pelo menu: "Pago" é esta mesma tela na aba das pagas. */
  function abrirAba(aba) { estadoDaAba(aba); render(); }

  /* A produtividade abre a MESMA janela de nota fiscal, em vez de
     ter uma cópia sua. Duas janelas para o mesmo ato acabariam
     divergindo — e é nesta que a sugestão de retenção mora. */
  /* ── v309: importar contas a pagar de uma planilha ──────────
     Lê a aba "Títulos a lançar" (o modelo que a prévia da importação do
     TOTVS gera), mostra o que vai entrar e só lança quando TODAS as
     linhas estão certas. Quem decide fornecedor, natureza, centro e
     empresa é a planilha — corrigida lá, não aqui —, e a conferência
     é a mesma do store, que recusa o lote inteiro se uma linha falhar.

     Fornecedor e empresa vêm pelo CÓDIGO (as colunas técnicas no fim
     da planilha): nome de fornecedor varia de grafia, código não. O
     centro vem pelo NOME, porque é o campo que a pessoa corrige à mão
     na planilha; o código é só a reserva. */
  function chaveCab(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function lerLinhaImportacao(row, i) {
    const k = {};
    Object.keys(row).forEach(function (h) { k[chaveCab(h)] = row[h]; });
    const txt = v => String(v === undefined || v === null ? '' : v).trim();
    const iso = function (v) {
      if (v instanceof Date && !isNaN(v)) {
        return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
      }
      /* Data do Excel chega como número de série (dias desde
         30/12/1899). Convertida em UTC: pelo fuso local, 25/11 virava
         24/11 — o mesmo dia a menos que o leitor com `cellDates`
         produzia. */
      if (typeof v === 'number' && v > 20000 && v < 80000) {
        const d = new Date((Math.round(v) - 25569) * 86400000);
        return d.toISOString().slice(0, 10);
      }
      const m = txt(v).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (m) return m[3] + '-' + m[2] + '-' + m[1];
      return txt(v).slice(0, 10);
    };
    const comp = function (v) {
      if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0');
      const s2 = txt(v);
      let m = s2.match(/^(\d{1,2})\/(\d{4})$/);
      if (m) return m[2] + '-' + m[1].padStart(2, '0');
      m = s2.match(/^(\d{4})-(\d{2})/);
      return m ? m[1] + '-' + m[2] : s2;
    };
    const valor = function (v) {
      if (typeof v === 'number') return Math.round(v * 100) / 100;
      const s2 = txt(v).replace(/[R$\s]/g, '');
      return Math.round(Number(s2.indexOf(',') >= 0 ? s2.replace(/\./g, '').replace(',', '.') : s2) * 100) / 100;
    };
    const conta = function (v) {
      /* O Excel transforma "6.10" em 6,1 quando a célula vira número. */
      if (typeof v === 'number') {
        const c = Math.round(v * 100);
        return Math.floor(c / 100) + '.' + String(c % 100).padStart(2, '0');
      }
      return txt(v);
    };
    const nomeCentro = txt(k['centro de custo']);
    const porNome = D.centros.find(function (c) { return c.nome === nomeCentro || c.curto === nomeCentro; });
    const codCr = txt(k['codigo fornecedor']);
    const nomeCr = txt(k['fornecedor no erp']);
    const cr = (codCr && D.credor(codCr)) ||
      D.credores.find(function (c) { return c.nome === nomeCr; });
    const codEmp = txt(k['codigo empresa']);
    const nomeEmp = txt(k['empresa']);
    const emp = D.empresas.find(function (e) { return e.id === codEmp; }) ||
      D.empresas.find(function (e) { return e.apelido === nomeEmp; });
    return {
      linha: txt(k['linha totvs']) || (i + 2),
      credor: cr ? cr.id : '', credor_nome: nomeCr,
      empresa: emp ? emp.id : '', empresa_nome: nomeEmp,
      documento: txt(k['documento']),
      descricao: txt(k['descricao']),
      comp: comp(k['competencia']),
      venc: iso(k['vencimento']),
      valor: valor(k['valor']),
      conta: conta(k['natureza']),
      centro: porNome ? porNome.id : txt(k['codigo centro']),
      centro_nome: nomeCentro
    };
  }
  function importarPlanilha() {
    if (!S.pode('lancar')) return ERP.app.aviso('Seu perfil não lança contas a pagar.', 'erro');
    let linhas = [];
    const desenhar = function (erros) {
      const porLinha = {};
      (erros || []).forEach(function (e) { (porLinha[e.linha] = porLinha[e.linha] || []).push(e.erro); });
      const total = linhas.reduce(function (a, l) { return a + (Number(l.valor) || 0); }, 0);
      const ruins = Object.keys(porLinha).length;
      U.el('imp-saida').innerHTML =
        '<div class="ajuda" style="margin:10px 0">' + linhas.length + ' título(s) · ' + U.brl(total) +
          (ruins ? ' · <b style="color:var(--red,#962d22)">' + ruins + ' linha(s) com problema — corrija na planilha e escolha o arquivo de novo</b>'
                 : ' · tudo conferido') + '</div>' +
        '<div style="max-height:52vh;overflow:auto"><table class="rel"><thead><tr>' +
          '<th>Linha</th><th>Fornecedor</th><th>Documento</th><th>Comp.</th><th>Vencimento</th>' +
          '<th class="num">Valor</th><th>Natureza</th><th>Centro de custo</th><th>Empresa</th><th>Conferência</th>' +
        '</tr></thead><tbody>' +
        linhas.map(function (l) {
          const e = porLinha[l.linha];
          return '<tr' + (e ? ' style="background:var(--red-bg,#f8edeb)"' : '') + '>' +
            '<td>' + U.esc(l.linha) + '</td>' +
            '<td>' + U.esc(l.credor ? (D.credor(l.credor) || {}).nome : l.credor_nome) + '</td>' +
            '<td>' + U.esc(l.documento || 'sem NF') + '</td>' +
            '<td>' + U.esc(/^\d{4}-\d{2}$/.test(l.comp) ? U.fComp(l.comp) : l.comp) + '</td>' +
            '<td>' + U.esc(/^\d{4}-\d{2}-\d{2}$/.test(l.venc) ? U.fData(l.venc) : l.venc) + '</td>' +
            '<td class="num">' + U.num(l.valor) + '</td>' +
            '<td>' + U.esc(l.conta) + '</td>' +
            '<td>' + U.esc(l.centro_nome || ((D.centro(l.centro) || {}).nome) || '') + '</td>' +
            '<td>' + U.esc(l.empresa ? (D.empresas.find(function (x) { return x.id === l.empresa; }) || {}).apelido : l.empresa_nome) + '</td>' +
            '<td>' + (e ? U.esc(e.join('; ')) : 'ok') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      const b = U.el('imp-lancar');
      if (b) {
        b.disabled = !linhas.length || !!ruins;
        b.textContent = linhas.length ? 'Lançar ' + linhas.length + ' título(s) — ' + U.brl(total) : 'Lançar';
      }
    };
    ERP.app.modal({
      titulo: 'Importar contas a pagar de planilha',
      largo: true,
      corpo: '<div class="ajuda">Use o modelo da prévia de importação (aba <b>Títulos a lançar</b>). ' +
        'Cada linha vira um título em aberto, com uma parcela. Se alguma linha tiver problema, nada é lançado.</div>' +
        '<input type="file" id="imp-arq" accept=".xlsx,.xls" aria-label="Planilha de contas a pagar" style="margin-top:10px">' +
        '<div id="imp-saida"></div>',
      acoes: [{ txt: 'Lançar', cls: 'btn-aprovar', fn: function () {
        const b = U.el('imp-lancar'); if (b) b.disabled = true;
        const r = S.importarTitulosLote(linhas);
        if (r.erro) { desenhar(r.erros || []); return ERP.app.aviso(r.erro, 'erro'); }
        ERP.app.fecharModal();
        render();
        ERP.app.aviso(r.lancados + ' título(s) lançado(s).' +
          (r.falhas.length ? ' Não entraram ' + r.falhas.length + ': ' +
            r.falhas.map(function (f) { return 'linha ' + f.linha + ' (' + f.erro + ')'; }).join('; ') : ''),
          r.falhas.length ? 'erro' : 'ok');
      } }],
      aposAbrir: function () {
        const rod = document.querySelector('#modal-fundo .rodape .btn-aprovar');
        if (rod) { rod.id = 'imp-lancar'; rod.disabled = true; }
        U.el('imp-arq').addEventListener('change', function () {
          const f = this.files && this.files[0];
          if (!f) return;
          const leitor = new FileReader();
          leitor.onload = function () {
            try {
              const wb = XLSX.read(new Uint8Array(leitor.result), { type: 'array' });
              const nome = wb.SheetNames.find(function (n) { return chaveCab(n) === 'titulos a lancar'; }) || wb.SheetNames[0];
              const rows = XLSX.utils.sheet_to_json(wb.Sheets[nome], { defval: '' })
                .filter(function (r) {
                  const k = {}; Object.keys(r).forEach(function (h) { k[chaveCab(h)] = r[h]; });
                  return String(k['fornecedor no erp'] || '').trim() !== '';
                });
              linhas = rows.map(lerLinhaImportacao);
              desenhar(S.conferirImportacaoTitulos(linhas));
            } catch (e) {
              linhas = [];
              U.el('imp-saida').innerHTML = '<div class="dif">Não consegui ler a planilha: ' + U.esc(e.message) + '</div>';
            }
          };
          leitor.readAsArrayBuffer(f);
        });
      }
    });
  }

  /* ── v314: DISCRIMINAR A RETENÇÃO NA HORA DE PAGAR ─────────────
     A NF veio com retenção que o sistema não reconheceu, e quem
     lançou registrou só o total. O valor do médico/fornecedor já está
     certo; aqui se diz quanto é de cada imposto, para cada parte cair
     na guia certa. Tem de fechar no centavo com o total. */
  function abrirDiscriminar(pid, depois) {
    const p = S.parcela(pid);
    if (!p) return;
    const total = S.retencaoADiscriminar(p);
    const TR = S.TRIBUTOS_DISCRIMINAVEIS;
    const anexo = S.anexoDaParcela(p);
    ERP.app.modal({
      titulo: 'Discriminar a retenção · ' + U.esc(ERP.lancamento.nomeCredor(p.credor) || ''),
      corpo: '<p>A nota tem <b>' + U.brl(total) + '</b> retidos, lançados sem dizer de qual imposto. ' +
          'Distribua por tributo (confira na NF). O valor a pagar não muda: ' + U.brl(p.valor) + '.</p>' +
        (anexo && !anexo.so_nome ? '<button class="btn-sm" id="dr-ver-nf">Abrir a NF</button>' : '') +
        '<div class="row3" style="margin-top:8px">' + TR.map(function (t) {
          return '<div><label for="dr-' + t + '">' + t + '</label><input class="num" id="dr-' + t + '" inputmode="decimal" placeholder="0,00"></div>';
        }).join('') + '</div>' +
        '<div class="ajuda" id="dr-soma" style="margin-top:6px"></div>',
      acoes: [{ txt: depois ? 'Discriminar e seguir para o pagamento' : 'Discriminar', cls: 'btn-aprovar', fn: function () {
        const lista = TR.map(function (t) { return { tributo: t, valor: U.parseValor(U.val('dr-' + t) || '0') || 0 }; });
        const r = S.discriminarRetencao(pid, lista);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        render();
        ERP.app.aviso('Retenção discriminada: ' + r.retencoes.map(function (x) { return x.tributo + ' ' + U.brl(x.valor); }).join(', ') + '.', 'ok');
        if (typeof depois === 'function') depois();
      } }],
      aposAbrir: function () {
        const soma = function () {
          const s2 = Math.round(TR.reduce(function (a, t) { return a + (U.parseValor(U.val('dr-' + t) || '0') || 0); }, 0) * 100) / 100;
          const falta = Math.round((total - s2) * 100) / 100;
          U.el('dr-soma').innerHTML = 'Distribuído ' + U.brl(s2) + ' de ' + U.brl(total) +
            (Math.abs(falta) > 0.004 ? ' · <b style="color:var(--red,#962d22)">' + (falta > 0 ? 'faltam ' : 'passou ') + U.brl(Math.abs(falta)) + '</b>' : ' · fechado');
        };
        TR.forEach(function (t) { U.el('dr-' + t).addEventListener('input', soma); });
        soma();
        if (U.el('dr-ver-nf')) U.el('dr-ver-nf').addEventListener('click', function () { verNota(p); });
      }
    });
  }

  /* ── v315: BAIXA MANUAL ──────────────────────────────────────
     Pagamento que já saiu fora do sistema: escolhe a conta e o dia, e
     o título fica pago. Um título: dá para ajustar valor, juros e
     multa. Vários: cada um pelo saldo, todos na mesma conta e dia. */
  const baixavelManual = p => p && ['pago', 'previsto', 'cancelado', 'substituido'].indexOf(p.status) < 0 &&
    !S.emCursoDe(p.id).length;
  function abrirBaixaManual(ids, antes) {
    const ps = ids.map(function (id) { return S.parcela(id); }).filter(Boolean);
    if (!ps.length) return;
    const um = ps.length === 1 ? ps[0] : null;
    const ant = antes || {};
    const total = ps.reduce(function (a, p) { return a + S.saldoDe(p); }, 0);
    const aDisc = ps.filter(function (p) { return S.retencaoADiscriminar(p) > 0.004; });
    ERP.app.modal({
      titulo: um ? 'Baixa manual' : 'Baixa manual de ' + ps.length + ' títulos',
      corpo:
        '<div class="ajuda" style="margin:0 0 10px">Para pagamento que <b>já saiu</b> fora do sistema (conta que só o sócio acessa, ' +
          'extrato que não se importa). Não passa pela autorização nem pela remessa: o título fica <b>pago</b> na data e conta informadas.</div>' +
        (um
          ? '<div class="resumo-linha"><span>' + U.esc(ERP.lancamento.nomeCredor(um.credor) || '') + ' — ' + U.esc(S.descricaoVisivel(um)) +
              '</span><span class="v">' + U.brl(S.saldoDe(um)) + '</span></div>'
          : '<div class="resumo-linha"><span>' + ps.length + ' título(s), cada um pelo saldo</span><span class="v">' + U.brl(total) + '</span></div>') +
        (aDisc.length ? '<div class="aviso" style="margin:8px 0">' + aDisc.length + ' título(s) com retenção a discriminar — ' +
          'esses não entram: discrimine a retenção antes.</div>' : '') +
        '<div class="row2"><div><label for="bm-data">Pago em</label><input type="date" id="bm-data" max="' + U.hoje() + '" value="' +
          (ant.data || U.hoje()) + '"></div>' +
        '<div><label for="bm-banco">Saiu da conta</label><select id="bm-banco"><option value="">— escolha a conta —</option>' +
          D.bancos.filter(function (b) { return b.ativo !== false || b.id === ant.banco; }).map(function (b) {
            return '<option value="' + b.id + '"' + (ant.banco === b.id ? ' selected' : '') + '>' + U.esc(b.apelido) +
              (b.empresa ? ' · ' + U.esc((D.empresaPor(b.empresa) || {}).apelido || '') : '') + '</option>';
          }).join('') + '</select></div></div>' +
        (um
          ? '<div class="row3"><div><label for="bm-valor">Valor pago (principal)</label><input id="bm-valor" class="num" inputmode="decimal" value="' +
              U.num(ant.valor !== undefined ? ant.valor : S.saldoDe(um)) + '"></div>' +
            '<div><label for="bm-juros">Juros</label><input id="bm-juros" class="num" inputmode="decimal" value="' + U.num(ant.juros || 0) + '"></div>' +
            '<div><label for="bm-multa">Multa</label><input id="bm-multa" class="num" inputmode="decimal" value="' + U.num(ant.multa || 0) + '"></div></div>'
          : '') +
        '<label for="bm-obs">Observação</label><input id="bm-obs" placeholder="opcional — ex.: pago pelo sócio no app do banco" value="' +
          U.esc(ant.obs || '') + '">',
      acoes: [{ txt: 'Dar baixa', cls: 'btn-pagar', fn: function () {
        const dados = { data: U.val('bm-data'), banco: U.val('bm-banco'), obs: U.val('bm-obs') };
        if (!dados.banco) return ERP.app.aviso('Escolha de qual conta saiu o pagamento.', 'erro');
        if (um) {
          dados.valor = U.parseValor(U.val('bm-valor'));
          dados.juros = U.parseValor(U.val('bm-juros'));
          dados.multa = U.parseValor(U.val('bm-multa'));
          const r = S.baixaManual(um.id, dados);
          if (r.erro && r.cruzamento) {
            const cz = r.cruzamento || {};
            return ERP.app.modal({
              titulo: 'Pagamento entre empresas do grupo',
              fecharTxt: 'Cancelar a baixa',
              corpo: '<div class="ajuda">A nota está em nome da <b>' + U.esc(cz.tomadora_nome || '—') + '</b> e o pagamento saiu da conta da <b>' +
                U.esc(cz.pagadora_nome || '—') + '</b>. Confirmando, fica registrada uma conta corrente entre as duas empresas.</div>',
              acoes: [{ txt: '← Voltar e trocar a conta', cls: 'btn-sm', fn: function () { ERP.app.fecharModal(); abrirBaixaManual(ids, dados); } },
                { txt: 'Confirmar a baixa', cls: 'btn-pagar', fn: function () {
                  const r2 = S.baixaManual(um.id, Object.assign({}, dados, { confirmar_cruzamento: true }));
                  if (ERP.app.erroDoRetorno(r2)) return;
                  ERP.app.fecharModal(); render();
                  ERP.app.aviso('Baixa manual registrada — título pago em ' + U.fData(dados.data) + '.', 'ok');
                } }]
            });
          }
          if (ERP.app.erroDoRetorno(r)) return;
          ERP.app.fecharModal(); render();
          return ERP.app.aviso('Baixa manual registrada — título pago em ' + U.fData(dados.data) + '.', 'ok');
        }
        const r = S.baixaManualLote(ps.map(function (p) { return p.id; }), dados);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        selecionadas.clear();
        render();
        ERP.app.aviso(r.n + ' título(s) baixado(s) — ' + U.brl(r.valor) + '.' +
          (r.erros.length ? ' Não entraram ' + r.erros.length + ': ' + r.erros.join(' · ') : ''), r.erros.length ? 'erro' : 'ok');
      } }]
    });
  }

  return { montar, render, importarPlanilha, abrirDiscriminar, abrirBaixaManual, preFiltrar, verDetalhe: abrirDetalhe, voltarPagamento: abrirVoltarPagamento, verNota, saldoBancarioResumoHTML, abrirAba,
           abrirNF: abrirNF, editar: abrirEditar };
})();
