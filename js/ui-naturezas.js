/* ══════════════════════════════════════════════════════════════════
   NATUREZAS E CENTROS DE CUSTO — busca digitável em todo o sistema,
   cadastro de natureza na hora e a tela do plano (v262).

   1. BUSCA EM TODO LUGAR. Os combos de centro de custo e de natureza
      são montados em dezenas de telas, cada uma do seu jeito. Em vez
      de mexer em cada uma (e esquecer alguma), um observador olha todo
      <select> que aparece na tela: se as opções dele são centros de
      custo ou naturezas, ele ganha a caixa de busca (U.selectComBusca).
      Tela nova que vier depois já nasce com busca, sem ninguém lembrar.

   2. NATUREZA QUE NÃO EXISTE é cadastrada ali mesmo: o último item da
      lista é "+ Cadastrar nova natureza". Ela nasce dentro do grupo
      escolhido, com o código seguinte do grupo (2.09 depois do 2.08),
      é gravada no banco na hora e já fica escolhida no combo.

   3. A TELA DO PLANO (Cadastros › Naturezas): os grupos com um "+" ao
      lado de cada título, e "+ Nova conta de natureza" para um grupo
      novo (ex.: 11 · Bloqueios e desbloqueios judiciais).
   ══════════════════════════════════════════════════════════════════ */
ERP.naturezas = (function () {
  const S = ERP.store, D = ERP.dados, U = ERP.util;

  const NOME_TIPO = { receita: 'Receita', deducao: 'Dedução (impostos de venda)', custo: 'Custo',
    despesa: 'Despesa', nao_operacional: 'Não operacional' };

  /* ── 1. que combo é este? ─────────────────────────────── */
  function tipoDoSelect(sel) {
    if (!sel || sel.multiple || sel.dataset.comBusca || sel.dataset.semBusca !== undefined) return null;
    const vals = Array.from(sel.options).map(function (o) { return o.value; }).filter(Boolean);
    if (!vals.length) return null;
    const cods = {};
    (D.plano || []).forEach(function (p) { cods[p.cod] = 1; });
    /* natureza: todas as opções são códigos do plano, e ao menos uma é
       subconta (com ponto) — um combo de "1, 2, 3 parcelas" não é plano */
    if (vals.every(function (v) { return cods[v]; }) && vals.some(function (v) { return v.indexOf('.') > 0; })) return 'natureza';
    const ids = {};
    (D.centros || []).forEach(function (c) { ids[c.id] = 1; });
    if (vals.every(function (v) { return ids[v]; })) return 'centro';
    /* v283: e TODA lista com mais que um punhado de opções (cliente,
       fornecedor, médico, conta, banco, produto…) ganha a mesma busca.
       Lista curta (sim/não, três situações) segue de clique. */
    if (vals.length >= LIMIAR_BUSCA) return 'lista';
    return null;
  }
  const LIMIAR_BUSCA = 6;

  function enfeitar(sel) {
    const tipo = tipoDoSelect(sel);
    if (!tipo || !U.selectComBusca) return;
    U.selectComBusca(sel, {
      placeholder: tipo === 'natureza' ? 'Digite a natureza (código ou nome)…'
        : tipo === 'centro' ? 'Digite o centro de custo…' : 'Digite para buscar…',
      flutuante: true,
      extra: tipo === 'natureza' ? { texto: '+ Cadastrar nova natureza', pode: S.podeCriarNatureza, acao: criarRapido } : null
    });
  }

  let fila = [], agendado = false;
  function processar() {
    agendado = false;
    const lote = fila; fila = [];
    lote.forEach(function (n) {
      if (!n.isConnected) return;
      if (n.tagName === 'SELECT') { if (n.dataset.comBusca && n._buscaAtualizar) n._buscaAtualizar(); else enfeitar(n); }
      else if (n.querySelectorAll) n.querySelectorAll('select').forEach(enfeitar);
    });
  }
  function iniciar() {
    if (iniciar.feito || typeof MutationObserver === 'undefined') return;
    iniciar.feito = true;
    new MutationObserver(function (ms) {
      ms.forEach(function (m) {
        m.addedNodes.forEach(function (n) { if (n.nodeType === 1) fila.push(n); });
        /* combo que já existia e teve as opções trocadas por innerHTML */
        if (m.target && m.target.tagName === 'SELECT') fila.push(m.target);
      });
      if (fila.length && !agendado) { agendado = true; setTimeout(processar, 0); }
    }).observe(document.body, { childList: true, subtree: true });
    fila.push(document.body); processar();
  }

  /* ── 2. cadastrar natureza a partir do combo ──────────── */
  /* Os grupos que o combo aceita: os pais das opções dele. Um combo
     que só mostra Custo e Pessoal não oferece criar em Impostos. */
  function gruposDoSelect(sel) {
    const pais = {};
    Array.from(sel.options).forEach(function (o) {
      const p = (D.plano || []).find(function (x) { return x.cod === o.value; });
      if (!p) return;
      pais[p.nivel === 1 ? p.cod : p.pai] = 1;
    });
    return (D.plano || []).filter(function (g) { return g.nivel === 1 && pais[g.cod]; });
  }

  function incluirOpcao(sel, conta) {
    if (Array.from(sel.options).some(function (o) { return o.value === conta.cod; })) { sel.value = conta.cod; return; }
    const irmas = Array.from(sel.options).filter(function (o) {
      const p = (D.plano || []).find(function (x) { return x.cod === o.value; });
      return p && p.pai === conta.pai;
    });
    const modelo = irmas[irmas.length - 1];
    const op = document.createElement('option');
    op.value = conta.cod;
    /* o texto segue o formato das irmãs: "2.08 Outros" vira "2.09 Nome" */
    if (modelo && modelo.text.indexOf(modelo.value) > -1) {
      op.text = modelo.text.slice(0, modelo.text.indexOf(modelo.value)) + conta.cod + ' ' + conta.nome;
    } else op.text = conta.nome;
    if (modelo) modelo.parentNode.insertBefore(op, modelo.nextSibling);
    else {
      const og = Array.from(sel.querySelectorAll('optgroup')).find(function (g) { return g.label.indexOf(conta.pai + ' ') === 0; });
      (og || sel).appendChild(op);
    }
    sel.value = conta.cod;
  }

  let aberto = null;
  function fecharRapido() { if (aberto) { aberto.remove(); aberto = null; } }

  function criarRapido(sel, termo) {
    fecharRapido();
    const grupos = gruposDoSelect(sel);
    if (!grupos.length) return ERP.app.aviso('Este campo não aceita natureza nova.', 'erro');
    const atual = (D.plano || []).find(function (p) { return p.cod === sel.value; });
    const grupoInicial = atual ? (atual.nivel === 1 ? atual.cod : atual.pai) : grupos[0].cod;
    const caixa = document.createElement('div');
    caixa.className = 'nat-rapida';
    caixa.innerHTML = '<div class="nat-rapida-tit">Nova natureza</div>' +
      '<label for="nat-r-grupo">Grupo</label><select id="nat-r-grupo" data-sem-busca>' + grupos.map(function (g) {
        return '<option value="' + g.cod + '"' + (g.cod === grupoInicial ? ' selected' : '') + '>' + U.esc(g.cod + ' · ' + g.nome) + '</option>';
      }).join('') + '</select>' +
      '<label for="nat-r-nome">Nome</label><input id="nat-r-nome" value="' + U.esc(termo || '') + '" placeholder="ex.: Bloqueio judicial">' +
      '<div class="sub" id="nat-r-cod"></div><div class="erro" id="nat-r-erro"></div>' +
      '<div class="ap-acoes" style="margin-top:8px"><button class="btn-aprovar btn-sm" id="nat-r-ok" type="button">Cadastrar</button>' +
      '<button class="btn-sm" id="nat-r-cancela" type="button">Cancelar</button></div>';
    document.body.appendChild(caixa);
    aberto = caixa;
    caixa.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharRapido(); }
    });
    const ref = (sel.parentNode && sel.parentNode.querySelector('.sel-busca-txt')) || sel;
    const r = ref.getBoundingClientRect();
    caixa.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 340)) + 'px';
    caixa.style.top = (r.bottom + 4 + 260 > window.innerHeight ? Math.max(8, r.top - 264) : r.bottom + 4) + 'px';
    const mostraCod = function () {
      caixa.querySelector('#nat-r-cod').textContent = 'Código: ' + S.proximoCodigoNatureza(caixa.querySelector('#nat-r-grupo').value);
    };
    caixa.querySelector('#nat-r-grupo').addEventListener('change', mostraCod); mostraCod();
    caixa.querySelector('#nat-r-cancela').addEventListener('click', fecharRapido);
    const ok = caixa.querySelector('#nat-r-ok');
    const enviar = async function () {
      ok.disabled = true;
      const res = await cadastrar({ pai: caixa.querySelector('#nat-r-grupo').value, nome: caixa.querySelector('#nat-r-nome').value });
      if (res.erro) { caixa.querySelector('#nat-r-erro').textContent = res.erro; ok.disabled = false; return; }
      incluirOpcao(sel, res.conta);
      if (sel._buscaAtualizar) sel._buscaAtualizar();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      fecharRapido();
      ERP.app.aviso('Natureza ' + res.conta.cod + ' — ' + res.conta.nome + ' cadastrada.', 'ok');
    };
    ok.addEventListener('click', enviar);
    caixa.querySelector('#nat-r-nome').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); enviar(); }
      /* v351: o Esc fecha SÓ a caixinha — sem o stopPropagation ele
         chegava ao documento e fechava também a janela do lançamento. */
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharRapido(); }
    });
    caixa.querySelector('#nat-r-nome').focus();
  }

  /* Cria na memória e grava no banco; se o banco recusar, desfaz — a
     natureza não pode existir só no navegador. */
  async function cadastrar(d) {
    const r = S.criarNatureza(d);
    if (r.erro) return r;
    const g = ERP.persistencia && ERP.persistencia.salvarNatureza ? await ERP.persistencia.salvarNatureza(r.conta) : { ok: true };
    if (g && g.erro) { S.desfazerNatureza(r.conta.cod); return { erro: 'Não gravou: ' + g.erro }; }
    return r;
  }

  /* ── 3. a tela do plano ───────────────────────────────── */
  let formAberto = null;   // cod do grupo com o formulário aberto, ou 'grupo'
  function tela() {
    const pode = S.podeCriarNatureza();
    const grupos = (D.plano || []).filter(function (p) { return p.nivel === 1; });
    const proxGrupo = S.proximoCodigoNatureza('');
    return '<div class="ajuda">O plano de naturezas é o que organiza o DRE. Natureza nova entra <b>dentro do grupo</b>, ' +
        'com o código seguinte dele — clique no <b>+</b> ao lado do título do grupo.' +
        (pode ? '' : ' Seu perfil só consulta: cadastrar natureza é de quem movimenta o Financeiro ou os Cadastros.') + '</div>' +
      (pode ? '<div class="ap-acoes"><button class="btn-linha" id="nat-novo-grupo">+ Nova conta de natureza (grupo)</button></div>' : '') +
      (formAberto === 'grupo' ? '<div class="nat-form">' +
        '<div class="row3"><div><label>Código</label><input value="' + proxGrupo + '" disabled></div>' +
        '<div><label for="nat-g-nome">Nome do grupo</label><input id="nat-g-nome" placeholder="ex.: Bloqueios e desbloqueios judiciais"></div>' +
        '<div><label for="nat-g-tipo">Entra no DRE como</label><select id="nat-g-tipo" data-sem-busca>' +
          '<option value="">Escolher…</option>' + S.TIPOS_GRUPO_NATUREZA.map(function (t) {
            return '<option value="' + t + '">' + NOME_TIPO[t] + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="ajuda">Bloqueio judicial, aporte, retirada e empréstimo entre empresas são <b>não operacionais</b>: ' +
          'movimentam o caixa sem ser receita nem despesa do DRE.</div>' +
        '<div class="ap-acoes"><button class="btn-aprovar btn-sm" id="nat-g-ok">Cadastrar grupo</button>' +
        '<button class="btn-sm" data-nat-fecha>Cancelar</button></div></div>' : '') +
      '<table class="nat-plano"><tbody>' + grupos.map(function (g) {
        const filhos = D.plano.filter(function (p) { return p.pai === g.cod; });
        return '<tr class="nat-grupo"><td class="mono">' + U.esc(g.cod) + '</td><td><b>' + U.esc(g.nome) + '</b>' +
            ' <span class="sub">' + U.esc(NOME_TIPO[g.tipo] || g.tipo || '') + '</span></td>' +
            '<td class="acoes">' + (pode ? '<button class="btn-sm" data-nat-mais="' + g.cod + '" title="Nova natureza em ' +
              U.esc(g.nome) + '">+</button>' : '') + '</td></tr>' +
          filhos.map(function (f) {
            return '<tr><td class="mono" style="padding-left:22px">' + U.esc(f.cod) + '</td><td>' + U.esc(f.nome) + '</td><td></td></tr>';
          }).join('') +
          (formAberto === g.cod ? '<tr class="nat-form-linha"><td class="mono" style="padding-left:22px">' +
              S.proximoCodigoNatureza(g.cod) + '</td><td><input id="nat-f-nome" placeholder="Nome da natureza"></td>' +
              '<td class="acoes"><button class="btn-aprovar btn-sm" id="nat-f-ok" data-pai="' + g.cod + '">Cadastrar</button>' +
              '<button class="btn-sm" data-nat-fecha>×</button></td></tr>' : '');
      }).join('') + '</tbody></table>';
  }

  function ligarTela(box, redesenhar) {
    const q = s => box.querySelector(s);
    box.querySelectorAll('[data-nat-mais]').forEach(function (b) {
      b.addEventListener('click', function () { formAberto = this.dataset.natMais; redesenhar(); const i = q('#nat-f-nome'); if (i) i.focus(); });
    });
    box.querySelectorAll('[data-nat-fecha]').forEach(function (b) {
      b.addEventListener('click', function () { formAberto = null; redesenhar(); });
    });
    if (q('#nat-novo-grupo')) q('#nat-novo-grupo').addEventListener('click', function () {
      formAberto = 'grupo'; redesenhar(); const i = q('#nat-g-nome'); if (i) i.focus();
    });
    const filho = async function () {
      const b = q('#nat-f-ok'); b.disabled = true;
      const r = await cadastrar({ pai: b.dataset.pai, nome: U.val('nat-f-nome') });
      if (r.erro) { b.disabled = false; return ERP.app.aviso(r.erro, 'erro'); }
      formAberto = null; redesenhar();
      ERP.app.aviso('Natureza ' + r.conta.cod + ' — ' + r.conta.nome + ' cadastrada.', 'ok');
    };
    if (q('#nat-f-ok')) {
      q('#nat-f-ok').addEventListener('click', filho);
      q('#nat-f-nome').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); filho(); } });
    }
    if (q('#nat-g-ok')) q('#nat-g-ok').addEventListener('click', async function () {
      const b = this; b.disabled = true;
      const r = await cadastrar({ nome: U.val('nat-g-nome'), tipo: U.val('nat-g-tipo') });
      if (r.erro) { b.disabled = false; return ERP.app.aviso(r.erro, 'erro'); }
      formAberto = r.conta.cod; redesenhar();
      ERP.app.aviso('Grupo ' + r.conta.cod + ' — ' + r.conta.nome + ' cadastrado. Cadastre as naturezas dele no campo aberto.', 'ok');
    });
  }

  return { iniciar: iniciar, enfeitar: enfeitar, tipoDoSelect: tipoDoSelect, criarRapido: criarRapido,
    cadastrar: cadastrar, tela: tela, ligarTela: ligarTela };
})();
