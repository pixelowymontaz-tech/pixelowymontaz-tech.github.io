// Panel admina PROJECT MOVO — logowanie hasłem.
//
// GitHub Pages to hosting statyczny: nie ma serwera ani bazy danych (więc nie ma
// też czego atakować SQL injection). Zapisywać pliki w repo może tylko token GitHuba.
// Dlatego token jest raz wklejany przy konfiguracji i SZYFROWANY hasłem:
//   hasło --PBKDF2-SHA256 (1 000 000 iteracji, losowa sól)--> klucz AES-256-GCM
// Zaszyfrowany token leży w admin-key.json. Bez hasła jest bezużyteczny,
// a duża liczba iteracji sprawia, że zgadywanie haseł jest bardzo wolne.
// W kodzie nie ma żadnych sekretów.

(function () {
  const CONFIG = {
    owner: "pixelowymontaz-tech",
    repo: "pixelowymontaz-tech.github.io",
    branch: "main",
    postsPath: "posts.json",
    projectPath: "project.json",
    feedPath: "feed.xml",
    maxStages: 8,
    maxParts: 40,
    maxFaq: 20,
    keyPath: "admin-key.json",
    iterations: 1000000,
    minPassword: 12,
    idleMinutes: 30,
    imgDir: "assets/posts",
    maxImages: 8,
    imgMaxSide: 1600,
    imgQuality: 0.84,
    panoMaxSide: 4096, // zdjęcia 360° muszą być większe, bo widać tylko ich kawałek
    thumbMaxSide: 800,
    thumbQuality: 0.78,
    imgMaxInput: 30 * 1024 * 1024,
  };

  const API = "https://api.github.com";
  const TOKEN_RE = /^(github_pat_|ghp_)[A-Za-z0-9_]{20,250}$/;
  const SS_KEY = "movo-admin";
  const AAD = new TextEncoder().encode("movo-admin-v1");

  const $ = (id) => document.getElementById(id);
  const state = { token: null, posts: [], postsSha: null, editingId: null, busy: false, failures: 0, lockedUntil: 0, images: [], dirty: false, enAuto: false, project: { stages: [], parts: [], faq: [] }, projectSha: null, projDirty: false };

  $("token-link").href =
    "https://github.com/settings/personal-access-tokens/new?name=MOVO+panel&description=Panel+admina+strony+MOVO" +
    "&target_name=" + encodeURIComponent(CONFIG.owner) + "&expires_in=366&contents=write";

  // ---------- Pomocnicze: base64 ----------
  function bytesToB64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64ToBytes(b64) {
    const bin = atob(String(b64).replace(/\s/g, ""));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }
  const strToB64 = (s) => bytesToB64(new TextEncoder().encode(s));
  const b64ToStr = (b) => new TextDecoder().decode(b64ToBytes(b));

  // ---------- Kryptografia (Web Crypto) ----------
  async function deriveKey(password, salt, iterations) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }
  async function encryptToken(token, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, CONFIG.iterations);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, new TextEncoder().encode(JSON.stringify({ t: token }))));
    return { v: 1, kdf: "PBKDF2-SHA256", iter: CONFIG.iterations, salt: bytesToB64(salt), iv: bytesToB64(iv), ct: bytesToB64(ct) };
  }
  async function decryptToken(blob, password) {
    if (!blob || blob.v !== 1 || blob.kdf !== "PBKDF2-SHA256") throw new Error("Nieznany format klucza.");
    const iter = Math.min(Math.max(blob.iter | 0, 100000), 10000000);
    const key = await deriveKey(password, b64ToBytes(blob.salt), iter);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(blob.iv), additionalData: AAD }, key, b64ToBytes(blob.ct));
    const t = JSON.parse(new TextDecoder().decode(pt)).t;
    if (!TOKEN_RE.test(t)) throw new Error("Uszkodzony klucz.");
    return t;
  }

  // ---------- Sesja (tylko w tej karcie) ----------
  function saveSession() {
    try { sessionStorage.setItem(SS_KEY, state.token); } catch (_) {}
  }
  function loadSession() {
    try { const t = sessionStorage.getItem(SS_KEY); return TOKEN_RE.test(t || "") ? t : null; } catch (_) { return null; }
  }
  function clearSession() {
    try { sessionStorage.removeItem(SS_KEY); } catch (_) {}
  }

  // ---------- GitHub API ----------
  async function gh(path, opts) {
    opts = opts || {};
    const headers = { Accept: "application/vnd.github+json", Authorization: "Bearer " + state.token, "X-GitHub-Api-Version": "2022-11-28" };
    if (opts.body) headers["Content-Type"] = "application/json";
    const res = await fetch(API + path, { method: opts.method || "GET", headers, body: opts.body, cache: "no-store", referrerPolicy: "no-referrer" });
    if (!res.ok) {
      const err = new Error("GitHub " + res.status);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }
  const repoPath = "/repos/" + encodeURIComponent(CONFIG.owner) + "/" + encodeURIComponent(CONFIG.repo);
  const contents = (p) => repoPath + "/contents/" + p.split("/").map(encodeURIComponent).join("/");

  async function getFile(path) {
    try {
      const f = await gh(contents(path) + "?ref=" + encodeURIComponent(CONFIG.branch));
      return { sha: f.sha, text: b64ToStr(f.content) };
    } catch (e) {
      if (e.status === 404) return { sha: null, text: null };
      throw e;
    }
  }
  async function putFile(path, text, sha, message) {
    const body = { message, content: strToB64(text), branch: CONFIG.branch };
    if (sha) body.sha = sha;
    const res = await gh(contents(path), { method: "PUT", body: JSON.stringify(body) });
    return res.content.sha;
  }

  // Kilka plików naraz w JEDNYM commicie: wpisy + nowe zdjęcia + usunięte zdjęcia.
  // Jeśli w międzyczasie ktoś zmienił posts.json (np. drugi panel), przerywamy (409).
  // texts: [{ path, text, sha }] — sha to wersja, którą mamy; inna na GitHubie = konflikt
  async function commitFiles({ texts, add, remove, message }) {
    add = add || []; remove = remove || [];
    const ref = await gh(repoPath + "/git/ref/heads/" + encodeURIComponent(CONFIG.branch));
    const head = await gh(repoPath + "/git/commits/" + ref.object.sha);
    for (const f of texts) {
      if (f.sha === undefined) continue; // plik generowany w całości od nowa (feed.xml)
      const cur = await getFile(f.path);
      if (cur.sha !== f.sha) { const e = new Error("conflict"); e.status = 409; throw e; }
    }

    let existing = new Set();
    if (remove.length) {
      try {
        const list = await gh(contents(CONFIG.imgDir) + "?ref=" + encodeURIComponent(CONFIG.branch));
        existing = new Set((Array.isArray(list) ? list : []).map((f) => f.path));
      } catch (e) { if (e.status !== 404) throw e; }
    }
    const tree = texts.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.text }));
    for (const f of add) {
      const blob = await gh(repoPath + "/git/blobs", { method: "POST", body: JSON.stringify({ content: f.b64, encoding: "base64" }) });
      tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    remove.filter((p) => existing.has(p)).forEach((p) => tree.push({ path: p, mode: "100644", type: "blob", sha: null }));

    const t = await gh(repoPath + "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: head.tree.sha, tree }) });
    const c = await gh(repoPath + "/git/commits", { method: "POST", body: JSON.stringify({ message, tree: t.sha, parents: [head.sha] }) });
    await gh(repoPath + "/git/refs/heads/" + encodeURIComponent(CONFIG.branch), { method: "PATCH", body: JSON.stringify({ sha: c.sha, force: false }) });
    const out = {};
    for (const f of texts) {
      const entry = (t.tree || []).find((x) => x.path === f.path);
      out[f.path] = entry ? entry.sha : (await getFile(f.path)).sha;
    }
    return out;
  }

  // Publiczny plik z zaszyfrowanym tokenem (bez logowania)
  async function fetchKeyBlob() {
    const res = await fetch(CONFIG.keyPath + "?t=" + Date.now(), { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("admin-key.json: " + res.status);
    return res.json();
  }

  // ---------- Walidacja i czyszczenie wpisów ----------
  function clean(str, max) {
    return String(str || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "")
      .trim()
      .slice(0, max);
  }
  function validDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + "T00:00:00Z");
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }
  function makeId(title) {
    const base = title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "wpis";
    const rnd = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, "0")).join("");
    return base + "-" + rnd;
  }
  const IMG_RE = /^assets\/posts\/[a-z0-9-]{1,80}\.(jpe?g|webp|png)$/;
  function cleanImages(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((im) => im && typeof im.src === "string" && IMG_RE.test(im.src))
      .slice(0, CONFIG.maxImages)
      .map((im) => {
        const o = { src: im.src, w: Math.max(1, Math.min(8192, im.w | 0)), h: Math.max(1, Math.min(8192, im.h | 0)) };
        if (im.pano === true) o.pano = true;
        if (typeof im.thumb === "string" && IMG_RE.test(im.thumb)) o.thumb = im.thumb;
        const alt = clean(im.alt, 120).replace(/\n/g, " ");
        if (alt) o.alt = alt;
        return o;
      });
  }
  function buildPost(raw, id) {
    const one = (s) => clean(s, 120).replace(/\n/g, " ");
    const body = (s) => clean(s, 5000).replace(/\n{3,}/g, "\n\n");
    const post = {
      id: id || null,
      date: clean(raw.date, 10),
      title: one(raw.title),
      text: body(raw.text),
      title_en: one(raw.title_en),
      text_en: body(raw.text_en),
      tags: clean(raw.tags, 150).split(",").map((t) => t.trim().replace(/[^\p{L}\p{N} +#._-]/gu, "").slice(0, 24)).filter(Boolean).slice(0, 5),
    };
    if (!post.title) throw new Error("Podaj tytuł po polsku.");
    if (!post.text) throw new Error("Podaj treść po polsku.");
    if (!validDate(post.date)) throw new Error("Nieprawidłowa data.");
    if (!!post.title_en !== !!post.text_en) throw new Error("Wersja angielska: wypełnij i tytuł, i treść (albo zostaw oba puste).");
    if (!post.id) post.id = makeId(post.title);
    if (!post.title_en) { delete post.title_en; delete post.text_en; }
    else if (raw.en_auto === true) post.en_auto = true;
    const imgs = cleanImages(raw.images);
    if (imgs.length) post.images = imgs;
    return post;
  }
  function sanitizeList(data) {
    if (!Array.isArray(data)) return [];
    return data
      .map((p) => {
        try {
          return buildPost({ ...p, tags: Array.isArray(p.tags) ? p.tags.join(",") : "" }, typeof p.id === "string" ? p.id.replace(/[^a-z0-9-]/gi, "").slice(0, 64) : null);
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  // ---------- UI ----------
  function msg(el, text, isError) {
    el.textContent = text || "";
    el.classList.toggle("text-black", !!isError);
    el.classList.toggle("font-medium", !!isError);
  }
  function show(view) {
    ["loading", "login-view", "setup-view", "editor-view", "pass-view"].forEach((id) => $(id).classList.add("hidden"));
    if (view) $(view).classList.remove("hidden");
    $("session-actions").classList.toggle("hidden", view !== "editor-view");
    $("session-actions").classList.toggle("flex", view === "editor-view");
  }
  function setBusy(b) {
    state.busy = b;
    ["save-btn", "save-stages", "save-parts", "day-today", "day-save", "day-off", "translate-post", "translate-stages", "translate-parts", "save-faq", "translate-faq", "save-links"].forEach((id) => ($(id).disabled = b));
    document.querySelectorAll("[data-action]").forEach((x) => (x.disabled = b));
  }
  function resetForm() {
    state.editingId = null;
    $("post-form").reset();
    $("f-date").value = localToday(); // czas lokalny — po północy data nie jest wczorajsza
    $("form-title").textContent = "Nowy wpis";
    $("save-btn").textContent = "Opublikuj";
    $("cancel-edit").classList.add("hidden");
    state.images = [];
    state.dirty = false;
    state.enAuto = false;
    $("f-auto-en").checked = true;
    msg($("translate-msg"), "");
    renderImages();
  }
  function renderList() {
    const ul = $("post-list");
    ul.replaceChildren();
    if (!state.posts.length) {
      const li = document.createElement("li");
      li.className = "py-4 text-sm text-neutral-500";
      li.textContent = "Brak wpisów.";
      ul.appendChild(li);
      return;
    }
    state.posts.forEach((p) => {
      const li = document.createElement("li");
      li.className = "flex items-start justify-between gap-4 py-4";
      const info = document.createElement("div");
      info.className = "min-w-0";
      const t = document.createElement("p");
      t.className = "truncate font-medium";
      t.textContent = p.title;
      const d = document.createElement("p");
      d.className = "text-sm text-neutral-500";
      const n = (p.images || []).length;
      d.textContent = p.date + (p.title_en ? " · PL + EN" : " · tylko PL") + (n ? " · zdjęć: " + n : "");
      info.append(t, d);

      const actions = document.createElement("div");
      actions.className = "flex shrink-0 gap-3 text-sm";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.dataset.action = "edit";
      edit.className = "underline-offset-4 hover:underline disabled:opacity-40";
      edit.textContent = "edytuj";
      edit.addEventListener("click", () => startEdit(p.id));
      const del = document.createElement("button");
      del.type = "button";
      del.dataset.action = "delete";
      del.className = "text-neutral-500 underline-offset-4 hover:text-black hover:underline disabled:opacity-40";
      del.textContent = "usuń";
      del.addEventListener("click", () => removePost(p.id));
      const view = document.createElement("a");
      view.href = "blog.html#post-" + p.id;
      view.target = "_blank";
      view.rel = "noopener";
      view.className = "text-neutral-500 underline-offset-4 hover:text-black hover:underline";
      view.textContent = "zobacz";
      actions.append(view, edit, del);
      li.append(info, actions);
      ul.appendChild(li);
    });
  }
  function startEdit(id) {
    const p = state.posts.find((x) => x.id === id);
    if (!p) return;
    state.editingId = id;
    $("f-date").value = p.date;
    $("f-title").value = p.title;
    $("f-text").value = p.text;
    $("f-title-en").value = p.title_en || "";
    $("f-text-en").value = p.text_en || "";
    $("f-tags").value = p.tags.join(", ");
    state.images = (p.images || []).map((im) => ({ ...im, preview: im.thumb || im.src }));
    state.enAuto = !!p.en_auto;
    // przy edycji nie nadpisujemy po cichu angielskiej wersji
    $("f-auto-en").checked = !p.title_en;
    state.dirty = false;
    renderImages();
    $("form-title").textContent = "Edycja wpisu";
    $("save-btn").textContent = "Zapisz zmiany";
    $("cancel-edit").classList.remove("hidden");
    $("f-title").focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- Zdjęcia ----------
  // Zdjęcie jest dekodowane i rysowane od nowa na canvasie, więc do repo trafia
  // czysty JPEG: bez EXIF (GPS, model telefonu, data) i zmniejszony do 1600 px.
  async function loadBitmap(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (_) {}
    }
    const url = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }
  async function processImage(file) {
    if (!/^image\//.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) throw new Error("„" + file.name + "” to nie jest zdjęcie.");
    if (file.size > CONFIG.imgMaxInput) throw new Error("„" + file.name + "” jest za duże (max 30 MB).");
    let bmp;
    try { bmp = await loadBitmap(file); } catch (_) {
      throw new Error("Nie da się otworzyć „" + file.name + "”. Jeśli to HEIC z iPhone'a, zapisz je jako JPG.");
    }
    const sw = bmp.width, sh = bmp.height;
    // zdjęcie 360° ma proporcje dokładnie 2:1 — rozpoznajemy je po nich (da się odznaczyć)
    const pano = sw >= 1800 && Math.abs(sw / sh - 2) < 0.02;
    const k = Math.min(1, (pano ? CONFIG.panoMaxSide : CONFIG.imgMaxSide) / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const dataUrl = c.toDataURL("image/jpeg", CONFIG.imgQuality);
    // miniatura do kafelków na stronie (pełne zdjęcie ładuje się dopiero w powiększeniu)
    const kt = Math.min(1, CONFIG.thumbMaxSide / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * kt)), th = Math.max(1, Math.round(h * kt));
    const t = document.createElement("canvas");
    t.width = tw; t.height = th;
    const tctx = t.getContext("2d");
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(c, 0, 0, tw, th);
    const thumbUrl = t.toDataURL("image/jpeg", CONFIG.thumbQuality);
    const b64 = (u) => u.slice(u.indexOf(",") + 1);
    return { preview: thumbUrl, b64: b64(dataUrl), thumbB64: b64(thumbUrl), w, h, alt: "", pano };
  }
  async function addFiles(files) {
    files = Array.from(files || []);
    if (!files.length || state.busy) return;
    const out = $("post-msg");
    const room = CONFIG.maxImages - state.images.length;
    if (room <= 0) return msg(out, "Możesz dodać najwyżej " + CONFIG.maxImages + " zdjęć do wpisu.", true);
    if (files.length > room) msg(out, "Dodam tylko " + room + " — limit to " + CONFIG.maxImages + " zdjęć.", true);
    else msg(out, "Przygotowuję zdjęcia…");
    let errors = [];
    for (const f of files.slice(0, room)) {
      try {
        state.images.push(await processImage(f));
        state.dirty = true;
        renderImages();
      } catch (e) { errors.push(e.message); }
    }
    msg(out, errors.join(" "), !!errors.length);
  }
  function renderImages() {
    const ul = $("img-list");
    ul.replaceChildren();
    state.images.forEach((im, i) => {
      const li = document.createElement("li");
      li.className = "img-item";
      const img = document.createElement("img");
      img.src = im.preview;
      img.alt = "";
      img.addEventListener("error", () => {
        const ph = document.createElement("div");
        ph.className = "img-missing";
        ph.textContent = "zdjęcie pojawi się po publikacji strony";
        img.replaceWith(ph);
      });
      const alt = document.createElement("input");
      alt.maxLength = 120;
      alt.placeholder = "Podpis (opcjonalnie)";
      alt.value = im.alt || "";
      alt.addEventListener("input", () => { im.alt = alt.value; state.dirty = true; });
      const tools = document.createElement("div");
      tools.className = "img-tools";
      const mk = (txt, label, fn, disabled) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = txt;
        b.title = label;
        b.setAttribute("aria-label", label);
        b.disabled = !!disabled;
        b.addEventListener("click", fn);
        return b;
      };
      const move = (d) => () => {
        const j = i + d;
        [state.images[i], state.images[j]] = [state.images[j], state.images[i]];
        state.dirty = true;
        renderImages();
      };
      const left = document.createElement("span");
      left.append(mk("←", "Przesuń w lewo", move(-1), i === 0), mk("→", "Przesuń w prawo", move(1), i === state.images.length - 1));
      const badge = document.createElement("span");
      badge.className = "img-badge";
      badge.textContent = i === 0 ? "okładka" : im.b64 ? "nowe" : "";
      tools.append(left, badge, mk("✕", "Usuń zdjęcie", () => { state.images.splice(i, 1); state.dirty = true; renderImages(); }));
      li.append(img, alt);
      if (Math.abs(im.w / im.h - 2) < 0.05) {
        const lab = document.createElement("label");
        lab.className = "img-pano";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = im.pano === true;
        cb.addEventListener("change", () => { im.pano = cb.checked; state.dirty = true; });
        lab.append(cb, " zdjęcie 360°");
        li.appendChild(lab);
      }
      li.appendChild(tools);
      ul.appendChild(li);
    });
    $("img-drop").style.display = state.images.length >= CONFIG.maxImages ? "none" : "";
  }
  function rndHex(n) {
    return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ---------- Tłumaczenie PL → EN ----------
  // 1) Tłumacz wbudowany w Chrome (działa na komputerze, nic nie wysyła),
  // 2) inaczej darmowe MyMemory (tekst idzie do ich serwera — to i tak treść, która będzie publiczna).
  // Tłumacz Chrome bywa niegotowy (model się pobiera) albo nie odpowiada — wtedy po kilku
  // sekundach przechodzimy na MyMemory i już do niego nie wracamy w tej sesji.
  const timeout = (p, ms) => Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error("timeout")), ms))]);
  let chromeTr = null; // null = nie sprawdzono, false = niedostępny
  async function chromeTranslator() {
    if (chromeTr !== null) return chromeTr;
    chromeTr = false;
    if (!("Translator" in self)) return false;
    try {
      const opts = { sourceLanguage: "pl", targetLanguage: "en" };
      // tylko gotowy model — nie czekamy na pobieranie
      if ((await timeout(self.Translator.availability(opts), 3000)) !== "available") return false;
      chromeTr = await timeout(self.Translator.create(opts), 8000);
    } catch (_) { chromeTr = false; }
    return chromeTr;
  }
  function chunks(text, max) {
    const out = [];
    let cur = "";
    for (const part of text.split(/(?<=[.!?…])\s+/)) {
      if ((cur + " " + part).trim().length > max && cur) { out.push(cur); cur = part; }
      else cur = (cur ? cur + " " : "") + part;
      while (cur.length > max) { out.push(cur.slice(0, max)); cur = cur.slice(max); }
    }
    if (cur) out.push(cur);
    return out;
  }
  const decode = (s) => new DOMParser().parseFromString(String(s), "text/html").documentElement.textContent;
  async function myMemory(text) {
    const parts = [];
    for (const c of chunks(text, 450)) {
      const url = "https://api.mymemory.translated.net/get?langpair=pl%7Cen&q=" + encodeURIComponent(c);
      const res = await timeout(fetch(url, { referrerPolicy: "no-referrer", credentials: "omit" }), 15000).catch(() => null);
      const data = res.ok ? await res.json() : null;
      if (!data || data.responseStatus != 200 || !data.responseData) throw new Error("Tłumacz nie odpowiada (MyMemory). Spróbuj później albo wpisz po angielsku sam.");
      parts.push(decode(data.responseData.translatedText));
    }
    return parts.join(" ");
  }
  // tłumaczymy akapit po akapicie, żeby zachować podział na akapity
  async function translate(text) {
    text = String(text || "").trim();
    if (!text) return "";
    const tr = await chromeTranslator();
    const one = tr
      ? async (t) => {
          try { return await timeout(tr.translate(t), 15000); }
          catch (_) { chromeTr = false; return myMemory(t); }
        }
      : myMemory;
    const paras = text.split(/\n{2,}/);
    const out = [];
    for (const p of paras) out.push(p.trim() ? String(await one(p.trim())).trim() : "");
    return out.join("\n\n");
  }
  async function translatePostFields() {
    const [t, x] = [await translate($("f-title").value), await translate($("f-text").value)];
    $("f-title-en").value = t.slice(0, 120);
    $("f-text-en").value = x.slice(0, 5000);
    state.enAuto = true;
    state.dirty = true;
  }

  // ---------- Etapy i części (project.json) ----------
  const STAGE_ST = { now: "teraz", later: "później", done: "zrobione" };
  const PART_ST = { planned: "w planach", ordered: "zamówione", have: "mam" };
  function cleanProject(data) {
    const one = (v, max) => clean(v, max).replace(/\n/g, " ");
    const d = data && typeof data === "object" ? data : {};
    const stages = (Array.isArray(d.stages) ? d.stages : []).slice(0, CONFIG.maxStages).map((st) => {
      const o = { status: STAGE_ST[st && st.status] ? st.status : "later", title: one(st && st.title, 60), desc: one(st && st.desc, 200) };
      const te = one(st && st.title_en, 60), de = one(st && st.desc_en, 200);
      if (te) o.title_en = te;
      if (de) o.desc_en = de;
      return o;
    });
    const parts = (Array.isArray(d.parts) ? d.parts : []).slice(0, CONFIG.maxParts).map((pt) => {
      const o = { name: one(pt && pt.name, 60), model: one(pt && pt.model, 80), qty: Math.max(1, Math.min(99, (pt && pt.qty) | 0)), status: PART_ST[pt && pt.status] ? pt.status : "planned" };
      const ne = one(pt && pt.name_en, 60);
      if (ne) o.name_en = ne;
      if (!o.model) delete o.model;
      return o;
    });
    const faq = (Array.isArray(d.faq) ? d.faq : []).slice(0, CONFIG.maxFaq).map((f) => {
      const o = { q: one(f && f.q, 150), a: clean(f && f.a, 1500) };
      const qe = one(f && f.q_en, 150), ae = clean(f && f.a_en, 1500);
      if (qe) o.q_en = qe;
      if (ae) o.a_en = ae;
      return o;
    });
    const out = { stages, parts, faq };
    if (typeof d.start === "string" && validDate(d.start)) out.start = d.start;
    const social = {};
    Object.keys(SOCIAL_HOSTS).forEach((k) => {
      const u = d.social && checkLink(k, d.social[k]);
      if (u) social[k] = u;
    });
    if (Object.keys(social).length) out.social = social;
    return out;
  }
  const SOCIAL_HOSTS = {
    youtube: /^(www\.|m\.)?(youtube\.com|youtu\.be)$/,
    discord: /^(www\.)?(discord\.gg|discord\.com)$/,
    tiktok: /^(www\.)?tiktok\.com$/,
  };
  // zwraca poprawny link albo "" (tylko https i właściwa domena)
  function checkLink(kind, v) {
    const raw = String(v || "").trim();
    if (!raw || /\s/.test(raw)) return "";
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
      if (u.protocol !== "https:" || !SOCIAL_HOSTS[kind].test(u.hostname) || u.href.length > 200) return "";
      return u.href;
    } catch (_) { return ""; }
  }
  async function fetchProject() {
    const f = await getFile(CONFIG.projectPath);
    state.projectSha = f.sha;
    let data = {};
    try { data = f.text ? JSON.parse(f.text) : {}; } catch (_) {}
    state.project = cleanProject(data);
    state.projDirty = false;
    renderStages();
    renderParts();
    renderDay();
    renderFaq();
    renderLinks();
  }
  function localToday() {
    const t = new Date();
    return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
  }
  function renderDay() {
    const start = state.project.start;
    $("day-start").value = start || "";
    $("day-off").hidden = !start;
    let text = "Licznik jest wyłączony — na stronie nic się nie pokazuje. Ustaw datę startu albo kliknij „Wystartuj dziś”.";
    if (start) {
      const [y, m, d] = start.split("-").map(Number);
      const [ty, tm, td] = localToday().split("-").map(Number);
      const day = Math.floor((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86400000) + 1;
      text = day >= 1
        ? "Licznik działa od " + start + ". Dziś na stronie: „Dzień " + day + " budowy”."
        : "Licznik wystartuje " + start + ". Do tego dnia na stronie nic się nie pokazuje.";
    }
    $("day-status").textContent = text;
  }
  function field(tag, value, attrs, onInput) {
    const n = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v));
    n.value = value == null ? "" : value;
    n.addEventListener("input", () => { onInput(n.value); state.projDirty = true; });
    return n;
  }
  function select(options, value, onChange) {
    const s = document.createElement("select");
    Object.entries(options).forEach(([v, label]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = label; o.selected = v === value;
      s.appendChild(o);
    });
    s.addEventListener("change", () => { onChange(s.value); state.projDirty = true; });
    return s;
  }
  function rowTools(list, i, rerender) {
    const box = document.createElement("div");
    box.className = "row-tools";
    const mk = (txt, label, fn, dis) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = txt; b.title = label; b.setAttribute("aria-label", label); b.disabled = !!dis;
      b.addEventListener("click", () => { fn(); state.projDirty = true; rerender(); });
      return b;
    };
    const swap = (j) => () => { [list[i], list[j]] = [list[j], list[i]]; };
    box.append(
      mk("↑", "Wyżej", swap(i - 1), i === 0),
      mk("↓", "Niżej", swap(i + 1), i === list.length - 1),
      mk("✕", "Usuń", () => list.splice(i, 1))
    );
    return box;
  }
  function langLabel(t) { const s = document.createElement("span"); s.className = "row-lang"; s.textContent = t; return s; }
  function renderStages() {
    const ul = $("stage-list");
    const list = state.project.stages;
    ul.replaceChildren();
    list.forEach((st, i) => {
      const li = document.createElement("li");
      li.className = "row-card";
      li.dataset.status = st.status;
      const head = document.createElement("div");
      head.className = "row-head";
      const left = document.createElement("div");
      left.className = "flex items-center gap-3";
      const num = document.createElement("span");
      num.className = "row-num";
      num.textContent = String(i + 1).padStart(2, "0");
      left.append(num, select(STAGE_ST, st.status, (v) => {
        // tylko jeden etap może być „teraz”
        if (v === "now") list.forEach((o) => { if (o !== st && o.status === "now") o.status = "later"; });
        st.status = v;
        renderStages();
      }));
      head.append(left, rowTools(list, i, renderStages));
      const pl = document.createElement("div"); pl.className = "row-grid two";
      pl.append(field("input", st.title, { maxlength: 60, placeholder: "Nazwa etapu (PL)" }, (v) => (st.title = v)),
                field("input", st.desc, { maxlength: 200, placeholder: "Opis (PL)" }, (v) => (st.desc = v)));
      const en = document.createElement("div"); en.className = "row-grid two";
      en.append(field("input", st.title_en, { maxlength: 60, placeholder: "Title (EN)" }, (v) => (st.title_en = v)),
                field("input", st.desc_en, { maxlength: 200, placeholder: "Description (EN)" }, (v) => (st.desc_en = v)));
      li.append(head, langLabel("Po polsku"), pl, langLabel("English"), en);
      ul.appendChild(li);
    });
    $("add-stage").disabled = list.length >= CONFIG.maxStages;
  }
  function renderParts() {
    const ul = $("part-list");
    const list = state.project.parts;
    ul.replaceChildren();
    if (!list.length) {
      const li = document.createElement("li");
      li.className = "text-sm text-neutral-500";
      li.textContent = "Brak części — sekcja na stronie jest ukryta.";
      ul.appendChild(li);
    }
    list.forEach((pt, i) => {
      const li = document.createElement("li");
      li.className = "row-card";
      const head = document.createElement("div");
      head.className = "row-head";
      const left = document.createElement("div");
      left.className = "flex items-center gap-3";
      const num = document.createElement("span");
      num.className = "row-num";
      num.textContent = String(i + 1).padStart(2, "0");
      left.append(num, select(PART_ST, pt.status, (v) => (pt.status = v)));
      head.append(left, rowTools(list, i, renderParts));
      const g = document.createElement("div"); g.className = "row-grid part-grid";
      g.append(
        field("input", pt.name, { maxlength: 60, placeholder: "Co to (PL), np. Sensor" }, (v) => (pt.name = v)),
        field("input", pt.name_en, { maxlength: 60, placeholder: "What (EN)" }, (v) => (pt.name_en = v)),
        field("input", pt.model, { maxlength: 80, placeholder: "Model, np. Sony IMX…" }, (v) => (pt.model = v)),
        field("input", pt.qty, { type: "number", min: 1, max: 99, "aria-label": "Ilość" }, (v) => (pt.qty = parseInt(v, 10) || 1))
      );
      li.append(head, g);
      ul.appendChild(li);
    });
    $("add-part").disabled = list.length >= CONFIG.maxParts;
  }
  function renderFaq() {
    const ul = $("faq-list");
    const list = state.project.faq;
    ul.replaceChildren();
    if (!list.length) {
      const li = document.createElement("li");
      li.className = "text-sm text-neutral-500";
      li.textContent = "Brak pytań — sekcja na stronie jest ukryta.";
      ul.appendChild(li);
    }
    list.forEach((f, i) => {
      const li = document.createElement("li");
      li.className = "row-card";
      const head = document.createElement("div");
      head.className = "row-head";
      const num = document.createElement("span");
      num.className = "row-num";
      num.textContent = String(i + 1).padStart(2, "0");
      head.append(num, rowTools(list, i, renderFaq));
      const pl = document.createElement("div"); pl.className = "row-grid";
      pl.append(field("input", f.q, { maxlength: 150, placeholder: "Pytanie (PL)" }, (v) => (f.q = v)),
                field("textarea", f.a, { maxlength: 1500, rows: 3, placeholder: "Odpowiedź (PL)" }, (v) => (f.a = v)));
      const en = document.createElement("div"); en.className = "row-grid";
      en.append(field("input", f.q_en, { maxlength: 150, placeholder: "Question (EN)" }, (v) => (f.q_en = v)),
                field("textarea", f.a_en, { maxlength: 1500, rows: 3, placeholder: "Answer (EN)" }, (v) => (f.a_en = v)));
      li.append(head, langLabel("Po polsku"), pl, langLabel("English"), en);
      ul.appendChild(li);
    });
    $("add-faq").disabled = list.length >= CONFIG.maxFaq;
  }
  function renderLinks() {
    const soc = state.project.social || {};
    ["youtube", "discord", "tiktok"].forEach((k) => ($("l-" + k).value = soc[k] || ""));
  }
  async function translateEmpty(list, pairs, out) {
    let n = 0;
    for (const o of list) {
      for (const [from, to, max] of pairs) {
        if (String(o[from] || "").trim() && !String(o[to] || "").trim()) { o[to] = (await translate(o[from])).slice(0, max || (to.startsWith("desc") ? 200 : 60)); n++; }
      }
    }
    if (n) state.projDirty = true;
    msg(out, n ? "Przetłumaczono pól: " + n + ". Sprawdź i zapisz." : "Nie ma pustych pól EN do przetłumaczenia.");
  }
  async function saveProject(kind, out) {
    if (state.busy) return;
    if (kind === "links") {
      // linki biorą się z pól formularza
      const social = {};
      for (const k of ["youtube", "discord", "tiktok"]) {
        const v = $("l-" + k).value.trim();
        if (!v) continue;
        const u = checkLink(k, v);
        if (!u) return msg(out, "Link " + ({ youtube: "YouTube", discord: "Discord", tiktok: "TikTok" })[k] + " wygląda na zły. Wklej pełny adres z paska przeglądarki.", true);
        social[k] = u;
      }
      state.project.social = social;
    }
    const data = cleanProject(state.project);
    // niedokończone wiersze z innych zakładek nie blokują zapisu — po prostu się pomijają
    const okStage = (st) => st.title, okPart = (pt) => pt.name, okFaq = (f) => f.q && f.a;
    if (kind === "stages") {
      if (data.stages.some((st) => !okStage(st))) return msg(out, "Każdy etap musi mieć nazwę po polsku.", true);
      if (!data.stages.length) return msg(out, "Dodaj chociaż jeden etap.", true);
    } else if (kind === "parts") {
      if (data.parts.some((pt) => !okPart(pt))) return msg(out, "Każda część musi mieć nazwę po polsku.", true);
    } else if (kind === "faq") {
      if (data.faq.some((f) => !okFaq(f))) return msg(out, "Każde pytanie musi mieć treść i odpowiedź po polsku.", true);
    }
    data.stages = data.stages.filter(okStage);
    data.parts = data.parts.filter(okPart);
    data.faq = data.faq.filter(okFaq);
    setBusy(true);
    msg(out, "Zapisuję…");
    try {
      const shas = await commitFiles({
        texts: [{ path: CONFIG.projectPath, text: JSON.stringify(data, null, 2) + "\n", sha: state.projectSha }],
        message: kind === "day" ? (data.start ? "Panel: start licznika dni (" + data.start + ")" : "Panel: wyłącz licznik dni")
          : ({ stages: "Panel: etapy budowy", parts: "Panel: lista części", faq: "Panel: pytania i odpowiedzi", links: "Panel: linki" })[kind],
      });
      state.projectSha = shas[CONFIG.projectPath];
      state.project = data;
      state.projDirty = false;
      renderStages();
      renderParts();
      renderDay();
      renderFaq();
      renderLinks();
      msg(out, "Gotowe. Strona odświeży się za ok. minutę.");
    } catch (e) {
      msg(out, explain(e), true);
      if (e.status === 409 || e.status === 422) await fetchProject().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  function showTab(name) {
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    ["posts", "stages", "parts", "faq", "links"].forEach((t) => ($("tab-" + t).hidden = t !== name));
  }

  function explain(e) {
    if (e.status === 401) return "Token wygasł albo został usunięty. Kliknij „Nie pamiętam hasła” i ustaw nowy.";
    if (e.status === 403) return "Brak uprawnień albo limit zapytań GitHuba. Spróbuj za chwilę.";
    if (e.status === 404) return "Token nie ma dostępu do repozytorium strony.";
    if (e.status === 409 || e.status === 422) return "Plik zmienił się w międzyczasie. Odświeżyłem listę, spróbuj ponownie.";
    return e.message || "Coś poszło nie tak.";
  }

  // ---------- Wpisy ----------
  async function fetchPosts() {
    const f = await getFile(CONFIG.postsPath);
    state.postsSha = f.sha;
    state.posts = f.text ? sanitizeList(JSON.parse(f.text)) : [];
    renderList();
  }
  // Kanał RSS — tworzony od nowa przy każdym zapisie wpisów
  function buildFeed(list) {
    const x = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
    const site = "https://" + CONFIG.repo + "/";
    const items = list.slice(0, 30).map((p) => {
      const url = site + "blog.html#post-" + p.id;
      const html = p.text.split(/\n{2,}/).map((s) => "<p>" + x(s) + "</p>").join("") + (p.images || []).map((im) => '<p><img src="' + site + im.src + '" alt="' + x(im.alt) + '"></p>').join("");
      return "    <item>\n      <title>" + x(p.title) + "</title>\n      <link>" + url + '</link>\n      <guid isPermaLink="true">' + url + "</guid>\n      <pubDate>" + new Date(p.date + "T12:00:00Z").toUTCString() + "</pubDate>\n      <description>" + x(html) + "</description>\n    </item>\n";
    }).join("");
    return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>PROJECT MOVO</title>\n    <link>' + site + "</link>\n    <description>Dziennik budowy kamery 360° od zera.</description>\n    <language>pl</language>\n" + items + "  </channel>\n</rss>\n";
  }
  async function commitPosts(next, message, add, remove) {
    const texts = [{ path: CONFIG.postsPath, text: JSON.stringify(next, null, 2) + "\n", sha: state.postsSha }, { path: CONFIG.feedPath, text: buildFeed(next) }];
    const shas = await commitFiles({ texts, add, remove, message });
    state.postsSha = shas[CONFIG.postsPath];
    state.posts = next;
    renderList();
  }
  async function removePost(id) {
    const p = state.posts.find((x) => x.id === id);
    if (!p || state.busy) return;
    if (!confirm("Usunąć wpis „" + p.title + "”?")) return;
    setBusy(true);
    try {
      await commitPosts(state.posts.filter((x) => x.id !== id), "Usuń wpis: " + p.title, [], (p.images || []).flatMap((im) => [im.src, im.thumb].filter(Boolean)));
      if (state.editingId === id) resetForm();
      msg($("post-msg"), "Usunięto. Strona odświeży się za ok. minutę.");
    } catch (e) {
      msg($("post-msg"), explain(e), true);
      if (e.status === 409 || e.status === 422) await fetchPosts().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  // ---------- Logowanie / konfiguracja ----------
  async function enter(token) {
    state.token = token;
    const info = await gh(repoPath);
    if (!info.permissions || !info.permissions.push) {
      const e = new Error("Ten token nie ma prawa zapisu do repozytorium strony.");
      throw e;
    }
    await fetchPosts();
    await fetchProject();
    saveSession();
    resetForm();
    show("editor-view");
    armIdleTimer();
  }
  function logout() {
    clearSession();
    state.token = null;
    state.posts = [];
    $("password").value = "";
    show("login-view");
  }
  function checkNewPassword(a, b) {
    if (a.length < CONFIG.minPassword) return "Hasło musi mieć co najmniej " + CONFIG.minPassword + " znaków.";
    if (a !== b) return "Hasła się różnią.";
    if (/^(.)\1+$/.test(a) || /^(?:0123456789|1234567890|qwertyuiop|password|haslo)/i.test(a)) return "To hasło jest za łatwe.";
    return null;
  }
  async function saveKey(token, password, message) {
    const blob = await encryptToken(token, password);
    const existing = await getFile(CONFIG.keyPath);
    await putFile(CONFIG.keyPath, JSON.stringify(blob, null, 2) + "\n", existing.sha, message);
  }

  let idleTimer;
  function armIdleTimer() {
    clearTimeout(idleTimer);
    if (!state.token) return;
    idleTimer = setTimeout(() => {
      logout();
      msg($("login-msg"), "Wylogowano po " + CONFIG.idleMinutes + " min bezczynności.");
    }, CONFIG.idleMinutes * 60 * 1000);
  }
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, armIdleTimer, { passive: true }));

  // ---------- Zdarzenia ----------
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("login-msg");
    const wait = state.lockedUntil - Date.now();
    if (wait > 0) return msg(out, "Za dużo prób. Poczekaj " + Math.ceil(wait / 1000) + " s.", true);
    const btn = e.submitter || e.target.querySelector("button");
    btn.disabled = true;
    msg(out, "Sprawdzam…");
    try {
      const blob = await fetchKeyBlob();
      if (!blob) { show("setup-view"); return; }
      let token;
      try {
        token = await decryptToken(blob, $("password").value);
      } catch (_) {
        state.failures++;
        state.lockedUntil = Date.now() + Math.min(2 ** state.failures, 60) * 1000;
        throw new Error("Złe hasło.");
      }
      state.failures = 0;
      await enter(token);
      msg(out, "");
      $("password").value = "";
    } catch (err) {
      state.token = null;
      msg(out, err.status ? explain(err) : err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $("setup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("setup-msg");
    const token = $("setup-token").value.trim();
    const p1 = $("setup-pass").value, p2 = $("setup-pass2").value;
    if (!TOKEN_RE.test(token)) return msg(out, "To nie wygląda na token GitHuba (zaczyna się od github_pat_).", true);
    const bad = checkNewPassword(p1, p2);
    if (bad) return msg(out, bad, true);
    const btn = e.submitter || e.target.querySelector("button");
    btn.disabled = true;
    msg(out, "Sprawdzam token i szyfruję…");
    try {
      await enter(token);
      await saveKey(token, p1, "Panel: ustaw hasło");
      e.target.reset();
      msg($("post-msg"), "Gotowe! Od teraz logujesz się samym hasłem.");
    } catch (err) {
      state.token = null;
      show("setup-view");
      msg(out, err.status ? explain(err) : err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $("pass-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("pass-msg");
    const bad = checkNewPassword($("new-pass").value, $("new-pass2").value);
    if (bad) return msg(out, bad, true);
    const btn = e.submitter || e.target.querySelector("button");
    btn.disabled = true;
    msg(out, "Szyfruję…");
    try {
      await saveKey(state.token, $("new-pass").value, "Panel: zmiana hasła");
      e.target.reset();
      msg(out, "Hasło zmienione.");
    } catch (err) {
      msg(out, explain(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  $("post-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.busy) return;
    const out = $("post-msg");
    if ($("f-auto-en").checked && !$("f-title-en").value.trim() && !$("f-text-en").value.trim() && $("f-title").value.trim() && $("f-text").value.trim()) {
      setBusy(true);
      msg(out, "Tłumaczę na angielski…");
      try { await translatePostFields(); }
      catch (err) { msg($("translate-msg"), "Nie udało się przetłumaczyć — wpis pójdzie tylko po polsku. " + err.message, true); }
      finally { setBusy(false); }
    }
    let post;
    const add = [];
    try {
      const raw = { date: $("f-date").value, title: $("f-title").value, text: $("f-text").value, title_en: $("f-title-en").value, text_en: $("f-text-en").value, tags: $("f-tags").value, en_auto: state.enAuto };
      post = buildPost(raw, state.editingId);
      // nowe zdjęcia dostają nazwę pliku od id wpisu + losowy kawałek
      const base = post.id.replace(/-[0-9a-f]{6}$/, "").slice(0, 40) || "wpis";
      const imgs = state.images.map((im) => {
        if (!im.b64) return im;
        const name = CONFIG.imgDir + "/" + base + "-" + rndHex(4);
        add.push({ path: name + ".jpg", b64: im.b64 });
        add.push({ path: name + "-t.jpg", b64: im.thumbB64 });
        return { src: name + ".jpg", thumb: name + "-t.jpg", w: im.w, h: im.h, alt: im.alt, pano: im.pano === true };
      });
      post = buildPost({ ...raw, images: imgs }, post.id);
    } catch (err) {
      return msg(out, err.message, true);
    }
    const editing = !!state.editingId;
    const before = editing ? (state.posts.find((p) => p.id === post.id) || {}).images || [] : [];
    const files = (list) => list.flatMap((im) => [im.src, im.thumb].filter(Boolean));
    const keep = new Set(files(post.images || []));
    const remove = files(before).filter((f) => !keep.has(f));
    const next = editing ? state.posts.map((p) => (p.id === post.id ? post : p)) : [post, ...state.posts];
    next.sort((a, b) => b.date.localeCompare(a.date));
    setBusy(true);
    msg(out, add.length ? "Wysyłam zdjęcia i zapisuję…" : "Zapisuję…");
    try {
      await commitPosts(next, (editing ? "Edytuj wpis: " : "Nowy wpis: ") + post.title, add, remove);
      resetForm();
      msg(out, "Gotowe. Strona odświeży się za ok. minutę.");
    } catch (err) {
      msg(out, explain(err), true);
      if (err.status === 409 || err.status === 422) await fetchPosts().catch(() => {});
    } finally {
      setBusy(false);
    }
  });

  $("translate-post").addEventListener("click", async () => {
    const out = $("translate-msg");
    if (!$("f-title").value.trim() && !$("f-text").value.trim()) return msg(out, "Najpierw wpisz tytuł i treść po polsku.", true);
    if (($("f-title-en").value.trim() || $("f-text-en").value.trim()) && !confirm("Nadpisać angielską wersję?")) return;
    setBusy(true);
    msg(out, "Tłumaczę…");
    try { await translatePostFields(); msg(out, "Przetłumaczone. Przeczytaj i popraw, jeśli coś brzmi dziwnie."); }
    catch (err) { msg(out, err.message, true); }
    finally { setBusy(false); }
  });
  ["f-title-en", "f-text-en"].forEach((id) => $(id).addEventListener("input", () => (state.enAuto = false)));
  document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  $("add-stage").addEventListener("click", () => {
    if (state.project.stages.length >= CONFIG.maxStages) return;
    state.project.stages.push({ status: "later", title: "", desc: "" });
    state.projDirty = true;
    renderStages();
    const inputs = $("stage-list").querySelectorAll("li:last-child input");
    if (inputs[0]) inputs[0].focus();
  });
  $("add-part").addEventListener("click", () => {
    if (state.project.parts.length >= CONFIG.maxParts) return;
    state.project.parts.push({ name: "", model: "", qty: 1, status: "planned" });
    state.projDirty = true;
    renderParts();
    const inputs = $("part-list").querySelectorAll("li:last-child input");
    if (inputs[0]) inputs[0].focus();
  });
  const withBusy = (fn) => async () => { if (state.busy) return; setBusy(true); try { await fn(); } catch (e) { msg(fn.out(), e.message, true); } finally { setBusy(false); } };
  const trStages = async () => { await translateEmpty(state.project.stages, [["title", "title_en"], ["desc", "desc_en"]], $("stages-msg")); renderStages(); };
  trStages.out = () => $("stages-msg");
  const trParts = async () => { await translateEmpty(state.project.parts, [["name", "name_en"]], $("parts-msg")); renderParts(); };
  trParts.out = () => $("parts-msg");
  $("translate-stages").addEventListener("click", withBusy(trStages));
  $("translate-parts").addEventListener("click", withBusy(trParts));
  $("day-today").addEventListener("click", () => {
    if (state.project.start && !confirm("Licznik już działa od " + state.project.start + ". Zacząć liczyć od dziś?")) return;
    state.project.start = localToday();
    saveProject("day", $("day-msg"));
  });
  $("day-save").addEventListener("click", () => {
    const v = $("day-start").value;
    if (!validDate(v)) return msg($("day-msg"), "Wybierz datę startu.", true);
    state.project.start = v;
    saveProject("day", $("day-msg"));
  });
  $("day-off").addEventListener("click", () => {
    if (!confirm("Wyłączyć licznik? Zniknie ze strony.")) return;
    delete state.project.start;
    saveProject("day", $("day-msg"));
  });
  $("save-stages").addEventListener("click", () => saveProject("stages", $("stages-msg")));
  $("save-parts").addEventListener("click", () => saveProject("parts", $("parts-msg")));
  $("add-faq").addEventListener("click", () => {
    if (state.project.faq.length >= CONFIG.maxFaq) return;
    state.project.faq.push({ q: "", a: "" });
    state.projDirty = true;
    renderFaq();
    const inputs = $("faq-list").querySelectorAll("li:last-child input");
    if (inputs[0]) inputs[0].focus();
  });
  const trFaq = async () => { await translateEmpty(state.project.faq, [["q", "q_en", 150], ["a", "a_en", 1500]], $("faq-msg")); renderFaq(); };
  trFaq.out = () => $("faq-msg");
  $("translate-faq").addEventListener("click", withBusy(trFaq));
  $("save-faq").addEventListener("click", () => saveProject("faq", $("faq-msg")));
  $("save-links").addEventListener("click", () => saveProject("links", $("links-msg")));
  ["l-youtube", "l-discord", "l-tiktok"].forEach((id) => $(id).addEventListener("input", () => (state.projDirty = true)));

  $("f-images").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
  const drop = $("img-drop");
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
  drop.addEventListener("drop", (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });
  document.addEventListener("paste", (e) => {
    if ($("editor-view").classList.contains("hidden")) return;
    const files = Array.from((e.clipboardData && e.clipboardData.files) || []).filter((f) => /^image\//.test(f.type));
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  $("post-form").addEventListener("input", () => (state.dirty = true));
  window.addEventListener("beforeunload", (e) => {
    if ((state.dirty || state.projDirty) && state.token) { e.preventDefault(); e.returnValue = ""; }
  });

  $("forgot").addEventListener("click", () => {
    $("setup-title").textContent = "Nowe hasło";
    $("back-to-login").classList.remove("hidden");
    show("setup-view");
  });
  $("back-to-login").addEventListener("click", () => show("login-view"));
  $("change-pass").addEventListener("click", () => $("pass-view").classList.toggle("hidden"));
  $("cancel-edit").addEventListener("click", () => {
    if (state.dirty && !confirm("Porzucić niezapisane zmiany?")) return;
    resetForm();
  });
  $("logout").addEventListener("click", logout);

  // ---------- Start ----------
  (async function start() {
    const saved = loadSession();
    if (saved) {
      try { await enter(saved); return; } catch (_) { clearSession(); }
    }
    try {
      show((await fetchKeyBlob()) ? "login-view" : "setup-view");
    } catch (_) {
      show("login-view");
    }
  })();
})();
