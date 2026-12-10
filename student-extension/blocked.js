const site = new URLSearchParams(location.search).get("site") || "This site";
document.getElementById("site").textContent = site;