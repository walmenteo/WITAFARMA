# Publicação — Netlify + Supabase

O projeto é uma aplicação web React/Vite. O comando `npm run build` gera a pasta `dist/`, que contém `index.html`, JavaScript, CSS e os demais arquivos estáticos. O Netlify hospeda essa pasta e fornece um endereço HTTPS para acessar o sistema de qualquer computador.

**Importante:** o HTML/JavaScript hospedado não é o banco de dados. Para que vários computadores vejam as mesmas passagens, mensagens, usuários e alterações, o aplicativo precisa estar conectado ao Supabase e usar autenticação e políticas RLS. A versão atual ainda não concluiu essa integração; portanto, não publique para uso operacional nem cadastre informações reais.

## Configuração planejada no Netlify

- Build command: `npm run build`
- Publish directory: `dist`
- Environment variables:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`

Use somente a chave publicável no frontend. Nunca configure `service_role` ou `sb_secret` como variável `VITE_` nem inclua essas chaves no código do navegador.

## Ordem correta antes da implantação

1. Executar `001_initial_schema.sql` no SQL Editor do projeto Supabase.
2. Executar `002_internal_messages.sql` depois da migration inicial.
3. Executar `003_message_permissions_and_payload.sql` para habilitar os públicos de mensagens bidirecionais e o payload completo das passagens.
4. Configurar Supabase Auth e o fluxo seguro de criação/recuperação de contas, incluindo a primeira conta Admin.
5. Conectar passagens, rascunhos, preferências, alertas, auditoria e mensagens às tabelas Supabase; validar RLS e sincronização em dois computadores.
6. Testar assinatura, recebimento, exclusão administrativa e isolamento de conversas com contas de perfis diferentes.
7. Só então publicar no Netlify e testar o link externo.
