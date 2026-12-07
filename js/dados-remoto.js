/* Cadastros vindos do banco.

   O `dados.js` traz os cadastros embutidos no código — foi assim
   que o sistema funcionou até aqui. Com banco configurado e sessão
   aberta, estes mesmos arrays passam a ser preenchidos pelo
   Postgres, ANTES de o sistema montar.

   Por que substituir o conteúdo dos arrays em vez de trocar os
   arrays: o resto do sistema guarda referência a eles
   (`D.centros`, `D.credores`…) em dezenas de lugares. Trocar a
   referência deixaria metade do código olhando para a lista velha.
   Então o array é o mesmo objeto, esvaziado e repreenchido.

   Se qualquer coisa falhar — rede fora, tabela vazia, sessão sem
   permissão —, o sistema NÃO sobe com cadastro pela metade: avisa e
   para. Meio cadastro é pior que cadastro nenhum, porque o
   lançamento sai com centro de custo errado e ninguém percebe. */
window.ERP = window.ERP || {};
ERP.dadosRemoto = (function () {

  /* Cada entrada: a tabela no banco, o array em `D`, e como virar o
     formato que o sistema espera. A tradução existe porque no banco
     a coluna é `cod` e no sistema é `cod`, mas em outros casos o
     nome mudou — e porque o banco devolve `null` onde o sistema
     espera ausência. */
  /* `essencial` marca o que o sistema não consegue funcionar sem:
     sem empresa, perfil, usuário, centro de custo ou plano de
     contas, qualquer lançamento sai errado. Os demais podem estar
     legitimamente vazios — uma empresa que ainda não cadastrou
     produto não deveria ficar impedida de abrir o financeiro. */
  const MAPA = [
    { tabela: 'empresas', destino: 'empresas', ordem: 'id', essencial: true },
    { tabela: 'perfis', destino: 'perfis', ordem: 'id', essencial: true },
    { tabela: 'usuarios', destino: 'usuarios', ordem: 'id', essencial: true },
    { tabela: 'centros', destino: 'centros', ordem: 'id', essencial: true },
    { tabela: 'plano_contas', destino: 'plano', ordem: 'cod', essencial: true },
    { tabela: 'clientes', destino: 'clientes', ordem: 'id' },
    { tabela: 'produtos', destino: 'produtos', ordem: 'id' },
    { tabela: 'armazens', destino: 'armazens', ordem: 'id' },
    { tabela: 'bancos', destino: 'bancos', ordem: 'id' },
    { tabela: 'credores', destino: 'credores', ordem: 'id' },
    { tabela: 'cargos', destino: 'cargos', ordem: 'id' },
    /* A baixa da previsao de vale. Pequena e rara, mas TEM de vir
       do banco: baixa que vive so na memoria volta a aparecer no
       proximo login, e a pessoa baixa de novo todo dia sem
       entender por que nao fica. */
    { tabela: 'vales_baixados', destino: 'vales_baixados', ordem: 'id' }
  ];

  /* FUNCIONÁRIOS é cadastro, e vai à parte porque a FONTE depende
     de quem está lendo. Quem tem `ver_dados_pessoais` lê a tabela,
     com CPF, salário e conta; quem não tem lê a visão
     `funcionarios_publico`, que traz a lista utilizável sem nada
     disso.

     Este módulo ficou para trás na migração: seguia vindo da
     semente do código, e por isso um perfil de Consulta via
     salário e CPF de todo mundo. O mascaramento mora no banco, e
     quem não chega ao banco não é mascarado. */
  async function carregarFuncionarios(c, D) {
    const completo = ERP.store.pode('ver_dados_pessoais');
    const fonte = completo ? 'funcionarios' : 'funcionarios_publico';
    const { data, error } = await ERP.util.lerTudo(function () {
      return c.from(fonte).select('*', { count: 'exact' }).order('id');
    }, fonte);
    if (error) {
      /* Sem a visão no banco (SQL antigo), esvazia em vez de cair
         na semente: mostrar dado de demonstração como se fosse da
         empresa é pior que mostrar nada. */
      D.funcionarios.length = 0;
      return 'não foi possível ler ' + fonte + ': ' + error.message;
    }
    D.funcionarios.length = 0;
    (data || []).forEach(function (f) { D.funcionarios.push(limpar(f, 'funcionarios')); });
    /* Marca o que veio do banco como já gravado, para a primeira
       sincronização não reenviar a lista inteira. */
    if (ERP.persistencia && ERP.persistencia.fotoFuncionarios) {
      ERP.persistencia.fotoFuncionarios();
    }
    return null;
  }

  /* Ordem NATURAL, não alfabética. O banco ordena texto, e em texto
     "10" vem antes de "2" — foi o que embaralhou o plano de contas,
     que passou a listar "10 · Aportes" no topo e "2 · Impostos"
     depois. O mesmo valeria para centro pj10 e conta 6.07 contra
     6.1.

     A comparação quebra o código em pedaços de número e de texto, e
     compara número com número. */
  function compararNatural(a, b) {
    const pa = String(a === undefined || a === null ? '' : a).match(/(\d+|\D+)/g) || [];
    const pb = String(b === undefined || b === null ? '' : b).match(/(\d+|\D+)/g) || [];
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i], y = pb[i];
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
      if (nx && ny) {
        const d = parseInt(x, 10) - parseInt(y, 10);
        if (d) return d;
      } else if (x !== y) {
        return x.localeCompare(y, 'pt-BR');
      }
    }
    return 0;
  }

  /* O banco guarda `null`; o sistema, em vários pontos, testa
     `if (x.campo)` e trata string vazia e ausência igual. Tirar os
     nulos evita que um `null` vire o texto "null" numa tela. */
  /* v152: a mesma função da carga inicial, não uma segunda cópia
     da regra — ver ERP.util.doBanco. As duas discordavam, e a
     discordância custou as retenções do cliente. */
  const colunasDe = nome => (ERP.persistencia && ERP.persistencia.colunasDe
    ? ERP.persistencia.colunasDe(nome) : null);
  const limpar = (linha, nome) => ERP.util.doBanco(linha, colunasDe(nome));

  /* A matriz vem como uma linha por cruzamento e vira o formato do
     sistema: { perfil: { modulo: 'VMFA' } }. */
  function montarMatriz(linhas) {
    const m = {};
    linhas.forEach(function (l) {
      m[l.perfil] = m[l.perfil] || {};
      if (l.niveis) m[l.perfil][l.modulo] = l.niveis;
    });
    return m;
  }

  /* Quando os dados na tela foram lidos do banco. Sem isso, a
     sessão trabalha para sempre com o retrato do momento em que
     entrou — e duas pessoas no sistema ao mesmo tempo veem coisas
     diferentes sem nenhum aviso. */
  let lidoEm = null;

  /* A política lida do banco, guardada até o store existir. */
  let politicaLida = null;
  function aplicarPolitica() {
    if (!politicaLida) return false;
    const p = ERP.store && ERP.store.st && ERP.store.st.parametros;
    if (!p) return false;
    Object.assign(p, politicaLida);
    return true;
  }

  function minutosDesdeALeitura() {
    if (!lidoEm) return null;
    return Math.floor((Date.now() - lidoEm) / 60000);
  }

  /* RECARGA EM SEGUNDO PLANO.

     O estoque, os lançamentos e as compras mudam enquanto a pessoa
     está com a tela aberta: a compradora dá entrada, o financeiro
     lança um título, e quem está do outro lado não vê nada até
     recarregar a página. No estoque isso é pior que inconveniente —
     a pessoa decide uma compra olhando um saldo que não existe
     mais.

     Recarrega sozinho a cada poucos minutos e quando a aba volta a
     ficar visível, que é quando a pessoa realmente vai olhar. */
  let recarregando = false;

  let esperando = null;
  /* `apenas` (v227): tabelas a reler; nulo = todas. Quando a recarga
     é adiada, o que estava pedido é somado ao próximo pedido — nada
     do que mudou se perde. */
  let pedidoAdiado;
  async function recarregar(silencioso, apenas) {
    if (recarregando) {
      /* junta com o que já estava esperando; nulo (tudo) vence */
      const novo = apenas || null;
      pedidoAdiado = pedidoAdiado === undefined ? novo
        : (pedidoAdiado === null || novo === null) ? null : Object.assign({}, pedidoAdiado, novo);
      return { ok: false, motivo: 'já em andamento' };
    }
    /* Nunca no meio de uma gravação. O que está sendo enviado ainda
       não está na foto nem no banco, e recarregar por cima disso é
       trocar o chão enquanto alguém anda nele. A recarga seguinte
       pega tudo — são cinco minutos, ou o próximo aviso de tempo
       real, que chega assim que a gravação terminar. */
    /* QUANDO A RECARGA SE SEGURA, ELA VOLTA SOZINHA.

       As duas travas abaixo adiam a recarga. Sem voltar, o aviso de
       tempo real que chegou naquele instante se perderia e a tela
       ficaria velha até o tique de cinco minutos. Um segundo depois
       a gravação já terminou, e a recarga acontece. */
    const maisTarde = function (motivo) {
      if (esperando) clearTimeout(esperando);
      const guardado = apenas || null;
      esperando = setTimeout(function () { esperando = null; recarregar(true, guardado); }, 1000);
      return { ok: false, motivo: motivo };
    };
    if (ERP.persistencia && ERP.persistencia.gravando && ERP.persistencia.gravando()) {
      return maisTarde('gravação em andamento');
    }
    /* NEM COM ALTERAÇÃO ESPERANDO PARA SER GRAVADA.

       A trava acima só pegava a gravação JÁ EM CURSO. Entre o
       clique em Salvar e o início do envio passam 400ms em que o
       que foi digitado existe só na memória — e recarregar ali
       reconstruía as listas a partir do banco, levando junto o que
       ainda não tinha sido enviado. A gravação seguinte não achava
       diferença nenhuma, e o cadastro se perdia sem erro.

       Em tempo real isso dispara a cada mudança que qualquer pessoa
       faz no banco, então basta alguém do financeiro salvar no
       mesmo segundo. Daí "salvei três vezes e não grava": não era
       sempre, era quando dava o azar. */
    if (ERP.persistencia && ERP.persistencia.alteracaoNaoGravada &&
        ERP.persistencia.alteracaoNaoGravada()) {
      return maisTarde('alteração ainda não gravada');
    }
    recarregando = true;
    try {
      const r = await carregar(undefined, apenas || null, { recarga: true });
      if (r && r.adiado) {
        /* apareceu alteração durante a busca: tenta de novo depois */
        recarregando = false;
        return maisTarde('alteração feita durante a recarga');
      }
      if (!r.erro && !silencioso && ERP.app && ERP.app.aviso) {
        ERP.app.aviso('Dados atualizados.', 'ok');
      }
      /* Redesenha o módulo aberto: recarregar os dados sem
         redesenhar deixaria a tela mostrando o que já não vale. */
      if (!r.erro && ERP.app && ERP.app.redesenharModulo) ERP.app.redesenharModulo();
      return r;
    } finally {
      recarregando = false;
      /* pedido que chegou durante esta recarga: roda agora */
      if (pedidoAdiado !== undefined) {
        const p = pedidoAdiado; pedidoAdiado = undefined;
        setTimeout(function () { recarregar(true, p); }, 0);
      }
    }
  }

  /* TEMPO REAL.

     O banco avisa o navegador quando uma linha muda, e a tela se
     atualiza em segundos — sem esperar os cinco minutos da recarga
     periódica nem a pessoa trocar de módulo.

     A recarga periódica CONTINUA valendo: o aviso em tempo real
     depende de uma conexão aberta, que cai em rede de hospital,
     celular trocando de torre, aba hibernando. Quando ela cai,
     ninguém é avisado — e é a recarga periódica que segura a
     diferença. Uma não substitui a outra.

     Agrupa os avisos: uma entrada de nota com trinta itens dispara
     trinta eventos, e recarregar trinta vezes seguidas travaria a
     tela. Espera um segundo e recarrega uma vez só. */
  let canal = null;
  let agendado = null;

  function ligarTempoReal() {
    const c = ERP.auth && ERP.auth.cliente && ERP.auth.cliente();
    if (!c || !c.channel) return false;
    if (canal) return true;

    /* v227: o aviso diz QUAL tabela mudou. Só cadastro (e matriz de
       acesso e parâmetros) é relido por aqui; mudança em lançamento
       não dispara releitura nenhuma — antes cada pagamento de cada
       pessoa fazia todas as telas abertas relerem os cadastros
       inteiros. Os avisos de um segundo se juntam numa leitura só. */
    const DE_CADASTRO = {};
    MAPA.forEach(function (item) { DE_CADASTRO[item.tabela] = true; });
    DE_CADASTRO.matriz_acesso = true; DE_CADASTRO.parametros = true;
    let juntas = {};
    const aoMudar = function (aviso) {
      const t = aviso && aviso.table;
      if (t && !DE_CADASTRO[t]) return;
      if (t) juntas[t] = true; else juntas = null;   // sem nome: relê tudo
      if (agendado) clearTimeout(agendado);
      agendado = setTimeout(function () {
        agendado = null;
        const quais = juntas; juntas = {};
        recarregar(true, quais && Object.keys(quais).length ? quais : null);
      }, 1000);
    };

    try {
      canal = c.channel('erp-mudancas')
        .on('postgres_changes', { event: '*', schema: 'public' }, aoMudar)
        .subscribe();
      return true;
    } catch (e) {
      /* Sem tempo real a vida segue: a recarga periódica cobre. */
      canal = null;
      return false;
    }
  }

  function ligarRecargaAutomatica() {
    ligarTempoReal();

    /* Cinco minutos: curto o bastante para o saldo não envelhecer
       no meio de uma decisão, longo o bastante para não pesar na
       conexão de quem está num hospital com internet ruim. */
    setInterval(function () {
      if (document.visibilityState === 'visible') recarregar(true);
    }, 5 * 60 * 1000);

    /* Voltar para a aba é o momento em que a pessoa vai olhar de
       verdade — e costuma ser depois de um tempo longe. */
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      const m = minutosDesdeALeitura();
      if (m === null || m >= 2) recarregar(true);
    });
  }

  /* Prazo e andamento vêm de `util`: a mesma conta serve este
     módulo e o de movimento, e duas cópias divergiriam. */
  const comPrazo = (p, oQue) => ERP.util.comPrazo(p, oQue);
  const diz = (txt, f, t) => ERP.util.andamento(txt, f, t);

  /* `perfilDeQuemEntrou` vem de quem chamou, e nao de uma consulta
     indireta: na montagem o `sessaoAtual()` ainda pode nao estar
     preenchido, e um diagnostico que depende de estado pela metade
     erra justamente na hora em que alguem precisa dele. Quem chama
     sabe o perfil; basta dizer. */
  /* `apenas`: { nome_da_tabela: true } — só essas são relidas (recarga
     por aviso de tempo real). Sem ele, a carga é completa. */
  async function carregar(perfilDeQuemEntrou, apenas, opcoes) {
    const c = ERP.auth && ERP.auth.cliente && ERP.auth.cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const D = ERP.dados;
    const vazias = [];

    /* O QUE AINDA NÃO FOI GRAVADO SOBREVIVE À RECARGA.

       Trocar a lista pelo que está no banco apagava o cadastro
       recém-criado que ainda não tinha sido gravado. Com a recarga
       em tempo real — que dispara um segundo depois de QUALQUER
       mudança, inclusive de outra pessoa — a janela é grande: a
       compradora cadastra o material na requisição, alguém do
       financeiro lança um título, o aviso chega, a lista é
       substituída e o material some. A requisição fica apontando
       para um produto que não existe mais, e é assim que nasce o
       "material fora do cadastro · pr8802".

       O cadastro local é reposto DEPOIS da troca, e só se o banco
       não o trouxe — se trouxe, a versão do banco é a boa. */
    const segurar = {};
    if (ERP.persistencia && ERP.persistencia.aindaNaoGravados) {
      MAPA.forEach(function (item) {
        const pendentes = ERP.persistencia.aindaNaoGravados(item.destino);
        if (pendentes.length) segurar[item.destino] = pendentes;
      });
    }

    /* AS LEITURAS VÃO JUNTAS, NÃO UMA ESPERANDO A OUTRA.

       Este laço era `for...of` com `await` dentro: cada tabela só
       começava quando a anterior terminasse, e o tempo da entrada
       era a SOMA de todas. Medido na produção, o peso não está no
       que trafega — 433 KB no total — e sim na ida e volta: tabela
       vazia levava 700 ms. Em fila, isso multiplica; juntas, o
       tempo é o da mais lenta.

       O número de viagens é o mesmo. O que muda é não esperar na
       porta entre uma e outra.

       O resultado é processado NA ORDEM DO MAPA, e não na ordem em
       que as respostas chegarem: a ordem do mapa é a das chaves
       estrangeiras, e trocá-la por quem respondeu primeiro faria o
       sistema montar diferente a cada entrada. */
    /* v227: matriz de acesso, parâmetros e resumo da habilitação
       saem JUNTO com os cadastros. Eram três idas e voltas em fila,
       depois de todas as outras. As respostas só são usadas mais
       abaixo, no mesmo ponto de antes. */
    const pMatriz = apenas && !apenas.matriz_acesso ? null
      : comPrazo(c.from('matriz_acesso').select('*'), 'matriz_acesso')
        .catch(function (e) { return { data: null, error: { message: e.message } }; });
    const pParam = apenas && !apenas.parametros ? null
      : comPrazo(c.from('parametros').select('chave, valor'), 'parametros')
        .catch(function () { return { data: null }; });
    const pHab = apenas ? null : Promise.resolve().then(function () {
      return c.from('hab_documento_vigente')
        .select('id, empresa, tipo, tipo_nome, tipo_sem_validade, validade_efetiva, dias_para_vencer');
    }).catch(function () { return { error: true }; });

    /* v227: recarga PARCIAL — o aviso de tempo real diz qual tabela
       mudou, e só ela é relida. Antes qualquer gravação de qualquer
       pessoa (até um pagamento, que nem é cadastro) fazia todas as
       telas abertas relerem os cadastros inteiros. */
    const mapaAgora = apenas ? MAPA.filter(function (item) { return apenas[item.tabela]; }) : MAPA;
    diz('carregando os cadastros', 0, mapaAgora.length);
    let prontas = 0;
    const respostas = await Promise.all(mapaAgora.map(function (item) {
      /* Paginado (ver `lerTudo`): os credores já passam de 850 —
         na milésima linha o cadastro novo deixaria de aparecer. */
      return ERP.util.lerTudo(function () {
        return c.from(item.tabela).select('*', { count: 'exact' }).order(item.ordem);
      }, item.tabela)
        .then(function (r) {
          diz('carregando os cadastros', ++prontas, mapaAgora.length);
          return r;
        }, function (e) {
          diz('carregando os cadastros', ++prontas, mapaAgora.length);
          return { data: null, error: { message: e.message } };
        });
    }));

    /* v245: O QUE FOI CRIADO DURANTE A BUSCA TAMBÉM SOBREVIVE.

       A lista do que segurar era montada ANTES de ir ao banco. Entre
       a ida e a volta (um a três segundos), o "Gerar" da produtividade
       criou três médicos novos; a resposta chegou, a lista de médicos
       foi trocada pela do banco, e os três sumiram da memória — os
       títulos continuaram apontando para eles. A gravação seguinte não
       enviou os médicos (não existiam mais) e o banco recusou os
       títulos: "titulos_credor_fkey".

       Na RECARGA, se apareceu alteração ainda não gravada enquanto se
       buscava, nada é trocado: a recarga desiste e tenta de novo
       depois que a gravação passar. E o que segurar é reconferido
       agora, na hora da troca. */
    if (opcoes && opcoes.recarga && ERP.persistencia &&
        ((ERP.persistencia.gravando && ERP.persistencia.gravando()) ||
         (ERP.persistencia.alteracaoNaoGravada && ERP.persistencia.alteracaoNaoGravada()))) {
      return { adiado: true };
    }
    if (ERP.persistencia && ERP.persistencia.aindaNaoGravados) {
      MAPA.forEach(function (item) {
        const pendentes = ERP.persistencia.aindaNaoGravados(item.destino);
        if (pendentes.length) segurar[item.destino] = pendentes;
      });
    }

    for (let i = 0; i < mapaAgora.length; i++) {
      const item = mapaAgora[i];
      const { data, error } = respostas[i];
      if (error) {
        return { erro: 'Não foi possível ler ' + item.tabela + ': ' + error.message };
      }
      const guardados = segurar[item.destino] || [];
      if (!data.length) {
        if (item.essencial) vazias.push(item.tabela);
        /* Tabela não essencial vazia: esvazia a lista local também.
           Deixar o cadastro de exemplo seria pior — a pessoa
           escolheria um produto que não existe no banco. */
        const a = D[item.destino];
        if (Array.isArray(a)) {
          a.length = 0;
          guardados.forEach(function (x) { a.push(x); });
        }
        continue;
      }
      const alvo = D[item.destino];
      if (!Array.isArray(alvo)) continue;
      alvo.length = 0;
      data.slice()
        .sort(function (x, y) { return compararNatural(x[item.ordem], y[item.ordem]); })
        .forEach(function (l) { alvo.push(limpar(l, item.destino)); });
      guardados.forEach(function (x) {
        if (!alvo.some(function (y) { return y.id === x.id; })) alvo.push(x);
      });
    }

    /* CADASTRO ESSENCIAL VAZIO TEM DUAS CAUSAS, E ELAS PEDEM
       PROVIDÊNCIAS OPOSTAS.

       A mensagem antiga dizia uma só: "Rode o 03-seed.sql". Quando
       a causa era a outra, ela mandava rodar o seed num banco de
       produção cheio de dados — conselho ruim e perigoso, dado com
       toda a confiança.

       A outra causa é permissão. Estas tabelas são protegidas por
       `tem_nivel('cadastros','V')`: para quem não tem o módulo
       Cadastros, a leitura volta VAZIA em vez de dar erro, que é
       como o RLS do Postgres funciona. O banco está cheio; é esta
       pessoa que não enxerga.

       Dá para separar as duas, e por isso a conta é feita: a
       matriz de acesso é legível por qualquer um logado, então
       basta perguntar a ela o que este perfil tem em Cadastros. */
    if (vazias.length) {
      const sessao = (ERP.auth && ERP.auth.sessaoAtual && ERP.auth.sessaoAtual()) || {};
      const perfilId = perfilDeQuemEntrou || (sessao.usuario && sessao.usuario.perfil) || '';
      let semCadastros = false;
      if (perfilId) {
        const mx = await comPrazo(
          c.from('matriz_acesso').select('niveis')
            .eq('perfil', perfilId).eq('modulo', 'cadastros'),
          'matriz_acesso'
        ).catch(function () { return { data: null }; });
        const linha = (mx.data || [])[0];
        semCadastros = !linha || String(linha.niveis || '').indexOf('V') < 0;
      }
      if (semCadastros) {
        return { erro: 'Este perfil (' + perfilId + ') não tem o módulo Cadastros, ' +
          'e sem ele o sistema não consegue ler ' + vazias.join(', ') +
          ' — que todo módulo precisa para montar a tela. ' +
          'Os dados estão no banco; é a permissão que falta. ' +
          'Marque Cadastros para este perfil em Administração › Perfis.' };
      }
      return { erro: 'Cadastro essencial sem nenhuma linha no banco: ' + vazias.join(', ') +
        '. Se este banco é novo, falta rodar o 03-seed.sql. ' +
        'Se não é, NÃO rode o seed — me avise, porque dado sumido é outra conversa.' };
    }

    /* Cada sala de centro cirúrgico é ligada a uma especialidade —
       é o que faz o sistema saber de qual estoque baixar o material
       da cirurgia. Sem isso, Procedimentos calcula o repasse e não
       deixa lançar material. Se o banco ainda não tiver a coluna
       (10-modulos não rodado), deduz pelo código da sala. */
    const PELO_CODIGO = [
      ['OFTALMO', /OFTALMO/i], ['CIRURGIA GERAL', /CIRURGIA.?GERAL|CIR.?GERAL/i],
      ['UROLOGIA', /UROLOG/i], ['OTORRINO', /OTORRINO/i],
      ['GINECO', /GINECO/i], ['RISCO CX', /RISCO/i]
    ];
    D.armazens.forEach(function (a) {
      if (a.especialidade || a.tipo !== 'setor') return;
      const alvo = (a.codigo || '') + ' ' + (a.nome || '');
      const achou = PELO_CODIGO.find(function (p) { return p[1].test(alvo); });
      if (achou) a.especialidade = achou[0];
    });

    /* O plano de contas é hierárquico, e o sistema agrupa pelo
       campo `pai`. Se o banco ainda não tiver a coluna (08-plano-pai
       não rodado), deriva do próprio código: 6.07 pertence ao 6.
       Sem isso, o combo de natureza mostra os grupos vazios e não
       dá para lançar nada. */
    D.plano.forEach(function (p) {
      if (p.nivel > 1 && !p.pai) {
        const raiz = String(p.cod).split('.')[0];
        if (raiz && raiz !== p.cod) p.pai = raiz;
      }
    });
    /* v262: ordem NUMÉRICA do código. O banco ordena como texto, e
       "10" caía entre o "1.04" e o "2" — o grupo novo aparecia no
       meio dos outros, e 2.10 antes de 2.09 só por acaso não. */
    const partes = c => String(c).split('.').map(Number);
    D.plano.sort(function (a, b) {
      const x = partes(a.cod), y = partes(b.cod);
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] === undefined ? -1 : x[i]) - (y[i] === undefined ? -1 : y[i]);
        if (d) return d;
      }
      return 0;
    });

    diz('aplicando as permissões', MAPA.length, MAPA.length + 2);
    const { data: mz, error: errMz } = pMatriz ? await pMatriz : { data: null, error: null };
    if (errMz) return { erro: 'Não foi possível ler a matriz de acesso: ' + errMz.message };
    if (mz && mz.length) {
      const nova = montarMatriz(mz);
      Object.keys(D.MATRIZ_PADRAO).forEach(function (k) { delete D.MATRIZ_PADRAO[k]; });
      Object.keys(nova).forEach(function (k) { D.MATRIZ_PADRAO[k] = nova[k]; });
    }

    /* Parâmetros do DP (tabelas de INSS e IRRF, alíquotas): vivem em
       chave/valor porque mudam por lei, não por versão do sistema. */
    diz('aplicando as políticas', MAPA.length + 1, MAPA.length + 2);
    const { data: par } = pParam ? await pParam : { data: null };
    (par || []).forEach(function (p) {
      if (p.chave === 'tabela_inss' && p.valor) Object.assign(D.tabelaINSS, p.valor);
      if (p.chave === 'tabela_irrf' && p.valor) {
        Object.assign(D.tabelaIRRF, p.valor);
        /* v255: a última faixa do IRRF é "acima de", guardada como
           Infinity — que o JSON do banco grava como null. Depois de
           salvar as Tabelas uma vez, quem ganhava acima da 4ª faixa
           quebrava o holerite ("reading 'aliquota'"). */
        (D.tabelaIRRF.faixas || []).forEach(function (f) {
          if (f.ate == null || f.ate === '' || !isFinite(Number(f.ate))) f.ate = Infinity;
        });
      }
      if (p.chave === 'parametros_dp' && p.valor) Object.assign(D.parametrosDP, p.valor);
      /* Política: alçada, segregação, trava de competência. Era lida
         do código e nunca do banco — o que a Administração ajustava
         valia só naquela sessão.

         GUARDA em vez de aplicar direto, porque esta carga roda
         ANTES de `store.init()`, que recria `st.parametros` com o
         padrão do código. Aplicar aqui seria escrever num objeto
         que será jogado fora segundos depois — e o efeito seria
         idêntico ao defeito que estou corrigindo. */
      if (p.chave === 'parametros_gerais' && p.valor) politicaLida = p.valor;
    });
    aplicarPolitica();

    /* A sombra tem de acompanhar a recarga. Sem isto, o que veio do
       banco é comparado com a foto anterior e a diferença de
       formato (o banco devolve `0` onde o sistema tinha `null`,
       devolve a data como texto) faz o sistema reenviar cadastro
       que nunca mudou — a cada cinco minutos, por tempo
       indeterminado.

       O que foi segurado acima fica FORA da foto de propósito: ele
       ainda não está no banco, e é justamente isso que o faz ser
       gravado no próximo ciclo. */
    if (ERP.persistencia && ERP.persistencia.refotografar) {
      mapaAgora.forEach(function (item) {
        if (ERP.store.st && Array.isArray(ERP.store.st[item.destino])) {
          ERP.persistencia.refotografar(item.destino);
        }
      });
      /* E então tira da foto o que foi segurado, que a linha acima
         acabou de fotografar junto. */
      Object.keys(segurar).filter(function (nome) {
        return mapaAgora.some(function (item) { return item.destino === nome; });
      }).forEach(function (nome) {
        segurar[nome].forEach(function (x) { ERP.persistencia.esquecerDaFoto(nome, x.id); });
      });
    }

    /* HABILITAÇÃO: o resumo das certidões, só o que o alerta da
       home precisa.

       Vem aqui e não no módulo porque o alerta tem de existir para
       quem NUNCA abre o módulo — foi esse o pedido. Se ele
       dependesse da tela ser aberta, avisaria só a quem já tinha
       ido olhar.

       E falha em silêncio de propósito: enquanto o
       43-habilitacao.sql não tiver rodado, as tabelas não existem.
       Derrubar a carga por causa disso deixaria o sistema inteiro
       sem subir por um módulo que é acessório. */
    if (pHab) {
      D.habilitacaoResumo = [];
      try {
        const hb = await pHab;
        if (hb && !hb.error) D.habilitacaoResumo = hb.data || [];
      } catch (e) { /* módulo ainda não instalado no banco */ }
    }

    if (!apenas) lidoEm = Date.now();   // recarga parcial não conta como leitura completa
    return { ok: true, tabelas: MAPA.length, matriz: (mz || []).length };
  }

  /* Chamada à parte, DEPOIS de o usuário da sessão estar definido:
     a fonte depende da permissão dele, e na carga dos cadastros
     ainda não se sabe quem é. */
  async function funcionarios() {
    const c = ERP.auth && ERP.auth.cliente && ERP.auth.cliente();
    if (!c) return 'sem conexão';
    return carregarFuncionarios(c, ERP.dados);
  }

  return { carregar: carregar, funcionarios: funcionarios,
           recarregar: recarregar, ligarRecargaAutomatica: ligarRecargaAutomatica,
           ligarTempoReal: ligarTempoReal,
           minutosDesdeALeitura: minutosDesdeALeitura,
           aplicarPolitica: aplicarPolitica };
})();
