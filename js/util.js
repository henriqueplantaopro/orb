/* ERP · util.js — formatação, datas e atalhos de DOM.
   Nenhuma regra de negócio mora aqui. */
window.ERP = window.ERP || {};

ERP.util = (function () {
  const brl = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  /* Duas casas é o padrão da casa para VALOR. Contagem — unidades,
     peças, parcelas — pede zero, e por isso o segundo argumento. */
  const num = (v, casas) => Number(v || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: casas === undefined ? 2 : casas,
    maximumFractionDigits: casas === undefined ? 2 : casas });

  /* PREÇO UNITÁRIO É A ÚNICA EXCEÇÃO ÀS DUAS CASAS.

     Duas casas é a regra da casa para VALOR, e continua sendo: o
     que se paga, o que entra no título, o que o banco debita tem
     centavo e ponto final. Mas PREÇO UNITÁRIO não é valor — é
     quanto custa UM, e a nota do fornecedor manda quatro casas
     justamente quando o item é barato e a quantidade é grande.

     Luva a R$ 0,2345 em 10.000 unidades são R$ 2.345,00. Lido com
     duas casas vira R$ 0,23 e R$ 2.300,00: quarenta e cinco reais
     que não existem em lugar nenhum, e um total que não bate com a
     nota que está na mão de quem lança.

     Mínimo 2 e máximo 4: R$ 1,20 continua "1,20" — a tela não fica
     cheia de zeros para o caso normal —, e R$ 0,2345 aparece
     inteiro. Só o campo de unitário usa este formato; todo total
     segue em `num`/`brl`, com as duas casas de sempre. */
  const CASAS_UNIT = 4;
  const numUnit = v => Number(v || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: CASAS_UNIT });
  const brlUnit = v => 'R$ ' + numUnit(v);

  // "1.234,56" | "1234.56" | 1234.56  ->  1234.56
  /* O separador decimal é o ÚLTIMO que aparece.

     "1,234.56" — copiado de planilha americana — virava 1,23: o
     código via a vírgula, tratava o ponto como milhar e cortava
     tudo depois dela. Mil vezes menos, calado, num campo de
     dinheiro.

     A regra que resolve é a mesma que uma pessoa usa ao ler: entre
     os dois separadores, o que está mais à direita é o decimal, e o
     outro é milhar. "1.234,56" e "1,234.56" passam a dar o mesmo
     número, cada um na sua convenção. */
  /* `casas` só é informado por quem lê PREÇO UNITÁRIO, e vale 4.
     O padrão continua 2, para os outros cento e tantos campos de
     dinheiro não mudarem de comportamento por tabela: o dia em que
     "2.345,678" virar 2.345,68 num campo de pagamento é o dia em
     que alguém paga o centavo errado sem saber por quê. */
  function parseValor(s, casas) {
    const f = Math.pow(10, casas === undefined ? 2 : casas);
    if (typeof s === 'number') return s;
    s = String(s || '').trim().replace(/[R$\s]/g, '');
    if (!s) return 0;
    const ultVirg = s.lastIndexOf(',');
    const ultPonto = s.lastIndexOf('.');
    if (ultVirg > -1 && ultPonto > -1) {
      if (ultPonto > ultVirg) s = s.replace(/,/g, '');          // 1,234.56
      else s = s.replace(/\./g, '').replace(',', '.');          // 1.234,56
    } else if (ultVirg > -1) {
      s = s.replace(',', '.');
    } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
      /* "23.000" digitado no Brasil é vinte e três mil, não 23 reais e
         zero centavos: ponto seguido de exatamente 3 dígitos (e sem
         vírgula nenhuma) é separador de milhar. "23.5" continua sendo
         23,5, que é como quem digita rápido escreve. */
      s = s.replace(/\./g, '');
    }
    const n = parseFloat(s);
    return isNaN(n) ? 0 : Math.round(n * f) / f;
  }

  /* VALOR ESCRITO É NÚMERO? — pergunta diferente de "quanto vale".

     `parseValor` devolve 0 para texto que não entende, e 0 é um
     número legítimo em muitos campos: quem chama não distingue
     "zero" de "não consegui ler". Em campo de dinheiro essa
     diferença é a que separa recusar o lançamento de gravar o
     número errado.

     Também fecha a porta para o que o `parseFloat` aceita e
     ninguém digita a sério num campo de reais: "1e3" virava mil,
     "12abc" virava doze. */
  function valorValido(s) {
    if (typeof s === 'number') return isFinite(s);
    const txt = String(s === undefined || s === null ? '' : s).trim().replace(/[R$\s]/g, '');
    if (!txt) return true;            // vazio é "não informado", não é erro de digitação
    return /^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+([.,]\d+)?$/.test(txt);
  }

  /* Data local, não UTC. `toISOString()` sempre devolve o horário de
     Greenwich — depois das 21h no Brasil (UTC-3) já é meia-noite em
     Londres, e "hoje" virava amanhã: vencidas calculadas erradas, data
     padrão de lançamento um dia à frente, alerta de competência
     disparando cedo demais. */
  const doisDig = n => String(n).padStart(2, '0');
  const hoje = () => {
    const d = new Date();
    return d.getFullYear() + '-' + doisDig(d.getMonth() + 1) + '-' + doisDig(d.getDate());
  };
  const mesAtual = () => {
    const d = new Date();
    return d.getFullYear() + '-' + doisDig(d.getMonth() + 1);
  };

  const fData = iso => (iso ? iso.split('-').reverse().join('/') : '—');

  /* Data COM HORA no mesmo padrão: dd/mm/aaaa HH:MM. Vários pontos
     usavam `new Date().toLocaleString('pt-BR')` direto, que depende
     do locale da máquina e varia o formato entre um computador e
     outro. O formato é sempre este, em qualquer lugar. */
  const fDataHora = v => {
    if (!v) return '—';
    const d = v instanceof Date ? v : new Date(v);
    if (isNaN(d.getTime())) return '—';
    const p = n => String(n).padStart(2, '0');
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  };

  /* Percentual com as mesmas duas casas: 9,04% — nunca "9.04%" nem
     "9%". */
  const pct = v => num(v) + '%';
  const fComp = c => {
    if (!c) return '—';
    const [a, m] = c.slice(0, 7).split('-');
    return m + '/' + a;
  };

  // soma meses preservando o dia; se o mês destino não tem o dia, cai no último
  function addMeses(iso, n) {
    const [a, m, d] = iso.split('-').map(Number);
    const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(d, ultimo));
    return alvo.toISOString().slice(0, 10);
  }
  function addDias(iso, n) {
    const dt = new Date(iso + 'T12:00:00Z');
    dt.setUTCDate(dt.getUTCDate() + n);
    return dt.toISOString().slice(0, 10);
  }
  const compDe = iso => (iso ? iso.slice(0, 7) : '');
  /* v338: o número do dia de cada data fica guardado. A conciliação
     compara cada linha do extrato com dezenas de pagamentos, e criar
     dois Date por comparação custava segundos na abertura da tela. */
  const DIA_CACHE = new Map();
  function diaNum(iso) {
    let v = DIA_CACHE.get(iso);
    if (v === undefined) {
      v = Math.round(new Date(iso + 'T12:00:00Z') / 86400000);
      if (DIA_CACHE.size > 50000) DIA_CACHE.clear();
      DIA_CACHE.set(iso, v);
    }
    return v;
  }
  function diasEntre(a, b) {
    return diaNum(b) - diaNum(a);
  }

  const el = id => document.getElementById(id);
  const val = id => (el(id) ? el(id).value.trim() : '');
  const setVal = (id, v) => { if (el(id)) el(id).value = v; };
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* Baixa um arquivo gerado na hora. O BOM (marca de codificação) é o
     que faz o Excel abrir CSV acentuado direito — mas em arquivo de
     remessa bancária ele é veneno: são 3 bytes a mais no começo, a 1ª
     linha do CNAB fica com 243 posições em vez de 240 e o banco recusa.
     Por isso o BOM entra só em CSV. */
  /* Data (AAAA-MM-DD) no fuso de QUEM USA. toISOString() devolve UTC:
     depois das 21h em Brasília o registro caía no dia seguinte. */
  function dataLocal(d) {
    const dt = d ? new Date(d) : new Date();
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') +
      '-' + String(dt.getDate()).padStart(2, '0');
  }

  function baixar(nome, conteudo, tipo) {
    const ehCsv = !tipo || /csv/i.test(tipo) || /\.csv$/i.test(nome || '');
    const blob = new Blob([(ehCsv ? '\ufeff' : '') + conteudo],
      { type: (tipo || 'text/csv') + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 300);
  }

  // tabela HTML -> CSV que o Excel abre com ; como separador
  /* CSV a partir de uma tabela da tela.

     Raspar o DOM traz junto o que é da tela e não do dado: a coluna do
     checkbox, a coluna de botões ("Pagar Editar Ver"), o badge colado
     no vencimento ("05/08/2026 42d") e o valor como texto
     ("R$ 12.400,00"), que o Excel não soma. E sem BOM o acento sai
     quebrado no Excel do Windows.

     Isto continua sendo raspagem — a exportação boa é a que sai do
     dado, como a do contas a pagar e a do fluxo de caixa. Mas ao menos
     o arquivo abre limpo e as colunas de valor somam. */
  const MOEDA_TXT = /^-?R\$\s*-?[\d.]+,\d{2}$/;

  function tabelaParaCSV(tabela) {
    const linhas = Array.from(tabela.querySelectorAll('tr'));
    if (!linhas.length) return '';

    // colunas a descartar: as que só têm controle, em toda a tabela
    const inutil = ix => linhas.every(function (tr) {
      const c = tr.querySelectorAll('th,td')[ix];
      if (!c) return true;
      if (c.querySelector('input[type=checkbox],button')) return true;
      return !c.innerText.replace(/\s+/g, '').length;
    });
    const nCols = Math.max.apply(null, linhas.map(function (tr) {
      return tr.querySelectorAll('th,td').length; }));
    const manter = [];
    for (let i = 0; i < nCols; i++) if (!inutil(i)) manter.push(i);

    const limpa = c => {
      // o badge fica em bloco próprio: só a primeira linha visual interessa
      let t = c.innerText.split('\n')[0].replace(/\s+/g, ' ').trim();
      if (MOEDA_TXT.test(t)) {
        return t.replace(/R\$\s*/, '').replace(/\./g, '').replace(',', '.');
      }
      return '"' + t.replace(/"/g, '""') + '"';
    };

    const corpo = linhas.map(function (tr) {
      const cs = tr.querySelectorAll('th,td');
      return manter.map(function (i) { return cs[i] ? limpa(cs[i]) : '""'; }).join(';');
    }).join('\n');
    return '\ufeff' + corpo;   // BOM, senão o Excel do Windows quebra o acento
  }

  // só os dígitos, e a máscara de CNPJ/CPF para exibição
  const so = s => String(s == null ? '' : s).replace(/\D/g, '');
  /* ── CNPJ e CPF ──────────────────────────────────────────
     O ZERO DA FRENTE SOME, e some em silêncio.

     CNPJ tem catorze dígitos e muitos começam com zero. Passando
     por planilha, por importação ou por qualquer lugar que trate o
     campo como NÚMERO, o 08.656.723/0001-70 vira 8656723000170 —
     treze dígitos. A tela mostra "8.656.723/0001-70", que parece
     um CNPJ, e o arquivo de remessa sai com treze dígitos num
     campo de catorze. O banco recusa o arquivo inteiro, e o motivo
     que ele devolve não fala em zero nenhum.

     A correção não pode ser "preencher com zero à esquerda e
     torcer": completar um número truncado é chute. Mas CNPJ tem
     dígito verificador, e isso permite COMPROVAR o chute — se o
     valor com o zero na frente tem DV válido e o valor sem não
     tem, o zero estava lá. É o único caso em que completar é
     dedução e não palpite.

     Quando nem assim fecha, o valor volta como está: errado e
     visível, em vez de errado e disfarçado de certo. */
  function dvCnpj(c) {
    const calc = function (fim) {
      let peso = fim - 7, soma = 0;
      for (let i = 0; i < fim; i++) {
        soma += (+c[i]) * peso;
        peso = peso - 1 < 2 ? 9 : peso - 1;
      }
      const r = soma % 11;
      return r < 2 ? 0 : 11 - r;
    };
    return calc(12) === +c[12] && calc(13) === +c[13];
  }
  function cnpjValido(v) {
    const d = so(v);
    return /^\d{14}$/.test(d) && !/^(\d)\1{13}$/.test(d) && dvCnpj(d);
  }
  function dvCpf(c) {
    const calc = function (fim) {
      let soma = 0;
      for (let i = 0; i < fim; i++) soma += (+c[i]) * (fim + 1 - i);
      const r = (soma * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return calc(9) === +c[9] && calc(10) === +c[10];
  }
  function cpfValido(v) {
    const d = so(v);
    return /^\d{11}$/.test(d) && !/^(\d)\1{10}$/.test(d) && dvCpf(d);
  }

  /* Devolve o documento com os dígitos que ele deveria ter, quando
     dá para PROVAR que faltam zeros à esquerda. */
  function documentoNormalizado(v) {
    const d = so(v);
    if (!d) return d;
    if (d.length === 14 || d.length === 11) return d;
    if (d.length > 11 && d.length < 14) {
      const c = d.padStart(14, '0');
      if (cnpjValido(c)) return c;
    }
    if (d.length > 8 && d.length < 11) {
      const c = d.padStart(11, '0');
      if (cpfValido(c)) return c;
    }
    return d;
  }

  function cnpj(v) {
    const d = documentoNormalizado(v);
    if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    return v || '';
  }

  /* Dias úteis do mês (sem sábado, domingo e feriado): é a base de
     vale-transporte e vale-refeição. */
  function diasUteis(competencia) {
    const ini = competencia + '-01';
    const fim = addDias(compDe(addMeses(ini, 1)) + '-01', -1);
    let n = 0, d = ini;
    while (d <= fim) {
      const dia = new Date(d + 'T12:00:00').getDay();
      if (dia !== 0 && dia !== 6 && !(ERP.store && ERP.store.ehFeriado && ERP.store.ehFeriado(d))) n++;
      d = addDias(d, 1);
    }
    return n;
  }

  /* Meses inteiros de calendário entre duas datas (conta o mês só
     quando o dia já passou). */
  function mesesEntre(de, ate) {
    if (!de || !ate) return 0;
    const a = new Date(de + 'T12:00:00'), b = new Date(ate + 'T12:00:00');
    let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
    if (b.getDate() < a.getDate()) m--;
    return Math.max(0, m);
  }

  /* Nome de arquivo a partir de um rótulo: "Santander — filial CE"
     vira "santander-filial-ce". Acento e travessão fora, porque nome
     de arquivo com eles quebra em alguns sistemas. */
  const slug = s => String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sem-nome';

  /* ORDEM ALFABÉTICA DE GENTE, num lugar só.

     Toda lista de funcionário saía na ordem em que o cadastro foi
     feito — que para quem procura um nome numa folha de duzentas
     linhas é o mesmo que ordem nenhuma. Em português a comparação
     tem de ser com locale: sem ele "Ávila" cai depois de "Zuleica",
     porque o código do "Á" é maior que o do "Z". `sensitivity:
     'base'` faz "ÁVILA", "Ávila" e "avila" ficarem juntos em vez de
     em três blocos. */
  const porNome = (a, b) => String((a && a.nome) || '')
    .localeCompare(String((b && b.nome) || ''), 'pt-BR', { sensitivity: 'base' });
  /* Devolve CÓPIA ordenada: ordenar no lugar mudaria a ordem do
     array do cadastro, e com ele o que a sincronização compara. */
  const emOrdemDeNome = lista => (lista || []).slice().sort(porNome);

  /* Liga um campo de DATA a uma ação, sem atrapalhar quem digita.

     O navegador avisa de mudança assim que a data fica válida — e,
     ao digitar 01012026, ele passa por 01/01/0002, que é uma data
     válida. Se a tela se redesenha nesse instante, o campo é
     recriado, o foco se perde e o ano congela em 0002. A pessoa
     digitava certo e via a data errada.

     Aqui a ação só roda quando o ano é plausível, ou quando o campo
     perde o foco — o que cobre tanto quem digita quanto quem escolhe
     no calendário. */
  function ligarData(id, fn) {
    const e = document.getElementById(id);
    if (!e) return;
    const vale = function (v) {
      if (!v) return true;              // limpar o campo é uma ação legítima
      const ano = parseInt(String(v).slice(0, 4), 10);
      return ano >= 1900 && ano <= 2200;
    };
    e.addEventListener('change', function () {
      if (vale(this.value)) fn.call(this);
    });
    e.addEventListener('blur', function () {
      /* Saiu do campo com ano incompleto: a ação roda assim mesmo,
         senão o filtro ficaria para trás do que está na tela. */
      if (!vale(this.value)) fn.call(this);
    });
  }

  /* ── TABELA QUE NÃO EMPURRA A PÁGINA ───────────────────
     Regra da casa: nenhuma tela rola para o lado. Mas a largura de
     uma tabela depende do CONTEÚDO, e o conteúdo só existe no
     banco de verdade: com os dados de demonstração tudo cabe, e
     com "Hospital Nilópolis — Santa Casa de Misericórdia" na
     coluna de local, não. Foi assim que onze telas passaram a
     estourar sem ninguém ver.

     Consertar tabela por tabela não resolve a próxima que alguém
     escrever. Então a contenção é automática: toda tabela que não
     estiver dentro de uma caixa que rola ganha uma. Quem rola
     passa a ser a TABELA, dentro do seu cartão — a página fica
     parada, e o cabeçalho com ela.

     Marca a tabela já tratada: sem isso, embrulhar dispara o
     observador que chamou esta função, e ela se chamaria para
     sempre. */
  function encaixarTabelas(raiz) {
    const base = raiz || document.getElementById('app') || document.body;
    if (!base || !base.querySelectorAll) return 0;
    let n = 0;
    base.querySelectorAll('table').forEach(function (t2) {
      if (t2.dataset.encaixada === '1') return;
      t2.dataset.encaixada = '1';
      let p = t2.parentElement, dentro = false;
      while (p && p !== document.body) {
        const ov = (window.getComputedStyle ? window.getComputedStyle(p).overflowX : '');
        if (ov === 'auto' || ov === 'scroll') { dentro = true; break; }
        p = p.parentElement;
      }
      if (dentro) return;
      const cx = document.createElement('div');
      cx.className = 'tabela-cabe';
      t2.parentNode.insertBefore(cx, t2);
      cx.appendChild(t2);
      n++;
    });
    return n;
  }

  /* ── COLUNAS QUE CABEM NA TELA ─────────────────────────
     As colunas de número têm largura fixa e igual entre si — é o que
     permite comparar mês a mês sem o olho se perder. Com doze meses
     mais o total, porém, treze colunas de 96px não cabem em tela
     nenhuma, e a tabela passava a sair pela direita.

     A saída não é desistir da simetria: é escolher a largura comum
     PELO ESPAÇO QUE EXISTE. Mede-se o que a caixa tem, desconta-se o
     mínimo da coluna de descrição e divide-se o resto pelo número de
     colunas. Elas continuam todas iguais — só menores.

     E o piso de cada coluna não é um número escolhido: é o que o
     MAIOR VALOR da tabela mede naquela fonte. Chutar o piso cortava
     "-6.208.928,30" e a tabela voltava a sair pela direita — pior do
     que o defeito original, porque um número cortado mente. */
  const COL_PADRAO = { rel: 96, 'tab-resultado': 120 };
  /* Três degraus, do mais confortável ao mais apertado. Cada um só é
     usado se o anterior não couber: primeiro o tamanho de sempre,
     depois fonte e respiro menores, por último a descrição estreita.
     Nenhum deles corta número — quem encolhe é o espaço em volta. */
  const DEGRAUS = [
    { classe: '',                   desc: null },
    { classe: 'apertada',           desc: 150  },
    { classe: 'apertada muito',     desc: 110  }
  ];

  function ajustarColunas(raiz) {
    const onde = raiz && raiz.querySelectorAll ? raiz : document;
    Array.prototype.forEach.call(
      onde.querySelectorAll('table.rel, table.tab-resultado'), function (t) {
        const nums = t.querySelectorAll('thead th.num').length;
        if (!nums) return;
        const padrao = t.classList.contains('tab-resultado')
          ? COL_PADRAO['tab-resultado'] : COL_PADRAO.rel;
        const caixa = t.parentElement;
        const espaco = (caixa && caixa.clientWidth) || t.clientWidth || 0;
        if (!espaco) return;
        const th0 = t.querySelector('thead th');
        /* O mínimo da descrição é o que a própria tela pediu (o DRE
           gerencial pede 230px); sem pedido, 150px, que é onde um
           nome de conta ainda se lê. */
        const pedido = th0 ? (parseFloat(getComputedStyle(th0).minWidth) || 0) : 0;

        /* QUANTO O NÚMERO PRECISA, MEDIDO E NÃO ARBITRADO. Com a
           coluna espremida a 1px, o `scrollWidth` da célula é
           exatamente a largura que o maior valor pede naquela fonte.
           Uma largura escolhida no chute cortava "-6.208.928,30" e a
           tabela voltava a sair pela direita. */
        const precisaDe = function () {
          t.style.setProperty('--col-num', '1px');
          let maior = 0;
          Array.prototype.forEach.call(t.querySelectorAll('th.num, td.num'), function (c) {
            if (c.scrollWidth > maior) maior = c.scrollWidth;
          });
          return maior + 2;
        };

        let escolhido = null;
        for (let i = 0; i < DEGRAUS.length; i++) {
          const d = DEGRAUS[i];
          t.className = t.className.replace(/\s*\bapertada\b|\s*\bmuito\b/g, '') +
            (d.classe ? ' ' + d.classe : '');
          const minDesc = d.desc === null ? (pedido > 0 ? pedido : 150)
            : Math.min(pedido > 0 ? pedido : d.desc, d.desc);
          if (d.desc === null) t.style.removeProperty('--col-desc');
          else t.style.setProperty('--col-desc', minDesc + 'px');
          const cada = Math.floor((espaco - minDesc - 2) / nums);
          const precisa = precisaDe();
          const largura = Math.max(precisa, Math.min(padrao, cada));
          escolhido = { classe: d.classe, desc: d.desc, minDesc: minDesc, largura: largura };
          t.style.setProperty('--col-num', largura + 'px');
          /* Coube? Pronto — não se aperta o que já está confortável. */
          if (largura * nums + minDesc <= espaco) break;
        }
        /* Se nem o último degrau couber (tela de telefone com doze
           meses), fica o último: as colunas continuam iguais entre si
           e a caixa rola, que é melhor que número cortado. */
        if (escolhido) t.style.setProperty('--col-num', escolhido.largura + 'px');
      });
  }

  /* A mesma conta vale quando a janela muda de tamanho — senão a
     tabela nasce certa e fica errada ao primeiro arrasto. */
  let pendente = null;
  /* A bateria carrega este arquivo fora do navegador, com um `window`
     de mentira: sem a conferência, o módulo inteiro deixa de carregar
     e 1.771 verificações param por causa de um ouvinte de tela. */
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', function () {
      clearTimeout(pendente);
      pendente = setTimeout(function () { ajustarColunas(); }, 120);
    });
  }

  /* ── PRAZO E ANDAMENTO DA CARGA ──────────────────────────
     Moram aqui porque QUEM CARREGA são dois módulos — o de
     cadastros e o de movimento — e duas cópias da mesma conta de
     tempo é a receita para elas divergirem na primeira correção.

     POR QUE UM PRAZO. Uma chamada HTTP não tem prazo próprio: se o
     servidor aceita a conexão e depois emudece, a promessa fica
     pendurada para sempre, e quem espera por ela espera para
     sempre. Foi isso que produziu a tela de cabeçalho vazio com
     console limpo — não havia erro a mostrar, havia espera sem
     fim.

     Vinte segundos é folgado de propósito: a carga inteira leva
     uns dois segundos em dia normal, então o que passa de vinte
     não está devagar, está pendurado. */
  const PRAZO_CARGA = 20000;

  function comPrazo(promessa, oQue, ms) {
    let relogio;
    /* `ERP.config.prazoCarga` permite encurtar o prazo sem tocar no
       código — é o que deixa a prova medir o estouro em menos de um
       segundo em vez de esperar vinte, e serve de regulagem caso
       algum dia um ambiente precise de mais folga. */
    const limite = ms || (window.ERP && ERP.config && ERP.config.prazoCarga) || PRAZO_CARGA;
    const alarme = new Promise(function (_, falhar) {
      relogio = setTimeout(function () {
        falhar(new Error('o banco não respondeu em ' + Math.round(limite / 1000) +
          ' segundos (' + oQue + ')'));
      }, limite);
    });
    /* O relógio é desarmado nos DOIS desfechos. Sem isso cada carga
       deixaria dezenas de temporizadores vivos até estourarem, e o
       navegador segura a aba acordada por causa deles. */
    return Promise.race([promessa, alarme]).then(
      function (v) { clearTimeout(relogio); return v; },
      function (e) { clearTimeout(relogio); throw e; });
  }

  /* ── LER A TABELA INTEIRA, NÃO SÓ AS PRIMEIRAS MIL LINHAS ──

     O banco (Supabase/PostgREST) devolve no MÁXIMO 1.000 linhas por
     pedido, sem erro e sem aviso. Com 1.068 títulos e 1.171
     parcelas, os mais novos simplesmente não chegavam à tela: a
     produtividade da Iron foi gravada inteira, mas apareceu com 6
     dos 18 médicos; reimportada, virou um segundo fechamento com
     12 títulos repetidos, também invisíveis.

     Agora a leitura vem em páginas, até completar a contagem que o
     próprio banco informa — e com ordem fixa, senão a paginação
     pode pular ou repetir linhas. `montar` devolve a consulta já
     com select (com count: 'exact') e order. */
  const PAGINA = 1000;
  /* v227: AS PÁGINAS RESTANTES VÊM JUNTAS, E CADA LEITURA É MEDIDA.

     Antes cada página só era pedida depois que a anterior chegava:
     uma tabela de 20 mil linhas eram 20 idas e voltas em fila. A
     primeira página traz a contagem total; sabendo quantas faltam, as
     outras são pedidas todas ao mesmo tempo — o tempo passa a ser o
     de duas viagens, qualquer que seja o tamanho. Se a tabela mudar
     no meio (linha nova), a leitura continua em fila até fechar a
     contagem, como antes.

     `medicoes` guarda, por tabela, o tempo, as linhas e as páginas da
     última leitura — é o que o painel "Carga do sistema" mostra. */
  const medicoes = {};
  let cargaIni = null;
  function marcarInicioCarga() { cargaIni = Date.now(); Object.keys(medicoes).forEach(function (k) { delete medicoes[k]; }); }
  function medicaoDaCarga() {
    const ls = Object.keys(medicoes).map(function (k) { return medicoes[k]; })
      .sort(function (a, b) { return b.ms - a.ms; });
    const fim = ls.reduce(function (m, x) { return Math.max(m, x.fim || 0); }, 0);
    return { inicio: cargaIni, total_ms: cargaIni && fim ? fim - cargaIni : null, tabelas: ls,
      linhas: ls.reduce(function (s, x) { return s + (x.linhas || 0); }, 0) };
  }
  async function lerTudo(montar, oQue) {
    const t0 = Date.now();
    let todos = [], total = null, paginas = 0;
    const anotar = function () {
      const nome = oQue || '?';
      medicoes[nome] = { tabela: nome, ms: Date.now() - t0, linhas: todos.length, paginas: paginas, fim: Date.now() };
    };
    const pagina = async function (de) {
      paginas++;
      return comPrazo(montar().range(de, de + PAGINA - 1), oQue);
    };
    const r0 = await pagina(0);
    if (r0.error) { anotar(); return { data: null, error: r0.error }; }
    todos = (r0.data || []).slice();
    if (typeof r0.count === 'number') total = r0.count;
    /* páginas que faltam, em paralelo */
    if (total !== null && todos.length === PAGINA && total > PAGINA) {
      const inicios = [];
      for (let de = PAGINA; de < total; de += PAGINA) inicios.push(de);
      const rs = await Promise.all(inicios.map(pagina));
      for (let i = 0; i < rs.length; i++) {
        if (rs[i].error) {
          if (rs[i].status === 416 || /range not satisfiable/i.test(rs[i].error.message || '')) break;
          anotar(); return { data: null, error: rs[i].error };
        }
        todos = todos.concat(rs[i].data || []);
      }
    }
    /* sem contagem, ou a tabela cresceu no meio: segue em fila até fechar */
    for (let volta = 0; volta < 100000; volta++) {
      const ultimaCheia = todos.length > 0 && todos.length % PAGINA === 0;
      const falta = total !== null ? todos.length < total : ultimaCheia;
      if (!falta || (total === null && !ultimaCheia)) break;
      const de = todos.length;
      const r = await pagina(de);
      if (r.error) {
        if (r.status === 416 || /range not satisfiable/i.test(r.error.message || '')) break;
        anotar(); return { data: null, error: r.error };
      }
      const d = r.data || [];
      if (!d.length) break;
      todos = todos.concat(d);
      if (d.length < PAGINA && total === null) break;
    }
    anotar();
    return { data: todos, error: null, count: total };
  }

  /* Um assinante só: a tela de entrada. Evento seria cerimônia
     para um ouvinte. */
  let ouvinteCarga = null;
  function avisarCarga(fn) { ouvinteCarga = typeof fn === 'function' ? fn : null; }
  function andamento(texto, feitos, total) {
    if (!ouvinteCarga) return;
    try { ouvinteCarga(texto, feitos, total); } catch (e) {}
  }

  /* v152: UMA REGRA SÓ PARA DESEMPACOTAR O `extra`.

     O banco guarda em `extra` (jsonb) tudo o que não tem coluna
     própria. Havia DUAS funções que desfaziam isso — `doBanco`, na
     carga inicial, e `limpar`, na recarga em tempo real — e elas
     discordavam:

       doBanco:  se a COLUNA EXISTE na linha, ignora o extra
       limpar:   se a coluna tem VALOR, ignora o extra

     Numa tabela com coluna vazia de mesmo nome, as duas davam
     respostas opostas: a recarga trazia o valor e o F5 trazia nada.
     Foi o que fez as retenções do cliente sumirem três vezes — elas
     gravavam certo, o banco guardava certo, e só a carga inicial as
     descartava. Nenhum erro, nenhum aviso: a tela simplesmente
     voltava ao que era antes.

     Nenhuma das duas estava certa, e a distinção que faltava é
     outra: importa se o campo TEM COLUNA DECLARADA no mapa de
     gravação, não se a linha trouxe a coluna.

       campo COM coluna declarada → a coluna manda, mesmo vazia.
         É a regra da v97, e ela existe por um caso caro: uma conta
         inválida ficou presa no `extra` de quando a coluna ainda
         não existia, o banco mostrava a conta certa, o sistema
         usava a velha, e a gravação caía em "produtos_conta_fkey"
         apontando para algo que ninguém achava. Para esses campos
         `extra` é resíduo, e resíduo não ressuscita.

       campo SEM coluna declarada → o `extra` manda SEMPRE.
         `paraBanco` só escreve nas colunas CONHECIDAS. Para um campo
         fora dessa lista, o sistema nunca escreveu a coluna de mesmo
         nome — então o que estiver lá não é dado dele, é o padrão de
         quem criou a coluna. Não pode ganhar do `extra` em hipótese
         alguma: nem NULL, nem `[]`, nem `{}`, nem zero.

         Isto NÃO é detalhe. A primeira versão desta função deixava
         o `extra` passar só quando a coluna era NULL, e uma coluna
         `retencoes jsonb default '[]'` continuava engolindo as
         retenções do cliente na recarga — mesmo sintoma, mesma
         ausência de erro, mais uma noite perdida. `[]` não é NULL.

     Sem a lista de colunas, vale o meio-termo seguro: coluna com
     valor manda, coluna vazia deixa o `extra` passar.

     Fica aqui, em util, porque é o único arquivo que carrega antes
     dos dois — e porque regra em dois lugares foi o defeito. */
  function doBanco(linha, colunas) {
    const o = {};
    if (!linha || typeof linha !== 'object') return o;
    const declarada = Array.isArray(colunas)
      ? function (k) { return colunas.indexOf(k) >= 0; }
      : null;
    Object.keys(linha).forEach(function (k) {
      if (k === 'extra') return;
      if (linha[k] !== null && linha[k] !== undefined) o[k] = linha[k];
    });
    if (linha.extra && typeof linha.extra === 'object') {
      Object.keys(linha.extra).forEach(function (k) {
        if (linha.extra[k] === null) return;
        /* v302: um `extra` DENTRO do extra é resíduo de gravação antiga
           (o campo voltava como `o.extra` e era empacotado de novo):
           havia projeto com vinte níveis de { extra: { extra: … } }.
           Não sobe para o registro. */
        if (k === 'extra') return;
        /* Campo COM coluna declarada: a coluna manda, mesmo vazia. */
        if (declarada && declarada(k)) return;
        /* Campo SEM coluna declarada: o extra manda, SEMPRE — o
           sistema nunca escreveu aquela coluna. Sem a lista, só o
           valor não-nulo da coluna segura o extra. */
        if (!declarada && o[k] !== undefined) return;
        o[k] = linha.extra[k];
      });
    }
    return o;
  }

  /* ── LISTA DE ESCOLHA COM BUSCA (v173) ──────────────────

     Um <select> de 60 projetos obriga a rolar e procurar no olho.
     Aqui o select continua existindo (escondido) — quem lê o valor e
     quem escuta o `change` não muda nada — e na frente dele fica uma
     caixa de texto: digitar filtra as opções por qualquer pedaço do
     texto, em qualquer ordem, sem acento nem maiúscula ("hgb anest"
     acha "GHC - HGB — Anestesia"). Setas e Enter escolhem; Esc
     desiste e volta ao que estava. */
  function selectComBusca(sel, opcoes) {
    if (!sel || sel.dataset.comBusca) return null;
    opcoes = opcoes || {};
    sel.dataset.comBusca = '1';
    const norm = function (t) {
      return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    };
    const caixa = document.createElement('div');
    caixa.className = 'sel-busca';
    sel.parentNode.insertBefore(caixa, sel);
    const inp = document.createElement('input');
    inp.type = 'text'; inp.autocomplete = 'off'; inp.className = 'sel-busca-txt';
    inp.id = sel.id ? sel.id + '-busca' : '';
    inp.placeholder = opcoes.placeholder || 'Digite para buscar…';
    inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-expanded', 'false');
    const lista = document.createElement('ul');
    lista.className = 'sel-busca-lista'; lista.setAttribute('role', 'listbox'); lista.hidden = true;
    caixa.appendChild(inp); caixa.appendChild(sel); caixa.appendChild(lista);
    sel.classList.add('sel-busca-oculto'); sel.tabIndex = -1;
    /* o rótulo que apontava para o select passa a abrir a busca */
    if (sel.id && inp.id) {
      document.querySelectorAll('label[for="' + sel.id + '"]').forEach(function (lb) { lb.htmlFor = inp.id; });
    }
    /* v262: a opção vazia que É uma escolha ("Todos os projetos",
       "Todas as naturezas", "— sem centro —") entra na lista: sem ela,
       num filtro, não dava para voltar ao "todos" depois de escolher
       um. Só o marcador de "escolha um" fica de fora. */
    const vazioEscolhivel = o => o.value === '' && /^\s*(—\s*)?(todos|todas|nenhum|nenhuma|sem |qualquer|autom[aá]tico —)/i.test(o.text);
    const opcoesValidas = function () { return Array.from(sel.options).filter(function (o) { return o.value !== '' || vazioEscolhivel(o); }); };
    const rotuloAtual = function () { const o = sel.options[sel.selectedIndex]; return o && (o.value || vazioEscolhivel(o)) ? o.text : ''; };
    inp.value = rotuloAtual();
    inp.disabled = sel.disabled;
    /* quem dá foco no select escondido (aviso de campo obrigatório)
       cai na caixa de busca */
    sel.addEventListener('focus', function () { if (!sel.disabled) inp.focus(); });
    let vis = [], marcado = -1, tudo = true;
    function desenhar() {
      const palavras = norm(inp.value).trim().split(/\s+/).filter(Boolean);
      vis = opcoesValidas().filter(function (o) {
        if (tudo) return true;
        const t = norm(o.text);
        return palavras.every(function (p) { return t.indexOf(p) > -1; });
      });
      /* v224: <optgroup> vira faixa de título na lista (o cliente, com os
         projetos dele embaixo). A busca olha só o texto da OPÇÃO — quem
         procura "neo" quer o projeto, não todo projeto do cliente que
         tem "neo" no nome. A faixa aparece só se sobrou opção dela. */
      let grupoAnt = null;
      lista.innerHTML = vis.length
        ? vis.map(function (o, i) {
            const g = o.parentNode && o.parentNode.tagName === 'OPTGROUP' ? o.parentNode.label : null;
            const faixa = g && g !== grupoAnt ? '<li class="grupo" role="presentation">' + esc(g) + '</li>' : '';
            grupoAnt = g;
            return faixa + '<li role="option" data-i="' + i + '" class="' + (g ? 'em-grupo ' : '') +
              (o.value === sel.value ? 'sel ' : '') +
              (i === marcado ? 'ativo' : '') + '">' + esc(o.text) + '</li>';
          }).join('')
        : '<li class="vazio">Nada encontrado com "' + esc(inp.value.trim()) + '"</li>';
      /* v262: ação no fim da lista (ex.: "+ Cadastrar nova natureza"),
         levando o que foi digitado. */
      if (opcoes.extra && (!opcoes.extra.pode || opcoes.extra.pode())) {
        lista.innerHTML += '<li class="sel-busca-extra" data-extra="1" role="option">' + esc(opcoes.extra.texto) +
          (!tudo && inp.value.trim() ? ' "' + esc(inp.value.trim()) + '"' : '') + '</li>';
      }
      lista.hidden = false; inp.setAttribute('aria-expanded', 'true');
      posicionar();
      const at = lista.querySelector('li.ativo');
      if (at && at.scrollIntoView) at.scrollIntoView({ block: 'nearest' });
    }
    /* v224: dentro de tabela com rolagem lateral, a lista aberta era
       cortada pela borda da tabela. Com `flutuante`, ela fica presa à
       janela (posição fixa) logo abaixo da caixa, e acompanha a rolagem. */
    function posicionar() {
      if (!opcoes.flutuante) return;
      if (!inp.isConnected) {   // a tela redesenhou: solta os ouvintes desta caixa
        window.removeEventListener('scroll', posicionar, true);
        window.removeEventListener('resize', posicionar);
        return;
      }
      if (lista.hidden) return;
      const r = inp.getBoundingClientRect();
      const baixo = window.innerHeight - r.bottom;
      lista.style.position = 'fixed';
      lista.style.left = Math.max(4, r.left) + 'px';
      lista.style.right = 'auto';
      lista.style.width = Math.max(r.width, 340) + 'px';
      if (baixo < 220 && r.top > baixo) { lista.style.top = 'auto'; lista.style.bottom = (window.innerHeight - r.top + 2) + 'px'; }
      else { lista.style.bottom = 'auto'; lista.style.top = (r.bottom + 2) + 'px'; }
    }
    if (opcoes.flutuante) {
      window.addEventListener('scroll', posicionar, true);
      window.addEventListener('resize', posicionar);
    }
    function fechar() { lista.hidden = true; marcado = -1; inp.setAttribute('aria-expanded', 'false'); }
    function escolher(o) {
      if (!o) return;
      const mudou = sel.value !== o.value;
      sel.value = o.value; inp.value = o.text; fechar();
      if (mudou) sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    inp.addEventListener('focus', function () {
      if (sel.disabled) { inp.disabled = true; inp.blur(); return; }
      tudo = true; marcado = -1; desenhar(); inp.select(); });
    inp.addEventListener('input', function () { tudo = false; marcado = 0; desenhar(); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (lista.hidden) { desenhar(); return; }
        marcado = Math.max(0, Math.min(vis.length - 1, marcado + (e.key === 'ArrowDown' ? 1 : -1)));
        desenhar();
      } else if (e.key === 'Enter') {
        if (!lista.hidden && vis.length) { e.preventDefault(); escolher(vis[marcado >= 0 ? marcado : 0]); }
      } else if (e.key === 'Escape') {
        if (!lista.hidden) { e.preventDefault(); e.stopPropagation(); inp.value = rotuloAtual(); fechar(); }
      }
    });
    /* mousedown, não click: o click chegaria depois do blur fechar a lista */
    lista.addEventListener('mousedown', function (e) {
      e.preventDefault();
      const ex = e.target.closest ? e.target.closest('li[data-extra]') : null;
      if (ex && opcoes.extra) {
        const termo = tudo ? '' : inp.value.trim();
        inp.value = rotuloAtual(); fechar(); inp.blur();
        opcoes.extra.acao(sel, termo);
        return;
      }
      const li = e.target.closest ? e.target.closest('li[data-i]') : null;
      if (li) escolher(vis[+li.dataset.i]);
    });
    inp.addEventListener('blur', function () { inp.value = rotuloAtual(); fechar(); });
    sel.addEventListener('change', function () { if (document.activeElement !== inp) inp.value = rotuloAtual(); });
    /* para quem troca o valor ou as opções por código: redesenha o rótulo */
    sel._buscaAtualizar = function () { inp.disabled = sel.disabled; if (document.activeElement !== inp) inp.value = rotuloAtual(); };
    /* v283: com a busca em TODA lista do sistema, o código que mexe no
       select sem avisar (sel.value = x, trocar as opções, desabilitar,
       esconder) tem de continuar valendo — senão a caixa mostraria o
       valor antigo. O select avisa a caixa sozinho. */
    ['value', 'selectedIndex'].forEach(function (prop) {
      const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
      if (!d || !d.set) return;
      Object.defineProperty(sel, prop, { configurable: true,
        get: function () { return d.get.call(this); },
        set: function (v) { d.set.call(this, v); sel._buscaAtualizar(); } });
    });
    const dDis = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'disabled');
    if (dDis && dDis.set) {
      Object.defineProperty(sel, 'disabled', { configurable: true,
        get: function () { return dDis.get.call(this); },
        set: function (v) { dDis.set.call(this, v); sel._buscaAtualizar(); } });
    }
    const espelhar = function () {
      caixa.style.display = (sel.style.display === 'none' || sel.hidden) ? 'none' : '';
      sel._buscaAtualizar();
    };
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(espelhar).observe(sel, { attributes: true, attributeFilter: ['style', 'hidden', 'disabled'], childList: true, subtree: true });
    }
    ['width', 'minWidth', 'maxWidth', 'flex'].forEach(function (k) { if (sel.style[k]) caixa.style[k] = sel.style[k]; });
    espelhar();
    return inp;
  }

  return {
    selectComBusca: selectComBusca,
    doBanco: doBanco,
    ligarData: ligarData,
    ajustarColunas: ajustarColunas,
    PRAZO_CARGA: PRAZO_CARGA,
    comPrazo: comPrazo, lerTudo: lerTudo, marcarInicioCarga: marcarInicioCarga, medicaoDaCarga: medicaoDaCarga, avisarCarga: avisarCarga, andamento: andamento,
    slug,
    porNome: porNome, emOrdemDeNome: emOrdemDeNome,
    mesesEntre,
    diasUteis, brl, num, numUnit, brlUnit, CASAS_UNIT, parseValor, valorValido, encaixarTabelas, hoje, mesAtual, dataLocal, fData, fDataHora, pct, fComp, addMeses, addDias, compDe, diasEntre, el, val, setVal, esc, baixar, tabelaParaCSV, so, cnpj,
    cnpjValido, cpfValido, documentoNormalizado };
})();
