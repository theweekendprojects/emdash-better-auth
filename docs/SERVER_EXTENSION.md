# Server-side Better Auth extensions (#22)

Register extra Better Auth server plugins without patching `emdash-better-auth`.

## Provider options

```ts
import { betterAuthProvider } from "emdash-better-auth";

betterAuthProvider({
  serverExtension: {
    storageCollections: {
      lastLoginMethod: { indexes: ["userId"] as const },
    },
    modelRoutes: [{ model: "lastLoginMethod", collection: "lastLoginMethod", indexes: ["userId"] }],
    plugins: [lastLoginMethod()],
  },
});
```

`storageCollections` is merged into the auth provider descriptor at build time so EmDash creates plugin-storage indexes. `modelRoutes` tells the adapter which collection backs each Better Auth model name. `plugins` are appended to the built-in plugin list on every auth request.

Use `serverExtensionFactory` when a plugin needs runtime context (same shape as organization profiles in #45).

## Premium flag (content access)

Payment webhooks that do not use the built-in Stripe plugin can still unlock premium content:

```ts
import { setUserPremium } from "emdash-better-auth";

await setUserPremium(db, userId, true);
```

This updates `users.data.premium`, which `betterAuthAccess` and the Better Auth Users UI read.