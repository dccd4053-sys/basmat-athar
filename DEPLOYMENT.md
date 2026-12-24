# Deployment notes

## Cloudflare Pages (Free)

- Framework preset: Vite
- Production branch: `main` after the reviewed pull request is merged
- Build command: `npm run build`
- Build output directory: `dist`
- Node.js compatibility: 22

## Environment variables

Set these in Cloudflare Pages project settings:

- `VITE_SUPABASE_URL`: the Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY`: the browser-safe publishable key

For older Supabase projects, `VITE_SUPABASE_ANON_KEY` is supported as a fallback.

Never add a Supabase `service_role` or `sb_secret_` key to browser environment variables.

## Before deployment

1. Confirm the GitHub Actions type-check, test, and production-build jobs pass.
2. Confirm Supabase RLS policies are enabled and reviewed.
3. Configure the first administrator through the approved secure bootstrap process.
4. Do not run the security-test SQL file against production.
