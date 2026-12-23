const fs = require('fs');
const vm = require('vm');
const path = __dirname + '/js';

const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext('var window = this;', sandbox);

function carregar(nome) {
  const codigo = fs.readFileSync(path + '/' + nome, 'utf8');
  vm.runInContext(codigo, sandbox, { filename: nome });
}

// window precisa existir antes de qualquer script
carregar('util.js');
carregar('dre-gerencial.js');
carregar('dados.js');
carregar('store.js');
carregar('rps-barueri.js');
carregar('qrcode.js');
carregar('ofx.js');
/* nfse.js só precisa de DOMParser DENTRO do \`ler\`; carregar o
   arquivo aqui dá acesso às regras puras dele, como a separação
   das contribuições sociais, sem precisar de navegador. */
carregar('nfse.js');
carregar('nfe.js');

const S = sandbox.window.ERP.store;
const D = sandbox.window.ERP.dados;
S.init();
S.setUsuario('u5');
const st = S.st;
const m = o => Object.assign({}, o, o.extra || {});
const centro = m({"id":"pj74902","nome":"HNSC - LOCAÇÃO DE EQUIPAMENTOS MÉDICOS","curto":"HNSC - LOCAÇÃO DE EQUIPA","ativo":true,"uf":null,"cnpj":null,"tipo":"projeto","extra":{"aliases":[],"codigo_ibge":null,"perfil_nfse":null,"itens_locacao":[],"tarifas_laudo":{},"impostos_desde":"2026-01","codigo_hospital":null,"sem_faturamento":false,"sem_produtividade":false,"documento_cobranca":null,"compoe_faturamento_de":null},"cidade":null,"codigo":"","cliente":"cl13","empresa":"emp1","unidade":"","impostos":{},"prazo_dias":30,"prev_repasse":0,"retencao_pct":0,"tipo_servico":"locacao","produtividade":false,"codigo_hospital":null,"prev_faturamento":0,"grupo_faturamento":null});
delete centro.extra; D.centros.push(centro);
const pvs = [
 {"id":"pv140117","centro":"pj74902","status":"estimada","competencia":"2026-06","faturamento":0,"produtividade":0,"tipo":"projeto"},
 {"id":"pv75199","centro":"pj74902","status":"confirmada_prod","competencia":"2026-09","faturamento":104688.02,"produtividade":0,"tipo":"projeto","confirmado_em":"2026-11-17","autorizado_em":"2026-11-17","liberado_em":"2026-11-17"},
 {"id":"pv140125","centro":"pj74902","status":"confirmada_prod","competencia":"2026-10","faturamento":104688.02,"produtividade":0,"tipo":"projeto","confirmado_em":"2026-12-08","autorizado_em":"2026-12-08","liberado_em":"2026-12-08"},
 {"id":"pv258361","centro":"pj74902","status":"confirmada_prod","competencia":"2026-11","faturamento":106182.37,"produtividade":0,"tipo":"projeto","confirmado_em":"2026-12-18","autorizado_em":"2026-12-18","liberado_em":"2026-12-18"}];
pvs.forEach(p => st.previsoes.push(p));
st.receber.push({"id":"cr302313","conta":"1.01","nf_padrao":"nacional","serie":"","baixas":[],"centro":"pj74902","numero":"196","origem":"nota","status":"faturado","cliente":null,"emissao":"2026-10-06","empresa":"emp1","conferir":null,"competencia":"2026-08","retencoes":[],"substitui":[],"vencimento":"2026-09-30","cliente_doc":"61699567009300","valor_bruto":102490.44,"cliente_nome":"SPDM","valor_retido":8045.5,"valor_liquido":94444.94,"glosa_prevista":0,"rateio_centros":[],"valor_recebido":0,"grupo_faturamento":null});
for (const f of [{ competencia: '2026-08' }, { competencia: '2026-08', centro: 'pj74902' }, {}]) {
  const sf = S.statusFaturamento(f).filter(l => l.centro === 'pj74902' || (l.especialidades || []).some(e => e.centro === 'pj74902'));
  console.log(JSON.stringify(f), JSON.stringify(sf.map(l => ({ comp: l.competencia, st: l.status, b: l.faturado_bruto, n: l.notas, dias: l.dias }))));
}
st.receber = st.receber.filter(r => r.id !== 'cr302313');
console.log('sem nota', JSON.stringify(S.statusFaturamento({ competencia: '2026-08' }).filter(l => l.centro === 'pj74902').map(l => ({ st: l.status, dias: l.dias }))));
