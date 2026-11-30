// Liquid glass — załamanie światła na krawędziach szklanych elementów.
//
// Działa tylko w przeglądarkach z silnikiem Chromium (Chrome, Edge, Opera, Brave,
// Samsung Internet), bo tylko one obsługują filtr SVG w backdrop-filter.
// W pozostałych zostaje zwykłe rozmyte szkło z styles.css.
//
// Dla każdego elementu z klasą .lg rysujemy na canvasie „mapę przesunięć”:
// środek jest neutralny, a przy krawędzi piksele tła są przesuwane jak w soczewce.
// Mapa trafia do filtra SVG (feDisplacementMap), a filtr do backdrop-filter.

(function () {
  const isChromium = !!(navigator.userAgentData && navigator.userAgentData.brands &&
    navigator.userAgentData.brands.some((b) => /Chromium/.test(b.brand)));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    window.matchMedia("(prefers-reduced-transparency: reduce)").matches;
  if (!isChromium || reduced) return;

  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
  const defs = document.createElementNS(NS, "defs");
  svg.appendChild(defs);
  document.body.appendChild(svg);

  let uid = 0;

  // promień zaokrąglenia w px (999px = pigułka)
  function radiusOf(el, w, h) {
    const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    return Math.min(r, w / 2, h / 2);
  }

  // Mapa przesunięć: R = przesunięcie w poziomie, G = w pionie (128 = brak przesunięcia).
  function makeMap(w, h, r, bezel) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const ix = w / 2 - r, iy = h / 2 - r; // połowa „prostego” środka
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // odległość od krawędzi zaokrąglonego prostokąta (dodatnia w środku)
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
        const i = (y * w + x) * 4;
        let s = 0;
        if (dist < bezel) {
          const t = Math.max(0, 1 - dist / bezel);
          s = t * t * (3 - 2 * t); // łagodne wejście w krawędź
        }
        // tło przy krawędzi „ściągane” do środka — jak w grubym szkle
        d[i] = 128 - nx * s * 127;
        d[i + 1] = 128 - ny * s * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL("image/png");
  }

  function apply(el) {
    // rozmiar bez transformacji (np. obrót karty) — filtr działa w układzie elementu
    const w = el.offsetWidth, h = el.offsetHeight;
    if (w < 8 || h < 8 || w * h > 1600 * 900) return;
    const cs = getComputedStyle(el);
    const strength = Math.max(0.3, Math.min(2.5, parseFloat(cs.getPropertyValue("--lg-strength")) || 1));
    const chroma = parseFloat(cs.getPropertyValue("--lg-chroma")) > 0;
    const key = w + "x" + h + ":" + strength + ":" + chroma;
    if (el.dataset.lgKey === key) return;
    el.dataset.lgKey = key;

    const r = radiusOf(el, w, h);
    // szerokość „soczewki” przy krawędzi i siła przesunięcia — łagodnie, żeby nie psuć czytelności
    const bezel = Math.max(8, Math.min(22 * strength, Math.min(w, h) * 0.28 * Math.min(strength, 1.4)));
    const scale = Math.round(bezel * 1.3 * strength);

    let id = el.dataset.lgId;
    if (!id) { id = "lg-" + ++uid; el.dataset.lgId = id; }
    let f = document.getElementById(id);
    if (f) f.remove();
    f = document.createElementNS(NS, "filter");
    f.setAttribute("id", id);
    f.setAttribute("x", "0");
    f.setAttribute("y", "0");
    f.setAttribute("width", String(w));
    f.setAttribute("height", String(h));
    f.setAttribute("filterUnits", "userSpaceOnUse");
    f.setAttribute("color-interpolation-filters", "sRGB");
    const im = document.createElementNS(NS, "feImage");
    im.setAttribute("href", makeMap(w, h, r, bezel));
    im.setAttribute("x", "0");
    im.setAttribute("y", "0");
    im.setAttribute("width", String(w));
    im.setAttribute("height", String(h));
    im.setAttribute("preserveAspectRatio", "none");
    im.setAttribute("result", "map");
    const disp = (sc, result) => {
      const dm = document.createElementNS(NS, "feDisplacementMap");
      dm.setAttribute("in", "SourceGraphic");
      dm.setAttribute("in2", "map");
      dm.setAttribute("scale", String(sc));
      dm.setAttribute("xChannelSelector", "R");
      dm.setAttribute("yChannelSelector", "G");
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
        m.setAttribute("in", src);
        m.setAttribute("type", "matrix");
        const rows = ["0 0 0 0 0", "0 0 0 0 0", "0 0 0 0 0"];
        rows[row] = ["1 0 0 0 0", "0 1 0 0 0", "0 0 1 0 0"][row];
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
    defs.appendChild(f);

    el.style.setProperty("--lg-filter", "url(#" + id + ")");
    el.classList.add("lg-on");
  }

  // elementy, które zmieniają rozmiar (np. inny język), dostają nową mapę
  const pending = new Set();
  let raf = 0;
  const ro = new ResizeObserver((entries) => {
    entries.forEach((e) => pending.add(e.target));
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { pending.forEach(apply); pending.clear(); });
  });
  function watch(root) {
    (root.matches && root.matches(".lg") ? [root] : []).concat([...root.querySelectorAll(".lg")]).forEach((el) => {
      if (el.dataset.lgWatched) return;
      el.dataset.lgWatched = "1";
      ro.observe(el);
    });
  }
  watch(document);
  // elementy dodawane później (np. przyciski w powiększeniu zdjęcia)
  new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && watch(n))))
    .observe(document.body, { childList: true, subtree: true });
})();
