# Full migration package — Better Auth + D1 + R2

See **docs/FULL-MIGRATION-GUIDE.md** and **docs/IMPORT-REWIRE.md**.

This replaces the earlier auth-only package. Merge, apply D1 SQL, fill IDs, deploy Workers, rewire imports, then verify.
# Auth migration package (Supabase → Better Auth + Cloudflare Workers)

See **docs/AUTH-MIGRATION-GUIDE.md** for the full click-by-click instructions.

This zip contains only the auth slice (Workers + packages/auth + frontend wiring).  
Product data migration (D1 + R2) is the next package.
