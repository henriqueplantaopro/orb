/* ERP · dps-nacional.js — DPS do padrão nacional de NFS-e (leiaute 1.01).

   A DPS (Declaração de Prestação de Serviço) é o que o emissor manda à
   Sefin Nacional; ela devolve a NFS-e. Este módulo MONTA a DPS — não
   assina e não envia. A assinatura e o envio exigem o certificado A1, e
   o certificado não entra no navegador: isso acontece na função do
   servidor (supabase/funcoes/nfse-nacional).

   A ordem dos elementos e as escolhas de cada campo foram tiradas das
   notas que a Novaped já emite pelo Emissor Nacional (EmissorWeb 1.6),
   que a Sefin aceitou — é o modelo mais seguro que existe:
     - sem IM e sem pAliq: o município parametriza a alíquota;
     - tribFed com piscofins (CST, base, alíquotas, valores, tpRet);
     - totTrib por percentuais (pTotTribFed/Est/Mun);
     - grupo IBSCBS com finNFSe, indFinal, cIndOp, indDest, CST e
       cClassTrib.

   Módulo puro (sem DOM): roda no navegador e no Node (testes, utilitário
   local de envio). */
(function (raiz) {
  const NS = 'http://www.sped.fazenda.gov.br/nfse';
  const VERSAO = '1.01';
  const VER_APLIC = 'ORB-ERP-1.0';

  const so = v => String(v == null ? '' : v).replace(/\D/g, '');
  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
  const dec = v => r2(v).toFixed(2);
  /* Só &, < e > — exatamente o que a canonicalização C14N escapa em
     texto. Assim o XML montado aqui JÁ é a forma canônica, e o resumo
     que a assinatura calcula bate com o que a Sefin recalcula. */
  const esc = v => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\r/g, '')
    // caractere de controle derruba o schema
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const limpo = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 255);
  /* v326: a DESCRIÇÃO guarda as quebras de linha — é assim que as notas
     do portal saem (dados bancários um por linha). Antes tudo virava uma
     linha só. Junta só espaços repetidos e mais de uma linha em branco. */
  const limpoTexto = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max || 2000);
  const tag = (nome, valor) => valor === undefined || valor === null || valor === ''
    ? '' : '<' + nome + '>' + esc(valor) + '</' + nome + '>';

  /* Id: "DPS" + município (7) + tipo de inscrição (1: 1 CPF, 2 CNPJ)
     + inscrição (14) + série (5) + número (15) = 45 posições. Conferido
     contra DPS330330223401598100016270000000000000000038. */
  function idDps(cLocEmi, documento, serie, numero) {
    const d = so(documento);
    return 'DPS' + so(cLocEmi).padStart(7, '0') + (d.length === 11 ? '1' : '2') +
      d.padStart(14, '0') + so(serie).padStart(5, '0') + so(numero).padStart(15, '0');
  }

  /* Data/hora no fuso de Brasília com offset, como o EmissorWeb manda
     (2026-12-01T15:38:52-03:00). A Sefin recusa dhEmi no futuro, então
     o relógio usado é o de agora menos um minuto. */
  function dhAgora(agora) {
    const d = new Date((agora ? new Date(agora) : new Date()).getTime() - 60000 - 3 * 3600000);
    return d.toISOString().slice(0, 19) + '-03:00';
  }

  /* Perfil de serviço: o conjunto de códigos fiscais de UM tipo de
     serviço da empresa. A Novaped tem dois (hospitalar e mão de obra),
     com CST, NBS e classificação do IBS/CBS diferentes. */
  /* v259: rejeição da Sefin em texto, com o que fazer nas que dependem
     de cadastro (e não de programa). */
  const DICAS = {
    E0657: 'O município onde o ISS é devido tem regra própria de retenção para este tomador: ' +
      'ou ele exige que o tomador retenha o ISS, ou proíbe. Acerte a retenção de ISS no cadastro do ' +
      'cliente (ou marque/desmarque "ISS retido" na nota de teste) e emita de novo.',
    E0532: 'Código de serviço 99.xx.xx precisa de tributação do ISS "Não incidência" no perfil.'
  };
  function textoRejeicao(x) {
    const cod = String((x && x.codigo) || '');
    return cod + ' — ' + ((x && x.descricao) || '') + (x && x.complemento ? ' (' + x.complemento + ')' : '') +
      (DICAS[cod] ? ' ► ' + DICAS[cod] : '');
  }
  const CAMPOS_PERFIL = ['nome', 'ctrib_nac', 'ctrib_mun', 'nbs', 'cst_piscofins', 'aliq_pis',
    'aliq_cofins', 'ind_op', 'cst_ibscbs', 'class_trib', 'ptot_fed', 'ptot_est', 'ptot_mun', 'trib_issqn', 'texto_complementar'];

  /* Retenções do cadastro do cliente → campos da DPS. A NT 007 manda a
     SOMA de PIS + COFINS + CSLL retidos em vRetCSLL, com tpRetPisCofins
     3; IRRF e INSS têm tag própria; ISS retido é tpRetISSQN 2. */
  function retencoesParaDps(retencoes) {
    const v = {};
    (retencoes || []).forEach(function (r) {
      const t = String(r.tributo || '').toUpperCase();
      v[t] = r2((v[t] || 0) + (Number(r.valor) || 0));
    });
    const out = { issRetido: (v.ISS || 0) > 0, irrf: v.IRRF || v.IR || 0, inss: v.INSS || 0,
      csrf: r2((v.PIS || 0) + (v.COFINS || 0) + (v.CSLL || 0)), tpRet: '0', erro: null };
    const tem = k => (v[k] || 0) > 0;
    if (tem('PIS') && tem('COFINS') && tem('CSLL')) out.tpRet = '3';
    else if (tem('PIS') || tem('COFINS') || tem('CSLL')) {
      out.erro = 'Retenção parcial de PIS/COFINS/CSLL (só ' +
        ['PIS', 'COFINS', 'CSLL'].filter(tem).join(', ') + ') — confirme com a contabilidade o código ' +
        'de retenção antes de emitir pelo sistema.';
    }
    return out;
  }

  /* Competência fiscal (dCompet): último dia do mês de competência,
     sem passar da data de emissão. */
  function dataCompetencia(competencia, dhEmi) {
    const hoje = String(dhEmi || dhAgora()).slice(0, 10);
    if (!/^\d{4}-\d{2}$/.test(String(competencia || ''))) return hoje;
    const [a, m] = competencia.split('-').map(Number);
    const ult = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
    return ult < hoje ? ult : hoje;
  }

  function validar(d) {
    const e = [];
    const emp = d.empresa || {}, p = d.perfil || {}, it = d.item || {};
    if (so(emp.cnpj).length !== 14) e.push('CNPJ do prestador inválido.');
    if (so(emp.codigo_ibge).length !== 7) e.push('Código IBGE do município do prestador (7 dígitos) não cadastrado.');
    if (!so(d.serie) || so(d.serie).length > 5) e.push('Série da DPS inválida.');
    if (!(Number(d.numero) > 0) || so(d.numero).length > 15) e.push('Número da DPS inválido.');
    if (so(p.ctrib_nac).length !== 6) e.push('Código de tributação nacional (6 dígitos) não configurado no perfil.');
    if ((/^99/.test(so(p.ctrib_nac)) || String(p.trib_issqn) === '4') &&
        (it.retencoes || []).some(function (r) { return /ISS/i.test(r.tributo || '') && Number(r.valor) > 0; })) {
      e.push('Serviço sem incidência de ISS (código 99 ou "não incidência") com ISS retido — tire a retenção de ISS do cliente/projeto ou troque o perfil.');
    }
    if (!p.cst_piscofins) e.push('CST de PIS/COFINS não configurado no perfil.');
    if (!so(p.ind_op)) e.push('Indicador de operação (cIndOp) do IBS/CBS não configurado no perfil.');
    if (!so(p.cst_ibscbs) || !so(p.class_trib)) e.push('CST e classificação tributária do IBS/CBS não configurados no perfil.');
    const doc = so(it.tomador_documento);
    if (doc.length !== 11 && doc.length !== 14) e.push('CPF/CNPJ do tomador inválido.');
    if (!limpo(it.tomador_nome)) e.push('Nome do tomador não informado.');
    if (!(Number(it.valor) > 0)) e.push('Valor do serviço zerado.');
    if (!limpo(it.discriminacao)) e.push('Discriminação do serviço vazia.');
    if (so(it.local_prestacao || emp.codigo_ibge).length !== 7) e.push('Município da prestação sem código IBGE.');
    const ret = retencoesParaDps(it.retencoes);
    if (ret.erro) e.push(ret.erro);
    return e;
  }

  /* d = { empresa, perfil, ambiente ('producao'|'restrita'), serie,
           numero, dhEmi?, item } — item no formato do montarItemRPS. */
  function montar(d) {
    const erros = validar(d);
    if (erros.length) return { erros: erros };
    const emp = d.empresa, p = d.perfil, it = d.item;
    const dhEmi = d.dhEmi || dhAgora();
    const cLocEmi = so(emp.codigo_ibge);
    const id = idDps(cLocEmi, emp.cnpj, d.serie, d.numero);
    const docT = so(it.tomador_documento);
    const ret = retencoesParaDps(it.retencoes);
    const vServ = r2(it.valor);
    const cst = String(p.cst_piscofins).padStart(2, '0');
    /* CST 01/02 têm base e alíquota; os demais (isento, sem incidência,
       08 da mão de obra da Novaped) vão só com o CST e o tpRet. */
    const comAliq = cst === '01' || cst === '02';
    const vPis = comAliq ? r2(vServ * (Number(p.aliq_pis) || 0) / 100) : 0;
    const vCofins = comAliq ? r2(vServ * (Number(p.aliq_cofins) || 0) / 100) : 0;

    const temEnd = so(it.tomador_ibge).length === 7 && so(it.tomador_cep).length === 8 && limpo(it.tomador_endereco);
    const toma = '<toma>' +
      (docT.length === 11 ? tag('CPF', docT) : tag('CNPJ', docT)) +
      tag('xNome', limpo(it.tomador_nome, 300)) +
      (temEnd ? '<end><endNac>' + tag('cMun', so(it.tomador_ibge)) + tag('CEP', so(it.tomador_cep)) + '</endNac>' +
        tag('xLgr', limpo(it.tomador_endereco, 255)) + tag('nro', limpo(it.tomador_numero, 60) || 'S/N') +
        tag('xCpl', limpo(it.tomador_complemento, 156)) + tag('xBairro', limpo(it.tomador_bairro, 60) || 'NAO INFORMADO') +
        '</end>' : '') +
      tag('fone', so(it.tomador_fone).slice(0, 20) || '') +
      tag('email', limpo(it.tomador_email, 80)) +
      '</toma>';

    const piscofins = '<piscofins>' + tag('CST', cst) +
      (comAliq ? tag('vBCPisCofins', dec(vServ)) + tag('pAliqPis', dec(p.aliq_pis)) + tag('pAliqCofins', dec(p.aliq_cofins)) +
        tag('vPis', dec(vPis)) + tag('vCofins', dec(vCofins)) : '') +
      tag('tpRetPisCofins', ret.tpRet) + '</piscofins>';
    const tribFed = '<tribFed>' + piscofins +
      (ret.inss > 0 ? tag('vRetCP', dec(ret.inss)) : '') +
      (ret.irrf > 0 ? tag('vRetIRRF', dec(ret.irrf)) : '') +
      (ret.tpRet === '3' && ret.csrf > 0 ? tag('vRetCSLL', dec(ret.csrf)) : '') +
      '</tribFed>';
    const totTrib = (p.ptot_fed !== undefined && p.ptot_fed !== null && p.ptot_fed !== '')
      ? '<totTrib><pTotTrib>' + tag('pTotTribFed', dec(p.ptot_fed)) + tag('pTotTribEst', dec(p.ptot_est || 0)) +
        tag('pTotTribMun', dec(p.ptot_mun || 0)) + '</pTotTrib></totTrib>'
      : '<totTrib><indTotTrib>0</indTotTrib></totTrib>';

    /* v255: DOIS LEIAUTES CONVIVENDO. A produção restrita passou ao
       leiaute da NT 009 (XSD PRODREST de 20/10/2026): finNFSe sai do
       grupo IBSCBS e vai para logo depois de tpEmit; no cServ, a
       descrição passa para depois do NBS; CST e cClassTrib ficam direto
       em trib (sem gIBSCBS). A produção continua no leiaute antigo — é
       o das notas que a Novaped emitiu em dez/2026. Padrão: restrita →
       nt009, produção → antigo; a empresa pode forçar um dos dois. */
    const lei = d.leiaute || (d.empresa && d.empresa.leiaute) || 'auto';
    const nt009 = lei !== 'auto' ? lei === 'nt009' : d.ambiente !== 'producao';
    /* v326: o texto fixo do perfil SÓ entra quando quem emite marcou,
       vendo o texto, na tela de emissão (it.incluir_texto_fixo). Antes
       ele entrava sempre, sem aparecer em lugar nenhum antes de a nota
       sair — e uma nota saiu com a observação de isenção e os dados
       bancários que ninguém ali tinha escolhido pôr. */
    const desc = tag('xDescServ', limpoTexto(it.incluir_texto_fixo ? descricaoComTexto(it.discriminacao, p) : it.discriminacao, 2000));
    /* Código 99.xx.xx = serviço sem incidência de ISSQN e ICMS: tributação
       do ISS obrigatoriamente 4 (Sefin E0532), e não existe ISS a reter. */
    const semIss = /^99/.test(so(p.ctrib_nac)) || String(p.trib_issqn) === '4';
    const grpCst = tag('CST', so(p.cst_ibscbs).padStart(3, '0')) + tag('cClassTrib', so(p.class_trib).padStart(6, '0'));
    const inf = '<infDPS Id="' + id + '">' +
      tag('tpAmb', d.ambiente === 'producao' ? '1' : '2') +
      tag('dhEmi', dhEmi) + tag('verAplic', VER_APLIC) +
      tag('serie', so(d.serie).replace(/^0+(?=\d)/, '')) + tag('nDPS', String(Number(d.numero))) +
      /* v342: competência DA NOTA diferente da do sistema — órgão que
         só aceita a NF com a competência do mês da emissão. No ORB o
         faturamento continua na competência certa. */
      tag('dCompet', d.dCompet || dataCompetencia(it.competencia_nf || it.competencia, dhEmi)) +
      tag('tpEmit', '1') + (nt009 ? tag('finNFSe', '0') : '') + tag('cLocEmi', cLocEmi) +
      '<prest>' + tag('CNPJ', so(emp.cnpj)) + tag('fone', so(emp.fone).slice(0, 20)) + tag('email', limpo(emp.email, 80)) +
        '<regTrib>' + tag('opSimpNac', String(emp.op_simp_nac || '1')) + tag('regEspTrib', String(emp.reg_esp_trib || '0')) + '</regTrib>' +
      '</prest>' +
      toma + (nt009 ? tag('indDest', '0') : '') +   /* XSD de 24/11/2026: indDest saiu do IBSCBS e veio para cá */
      '<serv><locPrest>' + tag('cLocPrestacao', so(it.local_prestacao || cLocEmi)) + '</locPrest>' +
        '<cServ>' + tag('cTribNac', so(p.ctrib_nac)) + tag('cTribMun', so(p.ctrib_mun) ? String(p.ctrib_mun).trim() : '') +
        (nt009 ? tag('cNBS', so(p.nbs)) + desc : desc + tag('cNBS', so(p.nbs))) + '</cServ></serv>' +
      '<valores><vServPrest>' + tag('vServ', dec(vServ)) + '</vServPrest>' +
        '<trib><tribMun>' + tag('tribISSQN', semIss ? '4' : String(p.trib_issqn || '1')) + tag('tpRetISSQN', ret.issRetido && !semIss ? '2' : '1') + '</tribMun>' +
        tribFed + totTrib + '</trib></valores>' +
      '<IBSCBS>' + (nt009 ? '' : tag('finNFSe', '0')) + tag('indFinal', '0') + tag('cIndOp', so(p.ind_op)) + (nt009 ? '' : tag('indDest', '0')) +
        '<valores><trib>' + (nt009 ? grpCst : '<gIBSCBS>' + grpCst + '</gIBSCBS>') + '</trib></valores></IBSCBS>' +
      '</infDPS>';
    const xml = '<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="' + NS + '" versao="' + VERSAO + '">' + inf + '</DPS>';
    return { ok: true, xml: xml, id: id, dhEmi: dhEmi, retencoes: ret, vPis: vPis, vCofins: vCofins, leiaute: nt009 ? 'nt009' : 'antigo' };
  }

  /* Texto fixo do perfil (isenção, dados bancários) no fim da
     descrição — uma vez só, mesmo se a descrição já o trouxer. */
  function descricaoComTexto(desc, p) {
    const t = String((p && p.texto_complementar) || '').trim();
    const d = String(desc || '').trim();
    /* v261: o texto da nota anterior já vem com o fixo — compara sem
       ligar para quebras de linha e espaços, senão ele sairia duas vezes. */
    const nz = x => x.replace(/\s+/g, ' ').toLowerCase();
    if (!t || nz(d).indexOf(nz(t)) > -1) return d;
    return d ? d + '\n\n' + t : t;
  }

  /* Perfil a partir de uma NFS-e já emitida (lida por ERP.nfse). É o
     jeito de configurar sem ninguém digitar código fiscal: a nota que a
     contabilidade já emitiu é a fonte. */
  function perfilDaNota(n, nome) {
    const f = (n && n.fiscal) || {};
    return {
      nome: nome || ((n && n.item_lista) || 'serviço'),
      ctrib_nac: n.item_lista || '', ctrib_mun: n.trib_municipal || '', nbs: n.nbs || '',
      cst_piscofins: f.cst_piscofins || '', aliq_pis: f.aliq_pis != null ? f.aliq_pis : null,
      aliq_cofins: f.aliq_cofins != null ? f.aliq_cofins : null,
      ind_op: f.ind_op || '', cst_ibscbs: f.cst_ibscbs || '', class_trib: f.class_trib || '',
      ptot_fed: f.ptot_fed != null ? f.ptot_fed : null, ptot_est: f.ptot_est != null ? f.ptot_est : null,
      ptot_mun: f.ptot_mun != null ? f.ptot_mun : null,
      trib_issqn: f.trib_issqn || '1',
      origem: 'NFS-e ' + (n.numero || '') + ' de ' + (n.emissao || '')
    };
  }

  const api = { NS, VERSAO, VER_APLIC, idDps, dhAgora, dataCompetencia, retencoesParaDps,
    validar, montar, perfilDaNota, descricaoComTexto, limpoTexto, textoRejeicao, CAMPOS_PERFIL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (raiz) { raiz.ERP = raiz.ERP || {}; raiz.ERP.dpsNacional = api; }
})(typeof window !== 'undefined' ? window : null);
