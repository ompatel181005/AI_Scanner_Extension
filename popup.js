async function initPopup() {
  const status = document.getElementById("status");
  const urlEl = document.getElementById("url");
  const aiInfo = document.getElementById("aiInfo");
  const autoOpen = document.getElementById("autoOpen");
  const scanBtn = document.getElementById("scan");
  const copyBtn = document.getElementById("copyUrl");
  const openViewerBtn = document.getElementById("openViewer");

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  urlEl.textContent = tab?.url || "(unknown)";

  // Check AI key presence
  try {
    const { geminiApiKey, geminiModel } = await chrome.storage.local.get(["geminiApiKey", "geminiModel"]);
    const modelText = geminiModel || "gemini-2.5-flash";
    aiInfo.textContent = geminiApiKey ? `AI: Configured (${modelText})` : "AI: Not configured (set key in viewer)";
  } catch {
    aiInfo.textContent = "AI: Unknown";
  }

  scanBtn.onclick = async () => {
    try {
      scanBtn.disabled = true;
      status.textContent = "Resolving PDF URL...";
      const response = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "PROCESS_PDF", url: tab.url }, (resp) => resolve(resp));
      });
      if (!response || response.error) {
        status.textContent = "PDF scan failed.";
        scanBtn.disabled = false;
        return;
      }

      const pdfUrl = response.pdfUrl || tab.url;
      status.textContent = autoOpen.checked ? "Opening viewer..." : "Resolved. Use Open Viewer.";
      if (autoOpen.checked) {
        chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") }, (newTab) => {
          chrome.tabs.onUpdated.addListener(function listener(tabId, info) {
            if (tabId === newTab.id && info.status === "complete") {
              chrome.tabs.onUpdated.removeListener(listener);
              chrome.tabs.sendMessage(newTab.id, { type: "LOAD_RESULTS", pdfUrl, results: response.results || [] });
              scanBtn.disabled = false;
            }
          });
        });
      }
    } catch (e) {
      status.textContent = "Extension error.";
      scanBtn.disabled = false;
    }
  };

  copyBtn.onclick = async () => {
    status.textContent = "Resolving PDF URL...";
    const response = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "PROCESS_PDF", url: tab.url }, (resp) => resolve(resp));
    });
    const pdfUrl = response?.pdfUrl || tab.url;
    try {
      await navigator.clipboard.writeText(pdfUrl);
      status.textContent = "Copied PDF URL to clipboard.";
    } catch {
      status.textContent = pdfUrl;
    }
  };

  openViewerBtn.onclick = async () => {
    status.textContent = "Opening viewer...";
    const response = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "PROCESS_PDF", url: tab.url }, (resp) => resolve(resp));
    });
    const pdfUrl = response?.pdfUrl || tab.url;
    chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") }, (newTab) => {
      chrome.tabs.onUpdated.addListener(function listener(tabId, info) {
        if (tabId === newTab.id && info.status === "complete") {
          chrome.tabs.onUpdated.removeListener(listener);
          chrome.tabs.sendMessage(newTab.id, { type: "LOAD_RESULTS", pdfUrl, results: response?.results || [] });
        }
      });
    });
  };
}

initPopup();
