import type { AuthInfo } from "@modelcontextprotocol/server";
import type { Role } from "./auth/companies.ts";

/**
 * Who is making this request. Built in index.ts from the VERIFIED token and the membership
 * table, then handed to every tool and resource. No tool takes a user or company ID as input,
 * because the model fills in tool inputs and the model can be wrong or be tricked.
 */
export interface Caller {
	userId: string;
	orgId: string;
	role: Role;
}

/** Packs the caller into the SDK's own field for verified sign-in details. */
export function toAuthInfo(caller: Caller, token: { value: string; clientId: string; scopes: string[] }): AuthInfo {
	return { token: token.value, clientId: token.clientId, scopes: token.scopes, extra: { caller } };
}

/** Reads the caller back. Throws if it is missing, so a wiring mistake can never mean "everyone". */
export function callerFrom(authInfo: AuthInfo | undefined): Caller {
	const caller = authInfo?.extra?.caller as Caller | undefined;
	if (!caller?.userId || !caller.orgId || !caller.role) throw new Error("This request has no verified caller.");
	return caller;
}
