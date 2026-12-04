# Publicar o WITAFARMA no Cloudflare Pages

O WITAFARMA é publicado como sistema web. Não é necessário gerar ou instalar executável.

## Configuração inicial (uma única vez)

1. Entre em https://dash.cloudflare.com/ e abra **Workers & Pages**.
2. Selecione **Create application** > **Pages** > **Connect to Git**.
3. Autorize o GitHub e selecione o repositório `walmenteo/WITAFARMA`.
4. Selecione a branch `feature/auditoria-farmaceutica` como branch de produção enquanto ela for a branch ativa do projeto.
5. Configure:
   - Framework preset: **Vite**
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Root directory: `/`
   - Node.js: **22**
6. Clique em **Save and Deploy**.

O arquivo `public/_redirects` já configura o redirecionamento de rotas do sistema para o `index.html`, necessário para navegação de uma aplicação React.

## Como publicar futuras atualizações

1. Faça as alterações no código na branch de produção configurada no Cloudflare.
2. Envie/commit as alterações para o GitHub.
3. O Cloudflare Pages detectará o novo commit, executará `npm run build` e publicará a versão automaticamente.
4. Acompanhe o resultado em **Workers & Pages > seu projeto > Deployments**.

Não é necessário baixar arquivos, gerar executável ou fazer upload manual da pasta `dist`.

## Banco de dados

O sistema continua usando o Supabase atual. As configurações públicas de conexão já possuem valores padrão no código. Se futuramente forem configuradas como variáveis de ambiente no Cloudflare, use os nomes `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (ou a chave publishable compatível já utilizada pelo projeto).

**Atenção:** chaves `service_role` e outros segredos nunca devem ser colocados em variáveis `VITE_*` nem no código do navegador. As permissões e políticas do Supabase continuam sendo responsáveis por proteger os dados.

## Testar localmente antes de publicar

Com Node.js 22 instalado:

```bash
npm install
npm run build
npm run preview
```

A pasta gerada para publicação será sempre `dist`.
