# Contributing

Thanks for helping improve `emdash-better-auth`! Small bug fixes, tests, and
documentation improvements are welcome. For substantial features, public API
changes, or potentially breaking changes, please open an issue first so the scope
and compatibility can be discussed before implementation.

## Development setup

Use **Node.js `>=22.18`** and **pnpm `10.34.5`**, as declared in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` runs both the compiled, dependency-light self-checks and the native
TypeScript self-checks, including CSS generation and the Better Auth UI patch
check. CI runs this same command on pull requests. You can run either group
separately with `pnpm run selfcheck` or `pnpm run selfcheck:native` while iterating.

## Integration testing

Passing `pnpm test` is not a full consuming-site build. This package ships
TypeScript, React, and Astro source; EmDash and Astro resolve parts of it when a
host site builds. A standalone `tsc --noEmit` over `src/` is not a supported check
because host-provided Astro, Cloudflare, and EmDash types are not present in this
repository.

For changes to injected pages or routes, package exports, the auth adapter, or
host/runtime integration, also build and smoke-test a consuming EmDash site using
the setup in the README. Use test credentials only, and never commit secrets,
`.env` files, or customer data. Include the EmDash version and the checks you ran
in your pull request. If you cannot run a consuming-site check, say so explicitly
so a maintainer can help validate it.

## Pull requests

- Keep each pull request focused and explain the user-visible problem it solves.
- Add or update self-checks when changing logic that can be tested independently.
- Update the `Unreleased` section of `CHANGELOG.md` for user-visible behavior, public API, or compatibility changes. Documentation-only and contributor-tooling changes do not need a release note.
- Call out changes that affect authentication, authorization, sessions, user data, secrets, or supported EmDash/Better Auth versions.
- Do not include real credentials, session tokens, personal data, or production logs in issues or pull requests.

For architecture and implementation-specific constraints, see
[`AGENTS.md`](AGENTS.md). For vulnerability reports, follow [`SECURITY.md`](SECURITY.md)
and do not disclose details in a public issue.
