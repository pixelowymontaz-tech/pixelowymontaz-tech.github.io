// Wspólny skrypt dla index.html i blog.html.
// Wpisy są wstawiane wyłącznie przez textContent — nigdy jako HTML.

// ============================================================
//  KONTA W STOPCE — linki wpisuje się w panelu (zakładka „Linki”),
//  trafiają do project.json → social. Tu można wpisać domyślne.
//  Brak linku = przycisk przygaszony z dopiskiem „Wkrótce”.
// ============================================================
const SOCIAL = {
  discord: "",
  youtube: "", // kanał „Ignacy Detka” — link ustawia się w panelu
  tiktok: "",
};

(function () {
  // Ochrona przed clickjackingiem — strona nie działa osadzona w cudzej ramce
  if (window.top !== window.self) {
    document.documentElement.style.display = "none";
    try { window.top.location = window.self.location.href; } catch (_) {}
    return;
  }

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  // przy płynnym przejściu z innej podstrony menu już „jest” — bez animacji wjazdu
  window.addEventListener("pagereveal", (e) => { if (e.viewTransition) document.documentElement.classList.add("no-intro"); });

  const I18N = window.MOVO_I18N || { get: () => "en", t: () => "" };
  const lang = () => I18N.get();

  function formatDate(iso) {
    const d = new Date(iso + "T00:00:00");
    if (isNaN(d)) return "";
    return d.toLocaleDateString(lang() === "pl" ? "pl-PL" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  }

  // Wpis ma treść po polsku (title/text) i opcjonalnie po angielsku (title_en/text_en).
  // Brakująca wersja językowa → pokazujemy tę, która jest.
  function localized(p) {
    if (lang() === "en") return { title: p.title_en || p.title, text: p.text_en || p.text };
    return { title: p.title || p.title_en, text: p.text || p.text_en };
  }

  function paragraphs(text) {
    const wrap = el("div", "post-text");
    String(text || "")
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => wrap.appendChild(el("p", "", s)));
    return wrap;
  }

  // Zdjęcia: tylko pliki z naszego folderu assets/posts (nic z zewnątrz)
  const IMG_RE = /^assets\/posts\/[a-z0-9-]{1,80}\.(jpe?g|webp|png)$/;
  function postImages(p) {
    if (!Array.isArray(p.images)) return [];
    return p.images
      .filter((im) => im && typeof im.src === "string" && IMG_RE.test(im.src))
      .slice(0, 8)
      .map((im) => ({
        src: im.src,
        thumb: typeof im.thumb === "string" && IMG_RE.test(im.thumb) ? im.thumb : "",
        w: Math.max(1, Math.min(8192, im.w | 0)) || 4,
        h: Math.max(1, Math.min(8192, im.h | 0)) || 3,
        pano: im.pano === true && !!window.MOVO_360,
        alt: typeof im.alt === "string" ? im.alt.slice(0, 160) : "",
      }));
  }
  const postTags = (p) => (Array.isArray(p.tags) ? p.tags : []).filter((t) => typeof t === "string" && t).slice(0, 5);
  const postAnchor = (p) => "post-" + String(p.id || p.date).replace(/[^a-z0-9-]/gi, "").slice(0, 64);

  function renderGallery(imgs, title, short) {
    const shown = short ? imgs.slice(0, 3) : imgs;
    const g = el("div", "post-gallery" + (shown.length === 1 ? " is-single" : "") + (short ? " is-short" : ""));
    shown.forEach((im, idx) => {
      const b = el("button", "post-shot");
      b.type = "button";
      b.setAttribute("aria-label", (im.alt || title) + " — " + I18N.t("photo.open"));
      const img = el("img");
      // kafelek bierze miniaturę; duży ekran przy jednym zdjęciu może wziąć pełne
      if (im.thumb) {
        img.srcset = im.thumb + " 800w, " + im.src + " " + Math.max(im.w, im.h) + "w";
        img.sizes = shown.length === 1 ? "(min-width: 768px) 672px, 100vw" : "(min-width: 640px) 224px, 50vw";
        img.src = im.thumb;
      } else {
        img.src = im.src;
      }
      img.alt = im.alt || title;
      img.width = im.w;
      img.height = im.h;
      img.loading = "lazy";
      img.decoding = "async";
      b.appendChild(img);
      if (im.pano) { b.classList.add("is-pano"); b.appendChild(el("span", "post-shot-360", "360°")); }
      if (short && idx === shown.length - 1 && imgs.length > shown.length) {
        b.appendChild(el("span", "post-shot-more", "+" + (imgs.length - shown.length)));
      }
      b.addEventListener("click", () => openLightbox(imgs, idx, title, b));
      g.appendChild(b);
    });
    return g;
  }

  function renderPost(p, i, short) {
    const art = el("article", "reveal grid gap-2 border-t border-black/10 py-9 md:grid-cols-[170px_1fr] md:gap-10");
    art.style.transitionDelay = i * 70 + "ms";
    art.id = postAnchor(p);

    const time = el("time", "text-sm tabular-nums text-neutral-500", formatDate(p.date));
    time.dateTime = p.date;
    art.appendChild(time);

    const loc = localized(p);
    const body = el("div", "min-w-0");
    const h = el("h3", "font-display text-2xl font-semibold tracking-tight md:text-[1.75rem]");
    // na stronie głównej tytuł prowadzi do pełnego wpisu w dzienniku
    const link = el("a", "post-link", loc.title);
    link.href = (short ? "blog.html" : "") + "#" + art.id;
    h.appendChild(link);
    body.appendChild(h);
    const text = paragraphs(loc.text);
    text.className += " mt-3 max-w-2xl leading-relaxed text-neutral-600" + (short ? " line-clamp-3" : "");
    body.appendChild(text);

    if (!short && lang() === "en" && p.en_auto && p.title_en) {
      body.appendChild(el("p", "post-auto", I18N.t("post.auto")));
    }

    const imgs = postImages(p);
    if (imgs.length) body.appendChild(renderGallery(imgs, loc.title, short));

    const foot = el("div", "post-foot");
    postTags(p).forEach((t) => foot.appendChild(el("span", "", "#" + t)));
    if (!short && navigator.clipboard) {
      const share = el("button", "", I18N.t("posts.share"));
      share.type = "button";
      share.addEventListener("click", () => {
        navigator.clipboard.writeText(location.origin + location.pathname + "#" + art.id).then(() => {
          share.textContent = I18N.t("posts.shared");
          setTimeout(() => (share.textContent = I18N.t("posts.share")), 1800);
        }).catch(() => {});
      });
      foot.appendChild(share);
    }
    if (foot.childNodes.length) body.appendChild(foot);
    art.appendChild(body);
    return art;
  }

  // ---------- Powiększanie zdjęć ----------
  let lb = null;
  function openLightbox(imgs, start, title, opener) {
    if (lb) lb.close();
    let idx = start;
    const box = el("div", "lightbox");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", title);
    const fig = el("figure", "lightbox-fig");
    const img = el("img", "lightbox-img");
    const cap = el("figcaption", "lightbox-cap");
    fig.append(img, cap);
    const btn = (cls, label, txt) => {
      const b = el("button", "lightbox-btn lg " + cls, txt);
      b.type = "button";
      b.setAttribute("aria-label", label);
      return b;
    };
    const close = btn("lightbox-close", I18N.t("photo.close"), "✕");
    const prev = btn("lightbox-prev", I18N.t("photo.prev"), "←");
    const next = btn("lightbox-next", I18N.t("photo.next"), "→");
    const many = imgs.length > 1;
    if (!many) { prev.hidden = true; next.hidden = true; }
    box.append(fig, prev, next, close);

    // następne i poprzednie zdjęcie ładuje się w tle, żeby przełączanie było natychmiastowe
    let pano = null; // przeglądarka 360° dla zdjęć oznaczonych w panelu jako „360°”
    const dropPano = () => { if (pano) { pano.v.destroy(); pano.c.remove(); pano = null; } img.hidden = false; };
    function showPano(im) {
      const c = el("canvas", "lightbox-pano");
      c.setAttribute("role", "img");
      c.setAttribute("aria-label", (im.alt || title) + ". " + I18N.t("photo.pano"));
      fig.insertBefore(c, cap);
      const v = window.MOVO_360.mount(c, { src: im.src, view: 2, spin: true, wheel: true, onError: () => { if (pano) dropPano(); } });
      if (!v) return c.remove();
      pano = { v, c };
      img.hidden = true;
    }
    const warm = (i) => { if (many) new Image().src = imgs[(i + imgs.length) % imgs.length].src; };
    function show() {
      const im = imgs[idx];
      dropPano();
      img.src = im.src;
      if (im.pano) showPano(im);
      if (!reduced && img.animate) {
        img.animate([{ opacity: 0, transform: "scale(0.94)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
      }
      warm(idx + 1);
      warm(idx - 1);
      img.alt = im.alt || title;
      cap.textContent = [im.alt, pano && I18N.t("photo.pano"), many && idx + 1 + " / " + imgs.length].filter(Boolean).join("  ·  ");
      cap.hidden = !cap.textContent;
    }
    const go = (d) => { idx = (idx + d + imgs.length) % imgs.length; show(); };
    function onKey(e) {
      if (e.key === "Escape") api.close();
      else if (pano && pano.v.key(e)) return; // strzałki obracają zdjęcie 360°
      else if (e.key === "ArrowLeft" && many) go(-1);
      else if (e.key === "ArrowRight" && many) go(1);
      else if (e.key === "Tab") {
        // fokus zostaje w oknie
        const f = [...box.querySelectorAll("button:not([hidden])")];
        const i = f.indexOf(document.activeElement);
        e.preventDefault();
        f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    }
    let x0 = null;
    box.addEventListener("pointerdown", (e) => (x0 = e.clientX));
    box.addEventListener("pointerup", (e) => {
      if (x0 != null && many && !pano && Math.abs(e.clientX - x0) > 50) go(e.clientX < x0 ? 1 : -1);
      x0 = null;
    });
    box.addEventListener("click", (e) => { if (e.target === box || e.target === fig) api.close(); });
    prev.addEventListener("click", () => go(-1));
    next.addEventListener("click", () => go(1));
    close.addEventListener("click", () => api.close());

    const api = {
      close() {
        document.removeEventListener("keydown", onKey);
        dropPano();
        box.remove();
        document.documentElement.classList.remove("lb-open");
        lb = null;
        if (opener && opener.isConnected) opener.focus();
      },
    };
    lb = api;
    document.addEventListener("keydown", onKey);
    document.documentElement.classList.add("lb-open");
    document.body.appendChild(box);
    show();
    close.focus();
  }

  async function loadPosts() {
    const res = await fetch("posts.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("posts.json: " + res.status);
    const data = await res.json();
    return (Array.isArray(data) ? data : [])
      .filter((p) => p && typeof p.title === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.date))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  // ---------- Pojawianie się przy scrollu ----------
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const io =
    "IntersectionObserver" in window && !reduced
      ? new IntersectionObserver(
          (entries) =>
            entries.forEach((e) => {
              if (e.isIntersecting) {
                const t = e.target;
                t.classList.add("is-visible");
                io.unobserve(t);
                // po wejściu kasujemy opóźnienie, żeby efekty po najechaniu działały od razu
                if (t.style.transitionDelay) setTimeout(() => (t.style.transitionDelay = ""), 1300);
              }
            }),
          { threshold: 0.1, rootMargin: "0px 0px -40px 0px" }
        )
      : null;
  function observe(root) {
    root.querySelectorAll(".reveal:not(.is-visible)").forEach((n) => (io ? io.observe(n) : n.classList.add("is-visible")));
  }
  observe(document);

  // ---------- Wpisy ----------
  const containers = document.querySelectorAll("[data-posts]");
  const needsPosts = containers.length || document.querySelector("[data-latest],[data-post-count]");
  let posts = null;
  // filtr tagów w dzienniku — pokazuje się, gdy są co najmniej dwa różne tagi
  let tag = "";
  function renderTags() {
    const bar = document.querySelector("[data-tags]");
    if (!bar) return;
    const count = new Map();
    posts.forEach((p) => new Set(postTags(p)).forEach((t) => count.set(t, (count.get(t) || 0) + 1)));
    bar.hidden = count.size < 2;
    const mk = (value, label, n) => {
      const b = el("button", "", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(tag === value));
      b.appendChild(el("sup", "", String(n)));
      b.addEventListener("click", () => {
        tag = value;
        renderAll();
        const on = bar.querySelector('[aria-pressed="true"]');
        if (on) on.focus({ preventScroll: true });
      });
      return b;
    };
    const list = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    bar.replaceChildren(mk("", I18N.t("tags.all"), posts.length), ...list.map(([t, n]) => mk(t, "#" + t, n)));
  }
  function renderAll() {
    if (!posts) return;
    renderTags();
    containers.forEach((c) => {
      const limit = parseInt(c.dataset.limit || "0", 10);
      const list = limit > 0 ? posts.slice(0, limit) : tag ? posts.filter((p) => postTags(p).includes(tag)) : posts;
      c.replaceChildren(...list.map((p, i) => renderPost(p, i, limit > 0)));
      if (!list.length) {
        const box = el("div", "posts-empty reveal");
        box.appendChild(el("p", "font-display text-2xl font-semibold tracking-tight", I18N.t("posts.empty")));
        box.appendChild(el("p", "mt-2 text-sm text-neutral-500", I18N.t("posts.emptySub")));
        c.classList.remove("border-b");
        c.appendChild(box);
      }
      observe(c);
    });
    document.querySelectorAll("[data-post-count]").forEach((n) => (n.textContent = posts.length));
    document.querySelectorAll("[data-has-posts]").forEach((n) => (n.hidden = !posts.length));
    document.querySelectorAll("[data-latest]").forEach((n) => (n.textContent = posts[0] ? localized(posts[0]).title : ""));
    // bez wpisów nie pokazujemy pustego „Ostatnio:”
    document.querySelectorAll("[data-latest-row]").forEach((n) => n.classList.toggle("hidden", !posts.length));
    jumpToHash();
  }
  let jumped = false;
  function jumpToHash() {
    if (jumped || !/^#post-[a-z0-9-]+$/i.test(location.hash)) return;
    const t = document.getElementById(location.hash.slice(1));
    if (!t) return;
    jumped = true;
    t.classList.add("is-visible", "is-target");
    requestAnimationFrame(() => t.scrollIntoView({ block: "start" }));
  }
  if (needsPosts) {
    loadPosts()
      .then((list) => {
        posts = list;
        renderAll();
      })
      .catch(() => {
        containers.forEach((c) => c.replaceChildren(el("p", "py-9 text-neutral-500", I18N.t("posts.error"))));
      });
    document.addEventListener("movo:lang", renderAll);
  }

  // ---------- Etapy i części (project.json, edytowane w panelu) ----------
  const STAGE_ST = ["done", "now", "later"];
  const PART_ST = ["planned", "ordered", "have"];
  const txt = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
  let project = null;

  // licznik dni: liczy od zera do wyniku przy pierwszym pokazaniu, potem już tylko podmienia tekst
  let counted = false;
  function countUp(label, day) {
    const fmt = (v) => I18N.t("day.label").replace("{n}", v.toLocaleString(lang() === "pl" ? "pl-PL" : "en-GB"));
    if (counted || reduced || day < 3) { label.textContent = fmt(day); return; }
    counted = true;
    const t0 = performance.now(), T = Math.min(1400, 500 + day * 12);
    const step = (t) => {
      const k = Math.min(1, (t - t0) / T);
      label.textContent = fmt(Math.round(day * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderProject() {
    if (!project) return;
    const en = lang() === "en";
    const pick = (o, k, max) => txt(en ? o[k + "_en"] || o[k] : o[k] || o[k + "_en"], max);

    const stages = (Array.isArray(project.stages) ? project.stages : [])
      .filter((st) => st && (st.title || st.title_en))
      .slice(0, 8);
    document.querySelectorAll("[data-stages]").forEach((ol) => {
      if (!stages.length) return;
      ol.replaceChildren(
        ...stages.map((st, i) => {
          const status = STAGE_ST.includes(st.status) ? st.status : "later";
          const li = el("li", "stage reveal");
          li.style.transitionDelay = i * 70 + "ms";
          li.dataset.stage = status;
          const top = el("div", "flex items-center justify-between");
          top.append(el("span", "stage-num", String(i + 1).padStart(2, "0")), el("span", "stage-mark"));
          li.append(
            top,
            el("p", "stage-label", I18N.t("st." + status)),
            el("h3", "mt-1 font-display text-xl font-semibold tracking-tight", pick(st, "title", 60)),
            el("p", "stage-desc", pick(st, "desc", 200))
          );
          return li;
        })
      );
      // siatka dopasowuje się do liczby etapów
      // do 5 etapów w jednym rzędzie, więcej — w dwóch równych rzędach
      ol.style.setProperty("--stage-cols", String(stages.length <= 5 ? stages.length : Math.ceil(stages.length / 2)));
      ol.classList.add("stages-dyn");
      observe(ol);
    });
    // licznik dni budowy — tylko gdy jest data startu i już minęła (dzień startu = dzień 1)
    const m = typeof project.start === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(project.start);
    let day = 0;
    if (m) {
      const t = new Date();
      const today = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
      day = Math.floor((today - Date.UTC(+m[1], m[2] - 1, +m[3])) / 86400000) + 1;
    }
    document.querySelectorAll("[data-build-day]").forEach((n) => {
      n.hidden = !(day >= 1 && day < 100000);
      const label = n.querySelector("[data-build-day-text]");
      if (label && !n.hidden) countUp(label, day);
    });

    const now = stages.find((st) => st.status === "now");
    document.querySelectorAll("[data-now-stage]").forEach((n) => {
      if (now) n.textContent = pick(now, "title", 60);
    });

    const parts = (Array.isArray(project.parts) ? project.parts : []).filter((pt) => pt && (pt.name || pt.name_en)).slice(0, 40);
    document.querySelectorAll("[data-parts]").forEach((ul) => {
      const block = ul.closest("[data-parts-block]");
      if (block) block.hidden = !parts.length;
      ul.replaceChildren(
        ...parts.map((pt, i) => {
          const status = PART_ST.includes(pt.status) ? pt.status : "planned";
          const li = el("li", "part reveal");
          li.style.transitionDelay = Math.min(i, 10) * 50 + "ms";
          li.dataset.status = status;
          const main = el("div", "part-main");
          main.appendChild(el("span", "part-name", pick(pt, "name", 60)));
          const model = txt(pt.model, 80);
          if (model) main.appendChild(el("span", "part-model", model));
          const qty = Math.max(1, Math.min(99, pt.qty | 0));
          li.append(main, el("span", "part-qty", qty > 1 ? "×" + qty : ""), el("span", "part-status", I18N.t("parts." + status)));
          return li;
        })
      );
      observe(ul);
    });

    // pytania i odpowiedzi
    const faq = (Array.isArray(project.faq) ? project.faq : []).filter((f) => f && (f.q || f.q_en) && (f.a || f.a_en)).slice(0, 20);
    document.querySelectorAll("[data-faq]").forEach((box) => {
      const block = box.closest("[data-faq-block]");
      if (block) block.hidden = !faq.length;
      document.querySelectorAll("[data-faq-link]").forEach((a) => (a.hidden = !faq.length));
      const open = new Set([...box.querySelectorAll("details[open]")].map((d) => d.dataset.i));
      box.replaceChildren(
        ...faq.map((f, i) => {
          const d = el("details", "faq-item reveal");
          d.dataset.i = String(i);
          d.open = open.has(String(i));
          d.style.transitionDelay = Math.min(i, 8) * 60 + "ms";
          const sum = el("summary", "faq-q");
          sum.append(el("span", "faq-num", String(i + 1).padStart(2, "0")), el("span", "faq-text", pick(f, "q", 150)), el("span", "faq-icon"));
          sum.lastChild.setAttribute("aria-hidden", "true");
          const ans = paragraphs(pick(f, "a", 1500));
          ans.className = "faq-a";
          d.append(sum, ans);
          return d;
        })
      );
      observe(box);
    });
  }
  const isAdmin = /\/admin(\.html)?$/.test(location.pathname);
  if (!isAdmin) {
    fetch("/project.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || typeof data !== "object") return;
        project = data;
        renderProject();
        setupSocial();
      })
      .catch(() => {});
    document.addEventListener("movo:lang", renderProject);
  }


  // ---------- Pokaz 360° na stronie głównej ----------
  // Zdjęcie (ok. 200 KB) wczytuje się dopiero, gdy sekcja zbliża się do ekranu.
  (function demo360() {
    const box = document.querySelector("[data-v360]");
    if (!box) return;
    const poster = box.querySelector("[data-v360-poster]"), canvas = box.querySelector("[data-v360-canvas]");
    const cap = document.querySelector("[data-v360-cap]"), full = box.querySelector("[data-v360-full]");
    const tabs = [...box.querySelectorAll("[data-view]")];
    const small = "assets/demo360-2k.webp", big = "assets/demo360-4k.webp";
    const src = Math.min(window.innerWidth, 1200) * (window.devicePixelRatio || 1) > 900 && !(navigator.connection || {}).saveData ? big : small;
    let v = null, timer = 0;
    const noGl = () => {
      box.classList.remove("is-ready");
      box.classList.add("no-gl");
      poster.src = small;
      poster.alt = I18N.t("how.canvas");
      if (full) full.hidden = true;
      if (cap) { cap.dataset.i18n = "how.c1"; cap.textContent = I18N.t("how.c1"); }
    };
    const select = (n) => {
      tabs.forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.view === n)));
      if (cap) { cap.dataset.i18n = "how.c" + n; cap.textContent = I18N.t("how.c" + n); }
      if (v) v.setView(n);
    };
    const stopTour = () => clearTimeout(timer);
    tabs.forEach((b) => b.addEventListener("click", () => {
      stopTour();
      if (cap) cap.setAttribute("aria-live", "polite");
      select(+b.dataset.view);
    }));
    const start = () => {
      v = window.MOVO_360 && window.MOVO_360.mount(canvas, {
        src, view: 0, spin: true,
        onTouch: stopTour,
        onError: noGl,
        onReady() {
          box.classList.add("is-ready");
          if (reduced) return;
          // raz pokazujemy drogę: obiektywy → panorama → rozglądanie; dotknięcie przerywa
          const seen = new IntersectionObserver((es) => {
            if (!es.some((e) => e.isIntersecting)) return;
            seen.disconnect();
            timer = setTimeout(() => { select(1); timer = setTimeout(() => select(2), 4200); }, 3200);
          }, { threshold: 0.6 });
          seen.observe(box);
        },
      });
      if (!v) noGl();
    };
    if ("IntersectionObserver" in window) {
      const near = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { near.disconnect(); start(); } }, { rootMargin: "500px 0px" });
      near.observe(box);
    } else start();
    if (full && box.requestFullscreen) {
      full.hidden = false;
      full.addEventListener("click", () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else box.requestFullscreen().catch(() => {});
      });
    }
  })();

  // ---------- Duże napisy: litery wjeżdżają po kolei ----------
  // Każda litera dostaje własny <span>; czytniki ekranu czytają cały napis z aria-label.
  function splitLetters(box) {
    if (box.dataset.split) return;
    box.dataset.split = "1";
    if (!box.hasAttribute("aria-hidden")) box.setAttribute("aria-label", box.textContent.replace(/\s+/g, " ").trim());
    let i = 0;
    const walk = (node) => {
      [...node.childNodes].forEach((ch) => {
        if (ch.nodeType === 3) {
          const frag = document.createDocumentFragment();
          [...ch.textContent].forEach((c) => {
            if (/\s/.test(c)) { frag.appendChild(document.createTextNode(c)); return; }
            const s = el("span", "wm-ch", c);
            s.style.setProperty("--i", i++);
            s.setAttribute("aria-hidden", "true");
            frag.appendChild(s);
          });
          ch.replaceWith(frag);
        } else if (ch.nodeType === 1) walk(ch);
      });
    };
    walk(box);
  }
  if (!reduced) {
    const marks = document.querySelectorAll("[data-lens-text], .footer-mark");
    marks.forEach(splitLetters);
    const mio = "IntersectionObserver" in window
      ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("wm-in"); mio.unobserve(e.target); } }), { threshold: 0.2 })
      : null;
    marks.forEach((m) => (mio ? mio.observe(m) : m.classList.add("wm-in")));

    // paralaksa: napis na górze odpływa wolniej niż strona i blednie
    const hero = document.querySelector("[data-lens-text]");
    const host = hero && hero.closest("[data-lens-host]");
    if (hero && host) {
      let ticking = false;
      const update = () => {
        ticking = false;
        const y = window.scrollY, h = host.offsetHeight;
        if (y > h) return;
        const k = y / h;
        hero.style.transition = "none";
        hero.style.translate = "0 " + (y * 0.35).toFixed(1) + "px";
        hero.style.opacity = String(Math.max(0, 1 - k * 1.4).toFixed(3));
      };
      window.addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    }
  }

  // ---------- Więcej ruchu ----------
  if (!reduced) {
    // 1) Nagłówki: słowa wjeżdżają po kolei, gdy nagłówek się pojawia.
    //    Po zmianie języka i18n podmienia tekst, więc dzielimy go od nowa.
    const heads = () => document.querySelectorAll("h2.reveal, h3.reveal[data-i18n], h1.reveal[data-i18n]");
    const splitWords = (h) => {
      if (h.querySelector(".w")) return;
      const words = h.textContent.trim().split(/\s+/);
      h.replaceChildren();
      words.forEach((w, i) => {
        if (i) h.appendChild(document.createTextNode(" "));
        const s = el("span", "w", w);
        s.style.setProperty("--i", i);
        h.appendChild(s);
      });
      h.classList.add("split-w");
    };
    heads().forEach(splitWords);
    document.addEventListener("movo:lang", () => heads().forEach(splitWords));

    // 2) Liczby w celach (2×, 8K 30p, 1 PCB) odliczają od zera.
    const nums = document.querySelectorAll(".lift .logo");
    const cio = "IntersectionObserver" in window ? new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      cio.unobserve(e.target);
      const n = e.target, text = n.textContent, parts = text.split(/(\d+)/);
      if (parts.length < 2 || parts.every((p, i) => i % 2 === 0 || +p === 0)) return;
      const t0 = performance.now(), T = 1100;
      const step = (t) => {
        const k = Math.min(1, (t - t0) / T), ease = 1 - Math.pow(1 - k, 3);
        if (n.textContent !== text && k === 0) return;
        n.textContent = parts.map((p, i) => (i % 2 ? String(Math.round(+p * ease)) : p)).join("");
        if (k < 1) requestAnimationFrame(step); else n.textContent = text;
      };
      requestAnimationFrame(step);
    }), { threshold: 0.6 }) : null;
    if (cio) nums.forEach((n) => cio.observe(n));

    if (window.matchMedia("(pointer: fine)").matches) {
      // 3) Karty przechylają się w 3D za kursorem.
      const tilt = (sel, max, extra) => document.querySelectorAll(sel).forEach((c) => {
        let raf = 0;
        c.addEventListener("pointermove", (e) => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => {
            const r = c.getBoundingClientRect();
            const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
            c.style.transform = "perspective(900px) rotateX(" + (-y * max).toFixed(2) + "deg) rotateY(" + (x * max).toFixed(2) + "deg) " + extra;
          });
        });
        c.addEventListener("pointerleave", () => { cancelAnimationFrame(raf); c.style.transform = ""; });
      });
      tilt(".id-card", 10, "translateY(-4px)");
      tilt(".lift", 7, "translateY(-6px) scale(1.02)");

      // 4) Przyciski „magnetyczne” — lekko przyciągają się do kursora.
      document.querySelectorAll('.glass-nav a[href="#contact"], .social-btn, [data-copy-mail], .lightbox-btn').forEach((b) => {
        b.classList.add("magnet");
        b.addEventListener("pointermove", (e) => {
          if (b.classList.contains("is-soon")) return;
          const r = b.getBoundingClientRect();
          const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
          b.style.translate = (dx * 0.22).toFixed(1) + "px " + (dy * 0.3).toFixed(1) + "px";
        });
        b.addEventListener("pointerleave", () => (b.style.translate = ""));
      });
    }
  }

  // ---------- Odblask na szkle ----------
  // Aktualizujemy tylko szkło widoczne na ekranie i najwyżej raz na klatkę.
  if (!reduced && window.matchMedia("(pointer: fine)").matches && "IntersectionObserver" in window) {
    const visible = new Set();
    const vio = new IntersectionObserver((entries) =>
      entries.forEach((en) => (en.isIntersecting ? visible.add(en.target) : visible.delete(en.target)))
    );
    const track = () => document.querySelectorAll(".glass").forEach((g) => {
      if (g.dataset.glare) return;
      g.dataset.glare = "1";
      vio.observe(g);
    });
    track();
    // szkło dodawane później (okienko języka, powiększenie zdjęcia)
    new MutationObserver(track).observe(document.body, { childList: true });
    let px = 0, py = 0, queued = false;
    const paint = () => {
      queued = false;
      visible.forEach((g) => {
        const r = g.getBoundingClientRect();
        g.style.setProperty("--mx", px - r.left + "px");
        g.style.setProperty("--my", py - r.top + "px");
      });
    };
    document.addEventListener(
      "pointermove",
      (e) => {
        px = e.clientX;
        py = e.clientY;
        if (!queued && visible.size) { queued = true; requestAnimationFrame(paint); }
      },
      { passive: true }
    );
  }

  // ---------- Pasek postępu przewijania ----------
  const bar = document.querySelector("[data-progress]");
  if (bar) {
    let ticking = false;
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = "scaleX(" + (max > 0 ? Math.min(1, window.scrollY / max) : 0) + ")";
      ticking = false;
    };
    window.addEventListener("scroll", () => {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
    update();
  }

  // ---------- Placeholder znika, gdy zdjęcie się wczyta ----------
  document.querySelectorAll("img[data-photo]").forEach((img) => {
    const ph = img.previousElementSibling;
    const ok = () => ph && ph.remove();
    const fail = () => img.remove();
    if (img.complete) return img.naturalWidth ? ok() : fail();
    img.addEventListener("load", ok);
    img.addEventListener("error", fail);
  });

  // ---------- Konta w stopce (tylko https i właściwe domeny) ----------
  const SOCIAL_HOSTS = {
    discord: /^(www\.)?(discord\.gg|discord\.com)$/,
    youtube: /^(www\.|m\.)?(youtube\.com|youtu\.be)$/,
    tiktok: /^(www\.)?tiktok\.com$/,
  };
  // bez linku ikonka jest widoczna, ale przygaszona, z dopiskiem „Wkrótce”
  function setupSocial() {
    document.querySelectorAll("[data-social]").forEach((li) => {
      const a = li.querySelector("a");
      const kind = li.dataset.social;
      let url = null;
      const fromPanel = project && project.social && typeof project.social[kind] === "string" ? project.social[kind] : "";
      try { url = new URL(fromPanel || SOCIAL[kind] || ""); } catch (_) {}
      if (url && url.protocol === "https:" && SOCIAL_HOSTS[kind] && SOCIAL_HOSTS[kind].test(url.hostname)) {
        a.href = url.href;
        a.classList.remove("is-soon");
      } else {
        a.removeAttribute("href");
        a.classList.add("is-soon");
      }
    });
  }
  setupSocial();
  document.addEventListener("movo:lang", setupSocial);

  // ---------- E-mail składany w przeglądarce (nie ma go w kodzie wprost) ----------
  document.querySelectorAll("[data-mail]").forEach((a) => {
    const u = a.dataset.u, d = a.dataset.d;
    if (!u || !d) return;
    const addr = u + "@" + d;
    a.href = "mailto:" + addr;
    a.textContent = addr;
  });

  // ---------- Przycisk „Kopiuj” przy e-mailu ----------
  document.querySelectorAll("[data-copy-mail]").forEach((btn) => {
    const mail = document.querySelector("[data-mail]");
    if (!mail || !navigator.clipboard) { btn.remove(); return; }
    btn.addEventListener("click", () => {
      const addr = mail.dataset.u + "@" + mail.dataset.d;
      navigator.clipboard.writeText(addr).then(() => {
        btn.textContent = I18N.t("contact.copied");
        setTimeout(() => (btn.textContent = I18N.t("contact.copy")), 1800);
      }).catch(() => {});
    });
  });

  // ---------- Menu na telefonie ----------
  const menuBtn = document.querySelector("[data-menu]"), menu = document.getElementById("menu");
  if (menuBtn && menu) {
    const toggle = (open) => { menu.hidden = !open; menuBtn.setAttribute("aria-expanded", String(open)); };
    menuBtn.addEventListener("click", () => toggle(menu.hidden));
    menu.addEventListener("click", (e) => { if (e.target.closest("a")) toggle(false); });
    document.addEventListener("pointerdown", (e) => { if (!menu.hidden && !menu.contains(e.target) && !menuBtn.contains(e.target)) toggle(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { toggle(false); menuBtn.focus(); } });
  }

  // ---------- Menu robi się ciemne nad czarnymi sekcjami ----------
  const navBar = document.querySelector(".glass-nav");
  const darks = document.querySelectorAll("[data-dark]");
  if (navBar && darks.length && "IntersectionObserver" in window) {
    const under = new Set();
    const dark = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => (e.isIntersecting ? under.add(e.target) : under.delete(e.target)));
        navBar.classList.toggle("on-dark", under.size > 0);
      },
      // pasek wysokości menu na górze ekranu
      { rootMargin: "-30px 0px -" + Math.max(window.innerHeight - 70, 0) + "px 0px" }
    );
    darks.forEach((d) => dark.observe(d));
  }

  // ---------- Menu podświetla sekcję, którą właśnie oglądasz ----------
  const navLinks = document.querySelectorAll(".nav-link[href^='#']");
  if (navLinks.length && "IntersectionObserver" in window) {
    const byId = {};
    navLinks.forEach((a) => (byId[a.getAttribute("href").slice(1)] = a));
    const spy = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          const a = byId[e.target.id];
          if (!e.isIntersecting) {
            // wyjście z sekcji (np. powrót na samą górę) gasi jej podświetlenie
            if (a) a.classList.remove("is-active");
            return;
          }
          navLinks.forEach((x) => x.classList.remove("is-active"));
          if (a) a.classList.add("is-active");
        }),
      { rootMargin: "-45% 0px -50% 0px" }
    );
    document.querySelectorAll("main section[id], footer[id]").forEach((s) => spy.observe(s));
  }

  document.querySelectorAll("[data-year]").forEach((n) => (n.textContent = new Date().getFullYear()));
})();
