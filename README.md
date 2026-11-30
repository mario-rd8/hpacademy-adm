# HP Academy ADM

Sistema Administrativo e Financeiro da **HP Academy**, construído com a metodologia **BD-Perfect** (Database-First com Supabase schema `adm`, React 19 + TypeScript + Vite + Tailwind CSS v4 + Node.js `server.js` + Docker/Coolify).

- **Repositório:** `https://github.com/mario-rd8/hpacademy-adm`
- **Supabase compartilhado com o CRM:** `https://supabase.evaflow.com.br` (`PGRST_DB_SCHEMAS=public,storage,graphql_public,crm,adm`)

## Desenvolvimento Local

1. Copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`.
2. Instale e rode:
   ```bash
   npm install
   npm run dev
   ```

## Banco de Dados

Os scripts declarativos estão em:
- `supabase/schema.sql` — Schema `adm`, triggers, RLS, bucket privado `adm-media` e ajuste aditivo em `crm.profiles`.
- `supabase/seed.sql` — Matérias iniciais (`QUI`, `MAT`, `FIS`, `BIO`, `LIN`), cursos por modalidade (`ENEM`, `SSA_1`, `SSA_2`, `SSA_3`, `PARTICULAR`), regras de combos e configurações iniciais.
