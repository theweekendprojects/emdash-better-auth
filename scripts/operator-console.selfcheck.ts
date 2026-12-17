import { deepEqual } from "./assert.js";
import { operatorPathsFor, operatorVisibility } from "../src/operator-console.js";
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
deepEqual(operatorVisibility(true, "account", true, true), { administration: false, accountUsersLink: false, homeUsers: false, homeAudit: false });
deepEqual(operatorVisibility(true, "organization", true, true), { administration: false, accountUsersLink: false, homeUsers: false, homeAudit: false });
deepEqual(operatorVisibility(true, "admin", true, true), { administration: true, accountUsersLink: false, homeUsers: false, homeAudit: false });
deepEqual(operatorVisibility(false, "account", true, true), { administration: true, accountUsersLink: true, homeUsers: true, homeAudit: true });
deepEqual(operatorVisibility(true, "audit", false, true), { administration: false, accountUsersLink: false, homeUsers: false, homeAudit: false });
console.log("operator-console self-check: all cases passed");
