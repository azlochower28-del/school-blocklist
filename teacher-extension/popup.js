document.getElementById("open").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.getElementById("export").addEventListener("click", async () => {
  const {sites=[]} = await chrome.storage.local.get("sites");
  const blob = new Blob([JSON.stringify({updated:new Date().toISOString(), sites}, null, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "blocklist.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.getElementById("monitor").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://school-blocklist.onrender.com/" });
  window.close();
});
