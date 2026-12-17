/* ERP · api/nfse-nacional.js — emissão de NFS-e pelo Emissor Nacional.

   POR QUE NO VERCEL E NÃO NO SUPABASE (v252): a Sefin Nacional pede o
   certificado do cliente por RENEGOCIAÇÃO TLS (servidor IIS). O Deno
   das Edge Functions do Supabase usa rustls, que não renegocia — a
   conexão morria com "Bad file descriptor". O Node do Vercel usa
   OpenSSL, que renegocia. Esta função publica junto com o sistema, a
   cada subida, sem colar código em painel nenhum.

   O certificado A1 continua guardado CIFRADO no banco (nfse_certificados),
   e a chave do cofre é derivada da chave de serviço do Supabase, que
   fica só nas variáveis de ambiente do Vercel — nunca no navegador.

   Variáveis de ambiente (Vercel › Settings › Environment Variables):
     SUPABASE_URL               https://<projeto>.supabase.co
     SUPABASE_ANON_KEY          a anon (a mesma do config.js)
     SUPABASE_SERVICE_ROLE_KEY  a service_role (SÓ aqui)

   Ações (POST JSON, campo "acao"): status, certificado, remover,
   testar, reservar, emitir, consultar, cancelar, danfse, distribuicao. */
'use strict';
const https = require('https');
const N = require('./_nfse-nucleo.js');

const so = v => String(v == null ? '' : v).replace(/\D/g, '');
const dhAgora = () => new Date(Date.now() - 60000 - 3 * 3600000).toISOString().slice(0, 19) + '-03:00';

/* TLS mútuo com renegociação. A Sefin só pede o certificado depois do
   primeiro handshake (renegociação iniciada pelo servidor); o Node
   aceita por padrão. A raiz do servidor é pública (GlobalSign). */
function chamarSefin(url, metodo, corpo, cert) {
  const u = new URL(url);
  const body = corpo === undefined ? null : JSON.stringify(corpo);
  const headers = { 'Accept': 'application/json' };
  if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); }
  return new Promise(function (ok, falha) {
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: metodo, headers: headers,
      key: cert.chavePem, cert: cert.certPem + (cert.cadeiaPem || ''),
      ca: cert.caExtra || undefined,
      minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
      agent: false
    }, function (res) {
      const partes = [];
      res.on('data', function (c) { partes.push(c); });
      res.on('end', function () {
        ok({ status: res.statusCode || 0, texto: Buffer.concat(partes).toString('utf8'), via: 'node-openssl' });
      });
    });
    req.on('error', function (e) { falha(new Error('conexão com a Sefin falhou: ' + e.message)); });
    req.setTimeout(45000, function () { req.destroy(new Error('a Sefin não respondeu em 45 s')); });
    if (body) req.write(body);
    req.end();
  });
}

/* v272: o DANFSe oficial vem em PDF (binário) do ADN. Mesmo TLS mútuo
   da Sefin; devolve o corpo como Buffer. */
function chamarAdn(url, cert) {
  const u = new URL(url);
  return new Promise(function (ok, falha) {
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, method: 'GET',
      headers: { 'Accept': 'application/pdf, application/json' },
      key: cert.chavePem, cert: cert.certPem + (cert.cadeiaPem || ''),
      ca: cert.caExtra || undefined, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', agent: false
    }, function (res) {
      const partes = [];
      res.on('data', function (c) { partes.push(c); });
      res.on('end', function () {
        ok({ status: res.statusCode || 0, tipo: String(res.headers['content-type'] || ''), corpo: Buffer.concat(partes) });
      });
    });
    req.on('error', function (e) { falha(new Error('conexão com o ADN falhou: ' + e.message)); });
    req.setTimeout(45000, function () { req.destroy(new Error('o ADN não respondeu em 45 s')); });
    req.end();
  });
}

/* PostgREST/Auth do Supabase por fetch — sem biblioteca. */
function supa(env) {
  const base = env.url.replace(/\/$/, '');
  async function pedir(caminho, opcoes) {
    const r = await fetch(base + caminho, opcoes);
    const txt = await r.text();
    let json = null;
    try { json = txt ? JSON.parse(txt) : null; } catch (_e) { json = { bruto: txt }; }
    return { status: r.status, ok: r.ok, json: json };
  }
  const comServico = (extra) => Object.assign({ apikey: env.servico, Authorization: 'Bearer ' + env.servico,
    'Content-Type': 'application/json' }, extra || {});
  return {
    usuarioDoToken: async function (token) {
      const r = await pedir('/auth/v1/user', { headers: { apikey: env.anon, Authorization: 'Bearer ' + token } });
      return r.ok ? r.json : null;
    },
    comoUsuario: async function (token, caminho) {
      const r = await pedir('/rest/v1/' + caminho, { headers: { apikey: env.anon, Authorization: 'Bearer ' + token } });
      return r.ok ? r.json : [];
    },
    ler: async function (caminho) {
      const r = await pedir('/rest/v1/' + caminho, { headers: comServico() });
      if (!r.ok) throw new Error('banco: ' + JSON.stringify(r.json).slice(0, 300));
      return r.json;
    },
    gravar: async function (tabela, linha, upsert) {
      const r = await pedir('/rest/v1/' + tabela, { method: 'POST', body: JSON.stringify(linha),
        headers: comServico({ Prefer: upsert ? 'resolution=merge-duplicates,return=minimal' : 'return=minimal' }) });
      if (!r.ok) throw new Error('banco: ' + JSON.stringify(r.json).slice(0, 300));
    },
    apagar: async function (caminho) {
      const r = await pedir('/rest/v1/' + caminho, { method: 'DELETE', headers: comServico() });
      if (!r.ok) throw new Error('banco: ' + JSON.stringify(r.json).slice(0, 300));
    },
    rpc: async function (nome, args) {
      const r = await pedir('/rest/v1/rpc/' + nome, { method: 'POST', body: JSON.stringify(args), headers: comServico() });
      if (!r.ok) throw new Error('banco: ' + JSON.stringify(r.json).slice(0, 300));
      return r.json;
    }
  };
}

/* v324: a nota achada pelo número da DPS é a que ESTE pedido mandou?
   Confere data/hora de emissão da DPS, valor do serviço e documento do
   tomador — os três juntos não se repetem entre duas notas diferentes. */
function camposDps(xml) {
  const i = String(xml || '').search(/<infDPS[\s>]/);
  const d = i > -1 ? xml.slice(i) : String(xml || '');
  const pega = (t) => (d.match(new RegExp('<' + t + '>([^<]*)</' + t + '>')) || [])[1] || '';
  const toma = (d.match(/<toma>([\s\S]*?)<\/toma>/) || [])[1] || '';
  const doc = (toma.match(/<(?:CNPJ|CPF|NIF)>([^<]*)</) || [])[1] || '';
  return { dhEmi: pega('dhEmi'), vServ: Number(pega('vServ')) || 0, toma: doc };
}
function mesmaDps(enviada, nfseXml) {
  const a = camposDps(enviada), b = camposDps(nfseXml);
  return !!a.dhEmi && a.dhEmi === b.dhEmi && Math.abs(a.vServ - b.vServ) < 0.005 && a.toma === b.toma;
}
function trocarNumero(xml, conf, n) {
  const novoId = conf.id.slice(0, -15) + String(n).padStart(15, '0');
  return xml.replace('<infDPS Id="' + conf.id + '">', '<infDPS Id="' + novoId + '">')
    .replace('<nDPS>' + conf.numero + '</nDPS>', '<nDPS>' + n + '</nDPS>');
}
/* Sonda números seguidos, 10 por vez, até achar um que a Sefin não
   conhece (404). Até 200 adiante. */
async function proximoLivre(de, conf, base, cert, sefin) {
  const prefixo = conf.id.replace(/^DPS/, '').slice(0, -15);
  for (let ini = de; ini < de + 200; ini += 10) {
    const nums = []; for (let k = ini; k < ini + 10; k++) nums.push(k);
    const st = await Promise.all(nums.map(function (k) {
      return sefin(base + '/dps/' + prefixo + String(k).padStart(15, '0'), 'GET', undefined, cert)
        .then(function (x) { return x.status; }, function () { return 0; });
    }));
    for (let k = 0; k < nums.length; k++) {
      if (st[k] === 404) return nums[k];
      if (st[k] !== 200) return null;   /* resposta estranha: não arrisca */
    }
  }
  return null;
}

async function tratar(corpo, token, env, deps) {
  const S = (deps && deps.supa) || supa(env);
  const sefin = (deps && deps.chamarSefin) || chamarSefin;
  const user = await S.usuarioDoToken(token);
  if (!user || !user.id) return [401, { erro: 'sessão inválida — entre de novo no sistema' }];
  const quem = ((await S.comoUsuario(token, 'usuarios?select=id,nome,perfil&auth_id=eq.' + encodeURIComponent(user.id))) || [])[0];
  if (!quem) return [403, { erro: 'usuário não encontrado no sistema' }];
  const nivel = async function (modulo) {
    const m = ((await S.comoUsuario(token, 'matriz_acesso?select=niveis&perfil=eq.' + encodeURIComponent(quem.perfil) +
      '&modulo=eq.' + encodeURIComponent(modulo))) || [])[0];
    return String((m && m.niveis) || '');
  };
  const acao = String(corpo.acao || '');
  const empresaDe = async function (id) {
    return ((await S.ler('empresas?select=id,apelido,nome,cnpj&id=eq.' + encodeURIComponent(id))) || [])[0] || null;
  };
  const certDe = async function (empresaId) {
    const reg = ((await S.ler('nfse_certificados?select=*&empresa=eq.' + encodeURIComponent(empresaId))) || [])[0];
    if (!reg) throw new Error('esta empresa não tem certificado guardado — Cadastros › Empresas › Certificado digital');
    let pfx, senha;
    try { pfx = N.decifrar(reg.pfx_cifrado, env.servico); senha = N.decifrar(reg.senha_cifrada, env.servico); }
    catch (e) { throw new Error('o certificado guardado foi cifrado com outra chave (de antes da mudança para o Vercel) — em Cadastros › Empresas › Certificado digital, clique em Remover e guarde o .pfx de novo'); }
    const c = N.abrirPfx(pfx, senha);
    return Object.assign(c, { registro: reg });
  };

  if (acao === 'status') {
    if (!(await nivel('faturamento')).includes('V') && !(await nivel('administracao')).includes('V')) {
      return [403, { erro: 'seu perfil não vê a emissão de notas' }];
    }
    const lista = await S.ler('nfse_certificados?select=empresa,cnpj_certificado,titular,valido_ate,enviado_em,enviado_por');
    return [200, { ok: true, certificados: lista || [], servidor: 'vercel' }];
  }

  if (acao === 'certificado' || acao === 'remover') {
    if (!(await nivel('administracao')).includes('M')) return [403, { erro: 'só quem administra o sistema guarda certificado' }];
    const emp = await empresaDe(String(corpo.empresa || ''));
    if (!emp) return [400, { erro: 'empresa não encontrada' }];
    if (acao === 'remover') {
      await S.apagar('nfse_certificados?empresa=eq.' + encodeURIComponent(emp.id));
      return [200, { ok: true }];
    }
    const pfxB64 = String(corpo.pfx_b64 || '').replace(/^data:[^,]*,/, '');
    const senha = String(corpo.senha || '');
    if (!pfxB64) return [400, { erro: 'arquivo do certificado não veio' }];
    const c = N.abrirPfx(pfxB64, senha);
    if (c.validoAte.getTime() < Date.now()) return [400, { erro: 'este certificado venceu em ' + c.validoAte.toISOString().slice(0, 10) }];
    const cnpjEmp = so(emp.cnpj);
    if (c.cnpj && c.cnpj.slice(0, 8) !== cnpjEmp.slice(0, 8)) {
      return [400, { erro: 'o certificado é do CNPJ ' + c.cnpj + ', e a empresa é ' + cnpjEmp }];
    }
    await S.gravar('nfse_certificados', {
      empresa: emp.id, cnpj_certificado: c.cnpj || '', titular: c.titular,
      valido_ate: c.validoAte.toISOString(),
      pfx_cifrado: N.cifrar(pfxB64, env.servico), senha_cifrada: N.cifrar(senha, env.servico),
      enviado_em: new Date().toISOString(), enviado_por: quem.nome
    }, true);
    return [200, { ok: true, titular: c.titular, cnpj: c.cnpj, valido_ate: c.validoAte.toISOString() }];
  }

  if (!(await nivel('faturamento')).includes('M')) return [403, { erro: 'seu perfil não emite nota' }];
  const emp = await empresaDe(String(corpo.empresa || ''));
  if (!emp) return [400, { erro: 'empresa não encontrada' }];
  const ambiente = corpo.ambiente === 'producao' ? 'producao' : 'restrita';
  const base = N.URLS[ambiente];

  if (acao === 'reservar') {
    const serie = so(corpo.serie);
    if (!serie) return [400, { erro: 'série não informada' }];
    const n = await S.rpc('proximo_dps', { p_empresa: emp.id, p_serie: serie + ':' + ambiente, p_minimo: Number(corpo.minimo) || 1 });
    return [200, { ok: true, numero: Number(n) }];
  }

  const cert = await certDe(emp.id);

  if (acao === 'testar') {
    /* GET numa DPS que não existe: certificado aceito → 404; recusado →
       403 do IIS ou falha de TLS. */
    const idFicticio = '3303302' + '2' + so(emp.cnpj).padStart(14, '0') + '00999' + '999999999999999';
    const r = await sefin(base + '/dps/' + idFicticio, 'GET', undefined, cert);
    return [200, { ok: r.status > 0 && r.status !== 401 && r.status !== 403 && r.status < 500,
      status: r.status, via: r.via, resposta: String(r.texto || '').slice(0, 600), ambiente: ambiente, url: base,
      certificado: { titular: cert.titular, cnpj: cert.cnpj, valido_ate: cert.validoAte } }];
  }

  if (acao === 'emitir') {
    let dps = String(corpo.dps_xml || '');
    let conf = N.conferirDps(dps, { cnpjEmpresa: so(emp.cnpj), ambiente: ambiente, cnpjCert: cert.cnpj });
    if (conf.erros.length) return [400, { erro: 'DPS recusada antes do envio: ' + conf.erros.join('; ') }];
    let assinada, r, json = null;
    const pulados = [];
    /* v324: até 3 voltas. Uma volta a mais só acontece quando o NÚMERO
       da DPS já foi usado por outra nota (emitida direto no portal, fora
       do sistema): aí acha o próximo livre e manda de novo. */
    for (let volta = 0; volta < 3; volta++) {
      assinada = N.assinar(dps, 'infDPS', cert.chavePem, cert.certB64);
      r = await sefin(base + '/nfse', 'POST', { dpsXmlGZipB64: N.gzipB64(assinada) }, cert);
      json = null;
      try { json = JSON.parse(r.texto); } catch (_e) { json = { bruto: String(r.texto || '').slice(0, 2000) }; }
      if (r.status >= 200 && r.status < 300 && json && json.chaveAcesso) break;
      /* Resposta perdida ou DPS já processada: pergunta à Sefin antes de
         dar como erro, senão a nota existe lá e sairia de novo.
         v324: MAS SÓ ACEITA SE A NOTA ACHADA FOR ESTA. Antes qualquer
         nota com o mesmo número de DPS era tomada como "a nossa" — e uma
         nota de outro cliente, emitida no portal em novembro, entrou
         como faturamento de outro projeto (NF 92 e 93 da HJM CE). */
      let colisao = false;
      try {
        const q = await sefin(base + '/dps/' + conf.id.replace(/^DPS/, ''), 'GET', undefined, cert);
        const qj = JSON.parse(q.texto || '{}');
        if (q.status === 200 && qj && qj.chaveAcesso) {
          const c2 = await sefin(base + '/nfse/' + qj.chaveAcesso, 'GET', undefined, cert);
          const cj = JSON.parse(c2.texto || '{}');
          const xmlAchado = cj.nfseXmlGZipB64 ? N.deGzipB64(cj.nfseXmlGZipB64) : '';
          if (xmlAchado && mesmaDps(dps, xmlAchado)) {
            json = { chaveAcesso: qj.chaveAcesso, idDps: conf.id, nfseXmlGZipB64: cj.nfseXmlGZipB64, recuperada: true, resposta_original: json };
            r.status = 200;
            break;
          }
          colisao = true;
        }
      } catch (_e) { /* fica com a resposta original */ }
      if (!colisao) break;
      /* Número ocupado por outra nota: procura o próximo livre. */
      pulados.push(conf.numero);
      const livre = await proximoLivre(Number(conf.numero) + 1, conf, base, cert, sefin);
      if (!livre) {
        json = { erros: [{ Codigo: 'ORB-NUM', Descricao: 'O número de DPS ' + conf.numero + ' (e os seguintes) já foi usado por notas emitidas fora do sistema. ' +
          'Ajuste o "próximo número da DPS" em Cadastros › Empresas para o número seguinte ao da última nota emitida no portal.' }] };
        r.status = 409;
        break;
      }
      const n = await S.rpc('proximo_dps', { p_empresa: emp.id, p_serie: conf.serie + ':' + ambiente, p_minimo: livre });
      dps = trocarNumero(dps, conf, Number(n));
      conf = N.conferirDps(dps, { cnpjEmpresa: so(emp.cnpj), ambiente: ambiente, cnpjCert: cert.cnpj });
      if (conf.erros.length) return [400, { erro: 'DPS recusada antes do envio: ' + conf.erros.join('; ') }];
    }
    const nfseXml = json && json.nfseXmlGZipB64 ? N.deGzipB64(json.nfseXmlGZipB64) : '';
    const numero = (nfseXml.match(/<nNFSe>(\d+)<\/nNFSe>/) || [])[1] || '';
    const autorizada = r.status >= 200 && r.status < 300 && !!(json && json.chaveAcesso);
    const semXml = Object.assign({}, json || {});
    if (semXml.nfseXmlGZipB64) semXml.nfseXmlGZipB64 = '(gravado em nfse_xml)';
    await S.gravar('nfse_emissoes', {
      empresa: emp.id, ambiente: ambiente, id_dps: conf.id, situacao: autorizada ? 'autorizada' : 'rejeitada',
      chave: (json && json.chaveAcesso) || null, numero_nfse: numero || null,
      referencia: String(corpo.referencia || '') || null,
      dps_xml: assinada, nfse_xml: nfseXml || null, resposta: { status: r.status, via: r.via, corpo: semXml },
      criado_por: quem.nome
    });
    if (!autorizada) {
      const erros = (json && (json.erros || json.Erros)) || [];
      return [200, { ok: false, status: r.status, via: r.via,
        erros: Array.isArray(erros) ? erros.map(function (x) { return { codigo: x.Codigo || x.codigo, descricao: x.Descricao || x.descricao, complemento: x.Complemento || x.complemento }; }) : [],
        resposta: semXml }];
    }
    return [200, { ok: true, chave: json.chaveAcesso, numero: numero, id_dps: json.idDps || conf.id, numeros_pulados: pulados,
      nfse_xml: nfseXml, alertas: json.alertas || [], via: r.via, ambiente: ambiente }];
  }

  /* v272: DANFSe OFICIAL (o PDF que o portal nacional gera), para
     anexar à nota no lugar do espelho montado pelo sistema. */
  if (acao === 'danfse') {
    const chave = so(corpo.chave);
    if (chave.length !== 50) return [400, { erro: 'chave de acesso tem 50 dígitos' }];
    const adn = (deps && deps.chamarAdn) || chamarAdn;
    const r = await adn(N.URLS_ADN[ambiente] + '/danfse/' + chave, cert);
    const ehPdf = r.corpo && r.corpo.slice(0, 4).toString('latin1') === '%PDF';
    if (r.status === 200 && ehPdf) return [200, { ok: true, pdf_b64: r.corpo.toString('base64'), tamanho: r.corpo.length }];
    return [200, { ok: false, status: r.status,
      erro: r.status === 404 ? 'o portal nacional ainda não tem o DANFSe desta nota (tente de novo em alguns minutos)'
        : 'o portal nacional não devolveu o PDF (HTTP ' + r.status + ') — ele costuma ficar fora do ar; tente mais tarde',
      resposta: String(r.corpo ? r.corpo.slice(0, 400).toString('utf8') : '') }];
  }

  /* v329: DOWNLOAD EM LOTE. A distribuição do ADN entrega, por NSU, até
     50 documentos de cada vez (NFS-e emitidas, recebidas e os eventos de
     cancelamento/substituição), com o certificado da empresa. O portal
     web não tem lote e pede captcha nota a nota; isto é o caminho
     oficial para baixar tudo. Só lê — não emite nem altera nada. */
  if (acao === 'distribuicao') {
    if (!(await nivel('faturamento')).includes('V')) return [403, { erro: 'seu perfil não vê a emissão de notas' }];
    const nsu = Math.max(0, Math.floor(Number(corpo.nsu) || 0));
    const adn = (deps && deps.chamarAdn) || chamarAdn;
    const url = N.URLS_ADN[ambiente] + '/contribuintes/DFe/' + nsu + '?cnpjConsulta=' + so(emp.cnpj) + '&lote=true';
    const r = await adn(url, cert);
    const texto = r.corpo ? r.corpo.toString('utf8') : '';
    let json = null;
    try { json = texto ? JSON.parse(texto) : {}; } catch (_e) { json = null; }
    /* As chaves vêm com inicial maiúscula na documentação e minúscula
       em alguns retornos: lê das duas formas. */
    const campo = (o, k) => o == null ? undefined : (o[k] !== undefined ? o[k] : o[k.charAt(0).toLowerCase() + k.slice(1)]);
    if (r.status === 404 || (json && /NENHUM/i.test(String(campo(json, 'StatusProcessamento') || '')))) {
      return [200, { ok: true, documentos: [], fim: true, status: r.status }];
    }
    if (r.status !== 200 || !json) {
      return [200, { ok: false, status: r.status,
        erro: 'o Ambiente Nacional não respondeu à consulta (HTTP ' + r.status + ')' +
          (r.status === 429 ? ' — muitas consultas seguidas; espere um minuto e tente de novo' : ''),
        resposta: texto.slice(0, 600) }];
    }
    const erros = campo(json, 'Erros') || [];
    if (erros.length && !(campo(json, 'LoteDFe') || []).length) {
      return [200, { ok: false, status: r.status, erro: erros.map(function (e) {
        return (campo(e, 'Codigo') || '') + ' ' + (campo(e, 'Descricao') || ''); }).join('; ') }];
    }
    const docs = (campo(json, 'LoteDFe') || []).map(function (d) {
      let xml = '';
      try { xml = N.deGzipB64(campo(d, 'ArquivoXml') || ''); } catch (_e) { xml = ''; }
      return { nsu: Number(campo(d, 'NSU')) || 0, chave: String(campo(d, 'ChaveAcesso') || ''),
        tipo: String(campo(d, 'TipoDocumento') || ''), tipo_evento: campo(d, 'TipoEvento') || null,
        data: String(campo(d, 'DataHoraGeracao') || ''), xml: xml };
    });
    return [200, { ok: true, documentos: docs, fim: docs.length < 50 }];
  }

  if (acao === 'consultar') {
    const chave = so(corpo.chave);
    if (chave.length !== 50) return [400, { erro: 'chave de acesso tem 50 dígitos' }];
    const r = await sefin(base + '/nfse/' + chave, 'GET', undefined, cert);
    let json = null;
    try { json = JSON.parse(r.texto); } catch (_e) { json = { bruto: String(r.texto || '').slice(0, 2000) }; }
    return [200, { ok: r.status === 200, status: r.status,
      nfse_xml: json && json.nfseXmlGZipB64 ? N.deGzipB64(json.nfseXmlGZipB64) : '', resposta: json }];
  }

  if (acao === 'cancelar') {
    const chave = so(corpo.chave);
    const xMotivo = String(corpo.motivo || '').trim();
    if (chave.length !== 50) return [400, { erro: 'chave de acesso tem 50 dígitos' }];
    if (xMotivo.length < 15) return [400, { erro: 'descreva o motivo com pelo menos 15 caracteres' }];
    const ev = N.montarCancelamento({ chave: chave, cnpj: so(emp.cnpj), ambiente: ambiente,
      cMotivo: String(corpo.motivo_codigo || '1'), xMotivo: xMotivo, dh: dhAgora() });
    const assinado = N.assinar(ev, 'infPedReg', cert.chavePem, cert.certB64);
    const r = await sefin(base + '/nfse/' + chave + '/eventos', 'POST', { pedidoRegistroEventoXmlGZipB64: N.gzipB64(assinado) }, cert);
    let json = null;
    try { json = JSON.parse(r.texto); } catch (_e) { json = { bruto: String(r.texto || '').slice(0, 2000) }; }
    const ok = r.status >= 200 && r.status < 300;
    await S.gravar('nfse_emissoes', { empresa: emp.id, ambiente: ambiente, id_dps: 'PRE' + chave + '101101',
      situacao: ok ? 'cancelada' : 'cancelamento_recusado', chave: chave, resposta: { status: r.status, corpo: json }, criado_por: quem.nome });
    return [200, { ok: ok, status: r.status, resposta: json }];
  }

  return [400, { erro: 'ação desconhecida: ' + acao }];
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ erro: 'use POST' })); }
  const env = { url: process.env.SUPABASE_URL || '', anon: process.env.SUPABASE_ANON_KEY || '',
    servico: process.env.SUPABASE_SERVICE_ROLE_KEY || '' };
  const faltam = [['SUPABASE_URL', env.url], ['SUPABASE_ANON_KEY', env.anon], ['SUPABASE_SERVICE_ROLE_KEY', env.servico]]
    .filter(function (x) { return !x[1]; }).map(function (x) { return x[0]; });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (faltam.length) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ erro: 'faltam variáveis de ambiente no Vercel: ' + faltam.join(', ') +
      ' — veja PUBLICAR-NFSE-NACIONAL.md', configuracao: true }));
  }
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) { res.statusCode = 401; return res.end(JSON.stringify({ erro: 'sem credencial' })); }
  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch (_e) { corpo = {}; } }
  try {
    const [status, resposta] = await tratar(corpo || {}, token, env);
    res.statusCode = status;
    res.end(JSON.stringify(resposta));
  } catch (e) {
    res.statusCode = 500;
    res.end(JSON.stringify({ erro: String((e && e.message) || e) }));
  }
}

module.exports = handler;
module.exports.tratar = tratar;
module.exports.chamarSefin = chamarSefin;
module.exports.config = { maxDuration: 60 };
