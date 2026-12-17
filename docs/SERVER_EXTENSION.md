# Server-side Better Auth extensions (#22)

Register extra Better Auth server plugins without patching `emdash-better-auth`. Declare storage collections at build time and load the plugin and model routes in the Worker at runtime.

```ts
// astro.config.mjs
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";
import { betterAuthProvider } from "emdash-better-auth";
import { betterAuthServerExtension } from "emdash-better-auth/vite";

export default defineConfig({
  vite: { plugins: [betterAuthServerExtension("./src/auth-extension.ts")] },
  integrations: [emdash({
    // Include the database, storage, and other site configuration here.
    authProviders: [betterAuthProvider({ serverExtension: { storageCollections: { custom: { indexes: ["userId"] } } } })],
  })],
});
```

```ts
// src/auth-extension.ts
import { lastLoginMethod } from "better-auth/plugins";
import type { BetterAuthServerExtensionFactory } from "emdash-better-auth";

const extension: BetterAuthServerExtensionFactory = async () => ({
  plugins: [lastLoginMethod()],
  // Add a model route when an additional plugin stores a custom model.
  modelRoutes: [{ model: "custom", collection: "custom", indexes: ["userId"] }],
});
export default extension;
```

The module can also default-export a static extension object. `storageCollections` must be declared in the provider descriptor: EmDash uses it to create indexes at build time. Runtime `modelRoutes` map plugin models to those collections; each route's indexes must be declared on its collection. Plugins and routes are resolved per auth request, and routes are isolated per adapter. Keep runtime secrets out of the module source.

## Premium flag (content access)

Payment webhooks can call `setUserPremium(db, userId, true)` to update `users.data.premium`, which the access integration and admin UI read. The helper also updates `users.updated_at` when the value changes.
