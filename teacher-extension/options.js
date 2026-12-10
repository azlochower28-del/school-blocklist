const $ = id => document.getElementById(id);

function normalize(raw) {
  let s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  try {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    let host = u.hostname.replace(/^www\./, "").replace(/\.$/, "");
    if (!host || host.length > 253 || !host.includes(".")) return null;
    const labels = host.split(".");
    if (labels.some(x => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))) return null;
    return host;
  } catch { return null; }
}
async function getSites() {
  const {sites=[]} = await chrome.storage.local.get("sites");
  return [...new Set(sites.map(normalize).filter(Boolean))].sort();
}
async function saveSites(sites) {
  const clean = [...new Set(sites.map(normalize).filter(Boolean))].sort();
  await chrome.storage.local.set({sites:clean});
  render(); return clean;
}
function say(message, error=false) {
  $("status").textContent = message;
  $("status").style.color = error ? "#a93226" : "#176b36";
}
async function render() {
  const sites = await getSites(), q = $("filter").value.trim().toLowerCase();
  $("count").textContent = `(${sites.length})`;
  const ul = $("sites"); ul.replaceChildren();
  const shown = sites.filter(s => s.includes(q));
  if (!shown.length) { const li=document.createElement("li"); li.textContent=sites.length?"No matching domains.":"No websites added yet."; ul.appendChild(li); }
  for (const domain of shown) {
    const li=document.createElement("li"), span=document.createElement("span"), btn=document.createElement("button");
    span.textContent=domain; btn.className="danger"; btn.textContent="Remove";
    btn.addEventListener("click",async()=>saveSites((await getSites()).filter(x=>x!==domain)));
    li.append(span,btn); ul.appendChild(li);
  }
}
async function addMany(values) {
  const current=await getSites(), added=[], invalid=[];
  for(const raw of values){if(!String(raw).trim())continue;const domain=normalize(raw);if(!domain)invalid.push(raw.trim());else if(!current.includes(domain)&&!added.includes(domain))added.push(domain);}
  await saveSites([...current,...added]);
  say(`Added ${added.length} domain(s).${invalid.length?` Could not read ${invalid.length} entr${invalid.length===1?"y":"ies"}.`:""}`,invalid.length>0);
}
$("add").addEventListener("click",()=>{const value=$("domain").value;if(!value.trim())return say("Enter a domain first.",true);addMany([value]).then(()=>$("domain").value="");});
$("domain").addEventListener("keydown",e=>{if(e.key==="Enter")$("add").click();});
$("addBulk").addEventListener("click",()=>addMany($("bulk").value.split(/[\s,;]+/)).then(()=>$("bulk").value=""));
$("clearBulk").addEventListener("click",()=>$("bulk").value="");
$("filter").addEventListener("input",render);
$("export").addEventListener("click",async()=>{const sites=await getSites(),payload={updated:new Date().toISOString(),sites};const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="blocklist.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);say(`Exported ${sites.length} domain(s) as blocklist.json.`);});
$("import").addEventListener("click",()=>$("file").click());
$("file").addEventListener("change",async e=>{const file=e.target.files[0];if(!file)return;if(file.size>1024*1024){say("File is too large (maximum 1 MB).",true);e.target.value="";return;}const t=await file.text();let items;try{if(t.trim().startsWith("{")||t.trim().startsWith("[")){const parsed=JSON.parse(t);items=Array.isArray(parsed)?parsed:(Array.isArray(parsed.sites)?parsed.sites:[]);}else items=t.split(/[\s,;]+/);}catch{say("That file is not valid JSON or a domain list.",true);e.target.value="";return;}const valid=items.map(normalize).filter(Boolean);if(!valid.length){say("No valid domains found in that file.",true);e.target.value="";return;}const existing=await getSites();await saveSites([...existing,...valid]);say(`Imported ${valid.length} valid entry/entries.`);e.target.value="";});
$("clearAll").addEventListener("click",async()=>{if(!confirm("Remove every domain from this blocklist?"))return;await saveSites([]);say("Blocklist cleared.");});
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes.sites)render();});
render();

// GitHub publishing: writes blocklist.json using the GitHub Contents API.
const GH_KEYS=["ghOwner","ghRepo","ghBranch","ghPath","ghToken"];
function githubStatus(message,error=false){const el=$("publishStatus");el.textContent=message;el.style.color=error?"#a93226":"#176b36";}
function rawFileUrl(c){return `https://raw.githubusercontent.com/${encodeURIComponent(c.ghOwner)}/${encodeURIComponent(c.ghRepo)}/${encodeURIComponent(c.ghBranch)}/${c.ghPath.split("/").map(encodeURIComponent).join("/")}`;}
async function getGitHubConfig(){const saved=await chrome.storage.local.get(GH_KEYS);return Object.fromEntries(GH_KEYS.map(k=>[k,saved[k]||(k==="ghBranch"?"main":k==="ghPath"?"blocklist.json":"")]));}
async function showGitHubConfig(){const c=await getGitHubConfig();for(const k of GH_KEYS)$(k).value=c[k];$("rawUrl").textContent=c.ghOwner&&c.ghRepo?rawFileUrl(c):"Save your GitHub settings to see the address.";}
$("saveGitHub").addEventListener("click",async()=>{const c=Object.fromEntries(GH_KEYS.map(k=>[k,$(k).value.trim()]));c.ghBranch||="main";c.ghPath||="blocklist.json";if(!c.ghOwner||!c.ghRepo||!c.ghToken)return githubStatus("Enter the GitHub owner, repository, and token.",true);if(!/^[A-Za-z0-9_.-]+$/.test(c.ghRepo)||!/^[A-Za-z0-9_.-]+$/.test(c.ghBranch)||c.ghPath.startsWith("/")||c.ghPath.includes(".."))return githubStatus("Check the repository, branch, and file path.",true);await chrome.storage.local.set(c);$("rawUrl").textContent=rawFileUrl(c);githubStatus("GitHub settings saved in this Chrome profile.");});
$("publish").addEventListener("click",async()=>{const c=Object.fromEntries(GH_KEYS.map(k=>[k,$(k).value.trim()]));c.ghBranch||="main";c.ghPath||="blocklist.json";if(!c.ghOwner||!c.ghRepo||!c.ghToken)return githubStatus("Enter and save your GitHub settings first.",true);if(!/^[A-Za-z0-9_.-]+$/.test(c.ghRepo)||!/^[A-Za-z0-9_.-]+$/.test(c.ghBranch)||c.ghPath.startsWith("/")||c.ghPath.includes(".."))return githubStatus("Check the repository, branch, and file path.",true);const button=$("publish");button.disabled=true;githubStatus("Publishing to GitHub…");try{const sites=await getSites();if(!sites.length)throw new Error("The blocklist is empty. Add at least one domain before publishing.");const apiPath=c.ghPath.split("/").map(encodeURIComponent).join("/");const endpoint=`https://api.github.com/repos/${encodeURIComponent(c.ghOwner)}/${encodeURIComponent(c.ghRepo)}/contents/${apiPath}`;const headers={"Accept":"application/vnd.github+json","Authorization":`Bearer ${c.ghToken}`,"X-GitHub-Api-Version":"2022-11-28"};let sha;const existing=await fetch(`${endpoint}?ref=${encodeURIComponent(c.ghBranch)}`,{headers});if(existing.ok)sha=(await existing.json()).sha;else if(existing.status!==404){const err=await existing.json().catch(()=>({}));throw new Error(err.message||`GitHub read failed (HTTP ${existing.status}).`);}const payload={updated:new Date().toISOString(),sites};const bytes=new TextEncoder().encode(JSON.stringify(payload,null,2));let binary="";for(const b of bytes)binary+=String.fromCharCode(b);const body={message:`Update school blocklist (${sites.length} domains)`,content:btoa(binary),branch:c.ghBranch};if(sha)body.sha=sha;const response=await fetch(endpoint,{method:"PUT",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(body)});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.message||`GitHub publish failed (HTTP ${response.status}).`);await chrome.storage.local.set(Object.fromEntries(GH_KEYS.map(k=>[k,c[k]])));$("rawUrl").textContent=rawFileUrl(c);githubStatus(`Published ${sites.length} domain(s) successfully. Student devices will pick up the change on their next refresh.`);}catch(e){githubStatus(e.message||"Publishing failed.",true);}finally{button.disabled=false;}});
showGitHubConfig();