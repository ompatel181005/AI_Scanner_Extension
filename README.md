# Scope 1 PDF Finder (Chrome Extension)

A Chrome MV3 extension that finds Scope 1 (Direct GHG emissions) values in sustainability report PDFs, highlights them in context, and provides a concise summary you can copy for reporting or pitching.

## Overview

- Flow: Popup → Background (resolve real PDF URL) → Viewer (load PDF, extract text, call Gemini AI) → Lazy-render pages and highlight matches.
- Tech:
	- Extension MV3: `manifest.json`, service worker `background.js`, popup UI, `viewer.html`/`viewer.js`.
	- PDF.js module build: `pdfjs/pdf.mjs`, `pdfjs/pdf.worker.mjs`.
	- AI: Google Generative Language (Gemini) REST API with `responseMimeType: "application/json"`.
	- UI: IntersectionObserver for lazy rendering; status/progress, summary card, copy summary.

## How It Works

- Popup
	- Shows active URL and AI key/model status.
	- Resolves actual PDF URL (handles built‑in viewer wrappers).
	- Opens the Viewer and passes `pdfUrl`.
- Viewer
	- Loads PDF via PDF.js.
	- Extracts text per page; filters relevant pages (Scope/GHG keywords).
	- Calls Gemini (`gemini-2.5-flash` default) with capped context and retries; falls back to stub data if the call fails.
	- Renders pages on scroll; displays matches list + a summary card; highlights tokens near matches.
	- Sidebar: API key entry, model selector, test key, demo results, and “Copy Summary”.

## Setup

1. Enable Developer Mode in Chrome → Extensions → Load unpacked → select this folder.
2. Open a sustainability report PDF in the browser.
3. Click the extension:
	 - In Viewer: enter Gemini API key, select model (`gemini-2.5-flash`), click “Save Key” → “Test Key”.
	 - In Popup: click “Scan & Open Viewer” (auto‑open is enabled by default).
4. In Viewer:
	 - Watch status (extract → AI → render).
	 - Click results to jump/highlight.
	 - Use “Copy Summary” to quickly share headline values.
	 - If network is restricted, click “Use Demo Results” for a reliable pitch.

## Gemini API

- Endpoint: `https://generativelanguage.googleapis.com/v1beta/models/<MODEL>:generateContent?key=YOUR_API_KEY`
- Recommended models: `gemini-2.5-flash` (fast), `gemini-1.5-pro` (stronger).
- Request body includes:
	- `contents`: instructions and capped context.
	- `generationConfig`: low temperature for deterministic output.
	- `responseMimeType`: `application/json` for clean parsing.

## Project Structure

```
background.js        # Service worker (resolves real PDF URL)
manifest.json        # MV3 manifest
popup.html/js        # Popup UI and actions
viewer.html/js       # Viewer page, PDF.js integration, AI call, highlighting
pdfjs/               # PDF.js module build and worker
icons/               # Extension icons
README.md            # This file
```

## Convert to GitHub Repository

Run these commands in PowerShell from this folder to initialize git and push to GitHub (replace placeholders):

```powershell
git init;
git add .;
git commit -m "Initial commit: Scope 1 PDF Finder";
git branch -M main;
git remote add origin https://github.com/<your-username>/<your-repo>.git;
git push -u origin main
```

If you need a new GitHub repo, create it first on GitHub (public or private), then use the `remote add origin` URL from that repo.

## Notes

- PDF.js cannot run inside the MV3 service worker; all parsing and rendering is handled in the viewer page.
- For SDK usage (`@google/genai`) you’d need a bundling step for browser compatibility; the current project uses REST for simplicity.

