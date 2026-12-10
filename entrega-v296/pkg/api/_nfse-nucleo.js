/* ERP · api/_nfse-nucleo.js — núcleo da emissão de NFS-e nacional.

   Abre o .pfx, acha o CNPJ do e-CNPJ, assina a DPS e o cancelamento
   (XMLDSig, RSA-SHA256, C14N), compacta, cifra o certificado no cofre.
   Roda no servidor (função do Vercel, Node) — nunca no navegador.
   O arquivo começa com "_" para o Vercel NÃO publicá-lo como rota. */
'use strict';
const forge = require('node-forge');
const { createHash, createSign, createCipheriv, createDecipheriv, hkdfSync, randomBytes } = require('crypto');
const { gzipSync, gunzipSync } = require('zlib');

const NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#';
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
/* Endereços oficiais (gov.br › APIs produção restrita e produção):
   a restrita tem /API no caminho, a produção não. */
const URLS = {
  producao: 'https://sefin.nfse.gov.br/SefinNacional',
  restrita: 'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional'
};
/* v272: o ADN (Ambiente de Dados Nacional) entrega o DANFSe OFICIAL em
   PDF — GET /danfse/{chaveAcesso}, com o mesmo certificado. */
const URLS_ADN = {
  producao: 'https://adn.nfse.gov.br',
  restrita: 'https://adn.producaorestrita.nfse.gov.br'
};

/* Abre o .pfx. Devolve chave e certificado em PEM, o certificado sem
   cabeçalho (para o KeyInfo), o CNPJ gravado nele e a validade. */
function abrirPfx(pfxB64, senha) {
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
  const cbs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((b) => b.cert);
  if (!cbs.length) throw new Error('o arquivo não traz o certificado');
  // o certificado da empresa é o que casa com a chave (os outros são da cadeia)
  const chavePub = forge.pki.setRsaPublicKey(kb[0].key.n, kb[0].key.e);
  const doTitular = cbs.find((b) => b.cert.publicKey.n.equals(chavePub.n)) || cbs[0];
  const cert = doTitular.cert;
  const pemCert = forge.pki.certificateToPem(cert);
  const cadeia = cbs.filter((b) => b !== doTitular).map((b) => forge.pki.certificateToPem(b.cert)).join('');
  return {
    chavePem: forge.pki.privateKeyToPem(kb[0].key),
    certPem: pemCert, cadeiaPem: cadeia,
    certB64: pemCert.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''),
    cnpj: cnpjDoCertificado(cert),
    titular: (cert.subject.getField('CN') || {}).value || '',
    validoAte: cert.validity.notAfter,
    validoDe: cert.validity.notBefore
  };
}

/* CNPJ do e-CNPJ ICP-Brasil: OID 2.16.76.1.3.3 no SubjectAltName
   (otherName); na falta, o "NOME:CNPJ" do CN. */
function cnpjDoCertificado(cert) {
  try {
    const ext = cert.extensions.find((e) => e.name === 'subjectAltName');
    if (ext) {
      const asn = forge.asn1.fromDer(ext.value);
      const varre = (no) => {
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
function assinar(xml, tagAlvo, chavePem, certB64) {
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

const gzipB64 = (xml) => Buffer.from(gzipSync(Buffer.from(xml, 'utf8'))).toString('base64');
const deGzipB64 = (b64) => Buffer.from(gunzipSync(Buffer.from(b64, 'base64'))).toString('utf8');

/* Cofre: AES-256-GCM com chave derivada (HKDF) da chave de serviço. */
function chaveCofre(segredo) {
  return Buffer.from(hkdfSync('sha256', Buffer.from(segredo, 'utf8'), Buffer.from('erp-dompedro-nfse'), Buffer.from('certificado-a1'), 32));
}
function cifrar(texto, segredo) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chaveCofre(segredo), iv);
  const enc = Buffer.concat([c.update(Buffer.from(texto, 'utf8')), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}
function decifrar(pacote, segredo) {
  const [iv, tagB, enc] = String(pacote).split('.');
  const d = createDecipheriv('aes-256-gcm', chaveCofre(segredo), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tagB, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}

/* Confere a DPS antes de assinar: quem assina responde pelo conteúdo. */
function conferirDps(xml, d) {
  const e = [];
  const pega = (t) => (xml.match(new RegExp('<' + t + '>([^<]*)</' + t + '>')) || [])[1] || '';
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
function montarCancelamento(d) {
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">' +
    '<infPedReg Id="PRE' + d.chave + '101101">' +
    '<tpAmb>' + (d.ambiente === 'producao' ? '1' : '2') + '</tpAmb><verAplic>ORB-ERP-1.0</verAplic>' +
    '<dhEvento>' + d.dh + '</dhEvento><CNPJAutor>' + d.cnpj + '</CNPJAutor><chNFSe>' + d.chave + '</chNFSe>' +
    '<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>' + esc(d.cMotivo) + '</cMotivo><xMotivo>' + esc(d.xMotivo) + '</xMotivo></e101101>' +
    '</infPedReg></pedRegEvento>';
}

module.exports = { abrirPfx, cnpjDoCertificado, assinar, gzipB64, deGzipB64, cifrar, decifrar, conferirDps, montarCancelamento, URLS, URLS_ADN };
