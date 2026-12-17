type EmailPipeline = { send(message: { to: string; subject: string; text: string; html?: string }, source: string): Promise<void> };

type OrganizationOptions = { baseURL: string; teamsEnabled?: boolean; organizationProfileRegistered?: boolean; organizationPluginConfig?: Record<string, unknown> };

export function buildOrganizationPluginOptions(
	options: OrganizationOptions,
	emailPipeline: EmailPipeline | null,
): Record<string, unknown> {
	const merged: Record<string, unknown> = {
		...(options.teamsEnabled ? { teams: { enabled: true } } : {}),
		...(options.organizationPluginConfig ?? {}),
	};
	if (options.organizationProfileRegistered && emailPipeline) {
		merged.requireEmailVerificationOnInvitation = true;
		merged.sendInvitationEmail = async ({
			id,
			email,
			organization: tenant,
		}: {
			id: string;
			email: string;
			organization: { name: string };
		}) => {
			const link = new URL("/auth/accept-invitation", options.baseURL);
			link.searchParams.set("invitationId", id);
			await emailPipeline.send(
				{
					to: email,
					subject: "Organization invitation",
					text: `You have been invited to join ${tenant.name}. Open ${link} to accept using your verified account.`,
				},
				"system",
			);
		};
	}
	return merged;
}

