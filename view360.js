// Przeglądarka zdjęć 360° — czysty WebGL2, bez bibliotek.
//
// Zdjęcie 360° to płaski obraz 2:1. Dla każdego piksela ekranu liczymy, w którą stronę
// „patrzy”, i bierzemy stamtąd kolor. Zmiana widoku = inny wzór na ten kierunek,
// więc widoki mogą się w siebie płynnie zamieniać.
//
// Widoki: 0 = dwa obiektywy, 1 = panorama, 2 = rozglądanie się, 3 = mała planeta.
// Używa tego strona główna (pokaz) i powiększanie zdjęć 360° we wpisach (main.js).

(function () {
  const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

  const FRAG = `#version 300 es
precision highp float;
uniform sampler2D tex; uniform vec2 res; uniform float yaw, pitch, zoom, mixv, lensHalf; uniform int a, b;
out vec4 o;
const float PI = 3.14159265;
// osie: x = prawo, y = przód, z = góra. w = widoczność piksela, seam = odległość od szwu
vec4 view(int m, vec2 px, out float seam){
  seam = 9.;
  vec2 c = px - res * .5;
  float mn = min(res.x, res.y);
  if (m == 0) {
    bool tall = res.y > res.x * 1.05;
    float R = tall ? min(res.x * .43, res.y * .235) : min(res.y * .44, res.x * .235);
    vec2 off = tall ? vec2(0., res.y * .245) : vec2(-res.x * .245, 0.);
    bool first = tall ? c.y > 0. : c.x < 0.;
    vec2 q = (c - (first ? off : -off)) / R;
    float r = length(q), th = min(r, 1.) * lensHalf;
    vec2 n = r > 1e-5 ? q / r : vec2(0.);
    vec3 d = vec3(n.x * sin(th), cos(th), n.y * sin(th));
    if (!first) d.xy = -d.xy;
    seam = 9.;
    return vec4(d, 1. - smoothstep(1. - 1.5 / R, 1. + 1.5 / R, r));
  }
  if (m == 1) {
    float w = min(res.x, res.y * 2.);
    vec2 q = c / vec2(w * .5, w * .25);
    float lon = q.x * PI, lat = clamp(q.y, -1., 1.) * PI * .5;
    seam = abs(abs(lon) - PI * .5) * w / (2. * PI);
    float al = (1. - smoothstep(1. - 3. / w, 1. + 1. / w, abs(q.y))) * step(abs(q.x), 1.);
    return vec4(sin(lon) * cos(lat), cos(lon) * cos(lat), sin(lat), al);
  }
  if (m == 2) {
    float f = 1. / tan(zoom * .5);
    vec3 d = normalize(vec3(c / (mn * .5) / f, 1.).xzy);
    float cp = cos(pitch), sp = sin(pitch);
    return vec4(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp, 1.);
  }
  vec2 q = c / (mn * .5) * 1.15;
  float r = length(q), th = 2. * atan(r * .9);
  vec2 n = r > 1e-5 ? q / r : vec2(0.);
  return vec4(n.x * sin(th), n.y * sin(th), -cos(th), 1.);
}
void main(){
  float s1, s2;
  vec4 A = view(a, gl_FragCoord.xy, s1), B = view(b, gl_FragCoord.xy, s2);
  vec4 v = mix(A, B, mixv);
  vec3 d = normalize(v.xyz + vec3(1e-5, 2e-5, 0.));
  float u = atan(d.x, d.y) / (2. * PI) + .5 + yaw / (2. * PI);
  float w = .5 - asin(clamp(d.z, -1., 1.)) / PI;
  // pochodne liczone dwa razy, żeby na styku lewego i prawego brzegu nie było kreski
  float u2 = fract(u) ; float u3 = fract(u + .5);
  vec2 dx = vec2(dFdx(u2), dFdx(w)), dy = vec2(dFdy(u2), dFdy(w));
  if (abs(dFdx(u3)) < abs(dx.x)) dx.x = dFdx(u3);
  if (abs(dFdy(u3)) < abs(dy.x)) dy.x = dFdy(u3);
  vec3 col = textureGrad(tex, vec2(u2, w), dx * .8, dy * .8).rgb;
  float line = (a == 1 ? 1. - mixv : 0.) + (b == 1 ? mixv : 0.);
  float sd = a == 1 ? s1 : s2;
  float dash = step(.5, fract(gl_FragCoord.y / 14.));
  col = mix(col, vec3(1.), line * dash * (1. - smoothstep(.8, 1.8, sd)) * .9);
  o = vec4(col * v.w, v.w);
}`;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // canvas: gdzie rysować; opts: { src, view, spin, locked } — zwraca sterowanie albo null (brak WebGL2)
  function mount(canvas, opts) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = {};
    ["res", "yaw", "pitch", "zoom", "mixv", "a", "b", "lensHalf"].forEach((k) => (U[k] = gl.getUniformLocation(pr, k)));

    const HOME = (78 * Math.PI) / 180;
    const st = { yaw: opts.yaw || 0, pitch: 0, zoom: HOME, from: opts.view || 0, to: opts.view || 0, k: 1, vy: 0, vp: 0, spin: !!opts.spin && !calm, ready: false, seen: true, dead: false };
    let raf = 0, last = 0;

    function size() {
      const r = canvas.getBoundingClientRect();
      const lite = (navigator.hardwareConcurrency || 8) <= 4;
      const dpr = Math.min(window.devicePixelRatio || 1, lite ? 1.5 : 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr || r.width * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr || r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    }
    function draw() {
      const e = st.k < 0.5 ? 4 * st.k ** 3 : 1 - Math.pow(-2 * st.k + 2, 3) / 2;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(U.res, canvas.width, canvas.height);
      gl.uniform1f(U.yaw, st.yaw);
      gl.uniform1f(U.pitch, st.pitch);
      gl.uniform1f(U.zoom, st.zoom);
      gl.uniform1f(U.lensHalf, (92.5 * Math.PI) / 180);
      gl.uniform1f(U.mixv, e);
      gl.uniform1i(U.a, st.from);
      gl.uniform1i(U.b, st.to);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // rysujemy tylko wtedy, gdy coś się rusza i pokaz jest na ekranie
    function frame(t) {
      raf = 0;
      if (st.dead || !st.ready) return;
      const dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016);
      last = t;
      if (st.k < 1) st.k = calm ? 1 : Math.min(1, st.k + dt / 1.1);
      if (st.spin && !drag) st.yaw += dt * 0.07;
      if (!drag && (st.vy || st.vp)) {
        st.yaw += st.vy * dt;
        st.pitch = clamp(st.pitch + st.vp * dt, -1.45, 1.45);
        const f = Math.exp(-dt * 4);
        st.vy *= f; st.vp *= f;
        if (Math.abs(st.vy) + Math.abs(st.vp) < 0.01) st.vy = st.vp = 0;
      }
      draw();
      if (st.seen && (st.k < 1 || st.spin || st.vy || st.vp)) kick(); else last = 0;
    }
    function kick() { if (!raf && !st.dead) raf = requestAnimationFrame(frame); }

    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (st.dead) return;
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      let src = img;
      if (img.naturalWidth > max) {
        src = document.createElement("canvas");
        src.width = max; src.height = Math.round((img.naturalHeight * max) / img.naturalWidth);
        src.getContext("2d").drawImage(img, 0, 0, src.width, src.height);
      }
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const an = gl.getExtension("EXT_texture_filter_anisotropic");
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      st.ready = true;
      size();
      kick();
      if (opts.onReady) opts.onReady();
    };
    img.onerror = () => opts.onError && opts.onError();
    img.src = opts.src;

    // ---------- sterowanie: przeciąganie, dwa palce, kółko, klawiatura ----------
    let drag = null, pinch = 0;
    const ptr = new Map();
    const touched = () => { st.spin = false; if (opts.onTouch) opts.onTouch(); };
    const perPx = () => (st.to === 2 ? st.zoom / Math.min(canvas.clientWidth, canvas.clientHeight) : (2 * Math.PI) / Math.max(320, canvas.clientWidth));
    const zoomBy = (f) => { st.zoom = clamp(st.zoom * f, 0.5, 1.9); kick(); };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      ptr.set(e.pointerId, e);
      drag = { x: e.clientX, y: e.clientY, t: performance.now() };
      st.vy = st.vp = 0;
      pinch = 0;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      canvas.classList.add("is-drag");
      touched();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag || !ptr.has(e.pointerId)) return;
      ptr.set(e.pointerId, e);
      if (ptr.size === 2) {
        const [p, q] = [...ptr.values()];
        const d = Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY);
        if (pinch) zoomBy(pinch / d);
        pinch = d;
        return;
      }
      const now = performance.now(), k = perPx();
      const dx = (e.clientX - drag.x) * k, dy = (e.clientY - drag.y) * k, dt = Math.max(0.008, (now - drag.t) / 1000);
      st.yaw -= dx;
      if (st.to === 2) st.pitch = clamp(st.pitch + dy, -1.45, 1.45);
      st.vy = clamp(-dx / dt, -4, 4) * 0.5 + st.vy * 0.5;
      st.vp = st.to === 2 ? clamp(dy / dt, -4, 4) * 0.5 + st.vp * 0.5 : 0;
      drag = { x: e.clientX, y: e.clientY, t: now };
      kick();
    });
    const up = (e) => {
      ptr.delete(e.pointerId);
      if (ptr.size) { const p = [...ptr.values()][0]; drag = { x: p.clientX, y: p.clientY, t: performance.now() }; pinch = 0; st.vy = st.vp = 0; return; }
      if (!drag) return;
      if (calm || performance.now() - drag.t > 80) st.vy = st.vp = 0;
      drag = null;
      canvas.classList.remove("is-drag");
      kick();
    };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", (e) => {
      // na stronie kółko przewija stronę; przybliża dopiero z Ctrl albo na pełnym ekranie
      if (st.to !== 2 || !(e.ctrlKey || opts.wheel || document.fullscreenElement)) return;
      e.preventDefault();
      touched();
      zoomBy(Math.exp(clamp(e.deltaY, -60, 60) * 0.0025));
    }, { passive: false });
    const key = (e) => {
      const s = 0.12;
      if (e.key === "ArrowLeft") st.yaw -= s;
      else if (e.key === "ArrowRight") st.yaw += s;
      else if (e.key === "ArrowUp" && st.to === 2) st.pitch = clamp(st.pitch + s, -1.45, 1.45);
      else if (e.key === "ArrowDown" && st.to === 2) st.pitch = clamp(st.pitch - s, -1.45, 1.45);
      else if (e.key === "+" || e.key === "=") zoomBy(0.9);
      else if (e.key === "-") zoomBy(1.11);
      else return false;
      e.preventDefault();
      touched();
      kick();
      return true;
    };
    canvas.addEventListener("keydown", key);

    const ro = new ResizeObserver(() => { size(); if (st.ready && !st.dead) draw(); });
    ro.observe(canvas);
    const io = new IntersectionObserver((es) => { st.seen = es[es.length - 1].isIntersecting; if (st.seen) { last = 0; kick(); } });
    io.observe(canvas);
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); st.ready = false; if (opts.onError) opts.onError(); });

    return {
      key,
      zoomBy,
      setView(v) {
        if (v === st.to) return;
        st.from = st.to;
        st.to = v;
        st.k = 0;
        st.vy = st.vp = 0;
        if (v === 2 && st.from !== 2) { st.pitch = 0; st.zoom = HOME; }
        last = 0;
        kick();
      },
      destroy() {
        st.dead = true;
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        const x = gl.getExtension("WEBGL_lose_context");
        if (x) x.loseContext();
      },
    };
  }

  window.MOVO_360 = { mount };
})();
