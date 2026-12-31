/**
 * Set the Better Auth `premium` flag on an EmDash user (`users.data` JSON).
 *
 * Documented integration point for payment webhooks (#22): any billing provider
 * (Stripe plugin, Paystack handler, …) can call this so `betterAuthAccess` and
 * the admin Users UI stay in sync.
 */
import type { Kysely } from "kysely";

import { mergeAdditionalData, parseAdditionalData } from "./additional-data.js";

type UsersDB = { users: Record<string, unknown> };

export async function setUserPremium(
	db: Kysely<UsersDB>,
	userId: string,
	premium: boolean,
): Promise<void> {
	const row = await db
		.selectFrom("users")
		.select(["id", "data"])
		.where("id", "=", userId)
		.executeTakeFirst();
	if (!row) return;
	const data = parseAdditionalData(row.data as string | null);
	if (data.premium === premium) return;
	const next = mergeAdditionalData(row.data as string | null, { premium });
	await db
		.updateTable("users")
		.set({ data: next, updated_at: new Date().toISOString() })
		.where("id", "=", userId)
		.execute();
}