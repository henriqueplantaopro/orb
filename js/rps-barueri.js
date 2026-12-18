/* ERP · rps-barueri.js — arquivo de RPS em lote (Prefeitura de Barueri).

   Por que este caminho e não um robô no portal: o portal aceita
   ARQUIVO de RPS e converte em NF-e. É o caminho oficial, roda sem
   guardar senha nossa em lugar nenhum, não quebra quando a prefeitura
   mexe no HTML, e deixa rastro (arquivo enviado, protocolo, retorno).
   Um agente clicando no portal logado seria mais frágil e mais
   arriscado — inclusive porque emitir nota é ato fiscal em nome da
   empresa.

   Layout: "Alterações Layout Arquivo Texto RPS V4.4", versão PMB004,
   texto posicional, ISO-8859-1, linhas terminadas em CRLF.
     tipo 1 — cabeçalho (inscrição, versão, identificação da remessa)
     tipo 2 — o RPS (serviço, valores, tomador, discriminação)
     tipo 3 — retenções (IRRF, PIS, COFINS, CSLL, INSS), uma por linha
     tipo 4 — dados do Ambiente de Dados Nacional (IBGE, NBS, IBS/CBS)
     tipo 9 — rodapé (contagem de linhas e somatórios)

   Os códigos fiscais (serviço, NBS, indicador de operação,
   classificação tributária) ficam no cadastro da empresa: são eles que
   o validador da prefeitura recusa primeiro, e mudam por decisão da
   contabilidade, não do sistema. */
window.ERP = window.ERP || {};

ERP.rpsBarueri = (function () {
  const U = () => ERP.util;

  /* ── formatação posicional ──────────────────────────────*/
  /* Tira acento e troca o que não existe em Latin-1 (travessão, aspas
     curvas, reticências) por equivalente ASCII: um caractere fora da
     tabela vira byte errado e desloca a linha posicional inteira. */
  const semAcento = s => String(s === null || s === undefined ? '' : s)
    .replace(/[\u2010-\u2015]/g, '-').replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\xFF]/g, ' ');
  /* Texto: à esquerda, completado com espaço, cortado no tamanho. */
  const txt = (v, n) => semAcento(v).toUpperCase().slice(0, n).padEnd(n, ' ');
  /* Número: à direita, completado com zero. */
  const num = (v, n) => String(v === null || v === undefined ? '' : v)
    .replace(/\D/g, '').slice(-n).padStart(n, '0');
  /* Valor: centavos sem vírgula nem ponto. R$ 10,25 → 000000000001025 */
  const val = (v, n) => num(Math.round((Number(v) || 0) * 100), n || 15);
  const vazio = n => ''.padEnd(n, ' ');
  const data8 = d => String(d || '').replace(/\D/g, '').slice(0, 8);

  /* v156: O SEPARADOR DE E-MAIL É "|", NÃO ";".

     O layout permite até 3 e-mails no campo do tomador, separados
     por barra vertical, o primeiro sendo o principal. O cadastro do
     cliente costuma vir com ponto e vírgula — que é o que o Outlook
     e o Excel usam — e o arquivo saía com os dois endereços grudados
     num campo só: a prefeitura devolveu erro 246, "e-mail do tomador
     inválido", e a nota inteira não saiu.

     Normaliza aqui, perto de onde o arquivo é montado, pelo mesmo
     motivo da inscrição: não importa como foi digitado no cadastro,
     sai no formato que a prefeitura aceita. */
  function emails(valor) {
    return String(valor === null || valor === undefined ? '' : valor)
      .split(/[;,|\s]+/)
      .map(function (e) { return e.trim(); })
      .filter(function (e) { return e.indexOf('@') > 0; })
      .slice(0, 3)
      .join('|');
  }

  /* A discriminação é impressa num retângulo de 100 colunas por 13
     linhas, com "|" marcando a quebra de linha.

     v153: ela saía como uma tira só. Três coisas estragavam a nota,
     e as três eram escolha nossa, não exigência do layout:

       1. As quebras de linha que a pessoa digitou viravam espaço, e
          a barra entrava a cada 100 caracteres contados — cortando
          no meio da palavra ("RODRIG|UES"). O manual pede a barra
          como delimitador de quebra, não a cada 100 caracteres
          exatos: 100 é o LIMITE da linha, não a medida dela.
       2. O texto ia em maiúsculas, porque `txt` sobe a caixa. O
          layout pede Texto; quem emite à mão manda caixa mista, e
          fica legível.
       3. Linha além da 13ª sumia sem avisar.

     Agora: respeita a quebra que a pessoa digitou, quebra por
     PALAVRA quando a linha passa de 100, e preserva a caixa. */
  function quebrarEm100(linha) {
    if (linha.length <= 100) return [linha];
    const fora = [];
    let atual = '';
    linha.split(' ').forEach(function (p) {
      /* Palavra sozinha maior que a coluna: aí não há onde quebrar
         sem cortar, e cortar é melhor que estourar a linha. */
      while (p.length > 100) {
        if (atual) { fora.push(atual); atual = ''; }
        fora.push(p.slice(0, 100));
        p = p.slice(100);
      }
      if (!atual) { atual = p; return; }
      if ((atual + ' ' + p).length <= 100) atual += ' ' + p;
      else { fora.push(atual); atual = p; }
    });
    if (atual) fora.push(atual);
    return fora;
  }

  function discriminacao(texto) {
    const linhas = [];
    /* A QUEBRA É SEPARADA ANTES DE `semAcento`. Ela troca por espaço
       tudo o que está fora de 0x20-0xFF, e `\n` é 0x0A — ou seja,
       chamá-la primeiro apaga justamente as quebras que queremos
       respeitar. Foi assim que a primeira tentativa desta correção
       saiu idêntica ao defeito. */
    String(texto === null || texto === undefined ? '' : texto)
      .replace(/\r\n?/g, '\n').split('\n').forEach(function (l) {
        quebrarEm100(semAcento(l).replace(/[ \t]+/g, ' ').trim())
          .forEach(function (p) { linhas.push(p); });
      });
    /* O retângulo tem 13 linhas.

       v156: ANTES DE PERDER TEXTO, PERDER O ESPAÇAMENTO. Discriminação
       com uma linha em branco entre cada item gasta metade do
       retângulo com nada — foi o que cortou a nota do SAMU, que
       listava quatro postos e o total. Tirar as linhas vazias é
       mecânico e não perde uma palavra; cortar o fim perde. Só
       quando nem assim couber é que avisa, porque sumir com o texto
       em silêncio é o que o cliente descobre depois, na nota. */
    if (linhas.length > 13) {
      const semVazias = linhas.filter(function (l) { return l !== ''; });
      if (semVazias.length <= 13) {
        linhas.length = 0;
        semVazias.forEach(function (l) { linhas.push(l); });
      } else {
        linhas.length = 0;
        semVazias.slice(0, 12).forEach(function (l) { linhas.push(l); });
        linhas.push('(continua - texto maior que as 13 linhas da nota)');
      }
    }
    return semAcento(linhas.join('|')).slice(0, 1000).padEnd(1000, ' ');
  }

  /* ── o que falta pra emitir ─────────────────────────────
     Melhor recusar aqui, com a lista do que falta, do que mandar o
     arquivo e receber a rejeição da prefeitura em código. */
  function pendencias(item, empresa) {
    const p = [];
    const e = empresa || {};
    if (!e.inscricao_municipal) p.push('inscrição municipal da empresa');
    if (!(e.rps || {}).codigo_servico) p.push('código do serviço prestado');
    if (!item.tomador_documento) p.push('CNPJ/CPF do tomador');
    if (!item.tomador_nome) p.push('razão social do tomador');
    if (!item.tomador_endereco) p.push('endereço do tomador');
    if (!item.tomador_cidade) p.push('cidade do tomador');
    if (!/^[A-Za-z]{2}$/.test(String(item.tomador_uf || '').trim())) p.push('UF do tomador');
    if (!item.tomador_cep) p.push('CEP do tomador');
    if (!item.tomador_ibge) p.push('código IBGE da cidade do tomador');
    if (String(item.tomador_documento || '').replace(/\D/g, '').length === 14 && !item.tomador_email) {
      p.push('e-mail do tomador (obrigatório para pessoa jurídica)');
    }
    if (!(item.valor > 0)) p.push('valor do serviço');
    if (!item.discriminacao) p.push('discriminação do serviço');
    return p;
  }

  /* ── registros ──────────────────────────────────────────*/
  /* A prefeitura MOSTRA a inscrição pontuada (4.BX896-2) e o campo do
     cabeçalho tem 7 posições exatas: se a pontuação entrar, ela empurra
     o dígito final para fora e o portal devolve erro 101 ("inscrição do
     prestador não encontrada") sem dizer por quê. Então tiramos tudo o
     que não é letra ou número, não importa como foi digitado no
     cadastro. Custou três envios recusados pra descobrir. */
  const inscricao = v => String(v || '').replace(/[^0-9A-Za-z]/g, '');

  function cabecalho(empresa, remessa) {
    return '1' +
      txt(inscricao(empresa.inscricao_municipal), 7) +
      txt('PMB004', 6) +
      num(remessa, 11);
  }

  function registroRps(item, empresa, numeroRps) {
    const r = empresa.rps || {};
    const doc = String(item.tomador_documento || '').replace(/\D/g, '');
    const pj = doc.length === 14;
    /* Quantidade é inteira e o valor do serviço é UNITÁRIO: com
       quantidade 1 o unitário é o total, que é o caso de medição
       médica e de locação mensal. */
    return '2' +
      txt('RPS', 5) +
      txt(r.serie || '', 4) +
      txt(r.serie_nfe || '', 5) +
      num(numeroRps, 10) +
      data8(item.data) +
      num((item.hora || '090000'), 6) +
      txt('E', 1) +                       // enviado (C seria cancelamento)
      vazio(2) +                          // motivo de cancelamento
      num('', 7) +                        // NF-e a cancelar
      vazio(5) + vazio(8) + vazio(180) +  // série, data e descrição do cancelamento
      num(r.codigo_servico, 9) +
      txt(r.local_prestacao || '1', 1) +
      txt('2', 1) +                       // não é serviço em via pública
      vazio(75) + vazio(9) + vazio(30) + vazio(40) + vazio(40) + vazio(2) + num('', 8) +
      num(item.quantidade || 1, 6) +
      val(item.valor, 15) +
      num('', 5) +                        // alíquota fora do município
      val(item.retencoes_total || 0, 15) +
      txt('2', 1) +                       // tomador brasileiro
      num('', 3) +                        // país (só estrangeiro)
      txt('2', 1) +                       // não é exportação
      txt(pj ? '2' : '1', 1) +
      txt(doc, 14) +
      txt(item.tomador_nome, 60) +
      txt(item.tomador_endereco, 75) +
      txt(item.tomador_numero || 'S/N', 9) +
      txt(item.tomador_complemento || '', 30) +
      txt(item.tomador_bairro || '', 40) +
      txt(item.tomador_cidade, 40) +
      txt(item.tomador_uf, 2) +
      num(item.tomador_cep, 8) +
      txt(emails(item.tomador_email), 152) +
      /* v153: O VALOR DA FATURA É O LÍQUIDO.

         Saía o bruto, e só quando havia número de fatura — então na
         prática saía vazio e a nota imprimia "Fatura Nº 000000" sem
         valor nenhum. O que o cliente precisa ver é quanto vai
         receber: total da nota menos as retenções. É assim que sai
         na nota emitida à mão (NF 198: 190.800,00 de serviço,
         11.734,20 retidos, 179.065,80 de fatura). */
      num(item.fatura || '', 6) +
      val(Math.max(0, (item.valor || 0) * (item.quantidade || 1) -
        (item.retencoes_total || 0)), 15) +
      txt(item.forma_pagamento || 'DEPOSITO', 15) +
      discriminacao(item.discriminacao);
  }

  /* Uma linha por retenção, e só quando há valor. */
  /* O registro 3 só tem código para os tributos FEDERAIS. O ISS não
     entra aqui: em Barueri, a retenção do ISS decorre do código do
     serviço e da natureza do tomador, não de um campo do arquivo. Por
     isso o ISS do cadastro do cliente continua valendo para o líquido
     do contas a receber, mas fica fora do RPS. */
  const CODIGO_RETENCAO = { IRRF: '01', IR: '01', PIS: '02', COFINS: '03', CSLL: '04',
    INSS: '05', PREVIDENCIA: '05' };
  function registrosRetencao(item) {
    const out = [];
    (item.retencoes || []).forEach(function (rt) {
      const cod = CODIGO_RETENCAO[String(rt.tributo || '').toUpperCase()];
      if (!cod || !(rt.valor > 0)) return;
      out.push('3' + txt(cod, 2) + val(rt.valor, 15));
    });
    return out;
  }

  /* Só os federais somam no "Valor Total das Retenções" do registro 2 e
     no rodapé — pela mesma razão. */
  const totalRetencoesFederais = item => Math.round((item.retencoes || []).reduce(function (a, rt) {
    return a + (CODIGO_RETENCAO[String(rt.tributo || '').toUpperCase()] ? (rt.valor || 0) : 0);
  }, 0) * 100) / 100;

  /* Registro do Ambiente de Dados Nacional: não apura nada, mas sem ele
     a prefeitura não aceita mais (obrigatório desde 2026). */
  function registroAdn(item, empresa) {
    const r = empresa.rps || {};
    return '4' +
      num(empresa.simples_nacional || 1, 1) +
      vazio(1) +                          // regime do Simples (só optante ME/EPP)
      num('', 3) +                        // país do local da prestação
      num(item.ibge_prestacao || empresa.codigo_ibge, 7) +
      num(item.tomador_ibge, 7) +
      txt('', 40) +                       // NIF (estrangeiro)
      num(r.nbs, 9) +
      txt('', 11) + txt('', 60) +         // endereço postal e região do tomador estrangeiro
      vazio(1) +                          // vínculo entre as partes
      vazio(30) +                         // reservado
      txt('', 11) + txt('', 60) +         // serviço no exterior
      txt('', 255) + vazio(8) + vazio(8) +// evento (só atividades do item 12)
      vazio(1) +                          // justificativa de substituição
      num(r.ind_operacao, 6) +
      num(r.class_trib, 6) +
      num(r.sit_trib, 3) +
      num(0, 1) +                         // não é uso ou consumo pessoal
      num(0, 1);                          // destinatário é o próprio tomador
  }

  function rodape(linhas, totalServicos, totalRetencoes) {
    return '9' + num(linhas, 7) + val(totalServicos, 15) + val(totalRetencoes, 15);
  }

  /* ── leitura do arquivo de RETORNO ──────────────────────
     v156: o portal devolve um .TXT posicional com a NF-e que cada
     RPS virou (layout "ExportaNFe V3.0"). Até aqui o número era
     DIGITADO de volta, um por um, olhando o arquivo — e junto com o
     número se perdiam o código de autenticidade, a chave de acesso
     do Ambiente Nacional e a data real de emissão, que ficava sendo
     "hoje". Três dados que a prefeitura já tinha mandado.

     Registro tipo 2 (identificação da NF-e):
       2-5    série da NF-e          51-54    série do RPS
       6-12   número da NF-e         55-64    número do RPS
       13-20  data de emissão        67       situação (A ativa / C cancelada)
       21-26  hora                   94-107   CNPJ/CPF do tomador
       27-50  código de autenticidade
       1629-1678  chave de acesso da NFS-e no ADN */
  function lerRetorno(texto) {
    const linhas = String(texto || '').split(/\r\n?|\n/).filter(function (l) { return l.length; });
    if (!linhas.length) return { erro: 'Arquivo vazio.' };
    const cab = linhas[0];
    if (cab.charAt(0) !== '1') {
      return { erro: 'Isto não parece um arquivo de retorno da prefeitura: a primeira linha ' +
        'deveria começar com 1 (cabeçalho).' };
    }
    /* ARQUIVO DE RETORNO OU ARQUIVO ENVIADO? Os dois começam com 1 e
       os dois têm registro tipo 2 — mas são layouts DIFERENTES, e
       importar o enviado (ou a crítica .ERR, que é o espelho dele)
       leria a descrição do serviço como se fosse número de nota e
       criaria títulos com número inventado.

       O que separa é a posição da versão do layout: no retorno ela
       fica em 25-30, porque antes dela vêm as duas datas do período
       de transferência; no enviado, em 9-14. */
    if (cab.slice(24, 30).indexOf('PMB') !== 0) {
      return { erro: cab.slice(8, 14).indexOf('PMB') === 0
        ? 'Este é o arquivo que você ENVIOU (ou a crítica .ERR dele), não o retorno. ' +
          'No portal, baixe o arquivo de retorno do processamento.'
        : 'Não reconheci o layout deste arquivo como retorno da prefeitura de Barueri.' };
    }
    const notas = [];
    linhas.forEach(function (l) {
      if (l.charAt(0) !== '2') return;
      const pega = (a, b) => l.slice(a - 1, b).trim();
      const num = (a, b) => pega(a, b).replace(/^0+/, '');
      notas.push({
        serie: pega(2, 5),
        nf: num(6, 12),
        emissao: pega(13, 20),
        hora: pega(21, 26),
        codigo_verificacao: pega(27, 50),
        serie_rps: pega(51, 54),
        rps: Number(pega(55, 64)) || 0,
        situacao: pega(67, 67),
        tomador_documento: pega(94, 107),
        tomador_nome: pega(108, 207),
        nf_chave: pega(1629, 1678)
      });
    });
    if (!notas.length) {
      return { erro: 'O arquivo não tem nenhuma NF-e (registro tipo 2). ' +
        'Se ele terminar em .ERR, é o arquivo de CRÍTICA, não o de retorno.' };
    }
    return {
      ok: true,
      inscricao: pega8(cab, 2, 8),
      remessa: pega8(cab, 31, 41).replace(/^0+/, ''),
      notas: notas
    };
  }
  const pega8 = (l, a, b) => l.slice(a - 1, b).trim();

  /* ── montagem do lote ───────────────────────────────────*/
  function gerar(itens, empresa, opcoes) {
    opcoes = opcoes || {};
    const e = empresa || {};
    if (!itens || !itens.length) return { erro: 'Nenhum RPS para gerar.' };

    const problemas = [];
    itens.forEach(function (i, k) {
      const p = pendencias(i, e);
      if (p.length) problemas.push({ indice: k, item: i, falta: p });
    });
    if (problemas.length) return { erro: 'Faltam dados obrigatórios.', problemas: problemas };

    const inicio = opcoes.numero_inicial || 1;
    const linhas = [cabecalho(e, opcoes.remessa || (U().hoje().replace(/-/g, '') + '001'))];
    let totalServicos = 0, totalRetencoes = 0;
    const rpsGerados = [];

    itens.forEach(function (item, k) {
      const numeroRps = inicio + k;
      const retTotal = totalRetencoesFederais(item);
      const comTotal = Object.assign({}, item, { retencoes_total: retTotal });
      linhas.push(registroRps(comTotal, e, numeroRps));
      registrosRetencao(comTotal).forEach(function (l) { linhas.push(l); });
      linhas.push(registroAdn(comTotal, e));
      totalServicos += (item.valor || 0) * (item.quantidade || 1);
      totalRetencoes += retTotal;
      rpsGerados.push({ numero: numeroRps, referencia: item.referencia || null,
        valor: item.valor, tomador: item.tomador_nome });
    });

    linhas.push(rodape(linhas.length + 1, totalServicos, totalRetencoes));
    /* CRLF no fim de TODAS as linhas, inclusive a última — o manual
       trata o fim de linha como campo do registro. */
    return {
      ok: true,
      conteudo: linhas.join('\r\n') + '\r\n',
      rps: rpsGerados,
      total_servicos: Math.round(totalServicos * 100) / 100,
      total_retencoes: Math.round(totalRetencoes * 100) / 100,
      linhas: linhas.length
    };
  }

  /* O arquivo tem que sair em ISO-8859-1 (Latin-1), não em UTF-8: o
     validador da prefeitura lê byte a byte por posição, e um acento em
     dois bytes desloca a linha inteira. Como já tiramos os acentos, a
     conversão é direta. */
  function baixar(nome, conteudo) {
    const bytes = new Uint8Array(conteudo.length);
    for (let i = 0; i < conteudo.length; i++) bytes[i] = conteudo.charCodeAt(i) & 0xFF;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'text/plain;charset=ISO-8859-1' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  return { gerar: gerar, baixar: baixar, pendencias: pendencias, discriminacao: discriminacao,
    /* v156: exposta para a prova medir a normalização sem ter de
       montar o arquivo inteiro e contar posição. */
    emails: emails, lerRetorno: lerRetorno,
    totalRetencoesFederais: totalRetencoesFederais };
})();
