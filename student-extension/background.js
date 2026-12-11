const DEFAULT_REFRESH_MINUTES = 15;
const ALARM = "refresh-blocklist";

/* ---------- parsing ---------- */
function normalize(raw) {
  let s = String(raw).trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  s = s.split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}
function parseList(text) {
  const t = text.trim();
  if (t.startsWith("<")) return [];
  let items = [];
  if (t.startsWith("[") || t.startsWith("{")) {
    try { const data = JSON.parse(t); items = Array.isArray(data) ? data : Array.isArray(data.sites) ? data.sites : []; }
    catch (e) { return []; }
  } else items = t.split(/[\s,;]+/);
  const out = new Set();
  for (const item of items) { if (typeof item !== "string") continue; const d = normalize(item); if (d) out.add(d); }
  return [...out];
}
/* ---------- configuration ---------- */
async function getConfig() {
  let managed = {};
  try { managed = await chrome.storage.managed.get(["blocklistUrl", "refreshMinutes"]); } catch (e) {}
  const local = await chrome.storage.local.get(["blocklistUrl", "refreshMinutes", "enabled"]);
  return { url: managed.blocklistUrl || local.blocklistUrl || "", refreshMinutes: managed.refreshMinutes || local.refreshMinutes || DEFAULT_REFRESH_MINUTES, enabled: local.enabled !== false };
}
/* ---------- blocking rules ---------- */
async function syncRules() {
  const { enabled } = await getConfig();
  const { sites = [] } = await chrome.storage.local.get("sites");
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map(r => r.id);
  const addRules = enabled ? sites.map((domain, i) => ({
    id:i+1,priority:1,action:{type:"redirect",redirect:{extensionPath:"/blocked.html?site="+encodeURIComponent(domain)}},
    condition:{urlFilter:"||"+domain+"^",resourceTypes:["main_frame"]}
  })) : [];
  await chrome.declarativeNetRequest.updateDynamicRules({removeRuleIds,addRules});
}
/* ---------- downloading the blocklist ---------- */
async function refreshList() {
  const { url } = await getConfig();
  if (!url) return {ok:true,skipped:true};
  try {
    const res=await fetch(url,{cache:"no-store"}); if(!res.ok) throw new Error("HTTP "+res.status);
    const sites=parseList(await res.text()); if(!sites.length) throw new Error("The file had no valid domains");
    await chrome.storage.local.set({sites,lastSync:Date.now(),lastError:""}); return {ok:true};
  } catch(e) { const error=String((e&&e.message)||e); await chrome.storage.local.set({lastError:error}); return {ok:false,error}; }
}
async function loadBundledDefault() {
  const {sites}=await chrome.storage.local.get("sites"); if(sites&&sites.length)return;
  try { const res=await fetch(chrome.runtime.getURL("default-blocklist.json")); const list=parseList(await res.text()); if(list.length)await chrome.storage.local.set({sites:list}); } catch(e){}
}
async function scheduleRefresh() { const {refreshMinutes}=await getConfig(); await chrome.alarms.create(ALARM,{periodInMinutes:refreshMinutes}); }
async function start() { await loadBundledDefault(); await syncRules(); await scheduleRefresh(); await refreshList(); }
chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM)refreshList()});
chrome.storage.onChanged.addListener((changes,area)=>{
 if(area==="managed"||(area==="local"&&(changes.blocklistUrl||changes.refreshMinutes)))scheduleRefresh().then(refreshList);
 if(area==="local"&&(changes.sites||changes.enabled))syncRules();
});
chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
 if(sender.id!==chrome.runtime.id)return;
 if(msg&&msg.type==="refresh"){refreshList().then(sendResponse);return true;}
});
