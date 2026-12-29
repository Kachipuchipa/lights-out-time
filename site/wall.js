/* The wall around the room, lit by the same lamp.
 * A small WebGL shader draws plaster relief at the screen's own resolution: lamp light spreads outward
 * from the real lamp in the picture, and when it is off the window's moonlight falls across the wall.
 * It only redraws while the light is changing. Without WebGL the CSS background in style.css is used. */
(function () {
  const MAX_H = 2600; // css px; below this the wall is plain
  const MAX_PIXELS = 5e6;
  const VERT = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  const FRAG = `
precision highp float;
uniform vec2 uRes; uniform float uScale, uGlow, uDawn, uWide; uniform vec2 uLamp, uMoon; uniform sampler2D uTex;
vec3 relief(vec2 p){
  vec4 a = texture2D(uTex, p / 512.), b = texture2D(uTex, (p.yx + 137.) / 1330.);
  return vec3((a.rg - .5) * .95 + (b.gr - .5) * .8, (a.b - .5) * .6 + (b.b - .5));
}
float pane(vec2 q, vec2 c, vec2 h, float s){
  vec2 d = abs(q - c) - h;
  return (1. - smoothstep(-s, s, d.x)) * (1. - smoothstep(-s, s, d.y));
}
void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  vec2 size = uRes / uScale;
  vec3 r = relief(p);
  vec3 n = normalize(vec3(r.xy, 1.));

  // lamp: open at the top and bottom of the shade, softer through the cloth
  vec2 d = p - uLamp;
  float dist = length(d);
  float reach = mix(150., 470. + 150. * uWide, uGlow);
  float fall = 1. / (1. + pow(dist / reach, 2.2));
  float cone = smoothstep(.42, .95, abs(d.y) / (dist + 1.));
  vec3 toLamp = normalize(vec3(-d, 150.));
  float rake = clamp(1. + (dot(n, toLamp) - toLamp.z) * 1.5, .35, 1.9);
  float lamp = uGlow * fall * (.6 + .4 * cone) * rake;
  vec3 warm = mix(vec3(.30, .155, .06), vec3(.42, .275, .15), fall);

  // moonlight through the window: four panes thrown slantwise, blurrier further away
  vec2 q = p - uMoon; q.x -= q.y * .42; q /= (.8 + .35 * uWide);
  float soft = 9. + max(q.y, 0.) * .05;
  float w = pane(q, vec2(-68., -96.), vec2(60., 86.), soft) + pane(q, vec2(68., -96.), vec2(60., 86.), soft)
          + pane(q, vec2(-68., 92.), vec2(60., 86.), soft + 5.) + pane(q, vec2(68., 92.), vec2(60., 86.), soft + 5.);
  float night = 1. - uGlow;
  vec3 toMoon = normalize(vec3(-.75, -.5, .55));
  float graze = clamp(1. + (dot(n, toMoon) - toMoon.z) * 1.2, .4, 1.8);
  float sky = exp(-length((p - vec2(0., 160.)) / vec2(size.x * .8 + 200., 760.)) * 1.5);
  vec3 cool = vec3(.105, .15, .212) * (sky * .62 + w * .46) * graze * night;

  vec3 base = mix(vec3(.040, .052, .074), vec3(.082, .058, .040), smoothstep(0., .6, uGlow));
  base *= 1. + r.z * .28 + r.x * .22;
  vec3 c = base + warm * lamp * .86 + cool;
  c += vec3(.10, .055, .03) * uDawn * smoothstep(.45, 1., p.y / size.y);
  c = min(c, vec3(.32, .25, .25));
  // dither: dark gradients break into bands without it
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 160.;
  float edge = 1. - smoothstep(size.y - 320., size.y, p.y);
  gl_FragColor = vec4(c * edge, edge);
}`;

  // Tileable plaster: rg = slope, b = height
  function plaster(N) {
    let seed = 742;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const h = new Float32Array(N * N);
    for (const [cell, amp] of [[128, 1], [64, 0.7], [32, 0.5], [16, 0.34], [8, 0.24], [4, 0.17], [2, 0.12]]) {
      const m = N / cell;
      const g = Float32Array.from({ length: m * m }, rnd);
      for (let y = 0; y < N; y++) {
        const gy = Math.floor(y / cell), ty = (y % cell) / cell, sy = ty * ty * (3 - 2 * ty);
        const r0 = gy * m, r1 = ((gy + 1) % m) * m;
        for (let x = 0; x < N; x++) {
          const gx = Math.floor(x / cell), tx = (x % cell) / cell, sx = tx * tx * (3 - 2 * tx), g1 = (gx + 1) % m;
          const top = g[r0 + gx] + (g[r0 + g1] - g[r0 + gx]) * sx;
          const bot = g[r1 + gx] + (g[r1 + g1] - g[r1 + gx]) * sx;
          h[y * N + x] += (top + (bot - top) * sy) * amp;
        }
      }
    }
    const px = new Uint8Array(N * N * 4);
    const b = (v) => Math.max(0, Math.min(255, Math.round(v)));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      px[i * 4] = b(128 + (h[i] - h[y * N + ((x + 1) % N)]) * 420);
      px[i * 4 + 1] = b(128 + (h[i] - h[((y + 1) % N) * N + x]) * 420);
      px[i * 4 + 2] = b((h[i] / 3.07) * 255);
      px[i * 4 + 3] = 255;
    }
    return px;
  }

  const room = document.getElementById("bedroom-canvas");
  const canvas = document.createElement("canvas");
  canvas.className = "wall-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const gl = room && canvas.getContext("webgl", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return;

  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, "a");
  gl.vertexAttribPointer(gl.getAttribLocation(prog, "a"), 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 512, 0, gl.RGBA, gl.UNSIGNED_BYTE, plaster(512));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const U = {};
  for (const k of ["uRes", "uScale", "uGlow", "uDawn", "uWide", "uLamp", "uMoon"]) U[k] = gl.getUniformLocation(prog, k);

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let glow = 0, from = 0, to = 0, since = 0, dawn = 0, raf = 0, size = "", slow = null;

  function paint(now) {
    raf = 0;
    const t = still.matches || slow ? 1 : Math.min(1, (now - since) / 900);
    glow = from + (to - from) * (1 - Math.pow(1 - t, 3));
    const w = document.documentElement.clientWidth;
    const h = Math.min(MAX_H, document.body.offsetHeight);
    const k = Math.min(window.devicePixelRatio || 1, slow ? 1 : 2, Math.sqrt(MAX_PIXELS / (w * h)));
    if (size !== `${w},${h},${k}`) {
      size = `${w},${h},${k}`;
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      canvas.style.height = `${h}px`;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    const box = room.getBoundingClientRect();
    const [lx, ly] = (room.dataset.lamp || "0.8,0.35").split(",").map(Number);
    const wide = w > 920 ? 1 : 0;
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uScale, k);
    gl.uniform1f(U.uGlow, glow);
    gl.uniform1f(U.uDawn, dawn);
    gl.uniform1f(U.uWide, wide);
    gl.uniform2f(U.uLamp, box.left + lx * box.width, box.top + window.scrollY + ly * box.height);
    gl.uniform2f(U.uMoon, wide ? w * 0.74 : w * 0.5, box.bottom + window.scrollY + (wide ? 210 : 250));
    const began = performance.now();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (slow === null) {
      // No graphics chip: draw only the final state, at normal resolution
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      slow = performance.now() - began > 60;
      if (slow) ask();
    }
    if (t < 1) ask();
  }
  function ask() {
    if (!raf) raf = requestAnimationFrame(paint);
  }
  canvas.addEventListener("webglcontextlost", () => {
    document.body.classList.remove("has-wall");
    canvas.remove();
  });
  document.body.prepend(canvas);
  document.body.classList.add("has-wall");
  const seen = new ResizeObserver(ask);
  seen.observe(document.body);
  seen.observe(room);
  window.NightWall = {
    set(nextGlow, isDawn) {
      if (nextGlow === to && +isDawn === dawn) return;
      from = glow;
      to = nextGlow;
      dawn = +isDawn;
      since = performance.now();
      ask();
    },
  };
  ask();
})();
