# Emitir NFS-e pelo Emissor Nacional (Novaped)

Depois destes passos, a nota da Novaped sai de dentro do ERP
(Faturamento › RPS › **Emitir no Emissor Nacional**). O contas a
receber nasce na hora, já com o número e a chave da nota.

O certificado A1 fica guardado no banco, cifrado; quem o usa é a função
do sistema no Vercel. O
navegador nunca recebe o certificado, e nem o administrador consegue
baixá-lo de volta pelo sistema.

## 1. Banco (uma vez)

Cole o arquivo `supabase/79-ATUALIZAR-v248.sql` no **SQL Editor** do
Supabase do sistema real e rode. A última linha precisa dizer
`ok — emissão pelo Emissor Nacional pronta no banco`.

## 2. Chaves da função no Vercel (uma vez, ANTES de subir a v252)

A emissão roda numa função do próprio sistema no Vercel
(`/api/nfse-nacional`), que sobe junto com cada versão. A Sefin pede
o certificado de um jeito (renegociação TLS) que as funções do Supabase
não conseguem atender — por isso ela saiu do Supabase.

A função precisa de três chaves, que ficam só no servidor do Vercel:

1. No Supabase: **Project Settings › API**. Deixe essa tela aberta.
2. No Vercel: projeto **orb-sistema** › **Settings** › **Environment
   Variables**. Crie as três (marque Production, Preview e Development):

| Nome (Key) | Valor (Value) — copie do Supabase |
|---|---|
| `SUPABASE_URL` | Project URL (https://jsdyowuqehryfwqyklax.supabase.co) |
| `SUPABASE_ANON_KEY` | a chave **anon / public** |
| `SUPABASE_SERVICE_ROLE_KEY` | a chave **service_role** (clique em Reveal) |

3. Salve. Depois disso, suba a v252 normalmente — o Vercel publica a
   função com as chaves.

A `service_role` vai SÓ no Vercel: não entra no repositório, no
`config.js` nem no navegador.

Se você publicou a função `nfse-nacional` no Supabase (v248), pode
apagá-la: Edge Functions › nfse-nacional › ⋯ › Delete. Ela não é mais
usada.

## 3. Certificado da Novaped em arquivo .pfx

Se você já tem o arquivo `.pfx`, pule este passo.

Se o certificado só está instalado no Windows, exporte-o assim:

1. Tecla Windows, digite `certmgr.msc` e dê Enter.
2. Abra **Pessoal › Certificados** e dê dois cliques no certificado da
   NOVAPED.
3. Na aba **Detalhes**, clique em **Copiar para arquivo…**.
4. Marque **Sim, exportar a chave privada** e escolha o formato
   **.PFX**.
5. Defina uma senha e salve o arquivo.

Se a opção "exportar a chave privada" aparecer desabilitada, o
certificado foi instalado como não exportável. Nesse caso, peça o
arquivo `.pfx` original à contabilidade ou à certificadora.

## 4. Configurar a Novaped no ERP

Abra **Cadastros › Empresas › Novaped › Editar**:

1. Em **Como esta empresa emite**, escolha **Emissor Nacional**.
2. Em **Ambiente**, deixe **Produção restrita** (é o teste, sem valor
   fiscal).
3. Em **Série da DPS**, coloque **1**. O portal web usa a série 70000.
   A série do sistema precisa ser outra, senão a numeração colide.
4. Clique em **Importar de uma NFS-e já emitida (XML)** e escolha
   os XMLs das notas que a Novaped já emitiu no portal. O sistema
   lê os códigos fiscais de cada tipo de serviço e cria os **perfis**
   sozinho:
   - hospitalar (000001);
   - hospitalar com redução (200029);
   - mão de obra.

   Marque como **padrão** o perfil que a contabilidade usa hoje para
   os serviços médicos.
5. Em **Certificado digital**, escolha o `.pfx`, digite a senha e
   clique em **Guardar certificado**. Depois clique em **Testar
   conexão**. O resultado esperado é "conexão OK".
6. Clique em **Salvar**.

Em cada projeto da Novaped (Cadastros › Projetos), dá para escolher o
**perfil da NFS-e** quando ele não for o padrão. Ali também dá para
informar o **IBGE do local da prestação**, quando o serviço é prestado
num município diferente do tomador.

## 5. Primeira nota de teste

1. Vá a Faturamento › **RPS** e escolha a competência.
2. A cobrança da Novaped aparece com a etiqueta "Emissor Nacional".
3. Clique em **Emitir no Emissor Nacional**.
4. Na produção restrita, a nota sai sem valor fiscal e o contas a
   receber não é tocado.
5. Confira a nota em www.producaorestrita.nfse.gov.br/EmissorNacional,
   entrando com o certificado.

Quando a nota de teste estiver igual às que a contabilidade emite,
troque o **Ambiente** da Novaped para **Produção**.

## Se der erro

- **"faltam variáveis de ambiente no Vercel"**: refaça o passo 2 e,
  no Vercel, Deployments › ⋯ › Redeploy.
- **"A função de emissão não está no ar"**: a v252 ainda não foi
  publicada no Vercel.
- **"Testar conexão" falha**: mande a tela. A linha "via …" diz por
  qual caminho a conexão foi tentada, e é com ela que se ajusta a
  função.
- **E1235 — Falha no esquema XML**: a Sefin mudou o leiaute. A
  produção restrita já usa o da NT 009 (Reforma Tributária) e a
  produção ainda usa o anterior; com **Leiaute da DPS** em
  "Automático" o sistema escolhe sozinho. Se a produção passar a
  recusar com E1235, troque para "Sempre NT 009" na empresa.
- **"certificado guardado foi cifrado com outra chave"**: em
  Certificado digital, clique em Remover e guarde o .pfx de novo.
- **Nota recusada**: a tela mostra o código e a descrição que a Sefin
  devolveu (por exemplo, E0310). Mande a tela.

As notas emitidas no portal continuam entrando por Faturamento ›
Notas emitidas: escolha o XML (ou um ZIP de XMLs) e o sistema
reconhece o padrão nacional pela chave da nota.
