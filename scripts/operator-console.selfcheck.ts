import { deepEqual } from "./assert.js";
import { operatorPathsFor } from "../src/operator-console.js";
import { resolveSettings } from "../src/settings.js";

deepEqual(operatorPathsFor(resolveSettings({}, {}).operatorAdminInEmdashAdmin), {
	adminRoot: "/admin",
	adminUsersView: "/admin/users",
	auditRoot: "/audit-log",
	auditLogView: "/audit-log/log",
	backToAdmin: "/admin",
});
deepEqual(operatorPathsFor(resolveSettings({ operatorAdminInEmdashAdmin: true }, {}).operatorAdminInEmdashAdmin), {
	adminRoot: "/_emdash/better-auth/users",
	adminUsersView: "/_emdash/better-auth/users/users",
	auditRoot: "/_emdash/better-auth/audit-log",
	auditLogView: "/_emdash/better-auth/audit-log/log",
	backToAdmin: "/_emdash/better-auth/users",
});
console.log("operator-console self-check: all cases passed");
