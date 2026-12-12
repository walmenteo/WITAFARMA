# Formato do backup WITAFARMA

## Identificação e versão

- Formato: `WITAFARMA_BACKUP`
- Versão: `2`
- Arquivo: ZIP sem senha, usando método STORE (sem compressão).
- Codificação dos arquivos JSON: UTF-8.
- Arquivo de controle: `manifesto.json`.

A versão 2 contém um arquivo `dados/<tabela>.json` para cada tabela conhecida pelo inventário do WITAFARMA e arquivos binários em `storage/<bucket>/<caminho>`. O manifesto lista contagens, tamanhos e SHA-256.

## Verificações ao gerar

1. Valida o administrador no banco por meio da função existente `validity_assert_admin`, que confere o cadastro ativo em `pp_users`.
2. Compara as tabelas publicadas no documento OpenAPI do PostgREST com o inventário versionado do WITAFARMA. Se houver tabela nova, ausente ou não mapeada, cancela a exportação.
3. Lê cada tabela em páginas, usando ordenação estável e contagem exata antes e depois. Se a contagem mudar, cancela.
4. Enumera buckets e objetos do Storage, baixa cada arquivo e enumera novamente os caminhos de cada bucket para detectar inclusão/remoção durante o processo. A chave atual precisa ter permissão de leitura (`SELECT`) em `storage.buckets` para listar buckets e em `storage.objects` para listar/baixar objetos. Qualquer erro de permissão, listagem ou download cancela o backup; o código não amplia políticas nem usa chave secreta no navegador.
5. Remove recursivamente chaves de credenciais/segredos reconhecidas pelo filtro do exportador.
6. Calcula SHA-256 dos arquivos e gera o manifesto antes de montar o ZIP.

## Verificações ao abrir

O leitor aceita somente ZIP STORE sem criptografia ou descritor de dados. Confere diretório central, nomes e caminhos, entradas duplicadas, sobreposição de conteúdo, limites de tamanho, cabeçalhos locais, CRC32, manifesto, SHA-256, contagens e correspondência exata entre arquivos e manifesto. ZIP64 e ZIP com compressão não são aceitos nesta versão.

Limites do leitor: 1 GiB para o arquivo/conteúdo total, 512 MiB por arquivo e 2.000 entradas.

## Consulta histórica

A consulta carrega os registros e os arquivos na memória da sessão atual, organiza os registros por área do WITAFARMA e permite baixar arquivos arquivados do Storage. Não restaura dados, não chama operações de gravação e não executa os módulos atuais com o estado histórico. Ao fechar, o estado do snapshot é descartado.

## Limite de consistência

O cliente Supabase usado pela aplicação não oferece uma transação de snapshot abrangendo todas as tabelas e buckets. O exportador confere a contagem antes e depois de cada tabela e a lista de caminhos de cada bucket antes/depois dos downloads. Alterações de conteúdo mantendo a mesma contagem ou o mesmo caminho durante a leitura não podem ser descartadas. O manifesto registra expressamente essa limitação.

## Compatibilidade

A consulta aceita somente a versão 2 e valida o formato antes de abrir. Backups experimentais da versão 1, que não registravam inventário de Storage nem validação completa do schema, são recusados para não serem apresentados como completos. Alterações incompatíveis na estrutura devem receber uma nova `formatVersion` e um leitor correspondente. O formato não é um mecanismo de restauração; não existe importação para produção.
