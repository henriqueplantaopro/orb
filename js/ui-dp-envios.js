/* ui-dp-envios.js — v274
   Três abas do Departamento Pessoal que mandam contas ao financeiro:

   - RPA: pagamento a autônomo, com as retenções do mês (não são
     fixas — a pessoa informa o que teve em cada mês);
   - Tributos: as guias reais (FGTS, INSS, IRRF…), com o PDF; a guia
     real toma o lugar da previsão que o fechamento da folha deixou;
   - Benefícios: o sistema sugere, por funcionário, o que a folha
     estima de vale; a pessoa confere, ajusta (falta, dia extra) e
     manda com o boleto (a NF é opcional).

   Tudo entra no contas a pagar como PREVISÃO: o financeiro efetiva,
   paga, e a conciliação confirma. */
ERP.dpEnvios = (function () {
  const U = ERP.util, S = ERP.store, D = ERP.dados;
  const compPorAba = {};

  function compDe(aba) { return compPorAba[aba] || U.mesAtual(); }

  function opcoesCentro(sel) {
    const ordem = { geral: 0, matriz: 1, filial: 2, projeto: 3 };
    return D.centros.filter(function (c) { return c.ativo !== false || c.id === sel; })
      .slice().sort(function (a, b) {
        return ((ordem[a.tipo] === undefined ? 9 : ordem[a.tipo]) - (ordem[b.tipo] === undefined ? 9 : ordem[b.tipo])) ||
          String(a.curto || a.nome).localeCompare(String(b.curto || b.nome));
      }).map(function (c) {
        return '<option value="' + c.id + '"' + (c.id === sel ? ' selected' : '') + '>' + U.esc(c.curto || c.nome) + '</option>';
      }).join('');
  }
  function opcoesNatureza(sel) {
    return D.plano.filter(function (p) { return p.nivel === 2 && p.tipo !== 'receita' && p.pai !== '1'; })
      .map(function (p) {
        return '<option value="' + p.cod + '"' + (p.cod === sel ? ' selected' : '') + '>' + U.esc(p.cod + ' ' + p.nome) + '</option>';
      }).join('');
  }
  function valor(id) { return U.parseValor(U.val(id) || '') || 0; }
  function seloSituacao(s) {
    const cor = s === 'pago' ? 'var(--ok, #1b7f3b)' : s === 'cancelado' ? 'var(--muted, #888)'
      : /aguarda/.test(s) ? 'var(--alerta, #9a6a00)' : 'inherit';
    return '<span style="color:' + cor + '">' + U.esc(s) + '</span>';
  }
  function linksDocs(t) {
    return (t.documentos || []).map(function (d) {
      return '<a href="#" data-dpe-doc="' + t.id + '|' + d.id + '">' + U.esc(d.tipo || 'doc') + '</a>';
    }).join(' · ') || '—';
  }

  /* Sobe os arquivos escolhidos (prefixo dp/) e devolve os anexos. */
  async function subir(lista) {
    const out = [];
    for (let i = 0; i < lista.length; i++) {
      const it = lista[i];
      const r = await ERP.notasPagar.guardar(it.file, 'dp');
      if (r.erro) return { erro: r.erro };
      if (r.anexo) out.push(Object.assign({ tipo: it.tipo }, r.anexo));
    }
    return { anexos: out };
  }
  function arquivos(id, tipo) {
    const el = U.el(id);
    return el && el.files ? Array.prototype.map.call(el.files, function (f) { return { file: f, tipo: tipo }; }) : [];
  }
  function mostrarErro(r) { ERP.app.erroDoRetorno(r); }

  /* ── histórico comum ── */
  function historico(tipo, comp, colunas) {
    const lst = S.lancamentosDP(tipo, comp);
    if (!lst.length) return '<div class="ajuda">Nada enviado ao financeiro em ' + U.fComp(comp) + '.</div>';
    return '<table class="tabela"><thead><tr>' + colunas.map(function (c) {
      return '<th' + (c.num ? ' class="num"' : '') + '>' + c.t + '</th>'; }).join('') +
      '<th>Prev. pagamento</th><th>Situação</th><th>Documentos</th><th></th></tr></thead><tbody>' +
      lst.map(function (x) {
        const t = x.titulo;
        const podeCancelar = S.podeLancarDP() && ['pago', 'cancelado', 'pago parcialmente'].indexOf(x.situacao) < 0;
        return '<tr>' + colunas.map(function (c) {
          return '<td' + (c.num ? ' class="num"' : '') + '>' + c.v(x) + '</td>'; }).join('') +
          '<td>' + U.fData(x.venc) + '</td><td>' + seloSituacao(x.situacao) + '</td><td>' + linksDocs(t) + '</td>' +
          '<td>' + (podeCancelar ? '<button class="btn-ghost" data-dpe-cancelar="' + t.id + '">cancelar envio</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function ligarHistorico(box, rerender) {
    box.querySelectorAll('[data-dpe-doc]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        const p = this.dataset.dpeDoc.split('|');
        const t = S.lancamentosDP().map(function (x) { return x.titulo; }).find(function (x) { return x.id === p[0]; });
        const d = t && (t.documentos || []).find(function (y) { return y.id === p[1]; });
        if (!d) return;
        if (d.path) ERP.app.verDocumento({ bucket: ERP.notasPagar.BALDE, path: d.path, nome: d.nome, titulo: d.nome });
        else if (d.dados) window.open(d.dados, '_blank');
      });
    });
    box.querySelectorAll('[data-dpe-cancelar]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.dpeCancelar;
        ERP.app.modal({
          titulo: 'Cancelar envio ao financeiro',
          corpo: '<label for="dpe-motivo">Motivo *</label><input id="dpe-motivo" placeholder="ex.: valor errado, guia refeita">',
          acoes: [{ txt: 'Cancelar envio', cls: 'btn-recusar', fn: function () {
            const r = S.cancelarEnvioDP(id, U.val('dpe-motivo').trim());
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); ERP.app.aviso('Envio cancelado.', 'ok'); rerender();
          } }]
        });
      });
    });
  }
  function cabecalho(aba, titulo, sub) {
    return '<h2>' + titulo + '<span class="sub">' + sub + '</span></h2>' +
      '<div class="filtros"><div class="f"><label for="dpe-comp-' + aba + '">Competência</label>' +
      '<input type="month" id="dpe-comp-' + aba + '" value="' + compDe(aba) + '"></div></div>';
  }
  function ligarComp(aba, rerender) {
    U.el('dpe-comp-' + aba).addEventListener('change', function () { compPorAba[aba] = this.value || U.mesAtual(); rerender(); });
  }

  /* ════════════════ RPA ════════════════ */
  function tetoINSS() {
    const t = D.tabelaINSS || {};
    const fx = t.faixas || [];
    const ultimo = fx.length ? fx[fx.length - 1] : null;
    return (ultimo && (ultimo.ate || ultimo.limite)) || 0;
  }
  function renderRPA() {
    const box = U.el('dp-aba-rpa');
    const comp = compDe('rpa');
    const pode = S.podeLancarDP();
    const prest = S.prestadoresRPA();
    box.innerHTML = cabecalho('rpa', 'RPA', 'pagamento a autônomo · as retenções são as do mês, informe o que teve') +
      (pode ? '<div class="cartao" style="margin:10px 0">' +
        '<div class="row3"><div><label for="rpa-prest">Prestador *</label><select id="rpa-prest"><option value="">Escolher…</option>' +
          prest.map(function (p) { return '<option value="' + p.id + '">' + U.esc(p.nome) + '</option>'; }).join('') + '</select>' +
          '<button type="button" class="btn-ghost" id="rpa-novo-prest" style="padding:0">+ cadastrar prestador</button> ' +
          '<button type="button" class="btn-ghost" id="rpa-edit-prest" style="padding:0">editar</button></div>' +
        '<div><label for="rpa-servico">Serviço</label><input id="rpa-servico" placeholder="ex.: plantão de enfermagem"></div>' +
        '<div><label for="rpa-venc">Previsão de pagamento *</label><input type="date" id="rpa-venc"></div></div>' +
        '<div class="row3"><div><label for="rpa-bruto">Valor bruto *</label><input class="num" id="rpa-bruto" inputmode="decimal" placeholder="0,00"></div>' +
        '<div><label for="rpa-inss">INSS retido</label><input class="num" id="rpa-inss" inputmode="decimal" placeholder="0,00">' +
          '<div class="ajuda" id="rpa-inss-sug"></div></div>' +
        '<div><label for="rpa-irrf">IRRF retido</label><input class="num" id="rpa-irrf" inputmode="decimal" placeholder="0,00"></div></div>' +
        '<div class="row3"><div><label for="rpa-iss">ISS retido</label><input class="num" id="rpa-iss" inputmode="decimal" placeholder="0,00"></div>' +
        '<div><label for="rpa-centro">Centro de custo *</label><select id="rpa-centro"><option value="">Escolher…</option>' + opcoesCentro('') + '</select></div>' +
        '<div><label for="rpa-conta">Natureza</label><select id="rpa-conta">' + opcoesNatureza('3.03') + '</select></div></div>' +
        '<div class="row2"><div><label for="rpa-arq">RPA assinado / outros (opcional)</label><input type="file" id="rpa-arq" multiple></div>' +
        '<div><label for="rpa-obs">Observação</label><input id="rpa-obs"></div></div>' +
        '<div style="margin-top:8px"><b>Líquido a pagar: <span id="rpa-liq">' + U.brl(0) + '</span></b> ' +
        '<button class="btn-aprovar" id="rpa-enviar" style="margin-left:12px">Enviar ao financeiro</button></div>' +
        '<div class="ajuda">Vai para o contas a pagar como previsão na data informada. O INSS, IRRF e ISS retidos ' +
          'entram nas retenções do mês e o financeiro recolhe na guia.</div>' +
      '</div>' : '') +
      '<h2 style="margin-top:16px;font-size:13px">Enviados em ' + U.fComp(comp) + '</h2>' +
      historico('rpa', comp, [
        { t: 'Prestador', v: function (x) { return U.esc(x.credor.nome || ''); } },
        { t: 'Serviço', v: function (x) { return U.esc(x.titulo.dp_servico || ''); } },
        { t: 'Bruto', num: true, v: function (x) { return U.num(x.titulo.valor_bruto || 0); } },
        { t: 'Retido', num: true, v: function (x) { return U.num((x.titulo.valor_bruto || 0) - (x.valor || 0)); } },
        { t: 'Líquido', num: true, v: function (x) { return U.num(x.valor); } }
      ]);
    ligarComp('rpa', renderRPA);
    ligarHistorico(box, renderRPA);
    if (!pode) return;

    const recalcular = function () {
      const bruto = valor('rpa-bruto');
      const teto = tetoINSS();
      const sug = Math.round((teto ? Math.min(bruto, teto) : bruto) * 0.11 * 100) / 100;
      U.el('rpa-inss-sug').innerHTML = bruto > 0 ? 'Referência: 11% = ' + U.brl(sug) +
        ' <a href="#" id="rpa-usar-sug">usar</a> · confira o desconto do mês (outras fontes, teto).' : '';
      const a = U.el('rpa-usar-sug');
      if (a) a.addEventListener('click', function (e) { e.preventDefault(); U.el('rpa-inss').value = U.num(sug); recalcular(); });
      const liq = bruto - valor('rpa-inss') - valor('rpa-irrf') - valor('rpa-iss');
      U.el('rpa-liq').textContent = U.brl(liq);
    };
    ['rpa-bruto', 'rpa-inss', 'rpa-irrf', 'rpa-iss'].forEach(function (id) { U.el(id).addEventListener('input', recalcular); });
    U.el('rpa-prest').addEventListener('change', function () {
      const p = D.credores.find(function (c) { return c.id === this.value; }, this);
      if (p && p.centro_padrao && U.el('rpa-centro')) U.el('rpa-centro').value = p.centro_padrao;
      if (p && p.conta_padrao && U.el('rpa-conta')) U.el('rpa-conta').value = p.conta_padrao;
    });
    U.el('rpa-novo-prest').addEventListener('click', function () { formPrestador(null); });
    U.el('rpa-edit-prest').addEventListener('click', function () {
      if (!U.val('rpa-prest')) return ERP.app.aviso('Escolha o prestador para editar.', 'erro');
      formPrestador(U.val('rpa-prest'));
    });
    U.el('rpa-enviar').addEventListener('click', async function () {
      const btn = this; btn.disabled = true;
      try {
        const up = await subir(arquivos('rpa-arq', 'rpa'));
        if (up.erro) return ERP.app.aviso(up.erro, 'erro');
        const r = S.lancarRPA({
          prestador: U.val('rpa-prest'), competencia: comp, servico: U.val('rpa-servico').trim(),
          valor_bruto: valor('rpa-bruto'), inss: valor('rpa-inss'), irrf: valor('rpa-irrf'), iss: valor('rpa-iss'),
          venc: U.val('rpa-venc'), centro: U.val('rpa-centro'), conta: U.val('rpa-conta'), obs: U.val('rpa-obs').trim(),
          anexos: up.anexos
        });
        if (r.erro) return mostrarErro(r);
        ERP.app.aviso('RPA enviado ao financeiro como previsão.', 'ok');
        renderRPA();
      } finally { btn.disabled = false; }
    });
  }

  function formPrestador(id) {
    const p = id ? D.credores.find(function (c) { return c.id === id; }) : null;
    const v = function (k) { return U.esc(p ? (p[k] || '') : ''); };
    ERP.app.modal({
      titulo: p ? 'Editar prestador de RPA' : 'Cadastrar prestador de RPA',
      fecharTxt: 'Cancelar',
      corpo:
        '<label for="rpa-p-nome">Nome completo *</label><input id="rpa-p-nome" value="' + v('nome') + '">' +
        '<div class="row2" style="margin-top:6px"><div><label for="rpa-p-doc">CPF *</label><input id="rpa-p-doc" inputmode="numeric" value="' + v('documento') + '"></div>' +
        '<div><label for="rpa-p-nit">NIT / PIS</label><input id="rpa-p-nit" inputmode="numeric" value="' + v('nit') + '"></div></div>' +
        '<div class="row2" style="margin-top:6px"><div><label for="rpa-p-pix">Chave PIX</label><input id="rpa-p-pix" value="' + v('pix') + '"></div>' +
        '<div><label for="rpa-p-tel">Telefone</label><input id="rpa-p-tel" value="' + v('telefone') + '"></div></div>' +
        '<div class="row3" style="margin-top:6px"><div><label for="rpa-p-banco">Banco</label><input id="rpa-p-banco" value="' + v('banco') + '"></div>' +
        '<div><label for="rpa-p-ag">Agência</label><input id="rpa-p-ag" value="' + v('agencia') + '"></div>' +
        '<div><label for="rpa-p-cc">Conta</label><input id="rpa-p-cc" value="' + v('conta_bancaria') + '"></div></div>' +
        '<div class="row2" style="margin-top:6px"><div><label for="rpa-p-centro">Centro de custo padrão</label><select id="rpa-p-centro"><option value="">—</option>' +
          opcoesCentro(p ? p.centro_padrao : '') + '</select></div>' +
        '<div><label for="rpa-p-conta">Natureza padrão</label><select id="rpa-p-conta">' + opcoesNatureza(p ? p.conta_padrao : '3.03') + '</select></div></div>' +
        '<div class="ajuda">Dado de pagamento novo ou alterado fica para o financeiro conferir antes do primeiro pagamento.</div>',
      acoes: [{ txt: 'Salvar', cls: 'btn-aprovar', fn: function () {
        const r = S.salvarPrestadorRPA(id, {
          nome: U.val('rpa-p-nome'), documento: U.val('rpa-p-doc'), nit: U.val('rpa-p-nit'),
          pix: U.val('rpa-p-pix').trim(), tipo_chave: '', telefone: U.val('rpa-p-tel').trim(),
          banco: U.val('rpa-p-banco').trim(), agencia: U.val('rpa-p-ag').trim(), conta_bancaria: U.val('rpa-p-cc').trim(),
          centro_padrao: U.val('rpa-p-centro'), conta_padrao: U.val('rpa-p-conta')
        });
        if (r.erro) return mostrarErro(r);
        ERP.app.fecharModal();
        renderRPA();
        if (U.el('rpa-prest')) { U.el('rpa-prest').value = r.prestador.id; U.el('rpa-prest').dispatchEvent(new Event('change')); }
        ERP.app.aviso('Prestador salvo.', 'ok');
      } }]
    });
  }

  /* ════════════════ TRIBUTOS ════════════════ */
  function renderTributos() {
    const box = U.el('dp-aba-tributos');
    const comp = compDe('tributos');
    const pode = S.podeLancarDP();
    /* v312: órgãos primeiro, e depois os demais fornecedores — no
       cadastro real a Receita e a Caixa estão como fornecedor, e a
       lista só de "órgão" chegava vazia. */
    const orgaos = D.credores.filter(function (c) {
      return c.ativo !== false && ['medico', 'funcionario', 'socio', 'autonomo'].indexOf(c.tipo) < 0; })
      .sort(function (a, b) {
        return ((b.tipo === 'orgao') - (a.tipo === 'orgao')) || String(a.nome).localeCompare(String(b.nome)); });
    const prev = S.guiasPrevistasDaFolha(comp);
    const ROT = { fgts: 'FGTS da folha', 'inss-patronal': 'INSS patronal da folha', guia: 'INSS + IRRF retidos da folha' };
    box.innerHTML = cabecalho('tributos', 'Tributos', 'guias reais da competência, com o PDF, para o financeiro pagar') +
      (pode ? '<div class="cartao" style="margin:10px 0">' +
        '<div class="row3"><div><label for="trib-tipo">Tributo *</label><select id="trib-tipo"><option value="">Escolher…</option>' +
          Object.keys(S.TRIBUTOS_DP).map(function (k) { return '<option value="' + k + '">' + U.esc(S.TRIBUTOS_DP[k].nome) + '</option>'; }).join('') +
          '</select></div>' +
        '<div><label for="trib-credor">Quem recebe</label><select id="trib-credor"><option value="">automático — escolha o tributo</option>' +
          orgaos.map(function (c) { return '<option value="' + c.id + '">' + U.esc(c.nome) + '</option>'; }).join('') + '</select></div>' +
        '<div><label for="trib-desc">Complemento</label><input id="trib-desc" placeholder="opcional"></div></div>' +
        '<div class="row3"><div><label for="trib-valor">Valor da guia *</label><input class="num" id="trib-valor" inputmode="decimal" placeholder="0,00"></div>' +
        '<div><label for="trib-venc">Vencimento *</label><input type="date" id="trib-venc"></div>' +
        '<div><label for="trib-cb">Código de barras</label><input id="trib-cb" placeholder="opcional"></div></div>' +
        '<div class="row2"><div><label for="trib-arq">PDF da guia *</label><input type="file" id="trib-arq" multiple></div>' +
        '<div><label for="trib-centro">Centro (se não substituir a folha)</label><select id="trib-centro">' + opcoesCentro('cc100') + '</select></div></div>' +
        (prev.length ? '<div style="margin-top:8px"><b>Esta guia substitui a previsão da folha?</b>' +
          prev.map(function (g) {
            return '<label class="marcar"><input type="checkbox" data-trib-subst="' + g.titulo.id + '" data-tipo="' + g.tipo + '">' +
              '<span>' + U.esc(ROT[g.tipo] || g.titulo.descricao) + ' — ' + U.brl(g.valor) + '</span></label>';
          }).join('') +
          '<div class="ajuda">A previsão marcada sai do contas a pagar e a guia real fica no lugar, com o valor real.</div></div>'
          : '<div class="ajuda" style="margin-top:6px">Nenhuma guia da folha de ' + U.fComp(comp) + ' esperando substituição.</div>') +
        '<div style="margin-top:8px"><button class="btn-aprovar" id="trib-enviar">Enviar ao financeiro</button>' +
        ' <span id="trib-dif" class="ajuda"></span></div>' +
      '</div>' : '') +
      '<h2 style="margin-top:16px;font-size:13px">Enviados em ' + U.fComp(comp) + '</h2>' +
      historico('tributo', comp, [
        { t: 'Tributo', v: function (x) { return U.esc((S.TRIBUTOS_DP[x.titulo.dp_tributo] || {}).nome || ''); } },
        { t: 'Recebe', v: function (x) { return U.esc(x.credor.nome || ''); } },
        { t: 'Valor', num: true, v: function (x) { return U.num(x.valor); } }
      ]);
    ligarComp('tributos', renderTributos);
    ligarHistorico(box, renderTributos);
    if (!pode) return;
    const difer = function () {
      const marcadas = Array.prototype.filter.call(box.querySelectorAll('[data-trib-subst]'), function (c) { return c.checked; });
      const soma = marcadas.reduce(function (s, c) {
        const g = prev.find(function (x) { return x.titulo.id === c.dataset.tribSubst; }); return s + (g ? g.valor : 0); }, 0);
      const v = valor('trib-valor');
      U.el('trib-dif').textContent = marcadas.length && v > 0
        ? 'Previsão da folha ' + U.brl(soma) + ' · guia ' + U.brl(v) + ' · diferença ' + U.brl(v - soma) : '';
    };
    U.el('trib-tipo').addEventListener('change', function () {
      const tp = S.TRIBUTOS_DP[this.value] || { folha: [] };
      /* O "automático" diz a quem vai: guia mandada sem saber o
         destinatário é a que volta com o pagamento no lugar errado. */
      const auto = this.value ? S.credorAutomaticoTributo(this.value) : null;
      const op = U.el('trib-credor').options[0];
      op.textContent = !this.value ? 'automático — escolha o tributo'
        : auto ? 'automático — ' + auto.nome : 'escolha quem recebe (este tributo não tem automático)';
      const selC = U.el('trib-credor');
      if (selC._buscaAtualizar) selC._buscaAtualizar();
      box.querySelectorAll('[data-trib-subst]').forEach(function (c) { c.checked = tp.folha.indexOf(c.dataset.tipo) > -1; });
      difer();
    });
    box.querySelectorAll('[data-trib-subst]').forEach(function (c) { c.addEventListener('change', difer); });
    U.el('trib-valor').addEventListener('input', difer);
    U.el('trib-enviar').addEventListener('click', async function () {
      const btn = this; btn.disabled = true;
      try {
        if (!arquivos('trib-arq', 'guia').length) return mostrarErro({ erro: 'Anexe o PDF da guia.', campo: 'trib-arq' });
        if (!U.val('trib-tipo')) return mostrarErro({ erro: 'Escolha o tributo.', campo: 'trib-tipo' });
        const up = await subir(arquivos('trib-arq', 'guia'));
        if (up.erro) return ERP.app.aviso(up.erro, 'erro');
        const r = S.lancarTributoDP({
          tributo: U.val('trib-tipo'), credor: U.val('trib-credor'), descricao: U.val('trib-desc').trim(),
          competencia: comp, valor: valor('trib-valor'), venc: U.val('trib-venc'), codigo_barras: U.val('trib-cb').trim(),
          centro: U.val('trib-centro'), anexos: up.anexos,
          substitui: Array.prototype.filter.call(box.querySelectorAll('[data-trib-subst]'), function (c) { return c.checked; })
            .map(function (c) { return c.dataset.tribSubst; })
        });
        if (r.erro) return mostrarErro(r);
        ERP.app.aviso('Guia enviada ao financeiro.', 'ok');
        renderTributos();
      } finally { btn.disabled = false; }
    });
  }

  /* ════════════════ BENEFÍCIOS ════════════════ */
  function renderBeneficios() {
    const box = U.el('dp-aba-beneficios');
    const comp = compDe('beneficios');
    const pode = S.podeLancarDP();
    const par = S.st.parametros || {};
    const operadoras = D.credores.filter(function (c) {
      return c.ativo !== false && ['medico', 'funcionario', 'socio', 'autonomo'].indexOf(c.tipo) < 0; })
      .sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome)); });
    const sug = S.sugestaoBeneficios(comp);
    box.innerHTML = cabecalho('beneficios', 'Benefícios', 'o sistema sugere pela folha · confira, ajuste e mande com o boleto') +
      (pode ? '<div class="cartao" style="margin:10px 0">' +
        '<div class="row3"><div><label for="bn-tipo">Benefício *</label><select id="bn-tipo">' +
          Object.keys(S.BENEFICIOS_DP).map(function (k) { return '<option value="' + k + '">' + U.esc(S.BENEFICIOS_DP[k]) + '</option>'; }).join('') +
          '</select><input id="bn-nome" placeholder="qual benefício?" style="display:none;margin-top:4px"></div>' +
        '<div><label for="bn-credor">Operadora (quem recebe) *</label><select id="bn-credor"><option value="">Escolher…</option>' +
          operadoras.map(function (c) { return '<option value="' + c.id + '">' + U.esc(c.nome) + '</option>'; }).join('') + '</select></div>' +
        '<div><label for="bn-venc">Vencimento do boleto *</label><input type="date" id="bn-venc"></div></div>' +
        '<div id="bn-tabela"></div>' +
        '<div class="row3" style="margin-top:8px"><div><label for="bn-valor">Valor do boleto</label><input class="num" id="bn-valor" inputmode="decimal" placeholder="= total dos funcionários">' +
          '<div class="ajuda">Se a operadora cobrar taxa ou abater crédito, informe o valor do boleto.</div></div>' +
        '<div><label for="bn-cb">Código de barras</label><input id="bn-cb" placeholder="opcional"></div>' +
        '<div><label for="bn-doc">Nº do boleto / NF</label><input id="bn-doc" placeholder="opcional"></div></div>' +
        '<div class="row3"><div><label for="bn-boleto">Boleto *</label><input type="file" id="bn-boleto" multiple></div>' +
        '<div><label for="bn-nf">NF (opcional)</label><input type="file" id="bn-nf" multiple></div>' +
        '<div><label for="bn-obs">Observação</label><input id="bn-obs"></div></div>' +
        '<div style="margin-top:8px"><button class="btn-aprovar" id="bn-enviar">Enviar ao financeiro</button></div>' +
      '</div>' : '') +
      '<h2 style="margin-top:16px;font-size:13px">Enviados em ' + U.fComp(comp) + '</h2>' +
      historico('beneficio', comp, [
        { t: 'Benefício', v: function (x) { return U.esc(S.BENEFICIOS_DP[x.titulo.dp_beneficio] || ''); } },
        { t: 'Operadora', v: function (x) { return U.esc(x.credor.nome || ''); } },
        { t: 'Funcionários', num: true, v: function (x) { return (x.titulo.dp_itens || []).length; } },
        { t: 'Valor', num: true, v: function (x) { return U.num(x.valor); } }
      ]);
    ligarComp('beneficios', renderBeneficios);
    ligarHistorico(box, renderBeneficios);
    if (!pode) return;

    const desenharTabela = function () {
      const b = U.val('bn-tipo');
      const chave = b === 'vt' ? 'vt' : b === 'vr' ? 'vr' : null;
      const linhas = sug.filter(function (s) { return !chave || s[chave] > 0; });
      U.el('bn-tabela').innerHTML = !linhas.length
        ? '<div class="ajuda">Nenhum funcionário com este benefício na folha de ' + U.fComp(comp) + '.</div>'
        : '<table class="tabela" style="margin-top:8px"><thead><tr><th>Funcionário</th><th class="num">Dias úteis</th>' +
          '<th class="num">Sugerido</th><th class="num">Valor a enviar</th></tr></thead><tbody>' +
          linhas.map(function (s) {
            const v = chave ? s[chave] : 0;
            return '<tr><td>' + U.esc(s.nome) + '</td><td class="num">' + (s.dias === null ? '—' : s.dias) + '</td>' +
              '<td class="num">' + U.num(v) + '</td>' +
              '<td class="num"><input class="num" data-bn-func="' + s.funcionario + '" value="' + (v ? U.num(v) : '') + '" style="width:110px"></td></tr>';
          }).join('') +
          '</tbody><tfoot><tr><td colspan="3"><b>Total</b></td><td class="num"><b id="bn-total"></b></td></tr></tfoot></table>' +
          '<div class="ajuda">Sugestão da folha da competência, já com as faltas lançadas lá. Ajuste o que for diferente ' +
            '(falta, dia extra, quem não vai receber = deixe em branco).</div>';
      const total = function () {
        let t = 0;
        U.el('bn-tabela').querySelectorAll('[data-bn-func]').forEach(function (i) { t += U.parseValor(i.value || '') || 0; });
        if (U.el('bn-total')) U.el('bn-total').textContent = U.num(t);
      };
      U.el('bn-tabela').querySelectorAll('[data-bn-func]').forEach(function (i) { i.addEventListener('input', total); });
      total();
      const padrao = b === 'vt' ? par.credor_vt : b === 'vr' ? par.credor_vr : '';
      if (padrao && !U.val('bn-credor')) U.el('bn-credor').value = padrao;
      U.el('bn-nome').style.display = b === 'outro' ? '' : 'none';
    };
    U.el('bn-tipo').addEventListener('change', function () { U.el('bn-credor').value = ''; desenharTabela(); });
    desenharTabela();
    U.el('bn-enviar').addEventListener('click', async function () {
      const btn = this; btn.disabled = true;
      try {
        if (!arquivos('bn-boleto', 'boleto').length) return mostrarErro({ erro: 'Anexe o boleto (a NF é opcional).', campo: 'bn-boleto' });
        const itens = Array.prototype.map.call(U.el('bn-tabela').querySelectorAll('[data-bn-func]'), function (i) {
          return { funcionario: i.dataset.bnFunc, valor: U.parseValor(i.value || '') || 0 }; });
        const up = await subir(arquivos('bn-boleto', 'boleto').concat(arquivos('bn-nf', 'nf')));
        if (up.erro) return ERP.app.aviso(up.erro, 'erro');
        const r = S.lancarBeneficioDP({
          beneficio: U.val('bn-tipo'), nome_beneficio: U.val('bn-nome').trim(), competencia: comp, credor: U.val('bn-credor'),
          venc: U.val('bn-venc'), itens: itens, valor_boleto: valor('bn-valor') || null, codigo_barras: U.val('bn-cb').trim(),
          documento: U.val('bn-doc').trim(), obs: U.val('bn-obs').trim(), anexos: up.anexos
        });
        if (r.erro) return mostrarErro(r);
        ERP.app.aviso('Benefício enviado ao financeiro como previsão.', 'ok');
        renderBeneficios();
      } finally { btn.disabled = false; }
    });
  }

  function render(aba) {
    if (aba === 'rpa') renderRPA();
    else if (aba === 'tributos') renderTributos();
    else if (aba === 'beneficios') renderBeneficios();
  }
  return { render: render };
})();
