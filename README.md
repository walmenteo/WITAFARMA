# Passagem de Plantão — Farmácia Hospitalar (V7.2 — preparação de backend)

Aplicação React + Vite. Esta versão preserva a interface e os fluxos de demonstração da V7.1 e acrescenta uma terceira migration para preparar a estrutura de mensagens bidirecionais e o armazenamento do payload completo das passagens.

## Estado real desta entrega

- Interface principal: ainda usa armazenamento local do navegador (`localStorage`).
- Supabase Auth: ainda não conectado ao formulário de login.
- Passagens, rascunhos, mensagens, alertas e configurações: ainda não sincronizam entre computadores.
- RLS: as migrations 001 e 002 definem políticas iniciais; a 003 amplia as regras de destinatários.
- Build: não validado nesta sessão porque a instalação de dependências não concluiu no ambiente.

**Não utilizar com dados reais de pacientes nem como sistema operacional hospitalar até concluir a integração do frontend, validar as políticas com contas de cada perfil e testar em dois computadores.**

## Estrutura de migrations

Execute em ordem no SQL Editor do Supabase, após revisar o conteúdo:

1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_internal_messages.sql`
3. `supabase/migrations/003_message_permissions_and_payload.sql`

A migration 003 acrescenta `passages.payload`, cria a função `list_active_users()`, amplia os públicos de mensagens e valida no banco os envios individuais, para todos os farmacêuticos/Admin e para todos os auxiliares. O Admin é incluído no grupo de farmacêuticos por herdar suas permissões.

## Configuração local

1. Instale Node.js 20 ou superior.
2. Extraia o ZIP e abra a pasta `passagem-plantao` no VS Code.
3. Copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
4. No terminal, execute `npm install` e `npm run dev`.

Use somente a chave publicável no frontend. Nunca coloque `sb_secret_...`, `service_role` ou senha do banco em variáveis `VITE_` ou no navegador.

## Próxima integração necessária

Conectar Supabase Auth e perfis; substituir os estados locais por consultas/mutações assíncronas no Supabase; implementar gestão segura de contas (Edge Function com segredo apenas no servidor); sincronizar passagens, mensagens, preferências, configurações, dispensas e auditoria; e validar RLS e Realtime com usuários reais de teste.
