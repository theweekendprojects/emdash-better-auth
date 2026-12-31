import { equal } from "./assert.js";
import { createModelRouteLookup } from "../src/extension-model-routes.js";

const firstRoutes = [{ model: "plugin", collection: "first", indexes: ["one"] }];
const first = createModelRouteLookup(firstRoutes);
const second = createModelRouteLookup([{ model: "plugin", collection: "second", indexes: ["two"] }]);
firstRoutes[0]!.collection = "mutated";
firstRoutes[0]!.indexes[0] = "mutated";
equal(first("plugin")?.collection, "first");
equal(second("plugin")?.collection, "second");
equal(first("plugin")?.indexes?.[0], "one");
equal(second("plugin")?.indexes?.[0], "two");
equal(first("missing"), undefined);
console.log("extension-model-routes self-check: all cases passed");
