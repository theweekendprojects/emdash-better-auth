import * as React from "react";
import { authClient } from "../client.js";
import { shouldShowAdminRoleHelp } from "../admin-role-help.js";

/** Explain a confirmed Better Auth permission denial without changing roles. */
export function AdminRoleHelp({ enabled }: { enabled: boolean }) {
	const { data: session } = authClient.useSession();
	const userId = session?.user?.id;
	const role = session?.user?.role;
	const [denied, setDenied] = React.useState(false);
	React.useEffect(() => {
		let active = true;
		setDenied(false);
		if (!enabled || !userId) return () => { active = false; };
		void authClient.admin.hasPermission({ permissions: { user: ["list"] } }).then(({ data, error }) => {
			if (active) setDenied(shouldShowAdminRoleHelp(enabled, true, data, error));
		}).catch(() => { if (active) setDenied(false); });
		return () => { active = false; };
	}, [enabled, userId, role]);
	if (!denied) return null;
	return (
		<div role="status" className="mb-4 rounded-2xl border border-default bg-surface p-4 text-sm text-foreground">
			<p>Your Better Auth account cannot list users, even though your EmDash account can open this page.</p>
			<p>Ask another Better Auth administrator to grant your account the admin role, then refresh. If none can, contact your site operator.</p>
			<a href="https://github.com/theweekendprojects/emdash-better-auth#better-auth-user-management-roles">Read about administrator roles</a>
		</div>
	);
}
