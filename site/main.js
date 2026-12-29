// Accounts are a username plus a passkey. The recovery code is the account's password.
// EMAIL_DOMAIN must match supabase/sm_schema.sql, which explains why it exists.
const EMAIL_DOMAIN = "players.slowmarch.invalid";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 characters, no I, O, 0 or 1

const $ = (id) => document.getElementById(id);
const views = document.querySelectorAll("main > section, main > nav");
let db = null;
let player = null;      // The signed-in player's sm_profiles row
let pendingCode = null; // A recovery code the player hasn't confirmed saving

// Shows the one view that fits. Nothing past sign-in is reachable while signed out.
function render() {
  let view = $("sign-in-view");
  if (pendingCode) {
    view = $("code-view");
  } else if (player) {
    const route = location.hash.replace(/^#\/?/, "");
    view = [...views].find((v) => v.dataset.route === route) ?? $("menu-view");
  }
  for (const v of views) v.hidden = v !== view;
  $("back").hidden = !view.dataset.route;
  $("new-code").textContent = pendingCode ? pendingCode.match(/.{5}/g).join("-") : "";
  $("username").textContent = player?.username ?? "";
  $("joined").textContent = player ? new Date(player.created_at).toLocaleDateString() : "";
  if (view.id === "account-view") run(showPasskeys);
}

function go(route) {
  history.replaceState(null, "", `#/${route}`);
  render();
}

function say(text, isError = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", isError);
}

function explain(error) {
  switch (error.code) {
    case "user_already_exists":
    case "email_exists": return "That username is taken.";
    case "invalid_credentials": return "That username and recovery code don't match.";
    case "webauthn_credential_not_found": return "That passkey doesn't belong to an account here.";
    case "over_request_rate_limit": return "Too many attempts. Wait a few minutes and try again.";
  }
  const name = error.cause?.name ?? error.name;
  if (name === "NotAllowedError") return "The passkey prompt was cancelled or timed out.";
  if (name === "SecurityError") return "Passkeys only work on skyhoffert.com. Use a recovery code here.";
  return error.message || "Something went wrong.";
}

// Supabase reports failures in the result instead of throwing.
async function must(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

// Runs a handler with every button disabled, so nothing can be submitted twice.
async function run(action) {
  const buttons = [...document.querySelectorAll("button")];
  buttons.forEach((b) => { b.disabled = true; });
  say("");
  try {
    await action();
  } catch (error) {
    console.error(error);
    say(explain(error), true);
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

function emailFor(username) {
  return `${username.trim().toLowerCase()}@${EMAIL_DOMAIN}`;
}

function makeCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(20)); // 5 bits each: 100 bits
  return Array.from(bytes, (b) => CODE_ALPHABET[b % 32]).join("");
}

async function loadPlayer() {
  const { session } = await must(db.auth.getSession());
  player = session && await must(
    db.from("sm_profiles").select("username, created_at").eq("id", session.user.id).maybeSingle());
  if (session && !player) await db.auth.signOut({ scope: "local" }); // Deleted from another device
}

async function showPasskeys() {
  const passkeys = await must(db.auth.passkey.list());
  $("passkey-count").textContent = passkeys.length;
  $("no-passkey-hint").hidden = passkeys.length > 0;
}

async function signOut() {
  await must(db.auth.signOut({ scope: "local" }));
  player = null;
  go("");
}

$("sign-up-form").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const code = makeCode();
    const { session } = await must(
      db.auth.signUp({ email: emailFor($("sign-up-username").value), password: code }));
    if (!session) throw new Error("Sign-up is misconfigured: turn off \"Confirm email\" in Supabase.");
    pendingCode = code;
    $("sign-up-form").reset();
    render();
    await loadPlayer();
  });
});

$("recovery-form").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const password = $("recovery-code").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    await must(db.auth.signInWithPassword({ email: emailFor($("recovery-username").value), password }));
    $("recovery-form").reset();
    await loadPlayer();
    render();
  });
});

$("passkey-sign-in-btn").addEventListener("click", () => run(async () => {
  await must(db.auth.signInWithPasskey());
  await loadPlayer();
  render();
}));

$("copy-code-btn").addEventListener("click", () => run(async () => {
  await navigator.clipboard.writeText($("new-code").textContent);
  say("Copied.");
}));

$("code-saved-btn").addEventListener("click", () => {
  pendingCode = null;
  say("");
  go("account"); // Where a new player adds their passkey
});

$("add-passkey-btn").addEventListener("click", () => run(async () => {
  await must(db.auth.registerPasskey());
  await showPasskeys();
  say("Passkey added.");
}));

$("new-code-btn").addEventListener("click", () => run(async () => {
  if (!confirm("Your old recovery code will stop working. Continue?")) return;
  const code = makeCode();
  await must(db.auth.updateUser({ password: code }));
  pendingCode = code;
  render();
}));

$("sign-out-btn").addEventListener("click", () => run(signOut));
$("menu-sign-out-btn").addEventListener("click", () => run(signOut));

$("delete-btn").addEventListener("click", () => run(async () => {
  if (!confirm("Permanently delete your account and everything in it?")) return;
  await must(db.rpc("sm_delete_account"));
  await signOut();
  say("Account deleted. You can also remove the passkey from your device.");
}));

window.addEventListener("hashchange", () => {
  say("");
  render();
});

db = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    experimental: { passkey: true },
    detectSessionInUrl: false,
    // Exam Review uses the same project on the same domain. The default key would sign it in too.
    // gate.js checks this key.
    storageKey: "slowmarch-auth",
  },
});

// Signed out in another tab, or the session expired.
db.auth.onAuthStateChange((event) => {
  if (event !== "SIGNED_OUT") return;
  player = null;
  render();
});

// Reveal the page once, complete: who's signed in, the fonts, and the map image.
Promise.allSettled([
  run(loadPlayer),
  document.fonts.load('1em "League Gothic"'),
  document.fonts.load('1em "Libre Franklin"'),
  new Promise((resolve) => window.addEventListener("load", resolve)),
]).then(() => {
  render();
  $("loading").hidden = true;
});
