/* ══════════════════════════════════════════════════════════════════
   ESPELHO DA NFS-e (v264)

   Nota importada pelo TXT do portal de Barueri (ou pelo XML) entra no
   contas a receber sem arquivo: o portal não manda o PDF junto. Quem
   abria o faturamento via "sem arquivo anexado" e tinha de ir ao
   portal da prefeitura para ver a nota.

   O sistema já tem tudo o que está na nota — número, código de
   verificação, emissão, prestador, tomador, descrição, valores e
   retenções. O espelho desenha isso num PDF, que abre no mesmo visor
   dos documentos anexados. Ele diz no topo o que é: espelho gerado a
   partir dos dados da prefeitura, não a nota oficial — para conferir
   e mandar ao cliente quem precisa é do PDF do portal.

   Nota com arquivo anexado continua abrindo o arquivo.
   ══════════════════════════════════════════════════════════════════ */
ERP.espelhoNfse = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;

  const docFmt = function (v) {
    const s = String(v || '').replace(/\D/g, '');
    if (s.length === 14) return s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    if (s.length === 11) return s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    return v || '';
  };

  function dados(r) {
    const empId = r.empresa || (S.empresaEmissora ? S.empresaEmissora(r.centro, r.competencia) : null);
    const emp = (D.empresaPor && D.empresaPor(empId)) || {};
    const doc = String(r.cliente_doc || '').replace(/\D/g, '');
    const cli = (D.clientePorDoc && doc ? D.clientePorDoc(doc) : null) ||
      (D.clienteDoCentro ? D.clienteDoCentro(r.centro) : null) || {};
    return { r: r, emp: emp, cli: cli };
  }

  function gerar(r) {
    const x = dados(r), emp = x.emp, cli = x.cli;
    const p = ERP.pdf.doc({ orientacao: 'retrato' });
    const x0 = p.margem, x1 = p.largura - p.margem, L = x1 - x0;
    let y = p.margem + 10;

    p.marca(x0, y - 10);
    p.texto(x1, y, 'NFS-e nº ' + (r.numero || '—'), { tam: 13, negrito: true, alinhar: 'direita' });
    y += 14;
    p.texto(x1, y, 'Emissão ' + U.fData(r.emissao) + '   ·   Competência ' + U.fComp(r.competencia || ''),
      { tam: 9, alinhar: 'direita' });
    y += 12;
    if (r.nf_chave || r.codigo_verificacao) {
      p.texto(x1, y, (String(r.nf_chave || '').length === 50 ? 'Chave de acesso ' : 'Código de verificação ') +
        (r.nf_chave || r.codigo_verificacao), { tam: 8, cinza: 0.35, alinhar: 'direita' });
      y += 12;
    }
    y += 4;
    p.retangulo(x0, y, L, 26, { preenchimento: 0.94, borda: false });
    p.texto(x0 + 6, y + 11, 'ESPELHO DA NOTA — gerado pelo sistema com os dados que vieram da prefeitura.',
      { tam: 8, negrito: true, cinza: 0.25 });
    p.texto(x0 + 6, y + 21, 'Não é o documento oficial: a NFS-e original está no portal da prefeitura (consulte pelo número e código acima).',
      { tam: 7.5, cinza: 0.35 });
    y += 38;

    const secao = function (t) {
      if (y > p.altura - p.margem - 80) { p.novaPagina(); y = p.margem + 12; }
      p.texto(x0, y, t, { tam: 9, negrito: true });
      y += 4; p.linha(x0, y, x1, y, { cinza: 0.55 }); y += 12;
    };
    const campo = function (rot, val) {
      if (y > p.altura - p.margem - 30) { p.novaPagina(); y = p.margem + 12; }
      p.texto(x0, y, rot, { tam: 8, cinza: 0.45, largura: 130 });
      y = p.paragrafo(x0 + 135, y, String(val === undefined || val === null || val === '' ? '—' : val),
        { tam: 9, largura: L - 135 });
      y += 2;
    };

    secao('PRESTADOR');
    campo('Razão social', emp.nome || emp.apelido);
    campo('CNPJ', docFmt(emp.cnpj));
    campo('Inscrição municipal', emp.inscricao_municipal);
    campo('Município', (emp.municipio || '') + (emp.uf ? ' / ' + emp.uf : ''));
    y += 6;

    secao('TOMADOR');
    campo('Nome', r.cliente_nome || cli.nome);
    campo('CNPJ / CPF', docFmt(r.cliente_doc || cli.documento));
    const end = [cli.endereco, cli.numero, cli.bairro].filter(Boolean).join(', ');
    if (end) campo('Endereço', end + (cli.cep ? ' · CEP ' + cli.cep : ''));
    if (cli.cidade) campo('Município', cli.cidade + (cli.uf ? ' / ' + cli.uf : ''));
    if (cli.email) campo('E-mail', cli.email);
    y += 6;

    secao('DISCRIMINAÇÃO DOS SERVIÇOS');
    y = p.paragrafo(x0, y, r.discriminacao || '—', { tam: 9, largura: L });
    y += 12;

    secao('VALORES');
    const linhaV = function (rot, v, negrito) {
      if (y > p.altura - p.margem - 20) { p.novaPagina(); y = p.margem + 12; }
      p.texto(x0, y, rot, { tam: 9, negrito: !!negrito });
      p.texto(x0 + 330, y, U.brl(v || 0), { tam: 9, negrito: !!negrito, alinhar: 'direita' });
      y += 13;
    };
    linhaV('Valor dos serviços', r.valor_bruto, true);
    (r.retencoes || []).forEach(function (rt) {
      if (Number(rt.valor) > 0) linhaV('(−) ' + (rt.tributo || 'Retenção') + (rt.aliquota ? ' ' + U.num(rt.aliquota) + '%' : ''), rt.valor);
    });
    if (!(r.retencoes || []).length && Number(r.valor_retido) > 0) linhaV('(−) Retenções', r.valor_retido);
    y += 1; p.linha(x0, y - 8, x0 + 330, y - 8, { cinza: 0.6 }); y += 4;
    linhaV('Valor líquido', r.valor_liquido !== undefined ? r.valor_liquido : (r.valor_bruto || 0) - (r.valor_retido || 0), true);
    y += 10;

    if (y > p.altura - p.margem - 30) { p.novaPagina(); y = p.margem + 12; }
    p.texto(x0, p.altura - p.margem, 'Espelho gerado em ' + U.fData(U.hoje()) + ' pelo ERP — dados da NFS-e ' +
      (r.numero || '') + ' importados do arquivo da prefeitura.', { tam: 7, cinza: 0.5 });
    return p;
  }

  /* ── v272: DANFSe OFICIAL DO PORTAL NACIONAL ──────────────
     Nota nacional (chave de 50 dígitos) sem PDF: o sistema pede ao
     ADN o DANFSe oficial com o certificado da empresa emitente, guarda
     no balde do faturamento e anexa à nota. O espelho fica só como
     reserva, quando o portal não responde. */
  const ehNacional = r => String(r && (r.nf_chave || r.chave) || '').replace(/\D/g, '').length === 50;
  function empresaDaChave(chave) {
    const cnpj = String(chave).replace(/\D/g, '').slice(8, 22);
    return (D.empresas || []).find(function (e) { return String(e.cnpj || '').replace(/\D/g, '') === cnpj; }) || null;
  }
  async function buscarOficial(receberId) {
    const r = S.st.receber.find(function (x) { return x.id === receberId; });
    if (!r) return { erro: 'Nota não encontrada.' };
    if (!ehNacional(r)) return { erro: 'Só nota do padrão nacional (chave de 50 dígitos) tem DANFSe no portal.' };
    const chave = String(r.nf_chave || r.chave).replace(/\D/g, '');
    const emp = empresaDaChave(chave) || (D.empresaPor && D.empresaPor(r.empresa));
    if (!emp) return { erro: 'Não achei a empresa emitente (CNPJ da chave) no cadastro.' };
    if (!(ERP.persistencia && ERP.persistencia.chamarNfse)) return { erro: 'Sem conexão com o servidor.' };
    const resp = await ERP.persistencia.chamarNfse({ acao: 'danfse', empresa: emp.id, chave: chave,
      ambiente: r.ambiente === 'restrita' ? 'restrita' : 'producao' });
    if (!resp || !resp.ok || !resp.pdf_b64) return { erro: (resp && resp.erro) || 'O portal nacional não devolveu o PDF.' };
    const bin = atob(resp.pdf_b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const nome = 'DANFSe-' + (r.numero || chave) + '.pdf';
    const cli = (ERP.auth && ERP.auth.cliente && ERP.auth.cliente()) || null;
    if (!cli) return { erro: 'Sem conexão com o banco para guardar o PDF.' };
    const caminho = 'danfse/' + (r.competencia || 'sem-comp') + '/' + chave + '.pdf';
    const sub = await cli.storage.from('faturamento').upload(caminho, new Blob([bytes], { type: 'application/pdf' }),
      { contentType: 'application/pdf', upsert: true });
    if (sub.error) return { erro: 'O PDF veio do portal, mas não foi guardado: ' + sub.error.message };
    const g = S.anexarDanfseOficial(r.id, { nome: nome, path: caminho, tamanho: bytes.length, tipo_arquivo: 'application/pdf' });
    if (g.erro) return g;
    if (ERP.persistencia.sincronizar) { try { await ERP.persistencia.sincronizar(); } catch (_e) { /* tenta de novo depois */ } }
    return { ok: true };
  }

  /* Abre no visor de documentos. Com arquivo anexado, é o arquivo
     que abre; nota nacional sem arquivo busca o DANFSe oficial; sem
     nada disso, o espelho. */
  async function abrir(receberId) {
    const r = S.contasReceber().find(function (x) { return x.id === receberId; });
    if (!r) return ERP.app.aviso('Nota não encontrada no contas a receber.', 'erro');
    if (r.arquivo && r.arquivo.path) {
      return ERP.app.verDocumento({ bucket: r.arquivo.bucket || 'faturamento', path: r.arquivo.path,
        nome: r.arquivo.nome, titulo: 'NF ' + (r.numero || '') });
    }
    let motivo = '';
    if (ehNacional(r) && (S.podeMover('faturamento') || S.pode('faturar'))) {
      ERP.app.aviso('Buscando o DANFSe oficial no portal nacional…', 'ok');
      const b = await buscarOficial(r.id);
      if (b.ok) return abrir(receberId);
      motivo = b.erro;
    }
    const p = gerar(r);
    const blob = p.blob();
    const url = URL.createObjectURL(blob);
    const nome = 'espelho-NFSe-' + (r.numero || r.id) + '.pdf';
    ERP.app.modal({
      titulo: 'NF ' + (r.numero || '') + ' · espelho',
      largo: true,
      fecharTxt: 'Fechar',
      corpo: '<div class="visor"><div class="visor-barra"><span class="nome mono">' + U.esc(nome) + '</span>' +
        '<a class="btn-sm" href="' + url + '" download="' + U.esc(nome) + '">Baixar</a></div>' +
        '<iframe src="' + url + '" title="' + U.esc(nome) + '"></iframe></div>' +
        '<div class="ajuda">Espelho montado com os dados da nota que vieram do arquivo da prefeitura. ' +
        'A nota oficial continua no portal.' + (motivo ? ' <b>DANFSe oficial:</b> ' + U.esc(motivo) : '') + '</div>'
    });
  }

  /* Nota que tem o que mostrar: número de verdade e não previsão. */
  const temNota = r => r && ['nota', 'fatura'].indexOf(r.origem || 'nota') > -1 && r.numero && r.numero !== 'PREVISTO';

  return { abrir: abrir, gerar: gerar, temNota: temNota, buscarOficial: buscarOficial, ehNacional: ehNacional };
})();
