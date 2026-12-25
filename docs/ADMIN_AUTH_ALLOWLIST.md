# Admin authentication allowlist setup

The admin dashboard now uses a dedicated Better Auth namespace:

- Admin endpoints: `/api/admin-auth/*`
- Product sign-in remains unchanged at `/api/auth/*`
- Google callback for the admin namespace: `https://earshelf-api.buildingsaasapps.workers.dev/api/admin-auth/callback/google`

## Cloudflare Worker configuration

On the `earshelf-api` Worker, add the secret/variable `ADMIN_SUPER_EMAILS` with the same comma-separated owner email list configured as `ADMIN_SUPER_EMAILS` in the Coolify API environment.

Do not commit owner email addresses to source control. The Worker already has the `EARSHELF_DB` binding, which contains the `admins` table managed by the admin Team page. Eligibility is granted when the verified email is either in `ADMIN_SUPER_EMAILS` or has an `admins` row with role `admin` / `super_admin`.

The check fails closed if the D1 binding/query is unavailable. No admin identity is auto-created or inserted by the auth Worker.

## Google OAuth client

Add this exact URI to the existing Google OAuth Web client under **Authorized redirect URIs**:

`https://earshelf-api.buildingsaasapps.workers.dev/api/admin-auth/callback/google`

Keep the existing `/api/auth/callback/google` URI; EarShelf and WellsGem continue using it. Do not replace it.

## Why there are two auth paths

The ordinary product auth path must continue to allow normal app onboarding. The admin path uses the same Better Auth database, secret, and Google client, but enforces eligibility twice:
1. Before creating a new Better Auth user identity.
2. Before issuing any admin-path session, including for identities that already exist from product sign-in.

Only the admin namespace is restricted. This prevents non-admins from creating an identity through the admin login route without breaking EarShelf/WellsGem Google sign-in.
