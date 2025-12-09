// viewer.js (module)

import * as pdfjsLib from "./pdfjs/pdf.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
  chrome.runtime.getURL("pdfjs/pdf.worker.mjs");

let results = [];
let pdfUrl = null;
let pdfDoc = null;
let observer = null;
let usedFallback = false;
let aiErrorText = "";

// Receive results + original PDF URL from the popup/background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "LOAD_RESULTS") {
    results = msg.results || [];
    pdfUrl = msg.pdfUrl;
    init();
  }
});

function normalize(str) {
  return (str || "")
    .toLowerCase()
    .replace(/[,]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getTokens(result) {
  const tokens = [];

  if (result.value_label) {
    result.value_label
      .split(/\s+/)
      .filter(w => w.length > 3)
      .slice(0, 3)
      .forEach(w => tokens.push(normalize(w)));
  }

  if (result.value) {
    tokens.push(normalize(String(result.value)));
  }

  if (result.time_period) {
    tokens.push(normalize(String(result.time_period)));
  }

  return [...new Set(tokens.filter(Boolean))];
}

async function init() {
  const loadingTask = pdfjsLib.getDocument(pdfUrl);
  pdfDoc = await loadingTask.promise;

  // Initialize API key UI
  setupApiKeyUi();
  setProgress("Loaded PDF. Extracting text...");

  // If results not provided, compute locally
  if (!results || results.length === 0) {
    const pages = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const text = textContent.items.map(i => i.str).join(" ");
      pages.push({ page: p, text });
    }
    const relevantPages = filterRelevantPages(pages);
    setProgress(`Found ${relevantPages.length} relevant pages. Calling AI...`);
    try {
      const aiResults = await retryCallGemini(relevantPages, 3);
      results = Array.isArray(aiResults) && aiResults.length ? aiResults : [];
      if (!results.length) {
        usedFallback = true;
        results = await fakeAI(relevantPages);
      }
    } catch (e) {
      console.warn("Gemini call failed:", e);
      aiErrorText = e.message || String(e);
      usedFallback = true;
      results = await fakeAI(relevantPages);
    }
  }

  showResults();
  updateAiStatus();
  setProgress("Rendering pages...");
  renderSummary();

  const container = document.getElementById("pdfContainer");

  // Create page placeholders
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const pageDiv = document.createElement("div");
    pageDiv.id = `page-${p}`;
    pageDiv.setAttribute("data-page", String(p));
    pageDiv.style.minHeight = "600px";
    pageDiv.style.margin = "16px 0";
    pageDiv.innerHTML = `<div class="page-skeleton">Loading page ${p}...</div>`;
    container.appendChild(pageDiv);
  }

  // Lazy render with IntersectionObserver
  observer = new IntersectionObserver(async (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const el = entry.target;
      const pageNum = parseInt(el.getAttribute("data-page"), 10);
      observer.unobserve(el);
      await renderPage(pageNum, el).catch(() => {});
    }
  }, { root: null, rootMargin: "200px", threshold: 0.01 });

  const pagesEls = Array.from(container.querySelectorAll('[data-page]'));
  pagesEls.forEach(el => observer.observe(el));
  setProgress("Pages will render as you scroll.");
}

async function renderPage(p, pageDiv) {
  const page = await pdfDoc.getPage(p);
  const viewport = page.getViewport({ scale: 1.15 });

  // Clear skeleton
  pageDiv.innerHTML = "";

  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  pageDiv.appendChild(canvas);

  await page.render({
    canvasContext: canvas.getContext("2d"),
    viewport
  }).promise;

  const textLayerDiv = document.createElement("div");
  textLayerDiv.className = "textLayer";
  pageDiv.appendChild(textLayerDiv);

  const textContent = await page.getTextContent();

  await pdfjsLib.renderTextLayer({
    textContent,
    container: textLayerDiv,
    viewport,
    textDivs: []
  });
}

function filterRelevantPages(pages) {
  const re = /(scope|ghg|co2e|tco2e|emission)/i;
  return pages.filter(p => re.test(p.text));
}

async function fakeAI(relevantPages) {
  if (relevantPages.length === 0) return [];
  return [
    {
      page: relevantPages[0].page,
      value_label: "Direct GHG emissions (Scope 1)",
      time_period: "2023",
      value: "144,017",
      source_type: "TABLE",
      snippet: "Fake test result from stub",
      match_text: "Direct GHG emissions"
    }
  ];
}

async function callGemini(relevantPages) {
  // Select top relevant pages and cap context length
  const top = selectTopRelevant(relevantPages, 6);
  const context = top.map(p => `Page ${p.page}: ${truncate(p.text, 3000)}`).join("\n\n");
  const instructions = `Extract Direct GHG emissions (Scope 1) value and its time period. Respond ONLY as a JSON array of objects with fields: page, value_label, time_period, value, source_type, snippet, match_text.`;

  const { geminiApiKey, geminiModel } = await chrome.storage.local.get(["geminiApiKey", "geminiModel"]);
  if (!geminiApiKey) throw new Error("Missing Gemini API key in storage");

  const model = geminiModel || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=` + encodeURIComponent(geminiApiKey);
  const body = {
    contents: [
      { role: "user", parts: [
        { text: instructions },
        { text: "Context:" },
        { text: context }
      ]}
    ],
    generationConfig: { temperature: 0.1 },
    responseMimeType: "application/json"
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error("Gemini API error: " + res.status);
  const data = await res.json();
  const textPart = data?.candidates?.[0]?.content?.parts?.find(p => typeof p.text === "string")?.text || "";
  if (!textPart) return [];
  // responseMimeType should ensure clean JSON
  try {
    const parsed = JSON.parse(textPart);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    return [];
  }
}

async function retryCallGemini(relevantPages, maxRetries = 3) {
  let attempt = 0;
  let delay = 500;
  let lastErr = null;
  while (attempt < maxRetries) {
    try {
      const res = await callGemini(relevantPages);
      if (Array.isArray(res) && res.length) return res;
      // If empty, throw to trigger retry
      throw new Error("Empty AI response");
    } catch (e) {
      lastErr = e;
      setProgress(`AI retry ${attempt + 1}/${maxRetries}...`);
      await new Promise(r => setTimeout(r, delay));
      delay = Math.min(3000, delay * 2);
      attempt++;
    }
  }
  throw lastErr || new Error("AI retries exhausted");
}

function setupApiKeyUi() {
  const input = document.getElementById("geminiKey");
  const btn = document.getElementById("saveKey");
  const testBtn = document.getElementById("testKey");
  const demoBtn = document.getElementById("useDemo");
  const modelSelect = document.getElementById("modelSelect");
  const status = document.getElementById("keyStatus");
  const aiStatus = document.getElementById("aiStatus");

  // Load existing key presence
  chrome.storage.local.get(["geminiApiKey", "geminiModel"]).then(({ geminiApiKey, geminiModel }) => {
    status.textContent = geminiApiKey ? "Key saved." : "No key set.";
    if (modelSelect) modelSelect.value = geminiModel || "gemini-2.5-flash";
  });

  btn.onclick = async () => {
    const key = (input.value || "").trim();
    if (!key) {
      status.textContent = "Please enter a key.";
      return;
    }
    await chrome.storage.local.set({ geminiApiKey: key });
    status.textContent = "Key saved.";
  };

  if (modelSelect) {
    modelSelect.onchange = async () => {
      const model = modelSelect.value;
      await chrome.storage.local.set({ geminiModel: model });
    };
  }

  testBtn.onclick = async () => {
    status.textContent = "Testing key...";
    try {
      const { geminiApiKey, geminiModel } = await chrome.storage.local.get(["geminiApiKey", "geminiModel"]);
      if (!geminiApiKey) throw new Error("No key set");
      const model = geminiModel || "gemini-2.5-flash";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=` + encodeURIComponent(geminiApiKey);
      const body = { contents: [{ role: "user", parts: [{ text: "Return the word OK as JSON: [\"OK\"]" }]}], generationConfig: { temperature: 0 } };
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const textPart = data?.candidates?.[0]?.content?.parts?.find(p => typeof p.text === "string")?.text || "";
      const ok = (() => { try { const j = JSON.parse(textPart); return Array.isArray(j) && j[0] === "OK"; } catch { return false; } })();
      status.textContent = ok ? "Key test passed." : "Key test responded unexpectedly.";
    } catch (e) {
      status.textContent = "Key test failed: " + e.message;
    }
  };

  demoBtn.onclick = () => {
    usedFallback = false;
    results = [{
      page: 2,
      value_label: "Direct GHG emissions (Scope 1)",
      time_period: "2024",
      value: "145,000",
      source_type: "TABLE",
      snippet: "Demo result for pitch",
      match_text: "Scope 1"
    }];
    showResults();
    updateAiStatus();
  };
}

function updateAiStatus() {
  const aiStatus = document.getElementById("aiStatus");
  if (!aiStatus) return;
  aiStatus.textContent = usedFallback ? `AI call failed; showing fallback. ${aiErrorText ? '(' + aiErrorText + ')' : ''}` : "AI results loaded.";
}

function setProgress(msg) {
  const el = document.getElementById("progress");
  if (!el) return;
  el.textContent = msg;
}

function truncate(str, max) {
  if (!str) return "";
  return str.length > max ? (str.slice(0, max) + "...") : str;
}

function selectTopRelevant(pages, n) {
  const score = (t) => {
    const re = /(scope|ghg|co2e|tco2e|emission)/gi;
    const m = t.match(re);
    return m ? m.length : 0;
  };
  return [...pages].sort((a, b) => score(b.text) - score(a.text)).slice(0, n);
}

function showResults() {
  const resultsDiv = document.getElementById("results");

  resultsDiv.innerHTML = results.map((r, i) => `
    <div class="result" data-i="${i}">
      <strong>Page ${r.page}</strong><br/>
      ${r.value_label || ""}<br/>
      ${r.value || ""}
    </div>
  `).join("");

  resultsDiv.onclick = (e) => {
    const item = e.target.closest(".result");
    if (!item) return;
    const idx = parseInt(item.dataset.i, 10);
    scrollAndHighlight(results[idx]);
  };
}

function renderSummary() {
  const box = document.getElementById("summary");
  const actions = document.getElementById("summaryActions");
  if (!box) return;
  if (!results || results.length === 0) {
    box.style.display = "none";
    if (actions) actions.style.display = "none";
    return;
  }
  const r = results[0];
  box.innerHTML = `
    <div style="font-weight:600">Summary</div>
    <div><strong>${r.value_label || "Scope 1"}</strong></div>
    <div>Value: ${r.value || ""}</div>
    <div>Period: ${r.time_period || ""}</div>
    <div>Page: ${r.page}</div>
    <div style="font-size:11px;color:#666;margin-top:6px">Source: ${r.source_type || ""}${usedFallback ? " (fallback)" : ""}</div>
  `;
  box.style.display = "block";
  if (actions) {
    actions.style.display = "block";
    const btn = document.getElementById("copySummary");
    if (btn) {
      btn.onclick = async () => {
        const text = getSummaryText(r);
        try {
          await navigator.clipboard.writeText(text);
          setProgress("Summary copied to clipboard.");
        } catch {
          setProgress(text);
        }
      };
    }
  }
}

function getSummaryText(r) {
  const parts = [
    `${r.value_label || "Scope 1"}`,
    `Value: ${r.value || ""}`,
    `Period: ${r.time_period || ""}`,
    `Page: ${r.page}`
  ];
  return parts.join(" | ");
}

function highlightResultOnPage(pageDiv, result) {
  const textLayer = pageDiv.querySelector(".textLayer");
  if (!textLayer) return;

  const spans = Array.from(textLayer.querySelectorAll("span"));
  spans.forEach(s => s.classList.remove("highlight"));

  const tokens = getTokens(result);
  if (!tokens.length) return;

  const normalizedSpans = spans.map(s => normalize(s.textContent));

  const windowSize = 5;

  for (let i = 0; i < spans.length; i++) {
    for (const t of tokens) {
      if (!t) continue;
      if (normalizedSpans[i].includes(t)) {
        const start = Math.max(0, i - windowSize);
        const end = Math.min(spans.length - 1, i + windowSize);
        for (let j = start; j <= end; j++) {
          spans[j].classList.add("highlight");
        }
        break;
      }
    }
  }
}

function scrollAndHighlight(result) {
  const pageDiv = document.getElementById(`page-${result.page}`);
  if (!pageDiv) return;

  pageDiv.scrollIntoView({ behavior: "smooth", block: "start" });
  highlightResultOnPage(pageDiv, result);
}
