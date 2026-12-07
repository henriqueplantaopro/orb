// ERP Dom Pedro — emissão de NFS-e pelo Emissor Nacional (Sefin Nacional)
//
// POR QUE ISTO VIVE NO SERVIDOR: a Sefin só aceita a DPS assinada com
// o certificado A1 da empresa, e só conversa com quem se apresenta com
// esse mesmo certificado (TLS mútuo). O certificado não pode ir para o
// navegador — quem o tem emite nota em nome da empresa. Ele fica aqui,
// cifrado no banco, e a chave que o decifra é derivada da chave de
// serviço do Supabase, que só existe neste ambiente.
//
// O navegador MONTA a DPS (js/dps-nacional.js) e pede. Esta função:
//   1. confere quem pede (sessão + matriz de acesso);
//   2. confere a DPS (CNPJ do prestador = empresa = certificado;
//      ambiente; número reservado);
//   3. assina (XMLDSig, RSA-SHA256, C14N), compacta e envia;
//   4. grava a trilha em nfse_emissoes e devolve a nota.
//
// Ações (POST JSON, campo "acao"):
//   status       — quais empresas têm certificado e até quando vale
//   certificado  — guarda o .pfx (base64) e a senha, cifrados
//   remover      — apaga o certificado da empresa
//   testar       — abre conexão com a Sefin usando o certificado
//   reservar     — devolve o próximo número de DPS da série
//   emitir       — assina e envia a DPS; devolve a NFS-e
//   consultar    — busca a NFS-e pela chave de acesso
//   cancelar     — pedido de cancelamento (evento 101101)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import forge from 'npm:node-forge@1.3.1';
import { createHash, createSign, createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Buffer } from 'node:buffer';

// ==== NÚCLEO (testado fora do Supabase pela prova-v248c) ====
const NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#';
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const URLS: Record<string, string> = {
  producao: 'https://sefin.nfse.gov.br/sefinNacional',
  restrita: 'https://sefin.producaorestrita.nfse.gov.br/sefinNacional'
};

/* Abre o .pfx. Devolve chave e certificado em PEM, o certificado sem
   cabeçalho (para o KeyInfo), o CNPJ gravado nele e a validade. */
function abrirPfx(pfxB64: string, senha: string) {
  const der = forge.util.decode64(pfxB64);
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), senha);
  } catch (_e) {
    throw new Error('não consegui abrir o certificado — confira a senha');
  }
  const kb = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ||
    p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [];
  if (!kb.length || !kb[0].key) throw new Error('o arquivo não traz a chave privada (é mesmo um A1 .pfx?)');
  const cbs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((b: any) => b.cert);
  if (!cbs.length) throw new Error('o arquivo não traz o certificado');
  // o certificado da empresa é o que casa com a chave (os outros são da cadeia)
  const chavePub = forge.pki.setRsaPublicKey(kb[0].key.n, kb[0].key.e);
  const doTitular = cbs.find((b: any) => b.cert.publicKey.n.equals(chavePub.n)) || cbs[0];
  const cert = doTitular.cert;
  const pemCert = forge.pki.certificateToPem(cert);
  const cadeia = cbs.filter((b: any) => b !== doTitular).map((b: any) => forge.pki.certificateToPem(b.cert)).join('');
  return {
    chavePem: forge.pki.privateKeyToPem(kb[0].key),
    certPem: pemCert, cadeiaPem: cadeia,
    certB64: pemCert.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''),
    cnpj: cnpjDoCertificado(cert),
    titular: (cert.subject.getField('CN') || {}).value || '',
    validoAte: cert.validity.notAfter as Date,
    validoDe: cert.validity.notBefore as Date
  };
}

/* CNPJ do e-CNPJ ICP-Brasil: OID 2.16.76.1.3.3 no SubjectAltName
   (otherName); na falta, o "NOME:CNPJ" do CN. */
function cnpjDoCertificado(cert: any): string {
  try {
    const ext = cert.extensions.find((e: any) => e.name === 'subjectAltName');
    if (ext) {
      const asn = forge.asn1.fromDer(ext.value);
      const varre = (no: any): string => {
        if (!no || !no.value) return '';
        if (Array.isArray(no.value)) {
          for (let i = 0; i < no.value.length; i++) {
            const f = no.value[i];
            if (f && f.type === forge.asn1.Type.OID && forge.asn1.derToOid(f.value) === '2.16.76.1.3.3') {
              const txt = JSON.stringify(no.value[i + 1] || '');
              const m = txt.match(/\d{14}/);
              if (m) return m[0];
            }
            const r = varre(f);
            if (r) return r;
          }
        }
        return '';
      };
      const achou = varre(asn);
      if (achou) return achou;
    }
  } catch (_e) { /* cai para o CN */ }
  const cn = String((cert.subject.getField('CN') || {}).value || '');
  const m = cn.match(/(\d{14})\s*$/) || cn.match(/(\d{14})/);
  return m ? m[1] : '';
}

/* Assina o elemento com Id (infDPS ou infPedReg). O XML vem do
   montador em forma canônica: sem declaração no meio, sem espaço entre
   tags, texto escapado só em &, < e >. O resumo é calculado sobre o
   elemento com o namespace do pai declarado nele — é o que a C14N
   inclusiva produz para um elemento que herda o xmlns padrão. */
function assinar(xml: string, tagAlvo: string, chavePem: string, certB64: string): string {
  const semDecl = xml.replace(/^\s*<\?xml[^>]*\?>/, '');
  const re = new RegExp('<' + tagAlvo + ' Id="([^"]+)">[\\s\\S]*?</' + tagAlvo + '>');
  const m = semDecl.match(re);
  if (!m) throw new Error('elemento ' + tagAlvo + ' com Id não encontrado');
  const ns = (semDecl.match(/^<[A-Za-z]+ xmlns="([^"]+)"/) || [])[1];
  if (!ns) throw new Error('namespace da raiz não encontrado');
  const canon = m[0].replace('<' + tagAlvo + ' Id=', '<' + tagAlvo + ' xmlns="' + ns + '" Id=');
  const digest = createHash('sha256').update(canon, 'utf8').digest('base64');
  const signedInfo =
    '<SignedInfo xmlns="' + NS_DSIG + '">' +
    '<CanonicalizationMethod Algorithm="' + C14N + '"></CanonicalizationMethod>' +
    '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod>' +
    '<Reference URI="#' + m[1] + '"><Transforms>' +
    '<Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform>' +
    '<Transform Algorithm="' + C14N + '"></Transform></Transforms>' +
    '<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod>' +
    '<DigestValue>' + digest + '</DigestValue></Reference></SignedInfo>';
  const valor = createSign('RSA-SHA256').update(signedInfo, 'utf8').sign(chavePem, 'base64');
  const assinatura = '<Signature xmlns="' + NS_DSIG + '">' + signedInfo.replace(' xmlns="' + NS_DSIG + '"', '') +
    '<SignatureValue>' + valor + '</SignatureValue>' +
    '<KeyInfo><X509Data><X509Certificate>' + certB64 + '</X509Certificate></X509Data></KeyInfo></Signature>';
  const fecha = '</' + tagAlvo + '>';
  const pos = semDecl.indexOf(fecha) + fecha.length;
  return '<?xml version="1.0" encoding="UTF-8"?>' + semDecl.slice(0, pos) + assinatura + semDecl.slice(pos);
}

const gzipB64 = (xml: string) => Buffer.from(gzipSync(Buffer.from(xml, 'utf8'))).toString('base64');
const deGzipB64 = (b64: string) => Buffer.from(gunzipSync(Buffer.from(b64, 'base64'))).toString('utf8');

/* Cofre: AES-256-GCM com chave derivada (HKDF) da chave de serviço. */
function chaveCofre(segredo: string) {
  return Buffer.from(hkdfSync('sha256', Buffer.from(segredo, 'utf8'), Buffer.from('erp-dompedro-nfse'), Buffer.from('certificado-a1'), 32));
}
function cifrar(texto: string, segredo: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chaveCofre(segredo), iv);
  const enc = Buffer.concat([c.update(Buffer.from(texto, 'utf8')), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}
function decifrar(pacote: string, segredo: string): string {
  const [iv, tagB, enc] = String(pacote).split('.');
  const d = createDecipheriv('aes-256-gcm', chaveCofre(segredo), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tagB, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}

/* Confere a DPS antes de assinar: quem assina responde pelo conteúdo. */
function conferirDps(xml: string, d: { cnpjEmpresa: string; ambiente: string; cnpjCert: string }) {
  const e: string[] = [];
  const pega = (t: string) => (xml.match(new RegExp('<' + t + '>([^<]*)</' + t + '>')) || [])[1] || '';
  const prest = (xml.match(/<prest>([\s\S]*?)<\/prest>/) || [])[1] || '';
  const cnpjPrest = (prest.match(/<CNPJ>(\d{14})<\/CNPJ>/) || [])[1] || '';
  if (!/^<\?xml[^>]*\?><DPS xmlns="http:\/\/www\.sped\.fazenda\.gov\.br\/nfse" versao="1\.01"><infDPS Id="DPS\d{42}">/.test(xml)) {
    e.push('a DPS não está no formato esperado (leiaute 1.01)');
  }
  if (cnpjPrest !== d.cnpjEmpresa) e.push('o CNPJ do prestador na DPS não é o da empresa');
  if (d.cnpjCert && d.cnpjCert.slice(0, 8) !== d.cnpjEmpresa.slice(0, 8)) {
    e.push('o certificado guardado é de outro CNPJ (' + d.cnpjCert + ')');
  }
  if (pega('tpAmb') !== (d.ambiente === 'producao' ? '1' : '2')) e.push('o ambiente da DPS não confere com o pedido');
  if (/<Signature/.test(xml)) e.push('a DPS já veio assinada');
  const id = (xml.match(/<infDPS Id="(DPS\d{42})">/) || [])[1] || '';
  const esperado = 'DPS' + pega('cLocEmi').padStart(7, '0') + '2' + cnpjPrest + pega('serie').padStart(5, '0') + pega('nDPS').padStart(15, '0');
  if (id && id !== esperado) e.push('o Id da DPS não confere com série e número');
  return { erros: e, id, serie: pega('serie'), numero: pega('nDPS') };
}

/* Pedido de cancelamento (evento 101101). cMotivo: 1 erro na emissão,
   2 serviço não prestado, 9 outros. */
function montarCancelamento(d: { chave: string; cnpj: string; ambiente: string; cMotivo: string; xMotivo: string; dh: string }) {
  const esc = (v: string) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">' +
    '<infPedReg Id="PRE' + d.chave + '101101">' +
    '<tpAmb>' + (d.ambiente === 'producao' ? '1' : '2') + '</tpAmb><verAplic>ORB-ERP-1.0</verAplic>' +
    '<dhEvento>' + d.dh + '</dhEvento><CNPJAutor>' + d.cnpj + '</CNPJAutor><chNFSe>' + d.chave + '</chNFSe>' +
    '<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>' + esc(d.cMotivo) + '</cMotivo><xMotivo>' + esc(d.xMotivo) + '</xMotivo></e101101>' +
    '</infPedReg></pedRegEvento>';
}
// ==== FIM NÚCLEO ====

/* TLS mútuo. O runtime do Supabase é Deno: o caminho nativo é o
   Deno.createHttpClient com o certificado do cliente. Se ele não
   existir nesta versão, cai para o https do Node. A resposta diz qual
   caminho foi usado — é o primeiro diagnóstico no "Testar conexão". */
async function chamarSefin(url: string, metodo: string, corpo: unknown, cert: { certPem: string; chavePem: string; cadeiaPem: string }) {
  const headers: Record<string, string> = { 'Accept': 'application/json' };
  const body = corpo === undefined ? undefined : JSON.stringify(corpo);
  if (body) headers['Content-Type'] = 'application/json';
  const D = (globalThis as any).Deno;
  let via = '';
  const tentativas: string[] = [];
  if (D && typeof D.createHttpClient === 'function') {
    for (const opcoes of [{ cert: cert.certPem + cert.cadeiaPem, key: cert.chavePem },
                          { certChain: cert.certPem + cert.cadeiaPem, privateKey: cert.chavePem }]) {
      try {
        const client = D.createHttpClient(opcoes);
        const r = await fetch(url, { method: metodo, headers, body, client } as any);
        const txt = await r.text();
        via = 'deno:' + Object.keys(opcoes)[0];
        try { client.close(); } catch (_e) { /* */ }
        return { status: r.status, texto: txt, via, tentativas };
      } catch (e) { tentativas.push(Object.keys(opcoes)[0] + ': ' + String((e as Error).message || e).slice(0, 300)); }
    }
  }
  const https = await import('node:https');
  const u = new URL(url);
  return await new Promise<{ status: number; texto: string; via: string; tentativas: string[] }>((ok, falha) => {
    const req = https.request({
      hostname: u.hostname, port: 443, path: u.pathname + u.search, method: metodo, headers,
      key: cert.chavePem, cert: cert.certPem + cert.cadeiaPem
    }, (res: any) => {
      const partes: Uint8Array[] = [];
      res.on('data', (c: Uint8Array) => partes.push(c));
      res.on('end', () => ok({ status: res.statusCode || 0, texto: Buffer.concat(partes).toString('utf8'), via: 'node:https', tentativas }));
    });
    req.on('error', (e: Error) => falha(new Error('conexão com a Sefin falhou: ' + e.message + (tentativas.length ? ' · antes: ' + tentativas.join(' | ') : ''))));
    req.setTimeout(60000, () => req.destroy(new Error('a Sefin não respondeu em 60 s')));
    if (body) req.write(body);
    req.end();
  });
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const responder = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const dhAgora = () => new Date(Date.now() - 60000 - 3 * 3600000).toISOString().slice(0, 19) + '-03:00';
const so = (v: unknown) => String(v ?? '').replace(/\D/g, '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const servico = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const autorizacao = req.headers.get('Authorization') || '';
    if (!autorizacao) return responder({ erro: 'sem credencial' }, 401);

    const comoUsuario = createClient(url, anon, { global: { headers: { Authorization: autorizacao } } });
    const { data: { user }, error: erroUser } = await comoUsuario.auth.getUser();
    if (erroUser || !user) return responder({ erro: 'sessão inválida' }, 401);
    const { data: quem } = await comoUsuario.from('usuarios').select('id, nome, perfil').eq('auth_id', user.id).maybeSingle();
    if (!quem) return responder({ erro: 'usuário não encontrado no sistema' }, 403);
    const nivel = async (modulo: string) => {
      const { data } = await comoUsuario.from('matriz_acesso').select('niveis')
        .eq('perfil', quem.perfil).eq('modulo', modulo).maybeSingle();
      return String((data && data.niveis) || '');
    };

    const corpo = await req.json().catch(() => ({}));
    const acao = String(corpo.acao || '');
    const admin = createClient(url, servico, { auth: { persistSession: false } });

    const empresaDe = async (id: string) => {
      const { data } = await admin.from('empresas').select('id, apelido, nome, cnpj, extra').eq('id', id).maybeSingle();
      return data;
    };
    const certDe = async (empresaId: string) => {
      const { data } = await admin.from('nfse_certificados').select('*').eq('empresa', empresaId).maybeSingle();
      if (!data) throw new Error('esta empresa não tem certificado guardado — Cadastros › Empresas › Certificado digital');
      const pfx = decifrar(data.pfx_cifrado, servico);
      const senha = decifrar(data.senha_cifrada, servico);
      return { ...abrirPfx(pfx, senha), registro: data };
    };

    if (acao === 'status') {
      if (!(await nivel('faturamento')).includes('V') && !(await nivel('administracao')).includes('V')) {
        return responder({ erro: 'seu perfil não vê a emissão de notas' }, 403);
      }
      const { data } = await admin.from('nfse_certificados').select('empresa, cnpj_certificado, titular, valido_ate, enviado_em, enviado_por');
      return responder({ ok: true, certificados: data || [] });
    }

    if (acao === 'certificado' || acao === 'remover') {
      if (!(await nivel('administracao')).includes('M')) return responder({ erro: 'só quem administra o sistema guarda certificado' }, 403);
      const emp = await empresaDe(String(corpo.empresa || ''));
      if (!emp) return responder({ erro: 'empresa não encontrada' }, 400);
      if (acao === 'remover') {
        await admin.from('nfse_certificados').delete().eq('empresa', emp.id);
        return responder({ ok: true });
      }
      const pfxB64 = String(corpo.pfx_b64 || '').replace(/^data:[^,]*,/, '');
      const senha = String(corpo.senha || '');
      if (!pfxB64) return responder({ erro: 'arquivo do certificado não veio' }, 400);
      const c = abrirPfx(pfxB64, senha);
      if (c.validoAte.getTime() < Date.now()) return responder({ erro: 'este certificado venceu em ' + c.validoAte.toISOString().slice(0, 10) }, 400);
      const cnpjEmp = so(emp.cnpj);
      if (c.cnpj && c.cnpj.slice(0, 8) !== cnpjEmp.slice(0, 8)) {
        return responder({ erro: 'o certificado é do CNPJ ' + c.cnpj + ', e a empresa é ' + cnpjEmp }, 400);
      }
      const { error } = await admin.from('nfse_certificados').upsert({
        empresa: emp.id, cnpj_certificado: c.cnpj || '', titular: c.titular,
        valido_ate: c.validoAte.toISOString(),
        pfx_cifrado: cifrar(pfxB64, servico), senha_cifrada: cifrar(senha, servico),
        enviado_em: new Date().toISOString(), enviado_por: quem.nome
      });
      if (error) return responder({ erro: error.message }, 500);
      return responder({ ok: true, titular: c.titular, cnpj: c.cnpj, valido_ate: c.validoAte.toISOString(),
        mesma_raiz: !!c.cnpj && c.cnpj !== cnpjEmp });
    }

    if (!(await nivel('faturamento')).includes('M')) return responder({ erro: 'seu perfil não emite nota' }, 403);
    const emp = await empresaDe(String(corpo.empresa || ''));
    if (!emp) return responder({ erro: 'empresa não encontrada' }, 400);
    const ambiente = corpo.ambiente === 'producao' ? 'producao' : 'restrita';
    const base = URLS[ambiente];

    if (acao === 'reservar') {
      const serie = so(corpo.serie);
      if (!serie) return responder({ erro: 'série não informada' }, 400);
      const { data, error } = await admin.rpc('proximo_dps', { p_empresa: emp.id, p_serie: serie + ':' + ambiente, p_minimo: Number(corpo.minimo) || 1 });
      if (error) return responder({ erro: error.message }, 500);
      return responder({ ok: true, numero: Number(data) });
    }

    const cert = await certDe(emp.id);

    if (acao === 'testar') {
      // HEAD/GET numa DPS que não existe: com o certificado aceito, a
      // Sefin responde 404; recusado, 401/403; sem conexão, erro.
      const idFicticio = '3303302' + '2' + so(emp.cnpj).padStart(14, '0') + '00999' + '999999999999999';
      const r = await chamarSefin(base + '/dps/' + idFicticio, 'GET', undefined, cert);
      return responder({ ok: r.status > 0 && r.status !== 401 && r.status !== 403 && r.status < 500,
        status: r.status, via: r.via, tentativas: r.tentativas, resposta: r.texto.slice(0, 600),
        certificado: { titular: cert.titular, cnpj: cert.cnpj, valido_ate: cert.validoAte } });
    }

    if (acao === 'emitir') {
      const dps = String(corpo.dps_xml || '');
      const conf = conferirDps(dps, { cnpjEmpresa: so(emp.cnpj), ambiente, cnpjCert: cert.cnpj });
      if (conf.erros.length) return responder({ erro: 'DPS recusada antes do envio: ' + conf.erros.join('; ') }, 400);
      const assinada = assinar(dps, 'infDPS', cert.chavePem, cert.certB64);
      const r = await chamarSefin(base + '/nfse', 'POST', { dpsXmlGZipB64: gzipB64(assinada) }, cert);
      let json: any = null;
      try { json = JSON.parse(r.texto); } catch (_e) { json = { bruto: r.texto.slice(0, 2000) }; }
      /* Resposta perdida ou DPS já processada (reenvio depois de queda
         de conexão): pergunta à Sefin pela DPS antes de dar como erro —
         senão a nota existe lá e o sistema a emitiria de novo. */
      if (!(r.status >= 200 && r.status < 300 && json && json.chaveAcesso)) {
        try {
          const q = await chamarSefin(base + '/dps/' + conf.id.replace(/^DPS/, ''), 'GET', undefined, cert);
          const qj = JSON.parse(q.texto || '{}');
          if (q.status === 200 && qj && qj.chaveAcesso) {
            const c2 = await chamarSefin(base + '/nfse/' + qj.chaveAcesso, 'GET', undefined, cert);
            const cj = JSON.parse(c2.texto || '{}');
            json = { chaveAcesso: qj.chaveAcesso, idDps: conf.id, nfseXmlGZipB64: cj.nfseXmlGZipB64, recuperada: true, resposta_original: json };
            r.status = 200;
          }
        } catch (_e) { /* fica com a resposta original */ }
      }
      const nfseXml = json && json.nfseXmlGZipB64 ? deGzipB64(json.nfseXmlGZipB64) : '';
      const numero = (nfseXml.match(/<nNFSe>(\d+)<\/nNFSe>/) || [])[1] || '';
      const autorizada = r.status >= 200 && r.status < 300 && !!(json && json.chaveAcesso);
      await admin.from('nfse_emissoes').insert({
        empresa: emp.id, ambiente, id_dps: conf.id, situacao: autorizada ? 'autorizada' : 'rejeitada',
        chave: json && json.chaveAcesso || null, numero_nfse: numero || null,
        referencia: String(corpo.referencia || '') || null,
        dps_xml: assinada, nfse_xml: nfseXml || null, resposta: { status: r.status, via: r.via, corpo: json && !json.nfseXmlGZipB64 ? json : { ...json, nfseXmlGZipB64: '(gravado em nfse_xml)' } },
        criado_por: quem.nome
      });
      if (!autorizada) {
        const erros = (json && (json.erros || json.Erros)) || [];
        return responder({ ok: false, status: r.status, via: r.via,
          erros: Array.isArray(erros) ? erros.map((x: any) => ({ codigo: x.Codigo || x.codigo, descricao: x.Descricao || x.descricao, complemento: x.Complemento || x.complemento })) : [],
          resposta: json });
      }
      return responder({ ok: true, chave: json.chaveAcesso, numero, id_dps: json.idDps || conf.id,
        nfse_xml: nfseXml, alertas: json.alertas || [], via: r.via, ambiente });
    }

    if (acao === 'consultar') {
      const chave = so(corpo.chave);
      if (chave.length !== 50) return responder({ erro: 'chave de acesso tem 50 dígitos' }, 400);
      const r = await chamarSefin(base + '/nfse/' + chave, 'GET', undefined, cert);
      let json: any = null;
      try { json = JSON.parse(r.texto); } catch (_e) { json = { bruto: r.texto.slice(0, 2000) }; }
      return responder({ ok: r.status === 200, status: r.status,
        nfse_xml: json && json.nfseXmlGZipB64 ? deGzipB64(json.nfseXmlGZipB64) : '', resposta: json });
    }

    if (acao === 'cancelar') {
      const chave = so(corpo.chave);
      const cMotivo = String(corpo.motivo_codigo || '1');
      const xMotivo = String(corpo.motivo || '').trim();
      if (chave.length !== 50) return responder({ erro: 'chave de acesso tem 50 dígitos' }, 400);
      if (xMotivo.length < 15) return responder({ erro: 'descreva o motivo com pelo menos 15 caracteres' }, 400);
      const ev = montarCancelamento({ chave, cnpj: so(emp.cnpj), ambiente, cMotivo, xMotivo, dh: dhAgora() });
      const assinado = assinar(ev, 'infPedReg', cert.chavePem, cert.certB64);
      const r = await chamarSefin(base + '/nfse/' + chave + '/eventos', 'POST', { pedidoRegistroEventoXmlGZipB64: gzipB64(assinado) }, cert);
      let json: any = null;
      try { json = JSON.parse(r.texto); } catch (_e) { json = { bruto: r.texto.slice(0, 2000) }; }
      const ok = r.status >= 200 && r.status < 300;
      await admin.from('nfse_emissoes').insert({
        empresa: emp.id, ambiente, id_dps: 'PRE' + chave + '101101', situacao: ok ? 'cancelada' : 'cancelamento_recusado',
        chave, resposta: { status: r.status, corpo: json }, criado_por: quem.nome
      });
      return responder({ ok, status: r.status, resposta: json });
    }

    return responder({ erro: 'ação desconhecida: ' + acao }, 400);
  } catch (e) {
    return responder({ erro: String((e as Error).message || e) }, 500);
  }
});
