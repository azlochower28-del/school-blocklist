const $ = (id) => document.getElementById(id);
const UNLOCK_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 60;

/* ---------- password hashing (PBKDF2-SHA256, random salt) ---------- */

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));

async function hashPassword(password, saltHex) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 200000, hash: "SHA-256" }, key, 256);
  return { salt: toHex(salt), hash: toHex(bits) };
}

async function verifyPassword(password) {
  const { pw } = await chrome.storage.local.get("pw");
  if (!pw) return false;
  return (await hashPassword(password, pw.salt)).hash === pw.hash;
}

async function savePassword(password) {
  await chrome.storage.local.set({ pw: await hashPassword(password) });
}

/* ---------- unlock state ---------- */

async function isUnlocked() {
  const { unlockedUntil = 0 } = await chrome.storage.session.get("unlockedUntil");
  return Date.now() < unlockedUntil;
}
const unlock = () => chrome.storage.session.set({ unlockedUntil: Date.now() + UNLOCK_MINUTES * 60 * 1000 });
const lock = () => chrome.storage.session.remove("unlockedUntil");

async function requireUnlocked() {
  if (await isUnlocked()) return true;
  await showView();
  return false;
}

/* ---------- views ---------- */

async function getManaged() {
  try { return await chrome.storage.managed.get(["blocklistUrl", "refreshMinutes"]); } catch (e) { return {}; }
}

async function renderStatus() {
  const { sites = [], lastSync = 0, lastError = "", blocklistUrl = "" } =
    await chrome.storage.local.get(["sites", "lastSync", "lastError", "blocklistUrl"]);
  const managed = await getManaged();
  const url = managed.blocklistUrl || blocklistUrl;

  let info = `${sites.length} sites blocked. `;
  if (!url) info += "Using the bundled or imported list (no blocklist address set). ";
  else if (lastSync) info += `Last synced ${new Date(lastSync).toLocaleString()}. `;
  else info += "Not synced yet. ";
  if (lastError) info += `Last sync error: ${lastError}`;
  $("syncInfo").textContent = info;

  $("listSummary").textContent = `Blocked sites (${sites.length})`;
  $("list").innerHTML = "";
  sites.forEach((s) => {
    const li = document.createElement("li");
    li.textContent = s;
    $("list").appendChild(li);
  });
}

async function showView() {
  ["managed", "setup", "login", "status", "panel"].forEach((id) => $(id).classList.add("hidden"));

  const managed = await getManaged();
  if (managed.blocklistUrl) { // controlled by school policy: read-only
    $("managed").classList.remove("hidden");
    $("status").classList.remove("hidden");
    await renderStatus();
    return;
  }

  const { pw } = await chrome.storage.local.get("pw");
  if (!pw) { $("setup").classList.remove("hidden"); return; }
  if (!(await isUnlocked())) { $("login").classList.remove("hidden"); $("loginPw").focus(); return; }

  $("panel").classList.remove("hidden");
  $("status").classList.remove("hidden");
  const { enabled = true, blocklistUrl = "", refreshMinutes = 15 } =
    await chrome.storage.local.get(["enabled", "blocklistUrl", "refreshMinutes"]);
  $("enabled").checked = enabled;
  $("url").value = blocklistUrl;
  $("mins").value = refreshMinutes;
  await renderStatus();
}

/* ---------- setup / login ---------- */

$("setupBtn").addEventListener("click", async () => {
  const a = $("setupPw").value, b = $("setupPw2").value;
  if (a.length < 6) { $("setupMsg").textContent = "Password must be at least 6 characters."; return; }
  if (a !== b) { $("setupMsg").textContent = "Passwords don't match."; return; }
  await savePassword(a);
  await unlock();
  showView();
});

async function attemptLogin() {
  const { attempts = 0, lockedUntil = 0 } = await chrome.storage.session.get(["attempts", "lockedUntil"]);
  if (Date.now() < lockedUntil) {
    $("loginMsg").textContent = `Too many attempts. Try again in ${Math.ceil((lockedUntil - Date.now()) / 1000)}s.`;
    return;
  }
  if (await verifyPassword($("loginPw").value)) {
    await chrome.storage.session.remove(["attempts", "lockedUntil"]);
    $("loginPw").value = "";
    $("loginMsg").textContent = "";
    await unlock();
    showView();
  } else if (attempts + 1 >= MAX_ATTEMPTS) {
    await chrome.storage.session.set({ attempts: 0, lockedUntil: Date.now() + LOCKOUT_SECONDS * 1000 });
    $("loginMsg").textContent = `Too many attempts. Locked for ${LOCKOUT_SECONDS}s.`;
  } else {
    await chrome.storage.session.set({ attempts: attempts + 1 });
    $("loginMsg").textContent = "Incorrect password.";
  }
}
$("loginBtn").addEventListener("click", attemptLogin);
$("loginPw").addEventListener("keydown", (e) => { if (e.key === "Enter") attemptLogin(); });
$("lock").addEventListener("click", async () => { await lock(); showView(); });

/* ---------- settings ---------- */

$("enabled").addEventListener("change", async () => {
  if (!(await requireUnlocked())) return;
  chrome.storage.local.set({ enabled: $("enabled").checked });
});

$("saveSource").addEventListener("click", async () => {
  if (!(await requireUnlocked())) return;
  const msg = $("sourceMsg");
  msg.style.color = "#c0392b";
  const url = $("url").value.trim();
  const mins = parseInt($("mins").value, 10);
  if (url && !/^https:\/\//i.test(url)) { msg.textContent = "The address must start with https://"; return; }
  if (!(mins >= 1)) { msg.textContent = "Refresh interval must be at least 1 minute."; return; }
  await chrome.storage.local.set({ blocklistUrl: url, refreshMinutes: mins });
  msg.style.color = "#27ae60";
  msg.textContent = url ? "Saved. Syncing..." : "Saved.";
  setTimeout(renderStatus, 1500);
});

$("syncNow").addEventListener("click", async () => {
  if (!(await requireUnlocked())) return;
  const msg = $("sourceMsg");
  msg.style.color = "#c0392b";
  msg.textContent = "Syncing...";
  const result = await chrome.runtime.sendMessage({ type: "refresh" });
  if (result && result.skipped) msg.textContent = "No blocklist address is set.";
  else if (result && result.ok) { msg.style.color = "#27ae60"; msg.textContent = "Synced."; }
  else msg.textContent = "Sync failed: " + ((result && result.error) || "unknown error");
  renderStatus();
});

/* ---------- import from file ---------- */

function normalize(raw) {
  let s = String(raw).trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  s = s.split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}

function parseDomains(text) {
  const t = text.trim();
  if (t.startsWith("<")) return [];
  let items = [];
  if (t.startsWith("[") || t.startsWith("{")) {
    try {
      const data = JSON.parse(t);
      items = Array.isArray(data) ? data : Array.isArray(data.sites) ? data.sites : [];
    } catch (e) { return []; }
  } else {
    items = t.split(/[\s,;]+/);
  }
  const out = new Set();
  for (const item of items) {
    if (typeof item !== "string") continue;
    const d = normalize(item);
    if (d) out.add(d);
  }
  return [...out];
}

$("importBtn").addEventListener("click", async () => {
  if (!(await requireUnlocked())) return;
  const msg = $("importMsg");
  msg.style.color = "#c0392b";
  const file = $("importFile").files[0];
  if (!file) { msg.textContent = "Choose a file first."; return; }
  if (file.size > 1024 * 1024) { msg.textContent = "File is too large (max 1 MB)."; return; }
  const domains = parseDomains(await file.text());
  if (!domains.length) { msg.textContent = "No valid domains found in that file."; return; }
  await chrome.storage.local.set({ sites: domains });
  $("importFile").value = "";
  msg.style.color = "#27ae60";
  msg.textContent = `Imported ${domains.length} sites.`;
  renderStatus();
});

/* ---------- change password ---------- */

$("changePw").addEventListener("click", async () => {
  if (!(await requireUnlocked())) return;
  const msg = $("pwMsg");
  msg.style.color = "#c0392b";
  if (!(await verifyPassword($("curPw").value))) { msg.textContent = "Current password is incorrect."; return; }
  if ($("newPw").value.length < 6) { msg.textContent = "New password must be at least 6 characters."; return; }
  await savePassword($("newPw").value);
  $("curPw").value = ""; $("newPw").value = "";
  msg.style.color = "#27ae60";
  msg.textContent = "Password changed.";
});

showView();