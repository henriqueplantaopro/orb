/* ERP · app.js — casca da aplicação: módulos, abas, sessão, modal e avisos.
   Nenhuma regra de negócio; só orquestração dos módulos. */
window.ERP = window.ERP || {};

ERP.app = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;

  /* Os cinco que você pediu + os que o fluxo de vocês pede:
     contratos e medições abrem o ciclo que termina no contas a pagar,
     cadastros centralizam credor / plano de contas / centro de custo,
     e administração guarda usuários e perfis de aprovação. */
  const MODULOS = [
    { id: 'financeiro',    nome: 'Financeiro',        txt: 'Contas a pagar e a receber, baixas, fluxo de caixa e DRE por competência.', estado: 'ativo' },
    { id: 'gerencial',     nome: 'Gerencial',         txt: 'Painel executivo, curva ABC, faturado x recebido, consumo dos contratos e fluxo de 13 semanas.', estado: 'ativo' },
    { id: 'produtividade', nome: 'Produtividade',     txt: 'Importa o fechamento do PegaPlantão e gera as contas a pagar dos médicos.', estado: 'ativo' },
    { id: 'estoque',       nome: 'Estoque',           txt: 'Materiais de consumo por projeto, saída pela farmácia e alerta de reposição.', estado: 'ativo' },
    { id: 'faturamento',   nome: 'Faturamento',       txt: 'Notas emitidas, retenções e contas a receber por projeto.', estado: 'ativo' },
    { id: 'compras',       nome: 'Compras',           txt: 'Requisição vinda do alerta de estoque, aprovação, pedido e recebimento.', estado: 'ativo' },
    { id: 'contratos',     nome: 'Contratos',         txt: 'Vigência, valor mensal por projeto, reajuste e aditivos — com alerta de vencimento.', estado: 'ativo' },
    { id: 'dp',            nome: 'Pessoal',           txt: 'Funcionários CLT, folha de pagamento, férias e rescisão.', estado: 'ativo' },
    { id: 'ativos',        nome: 'Ativos',            txt: 'Equipamentos: onde está cada um, com quem, manutenção e resultado por item.', estado: 'ativo' },
    { id: 'cadastros',     nome: 'Cadastros',         txt: 'Projetos e clientes: prazo de recebimento, retenções e produtividade.', estado: 'ativo' },
    { id: 'procedimentos', nome: 'Procedimentos',     txt: 'Cirurgias do mutirão do HGB: material consumido, repasse ao médico e resultado por cirurgia.', estado: 'ativo' },
    { id: 'habilitacao',   nome: 'Documentação',      txt: 'Cofre das certidões e documentos da empresa, com alerta de vencimento escalonado.', estado: 'ativo' },
    { id: 'administracao', nome: 'Administração',     txt: 'Usuários e perfis, alçadas de aprovação, políticas e trilha de auditoria.', estado: 'ativo' }
  ];
  const rotEstado = { ativo: 'disponível', construcao: 'em construção', planejado: 'planejado' };

  /* ── avisos ────────────────────────────────────────────*/
  let timer = null;
  /* Erro no CAMPO, não só no rodapé.

     O toast some sozinho em cinco segundos e não diz onde foi o
     problema: quem estava olhando para o formulário não vê nada. Isto
     marca o campo e escreve a mensagem embaixo dele, até a pessoa
     mexer ali de novo. */
  function erroCampo(id, msg) {
    const e = U.el(id);
    if (!e) return aviso(msg, 'erro');
    /* O alvo nem sempre é uma caixa de digitação. O rateio de
       centro de custo, por exemplo, é um bloco com vários selects
       criados na hora e sem id próprio — apontar para o BLOCO é o
       que dá para fazer, e é o suficiente: a pessoa precisa saber
       onde olhar, não qual dos selects. */
    const ehCampo = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
    const dentro = ehCampo ? null : e.querySelector('input, select, textarea');
    e.classList.add(ehCampo ? 'campo-erro' : 'bloco-erro');
    /* O RÓTULO também fica vermelho: o olho vai primeiro ao texto
       que nomeia o campo, não à caixa de digitação. */
    const rot = (e.parentNode && e.parentNode.querySelector('label')) ||
      document.querySelector('label[for="' + id + '"]');
    if (rot) rot.classList.add('campo-erro-rotulo');
    let m = document.getElementById(id + '-erro');
    if (!m) {
      m = document.createElement('div');
      m.id = id + '-erro';
      m.className = 'ajuda erro';
      e.parentNode.insertBefore(m, e.nextSibling);
    }
    m.textContent = msg;
    const limpa = function () {
      e.classList.remove('campo-erro');
      e.classList.remove('bloco-erro');
      if (rot) rot.classList.remove('campo-erro-rotulo');
      if (m && m.parentNode) m.parentNode.removeChild(m);
      e.removeEventListener('input', limpa);
      e.removeEventListener('change', limpa);
    };
    e.addEventListener('input', limpa);
    e.addEventListener('change', limpa);
    /* ROLA ATÉ O CAMPO. Num formulário de contrato, que é longo e
       rola dentro do modal, o campo em falta costuma estar fora da
       vista — e aí a pessoa vê o aviso, não acha onde está o
       problema, e tenta salvar de novo. */
    try {
      e.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (x) {
      try { e.scrollIntoView(); } catch (x2) {}
    }
    const foco = dentro || (ehCampo ? e : null);
    if (foco) {
      try { foco.focus({ preventScroll: true }); } catch (x) {
        try { foco.focus(); } catch (x2) {}
      }
    }
    aviso(msg, 'erro');
  }

  /* Recebe o retorno de uma função do sistema e, se ela disse QUAL
     campo faltou, destaca esse campo em vez de só mostrar o aviso.
     Devolve true quando havia erro, para quem chamou parar ali. */
  function erroDoRetorno(r) {
    if (!r || !r.erro) return false;
    if (r.campo) erroCampo(r.campo, r.erro);
    else aviso(r.erro, 'erro');
    return true;
  }

  function aviso(msg, tipo) {
    const t = U.el('toast');
    /* Quando o banco não está gravando, um "Lançado" sem ressalva é
       mentira útil para ninguém: quem lança olha o aviso, não a
       etiqueta no topo da tela. Então o aviso de SUCESSO carrega o
       recado junto, e em vermelho.

       Se o módulo específico está degradado mas o resto grava, o
       recado nomeia a situação em vez de dizer que nada grava. */
    const semBanco = ERP.auth && ERP.auth.configurado() &&
      ERP.persistencia && !ERP.persistencia.ligado();
    const degradadas = (ERP.persistencia && ERP.persistencia.degradadas)
      ? ERP.persistencia.degradadas() : [];
    if (tipo !== 'erro' && semBanco) {
      msg = msg + ' — ATENÇÃO: não está sendo gravado no banco, vai sumir ao recarregar.';
      tipo = 'erro';
    } else if (tipo !== 'erro' && degradadas.length) {
      msg = msg + ' (atenção: ' + degradadas.length + ' módulo(s) sem gravar nesta sessão)';
    }
    t.textContent = msg;
    t.style.background = tipo === 'erro' ? 'var(--red)' : 'var(--brand)';
    t.style.display = 'block';
    clearTimeout(timer);
    timer = setTimeout(function () { t.style.display = 'none'; }, 5000);
  }

  /* ── modal ─────────────────────────────────────────────*/
  function modal(cfg) {
    /* Fecha o anterior SEM disparar o `aoFechar` dele: abrir um
       modal por cima de outro não é o mesmo que fechá-lo, e chamar
       a volta aqui criaria um vai-e-vem sem fim. */
    /* v351: JANELA POR CIMA DE JANELA. "+ cadastrar fornecedor" (ou
       cliente, projeto…) no meio de um lançamento abria o cadastro NO
       LUGAR do lançamento: cancelar o cadastro fechava os dois e o que
       estava digitado se perdia. Com `empilhar`, a janela de baixo fica
       guardada (escondida, com tudo que foi digitado) e volta quando a
       de cima fecha — cadastrando ou cancelando. */
    const atual = U.el('modal-fundo');
    if (cfg.empilhar && atual) {
      atual.style.display = 'none';
      atual.id = 'modal-fundo-pilha-' + pilha.length;
      ['modal-x', 'modal-fechar'].forEach(function (i) {
        const b = atual.querySelector('#' + i); if (b) b.id = i + '-pilha';
      });
      pilha.push({ fundo: atual, aoFechar: aoFecharModal });
      document.removeEventListener('keydown', escFecha);
    } else {
      aoFecharModal = null;
      fecharModal(true);
    }
    aoFecharModal = cfg.aoFechar || null;
    const fundo = document.createElement('div');
    fundo.className = 'modal-fundo';
    fundo.id = 'modal-fundo';
    fundo.innerHTML =
      /* `largo` é para conteúdo que se OLHA — documento, imagem —
         e não para formulário. Formulário largo espalha campo curto
         por uma linha inteira e piora a leitura; documento estreito
         obriga a apertar os olhos. */
      '<div class="modal' + (cfg.largo ? ' modal-largo' : '') + '" role="dialog" aria-modal="true">' +
        '<div class="topo"><h3>' + U.esc(cfg.titulo) + '</h3>' +
        '<button class="btn-ghost" id="modal-x" aria-label="Fechar">✕</button></div>' +
        '<div class="corpo">' + cfg.corpo + '</div>' +
        '<div class="rodape"><button class="btn-sm" id="modal-fechar">' + U.esc(cfg.fecharTxt || 'Fechar') + '</button></div>' +
      '</div>';
    document.body.appendChild(fundo);

    const rodape = fundo.querySelector('.rodape');
    (cfg.acoes || []).forEach(function (a) {
      const b = document.createElement('button');
      b.className = a.cls || 'btn-aprovar';
      b.textContent = a.txt;
      b.addEventListener('click', a.fn);
      rodape.appendChild(b);
    });
    fundo.querySelector('#modal-x').addEventListener('click', function () { fecharModal(); });
    /* Gancho para quem precisa amarrar evento em algo DENTRO do
       modal: o conteúdo só existe no DOM a partir daqui. */
    if (typeof cfg.aposAbrir === 'function') cfg.aposAbrir();
    fundo.querySelector('#modal-fechar').addEventListener('click', function () { fecharModal(); });
    /* Só fecha se o clique COMEÇOU e TERMINOU no fundo. Sem isso,
       selecionar um texto dentro do modal e soltar o mouse fora fecha a
       janela e perde o que estava digitado. */
    let comecouNoFundo = false;
    fundo.addEventListener('mousedown', function (e) { comecouNoFundo = e.target === fundo; });
    fundo.addEventListener('click', function (e) {
      if (e.target === fundo && comecouNoFundo) fecharModal();   // (fecha só esta; a de baixo volta)
      comecouNoFundo = false;
    });
    document.addEventListener('keydown', escFecha);
    if (cfg.aoAbrir) cfg.aoAbrir();
  }
  function escFecha(e) { if (e.key === 'Escape') fecharModal(); }
  const pilha = [];   // janelas guardadas debaixo da atual (v351)
  /* `aoFechar` roda quando o modal é fechado de QUALQUER jeito — X,
     Esc, clique fora ou botão de cancelar. Serve para quem abriu um
     modal por cima de outro: o sistema tem só um, e sem isso a
     pessoa cai na lista em vez de voltar de onde veio. */
  let aoFecharModal = null;

  function fecharModal(semPilha) {
    const f = U.el('modal-fundo');
    if (f) f.remove();
    document.removeEventListener('keydown', escFecha);
    const fn = aoFecharModal;
    /* Limpa ANTES de chamar: a função costuma reabrir outro modal,
       e o dela não pode herdar este. */
    aoFecharModal = null;
    if (typeof fn === 'function') fn();
    if (semPilha === true || !pilha.length) return;
    const topo = pilha.pop();
    /* Quem fechou já reabriu a janela de baixo do seu jeito (o padrão
       antigo do rascunho): a guardada sai, para não haver duas. */
    if (U.el('modal-fundo')) { topo.fundo.remove(); return; }
    topo.fundo.id = 'modal-fundo';
    ['modal-x', 'modal-fechar'].forEach(function (i) {
      const b = topo.fundo.querySelector('#' + i + '-pilha'); if (b) b.id = i;
    });
    topo.fundo.style.display = '';
    aoFecharModal = topo.aoFechar || null;
    document.addEventListener('keydown', escFecha);
  }

  /* ── módulos ───────────────────────────────────────────*/
  /* Painel de pendências: o que está esperando alguém. Cada cartão diz
     quantos, o que é e leva pro módulo — e a lista já vem filtrada
     pelo que o perfil enxerga (o estoquista não vê faturamento). */
  function renderPendencias() {
    const box = U.el('home-pendencias');
    if (!box) return;
    const lista = S.pendenciasHome();
    if (!lista.length) {
      box.innerHTML = '<div class="card" style="margin-bottom:12px"><div class="dif ok">' +
        'Nenhuma pendência pra você agora.</div></div>';
      return;
    }
    const cor = { erro: 'var(--red)', alerta: '#b8860b', info: 'var(--line)' };
    box.innerHTML = '<div class="card" style="margin-bottom:12px">' +
      '<h2>Pendências<span class="sub">o que está esperando alguém</span></h2>' +
      '<div class="pend-grade">' +
      lista.map(function (a) {
        return '<button class="pend" data-pend="' + a.modulo + '"' +
          (a.destino ? ' data-destino="' + a.destino + '"' : '') +
          ' style="border-left-color:' + cor[a.nivel] + '">' +
          '<div class="pend-n" style="color:' + (a.nivel === 'info' ? 'var(--ink2)' : cor[a.nivel]) + '">' + a.n + '</div>' +
          '<div class="pend-t">' + U.esc(a.titulo) + '</div>' +
          '<div class="pend-x">' + U.esc(a.texto) + '</div></button>';
      }).join('') + '</div></div>';
    box.querySelectorAll('[data-pend]').forEach(function (b) {
      b.addEventListener('click', function () {
        abrirModulo(this.dataset.pend);
        /* Alguns cartões apontam pra uma tela específica dentro do
           módulo — abrir só o módulo deixava a pessoa procurando. */
        const destino = this.dataset.destino;
        if (destino) setTimeout(function () { irParaDestino(destino); }, 30);
      });
    });
  }

  /* Atalhos dos cartões de pendência pras telas exatas. No financeiro
     ainda é preciso abrir a ÁREA certa (a pagar, a receber…) antes de
     clicar na aba — abrir só o módulo deixa na tela em que a pessoa
     estava por último. */
  function irParaDestino(destino) {
    const abrirArea = function (area) {
      const b = document.querySelector('#area-fin button[data-area="' + area + '"]');
      if (b) b.click();
    };
    if (destino === 'receber_atrasado') {
      abrirArea('receber');
      setTimeout(function () {
        const b = document.getElementById('rc-ver-atrasadas');
        if (b) b.click();
        else { const s = document.getElementById('rc-status'); if (s) { s.value = 'atrasado'; ERP.receber.render(); } }
      }, 40);
      return;
    }
    /* v239: pago a mais de produtividade — o painel mora na aba
       Produtividade da conciliação */
    if (destino === 'pago_a_mais') {
      abrirAba('conciliacao');
      setTimeout(function () {
        const b = document.querySelector('#cn-nav button[data-cn="produtividade"]');
        if (b) b.click();
      }, 40);
      return;
    }
    if (destino === 'pago_sem_nf' || destino === 'aprovacoes') abrirArea('pagar');
    if (destino === 'pago_sem_nf') {
      const aba = document.querySelector('[data-aba="anexos"]');
      if (aba) aba.click();
      return;
    }
    // (receber_atrasado tratado acima, antes de abrir a aba)
    if (destino === 'aprovacoes') {
      const aba = document.querySelector('[data-aba="aprovacoes"]');
      if (aba) aba.click();
      return;
    }
    const mapa = {
      cobertura_faturamento: ['#fa-nav button[data-faaba="cobertura"]'],
      esteira: ['#fa-nav button[data-faaba="esteira"]'],
      cobertura_produtividade: ['#pr-nav button[data-praba="cobertura"]'],
      pendentes_produtividade: ['#pr-nav button[data-praba="pendentes"]'],
      compras_aprovar: ['#cp-nav button[data-cp="aprovar"]', '[data-cp="aprovar"]'],
      compras_cotar: ['[data-cp="cotar"]'],
      folha: ['#dp-nav button[data-dpaba="folha"]'],
      estoque_minimo: ['#es-nav button[data-es="posicao"]'],
      atestados: ['#cad-nav button[data-cad="atestados"]'],
      receber_atrasado: ['#rc-ver-atrasadas']
    }[destino] || [];
    mapa.some(function (sel) {
      const el = document.querySelector(sel);
      if (el) { el.click(); return true; }
      return false;
    });
  }

  /* Quais modulos ficaram sem gravar nesta sessao. A persistencia
     fala em colecoes (`estoqueMov`); a tela fala em modulos. */
  const COLECAO_DO_MODULO = {
    financeiro: ['titulos', 'parcelas', 'pagamentos', 'retencoesRegistradas', 'guiasRetencao',
                 'extratos', 'linhas', 'saldosInformados', 'transferenciasBanco', 'regras'],
    faturamento: ['receber', 'previsoes', 'lotesRPS'],
    contratos: ['contratos'],
    estoque: ['estoque', 'estoqueMov'],
    compras: ['compras'],
    procedimentos: ['procedimentos', 'fechamentosProcedimentos'],
    produtividade: ['lotesProdutividade'],
    ativos: ['ativos', 'ativoMov', 'ordensServico'],
    dp: ['folhas', 'decimos', 'folhaRascunhos']
  };
  function moduloDegradado(id) {
    if (!ERP.persistencia || !ERP.persistencia.degradadas) return false;
    const fora = ERP.persistencia.degradadas().map(function (d) { return d.nome; });
    if (!fora.length) return false;
    return (COLECAO_DO_MODULO[id] || []).some(function (c) { return fora.indexOf(c) >= 0; });
  }

  function renderHome() {
    /* A home mostra só o que o perfil vê: o estoquista entra e encontra
       Estoque, Compras e Cadastros — nada financeiro. */
    const meus = MODULOS.filter(function (m) { return S.veModulo(m.id); });
    let nAcoesFat = 0;
    try { nAcoesFat = S.acoesFaturamentoDoUsuario ? S.acoesFaturamentoDoUsuario().length : 0; } catch (e) { nAcoesFat = 0; }
    U.el('grade-modulos').innerHTML = (meus.length ? meus : MODULOS).map(function (m) {
      const livre = m.estado === 'ativo';
      return '<button class="modulo" data-mod="' + m.id + '"' + (livre ? '' : ' disabled') + '>' +
        '<div class="nome">' + U.esc(m.nome) + '</div>' +
        '<div class="txt">' + U.esc(m.txt) + '</div>' +
        '<span class="est' + (livre ? ' ativo' : '') + '">' + rotEstado[m.estado] + '</span>' +
        /* Modulo cujo dado nao carregou do banco: o cartao avisa.
           Sem isto ele abria vazio, indistinguivel de "nao ha nada
           cadastrado" -- e a pessoa recadastraria tudo. */
        /* v371: exclamação laranja onde há ação esperando a pessoa */
        (m.id === 'faturamento' && livre && nAcoesFat > 0
          ? '<span class="mod-acao" title="' + nAcoesFat + ' faturamento(s) esperando uma ação sua">!</span>' : '') +
        (moduloDegradado(m.id)
          ? '<span class="est" style="background:var(--red);color:#fff">sem gravar</span>' : '') +
      '</button>';
    }).join('');
    U.el('grade-modulos').querySelectorAll('[data-mod]').forEach(function (b) {
      b.addEventListener('click', function () { abrirModulo(this.dataset.mod); });
    });
    // os módulos vêm primeiro; as pendências ficam logo abaixo deles
    renderPendencias();
  }

  /* Qual módulo está aberto. Serve para redesenhar a tela quando os
     dados chegam do banco DEPOIS de ela ter sido montada. */
  let moduloAberto = 'home';

  /* Redesenha o módulo aberto. Usado depois de recarregar os dados
     do banco: trazer dados novos sem redesenhar deixaria a tela
     mostrando o que já não vale. */
  function redesenharModulo() {
    const id = moduloAberto;
    if (!id) return;
    const telas = {
      estoque: 'estoque', compras: 'compras', ativos: 'ativos',
      procedimentos: 'procedimentos', dp: 'dp', cadastros: 'cadastros',
      administracao: 'administracao', produtividade: 'produtividade',
      contratos: 'contratos', habilitacao: 'habilitacao', gerencial: 'gerencial'
    };
    const mod = ERP[telas[id]];
    if (mod && typeof mod.render === 'function') { mod.render(); return; }
    if (id === 'faturamento') {
      /* O alerta dos projetos sem classificação e os contadores das
         abas dependem dos projetos — que chegam do banco DEPOIS de o
         módulo ser montado. Refeitos aqui, com o dado que chegou. */
      if (ERP.faturamento && ERP.faturamento.renderSub) ERP.faturamento.renderSub();
      if (ERP.previsoes && ERP.previsoes.render) ERP.previsoes.render();
      if (ERP.faturamento && ERP.faturamento.renderStatus) ERP.faturamento.renderStatus();
    }
  }

  /* v294: medir o que demora. Tela que passa de meio segundo para
     desenhar deixa um aviso no console ("[ORB desempenho] …"): é o
     que permite achar a lentidão com os dados de verdade. */
  function medir(nome, fn) {
    return function () {
      const t0 = performance.now();
      try { return fn.apply(this, arguments); } finally {
        const ms = performance.now() - t0;
        if (ms > 500) console.info('[ORB desempenho] ' + nome + (arguments[0] ? ' ' + arguments[0] : '') + ': ' + Math.round(ms) + 'ms');
      }
    };
  }
  function abrirModulo(id) { return medido_abrirModulo.apply(this, arguments); }
  const medido_abrirModulo = medir('abrir módulo', function () { return abrirModuloAgora.apply(this, arguments); });
  function abrirModuloAgora(id) {
    moduloAberto = id;
    /* Trocar de módulo é um bom momento para buscar o que mudou:
       a pessoa está mudando de assunto, e meio segundo de espera
       não atrapalha — ver saldo velho, sim. */
    if (ERP.dadosRemoto && ERP.dadosRemoto.minutosDesdeALeitura) {
      const m = ERP.dadosRemoto.minutosDesdeALeitura();
      if (m !== null && m >= 2) ERP.dadosRemoto.recarregar(true);
    }
    if (id === 'ativos' && ERP.ativos) setTimeout(function () { ERP.ativos.render(); }, 0);
    if (id === 'produtividade' && ERP.produtividade && ERP.produtividade.historico) ERP.produtividade.historico();
    /* Faturamento abre na Previsão: é o começo do fluxo (previsão →
       confirmado → autorizado → liberado → faturado). */
    /* Abrir o módulo cai no Status, que é a primeira aba e a tela onde
       a operação começa o dia. */
    if (id === 'faturamento') {
      setTimeout(function () {
        if (ERP.faturamento && ERP.faturamento.renderSub) ERP.faturamento.renderSub();
        if (ERP.previsoes) ERP.previsoes.render();
        if (ERP.faturamento && ERP.faturamento.renderStatus) ERP.faturamento.renderStatus();
        /* v371: abriu o módulo — o alerta do que espera a pessoa pisca */
        if (ERP.faturamento && ERP.faturamento.renderAcoesPend) ERP.faturamento.renderAcoesPend(true);
      }, 0);
    }
    /* Voltar pra "Início" tem que RECALCULAR os alertas: antes a home
       só era montada na carga e na troca de usuário, então lançar uma
       NF, aplicar reajuste ou emitir fatura e voltar mostrava os
       cartões velhos. */
    if (id === 'home') renderHome();
    const m = MODULOS.find(function (x) { return x.id === id; });
    if (id !== 'home' && m && !S.veModulo(id)) {
      aviso('Seu perfil (' + (S.perfilAtual() || {}).nome + ') não tem acesso a ' + m.nome + '.', 'erro');
      return abrirModulo('home');
    }
    const conhecido = m && m.estado === 'ativo';
    const painel = id === 'home' ? 'home' : (conhecido ? id : 'em-breve');

    document.querySelectorAll('[data-modulo]').forEach(function (p) {
      p.style.display = p.dataset.modulo === painel ? '' : 'none';
    });
    U.el('barra-modulo').style.display = id === 'home' ? 'none' : '';
    U.el('modulo-nome').textContent = m ? m.nome : '';
    U.el('sub-abas').style.display = id === 'financeiro' ? '' : 'none';
    U.el('area-fin').style.display = id === 'financeiro' ? '' : 'none';

    if (painel === 'em-breve' && m) {
      U.el('eb-nome').textContent = m.nome + ' — ' + rotEstado[m.estado];
      U.el('eb-texto').textContent = m.txt;
    }
    esconderAbasForaDoAlcance(id);
    if (id === 'cadastros') ERP.cadastros.render();
    if (id === 'contratos') { U.setVal('ct-comp', U.mesAtual()); ERP.contratos.render(); }
    if (id === 'dp') ERP.dp.render();
    if (id === 'estoque') ERP.estoque.render();
    if (id === 'procedimentos') ERP.procedimentos.render();
    if (id === 'compras') ERP.compras.render();
    if (id === 'administracao') ERP.administracao.render();
    if (id === 'habilitacao') ERP.habilitacao.render();
    if (id === 'gerencial' && ERP.gerencial) ERP.gerencial.render();
    if (id === 'financeiro') { abrirArea('pagar'); abrirAba('contas'); }
  }

  /* v283: perfil com recorte de projetos (Administração › Perfis)
     lança no dia a dia, não planeja: Previsões e Cobertura são a
     visão da empresa inteira e ficam de fora. Se a aba aberta sumiu,
     cai na primeira que sobrou. */
  /* v284: Previsões e Cobertura VOLTAM para o perfil recortado — o
     previsto é o que ele mais precisa; o que não podia era ver os
     projetos dos outros, e isso agora é filtrado dentro das abas. */
  const ABAS_DE_GESTAO = {};
  function esconderAbasForaDoAlcance(id) {
    const sels = ABAS_DE_GESTAO[id];
    if (!sels) return;
    const recortado = !!(S.projetosDoPerfil && S.projetosDoPerfil()) && !S.pode('admin');
    let caiu = false;
    sels.forEach(function (sel) {
      const b = document.querySelector(sel);
      if (!b) return;
      b.style.display = recortado ? 'none' : '';
      if (recortado && b.getAttribute('aria-pressed') === 'true') caiu = true;
    });
    if (caiu) {
      const nav = id === 'faturamento' ? '#fa-nav' : '#pr-nav';
      const primeira = Array.prototype.find.call(document.querySelectorAll(nav + ' button'),
        function (b) { return b.style.display !== 'none'; });
      if (primeira) primeira.click();
    }
  }

  /* ── abas do financeiro ────────────────────────────────*/
  /* O financeiro tem duas áreas: pagar e receber. A aba escolhida
     define a área, e a área filtra quais abas aparecem — assim os dois
     assuntos não se misturam na mesma fila de botões. */
  /* Sete áreas no financeiro; só "A pagar" tem sub-abas. Nas outras a
     fila de botões some, porque uma aba sozinha não é navegação. */
  const AREA_UNICA = { pago: 'pago', receber: 'receber', recebido: 'recebido',
    conciliacao: 'conciliacao', saldo: 'saldo', relatorios: 'relatorios' };

  /* v272: perfil restrito no financeiro só tem "A pagar › Contas a
     pagar" — as outras áreas e abas nem aparecem. */
  const restrito = () => S.restritoFinanceiro && S.restritoFinanceiro();
  function mostrarArea(area) {
    if (restrito()) area = 'pagar';
    document.querySelectorAll('#area-fin button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.area === area);
      b.style.display = restrito() && b.dataset.area !== 'pagar' ? 'none' : '';
    });
    document.querySelectorAll('#sub-abas button').forEach(function (b) {
      b.style.display = (b.dataset.area === area && !AREA_UNICA[area] &&
        (!restrito() || b.dataset.aba === 'contas')) ? '' : 'none';
    });
    U.el('sub-abas').style.display = AREA_UNICA[area] ? 'none' : '';
  }

  function abrirArea(area) {
    mostrarArea(area);
    if (AREA_UNICA[area]) return abrirAba(AREA_UNICA[area]);
    const atual = U.el('sub-abas').querySelector('[aria-current="true"]');
    if (!atual || atual.dataset.area !== area) {
      const primeira = U.el('sub-abas').querySelector('[data-area="' + area + '"]');
      if (primeira) abrirAba(primeira.dataset.aba);
    }
  }

  function abrirAba(nome) { return medido_abrirAba.apply(this, arguments); }
  const medido_abrirAba = medir('abrir aba', function () { return abrirAbaAgora.apply(this, arguments); });
  function abrirAbaAgora(nome) {
    if (restrito() && nome !== 'contas') nome = 'contas';
    const botao = U.el('sub-abas').querySelector('[data-aba="' + nome + '"]');
    if (botao) mostrarArea(botao.dataset.area);
    document.querySelectorAll('#sub-abas button').forEach(function (b) {
      b.setAttribute('aria-current', b.dataset.aba === nome);
    });
    /* "Pago" e "Recebido" são as mesmas listas de "A pagar" e "A
       receber", já filtradas pelo que foi baixado — não são telas
       novas, são a mesma tela com outro recorte. */
    const painel = nome === 'relatorios-r' ? 'relatorios'
      : nome === 'pago' ? 'contas'
      : nome === 'recebido' ? 'receber'
      : nome;
    document.querySelectorAll('[data-painel]').forEach(function (p) {
      p.style.display = p.dataset.painel === painel ? '' : 'none';
    });
    // a lista de contas precisa ser refeita ao voltar: previsões e
    // lançamentos criados em outra aba não apareciam até recarregar
    if (painel === 'contas' || painel === 'anexos') {
      ERP.contas.abrirAba(nome === 'pago' ? 'pagas' : 'apagar');
    }
    if (painel === 'saldo') ERP.saldo.render();
    if (painel === 'relatorios') ERP.relatorios.render();
    if (nome === 'aprovacoes') ERP.aprovacoes.render();
    if (nome === 'remessa') ERP.remessa.render();
    if (nome === 'receber') ERP.receber.abrirAba('abertas');
    if (nome === 'recebido') ERP.receber.abrirAba('recebidas');
    if (nome === 'despesas') ERP.previsoes.renderDespesas();
    if (nome === 'retencoes') ERP.retencoes.render();
    if (nome === 'baixarnf') ERP.notasPagar.render();
    if (painel === 'conciliacao') {
      // v223: agendamento do banco que entrou como linha sai da conciliação
      if (ERP.store.guardarAgendados && ERP.store.pode && ERP.store.pode('pagar')) ERP.store.guardarAgendados();
      if (ERP.store.invalidarClassificacao) ERP.store.invalidarClassificacao(); ERP.conciliacao.render(); }
    // "Sem anexo" é a lista de contas com o filtro de anexo já aplicado
    /* "Atrasadas" virou aba de verdade, com contador, e não só uma
       opção escondida no filtro de situação. */
    if (nome === 'receber-atraso') {
      document.querySelector('[data-painel="receber"]').style.display = '';
      U.setVal('rc-status', 'atrasado');
      U.setVal('rc-comp', ''); U.setVal('rc-de', ''); U.setVal('rc-ate', '');
      ERP.receber.render();
    }
    if (nome === 'anexos') {
      document.querySelector('[data-painel="contas"]').style.display = '';
      // pago sem NF vive na aba das PAGAS, não na de contas a vencer
      ERP.contas.preFiltrar({ 'flt-anexo': 'sem' }, 'pagas');
    }
  }

  /* ── sessão ────────────────────────────────────────────*/
  /* v263: CAMPO DE DATA QUE ACEITA DIGITAÇÃO, EM TODO O SISTEMA.

     O campo de data do navegador avisa "mudou" a cada pedaço digitado
     que já forma uma data: digitando o ano 2026, ele dispara com 0002,
     0020, 0202 e só então 2026. Cada aviso redesenhava a tela (filtro
     da conciliação, dos relatórios, das listas), o campo era recriado
     no meio da digitação e o resto do que se digitava se perdia — o
     "às vezes funciona, às vezes não".

     Em vez de consertar tela por tela (e esquecer alguma), um guarda
     só, no documento inteiro: enquanto a pessoa está DIGITANDO num
     campo de data, o aviso fica segurado. Ele é entregue uma vez só,
     quando ela para de digitar (0,8 s), aperta Enter ou sai do campo —
     e só com o ano completo. Escolher a data no calendário continua
     imediato, porque aí não há tecla. */
  function guardaDigitacaoDeData() {
    const ehData = el => el && el.tagName === 'INPUT' && (el.type === 'date' || el.type === 'month');
    const anoOk = v => { if (!v) return true; const a = parseInt(String(v).slice(0, 4), 10); return a >= 1900 && a <= 2200; };
    const entregar = function (el) {
      clearTimeout(el._dataTimer);
      if (!el._dataPendente) return;
      if (!anoOk(el.value) && document.activeElement === el) return;   // ano pela metade: espera
      el._dataPendente = false;
      if (el.value === el._dataEntregue) return;
      el._dataEntregue = el.value;
      ['input', 'change'].forEach(function (tipo) {
        const ev = new Event(tipo, { bubbles: true });
        ev._dataLiberada = true;
        el.dispatchEvent(ev);
      });
    };
    document.addEventListener('focusin', function (e) {
      if (ehData(e.target) && !e.target._dataPendente && e.target._dataEntregue === undefined) e.target._dataEntregue = e.target.value;
    }, true);
    document.addEventListener('keydown', function (e) {
      const el = e.target;
      if (!ehData(el)) return;
      if (e.key === 'Enter') { entregar(el); return; }
      if (e.key === 'Tab' || e.key === 'Escape') return;
      el._digitandoEm = Date.now();
    }, true);
    ['input', 'change'].forEach(function (tipo) {
      document.addEventListener(tipo, function (e) {
        const el = e.target;
        if (!ehData(el) || e._dataLiberada) return;
        /* "Digitando" é ter apertado tecla no campo há pouco. Não dá
           para conferir o foco: entre um pedaço e outro da data o Chrome
           às vezes já o reporta fora do campo. */
        const digitando = el._digitandoEm && Date.now() - el._digitandoEm < 1500;
        if (!digitando && anoOk(el.value)) { el._dataEntregue = el.value; return; }   // calendário, colar, apagar
        e.stopImmediatePropagation();
        el._dataPendente = true;
        clearTimeout(el._dataTimer);
        el._dataTimer = setTimeout(function () { entregar(el); }, 800);
      }, true);
    });
    /* Saiu do campo de verdade? O campo de data do Chrome passa o foco
       entre dia, mês e ano por dentro dele e avisa "saiu" a cada pulo —
       entregar ali redesenhava a tela no meio da digitação de novo.
       Espera um instante e confere se o foco ainda está no campo. */
    document.addEventListener('focusout', function (e) {
      const el = e.target;
      if (!ehData(el)) return;
      setTimeout(function () {
        if (document.activeElement !== el && el._dataPendente) entregar(el);
      }, 0);
    }, true);
    document.addEventListener('focusin', function (e) {
      if (ehData(e.target) && e.target._dataPendente) clearTimeout(e.target._dataSaida);
    }, true);
  }

  function montarSessao() {
    const sel = U.el('sessao-usuario');
    /* Com login, o seletor de usuário não existe: a barra mostra
       quem entrou e um botão de sair. Trocar de usuário passa a ser
       sair e entrar de novo. */
    if (!sel) return;
    sel.innerHTML = D.usuarios.map(function (u) {
      return '<option value="' + u.id + '">' + U.esc(u.nome) + '</option>';
    }).join('');
    sel.value = S.st.usuarioId;
    sel.addEventListener('change', function () {
      S.setUsuario(this.value);
      renderHome();
      const atual = document.querySelector('[data-modulo]:not([style*="none"])');
      const idAtual = atual ? atual.dataset.modulo : 'home';
      if (idAtual !== 'home' && !S.veModulo(idAtual)) abrirModulo('home');
      aplicarPermissoes();
      ERP.contas.render();
      atualizarContadores();
      if (U.el('sub-abas').querySelector('[aria-current="true"]').dataset.aba === 'aprovacoes') {
        ERP.aprovacoes.render();
      }
      aviso('Agora você está como ' + S.usuario().nome + '.', 'ok');
    });
  }

  function aplicarPermissoes() {
    const podeLancar = S.pode('lancar');
    U.el('btn-abrir-lanc').disabled = !podeLancar;
    U.el('btn-lancar').disabled = !podeLancar;
    U.el('btn-lancar').textContent = podeLancar ? 'Lançar conta a pagar' : 'Seu perfil é só de consulta';
    if (!podeLancar) ERP.lancamento.abrir(false);
  }

  // Depois de qualquer ação, redesenha o painel que está na tela — senão
  // a fila da diretoria fica desatualizada até alguém trocar de aba.
  function atualizar() {
    const aba = U.el('sub-abas').querySelector('[aria-current="true"]');
    ERP.contas.render();
    if (aba && aba.dataset.aba === 'aprovacoes') ERP.aprovacoes.render();
    if (aba && aba.dataset.aba === 'remessa') ERP.remessa.render();
    if (aba && aba.dataset.aba === 'receber') ERP.receber.render();
    atualizarContadores();
  }

  /* v250: nota nova que achou previsão para substituir — a pergunta
     abre sozinha, assim que nenhuma outra janela estiver aberta. */
  function perguntarVinculoQuandoLivre(tentativas) {
    if (!(S.st._perguntarVinculo) || !ERP.receber || !ERP.receber.perguntarVinculos) return;
    if (document.querySelector('.modal')) {
      if ((tentativas || 0) < 240) setTimeout(function () { perguntarVinculoQuandoLivre((tentativas || 0) + 1); }, 500);
      return;
    }
    S.st._perguntarVinculo = false;
    ERP.receber.perguntarVinculos();
  }

  function atualizarContadores() {
    if (S.st._perguntarVinculo) setTimeout(perguntarVinculoQuandoLivre, 300);
    [['cont-pendentes', S.pagamentosAguardando().length],
     ['cont-receber', S.contasReceber().filter(S.receberAberto).length],
     ['cont-receber-atraso', S.contasReceber().filter(function (r) { return S.receberVencido(r); }).length],
     ['cont-anexos', S.semAnexo().length]].forEach(function (par) {
      const el = U.el(par[0]);
      el.textContent = par[1];
      el.style.display = par[1] ? '' : 'none';
    });
    // a aba existe para quem aprova e para quem solicitou (pode desfazer)
    U.el('aba-aprovacoes').style.display = (S.pode('aprovar') || S.pode('pagar')) && !restrito() ? '' : 'none';
  }

  let iniciado = false;

  /* A LINHA INTEIRA ABRE (v211). O grupo (nota única da esteira, lote
     de produtividade no contas a pagar, linha do DRE) só abria na
     setinha — um alvo de dez pixels. Agora o clique em qualquer ponto
     da linha abre, menos em botão, caixa, link ou campo, que têm o
     seu próprio clique. Um ouvinte só, no documento: vale para toda
     tela que redesenha a tabela. */
  const SETAS = '[data-est-exp], button.btn-abrir[data-grupo], [data-dg-abre]';
  let linhasLigadas = false;
  /* v222: caixa "Sem NF" bloqueia o campo do número da NF. Vale para
     qualquer caixa com data-trava-nf="<id do campo>": o lançamento, o
     lançar da conciliação e o "Informar NF". Marcar limpa e trava;
     desmarcar destrava. */
  function aplicarTravaNF(cx) {
    const campo = U.el(cx.getAttribute('data-trava-nf'));
    if (!campo) return;
    if (cx.checked) { campo.value = ''; campo.disabled = true; campo.placeholder = 'Sem NF'; }
    else { campo.disabled = false; if (campo.placeholder === 'Sem NF') campo.placeholder = ''; }
  }
  let travaNFLigada = false;
  function ligarTravaNF() {
    if (travaNFLigada) return;
    travaNFLigada = true;
    document.addEventListener('change', function (e) {
      const cx = e.target;
      if (cx && cx.matches && cx.matches('input[type=checkbox][data-trava-nf]')) aplicarTravaNF(cx);
    });
    /* Modal que já abre com a caixa marcada (título salvo como sem NF)
       e formulário limpo por código: o estado do campo acompanha. */
    const conferir = function () {
      document.querySelectorAll('input[type=checkbox][data-trava-nf]').forEach(function (cx) {
        const campo = U.el(cx.getAttribute('data-trava-nf'));
        if (campo && campo.disabled !== cx.checked) aplicarTravaNF(cx);
      });
    };
    if (window.MutationObserver) {
      new MutationObserver(conferir).observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener('focusin', conferir);
  }

  function ligarLinhasQueAbrem() {
    if (linhasLigadas) return;   // defesa: dois ouvintes abririam e fechariam a linha no mesmo clique
    linhasLigadas = true;
    document.addEventListener('click', function (e) {
      const alvo = e.target;
      if (!alvo || !alvo.closest) return;
      if (alvo.closest('button, input, select, textarea, a, label, .acoes, [contenteditable]')) return;
      const tr = alvo.closest('tr');
      if (!tr) return;
      const seta = tr.querySelector(SETAS);
      if (!seta) return;
      /* Quem arrasta para copiar um número não quer abrir a linha. */
      if (window.getSelection && String(window.getSelection())) return;
      seta.click();
    });
  }

  function init() {
    /* A versão no console: a primeira coisa a conferir quando um
       erro já corrigido reaparece. */
    if (ERP.config && ERP.config.versao) {
      console.log('%cORB ' + ERP.config.versao, 'color:#00B4FF;font-weight:600');
    }
    /* Ambiente de teste: topo laranja, selo no cabeçalho e aviso no
       título da aba. Quem tem os dois abertos precisa distinguir
       sem pensar. */
    if (ERP.config && ERP.config.ambiente === 'teste') {
      /* A cor já foi aplicada no <html> pelo cabeçalho do index,
         antes do primeiro pixel. Aqui sobra o selo, que precisa do
         cabeçalho montado. O título não se prefixa de novo. */
      document.body.classList.add('ambiente-teste');
      const cab = document.querySelector('header .marca');
      if (cab && !document.querySelector('.selo-teste')) {
        const selo = document.createElement('span');
        selo.className = 'selo-teste';
        selo.textContent = 'Ambiente de teste';
        selo.title = 'Nada aqui afeta o sistema real — os dados são de outro banco.';
        cab.insertAdjacentElement('afterend', selo);
      }
    }
    /* NENHUMA TELA ROLA PARA O LADO — vigiado, não combinado.
       Cada módulo desenha a sua tabela do seu jeito, e não há um
       ponto só por onde todas passem depois de desenhadas. O
       observador cobre todas de uma vez, inclusive as que ainda
       não foram escritas. */
    /* O alvo é o CORPO da página, não um `#app` — que não existe
       neste HTML. Era o defeito da primeira tentativa: o
       observador vigiava um elemento que não é ancestral de tela
       nenhuma, e por isso nunca via tabela aparecer. */
    const appEl = document.querySelector('.wrap') || document.body;
    if (appEl && typeof MutationObserver === 'function') {
      U.encaixarTabelas(appEl);
      let rodando = false;
      new MutationObserver(function () {
        if (rodando) return;
        rodando = true;
        try { U.encaixarTabelas(appEl); } finally { rodando = false; }
      }).observe(appEl, { childList: true, subtree: true });
    }

    /* A versão à vista, e a vigia de versão nova. */
    const tagV = U.el('tag-versao');
    if (tagV) tagV.textContent = (ERP.config && ERP.config.versao) || '';
    vigiarVersao();

    if (iniciado) return;   // DOMContentLoaded pode disparar duas vezes
    iniciado = true;
    U.el('empresa-nome').textContent = D.empresa.nome;
    S.init();
    /* Clicar num campo numérico com "0" (ou qualquer valor) e digitar
       direto, sem apagar antes — comportamento padrão de campo
       numérico em qualquer planilha. Um listener só, delegado no
       documento, cobre todo campo `.num` da tela inteira, mesmo os
       que ainda vão ser desenhados depois (a lista se redesenha o
       tempo todo). `focusin` porque `focus` puro não borbulha. */
    document.addEventListener('focusin', function (e) {
      if (e.target.classList && e.target.classList.contains('num')) e.target.select();
    });
    guardaDigitacaoDeData();
    montarSessao();
    ERP.lancamento.montar();
    ERP.contas.montar();
    if (ERP.notasPagar) ERP.notasPagar.montar();
    ERP.relatorios.montar();
    ERP.produtividade.montar();
    ERP.remessa.montar();
    ERP.faturamento.montar();
    ERP.receber.montar();
    ERP.cadastros.montar();
    ERP.previsoes.montar();
    ERP.contratos.montar();
    ERP.estoque.montar();
    ERP.procedimentos.montar();
    ERP.compras.montar();
    ERP.conciliacao.montar();
    /* v262: busca digitável em todo combo de centro de custo e natureza */
    if (ERP.naturezas) ERP.naturezas.iniciar();
    ERP.saldo.montar();
    ERP.ativos.montar();
    ERP.retencoes.montar();
    ERP.administracao.montar();
    ERP.dp.montar();
    ERP.habilitacao.montar();
    ligarLinhasQueAbrem();
    ligarTravaNF();
    renderHome();
    U.el('btn-home').addEventListener('click', function () { abrirModulo('home'); });
    document.querySelectorAll('#area-fin button').forEach(function (b) {
      b.addEventListener('click', function () { abrirArea(b.dataset.area); });
    });
    document.querySelectorAll('#sub-abas button').forEach(function (b) {
      b.addEventListener('click', function () { abrirAba(b.dataset.aba); });
    });
    aplicarPermissoes();
    ERP.contas.render();
    atualizarContadores();
    abrirModulo('home');
  }

  /* Redesenha o que está na tela agora. A carga do movimento
     termina depois de a tela montar, e sem isto o módulo aberto
     ficava mostrando o estado anterior — trocar de aba e voltar
     "consertava", o que é pior que um erro claro: a pessoa vê dois
     números diferentes para a mesma coisa e não sabe qual vale. */
  function redesenhar() { return medido_redesenhar.apply(this, arguments); }
  const medido_redesenhar = medir('redesenhar tela', function () { return redesenharAgora.apply(this, arguments); });
  function redesenharAgora() {
    /* v283: as permissões dos botões também — no login, o app monta
       ANTES de saber quem entrou, e o "+ Novo lançamento" ficava
       travado com o estado de outro usuário (perfil que não enxerga
       a lista de usuários nunca destravava). */
    aplicarPermissoes();
    renderHome();
    atualizarContadores();
    if (moduloAberto && moduloAberto !== 'home') abrirModulo(moduloAberto);
  }

  /* ── A ABA ESTÁ RODANDO A VERSÃO QUE ESTÁ NO AR? ───────
     Uma aba aberta desde antes de uma publicação continua servindo
     o JavaScript antigo — o navegador não recarrega sozinho. O
     sintoma é cruel: a novidade da versão simplesmente "não
     existe", e quem procura conclui que não foi entregue.

     A conferência é barata: `js/versao.js` tem duas linhas, e é
     pedido sem cache. Roda meio minuto depois de abrir, a cada dez
     minutos, e quando a aba volta a receber foco — que é quando a
     pessoa volta do café e recomeça a trabalhar. */
  function vigiarVersao() {
    const minha = (ERP.config && ERP.config.versao) || '';
    if (!minha || typeof fetch !== 'function') return;
    let avisado = false;

    const mostrar = function (nova) {
      const faixa = U.el('faixa-versao');
      const txt = U.el('faixa-versao-txt');
      const bt = U.el('faixa-versao-btn');
      if (!faixa || !txt) return;
      txt.textContent = 'Foi publicada a versão ' + nova + ' — esta aba ainda está na ' +
        minha + '. Recarregue para usar a nova.';
      faixa.style.display = 'flex';
      if (bt) bt.onclick = function () { window.location.reload(); };
    };

    const conferir = function () {
      if (avisado || document.hidden) return;
      fetch('js/versao.js?conferencia=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.text() : null; })
        .then(function (txt) {
          if (!txt) return;
          const m = txt.match(/ERP\.config\.versao\s*=\s*'([^']*)'/);
          if (!m || !m[1] || m[1] === minha) return;
          avisado = true;
          mostrar(m[1]);
        })
        /* Sem rede, ou rodando de arquivo local: não é assunto
           desta função, e não há nada a dizer à pessoa. */
        .catch(function () {});
    };

    setTimeout(conferir, 30000);
    setInterval(conferir, 10 * 60 * 1000);
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('focus', conferir);
    }
  }

  /* ── ver um arquivo guardado, na própria tela ───────────
     Vive aqui, e não dentro de um módulo, porque dois módulos
     precisam dele — a Documentação e os anexos de contrato — e
     porque o jeito de abrir um arquivo guardado é o mesmo em
     qualquer balde: pedir link assinado, desenhar o que o
     navegador sabe desenhar, oferecer o download do resto.

     A JANELA ABRE ANTES do link chegar. O link assinado volta do
     servidor depois do clique, e nesse instante o navegador já
     considerou o gesto gasto: abrir aba nova ali é entregar a
     tarefa ao bloqueador de pop-up, que a come em silêncio. */
  const IMAGENS_VISOR = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
  const extDoCaminho = function (p) {
    return (String(p || '').split('?')[0].split('.').pop() || '').toLowerCase();
  };

  /* v339: abre o arquivo do fechamento de produtividade (documento do
     título guardado no balde das notas a pagar). */
  function verArquivoFechamento(doc) {
    if (!doc) return aviso('Este fechamento não tem arquivo guardado.', 'erro');
    if (doc.path) return verDocumento({ bucket: ERP.notasPagar.BALDE, path: doc.path, nome: doc.nome,
      titulo: 'Arquivo do fechamento · ' + (doc.nome || '') });
    ERP.notasPagar.conteudo(doc).then(function (r) {
      if (r.erro) return aviso(r.erro, 'erro');
      window.open(URL.createObjectURL(r.blob), '_blank');
    });
  }

  async function verDocumento(cfg) {
    const nome = cfg.nome || (cfg.path || '').split('/').pop() || 'documento';
    modal({
      titulo: cfg.titulo || nome,
      largo: true,
      fecharTxt: 'Fechar',
      corpo: '<div class="visor" id="visor-doc"><div class="visor-aviso">abrindo…</div></div>'
    });

    const c = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
    const alvo = () => document.getElementById('visor-doc');
    if (!c) {
      if (alvo()) alvo().innerHTML = '<div class="visor-aviso"><b>Sem conexão com o banco.</b>' +
        '<div>Os arquivos ficam no servidor — não há como abri-los no modo local.</div></div>';
      return;
    }

    /* Quinze minutos: a janela fica aberta enquanto a pessoa lê, e
       um "Baixar" que expira no meio da leitura é defeito que só
       aparece com quem lê devagar. */
    const r = await c.storage.from(cfg.bucket).createSignedUrl(cfg.path, 900);

    const onde = alvo();
    if (!onde) return;                      /* fechou antes de chegar */
    if (r.error) {
      onde.innerHTML = '<div class="visor-aviso"><b>Não foi possível abrir.</b>' +
        '<div>' + U.esc(r.error.message) + '</div></div>';
      return;
    }

    const url = r.data.signedUrl;
    /* O `download=` acrescenta o cabeçalho que faz o navegador
       BAIXAR em vez de abrir. Sem ele, "Baixar" num PDF apenas
       abriria o PDF de novo. */
    const urlBaixar = url + (url.indexOf('?') > -1 ? '&' : '?') +
      'download=' + encodeURIComponent(nome);
    const ext = extDoCaminho(cfg.path);
    const baixar = '<a class="btn-sm" href="' + U.esc(urlBaixar) + '" download>Baixar</a>';
    const barra = '<div class="visor-barra"><span class="nome mono">' + U.esc(nome) +
      '</span>' + baixar + '</div>';

    if (ext === 'pdf') {
      onde.innerHTML = barra + '<iframe src="' + U.esc(url) +
        '" title="' + U.esc(nome) + '" referrerpolicy="no-referrer"></iframe>';
    } else if (IMAGENS_VISOR.indexOf(ext) > -1) {
      onde.innerHTML = barra + '<img src="' + U.esc(url) + '" alt="' + U.esc(nome) + '">';
    } else {
      onde.innerHTML = barra +
        '<div class="visor-aviso"><b>Este formato o navegador não desenha.</b>' +
        '<div>Arquivo <span class="mono">.' + U.esc(ext || '?') + '</span> — ' +
        'PDF e imagem abrem aqui dentro; os demais precisam ser abertos no programa deles.</div>' +
        '<div>' + baixar + '</div></div>';
    }
  }

  return { verArquivoFechamento: verArquivoFechamento, init: init, redesenharModulo: redesenharModulo, iniciar: init, aviso: aviso, redesenhar: redesenhar, erroCampo: erroCampo, erroDoRetorno: erroDoRetorno, modal: modal, fecharModal: fecharModal,
           verDocumento: verDocumento,
           abrirModulo: abrirModulo, abrirAba: abrirAba, abrirArea: abrirArea, renderHome: renderHome,
           atualizar: atualizar, atualizarContadores: atualizarContadores };
})();

/* Com banco configurado, quem decide quando iniciar é o login: o
   sistema só monta depois que alguém entra, e com o perfil que o
   BANCO disser. Sem banco, inicia direto, como sempre — é o modo em
   que a bateria roda e em que a demonstração funciona. */
document.addEventListener('DOMContentLoaded', function () {
  if (ERP.auth && ERP.auth.configurado()) {
    ERP.auth.iniciar().then(function (assumiu) {
      if (!assumiu) ERP.app.init();
    }).catch(function (e) {
      console.error('Falha ao iniciar a sessão:', e);
      ERP.app.init();
    });
    return;
  }
  ERP.app.init();
});
