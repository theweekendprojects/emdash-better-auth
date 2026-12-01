# Astro consumer fixture

This is a minimal EmDash + Astro + Cloudflare Workers site used to check
`emdash-better-auth` in the environment that compiles its injected Astro routes.
It registers the auth provider, settings plugin, and optional content-access
integration, using the local package source through `file:../..`.

The fixture uses Node.js `>=22.23.4` for Astro 7.4.

From the repository root, run:

```sh
pnpm install --frozen-lockfile
bash scripts/test-consumer-site.sh
```

The check generates local Wrangler binding types, runs `astro check` on the host
fixture and its TypeScript usage of the public plugin integrations, then builds
the Worker with `astro build`, which compiles the injected plugin routes. It does
not deploy, connect to Cloudflare, run a database migration, or need auth
credentials. The fixture targets EmDash 1.6.0; it is a current-host integration
check, not a compatibility matrix for every version allowed by the package peer
range or a standalone type-check of every source file.
