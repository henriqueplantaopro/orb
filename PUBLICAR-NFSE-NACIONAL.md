# Emitir NFS-e pelo Emissor Nacional (Novaped)

Depois destes passos, a nota da Novaped sai de dentro do ERP
(Faturamento › RPS › **Emitir no Emissor Nacional**). O contas a
receber nasce na hora, já com o número e a chave da nota.

O certificado A1 fica guardado no servidor do Supabase, cifrado. O
navegador nunca recebe o certificado, e nem o administrador consegue
baixá-lo de volta pelo sistema.

## 1. Banco (uma vez)

Cole o arquivo `supabase/79-ATUALIZAR-v248.sql` no **SQL Editor** do
Supabase do sistema real e rode. A última linha precisa dizer
`ok — emissão pelo Emissor Nacional pronta no banco`.

## 2. Publicar a função (uma vez)

No painel do Supabase: **Edge Functions** › **Deploy a new function**.

- Nome: **`nfse-nacional`**
- Cole o conteúdo de `supabase/funcoes/nfse-nacional/index.ts`
- Clique em **Deploy**

Não precisa configurar nenhuma chave: a função usa as que o Supabase
já tem.

Depois do deploy, confira na lista de funções a coluna **URL**. O
trecho depois de `/functions/v1/` tem de ser `nfse-nacional`. Às vezes
o painel publica com um nome automático, como aconteceu com a
`criar-login`. Se isso acontecer, copie esse trecho e cole em
Cadastros › Empresas › Novaped › **Endereço da função no Supabase**.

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

- **"Não encontrei a função"**: refaça o passo 2 e confira o
  endereço.
- **"Testar conexão" falha**: mande a tela. A linha "via …" diz por
  qual caminho a conexão foi tentada, e é com ela que se ajusta a
  função.
- **Nota recusada**: a tela mostra o código e a descrição que a Sefin
  devolveu (por exemplo, E0310). Mande a tela.

As notas emitidas no portal continuam entrando por Faturamento ›
Notas emitidas: escolha o XML (ou um ZIP de XMLs) e o sistema
reconhece o padrão nacional pela chave da nota.
