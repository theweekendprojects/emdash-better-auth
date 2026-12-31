import * as assert from "./assert.js";
import { setUserPremium } from "../src/premium-flag.js";

let stored = { id: "user-1", data: '{"other":"keep","premium":false}', updated_at: "2020-01-01T00:00:00.000Z" };
let updates = 0;
const db = {
  selectFrom(table: string) { assert.equal(table, "users"); return { select() { return this; }, where(_column: string, _op: string, id: string) { return { async executeTakeFirst() { return id === stored.id ? stored : undefined; } }; } }; },
  updateTable(table: string) { assert.equal(table, "users"); return { set(value: Partial<typeof stored>) { return { where(_column: string, _op: string, id: string) { return { async execute() { assert.equal(id, stored.id); stored = { ...stored, ...value }; updates++; } }; } }; } }; },
};
await setUserPremium(db as never, "user-1", true);
assert.deepEqual(JSON.parse(stored.data), { other: "keep", premium: true });
assert.ok(Date.parse(stored.updated_at) > Date.parse("2020-01-01T00:00:00.000Z"), "timestamp updated");
await setUserPremium(db as never, "user-1", true);
await setUserPremium(db as never, "missing", true);
assert.equal(updates, 1);
console.log("premium-flag self-check: all cases passed");
