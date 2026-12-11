// The three small pages a user sees while connecting Stockroom from Claude or
// ChatGPT. They are plain HTML with a little JavaScript that calls Better
// Auth's own endpoints under /api/auth. Each page passes on the signed OAuth
// query it was opened with (oauth_query), which is how Better Auth knows
// which connection request to continue.

const STYLE = `
  :root { color-scheme: light dark; --bg:#f7f7f5; --card:#fff; --text:#1d1d1b; --muted:#6b6b66; --line:#d9d9d4; --accent:#1f6f4a; }
  @media (prefers-color-scheme: dark) { :root { --bg:#151514; --card:#1e1e1c; --text:#ececea; --muted:#a3a39e; --line:#34342f; --accent:#4fb685; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--text); font: 16px/1.5 system-ui, sans-serif; padding:16px; }
  main { width:100%; max-width:380px; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:28px; }
  h1 { font-size:20px; margin:0 0 4px; } p { color:var(--muted); margin:0 0 20px; }
  label { display:block; font-size:14px; margin:12px 0 4px; }
  input { width:100%; padding:10px 12px; border:1px solid var(--line); border-radius:8px; background:transparent; color:inherit; font:inherit; }
  button { width:100%; margin-top:18px; padding:11px; border:0; border-radius:8px; background:var(--accent); color:#fff; font:inherit; font-weight:600; cursor:pointer; }
  button.secondary { background:transparent; color:var(--text); border:1px solid var(--line); margin-top:10px; }
  .error { color:#c0392b; font-size:14px; min-height:20px; margin-top:12px; }
  .switch { text-align:center; font-size:14px; margin-top:16px; } a { color:var(--accent); }
  ul { list-style:none; padding:0; margin:0; } li button { text-align:left; background:transparent; color:var(--text); border:1px solid var(--line); margin-top:8px; }
`;

// Shared browser code: keep only the signed part of the page's query string,
// exactly as Better Auth's own client does, and post JSON to an auth endpoint.
const SCRIPT = `
  function signedQuery() {
    const params = new URLSearchParams(location.search);
    if (!params.has("sig")) return undefined;
    const names = new Set(params.getAll("ba_param"));
    const out = new URLSearchParams();
    for (const [k, v] of params) if (k === "sig" || k === "ba_param" || names.has(k)) out.append(k, v);
    return out.toString();
  }
  async function post(path, body) {
    const res = await fetch("/api/auth" + path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ ...body, oauth_query: signedQuery() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error_description || "Something went wrong. Please try again.");
    return data;
  }
  function go(data) { if (data && data.url) location.href = data.url; }
  function showError(e) { document.getElementById("error").textContent = e.message; }
`;

function page(title: string, body: string, script: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><main>${body}</main><script>${SCRIPT}${script}</script></body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // The pages must never be framed by another site (clickjacking).
      "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });
}

export function signInPage(): Response {
  return page(
    "Sign in to Stockroom",
    `<h1>Sign in to Stockroom</h1>
     <p id="intro">Sign in to connect Stockroom to your AI assistant.</p>
     <form id="form">
       <div id="name-field" hidden><label for="name">Your name</label><input id="name" autocomplete="name" maxlength="100"></div>
       <label for="email">Email</label><input id="email" type="email" autocomplete="email" required maxlength="254">
       <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required minlength="10" maxlength="128">
       <button id="submit" type="submit">Sign in</button>
       <div id="error" class="error" role="alert"></div>
     </form>
     <div class="switch"><a href="#" id="toggle">New here? Create an account</a></div>`,
    `
    let signingUp = false;
    document.getElementById("toggle").onclick = (e) => {
      e.preventDefault();
      signingUp = !signingUp;
      document.getElementById("name-field").hidden = !signingUp;
      document.getElementById("name").required = signingUp;
      document.getElementById("submit").textContent = signingUp ? "Create account" : "Sign in";
      document.getElementById("toggle").textContent = signingUp ? "Already have an account? Sign in" : "New here? Create an account";
      document.getElementById("password").autocomplete = signingUp ? "new-password" : "current-password";
    };
    document.getElementById("form").onsubmit = async (e) => {
      e.preventDefault();
      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value;
      try {
        const data = signingUp
          ? await post("/sign-up/email", { name: document.getElementById("name").value.trim(), email, password })
          : await post("/sign-in/email", { email, password });
        go(data);
        if (!data.url) document.getElementById("error").textContent = "Signed in. You can close this window and go back to your assistant.";
      } catch (err) { showError(err); }
    };`,
  );
}

export function consentPage(): Response {
  return page(
    "Allow access to Stockroom",
    `<h1>Allow access?</h1>
     <p><strong id="client">An AI assistant</strong> wants to use Stockroom as you in the company you chose.</p>
     <button id="allow">Allow</button>
     <button id="deny" class="secondary">Deny</button>
     <div id="error" class="error" role="alert"></div>`,
    `
    const clientId = new URLSearchParams(location.search).get("client_id") || "";
    try { if (clientId.startsWith("https://")) document.getElementById("client").textContent = new URL(clientId).host; } catch {}
    document.getElementById("allow").onclick = () => post("/oauth2/consent", { accept: true }).then(go).catch(showError);
    document.getElementById("deny").onclick = () => post("/oauth2/consent", { accept: false }).then(go).catch(showError);`,
  );
}

export function selectCompanyPage(): Response {
  return page(
    "Choose a company",
    `<h1>Choose a company</h1>
     <p>Stockroom will only show this company's data in this connection.</p>
     <ul id="list"><li>Loading…</li></ul>
     <div id="error" class="error" role="alert"></div>`,
    `
    (async () => {
      try {
        const res = await fetch("/api/auth/organization/list", { credentials: "same-origin", headers: { accept: "application/json" } });
        if (!res.ok) throw new Error("Please sign in again.");
        const orgs = await res.json();
        const list = document.getElementById("list");
        list.textContent = "";
        for (const org of orgs) {
          const li = document.createElement("li");
          const b = document.createElement("button");
          b.textContent = org.name;
          b.onclick = async () => {
            try {
              await post("/organization/set-active", { organizationId: org.id });
              go(await post("/oauth2/continue", { postLogin: true }));
            } catch (err) { showError(err); }
          };
          li.appendChild(b);
          list.appendChild(li);
        }
      } catch (err) { showError(err); }
    })();`,
  );
}

export function acceptInvitationPage(): Response {
  return page(
    "Stockroom company invitation",
    `<h1>Join a company</h1>
     <p>Sign in with the verified email address named in your invitation.</p>
     <form id="invitation-form">
       <label for="email">Email</label><input id="email" type="email" autocomplete="username" required maxlength="254">
       <label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required maxlength="128">
       <button id="submit" type="submit">Sign in and accept</button>
     </form>
     <div id="error" class="error" role="alert"></div>
     <p id="result" role="status" hidden></p>`,
    `
    const invitationId = new URLSearchParams(location.hash.slice(1)).get("invitation");
    const form = document.getElementById("invitation-form");
    const submit = document.getElementById("submit");
    if (!invitationId) {
      form.hidden = true;
      showError(new Error("Open the full invitation link from your company admin."));
    }
    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      document.getElementById("error").textContent = "";
      try {
        await post("/sign-in/email", {
          email: document.getElementById("email").value.trim(),
          password: document.getElementById("password").value,
        });
        await post("/organization/accept-invitation", { invitationId });
        form.reset();
        form.hidden = true;
        const result = document.getElementById("result");
        result.textContent = "Invitation accepted. Reconnect Stockroom in your assistant and choose the company.";
        result.hidden = false;
        history.replaceState(null, "", location.pathname);
      } catch (error) { showError(error); }
      finally { submit.disabled = false; }
    };`,
  );
}
