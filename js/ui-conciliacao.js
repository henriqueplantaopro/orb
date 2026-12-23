/* ERP · ui-conciliacao.js — o extrato contra o sistema, em três grupos.

   VÍNCULOS CONCRETOS — o sistema tem certeza: pagamento que nós mesmos
   mandamos ao banco, ou regra já aprendida. Aprova em lote.
   VÍNCULOS POSSÍVEIS — há candidato, mas alguém precisa olhar.
   SEM VÍNCULO — não achou nada: lançar, buscar na mão ou ignorar.

   A régua é diferente nos dois lados. Na entrada, valor aproximado
   ajuda porque a lista de contas a receber é curta. Na saída, não:
   com centenas de títulos, valor parecido casa qualquer coisa — por
   isso a saída só entra por pagamento nosso, nome do favorecido ou
   REGRA aprendida ("toda saída para José Antonio é contabilidade"). */
window.ERP = window.ERP || {};

ERP.conciliacao = (function () {
  const U = ERP.util, D = ERP.dados, S = ERP.store;
  let aba = 'concretos';
  let sel = new Set();
  let abertaLinha = null;
  let filtroDir = 'todos';   // 'todos' | 'entrada' | 'saida'
  /* v262: DATA DO PAGAMENTO (vale em todas as abas de vínculo) e, na
     aba "Todos os lançamentos", situação e busca por texto/valor. */
  let filtroDe = '', filtroAte = '';
  let filtroSit = 'todos';   // 'todos' | 'conciliado' | 'nao_conciliado'
  let filtroBusca = '';
  /* v266: projeto em todas as abas; competência na de produtividade. */
  let filtroProj = '', filtroComp = '';

  function montar() {
    U.el('cn-arquivo').addEventListener('change', importar);
    /* A conta mostra de qual empresa ela é: com três CNPJs no mesmo
       ERP, "Santander" sozinho não diz qual. */
    opcoesContas();
    U.el('cn-banco').addEventListener('change', render);
    document.querySelectorAll('#cn-nav button').forEach(function (b) {
      b.addEventListener('click', function () { aba = this.dataset.cn; sel.clear(); render(); });
    });
  }

  /* As contas do seletor. Refeito quando o cadastro muda: conta nova
     cadastrada na Administração não aparecia aqui até recarregar a
     página — e o "mover para a conta certa" mudava para uma conta que
     o seletor nem tinha. */
  let assinaturaContas = '';
  function opcoesContas() {
    const ativas = D.bancos.filter(function (b) { return b.ativo !== false; });
    const ass = ativas.map(function (b) { return b.id + ':' + b.apelido + ':' + b.empresa; }).join('|');
    if (ass === assinaturaContas) return;
    const sel = U.el('cn-banco'), atual = sel.value;
    sel.innerHTML = ativas.map(function (b) {
      const e = D.empresaPor(b.empresa);
      return '<option value="' + b.id + '">' + U.esc(b.apelido) +
        (e ? ' · ' + U.esc(e.apelido) : '') + '</option>';
    }).join('');
    if (atual && ativas.some(function (b) { return b.id === atual; })) sel.value = atual;
    assinaturaContas = ass;
  }

  function importar(e) {
    const arq = e.target.files && e.target.files[0];
    if (!arq) return;
    const banco = U.val('cn-banco');
    const fr = new FileReader();
    fr.onload = function () {
      /* Lê os bytes e decodifica pela codificação que o próprio
         arquivo declara: Bradesco manda 1252, Itaú e Santander
         costumam mandar UTF-8, e ler tudo como 1252 embaralha os
         acentos do histórico. */
      const bytes = new Uint8Array(fr.result);
      const amostra = String.fromCharCode.apply(null, bytes.subarray(0, 2000));
      let enc = ERP.ofx.codificacao(amostra);
      /* O CABEÇALHO NEM SEMPRE DIZ A VERDADE: o Bradesco declara
         CHARSET:1252 e manda o arquivo em UTF-8 — "José" virava
         "JosÃ©". Se os bytes formam UTF-8 válido com acento, é UTF-8:
         um arquivo 1252 com acento quase nunca passa nessa leitura. */
      if (enc !== 'utf-8' && bytes.some(function (b) { return b > 0x7f; })) {
        try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); enc = 'utf-8'; } catch (err) { /* é 1252 mesmo */ }
      }
      let texto;
      try { texto = new TextDecoder(enc).decode(bytes); }
      catch (err) { texto = new TextDecoder('windows-1252').decode(bytes); }

      const lido = ERP.ofx.ler(texto);
      if (lido.erro) return ERP.app.aviso(lido.erro, 'erro');
      aplicar(banco, lido, arq.name);
    };
    fr.readAsArrayBuffer(arq);
  }

  function aplicar(banco, lido, nome, forcar) {
    const r = S.importarExtrato(banco, lido, nome);
    if (r.nao_cadastrada) {
      return ERP.app.modal({
        titulo: 'Conta do arquivo não cadastrada', fecharTxt: 'Cancelar',
        corpo: '<div class="aviso-linha erro">' + U.esc(r.erro) + '</div>',
        acoes: [{ txt: 'É desta conta — importar aqui', cls: 'btn-sm', fn: function () {
          ERP.app.fecharModal();
          aplicar(banco, Object.assign({}, lido, { importar_sem_conta: true }), nome, true);
        } }]
      });
    }
    /* Arquivo de outra conta: o sistema reconhece pelo BANKID/ACCTID e
       oferece trocar, em vez de misturar extrato de empresas
       diferentes. */
    if (r.divergente && !forcar) {
      return ERP.app.modal({
        titulo: 'Este extrato é de outra conta', fecharTxt: 'Cancelar',
        corpo: '<div class="aviso-linha erro">' + U.esc(r.erro) + '</div>',
        acoes: [
          { txt: 'Importar assim mesmo', cls: 'btn-sm', fn: function () {
            ERP.app.fecharModal();
            const forcado = Object.assign({}, lido, { conta: {} });
            aplicar(banco, forcado, nome, true);
          } },
          { txt: 'Usar a conta do arquivo', cls: 'btn-aprovar', fn: function () {
            U.el('cn-banco').value = r.conta_certa;
            ERP.app.fecharModal();
            aplicar(r.conta_certa, lido, nome, true);
          } }
        ]
      });
    }
    if (ERP.app.erroDoRetorno(r)) return;
    U.el('cn-arquivo').value = '';
    render();
    ERP.app.aviso(r.novos + ' lançamento(s) importado(s)' +
      (r.repetidos ? ', ' + r.repetidos + ' já estavam no sistema' : '') +
      (r.saldos_ignorados ? ', ' + r.saldos_ignorados + ' linha(s) de saldo ignorada(s) (não são movimento)' : '') +
      (r.futuros ? ', ' + r.futuros + ' agendamento(s) do banco ficaram de fora — data depois do dia em que o arquivo foi gerado (entram no extrato do dia em que acontecerem)' : '') +
      (r.previstos_banco ? ', ' + r.previstos_banco + ' pagamento(s) previsto(s) pelo banco para ' + U.fData(r.dia_previsto) +
        ' ficaram fora da conciliação (boleto, cartão, tarifa do dia da exportação) — o que sair de verdade entra pelo extrato do dia seguinte' : '') +
      (r.manuais_confirmadas ? ', ' + r.manuais_confirmadas + ' linha(s) incluída(s) à mão confirmada(s) pelo arquivo' : '') +
      ((r.duplicadas_provaveis || []).length ? '. Destas, ' + r.duplicadas_provaveis.length + ' vieram com o histórico escrito de outro jeito e NÃO entraram de novo (mesma data e valor): ' +
        r.duplicadas_provaveis.slice(0, 3).map(function (d) { return U.fData(d.data) + ' ' + U.brl(d.valor) + ' "' + d.memo + '" = "' + d.memo_sistema + '"'; }).join('; ') +
        (r.duplicadas_provaveis.length > 3 ? '…' : '') : '') +
      '. Saldo do extrato: ' + U.brl(lido.saldo.valor) + '.' +
      (lido.aviso_conta ? ' ' + lido.aviso_conta : ''),
      lido.aviso_conta ? 'erro' : 'ok');
  }

  /* v327: linhas que dizem "conciliado" sem pagamento por trás. */
  function blocoSemBaixa(banco) {
    const ls = S.conciliadasSemBaixa ? S.conciliadasSemBaixa(banco) : [];
    if (!ls.length) return '';
    const tot = ls.reduce(function (a, l) { return a + Math.abs(l.valor); }, 0);
    return '<div class="aviso-bloco erro" style="margin:6px 0 10px;padding:8px 10px;border:1px solid var(--erro,#c0392b);border-radius:6px">' +
      '<b>' + ls.length + ' linha(s) conciliada(s) sem pagamento no sistema — ' + U.brl(tot) + '</b>' +
      '<div class="sub" style="margin:2px 0 6px">O título a que elas apontam não existe mais ou não tem baixa: ' +
        'o lançamento se perdeu, e essa saída não aparece no contas pagas nem no DRE. Reabra para conciliar de novo.</div>' +
      '<table class="rel"><tbody>' + ls.map(function (l) {
        return '<tr><td class="mono">' + U.fData(l.data) + '</td><td style="width:100%"><div class="corta" title="' + U.esc(l.memo || '') + '">' +
          U.esc(l.memo || '') + '</div></td><td class="num">' + U.num(Math.abs(l.valor)) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (S.pode('pagar') ? '<button class="btn-sm" id="cn-reabrir-orfas" style="margin-top:6px">Reabrir para conciliar de novo</button>' : '') +
    '</div>';
  }

  function render() {
    opcoesContas();
    const banco = U.val('cn-banco');
    const g = S.classificarLinhas(banco);
    const prod = S.gruposProdutividade(banco);
    const res = S.resumoConciliacao(banco);

    document.querySelectorAll('#cn-nav button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.cn === aba);
      const n = { todos: S.lancamentosConciliacao ? S.linhasExtrato({ banco: banco }).length : 0,
                  concretos: g.concretos.length, possiveis: g.possiveis.length,
                  sem: g.sem.length, produtividade: prod.length,
                  regras: S.regras().length,
                  /* arquivos no período escolhido, de todas as contas */
                  feitos: S.conciliacoesPorArquivo(filtroFeitos()).grupos.length,
                  /* operações com um lado ainda pendente */
                  mutuos: (function () { const f = filtroMut(); return S.painelMutuos(f.de, f.ate).abertas; })() }[b.dataset.cn];
      const marca = b.querySelector('.contador');
      if (marca) marca.textContent = n;
    });

    U.el('cn-saida').innerHTML =
      '<div class="pr-confere">' +
        '<span>Lançamentos <b>' + res.total + '</b></span>' +
        '<span>Conciliados <b>' + res.conciliados + '</b></span>' +
        '<span>Pendentes <b class="' + (res.pendentes ? 'erro' : '') + '">' + res.pendentes + '</b></span>' +
        '<span>A explicar — entradas <b>' + U.brl(res.pendenteEntrada) + '</b></span>' +
        '<span>saídas <b>' + U.brl(res.pendenteSaida) + '</b></span>' +
      '</div>' + blocoExtratos(banco) +
      (banco ? '<div class="ap-acoes" style="margin:4px 0 8px"><button class="btn-sm" id="cn-incluir" title="Para quando o arquivo ' +
        'do banco não traz um lançamento que está no extrato em tela (ex.: aplicação automática do Invest Fácil)">' +
        'Incluir lançamento que o arquivo não trouxe</button></div>' : '') +
      blocoConferencia(banco) + blocoSemBaixa(banco) +
      (aba === 'todos'         ? telaTodos(banco) :
       aba === 'concretos'     ? telaConcretos(g.concretos) :
       aba === 'possiveis'     ? telaPossiveis(g.possiveis) :
       aba === 'sem'           ? telaSem(g.sem) :
       aba === 'produtividade' ? telaProdutividade(filtrarProd(prod), prod) :
       aba === 'regras'        ? telaRegras() :
       aba === 'mutuos'        ? telaMutuos() : telaFeitos());
    ligar();
    ligarDesfazer();
    if (aba === 'feitos') ligarFeitos();
    if (aba === 'mutuos') ligarMutuos();
  }

  /* Os arquivos importados nesta conta, com a saída para o caso do
     arquivo que entrou na conta errada: mover para a certa. */
  let extratosAbertos = false;
  function blocoExtratos(banco) {
    const es = S.extratosDaConta(banco);
    if (!es.length) return '';
    return '<details id="cn-extratos" style="margin:8px 0"' + (extratosAbertos ? ' open' : '') + '><summary class="sub" style="cursor:pointer">' +
      'Arquivos importados nesta conta (' + es.length + ')</summary>' +
      '<table class="rel"><thead><tr><th>Arquivo</th><th>Período</th><th class="num">Linhas</th>' +
      '<th class="num">Conciliadas</th><th class="num">Saldo do arquivo</th><th>Importado</th><th></th></tr></thead><tbody>' +
      es.map(function (x) {
        const e = x.extrato;
        const quando = e.criado_em ? new Date(e.criado_em) : null;
        return '<tr><td class="desc">' + U.esc(e.arquivo || '—') + '</td>' +
          '<td class="mono">' + (e.periodo_ini ? U.fData(e.periodo_ini) : '—') + ' a ' + (e.periodo_fim ? U.fData(e.periodo_fim) : '—') + '</td>' +
          '<td class="num">' + x.linhas + '</td><td class="num">' + x.conciliadas + '</td>' +
          '<td class="num">' + U.num(e.saldo || 0) + '</td>' +
          '<td class="sub">' + (quando && !isNaN(quando) ? U.fData(quando.toISOString().slice(0, 10)) : '') +
            (e.usuario ? ' · ' + U.esc(e.usuario) : '') + '</td>' +
          '<td class="acoes">' + (x.conciliadas ? '' :
            '<button class="btn-sm" data-cn-mover="' + e.id + '">Mover para outra conta</button>') + '</td></tr>';
      }).join('') + '</tbody></table></details>';
  }

  /* O OFX nem sempre traz tudo o que está no extrato em tela. */
  function incluirManual() {
    const banco = U.val('cn-banco');
    const b = D.banco(banco);
    if (!b) return ERP.app.aviso('Escolha a conta.', 'erro');
    ERP.app.modal({
      titulo: 'Incluir lançamento · ' + (b.apelido || b.nome),
      corpo: '<div class="ajuda">Use só para o que está no extrato do banco e o arquivo não trouxe. ' +
          'A linha fica marcada como incluída à mão; se um arquivo depois trouxer o mesmo lançamento (mesma data e valor), ' +
          'o arquivo confirma esta linha em vez de criar outra.</div>' +
        '<div class="row2"><div><label for="im-data">Data</label><input type="date" id="im-data" max="' + U.hoje() + '"></div>' +
        '<div><label for="im-sentido">Sentido</label><select id="im-sentido"><option value="">escolha…</option>' +
          '<option value="saida">Saída (débito)</option><option value="entrada">Entrada (crédito)</option></select></div></div>' +
        '<label for="im-valor">Valor</label><input id="im-valor" inputmode="decimal" placeholder="0,00">' +
        '<label for="im-memo">Histórico (como está no extrato)</label><input id="im-memo" placeholder="ex.: APLIC.INVEST FACIL">' +
        '<label for="im-motivo">Por que entra à mão</label><input id="im-motivo" placeholder="ex.: não veio no OFX do Bradesco">',
      acoes: [{ txt: 'Incluir', cls: 'btn-aprovar', fn: function () {
        const r = S.incluirLinhaManual(banco, { data: U.val('im-data'), sentido: U.val('im-sentido'), valor: U.val('im-valor'),
          memo: U.val('im-memo'), motivo: U.val('im-motivo') });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); aba = 'sem'; render(); ERP.app.atualizarContadores();
        ERP.app.aviso('Lançamento incluído. Agora classifique-o (ex.: Aplicação).', 'ok');
      } }]
    });
  }

  function moverExtratoTela(id) {
    const atual = U.val('cn-banco');
    const contas = D.bancos.filter(function (b) { return b.ativo !== false && b.id !== atual; });
    const nomeEmp = e => (D.empresaPor(e) || {}).apelido || e || '';
    ERP.app.modal({
      titulo: 'Mover o arquivo para a conta certa',
      corpo: '<div class="ajuda">As linhas deste arquivo e o saldo dele saem desta conta e vão para a escolhida. ' +
        'Linhas de saldo (ex.: "SALDO ANTERIOR" do Itaú) ficam ignoradas na mudança.</div>' +
        '<label for="mv-conta">Conta certa</label><select id="mv-conta"><option value="">escolha…</option>' +
        contas.map(function (b) {
          return '<option value="' + b.id + '">' + U.esc(b.apelido) + ' · ' + U.esc(nomeEmp(b.empresa)) + '</option>';
        }).join('') + '</select>',
      acoes: [{ txt: 'Mover', cls: 'btn-aprovar', fn: function () {
        const destino = U.val('mv-conta');
        const r = S.moverExtrato(id, destino);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        opcoesContas();
        U.el('cn-banco').value = destino;
        render();
        ERP.app.aviso(r.movidas + ' linha(s) movida(s)' + (r.saldos ? ' (' + r.saldos + ' de saldo, ignoradas)' : '') +
          (r.ignoradas_duplicadas ? '; ' + r.ignoradas_duplicadas + ' já estavam na conta certa' : '') +
          '. A tela agora mostra a conta certa.', 'ok');
      } }]
    });
  }

  /* ── conferência: o que ficou torto na conciliação ──────
     Aparece só quando há algo: duas linhas do extrato no MESMO
     pagamento (as duas faturas iguais da Claro — a segunda ficou com
     o título aberto) e linha conciliada com valor diferente do
     pagamento (boleto com juros baixado pelo valor da nota). */
  function blocoConferencia(banco) {
    const c = S.conferenciaConciliacao(banco);
    if (!c.dobradas.length && !c.diferencas.length) return '';
    return '<div class="card" style="border-left:3px solid var(--erro, #b42318);margin:10px 0;padding:10px 14px">' +
      '<b>Conferência da conciliação</b>' +
      c.dobradas.map(function (d) {
        return d.sobra.map(function (l) {
          return '<div class="resumo-linha"><span>' + U.esc(d.credor) + ': as linhas de ' +
            d.linhas.map(function (x) { return U.fData(x.data) + ' (' + U.brl(Math.abs(x.valor)) + ')'; }).join(' e ') +
            ' estão no MESMO pagamento — uma saída do banco ficou sem título.</span>' +
            '<span class="v"><button class="btn-sm btn-aprovar" data-cf-desfaz="' + l.id + '">Liberar a linha de ' +
            U.fData(l.data) + '</button></span></div>';
        }).join('');
      }).join('') +
      c.diferencas.map(function (d) {
        return '<div class="resumo-linha"><span>' + U.esc(d.credor) + ' · ' + U.fData(d.linha.data) + ': extrato ' +
          U.brl(d.extrato) + ', pagamento ' + U.brl(d.pago) + ' — diferença de ' + U.brl(d.diferenca) + '.</span>' +
          '<span class="v">' + (d.diferenca > 0
            ? '<button class="btn-sm btn-aprovar" data-cf-juros="' + d.linha.id + '" data-dif="' + d.diferenca +
              '" data-pago="' + d.pago + '">Lançar como juros/multa</button>'
            : '<button class="btn-sm btn-aprovar" data-cf-acerto="' + d.linha.id + '|quitacao|' + d.diferenca + '">' +
              'Confirmar diferença e quitar</button>') +
            /* v268: nos dois sentidos, dá para o título passar a valer o
               que saiu do banco. */
            '<button class="btn-sm" data-cf-acerto="' + d.linha.id + '|valor|' + d.diferenca + '">' +
              'Atualizar valor do título</button>' + '</span></div>';
      }).join('') +
      '</div>';
  }

  /* Transferência: nem receita nem despesa. Para conta da MESMA
     empresa é transferência entre contas (o dinheiro só mudou de
     banco); para conta de OUTRA empresa do grupo é mútuo — quem
     mandou vira credora. A conta escolhida decide qual é (v199). */
  /* v293: APORTE e RETIRADA DE SÓCIO. Dinheiro do sócio entrando na
     empresa (aporte) ou saindo para ele (retirada) não é receita nem
     despesa da operação: vai para a natureza 10 — Aportes e retiradas,
     que o DRE trata como não operacional. */
  const botaoSocio = l => '<button class="btn-sm" data-cn-socio="' + l.id + '" title="' +
    (l.entrada > 0 ? 'Dinheiro do sócio entrando na empresa' : 'Dinheiro saindo da empresa para o sócio') + '">' +
    (l.entrada > 0 ? 'Aporte de sócio' : 'Retirada de sócio') + '</button>';
  function socio(id) {
    const l = S.linhasExtrato({}).find(function (x) { return x.id === id; });
    if (!l) return;
    const entrada = l.entrada > 0;
    const socios = D.credores.filter(function (c) { return c.tipo === 'socio' && c.ativo !== false; });
    ERP.app.modal({
      titulo: (entrada ? 'Aporte de sócio' : 'Retirada de sócio') + ' · ' + U.brl(Math.abs(l.valor)),
      corpo:
        '<div class="resumo-linha"><span>Histórico</span><span class="v">' + U.esc(l.memo) + '</span></div>' +
        '<div class="ajuda">' + (entrada
          ? 'Dinheiro do sócio <b>entrando</b> na empresa. Não é receita: vai para a natureza 10.02 — Aportes de sócios.'
          : 'Dinheiro <b>saindo</b> da empresa para o sócio. Não é despesa: vai para a natureza 10.01 — Retiradas de sócios.') +
          ' Nasce ' + (entrada ? 'recebido' : 'pago') + ' na data do extrato e entra no fluxo realizado.</div>' +
        '<label for="sc-socio">Sócio *</label><select id="sc-socio"><option value="">escolha…</option>' +
          socios.map(function (c) { return '<option value="' + c.id + '">' + U.esc(c.nome) + '</option>'; }).join('') +
          '<option value="__novo">outro (digitar o nome)</option></select>' +
        '<div id="sc-novo-box" style="display:none"><label for="sc-nome">Nome do sócio *</label><input id="sc-nome" value="' +
          U.esc((S.nomeDaLinha(l) || '').slice(0, 60)) + '"></div>' +
        '<label for="sc-obs">Observação (opcional)</label><input id="sc-obs">',
      aoAbrir: function () {
        U.el('sc-socio').addEventListener('change', function () {
          U.el('sc-novo-box').style.display = this.value === '__novo' ? '' : 'none';
        });
      },
      acoes: [{ txt: 'Lançar e conciliar', cls: 'btn-aprovar', fn: function () {
        const v = U.val('sc-socio');
        const r = S.lancarSocioDoExtrato(id, {
          socio: v && v !== '__novo' ? v : null,
          nome: v === '__novo' ? U.val('sc-nome') : '',
          obs: U.val('sc-obs')
        });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); abertaLinha = null; render();
        ERP.app.aviso((entrada ? 'Aporte' : 'Retirada') + ' de sócio lançado e conciliado.', 'ok');
      } }]
    });
  }
  function mutuo(id) {
    const l = S.linhasExtrato({}).find(function (x) { return x.id === id; });
    if (!l) return;
    const minha = S.empresaDaConta(l.banco);
    const ativas = D.bancos.filter(function (b) { return b.ativo !== false && b.empresa && b.id !== l.banco; });
    const mesma = ativas.filter(function (b) { return b.empresa === minha; });
    const outras = ativas.filter(function (b) { return b.empresa !== minha; });
    if (!ativas.length) {
      return ERP.app.aviso('Não há outra conta cadastrada em Administração › Contas bancárias.', 'erro');
    }
    const entrada = l.valor > 0 || l.entrada > 0;
    const nomeEmp = e => (D.empresaPor(e) || {}).apelido || e;
    const opc = b => '<option value="' + b.id + '">' + U.esc(nomeEmp(b.empresa)) + ' — ' + U.esc(b.apelido || b.nome) + '</option>';
    ERP.app.modal({
      titulo: 'Transferência / mútuo · ' + U.brl(Math.abs(l.valor)),
      corpo: '<div class="ajuda">Dinheiro que ' + (entrada ? '<b>entrou</b> nesta conta vindo de' : '<b>saiu</b> desta conta para') +
          ' outra conta do grupo. Não é receita nem despesa. Se a outra conta é da ' + U.esc(nomeEmp(minha)) +
          ', é <b>transferência entre contas</b>; se é de outra empresa, é <b>mútuo</b>.</div>' +
        '<label for="mt-conta">' + (entrada ? 'Veio da conta' : 'Foi para a conta') + '</label>' +
        '<select id="mt-conta"><option value="">escolha…</option>' +
          (mesma.length ? '<optgroup label="Mesma empresa — transferência entre contas">' + mesma.map(opc).join('') + '</optgroup>' : '') +
          (outras.length ? '<optgroup label="Outra empresa — mútuo">' + outras.map(opc).join('') + '</optgroup>' : '') +
        '</select>' +
        '<div class="ajuda" id="mt-efeito"></div>' +
        '<label for="mt-obs">Observação (opcional)</label><input id="mt-obs">',
      acoes: [{ txt: 'Conciliar', cls: 'btn-pagar', fn: function () {
        const r = S.conciliarMutuo(id, { conta: U.val('mt-conta'), obs: U.val('mt-obs') });
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); abertaLinha = null; render();
        const t = r.transferencia;
        ERP.app.aviso(r.propria
          ? (r.outro_lado ? 'Outro lado da transferência amarrado' : 'Transferência entre contas registrada') + ': ' +
            U.brl(t.valor) + ' · ' + t.origem_nome + ' → ' + t.destino_nome + '.'
          : (r.outro_lado ? 'Outro lado do mútuo amarrado' : 'Mútuo registrado') + ': ' +
            t.mutuo.devedora_nome + ' deve ' + U.brl(t.valor) + ' à ' + t.mutuo.credora_nome + '.', 'ok');
      } }],
      aoAbrir: function () {
        const efeito = function () {
          const b = D.banco(U.val('mt-conta'));
          U.el('mt-efeito').textContent = !b ? '' : b.empresa === minha
            ? 'Transferência entre contas da ' + nomeEmp(minha) + ': não gera dívida entre empresas, só muda o dinheiro de banco.'
            : entrada
              ? 'Mútuo: ' + nomeEmp(minha) + ' passa a dever ' + U.brl(Math.abs(l.valor)) + ' à ' + nomeEmp(b.empresa) + '.'
              : 'Mútuo: ' + nomeEmp(b.empresa) + ' passa a dever ' + U.brl(Math.abs(l.valor)) + ' à ' + nomeEmp(minha) + '.';
        };
        U.el('mt-conta').addEventListener('change', efeito);
        efeito();
      }
    });
  }

  /* Entradas e saídas embaralhadas na mesma lista confundem na hora de
     procurar um valor — o filtro é raso de propósito (só esconde
     linhas), então não precisa zerar seleção nem mexer no resto. */
  const centrosDoItem = i => [i.alvo].concat(i.cands || []).filter(Boolean).map(function (c) { return c.centro; });
  const porDirecao = itens => itens.filter(function (i) {
    if (filtroDe && i.linha.data < filtroDe) return false;
    if (filtroAte && i.linha.data > filtroAte) return false;
    if (filtroProj && centrosDoItem(i).indexOf(filtroProj) < 0) return false;
    return filtroDir === 'todos' || (filtroDir === 'entrada' ? i.linha.entrada > 0 : i.linha.saida > 0);
  });

  const filtroDirHTML = (extra) =>
    '<div class="ap-acoes cn-filtros" style="margin:0 0 8px;align-items:flex-end;flex-wrap:wrap">' +
      [['todos', 'Tudo'], ['entrada', 'Entradas'], ['saida', 'Saídas']].map(function (v) {
        return '<button class="btn-sm' + (filtroDir === v[0] ? ' btn-aprovar' : '') + '" data-cn-dir="' + v[0] + '">' +
          v[1] + '</button>';
      }).join('') +
      /* v262: um dia só = mesma data nos dois campos (o "de" preenche o
         "até" sozinho quando ele está vazio). */
      '<div><label for="cn-de" class="sub">Pagamento de</label><input type="date" id="cn-de" value="' + filtroDe + '"></div>' +
      '<div><label for="cn-ate" class="sub">até</label><input type="date" id="cn-ate" value="' + filtroAte + '"></div>' +
      (filtroDe || filtroAte ? '<button class="btn-ghost" id="cn-limpa-data">limpar datas</button>' : '') +
      '<div style="min-width:220px"><label for="cn-proj" class="sub">Projeto</label><select id="cn-proj">' +
        '<option value="">Todos os projetos</option>' +
        D.centros.filter(function (c) { return c.tipo === 'projeto'; }).sort(function (a, b) {
          return (b.ativo ? 1 : 0) - (a.ativo ? 1 : 0) || String(a.curto || a.nome).localeCompare(String(b.curto || b.nome), 'pt-BR');
        }).map(function (c) {
          return '<option value="' + c.id + '"' + (filtroProj === c.id ? ' selected' : '') + '>' + U.esc(c.curto || c.nome) +
            (c.ativo ? '' : ' (inativo)') + '</option>';
        }).join('') + '</select></div>' +
      (extra || '') +
    '</div>';

  const cab = (marcaTodos, extra, soma) =>
    '<div class="ap-acoes">' +
      (marcaTodos ? '<button class="btn-sm" id="cn-todos">Marcar todos</button>' +
        '<button class="btn-sm" id="cn-nada">Desmarcar</button>' : '') +
      (soma && soma.n ? '<span class="sub" style="align-self:center;font-weight:600">' +
        soma.n + ' selecionada(s) · ' + U.brl(soma.valor) + '</span>' : '') +
      (extra || '') +
    '</div>';

  const somaSel = itens => {
    const marcados = itens.filter(function (i) { return sel.has(i.linha.id); });
    return { n: marcados.length,
      valor: Math.round(marcados.reduce(function (s, i) { return s + Math.abs(i.linha.valor); }, 0) * 100) / 100 };
  };

  /* Nome do candidato do sistema — projeto e código de reconhecimento
     juntos, curtos, pra caber na tela e ainda dizer "é deste hospital
     mesmo". */
  /* v266: A COMPETÊNCIA DO TÍTULO em todo lugar onde se escolhe um.
     Médico que recebe o mesmo valor todo mês tem títulos iguais em
     meses diferentes — sem o mês à vista, vincular o PIX de outubro no
     título de novembro é um clique. */
  const compTxt = c => c ? String(c).split(',').map(function (x) { return U.fComp(x); }).join(' + ') : '—';
  const nomeCandidato = c => {
    const proj = c.codigo_hospital || c.projeto || '';
    return U.esc((c.nome || '—').slice(0, 28)) + (proj ? ' <span class="sub">· ' + U.esc(proj) + '</span>' : '');
  };

  /* Lado do EXTRATO: valor e nome juntos, na mesma célula. Antes o
     valor do extrato e o do sistema ficavam em colunas separadas por
     outras duas, e o cabeçalho estava fora de ordem — dava pra ler o
     valor de um como se fosse do outro. */
  const ladoExtrato = (l, marcavel) => {
    const desc = l.contraparte || l.meio || '';
    return (marcavel ? '<td><input type="checkbox" style="width:auto" data-cn-sel="' + l.id + '"' +
      (sel.has(l.id) ? ' checked' : '') + '></td>' : '') +
      '<td class="mono">' + U.fData(l.data) + '</td>' +
      '<td class="cn-lado">' +
        '<div class="num' + (l.saida > 0 ? ' erro' : '') + '"><b>' +
          (l.entrada > 0 ? '+' : '−') + U.brl(Math.abs(l.valor)) + '</b></div>' +
        '<div class="desc" title="' + U.esc(l.memo) + '">' + U.esc((desc || l.memo || '—').slice(0, 38)) + '</div>' +
        (desc ? '<div class="sub">' + U.esc(l.memo.slice(0, 44)) + '</div>' : '') +
        (/^MANUAL-/.test(l.fitid || '') ? '<div class="sub erro" title="' + U.esc(l.observacao || '') + '">incluída à mão' +
          (l.confirmada_no_arquivo ? ' · confirmada no arquivo' : '') + '</div>' : '') +
      '</td>';
  };
  const linhaBase = ladoExtrato;
  /* Botão de aplicação/resgate: o nome diz o sentido. */
  const botaoAplic = l => '<button class="btn-sm" data-cn-aplic="' + l.id + '" title="' +
    (l.saida > 0 ? 'Dinheiro que foi da conta para a aplicação (não é despesa)'
                 : 'Dinheiro que voltou da aplicação para a conta (não é receita)') + '">' +
    (l.saida > 0 ? 'Aplicação' : 'Resgate de aplicação') + '</button>';

  /* Lado do SISTEMA: bruto e líquido explicados, e o nome do cadastro
     do lado do nome que veio no extrato — é a comparação que a pessoa
     está fazendo de cabeça. */
  function ladoSistema(alvo, valorExtrato) {
    if (!alvo) return '<td class="cn-lado sub">—</td>';
    const bruto = alvo.valorBruto !== undefined && alvo.valorBruto !== null ? alvo.valorBruto : alvo.valor;
    const liquido = alvo.valor;
    const temRetencao = Math.abs(bruto - liquido) > 0.005;
    /* Qual dos dois o banco pagou: é o que explica a diferença. */
    const bate = Math.abs(valorExtrato - liquido) <= 0.05 ? 'líquido'
      : Math.abs(valorExtrato - bruto) <= 0.05 ? 'bruto' : null;
    return '<td class="cn-lado">' +
      (alvo.competencia ? '<div class="cn-comp" title="competência do título' + (alvo.gemeos && alvo.gemeos.length ? ' · mesmo valor também em ' + compTxt(alvo.gemeos.join(',')) : '') + '">comp. <b>' + compTxt(alvo.competencia) + '</b>' +
        (alvo.gemeos && alvo.gemeos.length ? ' <span class="erro">· mesmo valor também em ' + compTxt(alvo.gemeos.join(',')) + '</span>' : '') +
        '</div>' : '') +
      '<div class="num"><b>' + U.brl(liquido) + '</b>' +
        (temRetencao ? ' <span class="sub">líquido</span>' : '') + '</div>' +
      (temRetencao ? '<div class="num sub">' + U.brl(bruto) + ' bruto · ' +
        U.brl(Math.round((bruto - liquido) * 100) / 100) + ' retido</div>' : '') +
      '<div class="desc" title="' + U.esc((alvo.nome || '') + (alvo.codigo_hospital || alvo.projeto ? ' · ' + (alvo.codigo_hospital || alvo.projeto) : '')) + '">' + nomeCandidato(alvo) + '</div>' +
      (alvo.detalhe ? '<div class="sub" title="' + U.esc(alvo.detalhe) + '">' + U.esc(String(alvo.detalhe).slice(0, 48)) + '</div>' : '') +
      (temRetencao && bate ? '<div class="sub">o extrato pagou o ' + bate + '</div>' : '') +
      '</td>';
  }

  /* Diferença entre o que caiu no banco e o que o sistema esperava,
     dita em palavras: "R$ 12,00 a mais no extrato" é mais claro que um
     número solto com sinal. */
  function difCelula(valorExtrato, alvo) {
    if (!alvo) return '<td class="num sub">—</td>';
    const bruto = alvo.valorBruto !== undefined && alvo.valorBruto !== null ? alvo.valorBruto : alvo.valor;
    const dLiq = Math.round((valorExtrato - alvo.valor) * 100) / 100;
    const dBruto = Math.round((valorExtrato - bruto) * 100) / 100;
    const d = Math.abs(dLiq) <= Math.abs(dBruto) ? dLiq : dBruto;
    const base = Math.abs(dLiq) <= Math.abs(dBruto) ? 'líquido' : 'bruto';
    if (Math.abs(d) <= 0.005) {
      return '<td class="num"><span class="badge b-pago">bate</span>' +
        (Math.abs(bruto - alvo.valor) > 0.005 ? '<div class="sub">com o ' + base + '</div>' : '') + '</td>';
    }
    return '<td class="num' + (Math.abs(d) > 0.05 ? ' erro' : ' sub') + '">' + U.brl(Math.abs(d)) +
      '<div class="sub">' + (d > 0 ? 'a mais' : 'a menos') + ' no extrato</div></td>';
  }

  /* ── concretos: aprovação em lote ───────────────────────*/
  /* v229: AGRUPADO POR PRODUTIVIDADE. O repasse de um hospital sai em
     dezenas de PIX, um por médico; misturados com o resto, era preciso
     caçar um a um para marcar. Vínculos de um mesmo fechamento (a
     importação da produtividade de um projeto na competência) viram
     uma linha só, com a caixa que marca todos de uma vez, o total e
     quantos médicos — e "Ver médicos" abre a lista para conferir. O
     que não é produtividade segue embaixo, linha a linha. */
  const concAbertos = new Set();
  let gruposConc = {};
  function linhaConcreto(i, recuo) {
    const l = i.linha;
    const vExtrato = Math.abs(l.valor);
    return '<tr class="' + (sel.has(l.id) ? 'sel' : '') + (recuo ? ' cn-no-grupo' : '') + '">' + ladoExtrato(l, true) +
      (i.porAplicacao
        ? '<td class="cn-lado"><div class="desc">' + (l.saida > 0 ? 'Aplicação financeira' : 'Resgate de aplicação') +
          '<div class="sub">não é ' + (l.saida > 0 ? 'despesa' : 'receita') + ' — dinheiro mudando de lugar</div></div></td>' +
          '<td class="num sub">—</td>'
        : i.porRegra
        ? '<td class="cn-lado"><div class="desc">Lançar em ' + U.esc(i.regra.conta) +
          (i.regra.descricao ? '<div class="sub">' + U.esc(i.regra.descricao) + '</div>' : '') + '</div></td>' +
          '<td class="num sub">—</td>'
        : ladoSistema(i.alvo, vExtrato) + difCelula(vExtrato, i.alvo)) +
      '<td class="sub cn-pq">' + U.esc((i.porAplicacao ? 'histórico do banco' : i.porRegra ? 'regra: ' + i.regra.chave : i.alvo.motivo || '').slice(0, 50)) + '</td>' +
      /* v291: o vínculo sugerido pode estar errado justamente por ser
         dinheiro entre empresas do grupo — mútuo tem de estar à mão
         aqui também, não só na linha sem vínculo. */
      '<td class="acoes"><button class="btn-sm" data-cn-buscar="' + l.id + '">Trocar</button>' + botaoLancarNovo(l) +
        '<button class="btn-sm" data-cn-mutuo="' + l.id + '" title="Transferência entre contas da mesma empresa ou mútuo entre empresas do grupo">Transferência / mútuo</button>' + botaoSocio(l) + '</td></tr>';
  }
  /* v268: o vínculo que o sistema sugeriu pode não ter título nenhum
     de verdade por trás (coincidência de valor, regra velha). Dá para
     lançar a linha do zero, classificando — sem precisar ignorar e
     reabrir. */
  function botaoLancarNovo(l) {
    return l.saida > 0
      ? '<button class="btn-sm" data-cn-lanc="' + l.id + '" title="Não há título para esta saída: lançar novo, classificando">Lançar novo</button>'
      : '<button class="btn-sm" data-cn-rec="' + l.id + '" title="Não há título para esta entrada: lançar como receita">Lançar como receita</button>';
  }
  function telaConcretos(itensTodos) {
    const itens = porDirecao(itensTodos);
    const soma = somaSel(itens);
    /* separa os de produtividade, por fechamento */
    gruposConc = {};
    const soltos = [];
    itens.forEach(function (i) {
      const f = (!i.porAplicacao && !i.porRegra && S.fechamentoDoAlvo) ? S.fechamentoDoAlvo(i.alvo) : null;
      if (!f) { soltos.push(i); return; }
      (gruposConc[f.chave] = gruposConc[f.chave] || { f: f, itens: [] }).itens.push(i);
    });
    /* v231: dentro do grupo, médicos em ordem alfabética — a mesma do
       relatório da produtividade, para conferir linha a linha. */
    Object.keys(gruposConc).forEach(function (k) {
      gruposConc[k].itens.sort(function (a, b) {
        return String((a.alvo || {}).nome || '').localeCompare(String((b.alvo || {}).nome || ''), 'pt-BR', { sensitivity: 'base' });
      });
    });
    const chaves = Object.keys(gruposConc).sort(function (a, b) {
      const x = gruposConc[a].f, y = gruposConc[b].f;
      return x.projeto.localeCompare(y.projeto, 'pt-BR') || String(x.comp).localeCompare(String(y.comp));
    });
    const blocos = chaves.map(function (k) {
      const g = gruposConc[k];
      const ids = g.itens.map(function (i) { return i.linha.id; });
      const nSel = ids.filter(function (id) { return sel.has(id); }).length;
      const total = Math.round(g.itens.reduce(function (s2, i) { return s2 + Math.abs(i.linha.valor); }, 0) * 100) / 100;
      const sistema = Math.round(g.itens.reduce(function (s2, i) { return s2 + (i.alvo ? i.alvo.valor : 0); }, 0) * 100) / 100;
      const aberto = concAbertos.has(k);
      return '<tr class="cn-grupo' + (nSel === ids.length ? ' sel' : '') + '" data-cn-abre="' + U.esc(k) + '">' +
          '<td><input type="checkbox" style="width:auto" data-cn-grupo="' + U.esc(k) + '"' +
            (nSel === ids.length ? ' checked' : '') + '></td>' +
          '<td colspan="2"><b>Produtividade · ' + U.esc(g.f.projeto) + '</b>' +
            (g.f.comp ? ' <span class="sub">· ' + U.fComp(g.f.comp) + '</span>' : '') +
            '<div class="sub">' + ids.length + ' médico(s) · ' + U.brl(total) + ' no extrato' +
              (g.f.arquivo ? ' · ' + U.esc(g.f.arquivo.slice(0, 40)) : '') +
              (nSel && nSel < ids.length ? ' · <b>' + nSel + ' marcado(s)</b>' : '') + '</div></td>' +
          '<td class="num">' + U.brl(sistema) + '<div class="sub">no sistema</div></td>' +
          '<td class="num">' + (Math.abs(total - sistema) <= 0.005 ? '<span class="badge b-pago">bate</span>'
            : U.brl(Math.round((total - sistema) * 100) / 100)) + '</td>' +
          '<td class="sub cn-pq">valor exato, um a um</td>' +
          '<td class="acoes"><button class="btn-sm" data-cn-abre-btn="' + U.esc(k) + '">' +
            (aberto ? 'Recolher' : 'Ver médicos') + '</button></td></tr>' +
        (aberto ? g.itens.map(function (i) { return linhaConcreto(i, true); }).join('') : '');
    }).join('');
    return '<div class="ajuda" style="margin:10px 0">Estes o sistema tem como certos: pagamento que ' +
      'saiu daqui com valor exato, ou linha coberta por uma regra já aprendida. Confira e autorize em ' +
      'lote — ou troque o título de uma linha específica se o valor bater por coincidência. ' +
      (chaves.length ? 'Os pagamentos de produtividade vêm agrupados por fechamento: a caixa da linha ' +
        'marca todos os médicos daquela produtividade.' : '') + '</div>' +
      filtroDirHTML() +
      cab(true, '<button class="btn-linha" id="cn-lote"' + (soma.n ? '' : ' disabled') + '>' +
        'Autorizar ' + (soma.n || '') + ' vínculo(s)</button>' +
        '<button class="btn-sm btn-cancelar" id="cn-ign-lote"' + (soma.n ? '' : ' disabled') +
          '>Ignorar ' + (soma.n || '') + '</button>', soma) +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr>' +
      '<th style="width:24px"></th><th>Data</th><th>No extrato do banco</th>' +
      '<th>No sistema</th><th class="num">Diferença</th><th>Por quê</th><th></th></tr></thead><tbody>' +
      (itens.length
        ? blocos +
          (chaves.length && soltos.length ? '<tr class="cn-separa"><td colspan="7"><b>Outros vínculos</b></td></tr>' : '') +
          soltos.map(function (i) { return linhaConcreto(i, false); }).join('')
        : '<tr><td colspan="7" class="vazio"><strong>Nada com certeza absoluta.</strong>' +
          'Veja "Vínculos possíveis" ou crie regras para o que se repete.</td></tr>') +
      '</tbody></table></div>';
  }

  /* ── possíveis: um a um, com escolha ────────────────────*/
  /* v232: PAGAMENTO PARCIAL EM PADRÃO. Repasse pago com 35% (ou 50%)
     de cada médico cai aqui — o valor não é o saldo, então não é
     certeza. Quando dois ou mais médicos do mesmo fechamento têm o
     MESMO percentual, eles viram um grupo: uma caixa marca todos, e o
     "Vincular" baixa a parte paga de cada um, deixando o saldo. Quem
     está no fechamento com percentual diferente fica fora do grupo,
     marcado, porque é ali que costuma estar o erro. */
  function linhaPossivel(i, recuo) {
    const c = i.cands[0];
    const vExtrato = Math.abs(i.linha.valor);
    return '<tr class="' + (sel.has(i.linha.id) ? 'sel' : '') + (recuo ? ' cn-no-grupo' : '') +
        (c.parcial === 'acima' ? ' alerta' : '') + '">' + ladoExtrato(i.linha, true) +
      ladoSistema(c, vExtrato).replace('</td>', (i.cands.length > 1
        ? '<div class="sub">e mais ' + (i.cands.length - 1) + ' candidato(s)</div>' : '') + '</td>') +
      difCelula(vExtrato, c) +
      '<td class="sub cn-pq' + (c.parcial === 'acima' || i.foraPadrao ? ' erro' : '') + '" title="' + U.esc(c.motivo || '') + '">' + U.esc((c.motivo || '').slice(0, 90)) +
        (i.foraPadrao ? '<div><b>fora do padrão de ' + i.foraPadrao + ' deste fechamento</b></div>' : '') + '</td>' +
      '<td class="acoes"><button class="btn-sm btn-aprovar" data-cn-ver="' + i.linha.id + '">' +
        (abertaLinha === i.linha.id ? 'Fechar' : 'Escolher') + '</button>' + botaoLancarNovo(i.linha) + '</td></tr>' +
      (abertaLinha === i.linha.id ? painel(i.linha, i.cands) : '');
  }
  function telaPossiveis(itensTodos) {
    const itens = porDirecao(itensTodos);
    const soma = somaSel(itens);
    /* agrupa os parciais de produtividade por fechamento e percentual */
    gruposConc = {};
    const porFech = {};
    itens.forEach(function (i) {
      const c = i.cands[0];
      if (!c || c.parcial !== 'parcial' || !c.fechamento) return;
      const k = 'parc|' + c.fechamento + '|' + Math.round(c.pct * 1000);
      (gruposConc[k] = gruposConc[k] || { f: S.fechamentoDoAlvo(c) || { projeto: c.projeto || 'Produtividade', comp: '' },
        pct: c.pct, itens: [] }).itens.push(i);
      (porFech[c.fechamento] = porFech[c.fechamento] || []).push(k);
    });
    /* grupo de um só não é padrão: volta para a lista, e se o fechamento
       tem um padrão de 2+, ele é marcado como fora do padrão */
    Object.keys(gruposConc).forEach(function (k) {
      const g = gruposConc[k];
      if (g.itens.length >= 2) return;
      const fk = k.split('|').slice(1, -1).join('|');
      const maior = (porFech[fk] || []).map(function (x) { return gruposConc[x]; })
        .filter(function (x) { return x && x.itens.length >= 2; })
        .sort(function (a, b) { return b.itens.length - a.itens.length; })[0];
      if (maior) g.itens[0].foraPadrao = pctTxt(maior.pct);
      delete gruposConc[k];
    });
    const emGrupo = new Set();
    Object.keys(gruposConc).forEach(function (k) { gruposConc[k].itens.forEach(function (i) { emGrupo.add(i.linha.id); }); });
    const soltos = itens.filter(function (i) { return !emGrupo.has(i.linha.id); });
    const chaves = Object.keys(gruposConc).sort();
    chaves.forEach(function (k) {
      gruposConc[k].itens.sort(function (a, b) {
        return String(a.cands[0].nome || '').localeCompare(String(b.cands[0].nome || ''), 'pt-BR', { sensitivity: 'base' });
      });
    });
    const blocos = chaves.map(function (k) {
      const g = gruposConc[k];
      const ids = g.itens.map(function (i) { return i.linha.id; });
      const nSel = ids.filter(function (id) { return sel.has(id); }).length;
      const total = Math.round(g.itens.reduce(function (s2, i) { return s2 + Math.abs(i.linha.valor); }, 0) * 100) / 100;
      const saldo = Math.round(g.itens.reduce(function (s2, i) { return s2 + (i.cands[0].valor || 0); }, 0) * 100) / 100;
      const aberto = concAbertos.has(k);
      return '<tr class="cn-grupo' + (nSel === ids.length ? ' sel' : '') + '" data-cn-abre="' + U.esc(k) + '">' +
          '<td><input type="checkbox" style="width:auto" data-cn-grupo="' + U.esc(k) + '"' + (nSel === ids.length ? ' checked' : '') + '></td>' +
          '<td colspan="2"><b>Produtividade · ' + U.esc(g.f.projeto) + '</b>' +
            (g.f.comp ? ' <span class="sub">· ' + U.fComp(g.f.comp) + '</span>' : '') +
            '<div class="sub"><b>pagamento parcial de ' + pctTxt(g.pct) + '</b> · ' + ids.length + ' médico(s) · ' +
              U.brl(total) + ' no extrato' + (nSel && nSel < ids.length ? ' · <b>' + nSel + ' marcado(s)</b>' : '') + '</div></td>' +
          '<td class="num">' + U.brl(saldo) + '<div class="sub">saldo antes</div></td>' +
          '<td class="num">' + U.brl(Math.round((saldo - total) * 100) / 100) + '<div class="sub">fica a pagar</div></td>' +
          '<td class="sub cn-pq">mesmo percentual em todos</td>' +
          '<td class="acoes"><button class="btn-sm">' + (aberto ? 'Recolher' : 'Ver médicos') + '</button></td></tr>' +
        (aberto ? g.itens.map(function (i) { return linhaPossivel(i, true); }).join('') : '');
    }).join('');
    return '<div class="ajuda" style="margin:10px 0">Há candidatos, mas a decisão é sua. A coluna ' +
      '"No sistema" mostra o título que o lote vai usar — com o líquido, o bruto e o que foi retido; ' +
      'para ver os outros ou buscar um título diferente, clique em Escolher.' +
      (chaves.length ? ' Repasse pago em parte com o mesmo percentual vem agrupado: vincular baixa o que ' +
        'saiu e mantém o saldo de cada médico.' : '') + '</div>' +
      filtroDirHTML() +
      cab(true,
        '<button class="btn-linha" id="cn-lote-poss"' + (soma.n ? '' : ' disabled') + '>' +
          'Vincular ' + (soma.n || '') + ' ao melhor candidato</button>' +
        '<button class="btn-sm btn-cancelar" id="cn-ign-lote"' + (soma.n ? '' : ' disabled') +
          '>Ignorar ' + (soma.n || '') + '</button>', soma) +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr>' +
      '<th style="width:24px"></th><th>Data</th><th>No extrato do banco</th>' +
      '<th>No sistema</th><th class="num">Diferença</th><th>Por quê</th><th></th></tr></thead><tbody>' +
      (itens.length
        ? blocos +
          (chaves.length && soltos.length ? '<tr class="cn-separa"><td colspan="7"><b>Outros vínculos possíveis</b></td></tr>' : '') +
          soltos.map(function (i) { return linhaPossivel(i, false); }).join('')
        : '<tr><td colspan="7" class="vazio"><strong>Nada aqui.</strong></td></tr>') +
      '</tbody></table></div>';
  }

  /* ── v262: TODOS OS LANÇAMENTOS ─────────────────────────
     Uma lista só, sem a divisão em concretos / possíveis / sem
     vínculo. É a aba de quem sabe qual pagamento quer conciliar e não
     sabe em que grupo ele caiu: filtra o dia, a situação e busca pelo
     nome (do extrato ou do título candidato) ou pelo valor. */
  const ROT_CLASSE = { concreto: 'vínculo concreto', possivel: 'vínculo possível', sem: 'sem vínculo' };
  function telaTodos(banco) {
    const lista = S.lancamentosConciliacao(banco, { de: filtroDe, ate: filtroAte, situacao: filtroSit, busca: filtroBusca, centro: filtroProj,
      tipo: filtroDir === 'todos' ? '' : filtroDir });
    const LIM = 300;
    const extra = '<div><label for="cn-sit" class="sub">Situação</label><select id="cn-sit" data-sem-busca>' +
        [['todos', 'Todos'], ['conciliado', 'Conciliados'], ['nao_conciliado', 'Não conciliados']].map(function (o) {
          return '<option value="' + o[0] + '"' + (filtroSit === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select></div>' +
      '<div style="flex:1 1 260px"><label for="cn-busca" class="sub">Buscar</label><input id="cn-busca" value="' + U.esc(filtroBusca) +
        '" placeholder="nome do favorecido, do título ou valor (ex.: 1.250,00)" autocomplete="off"></div>';
    return '<div class="ajuda" style="margin:10px 0">Todos os lançamentos do extrato desta conta, conciliados ou não. ' +
        'Use para achar um pagamento específico sem saber em que grupo de vínculo ele caiu.</div>' +
      filtroDirHTML(extra) +
      '<div class="sub" style="margin:0 0 6px">' + lista.length + ' lançamento(s)' +
        (lista.length > LIM ? ' — mostrando os ' + LIM + ' mais recentes; filtre a data ou busque para ver os outros' : '') + '</div>' +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr><th>Data</th><th>No extrato do banco</th>' +
      '<th>No sistema</th><th>Comp.</th><th>Situação</th><th></th></tr></thead><tbody>' +
      (lista.length ? lista.slice(0, LIM).map(function (x) {
        const l = x.linha;
        const sit = l.situacao === 'conciliado' ? '<span class="badge b-pago">conciliado</span>'
          : l.situacao === 'ignorado' ? '<span class="badge b-cancelado">ignorado</span>'
          : '<span class="badge b-aberto">pendente</span><div class="sub">' + (ROT_CLASSE[x.classe] || '') + '</div>';
        const sistema = l.situacao !== 'pendente'
          ? '<td class="cn-lado desc">' + U.esc(x.vinculo || '—') + '</td>'
          : x.item && x.item.porAplicacao ? '<td class="cn-lado desc">' + (l.saida > 0 ? 'Aplicação financeira' : 'Resgate de aplicação') + '</td>'
          : x.item && x.item.porRegra ? '<td class="cn-lado desc">Lançar em ' + U.esc(x.item.regra.conta) + '</td>'
          : ladoSistema(x.alvo, Math.abs(l.valor));
        let acoes = '';
        if (l.situacao === 'conciliado') {
          acoes = '<button class="btn-sm" data-desconc="' + l.id + '">Desfazer</button>' +
            (['parcela', 'parcelas'].indexOf(l.alvo_tipo) > -1 ? '<button class="btn-sm" data-troca="' + l.id + '">Trocar título</button>' : '');
        } else if (l.situacao === 'ignorado') {
          acoes = '<button class="btn-sm" data-reabre="' + l.id + '">Reabrir</button>';
        } else {
          if (x.classe === 'concreto' || (x.classe === 'possivel' && x.alvo)) {
            acoes += '<button class="btn-sm btn-aprovar" data-cn-um="' + l.id + '" title="Concilia com o que está na coluna No sistema">Conciliar</button>';
          }
          acoes += '<button class="btn-sm" data-cn-buscar="' + l.id + '">Buscar título</button>';
          acoes += '<button class="btn-sm" data-cn-mutuo="' + l.id + '" title="Transferência entre contas da mesma empresa ou mútuo entre empresas do grupo">Transferência / mútuo</button>' + botaoSocio(l);
          if (x.classe === 'sem') {
            acoes += l.saida > 0 ? '<button class="btn-sm" data-cn-lanc="' + l.id + '">Lançar</button>'
              : '<button class="btn-sm" data-cn-rec="' + l.id + '">Lançar como receita</button>';
          }
          acoes += '<button class="btn-sm btn-cancelar" data-cn-ign="' + l.id + '">Ignorar</button>';
        }
        return '<tr>' + linhaBase(l, false) + sistema + '<td class="mono">' + compTxt(x.competencia) + '</td><td>' + sit +
          '</td><td class="acoes">' + acoes + '</td></tr>';
      }).join('')
        : '<tr><td colspan="6" class="vazio"><strong>Nenhum lançamento com estes filtros.</strong></td></tr>') +
      '</tbody></table></div>';
  }

  /* ── sem vínculo: lançar, buscar ou ignorar ─────────────*/
  function telaSem(itensTodos) {
    const itens = porDirecao(itensTodos);
    const soma = somaSel(itens);
    const tarifas = itens.filter(function (i) { return i.linha.tarifa; });
    return '<div class="ajuda" style="margin:10px 0">Sem candidato. Lance como despesa (tarifa, imposto, ' +
      'débito), procure o título na mão ou marque como ignorado.</div>' +
      filtroDirHTML() +
      cab(true,
        '<button class="btn-linha" id="cn-lancar-lote"' + (soma.n ? '' : ' disabled') + '>' +
          'Lançar ' + (soma.n || '') + ' como despesa</button>' +
        '<button class="btn-sm btn-cancelar" id="cn-ign-lote"' + (soma.n ? '' : ' disabled') +
          '>Ignorar ' + (soma.n || '') + '</button>' +
        (tarifas.length ? '<button class="btn-sm" id="cn-marcar-tarifas">Marcar as ' +
          tarifas.length + ' tarifas</button>' : ''), soma) +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table><thead><tr>' +
      '<th style="width:24px"></th><th>Data</th><th>No extrato do banco</th>' +
      '<th></th></tr></thead><tbody>' +
      (itens.length ? itens.map(function (i) {
        const l = i.linha;
        return '<tr class="' + (sel.has(l.id) ? 'sel' : '') + '">' + linhaBase(l, true) +
          '<td class="acoes">' +
            (l.saida > 0
              ? '<button class="btn-sm" data-cn-lanc="' + l.id + '">Lançar</button>'
              : '<button class="btn-sm" data-cn-rec="' + l.id + '">Lançar como receita</button>') +
            '<button class="btn-sm" data-cn-mutuo="' + l.id + '" title="Transferência entre contas da mesma empresa ou mútuo entre empresas do grupo">Transferência / mútuo</button>' + botaoSocio(l) +
            botaoAplic(l) +
            '<button class="btn-sm" data-cn-buscar="' + l.id + '">Buscar título</button>' +
            (/^MANUAL-/.test(l.fitid || '') ? '<button class="btn-sm btn-cancelar" data-cn-desfaz-man="' + l.id + '">Desfazer inclusão</button>' : '') +
            '<button class="btn-sm btn-cancelar" data-cn-ign="' + l.id + '">Ignorar</button>' +
          '</td></tr>';
      }).join('')
        : '<tr><td colspan="5" class="vazio"><strong>Nada sem vínculo.</strong></td></tr>') +
      '</tbody></table></div>';
  }

  /* ── produtividade: o fechamento sai picado ─────────────*/
  const BADGE_PROD = {
    nao_pago:      '<span class="badge b-reprovado">não pago</span>',
    identificado:  '<span class="badge b-aguardando">saiu no extrato</span>',
    /* v232 */
    identificado_parcial: '<span class="badge b-aguardando">saiu parcial no extrato</span>',
    parcial:       '<span class="badge b-parcial">pago parcial</span>',
    acima:         '<span class="badge b-reprovado">PAGO A MAIS</span>',
    pago:          '<span class="badge b-pago">pago</span>',
    sem_pagamento: '<span class="badge b-cancelado">sem pagamento</span>'
  };
  const pctTxt = v => U.num(Math.round(v * 1000) / 10) + '%';
  /* Fechamentos abertos na tela. Começa tudo recolhido: a primeira
     coisa que se quer é a visão de cada produtividade, não 316 nomes. */
  const prodAbertos = new Set();
  const prodMarcadas = new Set();
  /* O fechamento da conciliação vira o "lançamento" do relatório: o
     lote de verdade quando existe; senão, os títulos do fechamento. */
  function loteDoFechamento(f) {
    const l = f.lote_id ? S.lotesProdutividade().find(function (x) { return x.id === f.lote_id; }) : null;
    if (l) return l;
    const ids = f.itens.map(function (i) { return i.parcela.titulo_id; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    const c = ((f.itens[0] || {}).parcela || {});
    return { id: f.chave, centro: ((c.rateio || [])[0] || {}).centro || '', competencia: f.comp, arquivo: f.arquivo || '',
      titulo_ids: ids, bloqueios: [] };
  }

  /* v239: PENDÊNCIAS DE PAGO A MAIS — ficam aqui até alguém decidir e
     até o dinheiro voltar (devolução) ou ser abatido (próxima
     produtividade do médico). */
  const PAM_TXT = { pendente: ['b-reprovado', 'pendente de tratamento'], devolucao: ['b-aguardando', 'aguardando devolução'],
    abater: ['b-aguardando', 'abater na próxima produtividade'], resolvido: ['b-pago', 'resolvido'] };
  let pamVerResolvidos = false;
  function painelPagoAMais() {
    const todos = S.pagosAMais();
    if (!todos.length) return '';
    const lista = todos.filter(function (x) { return pamVerResolvidos || x.status !== 'resolvido'; });
    const abertos = todos.filter(function (x) { return x.status !== 'resolvido'; });
    return '<div class="aviso-linha' + (abertos.length ? ' erro' : '') + '" style="margin:10px 0 6px"><b>Pago a mais</b> · ' +
        abertos.length + ' em aberto · ' + U.brl(abertos.reduce(function (a, x) { return a + x.resta; }, 0)) + ' a recuperar' +
        ' <button class="btn-ghost" id="pam-resolvidos">' + (pamVerResolvidos ? 'Esconder resolvidos' : 'Ver resolvidos') + '</button></div>' +
      (lista.length ? '<div class="tabela-rolagem" style="margin:0 -14px 10px"><table class="rel"><thead><tr><th>Médico</th><th>Projeto</th>' +
        '<th>Comp.</th><th>Pago em</th><th class="num">Pago a mais</th><th class="num">Devolvido</th><th class="num">Abatido</th>' +
        '<th class="num">Falta</th><th>Situação</th><th></th></tr></thead><tbody>' +
        lista.map(function (x) {
          const b = PAM_TXT[x.status] || PAM_TXT.pendente;
          return '<tr' + (x.status === 'pendente' ? ' class="alerta"' : '') + '><td class="desc">' + U.esc(x.medico) + '</td>' +
            '<td>' + U.esc(x.projeto) + '</td><td class="mono">' + U.fComp(x.competencia) + '</td>' +
            '<td class="mono">' + U.fData(x.data) + '</td>' +
            '<td class="num">' + U.num(x.valor) + '</td><td class="num">' + U.num(x.devolvido) + '</td>' +
            '<td class="num">' + U.num(x.abatido) + '</td><td class="num' + (x.resta > 0.004 ? ' erro' : '') + '">' + U.num(x.resta) + '</td>' +
            '<td><span class="badge ' + b[0] + '">' + b[1] + '</span>' +
              (x.decidido_por ? '<div class="sub">' + U.esc(x.decidido_por) + (x.obs ? ' · ' + U.esc(x.obs) : '') + '</div>' : '') +
              (x.quitado > 0.004 ? '<div class="sub">quitado ' + U.brl(x.quitado) + ' como foi pago</div>' : '') +
              x.abatimentos.map(function (a) { return '<div class="sub">abatido ' + U.brl(a.valor) + ' em ' + U.esc(a.projeto) +
                (a.competencia ? ' ' + U.fComp(a.competencia) : '') + '</div>'; }).join('') + '</td>' +
            '<td class="acoes">' + (x.status === 'resolvido' ? '' :
              (x.status !== 'devolucao' ? '<button class="btn-sm" data-pam-dec="devolucao|' + x.id + '">Aguardar devolução</button>' : '') +
              (x.status !== 'abater' ? '<button class="btn-sm" data-pam-dec="abater|' + x.id + '">Abater na próxima produtividade</button>' : '') +
              '<button class="btn-sm" data-pam-dec="quitar|' + x.id + '">Dar quitação</button>') +
            '</td></tr>';
        }).join('') + '</tbody></table></div>' : '');
  }
  /* v266: filtros da aba Produtividade — projeto, COMPETÊNCIA (o mais
     importante: é ela que separa o repasse de outubro do de novembro) e
     dia do pagamento. Com o dia, o fechamento aparece se algum médico
     dele foi pago naquele período, e ao abrir mostra só esses. */
  function filtrarProd(grupos) {
    const naData = d => d && (!filtroDe || d >= filtroDe) && (!filtroAte || d <= filtroAte);
    return grupos.filter(function (f) {
      if (filtroProj && f.centro !== filtroProj) return false;
      if (filtroComp && f.comp !== filtroComp) return false;
      if ((filtroDe || filtroAte) && !f.itens.some(function (i) { return i.linha && naData(i.linha.data); })) return false;
      return true;
    }).map(function (f) {
      if (!(filtroDe || filtroAte)) return f;
      return Object.assign({}, f, { itens: f.itens.filter(function (i) { return i.linha && naData(i.linha.data); }), soData: true });
    });
  }
  /* v364: NF E RETENÇÃO DO MÉDICO PJ, NA CONCILIAÇÃO. O financeiro
     digita o número da NF (sai no "Documento" do contas pagas, que vai
     para a contabilidade) e, quando a planilha descontou tributos, em
     quais tributos o retido se divide — vai para o controle de impostos.
     O valor pago ao médico não muda: a soma tem de bater com o retido. */
  function abrirNFProdutividade(parcelaId) {
    const nf = S.nfRetencaoProdutividade(parcelaId);
    const p = S.todasParcelas().find(function (x) { return x.id === parcelaId; });
    if (!nf || !p) return;
    const temRet = nf.retido_planilha > 0.004;
    const atual = {};
    nf.retencoes.forEach(function (r) { atual[r.tributo] = (atual[r.tributo] || 0) + r.valor; });
    const trib = S.TRIBUTOS_DISCRIMINAVEIS || ['IRRF', 'ISS', 'INSS', 'PIS', 'COFINS', 'CSLL'];
    const emGuia = nf.retencoes.some(function (r) { return r.em_guia; });
    ERP.app.modal({
      titulo: 'NF e retenção · ' + U.esc(S.nomeCredorVisivel ? S.nomeCredorVisivel(p) : (p.descricao || '')),
      fecharTxt: 'Cancelar',
      corpo:
        '<label for="nfpj-num">Número da NF</label><input id="nfpj-num" value="' + U.esc(nf.numero) + '" placeholder="ex.: 1234">' +
        '<div class="ajuda">' + (nf.tem_arquivo ? 'A NF está anexada (pela produtividade). ' : 'Nenhuma NF anexada. ') +
          'O número sai na coluna Documento do relatório de contas pagas.</div>' +
        (temRet
          ? '<div style="margin-top:10px"><div class="resumo-linha"><span>Bruto da NF</span><span class="v">' + U.brl(nf.bruto) + '</span></div>' +
            '<div class="resumo-linha"><span>Retido (' + U.esc(nf.rotulo || 'desconto da planilha') + ')</span><span class="v">' + U.brl(nf.retido_planilha) + '</span></div>' +
            '<div class="resumo-linha"><span>A pagar ao médico</span><span class="v"><b>' + U.brl(nf.a_pagar) + '</b></span></div></div>' +
            '<div class="ajuda">Divida o retido nos tributos da NF — vai para o controle de impostos. O valor a pagar não muda; ' +
              'a soma tem de dar exatamente ' + U.brl(nf.retido_planilha) + '.</div>' +
            '<div class="row3">' + trib.map(function (t) {
              return '<div><label for="nfpj-t-' + t + '">' + t + '</label><input class="num" inputmode="decimal" id="nfpj-t-' + t +
                '" data-nfpj-trib="' + t + '" value="' + (atual[t] ? U.num(atual[t]) : '') + '"' + (emGuia ? ' disabled' : '') + '></div>';
            }).join('') + '</div>' +
            '<div class="ajuda" id="nfpj-soma"></div>' +
            (emGuia ? '<div class="ajuda erro">A retenção já foi recolhida em guia — só o número da NF pode mudar.</div>' : '')
          : '<div class="ajuda">A planilha não descontou tributos deste médico: o valor pago é o cheio (' + U.brl(nf.a_pagar) + ').</div>'),
      aposAbrir: function () {
        const somar = function () {
          const el = U.el('nfpj-soma'); if (!el) return;
          const t = Array.from(document.querySelectorAll('[data-nfpj-trib]')).reduce(function (a, x) { return a + U.parseValor(x.value || '0'); }, 0);
          const ok = Math.abs(t - nf.retido_planilha) < 0.01;
          el.className = 'ajuda' + (ok || t === 0 ? '' : ' erro');
          el.textContent = 'Soma dos tributos: ' + U.brl(t) + (ok ? ' — bate com o retido.' : t ? ' — falta(m) ' + U.brl(nf.retido_planilha - t) + '.' : '');
        };
        document.querySelectorAll('[data-nfpj-trib]').forEach(function (x) { x.addEventListener('input', somar); });
        somar();
      },
      acoes: [{ txt: 'Gravar', cls: 'btn-aprovar', fn: function () {
        const d = { numero: U.val('nfpj-num') };
        const campos = Array.from(document.querySelectorAll('[data-nfpj-trib]'));
        const preenchido = campos.some(function (x) { return String(x.value || '').trim() !== ''; });
        if (temRet && !emGuia && preenchido) {
          d.retencoes = campos.map(function (x) { return { tributo: x.dataset.nfpjTrib, valor: U.parseValor(x.value || '0') }; });
        }
        const r = S.registrarNFProdutividade(parcelaId, d);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal(); render();
        ERP.app.aviso(r.mudou.length ? 'Gravado: ' + r.mudou.join(' · ') + '.' : 'Nada mudou.', 'ok');
      } }]
    });
  }

  function telaProdutividade(grupos, todosGrupos) {
    const comps = (todosGrupos || grupos).map(function (f) { return f.comp; })
      .filter(function (c, i, a) { return c && a.indexOf(c) === i; }).sort().reverse();
    const filtros = filtroDirHTML('<div><label for="cn-comp" class="sub">Competência</label><select id="cn-comp" data-sem-busca>' +
      '<option value="">Todas</option>' + comps.map(function (c) {
        return '<option value="' + c + '"' + (filtroComp === c ? ' selected' : '') + '>' + U.fComp(c) + '</option>'; }).join('') +
      '</select></div>');
    const geral = grupos.reduce(function (a, f) {
      a.medicos += f.total; a.naoPagos += f.naoPagos; a.pagos += f.pagos; a.sem += f.semPagamento;
      a.aberto += f.valorAberto; a.pago += f.valorPago; return a;
    }, { medicos: 0, naoPagos: 0, pagos: 0, sem: 0, aberto: 0, pago: 0 });

    const detalhe = function (f) {
      const falta = f.faltando.length;
      return '<tr class="prod-det"><td colspan="10" style="background:var(--fundo-2, #f7f7f5);padding:10px 12px">' +
        '<div class="ap-acoes" style="margin:0 0 8px">' +
          (f.identificados
            ? '<button class="btn-linha" data-cn-prod="' + U.esc(f.chave) + '">Conciliar os ' + f.identificados +
              ' identificados</button>' : '') +
          '<button class="btn-sm" data-cn-prod-csv="' + U.esc(f.chave) + '">Exportar este fechamento</button>' +
        '</div>' +
        (f.padrao ? '<div class="ajuda" style="margin:0 0 8px">Pagamento parcial: <b>' + f.padrao.n + ' médico(s) com ' +
            pctTxt(f.padrao.pct) + '</b> do valor.' + (f.foraPadrao ? ' <span class="erro"><b>' + f.foraPadrao +
            ' fora desse percentual</b> — confira se o valor está certo.</span>' : '') + '</div>' : '') +
        (f.acima ? '<div class="aviso-linha erro" style="margin:0 0 8px"><b>' + f.acima + ' médico(s) pago(s) a mais</b>, ' +
            U.brl(f.valorAcima) + ' acima do saldo. Confira se o PIX é mesmo deste médico; sendo, use "Registrar pago a ' +
            'mais" na linha dele — o repasse é baixado e o excesso fica pendente (devolução ou abatimento).</div>' : '') +
        (f.soData ? '<div class="ajuda" style="margin:0 0 8px">Mostrando só os <b>' + f.itens.length +
          '</b> pagamento(s) deste fechamento feitos ' + (filtroDe === filtroAte ? 'em ' + U.fData(filtroDe)
            : 'entre ' + (filtroDe ? U.fData(filtroDe) : 'o início') + ' e ' + (filtroAte ? U.fData(filtroAte) : 'hoje')) +
          '. Os números da linha de cima são do fechamento inteiro.</div>' : '') +
        '<table class="rel" data-prod-tab="' + U.esc(f.chave) + '"><thead><tr><th>Médico</th>' +
        '<th class="num">Valor do fechamento</th><th>Situação</th><th>No extrato</th>' +
        '<th class="num">Neste extrato</th><th class="num">Já pago</th><th class="num">Saldo a pagar</th>' +
        '<th>Pago em</th><th></th></tr></thead><tbody>' +
        f.itens.map(function (i) {
          const novo = i.linha && !i.conciliada ? Math.abs(i.linha.valor) : 0;
          return '<tr' + (i.situacao === 'acima' ? ' class="alerta"' : '') + '><td class="desc">' + U.esc(i.medico) +
              (i.sem_pagamento ? '<div class="sub">' + U.esc(i.sem_pagamento.motivo) + ' · ' +
                U.esc(i.sem_pagamento.por || '') + '</div>' : '') +
              (i.situacao === 'acima' ? '<div class="sub erro">' + U.brl(i.excesso) + ' acima do saldo</div>' : '') +
              (i.combo_ids ? '<div class="sub">PIX único de ' + U.brl(i.combo_total) + ' com ' + (i.combo_ids.length - 1) +
                ' outro(s) repasse(s) do médico</div>' : '') +
              /* v364: médico PJ — NF, bruto, retido e a pagar */
              (function () {
                const nf = S.nfRetencaoProdutividade(i.parcela.id);
                if (!nf || !S.pode('pagar')) return '';
                const pj = S.regimeExigeNota(S.regimeDoCredor(i.parcela.credor));
                if (!pj && !(nf.retido_planilha > 0.004) && !nf.numero) return '';
                return '<div class="sub">' + (nf.numero ? 'NF ' + U.esc(nf.numero) : '<span class="erro">NF sem número</span>') +
                  (nf.retido_planilha > 0.004 || nf.retido_registrado > 0.004
                    ? ' · bruto ' + U.brl(nf.bruto) + ' · retido ' + U.brl(nf.retido_planilha || nf.retido_registrado) +
                      ' · a pagar ' + U.brl(nf.a_pagar) +
                      (nf.falta_classificar ? ' · <span class="erro">tributos não informados</span>' : '')
                    : '') + '</div>';
              })() +
              (i.fora_padrao ? '<div class="sub erro">' + pctTxt(i.pct) + ' — fora do padrão de ' + pctTxt(f.padrao.pct) + '</div>'
                : (i.situacao === 'identificado_parcial' || i.situacao === 'parcial') && i.pct ? '<div class="sub">' + pctTxt(i.pct) + ' do valor</div>' : '') +
            '</td>' +
            '<td class="num">' + U.num(i.valor) + '</td>' +
            '<td>' + (BADGE_PROD[i.situacao] || '') + '</td>' +
            '<td class="sub">' + (i.linha
              ? U.fData(i.linha.data) + ' · ' + U.esc(S.nomeDaLinha(i.linha).slice(0, 26)) : '—') + '</td>' +
            '<td class="num">' + (novo ? U.num(novo) : '—') + '</td>' +
            '<td class="num">' + (i.pago_antes ? U.num(i.pago_antes) : '—') + '</td>' +
            '<td class="num' + (i.saldo_depois > 0.004 && !i.sem_pagamento ? ' erro' : '') + '">' +
              (i.sem_pagamento ? '—' : U.num(i.saldo_depois)) + '</td>' +
            '<td class="mono sub">' + (i.pago_em ? U.fData(i.pago_em) : '—') + '</td>' +
            '<td class="acoes">' +
              (S.pode('pagar') && (S.regimeExigeNota(S.regimeDoCredor(i.parcela.credor)) || S.retidoDaPlanilha(i.parcela) > 0.004)
                ? '<button class="btn-sm" data-cn-nfpj="' + i.parcela.id + '">NF / retenção</button>' : '') +
              (i.situacao === 'acima' && i.linha && !i.conciliada
              ? '<button class="btn-sm btn-cancelar" data-cn-pam="' + i.linha.id + '|' + i.parcela.id + '">Registrar pago a mais</button>' : '') +
              ((i.pago_a_mais || []).filter(function (e) { return e.status !== 'resolvido'; }).length
                ? '<div class="sub erro">pago a mais ' + U.brl(i.pago_a_mais.reduce(function (a, e) { return a + e.resta; }, 0)) + ' em aberto</div>' : '') +
              (i.conciliada && i.linha && ['parcela', 'parcelas'].indexOf(i.linha.alvo_tipo) > -1
              ? '<button class="btn-sm" data-troca="' + i.linha.id + '">Trocar título</button>' : '') +
              (i.situacao === 'nao_pago'
              ? '<button class="btn-sm" data-prod-sempg="' + i.parcela.id + '">Não vai ter pagamento</button>'
              : i.situacao === 'sem_pagamento'
                ? '<button class="btn-sm" data-prod-desfaz="' + i.parcela.id + '">Desfazer</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>' +
        (falta ? '<div class="ajuda erro">Ainda não pagos: ' +
          f.faltando.slice(0, 6).map(function (i) { return U.esc(i.medico); }).join(', ') +
          (falta > 6 ? ' e mais ' + (falta - 6) : '') + '. Se algum não vai receber, use "Não vai ter pagamento".</div>' : '') +
        '</td></tr>';
    };

    return painelPagoAMais() + filtros + '<div class="ajuda" style="margin:10px 0">A produtividade é paga de uma vez, mas cai no ' +
      'extrato como um PIX por médico. Cada linha abaixo é UMA produtividade importada (o projeto e o arquivo) ' +
      'que encostou neste extrato. Clique para abrir os médicos.</div>' +
      (grupos.length
        ? '<div class="pr-confere" style="margin:0 0 10px">' +
            '<span>Produtividades <b>' + grupos.length + '</b></span>' +
            '<span>Médicos <b>' + geral.medicos + '</b></span>' +
            '<span>Não pagos <b class="' + (geral.naoPagos ? 'erro' : '') + '">' + geral.naoPagos + '</b></span>' +
            '<span>Pagos <b>' + geral.pagos + '</b></span>' +
            (geral.sem ? '<span>Sem pagamento <b>' + geral.sem + '</b></span>' : '') +
            '<span>Em aberto <b>' + U.brl(geral.aberto) + '</b></span>' +
            '<span>Já pago <b>' + U.brl(geral.pago) + '</b></span>' +
          '</div>' +
          '<div class="ap-acoes"><button class="btn-sm" id="cn-prod-abrir">Expandir todas</button>' +
            '<button class="btn-sm" id="cn-prod-fechar">Recolher todas</button>' +
            '<button class="btn-sm" id="cn-prod-csv">Exportar todas</button>' +
            /* v235: relatório no padrão (uma aba por produtividade), para
               quem trabalha na conciliação sem abrir o módulo Produtividade */
            '<button class="btn-linha" id="cn-prod-rel"' + (prodMarcadas.size ? '' : ' disabled') + '>Relatório das marcadas' +
              (prodMarcadas.size ? ' (' + prodMarcadas.size + ')' : '') + '</button></div>' +
          '<div class="tabela-rolagem" style="margin:0 -14px"><table class="rel"><thead><tr>' +
            '<th style="width:24px"><input type="checkbox" style="width:auto" id="cn-prod-todas" title="Marcar todas"' +
              (grupos.length && grupos.every(function (f) { return prodMarcadas.has(f.chave); }) ? ' checked' : '') + '></th>' +
            '<th>Produtividade</th><th>Competência</th><th class="num">Médicos</th><th class="num">Pagos</th>' +
            '<th class="num">Parciais</th><th class="num">Não pagos</th><th class="num">Saldo a pagar</th><th class="num">Pago</th>' +
            '<th class="num">Total</th></tr></thead><tbody>' +
          grupos.map(function (f) {
            const aberto = prodAbertos.has(f.chave);
            /* v268: confirmado em verde claro, aguardando em amarelo claro */
            const lt = f.lote_id ? S.st.lotesProdutividade.find(function (x) { return x.id === f.lote_id; }) : null;
            const cf = lt ? S.confirmacaoDoLote(lt) : null;
            return '<tr data-prod-toggle="' + U.esc(f.chave) + '" style="cursor:pointer' +
              (cf ? ';background:var(' + (cf.confirmado ? '--green-bg' : '--amber-bg') + ')' : '') + '"' +
              (cf ? ' title="' + (cf.confirmado ? (cf.auto ? 'confirmado pela conciliação' : 'confirmado') : 'aguardando confirmação') + '"' : '') + '>' +
                '<td><input type="checkbox" style="width:auto" data-prod-marca="' + U.esc(f.chave) + '"' +
                  (prodMarcadas.has(f.chave) ? ' checked' : '') + '></td>' +
                '<td class="desc"><b>' + (aberto ? '▾ ' : '▸ ') + U.esc(f.titulo) + '</b>' +
                  (f.arquivo || f.periodo ? '<div class="sub">' + U.esc([f.arquivo, f.periodo].filter(Boolean).join(' · ')) +
                    '</div>' : '') +
                  (f.padrao ? '<div class="sub">parcial: ' + f.padrao.n + ' com ' + pctTxt(f.padrao.pct) +
                    (f.foraPadrao ? ' · <span class="erro">' + f.foraPadrao + ' fora do padrão</span>' : '') + '</div>' : '') +
                  (f.acima ? '<div class="sub erro"><b>' + f.acima + ' pago(s) a mais · ' + U.brl(f.valorAcima) + '</b></div>' : '') +
                '</td>' +
                '<td class="mono">' + U.fComp(f.comp) + '</td>' +
                '<td class="num">' + f.total + '</td>' +
                '<td class="num">' + f.pagos + '</td>' +
                '<td class="num">' + (f.parciais || '—') + '</td>' +
                '<td class="num' + (f.naoPagos - (f.parciais || 0) ? ' erro' : '') + '">' + (f.naoPagos - (f.parciais || 0)) +
                  (f.semPagamento ? '<div class="sub">+' + f.semPagamento + ' sem pagamento</div>' : '') + '</td>' +
                '<td class="num">' + U.num(f.valorAberto) + '</td>' +
                '<td class="num">' + U.num(f.valorPago) + '</td>' +
                '<td class="num">' + U.num(f.valorTotal) + '</td></tr>' +
              (aberto ? detalhe(f) : '');
          }).join('') + '</tbody></table></div>'
        : (todosGrupos && todosGrupos.length ? '<div class="vazio"><strong>Nenhum fechamento com estes filtros.</strong></div>' :
          '<div class="vazio"><strong>Nenhum fechamento de produtividade encostou neste extrato.</strong>' +
          'Importe a produtividade e gere os títulos: os fechamentos aparecem aqui, pagos e não pagos.</div>'));
  }

  /* Relatório da produtividade: não pagos primeiro, pagos depois.
     Sem argumento sai tudo; com a chave, só aquele fechamento. */
  function exportarProdutividade(chave) {
    let grupos = S.gruposProdutividade(U.val('cn-banco'));
    if (chave) grupos = grupos.filter(function (f) { return f.chave === chave; });
    if (!grupos.length) return ERP.app.aviso('Nada de produtividade para exportar.', 'erro');
    const asp = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const linhas = [['Situação', 'Fechamento', 'Competência', 'Médico', 'Valor do fechamento',
                     'Data no extrato', 'Neste extrato', 'Já pago', 'Saldo a pagar', 'Acima do saldo', 'Pago em'].map(asp).join(';')];
    const rotulo = { acima: 'Pago a mais', nao_pago: 'Não pago', parcial: 'Pago parcial',
      identificado_parcial: 'Saiu parcial no extrato', identificado: 'Saiu no extrato', pago: 'Pago', sem_pagamento: 'Sem pagamento' };

    ['acima', 'nao_pago', 'parcial', 'identificado_parcial', 'identificado', 'pago', 'sem_pagamento'].forEach(function (sit) {
      grupos.forEach(function (f) {
        f.itens.filter(function (i) { return i.situacao === sit; }).forEach(function (i) {
          linhas.push([rotulo[sit], f.titulo || f.doc || 'Fechamento', U.fComp(f.comp), i.medico,
            U.num(i.valor), i.linha ? U.fData(i.linha.data) : '',
            i.linha && !i.conciliada ? U.num(Math.abs(i.linha.valor)) : '',
            U.num(i.pago_antes || 0), i.sem_pagamento ? '' : U.num(i.saldo_depois), i.excesso ? U.num(i.excesso) : '',
            i.pago_em ? U.fData(i.pago_em) : ''].map(asp).join(';'));
        });
      });
    });

    const nome = chave
      ? 'produtividade-' + String(grupos[0].titulo || grupos[0].doc || 'fechamento')
          .replace(/[^A-Za-z0-9-]+/g, '-').toLowerCase() + '.csv'
      : 'produtividade-pagamentos.csv';
    U.baixar(nome, linhas.join('\n'));
    ERP.app.aviso((linhas.length - 1) + ' linha(s) exportada(s), não pagos primeiro.', 'ok');
  }

  /* ── regras aprendidas ──────────────────────────────────*/
  function telaRegras() {
    const rs = S.regras();
    return '<div class="ajuda" style="margin:10px 0">A memória do sistema. Cada regra diz o que fazer ' +
      'quando aquele favorecido aparecer de novo no extrato — é assim que a conciliação vai ficando ' +
      'automática sem chutar por valor.</div>' +
      '<table><thead><tr><th>Quando aparecer</th><th>Fornecedor</th><th>Natureza</th>' +
      '<th>Centro</th><th class="num">Usos</th><th></th></tr></thead><tbody>' +
      (rs.length ? rs.map(function (r) {
        return '<tr><td class="desc mono">' + U.esc(r.chave) + '</td>' +
          '<td>' + U.esc((D.credor(r.credor) || {}).nome || '—') + '</td>' +
          '<td class="sub">' + U.esc(r.conta || '—') + '</td>' +
          '<td class="sub">' + U.esc((D.centro(r.centro) || {}).curto || '—') + '</td>' +
          '<td class="num">' + (r.usos || 0) + '</td>' +
          '<td class="acoes"><button class="btn-sm btn-cancelar" data-cn-rx="' + r.id + '">Excluir</button></td></tr>';
      }).join('')
        : '<tr><td colspan="6" class="vazio"><strong>Nenhuma regra ainda.</strong>' +
          'Elas nascem quando você lança uma linha e marca "lembrar disso".</td></tr>') +
      '</tbody></table>';
  }

  /* ── JÁ CONCILIADOS: uma conciliação por arquivo ───────
     Era uma lista só, de todas as linhas da conta desde o primeiro
     extrato — infinita. Agora abre nos últimos 30 dias, agrupada pelo
     arquivo importado: por fora, o resumo (arquivo, empresa, banco,
     período, entradas, saídas); clicando, tudo o que foi feito em
     cada linha daquele arquivo. Todas as contas por padrão, porque o
     resumo já diz de qual empresa e banco é cada arquivo. */
  const feitos = { de: null, ate: null, conta: '', abertos: new Set() };
  function filtroFeitos() {
    if (!feitos.de) { feitos.ate = U.hoje(); feitos.de = U.addDias(U.hoje(), -30); }
    return { de: feitos.de, ate: feitos.ate, banco: feitos.conta || null, abertos: Array.from(feitos.abertos) };
  }
  function telaFeitos() {
    const r = S.conciliacoesPorArquivo(filtroFeitos());
    const contas = D.bancos.filter(function (b) { return b.ativo !== false; });
    const NUM = 'style="width:130px"';
    return '<div class="filtros" style="margin-top:10px">' +
        '<div class="f"><label for="cf-de">De</label><input type="date" id="cf-de" value="' + U.esc(feitos.de) + '"></div>' +
        '<div class="f"><label for="cf-ate">até</label><input type="date" id="cf-ate" value="' + U.esc(feitos.ate) + '"></div>' +
        '<div class="f"><label for="cf-conta">Conta</label><select id="cf-conta"><option value="">todas as contas</option>' +
          contas.map(function (b) {
            const e = D.empresaPor(b.empresa);
            return '<option value="' + b.id + '"' + (feitos.conta === b.id ? ' selected' : '') + '>' +
              U.esc(b.apelido) + (e ? ' · ' + U.esc(e.apelido) : '') + '</option>';
          }).join('') + '</select></div>' +
        '<button class="btn-sm" id="cf-30" style="align-self:flex-end">Últimos 30 dias</button>' +
      '</div>' +
      '<div class="pr-confere"><span>Arquivos <b>' + r.grupos.length + '</b></span>' +
        '<span>Entradas <b>' + U.brl(r.entradas) + '</b></span>' +
        '<span>Saídas <b>' + U.brl(r.saidas) + '</b></span>' +
        /* Ignoradas à vista: nada sai da conciliação em silêncio. */
        '<span' + (r.ignoradas ? ' class="erro"' : '') + '>Ignoradas <b>' + r.ignoradas + '</b>' +
          (r.ignoradas ? ' (' + U.brl(r.valor_ignorado) + ')' : '') + '</span></div>' +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table class="rel" id="cf-tabela"><thead><tr>' +
        '<th style="width:22px"></th><th>Arquivo</th><th>Empresa</th><th>Banco</th><th>Período</th>' +
        '<th class="num" ' + NUM + '>Entradas</th><th class="num" ' + NUM + '>Saídas</th>' +
        '<th class="num" style="width:110px">Conciliadas</th></tr></thead><tbody>' +
      (r.grupos.length ? r.grupos.map(function (g) {
        const aberto = feitos.abertos.has(g.id);
        return '<tr class="cf-arq" data-cf-arq="' + U.esc(g.id) + '" style="cursor:pointer" title="clique para ver o que foi feito">' +
            '<td>' + (aberto ? '▾' : '▸') + '</td>' +
            '<td class="desc"><b>' + U.esc(g.arquivo) + '</b>' +
              (g.importado_em ? '<div class="sub">importado em ' + U.fData(g.importado_em) +
                (g.importado_por ? ' · ' + U.esc(String(g.importado_por).split(' ')[0]) : '') + '</div>' : '') + '</td>' +
            '<td>' + U.esc(g.empresa || '—') + '</td>' +
            '<td>' + U.esc(g.banco || '—') + '</td>' +
            '<td class="mono">' + (g.periodo_ini ? U.fData(g.periodo_ini) : '—') + ' a ' +
              (g.periodo_fim ? U.fData(g.periodo_fim) : '—') + '</td>' +
            '<td class="num">' + U.num(g.entradas) + '</td>' +
            '<td class="num erro">' + U.num(g.saidas) + '</td>' +
            '<td class="num">' + g.conciliadas + ' de ' + g.linhas +
              (g.pendentes ? '<div class="sub erro">' + g.pendentes + ' pendente(s)</div>' : '') +
              (g.ignoradas ? '<div class="sub">' + g.ignoradas + ' ignorada(s)</div>' : '') + '</td>' +
          '</tr>' +
          (aberto ? '<tr class="cf-detalhe"><td></td><td colspan="7" style="padding:0 0 10px">' + detalheArquivo(g) + '</td></tr>' : '');
      }).join('')
        : '<tr><td colspan="8" class="vazio"><strong>Nenhum arquivo de extrato neste período.</strong> ' +
          'Mude as datas ou a conta para ver conciliações mais antigas.</td></tr>') +
      '</tbody></table></div>';
  }

  /* Tudo o que foi feito no arquivo: cada linha, a que ela foi
     amarrada, e as ações de desfazer de sempre. */
  function detalheArquivo(g) {
    return '<table><thead><tr><th>Data</th><th>Extrato</th><th>O que foi feito</th><th>Situação</th></tr></thead><tbody>' +
      g.itens.map(function (l) {
        return '<tr>' + linhaBase(l, false) +
          '<td class="desc">' + (l.vinculo ? U.esc(l.vinculo) : '<span class="sub">—</span>') +
            (l.observacao ? '<div class="sub">' + U.esc(l.observacao) + '</div>' : '') + '</td>' +
          '<td>' + (l.situacao === 'conciliado'
            ? '<span class="badge b-pago">conciliado</span>'
            : l.situacao === 'ignorado'
              ? '<span class="badge b-cancelado">ignorado</span>'
              : '<span class="badge b-aberto">pendente</span>') +
            /* As ações de desfazer de cada linha continuam aqui: linha
               conciliada por engano, ignorada por engano, ou amarrada
               na linha errada. */
            (l.situacao === 'pendente' ? '' :
              '<div class="ap-acoes" style="margin-top:4px">' +
                (l.situacao === 'conciliado'
                  ? '<button class="btn-sm" data-desconc="' + l.id + '">Desfazer</button>' +
                    '<button class="btn-sm" data-reaponta="' + l.id + '">Trocar linha</button>' +
                    (['parcela', 'parcelas'].indexOf(l.alvo_tipo) > -1
                      ? '<button class="btn-sm" data-troca="' + l.id + '">Trocar título</button>' : '')
                  : '<button class="btn-sm" data-reabre="' + l.id + '">Reabrir</button>') +
              '</div>') +
          '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function ligarFeitos() {
    const tab = U.el('cf-tabela');
    if (!tab) return;
    tab.querySelectorAll('[data-cf-arq]').forEach(function (tr) {
      tr.addEventListener('click', function (ev) {
        if (ev.target.closest('button')) return;
        const id = this.dataset.cfArq;
        if (feitos.abertos.has(id)) feitos.abertos.delete(id); else feitos.abertos.add(id);
        render();
      });
    });
    const mudou = function () {
      feitos.de = U.val('cf-de') || feitos.de; feitos.ate = U.val('cf-ate') || feitos.ate;
      feitos.conta = U.val('cf-conta'); render();
    };
    ['cf-de', 'cf-ate', 'cf-conta'].forEach(function (id) { U.el(id).addEventListener('change', mudou); });
    U.el('cf-30').addEventListener('click', function () { feitos.de = null; filtroFeitos(); render(); });
  }

  /* ── ABA MÚTUOS (v199) ─────────────────────────────────
     Toda transferência entre contas do grupo — mútuo entre empresas e
     transferência entre contas da mesma empresa —, com os dois lados:
     de qual conta saiu, em qual entrou, e se cada lado já foi
     conciliado no extrato. Em cima, o saldo de mútuo entre as
     empresas (acumulado até a data final, não só o período). */
  const mut = { de: null, ate: null, ver: 'todas' };
  function filtroMut() {
    if (!mut.de) { mut.ate = U.hoje(); mut.de = U.hoje().slice(0, 4) + '-01-01'; }
    return mut;
  }
  const SIT_MUT = {
    casada: ['Casada e conciliada', 'ok-conf'],
    falta_entrada: ['Falta conciliar a entrada', 'erro'],
    falta_saida: ['Falta conciliar a saída', 'erro'],
    sem_extrato: ['Lançada à mão — sem extrato', 'sub']
  };
  function telaMutuos() {
    const f = filtroMut();
    const r = S.painelMutuos(f.de, f.ate);
    const ops = r.operacoes.filter(function (o) {
      return mut.ver === 'todas' || (mut.ver === 'abertas' ? o.situacao !== 'casada' :
        mut.ver === 'mutuo' ? o.mutuo : !o.mutuo);
    });
    const NUM = 'style="width:120px"';
    return '<div class="filtros" style="margin-top:10px">' +
        '<div class="f"><label for="mu-de">De</label><input type="date" id="mu-de" value="' + U.esc(f.de) + '"></div>' +
        '<div class="f"><label for="mu-ate">até</label><input type="date" id="mu-ate" value="' + U.esc(f.ate) + '"></div>' +
        '<div class="f"><label for="mu-ver">Mostrar</label><select id="mu-ver">' +
          [['todas', 'tudo'], ['abertas', 'só com lado pendente'], ['mutuo', 'só mútuos entre empresas'],
           ['propria', 'só transferências da mesma empresa']].map(function (v) {
            return '<option value="' + v[0] + '"' + (mut.ver === v[0] ? ' selected' : '') + '>' + v[1] + '</option>';
          }).join('') + '</select></div>' +
        '<button class="btn-sm" id="mu-30" style="align-self:flex-end">Últimos 30 dias</button>' +
        '<button class="btn-sm" id="mu-ano" style="align-self:flex-end">Este ano</button>' +
      '</div>' +
      '<h3 style="margin:12px 0 4px">Saldo de mútuo entre as empresas em ' + U.fData(f.ate) + '</h3>' +
      (r.saldos.length ? '<table class="rel" id="mu-saldos"><thead><tr><th>Quem deve</th><th>A quem</th>' +
          '<th class="num" ' + NUM + '>Antes de ' + U.fData(f.de) + '</th><th class="num" ' + NUM + '>Aumentou</th>' +
          '<th class="num" ' + NUM + '>Diminuiu</th><th class="num" ' + NUM + '>Saldo</th></tr></thead><tbody>' +
          r.saldos.map(function (x) {
            return '<tr><td>' + U.esc(x.devedora_nome) + '</td><td>' + U.esc(x.credora_nome) + '</td>' +
              '<td class="num">' + U.num(x.anterior) + '</td><td class="num">' + U.num(x.aumentou) + '</td>' +
              '<td class="num">' + U.num(x.diminuiu) + '</td><td class="num"><b>' + U.num(x.saldo) + '</b></td></tr>';
          }).join('') + '</tbody></table>'
        : '<div class="vazio">Nenhum mútuo entre empresas até ' + U.fData(f.ate) + '.</div>') +
      '<div class="pr-confere" style="margin-top:12px"><span>Operações no período <b>' + r.operacoes.length + '</b></span>' +
        '<span>Casadas e conciliadas <b>' + r.casadas + '</b></span>' +
        '<span' + (r.abertas ? ' class="erro"' : '') + '>Com lado pendente <b>' + r.abertas + '</b></span></div>' +
      '<div class="tabela-rolagem" style="margin:0 -14px"><table class="rel" id="mu-tabela"><thead><tr>' +
        '<th>Data</th><th>Tipo</th><th>Saiu de</th><th>Entrou em</th><th class="num" ' + NUM + '>Valor</th>' +
        '<th>Saída</th><th>Entrada</th><th>Situação</th></tr></thead><tbody>' +
      (ops.length ? ops.map(function (o) {
        const sit = SIT_MUT[o.situacao];
        const lado = (ok, d) => ok ? '✓ conciliada' + (d ? '<div class="sub">' + U.fData(d) + '</div>' : '') : '<span class="erro">pendente</span>';
        return '<tr data-mu-op="' + o.id + '"><td class="mono">' + U.fData(o.data) + '</td>' +
          '<td>' + o.tipo + (o.mutuo ? '<div class="sub">' + U.esc(o.devedora) + ' deve à ' + U.esc(o.credora) + '</div>' : '') + '</td>' +
          '<td class="desc">' + U.esc(o.origem_empresa) + '<div class="sub">' + U.esc(o.origem_conta) + '</div></td>' +
          '<td class="desc">' + U.esc(o.destino_empresa) + '<div class="sub">' + U.esc(o.destino_conta) + '</div></td>' +
          '<td class="num">' + U.num(o.valor) + '</td>' +
          '<td>' + lado(o.saida_conciliada, o.saida_data) + '</td>' +
          '<td>' + lado(o.entrada_conciliada, o.entrada_data) + '</td>' +
          '<td class="' + sit[1] + '">' + sit[0] + '</td></tr>';
      }).join('') : '<tr><td colspan="8" class="vazio">Nenhuma transferência no período.</td></tr>') +
      '</tbody></table></div>' +
      (r.cruzados.length ? '<div class="ajuda" style="margin-top:8px">Também entram no saldo acima ' + r.cruzados.length +
        ' pagamento(s) de nota de uma empresa feitos pela conta de outra (veja Relatórios › Mútuo entre empresas).</div>' : '') +
      '<div class="ajuda" style="margin-top:8px">Uma operação fica <b>casada</b> quando a saída (no extrato da conta que mandou) ' +
        'e a entrada (no extrato da conta que recebeu) estão conciliadas. Com um lado só, falta importar o extrato da outra ' +
        'conta ou classificar a linha dela em "Transferência / mútuo" — o sistema amarra no mesmo registro.</div>';
  }
  function ligarMutuos() {
    if (!U.el('mu-de')) return;
    const mudou = function () {
      mut.de = U.val('mu-de') || mut.de; mut.ate = U.val('mu-ate') || mut.ate; mut.ver = U.val('mu-ver'); render();
    };
    ['mu-de', 'mu-ate', 'mu-ver'].forEach(function (id) { U.el(id).addEventListener('change', mudou); });
    U.el('mu-30').addEventListener('click', function () { mut.ate = U.hoje(); mut.de = U.addDias(U.hoje(), -30); render(); });
    U.el('mu-ano').addEventListener('click', function () { mut.de = null; filtroMut(); render(); });
  }

  /* Recebimento abaixo do líquido esperado não tem resposta certa
     sozinha: pode ser glosa/multa de verdade, ou só faltou completar.
     Em vez de forçar uma escolha na hora (o antigo confirm() só dava
     OK/Cancelar, sem chance de recuar), mostra os números num modal de
     verdade — com Quitar, Manter resíduo, e o X/Fechar de sempre pra
     quem preferir não decidir agora e ir corrigir o faturamento ou
     lançar uma glosa manual antes de voltar. */
  /* Liga as três ações de desfazer da aba "já conciliados". */
  /* v235: TROCAR O TÍTULO de uma linha conciliada. Desfaz o pagamento
     que a conciliação registrou e abre a linha nos possíveis, com a
     lista de títulos, para escolher o certo. */
  function trocarTitulo(id) {
    const l = S.linhasExtrato().find(function (x) { return x.id === id; }) || {};
    ERP.app.modal({
      titulo: 'Trocar o título desta conciliação',
      corpo: '<div class="ajuda"><b>' + U.fData(l.data) + ' · ' + U.esc(S.nomeDaLinha(l).slice(0, 40)) + ' · ' +
          U.brl(Math.abs(l.valor || 0)) + '</b> — ' + U.esc(l.vinculo || '') + '</div>' +
        '<div class="ajuda">O pagamento que a conciliação registrou nesse título é desfeito (o título volta a ' +
          'ficar em aberto) e a linha vai para <b>Vínculos possíveis</b>, já aberta, para você escolher o ' +
          'título certo.</div>' +
        '<label for="tv-motivo">Por quê?</label><input id="tv-motivo" placeholder="ex.: era do outro projeto do médico">',
      acoes: [{ txt: 'Trocar', cls: 'btn-aprovar', fn: function () {
        const r = S.trocarVinculo(id, U.val('tv-motivo'));
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        aba = 'possiveis'; sel.clear(); abertaLinha = id; filtroDir = 'todos';
        render(); ERP.app.atualizarContadores();
        ERP.app.aviso('Vínculo desfeito — escolha o título certo na linha aberta.', 'ok');
      } }]
    });
  }
  function ligarDesfazer() {
    document.querySelectorAll('[data-troca]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); trocarTitulo(this.dataset.troca); });
    });
    document.querySelectorAll('[data-desconc]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.desconc;
        /* v362: entrada conciliada com recebimento — desfazer estorna a
           baixa junto (antes recusava e não havia onde estornar). */
        const ln = S.st.linhas.find(function (x) { return x.id === id; }) || {};
        const ehReceb = ln.alvo_tipo === 'receber';
        ERP.app.modal({
          titulo: 'Desfazer a conciliação',
          corpo: '<label>Por quê?</label><input id="dc-motivo" placeholder="ex.: amarrei na linha errada">' +
            (ehReceb
              ? '<div class="ajuda">A linha volta para pendente e <b>o recebimento que ela lançou é estornado</b>: o título volta a ' +
                'ficar em aberto nesse valor. Entrada lançada pela própria conciliação (sem nota) é cancelada.</div>'
              : '<div class="ajuda">A linha volta para pendente e pode ser conciliada de novo. ' +
                'Se houver pagamento liquidado atrás dela, o sistema recusa e explica — nesse caso o ' +
                'caminho é estornar o pagamento, ou trocar a linha.</div>'),
          acoes: [{ txt: ehReceb ? 'Desfazer e estornar o recebimento' : 'Desfazer', cls: 'btn-aprovar', fn: function () {
            const r = ehReceb ? S.estornarRecebimentoDaLinha(id, U.val('dc-motivo')) : S.desconciliar(id, U.val('dc-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); render();
            ERP.app.aviso('Conciliação desfeita — a linha voltou para pendente.', 'ok');
          } }]
        });
      });
    });
    document.querySelectorAll('[data-reabre]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = S.reabrirLinha(this.dataset.reabre, 'reaberta na tela');
        if (ERP.app.erroDoRetorno(r)) return;
        render();
        ERP.app.aviso('Linha reaberta — voltou para a fila de conciliação.', 'ok');
      });
    });
    document.querySelectorAll('[data-reaponta]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.reaponta;
        const atual = S.linhasExtrato({}).find(function (x) { return x.id === id; }) || {};
        /* Candidatas: pendentes da mesma conta e do mesmo valor — é o
           caso real, a mesma saída registrada na linha errada. */
        const cand = S.linhasExtrato({ banco: atual.banco }).filter(function (x) {
          return x.situacao === 'pendente' &&
            Math.abs(Math.abs(x.valor) - Math.abs(atual.valor)) < 0.02;
        });
        if (!cand.length) {
          return ERP.app.aviso('Não há outra linha pendente desta conta com o mesmo valor.', 'erro');
        }
        ERP.app.modal({
          titulo: 'Trocar a linha que comprova o pagamento',
          corpo: '<div class="ajuda">O pagamento não muda — muda a linha do extrato que o ' +
            'comprova. Use quando a conciliação foi feita na linha errada e o dinheiro saiu mesmo.</div>' +
            '<label>Linha correta</label><select id="rp-nova">' +
            cand.map(function (x) {
              return '<option value="' + x.id + '">' + U.fData(x.data) + ' · ' +
                U.brl(Math.abs(x.valor)) + ' · ' + U.esc((x.memo || '').slice(0, 44)) + '</option>';
            }).join('') + '</select>' +
            '<label>Motivo</label><input id="rp-motivo" placeholder="ex.: a saída foi a do dia 12">',
          acoes: [{ txt: 'Trocar', cls: 'btn-aprovar', fn: function () {
            const r = S.reapontarConciliacao(id, U.val('rp-nova'), U.val('rp-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); render();
            ERP.app.aviso('Vínculo movido para a outra linha.', 'ok');
          } }]
        });
      });
    });
  }

  /* Boleto pago com atraso: o extrato veio MAIOR que o título. A
     diferença entra como juros (e multa, se houver) no pagamento — o
     título continua com o valor da nota. O campo já vem com a
     diferença inteira em juros; quem concilia separa a multa se o
     boleto mostrar. */
  /* v239: PIX acima do saldo do médico. Não é juros: é pago a mais.
     Conciliar baixa o repasse pelo saldo e abre a pendência do excesso. */
  function perguntarPagoAMais(r, aoConfirmar) {
    ERP.app.modal({
      titulo: 'Pago a mais',
      corpo: '<div class="ajuda">' + U.esc(r.erro) + '</div>' +
        '<div class="resumo-linha"><span>No extrato</span><span class="v">' + U.brl(r.total) + '</span></div>' +
        '<div class="resumo-linha"><span>Saldo a pagar do médico</span><span class="v">' + U.brl(r.saldo) + '</span></div>' +
        '<div class="resumo-linha"><span><b>Pago a mais</b></span><span class="v erro"><b>' + U.brl(r.diferenca) + '</b></span></div>' +
        '<div class="ajuda" style="margin-top:8px">Conciliando, o repasse é baixado pelo saldo e o excesso fica ' +
          '<b>pendente de tratamento</b> na aba Produtividade: aguardar a devolução do médico ou abater na próxima ' +
          'produtividade dele.</div>',
      acoes: [{ txt: 'Conciliar e registrar o pago a mais', cls: 'btn-aprovar', fn: function () {
        ERP.app.fecharModal(); aoConfirmar();
      } }]
    });
  }
  function perguntarEncargos(r, aoInformar) {
    const dif = r.diferenca || 0;
    ERP.app.modal({
      titulo: 'Pago a maior que o título',
      corpo: '<div class="ajuda">O extrato saiu por <b>' + U.brl(r.total || 0) + '</b>' +
        (r.saldo !== undefined ? ' e o título é de <b>' + U.brl(r.saldo) + '</b>' : '') +
        ' — diferença de <b>' + U.brl(dif) + '</b>. Se foi pago com atraso, informe os encargos: ' +
        'o título fica com o valor da nota e a diferença vai como juros/multa no pagamento.</div>' +
        '<div class="row2"><div><label for="cj-juros">Juros</label>' +
          '<input id="cj-juros" inputmode="decimal" value="' + U.num(dif) + '"></div>' +
        '<div><label for="cj-multa">Multa</label><input id="cj-multa" inputmode="decimal" value="0,00"></div></div>' +
        '<div class="ajuda" id="cj-soma"></div>',
      acoes: [{ txt: 'Vincular com juros/multa', cls: 'btn-pagar', fn: function () {
        const vj = U.val('cj-juros'), vm = U.val('cj-multa');
        if (!U.valorValido(vj) || !U.valorValido(vm)) return ERP.app.aviso('Juros e multa: use 00.000,00.', 'erro');
        const j = U.parseValor(vj) || 0, m = U.parseValor(vm) || 0;
        ERP.app.fecharModal();
        aoInformar({ juros: j, multa: m });
      } }],
      aoAbrir: function () {
        const soma = function () {
          const t = Math.round(((U.parseValor(U.val('cj-juros')) || 0) + (U.parseValor(U.val('cj-multa')) || 0)) * 100) / 100;
          U.el('cj-soma').textContent = 'Juros + multa: ' + U.brl(t) +
            (Math.abs(t - dif) > 0.005 ? ' — a diferença é ' + U.brl(dif) + '.' : ' — fecha com a diferença.');
        };
        ['cj-juros', 'cj-multa'].forEach(function (id) { U.el(id).addEventListener('input', soma); });
        soma();
      }
    });
  }

  /* v320: RECEBIMENTO DIFERENTE DO ESPERADO — o que houve?
     Acima do líquido: o cliente reteve menos imposto (informe o que ele
     reteve de cada um) ou pagou a nota cheia. Abaixo: reteve mais
     (informe), teve glosa/multa (quita) ou fica resíduo a receber.
     A retenção por tributo é o que a previsão de impostos usa — por
     isso ela é pedida imposto a imposto, não só o total.
     `aoDecidir` recebe { decisao, retencoes_reais }. Serve também à
     baixa manual do contas a receber (ERP.conciliacao.perguntarRecebimento). */
  const TRIB_REC = ['IRRF', 'ISS', 'INSS', 'PIS', 'COFINS', 'CSLL'];
  function perguntarResiduo(r, aoDecidir) { return perguntarRecebimento(r, aoDecidir); }
  function perguntarRecebimento(r, aoDecidir) {
    const prev = {};
    (r.retencoes_previstas || []).forEach(function (x) { prev[String(x.tributo).toUpperCase()] = (prev[String(x.tributo).toUpperCase()] || 0) + x.valor; });
    const tribs = TRIB_REC.concat(Object.keys(prev).filter(function (t) { return TRIB_REC.indexOf(t) < 0; }));
    const acima = r.decidir === 'retencao_acima';
    const cheiaPossivel = Math.abs((r.valor || 0) - (r.restante_bruto || 0)) <= 0.05;
    const btn = function (id, txt, cls) { return '<button type="button" class="' + cls + '" id="' + id + '" style="margin:3px 6px 0 0">' + txt + '</button>'; };
    ERP.app.modal({
      titulo: acima ? 'Recebimento acima do esperado' : 'Recebimento abaixo do esperado',
      fecharTxt: 'Decidir depois',
      corpo: '<div class="ajuda' + (acima ? ' erro' : '') + '">' + U.esc(r.mensagem) + '</div>' +
        (r.numero ? '<div class="resumo-linha"><span>Nota</span><span class="v">' + U.esc(r.numero) +
          (r.cliente ? ' <span class="sub">' + U.esc(String(r.cliente).slice(0, 50)) + '</span>' : '') + '</span></div>' : '') +
        '<div class="resumo-linha"><span>Bruto da nota</span><span class="v">' + U.brl(r.bruto) + '</span></div>' +
        (r.ja_recebido > 0.004 ? '<div class="resumo-linha"><span>Já recebido antes</span><span class="v">' + U.brl(r.ja_recebido) + '</span></div>' : '') +
        '<div class="resumo-linha"><span>Entrou agora</span><span class="v"><b>' + U.brl(r.valor) + '</b></span></div>' +
        '<h2 style="font-size:12px;margin:12px 0 4px">Retenção que o cliente fez</h2>' +
        '<table class="parcelas" style="margin:0"><thead><tr><th>Tributo</th><th class="num">Previsto</th><th class="num">Retido de fato</th></tr></thead><tbody>' +
          tribs.map(function (t) {
            return '<tr><td>' + t + '</td><td class="num sub">' + (prev[t] ? U.brl(prev[t]) : '—') + '</td>' +
              '<td><input class="num" data-rr="' + t + '" inputmode="decimal" style="width:120px" value="' + U.num(prev[t] || 0) + '"></td></tr>';
          }).join('') +
          '<tr><td><b>Total</b></td><td class="num">' + U.brl(r.retido_previsto || 0) + '</td><td class="num"><b id="rr-tot"></b></td></tr>' +
        '</tbody></table>' +
        '<div id="rr-res" class="resumo-linha" style="margin-top:8px"></div>' +
        '<div id="rr-botoes" style="margin-top:6px">' +
          btn('rr-registrar', 'Registrar com esta retenção', 'btn-aprovar') +
          (cheiaPossivel ? btn('rr-cheia', 'Pagou a nota cheia, sem retenção', 'btn-pagar') : '') +
          btn('rr-quitar', 'Quitar: o que falta é glosa/multa', 'btn-pagar') +
          btn('rr-residual', 'Manter o que falta em aberto', 'btn-sm') +
        '</div>' +
        '<div class="ajuda" style="margin-top:8px">Ajuste o "Retido de fato" pelo comprovante do cliente. A retenção ' +
          'informada vira a do título, imposto por imposto, e é ela que entra na previsão de impostos.</div>',
      aoAbrir: function () {
        const ler = function () {
          return tribs.map(function (t) {
            const v = U.parseValor(document.querySelector('[data-rr="' + t + '"]').value);
            return { tributo: t, valor: isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0 };
          });
        };
        const editou = function (ls) {
          return ls.some(function (x) { return Math.abs(x.valor - (prev[x.tributo] || 0)) > 0.004; });
        };
        let estado = {};
        const atualizar = function () {
          const ls = ler();
          const tot = Math.round(ls.reduce(function (a, x) { return a + x.valor; }, 0) * 100) / 100;
          const liq = Math.round((r.bruto - tot - (r.glosa_prevista || 0) - (r.ja_recebido || 0)) * 100) / 100;
          const falta = Math.round((liq - r.valor) * 100) / 100;
          U.el('rr-tot').textContent = U.brl(tot);
          const bate = Math.abs(falta) <= 0.05;
          U.el('rr-res').innerHTML = '<span>Com esta retenção, o líquido a receber é ' + U.brl(liq) + '</span><span class="v' +
            (bate ? '' : ' erro') + '">' + (bate ? 'bate com o que entrou' : falta > 0 ? 'falta ' + U.brl(falta) : 'entrou ' + U.brl(-falta) + ' a mais — confira') + '</span>';
          /* só aparece o que serve para o que está na tela */
          const mostra = function (id, sim) { const b = U.el(id); if (!b) return; b.disabled = !sim; b.style.display = sim ? '' : 'none'; };
          mostra('rr-registrar', bate);
          mostra('rr-quitar', falta > 0.05);
          mostra('rr-residual', falta > 0.05);
          U.el('rr-quitar').textContent = falta > 0.05 ? 'Quitar: ' + U.brl(falta) + ' de glosa/multa' : 'Quitar: o que falta é glosa/multa';
          U.el('rr-residual').textContent = falta > 0.05 ? 'Manter ' + U.brl(falta) + ' em aberto' : 'Manter o que falta em aberto';
          estado = { ls: ls, editou: editou(ls) };
        };
        document.querySelectorAll('[data-rr]').forEach(function (inp) { inp.addEventListener('input', atualizar); });
        const enviar = function (decisao, comRet) {
          ERP.app.fecharModal();
          aoDecidir({ decisao: decisao, retencoes_reais: comRet ? estado.ls : undefined });
        };
        U.el('rr-registrar').addEventListener('click', function () { enviar('quitar', true); });
        if (U.el('rr-cheia')) U.el('rr-cheia').addEventListener('click', function () { enviar('nota_cheia', false); });
        U.el('rr-quitar').addEventListener('click', function () { enviar('quitar', estado.editou); });
        U.el('rr-residual').addEventListener('click', function () { enviar('residual', estado.editou); });
        atualizar();
      }
    });
  }

  /* ── painel de candidatos ───────────────────────────────*/
  function painel(l, cands) {
    return '<tr><td colspan="7" style="background:#fafbfc;padding:10px 8px">' +
      '<div class="ajuda" style="margin:0 0 6px">Extrato: <b>' + U.brl(Math.abs(l.valor)) + '</b> em ' +
        U.fData(l.data) + ' · ' + U.esc((l.contraparte || l.memo || '').slice(0, 48)) + '</div>' +
      '<table style="margin:0"><thead><tr><th>Título no sistema</th><th>Comp.</th><th>O que é</th>' +
      '<th class="num">Líquido</th><th class="num">Bruto</th><th class="num">Diferença p/ o extrato</th>' +
      '<th class="num">Dias</th><th></th></tr></thead><tbody>' +
      cands.map(function (c) {
        return '<tr><td class="desc">' + nomeCandidato(c) + '</td>' +
          '<td class="mono"><b>' + compTxt(c.competencia) + '</b></td>' +
          '<td class="sub">' + U.esc(c.detalhe) + '</td>' +
          /* Líquido e bruto em colunas próprias: são dois números
             diferentes e a pessoa precisa saber qual bateu. */
          '<td class="num">' + U.brl(c.valor) + '</td>' +
          '<td class="num sub">' + ((c.valorBruto !== undefined && c.valorBruto !== null &&
            Math.abs(c.valorBruto - c.valor) > 0.005) ? U.brl(c.valorBruto) : '—') + '</td>' +
          difCelula(Math.abs(l.valor), c) +
          '<td class="num sub">' + c.dias + '</td>' +
          '<td class="acoes"><button class="btn-sm btn-pagar" data-cn-ok="' + l.id +
            '" data-tipo="' + c.tipo + '" data-alvo="' + c.id + '">Vincular</button></td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="ap-acoes" style="margin-top:8px">' +
        '<button class="btn-sm" data-cn-buscar="' + l.id + '">Buscar outro título</button>' +
        (l.saida > 0
          ? '<button class="btn-sm" data-cn-lanc="' + l.id + '">Lançar como despesa</button>'
          : '<button class="btn-sm" data-cn-rec="' + l.id + '">Lançar como receita</button>') +
        '<button class="btn-sm" data-cn-mutuo="' + l.id + '">Transferência / mútuo</button>' + botaoSocio(l) + botaoAplic(l) +
        '<button class="btn-sm btn-cancelar" data-cn-ign="' + l.id + '">Ignorar</button>' +
      '</div></td></tr>';
  }

  /* Entrada do extrato que não é baixa de nota: reembolso, resgate de
     aplicação, aporte, estorno de fornecedor. Nasce recebida, na data
     do extrato. */
  function lancarReceita(id) {
    const l = S.linhasExtrato().find(function (x) { return x.id === id; });
    if (!l) return;
    let modo = 'cliente';
    const nomeSugerido = (S.nomeDaLinha(l) || l.memo || '').slice(0, 60);

    const corpoOutra =
      '<label>Descrição</label><input id="rc-desc" value="' + U.esc(nomeSugerido) + '">' +
      '<div class="row2"><div><label>Natureza *</label><select id="rc-conta">' +
        D.plano.filter(function (x) { return x.nivel === 2 && (x.pai === '1' || x.pai === '10'); })
          .map(function (x) {
            return '<option value="' + x.cod + '">' + U.esc(x.cod + ' ' + x.nome) + '</option>';
          }).join('') + '</select></div>' +
      '<div><label>Centro de custo</label><select id="rc-centro">' +
        D.centros.filter(function (c) { return c.ativo; }).map(function (c) {
          return '<option value="' + c.id + '"' + (c.id === 'cc100' ? ' selected' : '') + '>' +
            U.esc(c.curto || c.nome) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="ajuda">Para reembolso, resgate de aplicação, aporte ou estorno de fornecedor — ' +
      'entrada que não é baixa de nota. Nasce recebida, na data do extrato, e entra no fluxo realizado.</div>';

    const corpoCliente =
      '<label>Cliente</label><div style="display:flex;gap:6px">' +
      '<input id="rc-cliente" list="dl-rc-clientes" style="flex:1" value="' + U.esc(nomeSugerido) + '">' +
      '<button type="button" class="btn-sm" id="rc-novo-cliente">+ cadastrar</button></div>' +
      '<datalist id="dl-rc-clientes">' + D.clientes.map(function (c) {
        return '<option value="' + U.esc(c.nome) + '">'; }).join('') + '</datalist>' +
      '<label>Projeto *</label><select id="rc-projeto">' +
        D.centros.filter(function (c) { return c.ativo && c.tipo === 'projeto'; }).map(function (c) {
          return '<option value="' + c.id + '">' + U.esc(c.curto || c.nome) + '</option>'; }).join('') + '</select>' +
      '<div class="row2"><div><label>Nº da NF (se souber)</label><input id="rc-numero"></div>' +
      '<div><label>Competência</label><input type="month" id="rc-comp" value="' + U.compDe(l.data) + '"></div></div>' +
      '<div class="ajuda">Cria a NF/título já recebido, na data do extrato — sem esperar o lançamento ' +
      'no Faturamento. Sem retenção presumida: se o cliente reteve algo, ajuste depois no título.</div>';

    const ligarCliente = function () {
      if (!U.el('rc-novo-cliente')) return;
      U.el('rc-novo-cliente').addEventListener('click', function () {
        ERP.cadastros.editarCliente(null, function (clienteId) {
          const c = D.clientes.find(function (x) { return x.id === clienteId; });
          if (!c) return;
          U.setVal('rc-cliente', c.nome);
          if (c.centro_padrao) U.setVal('rc-projeto', c.centro_padrao);
        });
      });
    };

    ERP.app.modal({
      titulo: 'Lançar recebimento não reconhecido · ' + U.brl(Math.abs(l.valor)),
      corpo:
        '<div class="resumo-linha"><span>Histórico</span><span class="v">' + U.esc(l.memo) + '</span></div>' +
        '<div class="ap-acoes" style="margin-bottom:10px">' +
          '<button type="button" class="btn-sm btn-aprovar" data-rc-modo="cliente">Pagamento de cliente</button>' +
          '<button type="button" class="btn-sm" data-rc-modo="outra">Outra receita</button>' +
        '</div>' +
        '<div id="rc-corpo">' + corpoCliente + '</div>',
      aoAbrir: function () {
        document.querySelectorAll('[data-rc-modo]').forEach(function (b) {
          b.addEventListener('click', function () {
            modo = this.dataset.rcModo;
            const btnClicado = this;
            document.querySelectorAll('[data-rc-modo]').forEach(function (x) {
              x.classList.toggle('btn-aprovar', x === btnClicado);
            });
            U.el('rc-corpo').innerHTML = modo === 'cliente' ? corpoCliente : corpoOutra;
            if (modo === 'cliente') ligarCliente();
          });
        });
        ligarCliente();
      },
      acoes: [{ txt: 'Lançar e conciliar', cls: 'btn-aprovar', fn: function () {
        if (modo === 'cliente') {
          const nomeCliente = U.val('rc-cliente');
          const cli = nomeCliente ? D.clientes.find(function (x) {
            return x.nome.toUpperCase() === nomeCliente.toUpperCase(); }) : null;
          const r = S.lancarReceberAvulso(id, {
            cliente_nome: nomeCliente, cliente_doc: cli ? cli.documento : null,
            centro: U.val('rc-projeto'), numero: U.val('rc-numero'), competencia: U.val('rc-comp')
          });
          if (ERP.app.erroDoRetorno(r)) return;
          ERP.app.fecharModal();
          abertaLinha = null;
          render();
          ERP.app.aviso('Recebimento lançado e linha conciliada.', 'ok');
        } else {
          const r = S.lancarReceitaDoExtrato(id, {
            descricao: U.val('rc-desc'), conta: U.val('rc-conta'), centro: U.val('rc-centro')
          });
          if (ERP.app.erroDoRetorno(r)) return;
          ERP.app.fecharModal();
          abertaLinha = null;
          render();
          ERP.app.aviso('Receita lançada e linha conciliada.', 'ok');
        }
      } }]
    });
  }

  /* ── busca manual na lista completa ─────────────────────*/
  function buscar(id) {
    const l = S.linhasExtrato().find(function (x) { return x.id === id; });
    const entrada = l.entrada > 0;
    /* v290: numa ENTRADA, além do contas a receber, dá para procurar
       a DEVOLUÇÃO aguardada (pago a mais) e o TÍTULO JÁ PAGO que está
       sendo devolvido — o médico que recebeu e não devia. */
    let modo = 'receber';
    const lista = entrada
      ? S.contasReceber().filter(function (r) {
          return ['previsto', 'faturado'].indexOf(r.status) > -1; })
      : S.todasParcelas().filter(function (p) {
          return ['aberto', 'parcial', 'previsto'].indexOf(p.status) > -1; });
    const centroTxt = function (p) {
      const c = D.centro((p.rateio || [])[0] ? p.rateio[0].centro : p.centro) || {};
      return { centro: c.curto || '', codigo: c.codigo_hospital || '' };
    };
    const linhasDevolucao = function (qual) {
      const compL = U.compDe(l.data);
      const lst = qual === 'pam'
        ? S.pagosAMais({ abertos: true }).map(function (x) {
            const ct = centroTxt(x.parcela);
            return { id: x.id, tipo: 'devolucao', nome: x.medico, doc: 'pago a mais', valor: x.resta,
              data: x.data, competencia: x.competencia, centro: ct.centro, codigo: ct.codigo };
          })
        : S.titulosPagosParaDevolucao().map(function (p) {
            const ct = centroTxt(p);
            const dev = (p.pagos_a_mais || []).reduce(function (a, e) { return a + (e.devolvido || 0); }, 0);
            return { id: p.id, tipo: 'devolucao_titulo', nome: ERP.lancamento.nomeCredor(p.credor),
              doc: (p.doc || '') + ' pago', valor: Math.round((S.pagoDe(p.id) - dev) * 100) / 100,
              data: p.pago_em || p.venc, competencia: p.comp, centro: ct.centro, codigo: ct.codigo };
          });
      return lst.map(function (o) {
        o.dif = Math.round((Math.abs(l.valor) - o.valor) * 100) / 100;
        o.outroMes = false;
        return o;
      }).sort(function (a, b) { return Math.abs(a.dif) - Math.abs(b.dif); });
    };

    /* O que o motor já reconheceu vem no topo, com o pagamento nosso
       já baixado incluído — é ele que resolve a linha, e era ele que
       faltava. */
    const sugeridos = S.candidatos(l).slice(0, 4);
    const compLinha = U.compDe(l.data);
    /* Saída que paga vários títulos de uma vez (DARF único, guia que
       junta encargos): grupos que fecham o valor exato + seleção manual. */
    const grupos = entrada ? [] : S.gruposQueFecham(l);
    /* v274: folha que o banco juntou numa saída só — salários de
       pessoas diferentes que somam exatamente a linha. */
    const gruposFolha = entrada ? [] : S.gruposDaFolha(l);
    const multi = {};   // id do título → saldo, marcados pra vincular juntos
    const alvoLinha = Math.round(Math.abs(l.valor) * 100) / 100;

    let linhas = lista.map(function (x) {
      const o = entrada
        ? { id: x.id, tipo: 'receber', nome: x.cliente_nome, doc: 'NF ' + x.numero,
            valor: x.valor_liquido, valorBruto: x.valor_bruto, data: x.vencimento,
            competencia: x.competencia,
            centro: (D.centro(x.centro) || {}).curto || '', codigo: (D.centro(x.centro) || {}).codigo_hospital || '' }
        : { id: x.id, tipo: 'parcela', nome: ERP.lancamento.nomeCredor(x.credor),
            doc: x.doc || '', valor: S.saldoDe(x) || x.valor, data: x.venc,
            competencia: x.comp,
            centro: (D.centro((x.rateio || [])[0] ? x.rateio[0].centro : x.centro) || {}).curto || '',
            codigo: (D.centro((x.rateio || [])[0] ? x.rateio[0].centro : x.centro) || {}).codigo_hospital || '' };
      o.dif = Math.round((Math.abs(l.valor) - o.valor) * 100) / 100;
      /* Conta recorrente tem parcela igual todo mês. Ordenar só por
         proximidade de valor punha a do mês seguinte em primeiro lugar,
         e vincular ali quita o mês errado. */
      o.outroMes = U.compDe(o.data || l.data) !== compLinha;
      return o;
    }).sort(function (a, b) {
      return (a.outroMes ? 1 : 0) - (b.outroMes ? 1 : 0) ||
             Math.abs(a.dif) - Math.abs(b.dif);
    });

    const linhasReceber = linhas;
    /* v349: títulos do HISTÓRICO IMPORTADO que estão pagos só no papel.
       Montados uma vez, e só quando alguém pede — a conciliação não
       fica mais lenta por isso. */
    let cacheHist = null;
    const linhasHistorico = function () {
      if (!cacheHist) {
        cacheHist = S.parcelasHistoricoPagas().map(function (h) {
          const x = h.parcela;
          const ct = centroTxt(x);
          return { id: x.id, tipo: 'historico', nome: ERP.lancamento.nomeCredor(x.credor), doc: 'pago no histórico',
            valor: x.valor, data: x.venc, competencia: x.comp, centro: ct.centro, codigo: ct.codigo,
            arquivo: h.arquivo, outroMes: false };
        });
      }
      const arq = U.val('bs-hist-arq');
      return cacheHist.filter(function (o) { return !arq || o.arquivo === arq; }).map(function (o) {
        o.dif = Math.round((Math.abs(l.valor) - o.valor) * 100) / 100;
        return o;
      }).sort(function (a, b) { return Math.abs(a.dif) - Math.abs(b.dif) || (b.competencia || '').localeCompare(a.competencia || ''); });
    };
    const desenha = (busca) => {
      const f = (busca || '').toUpperCase();
      const hist = !entrada && modo === 'historico';
      if (U.el('bs-hist-filtro')) U.el('bs-hist-filtro').style.display = hist ? '' : 'none';
      if (!entrada) {
        const segS = U.el('bs-modo-s');
        if (segS) segS.querySelectorAll('button').forEach(function (b) {
          b.className = 'btn-sm' + (b.dataset.modo === modo ? ' btn-aprovar' : '');
        });
        if (hist && f.trim().length < 3) {
          U.el('bs-lista').innerHTML = '<div class="ajuda" style="padding:10px">Digite ao menos <b>3 letras do nome do médico</b> ' +
            '(ou o projeto) para procurar entre os títulos do histórico importado marcados como pagos.</div>';
          return;
        }
        linhas = hist ? linhasHistorico() : linhasReceber;
      }
      if (entrada) {
        linhas = modo === 'receber' ? linhasReceber : linhasDevolucao(modo);
        const seg = U.el('bs-modo');
        if (seg) seg.querySelectorAll('button').forEach(function (b) {
          b.className = 'btn-sm' + (b.dataset.modo === modo ? ' btn-aprovar' : '');
        });
      }
      const vis = linhas.filter(function (x) {
        return !f || (x.nome + ' ' + x.doc + ' ' + x.centro + ' ' + x.codigo + ' ' + (x.competencia ? U.fComp(x.competencia) : '')).toUpperCase().indexOf(f) > -1;
      }).slice(0, 60);
      /* v377: marcar vários também no contas a receber (duas NFs pagas
         com um crédito só) */
      const podeMarcar = entrada ? modo === 'receber' : !hist;
      const somaMulti = Math.round(Object.keys(multi).reduce(function (a, k) { return a + multi[k]; }, 0) * 100) / 100;
      U.el('bs-lista').innerHTML =
        (gruposFolha.length && !busca
          ? '<div class="ajuda"><b>Pagamento de folha agrupado pelo banco</b> — estes títulos da folha fecham o valor EXATO da linha:</div>' +
            '<table><tbody>' + gruposFolha.map(function (g, gi) {
              return '<tr><td class="desc">' + g.nomes.map(function (n, i) { return U.esc(n) + ' <span class="sub">' + U.num(g.valores[i]) + '</span>'; }).join('<br>') +
                '<div class="sub">' + g.ids.length + ' títulos · comp. ' + (g.competencia !== '-' ? U.fComp(g.competencia) : '—') + '</div></td>' +
                '<td class="num">' + U.brl(g.valor) + '</td>' +
                '<td class="acoes"><button class="btn-sm btn-aprovar" data-grupo-folha="' + gi + '">Vincular os ' + g.ids.length + '</button></td></tr>';
            }).join('') + '</tbody></table>'
          : '') +
        (grupos.length && !busca
          ? '<div class="ajuda">Juntos, estes títulos fecham o valor da linha:</div><table><tbody>' +
            grupos.map(function (g, gi) {
              return '<tr><td class="desc">' + U.esc(g.descricao) + '<div class="sub">' + g.ids.length + ' títulos</div></td>' +
                '<td class="num">' + U.brl(g.valor) + '</td>' +
                '<td class="acoes"><button class="btn-sm btn-aprovar" data-grupo="' + gi + '">Vincular os ' + g.ids.length + '</button></td></tr>';
            }).join('') + '</tbody></table>'
          : '') +
        (podeMarcar
          ? '<div class="dif ' + (Math.abs(somaMulti - alvoLinha) < 0.01 && Object.keys(multi).length > 1 ? 'ok' : '') +
              '" style="margin:8px 0">Marcados: ' + Object.keys(multi).length + ' título(s), ' + U.brl(somaMulti) +
              ' de ' + U.brl(alvoLinha) +
              (Object.keys(multi).length > 1 ? ' <button class="btn-sm btn-aprovar" id="bs-multi-ok"' +
                (Math.abs(somaMulti - alvoLinha) < 0.01 ? '' : ' disabled') + '>Vincular marcados</button>' : '') +
              /* v274: soma que não bate — informa o pago de cada um e quita a diferença */
              (Object.keys(multi).length >= 1 && Math.abs(somaMulti - alvoLinha) >= 0.01
                ? ' <button class="btn-sm" id="bs-multi-dif">Vincular com diferença…</button>' : '') + '</div>'
          : '') +
        (sugeridos.length && !busca && modo === 'receber'
          ? '<div class="ajuda">Reconhecidos pelo sistema para esta linha:</div>' +
            '<table><tbody>' + sugeridos.map(function (c) {
              return '<tr><td class="desc">' + nomeCandidato(c) +
                '<div class="sub">' + U.esc(c.motivo) + '</div></td>' +
                '<td class="num">' + U.brl(c.valor) +
                  (c.valorBruto && c.valorBruto !== c.valor ? '<div class="sub">bruto ' + U.brl(c.valorBruto) + '</div>' : '') + '</td>' +
                '<td class="mono"><span class="sub">comp.</span> <b>' + compTxt(c.competencia) + '</b></td>' +
                '<td class="mono sub">' + U.fData(c.data) + '</td>' +
                '<td class="acoes"><button class="btn-sm btn-aprovar" data-bs="' +
                  U.esc(c.id) + '" data-tipo="' + c.tipo + '">Vincular</button></td></tr>';
            }).join('') + '</tbody></table>' +
            '<div class="ajuda" style="margin-top:10px">Ou escolha à mão:</div>'
          : '') +
        '<table><thead><tr>' + (podeMarcar || (!entrada && hist) ? '<th></th>' : '') + '<th>' + (entrada ? (modo === 'receber' ? 'Cliente' : 'Médico / fornecedor') : 'Fornecedor') +
        '</th><th>Doc</th><th>Projeto</th><th>Comp.</th><th class="num">Valor</th><th class="num">Diferença</th>' +
        '<th>Vencimento</th><th></th></tr></thead><tbody>' +
        (vis.length ? vis.map(function (x) {
          return '<tr>' + (!(podeMarcar || (!entrada && hist)) ? '' : x.tipo === 'historico' ? '<td></td>' : '<td><input type="checkbox" style="width:auto" data-multi="' + x.id + '" data-v="' + x.valor + '"' +
              (multi[x.id] !== undefined ? ' checked' : '') + '></td>') +
            '<td class="desc" title="' + U.esc(x.nome || '') + '">' + U.esc((x.nome || '—').slice(0, 26)) + '</td>' +
            '<td class="mono sub"' + (x.arquivo ? ' title="' + U.esc(x.arquivo) + '"' : '') + '>' + U.esc(x.doc) + '</td>' +
            '<td class="sub">' + U.esc(x.centro) + (x.codigo ? ' · ' + U.esc(x.codigo) : '') + '</td>' +
            '<td class="mono"><b>' + (x.competencia ? U.fComp(x.competencia) : '—') + '</b></td>' +
            '<td class="num">' + U.brl(x.valor) +
              (x.valorBruto && x.valorBruto !== x.valor ? '<div class="sub">bruto ' + U.brl(x.valorBruto) + '</div>' : '') + '</td>' +
            '<td class="num' + (Math.abs(x.dif) > 0.05 ? ' erro' : ' sub') + '">' +
              (Math.abs(x.dif) > 0.005 ? U.brl(x.dif) : '—') + '</td>' +
            '<td class="mono sub">' + U.fData(x.data) +
              (x.outroMes ? '<div class="sub erro">outra competência</div>' : '') + '</td>' +
            '<td class="acoes"><button class="btn-sm ' + (x.outroMes ? 'btn-cancelar' : 'btn-pagar') +
              '" data-bs="' + x.id + '" data-tipo="' + x.tipo + '"' +
              (x.outroMes ? ' data-aviso="1"' : '') + (x.tipo === 'historico' ? ' data-hist="1"' : '') + '>' +
              (x.tipo === 'historico' ? 'Reabrir e vincular' : 'Vincular') + '</button></td></tr>';
        }).join('')
          : '<tr><td colspan="9" class="vazio"><strong>Nada com esse texto.</strong></td></tr>') +
        '</tbody></table>';
      const vincularVarios = function (ids) {
        const r = entrada ? S.conciliarVariosReceber(id, ids) : S.conciliarVarios(id, ids);
        if (ERP.app.erroDoRetorno(r)) return;
        ERP.app.fecharModal();
        abertaLinha = null;
        render();
        ERP.app.aviso('Conciliado com ' + r.n + ' títulos.', 'ok');
      };
      U.el('bs-lista').querySelectorAll('[data-grupo-folha]').forEach(function (b) {
        b.addEventListener('click', function () { vincularVarios(gruposFolha[+this.dataset.grupoFolha].ids); });
      });
      if (U.el('bs-multi-dif')) U.el('bs-multi-dif').addEventListener('click', function () {
        const ids = Object.keys(multi);
        const ps = ids.map(function (k) { return linhasReceber.find(function (x) { return x.id === k; }); }).filter(Boolean);
        /* Pré-preenche com o saldo; o último absorve a diferença. */
        const vals = ids.map(function (k) { return multi[k]; });
        const dif = Math.round((alvoLinha - somaMulti) * 100) / 100;
        vals[vals.length - 1] = Math.round((vals[vals.length - 1] + dif) * 100) / 100;
        ERP.app.modal({
          titulo: entrada ? 'Receber com diferença' : 'Vincular com diferença',
          corpo: '<div class="ajuda">A linha do extrato é de <b>' + U.brl(alvoLinha) + '</b> e os títulos marcados somam ' +
              U.brl(somaMulti) + '. Informe quanto foi ' + (entrada ? 'recebido' : 'pago') + ' de cada um — a soma tem de dar o valor da linha.</div>' +
            '<table class="rel"><thead><tr><th>Título</th><th class="num">Previsto</th><th class="num">Pago</th></tr></thead><tbody>' +
            ps.map(function (p, i) {
              return '<tr><td class="desc">' + U.esc(p.nome || '') + ' <span class="sub">' + U.esc(p.doc || '') + ' · ' +
                (p.competencia ? U.fComp(p.competencia) : '') + '</span></td><td class="num">' + U.num(multi[p.id]) + '</td>' +
                '<td class="num"><input class="num" data-dif-v="' + p.id + '" value="' + U.num(vals[i]) + '" style="width:120px"></td></tr>';
            }).join('') + '</tbody><tfoot><tr><td><b>Soma</b></td><td class="num">' + U.num(somaMulti) + '</td>' +
            '<td class="num"><b id="dif-soma"></b></td></tr></tfoot></table>' +
            '<label class="marcar" style="margin-top:8px"><input type="checkbox" id="dif-quitar" checked>' +
              (entrada
                ? '<span>Dar quitação da diferença — a nota fecha como recebida (a diferença vira glosa)</span></label>' +
                  '<div class="ajuda">Sem quitação, o que faltar fica em aberto na nota para receber depois.</div>'
                : '<span>Dar quitação da diferença — o título fecha como pago pelo valor que saiu do banco</span></label>' +
                  '<div class="ajuda">Sem quitação, o que faltar fica em aberto no título (pagamento parcial).</div>' +
                  '<label for="dif-motivo">Motivo da diferença *</label><input id="dif-motivo" placeholder="ex.: cálculo da contabilidade diferente do sistema">'),
          acoes: [{ txt: 'Vincular', cls: 'btn-aprovar', fn: function () {
            const valores = {};
            document.querySelectorAll('[data-dif-v]').forEach(function (i) { valores[i.dataset.difV] = U.parseValor(i.value || '') || 0; });
            const r = entrada
              ? S.conciliarVariosReceber(id, ids, { valores: valores, decisao: U.el('dif-quitar').checked ? 'quitar' : 'residual' })
              : S.conciliarVarios(id, ids, { valores: valores, quitar: U.el('dif-quitar').checked, motivo: U.val('dif-motivo') });
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal();
            abertaLinha = null;
            render();
            ERP.app.aviso('Conciliado com ' + r.n + ' título(s).', 'ok');
          } }],
          aoAbrir: function () {
            const soma = function () {
              let t = 0; document.querySelectorAll('[data-dif-v]').forEach(function (i) { t += U.parseValor(i.value || '') || 0; });
              const el = U.el('dif-soma'); if (el) { el.textContent = U.num(t); el.className = Math.abs(t - alvoLinha) < 0.01 ? '' : 'erro'; }
            };
            document.querySelectorAll('[data-dif-v]').forEach(function (i) { i.addEventListener('input', soma); });
            soma();
          }
        });
      });
      U.el('bs-lista').querySelectorAll('[data-grupo]').forEach(function (b) {
        b.addEventListener('click', function () { vincularVarios(grupos[+this.dataset.grupo].ids); });
      });
      U.el('bs-lista').querySelectorAll('[data-multi]').forEach(function (cb) {
        cb.addEventListener('change', function () {
          if (this.checked) multi[this.dataset.multi] = +this.dataset.v; else delete multi[this.dataset.multi];
          desenha(U.val('bs-busca'));
        });
      });
      if (U.el('bs-multi-ok')) U.el('bs-multi-ok').addEventListener('click', function () { vincularVarios(Object.keys(multi)); });
      U.el('bs-lista').querySelectorAll('[data-bs]').forEach(function (b) {
        b.addEventListener('click', function () {
          /* Vincular a parcela de outra competência é possível, mas
             não por distração: é assim que se quita o mês seguinte com
             o dinheiro deste mês. */
          if (this.dataset.aviso &&
              !confirm('Esta parcela vence em outra competência. Vincular aqui dá baixa ' +
                       'no mês errado. Confirmar mesmo assim?')) return;
          if (this.dataset.hist &&
              !confirm('Este título veio do histórico importado e está marcado como pago só no papel. ' +
                       'Vincular desfaz essa baixa de papel e registra o pagamento real com esta linha do extrato. Confirmar?')) return;
          const tipo = this.dataset.tipo, alvo = this.dataset.bs;
          if (tipo === 'devolucao_titulo') {
            return ERP.app.modal({
              titulo: 'Devolução de título pago',
              corpo: '<div class="ajuda">A entrada de <b>' + U.brl(Math.abs(l.valor)) + '</b> fica amarrada a este ' +
                  'título como DEVOLUÇÃO: o valor devido do título cai pelo que voltou e o histórico guarda ' +
                  'de onde veio. Se for produtividade, o fechamento é refeito com o valor novo.</div>' +
                '<label for="dv-motivo">Motivo *</label><input id="dv-motivo" placeholder="ex.: médico não deveria ter recebido — devolveu">',
              acoes: [{ txt: 'Conciliar devolução', cls: 'btn-aprovar', fn: function () {
                const r = S.conciliar(id, { tipo: 'devolucao_titulo', id: alvo, motivo: U.val('dv-motivo') });
                if (ERP.app.erroDoRetorno(r)) return;
                ERP.app.fecharModal(); abertaLinha = null; render();
                ERP.app.aviso('Devolução conciliada.', 'ok');
              } }]
            });
          }
          /* Recebimento abaixo do líquido esperado não tem resposta certa
             sozinho — pode ser glosa/multa (quita) ou só faltou completar
             (segue aberto). Quem concilia decide, e a chamada se repete
             já com a decisão. */
          const tentar = function (decisao, enc, pam) {
            const r = S.conciliar(id, { tipo: tipo, id: alvo, decisao: decisao && decisao.decisao !== undefined ? decisao.decisao : decisao,
              retencoes_reais: decisao && decisao.retencoes_reais,
              juros: enc ? enc.juros : undefined, multa: enc ? enc.multa : undefined, registrar_pago_a_mais: !!pam });
            if (r.pago_a_mais_produtividade && !pam) return perguntarPagoAMais(r, function () { tentar(decisao, enc, true); });
            if (r.pago_a_maior && !enc) return perguntarEncargos(r, function (e) { tentar(decisao, e); });
            if (ERP.app.erroDoRetorno(r)) return;
            if (r.decidir) return perguntarResiduo(r, function (dd) { tentar(dd, enc); });
            ERP.app.fecharModal();
            abertaLinha = null;
            render();
            ERP.app.aviso('Conciliado.', 'ok');
          };
          tentar();
        });
      });
    };

    ERP.app.modal({
      /* v349: largo — a tabela tem 9 colunas e o botão Vincular ficava
         para fora, obrigando a arrastar para o lado. */
      largo: true,
      titulo: 'Buscar título · ' + U.brl(Math.abs(l.valor)) + ' em ' + U.fData(l.data),
      corpo:
        '<div class="resumo-linha"><span>Histórico</span><span class="v">' + U.esc(l.memo) + '</span></div>' +
        (l.entrada > 0
          ? '<div id="bs-modo" class="ap-acoes" style="margin:6px 0">' +
              '<button class="btn-sm btn-aprovar" data-modo="receber">Contas a receber</button>' +
              '<button class="btn-sm" data-modo="pam">Buscar devolução (pago a mais)</button>' +
              '<button class="btn-sm" data-modo="pago">Buscar título pago (devolução)</button></div>'
          : '<div id="bs-modo-s" class="ap-acoes" style="margin:6px 0">' +
              '<button class="btn-sm btn-aprovar" data-modo="receber">Títulos em aberto</button>' +
              '<button class="btn-sm" data-modo="historico">Pagos no histórico importado</button></div>' +
            '<div id="bs-hist-filtro" style="display:none"><label>Importação</label><select id="bs-hist-arq">' +
              '<option value="">todas as importações de histórico</option>' +
              S.arquivosHistorico().map(function (a) {
                return '<option value="' + U.esc(a.arquivo) + '">' + U.esc(a.arquivo.replace(/^Histórico · /, '')) +
                  ' (' + a.titulos + ' títulos)</option>';
              }).join('') + '</select></div>') +
        '<label>Filtrar</label><input id="bs-busca" placeholder="nome, documento ou projeto">' +
        '<div id="bs-lista" style="max-height:340px;overflow:auto;margin-top:8px"></div>' +
        '<div class="ajuda">A lista vem ordenada pela proximidade do valor. Não achou? ' +
        (l.entrada > 0
          ? 'Feche e use "Ignorar" — ou lance a nota antes.'
          : 'Feche e use "Lançar como despesa": o título nasce já pago.') +
        ' Dinheiro de outra empresa do grupo ou de outra conta? ' +
        '<button class="btn-sm" id="bs-mutuo" type="button">Transferência / mútuo</button> ' +
        '<button class="btn-sm" id="bs-socio" type="button">' + (l.entrada > 0 ? 'Aporte de sócio' : 'Retirada de sócio') + '</button></div>',
      acoes: [],
      aoAbrir: function () {
        desenha('');
        U.el('bs-busca').addEventListener('input', function () { desenha(this.value); });
        U.el('bs-mutuo').addEventListener('click', function () { ERP.app.fecharModal(); mutuo(id); });
        U.el('bs-socio').addEventListener('click', function () { ERP.app.fecharModal(); socio(id); });
        ['bs-modo', 'bs-modo-s'].forEach(function (seg) {
          if (U.el(seg)) U.el(seg).querySelectorAll('button').forEach(function (b) {
            b.addEventListener('click', function () { modo = this.dataset.modo; desenha(U.val('bs-busca')); U.el('bs-busca').focus(); });
          });
        });
        if (U.el('bs-hist-arq')) U.el('bs-hist-arq').addEventListener('change', function () { desenha(U.val('bs-busca')); });
      }
    });
  }

  /* ── lançar despesa (com opção de virar regra) ──────────*/
  function lancar(ids, rascunho) {
    const lista = (Array.isArray(ids) ? ids : [ids]).map(function (id) {
      return S.linhasExtrato().find(function (x) { return x.id === id; });
    }).filter(Boolean);
    if (!lista.length) return;
    const l = lista[0];
    const total = lista.reduce(function (s, x) { return s + Math.abs(x.valor); }, 0);

    const varias = lista.length > 1;
    const todasTarifa = lista.every(function (x) { return x.tarifa; });
    /* No lote, cada linha guarda o SEU favorecido. Só a tarifa foge
       disso: ali as linhas são todas do banco e faz sentido uma
       descrição só. */
    const porLinha = varias && !todasTarifa;
    const nomeLinha = x => (S.nomeDaLinha(x) || x.memo || '').slice(0, 60);

    ERP.app.modal({
      titulo: varias
        ? 'Lançar ' + lista.length + ' linhas · ' + U.brl(total)
        : 'Lançar como despesa · ' + U.brl(Math.abs(l.valor)),
      corpo:
        (varias
          ? '<div class="ajuda">Natureza e centro de custo valem para todas. Fornecedor e descrição ' +
            'já vêm com o nome de cada linha do extrato — mude o que precisar antes de lançar. Quem ' +
            'não estiver cadastrado é cadastrado na hora, com o tipo certo pra natureza escolhida.</div>'
          : '<div class="resumo-linha"><span>Histórico</span><span class="v">' + U.esc(l.memo) + '</span></div>') +

        (porLinha
          ? tabelaEditavel(lista)
          : campoDesc(varias ? 'Tarifa bancária' : nomeLinha(l))) +

        '<label>Natureza *</label><select id="cl-conta">' +
          D.plano.filter(function (p) { return p.nivel === 2 && p.pai !== '1'; }).map(function (p) {
            return '<option value="' + p.cod + '"' + (todasTarifa && p.cod === '9.01' ? ' selected' : '') + '>' +
              U.esc(p.cod + ' ' + p.nome) + '</option>'; }).join('') + '</select>' +
        '<div class="row2"><div><label>Centro de custo' + (varias ? ' (para todas)' : '') +
          '</label><select id="cl-centro">' +
          D.centros.filter(function (c) { return c.ativo; }).map(function (c) {
            return '<option value="' + c.id + '"' + (c.id === 'cc100' ? ' selected' : '') + '>' +
              U.esc(c.curto || c.nome) + '</option>'; }).join('') + '</select></div>' +
          (porLinha ? '<div></div>' : '<div>' + campoCredor(varias ? '' : nomeLinha(l)) + '</div>') + '</div>' +

        campoNF() +
        /* v215: competência de referência. Pagamento à vista de
           produtividade: projeto + competência da produtividade — é
           assim que o fechamento, quando subir, acha este pagamento. */
        '<div class="row2"><div><label for="cl-comp">Competência</label><input type="month" id="cl-comp" value="' +
          U.compDe(l.data) + '"></div><div class="ajuda" style="margin-top:22px">Pagamento à vista de produtividade: ' +
          'use o mês da produtividade e o projeto dela — o fechamento, ao subir, mostra este pagamento.</div></div>' +
        (!varias && (l.contraparte || l.tarifa)
          ? '<label style="display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-weight:400">' +
            '<input type="checkbox" id="cl-regra" style="width:auto;margin-top:3px" checked>' +
            '<span><b>Lembrar disso.</b><br><span class="sub">Da próxima vez que aparecer ' +
            '"' + U.esc(S.chaveContraparte(l).slice(0, 34)) + '" no extrato, o sistema já sugere ' +
            'este lançamento como certo.</span></span></label>'
          : '') +
        '<div class="ajuda">O título nasce pago, na data do extrato, e entra no fluxo realizado.</div>',
      aoAbrir: function () {
        if (U.el('cl-credor-sel')) {
          U.el('cl-credor-sel').addEventListener('change', function () {
            if (this.value) U.setVal('cl-credor', this.value);
          });
        }
        if (!U.el('cl-novo-credor')) return;
        /* Guarda o que já foi digitado antes de abrir o cadastro do
           fornecedor: o cadastro é outro modal e substituía este,
           jogando fora conta, centro, NF e descrição. */
        if (rascunho) {
          ['cl-conta', 'cl-centro', 'cl-credor', 'cl-nf-doc', 'cl-desc', 'cl-comp'].forEach(function (id) {
            if (U.el(id) && rascunho[id] !== undefined && rascunho[id] !== '') U.setVal(id, rascunho[id]);
          });
        }
        U.el('cl-novo-credor').addEventListener('click', function () {
          const atual = {};
          ['cl-conta', 'cl-centro', 'cl-credor', 'cl-nf-doc', 'cl-desc', 'cl-comp'].forEach(function (id) {
            if (U.el(id)) atual[id] = U.val(id);
          });
          ERP.lancamento.abrirCadastroRapido(U.val('cl-credor'), function (id, nome) {
            atual['cl-credor'] = nome;
            lancar(ids, atual);   // reabre com tudo preenchido
          }, U.val('cl-conta'));
        });
      },
      acoes: [{ txt: 'Lançar e conciliar', cls: 'btn-aprovar', fn: function () {
        /* Nome digitado que não bate com nenhum cadastro vira fornecedor
           NOVO: um erro de digitação criava duplicado em silêncio. */
        const nomeDigitado = (U.val('cl-credor') || '').trim();
        if (nomeDigitado) {
          const achou = D.credores.some(function (c) {
            return String(c.nome).trim().toLowerCase() === nomeDigitado.toLowerCase();
          });
          if (!achou && !confirm('Não existe fornecedor com o nome "' + nomeDigitado + '".\n\n' +
              'Cadastrar um novo com esse nome? Se for erro de digitação, cancele e escolha na lista.')) return;
        }
        const dados = { conta: U.val('cl-conta'), centro: U.val('cl-centro'),
          documento: (U.el('cl-sem-nf') && U.el('cl-sem-nf').checked) ? null : (U.val('cl-nf-doc') || null),
          competencia: U.val('cl-comp') || null };
        dados.sem_nf = !dados.documento;   // sem número informado → entra no alerta até alguém preencher
        /* Uma NF não cobre várias saídas do extrato: em lote, o número
           e o anexo iam para TODAS as linhas, dando a mesma nota a
           lançamentos diferentes. */
        if (lista.length > 1 && dados.documento) {
          return ERP.app.aviso('O número da NF vale para um lançamento só. Em lote, deixe em branco e ' +
            'informe a nota depois, título a título (ação "Informar NF").', 'erro');
        }
        let itens;
        if (porLinha) {
          itens = lista.map(function (x, i) {
            return { id: x.id, credorNome: U.val('cl-cred-' + i), descricao: U.val('cl-desc-' + i) };
          });
        } else {
          dados.credorNome = U.val('cl-credor') || null;
          dados.descricao = varias ? null : U.val('cl-desc');
          itens = lista.map(function (x) { return x.id; });
        }
        const arq = U.el('cl-nf-arq') && U.el('cl-nf-arq').files && U.el('cl-nf-arq').files[0];
        const seguir = function (lembrar) {
          const r = S.lancarLote(itens, dados);
          concluirLancamento(r, l, dados, lembrar);
        };
        if (arq) {
          const lembrarArq = U.el('cl-regra') && U.el('cl-regra').checked;
          const fr = new FileReader();
          fr.onload = function () { dados.arquivo = { nome: arq.name, dados: fr.result }; seguir(lembrarArq); };
          fr.readAsDataURL(arq);
          return;
        }
        const lembrar = U.el('cl-regra') && U.el('cl-regra').checked;
        seguir(lembrar);
      } }]
    });

    /* Depois de lançar: guarda a regra (se pedido), fecha e avisa. Fica
       à parte porque o anexo da NF é lido de forma assíncrona. */
    function concluirLancamento(r, linha, dados, lembrar) {
      if (lembrar) {
        const regra = { chave: S.chaveContraparte(linha), conta: dados.conta, centro: dados.centro };
        S.salvarRegra(regra);
      }
      ERP.app.fecharModal();
      sel.clear();
      abertaLinha = null;
      render();
      ERP.app.aviso(r.n + ' lançamento(s) criado(s) e conciliado(s) · ' + U.brl(r.valor) + '.' +
        (r.erros.length ? ' ' + r.erros.length + ' falharam: ' + r.erros[0] : ''),
        r.erros.length ? 'erro' : 'ok');
    }
  }

  const campoDesc = v =>
    '<label>Descrição</label><input id="cl-desc" value="' + U.esc(v) + '">';

  /* Fornecedor: dá pra VINCULAR um já cadastrado (lista) ou digitar o
     nome — se o nome não existir, é cadastrado na hora pelo botão. */
  const campoCredor = v =>
    '<label>Fornecedor</label>' +
    '<select id="cl-credor-sel" style="margin-bottom:4px"><option value="">— escolher um fornecedor já cadastrado —</option>' +
      D.credores.filter(function (c) { return c.ativo !== false; })
        .sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome)); })
        .map(function (c) { return '<option value="' + U.esc(c.nome) + '">' + U.esc(c.nome) +
          (c.documento ? ' · ' + U.esc(c.documento) : '') + '</option>'; }).join('') + '</select>' +
    '<div style="display:flex;gap:6px">' +
    '<input id="cl-credor" list="dl-credores" value="' + U.esc(v || '') + '" style="flex:1" ' +
    'placeholder="em branco = o próprio banco">' +
    '<button type="button" class="btn-sm" id="cl-novo-credor">+ cadastrar</button></div>';

  /* NF opcional: tarifa, imposto e débito automático não têm nota. */
  const campoNF = () =>
    '<label style="margin-top:10px">Nota fiscal (opcional)</label>' +
    '<div class="row2"><input id="cl-nf-doc" placeholder="número da NF, se houver">' +
    '<input type="file" id="cl-nf-arq" accept=".pdf,.xml,.jpg,.jpeg,.png" style="border:none;padding:0"></div>' +
    '<label style="font-weight:400;margin-top:4px"><input type="checkbox" id="cl-sem-nf" data-trava-nf="cl-nf-doc" ' +
      'style="width:auto"> Sem NF</label>' +
    '<div class="ajuda">Sem NF o título nasce como recibo e NÃO entra no alerta de "pago sem NF" — ' +
      'é o caso de tarifa, imposto e débito automático. Com o número preenchido, ele passa a cobrar o anexo.</div>';

  /* Lote com nomes diferentes por linha: cada linha edita o seu
     próprio fornecedor e descrição, já preenchidos com o nome do
     extrato daquela linha — sem isso, ou aceita tudo às cegas, ou tem
     que lançar uma por uma. Mostra TODAS as linhas, não só as
     primeiras: é justamente o lote grande que mais precisa de
     conferência antes de mandar. */
  function tabelaEditavel(lista) {
    return '<div style="max-height:320px;overflow:auto;margin:8px 0">' +
      '<table style="margin:0"><thead><tr><th>Data</th><th class="num">Valor</th>' +
      '<th>Fornecedor</th><th>Descrição</th></tr></thead><tbody>' +
      lista.map(function (x, i) {
        const nome = (S.nomeDaLinha(x) || x.memo || '').slice(0, 60);
        return '<tr><td class="mono sub">' + U.fData(x.data) + '</td>' +
          '<td class="num">' + U.brl(Math.abs(x.valor)) + '</td>' +
          '<td><input id="cl-cred-' + i + '" list="dl-credores" value="' + U.esc(nome) + '"></td>' +
          '<td><input id="cl-desc-' + i + '" value="' + U.esc(nome) + '"></td></tr>';
      }).join('') +
      '</tbody></table></div>';
  }

  /* ── IGNORAR: SÓ COM MOTIVO QUE SE PROVA (v195) ────────
     Era um prompt com "Transferência entre contas próprias" já
     escrito — um Enter e um lançamento real saía da conciliação sem
     ninguém saber. Agora a pessoa escolhe o motivo, e o sistema
     confere: cópia precisa ter a original; crédito por engano só sai
     amarrado à devolução; "outro" pede justificativa escrita. Nada
     vem marcado. */
  function perguntarIgnorar(ids) {
    const todas = S.linhasExtrato({});
    const linhas = ids.map(function (id) { return todas.find(function (x) { return x.id === id; }); }).filter(Boolean);
    if (!linhas.length) return;
    const uma = linhas.length === 1 ? linhas[0] : null;
    const cands = uma ? S.candidatosDevolucao(uma.id) : [];
    const op = function (v, titulo, ajuda, extra, desabilitada) {
      return '<label class="ig-op" style="display:block;border:1px solid var(--line);border-radius:6px;padding:8px 10px;margin:6px 0' +
        (desabilitada ? ';opacity:.55' : '') + '"><input type="radio" name="ig-tipo" value="' + v + '" style="width:auto"' +
        (desabilitada ? ' disabled' : '') + '> <b>' + titulo + '</b><div class="sub">' + ajuda + '</div>' + (extra || '') + '</label>';
    };
    ERP.app.modal({
      titulo: uma ? 'Ignorar linha · ' + U.fData(uma.data) + ' · ' + (uma.valor > 0 ? '+' : '−') + U.brl(Math.abs(uma.valor))
        : 'Ignorar ' + linhas.length + ' linhas',
      fecharTxt: 'Cancelar',
      corpo:
        '<div class="ajuda">Linha ignorada sai da conciliação e de toda conferência. Use só quando ela <b>não</b> ' +
        'é um movimento a explicar. Transferência entre contas ou empresas não se ignora: use Mútuo ou ' +
        'Transferência. Na dúvida, deixe pendente.</div>' +
        op('copia', 'Cópia de uma linha que já está no sistema',
          'A mesma data e o mesmo valor já existem nesta conta. O sistema confere antes de ignorar.') +
        (uma ? op('engano', uma.valor > 0 ? 'Recebido por engano — e já devolvido' : 'Devolução de valor recebido por engano',
          cands.length ? 'Escolha a linha ' + (uma.valor > 0 ? 'da devolução' : 'do crédito') + '. As duas saem juntas, amarradas.'
            : 'Não há ' + (uma.valor > 0 ? 'devolução' : 'crédito') + ' do mesmo valor pendente nesta empresa. ' +
              'Deixe a linha pendente até ' + (uma.valor > 0 ? 'a devolução aparecer no extrato.' : 'o crédito aparecer.'),
          cands.length ? '<select id="ig-par" style="margin-top:6px">' + cands.map(function (c) {
            return '<option value="' + c.id + '">' + U.fData(c.data) + ' · ' + (c.valor > 0 ? '+' : '−') + U.brl(Math.abs(c.valor)) +
              ' · ' + U.esc(c.banco) + ' · ' + U.esc((c.memo || '').slice(0, 40)) + '</option>';
          }).join('') + '</select>' : '', !cands.length) : '') +
        op('outro', 'Outro motivo', 'Escreva qual é. Fica gravado na linha e no histórico.') +
        '<label for="ig-motivo" style="margin-top:6px">Observação' + ' <span class="sub">(obrigatória em "Outro motivo")</span></label>' +
        '<input id="ig-motivo" maxlength="200" placeholder="ex.: lançamento informativo do banco, sem movimento">',
      acoes: [{ txt: 'Ignorar', cls: 'btn-cancelar', fn: function () {
        const marc = document.querySelector('input[name="ig-tipo"]:checked');
        if (!marc) return ERP.app.aviso('Escolha o motivo.', 'erro');
        const motivo = U.val('ig-motivo').trim();
        let n = 0; const erros = [];
        linhas.forEach(function (l) {
          const r = S.ignorarLinha(l.id, motivo, { tipo: marc.value, par: U.val('ig-par'), tela: true });
          if (r.ok) n++; else erros.push(U.fData(l.data) + ' ' + U.brl(Math.abs(l.valor)) + ': ' + r.erro);
        });
        if (!n) return ERP.app.aviso(erros[0] || 'Nada ignorado.', 'erro');
        ERP.app.fecharModal();
        sel.clear(); abertaLinha = null;
        render(); ERP.app.atualizarContadores();
        ERP.app.aviso(n + ' linha(s) ignorada(s)' + (marc.value === 'engano' ? ' junto com o par' : '') +
          (erros.length ? '. ' + erros.length + ' não: ' + erros.join(' · ') : '.'), erros.length ? 'erro' : 'ok');
      } }]
    });
  }

  function ligar() {
    const box = U.el('cn-saida');
    box.querySelectorAll('[data-cn-dir]').forEach(function (b) {
      b.addEventListener('click', function () { filtroDir = this.dataset.cnDir; render(); });
    });
    /* v262: datas, situação e busca */
    if (U.el('cn-de')) U.el('cn-de').addEventListener('change', function () {
      filtroDe = this.value;
      if (filtroDe && (!filtroAte || filtroAte < filtroDe)) filtroAte = filtroDe;
      sel.clear(); render();
    });
    if (U.el('cn-ate')) U.el('cn-ate').addEventListener('change', function () {
      filtroAte = this.value;
      if (filtroAte && filtroDe && filtroDe > filtroAte) filtroDe = filtroAte;
      sel.clear(); render();
    });
    if (U.el('cn-limpa-data')) U.el('cn-limpa-data').addEventListener('click', function () {
      filtroDe = ''; filtroAte = ''; sel.clear(); render();
    });
    if (U.el('cn-sit')) U.el('cn-sit').addEventListener('change', function () { filtroSit = this.value; render(); });
    if (U.el('cn-proj')) U.el('cn-proj').addEventListener('change', function () { filtroProj = this.value; sel.clear(); render(); });
    if (U.el('cn-comp')) U.el('cn-comp').addEventListener('change', function () { filtroComp = this.value; render(); });
    if (U.el('cn-busca')) {
      let t = null;
      U.el('cn-busca').addEventListener('input', function () {
        const v = this.value;
        clearTimeout(t);
        t = setTimeout(function () {
          filtroBusca = v; render();
          const i = U.el('cn-busca');
          if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
        }, 250);
      });
    }
    box.querySelectorAll('[data-cn-um]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.cnUm;
        const g = S.classificarLinhas(U.val('cn-banco'));
        const c = g.concretos.find(function (i) { return i.linha.id === id; });
        const p = c ? null : g.possiveis.find(function (i) { return i.linha.id === id; });
        if (!c && !p) return ERP.app.aviso('Esta linha mudou de situação — atualize a tela.', 'erro');
        const par = c ? { linha: id, alvo: c.alvo, aplicacao: !!c.porAplicacao } : { linha: id, alvo: p.cands[0] };
        /* v320: recebimento que não bate pergunta o que houve (retenção, glosa, resíduo) */
        if (par.alvo && par.alvo.tipo === 'receber' && !par.aplicacao) {
          const tentarUm = function (dd) {
            const r1 = S.conciliar(id, Object.assign({}, par.alvo, dd ? { decisao: dd.decisao, retencoes_reais: dd.retencoes_reais } : {}));
            if (r1.decidir) return perguntarRecebimento(r1, tentarUm);
            if (ERP.app.erroDoRetorno(r1)) return;
            render(); ERP.app.atualizarContadores();
            ERP.app.aviso('Lançamento conciliado.', 'ok');
          };
          return tentarUm();
        }
        const r = S.conciliarLote([par]);
        render();
        ERP.app.atualizarContadores();
        ERP.app.aviso(r.n ? 'Lançamento conciliado.' : 'Não conciliou: ' + ((r.erros || [])[0] || 'confira a linha') + '.',
          r.n ? 'ok' : 'erro');
      });
    });
    box.querySelectorAll('[data-cn-sel]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        this.checked ? sel.add(this.dataset.cnSel) : sel.delete(this.dataset.cnSel);
        render();
      });
    });
    /* v229: grupo de produtividade — a caixa marca todos os médicos
       do fechamento; clicar na linha (fora da caixa) abre a lista. */
    box.querySelectorAll('[data-cn-grupo]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        const g = gruposConc[this.dataset.cnGrupo];
        if (!g) return;
        const marcar = this.checked;
        g.itens.forEach(function (i) { marcar ? sel.add(i.linha.id) : sel.delete(i.linha.id); });
        render();
      });
      chk.addEventListener('click', function (e) { e.stopPropagation(); });
    });
    box.querySelectorAll('[data-cn-abre]').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('input')) return;
        const k = this.dataset.cnAbre;
        concAbertos.has(k) ? concAbertos.delete(k) : concAbertos.add(k);
        render();
      });
    });
    if (U.el('cn-todos')) {
      U.el('cn-todos').addEventListener('click', function () {
        box.querySelectorAll('[data-cn-sel]').forEach(function (c) { sel.add(c.dataset.cnSel); });
        /* os grupos recolhidos não têm caixa por linha na tela */
        box.querySelectorAll('[data-cn-grupo]').forEach(function (c) {
          ((gruposConc[c.dataset.cnGrupo] || {}).itens || []).forEach(function (i) { sel.add(i.linha.id); });
        });
        render();
      });
      U.el('cn-nada').addEventListener('click', function () { sel.clear(); render(); });
    }
    if (U.el('cn-lote')) {
      U.el('cn-lote').addEventListener('click', function () {
        const g = S.classificarLinhas(U.val('cn-banco'));
        const pares = g.concretos.filter(function (i) { return sel.has(i.linha.id); })
          .map(function (i) { return { linha: i.linha.id, alvo: i.alvo, aplicacao: !!i.porAplicacao }; });
        const r = S.conciliarLote(pares);
        sel.clear();
        render();
        ERP.app.atualizarContadores();
        ERP.app.aviso(r.n + ' vínculo(s) autorizado(s)' +
          (r.erros.length ? ', ' + r.erros.length + ' com problema: ' + r.erros.slice(0, 3).join(' · ') +
            (r.erros.length > 3 ? ' (e mais ' + (r.erros.length - 3) + ')' : '') : '') + '.', r.n ? 'ok' : 'erro');
      });
    }
    if (U.el('cn-lote-poss')) {
      U.el('cn-lote-poss').addEventListener('click', function () {
        const g = S.classificarLinhas(U.val('cn-banco'));
        const pares = g.possiveis.filter(function (i) { return sel.has(i.linha.id); })
          .map(function (i) { return { linha: i.linha.id, alvo: i.cands[0] }; });
        const r = S.conciliarLote(pares);
        sel.clear();
        abertaLinha = null;
        render();
        ERP.app.atualizarContadores();
        ERP.app.aviso(r.n + ' vínculo(s) feito(s)' +
          (r.erros.length ? ', ' + r.erros.length + ' com problema: ' + r.erros.slice(0, 3).join(' · ') +
            (r.erros.length > 3 ? ' (e mais ' + (r.erros.length - 3) + ')' : '') : '') + '.', r.n ? 'ok' : 'erro');
      });
    }
    if (U.el('cn-ign-lote')) {
      U.el('cn-ign-lote').addEventListener('click', function () {
        perguntarIgnorar(Array.from(sel));
      });
    }
    if (U.el('cn-lancar-lote')) {
      U.el('cn-lancar-lote').addEventListener('click', function () { lancar(Array.from(sel)); });
    }
    box.querySelectorAll('[data-cn-nfpj]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); abrirNFProdutividade(this.dataset.cnNfpj); });
    });
    box.querySelectorAll('[data-cn-pam]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        const par = this.dataset.cnPam.split('|');
        const r = S.conciliar(par[0], { tipo: 'parcela', id: par[1] });
        if (r.pago_a_mais_produtividade) {
          return perguntarPagoAMais(r, function () {
            const r2 = S.conciliar(par[0], { tipo: 'parcela', id: par[1], registrar_pago_a_mais: true });
            if (ERP.app.erroDoRetorno(r2)) return;
            render(); ERP.app.atualizarContadores();
            ERP.app.aviso('Conciliado. ' + U.brl(r2.pago_a_mais) + ' de pago a mais ficou pendente de tratamento.', 'ok');
          });
        }
        if (ERP.app.erroDoRetorno(r)) return;
        render();
      });
    });
    box.querySelectorAll('[data-pam-dec]').forEach(function (b) {
      b.addEventListener('click', function () {
        const par = this.dataset.pamDec.split('|');
        const abater = par[0] === 'abater';
        /* v274: quitação — o pagamento fica como foi feito. */
        if (par[0] === 'quitar') {
          return ERP.app.modal({
            titulo: 'Dar quitação do pago a mais',
            corpo: '<div class="ajuda">O pagamento fica como foi feito: a diferença não volta e não é abatida da próxima ' +
              'produtividade. A pendência sai da lista como resolvida, com o motivo registrado.</div>' +
              '<label for="pam-obs">Motivo *</label><input id="pam-obs" placeholder="ex.: diferença de centavos aceita">',
            acoes: [{ txt: 'Dar quitação', cls: 'btn-aprovar', fn: function () {
              const r = S.tratarPagoAMais(par[1], 'quitar', U.val('pam-obs'));
              if (ERP.app.erroDoRetorno(r)) return;
              ERP.app.fecharModal(); render(); ERP.app.atualizarContadores();
              ERP.app.aviso('Quitado como foi pago.', 'ok');
            } }]
          });
        }
        ERP.app.modal({
          titulo: abater ? 'Abater na próxima produtividade' : 'Aguardar a devolução',
          corpo: '<div class="ajuda">' + (abater
            ? 'Quando a próxima produtividade deste médico for importada (qualquer projeto), o título dele já nasce com o ' +
              'saldo menor, abatendo o que falta. Se a próxima for menor que o valor, o resto abate na seguinte.'
            : 'O alerta continua aberto até a devolução entrar no extrato: a entrada do médico aparece na conciliação ' +
              'como vínculo com esta pendência.') + '</div>' +
            '<label for="pam-obs">Observação (opcional)</label><input id="pam-obs" placeholder="ex.: combinado com o médico por telefone">',
          acoes: [{ txt: 'Confirmar', cls: 'btn-aprovar', fn: function () {
            const r = S.tratarPagoAMais(par[1], par[0], U.val('pam-obs'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); render(); ERP.app.atualizarContadores();
            ERP.app.aviso(abater ? 'Fica para abater na próxima produtividade do médico.' : 'Aguardando a devolução.', 'ok');
          } }]
        });
      });
    });
    if (U.el('pam-resolvidos')) U.el('pam-resolvidos').addEventListener('click', function () { pamVerResolvidos = !pamVerResolvidos; render(); });
    box.querySelectorAll('[data-prod-marca]').forEach(function (c) {
      c.addEventListener('click', function (e) { e.stopPropagation(); });
      c.addEventListener('change', function () {
        this.checked ? prodMarcadas.add(this.dataset.prodMarca) : prodMarcadas.delete(this.dataset.prodMarca);
        render();
      });
    });
    if (U.el('cn-prod-todas')) U.el('cn-prod-todas').addEventListener('change', function () {
      const marcar = this.checked;
      S.gruposProdutividade(U.val('cn-banco')).forEach(function (f) { marcar ? prodMarcadas.add(f.chave) : prodMarcadas.delete(f.chave); });
      render();
    });
    if (U.el('cn-prod-rel')) U.el('cn-prod-rel').addEventListener('click', function () {
      const fs = S.gruposProdutividade(U.val('cn-banco')).filter(function (f) { return prodMarcadas.has(f.chave); });
      ERP.produtividade.relatorioDe(fs.map(loteDoFechamento));
    });
    if (U.el('cn-prod-csv')) {
      U.el('cn-prod-csv').addEventListener('click', function () { exportarProdutividade(); });
    }
    box.querySelectorAll('[data-prod-toggle]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        const k = this.dataset.prodToggle;
        if (prodAbertos.has(k)) prodAbertos.delete(k); else prodAbertos.add(k);
        render();
      });
    });
    if (U.el('cn-prod-abrir')) {
      U.el('cn-prod-abrir').addEventListener('click', function () {
        S.gruposProdutividade(U.val('cn-banco')).forEach(function (f) { prodAbertos.add(f.chave); }); render();
      });
      U.el('cn-prod-fechar').addEventListener('click', function () { prodAbertos.clear(); render(); });
    }
    box.querySelectorAll('[data-prod-sempg]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.prodSempg;
        const p = S.parcela(id) || {};
        ERP.app.modal({
          titulo: 'Médico não vai ter pagamento',
          corpo: '<div class="ajuda"><b>' + U.esc(ERP.lancamento.nomeCredor(p.credor) || '') + '</b> · ' + U.brl(p.valor || 0) +
            '. O título dele é cancelado com o motivo — não haverá saída do banco — e o fechamento deixa de ' +
            'mostrá-lo como pendente. Dá para desfazer.</div>' +
            '<label for="sp-motivo">Por quê?</label><input id="sp-motivo" placeholder="ex.: recebeu por fora, valor indevido, desligado">',
          acoes: [{ txt: 'Confirmar: sem pagamento', cls: 'btn-cancelar', fn: function () {
            const r = S.medicoSemPagamento(id, U.val('sp-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); render();
            ERP.app.aviso('Médico marcado como sem pagamento — saiu dos pendentes.', 'ok');
          } }]
        });
      });
    });
    box.querySelectorAll('[data-prod-desfaz]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = S.desfazerSemPagamento(this.dataset.prodDesfaz);
        if (ERP.app.erroDoRetorno(r)) return;
        render();
        ERP.app.aviso('Desfeito — o médico voltou para "não pago".', 'ok');
      });
    });
    box.querySelectorAll('[data-cn-prod-csv]').forEach(function (b) {
      b.addEventListener('click', function () { exportarProdutividade(this.dataset.cnProdCsv); });
    });
    if (U.el('cn-marcar-tarifas')) {
      U.el('cn-marcar-tarifas').addEventListener('click', function () {
        S.classificarLinhas(U.val('cn-banco')).sem
          .filter(function (i) { return i.linha.tarifa; })
          .forEach(function (i) { sel.add(i.linha.id); });
        render();
      });
    }
    box.querySelectorAll('[data-cn-ver]').forEach(function (b) {
      b.addEventListener('click', function () {
        abertaLinha = abertaLinha === this.dataset.cnVer ? null : this.dataset.cnVer;
        render();
      });
    });
    box.querySelectorAll('[data-cn-ok]').forEach(function (b) {
      b.addEventListener('click', function () {
        const linha = this.dataset.cnOk, tipo = this.dataset.tipo, alvo = this.dataset.alvo;
        const tentar = function (decisao, enc, pam) {
          const r = S.conciliar(linha, { tipo: tipo, id: alvo, decisao: decisao && decisao.decisao !== undefined ? decisao.decisao : decisao,
              retencoes_reais: decisao && decisao.retencoes_reais,
            juros: enc ? enc.juros : undefined, multa: enc ? enc.multa : undefined, registrar_pago_a_mais: !!pam });
          if (r.pago_a_mais_produtividade && !pam) return perguntarPagoAMais(r, function () { tentar(decisao, enc, true); });
          if (r.pago_a_maior && !enc) return perguntarEncargos(r, function (e) { tentar(decisao, e); });
          if (ERP.app.erroDoRetorno(r)) return;
          if (r.decidir) return perguntarResiduo(r, function (dd) { tentar(dd, enc); });
          abertaLinha = null;
          render();
          ERP.app.aviso('Conciliado com a data do extrato.', 'ok');
        };
        tentar();
      });
    });
    /* Para saída havia "Lançar como despesa"; para entrada, só "Buscar
       título" e "Ignorar" — então uma TED de crédito sem nota
       correspondente não tinha caminho nenhum e ficava pendente para
       sempre. */
    box.querySelectorAll('[data-cn-rec]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); lancarReceita(this.dataset.cnRec); });
    });
    box.querySelectorAll('[data-cn-lanc]').forEach(function (b) {
      b.addEventListener('click', function () { lancar(this.dataset.cnLanc); });
    });
    box.querySelectorAll('[data-cn-mover]').forEach(function (b) {
      b.addEventListener('click', function () { moverExtratoTela(this.dataset.cnMover); });
    });
    if (U.el('cn-extratos')) {
      U.el('cn-extratos').addEventListener('toggle', function () { extratosAbertos = this.open; });
    }
    box.querySelectorAll('[data-cn-socio]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); socio(this.dataset.cnSocio); });
    });
    box.querySelectorAll('[data-cn-mutuo]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); mutuo(this.dataset.cnMutuo); });
    });
    box.querySelectorAll('[data-cn-aplic]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        const r = S.conciliarAplicacao(this.dataset.cnAplic);
        if (ERP.app.erroDoRetorno(r)) return;
        abertaLinha = null; sel.delete(this.dataset.cnAplic); render(); ERP.app.atualizarContadores();
        ERP.app.aviso(r.tipo === 'resgate' ? 'Conciliada como resgate de aplicação.' : 'Conciliada como aplicação.', 'ok');
      });
    });
    box.querySelectorAll('[data-cn-desfaz-man]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.cnDesfazMan;
        ERP.app.modal({ titulo: 'Desfazer linha incluída à mão',
          corpo: '<label for="dm-motivo">Por quê?</label><input id="dm-motivo">',
          acoes: [{ txt: 'Desfazer', cls: 'btn-cancelar', fn: function () {
            const r = S.desfazerLinhaManual(id, U.val('dm-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal(); render(); ERP.app.aviso('Inclusão desfeita — a linha deixa de contar.', 'ok');
          } }] });
      });
    });
    if (U.el('cn-incluir')) U.el('cn-incluir').addEventListener('click', incluirManual);
    if (U.el('cn-reabrir-orfas')) U.el('cn-reabrir-orfas').addEventListener('click', function () {
      const ls = S.conciliadasSemBaixa(U.val('cn-banco'));
      const err = [];
      ls.forEach(function (l) {
        const r = S.desconciliar(l.id, 'vínculo perdido: o título conciliado não existe mais ou ficou sem baixa');
        if (r.erro) err.push(r.erro);
      });
      if (err.length) ERP.app.aviso(err[0], 'erro');
      else ERP.app.aviso(ls.length + ' linha(s) de volta à fila de conciliação.', 'ok');
      render();
    });
    box.querySelectorAll('[data-cf-desfaz]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = S.desconciliar(this.dataset.cfDesfaz, 'mesmo pagamento conciliado com duas linhas do extrato');
        if (ERP.app.erroDoRetorno(r)) return;
        aba = 'sem'; render();
        ERP.app.aviso('Linha liberada — agora vincule-a ao título certo (Buscar título).', 'ok');
      });
    });
    box.querySelectorAll('[data-cf-acerto]').forEach(function (b) {
      b.addEventListener('click', function () {
        const x = this.dataset.cfAcerto.split('|');
        const id = x[0], modo = x[1], dif = Number(x[2]);
        ERP.app.modal({
          titulo: modo === 'quitacao' ? 'Confirmar a diferença e quitar' : 'Atualizar o valor do título',
          corpo: '<p>' + (modo === 'quitacao'
              ? 'Saiu do banco ' + U.brl(-dif) + ' a menos que o título. O pagamento fica com o valor do extrato e ' +
                'a diferença entra como <b>desconto</b> — o título fica quitado.'
              : 'O título passa a valer o que saiu do banco (' + (dif > 0 ? 'mais ' : 'menos ') + U.brl(Math.abs(dif)) +
                '), e o pagamento acompanha.') + '</p>' +
            '<label for="cf-motivo">Motivo</label><input id="cf-motivo" value="' +
              (Math.abs(dif) < 1 ? 'Diferença de centavos no PIX' : '') + '">',
          acoes: [{ txt: 'Confirmar', cls: 'btn-aprovar', fn: function () {
            const r = S.acertarDiferencaConciliacao(id, modo, U.val('cf-motivo'));
            if (ERP.app.erroDoRetorno(r)) return;
            ERP.app.fecharModal();
            render();
            ERP.app.aviso(modo === 'quitacao' ? 'Diferença confirmada — título quitado.' : 'Valor do título atualizado.', 'ok');
          } }]
        });
      });
    });
    box.querySelectorAll('[data-cf-juros]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = this.dataset.cfJuros;
        const dif = Number(this.dataset.dif), pago = Number(this.dataset.pago);
        perguntarEncargos({ diferenca: dif, saldo: pago, total: Math.round((pago + dif) * 100) / 100 }, function (e) {
          const r = S.encargosDaConciliacao(id, e);
          if (ERP.app.erroDoRetorno(r)) return;
          render();
          ERP.app.aviso('Juros/multa lançados no pagamento — o relatório passa a bater com o extrato.', 'ok');
        });
      });
    });
    box.querySelectorAll('[data-cn-buscar]').forEach(function (b) {
      b.addEventListener('click', function () { buscar(this.dataset.cnBuscar); });
    });
    box.querySelectorAll('[data-cn-ign]').forEach(function (b) {
      b.addEventListener('click', function () {
        perguntarIgnorar([this.dataset.cnIgn]);
      });
    });
    box.querySelectorAll('[data-cn-prod]').forEach(function (b) {
      b.addEventListener('click', function () {
        const f = S.gruposProdutividade(U.val('cn-banco'))
          .find(function (x) { return x.chave === this.dataset.cnProd; }.bind(this));
        if (!f) return;
        /* v232: parcial entra (baixa o que saiu, o saldo fica); pago a
           mais fica de fora — precisa de decisão, não de baixa. */
        const vistas = {};
        const pares = f.itens.filter(function (i) {
          if (!i.linha || i.conciliada || i.situacao === 'acima' || vistas[i.linha.id]) return false;
          vistas[i.linha.id] = true;
          return true;
        }).map(function (i) {
          /* v235: o PIX único de dois repasses do médico baixa os dois */
          return { linha: i.linha.id, alvo: i.combo_ids ? { tipo: 'parcelas', ids: i.combo_ids }
            : { tipo: 'parcela', id: i.parcela.id } };
        });
        const r = S.conciliarLote(pares);
        render();
        const parc = f.itens.filter(function (i) { return i.situacao === 'identificado_parcial'; }).length;
        ERP.app.aviso(r.n + ' repasse(s) conciliado(s) do fechamento' +
          (parc ? ', ' + parc + ' parcial(is) — o saldo deles continua a pagar' : '') +
          (f.acima ? '. ' + f.acima + ' pago(s) a mais ficaram de fora, para decidir' : '') +
          (f.faltando.length ? '. Faltam ' + f.faltando.length + ' médico(s) que ainda não saíram.' : '.'), 'ok');
      });
    });
    box.querySelectorAll('[data-cn-rx]').forEach(function (b) {
      b.addEventListener('click', function () {
        S.excluirRegra(this.dataset.cnRx);
        render();
        ERP.app.aviso('Regra excluída.', 'ok');
      });
    });
  }

  return { montar: montar, render: render, buscar: buscar, perguntarRecebimento: perguntarRecebimento, abrirNFProdutividade: abrirNFProdutividade };
})();
