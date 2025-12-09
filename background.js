// background.js (MV3 module)

// Note: Avoid using PDF.js inside the MV3 service worker
// due to worker restrictions. We'll resolve the real PDF URL here
// and let the viewer page handle parsing and rendering.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== "PROCESS_PDF") return;

  (async () => {
    try {
      // Resolve Chrome/Edge built-in PDF viewer URLs to the actual PDF source
      let targetUrl = msg.url;
      try {
        const u = new URL(msg.url);
        const isChromeViewer = u.protocol === "chrome-extension:";
        const isEdgeViewer = u.protocol === "edge:" && u.hostname === "pdf";

        if (isChromeViewer || isEdgeViewer) {
          // Common param names used by viewers: src, file
          const srcParam = u.searchParams.get("src") || u.searchParams.get("file");
          if (srcParam) {
            targetUrl = decodeURIComponent(srcParam);
          }
        }
      } catch (_) {
        // If URL parsing fails, fall back to original
      }

      // Return the resolved PDF URL; parsing happens in viewer
      sendResponse({ pdfUrl: targetUrl });
    } catch (err) {
      console.error(err);
      sendResponse({ error: err.toString() });
    }
  })();

  return true; // keep message channel open for async
});
