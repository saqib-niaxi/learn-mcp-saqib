/**
 * Picks which Neon branch a script works on: the practice branch, or the live one with --live.
 * The live one must be asked for by name, so a routine run can never change it by accident.
 */
export function targetDatabase(): string {
	const name = process.argv.includes("--live") ? "LIVE_DATABASE_URL" : "DATABASE_URL";
	const url = process.env[name];
	// A stray letter in front still connects from here, but Hyperdrive refuses it.
	if (!url || !/^postgres(ql)?:\/\//.test(url) || !URL.canParse(url)) {
		throw new Error(`${name} in .dev.vars must be a connection string that starts with postgresql://. See .dev.vars.example.`);
	}
	// Shows which database is about to change, never the password.
	console.log(`${name}: ${new URL(url).hostname}`);
	return url;
}
