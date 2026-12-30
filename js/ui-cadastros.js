/* ERP · ui-cadastros.js — módulo de Cadastros.
   Projetos (a linha de contrato, com impostos, retenção e previsão) e
   clientes. É daqui que sai o projeto de cada nota, o prazo de
   recebimento, a retenção e a estimativa mensal. */
window.ERP = window.ERP || {};

ERP.cadastros = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let aba = 'estrutura';
  let sel = new Set();
  let verInativos = false;
  let soPendentes = false;   // filtro: só credores sem dados de pagamento completos
  const TRIB = ['ISS', 'IRRF', 'PIS', 'COFINS', 'CSLL', 'INSS'];
  /* O terceiro item é o nome por extenso, para o balão do mouse: o
     título da coluna foi abreviado para a tabela caber na tela, e
     abreviação sem o nome inteiro em algum lugar é adivinhação. */
  /* v378: retenção na NOTA, por tributo — o que o cliente desconta.
     Não confundir com IMP (o imposto que a empresa paga). */
  const RT = ['ISS', 'IRRF', 'PIS', 'COFINS', 'CSLL', 'INSS'];
  const IMP = [['iss', 'ISS', 'ISS'], ['iss_ce', 'ISS CE', 'ISS no Ceará'],
    ['pis_cofins', 'Pis/Cof', 'PIS/COFINS'], ['irpj', 'IRPJ', 'IRPJ'], ['csll', 'CSLL', 'CSLL']];

  /* O menu é agrupado por assunto e fica todo visível: quem cadastra
     um armazém costuma cadastrar projeto e produto na mesma sentada. */
  const GRUPOS = [
    { titulo: 'Estrutura da empresa', itens: [
      { id: 'empresas', nome: 'Empresas (CNPJ)', req: 'lancar', conta: function () {
          return (D.empresas || []).filter(function (e) { return e.ativo !== false; }).length; } },
      { id: 'estrutura', nome: 'Matriz e filiais', req: 'lancar', conta: function () {
          return D.centros.filter(function (c) { return c.tipo !== 'projeto'; }).length; } },
      /* Projetos é cadastro: quem tem Cadastros em M (a diretoria de
         produtividade, por exemplo) vê e altera, mesmo sem mexer no
         Financeiro. É a mesma regra que o banco aplica ao gravar. */
      { id: 'projetos', nome: 'Projetos', req: 'lancar', reqModulo: 'cadastros', reqAcao: 'cadastrar_clientes', conta: function () {
          return D.centros.filter(function (c) { return c.tipo === 'projeto' && c.ativo; }).length; } },
      { id: 'armazens', nome: 'Armazéns', req: 'estoque', conta: function () {
          return D.armazens.filter(function (a) { return a.ativo; }).length; } },
      /* v262: o plano de naturezas ganhou tela. Quem movimenta o
         Financeiro (a assistente) ou os Cadastros cadastra. */
      { id: 'naturezas', nome: 'Naturezas', req: 'lancar', reqModulo: 'cadastros', conta: function () {
          return D.plano.filter(function (p) { return p.nivel === 2; }).length; } }
    ] },
    { titulo: 'Receita', itens: [
      { id: 'clientes', nome: 'Clientes', req: 'faturar', reqAcao: 'cadastrar_clientes', conta: function () { return D.clientes.length; } },
      { id: 'atestados', nome: 'Atestados', req: 'faturar', conta: function () {
          return S.atestadosPendentes().length; } }
    ] },
    { titulo: 'Compras e estoque', itens: [
      { id: 'produtos', nome: 'Produtos', req: 'estoque', conta: function () {
          return D.produtos.filter(function (p) { return p.ativo; }).length; } },
      { id: 'fornecedores', nome: 'Fornecedores', req: 'comprar', conta: function () {
          return D.credores.filter(function (c) { return c.tipo !== 'medico' && c.ativo !== false; }).length; } }
    ] },
    { titulo: 'Equipe médica', itens: [
      /* v267: a produtividade cadastra o médico que vai pagar (o
         banco já deixa: credor tipo médico com Produtividade em M). */
      { id: 'medicos', nome: 'Médicos', req: 'lancar', reqModulo: 'produtividade', conta: function () {
          return D.credores.filter(function (c) { return c.tipo === 'medico' && c.ativo !== false; }).length; } }
    ] }
  ];

  function montar() { /* o menu é desenhado no render */ }

  const GESTAO = ['empresas', 'estrutura', 'projetos', 'naturezas', 'clientes', 'atestados'];
  /* v381: SOMENTE LEITURA. Perfil que só lança o que é dele (ex.:
     "Lançamento de contas a pagar") com Cadastros em V, sem M: vê
     fornecedores, clientes e projetos para conferir, e não altera
     nada. O banco já recusava a gravação; aqui a tela some com os
     botões e abre o cadastro travado. Só esse recorte — quem já está
     em V e edita por ação própria (diretoria de produtividade, que
     cadastra cliente) segue exatamente como estava. */
  const SO_LEITURA = ['fornecedores', 'clientes', 'projetos'];
  /* v381b: fornecedor ela ALTERA (o banco trava só o pagamento de
     fornecedor já aprovado); cliente e projeto, só vê. */
  const TRAVADAS = ['clientes', 'projetos'];
  const leitura = function () {
    return S.veModulo('cadastros') && !S.podeMover('cadastros') && !S.pode('admin') && S.restritoFinanceiro();
  };
  /* cadastro aberto só para ver: tudo desabilitado, sem salvar */
  function travarModal() {
    if (!leitura()) return;
    const m = document.querySelectorAll('.modal');
    const box = m[m.length - 1];
    if (!box) return;
    box.querySelectorAll('input, select, textarea').forEach(function (e) { e.disabled = true; });
    box.querySelectorAll('.btn-aprovar, .btn-cancelar, .btn-linha, button[id^="pj-"], button[id^="cli-"], button[id^="cr-"]')
      .forEach(function (b) { b.style.display = 'none'; });
    const h = box.querySelector('h3, .titulo, h2');
    if (h && h.textContent.indexOf('somente leitura') < 0) h.insertAdjacentHTML('beforeend', ' <span class="sub">· somente leitura</span>');
  }
  function menu() {
    const recortado = !S.pode('admin') && (S.restritoFinanceiro() || !!S.projetosDoPerfil());
    const soLer = leitura();
    // o menu mostra só o que o perfil pode abrir
    const visiveis = GRUPOS.map(function (g) {
      return { titulo: g.titulo, itens: g.itens.filter(function (i) {
        /* v283: perfil que só lança o que é dele (ou só vê alguns
           projetos) não mexe na estrutura da empresa: empresas,
           filiais, projetos, naturezas, clientes, atestados. */
        if (soLer) return SO_LEITURA.indexOf(i.id) > -1;
        if (recortado && GESTAO.indexOf(i.id) > -1) return false;
        return !i.req || S.pode(i.req) || S.pode('admin') || (i.reqModulo && S.podeMover(i.reqModulo)) ||
          (i.reqAcao && S.pode(i.reqAcao)); }) };
    }).filter(function (g) { return g.itens.length; });
    const todas = [].concat.apply([], visiveis.map(function (g) { return g.itens; }));
    if (!todas.some(function (i) { return i.id === aba; })) aba = todas.length ? todas[0].id : 'estrutura';

    U.el('cad-nav').innerHTML = visiveis.map(function (g) {
      return '<div class="grupo">' + U.esc(g.titulo) + '</div>' +
        g.itens.map(function (i) {
          return '<button data-cad="' + i.id + '" aria-pressed="' + (i.id === aba) + '">' +
            U.esc(i.nome) + '<span class="qtd">' + i.conta() + '</span></button>';
        }).join('');
    }).join('');
    U.el('cad-nav').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { aba = this.dataset.cad; sel.clear(); render(); });
    });
  }

  function render() {
    menu();
    U.el('cad-saida').innerHTML =
      aba === 'empresas'     ? empresas() :
      aba === 'estrutura'    ? estrutura() :
      aba === 'projetos'     ? projetos() :
      aba === 'clientes'     ? clientes() :
      aba === 'atestados'    ? atestados() :
      aba === 'fornecedores' ? credores('fornecedor') :
      aba === 'produtos'     ? produtos() :
      aba === 'armazens'     ? armazens() :
      aba === 'naturezas'    ? ERP.naturezas.tela() :
                               credores('medico');
    if (aba === 'naturezas') { ERP.naturezas.ligarTela(U.el('cad-saida'), render); return; }
    ligar();
    if (leitura() && TRAVADAS.indexOf(aba) > -1) {
      const box = U.el('cad-saida');
      /* some tudo que altera: novo, marcar, inativar, impostos, nota única… */
      box.querySelectorAll('.ap-acoes button, .btn-linha, [id^="cad-"]').forEach(function (b) {
        if (b.tagName === 'BUTTON' && b.id !== 'cad-ver-inativos') b.style.display = 'none';
      });
      box.querySelectorAll('input[type="checkbox"]').forEach(function (c) { c.disabled = true; c.style.display = 'none'; });
      box.querySelectorAll('[data-cli], [data-cred], [data-proj]').forEach(function (b) { b.textContent = 'Ver'; });
      box.insertAdjacentHTML('afterbegin', '<div class="ajuda" style="margin-bottom:6px">Somente leitura — seu perfil consulta este cadastro, mas não altera.</div>');
    }
  }

  const pct = v => (v || v === 0) ? U.num(v) + '%' : '—';

  /* ── empresas do grupo ──────────────────────────────────
     Os CNPJs eram cadastro só de leitura: entravam por SQL e
     mudavam por SQL. Na prática isso significa que inativar uma
     empresa que parou de operar, ou acrescentar a filial que abre
     no mês que vem, depende de mim — e cadastro que depende de
     programador é cadastro que fica errado.

     INATIVAR é o caminho normal: a empresa sai do painel de
     Documentação, dos seletores de lançamento e dos filtros, e
     tudo o que já foi lançado por ela continua de pé. Documento no
     cofre continua guardado e localizável.

     EXCLUIR existe para o CNPJ digitado errado e nunca usado, e o
     banco é quem decide: a função confere TODAS as tabelas que
     apontam para empresas — lendo as chaves estrangeiras do
     catálogo, não uma lista escrita à mão que envelheceria — e
     recusa quando acha qualquer vínculo. */
  function empresas() {
    const lista = (D.empresas || []).filter(function (e) { return verInativos || e.ativo !== false; });
    const doc = id => (ERP.habilitacao && ERP.habilitacao._dados
      ? (ERP.habilitacao._dados().documentos || []).filter(function (d) { return d.empresa === id; }).length
      : null);
    return '<div class="ap-acoes">' +
        '<button class="btn-linha" id="cad-nova-empresa">+ Nova empresa</button>' +
        '<button class="btn-sm" id="cad-ver-inativos">' +
          (verInativos ? 'Esconder inativas' : 'Mostrar inativas') + '</button>' +
      '</div>' +
      '<table><thead><tr><th>Apelido</th><th>Razão social</th><th>CNPJ</th>' +
      '<th>Município</th><th>Papel</th><th class="num">Centros</th><th>Situação</th>' +
      '<th></th></tr></thead><tbody>' +
      lista.map(function (e) {
        const centros = D.centros.filter(function (c) { return c.empresa === e.id; }).length;
        const nd = doc(e.id);
        return '<tr' + (e.ativo === false ? ' class="cancelada"' : '') + '>' +
          '<td class="desc">' + U.esc(e.apelido || '—') + '</td>' +
          '<td class="sub">' + U.esc(e.nome || '—') + '</td>' +
          '<td class="mono">' + U.esc(U.cnpj ? U.cnpj(e.cnpj) : (e.cnpj || '—')) + '</td>' +
          '<td>' + U.esc((e.municipio || '—') + (e.uf ? '/' + e.uf : '')) + '</td>' +
          '<td>' + (e.matriz ? '<span class="badge b-aprovado">matriz</span>'
                             : '<span class="badge b-cancelado">filial</span>') + '</td>' +
          '<td class="num">' + centros + (nd === null ? '' : '<div class="sub">' + nd + ' doc.</div>') + '</td>' +
          '<td>' + (e.ativo === false ? '<span class="badge b-cancelado">inativa</span>'
                                      : '<span class="badge b-aprovado">ativa</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-emp="' + U.esc(e.id) + '">Editar</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="ajuda">Empresa <b>inativa</b> sai do painel de Documentação, dos seletores de ' +
      'lançamento e dos filtros — e tudo o que já foi lançado por ela continua de pé, inclusive os ' +
      'documentos no cofre. É o caminho para uma empresa que parou de operar.<br>' +
      '<b>Excluir</b> só funciona em CNPJ que nunca foi usado: o banco confere todas as tabelas ' +
      'que apontam para a empresa e recusa se achar qualquer vínculo, dizendo onde. ' +
      'O resto do sistema nunca apaga — cancela e estorna —, e esta é a exceção estreita para o ' +
      'cadastro que nasceu errado.</div>';
  }

  /* v152: um campo do bloco de RPS. Mostra o que ESTA empresa tem;
     vazio significa "herda do grupo", e o placeholder mostra o que
     seria herdado, para a pessoa ver o que vai sair no arquivo sem
     ter de adivinhar. */
  function campoRps(sufixo, rotulo, chave, herdado, ajuda) {
    const meu = herdado.meu[chave];
    const pad = herdado.base[chave];
    return '<div><label for="em-rps-' + sufixo + '">' + rotulo + '</label>' +
      '<input id="em-rps-' + sufixo + '" value="' + U.esc(meu == null ? '' : meu) + '"' +
      (pad ? ' placeholder="' + U.esc(pad) + ' (do grupo)"' : '') + '>' +
      (ajuda ? '<div class="sub">' + ajuda + '</div>' : '') + '</div>';
  }

  /* v247/v248: COMO A EMPRESA EMITE A NOTA DE SERVIÇO.
     Barueri recebe arquivo de RPS; a Novaped (Niterói) e a filial de
     Fortaleza emitem pelo Emissor Nacional (gov.br). Para o Emissor
     Nacional, os códigos fiscais ficam em PERFIS DE SERVIÇO — a Novaped
     tem dois (hospitalar e mão de obra) — e o jeito de preencher sem
     digitar código é importar o XML de uma nota que a contabilidade já
     emitiu. O certificado A1 fica guardado no servidor, cifrado. */
  let perfisEdit = [];
  const CP = [['nome', 'Nome do perfil', 'ex.: Hospitalar'], ['ctrib_nac', 'Cód. tributação nacional', '6 dígitos'],
    ['ctrib_mun', 'Cód. municipal', ''], ['nbs', 'NBS', '9 dígitos'], ['cst_piscofins', 'CST PIS/COFINS', '01, 08…'],
    ['aliq_pis', 'PIS %', '0,65'], ['aliq_cofins', 'COFINS %', '3,00'], ['ind_op', 'Indicador de operação', '030101'],
    ['cst_ibscbs', 'CST IBS/CBS', '000, 200…'], ['class_trib', 'Classificação IBS/CBS', '000001'],
    ['ptot_fed', 'Tributos fed. %', '8,30'], ['ptot_est', 'Tributos est. %', '0,00'], ['ptot_mun', 'Tributos mun. %', 'ISS']];
  const NUM_P = { aliq_pis: 1, aliq_cofins: 1, ptot_fed: 1, ptot_est: 1, ptot_mun: 1 };

  function htmlPerfis() {
    if (!perfisEdit.length) return '<div class="ajuda">Nenhum perfil ainda. O caminho curto: <b>Importar de uma NFS-e já ' +
      'emitida</b> — escolha o XML de uma nota de cada tipo de serviço que a empresa já emitiu no portal.</div>';
    return perfisEdit.map(function (p, k) {
      return '<div style="border:1px solid var(--borda,#ddd);border-radius:6px;padding:8px;margin:6px 0">' +
        '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between">' +
          '<label style="display:flex;gap:6px;align-items:center;font-weight:400;margin:0"><input type="radio" name="em-pf-padrao" ' +
            'value="' + k + '" style="width:auto"' + (p.padrao ? ' checked' : '') + '> padrão</label>' +
          (p.origem ? '<span class="sub">de ' + U.esc(p.origem) + '</span>' : '') +
          '<button class="btn-sm btn-cancelar" data-pf-tira="' + k + '" type="button">Remover</button></div>' +
        '<div class="row3">' + CP.map(function (c) {
          const val = p[c[0]] == null ? '' : (NUM_P[c[0]] ? U.num(p[c[0]]) : p[c[0]]);
          return '<div><label>' + c[1] + '</label><input data-pf="' + k + '" data-pf-campo="' + c[0] + '" value="' +
            U.esc(val) + '" placeholder="' + U.esc(c[2]) + '"></div>';
        }).join('') + '</div>' +
        /* v253: tipo de tributação do ISS (locação é "não incidência") e o
           texto fixo que vai no fim de toda nota desse serviço (isenção,
           dados bancários). */
        '<div class="row2"><div><label>Tributação do ISS</label><select data-pf="' + k + '" data-pf-campo="trib_issqn">' +
          [['1', 'Tributável'], ['2', 'Imunidade'], ['3', 'Exportação de serviço'], ['4', 'Não incidência (ex.: locação)']].map(function (o) {
            return '<option value="' + o[0] + '"' + (String(p.trib_issqn || '1') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select></div><div></div></div>' +
        '<label>Texto fixo no fim da descrição <span class="sub">(só entra na nota se quem emite marcar, vendo o texto)</span></label><textarea data-pf="' + k + '" data-pf-campo="texto_complementar" rows="3" ' +
          'placeholder="ex.: observação de isenção, dados bancários">' + U.esc(p.texto_complementar || '') + '</textarea>' +
        '</div>';
    }).join('');
  }

  function blocoEmissao(e) {
    const n = (e && e.nfse) || {};
    perfisEdit = (n.perfis || []).map(function (p) { return Object.assign({}, p); });
    const v = k => U.esc(n[k] == null ? '' : n[k]);
    const opt = (val, txt, atual) => '<option value="' + val + '"' + (String(atual) === val ? ' selected' : '') + '>' + txt + '</option>';
    const modo = n.modo || 'rps_prefeitura';
    return '<h2 style="font-size:12px;margin:16px 0 6px">Emissão de NFS-e</h2>' +
      '<div class="row2"><div><label for="em-nf-modo">Como esta empresa emite</label><select id="em-nf-modo">' +
        opt('rps_prefeitura', 'Arquivo de RPS da prefeitura (Barueri)', modo) +
        opt('nacional', 'Emissor Nacional (gov.br — NFS-e padrão nacional)', modo) +
        opt('portal_manual', 'Portal próprio da prefeitura, emitido à mão (ex.: ISS Fortaleza)', modo) +
      '</select></div>' +
      '<div class="so-nac"' + (modo === 'nacional' ? '' : ' style="display:none"') + '><label for="em-nf-amb">Ambiente do Emissor Nacional</label><select id="em-nf-amb">' +
        opt('restrita', 'Produção restrita (teste, sem valor fiscal)', n.ambiente || 'restrita') +
        opt('producao', 'Produção (nota com valor fiscal)', n.ambiente || 'restrita') +
      '</select></div></div>' +
      '<div id="em-nf-nac"' + (modo === 'nacional' || modo === 'portal_manual' ? '' : ' style="display:none"') + '>' +
      '<div class="ajuda so-portal"' + (modo === 'portal_manual' ? '' : ' style="display:none"') + '>A nota é emitida no portal da ' +
        'prefeitura, à mão. O sistema não gera arquivo de RPS para esta empresa: na aba RPS do faturamento, cada cobrança ' +
        'tem a <b>folha de emissão</b> com os dados e os códigos abaixo, para digitar no portal. Depois, importe o XML em Notas emitidas.</div>' +
      '<div class="row3 so-nac"' + (modo === 'nacional' ? '' : ' style="display:none"') + '>' +
        '<div><label for="em-nf-serie">Série da DPS</label><input id="em-nf-serie" value="' + v('serie_dps') + '" maxlength="5" placeholder="1"></div>' +
        '<div><label for="em-nf-prox">Começar a numeração em</label><input id="em-nf-prox" value="' + v('prox_dps') + '" inputmode="numeric" placeholder="1"></div>' +
        '<div><label for="em-nf-sn">Simples Nacional</label><select id="em-nf-sn">' +
          opt('1', 'Não optante', n.op_simp_nac || '1') + opt('3', 'Optante — ME/EPP', n.op_simp_nac || '1') +
          opt('2', 'MEI', n.op_simp_nac || '1') + '</select></div>' +
      '</div>' +
      '<div class="so-nac"' + (modo === 'nacional' ? '' : ' style="display:none"') + '><label for="em-nf-lei">Leiaute da DPS</label><select id="em-nf-lei">' +
        opt('auto', 'Automático — NT 009 na produção restrita, atual na produção', n.leiaute_dps || 'auto') +
        opt('nt009', 'Sempre NT 009 (Reforma Tributária)', n.leiaute_dps || 'auto') +
        opt('antigo', 'Sempre o atual (anterior à NT 009)', n.leiaute_dps || 'auto') + '</select>' +
        '<div class="ajuda">Deixe em Automático. Quando a produção passar a exigir a NT 009 (a Sefin recusa com E1235), troque para "Sempre NT 009".</div></div>' +
      '<div class="row2">' +
        '<div><label for="em-nf-fone">Telefone (vai na nota)</label><input id="em-nf-fone" value="' + v('fone') + '" inputmode="numeric"></div>' +
        '<div><label for="em-nf-email">E-mail (vai na nota)</label><input id="em-nf-email" value="' + v('email') + '"></div>' +
      '</div>' +
      '<div class="ajuda so-nac"' + (modo === 'nacional' ? '' : ' style="display:none"') + '>A série precisa ser DIFERENTE da que o portal usa (o Emissor Nacional web usa 70000): ' +
        'série e número repetidos são recusados. O sistema reserva os números no servidor — duas pessoas ' +
        'emitindo ao mesmo tempo nunca pegam o mesmo.</div>' +
      '<h3 style="font-size:12px;margin:12px 0 4px">Perfis de serviço</h3>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<label class="btn-sm" style="cursor:pointer;margin:0">Importar de uma NFS-e já emitida (XML)' +
          '<input type="file" id="em-pf-xml" accept=".xml" multiple style="display:none"></label>' +
        '<button class="btn-sm" id="em-pf-novo" type="button">+ Perfil em branco</button></div>' +
      '<div id="em-pf-lista">' + htmlPerfis() + '</div>' +
      '</div>' +
      /* v330: O CERTIFICADO VALE PARA QUALQUER EMPRESA, não só para quem
         emite pelo Emissor Nacional: com ele o sistema baixa do Ambiente
         Nacional as notas que a empresa emitiu ou recebeu — inclusive as
         de um período em que ela estava em outro município (a matriz, em
         Petrópolis, de jan. a abr./2026). */
      (e ? '<div><h3 style="font-size:12px;margin:12px 0 4px">Certificado digital (A1)</h3>' +
        '<div class="ajuda" style="margin:0 0 4px">Serve para emitir pelo Emissor Nacional e para baixar em lote, em ' +
          'Faturamento › Notas do portal, as NFS-e do padrão nacional desta empresa — mesmo que hoje ela emita por outro meio.</div>' +
        '<div id="em-cert-status" class="ajuda">Consultando o servidor…</div>' +
        '<div class="row3"><div><label for="em-cert-arq">Arquivo .pfx</label><input type="file" id="em-cert-arq" accept=".pfx,.p12" style="border:none;padding:0"></div>' +
        '<div><label for="em-cert-senha">Senha do certificado</label><input type="password" id="em-cert-senha" autocomplete="new-password"></div>' +
        '<div style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap">' +
          '<button class="btn-sm btn-aprovar" id="em-cert-enviar" type="button">Guardar certificado</button>' +
          '<button class="btn-sm" id="em-cert-testar" type="button">Testar conexão</button>' +
          '<button class="btn-sm btn-cancelar" id="em-cert-tirar" type="button">Remover</button>' +
          '<button class="btn-sm so-nac" id="em-nota-teste" type="button" title="só em produção restrita"' + (modo === 'nacional' ? '' : ' style="display:none"') + '>Emitir nota de teste</button></div></div>' +
        '<div class="ajuda">O arquivo e a senha vão direto para a função do servidor, que confere se o certificado é ' +
          'desta empresa e o guarda cifrado. Ninguém — nem o administrador — consegue baixá-lo de volta pelo sistema.</div>' +
        '</div>' : '');
  }

  function lerPerfisDaTela() {
    document.querySelectorAll('[data-pf]').forEach(function (el) {
      const p = perfisEdit[Number(el.dataset.pf)], c = el.dataset.pfCampo;
      if (!p) return;
      const t = String(el.value || '').trim();
      p[c] = NUM_P[c] ? (t === '' ? null : U.parseValor(t)) : t;
    });
    const pad = document.querySelector('input[name="em-pf-padrao"]:checked');
    perfisEdit.forEach(function (p, k) { p.padrao = pad ? Number(pad.value) === k : k === 0; });
  }
  function redesenharPerfis() {
    const box = U.el('em-pf-lista');
    if (!box) return;
    box.innerHTML = htmlPerfis();
    box.querySelectorAll('[data-pf-tira]').forEach(function (b) {
      b.addEventListener('click', function () { lerPerfisDaTela(); perfisEdit.splice(Number(this.dataset.pfTira), 1); redesenharPerfis(); });
    });
  }

  function ligarEmissao(e) {
    if (!U.el('em-nf-modo')) return;
    U.el('em-nf-modo').addEventListener('change', function () {
      U.el('em-nf-nac').style.display = this.value === 'nacional' || this.value === 'portal_manual' ? '' : 'none';
      const v = this.value;
      document.querySelectorAll('.so-nac').forEach(function (x) { x.style.display = v === 'nacional' ? '' : 'none'; });
      document.querySelectorAll('.so-portal').forEach(function (x) { x.style.display = v === 'portal_manual' ? '' : 'none'; });
      document.querySelectorAll('.so-rps').forEach(function (x) { x.style.display = v === 'rps_prefeitura' ? '' : 'none'; });
      if (this.value === 'nacional') atualizarCert(e);
    });
    redesenharPerfis();
    U.el('em-pf-novo').addEventListener('click', function () {
      lerPerfisDaTela(); perfisEdit.push({ id: S.proximoId('pf'), nome: '', padrao: !perfisEdit.length }); redesenharPerfis();
    });
    U.el('em-pf-xml').addEventListener('change', function () {
      lerPerfisDaTela();
      const arqs = Array.prototype.slice.call(this.files || []);
      Promise.all(arqs.map(function (a) { return a.text(); })).then(function (txts) {
        let novos = 0, erros = [];
        txts.forEach(function (t, k) {
          const r = ERP.nfse.ler(t);
          const nota = r.notas && r.notas[0];
          if (!nota || nota.padrao !== 'nacional') { erros.push(arqs[k].name + ': não é NFS-e do padrão nacional'); return; }
          const cnpjEmp = String(U.val('em-cnpj') || '').replace(/\D/g, '');
          if (cnpjEmp && nota.prestador_doc !== cnpjEmp) { erros.push(arqs[k].name + ': a nota é do CNPJ ' + nota.prestador_doc); return; }
          const pf = ERP.dpsNacional.perfilDaNota(nota, nota.trib_municipal ? '' : '');
          pf.nome = /^04/.test(pf.ctrib_nac) ? 'Serviços médicos' : /^17/.test(pf.ctrib_nac) ? 'Mão de obra' : 'Serviço ' + pf.ctrib_nac;
          const igual = perfisEdit.find(function (x) { return x.ctrib_nac === pf.ctrib_nac && x.cst_piscofins === pf.cst_piscofins &&
            x.class_trib === pf.class_trib && x.ind_op === pf.ind_op; });
          if (igual) return;
          if (perfisEdit.some(function (x) { return x.nome === pf.nome; })) pf.nome += ' (' + pf.class_trib + ')';
          pf.id = S.proximoId('pf'); pf.padrao = !perfisEdit.length;
          perfisEdit.push(pf); novos++;
          const f = nota.fiscal || {};
          const pre = (id, val) => { const el = U.el(id); if (el && !el.value && val) el.value = val; };
          pre('em-nf-fone', f.fone); pre('em-nf-email', f.email); pre('em-ibge', f.c_loc_emi);
          if (f.op_simp_nac && U.el('em-nf-sn')) U.el('em-nf-sn').value = f.op_simp_nac;
        });
        redesenharPerfis();
        ERP.app.aviso(novos + ' perfil(is) importado(s)' + (erros.length ? ' · ' + erros.join(' · ') : '') +
          '. Confira os nomes e marque o padrão.', erros.length ? 'erro' : 'ok');
      });
      this.value = '';
    });
    if (e) ligarCert(e);
    if (e) atualizarCert(e);
  }

  const chamarNfse = (corpo) => ERP.persistencia.chamarNfse(corpo);
  function atualizarCert(e) {
    const box = U.el('em-cert-status');
    if (!box || !ERP.persistencia || !ERP.persistencia.chamarNfse) { if (box) box.textContent = 'Sem conexão com o servidor.'; return; }
    chamarNfse({ acao: 'status' }).then(function (r) {
      if (!U.el('em-cert-status')) return;
      if (r.erro) { box.innerHTML = '<span class="erro">' + U.esc(r.erro) + '</span>'; return; }
      const c = (r.certificados || []).find(function (x) { return x.empresa === e.id; });
      box.innerHTML = c
        ? '<span class="badge b-pago">guardado</span> ' + U.esc(c.titular || '') + ' · CNPJ ' + U.esc(c.cnpj_certificado || '?') +
          ' · vale até <b>' + U.fData(String(c.valido_ate).slice(0, 10)) + '</b> · enviado por ' + U.esc(c.enviado_por || '?') +
          ' em ' + U.fData(String(c.enviado_em).slice(0, 10))
        : '<span class="badge b-vencido">sem certificado</span> Envie o .pfx da empresa para emitir pelo sistema.';
    });
  }
  /* v254: NOTA DE TESTE sem depender de faturamento liberado. Só em
     produção restrita (sem valor fiscal); não toca esteira nem contas a
     receber. Serve para validar certificado, perfil e tomador antes de
     virar para produção. */
  function notaDeTeste(e) {
    const cad = D.empresaPor(e.id) || {};
    const n = cad.nfse || {};
    if ((U.val('em-nf-amb') || n.ambiente) !== 'restrita' || n.ambiente !== 'restrita') {
      return ERP.app.aviso('Nota de teste só em PRODUÇÃO RESTRITA: deixe o ambiente em "Produção restrita" e salve a empresa antes.', 'erro');
    }
    const perfis = (n.perfis || []);
    if (!perfis.length || !n.serie_dps) return ERP.app.aviso('Salve antes a série da DPS e pelo menos um perfil de serviço.', 'erro');
    const clientes = (D.clientes || []).filter(function (c) { return c.ativo !== false && String(c.documento || '').replace(/\D/g, '').length >= 11; })
      .sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome), 'pt-BR'); });
    ERP.app.modal({
      titulo: 'Nota de teste · ' + U.esc(cad.apelido || cad.nome),
      corpo: '<div class="ajuda">Emite uma NFS-e em <b>produção restrita</b> — o ambiente de teste da Receita, ' +
          'sem valor fiscal. Nada muda no faturamento nem no contas a receber.</div>' +
        '<label for="nt-cli">Tomador</label><select id="nt-cli">' + clientes.map(function (c) {
          return '<option value="' + U.esc(c.id) + '">' + U.esc(c.nome) + '</option>'; }).join('') + '</select>' +
        '<div class="row2"><div><label for="nt-pf">Perfil</label><select id="nt-pf">' + perfis.map(function (p) {
          return '<option value="' + U.esc(p.id) + '"' + (p.padrao ? ' selected' : '') + '>' + U.esc(p.nome) + '</option>'; }).join('') + '</select></div>' +
        '<div><label for="nt-valor">Valor</label><input id="nt-valor" value="1,00" inputmode="decimal"></div></div>' +
        '<label style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="nt-iss"> ISS retido pelo tomador</label>' +
        '<div class="sub" id="nt-iss-dica"></div>' +
        '<label for="nt-desc">Descrição</label><input id="nt-desc" value="NOTA DE TESTE - PRODUCAO RESTRITA - SEM VALOR FISCAL">' +
        '<div id="nt-res" class="ajuda"></div>',
      aoAbrir: function () {
        /* O ISS retido acompanha o cadastro do cliente — é o que a nota
           real vai levar, e é o que a regra do município confere (E0657). */
        const marca = function () {
          const cli = D.clientes.find(function (c) { return c.id === U.val('nt-cli'); }) || {};
          const iss = (cli.retencoes || []).find(function (r) { return /ISS/i.test(r.tributo || ''); });
          U.el('nt-iss').checked = !!iss;
          U.el('nt-iss-dica').textContent = iss ? 'O cadastro deste cliente retém ISS (' + U.num(iss.aliquota) + '%).' :
            'O cadastro deste cliente não retém ISS.';
        };
        U.el('nt-cli').addEventListener('change', marca); marca();
      },
      acoes: [{ txt: 'Emitir teste', cls: 'btn-aprovar', fn: async function () {
        const btn = document.querySelector('.modal .btn-aprovar'); if (btn) btn.disabled = true;
        const res = U.el('nt-res');
        const cli = D.clientes.find(function (c) { return c.id === U.val('nt-cli'); }) || {};
        const pf = perfis.find(function (p) { return p.id === U.val('nt-pf'); });
        const valor = U.parseValor(U.val('nt-valor'));
        const ed = S.empresaParaDps(e.id);
        res.textContent = 'Reservando o número da DPS…';
        const rv = await ERP.persistencia.chamarNfse({ acao: 'reservar', empresa: e.id, ambiente: 'restrita', serie: ed.serie, minimo: ed.prox });
        if (rv.erro) { res.innerHTML = '<span class="erro">' + U.esc(rv.erro) + '</span>'; if (btn) btn.disabled = false; return; }
        const dps = ERP.dpsNacional.montar({ empresa: ed, perfil: pf, ambiente: 'restrita', serie: ed.serie, numero: rv.numero, item: {
          tomador_documento: cli.documento, tomador_nome: cli.nome, tomador_ibge: cli.codigo_ibge, tomador_cep: cli.cep,
          tomador_endereco: cli.endereco, tomador_numero: cli.numero, tomador_complemento: cli.complemento,
          tomador_bairro: cli.bairro, tomador_email: cli.email, valor: valor, discriminacao: U.val('nt-desc'),
          competencia: U.mesAtual(),
          retencoes: U.el('nt-iss').checked ? [{ tributo: 'ISS', valor: Math.max(0.01, Math.round(valor * 2) / 100) }] : [],
          local_prestacao: cli.codigo_ibge || ed.codigo_ibge } });
        if (dps.erros) { res.innerHTML = '<span class="erro">' + U.esc(dps.erros.join(' · ')) + '</span>'; if (btn) btn.disabled = false; return; }
        res.textContent = 'Enviando à Sefin (DPS ' + rv.numero + ')…';
        const r = await ERP.persistencia.chamarNfse({ acao: 'emitir', empresa: e.id, ambiente: 'restrita', dps_xml: dps.xml, referencia: 'teste' });
        if (btn) btn.disabled = false;
        if (!r.ok) {
          res.innerHTML = '<span class="badge b-vencido">recusada</span> <span class="erro">' + U.esc(r.erro ||
            (r.erros || []).map(ERP.dpsNacional.textoRejeicao).join(' · ') ||
            ('Sefin respondeu ' + r.status + ' ' + JSON.stringify(r.resposta || '').slice(0, 300))) + '</span>';
          return;
        }
        res.innerHTML = '<span class="badge b-pago">NFS-e ' + U.esc(r.numero) + ' (teste)</span> chave <span class="mono">' + U.esc(r.chave) + '</span> ' +
          '<button class="btn-sm" id="nt-xml" type="button">Baixar XML</button>' +
          '<div class="sub">Confira em www.producaorestrita.nfse.gov.br/EmissorNacional › Notas emitidas.</div>';
        U.el('nt-xml').addEventListener('click', function () {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([r.nfse_xml || ''], { type: 'text/xml' }));
          a.download = 'NFSe-teste-' + r.chave + '.xml'; a.click();
        });
      } }]
    });
  }

  function ligarCert(e) {
    if (!U.el('em-cert-enviar')) return;
    U.el('em-nota-teste').addEventListener('click', function () { notaDeTeste(e); });
    const chamar = chamarNfse;
    U.el('em-cert-enviar').addEventListener('click', function () {
      const arq = (U.el('em-cert-arq').files || [])[0];
      if (!arq) return ERP.app.aviso('Escolha o arquivo .pfx.', 'erro');
      if (!U.val('em-cert-senha')) return ERP.app.aviso('Informe a senha do certificado.', 'erro');
      const leitor = new FileReader();
      leitor.onload = function () {
        const b64 = String(leitor.result).replace(/^data:[^,]*,/, '');
        chamar({ acao: 'certificado', empresa: e.id, pfx_b64: b64, senha: U.val('em-cert-senha') }).then(function (r) {
          U.el('em-cert-senha').value = ''; U.el('em-cert-arq').value = '';
          if (r.erro) return ERP.app.aviso('Certificado não guardado: ' + r.erro, 'erro');
          ERP.app.aviso('Certificado guardado — ' + (r.titular || '') + ', vale até ' + U.fData(String(r.valido_ate).slice(0, 10)) + '.', 'ok');
          if (ERP.loteNacional) ERP.loteNacional.esquecerCertificados();
          atualizarCert(e);
        });
      };
      leitor.readAsDataURL(arq);
    });
    U.el('em-cert-testar').addEventListener('click', function () {
      const amb = U.val('em-nf-amb') || 'restrita';
      U.el('em-cert-status').textContent = 'Testando conexão com a Sefin (' + (amb === 'producao' ? 'produção' : 'produção restrita') + ')…';
      chamar({ acao: 'testar', empresa: e.id, ambiente: amb }).then(function (r) {
        const box = U.el('em-cert-status');
        if (!box) return;
        box.innerHTML = (r.ok ? '<span class="badge b-pago">conexão OK</span> A Sefin aceitou o certificado (HTTP ' + r.status + ').'
          : '<span class="badge b-vencido">falhou</span> ' + U.esc(r.erro || ('HTTP ' + r.status + ' — ' + (r.resposta || '')))) +
          '<div class="sub">via ' + U.esc(r.via || '—') + (r.tentativas && r.tentativas.length ? ' · ' + U.esc(r.tentativas.join(' | ')) : '') + '</div>';
      });
    });
    U.el('em-cert-tirar').addEventListener('click', function () {
      chamar({ acao: 'remover', empresa: e.id }).then(function (r) {
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.aviso('Certificado removido do servidor.', 'ok'); atualizarCert(e);
      });
    });
  }

  function lerEmissao() {
    if (!U.el('em-nf-modo')) return { ok: true, nfse: null };
    lerPerfisDaTela();
    const modo = U.val('em-nf-modo');
    const prox = (U.val('em-nf-prox') || '').replace(/\D/g, '');
    const serie = (U.val('em-nf-serie') || '').replace(/\D/g, '');
    const perfis = perfisEdit.map(function (p, k) {
      const cod = String(p.ctrib_nac || '').replace(/\D/g, '');
      /* v258: código 99.xx.xx é "sem incidência de ISSQN e ICMS" — a Sefin
         recusa (E0532) se a tributação do ISS não for 4. */
      return Object.assign({}, p, { id: p.id || S.proximoId('pf'),
        ctrib_nac: cod, nbs: String(p.nbs || '').replace(/\D/g, ''),
        trib_issqn: /^99/.test(cod) ? '4' : (p.trib_issqn || '1') });
    });
    if (modo === 'nacional' || modo === 'portal_manual') {
      if (modo === 'nacional' && serie === '70000') return { erro: ['em-nf-serie', 'A série 70000 é a do Emissor Nacional web — use outra (ex.: 1).'] };
      const ruim = perfis.find(function (p) { return !p.nome || p.ctrib_nac.length !== 6; });
      if (ruim) return { erro: ['em-pf-novo', 'Todo perfil precisa de nome e código de tributação nacional com 6 dígitos.'] };
    }
    return { ok: true, nfse: {
      modo: modo, ambiente: U.val('em-nf-amb') || 'restrita',
      serie_dps: serie || null, prox_dps: prox ? Number(prox) : null,
      op_simp_nac: U.val('em-nf-sn') || '1', leiaute_dps: U.val('em-nf-lei') || 'auto',
      fone: (U.val('em-nf-fone') || '').replace(/\D/g, '') || null, email: (U.val('em-nf-email') || '').trim() || null,
      perfis: perfis
    } };
  }

  function editarEmpresa(id) {
    const e = id ? (D.empresas || []).find(function (x) { return x.id === id; }) : null;
    const v = (campo, pad) => U.esc(e ? (e[campo] == null ? '' : e[campo]) : (pad || ''));
    const r = { meu: (e && e.rps) || {}, base: (D.empresa && D.empresa.rps) || {} };
    ERP.app.modal({
      titulo: e ? 'Empresa · ' + (e.apelido || e.nome) : 'Nova empresa',
      corpo:
        '<div class="row2">' +
          '<div><label for="em-apelido">Apelido <span class="sub">(como aparece nas telas)</span>' +
            '</label><input id="em-apelido" value="' + v('apelido') + '" maxlength="30"></div>' +
          '<div><label for="em-cnpj">CNPJ</label><input id="em-cnpj" value="' + v('cnpj') +
            '" inputmode="numeric" placeholder="00.000.000/0000-00"></div>' +
        '</div>' +
        '<label for="em-nome">Razão social</label>' +
        '<input id="em-nome" value="' + v('nome') + '" maxlength="120">' +
        '<div class="row2">' +
          '<div><label for="em-mun">Município</label><input id="em-mun" value="' + v('municipio') +
            '" maxlength="60"></div>' +
          '<div><label for="em-uf">UF</label><input id="em-uf" value="' + v('uf') +
            '" maxlength="2" style="text-transform:uppercase"></div>' +
          '<div><label for="em-ibge">Código IBGE <span class="sub">(opcional)</span></label>' +
            '<input id="em-ibge" value="' + v('codigo_ibge') + '" inputmode="numeric"></div>' +
          '<div><label for="em-im">Inscrição municipal <span class="sub">(opcional)</span></label>' +
            '<input id="em-im" value="' + v('inscricao_municipal') + '"></div>' +
        '</div>' +
        /* v152: OS CÓDIGOS FISCAIS DO RPS GANHARAM TELA.

           Eles existiam nos dados e só podiam ser mudados por
           script no banco. Foi isso que fez a prefeitura devolver
           216, 807, 817 e 818 a noite inteira: o código de
           atividade errado estava trancado no código-fonte, e não
           havia onde corrigir. */
        /* v259: o bloco do arquivo de RPS só aparece para quem emite por
           arquivo de RPS — na Novaped (Emissor Nacional) e na filial CE
           (portal) ele não é usado e confundia: os códigos dessas
           empresas ficam nos PERFIS de serviço, mais abaixo. */
        '<div class="so-rps"' + (((e && e.nfse) || {}).modo && e.nfse.modo !== 'rps_prefeitura' ? ' style="display:none"' : '') + '>' +
        '<h2 style="font-size:12px;margin:16px 0 6px">Emissão de RPS <span class="sub">— ' +
          'códigos fiscais desta empresa, como a prefeitura dela os conhece</span></h2>' +
        '<div class="row3">' +
          campoRps('serv', 'Código de atividade', 'codigo_servico', r,
            'O da prefeitura, não o item da LC 116. Aparece em qualquer NF já emitida.') +
          campoRps('nbs', 'Código NBS', 'nbs', r,
            'Corresponde aos 4 primeiros dígitos do código de atividade.') +
          campoRps('indop', 'Indicador de operação', 'ind_operacao', r,
            'Anexo VII do portal nacional.') +
        '</div>' +
        '<div class="row3">' +
          campoRps('ctrib', 'Classificação tributária IBS/CBS', 'class_trib', r,
            'Tabela da SVRS. O CST abaixo tem de ser os 3 primeiros dígitos dela.') +
          campoRps('strib', 'Situação tributária (CST)', 'sit_trib', r, '') +
          campoRps('serie', 'Série do RPS', 'serie', r, '') +
        '</div>' +
        '<div class="ajuda">Em branco, a empresa herda o que estiver configurado para o grupo. ' +
          'Código errado aqui não trava nada aqui — volta como arquivo recusado pela prefeitura.</div>' +
        '</div>' +
        blocoEmissao(e) +
        '<label class="hb-marca" style="display:flex;margin-top:10px">' +
          '<input type="checkbox" id="em-matriz"' + (e && e.matriz ? ' checked' : '') + '> ' +
          '<span>É a matriz do grupo <span class="sub">— o documento marcado como "Único" em ' +
          'Documentação vale para a matriz e suas filiais de mesma raiz de CNPJ</span></span></label>' +
        (e ? '<label class="hb-marca" style="display:flex;margin-top:4px">' +
             '<input type="checkbox" id="em-ativo"' + (e.ativo !== false ? ' checked' : '') + '> ' +
             '<span>Ativa</span></label>' +
             '<div class="ajuda">Desmarcar tira a empresa do painel de Documentação e dos ' +
             'seletores. Nada é apagado.</div>' : ''),
      acoes: [{ txt: e ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () { salvarEmpresa(id); } }]
        .concat(e ? [{ txt: 'Excluir', cls: 'btn-cancelar', fn: function () { excluirEmpresa(id); } }] : []),
      aoAbrir: function () { ligarEmissao(e); }
    });
  }

  function salvarEmpresa(id) {
    const apelido = (U.val('em-apelido') || '').trim();
    const nome = (U.val('em-nome') || '').trim();
    const cnpjCru = (U.val('em-cnpj') || '').replace(/\D/g, '');
    if (!apelido) return ERP.app.erroCampo('em-apelido', 'Dê um apelido à empresa.');
    if (!nome) return ERP.app.erroCampo('em-nome', 'Informe a razão social.');
    /* O CNPJ é conferido pelo dígito, não pelo tamanho: CNPJ errado
       aqui vira arquivo de remessa recusado pelo banco e certidão
       emitida para outra empresa. */
    if (!U.cnpjValido(cnpjCru)) {
      return ERP.app.erroCampo('em-cnpj', 'CNPJ inválido — confira os dígitos.');
    }
    const repetido = (D.empresas || []).some(function (x) {
      return x.id !== id && String(x.cnpj || '').replace(/\D/g, '') === cnpjCru;
    });
    if (repetido) return ERP.app.erroCampo('em-cnpj', 'Já existe empresa com este CNPJ.');

    const campos = {
      apelido: apelido, nome: nome, cnpj: cnpjCru,
      municipio: U.val('em-mun') || null,
      uf: (U.val('em-uf') || '').toUpperCase().slice(0, 2) || null,
      codigo_ibge: (U.val('em-ibge') || '').replace(/\D/g, '') || null,
      /* v152: a prefeitura MOSTRA a inscrição pontuada (4.BX896-2) e
         o campo do arquivo tem 7 posições exatas — a pontuação
         empurra o último caractere para fora e a remessa volta com
         erro 101, sem dizer por quê. Guarda limpo, aceite como
         vier. */
      inscricao_municipal: (U.val('em-im') || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase() || null,
      matriz: !!(U.el('em-matriz') && U.el('em-matriz').checked)
    };

    /* v152: os códigos fiscais do RPS. Vazio quer dizer "herda do
       grupo", então campo em branco é omissão, não zero. */
    const rps = {};
    [['serv', 'codigo_servico'], ['nbs', 'nbs'], ['indop', 'ind_operacao'],
     ['ctrib', 'class_trib'], ['strib', 'sit_trib'], ['serie', 'serie']
    ].forEach(function (par) {
      const el = U.el('em-rps-' + par[0]);
      if (!el) return;
      const txt = String(el.value || '').trim().toUpperCase();
      if (txt) rps[par[1]] = txt;
    });
    /* A ÚNICA correspondência que dá para conferir sem as tabelas
       oficiais, e o layout a enuncia: o CST é exatamente os 3
       primeiros dígitos da classificação tributária. As outras
       (atividade × NBS × indicador × classificação) dependem dos
       Anexos VII e VIII e só a prefeitura valida. */
    if (rps.class_trib && rps.sit_trib && rps.class_trib.slice(0, 3) !== rps.sit_trib) {
      return ERP.app.erroCampo('em-rps-strib',
        'O CST tem de ser os 3 primeiros dígitos da classificação tributária (' +
        rps.class_trib.slice(0, 3) + ').');
    }
    if (U.el('em-rps-serv') || Object.keys(rps).length) campos.rps = rps;
    const em = lerEmissao();
    if (em.erro) return ERP.app.erroCampo(em.erro[0], em.erro[1]);
    if (em.nfse) campos.nfse = em.nfse;
    if (em.nfse && em.nfse.modo === 'nacional' && !campos.codigo_ibge) {
      return ERP.app.erroCampo('em-ibge', 'Para o Emissor Nacional, informe o código IBGE do município (7 dígitos).');
    }
    if (id) {
      const e = (D.empresas || []).find(function (x) { return x.id === id; });
      Object.assign(e, campos);
      e.ativo = !U.el('em-ativo') || U.el('em-ativo').checked;
      S.logarCadastro('empresa', id, 'alterou empresa', apelido);
    } else {
      campos.id = S.proximoId('emp');
      campos.ativo = true;
      (D.empresas = D.empresas || []).push(campos);
      S.logarCadastro('empresa', campos.id, 'cadastrou empresa', apelido);
    }
    ERP.app.fecharModal();
    ERP.app.aviso('Empresa salva.', 'ok');
    render();
  }

  async function excluirEmpresa(id) {
    const e = (D.empresas || []).find(function (x) { return x.id === id; });
    if (!e) return;
    const c = ERP.auth && ERP.auth.cliente && ERP.auth.cliente();
    if (!c) {
      return ERP.app.aviso('Excluir empresa exige conexão com o banco. ' +
        'Para tirá-la das telas, desmarque "Ativa".', 'erro');
    }
    const r = await c.rpc('excluir_empresa', { p_id: id });
    if (r.error) {
      return ERP.app.aviso('Não excluiu: ' + (/does not exist|schema cache/i.test(r.error.message)
        ? 'a função de exclusão ainda não existe no banco. Rode supabase/52-ATUALIZAR-v110.sql.'
        : r.error.message), 'erro');
    }
    const res = r.data || {};
    if (!res.ok) {
      if (res.motivo === 'tem_movimento') {
        return ERP.app.aviso('Esta empresa tem movimento e não pode ser excluída: ' +
          res.onde + '. Desmarque "Ativa" para tirá-la das telas sem perder nada.', 'erro');
      }
      return ERP.app.aviso('Não excluiu: ' + (res.motivo || 'motivo não informado'), 'erro');
    }
    D.empresas = (D.empresas || []).filter(function (x) { return x.id !== id; });
    S.logarCadastro('empresa', id, 'excluiu empresa', e.apelido || e.nome || id);
    ERP.app.fecharModal();
    ERP.app.aviso('Empresa excluída — ela não tinha nenhum vínculo.', 'ok');
    render();
  }

  /* ── atestados de capacidade técnica ────────────────────
     Atestado é o que sustenta a habilitação técnica em licitação, e o
     hospital demora a emitir. A tela avisa de quem já passou do prazo
     (6 meses por padrão, ajustável por cliente) e monta o histórico do
     período pra anexar ao pedido — é o que o hospital precisa receber
     pra conseguir escrever o documento. */
  function atestados() {
    const pend = S.atestadosPendentes();
    const comProjeto = D.clientes.filter(function (c) { return D.projetosDoCliente(c.id).length; });
    const pendIds = {};
    pend.forEach(function (p) { pendIds[p.cliente.id] = p; });
    const linha = function (cli) {
      const p = pendIds[cli.id];
      const ult = S.atestadosDoCliente(cli.id)[0];
      const pres = S.prestacaoDoCliente(cli.id);
      const meses = cli.atestado_periodicidade || 6;
      return '<tr' + (p ? ' class="atrasada"' : '') + '>' +
        '<td class="desc" title="' + U.esc(cli.nome + ' — ' + D.projetosDoCliente(cli.id).map(function (x) { return x.curto; }).join(' · ')) + '"><div class="corta" style="--corta:260px">' + U.esc(cli.nome) + '</div>' +
          '<div class="sub corta" style="--corta:260px">' + D.projetosDoCliente(cli.id).map(function (x) { return U.esc(x.curto); }).join(' · ') + '</div></td>' +
        '<td class="mono">' + (cli.atestado_em ? U.fData(cli.atestado_em) : '—') +
          (ult && ult.numero ? '<div class="sub">' + U.esc(ult.numero) + '</div>' : '') + '</td>' +
        '<td class="sub">a cada ' + meses + ' meses</td>' +
        '<td>' + (p
          ? '<span class="badge b-vencido">' + (p.nunca ? 'nunca pedido' : 'vencido há ' + p.dias + ' dias') + '</span>' +
            (p.solicitado_em ? '<div class="sub">pedido em ' + U.fData(p.solicitado_em) + ' — aguardando</div>' : '')
          : (cli.atestado_dispensado ? '<span class="sub">dispensado</span>'
            : pres.comps.length ? '<span class="badge b-pago">em dia</span>' : '<span class="sub">sem prestação</span>')) + '</td>' +
        '<td class="sub">' + (pres.comps.length
          ? pres.comps.length + ' competência(s) · até ' + U.fComp(pres.comps[pres.comps.length - 1]) : '—') + '</td>' +
        '<td class="acoes" style="white-space:normal;width:1%">' +
          '<button class="btn-sm btn-aprovar" data-at-hist="' + cli.id + '" style="margin-bottom:3px">Histórico para o atestado</button> ' +
          '<button class="btn-sm" data-at-reg="' + cli.id + '">Registrar</button></td></tr>';
    };
    return '<h2>Atestados de capacidade técnica' +
        '<span class="sub">um pedido a cada ' + 6 + ' meses por cliente, com o histórico do período</span></h2>' +
      '<div class="pr-confere">' +
        '<span>Clientes com prestação <b>' + comProjeto.length + '</b></span>' +
        '<span>A atualizar <b class="' + (pend.length ? 'erro' : '') + '">' + pend.length + '</b></span>' +
      '</div>' +
      '<div class="ajuda">O alerta nasce quando há prestação registrada (medição, fechamento ou nota) e o ' +
        'último atestado passou do prazo. Registrar o atestado recebido reinicia a contagem.</div>' +
      '<table><thead><tr><th>Cliente</th><th>Último atestado</th><th>Periodicidade</th><th>Situação</th>' +
        '<th>Prestação registrada</th><th></th></tr></thead><tbody>' +
        (comProjeto.length ? comProjeto.map(linha).join('')
          : '<tr><td colspan="6" class="vazio"><strong>Nenhum cliente com projeto ligado.</strong></td></tr>') +
      '</tbody></table>';
  }

  /* Histórico do período: o que foi prestado, em que meses e quanto —
     o conteúdo do pedido. Sai em Excel, PDF ou CSV pra anexar. */
  function historicoAtestado(clienteId) {
    const cli = D.clientes.find(function (x) { return x.id === clienteId; });
    const ultimo = cli.atestado_em;
    const de = ultimo || '';
    ERP.app.modal({
      titulo: 'Histórico para o atestado · ' + U.esc(cli.nome),
      fecharTxt: 'Fechar',
      corpo: '<div class="filtros">' +
          '<div class="f"><label for="at-de">De</label><input type="date" id="at-de" value="' + de + '"></div>' +
          '<div class="f"><label for="at-ate">Até</label><input type="date" id="at-ate" value="' + U.hoje() + '"></div>' +
          '<button class="btn-sm" id="at-tudo" style="align-self:flex-end">Desde o início</button>' +
        '</div>' +
        (ultimo ? '<div class="ajuda">O período começa no último atestado (' + U.fData(ultimo) + '). ' +
          'É o que o hospital costuma pedir: o que foi prestado desde então.</div>' : '') +
        '<div id="at-saida"></div>',
      acoes: [{ txt: 'Exportar', cls: 'btn-aprovar', fn: function () { exportarHistorico(clienteId); } }],
      aoAbrir: function () {
        const desenhar = function () {
          const h = S.historicoAtestado(clienteId, U.val('at-de'), U.val('at-ate'));
          if (h.erro) { U.el('at-saida').innerHTML = '<div class="ajuda erro">' + U.esc(h.erro) + '</div>'; return; }
          U.el('at-saida').innerHTML = !h.linhas.length
            ? '<div class="vazio"><strong>Nenhuma prestação no período.</strong></div>'
            : '<div class="pr-confere">' +
                '<span>Período com prestação <b>' + U.fComp(h.primeira) + ' a ' + U.fComp(h.ultima) + '</b></span>' +
                '<span>Competências <b>' + h.competencias.length + '</b></span>' +
                (h.total_faturado ? '<span>Faturado <b>' + U.brl(h.total_faturado) + '</b></span>' : '') +
                (h.total_producao ? '<span>Produção médica <b>' + U.brl(h.total_producao) + '</b></span>' : '') +
              '</div>' +
              '<table class="parcelas"><thead><tr><th>Projeto / serviço</th><th>Período</th>' +
                '<th class="num">Meses</th><th class="num">Médicos</th><th class="num">Faturado</th>' +
                '<th>Contrato</th></tr></thead><tbody>' +
                h.linhas.map(function (l) {
                  return '<tr><td class="desc">' + U.esc(l.projeto.curto) +
                      (l.servico ? '<div class="sub">' + U.esc(l.servico) + '</div>' : '') + '</td>' +
                    '<td class="mono">' + U.fComp(l.de) + ' a ' + U.fComp(l.ate) + '</td>' +
                    '<td class="num">' + l.meses + '</td>' +
                    '<td class="num">' + (l.medicos || '—') + '</td>' +
                    '<td class="num">' + U.brl(l.faturado || l.producao) + '</td>' +
                    '<td class="sub">' + (l.contrato ? U.esc(l.contrato.numero) : '—') + '</td></tr>';
                }).join('') + '</tbody></table>' +
              '<div class="ajuda">Faturado é o que saiu em NF/fatura; sem nota no período, a coluna mostra o ' +
                'valor da produção médica medida. Leve este resumo junto do pedido.</div>';
        };
        /* `ligarData` em vez de `change` cru: digitar a data inteira
           disparava o redesenho no meio e congelava o ano. */
        ['at-de', 'at-ate'].forEach(function (id) { U.ligarData(id, desenhar); });
        U.el('at-tudo').addEventListener('click', function () { U.setVal('at-de', ''); desenhar(); });
        desenhar();
      }
    });
  }

  function exportarHistorico(clienteId) {
    const h = S.historicoAtestado(clienteId, U.val('at-de'), U.val('at-ate'));
    if (h.erro) return ERP.app.aviso(h.erro, 'erro');
    if (!h.linhas.length) return ERP.app.aviso('Nada a exportar no período.', 'erro');
    ERP.exportar.abrir({
      nome: 'historico-atestado-' + (h.cliente.nome || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40),
      titulo: 'Histórico para atestado',
      cabecalho: [['Histórico de prestação de serviços'], [h.cliente.nome],
        ['Período: ' + U.fComp(h.primeira) + ' a ' + U.fComp(h.ultima)],
        ['CNPJ do contratante', h.cliente.documento ? U.cnpj(h.cliente.documento) : '']],
      rodape: [[], ['Total faturado', h.total_faturado], ['Produção médica medida', h.total_producao],
        ['Notas emitidas', h.total_notas]],
      colunas: [
        { titulo: 'Projeto', largura: 30, valor: l => l.projeto.curto || l.projeto.nome },
        { titulo: 'Unidade', largura: 26, valor: l => l.projeto.unidade || '' },
        { titulo: 'Serviço', largura: 22, valor: l => l.servico },
        { titulo: 'Contrato', largura: 16, valor: l => l.contrato ? l.contrato.numero : '' },
        { titulo: 'Objeto do contrato', largura: 40, valor: l => l.contrato ? (l.contrato.objeto || '') : '' },
        { titulo: 'De', largura: 10, valor: l => U.fComp(l.de) },
        { titulo: 'Até', largura: 10, valor: l => U.fComp(l.ate) },
        { titulo: 'Meses', largura: 8, tipo: 'numero', valor: l => l.meses },
        { titulo: 'Médicos', largura: 9, tipo: 'numero', valor: l => l.medicos },
        { titulo: 'Notas', largura: 8, tipo: 'numero', valor: l => l.notas },
        { titulo: 'Faturado', largura: 14, tipo: 'numero', valor: l => l.faturado },
        { titulo: 'Produção medida', largura: 16, tipo: 'numero', valor: l => l.producao }
      ],
      linhas: h.linhas
    });
  }

  function registrarAtestado(clienteId) {
    const cli = D.clientes.find(function (x) { return x.id === clienteId; });
    const hist = S.atestadosDoCliente(clienteId);
    ERP.app.modal({
      titulo: 'Atestado · ' + U.esc(cli.nome),
      fecharTxt: 'Fechar',
      corpo: '<div class="row2">' +
          '<div><label>Situação</label><select id="at-sit">' +
            '<option value="recebido">Atestado recebido</option>' +
            '<option value="solicitado">Pedido feito, aguardando</option></select></div>' +
          '<div><label>Data</label><input type="date" id="at-data" value="' + U.hoje() + '"></div>' +
        '</div>' +
        '<div class="row3">' +
          '<div><label>Número / referência</label><input id="at-num"></div>' +
          '<div><label>Período atestado (de)</label><input type="month" id="at-pde"></div>' +
          '<div><label>(até)</label><input type="month" id="at-pate"></div>' +
        '</div>' +
        '<div class="row2">' +
          '<div><label>Pedir a cada (meses)</label><input class="num" id="at-per" inputmode="numeric" value="' +
            (cli.atestado_periodicidade || 6) + '"></div>' +
          '<div><label>Arquivo do atestado</label>' +
            '<input type="file" id="at-arq" accept=".pdf,.jpg,.jpeg,.png" style="border:none;padding:0"></div>' +
        '</div>' +
        '<label>Observação</label><input id="at-obs" placeholder="ex.: assinado pelo diretor técnico">' +
        (hist.length ? '<h3 style="font-size:12px;margin:12px 0 4px">Registros anteriores</h3>' +
          '<table class="parcelas"><tbody>' + hist.slice(0, 6).map(function (a2) {
            return '<tr><td class="mono">' + U.fData(a2.data) + '</td>' +
              '<td>' + (a2.situacao === 'recebido' ? 'recebido' : 'pedido') + '</td>' +
              '<td>' + U.esc(a2.numero || '—') + '</td>' +
              '<td class="sub">' + U.esc(a2.observacao || '') + '</td></tr>';
          }).join('') + '</tbody></table>' : ''),
      acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
        const arq = U.el('at-arq').files && U.el('at-arq').files[0];
        const salvar = function (arquivo) {
          const r = S.registrarAtestado(clienteId, {
            situacao: U.val('at-sit'), data: U.val('at-data'), numero: U.val('at-num'),
            periodo_de: U.val('at-pde'), periodo_ate: U.val('at-pate'),
            periodicidade: parseInt(U.val('at-per'), 10) || 6,
            observacao: U.val('at-obs'), arquivo: arquivo
          });
          if (ERP.app.erroDoRetorno(r)) return;
          ERP.app.fecharModal();
          ERP.app.atualizarContadores();
          render();
          ERP.app.aviso(r.atestado.situacao === 'recebido'
            ? 'Atestado registrado — a contagem recomeça agora.'
            : 'Pedido registrado. O alerta continua até o atestado chegar.', 'ok');
        };
        if (!arq) return salvar(null);
        const fr = new FileReader();
        fr.onload = function () { salvar({ nome: arq.name, dados: fr.result }); };
        fr.readAsDataURL(arq);
      } }]
    });
  }

  /* ── projetos ───────────────────────────────────────────*/
  function projetos() {
    /* AGRUPADO PELO CLIENTE, não pela unidade.

       A unidade é texto livre do cadastro e dizia o lugar, não o
       dono: "Fortaleza" juntava numa faixa só projetos de clientes
       diferentes que por acaso ficam na mesma cidade, e o título da
       faixa não dizia de quem eram. Quem olha esta tela procura os
       projetos de um cliente — é por ele que se agrupa, e é o nome
       dele que encabeça o bloco. */
    const nomeCliente = function (c) {
      const cl = D.clienteDoCentro(c.id);
      return cl ? (cl.nome || '') : '';
    };
    const lista = D.centros.filter(function (c) {
      return c.tipo === 'projeto' && (verInativos || c.ativo);
    })
      .sort(function (a, b) {
        /* Projeto sem cliente vai para o fim: é pendência de
           cadastro, e no meio da lista ela se esconde. */
        const na = nomeCliente(a), nb = nomeCliente(b);
        if (!na !== !nb) return na ? -1 : 1;
        return U.porNome({ nome: na }, { nome: nb }) ||
               String(a.codigo || '~').localeCompare(String(b.codigo || '~'), 'pt-BR', { numeric: true }) ||
               U.porNome({ nome: a.curto || a.nome }, { nome: b.curto || b.nome });
      });
    const marcados = lista.filter(function (c) { return sel.has(c.id); });
    let cliAtual = null;

    return '<div class="ap-acoes">' +
        '<button class="btn-linha" id="cad-novo-projeto">+ Novo projeto</button>' +
        (S.pode('admin') ? '<button class="btn-sm" id="cad-padronizar-cod">Padronizar códigos…</button>' : '') +
        '<button class="btn-sm" id="cad-sel-todos">Marcar todos</button>' +
        '<button class="btn-sm" id="cad-sel-nada">Desmarcar</button>' +
        '<button class="btn-sm" id="cad-ver-inativos">' + (verInativos ? 'Esconder inativos' : 'Mostrar inativos') + '</button>' +
      '</div>' +
      (marcados.length
        ? '<div class="barra-lote" style="display:flex">' +
            '<span class="conta">' + marcados.length + ' projeto(s) marcado(s)</span>' +
            /* Definir a empresa de vários de uma vez: são dezenas de
               projetos a classificar, e um a um seria trabalho à toa. */
            '<select id="cad-empresa-lote" style="width:auto">' +
              '<option value="">— empresa do contrato —</option>' +
              D.empresas.map(function (e) {
                return '<option value="' + e.id + '">' + U.esc(e.apelido || e.nome) + '</option>';
              }).join('') + '</select>' +
            '<button class="btn-sm" id="cad-aplicar-empresa">Aplicar</button>' +
            '<button class="btn-sm" id="cad-impostos-lote">Impostos…</button>' +
            /* v211: nota única feita à mão — marca os projetos do
               mesmo cliente e agrupa. */
            (S.podeCadastrarClienteProjeto()
              ? '<button class="btn-sm" id="cad-agrupar">Nota única…</button>' +
                (marcados.some(function (c) { return c.grupo_faturamento; })
                  ? '<button class="btn-sm" id="cad-desagrupar">Tirar da nota única</button>' : '')
              : '') +
            '<button class="btn-sm" id="cad-inativar">Inativar</button>' +
            '<button class="btn-sm" id="cad-ativar">Reativar</button>' +
            '<button class="btn-sm btn-cancelar" id="cad-excluir">Excluir</button>' +
          '</div>'
        : '') +
      /* A TABELA INTEIRA NA TELA. Eram quinze colunas e 187px para
         fora: o botão de Editar ficava do lado de lá da borda e
         só aparecia rolando a tela. As colunas ganharam largura
         fixa, os títulos longos foram abreviados (o nome inteiro
         fica no balão do mouse) e o nome do projeto trunca. */
      '<div class="tabela-rolagem" style="margin:0 -14px"><table class="tab-cabe"><thead><tr>' +
      '<th style="width:4.2%"><input type="checkbox" id="cad-chk-todos" style="width:auto"></th>' +
      '<th style="width:17%">Projeto</th><th style="width:6.5%">Empresa</th>' +
      /* "Serviços médicos" e "R$ 355.713,60" são os textos mais
         largos de cada coluna: a porcentagem sai do que eles medem,
         não de um arredondamento bonito. Faltando 2px, o "Editar"
         da última coluna transborda e a tela volta a rolar. */
      '<th style="width:6.4%">Tipo</th><th class="num" style="width:5.2%">Prazo</th>' +
      /* As colunas de alíquota com a MESMA largura entre si, como em
         todo relatório desta casa. */
      IMP.map(function (i) {
        /* A largura sai do TÍTULO, não do valor: "Pis/Cof" é mais
           largo que "3,65%", e em 4,9% o próprio título aparecia
           cortado ("Pis/..."). Rótulo cortado é rótulo que não se
           lê — pior que a tabela ficar um pouco mais apertada. */
        return '<th class="num" style="width:5.2%" title="' + U.esc(i[2] || i[1]) + '">' + i[1] + '</th>';
      }).join('') +
      '<th class="num" style="width:5.2%" title="percentual de retenção do projeto">% Ret.</th>' +
      /* As duas colunas de dinheiro com a MESMA largura, e larga o
         bastante para "R$ 2.043.819,83": valor cortado na tela é
         valor errado, pior que nome cortado. */
      '<th class="num" style="width:10.3%" title="Faturamento previsto">Fat. previsto</th>' +
      '<th class="num" style="width:10.3%" title="Repasse previsto">Repasse prev.</th>' +
      /* v205: no lugar da coluna "Situação" (o inativo já aparece em
         cinza e com a etiqueta embaixo do nome), as duas marcações que
         dizem o que o projeto NÃO tem — clicáveis direto na lista. */
      '<th style="width:6.1%" title="Marque o que o projeto NÃO tem: produtividade (só fatura) ou faturamento (só paga)">Não tem</th>' +
      '<th style="width:5.3%"></th></tr></thead><tbody>' +
      lista.map(function (c) {
        let cab = '';
        const cli = nomeCliente(c) || '— sem cliente vinculado —';
        if (cli !== cliAtual) {
          cliAtual = cli;
          /* colspan 15, que é o número de colunas: estava 14 e a
             faixa do título parava uma coluna antes do fim. */
          const cliObj = D.clienteDoCentro(c.id);
          cab = '<tr><td class="g" colspan="15" style="font-weight:650;background:#f2f4f5">' +
            (cliObj && cliObj.codigo ? '<span class="mono">' + U.esc(cliObj.codigo) + '</span> · ' : '') + U.esc(cli) + '</td></tr>';
        }
        const imp = c.impostos || {};
        return cab + '<tr class="' + (sel.has(c.id) ? 'sel ' : '') + (c.ativo ? '' : 'cancelada') + '">' +
          '<td><input type="checkbox" style="width:auto" data-sel="' + c.id + '"' + (sel.has(c.id) ? ' checked' : '') + '></td>' +
          /* A unidade saiu do título da faixa (que agora é o cliente) e
             veio para a linha de apoio do projeto, junto do código:
             continua à vista de quem procura por lugar. */
          /* v302: o nome QUEBRA a linha em vez de ser cortado — "GHC -
             HGB EMERG…" escondia justamente o que distingue Emergência
             de Emergência pediátrica. */
          '<td class="desc" style="white-space:normal;overflow:visible;word-break:break-word" title="' + U.esc((c.curto || c.nome) +
            (c.unidade ? ' · ' + c.unidade : '')) + '">' + U.esc(c.curto || c.nome) +
            '<div class="sub">' + U.esc(c.codigo || '') +
            (c.codigo_hospital ? ' · ' + U.esc(c.codigo_hospital) : '') +
            (c.unidade ? ' · ' + U.esc(c.unidade) : '') +
            (c.ativo ? '' : ' <span class="badge b-cancelado">inativo</span>') + '</div>' +
            (c.grupo_faturamento
              ? '<div class="sub" title="sai na mesma nota que os outros projetos deste grupo">nota única: ' +
                U.esc(c.grupo_faturamento) + (c.grupo_valor_global ? ' · valor global' : ' · soma') + '</div>'
              : '') +
            (c.compoe_faturamento_de && D.centro(c.compoe_faturamento_de)
              ? '<div class="sub" title="no Resultado, o custo deste projeto entra no projeto que fatura">compõe o faturamento de: ' +
                U.esc(D.centro(c.compoe_faturamento_de).curto || D.centro(c.compoe_faturamento_de).nome) + '</div>'
              : (c.sem_faturamento && c.ativo !== false ? '<div class="sub erro" title="Edite e diga de qual projeto é o faturamento">só paga — falta dizer que faturamento compõe</div>' : '')) +
            '</td>' +
          /* Sem empresa definida o projeto cai na matriz por padrão, e
             isso precisa ficar visível: é conferência de cadastro, não
             um dado que o sistema possa adivinhar. */
          '<td class="sub">' + (c.empresa
            ? U.esc((D.empresaPor(c.empresa) || {}).apelido || c.empresa)
            : '<span class="erro">definir</span>') + '</td>' +
          '<td>' + (c.tipo === 'projeto'
            ? U.esc(D.TIPOS_SERVICO[c.tipo_servico] || c.tipo_servico || '?') +
              (D.temRepasse(c) ? '' : '<div class="sub">sem repasse</div>')
            : '<span class="sub">' + U.esc(c.tipo) + '</span>') + '</td>' +
          '<td class="num">' + (c.prazo_dias ? c.prazo_dias + 'd' : '—') + '</td>' +
          IMP.map(function (i) { return '<td class="num sub">' + pct(imp[i[0]]) + '</td>'; }).join('') +
          '<td class="num">' + (c.retencao_pct ? U.num(c.retencao_pct) + '%' : '—') + '</td>' +
          '<td class="num">' + (c.prev_faturamento ? U.brl(c.prev_faturamento) : '—') + '</td>' +
          '<td class="num">' + (c.prev_repasse ? U.brl(c.prev_repasse) : '—') + '</td>' +
          '<td class="pj-naotem">' +
            '<label title="Não tem produtividade: só fatura"><input type="checkbox" data-pj-sem="sem_produtividade|' + c.id + '"' +
              (c.sem_produtividade ? ' checked' : '') + '> prod.</label>' +
            '<label title="Não tem faturamento: só paga (ex.: coordenação)"><input type="checkbox" data-pj-sem="sem_faturamento|' + c.id + '"' +
              (c.sem_faturamento ? ' checked' : '') + '> fat.</label></td>' +
          '<td class="acoes"><button class="btn-sm" data-proj="' + c.id + '">Editar</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="ajuda">"Não tem": marque <b>prod.</b> no projeto que só fatura (sem produtividade a lançar) e ' +
      '<b>fat.</b> no que só paga — por exemplo a coordenação que se paga e não se fatura. Projeto sem faturamento ' +
      'sai da esteira e dos alertas de faturamento; sem produtividade, sai da cobertura e dos alertas de produtividade.</div>' +
      '<div class="ajuda">Prazo em dias a partir do fim da competência. A retenção do projeto tem ' +
      'prioridade sobre o cadastro do cliente e sobre o que vem na NF. As previsões preenchem a tela ' +
      'de Previsões de qualquer mês. Projeto com movimento não pode ser excluído — inative.</div>';
  }

  /* Cliente ↔ projeto: o vínculo mora em cliente.centro_padrao, mas
     precisa ser editável dos DOIS lados — antes só dava pra escolher o
     projeto dentro do cliente, e quem cadastrava o projeto primeiro
     ficava sem como amarrar. */
  function clienteDoProjeto(c) {
    if (!c) return '';
    if (c.cliente) return c.cliente;
    const cl = D.clientes.find(function (x) { return x.centro_padrao === c.id; });
    return cl ? cl.id : '';
  }
  /* v154: inativo sai do seletor — MENOS o que já está escolhido
     neste registro. Sumir com ele faria o select abrir em "Sem
     cliente" e, ao salvar sem tocar no campo, apagar em silêncio um
     vínculo que ninguém pediu para mexer. */
  function opcoesCliente(sel) {
    return '<option value="">Sem cliente</option>' + D.clientes
      .filter(function (x) { return x.ativo !== false || x.id === sel; })
      .sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); })
      .map(function (x) {
        return '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + U.esc(x.nome) + '</option>';
      }).join('');
  }
  /* O vínculo é gravado NO PROJETO. Um cliente pode ter vários
     projetos (as 8 especialidades do HGB, as filiais), e salvar um
     cadastro não mexe mais no vínculo dos outros — que era o efeito do
     modelo antigo, onde o cliente guardava um único projeto. */
  function vincularClienteProjeto(clienteId, projetoId) {
    if (!projetoId) return;
    const pj = D.centro(projetoId);
    if (pj) pj.cliente = clienteId || null;
    const cl = clienteId && D.clientes.find(function (x) { return x.id === clienteId; });
    if (cl && !cl.centro_padrao) cl.centro_padrao = projetoId;   // compatibilidade com telas antigas
  }

  function lerRetencoesNota() {
    return RT.map(function (t) {
      return { tributo: t, aliquota: U.el('pj-rt-' + t) ? (U.parseValor(U.val('pj-rt-' + t)) || 0) : 0 };
    }).filter(function (r) { return r.aliquota > 0; });
  }
  const TARIFAS_LAUDO = [['normal', 'Laudo normal'], ['emergencia', 'Laudo de emergência'], ['urgencia', 'Laudo urgente']];
  const CAMPOS_PROJETO = ['pj-nome', 'pj-empresa', 'pj-uni', 'pj-curto', 'pj-cod', 'pj-prazo', 'pj-codhosp', 'pj-tiposerv',
    'pj-cliente', 'pj-alias', 'pj-prevfat', 'pj-prevrep'].concat(IMP.map(function (i) { return 'pj-' + i[0]; }))
    .concat(RT.map(function (t) { return 'pj-rt-' + t; })).concat(['pj-rt-modo'])
    .concat(TARIFAS_LAUDO.map(function (t) { return 'pj-tl-' + t[0]; }));
  /* Itens de locação também entram no rascunho: usar "+ cadastrar
     cliente" no meio de um projeto de locação apagava a lista inteira. */
  function lerRascunhoProjeto() {
    const r = {};
    CAMPOS_PROJETO.forEach(function (k) { if (U.el(k)) r[k] = U.val(k); });
    r.__itens_locacao = lerItensLocacao();
    r.__sem = { 'pj-sem-prod': !!(U.el('pj-sem-prod') || {}).checked, 'pj-sem-fat': !!(U.el('pj-sem-fat') || {}).checked };
    if (U.el('pj-compoe')) r['pj-compoe'] = U.val('pj-compoe');
    return r;
  }

  /* Itens de locação do projeto (descrição, quantidade e valor
     mensal por unidade) — base da fatura de locação. */
  function linhaLocacaoHTML(i) {
    return '<div class="row3" data-loc style="margin-top:4px;align-items:center">' +
      '<input data-loc-desc placeholder="Item locado" value="' + U.esc(i.descricao || '') + '">' +
      '<input class="num" data-loc-qtd inputmode="decimal" placeholder="Qtd" value="' + U.num(i.qtd || 0) + '">' +
      '<div style="display:flex;gap:4px"><input class="num" data-loc-vu inputmode="decimal" placeholder="R$/mês por unidade" value="' +
        U.num(i.valor_unit || 0) + '"><button type="button" class="btn-sm" data-loc-del>×</button></div></div>';
  }
  function lerItensLocacao() {
    return Array.prototype.map.call(document.querySelectorAll('#pj-locacao [data-loc]'), function (l) {
      return { descricao: l.querySelector('[data-loc-desc]').value.trim(),
        qtd: U.parseValor(l.querySelector('[data-loc-qtd]').value),
        valor_unit: U.parseValor(l.querySelector('[data-loc-vu]').value) };
    }).filter(function (i) { return i.descricao; });
  }
  function montarItensLocacao(itens) {
    const box = U.el('pj-locacao');
    if (!box) return;
    box.innerHTML = (itens.length ? itens : [{}]).map(linhaLocacaoHTML).join('');
    const atualiza = function () {
      const t = lerItensLocacao().reduce(function (a, i) { return a + i.qtd * i.valor_unit; }, 0);
      U.el('pj-loc-total').textContent = 'Total mensal: ' + U.brl(Math.round(t * 100) / 100);
    };
    box.addEventListener('input', atualiza);
    box.addEventListener('click', function (e) {
      if (e.target.matches('[data-loc-del]')) { e.target.closest('[data-loc]').remove(); atualiza(); }
    });
    U.el('pj-loc-add').addEventListener('click', function () {
      box.insertAdjacentHTML('beforeend', linhaLocacaoHTML({})); atualiza();
    });
    atualiza();
  }

  /* v155: o que a nota deste projeto vai realmente reter, e de onde
     vem. A ordem é a mesma de `retencoesPrevistas` no store — se um
     dia ela mudar lá, muda aqui, e é por isso que o texto nomeia a
     regra em vez de repetir números soltos. */
  function avisoRetencaoDoCliente(c) {
    /* v378: a retenção da NOTA é deste projeto (se preenchida) ou do
       cliente. Os impostos que a empresa paga NÃO entram mais como
       retenção — era assim que a locação saía com IRRF de 8%. */
    const cli = c ? (D.clienteDoCentro(c.id) || (c.cliente && D.clientes.find(function (x) {
      return x.id === c.cliente; })) || null) : null;
    const doCli = cli ? (cli.retencoes || []) : [];
    const lista = doCli.map(function (r) { return r.tributo + ' ' + U.num(r.aliquota) + '%'; }).join(' · ');
    return '<div class="ajuda">Escolha "Própria deste projeto" quando ele retiver <b>diferente</b> do cliente ' +
      '(ex.: o mesmo cliente com nota de serviço médico e nota de locação) — inclusive quando este projeto não retém nada: ' +
      '"própria" com tudo zerado. "Igual à do cliente" usa a do cadastro do cliente' +
      (cli
        ? (doCli.length ? ' <b>' + U.esc(cli.nome) + '</b>: ' + U.esc(lista) + '.'
          : ' — e o cliente <b>' + U.esc(cli.nome) + '</b> não tem retenção cadastrada: a nota sai sem desconto ' +
            '(nota importada usa o que vier destacado nela).')
        : '.') + '</div>';
  }

  /* v248: projeto de empresa que emite pelo Emissor Nacional escolhe o
     perfil de serviço (hospitalar, mão de obra…) e o município onde o
     serviço é prestado — é o que vai na DPS. */
  function campoNfseProjeto(c) {
    const opcoes = [];
    (D.empresas || []).forEach(function (e) {
      if (((e.nfse || {}).modo) !== 'nacional') return;
      ((e.nfse || {}).perfis || []).forEach(function (p) {
        opcoes.push('<option value="' + U.esc(p.id) + '"' + (c && c.perfil_nfse === p.id ? ' selected' : '') + '>' +
          U.esc((e.apelido || e.nome) + ' · ' + p.nome) + (p.padrao ? ' (padrão)' : '') + '</option>');
      });
    });
    if (!opcoes.length) return '';
    return '<label for="pj-perfil-nfse">Perfil da NFS-e (Emissor Nacional)</label><select id="pj-perfil-nfse">' +
      '<option value="">o padrão da empresa</option>' + opcoes.join('') + '</select>' +
      '<label for="pj-ibge">IBGE do local da prestação</label><input id="pj-ibge" inputmode="numeric" maxlength="7" ' +
      'placeholder="vazio = município do tomador" value="' + U.esc(c && c.codigo_ibge ? c.codigo_ibge : '') + '">';
  }

  /* v379: chamada do cadastro do PROJETO → só os títulos daquele projeto */
  function oferecerRecalculoRetencao(clienteId, centroId) {
    const lista = S.titulosComRetencaoDivergente(clienteId, centroId);
    if (!lista.length) return;
    const pj = centroId ? D.centro(centroId) : null;
    ERP.app.modal({
      titulo: 'Recalcular a retenção dos títulos em aberto?',
      fecharTxt: 'Agora não',
      corpo: '<div class="ajuda">' + lista.length + ' título(s) ' +
        (pj ? 'do projeto <b>' + U.esc(pj.curto || pj.nome) + '</b> (só deste projeto — os outros projetos do cliente não mudam)'
          : 'deste cliente') + ' no contas a receber foram calculados ' +
        'com a retenção anterior. Recalculando, o líquido passa a seguir o cadastro novo. Título com recebimento ' +
        'não entra — ali vale o que o banco pagou.</div>' +
        '<table style="margin-top:8px"><thead><tr><th>Título</th><th>Projeto</th><th>Comp.</th><th class="num">Bruto</th>' +
        '<th class="num">Retido hoje</th><th class="num">Retido novo</th></tr></thead><tbody>' +
        lista.map(function (x) {
          return '<tr><td class="mono">' + U.esc(x.numero || '') + '<div class="sub">' + U.esc(x.status) + '</div></td>' +
            '<td>' + U.esc(x.projeto) + '</td><td class="mono">' + U.fComp(x.competencia) + '</td>' +
            '<td class="num">' + U.brl(x.bruto) + '</td><td class="num">' + U.brl(x.retido_atual) + '</td>' +
            '<td class="num">' + U.brl(x.retido_novo) + '</td></tr>';
        }).join('') + '</tbody></table>',
      acoes: [{ txt: 'Recalcular ' + lista.length, cls: 'btn-aprovar', fn: function () {
        const r = S.recalcularRetencoesDoCliente(clienteId, centroId);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.atualizarContadores();
        ERP.app.aviso(r.n + ' título(s) recalculado(s) com a retenção do cadastro.', 'ok');
      } }]
    });
  }

  /* ── VIGÊNCIA DAS ALÍQUOTAS (v305) ─────────────────────
     Toda troca de alíquota pergunta a partir de qual competência vale.
     "Desde sempre" é a correção de cadastro errado — reescreve o
     histórico, e por isso é escolha explícita, não o padrão (salvo
     quando o projeto não tinha alíquota nenhuma). */
  function mesmosImpostos(a, b) {
    const n = function (o) { const r = {}; Object.keys(o || {}).forEach(function (k) { if (Number(o[k]) > 0) r[k] = Math.round(Number(o[k]) * 10000) / 10000; }); return r; };
    const x = n(a), y = n(b);
    return Object.keys(x).concat(Object.keys(y)).every(function (k) { return (x[k] || 0) === (y[k] || 0); });
  }
  function perguntarVigencia(nomes, padraoSempre, cb) {
    const prox = U.compDe(U.addMeses(U.hoje().slice(0, 7) + '-01', 1));
    ERP.app.modal({
      titulo: 'A partir de quando valem as novas alíquotas?', fecharTxt: 'Cancelar',
      corpo: '<div class="ajuda">' + (nomes.length === 1 ? 'Projeto <b>' + U.esc(nomes[0]) + '</b>.'
          : '<b>' + nomes.length + ' projetos</b>.') +
        ' Os meses anteriores continuam com a alíquota que tinham — o Resultado do passado não muda.</div>' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin-top:10px">' +
          '<input type="radio" name="vig-modo" value="desde" style="width:auto"' + (padraoSempre ? '' : ' checked') + '> A partir da competência</label>' +
        '<input type="month" id="vig-comp" value="' + prox + '" style="max-width:190px;margin-left:24px">' +
        '<label style="font-weight:400;display:flex;gap:7px;align-items:center;margin-top:10px">' +
          '<input type="radio" name="vig-modo" value="sempre" style="width:auto"' + (padraoSempre ? ' checked' : '') + '> Desde sempre ' +
          '<span class="sub">— o cadastro estava errado; recalcula também os meses passados</span></label>',
      acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
        const modo = (document.querySelector('[name="vig-modo"]:checked') || {}).value;
        if (modo === 'sempre') return cb(null);
        const comp = U.val('vig-comp');
        if (!/^\d{4}-\d{2}$/.test(comp)) return ERP.app.aviso('Escolha o mês a partir do qual vale.', 'erro');
        cb(comp);
      } }]
    });
  }

  function editarProjeto(id, aoFechar, rascunho) {
    const c = id ? D.centro(id) : null;
    const imp = (c && c.impostos) || {};
    const temRateio = !!(c && (c.compoe_rateio || []).length > 1);
    ERP.app.modal({
      /* reaberto com rascunho = volta do "+ cadastrar cliente": substitui */
      empilhar: !rascunho,
      titulo: c ? 'Projeto · ' + (c.curto || c.nome) : 'Novo projeto',
      corpo:
        '<div class="row2"><div><label>Nome do projeto</label><input id="pj-nome" value="' + U.esc(c ? c.nome : '') + '"></div>' +
        /* De qual CNPJ do grupo é o contrato. Não dá para deduzir pela
           unidade — projeto em Fortaleza pode ser da matriz —, e sem
           isso a apuração por empresa joga tudo na matriz e a linha da
           filial sai zerada. */
        '<div><label>Empresa do contrato</label><select id="pj-empresa">' +
          D.empresas.map(function (e) {
            return '<option value="' + e.id + '"' +
              ((c ? c.empresa : null) === e.id ? ' selected' : '') + '>' +
              U.esc(e.apelido || e.nome) + ' · ' + U.esc(e.cnpj ? U.cnpj(e.cnpj) : '') + '</option>';
          }).join('') + '</select></div></div>' +
        '<div class="row2"><div>' + campoNfseProjeto(c) + '</div>' +
        '<div><label>Unidade</label><input id="pj-uni" list="dl-unidades" value="' + U.esc(c ? (c.unidade || '') : '') + '">' +
          '<datalist id="dl-unidades">' + D.unidades().map(function (u) {
            return '<option value="' + U.esc(u) + '">'; }).join('') + '</datalist></div></div>' +
        '<div class="row3"><div><label>Apelido</label><input id="pj-curto" value="' + U.esc(c ? (c.curto || '') : '') + '"></div>' +
        '<div><label>Código</label><input id="pj-cod" value="' + U.esc(c ? (c.codigo || '') : '') + '">' +
          '<div class="sub" id="pj-cod-sug"></div></div>' +
        '<div><label>Prazo (dias)</label><input id="pj-prazo" type="number" min="0" max="365" value="' +
          (c && c.prazo_dias ? c.prazo_dias : 30) + '"></div></div>' +
        '<div><label>Código de reconhecimento (opcional)</label><input id="pj-codhosp" placeholder="Ex.: GHC_ANES, HMSM_PED" value="' +
          U.esc(c ? (c.codigo_hospital || '') : '') + '"></div>' +
        '<div class="ajuda">Aparece junto do nome nos candidatos de vínculo da conciliação — ajuda a ' +
          'diferenciar projetos parecidos do mesmo hospital.</div>' +
        '<label>Tipo de serviço</label><select id="pj-tiposerv">' +
          Object.keys(D.TIPOS_SERVICO).map(function (k) {
            return '<option value="' + k + '"' + (c && c.tipo_servico === k ? ' selected' : '') + '>' +
              U.esc(D.TIPOS_SERVICO[k]) + '</option>';
          }).join('') + '</select>' +
        '<div class="ajuda">Serviços médicos tem repasse de produtividade; locação e venda de material não.</div>' +
        '<label>Cliente (quem paga as notas deste projeto)</label>' +
        '<div class="row2"><select id="pj-cliente">' + opcoesCliente(clienteDoProjeto(c)) + '</select>' +
        '<button type="button" class="btn-sm" id="pj-novo-cliente">+ cadastrar cliente</button></div>' +
        '<div class="ajuda">O vínculo é o mesmo dos dois lados: escolher aqui já deixa o projeto marcado no cadastro do cliente.</div>' +
        '<h2 style="font-size:12px;margin:14px 0 6px">Impostos que a empresa paga sobre o faturamento (%)</h2>' +
        '<div class="ajuda">Entram no resultado do projeto e no gerencial. <b>Não são retenção</b> — o que o cliente ' +
        'desconta na nota fica no bloco "Retenção na nota", mais abaixo.</div>' +
        /* v155: QUAL DOS DOIS CADASTROS VAI VALER, DITO AQUI.

           A retenção tem dois lugares possíveis — o cliente e este
           bloco — e o cliente ganha sempre que tiver alguma. Os
           campos abaixo continuavam na tela com números preenchidos
           que não entram em conta nenhuma, e ninguém tinha como
           saber disso olhando. Divergência entre os dois ficava
           invisível: o cadastro mostrava um valor e a nota saía com
           outro.

           Nada muda no cálculo. O que muda é a tela dizer a
           precedência em vez de escondê-la. */
        '<div class="row3">' + IMP.map(function (i) {
          /* No formulário cabe o nome por extenso: a abreviação existe
             por causa da largura da COLUNA, não do campo. */
          return '<div><label>' + U.esc(i[2] || i[1]) + '</label><input id="pj-' + i[0] + '" class="num" inputmode="decimal" value="' +
            U.num(imp[i[0]] || 0) + '"></div>';
        }).join('') + '</div>' +
        /* v305: de quando valem estas alíquotas, e o que valia antes */
        (c && (c.impostos_desde || (c.impostos_hist || []).length)
          ? '<div class="ajuda" style="margin-top:4px">' +
              (c.impostos_desde ? 'Estas alíquotas valem a partir de <b>' + U.fComp(c.impostos_desde) + '</b>.' : '') +
              ((c.impostos_hist || []).length ? ' Antes: ' + c.impostos_hist.slice().reverse().map(function (h) {
                return 'até ' + U.fComp(h.ate) + ' — ' + (IMP.filter(function (i) { return (h.impostos || {})[i[0]] > 0; })
                  .map(function (i) { return i[1] + ' ' + U.num(h.impostos[i[0]]) + '%'; }).join(', ') || 'sem alíquota');
              }).join('; ') + '.' : '') + '</div>'
          : '') +
        '<h2 style="font-size:12px;margin:14px 0 6px">Retenção na nota (%) <span class="sub">— o que o cliente desconta</span></h2>' +
        avisoRetencaoDoCliente(c) +
        /* v384: a escolha é explícita — "própria" com tudo zerado quer
           dizer que este projeto NÃO retém, mesmo que o cliente retenha */
        '<label for="pj-rt-modo">Qual retenção vale nas notas deste projeto</label>' +
        '<select id="pj-rt-modo">' +
          '<option value="cliente"' + (c && S.retencaoPropriaDoProjeto(c) ? '' : ' selected') + '>Igual à do cliente</option>' +
          '<option value="propria"' + (c && S.retencaoPropriaDoProjeto(c) ? ' selected' : '') + '>Própria deste projeto (tudo zerado = não retém)</option>' +
        '</select>' +
        '<div class="row3" id="pj-rt-campos">' + RT.map(function (t) {
          const atual = ((c && c.retencoes_nota) || []).find(function (r) { return String(r.tributo).toUpperCase() === t; });
          return '<div><label>' + t + '</label><input id="pj-rt-' + t + '" class="num" inputmode="decimal" value="' +
            U.num(atual ? atual.aliquota : 0) + '"></div>';
        }).join('') + '</div>' +
        /* O aviso aparece na hora de digitar: retenção acima do imposto
           devido é dinheiro que não volta. */
        '<div id="pj-ret-obs" class="sub" style="margin-top:4px"></div>' +
        '<label>Apelidos de busca</label><input id="pj-alias" value="' +
          U.esc(c ? (c.aliases || []).join(', ') : '') + '">' +
        /* v335: VALOR POR LAUDO. O relatório do EPACS (PDF) traz só a
           quantidade de laudos por prioridade — o valor que o médico
           recebe por laudo fica aqui, no projeto. */
        '<div id="pj-laudo-bloco" style="display:' + (!c || c.tipo_servico === 'medico' || !c.tipo_servico ? 'block' : 'none') + '">' +
          '<h2 style="font-size:12px;margin:14px 0 6px">Valor por laudo pago ao médico <span class="sub">— só para projeto de laudos (relatório do EPACS)</span></h2>' +
          '<div class="row3">' + TARIFAS_LAUDO.map(function (t) {
            return '<div><label>' + t[1] + '</label><input id="pj-tl-' + t[0] + '" class="num" inputmode="decimal" value="' +
              U.num(((c && c.tarifas_laudo) || {})[t[0]] || 0) + '"></div>';
          }).join('') + '</div></div>' +
        '<div id="pj-loc-bloco" style="display:' + (c && c.tipo_servico === 'locacao' ? 'block' : 'none') + '">' +
          '<h2 style="font-size:12px;margin:14px 0 6px">Itens de locação deste projeto</h2>' +
          '<div class="ajuda">É a lista que aparece na hora de emitir a fatura, com a quantidade total de cada item.</div>' +
          '<div id="pj-locacao"></div>' +
          '<button type="button" class="btn-sm" id="pj-loc-add" style="margin-top:4px">+ item de locação</button>' +
          ' <span id="pj-loc-total" class="sub"></span></div>' +
        '<h2 style="font-size:12px;margin:14px 0 6px">Previsão mensal</h2>' +
        '<div class="row2"><div><label>Faturamento estimado</label>' +
          '<input id="pj-prevfat" class="num" inputmode="decimal" value="' + U.num(c ? (c.prev_faturamento || 0) : 0) + '"></div>' +
        '<div><label>Repasse de produtividade estimado</label>' +
          '<input id="pj-prevrep" class="num" inputmode="decimal" value="' + U.num(c ? (c.prev_repasse || 0) : 0) + '"></div></div>' +
        '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
          '<input type="checkbox" id="pj-sem-prod" style="width:auto"' + (c && c.sem_produtividade ? ' checked' : '') + '>' +
          ' não tem produtividade <span class="sub">— só fatura</span></label>' +
        '<label style="display:flex;gap:7px;align-items:center;margin-top:4px;font-weight:400">' +
          '<input type="checkbox" id="pj-sem-fat" style="width:auto"' + (c && c.sem_faturamento ? ' checked' : '') + '>' +
          ' não tem faturamento <span class="sub">— só paga (ex.: coordenação)</span></label>' +
        /* v302: o projeto que só paga entra no RESULTADO de quem fatura.
           Emergência pediátrica e CTIP não emitem nota — o hospital paga
           pela Pediatria. Sem isto, o Resultado mostrava a Pediatria com
           100% de margem e os outros dois só com prejuízo, ou nem
           mostrava (o CTIP sumia). */
        '<div id="pj-compoe-bloco" style="margin:6px 0 0 24px;' + (c && c.sem_faturamento ? '' : 'display:none') + '">' +
          '<label for="pj-compoe">A produtividade deste projeto compõe o faturamento de</label>' +
          '<select id="pj-compoe"><option value="">— escolha o projeto que emite a nota —</option>' +
            D.centros.filter(function (x) {
              return x.tipo === 'projeto' && (!c || x.id !== c.id) && D.temFaturamento(x) &&
                (x.ativo !== false || (c && x.id === c.compoe_faturamento_de));
            }).sort(function (a, b) { return (a.curto || a.nome || '').localeCompare(b.curto || b.nome || '', 'pt-BR'); })
            .map(function (x) {
              return '<option value="' + x.id + '"' + (c && c.compoe_faturamento_de === x.id && !temRateio ? ' selected' : '') + '>' +
                U.esc(x.curto || x.nome) + '</option>';
            }).join('') +
            '<option value="__rateio"' + (temRateio ? ' selected' : '') + '>Dividir entre projetos (percentual)…</option></select>' +
          /* v387: a coordenação que serve o cliente inteiro reparte o
             custo entre os projetos que faturam (AGIR: 60% Neo, 40% GO). */
          '<div id="pj-rateio" style="margin-top:6px;' + (temRateio ? '' : 'display:none') + '"></div>' +
          '<div class="sub">No Resultado, o custo deste projeto aparece dentro do projeto escolhido' +
            ' — ou repartido, na divisão percentual.</div></div>' +
        /* v319: o documento de cobrança pode ser do projeto. Em branco
           vale o do cliente; marcado, vale o do projeto (a SCMM tem
           projetos com NF e a locação só com fatura). */
        (function () {
          const cli = c ? D.clienteDoCentro(c.id) : null;
          const doCli = cli ? (cli.so_fatura ? 'só fatura' : 'nota fiscal') : null;
          const v = (c && c.documento_cobranca) || '';
          return '<label for="pj-doccob" style="margin-top:10px">Documento de cobrança</label>' +
            '<select id="pj-doccob">' +
              '<option value=""' + (v ? '' : ' selected') + '>Igual ao cliente' + (doCli ? ' (' + doCli + ')' : '') + '</option>' +
              '<option value="fatura"' + (v === 'fatura' ? ' selected' : '') + '>Só fatura, sem nota fiscal</option>' +
              '<option value="nf"' + (v === 'nf' ? ' selected' : '') + '>Nota fiscal</option>' +
            '</select>' +
            '<div class="sub">Em branco vale o cadastro do cliente; escolhido aqui, vale para este projeto.</div>';
        })() +
        (c ? '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
             '<input type="checkbox" id="pj-ativo" style="width:auto"' + (c.ativo ? ' checked' : '') + '> ativo</label>' : ''),
      aposAbrir: function () {
        /* Compara a retenção do órgão com a soma dos impostos e avisa
           na hora. Retenção ACIMA do devido é dinheiro que não volta:
           o excedente vira custo do contrato, e quem está cadastrando
           precisa saber disso antes de fechar preço. */
        const atualizarObs = function () {
          const obs = U.el('pj-ret-obs');
          if (!obs) return;
          const modoP = U.val('pj-rt-modo') === 'propria';
          const campos = U.el('pj-rt-campos');
          if (campos) { campos.style.opacity = modoP ? '' : '.45';
            campos.querySelectorAll('input').forEach(function (e) { e.disabled = !modoP; }); }
          const proprias = modoP ? lerRetencoesNota() : [];
          const cliP = D.clientes.find(function (x) { return x.id === U.val('pj-cliente'); }) || {};
          const usa = modoP ? proprias : (cliP.retencoes || []);
          const ret = Math.round(usa.reduce(function (a, r) { return a + (Number(r.aliquota) || 0); }, 0) * 100) / 100;
          let soma = 0;
          IMP.forEach(function (i) {
            /* O ISS do Ceará é alternativa ao ISS, não adicional: somar
               os dois inventaria uma alíquota que ninguém recolhe. */
            if (i[0] === 'iss_ce') return;
            soma += U.parseValor(U.val('pj-' + i[0])) || 0;
          });
          const pref = modoP ? 'Este projeto: ' : (usa.length ? 'Do cliente: ' : '');
          if (!ret) { obs.innerHTML = '<span class="sub">' + (modoP ? 'este projeto não retém — ' : '') + 'a nota sai sem desconto</span>'; return; }
          obs.innerHTML = '';
          if (ret > soma + 0.001) {
            obs.innerHTML = '<span style="color:var(--red)">' + pref + 'retém ' + U.num(ret) +
              '% sobre imposto de ' + U.num(soma) + '% — o excedente de ' +
              U.num(ret - soma) + ' ponto(s) é custo do projeto, não volta.</span>';
            return;
          }
          if (ret < soma - 0.001) {
            obs.innerHTML = '<span class="sub">' + pref + 'retém ' + U.num(ret) + '% de ' + U.num(soma) +
              '% devidos — os outros ' + U.num(soma - ret) + ' ponto(s) saem por guia.</span>';
            return;
          }
          obs.innerHTML = '<span class="sub">' + pref + 'retenção igual ao imposto devido</span>';
        };
        atualizarObs();
        const campos = ['pj-cliente', 'pj-rt-modo'].concat(RT.map(function (t) { return 'pj-rt-' + t; })).concat(IMP.map(function (i) { return 'pj-' + i[0]; }));
        campos.forEach(function (id) {
          const e = U.el(id);
          if (e) { e.addEventListener('input', atualizarObs); e.addEventListener('change', atualizarObs); }
        });
      },
      acoes: [{ txt: c ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        if (!S.podeCadastrarClienteProjeto()) {
          return ERP.app.aviso('Seu perfil vê os cadastros, mas não altera projetos. Peça em Administração › Perfis ' +
            'a ação "Incluir e alterar clientes e projetos" (ou Cadastros em M).', 'erro');
        }
        const nome = U.val('pj-nome');
        if (!nome) return ERP.app.aviso('Informe o nome do projeto.', 'erro');
        /* TODO PROJETO TEM CLIENTE. Sem ele, a nota não sabe para
           quem é emitida, o prazo de recebimento não existe e o
           projeto fica fora dos relatórios por cliente. Se o tomador
           ainda não estiver cadastrado, o caminho é criá-lo — nem
           que seja com o nome do próprio projeto. */
        if (!U.val('pj-cliente')) {
          return ERP.app.aviso('Escolha o cliente deste projeto. Se ainda não existir, ' +
            'cadastre-o primeiro — pode ser com o nome do próprio projeto.', 'erro');
        }
        const ts = U.val('pj-tiposerv');
        if (U.el('pj-sem-prod').checked && U.el('pj-sem-fat').checked) {
          return ERP.app.aviso('Um projeto sem produtividade E sem faturamento não tem o que fazer no sistema — inative-o.', 'erro');
        }
        const dados = {
          nome: nome, curto: U.val('pj-curto') || nome.slice(0, 24),
          unidade: U.val('pj-uni'), codigo: U.val('pj-cod'), tipo: 'projeto',
          empresa: U.val('pj-empresa') || (D.empresas[0] || {}).id,
          codigo_hospital: U.val('pj-codhosp').trim() || null,
          tipo_servico: ts, produtividade: ts === 'medico',
          prazo_dias: parseInt(U.val('pj-prazo'), 10) || 30,
          retencao_propria: U.val('pj-rt-modo') === 'propria',
          retencoes_nota: U.val('pj-rt-modo') === 'propria' ? lerRetencoesNota() : [],
          /* o total continua em retencao_pct para os relatórios que já o usam */
          retencao_pct: U.val('pj-rt-modo') === 'propria'
            ? Math.round(lerRetencoesNota().reduce(function (a, r) { return a + r.aliquota; }, 0) * 100) / 100 : 0,
          prev_faturamento: U.parseValor(U.val('pj-prevfat')),
          prev_repasse: ts === 'medico' ? U.parseValor(U.val('pj-prevrep')) : 0,
          impostos: {}, aliases: U.val('pj-alias').split(',').map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length; }),
          itens_locacao: ts === 'locacao' ? lerItensLocacao() : [],
          tarifas_laudo: ts === 'medico' ? TARIFAS_LAUDO.reduce(function (o, t) {
            const v = U.parseValor(U.val('pj-tl-' + t[0]));
            if (v > 0) o[t[0]] = v;
            return o;
          }, {}) : {},
          sem_produtividade: U.el('pj-sem-prod').checked,
          sem_faturamento: U.el('pj-sem-fat').checked,
          compoe_faturamento_de: U.el('pj-sem-fat').checked && U.val('pj-compoe') !== '__rateio' ? (U.val('pj-compoe') || null) : null,
          compoe_rateio: [],
          documento_cobranca: (U.el('pj-doccob') && U.val('pj-doccob')) || null,
          perfil_nfse: (U.el('pj-perfil-nfse') && U.val('pj-perfil-nfse')) || null,
          codigo_ibge: (U.el('pj-ibge') && (U.val('pj-ibge') || '').replace(/\D/g, '')) || null
        };
        IMP.forEach(function (i) {
          const v = U.parseValor(U.val('pj-' + i[0]));
          if (v) dados.impostos[i[0]] = v;
        });
        const ativoMarcado = U.el('pj-ativo') ? U.el('pj-ativo').checked : true;
        const clienteEsc = U.val('pj-cliente');
        if (U.el('pj-sem-fat').checked && U.val('pj-compoe') === '__rateio') {
          const rat = [];
          document.querySelectorAll('#pj-rateio [data-rat]').forEach(function (e) {
            const v = U.parseValor(e.value);
            if (v > 0) rat.push({ centro: e.dataset.rat, pct: Math.round(v * 100) / 100 });
          });
          const soma = Math.round(rat.reduce(function (a, x) { return a + x.pct; }, 0) * 100) / 100;
          if (rat.length < 2) return ERP.app.aviso('Na divisão percentual, informe pelo menos dois projetos — para um só, escolha o projeto direto na lista.', 'erro');
          if (Math.abs(soma - 100) > 0.001) return ERP.app.aviso('Os percentuais somam ' + U.num(soma) + '%; precisam somar 100%.', 'erro');
          dados.compoe_rateio = rat;
          dados.compoe_faturamento_de = rat.slice().sort(function (a, b) { return b.pct - a.pct; })[0].centro;
        }
        if (dados.codigo && (!c || String(c.codigo || '').trim() !== String(dados.codigo).trim())) {
          dados.codigo = String(dados.codigo).trim();
          const usa = S.codigoProjetoEmUso(dados.codigo, c ? c.id : null);
          const livre = S.proximoCodigoProjeto(clienteEsc, c ? c.id : null);
          if (usa) return ERP.app.aviso('O código ' + dados.codigo + ' já é do projeto ' + (usa.curto || usa.nome) + '.' +
            (livre ? ' Próximo livre: ' + livre + '.' : ''), 'erro');
        }
        /* v305: alíquota mudou num projeto que já existe? Pergunta de
           quando vale ANTES de gravar qualquer coisa — o mês anterior
           fica com a alíquota que tinha. */
        const novosImp = dados.impostos;
        const concluir = function (desde) {
          if (c) {
            delete dados.impostos;
            Object.keys(dados).forEach(function (k) { c[k] = dados[k]; });
            if (desde !== undefined) {
              const ra = S.alterarImpostosProjeto(c.id, novosImp, desde);
              if (ERP.app.erroDoRetorno(ra)) return;
            }
            S.logarCadastro('cadastro', c.id, 'editou cadastro', (c.nome || c.descricao || c.codigo || ''));
            c.ativo = ativoMarcado;
          } else {
            dados.id = S.proximoId('pj');
            dados.ativo = true;
            D.centros.push(dados);
            S.logarCadastro('centro', dados.id, 'cadastrou centro de custo', dados.nome || dados.descricao || dados.codigo || '');
          }
          vincularClienteProjeto(clienteEsc, c ? c.id : dados.id);
          ERP.app.fecharModal();
          ERP.app.aviso('Projeto salvo.' + (desde ? ' Novas alíquotas valem a partir de ' + U.fComp(desde) + '.' : ''), 'ok');
          if (aoFechar) aoFechar(c ? c.id : dados.id);
          else render();
          /* v378: retenção da nota mudou — oferece recalcular os títulos em aberto */
          if (clienteEsc && !aoFechar) oferecerRecalculoRetencao(clienteEsc, c ? c.id : dados.id);
        };
        if (c && !mesmosImpostos(c.impostos, novosImp)) {
          return perguntarVigencia([c.curto || c.nome], !Object.keys(c.impostos || {}).some(function (k) { return c.impostos[k] > 0; }), concluir);
        }
        concluir(undefined);
      } }]
    });
    montarItensLocacao((rascunho && rascunho.__itens_locacao) || (c && c.itens_locacao) || []);
    U.el('pj-tiposerv').addEventListener('change', function () {
      U.el('pj-loc-bloco').style.display = this.value === 'locacao' ? 'block' : 'none';
      U.el('pj-laudo-bloco').style.display = this.value === 'medico' ? 'block' : 'none';
    });
    U.el('pj-sem-fat').addEventListener('change', function () {
      U.el('pj-compoe-bloco').style.display = this.checked ? '' : 'none';
    });
    if (rascunho) Object.keys(rascunho).forEach(function (k) { if (k.slice(0, 2) !== '__' && U.el(k)) U.setVal(k, rascunho[k]); });
    if (rascunho && rascunho.__sem) Object.keys(rascunho.__sem).forEach(function (k) { if (U.el(k)) U.el(k).checked = rascunho.__sem[k]; });
    /* v387: tabela de percentuais — projetos que faturam do mesmo
       cliente (e os que já estavam na divisão). */
    const montarRateio = function () {
      const box = U.el('pj-rateio');
      if (!box) return;
      const mostra = U.val('pj-compoe') === '__rateio';
      box.style.display = mostra ? '' : 'none';
      if (!mostra) return;
      const atual = {};
      box.querySelectorAll('[data-rat]').forEach(function (e) { atual[e.dataset.rat] = e.value; });
      ((c && c.compoe_rateio) || []).forEach(function (x) { if (atual[x.centro] === undefined) atual[x.centro] = U.num(x.pct); });
      const cliId = U.val('pj-cliente');
      const cands = D.centros.filter(function (x) {
        return x.tipo === 'projeto' && (!c || x.id !== c.id) && D.temFaturamento(x) &&
          ((x.ativo !== false && (!cliId || x.cliente === cliId)) || atual[x.id] !== undefined);
      }).sort(function (a, b) { return String(a.codigo || '~').localeCompare(String(b.codigo || '~'), 'pt-BR', { numeric: true }); });
      const somar = function () {
        let t = 0; box.querySelectorAll('[data-rat]').forEach(function (e) { t += U.parseValor(e.value) || 0; });
        const el = U.el('pj-rat-soma');
        if (el) { el.textContent = 'Total: ' + U.num(t) + '%'; el.style.color = Math.abs(t - 100) < 0.001 ? '' : 'var(--red)'; }
      };
      box.innerHTML = cands.length
        ? '<table class="tab-cabe"><tbody>' + cands.map(function (x) {
            return '<tr><td class="desc trunca" style="width:75%">' + U.esc((x.codigo ? x.codigo + ' · ' : '') + (x.curto || x.nome)) + '</td>' +
              '<td style="width:25%"><input class="num" inputmode="decimal" data-rat="' + x.id + '" value="' + U.esc(atual[x.id] || '') + '" placeholder="0,00"></td></tr>';
          }).join('') + '</tbody></table><div class="sub" id="pj-rat-soma"></div>'
        : '<div class="sub">Escolha o cliente para listar os projetos dele que faturam.</div>';
      box.querySelectorAll('[data-rat]').forEach(function (e) { e.addEventListener('input', somar); });
      somar();
    };
    if (U.el('pj-compoe')) U.el('pj-compoe').addEventListener('change', montarRateio);
    if (U.el('pj-cliente')) U.el('pj-cliente').addEventListener('change', montarRateio);
    montarRateio();
    /* v386: código do projeto = código do cliente + "." + próximo da
       sequência. Projeto novo já vem preenchido e acompanha a troca de
       cliente enquanto ninguém digitar outro; no existente, só a dica. */
    (function () {
      let sugerido = null;
      const atualizar = function () {
        const sug = S.proximoCodigoProjeto(U.val('pj-cliente'), c ? c.id : null);
        const cod = U.el('pj-cod');
        const dica = U.el('pj-cod-sug');
        const atual = String(cod.value || '').trim();
        if (sug && (!atual || (!c && (atual === sugerido || sugerido === null)))) cod.value = sug;
        sugerido = sug || '';
        const cli = D.clientes.find(function (x) { return x.id === U.val('pj-cliente'); });
        dica.textContent = !cli ? '' : sug
          ? (cod.value === sug ? 'próximo do cliente ' + cli.codigo : 'próximo livre: ' + sug)
          : 'cliente sem código — dê um código a ele para a sugestão';
      };
      atualizar();
      U.el('pj-cliente').addEventListener('change', atualizar);
    })();
    /* Cadastrar o cliente na hora: guarda o que já foi digitado, abre o
       formulário de cliente e reabre este com o cliente novo escolhido. */
    U.el('pj-novo-cliente').addEventListener('click', function () {
      const atual = lerRascunhoProjeto();
      editarCliente(null, function (novoId) {
        atual['pj-cliente'] = novoId;
        editarProjeto(id, aoFechar, atual);
      });
    });
  }

  /* v386: renumera clientes (1, 2, 3…) e projetos (1.1, 1.2…) de uma
     vez, com a prévia completa antes de gravar. Só cadastro: nenhum
     lançamento muda. */
  function padronizarCodigos() {
    const pl = S.planoCodigos();
    const muda = pl.clientes.filter(function (x) { return String(x.antes) !== x.depois; }).length +
      pl.projetos.filter(function (x) { return String(x.antes) !== x.depois; }).length;
    const linhas = pl.clientes.map(function (cl) {
      const ps = pl.projetos.filter(function (p) { return p.cliente === cl.id; });
      return '<tr style="background:#f2f4f5' + (cl.ativo ? '' : ';opacity:.6') + '"><td class="mono"><b>' + cl.depois + '</b></td>' +
          '<td class="desc trunca" title="' + U.esc(cl.nome) + '"><b>' + U.esc(cl.nome) + '</b>' + (cl.ativo ? '' : ' <span class="sub">inativo</span>') + '</td>' +
          '<td class="mono sub">' + U.esc(cl.antes || '—') + '</td></tr>' +
        ps.map(function (p) {
          return '<tr' + (p.ativo ? '' : ' style="opacity:.6"') + '><td class="mono" style="padding-left:18px">' + p.depois + '</td>' +
            '<td class="desc trunca" title="' + U.esc(p.nome) + '">' + U.esc(p.nome) + (p.ativo ? '' : ' <span class="sub">inativo</span>') + '</td>' +
            '<td class="mono sub">' + U.esc(p.antes || '—') + '</td></tr>';
        }).join('');
    }).join('');
    ERP.app.modal({
      titulo: 'Padronizar códigos de clientes e projetos',
      corpo: '<div class="ajuda">Cliente vira <b>1, 2, 3…</b> e cada projeto vira <b>código do cliente . sequência</b> (1.1, 1.2…). ' +
        'A ordem segue os códigos que os projetos já tinham; clientes e projetos inativos ficam no fim. ' +
        'Muda só o cadastro — nenhum lançamento é alterado. Depois dá para ajustar um a um no cadastro.</div>' +
        (pl.sem_cliente.length ? '<div class="ajuda" style="color:var(--red)">' + pl.sem_cliente.length +
          ' projeto(s) sem cliente ficam como estão: ' + U.esc(pl.sem_cliente.map(function (x) { return x.nome; }).join(', ')) + '</div>' : '') +
        '<div class="tabela-rolagem" style="max-height:55vh"><table class="tab-cabe"><thead><tr>' +
        '<th style="width:15%">Novo</th><th style="width:65%">Cliente / projeto</th><th style="width:20%">Antes</th></tr></thead><tbody>' +
        linhas + '</tbody></table></div>',
      acoes: [{ txt: 'Aplicar (' + muda + ' alteração(ões))', cls: 'btn-aprovar', fn: function () {
        const r = S.aplicarPlanoCodigos(pl);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Códigos padronizados: ' + r.clientes + ' cliente(s) e ' + r.projetos + ' projeto(s).', 'ok');
        render();
      } }]
    });
  }

  /* ── ações em massa ─────────────────────────────────────*/
  const temMovimento = id => S.todasParcelas().some(function (p) {
      return (p.rateio || []).some(function (r) { return r.centro === id; });
    }) || S.contasReceber().some(function (r) { return r.centro === id; }) ||
       S.previsoes().some(function (p) { return p.centro === id; });

  /* Além de movimento financeiro, projeto amarrado em CONTRATO, em
     CLIENTE ou com ESTOQUE não pode ser excluído: o contrato ficava com
     "?" no lugar do projeto e não salvava mais. */
  function amarras(id) {
    const lista = [];
    const cts = S.contratos().filter(function (c) {
      return (c.itens || []).some(function (i) { return i.centro === id; });
    });
    if (cts.length) lista.push(cts.length + ' contrato(s): ' + cts.map(function (c) { return c.numero; }).slice(0, 3).join(', '));
    const cli = D.clienteDoCentro(id);
    if (cli) lista.push('cliente ' + cli.nome);
    if (D.armazens.some(function (a) { return a.centro === id; })) lista.push('armazém de estoque');
    return lista;
  }

  function emMassa(acao) {
    const ids = Array.from(sel);
    let n = 0, bloqueados = [];
    if (acao === 'excluir' && ids.length) {
      const alvo = ids.map(function (id) { return (D.centro(id) || {}).curto || id; }).slice(0, 5).join(', ');
      if (!confirm('Excluir ' + ids.length + ' projeto(s) (' + alvo + ')?\n\n' +
          'A exclusão é definitiva. Projeto com movimento, contrato, cliente ou estoque não é excluído — ' +
          'nesses casos use Inativar.')) return;
    }
    ids.forEach(function (id) {
      const c = D.centro(id);
      if (!c) return;
      if (acao === 'inativar') { c.ativo = false; n++; }
      else if (acao === 'ativar') { c.ativo = true; n++; }
      else if (acao === 'excluir') {
        const presos = temMovimento(id) ? ['movimento lançado'] : [];
        const outras = amarras(id);
        if (presos.length || outras.length) {
          bloqueados.push((c.curto || c.nome) + ' (' + presos.concat(outras).join(' · ') + ')');
          return;
        }
        D.centros.splice(D.centros.indexOf(c), 1);
        n++;
      }
    });
    sel.clear();
    render();
    const rot = { inativar: 'inativado(s)', ativar: 'reativado(s)', excluir: 'excluído(s)' };
    ERP.app.aviso(n + ' projeto(s) ' + rot[acao] +
      (bloqueados.length ? '. Não deu para excluir ' + bloqueados.length + ': ' +
        bloqueados.slice(0, 3).join(' · ') + ' — use Inativar.' : '.'),
      bloqueados.length ? 'erro' : 'ok');
  }

  /* ── estrutura da empresa ───────────────────────────────
     Matriz, filiais e o "Geral" não são projeto: são onde a despesa da
     própria empresa é lançada. */
  function estrutura() {
    const lista = D.centros.filter(function (c) { return c.tipo !== 'projeto'; });
    return '<div class="ap-acoes"><button class="btn-linha" id="cad-nova-unidade">+ Nova filial</button></div>' +
      '<table><thead><tr><th>Código</th><th>Nome</th><th>Tipo</th><th>CNPJ</th>' +
      '<th>Cidade</th><th>Situação</th><th></th></tr></thead><tbody>' +
      lista.map(function (c) {
        return '<tr' + (c.ativo ? '' : ' class="cancelada"') + '>' +
          '<td class="mono">' + U.esc(c.codigo || '') + '</td>' +
          '<td class="desc">' + U.esc(c.nome) + '<div class="sub">' + U.esc(c.curto || '') + '</div></td>' +
          '<td>' + U.esc(c.tipo) + '</td>' +
          /* CNPJ com máscara, como na lista de fornecedores. Guardado
             sem pontuação (é o que o XML da nota exige), exibido com
             ela. */
          '<td class="mono">' + U.esc(c.cnpj ? U.cnpj(c.cnpj) : '—') + '</td>' +
          '<td>' + U.esc(c.cidade ? c.cidade + '/' + (c.uf || '') : '—') + '</td>' +
          '<td>' + (c.ativo ? '<span class="badge b-aprovado">ativa</span>'
                            : '<span class="badge b-cancelado">inativa</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-uni="' + c.id + '">Editar</button></td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="ajuda">Despesa administrativa, folha e imposto da empresa são lançados aqui, ' +
      'não em projeto. "Geral" serve para o que não pertence a nenhuma unidade.</div>';
  }

  function editarUnidade(id) {
    const c = id ? D.centro(id) : null;
    ERP.app.modal({
      titulo: c ? 'Unidade · ' + c.nome : 'Nova filial',
      corpo:
        '<label>Nome</label><input id="un-nome" value="' + U.esc(c ? c.nome : '') + '">' +
        '<div class="row3"><div><label>Apelido</label><input id="un-curto" value="' + U.esc(c ? (c.curto || '') : '') + '"></div>' +
        '<div><label>Código</label><input id="un-cod" value="' + U.esc(c ? (c.codigo || '') : '') + '"></div>' +
        '<div><label>Tipo</label><select id="un-tipo">' +
          ['matriz', 'filial', 'geral'].map(function (t) {
            return '<option value="' + t + '"' + (c && c.tipo === t ? ' selected' : '') + '>' + t + '</option>';
          }).join('') + '</select></div></div>' +
        '<div class="row3"><div><label>CNPJ</label><input id="un-cnpj" inputmode="numeric" value="' +
          U.esc(c ? (c.cnpj || '') : '') + '"></div>' +
        '<div><label>Cidade</label><input id="un-cidade" value="' + U.esc(c ? (c.cidade || '') : '') + '"></div>' +
        '<div><label>UF</label><input id="un-uf" maxlength="2" value="' + U.esc(c ? (c.uf || '') : '') + '"></div></div>' +
        (c ? '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
             '<input type="checkbox" id="un-ativo" style="width:auto"' + (c.ativo ? ' checked' : '') + '> ativa</label>' : ''),
      acoes: [{ txt: c ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        const nome = U.val('un-nome');
        if (!nome) return ERP.app.aviso('Informe o nome.', 'erro');
        const dados = {
          nome: nome, curto: U.val('un-curto') || nome.slice(0, 18), codigo: U.val('un-cod'),
          tipo: U.val('un-tipo'), cnpj: U.val('un-cnpj').replace(/\D/g, ''),
          cidade: U.val('un-cidade'), uf: U.val('un-uf').toUpperCase()
        };
        if (c) {
          Object.keys(dados).forEach(function (k) { c[k] = dados[k]; });
          S.logarCadastro('cadastro', c.id, 'editou cadastro', (c.nome || c.descricao || c.codigo || ''));
          c.ativo = U.el('un-ativo') ? U.el('un-ativo').checked : true;
        } else {
          dados.id = S.proximoId('cc');
          dados.ativo = true;
          D.centros.push(dados);
          S.logarCadastro('centro', dados.id, 'cadastrou centro de custo', dados.nome || dados.descricao || dados.codigo || '');
        }
        ERP.app.fecharModal();
        ERP.app.aviso('Unidade salva.', 'ok');
        render();
      } }]
    });
  }

  /* ── produtos ───────────────────────────────────────────
     É aqui que se define o ponto de pedido (mínimo) e o alvo da
     reposição (ideal): a quantidade sugerida na requisição é a
     diferença entre o ideal e o saldo. */
  function produtos() {
    const lista = D.produtos.filter(function (p) { return verInativos || p.ativo; })
      .sort(function (a, b) { return String(a.codigo).localeCompare(String(b.codigo)); });
    const marcados = lista.filter(function (p) { return sel.has(p.id); });
    return '<div class="ap-acoes">' +
        '<button class="btn-linha" id="cad-novo-produto">+ Novo produto</button>' +
        '<button class="btn-sm" id="cad-prod-todos">Marcar todos</button>' +
        '<button class="btn-sm" id="cad-prod-nada">Desmarcar</button>' +
        '<button class="btn-sm" id="cad-ver-inativos">' + (verInativos ? 'Esconder inativos' : 'Mostrar inativos') + '</button>' +
      '</div>' +
      (marcados.length
        ? '<div class="barra-lote" style="display:flex"><span class="conta">' + marcados.length +
          ' marcado(s)</span>' +
          '<button class="btn-sm" id="cad-prod-inativar">Inativar</button>' +
          '<button class="btn-sm" id="cad-prod-ativar">Reativar</button></div>'
        : '') +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr>' +
      '<th style="width:24px"></th><th>Código</th><th>Material</th><th>Unidade</th>' +
      '<th class="num">Mínimo</th><th class="num">Ideal</th><th class="num">Custo referência</th>' +
      '<th class="num">Saldo total</th><th>NCM</th><th>Situação</th><th></th></tr></thead><tbody>' +
      lista.map(function (p) {
        const saldo = S.saldoEstoque(p.id, null);
        return '<tr class="' + (sel.has(p.id) ? 'sel ' : '') + (p.ativo ? '' : 'cancelada') + '">' +
          '<td><input type="checkbox" style="width:auto" data-selp="' + p.id + '"' +
            (sel.has(p.id) ? ' checked' : '') + '></td>' +
          '<td class="mono">' + U.esc(p.codigo) + '</td>' +
          '<td class="desc">' + U.esc(p.descricao) + '</td>' +
          '<td>' + U.esc(p.unidade) + '</td>' +
          '<td class="num">' + U.num(p.minimo || 0) + '</td>' +
          '<td class="num">' + U.num(p.ideal || 0) + '</td>' +
          '<td class="num sub">' + U.brlUnit(p.custo || 0) + '</td>' +
          '<td class="num">' + U.num(saldo) + '</td>' +
          '<td class="mono sub">' + U.esc(p.ncm || '—') + '</td>' +
          '<td>' + (p.ativo ? '<span class="badge b-aprovado">ativo</span>'
                            : '<span class="badge b-cancelado">inativo</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-prod="' + p.id + '">Editar</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="ajuda">Mínimo é o ponto de pedido: abaixo dele o material entra no alerta. Ideal é o ' +
      'alvo da reposição — a quantidade sugerida na requisição é ideal menos saldo. O custo de referência ' +
      'serve de sugestão na entrada; o custo que vale no estoque é o da nota, pela média ponderada.</div>';
  }

  function editarProduto(id) {
    const p = id ? D.produtos.find(function (x) { return x.id === id; }) : null;
    ERP.app.modal({
      titulo: p ? 'Produto · ' + p.descricao : 'Novo produto',
      corpo:
        '<label>Descrição</label><input id="pd-desc" value="' + U.esc(p ? p.descricao : '') + '">' +
        '<div class="row3"><div><label>Código</label><input id="pd-cod" value="' + U.esc(p ? p.codigo : '') + '"></div>' +
        '<div><label>Unidade</label><input id="pd-un" maxlength="4" value="' + U.esc(p ? p.unidade : '') + '" ' +
          'placeholder="CX, UN, PCT"></div>' +
        '<div><label>NCM</label><input id="pd-ncm" value="' + U.esc(p ? (p.ncm || '') : '') + '"></div></div>' +
        '<div class="row3"><div><label>Mínimo (ponto de pedido)</label>' +
          '<input id="pd-min" class="num" inputmode="decimal" value="' + U.num(p ? (p.minimo || 0) : 0) + '"></div>' +
        '<div><label>Ideal (alvo da reposição)</label>' +
          '<input id="pd-ideal" class="num" inputmode="decimal" value="' + U.num(p ? (p.ideal || 0) : 0) + '"></div>' +
        '<div><label>Custo de referência</label>' +
          '<input id="pd-custo" class="num" inputmode="decimal" value="' + U.numUnit(p ? (p.custo || 0) : 0) + '"></div></div>' +
        '<label>Natureza padrão (DRE)</label><select id="pd-conta">' +
          D.plano.filter(function (x) { return x.nivel === 2 && x.pai !== '1'; }).map(function (x) {
            return '<option value="' + x.cod + '"' + (p && p.conta === x.cod ? ' selected' : '') + '>' +
              U.esc(x.cod + ' ' + x.nome) + '</option>'; }).join('') + '</select>' +
        (p ? '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
             '<input type="checkbox" id="pd-ativo" style="width:auto"' + (p.ativo ? ' checked' : '') + '> ativo</label>' : ''),
      acoes: [{ txt: p ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        const desc = U.val('pd-desc');
        if (!desc) return ERP.app.aviso('Informe a descrição.', 'erro');
        const min = U.parseValor(U.val('pd-min')), ideal = U.parseValor(U.val('pd-ideal'));
        if (ideal && ideal < min) return ERP.app.aviso('O ideal não pode ser menor que o mínimo.', 'erro');
        const dados = {
          descricao: desc, codigo: U.val('pd-cod') || ('MT-' + String(D.produtos.length + 1).padStart(3, '0')),
          unidade: U.val('pd-un') || 'UN', ncm: U.val('pd-ncm'),
          minimo: min, ideal: ideal, custo: U.parseValor(U.val('pd-custo'), U.CASAS_UNIT),
          conta: U.val('pd-conta')
        };
        if (p) {
          Object.keys(dados).forEach(function (k) { p[k] = dados[k]; });
          S.logarCadastro('cadastro', p.id, 'editou cadastro', (p.nome || p.descricao || p.codigo || ''));
          p.ativo = U.el('pd-ativo') ? U.el('pd-ativo').checked : true;
        } else {
          /* Pelo gerador do store, não pelo relógio: dois cadastros
             no mesmo milissegundo recebiam o mesmo id, e as
             entradas de um iam para o saldo do outro. */
          dados.id = S.proximoIdProduto();
          dados.ativo = true;
          D.produtos.push(dados);
          S.logarCadastro('produto', dados.id, 'cadastrou material', dados.nome || dados.descricao || dados.codigo || '');
        }
        ERP.app.fecharModal();
        ERP.app.aviso('Produto salvo.', 'ok');
        render();
      } }]
    });
  }

  /* ── armazéns ───────────────────────────────────────────*/
  function armazens() {
    const lista = D.armazens.filter(function (a) { return verInativos || a.ativo; });
    return '<div class="ap-acoes">' +
        '<button class="btn-linha" id="cad-novo-armazem">+ Novo armazém</button>' +
        '<button class="btn-sm" id="cad-ver-inativos">' + (verInativos ? 'Esconder inativos' : 'Mostrar inativos') + '</button>' +
      '</div>' +
      '<table><thead><tr><th>Código</th><th>Armazém</th><th>Tipo</th><th>Projeto</th>' +
      '<th>Responsável</th><th class="num">Itens com saldo</th><th class="num">Valor</th>' +
      '<th>Situação</th><th></th></tr></thead><tbody>' +
      lista.map(function (a) {
        const pos = S.posicaoEstoque(a.id).filter(function (l) { return l.saldo > 0; });
        const valor = pos.reduce(function (s, l) { return s + l.valor; }, 0);
        return '<tr' + (a.ativo ? '' : ' class="cancelada"') + '>' +
          '<td class="mono" title="' + U.esc(a.codigo) + '"><div class="corta" style="--corta:110px">' + U.esc(a.codigo) + '</div></td>' +
          '<td class="desc" title="' + U.esc(a.nome) + '"><div class="corta" style="--corta:180px">' + U.esc(a.nome) + '</div></td>' +
          '<td>' + U.esc(D.TIPOS_ARMAZEM[a.tipo] || a.tipo || '—') +
            (a.pai ? '<div class="sub">de ' + U.esc((D.armazem(a.pai) || {}).codigo || '') + '</div>'
                   : (D.setoresDe(a.id).length
                      ? '<div class="sub">' + D.setoresDe(a.id).length + ' setor(es)</div>' : '')) + '</td>' +
          '<td title="' + U.esc((D.centro(a.centro) || {}).curto || '') + '"><div class="corta" style="--corta:130px">' + U.esc((D.centro(a.centro) || {}).curto || '—') + '</div></td>' +
          '<td class="sub" title="' + U.esc(a.responsavel || '') + '"><div class="corta" style="--corta:120px">' + U.esc(a.responsavel || '—') + '</div></td>' +
          '<td class="num">' + pos.length + '</td>' +
          '<td class="num">' + U.brl(valor) + '</td>' +
          '<td>' + (a.ativo ? '<span class="badge b-aprovado">ativo</span>'
                            : '<span class="badge b-cancelado">inativo</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-arm="' + a.id + '">Editar</button></td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="ajuda">O armazém aponta para o projeto: é por ele que o consumo de material chega ao ' +
      'DRE. Armazém inativo não aparece nas telas de movimento, e o saldo dele continua registrado.</div>';
  }

  function editarArmazem(id) {
    const a = id ? D.armazem(id) : null;
    ERP.app.modal({
      titulo: a ? 'Armazém · ' + a.nome : 'Novo armazém',
      corpo:
        '<label>Nome</label><input id="am-nome" value="' + U.esc(a ? a.nome : '') + '" ' +
          'placeholder="Ex.: Farmácia HNSN — Porto Alegre">' +
        '<div class="row2"><div><label>Código</label><input id="am-cod" value="' + U.esc(a ? a.codigo : '') + '" ' +
          'placeholder="FARM-XXX"></div>' +
        '<div><label>Tipo</label><select id="am-tipo">' +
          Object.keys(D.TIPOS_ARMAZEM).map(function (k) {
            return '<option value="' + k + '"' + (a && a.tipo === k ? ' selected' : '') + '>' +
              U.esc(D.TIPOS_ARMAZEM[k]) + '</option>'; }).join('') + '</select></div></div>' +
        /* Setor é armazém filho: recebe do armazém pai por distribuição
           interna e herda o projeto dele. Um nível só — a lista de pais
           não inclui quem já é setor. */
        '<label>Setor de (deixe em branco se for um armazém principal)</label>' +
        '<select id="am-pai"><option value="">— armazém principal —</option>' +
          D.armazens.filter(function (x) {
            return x.ativo && !x.pai && (!a || x.id !== a.id); }).map(function (x) {
            return '<option value="' + x.id + '"' + (a && a.pai === x.id ? ' selected' : '') + '>' +
              U.esc(x.codigo + ' · ' + x.nome) + '</option>'; }).join('') + '</select>' +
        '<label>Projeto / unidade a que pertence</label><select id="am-centro">' +
          '<option value="">Nenhum</option>' +
          D.centros.filter(function (c) { return c.ativo; }).map(function (c) {
            return '<option value="' + c.id + '"' + (a && a.centro === c.id ? ' selected' : '') + '>' +
              U.esc((c.unidade ? c.unidade + ' · ' : '') + (c.curto || c.nome)) + '</option>'; }).join('') + '</select>' +
        '<div class="row2"><div><label>Responsável</label><input id="am-resp" value="' +
          U.esc(a ? (a.responsavel || '') : '') + '" placeholder="farmacêutica do projeto"></div>' +
        '<div><label>Endereço</label><input id="am-end" value="' + U.esc(a ? (a.endereco || '') : '') + '"></div></div>' +
        (a ? '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
             '<input type="checkbox" id="am-ativo" style="width:auto"' + (a.ativo ? ' checked' : '') + '> ativo</label>' +
             '<div class="ajuda">Inativar não apaga o saldo: o armazém só deixa de aparecer nas telas de ' +
             'movimento. Zere o estoque antes, ou transfira para outro armazém.</div>' : ''),
      acoes: [{ txt: a ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        const nome = U.val('am-nome');
        if (!nome) return ERP.app.aviso('Informe o nome do armazém.', 'erro');
        const dados = {
          nome: nome, codigo: U.val('am-cod') || ('ALM-' + (D.armazens.length + 1)),
          tipo: U.val('am-tipo'), centro: U.val('am-centro') || null,
          pai: U.val('am-pai') || null,
          responsavel: U.val('am-resp'), endereco: U.val('am-end')
        };
        /* Setor sem projeto herda o do pai, senão o consumo dele não
           acha o caminho até o DRE. */
        if (dados.pai && !dados.centro) dados.centro = (D.armazem(dados.pai) || {}).centro || null;
        if (dados.pai && dados.tipo !== 'setor') dados.tipo = 'setor';
        /* Quem já tem setor embaixo não pode virar setor de outro —
           o sistema só sustenta um nível de hierarquia. A checagem
           antes conferia `a.pai` (o pai que o registro JÁ tinha) junto
           com `!dados.pai` (a nova informação dizendo que NÃO vai ter
           pai) — as duas coisas nunca eram verdadeiras ao mesmo tempo
           do jeito certo, e o aviso nunca disparava. O que importa é
           se o formulário está tentando dar um pai novo a quem já tem
           filho. */
        if (a && dados.pai && D.setoresDe(a.id).length) {
          return ERP.app.aviso('Este armazém tem setores abaixo dele e não pode virar setor.', 'erro');
        }
        if (a) {
          const ativoNovo = U.el('am-ativo') ? U.el('am-ativo').checked : true;
          const comSaldo = S.posicaoEstoque(a.id).filter(function (l) { return l.saldo > 0; });
          if (!ativoNovo && comSaldo.length) {
            return ERP.app.aviso('Este armazém ainda tem ' + comSaldo.length +
              ' material(is) com saldo. Transfira ou baixe antes de inativar.', 'erro');
          }
          dados.ativo = ativoNovo;
        }
        /* PELO STORE: alterar direto na memória muda a tela e não
           agenda gravação nenhuma — o mesmo defeito que escondia a
           alteração do cliente. */
        const r = S.salvarArmazem(a ? a.id : null, dados);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Armazém salvo.', 'ok');
        render();
      } }]
    });
  }

  /* ── fornecedores e médicos ─────────────────────────────*/
  function credores(qual) {
    const ehMedico = qual === 'medico';
    /* Pendência de dados de pagamento: sem documento, sem forma, PIX
       sem chave ou TED/DOC sem banco, agência e conta. Fornecedor assim
       trava a parcela na hora de pagar. */
    const pendenciaDe = function (c) {
      const fx = S.formaDoCredor(c.id);
      const falta = [];
      if (!c.documento) falta.push('sem CPF/CNPJ');
      if (!fx) falta.push('sem forma de pagamento');
      else if (fx.codigo === 'pix' && !c.pix) falta.push('sem chave PIX');
      else if (['ted', 'doc', 'transferencia'].indexOf(fx.codigo) > -1 &&
               !(c.banco && c.agencia && c.conta_bancaria)) falta.push('sem banco/agência/conta');
      return falta;
    };
    const todosCred = D.credores.filter(function (c) {
      return (ehMedico ? c.tipo === 'medico' : c.tipo !== 'medico') && (verInativos || c.ativo !== false);
    }).sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome)); });
    const qtdPendentes = todosCred.filter(function (c) { return pendenciaDe(c).length; }).length;
    const lista = soPendentes ? todosCred.filter(function (c) { return pendenciaDe(c).length; }) : todosCred;
    const marcados = lista.filter(function (c) { return sel.has(c.id); });

    return '<div class="ap-acoes">' +
        '<button class="btn-linha" id="cad-novo-credor">+ Novo ' + (ehMedico ? 'médico' : 'fornecedor') + '</button>' +
        '<button class="btn-sm" id="cad-cred-todos">Marcar todos</button>' +
        '<button class="btn-sm" id="cad-cred-nada">Desmarcar</button>' +
        '<button class="btn-sm' + (soPendentes ? ' btn-aprovar' : '') + '" id="cad-so-pendentes">' +
          (soPendentes ? 'Ver todos' : 'Só com pagamento pendente (' + qtdPendentes + ')') + '</button>' +
        '<button class="btn-sm" id="cad-ver-inativos">' + (verInativos ? 'Esconder inativos' : 'Mostrar inativos') + '</button>' +
      '</div>' +
      (marcados.length
        ? '<div class="barra-lote" style="display:flex">' +
            '<span class="conta">' + marcados.length + ' marcado(s)</span>' +
            '<button class="btn-sm" id="cad-cred-inativar">Inativar</button>' +
            '<button class="btn-sm" id="cad-cred-ativar">Reativar</button>' +
          '</div>'
        : '') +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr>' +
      '<th style="width:24px"></th><th>' + (ehMedico ? 'Médico' : 'Fornecedor') + '</th>' +
      (ehMedico ? '<th>CRM</th>' : '<th>Tipo</th>') +
      '<th>CPF / CNPJ</th><th>Forma</th><th>Chave PIX</th><th>Natureza</th>' +
      '<th>Pagamento</th><th></th></tr></thead><tbody>' +
      lista.map(function (c) {
        const f = S.formaDoCredor(c.id);
        const falta = pendenciaDe(c);
        return '<tr class="' + (sel.has(c.id) ? 'sel ' : '') + (c.ativo === false ? 'cancelada' : '') + '">' +
          '<td><input type="checkbox" style="width:auto" data-selc="' + c.id + '"' + (sel.has(c.id) ? ' checked' : '') + '></td>' +
          '<td class="desc" title="' + U.esc(c.nome + (c.razao_social && c.razao_social !== c.nome ? ' · ' + c.razao_social : '')) + '"><div class="corta">' + U.esc(c.nome) + '</div>' +
            (c.razao_social && c.razao_social !== c.nome ? '<div class="sub corta">' + U.esc(c.razao_social) + '</div>' : '') + '</td>' +
          (ehMedico ? '<td class="mono">' + U.esc(c.crm || '—') + '</td>'
                    : '<td>' + U.esc(c.tipo || '—') + '</td>') +
          '<td class="mono">' + U.esc(c.documento || '—') + '</td>' +
          '<td>' + U.esc(f ? f.nome : '—') + '</td>' +
          '<td class="desc" title="' + U.esc(c.pix || '') + '"><div class="corta" style="--corta:150px">' + U.esc(c.pix || '—') + '</div>' +
            (c.tipo_chave ? '<div class="sub">' + U.esc(c.tipo_chave) + '</div>' : '') + '</td>' +
          '<td class="sub">' + U.esc(c.conta_padrao || '—') + '</td>' +
          '<td>' + (falta.length
            ? '<span class="badge b-reprovado corta" style="--corta:150px;display:inline-block" title="' + U.esc(falta.join(' · ')) + '">' + U.esc(falta.join(' · ')) + '</span>'
            : '<span class="badge b-pago">pronto p/ remessa</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-cred="' + c.id + '">Editar</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="ajuda">' + (ehMedico
        ? 'Os médicos são criados e atualizados pela importação do fechamento de produtividade, que traz ' +
          'razão social, CRM, CPF/CNPJ e chave PIX. Quem está com "pronto p/ remessa" entra no arquivo do banco.'
        : 'Fornecedor sem forma de pagamento ou sem o dado que a forma exige deixa a parcela travada no ' +
          'contas a pagar. O cadastro rápido do lançamento de NF cai aqui.') + '</div>';
  }

  function editarCredor(id, tipoPadrao) {
    /* Funcionário e médico têm cadastro próprio (DP e Produtividade),
       com aprovação de dados bancários. Editar por aqui trocava o tipo
       pra "médico" e mexia em PIX e banco sem passar pela alçada. */
    const existente = id && D.credor(id);
    if (existente && existente.tipo === 'funcionario') {
      return ERP.app.aviso('Este cadastro é de funcionário: edite em Pessoal › Funcionários ' +
        '(dados bancários passam por aprovação).', 'erro');
    }
    /* MÉDICO ABRE, MAS SEM OS CAMPOS DE PAGAMENTO.

       Antes o cadastro de médico era recusado aqui com a mensagem
       "edite pela aba Médicos" — e o botão que chamava isto É o da
       aba Médicos. Não havia caminho nenhum: o cadastro do médico
       só mudava pela importação do fechamento, e o que a planilha
       não trouxesse ficava sem conserto para sempre.

       A recusa existia por um motivo certo — editar por aqui mexia
       em PIX e banco sem passar pela conferência que a produtividade
       faz. Então o que fecha não é a tela, são os CAMPOS: chave,
       forma de pagamento e tipo entram só para leitura, e o resto
       (regime, CRM, razão social, documento) abre. */
    const c = id ? D.credor(id) : null;
    const ehMedico = (c ? c.tipo : tipoPadrao) === 'medico';
    /* v381b: quem só lança o que é dele não troca PIX/banco de
       fornecedor já APROVADO — seria desviar o pagamento sem segunda
       mão (o banco recusa do mesmo jeito). O resto do cadastro edita. */
    const pagtoAprovadoTravado = !!(c && c.tipo !== 'medico' && c.dados_aprovados &&
      S.restritoFinanceiro() && !S.podeMover('cadastros') && !S.pode('admin'));
    const travaPagamento = !!(c && c.tipo === 'medico') || pagtoAprovadoTravado;
    const trava = travaPagamento ? ' disabled' : '';
    ERP.app.modal({
      empilhar: true,
      titulo: c ? (ehMedico ? 'Médico · ' : 'Fornecedor · ') + c.nome : (ehMedico ? 'Novo médico' : 'Novo fornecedor'),
      corpo:
        '<label>Nome</label><input id="cd-nome" value="' + U.esc(c ? c.nome : '') + '">' +
        '<div class="row2"><div><label>Razão social</label><input id="cd-razao" value="' +
          U.esc(c ? (c.razao_social || '') : '') + '"></div>' +
        '<div><label>CPF / CNPJ</label><input id="cd-doc" inputmode="numeric" value="' +
          U.esc(c ? (c.documento || '') : '') + '"></div></div>' +
        /* Sem Cadastros em M (a produtividade), o cadastro aberto pela
           aba Médicos é de médico e continua de médico. */
        '<div class="row3"><div><label>Tipo</label><select id="cd-tipo"' +
          (trava || (ehMedico && !S.podeMover('cadastros') ? ' disabled' : '')) + '>' +
          ['medico', 'fornecedor', 'orgao', 'socio', 'outro'].map(function (t) {
            return '<option value="' + t + '"' + ((c ? c.tipo : tipoPadrao) === t ? ' selected' : '') + '>' + t + '</option>';
          }).join('') + '</select></div>' +
        '<div><label>CRM</label><input id="cd-crm" value="' + U.esc(c ? (c.crm || '') : '') + '"></div>' +
        '<div><label>Natureza padrão</label><select id="cd-conta">' +
          '<option value="">Nenhuma</option>' +
          D.plano.filter(function (p) { return p.nivel === 2 && p.pai !== '1'; }).map(function (p) {
            return '<option value="' + p.cod + '"' + (c && c.conta_padrao === p.cod ? ' selected' : '') + '>' +
              U.esc(p.cod + ' ' + p.nome) + '</option>';
          }).join('') + '</select></div></div>' +
        /* REGIME: só o médico tem. É o campo que decide se o
           pagamento da produtividade dele vai cobrar nota fiscal.
           A planilha preenche na primeira importação; daqui em
           diante o que está aqui é o que vale, e a planilha que
           discordar vira divergência na conferência, não troca
           silenciosa. */
        (ehMedico
          ? '<div class="row2" style="margin-top:8px"><div><label for="cd-regime">Regime</label>' +
              '<select id="cd-regime">' +
              [['', 'Não classificado'], ['pj', 'PJ — emite nota fiscal'],
               ['scp', 'SCP — não emite nota'], ['outro', 'Outro — classificar']]
                .map(function (o) {
                  return '<option value="' + o[0] + '"' +
                    ((c && c.regime || '') === o[0] ? ' selected' : '') + '>' + U.esc(o[1]) + '</option>';
                }).join('') + '</select></div>' +
            '<div class="ajuda" style="align-self:end">Só <b>PJ</b> faz o contas a pagar cobrar a nota. ' +
              'SCP, "outro" e não classificado não cobram — mas os dois últimos aparecem no topo da ' +
              'lista de produtividade até alguém classificar.</div></div>'
          : '') +
        '<div class="row2"><div><label>Forma de pagamento</label><select id="cd-forma"' + trava + '>' +
          '<option value="">Não configurada</option>' +
          Object.keys(D.formasPagamento).map(function (k) {
            return '<option value="' + k + '"' + (c && c.forma_pagamento === k ? ' selected' : '') + '>' +
              U.esc(D.formasPagamento[k].nome) + '</option>';
          }).join('') + '</select></div>' +
        '<div><label>Tipo de chave</label><select id="cd-tipochave"' + trava + '>' +
          ['', 'CNPJ', 'CPF', 'Email', 'Telefone', 'Aleatoria'].map(function (t) {
            return '<option value="' + t + '"' + (c && c.tipo_chave === t ? ' selected' : '') + '>' +
              (t || '—') + '</option>';
          }).join('') + '</select></div></div>' +
        '<label>Chave PIX</label><input id="cd-pix"' + trava + ' value="' + U.esc(c ? (c.pix || '') : '') + '">' +
        /* Os campos continuam travados aqui (digitar chave solta,
           sem conferir o tipo, é como se paga a pessoa errada) — mas
           EXISTE caminho: o mesmo formulário conferido que a
           produtividade usa, que valida a chave contra o tipo e deixa
           o valor anterior na trilha. Sem ele, chave errada no
           cadastro só se corrigia reimportando um fechamento. */
        (pagtoAprovadoTravado
          ? '<div class="ajuda">Dados de pagamento já aprovados — PIX, forma de pagamento e tipo só mudam ' +
            'com quem tem Cadastros em M (a diretoria/financeiro). O resto do cadastro você altera.</div>'
          : travaPagamento
          ? '<div class="ajuda">Chave PIX, forma de pagamento e tipo se alteram pelo botão abaixo, que ' +
            'confere a chave e guarda o valor anterior na trilha.</div>' +
            ((S.podeMover('produtividade') || S.pode('lancar'))
              ? '<button type="button" class="btn-sm" id="cd-banco">Alterar dados bancários</button>' : '')
          : '') +
        '<div class="row2" style="margin-top:8px">' +
          '<div><label>E-mail</label><input id="cd-email" type="email" placeholder="usado no envio do pedido de compra" value="' +
            U.esc(c ? (c.email || '') : '') + '"></div>' +
          '<div><label>Telefone</label><input id="cd-fone" value="' + U.esc(c ? (c.telefone || '') : '') + '"></div></div>' +
        '<label>Contato</label><input id="cd-contato" placeholder="nome de quem atende" value="' +
          U.esc(c ? (c.contato || '') : '') + '">' +
        '<div class="ajuda">Sem chave, o pagamento por PIX fica travado e o favorecido não entra na remessa.</div>' +
        (c ? '<label style="display:flex;gap:7px;align-items:center;margin-top:10px;font-weight:400">' +
             '<input type="checkbox" id="cd-ativo" style="width:auto"' + (c.ativo !== false ? ' checked' : '') + '> ativo</label>' : ''),
      aoAbrir: function () {
        if (!U.el('cd-banco')) return;
        U.el('cd-banco').addEventListener('click', function () {
          ERP.produtividade.formularioBancario({
            nome: c.nome, credor: c,
            ajuda: 'O que for gravado aqui vale para a remessa e para os próximos fechamentos, ' +
              'e fica na trilha com o valor anterior.',
            aoGravar: function (dados) {
              const r = S.informarDadosBancarios(c.id, dados);
              if (!r.erro) { render(); if (ERP.contas && ERP.contas.render) ERP.contas.render(); }
              return r;
            }
          });
        });
      },
      acoes: [{ txt: c ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        const nome = U.val('cd-nome');
        if (!nome) return ERP.app.aviso('Informe o nome.', 'erro');
        const doc = U.val('cd-doc').replace(/\D/g, '');
        /* v268: médico e fornecedor com o mesmo documento é permitido
           (a mesma pessoa nos dois papéis). Repetido só no mesmo papel. */
        const papel = function (t) { return (t || 'medico') === 'medico' ? 'medico' : 'outro'; };
        const tipoNovo = U.val('cd-tipo') || (c && c.tipo);
        const outro = D.credores.find(function (x) {
          /* v372: compara pelo id, não pelo objeto. Com os dados
             recarregados do banco depois de abrir a tela, o "c" é uma
             cópia — e o próprio cadastro era acusado de duplicado
             ("Já existe cadastro de fornecedor com este documento: o
             mesmo nome"), impedindo corrigir o nome. */
          return x !== c && !(c && x.id === c.id) && doc && papel(x.tipo) === papel(tipoNovo) &&
            String(x.documento || '').replace(/\D/g, '') === doc; });
        if (outro) return ERP.app.aviso('Já existe cadastro de ' + (papel(tipoNovo) === 'medico' ? 'médico' : 'fornecedor') +
          ' com este documento: ' + outro.nome, 'erro');
        const dados = {
          nome: nome, razao_social: U.val('cd-razao'), documento: doc,
          tipo: U.val('cd-tipo'), crm: U.val('cd-crm'),
          conta_padrao: U.val('cd-conta') || null,
          forma_pagamento: U.val('cd-forma') || null,
          tipo_chave: U.val('cd-tipochave'), pix: U.val('cd-pix'),
          email: U.val('cd-email'), telefone: U.val('cd-fone'), contato: U.val('cd-contato')
        };
        if (U.el('cd-regime')) dados.regime = U.val('cd-regime');
        /* Campo desabilitado não se grava a partir da tela: ler o
           valor de volta e regravá-lo funcionaria enquanto o HTML
           estivesse certo, e passaria a apagar o cadastro no dia em
           que um `disabled` saísse do lugar. O que não se edita, não
           se escreve. */
        if (travaPagamento) {
          delete dados.tipo; delete dados.forma_pagamento;
          delete dados.tipo_chave; delete dados.pix;
        }
        if (c) {
          /* v372: grava no cadastro VIVO (os dados podem ter sido
             recarregados enquanto a janela estava aberta) */
          const vivo = D.credor(c.id) || c;
          Object.keys(dados).forEach(function (k) { vivo[k] = dados[k]; });
          S.logarCadastro('cadastro', vivo.id, 'editou cadastro', (vivo.nome || vivo.descricao || vivo.codigo || ''));
          vivo.ativo = U.el('cd-ativo') ? U.el('cd-ativo').checked : true;
        } else {
          dados.id = S.proximoId('cr');
          dados.ativo = true;
          D.credores.push(dados);
          S.logarCadastro('credor', dados.id, 'cadastrou fornecedor/credor', dados.nome || dados.descricao || dados.codigo || '');
        }
        ERP.app.fecharModal();
        ERP.app.aviso((dados.tipo === 'medico' ? 'Médico' : 'Fornecedor') + ' salvo.', 'ok');
        ERP.lancamento.atualizarCredores();   // já aparece no lançamento
        render();
      } }]
    });
  }

  /* ── clientes ───────────────────────────────────────────*/
  function clientes() {
    /* v154: inativo sai da lista, como já acontece em projetos,
       produtos, armazéns e empresas. Mesmo botão, mesmo lugar. */
    /* v155: em ordem alfabética, com a mesma comparação usada nos
       relatórios (pt-BR, ignorando acento e caixa) — senão "Ássis"
       cairia depois de "Zica" e "instituto" depois de "Zanetti". */
    const lista = U.emOrdemDeNome(
      D.clientes.filter(function (c) { return verInativos || c.ativo !== false; }));
    const inativos = D.clientes.filter(function (c) { return c.ativo === false; }).length;
    return '<div class="ap-acoes"><button class="btn-linha" id="cad-novo-cliente">+ Novo cliente</button>' +
      (inativos || verInativos
        ? '<button class="btn-sm" id="cad-ver-inativos">' +
          (verInativos ? 'Esconder inativos' : 'Mostrar inativos (' + inativos + ')') + '</button>'
        : '') + '</div>' +
      /* A coluna de projetos empurrava o botão de Editar para fora da
         tela quando o cliente tinha nome de projeto comprido. Largura
         fixa e truncagem: o que não couber fica no balão do mouse. */
      '<div class="tabela-rolagem" style="margin:0 -14px"><table class="tab-cabe"><thead><tr>' +
      '<th style="width:30%">Cliente</th><th style="width:13%">CNPJ</th>' +
      '<th style="width:28%">Projetos</th><th class="num" style="width:7%">Prazo</th>' +
      '<th style="width:15%">Retenções</th><th style="width:7%"></th></tr></thead><tbody>' +
      lista.map(function (c) {
        /* TODOS os projetos, não "o projeto padrão": um cliente tem
           quantos tiver, e mostrar um só escondia os outros. */
        const pjs = D.projetosDoCliente(c.id);
        const pz = S.prazoDe(c.centro_padrao || (pjs[0] || {}).id, c.documento);
        /* TODOS os projetos no balão, dois na linha: o cliente que tem
           oito especialidades não cabe na célula, e cortar sem dizer
           quais são esconde justamente o que se procura aqui. */
        const todosPjs = pjs.map(function (p) { return p.curto || p.nome; });
        return '<tr' + (c.ativo === false ? ' style="opacity:.55"' : '') +
          '><td class="desc trunca" title="' + U.esc(c.nome) + '">' +
          (c.codigo ? '<span class="mono" style="color:var(--muted)">' + U.esc(c.codigo) + '</span> · ' : '') + U.esc(c.nome) +
          (c.ativo === false ? ' <span class="badge b-pendente">inativo</span>' : '') + '</td>' +
          '<td class="mono trunca">' + U.esc(c.documento) + '</td>' +
          '<td class="desc trunca"' + (pjs.length ? ' title="' + U.esc(todosPjs.join(', ')) + '"' : '') + '>' +
            (pjs.length
              ? U.esc(todosPjs.slice(0, 2).join(', ')) +
                (pjs.length > 2 ? '<div class="sub">e mais ' + (pjs.length - 2) + '</div>' : '')
              : '<span class="sub">— nenhum —</span>') + '</td>' +
          '<td class="num">' + pz.dias + 'd<div class="sub">' + pz.origem + '</div></td>' +
          '<td>' + ((c.retencoes || []).length
            ? '<span class="badge b-pago">cadastrada</span><div class="sub">' +
              c.retencoes.map(function (r) { return r.tributo + ' ' + U.num(r.aliquota) + '%'; }).join(' · ') + '</div>'
            : '<span class="badge b-pendente">usa projeto / NF</span>') + '</td>' +
          '<td class="acoes"><button class="btn-sm" data-cli="' + c.id + '">Editar</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="ajuda">O cliente decide o projeto de cada nota importada, por CNPJ. Prazo em branco ' +
      'herda o do projeto. Retenção em branco usa o percentual do projeto e, na falta dele, o da NF.</div>';
  }

  function editarCliente(id, aoFechar) {
    const c = id ? D.clientes.find(function (x) { return x.id === id; }) : null;
    const atuais = {};
    ((c && c.retencoes) || []).forEach(function (r) { atuais[r.tributo] = r.aliquota; });
    ERP.app.modal({
      empilhar: true,   // v351: aberto de dentro de outra janela, volta para ela
      titulo: c ? 'Cliente · ' + c.nome : 'Novo cliente',
      corpo:
        '<div class="row2">' +
          '<div><label>Razão social</label><input id="cl-nome" value="' +
            U.esc(c ? c.nome : '') + '"></div>' +
          /* O NOME QUE CABE NA COLUNA. Razão social de cliente vai a
             sessenta e quatro caracteres, e a esteira mostra o
             cliente numa coluna estreita. Vazio, o sistema usa o
             lado mais curto do travessão — que acerta na maioria
             ("Instituto Dr. José Frota — IJF" vira "IJF") e erra em
             algumas; este campo é como se corrige sem adivinhação. */
          '<div><label>Apelido <span class="sub">(opcional)</span></label><input id="cl-apelido" value="' +
            U.esc(c ? c.apelido || '' : '') + '" placeholder="' +
            U.esc(c ? S.nomeCurtoCliente({ nome: c.nome }) : 'como aparece na esteira') + '"></div>' +
        '</div>' +
        /* v386: código do cliente (1, 2, 3…). Os projetos dele são 1.1,
           1.2… — trocar aqui leva junto os projetos que seguiam o padrão. */
        '<div class="row3"><div><label>Código</label><input id="cl-cod" inputmode="numeric" value="' +
          U.esc(c ? (c.codigo || '') : S.proximoCodigoCliente()) + '">' +
          '<div class="sub">próximo livre: ' + U.esc(S.proximoCodigoCliente(c ? c.id : null)) + '</div></div><div></div><div></div></div>' +
        /* Endereço e IBGE não são enfeite: sem eles a prefeitura recusa
           o RPS, e a nota não sai. */
        '<div class="row3">' +
          '<div><label>Endereço</label><input id="cl-end" value="' + U.esc(c ? c.endereco || '' : '') + '"></div>' +
          '<div><label>Número</label><input id="cl-num" value="' + U.esc(c ? c.numero || '' : '') + '"></div>' +
          '<div><label>Complemento</label><input id="cl-compl" value="' + U.esc(c ? c.complemento || '' : '') + '"></div>' +
        '</div>' +
        '<div class="row3">' +
          '<div><label>Bairro</label><input id="cl-bairro" value="' + U.esc(c ? c.bairro || '' : '') + '"></div>' +
          '<div><label>Cidade</label><input id="cl-cidade" value="' + U.esc(c ? c.cidade || '' : '') + '"></div>' +
          '<div><label>UF</label><input id="cl-uf" maxlength="2" value="' + U.esc(c ? c.uf || '' : '') + '"></div>' +
        '</div>' +
        '<div class="row3">' +
          '<div><label>CEP</label><input id="cl-cep" inputmode="numeric" value="' + U.esc(c ? c.cep || '' : '') + '"></div>' +
          '<div><label>Código IBGE da cidade</label><input id="cl-ibge" inputmode="numeric" value="' +
            U.esc(c ? c.codigo_ibge || '' : '') + '"></div>' +
          '<div><label>E-mail (NF-e)</label><input id="cl-email" value="' + U.esc(c ? c.email || '' : '') + '"></div>' +
        '</div>' +
        '<div class="row2"><div><label>CNPJ / CPF</label><input id="cl-doc" inputmode="numeric" value="' +
          U.esc(c ? c.documento : '') + '"></div>' +
        '<div><label>Prazo (dias)</label><input id="cl-prazo" type="number" min="0" max="365" value="' +
          (c && c.prazo_dias ? c.prazo_dias : '') + '" placeholder="herda do projeto"></div></div>' +
        /* POR QUAL CNPJ ESTE CLIENTE É FATURADO.

           O grupo tem três, e até agora a nota saía sempre pela
           matriz porque ninguém tinha onde dizer o contrário. É
           aqui que a informação nasce: quem contratou com a filial
           recebe nota da filial todo mês, sem decidir de novo. A
           esteira mostra o que saiu daqui e deixa abrir exceção
           numa competência, sem mexer neste cadastro. */
        '<div class="row2" style="margin-top:8px">' +
          '<div><label for="cl-empresa">Nota emitida por</label><select id="cl-empresa">' +
            '<option value="">— segue o cadastro do projeto —</option>' +
            D.empresas.filter(function (e) { return e.ativo !== false; }).map(function (e) {
              return '<option value="' + e.id + '"' + (c && c.empresa === e.id ? ' selected' : '') + '>' +
                U.esc(e.apelido + ' · ' + e.cnpj) + '</option>';
            }).join('') + '</select></div>' +
          '<div class="ajuda" style="align-self:end">Vale para todas as notas deste cliente. Na esteira dá ' +
            'para trocar só numa competência, quando for exceção.</div>' +
        '</div>' +
        /* v327: QUAL FILIAL ATENDE ESTE CLIENTE. A despesa lançada na
           filial passa a ser rateada, no DRE gerencial, só entre os
           projetos dos clientes marcados com ela. */
        '<div class="row2" style="margin-top:8px">' +
          '<div><label for="cl-filial">Filial que atende este cliente</label><select id="cl-filial">' +
            '<option value="">— nenhuma (só a matriz) —</option>' +
            D.centros.filter(function (x) { return x.tipo === 'filial' && x.ativo !== false; }).map(function (x) {
              return '<option value="' + x.id + '"' + (c && c.filial_despesas === x.id ? ' selected' : '') + '>' +
                U.esc(x.curto || x.nome) + '</option>';
            }).join('') + '</select></div>' +
          '<div class="ajuda" style="align-self:end">As despesas lançadas nessa filial são rateadas, no DRE ' +
            'gerencial, só entre os projetos dos clientes marcados com ela. A matriz continua rateada ' +
            'entre todos.</div>' +
        '</div>' +
        /* v342: órgão que só aceita NF com a competência do mês da emissão. */
        '<label style="display:flex;gap:6px;align-items:flex-start;margin-top:8px;font-weight:400">' +
          '<input type="checkbox" id="cl-nfcomp" style="width:auto;margin-top:3px"' + (c && c.nf_comp_emissao ? ' checked' : '') + '> ' +
          '<span>Este cliente só aceita NF com a <b>competência do mês da emissão</b>. Na emissão pelo Emissor Nacional, ' +
          'a nota sai com a competência do mês em que é emitida; no ORB o faturamento continua na competência certa.</span></label>' +
        /* OS PROJETOS DESTE CLIENTE: mostrados, não escolhidos.

           O vínculo nasce no PROJETO, onde o cliente é obrigatório
           ("Escolha o cliente deste projeto"). Aqui havia um segundo
           lugar para fazer a mesma ligação, de trás para frente — e
           dois lugares para a mesma amarração é a receita para as
           duas discordarem. Um cliente tem vários projetos; o campo
           único ainda sugeria que tinha um só. */
        '<label style="margin-top:10px">Projetos deste cliente</label>' +
        (c
          ? (function () {
              const pjs = D.projetosDoCliente(c.id);
              return pjs.length
                ? '<div class="sub">' + pjs.map(function (p) {
                    return U.esc(p.curto || p.nome); }).join(' · ') + '</div>'
                : '<div class="sub erro">Nenhum projeto ligado a este cliente ainda.</div>';
            })()
          : '<div class="sub">Depois de cadastrar, ligue os projetos a ele em ' +
            '<b>Cadastros › Projetos</b>.</div>') +
        '<div class="ajuda">A ligação é feita no cadastro do projeto, onde o cliente é obrigatório — ' +
          'um cliente pode ter quantos projetos tiver.</div>' +
        '<h2 style="font-size:12px;margin:14px 0 6px">Retenções na fonte (% sobre o bruto)</h2>' +
        '<div class="row3">' + TRIB.map(function (t) {
          return '<div><label>' + t + '</label><input id="cl-' + t + '" class="num" inputmode="decimal" value="' +
            U.num(atuais[t] || 0) + '"></div>';
        }).join('') + '</div>' +
        /* v154: inativar e excluir. O aviso diz o que prende o
           cliente ANTES de ele clicar, em vez de recusar depois. */
        /* v157: quem exige boleto. Fica no CLIENTE porque é decisão
           dele, não do projeto — e assim a cobrança do boleto
           aparece sozinha em todos os projetos daquele cliente. */
        '<label class="hb-marca" style="display:flex;margin-top:14px">' +
          '<input type="checkbox" id="cl-boleto"' + (c && c.boleto ? ' checked' : '') + '> ' +
          '<span>Exige boleto junto com a nota</span></label>' +
        '<div class="ajuda">Marcado, o faturamento deste cliente passa a cobrar o boleto na hora de ' +
          'anexar a nota, e o envio ao cliente só fica completo com ele.</div>' +
        /* v159: cliente que não recebe nota fiscal. */
        '<label class="hb-marca" style="display:flex;margin-top:14px">' +
          '<input type="checkbox" id="cl-sofatura"' + (c && c.so_fatura ? ' checked' : '') + '> ' +
          '<span>Emitimos só fatura, sem nota fiscal</span></label>' +
        '<div class="ajuda">Marcado, os projetos deste cliente saem da geração de RPS em lote e a ' +
          'linha liberada da esteira passa a oferecer <b>Anexar fatura</b> no lugar de ' +
          '<b>Anexar NF</b> — sem a folha de "Emitir à mão", que serve para digitar a nota no ' +
          'portal da prefeitura. Vale para os projetos que estão com "Igual ao cliente" no ' +
          'Documento de cobrança; o projeto que escolher outro documento segue o dele.</div>' +
        (c ? '<label class="hb-marca" style="display:flex;margin-top:14px">' +
             '<input type="checkbox" id="cl-ativo"' + (c.ativo !== false ? ' checked' : '') + '> ' +
             '<span>Ativo</span></label>' +
             '<div class="ajuda">Desmarcar tira o cliente das listas e dos seletores. Nada é ' +
             'apagado, e as notas e contratos dele continuam como estão.' +
             (function () {
               const p = S.clientePreso(c.id);
               const n = p.notas.length + p.contratos.length + p.projetos.length;
               return n
                 ? '<br>Excluir não é possível: o cliente está em ' +
                   [p.notas.length ? p.notas.length + ' lançamento(s) a receber' : '',
                    p.contratos.length ? p.contratos.length + ' contrato(s)' : '',
                    p.projetos.length ? p.projetos.length + ' projeto(s)' : '']
                     .filter(Boolean).join(', ') + '.'
                 : '<br>Este cliente não tem nota, contrato nem projeto — dá para excluir.';
             })() + '</div>' : ''),
      acoes: [{ txt: c ? 'Salvar' : 'Cadastrar', cls: 'btn-aprovar', fn: function () {
        const retencoes = TRIB.map(function (t) {
          return { tributo: t, aliquota: U.parseValor(U.val('cl-' + t)) };
        }).filter(function (r) { return r.aliquota > 0; });
        /* PELO STORE, não direto na memória. Era aqui que a alteração
           de um cliente existente se perdia: o formulário gravava no
           objeto e nunca chamava o store, e é a chamada ao store que
           agenda a gravação no banco. */
        const r = S.salvarCliente(c ? c.id : null, {
          nome: U.val('cl-nome'), documento: U.val('cl-doc').replace(/\D/g, ''),
          endereco: U.val('cl-end'), numero: U.val('cl-num'), complemento: U.val('cl-compl'),
          bairro: U.val('cl-bairro'), cidade: U.val('cl-cidade'), uf: (U.val('cl-uf') || '').trim().toUpperCase(),
          cep: U.val('cl-cep').replace(/\D/g, ''), codigo_ibge: U.val('cl-ibge').replace(/\D/g, ''),
          email: U.val('cl-email'),
          prazo_dias: parseInt(U.val('cl-prazo'), 10) || null, retencoes: retencoes,
          boleto: !!(U.el('cl-boleto') && U.el('cl-boleto').checked),
          so_fatura: !!(U.el('cl-sofatura') && U.el('cl-sofatura').checked),
          /* Vazio é apagar o apelido, não manter o antigo: sem
             gravar o vazio, tirar um apelido errado seria
             impossível pela tela. */
          apelido: U.val('cl-apelido').trim(),
          codigo: (U.val('cl-cod') || '').trim(),
          /* Vazio volta a seguir o cadastro do projeto — e precisa
             gravar o vazio, não ignorá-lo, senão desfazer a escolha
             seria impossível. */
          empresa: U.val('cl-empresa') || null,
          filial_despesas: U.val('cl-filial') || '',
          nf_comp_emissao: !!(U.el('cl-nfcomp') && U.el('cl-nfcomp').checked)
        });
        if (ERP.app.erroDoRetorno(r)) return;
        /* O estado de ativo vai pelo store também, e DEPOIS do
           salvar: antes, o salvarCliente sobrescreveria. */
        if (c && U.el('cl-ativo')) {
          const ra = S.inativarCliente(c.id, U.el('cl-ativo').checked);
          if (ERP.app.erroDoRetorno(ra)) return;
        }
        ERP.app.fecharModal();
        ERP.app.aviso('Cliente salvo.' + (r.projetos_recodificados ? ' ' + r.projetos_recodificados +
          ' projeto(s) passaram a ' + r.cliente.codigo + '.x.' : ''), 'ok');
        if (aoFechar) aoFechar(r.cliente.id);
        else render();
        /* v251: alíquota de retenção corrigida — os títulos em aberto
           que foram calculados com a antiga aparecem para recalcular. */
        if (c && S.pode('faturar')) oferecerRecalculoRetencao(c.id);
      } }].concat(c ? [{ txt: 'Excluir', cls: 'btn-cancelar', fn: function () {
        const p = S.clientePreso(c.id);
        if (p.notas.length + p.contratos.length + p.projetos.length === 0 &&
            !confirm('Excluir o cliente "' + (c.nome || '') + '"? Não dá para desfazer.\n\n' +
              'Se a ideia é só tirá-lo das listas, feche aqui e desmarque "Ativo".')) return;
        const r = S.excluirCliente(c.id);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        ERP.app.aviso('Cliente excluído.', 'ok');
        render();
      } }] : [])
    });
  }

  /* NOTA ÚNICA (v211): os projetos marcados saem na mesma nota. O
     nome do grupo sugere o que já existe para o cliente; o valor é
     global (um número para o grupo) ou a soma de cada projeto. */
  function agruparMarcados() {
    const cs = D.centros.filter(function (c) { return sel.has(c.id) && c.tipo === 'projeto'; });
    if (!cs.length) return ERP.app.aviso('Marque os projetos.', 'erro');
    const cli = D.clienteDoCentro(cs[0].id);
    const existentes = D.centros.filter(function (c) {
      return c.tipo === 'projeto' && c.grupo_faturamento && cli && (D.clienteDoCentro(c.id) || {}).id === cli.id;
    }).map(function (c) { return c.grupo_faturamento; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
    const atual = cs.map(function (c) { return c.grupo_faturamento || ''; })
      .filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    const sugerido = atual.length === 1 ? atual[0] : '';
    const eraGlobal = cs.some(function (c) { return c.grupo_valor_global; });
    ERP.app.modal({
      titulo: 'Nota única · ' + cs.length + ' projeto(s)',
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="resumo-linha"><span>Cliente</span><span class="v">' + U.esc(cli ? cli.nome : '— sem cliente —') + '</span></div>' +
        '<div class="resumo-linha"><span>Projetos</span><span class="v">' +
          cs.map(function (c) { return U.esc(c.curto || c.nome); }).join(', ') + '</span></div>' +
        '<label style="margin-top:10px" for="ag-nome">Nome do grupo</label>' +
        '<input id="ag-nome" list="ag-lista" value="' + U.esc(sugerido) + '" placeholder="ex.: PATE Mutirão">' +
        '<datalist id="ag-lista">' + existentes.map(function (g) { return '<option value="' + U.esc(g) + '">'; }).join('') + '</datalist>' +
        (existentes.length ? '<div class="ajuda">Grupos que este cliente já tem: ' + existentes.map(U.esc).join(', ') +
          '. Usar o mesmo nome junta os marcados a ele.</div>' : '') +
        '<label style="margin-top:10px">Valor do faturamento</label>' +
        '<label style="font-weight:400"><input type="radio" name="ag-modo" value="global" style="width:auto"' +
          (eraGlobal || !sugerido ? ' checked' : '') + '> um valor global para o grupo — cada projeto lança só a produtividade</label>' +
        '<label style="font-weight:400"><input type="radio" name="ag-modo" value="soma" style="width:auto"' +
          (!eraGlobal && sugerido ? ' checked' : '') + '> soma do valor de cada projeto (como o GHC)</label>',
      acoes: [{ txt: 'Agrupar', cls: 'btn-aprovar', fn: function () {
        const modo = (document.querySelector('input[name="ag-modo"]:checked') || {}).value;
        const r = S.agruparProjetos(cs.map(function (c) { return c.id; }), U.val('ag-nome'), { global: modo === 'global' });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); sel.clear(); render();
        ERP.app.aviso('Grupo ' + r.grupo + ': ' + r.projetos + ' projeto(s) na mesma nota' +
          (r.global ? ', com valor global.' : ', somando o valor de cada um.'), 'ok');
      } }]
    });
  }

  function ligar() {
    const box = U.el('cad-saida');
    box.querySelectorAll('[data-proj]').forEach(function (b) {
      b.addEventListener('click', function () { editarProjeto(this.dataset.proj); travarModal(); });
    });
    box.querySelectorAll('[data-cli]').forEach(function (b) {
      b.addEventListener('click', function () { editarCliente(this.dataset.cli); travarModal(); });
    });
    box.querySelectorAll('[data-pj-sem]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        const p = this.dataset.pjSem.split('|');
        const r = S.marcarProjeto(p[1], p[0], this.checked);
        if (r.erro) { this.checked = !this.checked; return ERP.app.aviso(r.erro, 'erro'); }
        ERP.app.atualizarContadores();
      });
    });
    box.querySelectorAll('[data-sel]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        this.checked ? sel.add(this.dataset.sel) : sel.delete(this.dataset.sel);
        render();
      });
    });
    if (U.el('cad-chk-todos')) {
      U.el('cad-chk-todos').addEventListener('change', function () {
        sel.clear();
        if (this.checked) {
          D.centros.filter(function (c) { return c.tipo === 'projeto' && (verInativos || c.ativo); })
            .forEach(function (c) { sel.add(c.id); });
        }
        render();
      });
    }
    if (U.el('cad-novo-projeto')) U.el('cad-novo-projeto').addEventListener('click', function () { editarProjeto(null); });
    if (U.el('cad-padronizar-cod')) U.el('cad-padronizar-cod').addEventListener('click', padronizarCodigos);
    if (U.el('cad-novo-cliente')) U.el('cad-novo-cliente').addEventListener('click', function () { editarCliente(null); });
    /* Definir a empresa de vários projetos de uma vez: são dezenas a
       classificar, e um a um seria trabalho à toa. */
    /* v305: as mesmas alíquotas em vários projetos, com vigência —
       é como a troca de imposto da empresa chega a todos de uma vez. */
    const impLote = U.el('cad-impostos-lote');
    if (impLote) impLote.addEventListener('click', function () {
      const alvos = D.centros.filter(function (c) { return sel.has(c.id); });
      if (!alvos.length) return;
      const base = (alvos[0].impostos) || {};
      ERP.app.modal({
        titulo: 'Impostos de ' + alvos.length + ' projeto(s)', fecharTxt: 'Cancelar',
        corpo: '<div class="ajuda">As alíquotas abaixo passam a valer para todos os marcados. Em seguida o sistema pergunta ' +
            'a partir de quando.</div>' +
          '<div class="row3">' + IMP.map(function (i) {
            return '<div><label>' + U.esc(i[2] || i[1]) + '</label><input id="il-' + i[0] + '" class="num" inputmode="decimal" value="' +
              U.num(base[i[0]] || 0) + '"></div>';
          }).join('') + '</div>' +
          '<div class="sub" style="margin-top:6px">' + alvos.map(function (c) { return U.esc(c.curto || c.nome); }).join(' · ') + '</div>',
        acoes: [{ txt: 'Continuar', cls: 'btn-aprovar', fn: function () {
          const novos = {};
          IMP.forEach(function (i) { const v = U.parseValor(U.val('il-' + i[0])); if (v) novos[i[0]] = v; });
          const semNada = alvos.every(function (c) { return !Object.keys(c.impostos || {}).some(function (k) { return c.impostos[k] > 0; }); });
          perguntarVigencia(alvos.map(function (c) { return c.curto || c.nome; }), semNada, function (desde) {
            let n = 0; const erros = [];
            alvos.forEach(function (c) {
              const r = S.alterarImpostosProjeto(c.id, novos, desde);
              if (r.erro) erros.push((c.curto || c.nome) + ': ' + r.erro); else if (r.mudou) n++;
            });
            ERP.app.fecharModal(); sel.clear(); render();
            ERP.app.aviso(n + ' projeto(s) com as novas alíquotas' + (desde ? ' a partir de ' + U.fComp(desde) : ' (desde sempre)') + '.' +
              (erros.length ? ' Erros: ' + erros.join('; ') : ''), erros.length ? 'erro' : 'ok');
          });
        } }]
      });
    });
    const aplicarEmp = U.el('cad-aplicar-empresa');
    if (aplicarEmp) aplicarEmp.addEventListener('click', function () {
      const emp = U.val('cad-empresa-lote');
      if (!emp) return ERP.app.aviso('Escolha a empresa do contrato.', 'erro');
      let n = 0;
      D.centros.forEach(function (c) {
        if (!sel.has(c.id)) return;
        c.empresa = emp;
        n++;
      });
      S.logarCadastro('cadastro', 'lote', 'definiu empresa do contrato',
        n + ' projeto(s) → ' + ((D.empresaPor(emp) || {}).apelido || emp));
      sel.clear();
      render();
      ERP.app.aviso(n + ' projeto(s) agora pertencem à ' +
        ((D.empresaPor(emp) || {}).apelido || emp) + '.', 'ok');
    });

    if (U.el('cad-agrupar')) U.el('cad-agrupar').addEventListener('click', agruparMarcados);
    if (U.el('cad-desagrupar')) U.el('cad-desagrupar').addEventListener('click', function () {
      const r = S.desagruparProjetos(Array.from(sel));
      if (ERP.app.erroDoRetorno(r)) return;
      sel.clear(); render();
      ERP.app.aviso(r.projetos + ' projeto(s) voltaram a faturar sozinhos.', 'ok');
    });
    if (U.el('cad-sel-todos')) {
      U.el('cad-sel-todos').addEventListener('click', function () {
        D.centros.filter(function (c) { return c.tipo === 'projeto' && (verInativos || c.ativo); })
          .forEach(function (c) { sel.add(c.id); });
        render();
      });
      U.el('cad-sel-nada').addEventListener('click', function () { sel.clear(); render(); });
    }
    /* "Mostrar inativos" existe em Projetos, Produtos, Fornecedores e
       Armazéns, mas o clique só era ligado dentro do bloco de projetos
       (que tem seleção em massa) — nas outras abas o botão não fazia
       nada e não havia como ver ou reativar um item inativo. */
    document.querySelectorAll('[data-at-hist]').forEach(function (b) {
      b.addEventListener('click', function () { historicoAtestado(this.dataset.atHist); });
    });
    document.querySelectorAll('[data-at-reg]').forEach(function (b) {
      b.addEventListener('click', function () { registrarAtestado(this.dataset.atReg); });
    });
    if (U.el('cad-ver-inativos')) {
      U.el('cad-ver-inativos').addEventListener('click', function () { verInativos = !verInativos; render(); });
    }
    if (U.el('cad-so-pendentes')) {
      U.el('cad-so-pendentes').addEventListener('click', function () { soPendentes = !soPendentes; render(); });
    }
    box.querySelectorAll('[data-prod]').forEach(function (b) {
      b.addEventListener('click', function () { editarProduto(this.dataset.prod); });
    });
    box.querySelectorAll('[data-arm]').forEach(function (b) {
      b.addEventListener('click', function () { editarArmazem(this.dataset.arm); });
    });
    box.querySelectorAll('[data-selp]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        this.checked ? sel.add(this.dataset.selp) : sel.delete(this.dataset.selp);
        render();
      });
    });
    if (U.el('cad-novo-produto')) {
      U.el('cad-novo-produto').addEventListener('click', function () { editarProduto(null); });
      U.el('cad-prod-todos').addEventListener('click', function () {
        D.produtos.filter(function (p) { return verInativos || p.ativo; })
          .forEach(function (p) { sel.add(p.id); });
        render();
      });
      U.el('cad-prod-nada').addEventListener('click', function () { sel.clear(); render(); });
    }
    ['inativar', 'ativar'].forEach(function (a) {
      if (U.el('cad-prod-' + a)) U.el('cad-prod-' + a).addEventListener('click', function () {
        let n = 0;
        Array.from(sel).forEach(function (id) {
          const p = D.produtos.find(function (x) { return x.id === id; });
          if (p) { p.ativo = (a === 'ativar'); n++; }
        });
        sel.clear(); render();
        ERP.app.aviso(n + ' produto(s) ' + (a === 'ativar' ? 'reativado(s)' : 'inativado(s)') + '.', 'ok');
      });
    });
    if (U.el('cad-novo-armazem')) U.el('cad-novo-armazem').addEventListener('click', function () { editarArmazem(null); });
    if (U.el('cad-nova-empresa')) U.el('cad-nova-empresa').addEventListener('click', function () { editarEmpresa(null); });
    box.querySelectorAll('[data-emp]').forEach(function (b) {
      b.addEventListener('click', function () { editarEmpresa(this.dataset.emp); });
    });
    box.querySelectorAll('[data-uni]').forEach(function (b) {
      b.addEventListener('click', function () { editarUnidade(this.dataset.uni); });
    });
    box.querySelectorAll('[data-cred]').forEach(function (b) {
      b.addEventListener('click', function () { editarCredor(this.dataset.cred); });
    });
    box.querySelectorAll('[data-selc]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        this.checked ? sel.add(this.dataset.selc) : sel.delete(this.dataset.selc);
        render();
      });
    });
    if (U.el('cad-nova-unidade')) U.el('cad-nova-unidade').addEventListener('click', function () { editarUnidade(null); });
    if (U.el('cad-novo-credor')) {
      U.el('cad-novo-credor').addEventListener('click', function () {
        editarCredor(null, aba === 'medicos' ? 'medico' : 'fornecedor');
      });
      U.el('cad-cred-todos').addEventListener('click', function () {
        D.credores.filter(function (x) {
          return (aba === 'medicos' ? x.tipo === 'medico' : x.tipo !== 'medico') && (verInativos || x.ativo !== false);
        }).forEach(function (x) { sel.add(x.id); });
        render();
      });
      U.el('cad-cred-nada').addEventListener('click', function () { sel.clear(); render(); });
    }
    ['inativar', 'ativar'].forEach(function (a) {
      if (U.el('cad-cred-' + a)) U.el('cad-cred-' + a).addEventListener('click', function () {
        let n = 0;
        Array.from(sel).forEach(function (id) {
          const cr = D.credor(id);
          if (cr) { cr.ativo = (a === 'ativar'); n++; }
        });
        sel.clear();
        render();
        ERP.app.aviso(n + ' cadastro(s) ' + (a === 'ativar' ? 'reativado(s)' : 'inativado(s)') + '.', 'ok');
      });
    });
    ['inativar', 'ativar', 'excluir'].forEach(function (a) {
      if (U.el('cad-' + a)) U.el('cad-' + a).addEventListener('click', function () { emMassa(a); });
    });
  }

  return { montar: montar, render: render, editarCliente: editarCliente,
           editarProjeto: editarProjeto, editarCredor: editarCredor,
           editarProduto: editarProduto, editarArmazem: editarArmazem,
           /* v154: exposta para a prova medir que o cliente inativo
              sai do seletor mas FICA quando ja e o escolhido. Sem
              isso a prova mede uma string vazia e passa a toa. */
           opcoesCliente: opcoesCliente, perguntarVigencia: perguntarVigencia, mesmosImpostos: mesmosImpostos };
})();
