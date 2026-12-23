/** Small helpers for the three sign-in pages. */

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Makes any text safe to place inside HTML. App names and company names come from strangers. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

const SECURITY_HEADERS = {
	// Only our own script and stylesheet may run, and no other site may show these pages in a frame.
	"content-security-policy":
		"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"cache-control": "no-store",
};

/** `body` must already be safe HTML: pass every outside value through escapeHtml first. */
export function htmlPage(title: string, body: string, status = 200): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/auth.css">
<script src="/auth.js" defer></script>
</head>
<body><main><h1>${escapeHtml(title)}</h1>
${body}
<p id="error" role="alert"></p>
</main></body>
</html>`;
	return new Response(html, { status, headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8" } });
}

export function staticFile(body: string, contentType: string): Response {
	return new Response(body, {
		headers: { "content-type": `${contentType}; charset=utf-8`, "x-content-type-options": "nosniff", "cache-control": "no-cache" },
	});
}
