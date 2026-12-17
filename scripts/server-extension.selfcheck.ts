import { strict as assert } from "node:assert";
import { lastLoginMethod } from "better-auth/plugins";
import { resolveServerExtension, type BetterAuthServerExtensionContext } from "../src/server-extension.ts";

const context = { db: {}, storage: {}, email: null, baseURL: "https://example.com" } as BetterAuthServerExtensionContext;
const plugin = lastLoginMethod();
const staticResult = await resolveServerExtension({ plugins: [plugin], modelRoutes: [{ model: "x", collection: "one" }] }, context);
assert.equal(staticResult.plugins?.[0]?.id, plugin.id);
assert.equal(staticResult.modelRoutes?.[0]?.collection, "one");
const dynamic = await resolveServerExtension(async (received) => {
  assert.equal(received, context);
  return { plugins: [lastLoginMethod()], modelRoutes: [{ model: "x", collection: "two" }] };
}, context);
assert.equal(dynamic.plugins?.[0]?.id, plugin.id);
assert.equal(dynamic.modelRoutes?.[0]?.collection, "two");
assert.deepEqual(await resolveServerExtension(undefined, context), { plugins: [], modelRoutes: [] });
console.log("server-extension self-check: all cases passed");
