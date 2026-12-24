/** The stylesheet and the browser script for the sign-in pages, served at /auth.css and /auth.js. */

export const AUTH_CSS = `
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { margin: 0; display: grid; place-items: center; min-height: 100vh; }
main { width: min(24rem, calc(100vw - 2rem)); padding: 1rem 0; }
h1 { font-size: 1.4rem; }
label { display: block; margin: 0.75rem 0; }
input { box-sizing: border-box; width: 100%; padding: 0.6rem; font: inherit; margin-top: 0.25rem; }
button { padding: 0.6rem 1rem; font: inherit; cursor: pointer; margin: 0.25rem 0.5rem 0.25rem 0; }
code { overflow-wrap: anywhere; }
#error { color: light-dark(#b00020, #ff8a80); }
`;

/**
 * Better Auth adds a signed copy of the app's request to each page's address. We send it back
 * unchanged as oauth_query, so the server can check that nobody edited it and carry on from there.
 */
export const AUTH_JS = `
const oauthQuery = location.search.slice(1);
const errorLine = document.getElementById("error");

async function post(path, body) {
  const response = await fetch("/api/auth" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.error_description || (response.status === 429
      ? "Too many tries. Wait a little, then try again."
      : "Something went wrong. Go back to your AI app and connect again."));
  }
  return data;
}

async function run(action) {
  const buttons = document.querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  errorLine.textContent = "";
  try {
    const next = await action();
    if (next.url) location.assign(next.url);
    else {
      errorLine.style.color = "green";
      errorLine.textContent = "You are signed in. Go back to your AI app and connect again.";
    }
  } catch (error) {
    errorLine.textContent = error.message;
    buttons.forEach((b) => (b.disabled = false));
  }
}

for (const form of document.querySelectorAll("form[data-path]")) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    run(() => post(form.dataset.path, { ...fields, oauth_query: oauthQuery }));
  });
}
for (const button of document.querySelectorAll("button[data-company]")) {
  button.addEventListener("click", () => run(async () => {
    await post("/organization/set-active", { organizationId: button.dataset.company });
    return post("/oauth2/continue", { postLogin: true, oauth_query: oauthQuery });
  }));
}
for (const button of document.querySelectorAll("button[data-accept]")) {
  button.addEventListener("click", () => run(() =>
    post("/oauth2/consent", { accept: button.dataset.accept === "yes", oauth_query: oauthQuery })));
}
`;
