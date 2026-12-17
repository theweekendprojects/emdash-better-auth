import { strict as assert } from "node:assert";
import { emdashAdapter } from "../src/emdash-adapter.ts";

const writes: string[] = [];
const collection = (site: string) => ({
  async put(_id: string, data: { value: string }) { writes.push(`${site}:${data.value}`); },
});
const options = { plugins: [{ id: "test", schema: { custom: { fields: { value: { type: "string" } } } } }] };
const routesA = [{ model: "custom", collection: "first", indexes: ["value"] }];
const a = emdashAdapter({} as never, { first: collection("a") } as never, routesA)(options as never);
const b = emdashAdapter({} as never, { second: collection("b") } as never, [{ model: "custom", collection: "second" }])(options as never);
routesA[0]!.collection = "changed";
await Promise.all([
  a.create({ model: "custom", data: { value: "one" } } as never),
  b.create({ model: "custom", data: { value: "two" } } as never),
]);
assert.deepEqual(writes.sort(), ["a:one", "b:two"]);
console.log("adapter model route isolation self-check: passed");
