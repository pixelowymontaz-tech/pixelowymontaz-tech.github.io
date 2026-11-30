// Liquid glass — załamanie światła na krawędziach szklanych elementów.
//
// Działa tylko w przeglądarkach z silnikiem Chromium (Chrome, Edge, Opera, Brave,
// Samsung Internet), bo tylko one obsługują filtr SVG w backdrop-filter.
// W pozostałych zostaje zwykłe rozmyte szkło z styles.css.
//
// Dla elementu z klasą .lg rysujemy „mapę przesunięć”: środek neutralny, a przy
// krawędzi piksele tła są przesuwane jak w soczewce. Mapa trafia do filtra SVG
// (feDisplacementMap), a filtr do backdrop-filter.
//
// Wydajność:
// - bardzo słabe urządzenia i tryb oszczędzania danych → bez załamania (samo szkło z CSS),
// - średnie urządzenia (≤ 4 rdzenie lub ≤ 4 GB) → załamanie bez tęczowych krawędzi,
// - mapa liczona w połowie rozdzielczości i tylko w pasie przy krawędzi,
// - elementy o tym samym rozmiarze dzielą jeden filtr,
// - mapy liczone dopiero, gdy element zbliża się do ekranu, w wolnej chwili przeglądarki,
// - tęczowe krawędzie (3× droższe) tylko tam, gdzie CSS ustawia --lg-chroma: 1.

(function () {
  const brands = navigator.userAgentData && navigator.userAgentData.brands;
  const isChromium = !!(brands && brands.some((b) => /Chromium/.test(b.brand)));
  const mq = (q) => window.matchMedia(q).matches;
  const conn = navigator.connection || {};
  const mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 8;
  // bardzo słabe → bez załamania; średnie → załamanie bez tęczy; mocne → wszystko
  const lowEnd = conn.saveData === true || mem <= 2 || cores <= 2;
  const lite = mem <= 4 || cores <= 4;
  if (!isChromium || lowEnd || mq("(prefers-reduced-motion: reduce)") || mq("(prefers-reduced-transparency: reduce)")) return;

  const NS = "http://www.w3.org/2000/svg";
  const RES = 0.5; // rozdzielczość mapy względem elementu (mapa jest gładka, więcej nie trzeba)
  let defs = null;
  function getDefs() {
    if (defs) return defs;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
    defs = document.createElementNS(NS, "defs");
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  // Mapa przesunięć: R = przesunięcie w poziomie, G = w pionie (128 = brak przesunięcia).
  // Liczymy tylko pas szerokości „bezel” przy krawędzi; reszta to jeden kolor.
  function makeMap(w, h, r, bezel) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(w, h);
    const d = img.data;
    new Uint32Array(d.buffer).fill(0xff808080); // neutralny środek (RGBA 128,128,128,255)
    const ix = w / 2 - r, iy = h / 2 - r;
    const band = Math.ceil(bezel + r);
    const px0 = (x, y) => {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - ix, qy = Math.abs(py) - iy;
      let dist, nx, ny;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        dist = r - len;
        nx = (qx / len) * Math.sign(px);
        ny = (qy / len) * Math.sign(py);
      } else if (qx > qy) {
        dist = r - qx; nx = Math.sign(px); ny = 0;
      } else {
        dist = r - qy; nx = 0; ny = Math.sign(py);
      }
      if (dist >= bezel) return;
      const t = Math.max(0, 1 - dist / bezel);
      const s = t * t * (3 - 2 * t);
      const i = (y * w + x) * 4;
      d[i] = 128 - nx * s * 127;
      d[i + 1] = 128 - ny * s * 127;
    };
    for (let y = 0; y < h; y++) {
      if (y < band || y >= h - band) {
        for (let x = 0; x < w; x++) px0(x, y);
      } else {
        for (let x = 0; x < band && x < w; x++) px0(x, y);
        for (let x = Math.max(band, w - band); x < w; x++) px0(x, y);
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL("image/png");
  }

  function buildFilter(id, w, h, map, scale, chroma) {
    const f = document.createElementNS(NS, "filter");
    const attrs = { id, x: 0, y: 0, width: w, height: h, filterUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" };
    Object.entries(attrs).forEach(([k, v]) => f.setAttribute(k, String(v)));
    const im = document.createElementNS(NS, "feImage");
    Object.entries({ href: map, x: 0, y: 0, width: w, height: h, preserveAspectRatio: "none", result: "map" })
      .forEach(([k, v]) => im.setAttribute(k, String(v)));
    const disp = (sc, result) => {
      const dm = document.createElementNS(NS, "feDisplacementMap");
      Object.entries({ in: "SourceGraphic", in2: "map", scale: sc, xChannelSelector: "R", yChannelSelector: "G" })
        .forEach(([k, v]) => dm.setAttribute(k, String(v)));
      if (result) dm.setAttribute("result", result);
      return dm;
    };
    f.appendChild(im);
    if (!chroma) {
      f.appendChild(disp(scale));
    } else {
      // rozszczepienie kolorów: czerwony, zielony i niebieski zakrzywiają się trochę inaczej
      const only = (src, row, result) => {
        const m = document.createElementNS(NS, "feColorMatrix");
        const rows = ["0 0 0 0 0", "0 0 0 0 0", "0 0 0 0 0"];
        rows[row] = ["1 0 0 0 0", "0 1 0 0 0", "0 0 1 0 0"][row];
        m.setAttribute("in", src);
        m.setAttribute("type", "matrix");
        m.setAttribute("values", rows.join(" ") + " 0 0 0 1 0");
        m.setAttribute("result", result);
        return m;
      };
      const blend = (a, b, result) => {
        const n = document.createElementNS(NS, "feBlend");
        n.setAttribute("in", a);
        n.setAttribute("in2", b);
        n.setAttribute("mode", "screen");
        if (result) n.setAttribute("result", result);
        return n;
      };
      f.append(
        disp(Math.round(scale * 1.04), "dr"), only("dr", 0, "r"),
        disp(scale, "dg"), only("dg", 1, "g"),
        disp(Math.round(scale * 0.96), "db"), only("db", 2, "b"),
        blend("r", "g", "rg"), blend("rg", "b")
      );
    }
    return f;
  }

  const filters = new Map(); // klucz → id filtra (wspólny dla elementów tego samego rozmiaru)
  let uid = 0;

  function apply(el) {
    // rozmiar bez transformacji — filtr działa w układzie elementu
    const w = el.offsetWidth, h = el.offsetHeight;
    if (w < 8 || h < 8 || w * h > 1600 * 900) return;
    const cs = getComputedStyle(el);
    const strength = Math.max(0.3, Math.min(2.5, parseFloat(cs.getPropertyValue("--lg-strength")) || 1));
    const chroma = !lite && parseFloat(cs.getPropertyValue("--lg-chroma")) > 0;
    const r = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, w / 2, h / 2);
    const bezel = Math.max(8, Math.min(22 * strength, Math.min(w, h) * 0.28 * Math.min(strength, 1.4)));
    const scale = Math.round(bezel * 1.3 * strength);
    const key = [w, h, Math.round(r), Math.round(bezel), scale, chroma ? 1 : 0].join(":");
    if (el.dataset.lgKey === key) return;
    el.dataset.lgKey = key;

    let id = filters.get(key);
    if (!id) {
      id = "lg-" + ++uid;
      const mw = Math.max(4, Math.round(w * RES)), mh = Math.max(4, Math.round(h * RES));
      const map = makeMap(mw, mh, r * RES, bezel * RES);
      getDefs().appendChild(buildFilter(id, w, h, map, scale, chroma));
      filters.set(key, id);
    }
    el.style.setProperty("--lg-filter", "url(#" + id + ")");
    el.classList.add("lg-on");
  }

  const idle = window.requestIdleCallback
    ? (fn) => requestIdleCallback(fn, { timeout: 500 })
    : (fn) => setTimeout(fn, 50);

  // zmiana rozmiaru (np. inny język) → nowa mapa, zbiorczo raz na klatkę
  const pending = new Set();
  let scheduled = false;
  function schedule(el) {
    pending.add(el);
    if (scheduled) return;
    scheduled = true;
    idle(() => {
      scheduled = false;
      const list = [...pending];
      pending.clear();
      list.forEach(apply);
    });
  }
  const ro = new ResizeObserver((entries) => entries.forEach((e) => e.target.dataset.lgSeen && schedule(e.target)));
  // mapę liczymy dopiero, gdy element jest blisko ekranu
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      e.target.dataset.lgSeen = "1";
      schedule(e.target);
    });
  }, { rootMargin: "300px 0px" });

  function watch(root) {
    const list = root.matches && root.matches(".lg") ? [root] : [];
    if (root.querySelectorAll) list.push(...root.querySelectorAll(".lg"));
    list.forEach((el) => {
      if (el.dataset.lgWatched) return;
      el.dataset.lgWatched = "1";
      io.observe(el);
      ro.observe(el);
    });
  }
  watch(document);
  // elementy dodawane później (okno powiększenia zdjęcia, wybór języka)
  new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && watch(n))))
    .observe(document.body, { childList: true }); // oba są dodawane wprost do <body>
})();
