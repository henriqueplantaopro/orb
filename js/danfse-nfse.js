/* ══════════════════════════════════════════════════════════════════
   DANFSe v2.0 — Documento Auxiliar da NFS-e (padrão nacional), v278

   O Ambiente Nacional deixou de gerar o PDF (a API /danfse do ADN foi
   suspensa em 03/08/2026 pela NT 008/2026 da SE/CGNFS-e). Desde então
   o DANFSe é gerado pelo sistema de quem emite, A PARTIR DO XML
   autorizado, no leiaute do Anexo I da NT 008: A4 retrato, uma página,
   blocos na ordem do modelo, QR Code para a consulta pública e marca
   d'água de CANCELADA / SUBSTITUÍDA. O documento fiscal é o XML; o PDF
   é auxiliar, e a autenticidade se confere pelo QR Code ou pela chave.

   Entrada: o texto do XML da NFS-e (como baixa do portal ou como a
   Sefin devolve na emissão). Saída: o mesmo objeto de PDF do resto do
   sistema (ERP.pdf), para abrir no visor e baixar.
   ══════════════════════════════════════════════════════════════════ */
ERP.danfseNfse = (function () {
  const U = ERP.util;
  const URL_QR = 'https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=';

  /* ── leitura do XML ─────────────────────────────────────────────── */
  function ler(xmlTexto) {
    let doc;
    try { doc = new DOMParser().parseFromString(String(xmlTexto || ''), 'text/xml'); } catch (e) { return { erro: 'XML inválido.' }; }
    if (!doc || doc.getElementsByTagName('parsererror').length) return { erro: 'XML inválido ou corrompido.' };
    const todos = doc.getElementsByTagName('*');
    let inf = null;
    for (let i = 0; i < todos.length; i++) if (todos[i].localName === 'infNFSe') { inf = todos[i]; break; }
    if (!inf) return { erro: 'Não é o XML de uma NFS-e do padrão nacional (falta infNFSe).' };
    return { ok: true, inf: inf, chave: String(inf.getAttribute('Id') || '').replace(/^NFS/, '') };
  }
  /* primeiro descendente com o nome (sem namespace) */
  function no(raiz, caminho) {
    if (!raiz) return null;
    const partes = caminho.split('/');
    let atual = raiz;
    for (let k = 0; k < partes.length; k++) {
      const alvo = partes[k];
      let achou = null;
      const lista = atual.getElementsByTagName('*');
      for (let i = 0; i < lista.length; i++) if (lista[i].localName === alvo) { achou = lista[i]; break; }
      if (!achou) return null;
      atual = achou;
    }
    return atual;
  }
  /* filho DIRETO (há tags repetidas em níveis diferentes: valores, IBSCBS…) */
  function filho(raiz, nome) {
    if (!raiz) return null;
    for (let i = 0; i < raiz.children.length; i++) if (raiz.children[i].localName === nome) return raiz.children[i];
    return null;
  }
  const t = (raiz, caminho) => { const n = no(raiz, caminho); return n ? String(n.textContent || '').trim() : ''; };
  const num = v => (v === '' || v === null || v === undefined) ? null : Number(v);

  /* ── formatação ─────────────────────────────────────────────────── */
  const fDoc = function (v) {
    const s = String(v || '').replace(/\D/g, '');
    if (s.length === 14) return s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    if (s.length === 11) return s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    return v || '';
  };
  const fCep = v => { const s = String(v || '').replace(/\D/g, ''); return s.length === 8 ? s.slice(0, 5) + '-' + s.slice(5) : (v || ''); };
  const fFone = function (v) {
    const s = String(v || '').replace(/\D/g, '');
    if (s.length === 11) return '(' + s.slice(0, 2) + ') ' + s.slice(2, 7) + '-' + s.slice(7);
    if (s.length === 10) return '(' + s.slice(0, 2) + ') ' + s.slice(2, 6) + '-' + s.slice(6);
    return v || '';
  };
  const fDataHora = function (v) {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?/);
    if (!m) return v || '';
    return m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] + ':' + m[5] + ':' + m[6] : '');
  };
  const fData = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : (v || ''); };
  const R$ = v => (v === null || v === undefined || isNaN(v)) ? '-' : U.brl(v);
  const pct = v => (v === null || v === undefined || isNaN(v)) ? '-' : U.num(v) + '%';

  /* códigos → texto (leiaute da DPS/NFS-e nacional) */
  const TP_EMIT = { 1: 'Prestador', 2: 'Tomador', 3: 'Intermediário' };
  const AMB_GER = { 1: 'Prefeitura', 2: 'Sistema Nacional NFS-e' };
  const TP_AMB = { 1: 'Produção', 2: 'Homologação' };
  const OP_SN = { 1: 'Não Optante', 2: 'Optante - Microempreendedor Individual (MEI)', 3: 'Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)' };
  const REG_SN = { 1: 'Regime de apuração dos tributos federais e municipal pelo SN',
    2: 'Regime de apuração dos tributos federais pelo SN e o ISSQN pela NFS-e conforme respectiva legislação municipal do tributo',
    3: 'Regime de apuração dos tributos federais e municipal pela NFS-e conforme respectivas legilações federal e municipal de cada tributo' };
  const REG_ESP = { 0: 'Nenhum', 1: 'Ato Cooperado (Cooperativa)', 2: 'Estimativa', 3: 'Microempresa Municipal', 4: 'Notário ou Registrador',
    5: 'Profissional Autônomo', 6: 'Sociedade de Profissionais', 9: 'Outros' };
  const TRIB_ISS = { 1: 'Operação Tributável', 2: 'Imunidade', 3: 'Exportação de Serviço', 4: 'Não Incidência' };
  const RET_ISS = { 1: 'Não Retido', 2: 'Retido pelo Tomador', 3: 'Retido pelo Intermediário' };
  const FIN = { 0: 'NFS-e regular', 1: 'NFS-e de crédito', 2: 'NFS-e de débito' };
  const RET_PC = { 0: 'PIS/COFINS/CSLL Não Retidos', 1: 'PIS/COFINS/CSLL Retidos', 2: 'PIS/COFINS Retidos, CSLL Não Retido',
    3: 'PIS/COFINS Não Retidos, CSLL Retido', 4: 'PIS/COFINS Retidos, CSLL Retido' };
  const SITUACAO = { 100: 'NFS-e Gerada', 101: 'NFS-e de Substituição Gerada', 102: 'NFS-e de Decisão Judicial', 103: 'NFS-e Avulsa' };

  /* ── extração dos campos ────────────────────────────────────────── */
  function campos(inf) {
    const dps = no(inf, 'infDPS');
    const prest = no(dps, 'prest'), toma = no(dps, 'toma'), interm = no(dps, 'interm');
    const emit = filho(inf, 'emit');
    const valNf = filho(inf, 'valores');
    const vDps = filho(dps, 'valores');
    const ibsNf = filho(inf, 'IBSCBS'), ibsDps = filho(dps, 'IBSCBS');
    /* nome de município a partir dos códigos que o próprio XML traz */
    const mun = {};
    [['cLocEmi', 'xLocEmi'], ['cLocPrestacao', 'xLocPrestacao'], ['cLocalidadeIncid', 'xLocalidadeIncid'], ['cLocIncid', 'xLocIncid']]
      .forEach(function (p) { const c = t(inf, p[0]) || t(dps, p[0]), x = t(inf, p[1]); if (c && x) mun[c] = x; });
    const ufEmit = t(emit, 'UF');
    const munEmit = t(emit, 'cMun');
    const nomeMun = function (c, uf) {
      if (!c) return '';
      const nome = mun[c] || ''; const u = uf || (c === munEmit ? ufEmit : (String(c).slice(0, 2) === String(munEmit).slice(0, 2) ? ufEmit : ''));
      return (nome || c) + (u ? ' - ' + u : '');
    };
    const pessoa = function (n, base) {
      if (!n) return null;
      const end = no(n, 'end') || no(n, 'enderNac') || null;
      const endNac = no(n, 'endNac');
      const cMun = t(endNac || end || n, 'cMun') || (base ? t(base, 'cMun') : '');
      const uf = t(end || n, 'UF') || (base ? t(base, 'UF') : '');
      const lgr = t(end || base || n, 'xLgr'), nro = t(end || base || n, 'nro'), cpl = t(end || base || n, 'xCpl'), bai = t(end || base || n, 'xBairro');
      return {
        doc: t(n, 'CNPJ') || t(n, 'CPF') || t(n, 'NIF') || (base ? t(base, 'CNPJ') : ''),
        im: t(n, 'IM') || (base ? t(base, 'IM') : ''),
        fone: t(n, 'fone'), email: t(n, 'email'),
        nome: t(n, 'xNome') || (base ? t(base, 'xNome') : ''),
        municipio: nomeMun(cMun, uf), cep: t(endNac || end || base || n, 'CEP'),
        endereco: [lgr, nro && nro !== '--' ? nro : '', cpl && cpl !== '--' ? cpl : '', bai].filter(Boolean).join(', ')
      };
    };
    const prestador = pessoa(prest, emit);
    if (prestador) { prestador.opSimpNac = t(prest, 'opSimpNac'); prestador.regApTribSN = t(prest, 'regApTribSN'); prestador.regEspTrib = t(prest, 'regEspTrib'); }
    const g = (n, tag) => num(t(n, tag));
    const tribMun = no(vDps, 'tribMun'), tribFed = no(vDps, 'tribFed'), totTrib = no(vDps, 'totTrib');
    const vServ = g(vDps, 'vServ');
    const descIncond = g(vDps, 'vDescIncond'), descCond = g(vDps, 'vDescCond');
    const vRetIRRF = g(tribFed, 'vRetIRRF'), vRetCP = g(tribFed, 'vRetCP'), vRetCSLL = g(tribFed, 'vRetCSLL');
    const vPis = g(tribFed, 'vPis'), vCofins = g(tribFed, 'vCofins');
    const tpRetPC = t(tribFed, 'tpRetPisCofins');
    const vISSQN = g(valNf, 'vISSQN');
    const retIss = t(tribMun, 'tpRetISSQN');
    const pcRetido = ['1', '2', '4'].indexOf(tpRetPC) > -1;
    const vTotalRet = g(valNf, 'vTotalRet') !== null ? g(valNf, 'vTotalRet')
      : Math.round(((vRetIRRF || 0) + (vRetCP || 0) + (vRetCSLL || 0) + (pcRetido ? (vPis || 0) + (vCofins || 0) : 0) +
          (retIss === '2' || retIss === '3' ? (vISSQN || 0) : 0)) * 100) / 100;
    const ibsVal = no(ibsNf, 'valores');
    const tot = no(ibsNf, 'totCIBS');
    const vIBSTot = g(tot, 'vIBSTot'), vCBS = g(tot, 'vCBS');
    return {
      chave: String(inf.getAttribute('Id') || '').replace(/^NFS/, ''),
      nNFSe: t(inf, 'nNFSe'), dCompet: t(dps, 'dCompet'), dhProc: t(inf, 'dhProc'),
      nDPS: t(dps, 'nDPS'), serie: t(dps, 'serie'), dhEmi: t(dps, 'dhEmi'),
      tpEmit: t(dps, 'tpEmit'), cStat: t(inf, 'cStat'), finNFSe: t(ibsDps, 'finNFSe'),
      ambGer: t(inf, 'ambGer'), tpAmb: t(dps, 'tpAmb'), xLocEmi: t(inf, 'xLocEmi'), ufEmit: ufEmit,
      prestador: prestador, tomador: pessoa(toma), intermediario: pessoa(interm), destinatario: pessoa(no(ibsDps, 'dest')),
      cTribNac: t(dps, 'cTribNac'), cTribMun: t(dps, 'cTribMun'), cNBS: t(dps, 'cNBS'),
      xTribNac: t(inf, 'xTribNac'), xTribMun: t(inf, 'xTribMun'), xNBS: t(inf, 'xNBS'),
      locPrest: t(inf, 'xLocPrestacao') ? t(inf, 'xLocPrestacao') + (t(dps, 'cLocPrestacao') ? ' - ' + (nomeMun(t(dps, 'cLocPrestacao')).split(' - ')[1] || '') : '') : (t(dps, 'cPaisPrestacao') || ''),
      xDescServ: t(dps, 'xDescServ'),
      tribISSQN: t(tribMun, 'tribISSQN'), munIncid: t(inf, 'xLocIncid') || '', regEspTrib: t(prest, 'regEspTrib'),
      tpImunidade: t(tribMun, 'tpImunidade'), tpSusp: t(tribMun, 'tpSusp'), nBM: t(tribMun, 'nBM'),
      vDR: g(vDps, 'vDR'), vBC: g(valNf, 'vBC'), pAliq: g(valNf, 'pAliqAplic') !== null ? g(valNf, 'pAliqAplic') : g(tribMun, 'pAliq'),
      tpRetISSQN: retIss, vISSQN: vISSQN, vCalcBM: g(valNf, 'vCalcBM'), vCalcDR: g(valNf, 'vCalcDR'),
      vRetIRRF: vRetIRRF, vRetCP: vRetCP, vRetCSLL: vRetCSLL, vPis: vPis, vCofins: vCofins, tpRetPisCofins: tpRetPC, pcRetido: pcRetido,
      ibs: ibsNf ? {
        cst: t(ibsDps, 'CST'), cClassTrib: t(ibsDps, 'cClassTrib'), cIndOp: t(ibsDps, 'cIndOp'),
        local: t(ibsNf, 'xLocalidadeIncid'), vBC: g(ibsVal, 'vBC'),
        pRedAliq: g(ibsVal, 'pRedAliqUF'),
        pIBSUF: g(ibsVal, 'pIBSUF'), pEfUF: g(ibsVal, 'pAliqEfetUF'), vIBSUF: g(tot, 'vIBSUF'),
        pIBSMun: g(ibsVal, 'pIBSMun'), pEfMun: g(ibsVal, 'pAliqEfetMun'), vIBSMun: g(tot, 'vIBSMun'),
        pCBS: g(ibsVal, 'pCBS'), pEfCBS: g(ibsVal, 'pAliqEfetCBS'), vCBS: vCBS
      } : null,
      vServ: vServ, descIncond: descIncond, descCond: descCond, vTotalRet: vTotalRet,
      vLiq: g(valNf, 'vLiq'), vIBSCBS: (vIBSTot !== null || vCBS !== null) ? Math.round(((vIBSTot || 0) + (vCBS || 0)) * 100) / 100 : null,
      vTotNF: g(tot, 'vTotNF'),
      infComp: [t(dps, 'xInfComp'), t(dps, 'xPed') ? 'Pedido: ' + t(dps, 'xPed') : '', t(dps, 'chSubstda') ? 'Substitui a NFS-e ' + t(dps, 'chSubstda') : '']
        .filter(Boolean).join(' | '),
      totTrib: { fed: g(totTrib, 'vTotTribFed'), est: g(totTrib, 'vTotTribEst'), mun: g(totTrib, 'vTotTribMun'),
        pFed: g(totTrib, 'pTotTribFed'), pEst: g(totTrib, 'pTotTribEst'), pMun: g(totTrib, 'pTotTribMun'), sn: g(totTrib, 'pTotTribSN') }
    };
  }

  /* ── desenho ──────────────────────────────────────────────────────
     Copiado do DANFSe v2.0 que o portal nacional gera (nota 92 da filial
     de Fortaleza, conferida lado a lado): grade de 4 colunas iguais, o
     nome do bloco na 1ª coluna com fundo cinza, rótulos em negrito e o
     valor logo abaixo, réguas finas entre blocos, faixas centralizadas
     para destinatário/intermediário/ISSQN não sujeito, e o canhoto de
     cientificação no pé da página. */
  const titulo = s => String(s || '').toLowerCase().replace(/(^|[\s\-\/(])([a-zà-ú])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(De|Da|Do|Das|Dos|E)\b/g, m => m.toLowerCase());
  const fNbs = v => { const s = String(v || '').replace(/\D/g, ''); return s.length === 9 ? s[0] + '.' + s.slice(1, 5) + '.' + s.slice(5, 7) + '.' + s.slice(7) : (v || '-'); };
  const fTrib = v => { const s = String(v || '').replace(/\D/g, ''); return s.length === 6 ? s.slice(0, 2) + '.' + s.slice(2, 4) + '.' + s.slice(4) : (v || '-'); };
  const fCep2 = v => { const s = String(v || '').replace(/\D/g, ''); return s.length === 8 ? s.slice(0, 2) + '.' + s.slice(2, 5) + '-' + s.slice(5) : (v || '-'); };
  const pct2 = v => (v === null || v === undefined || isNaN(v)) ? '-' : U.num(v) + ' %';
  const RS = v => (v === null || v === undefined || isNaN(v)) ? '-' : 'R$ ' + U.num(v);
  const ou = v => (v === null || v === undefined || v === '') ? '-' : String(v);

  function gerar(xmlTexto, opcoes) {
    opcoes = opcoes || {};
    const lido = ler(xmlTexto);
    if (lido.erro) return lido;
    const c = campos(lido.inf);
    const inf = lido.inf, dps = no(inf, 'infDPS');
    const p = ERP.pdf.doc({ orientacao: 'retrato', margem: 10 });
    const X0 = 12, X1 = p.largura - 12, L = X1 - X0, COL = L / 4;
    const ROT = 6.2, VAL = 7.1, LH = 18;
    const CINZA = 0.92;
    let y = 10;

    const regua = (yy, esp) => p.linha(X0, yy, X1, yy, { cinza: 0, espessura: esp || 0.6 });
    /* campo: rótulo em negrito e valor abaixo, a partir da coluna `col`, ocupando `span` colunas */
    const campo = function (col, span, rot, val, o) {
      o = o || {};
      const x = X0 + col * COL, w = COL * (span || 1);
      if (o.fundo) p.retangulo(x, y, w, LH - 1, { preenchimento: CINZA, borda: false });
      p.texto(x + 3, y + 7, rot, { tam: ROT, negrito: true });
      if (val !== undefined) p.texto(x + 3, y + 14.5, ou(val), { tam: VAL, largura: w - 6 });
    };
    const tituloBloco = function (txt) {
      p.retangulo(X0, y, COL, LH - 1, { preenchimento: CINZA, borda: false });
      p.texto(X0 + 3, y + 9, txt, { tam: txt.length > 26 ? 6.7 : 7, negrito: true });
    };
    const faixa = function (txt) {
      regua(y);
      p.texto(X0 + L / 2, y + 7, txt, { tam: 7, alinhar: 'centro' });
      y += 9.5;
    };

    /* ── cabeçalho: faixa cinza (242) com o logotipo, o título ao centro e o ambiente à direita ── */
    const HC = c.tpAmb === '2' ? 40 : 33;
    p.retangulo(X0, y, L, HC, { preenchimento: 242 / 255, borda: false });
    if (ERP.logoNfse && ERP.logoNfse.jpeg) {
      const hLogo = 23, wLogo = hLogo * ERP.logoNfse.largura / ERP.logoNfse.altura;
      p.imagemJpeg(X0 + 3, y + (33 - hLogo) / 2, wLogo, hLogo, ERP.logoNfse);
    } else {
      p.texto(X0 + 4, y + 22, 'NFS-e', { tam: 18, negrito: true, cinza: 0.25 });
    }
    p.texto(X0 + L / 2, y + 14, 'DANFSe v2.0', { tam: 9.2, negrito: true, alinhar: 'centro' });
    p.texto(X0 + L / 2, y + 25, 'Documento Auxiliar da NFS-e', { tam: 9.2, negrito: true, alinhar: 'centro' });
    if (c.tpAmb === '2') p.texto(X0 + L / 2, y + 36, 'NFS-e SEM VALIDADE JURÍDICA', { tam: 8, negrito: true, alinhar: 'centro', cor: [0.85, 0, 0] });
    p.texto(X0 + 3 * COL + 8, y + 13, 'Ambiente Gerador: ' + ou(c.ambGer), { tam: 5.8 });
    p.texto(X0 + 3 * COL + 8, y + 20.5, 'Tipo de Ambiente: ' + ou(c.tpAmb), { tam: 5.8 });
    y += HC;
    regua(y, 0.8);

    /* ── dados da NFS-e (QR na 4ª coluna) ── */
    const yQr = y;
    p.texto(X0 + 3, y + 8, 'CHAVE DE ACESSO DA NFS-e', { tam: 7.2, negrito: true });
    p.texto(X0 + 3, y + 16.5, c.chave, { tam: VAL });
    y += 19;
    const situacao = opcoes.cancelada ? 'NFS-e Cancelada' : opcoes.substituida ? 'NFS-e Substituída' : (SITUACAO[c.cStat] || c.cStat || '');
    const big = (col, rot, val) => { const x = X0 + col * COL; p.texto(x + 3, y + 7, rot, { tam: 7, negrito: true }); p.texto(x + 3, y + 14.5, ou(val), { tam: VAL, largura: COL - 6 }); };
    big(0, 'NÚMERO DA NFS-e', c.nNFSe); big(1, 'COMPETÊNCIA DA NFS-e', fData(c.dCompet)); big(2, 'DATA E HORA DA EMISSÃO DA NFS-e', fDataHora(c.dhProc)); y += 19;
    big(0, 'NÚMERO DA DPS', c.nDPS); big(1, 'SÉRIE DA DPS', c.serie); big(2, 'DATA E HORA DA EMISSÃO DA DPS', fDataHora(c.dhEmi)); y += 19;
    big(0, 'EMITENTE DA NFS-e', TP_EMIT[c.tpEmit] || c.tpEmit); big(1, 'SITUAÇÃO DA NFS-e', situacao); big(2, 'FINALIDADE', FIN[c.finNFSe] || 'NFS-e regular'); y += 21;
    /* QR: 1,6 cm, centrado na 4ª coluna, com o texto da NT embaixo */
    const QR = 46, xq = X0 + 3 * COL + (COL - QR) / 2, yq = yQr + 4;
    try {
      const m = ERP.qrcode.matriz(URL_QR + c.chave);
      const n = m.length, mod = QR / n;
      for (let i = 0; i < n; i++) {
        let j = 0;
        while (j < n) {
          if (!m[i][j]) { j++; continue; }
          let k = j; while (k < n && m[i][k]) k++;
          p.retangulo(xq + j * mod, yq + i * mod, (k - j) * mod + 0.05, mod + 0.05, { preenchimento: 0, borda: false });
          j = k;
        }
      }
    } catch (e) { p.texto(xq, yq + 20, 'QR indisponível', { tam: 6 }); }
    p.paragrafo(X0 + 3 * COL + 4, yq + QR + 8, 'A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e',
      { tam: 5.9, largura: COL - 6, entrelinha: 7 });

    /* ── pessoas ── */
    const blocoPessoa = function (tit, pe, comSN) {
      regua(y);
      tituloBloco(tit);
      campo(1, 1, 'CNPJ / CPF / NIF', fDoc(pe.doc)); campo(2, 1, 'Indicador Municipal (Inscrição)', pe.im || '-'); campo(3, 1, 'Telefone', fFone(pe.fone) || '-');
      y += LH;
      campo(0, 2, 'Nome / Nome Empresarial', pe.nome); campo(2, 1, 'Município / Sigla UF', pe.munTitulo); campo(3, 1, 'Código IBGE / CEP', (pe.cMun || '-') + ' / ' + fCep2(pe.cep));
      y += LH;
      campo(0, 2, 'Endereço', pe.enderecoBruto); campo(2, 2, 'E-mail', pe.email || '-');
      y += LH;
      if (comSN) {
        campo(0, 1, 'Simples Nacional na Data de Competência', (OP_SN[pe.opSimpNac] || pe.opSimpNac || '-').replace('Não Optante', 'Não optante'));
        campo(1, 2, 'Regime de Apuração Tributária pelo SN', REG_SN[pe.regApTribSN] || '-');
        y += LH;
      }
    };
    /* pessoa no formato do DANFSe (endereço "como veio", município em caixa de título) */
    const pessoaD = function (n, base) {
      if (!n) return null;
      const endNac = no(n, 'endNac') || (base ? no(base, 'enderNac') : null);
      const end = no(n, 'end') || (base ? no(base, 'enderNac') : null) || n;
      const cMun = t(endNac || end, 'cMun');
      const uf = t(end, 'UF') || t(endNac || end, 'UF') || (cMun && String(cMun).slice(0, 2) === String(t(inf, 'cLocEmi') || '').slice(0, 2) ? c.ufEmit : '');
      const nomeMun = cMun === t(dps, 'cLocEmi') ? c.xLocEmi : (cMun === t(dps, 'cLocPrestacao') ? t(inf, 'xLocPrestacao') : '');
      const doc = t(n, 'CNPJ') || t(n, 'CPF') || t(n, 'NIF') || (base ? t(base, 'CNPJ') : '');
      if (!doc && !t(n, 'xNome') && !(base && t(base, 'xNome'))) return null;
      return {
        doc: doc, im: t(n, 'IM') || (base ? t(base, 'IM') : ''), fone: t(n, 'fone'), email: t(n, 'email'),
        nome: t(n, 'xNome') || (base ? t(base, 'xNome') : ''), cMun: cMun, cep: t(endNac || end, 'CEP'),
        munTitulo: nomeMun ? titulo(nomeMun) + (uf ? ' / ' + uf : '') : (cMun || '-'),
        enderecoBruto: [t(end, 'xLgr'), t(end, 'nro'), t(end, 'xCpl'), t(end, 'xBairro')].filter(function (x) { return x !== ''; }).join(', '),
        opSimpNac: t(n, 'opSimpNac'), regApTribSN: t(n, 'regApTribSN')
      };
    };
    const prest = pessoaD(no(dps, 'prest'), filho(inf, 'emit'));
    const toma = pessoaD(no(dps, 'toma'));
    const interm = pessoaD(no(dps, 'interm'));
    const dest = pessoaD(no(filho(dps, 'IBSCBS'), 'dest'));
    if (prest) blocoPessoa('PRESTADOR / FORNECEDOR', prest, true);
    if (toma) blocoPessoa('TOMADOR / ADQUIRENTE', toma, false);
    else faixa('TOMADOR / ADQUIRENTE NÃO IDENTIFICADO NA NFS-e');
    if (dest) blocoPessoa('DESTINATÁRIO DA OPERAÇÃO', dest, false);
    else faixa('O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO');
    if (interm) blocoPessoa('INTERMEDIÁRIO DA OPERAÇÃO', interm, false);
    else { p.texto(X0 + L / 2, y - 1.5 + 7.6, 'INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e', { tam: 7.2, alinhar: 'centro' }); y += 9; }

    /* ── serviço ── */
    regua(y);
    tituloBloco('SERVIÇO PRESTADO');
    campo(1, 1, 'Código de Tributação Nacional/Municipal', fTrib(c.cTribNac) + ' / ' + (c.cTribMun || '-'));
    campo(2, 1, 'Código da NBS', fNbs(c.cNBS));
    const locUf = (function () { const cm = t(dps, 'cLocPrestacao'); return cm && cm.slice(0, 2) === String(t(dps, 'cLocEmi') || '').slice(0, 2) ? c.ufEmit : ''; })();
    campo(3, 1, 'Local da Prestação / Sigla UF / País', (t(inf, 'xLocPrestacao') || '-') + ' / ' + (locUf || '-') + ' / ' + (t(dps, 'cPaisPrestacao') || '-'));
    y += LH + 1;
    p.texto(X0 + 3, y + 5, c.xTribNac || '', { tam: VAL, largura: L - 6 });
    y += 11;
    p.texto(X0 + 3, y + 6, 'Descrição do Serviço', { tam: ROT, negrito: true });
    let yy = y + 14;
    String(c.xDescServ || '').slice(0, 1297).split(/\n/).forEach(function (par) {
      if (!par.trim()) { yy += 7.8; return; }
      yy = p.paragrafo(X0 + 3, yy, par, { tam: VAL, largura: L - 6, entrelinha: 8.1 });
    });
    y = yy + 3;

    /* ── ISSQN ── */
    if (c.tribISSQN === '4' || !c.tribISSQN) faixa('TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN');
    else {
      regua(y);
      tituloBloco('TRIBUTAÇÃO MUNICIPAL (ISSQN)');
      campo(1, 1, 'Tributação do ISSQN', TRIB_ISS[c.tribISSQN] || c.tribISSQN);
      campo(2, 1, 'Município de Incidência do ISSQN', c.munIncid || (c.tribISSQN === '1' ? titulo(c.xLocEmi) + (c.ufEmit ? ' / ' + c.ufEmit : '') : '-'));
      campo(3, 1, 'Regime Especial de Tributação', REG_ESP[c.regEspTrib] || 'Nenhum');
      y += LH;
      campo(0, 1, 'Tipo de Imunidade', c.tpImunidade || '-'); campo(1, 1, 'Suspensão da Exigibilidade do ISSQN', c.tpSusp ? 'Sim' : 'Não');
      campo(2, 1, 'Número Processo Suspensão', t(dps, 'nProcesso') || '-'); campo(3, 1, 'Benefício Municipal', c.nBM || '-');
      y += LH;
      campo(0, 1, 'Valor do Serviço', RS(c.vServ)); campo(1, 1, 'Desconto Incondicionado', RS(c.descIncond));
      campo(2, 1, 'Total Deduções/Reduções', RS(c.vCalcDR !== null ? c.vCalcDR : c.vDR)); campo(3, 1, 'Cálculo do BM', RS(c.vCalcBM));
      y += LH;
      campo(0, 1, 'BC ISSQN', RS(c.vBC)); campo(1, 1, 'Alíquota Aplicada', pct2(c.pAliq));
      campo(2, 1, 'Retenção do ISSQN', RET_ISS[c.tpRetISSQN] || c.tpRetISSQN); campo(3, 1, 'ISSQN Apurado', RS(c.vISSQN));
      y += LH;
    }

    /* ── federal ── */
    regua(y);
    tituloBloco('TRIBUTAÇÃO FEDERAL (EXCETO CBS)');
    const contribRet = c.pcRetido ? Math.round(((c.vRetCSLL || 0) + (c.vPis || 0) + (c.vCofins || 0)) * 100) / 100 : c.vRetCSLL;
    campo(1, 1, 'IRRF', c.vRetIRRF ? RS(c.vRetIRRF) : '-'); campo(2, 1, 'Contribuição Previdenciária - Retida', c.vRetCP ? RS(c.vRetCP) : '-');
    campo(3, 1, 'Contribuições Sociais - Retidas', contribRet ? RS(contribRet) : '-');
    y += LH;
    campo(0, 1, 'PIS - Débito Apuração Própria', c.pcRetido ? '-' : RS(c.vPis)); campo(1, 1, 'COFINS - Débito Apuração Própria', c.pcRetido ? '-' : RS(c.vCofins));
    campo(2, 2, 'Descrição Contrib. Sociais - Retidas', c.tpRetPisCofins !== '' ? c.tpRetPisCofins + ' - ' + (RET_PC[c.tpRetPisCofins] || '') : '-');
    y += LH;

    /* ── IBS/CBS ── */
    if (c.ibs) {
      const b = c.ibs;
      regua(y);
      tituloBloco('TRIBUTAÇÃO IBS / CBS');
      campo(1, 1, 'CST / cClassTrib', ou(b.cst) + ' / ' + ou(b.cClassTrib));
      const ufInc = (t(inf, 'cLocalidadeIncid') || '').slice(0, 2) === String(t(dps, 'cLocEmi') || '').slice(0, 2) ? c.ufEmit : '';
      campo(2, 2, 'Indicador de Operação / Código IBGE Incidência / Município Incidência / Sigla UF',
        ou(b.cIndOp) + ' / ' + ou(t(inf, 'cLocalidadeIncid')) + ' / ' + ou(b.local) + ' / ' + ou(ufInc));
      y += LH;
      const vbc = no(filho(inf, 'IBSCBS'), 'valores');
      const excl = (num(t(vbc, 'vCalcReeRepRes')) || 0) + (num(t(vbc, 'vDedRed')) || 0);
      campo(0, 1, 'Exclusões e Reduções da Base de Cálculo', RS(excl)); campo(1, 1, 'Base de Cálculo Após Exclusões e Reduções', RS(b.vBC));
      const rIbs = num(t(vbc, 'pRedAliqUF')), rMun = num(t(vbc, 'pRedAliqMun')), rCbs = num(t(vbc, 'pRedAliqCBS'));
      campo(2, 1, 'Red. Alíquota IBS / Red. Alíquota CBS', (rIbs === null ? '-' : pct2(rIbs)) + ' / ' + (rMun === null ? '-' : pct2(rMun)) + ' / ' + (rCbs === null ? '-' : pct2(rCbs)));
      campo(3, 1, 'Alíquota - IBS UF / IBS Mun', pct2(b.pIBSUF) + ' / ' + pct2(b.pIBSMun));
      y += LH;
      campo(0, 1, 'Alíq. Efetiva Municipal - IBS', pct2(b.pEfMun)); campo(1, 1, 'Valor Apurado Municipal - IBS', RS(b.vIBSMun));
      campo(2, 1, 'Alíq. Efetiva Estadual - IBS', pct2(b.pEfUF)); campo(3, 1, 'Valor Apurado Estadual - IBS', RS(b.vIBSUF));
      y += LH;
      const vIbsTot = num(t(no(filho(inf, 'IBSCBS'), 'gIBS'), 'vIBSTot'));
      campo(0, 1, 'Valor Total Apurado - IBS', RS(vIbsTot)); campo(1, 1, 'Alíquota - CBS', pct2(b.pCBS));
      campo(2, 1, 'Alíquota Efetiva - CBS', pct2(b.pEfCBS)); campo(3, 1, 'Valor Total Apurado - CBS', RS(b.vCBS));
      y += LH;
    }

    /* ── valor total ── */
    regua(y);
    tituloBloco('VALOR TOTAL DA NFS-e');
    campo(1, 1, 'VALOR DA OPERAÇÃO / SERVIÇO', RS(c.vServ)); campo(2, 1, 'Desconto Incondicionado', c.descIncond ? RS(c.descIncond) : '-');
    campo(3, 1, 'Desconto Condicionado', c.descCond ? RS(c.descCond) : '-');
    y += LH;
    campo(0, 1, 'Total das Retenções (ISSQN / Federais)', c.vTotalRet ? RS(c.vTotalRet) : '-'); campo(1, 1, 'VALOR LÍQUIDO DA NFS-e', RS(c.vLiq));
    campo(2, 1, 'Total do IBS/CBS', RS(c.vIBSCBS));
    campo(3, 1, 'VALOR LÍQUIDO DA NFS-e + IBS/CBS', RS(c.vTotNF !== null ? c.vTotNF : c.vLiq), { fundo: true });
    y += LH;

    /* ── informações complementares ── */
    regua(y);
    p.texto(X0 + 3, y + 8, 'INFORMAÇÕES COMPLEMENTARES', { tam: 7.2, negrito: true });
    let yi = y + 24;
    if (c.infComp) yi = p.paragrafo(X0 + 3, yi, String(c.infComp).slice(0, 1997), { tam: VAL, largura: L - 6, entrelinha: 8.6 }) + 2;
    const tt = c.totTrib;
    p.paragrafo(X0 + 3, yi, 'Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012: Federais: ' + RS(tt.fed || 0) + '; Estaduais: ' + RS(tt.est || 0) +
      '; Municipais: ' + RS(tt.mun || 0) + ';', { tam: VAL, largura: L - 6, entrelinha: 8.6 });

    /* ── canhoto de cientificação (pé da página) ── */
    const yc = p.altura - 52;
    p.retangulo(X0 + 4, yc, L - 8, 26, { bordaCinza: 0, espessura: 0.8 });
    p.linha(X0 + 4 + COL - 2, yc, X0 + 4 + COL - 2, yc + 26, { cinza: 0, espessura: 0.6 });
    p.linha(X0 + 2 * COL - 2, yc, X0 + 2 * COL - 2, yc + 26, { cinza: 0, espessura: 0.6 });
    p.texto(X0 + 8, yc + 8, 'DATA CIENTIFICAÇÃO:', { tam: ROT, negrito: true });
    p.texto(X0 + COL + 5, yc + 8, 'IDENTIFICAÇÃO E ASSINATURA', { tam: ROT, negrito: true });
    p.texto(X0 + 2 * COL + 2, yc + 8, 'N° NFS-e / CHAVE NFS-e', { tam: ROT, negrito: true });
    p.texto(X0 + 2 * COL + 2, yc + 16, (c.nNFSe || '') + ' / ' + c.chave, { tam: VAL });

    /* moldura da página */
    p.retangulo(X0 - 3, 6, L + 6, p.altura - 14, { bordaCinza: 0, espessura: 0.8 });

    /* marca d'água */
    if (opcoes.cancelada || opcoes.substituida) {
      p.textoGirado(p.largura / 2, 420, opcoes.cancelada ? 'CANCELADA' : 'SUBSTITUÍDA', { tam: 64, angulo: 35, cinza: 0.65, negrito: true });
    }
    return { ok: true, pdf: p, campos: c, chave: c.chave, numero: c.nNFSe };
  }

  return { ler: ler, gerar: gerar, URL_QR: URL_QR };
})();
