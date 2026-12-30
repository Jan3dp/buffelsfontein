// Shows one HTML file, usually a sermon, from a Leesstof theme folder in Google Drive.
// It runs in a sandboxed iframe, so its scripts cannot reach this site.
// Notes that a reader makes in a sermon are kept on the reader's own device only.

const MAX_NOTES_LENGTH = 200000;

const frame = document.getElementById("lees-frame");
const message = document.getElementById("lees-message");
const downloadButton = document.getElementById("lees-download");
const params = new URLSearchParams(location.search);
const sermonId = params.get("id") || "";
const notesKey = `gkg-lees-notas:${sermonId}`;

if (params.get("van") === "preke") {
  const back = document.getElementById("lees-back");
  back.href = "preke.html#preke-lees";
  back.textContent = "← Alle preke";
}

function showMessage(text) {
  message.replaceChildren(Object.assign(document.createElement("p"), { textContent: text }));
  message.hidden = false;
  frame.hidden = true;
}

function readNotes() {
  try {
    const notes = JSON.parse(localStorage.getItem(notesKey));
    return notes && typeof notes === "object" ? notes : {};
  } catch (error) {
    return {};
  }
}

// Runs inside the sermon, before its own scripts. It stands in for localStorage,
// which a sandboxed page may not use, and passes changes to this page to keep.
function insideSermon(saved) {
  const notes = new Map(Object.entries(saved));
  const save = () => parent.postMessage({ type: "gkg-lees-notas", notes: Object.fromEntries(notes) }, "*");
  const makeStorage = (map, changed) => ({
    getItem: (key) => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => { map.set(String(key), String(value)); changed(); },
    removeItem: (key) => { map.delete(String(key)); changed(); },
    clear: () => { map.clear(); changed(); },
    key: (index) => [...map.keys()][index] ?? null,
    get length() { return map.size; },
  });
  const storage = makeStorage(notes, save);
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
  Object.defineProperty(window, "sessionStorage", { value: makeStorage(new Map(), () => {}), configurable: true });

  // Some sermons are made in a program that offers these functions. Offer them here too.
  window.notebookAppApi = {
    async getAppState() { return JSON.parse(storage.getItem("app-state")); },
    async setAppState(state) { storage.setItem("app-state", JSON.stringify(state)); },
    triggerFileDownload({ content, contentType, filename }) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([content], { type: `${contentType || "text/plain"};charset=utf-8` }));
      link.download = filename || "notas.txt";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    },
  };

  // Links to other sites open in a new tab, not inside the sermon's frame.
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (link && /^https?:/i.test(link.getAttribute("href"))) {
      link.target = "_blank";
      link.rel = "noopener";
    }
  }, true);
}

function prepareSermon(html) {
  const saved = JSON.stringify(readNotes()).replace(/</g, "\\u003c");
  const helper = `<script>(${insideSermon})(${saved});<\/script>`;
  const head = html.match(/<head(\s[^>]*)?>/i) || html.match(/<!doctype[^>]*>/i);
  if (!head) return helper + html;
  const end = head.index + head[0].length;
  return html.slice(0, end) + helper + html.slice(end);
}

function download(sermon) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([sermon.html], { type: "text/html;charset=utf-8" }));
  link.download = /\.html?$/i.test(sermon.fileName) ? sermon.fileName : `${sermon.fileName || "lees"}.html`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

window.addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow || event.data?.type !== "gkg-lees-notas") return;
  try {
    const text = JSON.stringify(event.data.notes);
    if (text.length <= MAX_NOTES_LENGTH) localStorage.setItem(notesKey, text);
  } catch (error) {
    console.warn("Notes could not be saved.", error);
  }
});

async function loadSermon() {
  if (!sermonId) {
    showMessage("Kies eers 'n preek uit die lys.");
    return;
  }

  try {
    const siteData = await (await fetch("site-data.json", { cache: "no-store" })).json();
    const url = new URL(siteData.feeds.lees);
    url.searchParams.set("feed", "lees");
    url.searchParams.set("id", sermonId);

    const response = await fetch(url);
    if (!response.ok) throw new Error(`Sermon could not load: ${response.status}`);
    const sermon = await response.json();
    if (sermon.feed !== "lees" || !sermon.html) {
      showMessage("Hierdie preek is nie meer hier nie. Kies 'n ander een uit die lys.");
      return;
    }

    document.title = `${sermon.title} | Gereformeerde Kerk Gobabis`;
    frame.title = sermon.title;
    frame.srcdoc = prepareSermon(sermon.html);
    frame.hidden = false;
    message.hidden = true;
    downloadButton.hidden = false;
    downloadButton.addEventListener("click", () => download(sermon));
    if (params.get("laai-af") === "1") download(sermon);
  } catch (error) {
    console.error(error);
    showMessage("Die preek kon nie laai nie. Kyk of jy internet het en probeer weer.");
  }
}

loadSermon();
