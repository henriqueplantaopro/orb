/* ERP · js/lote-nacional.js — v329: baixar NFS-e em lote do Emissor Nacional.

   O portal web não tem download em lote e pede captcha nota a nota. O
   caminho oficial é a distribuição do Ambiente de Dados Nacional (ADN):
   com o certificado da empresa, ela entrega por NSU todos os documentos
   em que o CNPJ aparece — notas emitidas, notas recebidas (tomadas) e os
   eventos de cancelamento e substituição.

   Aqui: escolhe a empresa e o período, o sistema percorre a fila, separa
   emitidas de recebidas, marca canceladas/substituídas pelos eventos e
   entrega um .zip com os XMLs, o DANFSe em PDF de cada nota (gerado do
   próprio XML) e uma planilha-resumo. Só lê — não lança nada no sistema. */
ERP.loteNacional = (function () {
  const U = ERP.util, D = ERP.dados;
  const so = v => String(v == null ? '' : v).replace(/\D/g, '');
  const MAX_PAGINAS = 200;   // 200 × 50 = 10.000 documentos por baixada

  /* Atalho por navegador: o primeiro NSU visto em cada mês, para a próxima
     baixada não começar do zero. Só conveniência — sem ele, refaz a fila. */
  const chaveCp = empId => 'orb-dist-nsu-' + empId;
  function lerCp(empId) { try { return JSON.parse(localStorage.getItem(chaveCp(empId)) || '{}') || {}; } catch (_e) { return {}; } }
  function gravarCp(empId, cp) { try { localStorage.setItem(chaveCp(empId), JSON.stringify(cp)); } catch (_e) { /* sem atalho */ } }
  function inicioPelaMarca(cp, mesDe) {
    /* o maior mês GUARDADO antes do mês inicial — começa um mês antes,
       para não perder nota que a Sefin numerou fora de ordem */
    const meses = Object.keys(cp).filter(function (m) { return m < mesDe; }).sort();
    return meses.length ? Number(cp[meses[meses.length - 1]]) || 0 : 0;
  }

  /* v330: entra toda empresa com certificado guardado, emita ela pelo
     Emissor Nacional ou não (a matriz emite por Barueri, mas teve notas
     no padrão nacional quando esteve em Petrópolis). */
  let comCertificado = null;   // ids, vindo do servidor
  const empresasNacionais = () => (D.empresas || []).filter(function (e) {
    if (e.ativo === false) return false;
    return comCertificado ? comCertificado.indexOf(e.id) >= 0 : (e.nfse || {}).modo === 'nacional';
  });

  async function render(alvoId) {
    const el = U.el(alvoId || 'fa-lote-nacional');
    if (!el) return;
    if (comCertificado === null && ERP.persistencia && ERP.persistencia.chamarNfse) {
      try {
        const r = await ERP.persistencia.chamarNfse({ acao: 'status' });
        if (r && r.ok) comCertificado = (r.certificados || []).map(function (c) { return c.empresa; });
      } catch (_e) { /* fica com as do Emissor Nacional */ }
    }
    if (!empresasNacionais().length) { el.innerHTML = ''; return; }
    el.innerHTML =
      '<div style="margin-top:14px;padding:10px 12px;border:1px solid var(--borda,#ddd);border-radius:8px">' +
        '<b>Baixar em lote do Emissor Nacional</b>' +
        '<div class="ajuda" style="margin:4px 0 8px">XMLs e DANFSe de todas as notas do período — emitidas e, se quiser, ' +
          'as recebidas de fornecedores —, num .zip com planilha-resumo. Usa o certificado da empresa, sem captcha.</div>' +
        '<button class="btn-sm btn-aprovar" type="button" id="ln-abrir">Baixar notas em lote</button>' +
      '</div>';
    U.el('ln-abrir').addEventListener('click', abrir);
  }

  function abrir() {
    pendente = null;
    const emps = empresasNacionais();
    const hoje = U.hoje();
    const ini = hoje.slice(0, 8) + '01';
    ERP.app.modal({
      titulo: 'Baixar NFS-e em lote · Emissor Nacional',
      corpo:
        '<label for="ln-emp">Empresa</label><select id="ln-emp">' + emps.map(function (e) {
          return '<option value="' + e.id + '">' + U.esc(e.apelido || e.nome) + ' · ' + U.esc(so(e.cnpj).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')) + '</option>';
        }).join('') + '</select>' +
        '<div class="row2"><div><label for="ln-de">Emitidas de</label><input type="date" id="ln-de" value="' + ini + '"></div>' +
        '<div><label for="ln-ate">até</label><input type="date" id="ln-ate" value="' + hoje + '"></div></div>' +
        '<label style="display:flex;gap:6px;align-items:center;font-weight:400;margin-top:8px">' +
          '<input type="checkbox" id="ln-emitidas" checked style="width:auto"> Notas emitidas pela empresa</label>' +
        '<label style="display:flex;gap:6px;align-items:center;font-weight:400">' +
          '<input type="checkbox" id="ln-recebidas" style="width:auto"> Notas recebidas (a empresa como tomadora)</label>' +
        '<label style="display:flex;gap:6px;align-items:center;font-weight:400">' +
          '<input type="checkbox" id="ln-pdf" checked style="width:auto"> Incluir o DANFSe em PDF de cada nota</label>' +
        '<div class="ajuda" style="margin-top:6px">A Receita entrega os documentos em ordem de chegada, 50 por vez: ' +
          'a primeira baixada de uma empresa pode levar alguns minutos. Nada é lançado no sistema.</div>' +
        '<div id="ln-mun" style="margin-top:8px"></div>' +
        '<div id="ln-prog" class="sub" style="margin-top:8px"></div>',
      acoes: [{ txt: 'Baixar', cls: 'btn-aprovar', fn: function () { executar(); } }]
    });
  }

  let rodando = false;
  let pendente = null;   // fila já lida, esperando a escolha dos municípios
  async function executar() {
    if (rodando) return;
    const empId = U.val('ln-emp'), de = U.val('ln-de'), ate = U.val('ln-ate');
    const querEmit = U.el('ln-emitidas').checked, querReceb = U.el('ln-recebidas').checked, querPdf = U.el('ln-pdf').checked;
    if (!de || !ate || de > ate) return ERP.app.aviso('Confira o período.', 'erro');
    if (!querEmit && !querReceb) return ERP.app.aviso('Marque emitidas, recebidas ou as duas.', 'erro');
    const emp = D.empresaPor(empId);
    if (!emp) return;
    /* nota antiga de outro município é de produção; só a empresa que
       está testando a emissão fica na produção restrita */
    const ambiente = (emp.nfse || {}).modo === 'nacional' && (emp.nfse || {}).ambiente === 'restrita' ? 'restrita' : 'producao';
    const prog = function (t) { const e = U.el('ln-prog'); if (e) e.textContent = t; };
    const btn = document.querySelector('.modal .btn-aprovar');
    rodando = true; if (btn) btn.disabled = true;
    try {
      const chave = [empId, de, ate, querEmit, querReceb].join('|');
      let sel;
      if (pendente && pendente.chave === chave) {
        /* segunda volta: a pessoa já escolheu os municípios */
        const marcados = Array.from(document.querySelectorAll('[data-ln-mun]')).filter(function (c) { return c.checked; })
          .map(function (c) { return c.getAttribute('data-ln-mun'); });
        if (!marcados.length) { rodando = false; if (btn) btn.disabled = false; return ERP.app.aviso('Marque ao menos um município.', 'erro'); }
        const ns = pendente.sel.notas.filter(function (x) { return marcados.indexOf(x.mun) >= 0; });
        sel = { notas: ns, canceladas: ns.filter(function (x) { return x.situacao !== 'autorizada'; }).length };
      } else {
        const r = await baixarFila(emp, ambiente, de, prog);
        if (r.erro) { prog(''); return ERP.app.aviso(r.erro, 'erro'); }
        sel = separar(r.docs, emp, de, ate, querEmit, querReceb);
        /* v331: a mesma empresa pode ter emitido em mais de um município
           (a matriz em Petrópolis e, depois, em Barueri — que também
           manda as notas para o Ambiente Nacional). Com mais de um, a
           pessoa escolhe quais entram antes de montar o arquivo. */
        const muns = {};
        sel.notas.forEach(function (x) { muns[x.mun] = (muns[x.mun] || 0) + 1; });
        if (Object.keys(muns).length > 1) {
          pendente = { chave: chave, sel: sel };
          U.el('ln-mun').innerHTML = '<b style="font-size:12.5px">Município onde a nota foi emitida</b>' +
            Object.keys(muns).sort().map(function (m) {
              return '<label style="display:flex;gap:6px;align-items:center;font-weight:400">' +
                '<input type="checkbox" data-ln-mun="' + U.esc(m) + '" checked style="width:auto"> ' +
                U.esc(m) + ' <span class="sub">(' + muns[m] + ' nota' + (muns[m] > 1 ? 's' : '') + ')</span></label>';
            }).join('');
          prog('Desmarque os municípios que não quer e clique em Baixar de novo — a fila já foi lida.');
          return;
        }
      }
      if (!sel.notas.length) {
        prog('');
        return ERP.app.aviso('Nenhuma nota ' + (querEmit && querReceb ? '' : querEmit ? 'emitida ' : 'recebida ') +
          'entre ' + U.fData(de) + ' e ' + U.fData(ate) + ' (' + r.docs.length + ' documento(s) lidos no Ambiente Nacional).', 'erro');
      }
      prog('Montando o arquivo com ' + sel.notas.length + ' nota(s)…');
      const blob = await montarZip(sel, emp, de, ate, querPdf, prog);
      const nome = 'NFS-e ' + (emp.apelido || emp.nome) + ' ' + U.fData(de).replace(/\//g, '-') + ' a ' +
        U.fData(ate).replace(/\//g, '-') + '.zip';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = nome;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      pendente = null;
      ERP.app.fecharModal();
      const nEmit = sel.notas.filter(function (n) { return n.lado === 'emitida'; }).length;
      ERP.app.aviso(sel.notas.length + ' nota(s) no arquivo: ' + nEmit + ' emitida(s), ' + (sel.notas.length - nEmit) +
        ' recebida(s)' + (sel.canceladas ? ' · ' + sel.canceladas + ' cancelada(s)/substituída(s), marcadas na planilha' : '') + '.', 'ok');
    } catch (e) {
      prog('');
      ERP.app.aviso('Falhou: ' + (e.message || e), 'erro');
    } finally {
      rodando = false; if (btn) btn.disabled = false;
    }
  }

  async function baixarFila(emp, ambiente, de, prog) {
    const cp = lerCp(emp.id);
    let nsu = inicioPelaMarca(cp, de.slice(0, 7));
    const vistos = {};
    const docs = [];
    for (let pag = 0; pag < MAX_PAGINAS; pag++) {
      prog('Lendo o Ambiente Nacional… ' + docs.length + ' documento(s) até agora');
      const resp = await ERP.persistencia.chamarNfse({ acao: 'distribuicao', empresa: emp.id, ambiente: ambiente, nsu: nsu });
      if (!resp || resp.erro || resp.ok === false) {
        return { erro: (resp && resp.erro) || 'O Ambiente Nacional não respondeu.' };
      }
      let novos = 0, maior = nsu;
      (resp.documentos || []).forEach(function (d) {
        if (d.nsu > maior) maior = d.nsu;
        if (vistos[d.nsu]) return;
        vistos[d.nsu] = true; novos++;
        docs.push(d);
      });
      if (resp.fim || !novos) break;
      nsu = maior;   // a repetição do último é descartada acima
    }
    /* guarda o atalho: primeiro NSU de cada mês de emissão */
    docs.forEach(function (d) {
      const mes = String(d.data || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mes) && (cp[mes] === undefined || d.nsu < cp[mes])) cp[mes] = d.nsu;
    });
    gravarCp(emp.id, cp);
    return { docs: docs };
  }

  /* Emitidas × recebidas pelo CNPJ; eventos marcam cancelada/substituída. */
  function separar(docs, emp, de, ate, querEmit, querReceb) {
    const cnpj = so(emp.cnpj);
    const situacao = {};
    docs.forEach(function (d) {
      if (!/EVENTO/i.test(d.tipo)) return;
      const ch = (String(d.xml).match(/<chNFSe>(\d{50})<\/chNFSe>/) || [])[1] || so(d.chave);
      if (!ch) return;
      if (/e105102|<e105102/.test(d.xml) || String(d.tipo_evento) === '105102') situacao[ch] = 'substituída';
      else if (/e101101|e101103|<e101101/.test(d.xml) || String(d.tipo_evento) === '101101') situacao[ch] = situacao[ch] || 'cancelada';
    });
    const notas = [];
    docs.forEach(function (d) {
      if (!/NFSE/i.test(d.tipo) || !d.xml) return;
      const lida = ERP.nfse.ler(d.xml);
      const n = lida && lida.notas && lida.notas[0];
      if (!n) return;
      if (!n.emissao || n.emissao < de || n.emissao > ate) return;
      const lado = n.prestador_doc === cnpj ? 'emitida' : (n.tomador_doc === cnpj ? 'recebida' : 'outra');
      if (lado === 'emitida' && !querEmit) return;
      if (lado === 'recebida' && !querReceb) return;
      if (lado === 'outra') return;
      const ch = so(n.chave || d.chave);
      const mun = ((d.xml.match(/<xLocEmi>([^<]*)<\/xLocEmi>/) || [])[1] ||
        (d.xml.match(/<cLocEmi>([^<]*)<\/cLocEmi>/) || [])[1] || 'sem município').trim().toUpperCase();
      notas.push({ lado: lado, nota: n, xml: d.xml, chave: ch, mun: mun, situacao: situacao[ch] || 'autorizada' });
    });
    notas.sort(function (a, b) {
      return a.lado.localeCompare(b.lado) || (a.nota.emissao || '').localeCompare(b.nota.emissao || '') ||
        (Number(a.nota.numero) || 0) - (Number(b.nota.numero) || 0);
    });
    return { notas: notas, canceladas: notas.filter(function (x) { return x.situacao !== 'autorizada'; }).length };
  }

  const limpaNome = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  async function montarZip(sel, emp, de, ate, querPdf, prog) {
    const zip = new JSZip();
    for (let i = 0; i < sel.notas.length; i++) {
      const x = sel.notas[i], n = x.nota;
      const pasta = (x.lado === 'emitida' ? 'Emitidas' : 'Recebidas') + '/' + (n.emissao || '').slice(0, 7);
      const outro = x.lado === 'emitida' ? n.tomador_nome : n.prestador_nome;
      const base = 'NFS-e ' + String(n.numero || '').padStart(6, '0') + ' - ' + limpaNome(outro) +
        (x.situacao !== 'autorizada' ? ' (' + x.situacao.toUpperCase() + ')' : '');
      zip.file(pasta + '/' + base + '.xml', x.xml);
      if (querPdf && ERP.danfseNfse) {
        if (i % 5 === 0) prog('Gerando o DANFSe ' + (i + 1) + ' de ' + sel.notas.length + '…');
        try {
          const g = ERP.danfseNfse.gerar(x.xml, { cancelada: x.situacao === 'cancelada', substituida: x.situacao === 'substituída' });
          if (g && g.pdf) zip.file(pasta + '/' + base + '.pdf', await g.pdf.blob().arrayBuffer());
        } catch (_e) { /* fica só o XML desta */ }
      }
    }
    zip.file('Resumo.xlsx', planilha(sel, emp, de, ate));
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  }

  function planilha(sel, emp, de, ate) {
    const dt = s => { if (!s) return ''; const p = s.split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); };
    const linhas = [
      ['NFS-e ' + (emp.apelido || emp.nome) + ' — ' + U.fData(de) + ' a ' + U.fData(ate)],
      [],
      ['Tipo', 'Situação', 'Número', 'Emissão', 'Competência', 'CNPJ prestador', 'Prestador',
        'CNPJ tomador', 'Tomador', 'Valor do serviço', 'Valor líquido', 'Chave de acesso', 'Município emissor']
    ];
    sel.notas.forEach(function (x) {
      const n = x.nota;
      linhas.push([x.lado === 'emitida' ? 'Emitida' : 'Recebida', x.situacao, Number(n.numero) || n.numero || '',
        dt(n.emissao), n.competencia ? n.competencia.slice(5, 7) + '/' + n.competencia.slice(0, 4) : '',
        n.prestador_doc, n.prestador_nome, n.tomador_doc, n.tomador_nome,
        Number(n.valor_servicos) || 0, Number(n.valor_liquido) || 0, x.chave, x.mun]);
    });
    const ws = XLSX.utils.aoa_to_sheet(linhas, { cellDates: true });
    const fim = linhas.length;
    for (let r = 4; r <= fim; r++) {
      ['J', 'K'].forEach(function (c) { if (ws[c + r]) ws[c + r].z = '#,##0.00'; });
      if (ws['D' + r]) ws['D' + r].z = 'dd/mm/yyyy';
      ['F', 'H', 'L'].forEach(function (c) { if (ws[c + r]) { ws[c + r].t = 's'; ws[c + r].v = String(ws[c + r].v); } });
    }
    ws['!cols'] = [9, 12, 9, 11, 11, 16, 36, 16, 36, 15, 15, 54, 18].map(function (w) { return { wch: w }; });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Notas');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  }

  function esquecerCertificados() { comCertificado = null; }
  return { render: render, esquecerCertificados: esquecerCertificados, abrir: abrir, _separar: separar, _inicioPelaMarca: inicioPelaMarca };
})();
