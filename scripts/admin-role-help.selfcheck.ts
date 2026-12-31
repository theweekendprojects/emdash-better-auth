import { equal } from "./assert.js";
import { shouldShowAdminRoleHelp } from "../src/admin-role-help.js";

equal(shouldShowAdminRoleHelp(true, true, { success: false }, null), true);
equal(shouldShowAdminRoleHelp(true, true, { success: true }, null), false);
equal(shouldShowAdminRoleHelp(false, true, { success: false }, null), false);
equal(shouldShowAdminRoleHelp(true, false, { success: false }, null), false);
equal(shouldShowAdminRoleHelp(true, true, undefined, new Error("network")), false);
equal(shouldShowAdminRoleHelp(true, true, undefined, null), false);
console.log("admin-role-help self-check: all cases passed");
