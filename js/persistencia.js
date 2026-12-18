/* Persistência do movimento.

   Os cadastros já vêm do banco (ver `dados-remoto.js`). Aqui é o
   movimento: títulos, parcelas, pagamentos, recebíveis, previsões,
   retenções, conciliação. O que uma pessoa lança passa a existir
   para as outras.

   COMO FUNCIONA, e por que assim:

   O `store.js` tem quase trezentas funções de escrita, cada uma com
   sua regra. Chamar o banco dentro de cada uma significaria mexer em
   trezentos lugares e manter isso para sempre — e qualquer função
   nova nasceria sem gravar, em silêncio.

   Em vez disso, este módulo observa o ESTADO. Depois de cada
   operação, compara as coleções com uma cópia-sombra e envia ao
   banco só o que mudou: linha nova, linha alterada, linha que
   sumiu. A regra de negócio continua onde está, intocada, e
   qualquer função futura passa a gravar sem precisar saber que o
   banco existe.

   O preço é a comparação, que roda com um respiro de 400ms para
   não disparar a cada tecla. Em troca, não há caminho de escrita
   que escape.

   O QUE NÃO É SALVO: nada fica só na tela. Se a gravação falhar, o
   usuário vê o aviso — melhor saber na hora que o lançamento não
   subiu do que descobrir no fechamento. */
window.ERP = window.ERP || {};
ERP.persistencia = (function () {
  const ESPERA = 400;

  /* Coleção do estado → tabela do banco, com as colunas que a
     tabela tem de verdade. O que o sistema guarda e a tabela não
     prevê vai para `extra`, em JSON: assim nenhum campo se perde
     por falta de coluna, e o que se consulta continua em coluna
     de verdade. */
  /* Tabelas com coluna fechada por permissão (paciente, valores)
     não podem ser lidas com `select *`: o banco recusa a requisição
     inteira, e com razão. A LEITURA vai pela visão, que mascara o
     que a pessoa não pode ver; a ESCRITA continua na tabela, que é
     onde o dado mora.

     A tentação aqui era dar `grant select` na tabela e seguir o
     hint do PostgREST. Isso calaria o erro e devolveria o nome do
     paciente a quem não pode vê-lo. */
  /* Tabelas com coluna fechada: a escrita não pode usar upsert.
     Ver o comentário em `sincronizar`. */
  const SEM_UPSERT = { procedimentos: true, estoque_movimentos: true };

  const LEITURA_POR_VISAO = {
    procedimentos: 'procedimentos_visivel',
    estoqueMov: 'estoque_movimentos_visivel',
  };

  function fonteDeLeitura(nome, tabela) {
    const f = LEITURA_POR_VISAO[nome];
    if (!f) return tabela;
    return typeof f === 'function' ? f() : f;
  }

  const MAPA = {
    /* CADASTROS PRIMEIRO, e nesta ordem.

       O banco recusa um título que aponta para um credor que
       ainda não existe — "titulos_credor_fkey". Com os cadastros
       gravando DEPOIS dos lançamentos, todo médico, fornecedor
       ou material criado no mesmo ciclo derrubava o lote inteiro.
       Eram quinze dependências fora de ordem, e cada uma
       aparecia como um erro diferente em um módulo diferente.

       `centros` antes de `armazens` porque o armazém aponta
       para o centro de custo. Há um teste que confere a ordem
       contra as chaves estrangeiras do schema. */
    /* `empresas` ANTES de tudo: centro, banco, título, pagamento e
       nota apontam para ela. Ela ficou fora deste mapa até a v110
       porque o CNPJ entrava por SQL — e cadastro que só o
       programador altera é cadastro que fica errado. */
    empresas: { tabela: 'empresas', colunas: ['id', 'apelido', 'nome', 'cnpj', 'municipio', 'uf', 'codigo_ibge', 'inscricao_municipal', 'matriz', 'ativo'] },
    centros: { tabela: 'centros', colunas: ['id', 'curto', 'codigo', 'nome', 'tipo', 'unidade', 'cidade', 'uf', 'cnpj', 'empresa', 'cliente', 'grupo_faturamento', 'especialidade_pate', 'impostos', 'ativo', 'tipo_servico', 'prev_faturamento', 'prev_repasse', 'produtividade', 'retencao_pct', 'prazo_dias'] },
    clientes: { tabela: 'clientes', colunas: ['id', 'nome', 'documento', 'centro_padrao', 'prazo_dias', 'endereco', 'numero', 'bairro', 'cidade', 'uf', 'cep', 'email', 'ativo'] },
    /* `conta_bancaria` entrou na lista na v164: a coluna passou a
       existir (SQL 72). Antes o número da conta do favorecido ia
       para o `extra`, enquanto `banco` e `agencia` iam para as
       colunas — metade do dado bancário escondida de qualquer
       consulta feita no banco. A coluna `conta`, de uma versão
       antiga, fica fora: o sistema nunca escreveu nela. */
    credores: { tabela: 'credores', colunas: ['id', 'nome', 'tipo', 'documento', 'conta_padrao', 'forma_pagamento', 'pix', 'tipo_chave', 'banco', 'agencia', 'conta_bancaria', 'dados_aprovados', 'ativo'] },
    bancos: { tabela: 'bancos', colunas: ['id', 'empresa', 'apelido', 'banco', 'agencia', 'agencia_dv', 'conta', 'conta_dv', 'layout_remessa', 'convenio', 'saldo_inicial', 'saldo_inicial_em', 'ativo'] },
    produtos: { tabela: 'produtos', colunas: ['id', 'codigo', 'descricao', 'unidade', 'ncm', 'cest', 'familia', 'minimo', 'ideal', 'custo', 'conta', 'ativo'] },
    armazens: { tabela: 'armazens', colunas: ['id', 'codigo', 'nome', 'centro', 'tipo', 'pai', 'responsavel', 'ativo', 'especialidade'] },
    /* `cargos` ANTES de `funcionarios` — e funcionários gravam depois
       deste laço inteiro, então basta estar aqui. Até a v115 esta
       tabela não era gravada: os cinco cargos de origem vinham do
       banco e a lista era tratada como fixa. O botão "+ cadastrar"
       na tela do DP criava o cargo só na memória, e o funcionário
       que apontasse para ele batia em "funcionarios_cargo_fkey". */
    cargos: { tabela: 'cargos', colunas: ['id', 'nome', 'cbo', 'salario_piso'] },
    vales_baixados: { tabela: 'vales_baixados', colunas: ['id', 'beneficio', 'competencia',
      'observacao', 'baixado_por', 'baixado_por_id', 'baixado_em'] },
    titulos: { tabela: 'titulos', colunas: ['id', 'descricao', 'credor', 'doc', 'tipo_titulo', 'emissao', 'origem', 'origem_ref', 'obs', 'valor_total', 'valor_bruto', 'qtd', 'empresa_tomadora', 'criado_por', 'criado_por_id', 'criado_em'] },
    parcelas: { tabela: 'parcelas', colunas: ['id', 'titulo_id', 'num', 'total', 'descricao', 'credor', 'conta', 'centro', 'rateio', 'tipo_titulo', 'emissao', 'comp', 'venc', 'valor', 'status', 'valor_pago', 'pago_em', 'aprovacao', 'aprovado_por', 'aprovado_em', 'motivo', 'origem', 'doc', 'obs', 'chave', 'retencoes', 'valor_retido', 'itens', 'criado_por', 'criado_por_id', 'criado_em'] },
    pagamentos: { tabela: 'pagamentos', colunas: ['id', 'parcela_id', 'data', 'valor', 'juros', 'multa', 'desconto', 'banco', 'empresa', 'cruzamento', 'doc', 'obs', 'forma', 'forma_codigo', 'situacao', 'estornado', 'usuario', 'usuario_id', 'criado_em'] },
    receber: { tabela: 'receber', colunas: ['id', 'numero', 'serie', 'nf_chave', 'codigo_verificacao', 'emissao', 'competencia', 'vencimento', 'centro', 'rateio_centros', 'grupo_faturamento', 'empresa', 'cliente', 'cliente_doc', 'cliente_nome', 'discriminacao', 'origem', 'status', 'valor_bruto', 'valor_retido', 'valor_liquido', 'glosa_prevista', 'glosa_real', 'valor_recebido', 'recebido_em', 'baixas', 'retencoes', 'substitui', 'abatimentos', 'conferir', 'observacao', 'criado_em'] },
    /* UMA COLEÇÃO NA MEMÓRIA, DUAS TABELAS NO BANCO (v170).
       `st.previsoes` guarda as previsões de FATURAMENTO (por projeto e
       competência) e as de DESPESA (natureza, valor, vencimento). A
       tabela `previsoes` é a do faturamento: exige projeto e aceita
       uma só por projeto e mês. A previsão de despesa ia para ela e o
       banco recusava ("null value in column centro") — nunca gravou.
       Agora cada uma vai para a sua tabela, separadas por `filtro`, e
       `colecao` diz de que lista da memória elas saem e para onde
       voltam. */
    previsoes: { tabela: 'previsoes', colunas: ['id', 'centro', 'competencia', 'faturamento', 'produtividade', 'status', 'observacao', 'confirmado_por', 'confirmado_em', 'autorizado_em', 'autorizado_por', 'autorizado_por_id', 'autorizacao_protocolo', 'autorizacao_obs', 'autorizado_valor', 'autorizacoes_anteriores', 'liberado_em', 'liberado_por'],
      colecao: 'previsoes', filtro: function (p) { return !p || p.tipo !== 'despesa'; } },
    previsoesDespesa: { tabela: 'previsoes_despesa', colunas: ['id', 'conta', 'centro', 'competencia', 'data', 'valor', 'descricao', 'credor', 'serie', 'parcial', 'status', 'efetivada', 'valor_real', 'atualizado_em', 'criado_por', 'criado_por_id', 'criado_em'],
      colecao: 'previsoes', filtro: function (p) { return !!p && p.tipo === 'despesa'; } },
    /* O contrato tinha DEZENOVE campos vivendo no `extra` — o
       fornecedor e a natureza da despesa entre eles, que são o que
       o contas a pagar precisa para nascer. Viraram colunas na
       etapa 41. */
    contratos: { tabela: 'contratos', colunas: ['id', 'parte', 'numero', 'tipo', 'cliente', 'fornecedor', 'conta', 'objeto', 'processo', 'vigencia_ini', 'vigencia_fim', 'renovacao', 'indice', 'reajuste_mes', 'itens', 'aditivos', 'valor_mensal', 'encerrado', 'atualizado_em', 'dia_vencimento', 'prazo_dias', 'dia_entrega_nf', 'multa_atraso_pct', 'juros_mes_pct', 'correcao_atraso', 'regra_reajuste', 'regra_renovacao', 'aviso_rescisao_dias', 'garantia', 'contato_cobranca', 'observacao', 'exemplo', 'pagamentos_variaveis', 'parcelas_previstas', 'total_previsto', 'previsoes_geradas_em', 'parcelas_quitadas_fora', 'forma_pagamento', 'anexos', 'criado_por_id'] },
    retencoesRegistradas: { tabela: 'retencoes_registradas', colunas: ['id', 'titulo_id', 'tributo', 'valor', 'competencia', 'conta', 'municipio', 'guia_id', 'cancelada'] },
    guiasRetencao: { tabela: 'guias_retencao', colunas: ['id', 'tributo', 'competencia', 'municipio', 'conta', 'por_conta', 'titulo_id', 'total', 'criado_em'] },
    transferenciasBanco: { tabela: 'transferencias_banco', colunas: ['id', 'origem', 'destino', 'data', 'valor', 'obs', 'mutuo', 'cancelada', 'motivo_cancelamento', 'criado_em'] },
    extratos: { tabela: 'extratos', colunas: ['id', 'banco', 'arquivo', 'de', 'ate', 'importado_em', 'usuario_id'] },
    linhas: { tabela: 'linhas_extrato', colunas: ['id', 'extrato_id', 'banco', 'data', 'valor', 'memo', 'fitid', 'saida', 'situacao', 'alvo_tipo', 'alvo_id', 'alvo_ids', 'observacao'] },
    saldosInformados: { tabela: 'saldos_informados', colunas: ['id', 'banco', 'data', 'valor', 'divergencia', 'usuario_id', 'criado_em'] },
    regras: { tabela: 'regras_conciliacao', colunas: ['id', 'padrao', 'conta', 'centro', 'credor', 'ativo'] },

    /* Estoque, procedimentos, compras, ativos e pessoal. Entraram
       depois do financeiro, na mesma mecânica: quem observa o
       estado não precisa saber de que módulo veio a mudança. */
    /* PRODUTOS. Faltava aqui, e o efeito só aparecia na segunda
       ponta: material cadastrado pelo sistema ficava só na memória,
       a entrada de estoque gravava uma camada apontando para ele, e
       o banco recusava a camada inteira por chave estrangeira —
       "estoque_camadas_produto_fkey". Quem lançava via o erro do
       estoque sem nenhuma pista de que a causa era o cadastro.

       Vem ANTES do estoque na ordem do mapa de propósito: o produto
       precisa existir no banco antes da camada que aponta para ele. */
    estoque: { tabela: 'estoque_camadas', colunas: ['id', 'produto', 'armazem', 'qtd', 'custo', 'data', 'data_nf', 'lote', 'validade', 'origem', 'documento', 'nota_chave', 'pedido_id', 'grupo', 'lancado_em'] },
    estoqueMov: { tabela: 'estoque_movimentos', colunas: ['id', 'tipo', 'produto', 'armazem', 'qtd', 'qtd_nota', 'unidades_por_embalagem', 'custo', 'custo_nota', 'valor', 'medio_depois', 'data', 'data_nf', 'motivo', 'documento', 'lote', 'validade', 'origem', 'grupo', 'pedido_id', 'paciente', 'estornado', 'usuario', 'usuario_id', 'lancado_em'] },
    procedimentos: { tabela: 'procedimentos', colunas: ['id', 'data', 'competencia', 'centro', 'especialidade', 'procedimento', 'procedimento_nome', 'medico', 'paciente', 'qtd', 'faturamento', 'repasse', 'custo_material', 'imposto', 'imposto_pct', 'resultado', 'armazem', 'materiais', 'transferencias', 'grupo', 'financeiro', 'cancelado', 'motivo_cancelamento', 'editado_por', 'usuario_id', 'criado_em'] },
    fechamentosProcedimentos: { tabela: 'fechamentos_procedimentos', colunas: ['id', 'competencia', 'centro', 'faturamento', 'repasse', 'procedimento_ids', 'titulo_ids', 'cancelado', 'motivo_cancelamento', 'cancelado_em', 'cancelado_por', 'refaz', 'criado_por', 'criado_em'] },
    compras: { tabela: 'compras', colunas: ['id', 'numero', 'armazem', 'centro', 'status', 'credor', 'itens', 'historico', 'compra_aprovada_por', 'criado_em'] },
    ativos: { tabela: 'ativos', colunas: ['id', 'tag', 'categoria', 'descricao', 'qtd', 'valor', 'aquisicao', 'status', 'condicao', 'local', 'projeto', 'projeto_nome', 'fornecedor_nome', 'nf', 'custodiante', 'contrato', 'valor_locacao', 'vida_util_meses', 'desmembrado', 'lote_origem', 'baixa', 'observacao'] },
    ativoMov: { tabela: 'ativo_movimentos', colunas: ['id', 'ativo', 'data', 'status', 'origem', 'destino', 'motivo', 'usuario_id', 'criado_em'] },
    ordensServico: { tabela: 'ordens_servico', colunas: ['id', 'ativo', 'tipo', 'descricao', 'abertura', 'fechamento', 'custo', 'custo_peca', 'custo_servico', 'fornecedor', 'laudo', 'status'] },
    lotesProdutividade: { tabela: 'lotes_produtividade', colunas: ['id', 'centro', 'competencia', 'arquivo', 'titulo_ids', 'medicos', 'valor', 'confirmado', 'confirmado_por', 'confirmado_em', 'cancelado', 'cancelado_parcial', 'criado_por', 'criado_em', 'motivo_cancelamento', 'cancelado_em', 'cancelado_por'] },
    lotesRPS: { tabela: 'lotes_rps', colunas: ['id', 'remessa', 'competencia', 'rps', 'status', 'protocolo', 'cancelado', 'criado_em'] },
    folhas: { tabela: 'folhas', colunas: ['id', 'competencia', 'complementar', 'holerites', 'total_proventos', 'total_descontos', 'total_liquido', 'guias', 'cancelada', 'fechada_por', 'fechada_em', 'motivo_cancelamento', 'cancelado_em', 'cancelado_por'] },
    decimos: { tabela: 'decimos', colunas: ['id', 'funcionario', 'ano', 'parcela', 'valor', 'pago_em', 'cancelado'] },
    folhaRascunhos: { tabela: 'folha_rascunhos', colunas: ['id', 'competencia', 'funcionario', 'ajustes', 'atualizado_por', 'atualizado_em'] }
  };

  /* `usuarios` não entra no MAPA acima de propósito: ele é cadastro,
     carregado por `dados-remoto`, e a gravação passa por aqui à
     parte — só a Administração escreve, e a RLS confere. */
  async function salvarUsuario(u) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    /* REGISTRO SEM ID NÃO VAI AO BANCO.

       A tela chegou a mandar um objeto vazio aqui, e o banco
       respondeu o que tinha de responder:

         null value in column "id" of relation "usuarios"
         violates not-null constraint

       A mensagem está correta e é ilegível para quem está
       cadastrando gente. A causa foi corrigida na tela; esta
       recusa fica como segunda barreira, dizendo em português o
       que aconteceu em vez de deixar o banco falar sozinho. */
    if (!u || !u.id) {
      return { erro: 'o sistema não identificou qual usuário gravar — ' +
        'nada foi enviado ao banco. Feche e abra a tela de usuários e tente de novo.' };
    }
    const linha = { id: u.id, nome: u.nome, perfil: u.perfil,
      email: u.email || null, ativo: u.ativo !== false,
      senha_provisoria: !!u.senha_provisoria };
    const { error } = await c.from('usuarios').upsert([linha], { onConflict: 'id' });
    return error ? { erro: error.message } : { ok: true };
  }

  /* v262: NATUREZA NOVA vai ao banco NA HORA, antes de qualquer
     lançamento apontar para ela — `parcelas.conta` tem chave
     estrangeira para `plano_contas`. Sem banco (modo local), fica só
     na memória, como o resto. */
  async function salvarNatureza(conta) {
    const c = cliente();
    if (!c) return { ok: true, local: true };
    if (!conta || !conta.cod) return { erro: 'natureza sem código — nada foi enviado ao banco.' };
    const linha = { cod: conta.cod, nome: conta.nome, nivel: conta.nivel,
      tipo: conta.nivel === 1 ? (conta.tipo || null) : null, pai: conta.pai || null };
    const { error } = await c.from('plano_contas').upsert([linha], { onConflict: 'cod' });
    if (!error) return { ok: true };
    if (/row-level security|permission denied|42501/i.test(error.message || '')) {
      return { erro: 'o banco recusou: falta rodar a atualização 80 (SQL da v262), que libera o cadastro de ' +
        'natureza para quem movimenta o Financeiro.' };
    }
    return { erro: error.message };
  }

  /* ── O PERFIL DE ACESSO VAI AO BANCO ─────────────────────
     Esta função faltava, e a falta era do mesmo tipo da que
     derrubou `cargos` na v115: a tabela `perfis` era LIDA na
     entrada e nunca gravada. O perfil criado pela tela de
     Administração vivia só na memória do navegador, a tela dizia
     "Perfil salvo" e o primeiro F5 o apagava.

     Pior: `usuarios.perfil` aponta para `perfis(id)`. O usuário
     novo criado logo em seguida batia na chave estrangeira e
     também não gravava — dois cadastros perdidos por uma função
     que não existia.

     DUAS TABELAS, UMA OPERAÇÃO. O perfil é a linha em `perfis`; o
     que ele enxerga são as linhas em `matriz_acesso`. Gravar só a
     primeira cria um perfil que entra vendo tela vazia, que é o
     outro meio-defeito do mesmo formulário. Os módulos sem acesso
     vão como string vazia em vez de ficarem de fora: é assim que
     DESMARCAR um módulo chega ao banco. */
  async function salvarPerfil(p, matrizDoPerfil) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    if (!p || !p.id) return { erro: 'Perfil sem identificador.' };

    const linha = { id: p.id, nome: p.nome, sistema: !!p.sistema,
      acoes: Array.isArray(p.acoes) ? p.acoes : [],
      /* v272: projetos que o perfil vê no faturamento (vazio = todos) */
      projetos: Array.isArray(p.projetos) ? p.projetos : [] };
    const r1 = await c.from('perfis').upsert([linha], { onConflict: 'id' });
    if (r1.error) return { erro: r1.error.message };

    const m = matrizDoPerfil || {};
    const linhas = Object.keys(m).map(function (modulo) {
      return { perfil: p.id, modulo: modulo, niveis: String(m[modulo] || '') };
    });
    if (!linhas.length) return { ok: true, matriz: 0 };

    const r2 = await c.from('matriz_acesso')
      .upsert(linhas, { onConflict: 'perfil,modulo' });
    /* O perfil JÁ ESTÁ no banco quando a matriz falha. Dizer
       "não salvou" seria mentira na direção oposta, e levaria
       alguém a cadastrar o mesmo perfil de novo. */
    if (r2.error) {
      return { erro: 'O perfil foi criado, mas os módulos não: ' + r2.error.message };
    }
    return { ok: true, matriz: linhas.length };
  }

  async function apagarPerfil(id) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    /* A matriz primeiro: ela aponta para o perfil. */
    await c.from('matriz_acesso').delete().eq('perfil', id);
    /* `.select('id')` pelo mesmo motivo de `apagarNoBanco`: delete
       recusado pela política volta SEM erro e com zero linhas.
       `perfis` tem política `for all`, então aqui a recusa só
       acontece por falta do nível em Administração — e dizer "perfil
       excluído" nesse caso faria o perfil reaparecer na recarga. */
    const { data, error } = await c.from('perfis').delete().eq('id', id).select('id');
    if (error) return { erro: error.message };
    if (!data || !data.length) {
      return { erro: 'o banco não excluiu o perfil e não devolveu erro — em geral é falta ' +
        'de nível de alteração em Administração. O perfil continua no banco.' };
    }
    return { ok: true };
  }

  /* O saldo de estoque não é uma lista com id: é um objeto indexado
     por "produto|armazém". Vai separado porque a chave é composta —
     e porque ele é a posição ATUAL, não um histórico: cada linha é
     substituída, nunca acumulada. */
  const POSICOES = { estado: 'posicoes', tabela: 'posicoes_estoque',
                     colunas: ['produto', 'armazem', 'saldo', 'valor'] };
  const MINIMOS = { estado: 'minimos', tabela: 'minimos_estoque',
                    colunas: ['produto', 'armazem', 'minimo', 'ideal'] };

  function chaveComposta(k) {
    const p = String(k).split('|');
    return { produto: p[0], armazem: p[1] };
  }

  async function gravarIndexado(def) {
    const c = cliente();
    const obj = ERP.store.st[def.estado] || {};
    const linhas = Object.keys(obj).map(function (k) {
      const base = chaveComposta(k);
      const v = obj[k] || {};
      const linha = { produto: base.produto, armazem: base.armazem };
      def.colunas.forEach(function (col) {
        if (col !== 'produto' && col !== 'armazem') linha[col] = v[col] === undefined ? 0 : v[col];
      });
      return linha;
    }).filter(function (l) {
      if (!l.produto || !l.armazem) return false;
      /* Linha zerada é combinação que alguma tela encostou e nunca
         teve saldo: 159 linhas para 5 com estoque. Não vai. */
      return Object.keys(l).some(function (k) {
        return k !== 'produto' && k !== 'armazem' && Number(l[k]) !== 0;
      });
    });
    if (!linhas.length) return null;
    const { error } = await c.from(def.tabela)
      .upsert(linhas, { onConflict: 'produto,armazem', returning: 'minimal' });
    return error ? def.tabela + ': ' + error.message : null;
  }

  async function lerIndexado(def) {
    const c = cliente();
    const { data, error } = await ERP.util.lerTudo(function () {
      return c.from(def.tabela).select('*', { count: 'exact' }).order('produto').order('armazem');
    }, def.tabela);
    if (error) return;
    const obj = ERP.store.st[def.estado];
    if (!obj) return;
    Object.keys(obj).forEach(function (k) { delete obj[k]; });
    (data || []).forEach(function (l) {
      /* `produto` e `armazem` vão DENTRO do objeto também, não só
         na chave. O estoque lê `pos.produto` para achar a descrição
         e para filtrar por armazém; sem isso a tela de Posição
         quebrava no sort, e o filtro por armazém não pegava. */
      const o = { produto: l.produto, armazem: l.armazem };
      def.colunas.forEach(function (col) {
        if (col !== 'produto' && col !== 'armazem') o[col] = Number(l[col]) || 0;
      });
      obj[l.produto + '|' + l.armazem] = o;
    });
  }

  const LIMITE_TENTATIVAS = 5;
  let tentativas = 0;
  let degradadas = [];    // coleções que não carregaram
  /* Liga o usuário do sistema ao login de mesmo e-mail. Antes isto
     era um `update` colado no SQL Editor a cada pessoa cadastrada —
     o módulo de Administração gravava metade do cadastro e a outra
     metade ficava fora do sistema. */
  async function vincularLogin(email) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const { data, error } = await c.rpc('vincular_login', { p_email: email });
    if (error) {
      if (/function .*vincular_login|PGRST202/i.test(error.message || '')) {
        return { erro: 'O banco ainda não tem a função vincular_login — rode o ' +
          'ATUALIZAR-TUDO.sql.' };
      }
      return { erro: error.message };
    }
    return data || {};
  }

  /* Cria (ou redefine) a credencial de acesso de alguém. A chave de
     administração vive no servidor, nunca aqui — este código só
     pede, com a sessão de quem está pedindo. */
  /* A MENSAGEM PRECISA DIZER ONDE ELE DEVE OLHAR.
     A versão anterior mandava conferir o nome configurado contra
     ele mesmo — "precisa ser igual a X; se for diferente, o painel
     às vezes gera nomes como X" — e não dizia em QUAL banco a
     função estava sendo procurada. Num sistema com dois ambientes,
     é exatamente essa a informação que falta: a função publicada
     no projeto real não existe no de testes, e o sintoma é
     idêntico ao de nome errado.

     Então a mensagem é montada na hora, com o projeto e o nome que
     ESTE site está usando, e separa as duas causas em vez de
     misturá-las. */
  function naoPublicada() {
    const nome = (ERP.config && ERP.config.funcaoCriarLogin) || 'criar-login';
    const url = (ERP.config && ERP.config.url) || '';
    const projeto = (url.match(/https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1] || '(desconhecido)';
    const amb = (ERP.config && ERP.config.ambiente) === 'teste' ? 'de TESTES' : 'REAL';
    return 'Não consegui falar com a função que cria acesso. Este site é o ambiente ' + amb +
      ' e procura a função "' + nome + '" no projeto ' + projeto + '.\n\n' +
      'Abra o painel do Supabase DESSE projeto, em Edge Functions:\n' +
      '• se a lista estiver vazia, a função nunca foi publicada aqui — publique-a ' +
        '(o arquivo é supabase/funcoes/criar-login/index.ts, e nenhuma chave precisa ser colada);\n' +
      '• se houver uma função, compare o trecho depois de /functions/v1/ na coluna URL com "' +
        nome + '" — se for diferente, é o campo funcaoCriarLogin do js/config.js deste ramo que ' +
        'precisa acompanhar;\n' +
      '• se os dois baterem, veja a opção "Verify JWT" da função: ligada, ela barra o pedido do ' +
        'navegador antes de chegar no código.\n\n' +
      'Enquanto isso, dá para criar e trocar senha pelo painel: Authentication › Users.';
  }

  async function criarLogin(email, senha) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const { data: { session } } = await c.auth.getSession();
    if (!session) return { erro: 'Sessão expirada. Entre de novo.' };

    const base = (ERP.config.url || '').replace(/\/$/, '');
    try {
      const nome = (ERP.config && ERP.config.funcaoCriarLogin) || 'criar-login';
      const resp = await fetch(base + '/functions/v1/' + nome, {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + session.access_token,
          'apikey': ERP.config.anon,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: email, senha: senha })
      });
      if (resp.status === 404) {
        return { erro: naoPublicada() };
      }
      const r = await resp.json().catch(function () { return {}; });
      return resp.ok ? r : { erro: r.erro || ('falha ' + resp.status) };
    } catch (e) {
      /* "Failed to fetch" é o que o navegador diz quando a
         requisição nem chegou. Com função não publicada, o Supabase
         responde sem os cabeçalhos que o navegador exige e o erro
         vira este — então a mensagem crua não ajuda ninguém. */
      if (/failed to fetch|networkerror|load failed/i.test(e.message || '')) {
        return { erro: naoPublicada() };
      }
      return { erro: e.message };
    }
  }

  /* v248: chamada genérica a uma função do servidor (Edge Function),
     com a sessão de quem pede. Usada pela emissão de NFS-e nacional. */
  async function chamarFuncao(nome, corpo) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco — a emissão pelo Emissor Nacional precisa do sistema on-line.' };
    const { data: { session } } = await c.auth.getSession();
    if (!session) return { erro: 'Sessão expirada. Entre de novo.' };
    const base = (ERP.config.url || '').replace(/\/$/, '');
    const naoAchou = function () {
      const projeto = (base.match(/https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1] || '(desconhecido)';
      return { erro: 'Não encontrei a função "' + nome + '" no projeto ' + projeto + ' do Supabase. Publique ' +
        'supabase/funcoes/nfse-nacional/index.ts em Edge Functions (veja PUBLICAR-NFSE-NACIONAL.md) e confira ' +
        'se o trecho depois de /functions/v1/ na coluna URL é igual ao endereço configurado em ' +
        'Cadastros › Empresas › Certificado digital.', nao_publicada: true };
    };
    try {
      const resp = await fetch(base + '/functions/v1/' + nome, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + session.access_token, 'apikey': ERP.config.anon,
          'Content-Type': 'application/json' },
        body: JSON.stringify(corpo || {})
      });
      if (resp.status === 404) return naoAchou();
      const r = await resp.json().catch(function () { return {}; });
      if (resp.ok) return r;
      return Object.assign({}, r, { erro: r.erro || ('falha ' + resp.status) });
    } catch (e) {
      if (/failed to fetch|networkerror|load failed/i.test(e.message || '')) return naoAchou();
      return { erro: e.message };
    }
  }

  /* v252: a emissão de NFS-e nacional roda numa função do VERCEL
     (/api/nfse-nacional), no mesmo endereço do sistema — a Sefin pede o
     certificado por renegociação TLS, que as funções do Supabase não
     fazem. Um nome sem "/" ainda chama função do Supabase. */
  async function chamarNfse(corpo) {
    const destino = (ERP.store && ERP.store.st.parametros.funcao_nfse) || '/api/nfse-nacional';
    if (!/^(\/|https?:)/.test(destino)) return chamarFuncao(destino, corpo);
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco — a emissão pelo Emissor Nacional precisa do sistema on-line.' };
    const { data: { session } } = await c.auth.getSession();
    if (!session) return { erro: 'Sessão expirada. Entre de novo.' };
    try {
      const resp = await fetch(destino, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo || {})
      });
      if (resp.status === 404) {
        return { erro: 'A função de emissão (' + destino + ') não está no ar neste endereço. Ela sobe junto com o ' +
          'sistema a partir da v252 — confira se a última versão foi publicada no Vercel.', nao_publicada: true };
      }
      const r = await resp.json().catch(function () { return {}; });
      if (resp.ok) return r;
      return Object.assign({}, r, { erro: r.erro || ('falha ' + resp.status) });
    } catch (e) {
      return { erro: 'Não consegui falar com a função de emissão: ' + (e.message || e) };
    }
  }

  /* Chamados abertos pelo QR das etiquetas. Leitura e fechamento
     exigem o módulo de Ativos — as políticas do banco garantem
     isso; aqui é só o caminho. */
  async function listarChamados(limite) {
    const c = cliente();
    if (!c) return [];
    const { data, error } = await c.from('chamados')
      .select('*').order('criado_em', { ascending: false }).limit(limite || 200);
    return error ? [] : (data || []);
  }

  async function responderChamado(id, dados) {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const { error } = await c.from('chamados').update(dados).eq('id', id);
    return error ? { erro: error.message } : { ok: true };
  }

  /* MATRIZ DE ACESSO.

     Era lida do banco e nunca gravada: marcar um nível na tela de
     Administração mudava só a sessão de quem marcou. A pessoa via
     a permissão concedida, a outra continuava sem ver nada, e não
     havia erro em lugar nenhum — o pior tipo de falha, porque
     parece que o sistema está certo e a culpa é do usuário.

     Grava a matriz inteira: ela tem poucas dezenas de linhas, e
     comparar linha a linha para enviar só o que mudou traz mais
     risco de divergência do que economia. */
  async function gravarMatriz() {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const m = ERP.store && ERP.store.st && ERP.store.st.parametros &&
      ERP.store.st.parametros.matriz_acesso;
    if (!m) return { ok: true, nada: true };

    const linhas = [];
    Object.keys(m).forEach(function (perfil) {
      Object.keys(m[perfil] || {}).forEach(function (modulo) {
        linhas.push({ perfil: perfil, modulo: modulo, niveis: String(m[perfil][modulo] || '') });
      });
    });
    if (!linhas.length) return { ok: true, nada: true };

    const { error } = await c.from('matriz_acesso')
      .upsert(linhas, { onConflict: 'perfil,modulo' });
    return error ? { erro: error.message } : { ok: true, linhas: linhas.length };
  }

  /* PARÂMETROS DE POLÍTICA.

     Mesmo defeito da matriz, e pela mesma razão: eram lidos do
     código e nunca gravados. A alçada que você ajusta em
     Administração valia só na sua sessão e voltava ao padrão no
     login seguinte — para você e para todo mundo.

     Não é detalhe de configuração: é a alçada de aprovação de
     pagamento, a trava de "quem solicita não aprova" e o
     fechamento de competência. Três controles que o sistema
     anunciava ter e não tinha de verdade.

     Só o que é POLÍTICA vai ao banco. `plantoes_ajustados` e a
     matriz têm caminho próprio, e mandar tudo junto faria um ajuste
     de plantão disputar a mesma linha com a alçada. */
  const PARAMETROS_POLITICA = ['alcada', 'sem_aprovacao', 'impedir_autoaprovacao',
    'impedir_autoaprovacao_compras', 'exigir_anexo', 'travar_competencia_ate',
    'nsa_ini', 'nsa_fim', 'feriados_extras', 'impostos_procedimentos',
    'plantao_valor', 'plantao_horas',
    /* QUEM RECEBE O VALE. Sem estes dois nomes AQUI, a escolha da
       operadora do cartao seria gravada na tela e sumiria na
       recarga — o mesmo defeito que os cargos e os perfis ja
       tiveram, e que e invisivel justamente porque a tela mostra o
       valor certo ate alguem atualizar a pagina. */
    /* v248: endereço da função de NFS-e nacional, quando o painel do
       Supabase publica com nome automático. */
    'funcao_nfse',
    'credor_vt', 'credor_vr'];

  async function gravarParametros() {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const p = ERP.store && ERP.store.st && ERP.store.st.parametros;
    if (!p) return { ok: true, nada: true };
    const valor = {};
    PARAMETROS_POLITICA.forEach(function (k) {
      if (p[k] !== undefined) valor[k] = p[k];
    });
    const { error } = await c.from('parametros')
      .upsert([{ chave: 'parametros_gerais', valor: valor }], { onConflict: 'chave' });
    return error ? { erro: error.message } : { ok: true };
  }

  async function statusLogins() {
    const c = cliente();
    if (!c) return [];
    const { data, error } = await c.rpc('status_logins');
    return error ? [] : (data || []);
  }

  async function vincularPendentes() {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const { data, error } = await c.rpc('vincular_logins_pendentes');
    return error ? { erro: error.message } : { ok: true, n: data || 0 };
  }

  /* FUNCIONÁRIOS: cadastro, com gravação à parte.

     Ao tirá-los do mapa de movimento (eles vivem em `D`, não em
     `st`), ficou só a leitura — e o cadastro pela tela do DP não
     chegava ao banco. A lista aparecia vazia para todo mundo, e o
     diagnóstico fácil era culpar a permissão.

     A comparação é feita contra a última cópia conhecida, igual ao
     resto: só sobe o que mudou. */
  const COLUNAS_FUNCIONARIO = ['id', 'matricula', 'nome', 'cpf', 'pis', 'nascimento',
    'admissao', 'desligamento', 'cargo', 'tipo_contrato', 'salario_base',
    'jornada_semanal_horas', 'centro', 'rateio', 'dependentes', 'dependentes_irrf',
    'insalubridade_pct', 'periculosidade', 'vale_transporte', 'vt_dia', 'vt_desconto_modo',
    'vt_desconto_valor', 'vale_refeicao', 'vr_dia', 'pensao_alimenticia', 'ferias',
    'dados_pagamento', 'dados_aprovados', 'ativo',
    /* NOVE CAMPOS QUE A TELA SALVAVA E O BANCO NAO GUARDAVA.
       O que nao esta nesta lista cai na coluna `extra`, em JSON — e
       funcionarios, diferente das outras tabelas, nunca desempacota
       o `extra` na leitura. Resultado: a conta bancaria de quem
       recebe a folha, o desconto do consignado e o modo do vale
       eram digitados, apareciam na ficha, e sumiam na recarga.
       O modo do vale e o pior dos nove: voltando a "por dia util",
       um vale de R$ 500 fixos vira R$ 500 x 21 na previsao. */
    'credito_trabalhador', 'banco', 'agencia', 'conta_bancaria', 'pix',
    'vt_modo', 'vr_modo', 'vr_desconto_modo', 'vr_desconto_valor',
    'adicional_confianca'];

  let sombraFuncionarios = {};

  function fotoFuncionarios() {
    sombraFuncionarios = {};
    (ERP.dados.funcionarios || []).forEach(function (f) {
      if (f && f.id) sombraFuncionarios[f.id] = JSON.stringify(f);
    });
  }

  async function gravarFuncionarios() {
    /* Sem `ver_dados_pessoais` a leitura veio da visão, que tem
       menos colunas: gravar a partir dela apagaria CPF, salário e
       conta de quem está no banco. Este perfil não grava, e isso
       não é falha. */
    if (!ERP.store.pode('ver_dados_pessoais')) return null;
    const c = cliente();
    if (!c) return null;

    const mudaram = (ERP.dados.funcionarios || []).filter(function (f) {
      if (!f || !f.id) return false;
      return sombraFuncionarios[f.id] !== JSON.stringify(f);
    });
    if (!mudaram.length) return null;

    const linhas = mudaram.map(function (f) { return paraBanco(f, COLUNAS_FUNCIONARIO, 'funcionarios'); });
    /* CONFERIDO como o resto (ver `conferirEscrita`): `funcionarios`
       tem política própria, que exige o módulo Pessoal com alteração
       E a ação de ver dados pessoais. Faltando qualquer uma, o
       UPDATE volta com zero linha e sem erro — e a conta bancária
       de quem recebe a folha "salvava" e desaparecia na recarga.
       Era o sintoma que a v152 atribuiu ao `extra` não desempacotado;
       a causa do `extra` era real, esta é a outra metade. */
    const { data, error } = await c.from('funcionarios')
      .upsert(linhas, { onConflict: 'id', defaultToNull: false }).select('id');
    if (error) return 'funcionarios: ' + error.message;
    const voltaram = (data || []).map(function (x) { return x.id; });
    const faltando = linhas.map(function (l) { return l.id; })
      .filter(function (id) { return voltaram.indexOf(id) < 0; });
    if (faltando.length) {
      return 'funcionarios (' + faltando.length + ' ficha(s): ' + faltando.slice(0, 3).join(', ') +
        '): o banco NÃO gravou e não devolveu erro. A ficha do funcionário exige o módulo ' +
        'Pessoal com alteração e a permissão de ver dados pessoais.';
    }
    mudaram.forEach(function (f) { sombraFuncionarios[f.id] = JSON.stringify(f); });
    return null;
  }

  let sombra = {};        // coleção → { id: json }
  let agendado = null;
  let ligado = false;
  let salvando = false;
  let pendente = false;

  const cliente = () => ERP.auth && ERP.auth.cliente && ERP.auth.cliente();

  /* Campos de data e número que o Postgres não aceita vazios. O
     sistema guarda "" para "não preenchido" (é o que um input
     devolve), e o banco responde 22007 invalid input syntax for
     type date: "". Vazio quer dizer ausente, e ausente é nulo. */
  const DATA_OU_NUMERO = /^(data|emissao|venc|vencimento|validade|aquisicao|abertura|fechamento|desligamento|admissao|nascimento|pago_em|recebido_em|autorizado_em|liberado_em|de|ate|data_nf|baixa_em|cancelado_em|aprovado_em|confirmado_em|fechada_em|criado_em|lancado_em|atualizado_em|importado_em|reajuste_mes|vigencia_ini|vigencia_fim|saldo_inicial_em)$/;

  /* Colunas que o banco exige preenchidas e que algum caminho da
     aplicação deixa em branco. Em vez de recusar a gravação (e
     perder o lançamento), entra o valor que o próprio sistema usa
     como padrão naquele campo.

     Isto é rede, não desenho: se um `status` chega vazio, há um
     caminho no store que deveria preenchê-lo. O aviso no console
     serve para esse caminho ser achado depois. */
  const OBRIGATORIAS = {
    estoque_movimentos: { estornado: false },
    procedimentos: { cancelado: false },
    /* `substitui` é de `receber`, não daqui: preencher um campo que
       a tabela não tem derruba a gravação inteira, com uma mensagem
       pior que a do campo faltando. */
    previsoes: { status: 'estimada', autorizacoes_anteriores: [] },
    receber: { origem: 'avulso', status: 'aberto', baixas: [], retencoes: [],
      valor_recebido: 0, substitui: [] },
    parcelas: { status: 'aberto', itens: [], rateio: [] },
    previsoes_despesa: { status: 'estimada' },
    compras: { status: 'rascunho' },
    linhas_extrato: { situacao: 'pendente' },
    ordens_servico: { status: 'aberta' },
    /* Listas que o banco exige preenchidas. Vazio é o estado natural
       de quase todas no nascimento — o que faltava era dizer isso. */
    /* Só campos que a tabela REALMENTE tem: preencher um campo
       inexistente derruba a gravação com "could not find the column",
       que é pior que o erro original. Há um teste conferindo isso. */
    estoque_camadas: { qtd: 0 },
    fechamentos_procedimentos: { cancelado: false, procedimento_ids: [], titulo_ids: [] },
    lotes_produtividade: { cancelado: false },
    /* v338: boolean NOT NULL com padrão no banco. O lote manda a
       coluna como NULO quando o registro não tem o campo — e o banco
       recusa ("null value in column dados_aprovados"). Foi o que
       derrubou o médico cadastrado na conciliação: o cadastro não
       gravou, o título dele bateu na chave estrangeira, e a linha do
       extrato ficou conciliada apontando para um título que não existe. */
    credores: { dados_aprovados: false, ativo: true },
    clientes: { ativo: true },
    centros: { ativo: true },
    bancos: { ativo: true },
    produtos: { ativo: true },
    armazens: { ativo: true },
    empresas: { ativo: true, matriz: false },
    contratos: { encerrado: false },
    pagamentos: { estornado: false },
    transferencias_banco: { cancelada: false },
    retencoes_registradas: { cancelada: false },
    regras_conciliacao: { ativo: true }
  };

  function completarObrigatorias(linha, tabela) {
    const regras = OBRIGATORIAS[tabela];
    if (!regras) return linha;
    Object.keys(regras).forEach(function (col) {
      if (linha[col] === null || linha[col] === undefined || linha[col] === '') {
        console.warn('Campo obrigatório vazio em ' + tabela + '.' + col +
          ' — gravando como "' + regras[col] + '". Vale achar o caminho que deixou em branco.');
        linha[col] = regras[col];
      }
    });
    return linha;
  }

  /* CHAVES ESTRANGEIRAS, TABELA POR TABELA.

     A versão anterior desta lista era por NOME DE COLUNA, e isso
     estava errado de um jeito caro: o nome `conta` é chave
     estrangeira em `produtos` e em `parcelas` (aponta para o plano
     de contas), mas em `credores` e em `bancos` é o NÚMERO DA CONTA
     BANCÁRIA — texto puro, sem referência nenhuma. Pela lista por
     nome, o número da conta do fornecedor não era achado no plano
     de contas e ia a NULO na gravação: o cadastro bancário do
     fornecedor seria apagado em silêncio, e o pagamento sairia sem
     conta. O mesmo valia para `banco` (em `credores` e `bancos` é o
     código do banco, "237", não o id de uma conta nossa) e para
     `ativo`, que é booleano em produtos e armazéns.

     Agora a lista é a do schema, tabela por tabela — e há um teste
     que a compara com o `01-schema.sql`, para não voltar a divergir.

     Cada entrada: coluna → onde procurar o registro apontado. */
  const ONDE = {
    plano:        function (v) { return (ERP.dados.plano || []).some(function (x) { return x.cod === v; }); },
    centros:      function (v) { return (ERP.dados.centros || []).some(function (x) { return x.id === v; }); },
    credores:     function (v) { return (ERP.dados.credores || []).some(function (x) { return x.id === v; }); },
    clientes:     function (v) { return (ERP.dados.clientes || []).some(function (x) { return x.id === v; }); },
    armazens:     function (v) { return (ERP.dados.armazens || []).some(function (x) { return x.id === v; }); },
    bancos:       function (v) { return (ERP.dados.bancos || []).some(function (x) { return x.id === v; }); },
    empresas:     function (v) { return (ERP.dados.empresas || []).some(function (x) { return x.id === v; }); },
    produtos:     function (v) { return (ERP.dados.produtos || []).some(function (x) { return x.id === v; }); },
    cargos:       function (v) { return (ERP.dados.cargos || []).some(function (x) { return x.id === v; }); },
    contratos:    function (v) { return (ERP.store.st.contratos || []).some(function (x) { return x.id === v; }); },
    ativos:       function (v) { return (ERP.store.st.ativos || []).some(function (x) { return x.id === v; }); },
    /* Usuário e funcionário não são conferidos: a lista na memória
       depende do perfil de quem está logado (quem não tem DP lê a
       visão pública), e conferir contra uma lista incompleta
       apagaria a autoria de um lançamento legítimo. */
    nao_confere: function () { return true; }
  };

  const CHAVES_ESTRANGEIRAS = {
    centros:                   { empresa: 'empresas' },
    clientes:                  { centro_padrao: 'centros' },
    bancos:                    { empresa: 'empresas' },
    titulos:                   { credor: 'credores', empresa_tomadora: 'empresas', criado_por: 'nao_confere' },
    parcelas:                  { titulo_id: 'nao_confere', credor: 'credores', conta: 'plano',
                                 centro: 'centros', criado_por: 'nao_confere' },
    pagamentos:                { parcela_id: 'nao_confere', banco: 'bancos', empresa: 'empresas',
                                 usuario: 'nao_confere' },
    retencoes_registradas:     { titulo_id: 'nao_confere' },
    guias_retencao:            { titulo_id: 'nao_confere' },
    receber:                   { centro: 'centros', empresa: 'empresas', cliente: 'clientes' },
    previsoes:                 { centro: 'centros' },
    previsoes_despesa:         { centro: 'centros' },
    contratos:                 { cliente: 'clientes', fornecedor: 'credores', conta: 'plano' },
    extratos:                  { banco: 'bancos', usuario_id: 'nao_confere' },
    linhas_extrato:            { extrato_id: 'nao_confere', banco: 'bancos' },
    saldos_informados:         { banco: 'bancos', usuario_id: 'nao_confere' },
    transferencias_banco:      { origem: 'bancos', destino: 'bancos' },
    regras_conciliacao:        { conta: 'plano', centro: 'centros', credor: 'credores' },
    produtos:                  { conta: 'plano' },
    armazens:                  { centro: 'centros', pai: 'armazens' },
    posicoes_estoque:          { produto: 'produtos', armazem: 'armazens' },
    estoque_camadas:           { produto: 'produtos', armazem: 'armazens' },
    estoque_movimentos:        { produto: 'produtos', armazem: 'armazens', usuario: 'nao_confere' },
    minimos_estoque:           { produto: 'produtos', armazem: 'armazens' },
    compras:                   { armazem: 'armazens', centro: 'centros', credor: 'credores' },
    procedimentos:             { centro: 'centros', armazem: 'armazens', usuario_id: 'nao_confere' },
    fechamentos_procedimentos: { centro: 'centros' },
    lotes_produtividade:       { centro: 'centros' },
    /* `cargo` deixou de ser 'nao_confere' quando `cargos` passou a
       ser gravada: agora a lista na memória é a mesma do banco, e
       conferir aqui é o que transforma um erro do Postgres num campo
       em branco e um aviso com o nome do cargo. */
    funcionarios:              { cargo: 'cargos', centro: 'centros' },
    decimos:                   { funcionario: 'nao_confere' },
    ativos:                    { projeto: 'centros', contrato: 'contratos', lote_origem: 'ativos' },
    ativo_movimentos:          { ativo: 'ativos', usuario_id: 'nao_confere' },
    ordens_servico:            { ativo: 'ativos', fornecedor: 'credores' },
    /* `credores` não tem NENHUMA chave estrangeira: `conta`,
       `agencia` e `banco` ali são o cadastro bancário do
       fornecedor, não referências. Está escrito para quem vier
       depois não "completar" a lista por semelhança de nome. */
    credores:                  {}
  };

  /* QUAIS PODEM IR A BRANCO quando o apontado não existe.

     A rede de segurança só vale para referência que é SUGESTÃO: a
     natureza do material, o projeto do ativo, o fornecedor da OS.
     Perder isso é um campo vazio que alguém preenche depois.

     O que sustenta o registro — o título da parcela, o produto da
     camada de estoque, o funcionário do décimo — não entra: são
     `not null` no banco, e esvaziar só trocaria um erro por outro,
     com a diferença de que este mentiria dizendo que gravou. */
  const ANULAVEL = /^(conta|centro|cliente|empresa|empresa_tomadora|banco|armazem|pai|projeto|contrato|lote_origem|fornecedor|centro_padrao|credor|cargo)$/;

  /* Colunas que apontam para outra tabela — para a regra do vazio.
     Montada a partir do mapa acima, não escrita à mão: era a cópia
     à mão que tinha deixado `ativo` (booleano) na lista. */
  const COLUNAS_DE_REFERENCIA = {};
  Object.keys(CHAVES_ESTRANGEIRAS).forEach(function (t) {
    COLUNAS_DE_REFERENCIA[t] = CHAVES_ESTRANGEIRAS[t];
  });

  /* O que foi descartado nesta gravação, para avisar depois: some
     calado é pior que não gravar. */
  let refsDescartadas = [];
  /* v338: O QUE DEPENDE DE UM REGISTRO RECUSADO ESPERA POR ELE.

     A gravação vai tabela a tabela (cadastro → título → parcela →
     pagamento → extrato), cada uma no seu pedido. Quando o título era
     recusado, a linha do extrato ia mesmo assim — "conciliada",
     apontando para um título que o banco não tem. No F5 o lançamento
     aparecia como pago, sem título, sem pagamento: a conciliação órfã.

     Agora cada ciclo anota os ids que o banco recusou, e o que aponta
     para eles fica na memória (com a faixa vermelha) até a origem
     gravar. */
  let naoGravados = {};
  const DEPENDE_DE = {
    titulos: [['credor', 'credores']],
    parcelas: [['titulo_id', 'titulos'], ['credor', 'credores']],
    pagamentos: [['parcela_id', 'parcelas']],
    linhas_extrato: [['alvo_id', 'parcelas'], ['alvo_ids', 'parcelas'], ['alvo_id', 'receber'], ['alvo_ids', 'receber']]
  };
  function seguraDependentes(m) {
    const regras = DEPENDE_DE[m.def.tabela];
    if (!regras || !m.novos.length) return '';
    const segurados = [];
    m.novos = m.novos.filter(function (it) {
      const preso = regras.some(function (r) {
        const recusados = naoGravados[r[1]];
        if (!recusados || !recusados.length) return false;
        const v = it[r[0]];
        return Array.isArray(v) ? v.some(function (x) { return recusados.indexOf(x) > -1; })
                                : (v && recusados.indexOf(v) > -1);
      });
      if (preso) segurados.push(it.id);
      return !preso;
    });
    if (!segurados.length) return '';
    naoGravados[m.def.tabela] = (naoGravados[m.def.tabela] || []).concat(segurados);
    return m.def.tabela + ': ' + segurados.length + ' registro(s) segurado(s) de propósito (' +
      segurados.slice(0, 4).join(', ') + ') — dependem de um registro que o banco recusou acima; ' +
      'vão juntos quando ele gravar';
  }
  function anotarRecusados(tabela, ids) {
    if (!ids || !ids.length) return;
    naoGravados[tabela] = (naoGravados[tabela] || []).concat(ids);
  }
  function referenciasDescartadas() { return refsDescartadas.slice(); }

  /* Separa o registro entre colunas conhecidas e `extra`. */
  function paraBanco(item, colunas, tabela) {
    const fks = COLUNAS_DE_REFERENCIA[tabela] || {};
    const linha = {};
    const extra = {};
    Object.keys(item).forEach(function (k) {
      if (colunas.indexOf(k) >= 0) {
        let v = item[k];
        if (v === undefined) v = null;
        /* "" em coluna de data ou número é ausência, não valor. */
        if (v === '' && DATA_OU_NUMERO.test(k)) v = null;
        /* E em coluna que APONTA PARA OUTRA TABELA também: o banco
           vai procurar o registro de código "" e não vai achar —
           "produtos_conta_fkey". Vazio ali significa "sem conta
           definida", não "a conta cujo código é nada". */
        if (v === '' && fks[k]) v = null;
        /* E se o registro apontado NÃO EXISTE, melhor gravar sem a
           referência do que perder o lançamento inteiro — mas só
           onde a referência é sugestão (ver ANULAVEL). */
        if (v !== null && v !== undefined && fks[k] && ANULAVEL.test(k) &&
            !(ONDE[fks[k]] || ONDE.nao_confere)(v)) {
          refsDescartadas.push(tabela + '.' + k + ' = ' + v +
            ' (registro ' + (item.id || '?') + ')');
          v = null;
        }
        linha[k] = v;
      } else if (item[k] !== undefined && k !== 'extra') {
        /* v302: nunca um `extra` dentro do `extra` (ver ERP.util.doBanco) */
        extra[k] = item[k];
      }
    });
    linha.extra = extra;
    return linha;
  }

  /* ── A EXCLUSÃO É O ÚNICO PEDIDO QUE O BANCO RECUSA CALADO ──
     e era isso, e só isso, que fazia o registro excluído voltar
     depois do F5 — em todos os módulos, desde sempre.

     Insert e update recusados voltam COM ERRO: a política responde
     "new row violates row-level security policy", a faixa vermelha
     acende, a pessoa sabe. O delete não funciona assim. A política
     de exclusão não barra o pedido: ela faz a linha NÃO EXISTIR
     para aquele pedido. E apagar nada é sucesso — o Postgres
     devolve "DELETE 0", o PostgREST devolve 204, e `error` vem
     nulo. O sistema tirava a linha da tela, mandava o delete,
     recebia silêncio, dava o sumiço por gravado e limpava a sombra.
     O banco nunca soube de nada.

     A falta estava no 02-rls.sql: o laço cria select, insert e
     update para cada tabela e NENHUMA política de delete — está
     escrito lá que é de propósito ("o sistema cancela e estorna,
     nunca apaga"). Depois disso o sistema ganhou telas que apagam
     mesmo: contrato, cliente, regra de conciliação, previsão. As
     quatro mandavam o pedido para o vazio.

     Medido num Postgres 16 com a RLS deste sistema, com TODOS os
     níveis e TODAS as ações concedidos:

       delete from contratos where id = 'ct1';   ->  DELETE 0
       select count(*) from contratos ...        ->  1

     Nenhum erro em nenhum momento. Com a política de exclusão
     criada, o mesmo comando devolve DELETE 1.

     A correção tem duas pontas, e as duas são necessárias:

       · o banco ganha a política (SQL 77), para a exclusão
         acontecer;
       · o sistema passa a CONFERIR, para nunca mais haver uma
         exclusão que falha em silêncio — nem nesta tabela, nem na
         tela de exclusão que alguém escrever no ano que vem.

     `.select('id')` faz o delete voltar com o que apagou. Três
     respostas se separam:

       · voltou a linha → apagou. Segue.
       · não voltou nada, e a linha também não está mais lá → outra
         pessoa já apagou. Não é falha.
       · não voltou nada e a linha ESTÁ lá → recusa silenciosa.
         Falha, e o registro VOLTA PARA A TELA.

     Devolver à tela é o ponto, não um detalhe de conforto. A
     alternativa é faixa vermelha sobre uma tela que continua
     mostrando o contrato como excluído: pedir para a pessoa
     acreditar no aviso contra o que ela está vendo. O registro
     volta da sombra, que é a cópia do que o banco tem — e, voltando
     para o estado, ele para de contar como diferença, o que também
     encerra o laço de retentativa. */
  let devolvidosNoCiclo = [];

  function devolverAoEstado(nome, textoGuardado) {
    if (!textoGuardado) return false;
    let it;
    try { it = JSON.parse(textoGuardado); } catch (e) { return false; }
    const lista = ERP.store.st[colecaoDe(nome)];
    if (!Array.isArray(lista) || !it || !it.id) return false;
    if (!lista.some(function (x) { return x && x.id === it.id; })) lista.push(it);
    devolvidosNoCiclo.push(nome + ' ' + it.id);
    return true;
  }

  async function apagarNoBanco(c, m, id) {
    /* O texto guardado tem de ser lido ANTES do delete: é a sombra
       que ainda tem o registro, e é dela que ele volta. */
    const guardado = (sombra[m.nome] || {})[id];
    const r = await c.from(m.def.tabela).delete().eq('id', id).select('id');
    if (r.error) return m.def.tabela + ' (remover ' + id + '): ' + r.error.message;
    if (r.data && r.data.length) return null;

    /* Zero linhas: ou já não estava lá, ou o banco recusou calado.
       São coisas diferentes e só uma leitura separa as duas. */
    const conf = await c.from(fonteDeLeitura(m.nome, m.def.tabela))
      .select('id').eq('id', id);
    if (conf.error) {
      return m.def.tabela + ' (remover ' + id + '): o banco não disse se apagou, e não deu ' +
        'para conferir — ' + conf.error.message;
    }
    if (!conf.data || !conf.data.length) return null;

    const voltou = devolverAoEstado(m.nome, guardado);
    return m.def.tabela + ' (remover ' + id + '): o banco NÃO apagou e não devolveu erro. ' +
      'Falta a política de exclusão nesta tabela, ou seu perfil não tem o nível que ela exige — ' +
      'quem cuida do sistema precisa rodar a atualização do banco. ' +
      (voltou ? 'O registro voltou para a tela, que é onde ele está de verdade.'
              : 'Atualize a página: o registro continua no banco.');
  }

  /* ── E A ALTERAÇÃO? ERA MUDA DO MESMO JEITO ─────────────

     A v163 fechou o silêncio do DELETE. Faltava metade: o UPDATE
     recusado pela RLS também devolve zero linha e NENHUM erro. A
     política não barra o pedido — ela faz a linha não existir para
     ele, e alterar nada é sucesso.

     Medido no Postgres 16 com a RLS deste sistema, no perfil
     "Gerência de produtividade" (produtividade VMFA, cadastros V,
     nada de financeiro):

       insert into credores  ...  ->  ERRO, row-level security   (alto)
       update credores set pix ...  ->  UPDATE 0, sem erro        (mudo)
       insert into titulos   ...  ->  ERRO, row-level security   (alto)

     O INSERT grita; o UPDATE não. E era por isso que a chave PIX do
     coordenador não ficava: a importação preenchia o cadastro dele
     na memória, mandava o UPDATE, o banco ignorava sem reclamar, a
     tela dava por gravado — e o F5 trazia o cadastro vazio de
     volta. O mesmo mecanismo da exclusão, no outro verbo.

     Pior: a gravação em lote pedia `returning: 'minimal'`, ou seja,
     pedia ao banco para NÃO dizer o que gravou. Era o silêncio
     contratado.

     Agora toda escrita volta com os ids que entraram, e o que não
     volta é cobrado. `select('id')` em vez do antigo `*` resolve de
     uma vez o motivo pelo qual o `minimal` existia: `RETURNING *`
     tocava a coluna `paciente`, revogada por permissão, e derrubava
     a gravação inteira com 42501. Pedindo só o id, nada revogado é
     lido e o número de linhas aparece.

     DOIS LUGARES CONTINUAM COM `minimal`, e é de propósito:
     `posicoes_estoque`, cuja chave é o par produto+armazém e não um
     id — conferir ali exigiria comparar pares, e quem escreve é o
     módulo dono da tabela, de modo que a recusa calada precisaria de
     um perfil com alteração e sem consulta no mesmo módulo; e o
     reenvio linha a linha de `culpadas`, que existe para descobrir
     QUAL linha derruba o lote e só se interessa por erro. */
  const MODULO_DA_TABELA = (function () {
    /* ESPELHO do mapa do 02-rls.sql. Existe para a mensagem poder
       dizer QUAL módulo falta — sem isso o aviso é "o banco
       recusou", que não diz a ninguém o que fazer. Uma verificação
       no teste de fumaça confronta este mapa com o do SQL: dois
       lugares com a mesma verdade só se sustentam se alguém
       conferir que continuam iguais. */
    const mapa = {
      financeiro: ['titulos', 'parcelas', 'pagamentos', 'retencoes_registradas', 'guias_retencao',
        'extratos', 'linhas_extrato', 'saldos_informados', 'transferencias_banco',
        'regras_conciliacao', 'previsoes_despesa'],
      faturamento: ['receber', 'previsoes', 'lotes_rps'],
      contratos: ['contratos'],
      estoque: ['produtos', 'armazens', 'posicoes_estoque', 'estoque_camadas',
        'estoque_movimentos', 'minimos_estoque'],
      compras: ['compras'],
      procedimentos: ['procedimentos', 'fechamentos_procedimentos'],
      produtividade: ['lotes_produtividade'],
      ativos: ['ativos', 'ativo_movimentos', 'ordens_servico'],
      dp: ['decimos', 'cargos'],
      cadastros: ['centros', 'clientes', 'credores', 'bancos', 'plano_contas', 'empresas']
    };
    const porTabela = {};
    Object.keys(mapa).forEach(function (mod) {
      mapa[mod].forEach(function (t) { porTabela[t] = mod; });
    });
    return porTabela;
  })();

  const NOME_DO_MODULO = {
    financeiro: 'Financeiro', faturamento: 'Faturamento', contratos: 'Contratos',
    estoque: 'Estoque', compras: 'Compras', procedimentos: 'Procedimentos',
    produtividade: 'Produtividade', ativos: 'Ativos', dp: 'Pessoal', cadastros: 'Cadastros'
  };

  async function conferirEscrita(c, m, enviados, voltaram, verbo) {
    const faltando = enviados.filter(function (id) { return id && voltaram.indexOf(id) < 0; });
    if (!faltando.length) return null;
    /* Nada voltou para estes ids. Duas coisas diferentes levam a
       isto, e uma leitura separa as duas: o banco recusou a
       alteração, ou este perfil grava e não lê a tabela (a matriz
       aceita M sem V). Dizer a coisa errada aqui manda a pessoa
       procurar no lugar errado. */
    const r = await c.from(fonteDeLeitura(m.nome, m.def.tabela))
      .select('id').eq('id', faltando[0]);
    const cego = !!r.error || !r.data || !r.data.length;
    const mod = MODULO_DA_TABELA[m.def.tabela];
    return m.def.tabela + ' (' + verbo + ' ' + faltando.length + ' registro(s): ' +
      faltando.slice(0, 3).join(', ') + (faltando.length > 3 ? '…' : '') + '): ' +
      (cego
        ? 'o banco não confirmou a gravação e também não deixa conferir esta tabela.'
        : 'o banco NÃO gravou e não devolveu erro — a política recusou a alteração. ' +
          (mod ? 'Esta tabela é do módulo ' + (NOME_DO_MODULO[mod] || mod) +
                 ', e o seu perfil não tem alteração nele. ' : '') +
          'Quem administra o sistema resolve em Administração › Perfis.');
  }

  /* QUAL LINHA DERRUBOU O LOTE.

     O Postgres recusa o lote inteiro e nomeia a restrição, nunca a
     linha: "violates foreign key constraint produtos_conta_fkey"
     não diz QUAL material nem QUAL conta. Era por isso que o mesmo
     erro voltava sessão após sessão — cada rodada custava uma
     consulta no banco para descobrir algo que o sistema tinha na
     mão o tempo todo.

     Quando o lote falha por restrição, reenvia uma a uma até achar
     as que falham, e nomeia cada uma com o que dá para reconhecer:
     id, descrição e o valor do campo citado na restrição. Só roda
     no erro, e no máximo nas primeiras 60 linhas — é diagnóstico,
     não caminho normal. */
  async function umaAUma(c, tabela, linhas, originais) {
    const nomes = [];
    const ids = [];
    let gravadas = 0, recusadas = 0;
    const campoDe = function (msg) { return (String(msg).match(/"\w+?_(\w+?)_fkey"/) || [])[1] || ''; };
    for (let i = 0; i < linhas.length && i < 2000; i++) {
      const r = await c.from(tabela).upsert([linhas[i]], { onConflict: 'id', defaultToNull: false }).select('id');
      if (!r.error && (r.data || []).length) { gravadas++; continue; }
      recusadas++;
      if (originais[i] && originais[i].id) ids.push(originais[i].id);
      if (nomes.length < 6) {
        const o = originais[i] || {};
        const campo = r.error ? campoDe(r.error.message) : '';
        nomes.push([o.id, o.codigo, o.descricao || o.nome].filter(Boolean).join(' · ') +
          (campo && o[campo] !== undefined ? ' — ' + campo + ' = ' + o[campo] : '') +
          (r.error ? '' : ' — o banco não devolveu a linha (permissão)'));
      }
    }
    return { gravadas: gravadas, recusadas: recusadas, ids: ids,
      texto: nomes.length ? ' — recusada(s): ' + nomes.join('; ') + (recusadas > nomes.length ? ' e mais ' + (recusadas - nomes.length) : '') : '' };
  }
  async function culpadas(c, tabela, linhas, originais, mensagem) {
    if (!/violates (foreign key|check|not-null|unique)|duplicate key/i.test(mensagem || '')) return '';
    if (!linhas.length || linhas.length > 60) return '';
    const campo = (String(mensagem).match(/"\w+?_(\w+?)_fkey"/) || [])[1] || '';
    const nomes = [];
    for (let i = 0; i < linhas.length && nomes.length < 4; i++) {
      const r = await c.from(tabela).upsert([linhas[i]], { onConflict: 'id', returning: 'minimal', defaultToNull: false });
      if (!r.error) continue;
      const o = originais[i] || {};
      const rotulo = [o.id, o.codigo, o.descricao || o.nome]
        .filter(Boolean).join(' · ') || '(sem identificação)';
      nomes.push(rotulo + (campo && o[campo] !== undefined ? ' — ' + campo + ' = ' + o[campo] : ''));
    }
    if (!nomes.length) return '';
    return ' — quem derrubou: ' + nomes.join('; ') +
      (nomes.length >= 4 ? ' e possivelmente outros' : '');
  }

  /* E a volta: o que estava em `extra` vira campo normal de novo,
     para o resto do sistema não saber que essa divisão existe.

     COM UMA REGRA: `extra` nunca sobrepõe uma coluna de verdade.

     `extra` guarda o que o sistema tem e o banco não. Quando a
     coluna é criada depois — foi o caso de `cest` e `familia` em
     produtos, e de várias outras na etapa 34 —, o valor antigo
     continua lá dentro, congelado no dia em que foi gravado. Se
     ele vencesse, a tela mostraria o valor velho sobre o novo, e,
     pior, a próxima gravação mandaria o velho de volta ao banco:
     uma conta que não existe mais derrubando o lote por chave
     estrangeira, enquanto a consulta no banco mostra tudo certo —
     porque o errado só vive dentro do `extra`.

     Então a coluna manda. `extra` só preenche o que a linha não
     trouxe. */
  /* v152: era aqui que o F5 perdia o que estava no `extra`. A regra
     agora é uma só, em ERP.util.doBanco — ver o comentário de lá.
     A lista de colunas DECLARADAS é o que distingue resíduo (campo
     que tem coluna) de casa própria (campo que só existe no extra),
     e ela mora aqui, no MAPA. */
  const colunasDe = nome => (MAPA[nome] && MAPA[nome].colunas) || null;

  /* A lista da memória que corresponde a uma entrada do MAPA. Quase
     sempre é `st[nome]` inteira; quando duas tabelas dividem a mesma
     coleção (as previsões), cada uma vê só a sua parte. */
  const colecaoDe = nome => (MAPA[nome] && MAPA[nome].colecao) || nome;
  function itensDe(nome) {
    const lista = ERP.store.st[colecaoDe(nome)];
    if (!Array.isArray(lista)) return [];
    const f = MAPA[nome] && MAPA[nome].filtro;
    return f ? lista.filter(f) : lista;
  }
  /* Esvazia SÓ a parte desta entrada, sem tocar na da outra tabela. */
  function esvaziarDe(nome) {
    const lista = ERP.store.st[colecaoDe(nome)];
    if (!Array.isArray(lista)) return null;
    const f = MAPA[nome] && MAPA[nome].filtro;
    if (!f) { lista.length = 0; return lista; }
    for (let i = lista.length - 1; i >= 0; i--) if (f(lista[i])) lista.splice(i, 1);
    return lista;
  }

  /* Quais campos o banco devolveu e a leitura descartou.

     Só conta o que NÃO tem coluna declarada: para esses, o `extra` é
     a única casa e sumiço é perda de dado. Campo COM coluna é outra
     história — ali o `extra` é resíduo antigo e ser ignorado é o
     comportamento certo (v97), não defeito. */
  let perdaNaLeitura = [];
  function camposPerdidos(nome, linhas) {
    const cols = colunasDe(nome);
    if (!cols) return [];
    const perdidos = {};
    (linhas || []).forEach(function (l) {
      if (!l || !l.extra || typeof l.extra !== 'object') return;
      const o = doBanco(l, nome);
      Object.keys(l.extra).forEach(function (k) {
        if (l.extra[k] === null || cols.indexOf(k) >= 0) return;
        /* v310: `extra` dentro do extra é o resíduo antigo que o
           `doBanco` descarta DE PROPÓSITO desde a v302. Não é campo
           perdido — contá-lo acendia a faixa vermelha "não foi
           gravado no banco" em toda carga, para empresas, centros e
           o que mais tivesse o aninhamento velho, sem nada errado. */
        if (k === 'extra') return;
        if (o[k] === undefined) perdidos[k] = true;
      });
    });
    return Object.keys(perdidos);
  }
  const doBanco = (linha, nome) => ERP.util.doBanco(linha, colunasDe(nome));

  /* ── carga inicial ──────────────────────────────────── */
  /* Com banco configurado, o movimento de EXEMPLO sai antes de a
     tela aparecer. Sem isto o sistema subia mostrando o inventário
     embutido no código, e só alguns segundos depois trocava pelo
     real — número de exemplo apresentado como número da empresa, o
     que é pior que tela vazia: a pessoa confere, aprova, e o número
     muda sozinho.

     Cadastro é diferente: `dados-remoto` carrega antes de montar, e
     ali a troca é síncrona. */
  function limparMovimentoLocal() {
    const st = ERP.store.st;
    Object.keys(MAPA).forEach(function (nome) {
      esvaziarDe(nome);
    });
    [POSICOES, MINIMOS].forEach(function (def) {
      const o = st[def.estado];
      if (o) Object.keys(o).forEach(function (k) { delete o[k]; });
    });
  }

  /* ── PRAZO EM TODA LEITURA ───────────────────────────────
     Uma chamada HTTP não tem prazo próprio: se o servidor aceita a
     conexão e depois emudece, a promessa fica pendurada para
     sempre. `Promise.all` só termina quando a última termina, e
     uma só que nunca volta segura as outras trinta e duas.

     Era isto que produzia a tela de cabeçalho vazio e console
     limpo: não havia erro para mostrar, havia espera sem fim. E
     sem erro, nada avisava — a pessoa ficava olhando o cinza sem
     saber se o sistema tinha quebrado ou se era para esperar mais.

     Vinte segundos é folgado de propósito. A carga inteira leva
     uns dois segundos em dia normal; o que passa de vinte não está
     devagar, está pendurado.

     A conta do prazo mora em `util`, e não aqui, porque são DOIS
     módulos que carregam — este e o de cadastros. Duas cópias da
     mesma regra divergiriam na primeira correção. */
  const comPrazo = (p, oQue) => ERP.util.comPrazo(p, oQue);
  const diz = (txt, f, t) => ERP.util.andamento(txt, f, t);

  /* ── BUSCA DOS MOVIMENTOS (v227) ──────────────────────
     Só a parte de rede da carga: as leituras de todas as coleções,
     juntas. O processamento (esvaziar as listas, desempacotar o
     `extra`) continua em `carregar`, na hora certa. */
  let preBusca = null;
  function buscarMovimentos(c) {
    const nomes = Object.keys(MAPA);
    let feitos = 0;
    return Promise.all(nomes.map(function (nome) {
      const fonte = fonteDeLeitura(nome, MAPA[nome].tabela);
      const conta = function () { diz('carregando os lançamentos', ++feitos, nomes.length); };
      return ERP.util.lerTudo(function () {
        return c.from(fonte).select('*', { count: 'exact' }).order('id');
      }, fonte).then(function (r) {
        conta();
        return { nome: nome, fonte: fonte, data: r.data, error: r.error };
      }, function (e) {
        conta();
        return { nome: nome, fonte: fonte, data: null, error: { message: e.message } };
      });
    }));
  }
  /* Chamado na entrada, assim que a sessão existe: dispara a busca
     dos movimentos enquanto os cadastros ainda estão chegando. */
  function preBuscar() {
    const c = cliente();
    if (!c || preBusca) return false;
    preBusca = buscarMovimentos(c);
    /* erro aqui não pode virar promessa sem dono: `carregar` trata */
    preBusca.catch(function () {});
    return true;
  }

  let jaCarregou = false;
  async function carregar() {
    const c = cliente();
    if (!c) return { erro: 'Sem conexão com o banco.' };
    const st = ERP.store.st;
    /* v327: A TRILHA DE DEMONSTRAÇÃO NÃO SOBE. O store nasce com os
       dados de exemplo — e com os 129 eventos que eles geram, em nome
       do "Administrador". Na primeira carga do banco esses eventos
       continuavam na fila e eram gravados na trilha real a cada
       abertura do sistema (mais de 13 mil desde outubro, apontando
       para lançamentos que não existem). Na primeira carga a fila
       começa vazia; nas recargas seguintes, nada muda. */
    if (!jaCarregou) { st.eventos = []; jaCarregou = true; }

    /* Uma coleção que falha NÃO derruba as outras. Antes, a primeira
       recusa abortava a carga inteira e a persistência desligava
       para o sistema todo — um privilégio esquecido numa tabela
       deixava 26 módulos em memória. Agora o módulo problemático
       fica indisponível e o resto funciona. */
    degradadas = [];
    perdaNaLeitura = [];
    /* As 25 leituras vão JUNTAS, não uma esperando a outra. Em fila
       o tempo era a soma de todas — uns segundos em internet boa, e
       bem mais em internet ruim. Em paralelo é o tempo da mais
       lenta. */
    const nomes = Object.keys(MAPA);
    diz('carregando os lançamentos', 0, nomes.length);
    /* v227: se a busca já foi disparada junto com os cadastros
       (`preBuscar`, chamado na entrada), usa ela — as duas fases da
       carga passam a correr ao mesmo tempo em vez de uma depois da
       outra. Na recarga sem pré-busca, busca agora. */
    const respostas = await (preBusca || buscarMovimentos(c));
    preBusca = null;
    respostas.forEach(function (r) {
      if (r.error) {
        degradadas.push({ nome: r.nome, tabela: r.fonte, erro: r.error.message });
        return;
      }
      const alvo = esvaziarDe(r.nome);
      if (!alvo) return;
      (r.data || []).forEach(function (l) { alvo.push(doBanco(l, r.nome)); });
      const perdidos = camposPerdidos(r.nome, r.data);
      if (perdidos.length) perdaNaLeitura.push(r.nome + ': ' + perdidos.join(', '));
    });
    /* O ALARME QUE FALTAVA.

       As retenções do cliente sumiram três vezes, em três causas
       diferentes, e as três vezes o sistema não disse NADA: gravava,
       mostrava, e o F5 trazia o valor velho. Cada rodada custou uma
       noite porque a perda era invisível — só dava para descobrir
       comparando o que foi digitado com o que voltou, à mão.

       Isto não impede um defeito novo; impede que ele seja mudo. Se
       algum dia um campo guardado no `extra` deixar de voltar, a
       faixa vermelha nomeia a coleção e o campo na hora, em vez de
       alguém notar semanas depois que um cadastro "não salva". */
    if (perdaNaLeitura.length) {
      console.error('Campos que nao voltaram do banco:', perdaNaLeitura);
      marcarPendencia(perdaNaLeitura.map(function (p) {
        return 'o banco devolveu sem gravar: ' + p;
      }));
    }

    /* O que já está na trilha não é reenviado. Lê só os ids, que é
       o suficiente e não traz a trilha inteira para a memória. */
    /* AS QUATRO LEITURAS QUE SOBRAM TAMBÉM DEGRADAM.

       Elas ficam fora do `Promise.all` e, até a v120, fora de
       qualquer proteção: um erro aqui não virava `degradadas`,
       virava promessa recusada — e quem chamou esta função não
       tinha `catch`. O sistema parava de montar no meio, sem
       mensagem. Agora cada uma falha sozinha, como as outras
       trinta e três. */
    const tentar = async function (nome, oQue, fn) {
      try { await comPrazo(Promise.resolve(fn()), oQue); }
      catch (e) { degradadas.push({ nome: nome, tabela: oQue, erro: e.message }); }
    };

    /* v227: A TRILHA NÃO É MAIS BAIXADA INTEIRA. Ela cresce a cada
       clique de cada usuário, e a cada F5 o sistema lia todos os ids
       só para saber o que já tinha subido — a parte da carga que mais
       ia crescer. A trilha da sessão nasce vazia a cada abertura (o
       store não a lê do banco), então não há o que conferir aqui; se
       um envio esbarrar num id que já existe, `gravarEventos`
       pergunta ao banco só por aqueles ids. */
    eventosEnviados = {};
    /* v227: as três leituras finais vão juntas — eram três idas e
       voltas em fila depois de todas as outras. */
    diz('carregando o estoque e a numeração', nomes.length + 1, nomes.length + 4);
    await Promise.all([
      tentar('posicoes', POSICOES.tabela, function () { return lerIndexado(POSICOES); }),
      tentar('minimos', MINIMOS.tabela, function () { return lerIndexado(MINIMOS); }),
      /* A sequência de ids vive no banco: dois navegadores gerando
         `p12` ao mesmo tempo criariam dois registros com a mesma
         chave. A partir daqui, o id vem de lá. */
      tentar('sequencia', 'reservar_ids', function () { return alinharSequencia(); })
    ]);

    diz('montando a tela', nomes.length + 4, nomes.length + 4);
    tirarFoto();
    ligado = true;
    /* Carregou o que deu. Quem não carregou vira aviso nomeado, não
       silêncio nem desligamento geral. */
    return degradadas.length
      ? { ok: true, degradadas: degradadas.map(function (d) { return d.nome; }),
          detalhe: degradadas[0].tabela + ': ' + degradadas[0].erro }
      : { ok: true };
  }

  /* O store gera id com um contador próprio. Com várias pessoas
     usando, o contador tem de ser único — então ele passa a pedir
     o próximo número ao banco. Como a chamada é assíncrona e o
     store é síncrono, o sistema mantém um pequeno lote de números
     reservados à frente. */
  const TAMANHO_BLOCO = 200;
  /* v272: ONDE O BLOCO RESERVADO TERMINA.

     Até aqui o bloco era reservado uma vez, na carga, e o store
     seguia contando depois do fim dele sem avisar ninguém. Quem
     criasse mais de 200 registros numa sessão (a importação do
     histórico cria milhares) passava a usar números que o banco
     ainda ia entregar a OUTRA pessoa — e o registro dela batia no
     id já gravado. Agora a gravação confere o fim do bloco antes de
     cada envio e pede outro quando está perto do fim. */
  let fimBloco = 0;
  async function garantirSequencia() {
    const c = cliente();
    const st = ERP.store.st;
    if (!c || !fimBloco) return;
    if (st.seq > fimBloco) {
      /* Já passou do bloco (uso grande entre duas gravações): os
         números entre o fim do bloco e o atual foram usados sem
         reserva. Avança a sequência do banco até eles, para que
         ninguém mais os receba. */
      const r = await c.rpc('avancar_sequencia', { ate: st.seq });
      if (r && r.error) console.warn('avancar_sequencia:', r.error.message);
    }
    if (st.seq > fimBloco - 20) {
      const { data, error } = await c.rpc('reservar_ids', { qtd: TAMANHO_BLOCO });
      const n = Number(data);
      if (!error && isFinite(n) && n > 0) {
        /* Nunca volta para trás: se o banco devolveu número menor
           que o atual (sequência antiga sem o reparo), segue do
           maior e avança o banco junto. */
        if (n >= st.seq) { st.seq = n; fimBloco = n + TAMANHO_BLOCO; }
        else { fimBloco = st.seq; await c.rpc('avancar_sequencia', { ate: st.seq + TAMANHO_BLOCO }); fimBloco = st.seq + TAMANHO_BLOCO; }
      }
    }
  }
  /* Reserva um bloco grande ANTES de uma operação que cria muitos
     registros de uma vez (importação). Devolve false se não deu —
     quem chama decide se segue. */
  async function reservarIds(qtd) {
    const c = cliente();
    if (!c || !ligado) return true;   // sem banco: sequência local basta
    await garantirSequencia();
    const { data, error } = await c.rpc('reservar_ids', { qtd: qtd });
    const n = Number(data);
    if (error || !isFinite(n) || n <= 0) return false;
    const st = ERP.store.st;
    if (n >= st.seq) { st.seq = n; fimBloco = n + qtd; }
    else { await c.rpc('avancar_sequencia', { ate: st.seq + qtd }); fimBloco = st.seq + qtd; }
    return true;
  }
  async function alinharSequencia() {
    const c = cliente();
    if (!c) return;
    /* UMA chamada reserva um bloco inteiro. A primeira versão pedia
       um id por vez, vinte vezes — vinte idas e voltas pela rede, e
       uns quinze segundos em que o sistema já estava na tela mas
       ainda não gravava. Quem testasse nesse intervalo via o
       sistema "não salvando" sem nada estar errado. */
    const { data, error } = await c.rpc('reservar_ids', { qtd: TAMANHO_BLOCO });
    const n = Number(data);
    /* Só aceita NÚMERO. Uma resposta inesperada virava `NaN` aqui,
       e `NaN` contamina todos os ids seguintes: `evNaN`, `p NaN`…
       Como o id é a chave, isso faria o segundo registro colidir
       com o primeiro — um erro silencioso que só apareceria na
       gravação. Melhor manter a sequência local do que adotar
       lixo. */
    if (!error && isFinite(n) && n > 0) {
      ERP.store.st.seq = n;
      fimBloco = n + TAMANHO_BLOCO;
      return;
    }
    if (!error && data !== null && data !== undefined && !isFinite(n)) {
      console.warn('reservar_ids devolveu algo que não é número:', data,
        '— seguindo com a sequência local.');
    }
    /* Banco ainda sem a função (07-ids.sql não rodado): cai no
       caminho antigo, pedindo um só. Melhor um id do que nenhum. */
    const r = await c.rpc('proximo_id', { prefixo: '' });
    if (r && r.data) {
      const m2 = parseInt(String(r.data).replace(/\D/g, ''), 10);
      if (isFinite(m2) && m2 > 0) ERP.store.st.seq = m2;
    }
  }

  /* ── o que mudou desde a última vez ─────────────────── */
  /* Registra que UMA coleção já está igual no banco. Antes a
     sombra só era atualizada quando o ciclo inteiro dava certo —
     então, se uma parte gravava e outra falhava, a que gravou era
     reenviada no ciclo seguinte e batia em "duplicate key". O
     lançamento ESTAVA no banco e o sistema dizia que não.

     Agora cada coleção registra o próprio sucesso. */
  /* A FOTO GUARDA O QUE FOI ENVIADO, NÃO O QUE ESTÁ NA MEMÓRIA.

     Aqui morava uma perda silenciosa de registro. A sequência:

       1. a pessoa cadastra A; a gravação começa;
       2. enquanto o HTTP está no ar, ela cadastra B — a
          sincronização vê `salvando` e só marca `pendente`;
       3. a resposta de A chega bem, e a foto era tirada DA MEMÓRIA
          DE AGORA, que já tem B: a sombra passava a dizer que B
          estava gravado;
       4. o ciclo pendente roda, compara, não vê diferença — e B
          nunca é enviado.

     B ficava na tela e na trilha de auditoria (que tem controle
     próprio de envio) e sumia no primeiro F5, sem evento de
     exclusão. Exatamente o relato: o do meio de uma sequência
     rápida.

     A correção é registrar apenas os itens que participaram deste
     ciclo, com o texto que foi comparado — e não um retrato novo
     que pode ter ganhado coisa no caminho. */
  function tirarFotoDe(nome, foto, sumiram) {
    const st = ERP.store.st;
    if (!foto) {
      /* Sem lista: retrato completo. Continua servindo à carga
         inicial e a quem desiste de uma coleção inteira. */
      const m = {};
      itensDe(nome).forEach(function (it) { if (it && it.id) m[it.id] = JSON.stringify(it); });
      sombra[nome] = m;
      return;
    }
    const atual = sombra[nome] || (sombra[nome] = {});
    Object.keys(foto).forEach(function (id) { atual[id] = foto[id]; });
    (sumiram || []).forEach(function (id) { delete atual[id]; });
  }

  function tirarFoto() {
    const st = ERP.store.st;
    sombra = {};
    Object.keys(MAPA).forEach(function (nome) {
      const m = {};
      itensDe(nome).forEach(function (it) { m[it.id] = JSON.stringify(it); });
      sombra[nome] = m;
    });
  }

  /* Funcionários entram na conta de pendências: sem isto, o aviso
     de "não salvo" ignoraria uma ficha recém-cadastrada. */
  function funcionariosPendentes() {
    if (!ERP.store.pode('ver_dados_pessoais')) return 0;
    return (ERP.dados.funcionarios || []).filter(function (f) {
      return f && f.id && sombraFuncionarios[f.id] !== JSON.stringify(f);
    }).length;
  }

  /* A trilha também vive fora do MAPA, pela mesma razão: ela não é
     uma coleção do estado que se compara por sombra, é uma fila do
     que ainda não subiu. Mesma conta, mesmo motivo. */
  function eventosPendentes() {
    return (ERP.store.st.eventos || []).filter(function (e) {
      return e && e.id && !eventosEnviados[e.id];
    }).length;
  }

  function diferencas() {
    const t0 = performance.now();
    try { return diferencasAgora(); } finally {
      const ms = performance.now() - t0;
      if (ms > 250) console.info('[ORB desempenho] comparação para gravar: ' + Math.round(ms) + 'ms');
    }
  }
  function diferencasAgora() {
    const st = ERP.store.st;
    const mudou = [];
    const fora = degradadas.map(function (d) { return d.nome; });
    Object.keys(MAPA).forEach(function (nome) {
      /* Coleção que não carregou fica de fora da gravação também:
         sem a sombra, TUDO pareceria novo e a sincronização
         sobrescreveria o banco com o que está na memória. */
      if (fora.indexOf(nome) >= 0) return;
      const antes = sombra[nome] || {};
      const agora = {};
      const novos = [];
      const criados = [];
      /* O TEXTO DE CADA ITEM, como estava na hora da comparação.
         É ele que entra na sombra quando a gravação der certo — o
         objeto em si é vivo e pode mudar no meio do caminho. */
      const foto = {};
      itensDe(nome).forEach(function (it) {
        if (!it || !it.id) return;
        const s = JSON.stringify(it);
        agora[it.id] = s;
        if (antes[it.id] !== s) {
          novos.push(it);
          foto[it.id] = s;
          /* Separa CRIADO de ALTERADO: quem não administra cadastro
             pode criar o material que precisa para o próprio
             lançamento, mas não alterar o cadastro dos outros — e
             sem essa distinção a gravação tentava enviar a tabela
             inteira e era recusada, derrubando o lançamento junto. */
          if (!(it.id in antes)) criados.push(it);
        }
      });
      const sumiram = Object.keys(antes).filter(function (id) { return !(id in agora); });
      if (novos.length || sumiram.length) {
        mudou.push({ nome: nome, def: MAPA[nome], novos: novos,
          criados: criados, sumiram: sumiram, foto: foto });
      }
    });
    return mudou;
  }

  /* ── gravar ─────────────────────────────────────────── */
  /* Camadas + movimentos + saldo numa transação do banco. Se
     qualquer parte falhar, nada grava — nem camada órfã, nem saldo
     sem lastro. */
  async function gravarEstoqueJunto(mudou) {
    const c = cliente();
    const pega = function (nome) {
      const m = mudou.find(function (x) { return x.nome === nome; });
      if (!m) return [];
      /* Passa pela mesma completação das obrigatórias. A RPC monta
         o INSERT no SQL e tem o próprio `coalesce`, mas mandar o
         campo preenchido daqui é mais barato que depender só do
         outro lado. */
      return m.novos.map(function (it) {
        return completarObrigatorias(paraBanco(it, m.def.colunas, m.def.tabela), m.def.tabela);
      });
    };
    const posicoes = Object.keys(ERP.store.st.posicoes || {}).map(function (k) {
      const p = k.split('|');
      const v = ERP.store.st.posicoes[k] || {};
      return { produto: p[0], armazem: p[1], saldo: v.saldo || 0, valor: v.valor || 0 };
    }).filter(function (l) {
      return l.produto && l.armazem && (Number(l.saldo) !== 0 || Number(l.valor) !== 0);
    });

    const { error } = await c.rpc('gravar_estoque', {
      p_camadas: pega('estoque'),
      p_movimentos: pega('estoqueMov'),
      p_posicoes: posicoes
    });
    if (!error) return null;

    /* Banco sem a função (12-estoque-atomico não rodado): avisa o
       que falta, em vez de gravar pela metade. */
    if (/function .*gravar_estoque|does not exist|PGRST202/i.test(error.message || '')) {
      return 'estoque: o banco ainda não tem a função gravar_estoque — rode o ' +
        '12-estoque-atomico.sql. Nada do estoque foi gravado.';
    }
    return 'estoque: ' + error.message;
  }

  /* TRILHA DE AUDITORIA.
     Vai à parte do resto porque é só-inserção: evento não se
     altera nem se apaga, nem pelo administrador. Por isso não entra
     no mecanismo de comparação — basta lembrar o que já subiu.

     Sem isto, os 149 tipos de evento que o sistema registra ficavam
     só na memória e sumiam ao recarregar. Uma aprovação indevida
     não deixava rastro, e a segregação que a matriz garante perdia
     metade do valor: ela impede, mas não prova. */
  let eventosEnviados = {};

  /* v227: um envio da trilha por vez. Dois ciclos de gravação que se
     cruzavam mandavam o mesmo evento duas vezes — era daí que vinha o
     "duplicate key" da trilha. O que chegar no meio vai no próximo. */
  let enviandoEventos = false;
  async function gravarEventos() {
    if (enviandoEventos) return null;
    enviandoEventos = true;
    try { return await gravarEventosAgora(); } finally { enviandoEventos = false; }
  }
  async function gravarEventosAgora() {
    const c = cliente();
    if (!c) return null;
    const novos = (ERP.store.st.eventos || []).filter(function (e) {
      return e && e.id && !eventosEnviados[e.id];
    });
    if (!novos.length) return null;

    const linhas = novos.map(function (e) {
      return {
        app_id: e.id,
        entidade: e.entidade || '',
        entidade_id: e.entidade_id || null,
        acao: e.acao || '',
        detalhe: e.detalhe || null,
        usuario_id: e.usuario_id || null,
        usuario: e.usuario || null,
        em: e.em || new Date().toISOString()
      };
    });
    const { error } = await c.from('eventos').insert(linhas);
    if (error) {
      /* Já estavam lá: o `app_id` é único justamente para o reenvio
         não duplicar a trilha. */
      if (/duplicate key|23505/i.test(error.message || '')) {
        /* v227: o lote tem pelo menos um id que já subiu (dois envios
           que se cruzaram). Marcar o lote inteiro como enviado perderia
           os novos que vinham junto; perguntar ao banco quais já estão
           lá não serve, porque só a administração LÊ a trilha. Então
           reenvia um por um: o repetido é recusado sozinho e ignorado,
           o novo entra. O lote costuma ser de poucos eventos. */
        for (let i = 0; i < linhas.length; i++) {
          const r1 = await c.from('eventos').insert([linhas[i]]);
          if (r1.error && !/duplicate key|23505/i.test(r1.error.message || '')) {
            return 'trilha de auditoria: ' + r1.error.message;
          }
          eventosEnviados[linhas[i].app_id] = true;
        }
        return null;
      }
      return 'trilha de auditoria: ' + error.message;
    }
    novos.forEach(function (e) { eventosEnviados[e.id] = true; });
    return null;
  }

  async function sincronizar() {
    if (!ligado || salvando) { pendente = !!ligado; return; }
    const c = cliente();
    if (!c) return;
    refsDescartadas = [];
    devolvidosNoCiclo = [];
    naoGravados = {};
    const mudou = diferencas();
    /* ESTA LINHA DESCARTAVA EDIÇÃO DE FUNCIONÁRIO EM SILÊNCIO.
       `diferencas()` só percorre o MAPA, e funcionários e trilha
       ficam FORA dele de propósito: funcionário tem gravação
       própria (a visão sem `ver_dados_pessoais` tem menos colunas,
       e gravar a partir dela apagaria CPF e salário), e a trilha é
       fila, não coleção comparada por sombra.

       O resultado é que, quando a ÚNICA coisa alterada era um
       funcionário, `mudou` vinha vazio e a função voltava aqui —
       antes de `gravarFuncionarios()` e de `gravarEventos()`, que
       ficam no fim. Nada ia ao banco, nada ia para a trilha, e
       nenhum erro era devolvido: a tela seguia mostrando o valor
       novo, que só existia na memória, até o próximo login trazer
       o valor velho de volta. Foi o que fez o VR voltar três vezes.

       O sinal de que as duas contas discordavam já estava no
       código: `pendencias()` somava `funcionariosPendentes()` —
       ou seja, o aviso de "não salvo" sabia que havia o que
       gravar, enquanto a gravação achava que não havia. Agora
       perguntam a mesma coisa.

       `gravarIndexado(MINIMOS)`, que também fica depois daqui, não
       tem conta própria de pendência: ele passa de carona no evento,
       porque definir um mínimo sempre vai para a trilha. Isso é
       verdade hoje e está dito aqui para não parecer projeto — se um
       dia mexer em mínimo deixar de registrar, é esta linha que
       precisa ganhar a terceira pergunta. */
    if (!mudou.length && !funcionariosPendentes() && !eventosPendentes()) return;

    salvando = true;
    try { await garantirSequencia(); } catch (e) { console.warn('sequência:', e && e.message); }
    const falhas = [];

    /* ESTOQUE: camadas, movimentos e saldo vão juntos, numa chamada
       só, dentro de uma transação do banco.

       Três chamadas HTTP são três transações: a segunda pode falhar
       depois de a primeira ter gravado, e foi o que produziu
       camadas órfãs no banco. "Os três ou nenhum" não se resolve no
       cliente — resolve-se em `gravar_estoque`, que desfaz o bloco
       inteiro a qualquer erro. */
    const temEstoque = mudou.some(function (m) {
      return m.nome === 'estoque' || m.nome === 'estoqueMov';
    });
    if (temEstoque) {
      const erroEstoque = await gravarEstoqueJunto(mudou);
      if (erroEstoque) falhas.push(erroEstoque);
    }

    /* O que DEPENDE do estoque não vai se o estoque não foi.
       Procedimento consome material: gravá-lo com a baixa recusada
       produz uma cirurgia que diz ter usado 5 luvas que nunca
       saíram do armazém. É a mesma classe do saldo sem lastro, um
       nível acima — e o remédio é o mesmo: a parte que depende
       espera a parte de que depende.

       A transação do banco cobre as três tabelas de estoque; isto
       cobre o que vem depois delas. */
    const estoqueFalhou = falhas.some(function (f) { return String(f).indexOf('estoque') === 0; });
    const DEPENDE_DO_ESTOQUE = ['procedimentos', 'fechamentosProcedimentos', 'previsoes', 'compras'];

    /* CADASTRO que o perfil não administra não vai junto.

       Pôr os cadastros na gravação resolveu o material que não
       chegava ao banco — e criou outro problema: qualquer
       diferença boba num projeto ou cliente fazia a gravação
       tentar escrever a tabela inteira, e o perfil que não
       administra cadastro era recusado pela política. O
       lançamento, que não tinha nada a ver, caía junto.

       A regra: o cadastro só é enviado se o perfil mexe nele OU se
       a própria pessoa criou o registro agora — que é o caso do
       material cadastrado no meio de uma requisição. O resto
       segue, e o lançamento grava. */
    const CADASTROS = ['centros', 'clientes', 'credores', 'bancos', 'produtos', 'armazens'];

    for (const m of mudou) {
      /* Já foram no bloco acima. */
      if (m.nome === 'estoque' || m.nome === 'estoqueMov') continue;

      if (CADASTROS.indexOf(m.nome) >= 0) {
        const S2 = ERP.store;
        const administra = S2 && S2.podeMover && S2.podeMover('cadastros');
        /* O QUE A PESSOA CRIOU AGORA VAI SEMPRE.

           A versão anterior disto exigia o módulo do cadastro —
           e quem tem Compras, mas não Estoque, cadastrava o
           material na requisição e ele nunca chegava ao banco.
           A requisição gravava apontando para um produto
           inexistente, e a tela mostrava "material fora do
           cadastro".

           Decidir permissão aqui é duplicar uma regra que o banco
           já aplica — e duplicar regra é como as duas versões se
           separam. O cliente envia o que foi criado; a política
           do banco aceita ou recusa, e a recusa aparece como erro
           em vez de sumiço silencioso.

           O que NÃO vai sem o módulo de Cadastros é a ALTERAÇÃO do
           cadastro alheio: aí sim o lote inteiro seria recusado
           por causa de uma diferença que ninguém pediu. */
        /* A EXCLUSÃO NÃO ENTRA NESSA RESTRIÇÃO, e entrava.

           `m.sumiram = []` jogava fora o pedido de exclusão sem
           dizer nada a ninguém: a linha saía da tela, o banco nunca
           era avisado, e a sombra ficava com ela dentro — de modo
           que a cada ciclo o mesmo pedido era descartado de novo,
           calado, até alguém atualizar a página e ver o registro
           voltar. É o mesmo sintoma da falta de política de
           exclusão (ver `apagarNoBanco`), por outra causa; estavam
           os dois no caminho do mesmo clique.

           O motivo da restrição era não mandar a ALTERAÇÃO do
           cadastro alheio num lote que a política recusaria,
           derrubando o lançamento junto. O delete não corre esse
           risco: vai um pedido por id, separado, e agora é
           conferido. Se a política recusar, a recusa aparece. */
        if (!administra) {
          /* v216: A PRODUTIVIDADE ALTERA O CADASTRO DE MÉDICO — o banco
             deixa (policy editar_credores_produtividade, só tipo
             'medico'). Sem esta exceção, chave PIX e banco corrigidos
             na produtividade por quem não tem Cadastros sumiam calados:
             a tela mostrava, o banco nunca recebia. */
          const criados = (m.criados && m.criados.length) ? m.criados : [];
          const medicos = m.nome === 'credores' && S2 && S2.podeMover && S2.podeMover('produtividade')
            ? m.novos.filter(function (x) {
                return x && x.tipo === 'medico' && !criados.some(function (c) { return c.id === x.id; }); })
            : [];
          /* v267: com a ação "Incluir e alterar clientes e projetos",
             a alteração de cliente e de PROJETO vai — o banco aceita
             (SQL 81). Matriz e filial continuam fora. */
          const acaoCli = S2 && S2.pode && S2.pode('cadastrar_clientes');
          const clienteProjeto = acaoCli && (m.nome === 'clientes' || m.nome === 'centros')
            ? m.novos.filter(function (x) {
                return x && (m.nome === 'clientes' || x.tipo === 'projeto') &&
                  !criados.some(function (c) { return c.id === x.id; }); })
            : [];
          /* v274: o DP altera o prestador de RPA que ele cadastra
             (o banco deixa: policy editar_credores_dp, tipo autonomo). */
          const autonomos = m.nome === 'credores' && S2 && S2.podeMover && S2.podeMover('dp')
            ? m.novos.filter(function (x) {
                return x && x.tipo === 'autonomo' && !criados.some(function (c) { return c.id === x.id; }); })
            : [];
          m.novos = criados.concat(medicos, clienteProjeto, autonomos);
          if (!m.novos.length && !m.sumiram.length) continue;
        }
      }
      if (estoqueFalhou && DEPENDE_DO_ESTOQUE.indexOf(m.nome) >= 0) {
        falhas.push(m.def.tabela + ': não gravado de propósito — a baixa de estoque desta ' +
          'operação falhou, e o lançamento sem a baixa diz ter consumido material que não saiu');
        continue;
      }
      const falhasAntes = falhas.length;
      const segura = seguraDependentes(m);
      if (segura) falhas.push(segura);
      if (m.novos.length && SEM_UPSERT[m.def.tabela]) {
        /* Tabela com coluna fechada por permissão não aceita
           upsert. O `on conflict do update set paciente =
           excluded.paciente` LÊ a coluna, e ler exige SELECT além
           de UPDATE — nenhum grant de escrita resolve isso, e dar o
           SELECT seria reabrir o que a etapa 04 fechou.

           Então aqui o caminho é separado: linha nova vai por
           INSERT, linha alterada vai por UPDATE com `eq('id')`.
           Nenhum dos dois lê a coluna. O id nasce no cliente, então
           sabemos qual é qual pela sombra. */
        const conhecidos = sombra[m.nome] || {};
        const inserir = [], atualizar = [];
        m.novos.forEach(function (it) {
          (conhecidos[it.id] === undefined ? inserir : atualizar).push(it);
        });
        if (inserir.length) {
          const linhas = inserir.map(function (it) {
            return completarObrigatorias(paraBanco(it, m.def.colunas, m.def.tabela), m.def.tabela);
          });
          const { error } = await c.from(m.def.tabela).insert(linhas, { defaultToNull: false });
          if (error && /duplicate key|23505/i.test(error.message || '')) {
            /* Chave duplicada quer dizer QUE JÁ ESTÁ LÁ. Não é
               erro: é o sistema reenviando o que já gravou. Vira
               atualização, uma a uma, e segue sem alarmar ninguém. */
            for (const it of inserir) {
              const linha = completarObrigatorias(paraBanco(it, m.def.colunas, m.def.tabela), m.def.tabela);
              delete linha.id;
              const r2 = await c.from(m.def.tabela).update(linha).eq('id', it.id).select('id');
              if (r2.error) falhas.push(m.def.tabela + ' (' + it.id + '): ' + r2.error.message);
              else {
                const f2 = await conferirEscrita(c, m, [it.id],
                  (r2.data || []).map(function (x) { return x.id; }), 'gravar');
                if (f2) falhas.push(f2);
              }
            }
          } else if (error) {
            anotarRecusados(m.def.tabela, inserir.map(function (x) { return x.id; }));
            falhas.push(m.def.tabela + ': ' + error.message +
              await culpadas(c, m.def.tabela, linhas, inserir, error.message));
          }
        }
        for (const it of atualizar) {
          const linha = completarObrigatorias(paraBanco(it, m.def.colunas, m.def.tabela), m.def.tabela);
          delete linha.id;
          const { data, error } = await c.from(m.def.tabela)
            .update(linha).eq('id', it.id).select('id');
          if (error) { anotarRecusados(m.def.tabela, [it.id]); falhas.push(m.def.tabela + ' (atualizar ' + it.id + '): ' + error.message); }
          else {
            const f2 = await conferirEscrita(c, m, [it.id],
              (data || []).map(function (x) { return x.id; }), 'alterar');
            if (f2) falhas.push(f2);
          }
        }
      } else if (m.novos.length) {
        const linhas = m.novos.map(function (it) {
          return completarObrigatorias(paraBanco(it, m.def.colunas, m.def.tabela), m.def.tabela);
        });
        /* VOLTA COM OS IDS — e só com eles.

           Era `returning: 'minimal'`, que é pedir ao banco para não
           dizer o que gravou. O motivo era real: `RETURNING *` toca
           a coluna `paciente`, revogada por permissão, e derrubava a
           gravação inteira com 42501. Mas o preço era o silêncio —
           uma alteração recusada pela política passava por gravada.

           `select('id')` resolve os dois: nada revogado é lido, e o
           número de linhas aparece. Ver `conferirEscrita`. */
        /* `defaultToNull: false` (v171). Num lote, o banco recebe a
           UNIÃO dos campos de todas as linhas; a linha que não tem um
           campo recebia NULO nele — e não o padrão da coluna. Um título
           previsto (sem `valor_retido`) no mesmo lote de um título
           conciliado (com `valor_retido`) derrubava o lote inteiro com
           "null value in column valor_retido", e a conciliação ia
           junto. Agora o campo que falta recebe o padrão da coluna. */
        /* v269: EM BLOCOS DE 400. A importação do histórico manda
           milhares de títulos de uma vez; num pedido só, o corpo passa de
           megabytes e a política de cada linha estoura o tempo do banco.
           Em blocos, cada um é rápido — e o resto do código vê o mesmo
           { data, error } de antes. */
        const { data, error } = await (async function () {
          const BLOCO = 400;
          if (linhas.length <= BLOCO) {
            return c.from(m.def.tabela).upsert(linhas, { onConflict: 'id', defaultToNull: false }).select('id');
          }
          let todos = [];
          for (let i = 0; i < linhas.length; i += BLOCO) {
            const r = await c.from(m.def.tabela)
              .upsert(linhas.slice(i, i + BLOCO), { onConflict: 'id', defaultToNull: false }).select('id');
            if (r.error) return { data: todos, error: r.error };
            todos = todos.concat(r.data || []);
          }
          return { data: todos, error: null };
        })();
        if (error && /duplicate key|23505/i.test(error.message || '')) {
          /* Idem: já está no banco. Com upsert isto é raro, mas
             acontece quando a tabela tem outra chave única. */
          tirarFotoDe(m.nome, m.foto, m.sumiram);
        } else if (error) {
          /* v245: UMA LINHA RECUSADA NÃO DERRUBA AS OUTRAS. O lote ia
             inteiro ou nada: um médico recusado levava os outros 44
             junto, e depois todos os títulos deles. Agora, recusado o
             lote, cada linha vai sozinha — o que é válido grava, e o
             aviso nomeia só as que o banco recusou. */
          const r1 = await umaAUma(c, m.def.tabela, linhas, m.novos);
          anotarRecusados(m.def.tabela, r1.ids);
          falhas.push(m.def.tabela + ': ' + error.message + r1.texto +
            (r1.gravadas ? ' — as outras ' + r1.gravadas + ' linha(s) foram gravadas' : ''));
        } else {
          const f2 = await conferirEscrita(c, m,
            linhas.map(function (l) { return l.id; }),
            (data || []).map(function (x) { return x.id; }), 'gravar');
          if (f2) falhas.push(f2);
        }
      }
      /* Registro que saiu do estado. O sistema cancela e estorna em
         vez de apagar, então isto quase nunca dispara — mas, quando
         dispara, o banco tem de acompanhar. Ver `apagarNoBanco`:
         aqui o sucesso é CONFERIDO, não suposto. */
      for (const id of m.sumiram) {
        const falhou = await apagarNoBanco(c, m, id);
        if (falhou) falhas.push(falhou);
      }
      /* Esta coleção foi: guarda o estado dela. O que falhou em
         outra coleção não faz esta ser reenviada. */
      if (falhas.length === falhasAntes) tirarFotoDe(m.nome, m.foto, m.sumiram);
    }
    const ff = await gravarFuncionarios();
    if (ff) falhas.push(ff);

    /* A trilha vai SEMPRE, mesmo que outra coisa tenha falhado: o
       registro da tentativa é parte do que se quer guardar. */
    const fe = await gravarEventos();
    if (fe) falhas.push(fe);

    /* Mínimos é cadastro: vai sozinho, sem depender de nada. */
    const fm = await gravarIndexado(MINIMOS);
    if (fm) falhas.push(fm);

    salvando = false;

    if (falhas.length) {
      /* Não atualiza a sombra: o que falhou vai de novo. Mas com
         LIMITE — sem ele, um erro permanente (coluna faltando,
         permissão) vira retentativa a cada operação, para sempre.
         Depois do limite, para de tentar e deixa o aviso de pé. */
      tentativas++;
      console.error('Falhas ao gravar (tentativa ' + tentativas + '):', falhas);
      /* Faixa FIXA, além do aviso que some. Um toast de cinco
         segundos não serve para "o que você acabou de lançar não
         está salvo": quem estava digitando não olha para o canto da
         tela, e quem voltou do café não viu nada. A faixa fica até
         a gravação funcionar. */
      marcarPendencia(falhas);
      /* Registro que o banco não apagou volta a aparecer AGORA, não
         no F5. A tela tem de mostrar o que o banco tem. */
      if (devolvidosNoCiclo.length && ERP.app && ERP.app.redesenharModulo) {
        ERP.app.redesenharModulo();
      }
      if (ERP.app && ERP.app.aviso) {
        /* Quando parte grava e parte não, o aviso no singular faz
           parecer que nada foi. */
        const quantas = falhas.length;
        ERP.app.aviso(
          (quantas > 1 ? quantas + ' partes não foram salvas no banco. Primeira: ' : 'Não foi possível salvar no banco: ') +
          falhas[0] +
          (tentativas >= LIMITE_TENTATIVAS
            ? ' — PAREI DE TENTAR. Anote o que lançou e avise quem cuida do sistema.'
            : '. O lançamento está na tela, mas ainda não foi gravado.'), 'erro');
      }
      /* O limite vale POR COLEÇÃO, não para o sistema. Desligar
         tudo fazia com que abrir o inventário uma vez parasse o
         financeiro de gravar até recarregar — e sem aviso nenhum.
         Agora a coleção com defeito sai de cena e o resto continua.

         Uma coleção que desiste entra em `degradadas`: é o mesmo
         estado de quem não carregou, e a tela já sabe mostrar isso
         no cartão do módulo. */
      if (tentativas >= LIMITE_TENTATIVAS) {
        falhas.forEach(function (f) {
          const prefixo = String(f).split(':')[0].trim();
          /* O prefixo pode ser o nome da TABELA (laço comum) ou o
             rótulo "estoque" (bloco transacional, que cobre duas
             coleções de uma vez). */
          const nomes = prefixo === 'estoque'
            ? ['estoque', 'estoqueMov']
            : Object.keys(MAPA).filter(function (k) { return MAPA[k].tabela === prefixo; });
          nomes.forEach(function (nome) {
            if (!degradadas.some(function (d) { return d.nome === nome; })) {
              degradadas.push({ nome: nome, tabela: MAPA[nome] ? MAPA[nome].tabela : prefixo,
                erro: 'desistiu após ' + LIMITE_TENTATIVAS + ' tentativas' });
            }
          });
        });
        /* Zera a contagem e tira da sombra o que desistiu, para as
           outras coleções voltarem a gravar normalmente. */
        tentativas = 0;
        tirarFoto();
        if (ERP.app && ERP.app.renderHome) ERP.app.renderHome();
      }
      return;
    }
    tentativas = 0;

    /* AQUI MORAVA A PERDA DE REGISTRO.

       Era `tirarFoto()` — retrato de TODAS as coleções, da memória
       de AGORA. Mas "agora" é o instante em que a resposta do banco
       voltou, e nesse intervalo a pessoa continuou trabalhando: o
       que ela cadastrou DURANTE a gravação entrava no retrato como
       se já estivesse gravado, e nunca era enviado.

       O registro ficava na tela e na trilha de auditoria — que tem
       controle de envio próprio — e sumia no primeiro F5, sem
       evento de exclusão. Numa gravação lenta, com cadastros em
       sequência, some tudo menos o primeiro.

       Cada coleção já registrou o próprio sucesso acima, com o
       texto que REALMENTE foi enviado. Não há o que refotografar
       aqui: o que mudou durante o ciclo tem de continuar contando
       como diferença, para ir no ciclo seguinte. */
    limparPendencia();

    /* O que foi gravado SEM a referência precisa ser dito. Um
       campo que some calado é pior que um erro: o lançamento
       parece perfeito e o relatório sai errado meses depois. */
    if (refsDescartadas.length && ERP.app && ERP.app.aviso) {
      const unicas = refsDescartadas.filter(function (x, i, a2) { return a2.indexOf(x) === i; });
      ERP.app.aviso('Gravado, mas ' + unicas.length + ' referência(s) ficaram em branco porque ' +
        'o cadastro apontado não existe no banco: ' + unicas.slice(0, 3).join(', ') +
        (unicas.length > 3 ? ' e mais ' + (unicas.length - 3) : '') +
        '. Confira o cadastro.', 'erro');
      refsDescartadas = [];
    }
    if (pendente) { pendente = false; agendar(); }
  }

  /* A faixa de "não está salvo". Fica no topo, vermelha, até a
     próxima gravação dar certo. */
  /* Traduz o erro do banco para o que a pessoa precisa fazer.

     "violates foreign key constraint titulos_credor_fkey" não diz
     nada a quem está lançando produtividade — e o que ela faz em
     seguida é tentar de novo, com o mesmo resultado. A causa quase
     sempre é um cadastro que não chegou ao banco antes do
     lançamento que aponta para ele. */
  function explicar(erro) {
    const t = String(erro || '');
    if (/violates foreign key constraint/i.test(t)) {
      const alvo = (t.match(/"(\w+?)_(\w+?)_fkey"/) || [])[2] || '';
      const nomes = { credor: 'o fornecedor ou médico', produto: 'o material',
        centro: 'o projeto', cliente: 'o cliente', banco: 'a conta bancária',
        armazem: 'o armazém', ativo: 'o equipamento',
        conta: 'a natureza (conta do plano de contas)' };
      const quem = nomes[alvo] || 'um cadastro';
      /* Quando o isolamento linha a linha achou a culpada, ela já
         está na mensagem — e aí dizer "em geral é permissão" só
         atrapalha quem tem o nome do registro na frente. */
      const achou = /quem derrubou:/.test(t);
      return t + ' — na prática: ' + quem + ' deste lançamento não existe no banco.' +
        (achou ? ' Corrija o cadastro acima e tente de novo.'
               : ' Em geral é falta de permissão para criar cadastro. Avise quem cuida do sistema.');
    }
    if (/row-level security/i.test(t)) {
      return t + ' — na prática: seu perfil não tem permissão para gravar nesta tabela.';
    }
    if (/Could not find the '(\w+)' column/i.test(t)) {
      return t + ' — na prática: o banco está desatualizado em relação ao sistema. ' +
        'Falta rodar uma atualização.';
    }
    if (/violates not-null constraint/i.test(t)) {
      return t + ' — na prática: um campo obrigatório ficou em branco.';
    }
    return t;
  }

  function marcarPendencia(falhas) {
    let el = document.getElementById('faixa-nao-salvo');
    if (!el) {
      el = document.createElement('div');
      el.id = 'faixa-nao-salvo';
      document.body.insertBefore(el, document.body.firstChild);
    }
    const quantas = falhas.length;
    el.innerHTML = '<b>Não foi gravado no banco.</b> ' +
      (quantas > 1 ? quantas + ' partes falharam. Primeira: ' : '') +
      ERP.util.esc(explicar(falhas[0])) +
      ' — o que está na tela ainda não está salvo. Não feche a aba.';
    el.style.display = 'block';
    registrarFalha(falhas);
  }

  function limparPendencia() {
    const el = document.getElementById('faixa-nao-salvo');
    if (el) el.style.display = 'none';
  }

  /* REGISTRO DAS FALHAS de gravação.

     A faixa vermelha some na gravação seguinte que der certo — e
     aí ninguém mais sabe que algo ficou para trás. Quem lançou
     jura que lançou, quem procura não acha, e não há onde
     conferir.

     Guarda as últimas falhas para a tela de Administração mostrar.
     Fica só nesta sessão: se o navegador fechou, a informação se
     perdeu de qualquer jeito — mas enquanto a pessoa está ali,
     dá para provar o que aconteceu. */
  const falhasDaSessao = [];

  function registrarFalha(falhas) {
    falhasDaSessao.push({
      quando: new Date().toISOString(),
      usuario: (ERP.store && ERP.store.usuario && (ERP.store.usuario() || {}).nome) || '',
      erros: (falhas || []).map(String)
    });
    if (falhasDaSessao.length > 50) falhasDaSessao.shift();
  }

  function falhasGravacao() { return falhasDaSessao.slice(); }

  /* v294: AGENDAR É CHAMADO A CADA FUNÇÃO DO STORE — e um redesenho
     de tela chama o store dezenas de milhares de vezes (saldo, pode,
     nome…). Cada chamada desmontava e remontava um temporizador. Agora
     só marca a hora do último toque; o temporizador, um só, confere
     ao vencer se houve toque nos últimos 400ms e, se houve, espera o
     resto. Mesmo efeito (grava 400ms depois do último movimento), sem
     o custo. */
  let ultimoToque = 0;
  function agendar() {
    if (!ligado) return;
    ultimoToque = Date.now();
    if (agendado) return;
    const vencer = function () {
      const falta = ESPERA - (Date.now() - ultimoToque);
      if (falta > 5) { agendado = setTimeout(vencer, falta); return; }
      agendado = null;
      sincronizar();
    };
    agendado = setTimeout(vencer, ESPERA);
  }

  /* HÁ ALTERAÇÃO ESPERANDO PARA SER GRAVADA?

     Entre o clique em Salvar e o início da gravação passam 400ms de
     espera — tempo em que o que foi digitado existe SÓ na memória.
     A recarga automática (de cinco em cinco minutos, e em tempo
     real a cada mudança que QUALQUER pessoa faz no banco) recusava
     rodar durante a gravação, mas não durante essa espera: ela
     reconstruía as listas a partir do banco, o que tinha acabado de
     ser digitado sumia junto, e a gravação seguinte não achava
     diferença nenhuma para gravar.

     Resultado: cadastro salvo, nenhum erro, e o dado perdido no F5
     seguinte — às vezes, dependendo de alguém ter mexido no sistema
     naquele segundo. Era isso que fazia as retenções do cliente
     sumirem na terceira vez e não na primeira.

     A PERGUNTA É SOBRE DIFERENÇA, NÃO SOBRE AGENDAMENTO. A primeira
     versão disto respondia `!!agendado` — e `agendar()` roda depois
     de QUALQUER função do store, inclusive as que só leem
     (`pode()`, chamada em todo redesenho de tela). Com isso a
     resposta era "sim" quase sempre e a recarga nunca mais
     aconteceria: a tela pararia de se atualizar, que é um estrago
     maior que o original. Aqui a conta é a mesma que a gravação faz
     — comparar a memória com a sombra — e ela só diz "sim" quando
     há mesmo algo a gravar. */
  function alteracaoNaoGravada() {
    if (!ligado) return false;
    try { return diferencas().length > 0; } catch (e) { return false; }
  }

  /* ── observar o store ───────────────────────────────── */
  /* Envolve cada função do store: depois que ela roda, agenda a
     comparação. Não interfere no que a função faz nem no que
     devolve. */
  function observar() {
    const S = ERP.store;
    Object.keys(S).forEach(function (nome) {
      if (typeof S[nome] !== 'function') return;
      const original = S[nome];
      S[nome] = function () {
        const r = original.apply(this, arguments);
        agendar();
        return r;
      };
    });
  }

  async function iniciar() {
    const r = await carregar();
    if (r.erro) return r;
    observar();
    /* Antes de fechar a aba, tenta mandar o que ainda não subiu. */
    window.addEventListener('beforeunload', function (e) {
      /* Só avisa quando ainda HÁ CHANCE de gravar. Se uma coleção
         desistiu, as diferenças dela nunca zeram — e o aviso virava
         uma aba impossível de recarregar, sem saída pelo caminho
         normal. Preso é pior que avisado. */
      if (!ligado) return;
      if (!diferencas().length) return;
      e.preventDefault();
      e.returnValue = 'Há lançamentos ainda não salvos.';
      return e.returnValue;
    });
    return r;
  }

  /* ── o que ainda NÃO está no banco ──────────────────────
     A recarga automática troca as listas de cadastro pelo que está
     no banco. Se um cadastro novo ainda não foi gravado, essa troca
     o APAGA: a compradora cadastra um material, o aviso de tempo
     real chega um segundo depois, a lista é substituída, e o
     material some antes de ser gravado — deixando a requisição
     apontando para um produto que não existe mais ("material fora
     do cadastro · pr8802").

     `aindaNaoGravados` diz o que precisa sobreviver à troca;
     `refotografar` acerta a sombra depois dela, para o que veio do
     banco não ser reenviado como novidade. */
  function aindaNaoGravados(nome) {
    const st2 = ERP.store.st;
    const conhecidos = sombra[nome] || {};
    if (!Array.isArray(st2[nome])) return [];
    return st2[nome].filter(function (it) {
      return it && it.id && conhecidos[it.id] === undefined;
    });
  }

  function refotografar(nome) {
    if (nome) tirarFotoDe(nome); else tirarFoto();
  }

  /* Tira UM registro da foto, para ele voltar a contar como novo.
     Serve ao cadastro que a recarga segurou: ele está na memória e
     não no banco, e precisa ser gravado no próximo ciclo. */
  function esquecerDaFoto(nome, id) {
    if (sombra[nome]) delete sombra[nome][id];
  }

  return { iniciar: iniciar, camposPerdidos: camposPerdidos, reservarIds: reservarIds, sincronizar: sincronizar, carregar: carregar, preBuscar: preBuscar,
           limparMovimentoLocal: limparMovimentoLocal,
           aindaNaoGravados: aindaNaoGravados, refotografar: refotografar,
           esquecerDaFoto: esquecerDaFoto, gravando: () => salvando,
           alteracaoNaoGravada: alteracaoNaoGravada,
           salvarUsuario: salvarUsuario, salvarNatureza: salvarNatureza,
           salvarPerfil: salvarPerfil, apagarPerfil: apagarPerfil,
           vincularLogin: vincularLogin,
           statusLogins: statusLogins, vincularPendentes: vincularPendentes,
           criarLogin: criarLogin, chamarFuncao: chamarFuncao, chamarNfse: chamarNfse,
           listarChamados: listarChamados, responderChamado: responderChamado,
           falhasGravacao: falhasGravacao, gravarMatriz: gravarMatriz,
           gravarParametros: gravarParametros,
           referenciasDescartadas: referenciasDescartadas,
           pendencias: () => diferencas().length + funcionariosPendentes(),
           fotoFuncionarios: fotoFuncionarios, ligado: () => ligado,
           degradadas: () => degradadas.slice(),
           /* v152: a recarga em tempo real precisa da MESMA lista de
              colunas declaradas que a carga inicial usa, senão as
              duas voltam a discordar — que foi o defeito. */
           colunasDe: colunasDe };
})();
