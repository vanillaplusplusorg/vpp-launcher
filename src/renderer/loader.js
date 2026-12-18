// Main-process API: window.vanilla (src/main/preload.js).
(() => {
  'use strict';

  const api = window.vanilla;
  const { rgbToHsl, rgbToHsv, hsvToRgb, accentText, petalShade, buttonText, computeSmoke, rgbHex, hexRgb } = window.launcherColors;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const win = $('#win');

  const plural = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = id => `<svg><use href="#i-${id}"/></svg>`;
  const fmtBytes = bytes => {
    const mb = bytes / 1048576;
    if (mb >= 1024) return (mb / 1024).toFixed(1).replace('.', ',') + ' ГБ';
    if (mb >= 10) return Math.round(mb) + ' МБ';
    if (mb >= 1) return mb.toFixed(1).replace('.', ',') + ' МБ';
    return Math.max(1, Math.round(bytes / 1024)) + ' КБ';
  };
  const initialsOf = name => String(name || '?').replace(/[^A-Za-zА-Яа-я0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
  const letterIcon = (name, letters = initialsOf(name)) => {
    const h = hueOf(name);
    return `<span class="row-icon" style="background:linear-gradient(135deg,hsl(${h} 42% 40%),hsl(${(h + 40) % 360} 46% 26%))">${esc(letters)}</span>`;
  };
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  // ------------------------------------------------------------------ offline names → stock skins

  // UUID.nameUUIDFromBytes("OfflinePlayer:" + name), then DefaultPlayerSkin.get: the same face the game shows
  function md5(bytes) {
    const K = new Int32Array(64);
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0;
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const len = bytes.length, n = (((len + 8) >> 6) + 1) * 64;
    const buf = new Uint8Array(n);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(n - 8, (len * 8) >>> 0, true);
    dv.setUint32(n - 4, Math.floor(len * 8 / 2 ** 32), true);
    let a0 = 0x67452301 | 0, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476 | 0;
    const M = new Int32Array(16);
    for (let off = 0; off < n; off += 64) {
      for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        F = (F + A + K[i] + M[g]) | 0;
        A = D; D = C; C = B;
        const r = S[(i >> 4) * 4 + (i & 3)];
        B = (B + ((F << r) | (F >>> (32 - r)))) | 0;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    const out = new Uint8Array(16), ov = new DataView(out.buffer);
    ov.setInt32(0, a0, true); ov.setInt32(4, b0, true); ov.setInt32(8, c0, true); ov.setInt32(12, d0, true);
    return out;
  }

  function offlineUuid(name) {
    const b = md5(new TextEncoder().encode('OfflinePlayer:' + name));
    b[6] = (b[6] & 0x0f) | 0x30;
    b[8] = (b[8] & 0x3f) | 0x80;
    return b;
  }

  const SKINS = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri'];
  const SKIN_NAMES = { alex: 'Alex', ari: 'Ari', efe: 'Efe', kai: 'Kai', makena: 'Makena', noor: 'Noor', steve: 'Steve', sunny: 'Sunny', zuri: 'Zuri' };

  function skinOf(name) {
    const b = offlineUuid(name), dv = new DataView(b.buffer);
    // UUID.hashCode(): the four 32-bit words xor-ed; 18 stock skins, the slim nine and then the wide nine
    const hash = dv.getInt32(0) ^ dv.getInt32(4) ^ dv.getInt32(8) ^ dv.getInt32(12);
    return SKINS[(((hash % 18) + 18) % 18) % 9];
  }

  function uuidString(name) {
    const h = [...offlineUuid(name)].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function paintFace(el, name, skinUrl) {
    const stock = `url(assets/skins/${skinOf(name || 'Steve')}.png)`;
    const applyStock = () => {
      el.style.backgroundSize = '';
      el.style.backgroundPosition = '';
      el.style.backgroundImage = `${stock}, ${stock}`;
    };
    // Mojang skin CDN is often http:// — CSP only allows https:
    const rawSrc = skinUrl ? String(skinUrl).replace(/^http:\/\//i, 'https://') : '';
    let src = '';
    if (rawSrc) {
      try {
        const parsed = new URL(rawSrc);
        const host = parsed.hostname.toLowerCase();
        if (parsed.protocol === 'https:' && (host === 'textures.minecraft.net' || host === 'skinsystem.ely.by' || host.endsWith('.ely.by'))) {
          src = parsed.href;
        }
      } catch { /* ignore invalid skin url */ }
    }
    if (!src) {
      el.dataset.skin = '';
      applyStock();
      return;
    }
    el.dataset.skin = src;
    applyStock();
    const img = new Image();
    img.onload = () => {
      if (el.dataset.skin !== src) return;
      const url = `url("${src.replace(/["\\\r\n]/g, '')}")`;
      const classic = img.naturalHeight * 2 <= img.naturalWidth;
      if (classic) {
        el.style.backgroundSize = 'calc(var(--s) * 8) calc(var(--s) * 4)';
        el.style.backgroundPosition = 'calc(var(--s) * -1) calc(var(--s) * -1)';
        el.style.backgroundImage = url;
      } else {
        el.style.backgroundSize = '';
        el.style.backgroundPosition = '';
    el.style.backgroundImage = `${url}, ${url}`;
      }
    };
    img.onerror = () => { if (el.dataset.skin === src) applyStock(); };
    img.src = src;
  }

  // ------------------------------------------------------------------ state

  let boot = null;
  let returnToPlay = false;
  let phase = 'idle', launching = false;
  const state = {
    page: 'home',
    nick: '',
    accountId: '',
    accounts: [],
    ram: 4,
    mods: [],
    packs: [],
    shaders: [],
    builtin: [],
    settings: {},
  };

  let saveTimer = null;
  const pending = {};
  function save(patch, now) {
    Object.assign(state.settings, patch);
    Object.assign(pending, patch);
    clearTimeout(saveTimer);
    const flush = () => {
      const p = { ...pending };
      for (const k of Object.keys(pending)) delete pending[k];
      return api.settings(p).catch(e => toast('warn', 'Настройки не сохранились: ' + e.message, 'warn'));
    };
    if (now) return flush();
    saveTimer = setTimeout(flush, 300);
    return Promise.resolve();
  }

  // ------------------------------------------------------------------ backdrop: the menu's panoramas, parallax, particles

  // Panoramas use a 3x2 cube-face atlas; static backdrops (winter/custom) use .world with smooth parallax.
  const PANORAMAS = {
    winter: { label: 'Зима', image: 'assets/winter.jpg', particles: 'snow' },
    sakura: { label: 'Сакура', sheet: 'assets/sakura.jpg', fov: 62, sway: 4.5, parallax: 2.2, maxHalf: 60, particles: 'petals' },
    end: { label: 'Энд', sheet: 'assets/end.jpg', fov: 62, sway: 1.0, parallax: 1.0, maxHalf: 44, particles: 'dust' },
  };
  const isStaticBg = kind => kind === 'custom' || Boolean(PANORAMAS[kind]?.image);
  let shownPano = null, customBg = null, picked = null;

  const world = $('#world');
  let aimX = 0, aimY = 0, curX = 0, curY = 0, clock = 0;
  win.addEventListener('mousemove', e => {
    const r = win.getBoundingClientRect();
    aimX = (e.clientX - r.left) / r.width * 2 - 1;
    aimY = (e.clientY - r.top) / r.height * 2 - 1;
    wakeBackdrop();
  });

  const panoCanvas = $('#pano');
  let pano = null;
  function getPano() {
    if (!pano) pano = makePano(panoCanvas);
    return pano;
  }

  function makePano(cv) {
    const dpr = Math.min(1.5, devicePixelRatio || 1);
    cv.width = Math.round(1120 * dpr);
    cv.height = Math.round(680 * dpr);
    const gl = cv.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const vs = 'attribute vec2 p; varying vec2 v; void main() { v = p; gl_Position = vec4(p, 0.0, 1.0); }';
    // the menu shader's panorama(): which face a direction falls on, and where on it
    const fs = `precision highp float;
      uniform sampler2D sheet;
      uniform vec4 view;   // yaw, pitch (radians), tan(half the vertical field), aspect
      uniform float inset;
      varying vec2 v;
      vec3 face(vec3 d) {
        vec3 a = abs(d);
        vec3 fw, rt, up;
        vec2 cell;
        if (a.y >= a.x && a.y >= a.z) {
          if (d.y > 0.0) { fw = vec3(0.0, 1.0, 0.0); rt = vec3(-1.0, 0.0, 0.0); up = vec3(0.0, 0.0, -1.0); cell = vec2(1.0, 1.0); }
          else { fw = vec3(0.0, -1.0, 0.0); rt = vec3(-1.0, 0.0, 0.0); up = vec3(0.0, 0.0, 1.0); cell = vec2(2.0, 1.0); }
        } else if (a.z >= a.x) {
          if (d.z > 0.0) { fw = vec3(0.0, 0.0, 1.0); rt = vec3(-1.0, 0.0, 0.0); cell = vec2(0.0, 0.0); }
          else { fw = vec3(0.0, 0.0, -1.0); rt = vec3(1.0, 0.0, 0.0); cell = vec2(2.0, 0.0); }
          up = vec3(0.0, 1.0, 0.0);
        } else {
          if (d.x < 0.0) { fw = vec3(-1.0, 0.0, 0.0); rt = vec3(0.0, 0.0, -1.0); cell = vec2(1.0, 0.0); }
          else { fw = vec3(1.0, 0.0, 0.0); rt = vec3(0.0, 0.0, 1.0); cell = vec2(0.0, 1.0); }
          up = vec3(0.0, 1.0, 0.0);
        }
        float depth = dot(d, fw);
        vec2 uv = clamp(vec2(0.5 + 0.5 * dot(d, rt) / depth, 0.5 - 0.5 * dot(d, up) / depth), vec2(inset), vec2(1.0 - inset));
        return texture2D(sheet, (cell + uv) / vec2(3.0, 2.0)).rgb;
      }
      void main() {
        float yaw = view.x, pitch = view.y;
        vec3 forward = vec3(-sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch));
        vec3 right = vec3(-cos(yaw), 0.0, -sin(yaw));
        vec3 up = cross(right, forward);
        vec3 dir = normalize(forward + right * v.x * view.z * view.w + up * v.y * view.z);
        float s = 0.0018;
        vec3 c = face(dir) * 0.4
          + face(normalize(dir + right * s)) * 0.15 + face(normalize(dir - right * s)) * 0.15
          + face(normalize(dir + up * s)) * 0.15 + face(normalize(dir - up * s)) * 0.15;
        gl_FragColor = vec4(c, 1.0);
      }`;
    const shader = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    let program;
    try {
      program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, vs));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    } catch (e) {
      console.warn('panorama shader failed', e);
      return null;
    }
    gl.useProgram(program);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const uView = gl.getUniformLocation(program, 'view'), uInset = gl.getUniformLocation(program, 'inset');
    gl.uniform1i(gl.getUniformLocation(program, 'sheet'), 0);

    const textures = {};
    function load(id) {
      if (textures[id]) return textures[id].ready;
      const entry = textures[id] = { tex: null, faceSize: 1024 };
      entry.ready = new Promise(resolve => {
        const img = new Image();
        img.onload = () => {
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
          entry.tex = tex;
          entry.faceSize = img.naturalWidth / 3;
          resolve(true);
        };
        img.onerror = () => resolve(false);
        img.src = PANORAMAS[id].sheet;
      });
      return entry.ready;
    }

    function draw(id, yaw, pitch, tanHalf, aspect) {
      const entry = textures[id];
      if (!entry || !entry.tex) return false;
      gl.viewport(0, 0, cv.width, cv.height);
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
      gl.uniform4f(uView, yaw, pitch, tanHalf, aspect);
      gl.uniform1f(uInset, 0.75 / entry.faceSize);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    }

    return { load, draw };
  }

  function drawPano() {
    if (!pano || !shownPano) return;
    const p = PANORAMAS[shownPano];
    const rad = Math.PI / 180;
    const aspect = 1120 / 680;
    const yaw = (p.sway * Math.sin(clock * 0.11) + p.parallax * curX) * rad;
    const pitch = (1.2 * Math.sin(clock * 0.07 + 1.3) * (p.sway / 4.5) - p.parallax * 0.6 * curY) * rad;
    const tanHalf = Math.min(Math.tan(p.fov / 2 * rad), Math.tan(p.maxHalf * rad) / aspect);
    pano.draw(shownPano, yaw, pitch, tanHalf, aspect);
  }

  // Sakura petals fall; End particles rise; Winter/festive brings gentle snowfall.
  const canvas = $('#petals'), ctx = canvas.getContext('2d');
  const DUST_COLORS = ['#cdb8ff', '#b79cff', '#e4d8ff', '#a98cf5'];
  const SNOW_COLORS = ['#ffffff', '#eef7ff', '#d9eeff', '#f7fbff'];
  const PETAL_SHADES = [0.45, 0.1, 0.62, -0.1, 0.28];
  let particleKind = 'snow';
  const petals = [];
  (function sizeCanvas() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = 1120 * dpr;
    canvas.height = 680 * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  })();
  function petal(anywhere) {
    const depth = Math.random();
    if (particleKind === 'snow') {
      return {
        kind: 'snow',
        x: Math.random() * 1200 - 40,
        y: anywhere ? Math.random() * 680 : -16 - Math.random() * 140,
        size: 1.4 + depth * 2.9,
        vy: 15 + depth * 28,
        vx: -4 + (Math.random() - 0.5) * 10,
        sway: Math.random() * Math.PI * 2,
        swayAmp: 6 + depth * 12,
        crystal: depth > 0.72,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.9,
        color: SNOW_COLORS[(Math.random() * SNOW_COLORS.length) | 0],
        alpha: .38 + depth * .46,
        fade: anywhere ? 0 : 1,
      };
    }
    if (particleKind === 'dust') {
      return {
        kind: 'dust',
        x: Math.random() * 1180 - 30,
        y: anywhere ? Math.random() * 680 : 700 + Math.random() * 120,
        size: 1 + depth * 1.8,
        vy: -(6 + depth * 14),
        vx: 2 - depth * 4,
        sway: Math.random() * Math.PI * 2,
        color: DUST_COLORS[(Math.random() * DUST_COLORS.length) | 0],
        alpha: .35 + depth * .45,
        twinkle: Math.random() * Math.PI * 2,
        fade: anywhere ? 0 : 1,
      };
    }
    return {
      kind: 'petals',
      x: Math.random() * 1240 - 60,
      y: anywhere ? Math.random() * 680 : -20 - Math.random() * 120,
      size: 3 + depth * 6,
      vy: 16 + depth * 34,
      vx: -6 - depth * 18,
      sway: Math.random() * Math.PI * 2,
      spin: (Math.random() - .5) * 3,
      flip: Math.random() * Math.PI * 2,
      flipSpeed: 1.5 + Math.random() * 2.5,
      rot: Math.random() * Math.PI,
      shade: PETAL_SHADES[(Math.random() * PETAL_SHADES.length) | 0],
      alpha: .55 + depth * .4,
      fade: anywhere ? 0 : 1,
    };
  }

  // Fade out existing particles before spawning the new backdrop's particles.
  function setParticles(kind) {
    if (kind === particleKind) return;
    particleKind = kind;
    petals.forEach(p => { p.out = true; });
  }
  for (let i = 0; i < 68; i++) petals.push(Object.assign(petal(true), { fade: 1 }));

  function drawParticles(dt) {
    ctx.clearRect(0, 0, 1120, 680);
    const activeCount = particleKind === 'snow' ? petals.length : 46;
    for (let i = 0; i < petals.length; i++) {
      let p = petals[i];
      if (i >= activeCount) {
        if (!p.out || p.fade <= 0) continue;
        p.fade = Math.max(0, p.fade - dt * 1.6);
        if (p.fade <= 0) continue;
      } else if (p.out) {
        p.fade -= dt * 1.6;
        if (p.fade <= 0) p = petals[i] = petal(true);
      } else if (p.fade < 1) {
        p.fade = Math.min(1, p.fade + dt * 0.8);
      }
      p.sway += dt * 1.3;
      if (p.kind === 'snow') {
        p.x += (p.vx + Math.sin(p.sway * 0.85) * p.swayAmp - curX * (2.5 + p.size)) * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        if (p.y > 700 || p.x < -50 || p.x > 1170) petals[i] = petal(false);
        const a = p.alpha * p.fade;
        if (p.crystal) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = a * 0.92;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 1.05;
          const r = p.size * 1.55;
          ctx.beginPath();
          for (let k = 0; k < 3; k++) {
            const ang = k * Math.PI / 3;
            const cx = Math.cos(ang) * r, cy = Math.sin(ang) * r;
            ctx.moveTo(-cx, -cy);
            ctx.lineTo(cx, cy);
          }
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.globalAlpha = a * 0.22;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 2.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = a;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        continue;
      }
      if (p.kind === 'dust') {
        p.x += (p.vx + Math.sin(p.sway * 0.7) * 5 - curX * 2) * dt;
        p.y += p.vy * dt;
        p.twinkle += dt * 2.2;
        if (p.y < -20) petals[i] = petal(false);
        const a = p.alpha * p.fade * (0.7 + 0.3 * Math.sin(p.twinkle));
        ctx.globalAlpha = a * 0.22;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      p.x += (p.vx + Math.sin(p.sway) * 10 - curX * 4) * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      p.flip += p.flipSpeed * dt;
      if (p.y > 700 || p.x < -40) petals[i] = petal(false);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(Math.cos(p.flip), 1);
      ctx.globalAlpha = p.alpha * p.fade;
      ctx.fillStyle = petalShade(accentNow, p.shade);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // Pause background animation while minimized, while Minecraft runs, or when static+idle.
  let last = performance.now();
  let backdropRaf = 0;
  function backdropNeedsLoop() {
    if (document.hidden || phase === 'running') return false;
    if (!isStaticBg(picked)) return true;
    if (state.settings.particles !== false) return true;
    return Math.abs(aimX - curX) > 1e-3 || Math.abs(aimY - curY) > 1e-3;
  }
  function wakeBackdrop() {
    if (backdropRaf || !backdropNeedsLoop()) return;
    last = performance.now();
    backdropRaf = requestAnimationFrame(frame);
  }
  function frame(now) {
    backdropRaf = 0;
    const dt = Math.min(.05, (now - last) / 1000);
    last = now;
    if (!document.hidden && phase !== 'running') {
      clock += dt;
      const k = 1 - Math.exp(-3.2 * dt);
      curX += (aimX - curX) * k;
      curY += (aimY - curY) * k;
      if (isStaticBg(picked)) {
        world.style.transform = `translate(${(-curX * 14).toFixed(2)}px, ${(-curY * 9).toFixed(2)}px) scale(1.03)`;
      } else {
        drawPano();
      }
      if (state.settings.particles !== false) drawParticles(dt);
    }
    if (backdropNeedsLoop()) backdropRaf = requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && backdropRaf) { cancelAnimationFrame(backdropRaf); backdropRaf = 0; }
    else wakeBackdrop();
  });
  wakeBackdrop();

  // ------------------------------------------------------------------ pages

  const navWash = $('#navWash');
  function placeWash() {
    const btn = $(`.nav-list .nav[data-page="${state.page}"]`);
    if (btn) navWash.style.transform = `translateY(${btn.offsetTop}px)`;
  }

  function show(page, focus) {
    if (page === 'profile') page = 'accounts';
    if (page === state.page && !focus) return;
    if (state.page === 'logs' && page !== 'logs') api.logs.stop();
    if (state.page === 'accounts' && page !== 'accounts') returnToPlay = false;
    closePreview();
    state.page = page;
    $$('.nav-list .nav').forEach(b => b.classList.toggle('on', b.dataset.page === page));
    placeWash();
    $$('.page').forEach(p => {
      const on = p.dataset.page === page;
      if (on && !p.classList.contains('on')) void p.offsetWidth;
      p.classList.toggle('on', on);
    });
    win.classList.toggle('paned', page !== 'home');
    $$('.page.on .segmented').forEach(placeSeg);
    if (page === 'mods' || page === 'packs' || page === 'shaders') showShelf(page);
    if (page === 'home') pingServers();
    if (page === 'settings') { readMemory(); refreshCleanup(); }
    if (page === 'logs') loadLogs();
    if (page === 'screenshots') loadScreenshots();
    if (page === 'accounts') syncSkinView();
    window.skinView?.setActive(page === 'accounts' && phase !== 'running');
    if (focus === 'ram') setTimeout(() => {
      $('#ramBlock').animate([{ background: 'rgb(var(--accent) / .14)' }, { background: 'transparent' }],
        { duration: 1100, easing: 'ease-out', delay: 250 });
    }, 0);
  }

  document.addEventListener('click', e => {
    const go = e.target.closest('[data-page]');
    if (go && !go.classList.contains('page')) {
      show(go.dataset.page, go.dataset.focus);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) action(act.dataset.act);
  });

  async function action(name) {
    try {
      switch (name) {
        case 'folder': { const err = await api.open.path('root'); if (err) throw new Error(err); break; }
        case 'folder-mods': { const err = await api.open.path('mods'); if (err) throw new Error(err); break; }
        case 'folder-packs': { const err = await api.open.path('resourcepacks'); if (err) throw new Error(err); break; }
        case 'folder-shaders': { const err = await api.open.path('shaderpacks'); if (err) throw new Error(err); break; }
        case 'folder-logs': { const err = await api.open.path('logs'); if (err) throw new Error(err); break; }
        case 'folder-screenshots': {
          const error = await api.open.path('screenshots');
          if (error) throw new Error(error);
          break;
        }
        case 'min': await api.window.minimize(); break;
        case 'close':
          if (Object.keys(pending).length) await save({}, true);
          await api.window.close();
          break;
      }
    } catch (e) {
      toast('warn', e.message, 'warn');
    }
  }

  $('.logo-wrap').addEventListener('click', () => show('home'));

  // ------------------------------------------------------------------ status line and toast

  const statusTimers = {};
  function holdStatus(page, ic, text) {
    const el = $(`.page[data-page="${page}"] [data-status]`);
    if (!el) return;
    clearTimeout(statusTimers[page]);
    el.getAnimations().forEach(a => a.cancel());
    el.innerHTML = `<span class="chip-ic">${icon(ic)}</span><span>${esc(text)}</span>`;
  }

  function status(page, ic, text, kind = '', extra) {
    const el = $(`.page[data-page="${page}"] [data-status]`);
    if (!el) return toast(ic, text, kind);
    el.innerHTML = `<span class="chip-ic ${kind}">${icon(ic)}</span><span>${esc(text)}</span>`;
    if (extra) el.appendChild(extra);
    el.getAnimations().forEach(a => a.cancel());
    el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
      { duration: 350, easing: 'cubic-bezier(.2,.8,.2,1)' });
    clearTimeout(statusTimers[page]);
    statusTimers[page] = setTimeout(() => {
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).onfinish = () => {
        el.innerHTML = '';
        el.getAnimations().forEach(a => a.cancel());
      };
    }, extra ? 6000 : 4200);
  }

  let toastTimer;
  function toast(ic, text, kind = '') {
    const el = $('#toast');
    el.querySelector('.chip-ic').className = 'chip-ic ' + kind;
    el.querySelector('.chip-ic').innerHTML = icon(ic);
    el.querySelector('.toast-text').textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
  }

  // ------------------------------------------------------------------ rows that arrive and leave

  const EASE = 'cubic-bezier(.2,.8,.2,1)';

  function effects(row, { flash = true, shine = true } = {}) {
    if (flash) {
      let f = row.querySelector('.flash');
      if (!f) { f = document.createElement('span'); f.className = 'flash'; row.prepend(f); }
      f.animate([{ opacity: .22 }, { opacity: 0 }], { duration: 900, easing: 'cubic-bezier(.3,0,.6,1)' });
    }
    if (shine) {
      let s = row.querySelector('.shine');
      if (!s) { s = document.createElement('span'); s.className = 'shine'; row.prepend(s); }
      s.animate([{ transform: 'translateX(-120%)' }, { transform: 'translateX(260%)' }], { duration: 700, easing: 'ease-in-out' });
    }
  }

  // Expand the slot before sliding in to avoid overlapping adjacent rows.
  function arrive(wrap) {
    const row = wrap.firstElementChild;
    const h = wrap.offsetHeight;
    wrap.animate([{ height: '0px' }, { height: h + 'px' }], { duration: 260, easing: EASE });
    row.animate([{ opacity: 0, transform: 'translateX(-18px)' }, { opacity: 1, transform: 'none' }],
      { duration: 330, delay: 100, easing: EASE, fill: 'backwards' });
    setTimeout(() => effects(row), 120);
  }

  function leave(wrap, done) {
    const row = wrap.firstElementChild;
    const h = wrap.offsetHeight;
    wrap.style.pointerEvents = 'none';
    row.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(28px)' }],
      { duration: 210, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' });
    wrap.animate([{ height: h + 'px' }, { height: '0px' }], { duration: 260, delay: 170, easing: 'cubic-bezier(.45,0,.55,1)', fill: 'forwards' })
      .onfinish = () => { wrap.remove(); if (done) done(); };
  }

  // ------------------------------------------------------------------ mods

  const modList = $('#modList');
  const hueOf = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;

  function modIcon(m) {
    if (m.icon) return `<span class="row-icon has-img"><img src="${esc(m.icon)}" alt=""></span>`;
    return letterIcon(m.name);
  }

  function modRow(m) {
    const wrap = document.createElement('div');
    wrap.className = 'row-wrap';
    wrap.dataset.id = m.key;
    const badge = m.builtin
      ? (m.missing ? '<span class="pill bad">нет файла</span>' : '<span class="pill accent">встроен</span>')
      : (m.warn ? `<span class="pill warn">${esc(m.warn)}</span>` : '');
    const desc = m.builtin ? m.description : (m.description || m.file);
    wrap.innerHTML = `
      <div class="row ${m.enabled ? '' : 'off'}">
        ${modIcon(m)}
        <div class="row-text">
          <div class="row-title"><span class="name">${esc(m.name)}</span><span class="pill">${esc(m.version)}</span>${badge}</div>
          <div class="row-sub" title="${esc(m.file || '')}">${esc(desc)}</div>
        </div>
        <span class="row-meta">${m.size ? fmtBytes(m.size) : ''}</span>
        <div class="row-actions">
          ${m.builtin
            ? `<span class="lock" title="Без него клиент не запустится">${icon('lock')}</span>`
            : `<button class="switch ${m.enabled ? 'on' : ''}" data-mod-toggle title="Включить или выключить"></button>
               <button class="icon-btn danger" data-mod-remove title="Удалить">${icon('trash')}</button>`}
        </div>
      </div>`;
    return wrap;
  }

  function allMods() {
    return [...state.builtin, ...state.mods];
  }

  function modGroups() {
    const q = $('#modSearch').value.trim().toLowerCase();
    const match = m => !q || m.name.toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q) || (m.file || '').toLowerCase().includes(q);
    return [
      { key: 'builtin', label: 'Встроенные', mods: state.builtin.filter(match) },
      { key: 'user', label: 'Ваши моды', mods: state.mods.filter(match) },
    ];
  }

  function renderMods() {
    modList.innerHTML = '';
    let any = false;
    for (const g of modGroups()) {
      if (!g.mods.length && g.key === 'builtin') continue;
      const label = document.createElement('div');
      label.className = 'group-label';
      label.dataset.group = g.key;
      label.innerHTML = `${g.label} · <span>${g.mods.length}</span>`;
      modList.appendChild(label);
      const box = document.createElement('div');
      box.dataset.box = g.key;
      g.mods.forEach(m => box.appendChild(modRow(m)));
      modList.appendChild(box);
      any ||= g.mods.length > 0;
    }
    if (!state.mods.length && !$('#modSearch').value) {
      modList.insertAdjacentHTML('beforeend', '<div class="list-empty">Своих модов пока нет. Найдите их на Modrinth или CurseForge, либо добавьте .jar, .mrpack или .zip</div>');
    } else if (!any) {
      modList.insertAdjacentHTML('beforeend', '<div class="list-empty">Ничего не нашлось</div>');
    }
    countMods();
  }

  function bumpCount(nav, n) {
    if (nav && nav.textContent !== String(n)) {
      nav.textContent = n;
      nav.classList.remove('bump');
      void nav.offsetWidth;
      nav.classList.add('bump');
    }
  }

  function countMods() {
    const on = state.mods.filter(m => m.enabled).length;
    const text = `${on} ${plural(on, 'мод', 'мода', 'модов')}`;
    $$('[data-mods-text]').forEach(el => el.textContent = text);
    bumpCount($('#navMods'), on);
    const label = $('[data-group="user"] span', modList);
    if (label) label.textContent = $('[data-box="user"]', modList)?.children.length ?? state.mods.length;
  }

  async function loadMods() {
    const [list, builtin] = await Promise.all([api.mods.list(), api.mods.builtin()]);
    state.mods = list.map(m => ({ ...m, key: m.file, builtin: false }));
    state.builtin = builtin.map(b => ({
      ...b, key: b.id, builtin: true, enabled: true,
      description: b.size ? 'Нужен модам Fabric' : 'Скачается при первом запуске',
    }));
    countMods();
  }

  // Refresh external mod changes without resetting scroll position.
  let modsSignature = '';
  const signature = () => JSON.stringify(allMods().map(m => [m.key, m.enabled, m.version, m.size, m.warn || '']));
  async function refreshMods(arrivals = []) {
    try {
      const before = new Set(state.mods.map(m => m.key));
      await loadMods();
      const now = signature();
      if (now === modsSignature && !arrivals.length) return;
      modsSignature = now;
      if (shelves.mods.source === 'installed') renderMods();
      for (const m of state.mods) {
        if (!before.has(m.key) && arrivals.includes(m.key)) {
          const wrap = $(`.row-wrap[data-id="${CSS.escape(m.key)}"]`, modList);
          if (wrap) arrive(wrap);
        }
      }
    } catch (e) {
      status('mods', 'warn', 'Список модов не прочитался: ' + e.message, 'warn');
    }
  }
  addEventListener('focus', () => { if (state.page === 'mods' || state.page === 'packs' || state.page === 'shaders') showShelf(state.page); });

  modList.addEventListener('click', async e => {
    const wrap = e.target.closest('.row-wrap');
    if (!wrap) return;
    const m = state.mods.find(x => x.key === wrap.dataset.id);
    if (!m) return;
    const toggleBtn = e.target.closest('[data-mod-toggle]');
    const removeBtn = e.target.closest('[data-mod-remove]');
    if (toggleBtn) {
      if (toggleBtn.disabled) return;
      const on = !m.enabled;
      toggleBtn.disabled = true;
      try {
        await api.mods.toggle(m.file, on);
      } catch (err) {
        toggleBtn.disabled = false;
        status('mods', 'warn', `Не получилось: ${err.message}`, 'warn');
        return;
      }
      toggleBtn.disabled = false;
      m.enabled = on;
      toggleBtn.classList.toggle('on', on);
      wrap.firstElementChild.classList.toggle('off', !on);
      if (on) effects(wrap.firstElementChild, { shine: false });
      status('mods', on ? 'check' : 'minus', on ? `«${m.name}» включён` : `«${m.name}» выключен - при запуске он не загрузится`, on ? 'good' : '');
      countMods();
      modsSignature = signature();
    } else if (removeBtn) {
      if (removeBtn.disabled) return;
      removeBtn.disabled = true;
      let token;
      try {
        token = await api.mods.remove(m.file);
      } catch (err) {
        removeBtn.disabled = false;
        status('mods', 'warn', `Не получилось удалить: ${err.message}`, 'warn');
        return;
      }
      state.mods = state.mods.filter(x => x !== m);
      modsSignature = signature();
      leave(wrap, countMods);
      const undo = document.createElement('button');
      undo.className = 'undo';
      undo.innerHTML = `${icon('undo')}Вернуть`;
      undo.onclick = async () => {
        if (undo.disabled) return;
        undo.disabled = true;
        try {
          await api.mods.restore(token);
          await refreshMods([m.key]);
          status('mods', 'undo', `«${m.name}» снова на месте`, 'good');
        } catch (err) {
          undo.disabled = false;
          status('mods', 'warn', `Не вернулся: ${err.message}`, 'warn');
        }
      };
      status('mods', 'trash', `«${m.name}» удалён`, 'bad', undo);
    }
  });

  function reportModBatch(results, emptyWarn = false) {
    const added = (results || []).filter(r => !r.error);
    const failed = (results || []).filter(r => r.error);
    if (added.length === 1) {
      status('mods', 'plus', added[0].replaced ? `«${added[0].name}» обновлён` : `Мод «${added[0].name}» добавлен`, 'good');
    } else if (added.length > 1) {
      status('mods', 'plus', `Добавлено ${added.length} ${plural(added.length, 'мод', 'мода', 'модов')}`, 'good');
    } else if (emptyWarn) {
      status('mods', 'warn', 'В архиве не нашлось модов Fabric', 'warn');
    }
    if (failed.length) {
      setTimeout(() => status('mods', 'warn', `«${failed[0].file}» - ${failed[0].error}`, 'warn'), added.length ? 1400 : 0);
    }
    return added;
  }

  async function addFiles(paths) {
    if (!paths.length) return;
    if (shelves.mods.source !== 'installed') setShelfSource('mods', 'installed');
    let results;
    try {
      results = await api.mods.add(paths);
    } catch (e) {
      status('mods', 'warn', e.message, 'warn');
      return;
    }
    const added = results.filter(r => !r.error);
    await refreshMods(added.map(r => r.file));
    reportModBatch(results);
  }

  function packNote(result) {
    const name = result.name || 'Сборка';
    const got = result.downloaded || 0;
    const total = result.total || 0;
    if (!total) return `«${name}» применена`;
    if (!got) return `«${name}»: моды уже на месте`;
    return `«${name}»: поставлено ${got} ${plural(got, 'мод', 'мода', 'модов')}`;
  }

  async function importPack(file) {
    setShelfSource('mods', 'installed');
    holdStatus('mods', 'download', 'Читаем сборку…');
    const off = api.mods.onImport(p => { if (p?.text) holdStatus('mods', 'download', p.text); });
    try {
      const result = await api.mods.importPack(file);
      off();
      await refreshMods();
      if (result.kind === 'jars') {
        reportModBatch(result.results, true);
        return;
      }
      const note = packNote(result);
      const mismatch = result.minecraft && boot?.config?.minecraft && result.minecraft !== boot.config.minecraft
        ? ` · сборка для ${result.minecraft}`
        : '';
      status('mods', 'plus', note + mismatch, 'good');
    } catch (e) {
      off();
      status('mods', 'warn', e.message, 'warn');
    }
  }

  async function addDropped(paths) {
    const jars = paths.filter(p => /\.jar$/i.test(p));
    const packs = paths.filter(p => /\.(mrpack|zip)$/i.test(p));
    if (jars.length) await addFiles(jars);
    for (const file of packs) await importPack(file);
  }

  $('#modAdd').addEventListener('click', async () => addDropped(await api.pick('jar')));
  $('#modSearch').addEventListener('input', () => onShelfQuery('mods'));

  let dragDepth = 0;
  const drop = $('#drop');
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  const isImage = f => /^image\/(png|jpeg|webp)$/.test(f.type);
  addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (state.page === 'screenshots') return;
    if (dragDepth++ === 0) {
      const items = [...e.dataTransfer.items];
      const pictures = items.length > 0 && items.every(i => i.kind === 'file' && isImage(i));
      const dropHere = state.page === 'shaders'
        ? ['Отпустите, чтобы добавить шейдер', 'Файл .zip']
        : state.page === 'packs'
          ? ['Отпустите, чтобы добавить ресурспак', 'Файл .zip']
          : ['Отпустите, чтобы добавить моды', `.jar, .mrpack или .zip · Minecraft ${boot?.config.minecraft || ''}`];
      $('#dropTitle').textContent = pictures ? 'Отпустите, чтобы поставить фон' : dropHere[0];
      $('#dropSub').textContent = pictures ? 'PNG, JPG или WebP, лучше от 1920×1080' : dropHere[1];
      $('.drop-icon use').setAttribute('href', pictures ? '#i-image' : '#i-plus');
    }
    drop.classList.add('on');
  });
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; drop.classList.remove('on'); } });
  addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    drop.classList.remove('on');
    if (state.page === 'screenshots') return;
    const files = [...e.dataTransfer.files];
    const pictures = files.filter(isImage), rest = files.filter(f => !isImage(f));
    if (pictures.length) loadBackground(api.pathOf(pictures[0]));
    if (rest.length) {
      const startPage = state.page;
      const toShelf = startPage === 'packs' || startPage === 'shaders';
      const jars = rest.filter(f => /\.jar$/i.test(f.name));
      const packs = rest.filter(f => /\.mrpack$/i.test(f.name) || (!toShelf && /\.zip$/i.test(f.name)));
      const zips = rest.filter(f => /\.zip$/i.test(f.name) && toShelf);
      if (jars.length && !packs.length) {
        show('mods');
        setTimeout(() => addFiles(jars.map(f => api.pathOf(f)).filter(Boolean)), 250);
      }
      if (packs.length) {
        show('mods');
        const paths = [...jars, ...packs].map(f => api.pathOf(f)).filter(Boolean);
        setTimeout(() => addDropped(paths), 250);
      }
      if (zips.length) {
        show(startPage);
        setTimeout(() => addLocal(startPage, zips.map(f => api.pathOf(f)).filter(Boolean)), 250);
      }
    }
  });

  // ------------------------------------------------------------------ screenshots

  const screenshotsGrid = $('#screenshotsGrid');
  const screenshotsMessage = $('#screenshotsMessage');
  const screenshotsRefresh = $('#screenshotsRefresh');
  const screenshotPreview = $('#screenshotPreview');
  const screenshotImage = $('#screenshotImage');
  const screenshotStatus = $('#screenshotStatus');

  async function copyScreenshot(name) {
    try {
      await api.screenshots.copy(name);
      if (screenshotPreview.open) screenshotStatus.textContent = 'Скриншот скопирован';
      else toast('copy', 'Скриншот скопирован', 'good');
    } catch (e) {
      if (screenshotPreview.open) screenshotStatus.textContent = e.message;
      else toast('warn', e.message, 'warn');
    }
  }

  async function loadScreenshots() {
    if (screenshotsRefresh.disabled) return;
    screenshotsRefresh.disabled = true;
    screenshotsMessage.textContent = 'Загружаем скриншоты…';
    try {
      const shots = await api.screenshots.list();
      const cards = shots.map(({ name, url }) => {
        const card = document.createElement('article');
        card.className = 'screenshot-card';

        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'screenshot-thumb';
        preview.draggable = true;
        preview.dataset.screenshot = name;
        preview.dataset.url = url;
        preview.setAttribute('aria-label', `Открыть ${name}`);
        const image = document.createElement('img');
        image.loading = 'lazy';
        image.decoding = 'async';
        image.draggable = false;
        image.alt = '';
        image.src = url;
        preview.append(image);

        const footer = document.createElement('div');
        footer.className = 'screenshot-caption';
        const title = document.createElement('span');
        title.textContent = name;
        title.title = name;
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'icon-btn';
        copy.dataset.copy = name;
        copy.title = 'Копировать изображение';
        copy.setAttribute('aria-label', `Копировать ${name}`);
        copy.innerHTML = icon('copy');
        footer.append(title, copy);
        card.append(preview, footer);
        return card;
      });
      screenshotsGrid.replaceChildren(...cards);
      screenshotsMessage.textContent = shots.length ? '' : 'Скриншотов пока нет. Нажмите F2 в Minecraft, чтобы сделать снимок.';
    } catch (e) {
      screenshotsGrid.replaceChildren();
      screenshotsMessage.textContent = e.message;
    } finally {
      screenshotsRefresh.disabled = false;
    }
  }

  screenshotsGrid.addEventListener('click', e => {
    const copy = e.target.closest('[data-copy]');
    if (copy) { copyScreenshot(copy.dataset.copy); return; }
    const thumb = e.target.closest('.screenshot-thumb');
    if (!thumb) return;
    const name = thumb.dataset.screenshot;
    $('#screenshotTitle').textContent = name;
    screenshotStatus.textContent = '';
    screenshotImage.dataset.screenshot = name;
    screenshotImage.src = thumb.dataset.url;
    screenshotPreview.showModal();
  });
  screenshotsRefresh.addEventListener('click', loadScreenshots);
  $('#screenshotClose').addEventListener('click', () => screenshotPreview.close());
  $('#screenshotCopy').addEventListener('click', () => copyScreenshot(screenshotImage.dataset.screenshot));
  screenshotPreview.addEventListener('close', () => screenshotImage.removeAttribute('src'));
  screenshotImage.addEventListener('error', () => {
    screenshotStatus.textContent = 'Не удалось открыть скриншот. Попробуйте обновить список.';
  });
  document.addEventListener('dragstart', e => {
    const name = e.target instanceof Element ? e.target.closest('[data-screenshot]')?.dataset.screenshot : '';
    if (!name) return;
    e.preventDefault();
    api.screenshots.drag(name).catch(e => {
      if (screenshotPreview.open) screenshotStatus.textContent = e.message;
      else toast('warn', e.message, 'warn');
    });
  });

  // ------------------------------------------------------------------ logs

  const logState = { id: 'game', text: '', filter: '', seq: 0, lines: 0, stickBottom: true };
  const LOG_META = {
    game: 'Лог игры · latest.log',
    output: 'Консоль Java · game-output.log',
    launcher: 'Лог лаунчера · launcher.log',
  };

  function colorizeLogLine(raw) {
    const line = String(raw ?? '');
    if (/^\s+at\s|^\s+Caused by:|^\s+\.\.\. \d+ more|^\s*Exception|^\s*Error|^\s*java\.|^\s*net\.|^\s*com\./.test(line)) {
      const isHead = /^\s*(?:Caused by:|Exception|Error|java\.[a-zA-Z0-9_.]*(?:Exception|Error))/i.test(line);
      return `<span class="log-line stack${isHead ? ' stack-head' : ''}">${esc(line)}</span>`;
    }
    const mc2 = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s+\[([^/\]]+)\/(INFO|WARN|ERROR|FATAL|DEBUG|TRACE)\]\s+(\([^)]*\))\s*(.*)$/i);
    if (mc2) {
      const level = mc2[3].toLowerCase();
      return `<span class="log-line level-${level}"><span class="t">[${esc(mc2[1])}]</span> [<span class="th">${esc(mc2[2])}</span>/<span class="lv lv-${level}">${esc(mc2[3].toUpperCase())}</span>] <span class="th">${esc(mc2[4])}</span> <span class="msg">${esc(mc2[5])}</span></span>`;
    }
    const mc = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s+\[([^/\]]+)\/(INFO|WARN|ERROR|FATAL|DEBUG|TRACE)\]:?\s*(.*)$/i);
    if (mc) {
      const level = mc[3].toLowerCase();
      return `<span class="log-line level-${level}"><span class="t">[${esc(mc[1])}]</span> [<span class="th">${esc(mc[2])}</span>/<span class="lv lv-${level}">${esc(mc[3].toUpperCase())}</span>]${mc[4] ? `: <span class="msg">${esc(mc[4])}</span>` : ''}</span>`;
    }
    const iso = line.match(/^\[(\d{4}-\d{2}-\d{2}T[^\]]+)\]\s*(.*)$/);
    if (iso) {
      const rest = iso[2];
      const bad = /error|fail|exception/i.test(rest);
      const warn = /warn/i.test(rest);
      const level = bad ? 'error' : warn ? 'warn' : 'info';
      return `<span class="log-line level-${level}"><span class="t">[${esc(iso[1])}]</span> <span class="msg">${esc(rest)}</span></span>`;
    }
    const plain = line.match(/^(INFO|WARN|ERROR|FATAL|DEBUG|TRACE)\s*[:\-]?\s*(.*)$/i);
    if (plain) {
      const level = plain[1].toLowerCase();
      return `<span class="log-line level-${level}"><span class="lv lv-${level}">${esc(plain[1].toUpperCase())}</span> <span class="msg">${esc(plain[2])}</span></span>`;
    }
    if (/error|exception|failed/i.test(line)) return `<span class="log-line level-error"><span class="msg">${esc(line)}</span></span>`;
    if (/warn/i.test(line)) return `<span class="log-line level-warn"><span class="msg">${esc(line)}</span></span>`;
    return `<span class="log-line"><span class="msg">${esc(line)}</span></span>`;
  }

  function renderLogView() {
    const view = $('#logView');
    const q = logState.filter.trim().toLowerCase();
    const lines = logState.text ? logState.text.split('\n') : [];
    const matched = q ? lines.filter(line => line.toLowerCase().includes(q)) : lines;
    const nearBottom = view.scrollHeight - view.scrollTop - view.clientHeight < 48;
    if (!matched.length) {
      view.innerHTML = `<div class="log-empty">${logState.text ? 'Ничего не нашлось по фильтру' : 'Логов пока нет - запустите игру'}</div>`;
      return;
    }
    const maxPaint = 2500;
    const paint = matched.length > maxPaint ? matched.slice(-maxPaint) : matched;
    const head = matched.length > maxPaint
      ? `<div class="log-note">Показаны последние ${maxPaint} из ${matched.length}</div>`
      : '';
    view.innerHTML = head + paint.map(colorizeLogLine).join('');
    logState.lines = paint.length;
    if (logState.stickBottom || nearBottom) view.scrollTop = view.scrollHeight;
  }

  async function loadLogs({ quiet } = {}) {
    const seq = ++logState.seq;
    const requested = logState.id;
    try {
      const data = await api.logs.follow(requested);
      if (seq !== logState.seq || state.page !== 'logs' || logState.id !== requested) return;
      const same = quiet && data.id === logState.id && (data.text || '') === logState.text;
      logState.id = data.id;
      logState.text = data.text || '';
      if (same) return;
      setSeg($('#logSource'), logState.id);
      const src = (data.sources || []).find(s => s.id === logState.id);
      const bits = [LOG_META[logState.id] || 'Лог'];
      if (data.truncated) bits.push('показан хвост файла');
      if (src?.size) bits.push(fmtBytes(src.size));
      if (data.lineCount) bits.push(`${data.lineCount} строк`);
      $('#logMeta').innerHTML = `<svg class="ic"><use href="#i-log"/></svg><span>${esc(bits.join(' · '))}</span>`;
      renderLogView();
    } catch (e) {
      if (seq !== logState.seq) return;
      if (!quiet) status('logs', 'warn', e.message, 'warn');
      $('#logView').innerHTML = `<div class="log-empty">${esc(e.message)}</div>`;
    }
  }

  function appendLogChunk(text) {
    const rawLines = text.split('\n');
    if (text.endsWith('\n')) rawLines.pop();
    const q = logState.filter.trim().toLowerCase();
    const lines = q ? rawLines.filter(line => line.toLowerCase().includes(q)) : rawLines;
    if (!lines.length) return;
    const view = $('#logView');
    if (view.querySelector('.log-empty')) {
      view.innerHTML = '';
      logState.lines = 0;
    }
    view.insertAdjacentHTML('beforeend', lines.map(colorizeLogLine).join(''));
    logState.lines += lines.length;
    while (logState.lines > 2500 && view.firstElementChild) {
      view.firstElementChild.remove();
      logState.lines -= 1;
    }
    if (logState.stickBottom) view.scrollTop = view.scrollHeight;
  }

  $('#logSource').addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button?.dataset.v) return;
    logState.id = button.dataset.v;
    logState.stickBottom = true;
    setSeg($('#logSource'), logState.id);
    loadLogs();
  });
  $('#logSearch').addEventListener('input', e => {
    logState.filter = e.target.value;
    renderLogView();
  });
  $('#logRefresh').addEventListener('click', () => {
    logState.stickBottom = true;
    loadLogs();
  });
  $('#logOpenExt').addEventListener('click', async () => {
    try {
      const result = await api.logs.open(logState.id);
      if (result) toast('log', result);
    } catch (e) {
      status('logs', 'warn', e.message, 'warn');
    }
  });
  $('#logCopy').addEventListener('click', async () => {
    const q = logState.filter.trim().toLowerCase();
    const lines = logState.text ? logState.text.split('\n') : [];
    const textToCopy = q ? lines.filter(line => line.toLowerCase().includes(q)).join('\n') : (logState.text || '');
    if (!textToCopy) {
      status('logs', 'warn', 'Лог пуст', 'warn');
      return;
    }
    if (await copyText(textToCopy)) {
      status('logs', 'check', q ? 'Отфильтрованные строки скопированы' : 'Лог скопирован в буфер', 'good');
    } else {
      status('logs', 'warn', 'Не удалось скопировать', 'warn');
    }
  });
  const logShareBtn = $('#logShare');
  const logSourceLabels = { game: 'игры', output: 'консоли Java', launcher: 'лаунчера' };
  logShareBtn?.addEventListener('click', async () => {
    if (logShareBtn.disabled) return;
    const shareId = logState.id;
    const label = logSourceLabels[shareId] || '';
    logShareBtn.disabled = true;
    holdStatus('logs', 'send', 'Загружаем лог на mclo.gs…');
    try {
      const { url } = await api.logs.share(shareId);
      const link = document.createElement('a');
      link.className = 'undo';
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Открыть';
      const msg = label ? `Ссылка на лог ${label} скопирована: ${url}` : `Ссылка скопирована: ${url}`;
      status('logs', 'check', msg, 'good', link);
      if (state.page !== 'logs') toast('check', label ? `Ссылка на лог ${label} скопирована` : 'Ссылка на лог скопирована', 'good');
    } catch (e) {
      status('logs', 'warn', e.message, 'warn');
      if (state.page !== 'logs') toast('warn', e.message, 'warn');
    } finally {
      logShareBtn.disabled = false;
    }
  });
  $('#logView').addEventListener('scroll', () => {
    const view = $('#logView');
    logState.stickBottom = view.scrollHeight - view.scrollTop - view.clientHeight < 48;
  });
  api.logs.onChunk(payload => {
    if (state.page !== 'logs' || payload.id !== logState.id || (!payload.reset && !payload.text)) return;
    if (payload.reset) {
      logState.text = payload.text || '';
      renderLogView();
      return;
    }
    const sep = logState.text && !logState.text.endsWith('\n') && !payload.text.startsWith('\n') ? '\n' : '';
    logState.text += sep + payload.text;
    if (logState.text.length > 700 * 1024) {
      const cut = logState.text.indexOf('\n', logState.text.length - 512 * 1024);
      if (cut >= 0) logState.text = logState.text.slice(cut + 1);
    }
    appendLogChunk(payload.text);
  });
  addEventListener('focus', () => { if (state.page === 'logs' && !logState.text) loadLogs({ quiet: true }); });

  // ------------------------------------------------------------------ Modrinth, CurseForge, resource packs, shaders

  const shelves = {
    mods: { source: 'installed', hits: [], total: 0, category: '', seq: 0, timer: 0, loading: false },
    packs: { source: 'installed', hits: [], total: 0, category: '', seq: 0, timer: 0, loading: false },
    shaders: { source: 'installed', hits: [], total: 0, category: '', seq: 0, timer: 0, loading: false },
  };
  const SHELF = {
    mods: { kind: 'mod', list: '#modList', search: '#modSearch', source: '#modSource', placeholder: 'Поиск по модам' },
    packs: { kind: 'resourcepack', list: '#packList', search: '#packSearch', source: '#packSource', placeholder: 'Поиск по ресурспакам' },
    shaders: { kind: 'shader', list: '#shaderList', search: '#shaderSearch', source: '#shaderSource', placeholder: 'Поиск по шейдерам' },
  };
  const stateKey = { packs: 'packs', shaders: 'shaders' };

  function fmtCount(n) {
    if (n >= 1000000) return `${String(Math.round(n / 100000) / 10).replace('.', ',')} млн`;
    if (n >= 1000) return `${String(Math.round(n / 100) / 10).replace('.', ',')} тыс.`;
    return String(n || 0);
  }

  function remoteHint(page, source) {
    const mc = boot?.config.minecraft || '';
    const where = source === 'curseforge' ? 'CurseForge' : 'Modrinth';
    if (page === 'shaders') return `${where} · Minecraft ${mc}. Если Iris не стоит, он скачается вместе с шейдером`;
    if (page === 'packs') return `${where} · Minecraft ${mc}. Ресурспак включится сам`;
    return `${where} · Fabric · Minecraft ${mc}. Нажмите на мод, чтобы выбрать версию`;
  }

  function catalogIcon(hit) {
    const img = /^https:\/\//.test(hit.icon) ? `<img src="${esc(hit.icon)}" alt="">` : '';
    return `<span class="row-icon web">${esc(initialsOf(hit.name))}${img}</span>`;
  }

  function wireIcons(root) {
    $$('img', root).forEach(img => img.addEventListener('error', () => img.remove(), { once: true }));
  }

  function remoteRow(hit) {
    const wrap = document.createElement('div');
    wrap.className = 'row-wrap';
    wrap.dataset.project = hit.id;
    const sub = [hit.author, hit.description].filter(Boolean).join(' · ');
    wrap.innerHTML = `
      <div class="row remote">
        ${catalogIcon(hit)}
        <div class="row-text">
          <div class="row-title"><span class="name">${esc(hit.name)}</span><span class="pill">${esc(fmtCount(hit.downloads))}</span></div>
          <div class="row-sub">${esc(sub)}</div>
        </div>
        <div class="row-actions">
          <button class="btn wash small" data-install>${hit.installed ? 'Обновить' : 'Скачать'}</button>
        </div>
      </div>`;
    return wrap;
  }

  function renderRemote(page, from) {
    const spec = SHELF[page];
    const shelf = shelves[page];
    const list = $(spec.list);
    if (!from) list.innerHTML = '';
    if (!shelf.hits.length) {
      list.innerHTML = '<div class="list-empty">Ничего не нашлось для этой версии Minecraft</div>';
      return;
    }
    for (const hit of shelf.hits.slice(from || 0)) {
      const row = remoteRow(hit);
      wireIcons(row);
      list.appendChild(row);
    }
  }

  async function runSearch(page, append) {
    const shelf = shelves[page];
    clearTimeout(shelf.timer);
    if (shelf.source === 'installed') return;
    const spec = SHELF[page];
    if (append && (shelf.loading || shelf.hits.length >= shelf.total)) return;
    const seq = append ? shelf.seq : ++shelf.seq;
    const list = $(spec.list);
    if (!append) {
      closePreview();
      shelf.hits = [];
      shelf.total = 0;
      list.innerHTML = '<div class="list-empty">Ищем…</div>';
    }
    shelf.loading = true;
    try {
      const pageResult = await api.catalog.search(
        shelf.source, spec.kind, $(spec.search).value.trim(),
        append ? shelf.hits.length : 0,
        page === 'mods' ? shelf.category : '',
      );
      if (seq !== shelf.seq || shelf.source === 'installed') return;
      const hits = pageResult.hits || [];
      const seen = new Set(append ? shelf.hits.map(h => h.id) : []);
      const fresh = append ? hits.filter(h => !seen.has(h.id)) : hits;
      if (append && !fresh.length) {
        shelf.total = shelf.hits.length;
        return;
      }
      const from = shelf.hits.length;
      shelf.total = Math.min(pageResult.total || fresh.length, 5000);
      shelf.hits = append ? shelf.hits.concat(fresh) : fresh;
      renderRemote(page, append ? from : 0);
      if (shelf.hits.length < shelf.total && list.clientHeight > 0 && list.scrollHeight <= list.clientHeight + 4) {
        shelf.loading = false;
        await runSearch(page, true);
      }
    } catch (e) {
      if (seq !== shelf.seq || shelf.source === 'installed') return;
      if (!append) list.innerHTML = '<div class="list-empty">Поиск не удался</div>';
      status(page, 'warn', e.message, 'warn');
    } finally {
      if (seq === shelf.seq) shelf.loading = false;
    }
  }

  function queueSearch(page) {
    const shelf = shelves[page];
    clearTimeout(shelf.timer);
    shelf.timer = setTimeout(() => runSearch(page), 280);
  }

  function setShelfSource(page, source) {
    closePreview();
    const shelf = shelves[page];
    clearTimeout(shelf.timer);
    shelf.seq++;
    shelf.loading = false;
    shelf.source = source;
    const spec = SHELF[page];
    $(`.page[data-page="${page}"]`).classList.toggle('browsing', source !== 'installed');
    setSeg($(spec.source), source);
    const input = $(spec.search);
    input.placeholder = source === 'installed' ? spec.placeholder : `Поиск на ${source === 'curseforge' ? 'CurseForge' : 'Modrinth'}`;
    const hint = $(`#${spec.source.slice(1, -6)}RemoteHint`);
    if (hint) hint.textContent = remoteHint(page, source);
    if (source === 'installed') {
      if (page === 'mods') renderMods();
      else renderShelf(page);
    } else runSearch(page, false);
  }

  $('#modCats').addEventListener('wheel', e => {
    const bar = e.currentTarget;
    if (bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollLeft += e.deltaY || e.deltaX;
    e.preventDefault();
  }, { passive: false });
  $('#modCats').addEventListener('click', e => {
    const btn = e.target.closest('[data-cat]');
    if (!btn || shelves.mods.source === 'installed') return;
    shelves.mods.category = btn.dataset.cat;
    $$('#modCats button').forEach(b => b.classList.toggle('on', b === btn));
    runSearch('mods', false);
  });
  for (const page of ['mods', 'packs', 'shaders']) {
    $(SHELF[page].list).addEventListener('scroll', () => {
      const list = $(SHELF[page].list);
      const shelf = shelves[page];
      if (shelf.source === 'installed' || shelf.loading || shelf.hits.length >= shelf.total) return;
      if (list.scrollTop + list.clientHeight < list.scrollHeight - 240) return;
      runSearch(page, true);
    });
  }

  function onShelfQuery(page) {
    if (shelves[page].source === 'installed') {
      if (page === 'mods') renderMods();
      else renderShelf(page);
    } else queueSearch(page);
  }

  function showShelf(page) {
    if (shelves[page].source === 'installed') {
      if (page === 'mods') refreshMods();
      else refreshShelf(page);
    }
  }

  async function installHit(page, hit, button, versionId) {
    const idle = versionId ? 'Скачать выбранную версию' : (hit.installed ? 'Обновить' : 'Скачать');
    const isPreviewBtn = button === $('#previewInstall');
    const sameButton = () => !isPreviewBtn || (previewState.hit?.id === hit.id && previewState.page === page);
    button.disabled = true;
    button.textContent = 'Скачиваем';
    try {
      const result = await api.catalog.install(hit.source, SHELF[page].kind, hit.id, versionId || undefined);
      hit.installed = true;
      if (sameButton()) button.textContent = 'Готово';
      const extra = (result.extra || []).slice(0, 3);
      let text = `«${result.name || hit.name}» скачан`;
      if (result.iris) {
        const rest = extra.filter(name => !/iris/i.test(name));
        text = rest.length
          ? `«${result.name || hit.name}» скачан. Поставил Iris и ${rest.join(', ')}`
          : `«${result.name || hit.name}» скачан. Поставил Iris, чтобы шейдер включился`;
      }
      else if (extra.length) text = `«${result.name || hit.name}» скачан, вместе с ним: ${extra.join(', ')}`;
      status(page, 'check', text, 'good');
      const rowBtn = $(`${SHELF[page].list} .row-wrap[data-project="${CSS.escape(hit.id)}"] [data-install]`);
      if (rowBtn && rowBtn !== button) {
        rowBtn.disabled = true;
        rowBtn.textContent = 'Готово';
      }
      if (page === 'mods' || result.iris || extra.length) await refreshMods();
      if (page !== 'mods') await refreshShelf(page);
    } catch (e) {
      if (sameButton()) {
        button.disabled = false;
        button.textContent = idle;
      }
      status(page, 'warn', e.message, 'warn');
    }
  }

  function countShelf(page) {
    const items = state[stateKey[page]] || [];
    const on = items.filter(item => item.enabled).length;
    const nav = page === 'packs' ? $('#navPacks') : $('#navShaders');
    bumpCount(nav, on);
  }

  function shelfRow(page, item) {
    const wrap = document.createElement('div');
    wrap.className = 'row-wrap';
    wrap.dataset.file = item.file;
    wrap.innerHTML = `
      <div class="row ${item.enabled ? '' : 'off'}">
        ${letterIcon(item.name)}
        <div class="row-text">
          <div class="row-title"><span class="name">${esc(item.name)}</span>${item.enabled ? '<span class="pill accent">включён</span>' : ''}</div>
          <div class="row-sub">${esc(item.description || item.file)}</div>
        </div>
        <span class="row-meta">${item.folder ? 'папка' : item.size ? fmtBytes(item.size) : ''}</span>
        <div class="row-actions">
          <button class="switch ${item.enabled ? 'on' : ''}" data-shelf-toggle title="Включить или выключить"></button>
          <button class="icon-btn danger" data-shelf-remove title="Удалить">${icon('trash')}</button>
        </div>
      </div>`;
    return wrap;
  }

  function renderShelf(page) {
    const spec = SHELF[page];
    const list = $(spec.list);
    const q = $(spec.search).value.trim().toLowerCase();
    const items = (state[stateKey[page]] || []).filter(item => !q || item.name.toLowerCase().includes(q) || (item.description || '').toLowerCase().includes(q));
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = `<div class="list-empty">${q ? 'Ничего не нашлось' : page === 'shaders' ? 'Шейдеров пока нет. Найдите их на Modrinth или CurseForge' : 'Ресурспаков пока нет. Найдите их на Modrinth или CurseForge'}</div>`;
    } else items.forEach(item => list.appendChild(shelfRow(page, item)));
    countShelf(page);
  }

  async function loadShelf(page) {
    state[stateKey[page]] = await api.packs.list(SHELF[page].kind);
    countShelf(page);
  }

  async function refreshShelf(page) {
    try {
      await loadShelf(page);
      if (shelves[page].source === 'installed') renderShelf(page);
    } catch (e) {
      status(page, 'warn', e.message, 'warn');
    }
  }

  async function addLocal(page, paths) {
    if (!paths.length) return;
    if (shelves[page].source !== 'installed') setShelfSource(page, 'installed');
    try {
      const results = await api.packs.add(SHELF[page].kind, paths);
      const added = results.filter(r => !r.error);
      const failed = results.filter(r => r.error);
      await refreshShelf(page);
      if (added.length) status(page, 'plus', added.length === 1 ? `«${added[0].name}» добавлен` : `Добавлено ${added.length}`, 'good');
      if (failed.length) setTimeout(() => status(page, 'warn', `«${failed[0].file}» - ${failed[0].error}`, 'warn'), added.length ? 1400 : 0);
    } catch (e) {
      status(page, 'warn', e.message, 'warn');
    }
  }

  const previewEl = $('#preview');
  const previewState = { page: '', hit: null, versions: [], picked: '', seq: 0 };
  const VER_TYPE = { release: 'релиз', beta: 'бета', alpha: 'альфа' };

  function closePreview() {
    previewState.seq++;
    previewEl.classList.remove('on');
    previewEl.hidden = true;
  }

  function fmtDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function paintPreviewIcon(url, name) {
    const el = $('#previewIcon');
    const seq = previewState.seq;
    el.replaceChildren(document.createTextNode(initialsOf(name)));
    if (!/^https:\/\//.test(url || '')) return;
    const img = new Image();
    img.alt = '';
    img.onload = () => { if (seq === previewState.seq) el.replaceChildren(img); };
    img.src = url;
  }

  function renderVersions() {
    const box = $('#previewVersions');
    box.replaceChildren();
    const button = $('#previewInstall');
    if (!previewState.versions.length) {
      box.innerHTML = '<div class="list-empty">Для этой версии Minecraft файлов нет</div>';
      button.disabled = true;
      return;
    }
    button.disabled = false;
    button.textContent = 'Скачать выбранную версию';
    for (const version of previewState.versions) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ver' + (version.id === previewState.picked ? ' on' : '');
      const games = (version.gameVersions || []).join(', ');
      row.innerHTML = `<b>${esc(version.number)}</b><span class="pill">${esc(VER_TYPE[version.type] || 'релиз')}</span>${games ? `<span class="pill">${esc(games)}</span>` : ''}<small>${esc([fmtDate(version.date), version.filename].filter(Boolean).join(' · '))}</small>`;
      row.addEventListener('click', () => {
        const changed = previewState.picked !== version.id;
        previewState.picked = version.id;
        $$('.ver', box).forEach(el => el.classList.toggle('on', el === row));
        if (changed && button.textContent !== 'Скачиваем') {
          button.disabled = false;
          button.textContent = 'Скачать выбранную версию';
        }
      });
      box.appendChild(row);
    }
  }

  async function openPreview(page, hit) {
    const seq = ++previewState.seq;
    previewState.page = page;
    previewState.hit = hit;
    previewState.versions = [];
    previewState.picked = '';
    previewEl.hidden = false;
    previewEl.classList.add('on');
    $('#previewName').textContent = hit.name;
    $('#previewSub').textContent = [hit.author, `${fmtCount(hit.downloads)} скачиваний`].filter(Boolean).join(' · ');
    $('#previewText').textContent = hit.description || 'Загружаем описание…';
    $('#previewMc').textContent = boot?.config.minecraft || '';
    $('#previewShots').replaceChildren();
    $('#previewVersions').innerHTML = '<div class="list-empty">Загружаем версии…</div>';
    $('#previewInstall').disabled = true;
    $('#previewInstall').textContent = 'Скачать выбранную версию';
    paintPreviewIcon(hit.icon, hit.name);
    try {
      const detail = await api.catalog.project(hit.source, SHELF[page].kind, hit.id);
      if (seq !== previewState.seq) return;
      previewState.hit = { ...hit, name: detail.name || hit.name, icon: detail.icon || hit.icon };
      if (detail.icon) paintPreviewIcon(detail.icon, previewState.hit.name);
      $('#previewName').textContent = previewState.hit.name;
      $('#previewText').textContent = detail.body || detail.description || hit.description || 'Описания нет';
      const shots = $('#previewShots');
      for (const shot of detail.gallery || []) {
        if (!/^https:\/\//.test(shot.url)) continue;
        const img = document.createElement('img');
        img.src = shot.url;
        img.alt = shot.title || '';
        img.title = shot.title || '';
        shots.appendChild(img);
      }
      previewState.versions = detail.versions || [];
      previewState.picked = (previewState.versions.find(v => v.type === 'release') || previewState.versions[0])?.id || '';
      renderVersions();
    } catch (e) {
      if (seq !== previewState.seq) return;
      $('#previewVersions').innerHTML = `<div class="list-empty">${esc(e.message)}</div>`;
    }
  }

  $('#previewClose').addEventListener('click', closePreview);
  addEventListener('keydown', e => { if (e.key === 'Escape' && previewEl.classList.contains('on')) closePreview(); });
  $('#previewInstall').addEventListener('click', () => {
    const { page, hit, picked } = previewState;
    if (!hit || !picked) return;
    installHit(page, hit, $('#previewInstall'), picked);
  });

  function bindShelf(page) {
    const spec = SHELF[page];
    $(spec.source).addEventListener('click', e => {
      const button = e.target.closest('button');
      if (button?.dataset.v) setShelfSource(page, button.dataset.v);
    });
    $(spec.search).addEventListener('input', () => onShelfQuery(page));
    $(spec.list).addEventListener('click', async e => {
      const install = e.target.closest('[data-install]');
      if (install) {
        const id = install.closest('.row-wrap')?.dataset.project;
        const hit = shelves[page].hits.find(item => item.id === id);
        if (hit) installHit(page, hit, install);
        return;
      }
      const wrap = e.target.closest('.row-wrap');
      if (!wrap) return;
      if (shelves[page].source !== 'installed') {
        const hit = shelves[page].hits.find(item => item.id === wrap.dataset.project);
        if (hit) openPreview(page, hit);
        return;
      }
      const item = (state[stateKey[page]] || []).find(entry => entry.file === wrap.dataset.file);
      if (!item) return;
      const toggleBtn = e.target.closest('[data-shelf-toggle]');
      const removeBtn = e.target.closest('[data-shelf-remove]');
      if (toggleBtn) {
        if (toggleBtn.disabled) return;
        const on = !item.enabled;
        toggleBtn.disabled = true;
        try {
          await api.packs.toggle(SHELF[page].kind, item.file, on);
        } catch (err) {
          toggleBtn.disabled = false;
          status(page, 'warn', err.message, 'warn');
          return;
        }
        toggleBtn.disabled = false;
        if (page === 'shaders' && on) {
          for (const other of state.shaders) other.enabled = other === item;
        }
        item.enabled = on;
        renderShelf(page);
        const turned = $(`.row-wrap[data-file="${CSS.escape(item.file)}"] .row`, $(spec.list));
        if (turned && on) effects(turned, { shine: false });
        status(page, on ? 'check' : 'minus', on ? `«${item.name}» включён` : `«${item.name}» выключен`, on ? 'good' : '');
      } else if (removeBtn) {
        if (removeBtn.disabled) return;
        removeBtn.disabled = true;
        let token;
        try {
          token = await api.packs.remove(SHELF[page].kind, item.file);
        } catch (err) {
          removeBtn.disabled = false;
          status(page, 'warn', err.message, 'warn');
          return;
        }
        state[stateKey[page]] = state[stateKey[page]].filter(entry => entry !== item);
        leave(wrap, () => countShelf(page));
        const undo = document.createElement('button');
        undo.className = 'undo';
        undo.innerHTML = `${icon('undo')}Вернуть`;
        undo.onclick = async () => {
          if (undo.disabled) return;
          undo.disabled = true;
          try {
            await api.packs.restore(SHELF[page].kind, token);
            await refreshShelf(page);
            status(page, 'undo', `«${item.name}» снова на месте`, 'good');
          } catch (err) {
            undo.disabled = false;
            status(page, 'warn', err.message, 'warn');
          }
        };
        status(page, 'trash', `«${item.name}» удалён`, 'bad', undo);
      }
    });
  }

  bindShelf('packs');
  bindShelf('shaders');
  $('#modSource').addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button?.dataset.v) setShelfSource('mods', button.dataset.v);
  });
  $('#modList').addEventListener('click', e => {
    const install = e.target.closest('[data-install]');
    const wrap = e.target.closest('.row-wrap');
    if (!wrap || shelves.mods.source === 'installed') return;
    const hit = shelves.mods.hits.find(item => item.id === wrap.dataset.project);
    if (!hit) return;
    if (install) installHit('mods', hit, install);
    else openPreview('mods', hit);
  });
  $('#packAdd').addEventListener('click', async () => addLocal('packs', await api.pick('zip')));
  $('#shaderAdd').addEventListener('click', async () => addLocal('shaders', await api.pick('zip')));

  // ------------------------------------------------------------------ accounts

  const accList = $('#accList');
  const NICK = /^[A-Za-z0-9_]{3,16}$/;
  const KIND = { offline: 'Офлайн', ely: 'Ely.by', microsoft: 'Microsoft' };
  const HINTS = {
    offline: '3-16 символов: латинские буквы, цифры и _. Сервер должен пускать без лицензии Mojang',
    ely: 'Ник или почта Ely.by. Пароль не сохраняется - только сессия. На лицензионный сервер так не зайти',
    microsoft: 'Лицензионный Minecraft. Браузер откроется сам, код появится здесь',
  };

  function kindOf(a) { return KIND[a?.type] || 'Офлайн'; }

  function renderSide() {
    const acc = state.accounts.find(a => a.id === state.accountId) || null;
    const box = $('#sideAvatar');
    box.innerHTML = '<span class="face round" style="--s:30px"></span>';
    paintFace(box.firstElementChild, state.nick || 'Steve', acc?.skinUrl);
    $('#sideName').textContent = state.nick || 'Без аккаунта';
    $('#sideSub').textContent = kindOf(acc);
    $$('[data-nick-upper]').forEach(el => el.textContent = state.nick ? state.nick.toUpperCase() : 'ИГРОК');
  }

  function accRow(acc) {
    const wrap = document.createElement('div');
    wrap.className = 'row-wrap';
    wrap.dataset.acc = acc.id;
    const current = acc.id === state.accountId;
    const sub = acc.type === 'offline' || !acc.type
      ? `${kindOf(acc)} · скин «${SKIN_NAMES[skinOf(acc.name)]}»`
      : kindOf(acc);
    wrap.innerHTML = `
      <div class="row acc ${current ? 'picked' : ''}">
        <span class="face-wrap"><span class="face" style="--s:32px"></span>${current ? `<span class="badge">${icon('check')}</span>` : ''}</span>
        <div class="row-text">
          <div class="row-title"><span class="name">${esc(acc.name)}</span>${current ? '<span class="pill accent">текущий</span>' : ''}<span class="pill">${esc(kindOf(acc))}</span></div>
          <div class="row-sub">${esc(sub)}</div>
        </div>
        <div class="row-actions">
          <button class="icon-btn danger" data-acc-remove title="Удалить">${icon('close')}</button>
        </div>
      </div>`;
    paintFace($('.face', wrap), acc.name, acc.skinUrl);
    return wrap;
  }

  function renderAccounts() {
    accList.innerHTML = '';
    state.accounts.forEach(a => accList.appendChild(accRow(a)));
    $('#accCount').textContent = state.accounts.length;
    if (!state.accounts.length) accList.innerHTML = '<div class="list-empty">Добавьте аккаунт, под которым будете играть</div>';
  }

  function syncSkinView() {
    if (!window.skinView) return;
    const acc = state.accounts.find(a => a.id === state.accountId) || null;
    const nick = state.nick || 'Steve';
    window.skinView.show(acc?.skinUrl || '', `assets/skins/${skinOf(nick)}.png`);
  }

  function setCurrent(id, { pop = true } = {}) {
    const hadAccount = !!state.nick;
    const acc = state.accounts.find(a => a.id === id) || null;
    state.accountId = acc?.id || '';
    state.nick = acc?.name || '';
    $$('[data-nick]').forEach(el => el.textContent = state.nick || 'Без аккаунта');
    $$('[data-face]').forEach(el => paintFace(el, state.nick || 'Steve', acc?.skinUrl));
    renderSide();
    const kind = $('#currentKind');
    if (!acc) kind.textContent = 'Добавьте аккаунт, чтобы играть';
    else if (acc.type === 'microsoft') kind.textContent = 'Microsoft · лицензия Minecraft';
    else if (acc.type === 'ely') kind.textContent = 'Ely.by · сессия этого лаунчера';
    else kind.textContent = `Офлайн · скин «${SKIN_NAMES[skinOf(state.nick || 'Steve')]}»`;
    const skinBtn = $('#skinChange');
    if (skinBtn) skinBtn.hidden = !(acc && (acc.type === 'microsoft' || acc.type === 'ely'));
    if (state.page === 'accounts') syncSkinView();
    const uuid = acc?.uuid || (state.nick ? uuidString(state.nick) : '');
    $('#uuidShort').textContent = uuid ? uuid.slice(0, 8) + '…' : 'UUID';
    $('#copyUuid').dataset.uuid = uuid;
    $('#copyUuid').hidden = !uuid;
    if (pop && acc) {
      const badge = $('#currentBadge');
      badge.classList.remove('pop');
      void badge.offsetWidth;
      badge.classList.add('pop');
      $('.current').animate([{ background: 'color-mix(in srgb, rgb(var(--accent)) 26%, rgb(255 255 255 / .04))' }, {}],
        { duration: 900, easing: 'ease-out' });
    }
    renderAccounts();
    if (phase === 'idle') {
      showIdleAction();
      if (hadAccount !== !!acc) idleLine();
    }
    if (acc && returnToPlay && state.page === 'accounts') {
      show('home');
      play.focus();
    }
  }

  // Tokens never leave main; this list contains only public profile fields.
  function upsertAccount(account) {
    const i = state.accounts.findIndex(a => a.id === account.id);
    if (i >= 0) state.accounts[i] = account;
    else state.accounts.push(account);
    setCurrent(account.id);
  }

  accList.addEventListener('click', async e => {
    const wrap = e.target.closest('.row-wrap');
    if (!wrap) return;
    const id = wrap.dataset.acc;
    const acc = state.accounts.find(a => a.id === id);
    if (!acc) return;
    if (e.target.closest('[data-acc-remove]')) {
      try {
        const next = await api.auth.remove(id);
        state.accounts = (next.accounts || []).map(a => ({ ...a }));
        setCurrent(next.current || '', { pop: false });
        status('accounts', 'trash', `Аккаунт ${acc.name} удалён`, 'bad');
      } catch (err) {
        status('accounts', 'warn', err.message, 'warn');
      }
      return;
    }
    if (id !== state.accountId) {
      try {
        await api.auth.use(id);
        setCurrent(id);
        status('accounts', 'check', `Теперь вы играете как ${acc.name}`, 'good');
      } catch (err) {
        status('accounts', 'warn', err.message, 'warn');
      }
    }
  });

  const nickInput = $('#nickInput'), nickWell = nickInput.closest('.well'), nickHint = $('#nickHint');
  const previewFace = $('#previewFace');

  function checkNick() {
    const v = nickInput.value;
    paintFace(previewFace, v || 'Steve');
    nickWell.classList.toggle('blank', !v);
    const bad = v.length > 0 && !/^[A-Za-z0-9_]*$/.test(v);
    const short = v.length > 0 && v.length < 3;
    nickWell.classList.toggle('bad', bad);
    nickHint.classList.toggle('bad', bad);
    nickHint.textContent = bad ? 'Только латинские буквы, цифры и _'
      : short ? 'Ещё немного: от 3 символов'
      : v && state.accounts.some(a => a.type !== 'ely' && a.type !== 'microsoft' && a.name.toLowerCase() === v.toLowerCase()) ? 'Такой аккаунт уже есть - он станет текущим'
      : v ? `Скин по умолчанию - «${SKIN_NAMES[skinOf(v)]}»`
      : '3-16 символов: латинские буквы, цифры и _';
  }
  nickInput.addEventListener('input', checkNick);
  nickInput.addEventListener('keydown', e => { if (e.key === 'Enter') addAccount(); });

  async function addAccount() {
    if (rollTarget) finishRoll();
    const v = nickInput.value.trim();
    if (!NICK.test(v)) {
      nickWell.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' },
        { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' }], { duration: 320 });
      status('accounts', 'warn', v ? 'Такой ник игра не примет' : 'Введите ник или нажмите «Случайный»', 'warn');
      return;
    }
    const same = state.accounts.find(a => (a.type === 'offline' || !a.type) && a.name.toLowerCase() === v.toLowerCase());
    try {
      if (same) {
        await api.auth.use(same.id);
        setCurrent(same.id);
        status('accounts', 'check', `Теперь вы играете как ${same.name}`, 'good');
      } else {
        upsertAccount(await api.auth.offline(v));
        status('accounts', 'plus', `Ник ${v} добавлен и выбран`, 'good');
      }
    } catch (e) {
      status('accounts', 'warn', e.message, 'warn');
      return;
    }
    nickInput.value = '';
    checkNick();
  }
  $('#nickAdd').addEventListener('click', addAccount);

  const NICK_A = ['Dark', 'Frost', 'Shadow', 'Neo', 'Lazy', 'Pink', 'Silent', 'Mint', 'Cyber', 'Night', 'Sakura', 'Toxic', 'Lucky', 'Wild', 'Soft', 'Void'];
  const NICK_B = ['Fox', 'Wolf', 'Cat', 'Blade', 'Ghost', 'Raven', 'Pixel', 'Storm', 'Byte', 'Bunny', 'Ninja', 'Petal', 'Bear', 'Moth'];
  function randomNick() {
    const a = NICK_A[(Math.random() * NICK_A.length) | 0], b = NICK_B[(Math.random() * NICK_B.length) | 0];
    const style = Math.random();
    const n = style < .4 ? a + b + ((Math.random() * 999) | 0)
      : style < .7 ? (a + '_' + b).toLowerCase()
      : a + b.toLowerCase() + '_' + ((Math.random() * 99) | 0);
    return n.slice(0, 16);
  }

  let rolling = 0, rollTarget = null;
  function finishRoll() {
    rolling++;
    nickInput.value = rollTarget;
    rollTarget = null;
    checkNick();
  }
  nickInput.addEventListener('keydown', () => { if (rollTarget) finishRoll(); });
  $('#nickRandom').addEventListener('click', () => {
    const target = randomNick();
    rollTarget = target;
    const id = ++rolling;
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_';
    const start = performance.now(), per = 34, spinFor = 180;
    nickInput.focus();
    (function step(now) {
      if (id !== rolling) return;
      const t = now - start;
      let s = '';
      for (let i = 0; i < target.length; i++) {
        s += t > spinFor + i * per ? target[i] : chars[(Math.random() * chars.length) | 0];
      }
      nickInput.value = s;
      paintFace(previewFace, s);
      nickWell.classList.remove('blank');
      if (t < spinFor + target.length * per) requestAnimationFrame(step);
      else {
        rollTarget = null;
        nickInput.value = target;
        checkNick();
        nickWell.animate([{ background: 'rgb(var(--accent) / .3)' }, {}], { duration: 700, easing: 'ease-out' });
      }
    })(start);
  });

  $('#skinChange').addEventListener('click', async () => {
    const acc = state.accounts.find(a => a.id === state.accountId);
    if (!acc || (acc.type !== 'microsoft' && acc.type !== 'ely')) return;
    const [file] = await api.pick('skin');
    if (!file) return;
    const btn = $('#skinChange');
    btn.disabled = true;
    holdStatus('accounts', 'download', 'Меняем скин…');
    try {
      const next = await api.auth.skin(file);
      upsertAccount(next);
      status('accounts', 'check', `Скин ${next.name} обновлён`, 'good');
    } catch (e) {
      status('accounts', 'warn', e.message, 'warn');
    } finally {
      btn.disabled = false;
    }
  });

  $('#copyUuid').addEventListener('click', async e => {
    const uuid = e.currentTarget.dataset.uuid;
    if (!uuid) return;
    if (await copyText(uuid)) status('accounts', 'copy', `UUID скопирован: ${uuid}`);
    else status('accounts', 'warn', 'Не удалось скопировать UUID', 'warn');
  });

  function setAccKind(kind) {
    setSeg($('#accKind'), kind);
    $$('.acc-panel').forEach(p => p.classList.toggle('on', p.dataset.kind === kind));
    if (kind === 'offline') checkNick();
    else {
      nickHint.classList.remove('bad');
      nickHint.textContent = HINTS[kind] || HINTS.offline;
    }
  }
  $('#accKind').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.dataset.v) setAccKind(b.dataset.v);
  });

  $('#elyGo').addEventListener('click', async () => {
    const username = $('#elyUser').value.trim();
    const password = $('#elyPass').value;
    if (!username || !password) {
      status('accounts', 'warn', 'Введите логин и пароль Ely.by', 'warn');
      return;
    }
    const btn = $('#elyGo');
    btn.disabled = true;
    try {
      const account = await api.auth.ely(username, password);
      $('#elyPass').value = '';
      upsertAccount(account);
      status('accounts', 'check', `Вошли как ${account.name}`, 'good');
    } catch (e) {
      status('accounts', 'warn', e.message, 'warn');
    } finally {
      btn.disabled = false;
    }
  });
  $('#elyPass').addEventListener('keydown', e => { if (e.key === 'Enter') $('#elyGo').click(); });

  let msBusy = false;
  let msUserCode = '';

  async function copyMsCode() {
    const code = msUserCode || ($('#msCode').textContent || '').trim();
    if (!code || code === 'Ждём код…') return;
    if (await copyText(code)) status('accounts', 'copy', `Код скопирован: ${code}`);
    else status('accounts', 'warn', 'Не удалось скопировать код', 'warn');
  }

  $('#msCode').addEventListener('click', copyMsCode);

  $('#msGo').addEventListener('click', async () => {
    if (msBusy) {
      await api.auth.microsoftCancel().catch(() => {});
      return;
    }
    msBusy = true;
    msUserCode = '';
    $('#msGoLabel').textContent = 'Отмена';
    $('#msBox').hidden = true;
    $('#msCode').disabled = true;
    $('#msCode').textContent = 'Ждём код…';
    const off = api.auth.onDevice(info => {
      msUserCode = (info.userCode || '').trim();
      $('#msBox').hidden = false;
      $('#msCode').textContent = msUserCode || 'Ждём код…';
      $('#msCode').disabled = !msUserCode;
      $('#msLink').textContent = (info.verificationUri || 'https://www.microsoft.com/link').replace(/^https?:\/\//, '');
      if (msUserCode) status('accounts', 'copy', `Код скопирован: ${msUserCode}`);
    });
    try {
      const account = await api.auth.microsoft();
      upsertAccount(account);
      $('#msBox').hidden = true;
      status('accounts', 'check', `Вошли как ${account.name}`, 'good');
    } catch (e) {
      $('#msBox').hidden = true;
      if (!/отмен/i.test(e.message)) status('accounts', 'warn', e.message, 'warn');
    } finally {
      off();
      msBusy = false;
      msUserCode = '';
      $('#msGoLabel').textContent = 'Войти через Microsoft';
    }
  });

  // ------------------------------------------------------------------ memory

  const MIN_GB = 1, STEP = .5;
  const sys = { installed: 8, usable: 8, free: null };
  let max = 8, maxPick = 7, recLo = 3, recHi = 4;
  const slider = $('#ramSlider'), fill = $('#ramFill'), thumb = $('#ramThumb');
  const frac = gb => (gb - MIN_GB) / (max - MIN_GB);
  const half = v => Math.round(v * 2) / 2;
  const gbText = v => (Number.isInteger(v) ? String(v) : v.toFixed(1)).replace('.', ',');

  function layoutRam() {
    max = Math.max(2, Math.round(sys.installed));
    // Reserve at least 1 GB for the OS.
    maxPick = Math.max(MIN_GB, max - 1);
    recLo = Math.min(maxPick, Math.min(4, Math.max(1.5, half(max * .35))));
    recHi = Math.min(8, max - 4);
    if (recHi < recLo + 1) recHi = Math.min(maxPick, Math.max(recLo + 1, half(max / 2)));

    const ticks = $('#ramTicks');
    ticks.innerHTML = '';
    const step = max <= 8 ? 2 : max <= 16 ? 4 : max <= 32 ? 8 : 16;
    const marks = [MIN_GB];
    for (let g = step; g < max - step * .4; g += step) marks.push(g);
    marks.push(max);
    marks.forEach((gb, i) => {
      const t = document.createElement('span');
      t.style.left = frac(gb) * 100 + '%';
      t.textContent = gb + (i === marks.length - 1 ? ' ГБ' : '');
      ticks.appendChild(t);
    });

    const zone = $('#ramZone');
    zone.style.left = frac(recLo) * 100 + '%';
    zone.style.width = Math.max(0, frac(recHi) - frac(recLo)) * 100 + '%';
    const reserved = $('#ramReserved');
    reserved.style.left = frac(maxPick) * 100 + '%';
    reserved.style.right = '0';

    const presets = $('#ramPresets');
    presets.innerHTML = '';
    const choices = max <= 6 ? [2, 3, 4] : max <= 8 ? [2, 3, 4, 5] : max <= 12 ? [2, 4, 6, 8]
      : max <= 16 ? [2, 4, 6, 8, 12] : [4, 6, 8, 12, 16];
    choices.filter(g => g <= max - 2).forEach(gb => {
      const b = document.createElement('button');
      b.textContent = gb + ' ГБ';
      b.dataset.gb = gb;
      b.onclick = () => setRam(gb, true);
      presets.appendChild(b);
    });
  }

  function setRam(gb, animate, quiet) {
    gb = Math.max(MIN_GB, Math.min(maxPick, half(gb)));
    slider.classList.toggle('anim', !!animate);
    const changed = gb !== state.ram;
    state.ram = gb;
    const p = frac(gb) * 100;
    fill.style.width = p + '%';
    thumb.style.left = p + '%';
    $('#ramValue').textContent = gb.toFixed(1).replace('.', ',');
    $$('[data-ram-text]').forEach(el => el.textContent = gbText(gb) + ' ГБ');
    $$('#ramPresets button').forEach(b => b.classList.toggle('on', +b.dataset.gb === gb));
    ramInfo();
    if (changed && !quiet) {
      save({ ram: gb });
      if (animate) status('settings', 'memory', `Игре выделено ${gbText(gb)} ГБ памяти`, 'good');
    }
  }

  function ramInfo() {
    const info = $('#ramInfo');
    const gb = state.ram;
    // Subtract from usable RAM, which excludes hardware-reserved memory.
    const left = half(sys.usable - gb);
    const free = sys.free == null ? '' : ` · свободно сейчас ${gbText(Math.max(0, Math.round(sys.free * 10) / 10))} ГБ`;
    if (gb < 2) {
      info.className = 'ram-info warn';
      info.innerHTML = `${icon('warn')}Слишком мало: клиент с модами может не запуститься`;
    } else if (left < Math.min(3, sys.usable * .35)) {
      info.className = 'ram-info warn';
      info.innerHTML = `${icon('warn')}Системе останется ${gbText(Math.max(0, left))} ГБ - Windows и браузер начнут тормозить`;
    } else {
      info.className = 'ram-info';
      info.innerHTML = `${icon('memory')}Установлено ${gbText(half(sys.installed))} ГБ${free}`;
    }
  }

  function ramFromPointer(e) {
    const r = slider.getBoundingClientRect();
    return MIN_GB + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (max - MIN_GB);
  }
  slider.addEventListener('pointerdown', e => {
    slider.setPointerCapture(e.pointerId);
    slider.classList.add('drag');
    setRam(ramFromPointer(e), true, true);
    setTimeout(() => slider.classList.remove('anim'), 350);
  });
  slider.addEventListener('pointermove', e => {
    if (slider.classList.contains('drag')) setRam(ramFromPointer(e), false, true);
  });
  const endDrag = () => {
    if (!slider.classList.contains('drag')) return;
    slider.classList.remove('drag');
    save({ ram: state.ram });
    status('settings', 'memory', `Игре выделено ${gbText(state.ram)} ГБ памяти`, 'good');
  };
  slider.addEventListener('pointerup', endDrag);
  slider.addEventListener('pointercancel', endDrag);
  slider.addEventListener('wheel', e => { e.preventDefault(); setRam(state.ram + (e.deltaY < 0 ? STEP : -STEP), true); }, { passive: false });

  async function readMemory() {
    const before = sys.installed;
    try {
      Object.assign(sys, await api.memory());
    } catch { /* keep the last reading */ }
    if (Math.round(sys.installed) !== Math.round(before)) {
      layoutRam();
      setRam(state.ram, false, true);
    }
    ramInfo();
  }
  setInterval(() => { if (state.page === 'settings' && !document.hidden) readMemory(); }, 4000);

  // ------------------------------------------------------------------ switches, inputs, segmented, theme

  const SWITCH_TEXT = {
    bundledJava: on => on ? 'Java возьмём у Mojang' : 'Укажите путь к своей Java 25',
    particles: on => on ? 'Частицы включены' : 'Частицы выключены',
    festive: on => on ? 'Новогоднее оформление включено' : 'Новогоднее оформление выключено',
    fullscreen: on => on ? 'Игра запустится на весь экран' : 'Игра запустится в окне',
    autoAccent: on => on ? 'Цвет подбирается под фон' : 'Ручной выбор цвета',
    beta: on => on ? 'Будут ставиться пре-релизы лаунчера' : 'Только обычные версии лаунчера',
    packAutoUpdate: on => on ? 'Сборка обновляется перед запуском' : 'Автообновление сборки выключено',
    analytics: on => on ? 'Спасибо! Анонимная статистика будет отправляться' : 'Статистика не отправляется',
    discreteGpu: on => on ? 'Игра пойдёт на дискретной видеокарте' : 'Выбором видеокарты управляет Windows',
  };

  function setSwitch(key, on) {
    const sw = $(`.switch[data-key="${key}"]`);
    if (sw) {
      sw.classList.toggle('on', on);
      if (sw.hasAttribute('aria-checked')) sw.setAttribute('aria-checked', String(on));
    }
    if (key === 'bundledJava') $('#javaPathRow').classList.toggle('shut', on);
    if (key === 'particles') { canvas.classList.toggle('off', !on); state.settings.particles = on; wakeBackdrop(); }
    if (key === 'festive') applyFestive(on);
    if (key === 'packAutoUpdate') {
      state.settings.packAutoUpdate = on;
      if (boot?.pack) showPack(boot.pack);
    }
    if (key === 'autoAccent') {
      state.settings.autoAccent = on;
      if (on && picked) applyBackgroundAccent(picked, true);
    }
  }

  $$('.switch[data-key]').forEach(sw => sw.addEventListener('click', () => {
    const key = sw.dataset.key;
    const on = !sw.classList.contains('on');
    setSwitch(key, on);
    if (key === 'bundledJava') save({ javaMode: on ? 'bundled' : 'custom' });
    else if (key === 'beta') save({ beta: on }, true).then(() => api.update.check()).then(showLauncherUpdate).catch(() => {});
    else if (key === 'packAutoUpdate') save({ packAutoUpdate: on }, true).then(() => {
      if (on && boot?.pack?.enabled && !boot.pack.remote) return refreshPackStatus();
    }).catch(() => {});
    else if (key === 'discreteGpu') api.gpu.toggle(on).then(v => { if (v.discreteGpu === on) Object.assign(state.settings, v, pending); }).catch(() => {
      setSwitch(key, !on);
      status('settings', 'warn', 'Не получилось изменить настройку видеокарты', 'warn');
    });
    else if (key === 'analytics') api.analytics.answer(on).then(v => { Object.assign(state.settings, v, pending); }).catch(() => {
      setSwitch(key, !on);
      status('settings', 'warn', 'Не получилось изменить настройку статистики', 'warn');
    });
    else save({ [key]: on });
    status('settings', on ? 'check' : 'minus', SWITCH_TEXT[key](on), on ? 'good' : '');
  }));

  function bindInput(id, key, { parse = v => v, check, done } = {}) {
    const input = $(id);
    input.addEventListener('change', () => {
      const value = parse(input.value.trim());
      if (check && !check(value)) {
        input.value = state.settings[key] ?? '';
        input.closest('.well').animate([{ background: 'rgb(221 127 129 / .25)' }, {}], { duration: 700 });
        return;
      }
      input.value = value;
      save({ [key]: value });
      if (done) done(value);
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  }
  function saveInput(id, call, key, done) {
    const input = $(id);
    input.addEventListener('change', async () => {
      const value = input.value.trim();
      try {
        Object.assign(state.settings, await call(value), pending);
        input.value = value;
        if (done) done(value);
      } catch (e) {
        input.value = state.settings[key] ?? '';
        status('settings', 'warn', e.message, 'warn');
      }
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  }
  saveInput('#javaPath', v => api.java.path(v), 'javaPath',
    v => status('settings', 'java', v ? 'Путь к Java сохранён' : 'Путь к Java очищен'));
  saveInput('#jvmArgs', v => api.java.args(v), 'jvmArgs',
    () => status('settings', 'java', 'Аргументы JVM сохранены', 'good'));
  const size = (min, maxV) => ({ parse: v => parseInt(v, 10), check: v => Number.isFinite(v) && v >= min && v <= maxV });
  const sizeDone = () => status('settings', 'monitor', `Окно игры - ${state.settings.width}×${state.settings.height}`, 'good');
  bindInput('#resW', 'width', { ...size(640, 7680), done: sizeDone });
  bindInput('#resH', 'height', { ...size(360, 4320), done: sizeDone });

  $('#javaPick').addEventListener('click', async () => {
    const [file] = await api.pick('java');
    if (!file) return;
    $('#javaPath').value = file;
    $('#javaPath').dispatchEvent(new Event('change'));
  });

  function placeSeg(seg) {
    const on = $('button.on', seg), wash = $('.seg-wash', seg);
    if (!on) return;
    wash.style.width = on.offsetWidth + 'px';
    wash.style.transform = `translateX(${on.offsetLeft - 3}px)`;
  }
  function setSeg(seg, value) {
    $$('button', seg).forEach(x => x.classList.toggle('on', x.dataset.v === value));
    placeSeg(seg);
  }
  $('#afterLaunch').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    setSeg($('#afterLaunch'), b.dataset.v);
    save({ afterLaunch: b.dataset.v });
    const what = { hide: 'лоадер свернётся', close: 'лоадер закроется', stay: 'лоадер останется открытым' }[b.dataset.v];
    status('settings', 'check', `После запуска игры ${what}`, 'good');
  });

  const THEMES = [
    ['Сакура', [244, 168, 190]], ['Вода', [149, 170, 255]], ['Кровь', [221, 127, 129]],
    ['Фиолетовая', [161, 127, 221]], ['Банановая', [221, 218, 127]], ['Малинка', [221, 127, 161]],
    ['Токсичная', [127, 221, 144]], ['Оранжевая', [221, 177, 127]], ['Прикольная', [194, 127, 221]],
    ['Морозный', [142, 208, 255]],
  ];
  const FONTS = {
    noto: { label: 'Noto Sans', stack: "'Noto Sans', system-ui, sans-serif", title: "'Poppins', 'Noto Sans', sans-serif" },
    segoe: { label: 'Segoe UI', stack: "'Segoe UI', 'Noto Sans', sans-serif", title: "'Segoe UI', 'Noto Sans', sans-serif" },
    georgia: { label: 'Georgia', stack: "Georgia, 'Noto Sans', serif", title: "Georgia, 'Noto Sans', serif" },
    candara: { label: 'Candara', stack: "Candara, 'Noto Sans', sans-serif", title: "Candara, 'Noto Sans', sans-serif" },
    constantia: { label: 'Constantia', stack: "Constantia, 'Noto Sans', serif", title: "Constantia, 'Noto Sans', serif" },
  };
  let currentThemeMode = 'dark';

  function applyThemeMode(mode, instant) {
    currentThemeMode = mode === 'light' ? 'light' : 'dark';
    state.settings.themeMode = currentThemeMode;

    const updateDOM = () => {
      document.documentElement.classList.toggle('light', currentThemeMode === 'light');
      const seg = $('#themeMode');
      if (seg) setSeg(seg, currentThemeMode);
      setAccent(accentNow, true);
    };

    if (!instant && typeof document.startViewTransition === 'function') {
      document.startViewTransition(() => {
        updateDOM();
      });
    } else {
      updateDOM();
    }
  }
  const themeModeSeg = $('#themeMode');
  if (themeModeSeg) {
    themeModeSeg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const mode = b.dataset.v;
      if (mode === currentThemeMode) return;
      applyThemeMode(mode, false);
      save({ themeMode: mode });
      status('settings', 'palette', `Тема - ${mode === 'light' ? 'светлая' : 'тёмная'}`, 'good');
    });
  }

  function extractImageAccent(url) {
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const cvs = document.createElement('canvas');
          const ctx = cvs.getContext('2d');
          const w = Math.min(80, img.naturalWidth || 80);
          const h = Math.min(80, img.naturalHeight || 80);
          cvs.width = w; cvs.height = h;
          ctx.drawImage(img, 0, 0, w, h);
          const data = ctx.getImageData(0, 0, w, h).data;
          let best = null, maxScore = -1, rSum = 0, gSum = 0, bSum = 0, count = 0;
          for (let i = 0; i < data.length; i += 16) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            const [hue, sat, lit] = rgbToHsl(r, g, b);
            if (sat > 0.15 && lit > 0.25 && lit < 0.85) {
              const score = sat * (1 - Math.abs(lit - 0.55));
              if (score > maxScore) { maxScore = score; best = [r, g, b]; }
              rSum += r; gSum += g; bSum += b; count++;
            }
          }
          if (best) resolve(best);
          else if (count > 0) resolve([Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count)]);
          else resolve([244, 168, 190]);
        } catch { resolve([244, 168, 190]); }
      };
      img.onerror = () => resolve([244, 168, 190]);
      img.src = url;
    });
  }

  const BG_ACCENTS = {
    winter: [142, 208, 255],
    sakura: [244, 168, 190],
    end: [184, 137, 230],
  };

  function effectiveParticles(kind) {
    if (state.settings?.festive !== false) return 'snow';
    return kind === 'custom' ? 'petals' : (PANORAMAS[kind]?.particles || 'petals');
  }

  function applyFestive(on) {
    state.settings.festive = !!on;
    win.classList.toggle('festive', !!on);
    const prefix = $('#greetPrefix'), suffix = $('#greetSuffix');
    if (prefix) prefix.textContent = on ? 'С наступающим,' : 'Рад видеть,';
    if (suffix) suffix.textContent = on ? '!' : '';
    if (picked) setParticles(effectiveParticles(picked));
    wakeBackdrop();
  }

  let bgAccentSeq = 0;

  async function applyBackgroundAccent(kind, animate, persist = true) {
    const seq = ++bgAccentSeq;
    let rgb = BG_ACCENTS[kind];
    if (kind === 'custom' && customBg) {
      rgb = await extractImageAccent(customBg.url);
      if (seq !== bgAccentSeq || !state.settings?.autoAccent || picked !== kind) return;
    }
    if (!rgb) rgb = BG_ACCENTS.sakura;
    pickCustom(rgb, !animate);
    if (persist) save({ accent: rgb, theme: null });
  }

  let accentNow = [244, 168, 190], smokeNow = [22, 12, 16], accentAnim;
  function setAccent(to, instant) {
    const fromAccent = accentNow.slice();
    const toSmoke = computeSmoke(to, currentThemeMode === 'light');
    const fromSmoke = smokeNow.slice();
    const start = performance.now();
    cancelAnimationFrame(accentAnim);
    (function step(now) {
      const t = instant ? 1 : Math.min(1, (now - start) / 450), e = 1 - Math.pow(1 - t, 3);
      accentNow = fromAccent.map((c, i) => Math.round(c + (to[i] - c) * e));
      smokeNow = fromSmoke.map((c, i) => Math.round(c + (toSmoke[i] - c) * e));
      document.documentElement.style.setProperty('--accent', accentNow.join(' '));
      document.documentElement.style.setProperty('--smoke', smokeNow.join(' '));
      document.documentElement.style.setProperty('--accent-text', accentText(accentNow, currentThemeMode === 'light'));
      document.documentElement.style.setProperty('--accent-btn-text', buttonText(accentNow));
      if (t < 1) accentAnim = requestAnimationFrame(step);
    })(start);
  }
  const swatches = $('#swatches');
  function markSwatch(index, instant) {
    $$('.swatch .badge', swatches).forEach(x => x.remove());
    if (swatches.children[index]) swatches.children[index].insertAdjacentHTML('beforeend', `<span class="badge${instant ? '' : ' pop'}">${icon('check')}</span>`);
  }
  function pickTheme(i, instant) {
    const index = THEMES[i] ? i : 0;
    const [name, rgb] = THEMES[index];
    markSwatch(index, instant);
    $('#themeName').textContent = name;
    $('#accentColor').value = rgbHex(rgb);
    setAccent(rgb, instant);
    syncPicker(rgb);
  }
  function pickCustom(rgb, instant) {
    markSwatch(-1, instant);
    $('#themeName').textContent = 'Свой';
    $('#accentColor').value = rgbHex(rgb);
    setAccent(rgb, instant);
    syncPicker(rgb);
  }
  THEMES.forEach(([name, rgb], i) => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.title = name;
    b.style.background = `rgb(${rgb.join(' ')})`;
    b.onclick = () => {
      if (state.settings?.autoAccent) {
        setSwitch('autoAccent', false);
        save({ autoAccent: false });
      }
      pickTheme(i);
      save({ theme: i, accent: null });
      status('settings', 'palette', `Цвет «${name}»`, 'good');
    };
    swatches.appendChild(b);
  });
  $('#accentColor').addEventListener('input', () => {
    const raw = String($('#accentColor').value).trim();
    if (!/^#?[0-9a-fA-F]{6}$/.test(raw)) return;
    const rgb = hexRgb(raw);
    if (state.settings?.autoAccent) {
      setSwitch('autoAccent', false);
      save({ autoAccent: false });
    }
    pickCustom(rgb, true);
    save({ accent: rgb });
  });

  let pickerH = 340, pickerS = 0.42, pickerV = 0.96, pickerLock = false;
  function paintPicker() {
    const sv = $('#pickerSv');
    if (!sv) return;
    sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${pickerH} 100% 50%))`;
    $('#pickerCursor').style.left = `${pickerS * 100}%`;
    $('#pickerCursor').style.top = `${(1 - pickerV) * 100}%`;
    $('#pickerHue').value = String(Math.round(pickerH));
    const rgb = hsvToRgb(pickerH, pickerS, pickerV);
    $('#accentColorBtn').style.background = `rgb(${rgb.join(' ')})`;
  }
  function syncPicker(rgb) {
    const btn = $('#accentColorBtn');
    if (!btn || !rgb || rgb.some(n => Number.isNaN(n))) return;
    if (pickerLock) {
      btn.style.background = `rgb(${rgb.join(' ')})`;
      return;
    }
    const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
    if (s > 0.02) pickerH = h;
    pickerS = s;
    pickerV = v;
    paintPicker();
  }
  function emitAccent(rgb) {
    pickerLock = true;
    try {
      $('#accentColor').value = rgbHex(rgb);
      $('#accentColor').dispatchEvent(new Event('input'));
    } finally {
      pickerLock = false;
    }
  }
  const picker = $('#picker');
  const pickerSv = $('#pickerSv');
  function togglePicker() {
    if (!picker) return;
    if (picker.hidden) {
      syncPicker(hexRgb($('#accentColor').value));
      picker.hidden = false;
    } else picker.hidden = true;
  }
  $('#accentColorBtn').onclick = (e) => { e.stopPropagation(); togglePicker(); };
  $('#accentColorOpen').onclick = (e) => { e.stopPropagation(); togglePicker(); };
  document.addEventListener('pointerdown', (e) => {
    if (!picker || picker.hidden) return;
    if ($('#colorPick').contains(e.target)) return;
    picker.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && picker && !picker.hidden) picker.hidden = true;
  });
  function pointToSv(ev) {
    const rect = pickerSv.getBoundingClientRect();
    pickerS = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    pickerV = Math.min(1, Math.max(0, 1 - (ev.clientY - rect.top) / rect.height));
    paintPicker();
    emitAccent(hsvToRgb(pickerH, pickerS, pickerV));
  }
  pickerSv.addEventListener('pointerdown', (ev) => {
    pickerSv.setPointerCapture(ev.pointerId);
    pointToSv(ev);
  });
  pickerSv.addEventListener('pointermove', (ev) => {
    if (!pickerSv.hasPointerCapture(ev.pointerId)) return;
    pointToSv(ev);
  });
  $('#pickerHue').addEventListener('input', () => {
    pickerH = Number($('#pickerHue').value);
    paintPicker();
    emitAccent(hsvToRgb(pickerH, pickerS, pickerV));
  });

  function applyFont(id) {
    const key = FONTS[id] ? id : 'noto';
    const font = FONTS[key];
    document.documentElement.style.setProperty('--font', font.stack);
    document.documentElement.style.setProperty('--font-title', font.title);
    $('#fontName').textContent = font.label;
    $$('#fontPicks button').forEach(b => b.classList.toggle('on', b.dataset.font === key));
    return key;
  }
  const fontPicks = $('#fontPicks');
  Object.entries(FONTS).forEach(([id, font]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.font = id;
    b.textContent = font.label;
    b.style.fontFamily = font.stack;
    b.onclick = () => {
      applyFont(id);
      save({ font: id });
      status('settings', 'palette', `Шрифт «${font.label}»`, 'good');
    };
    fontPicks.appendChild(b);
  });

  // ------------------------------------------------------------------ background

  const backgrounds = $('#backgrounds');

  function pickBackground(kind, fade, persist = true) {
    if (kind === 'custom' && !customBg) kind = 'winter';
    if (kind !== 'custom' && !PANORAMAS[kind]) kind = 'winter';
    picked = kind;

    // Static backdrops (winter / custom) render on .world with parallax; 3x2 panoramas render on WebGL #pano.
    const staticBg = isStaticBg(kind);
    world.classList.toggle('on', staticBg);
    if (staticBg) {
      const url = kind === 'custom' ? customBg.url : PANORAMAS[kind].image;
      world.style.backgroundImage = `url("${url}")`;
    } else if (kind !== shownPano) {
      panoCanvas.getAnimations().forEach(a => a.cancel());
      const swap = () => {
        shownPano = kind;
        panoCanvas.style.opacity = '1';
        panoCanvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade ? 420 : 0, easing: 'ease-out' });
      };
      const p = getPano();
      const out = panoCanvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade ? 260 : 0, easing: 'ease-in' });
      Promise.all([out.finished, p ? p.load(kind) : Promise.resolve()]).then(() => {
        if (picked === kind) swap();
      }).catch(() => {});
    } else {
      panoCanvas.getAnimations().forEach(a => a.cancel());
      panoCanvas.style.opacity = '1';
      const p = getPano();
      if (p && !fade) {
        p.load(shownPano).then(() => panoCanvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: 'ease-out' }));
      }
    }
    setParticles(effectiveParticles(kind));
    wakeBackdrop();

    $('#bgName').textContent = kind === 'custom' ? customBg.name : PANORAMAS[kind].label;
    const custom = $('.bg-thumb.custom', backgrounds);
    custom.hidden = !customBg;
    if (customBg) custom.style.backgroundImage = `url("${customBg.url}")`;
    $$('.bg-thumb', backgrounds).forEach(t => {
      const on = t.dataset.bg === kind;
      t.classList.toggle('on', on);
      $('.badge', t)?.remove();
      if (on) t.insertAdjacentHTML('beforeend', `<span class="badge${fade ? ' pop' : ''}">${icon('check')}</span>`);
    });
    if (state.settings?.autoAccent) {
      applyBackgroundAccent(kind, fade, persist);
    }
  }

  async function loadBackground(file) {
    if (!file) return;
    try {
      customBg = await api.setBackground(file);
    } catch (e) {
      status(state.page, 'warn', e.message, 'warn');
      return;
    }
    delete pending.background;
    state.settings.background = 'custom';
    pickBackground('custom', true);
    const img = new Image();
    img.onload = () => {
      const small = img.naturalWidth < 1600 || img.naturalHeight < 900;
      status(state.page, 'image', small
        ? `Фон заменён, но картинка маленькая (${img.naturalWidth}×${img.naturalHeight}) - лучше от 1920×1080`
        : `Фон заменён на «${customBg.name}»`, small ? 'warn' : 'good');
    };
    img.onerror = () => status(state.page, 'warn', 'Эту картинку не получилось открыть', 'warn');
    img.src = customBg.url;
  }

  backgrounds.addEventListener('click', async e => {
    const t = e.target.closest('.bg-thumb');
    if (!t) return;
    if (t.id === 'bgAdd') {
      const [file] = await api.pick('image');
      loadBackground(file);
    } else if (!t.classList.contains('on')) {
      pickBackground(t.dataset.bg, true);
      save({ background: t.dataset.bg });
      const name = t.dataset.bg === 'custom' ? customBg.name : PANORAMAS[t.dataset.bg].label;
      status('settings', 'image', `Фон - «${name}»`, 'good');
    }
  });

  // ------------------------------------------------------------------ news and quick join

  function renderNews() {
    const news = boot.config.news || {};
    $('#newsTitle').textContent = news.title || 'Что нового';
    $('#newsTag').textContent = news.tag || '';
    $('#news').innerHTML = (news.items || []).map(([what, text]) => `<li><b>${esc(what)}</b> - ${esc(text)}</li>`).join('');
  }

  const pings = {};
  function servers() {
    return state.settings.servers || boot?.config?.servers || [];
  }
  const pingColor = p => p < 80 ? 'var(--good)' : p < 150 ? 'var(--warn)' : 'var(--bad)';

  function serverIcon(s) {
    const info = pings[s.address];
    if (info?.icon) return `<span class="srv-icon has-img"><img src="${esc(info.icon)}" alt=""></span>`;
    const h = hueOf(s.name || s.address);
    const tag = (s.name || s.address).replace(/[^A-Za-zА-Яа-я0-9]/g, '').slice(0, 2).toUpperCase();
    return `<span class="srv-icon" style="background:linear-gradient(135deg,hsl(${h} 55% 52%),hsl(${(h + 30) % 360} 60% 32%))">${esc(tag)}</span>`;
  }

  function serverLine(s) {
    const info = pings[s.address];
    if (!info) return 'проверяем…';
    if (info.error) return 'не отвечает';
    return info.online != null ? `${info.online} ${plural(info.online, 'игрок', 'игрока', 'игроков')}` : 'в сети';
  }

  function renderServers() {
    const list = servers();
    const box = $('#servers');
    if (!list.length) {
      box.innerHTML = '<div class="list-empty">Добавьте сервер кнопкой «+»</div>';
      return;
    }
    box.innerHTML = list.map((s, i) => {
      const info = pings[s.address];
      const ping = !info ? '<span class="ping off">…</span>'
        : info.error ? '<span class="ping off">-</span>'
        : `<span class="ping" style="color:${pingColor(info.latency ?? 999)}">${info.latency ?? '?'} мс</span>`;
      return `
      <div class="server">
        <button type="button" class="srv-launch" data-server="${i}" title="Запустить и зайти на ${esc(s.address)}">
          ${serverIcon(s)}
          <span class="srv-text"><b>${esc(s.name || s.address)}</b><small>${esc(s.address)} · ${esc(serverLine(s))}</small></span>
          ${ping}
          <span class="srv-go">${icon('play')}</span>
        </button>
        <button type="button" class="srv-remove" data-server-remove="${i}" aria-label="Убрать ${esc(s.name || s.address)} из списка" title="Убрать из списка">${icon('close')}</button>
      </div>`;
    }).join('');
  }

  let pingRound = 0;
  async function pingServers() {
    const round = ++pingRound;
    await Promise.all(servers().map(async s => {
      try {
        pings[s.address] = await api.ping(s.address);
      } catch (e) {
        pings[s.address] = { error: e.message };
      }
    }));
    if (round !== pingRound) return;
    const focused = $('#servers :focus')?.dataset;
    renderServers();
    if (focused?.server != null) $(`[data-server="${focused.server}"]`)?.focus({ preventScroll: true });
    if (focused?.serverRemove != null) $(`[data-server-remove="${focused.serverRemove}"]`)?.focus({ preventScroll: true });
  }
  setInterval(() => { if (state.page === 'home' && !document.hidden && phase === 'idle') pingServers(); }, 30000);

  $('#servers').addEventListener('click', e => {
    const remove = e.target.closest('[data-server-remove]');
    if (remove) {
      e.stopPropagation();
      const list = servers().slice();
      const [gone] = list.splice(+remove.dataset.serverRemove, 1);
      save({ servers: list }, true);
      renderServers();
      ($(`[data-server="${Math.min(+remove.dataset.serverRemove, list.length - 1)}"]`) || $('#serverAddOpen')).focus();
      toast('trash', `${gone.name || gone.address} убран из быстрого входа`);
      return;
    }
    const b = e.target.closest('[data-server]');
    if (b) launch(servers()[+b.dataset.server]);
  });

  const serverForm = $('#serverForm');
  const serverAddOpen = $('#serverAddOpen');
  function toggleServerForm(open) {
    serverForm.inert = !open;
    serverForm.classList.toggle('on', open);
    serverAddOpen.setAttribute('aria-expanded', String(open));
    if (open) $('#serverAddress').focus();
    else serverAddOpen.focus();
  }
  serverAddOpen.addEventListener('click', () => toggleServerForm(serverForm.inert));
  function addServer() {
    if (!boot) return;
    const address = $('#serverAddress').value.trim();
    if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(address)) {
      $('#serverAddress').closest('.well').animate([{ background: 'rgb(221 127 129 / .25)' }, {}], { duration: 700 });
      return;
    }
    const list = servers().slice();
    if (!list.some(s => s.address.toLowerCase() === address.toLowerCase())) {
      const host = address.split(':')[0].replace(/^(mc|play|pvp|join)\./i, '').split('.')[0];
      list.push({ name: host.charAt(0).toUpperCase() + host.slice(1), address });
      save({ servers: list }, true);
    }
    $('#serverAddress').value = '';
    toggleServerForm(false);
    renderServers();
    pingServers();
  }
  $('#serverAdd').addEventListener('click', addServer);
  $('#serverAddress').addEventListener('keydown', e => {
    if (e.key === 'Enter') addServer();
    if (e.key === 'Escape') toggleServerForm(false);
  });

  // ------------------------------------------------------------------ launch

  const play = $('#play'), playFill = $('#playFill'), playLabel = $('#playLabel'), playPct = $('#playPct');
  const playIcon = $('#playIcon'), launchLine = $('#launchLine');
  let runTimer = null, runStart = 0, runServer = null, stopArmed = 0, speed = null;

  function setLine(html, kind = '') {
    launchLine.className = 'launch-line' + (kind ? ' ' + kind : '');
    launchLine.innerHTML = html;
  }

  function when(at) {
    const d = new Date(at), now = new Date();
    const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (day === 0) return `сегодня в ${hm}`;
    if (day === 86400000) return `вчера в ${hm}`;
    return `${d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })} в ${hm}`;
  }

  function idleLine() {
    if (!state.nick) {
      setLine('<span>Офлайн, Ely.by или Microsoft</span>');
      return;
    }
    const lastLaunch = state.settings.lastLaunch;
    if (lastLaunch?.at) setLine(`<span>Последний запуск - ${when(lastLaunch.at)}${lastLaunch.server ? ` · ${esc(lastLaunch.server)}` : ''}</span>`);
    else setLine(`<span>При первом запуске лаунчер загрузит Minecraft ${esc(boot?.config?.minecraft || '')} и нужные файлы</span>`);
  }

  function showIdleAction() {
    playLabel.textContent = state.nick ? 'Играть' : 'Добавить аккаунт';
    playIcon.setAttribute('href', state.nick ? '#i-play' : '#i-user');
  }

  function launch(server) {
    if (!boot) return;
    if (server && (phase !== 'idle' || launching)) return;
    if (phase === 'busy') {
      api.game.cancel();
      playLabel.textContent = 'Отменяем…';
      return;
    }
    if (launching) return;
    if (phase === 'running') {
      // Require a second press before killing the game to protect unsaved progress.
      if (Date.now() - stopArmed < 3500) {
        api.game.stop();
        playLabel.textContent = 'Закрываем…';
      } else {
        stopArmed = Date.now();
        playLabel.textContent = 'Точно закрыть?';
        setTimeout(() => { if (phase === 'running' && Date.now() - stopArmed >= 3400) playLabel.textContent = 'Закрыть игру'; }, 3500);
      }
      return;
    }
    if (!state.nick) {
      returnToPlay = true;
      show('accounts');
      status('accounts', 'warn', 'Сначала добавьте аккаунт, под которым будете играть', 'warn');
      setTimeout(() => { if (state.page === 'accounts') nickInput.focus(); }, 300);
      return;
    }
    if (state.page !== 'home') show('home');
    launching = true;
    runServer = server || null;
    api.game.launch(server ? server.address : undefined)
      .catch(e => { launching = false; toast('warn', e.message, 'warn'); })
      .finally(() => { if (phase === 'idle') launching = false; });
  }

  function busy() {
    launching = false;
    phase = 'busy';
    if (cleanupRun) cleanupRun.disabled = true;
    play.classList.remove('running');
    play.classList.add('busy');
    playIcon.setAttribute('href', '#i-download');
    playLabel.textContent = 'Подготовка…';
    playFill.style.width = '2%';
    playPct.textContent = '';
    speed = null;
    setLine(`<span>${runServer ? `Готовим вход на ${esc(runServer.name || runServer.address)}` : 'Готовим игру'}</span>`);
  }

  function progress(p) {
    if (phase !== 'busy') return;
    let pct = null, text = p.text;
    if (p.stage === 'pack') {
      playLabel.textContent = 'Сборка…';
      if (p.total) {
        pct = 2 + 16 * Math.min(1, (p.done || 0) / p.total);
        if (/мод/i.test(p.text || '')) {
          text = p.text;
        } else if (p.done != null) {
          text = `${p.text || 'Сборка'} · ${fmtBytes(p.done)}${p.total ? ` из ${fmtBytes(p.total)}` : ''}`;
        }
      } else pct = 6;
    } else if (p.stage === 'meta') pct = 20;
    else if (p.stage === 'check' && p.total) {
      pct = 22 + 10 * p.done / p.total;
      text = `Проверка файлов · ${p.done} из ${p.total}`;
    } else if (p.stage === 'download' && p.total) {
      pct = 32 + 66 * Math.min(1, p.done / p.total);
      const now = performance.now();
      if (!speed) speed = { at: now, done: p.done, rate: 0 };
      else if (now - speed.at > 700) {
        const rate = (p.done - speed.done) / ((now - speed.at) / 1000);
        speed = { at: now, done: p.done, rate: speed.rate ? speed.rate * .6 + rate * .4 : rate };
      }
      text = `Загрузка · ${fmtBytes(p.done)} из ${fmtBytes(p.total)}${speed.rate > 0 ? ` · ${fmtBytes(speed.rate)}/с` : ''}`;
    } else if (p.stage === 'launch') {
      pct = 100;
      playLabel.textContent = 'Запуск…';
    }
    if (pct != null) {
      playFill.style.width = pct + '%';
      playPct.textContent = Math.floor(pct) + '%';
    }
    setLine(`<span class="ellipsis">${esc(text)}</span>`);
  }

  function running(s) {
    launching = false;
    phase = 'running';
    window.skinView?.setActive(false);
    if (cleanupRun) cleanupRun.disabled = true;
    play.classList.remove('busy');
    play.classList.add('running');
    playFill.style.width = '0';
    playPct.textContent = '';
    playLabel.textContent = 'Закрыть игру';
    playIcon.setAttribute('href', '#i-stop');
    runStart = s.startedAt || Date.now();
    const draw = () => {
      const t = Math.floor((Date.now() - runStart) / 1000);
      const clockText = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      setLine(`<span>Minecraft работает · ${clockText} · ${gbText(state.ram)} ГБ · ${esc(state.nick)}</span>`);
    };
    draw();
    clearInterval(runTimer);
    runTimer = setInterval(draw, 1000);
    if (!s.attached) {
      const how = state.settings.afterLaunch;
      toast('play', s.server ? `Игра запущена - заходим на ${s.server}` : 'Игра запущена' + (how === 'hide' ? ', лоадер свернётся' : how === 'close' ? ', лоадер закроется' : ''), 'good');
    }
  }

  function idle(s) {
    launching = false;
    const was = phase;
    phase = 'idle';
    wakeBackdrop();
    window.skinView?.setActive(state.page === 'accounts');
    clearInterval(runTimer);
    play.classList.remove('busy', 'running');
    playFill.style.width = '0';
    playPct.textContent = '';
    showIdleAction();
    if (s.error) {
      const culpritName = s.culprit?.name || s.culprit?.id || s.culprit?.file || 'мод';
      const culprit = s.culprit?.file
        ? `<button type="button" class="line-btn" data-disable-mod="${esc(s.culprit.file)}" data-disable-name="${esc(culpritName)}">${icon('minus')}Выключить ${esc(culpritName)}</button>`
        : '';
      const crash = s.crash ? `<button type="button" class="line-btn" data-open-file="${esc(s.crash)}">${icon('file')}Отчёт</button>` : '';
      setLine(`<span class="chip-ic bad">${icon('warn')}</span><span class="ellipsis" title="${esc(s.tail || s.error)}">${esc(s.error)}</span>${culprit}${crash}<button type="button" class="line-btn" data-open-log>${icon('log')}Лог</button>`, 'error');
      toast('warn', s.error, 'bad');
    } else if (s.cancelled) {
      setLine('<span>Запуск отменён</span>');
    } else if (was === 'running') {
      state.settings.lastLaunch = { at: runStart, server: runServer?.address || (typeof s.server === 'string' ? s.server : null) };
      const t = Math.round((s.ranFor || 0) / 60000);
      setLine(`<span>Игра закрыта${t ? ` · играли ${t} ${plural(t, 'минуту', 'минуты', 'минут')}` : ''}</span>`);
    } else {
      idleLine();
    }
    refreshMods().catch(() => {});
    if (state.page === 'settings') refreshCleanup().catch(() => {});
  }

  launchLine.addEventListener('click', async e => {
    const disable = e.target.closest('[data-disable-mod]');
    if (disable) {
      if (disable.disabled || phase !== 'idle') return;
      const file = disable.dataset.disableMod;
      const name = disable.dataset.disableName || file;
      disable.disabled = true;
      try {
        await api.mods.toggle(file, false);
        await refreshMods();
        if (phase === 'idle') {
          setLine(`<span class="chip-ic good">${icon('check')}</span><span class="ellipsis" title="${esc(`Мод «${name}» выключен — можно запускать снова`)}">Мод «${esc(name)}» выключен — можно запускать снова</span>`);
        }
        toast('check', `Мод «${name}» выключен`, 'good');
      } catch (err) {
        if (/ENOENT/i.test(String(err?.message || ''))) {
          await refreshMods().catch(() => {});
          if (phase === 'idle') idleLine();
          toast('check', `Мод «${name}» уже выключен или удалён`, 'good');
        } else {
          disable.disabled = false;
          toast('warn', err.message, 'warn');
        }
      }
      return;
    }
    const file = e.target.closest('[data-open-file]');
    if (file) api.open.file(file.dataset.openFile).then(err => { if (err) toast('warn', err, 'warn'); }).catch(err => toast('warn', err.message, 'warn'));
    if (e.target.closest('[data-open-log]')) show('logs');
  });

  play.addEventListener('click', () => launch());

  api.game.onProgress(progress);
  api.game.onState(s => {
    if (s.phase === 'busy') busy();
    else if (s.phase === 'running') running(s);
    else idle(s);
  });
  api.game.onError(e => toast('warn', e.text, 'warn'));


  // ------------------------------------------------------------------ the loader's own name and what it runs

  function askAnalytics(then) {
    const el = $('#ask');
    $('#askYes').onclick = () => answer(true);
    $('#askNo').onclick = () => answer(false);
    el.oncancel = e => { e.preventDefault(); answer(false); };
    el.showModal();
    async function answer(on) {
      if (!el.open) return;
      el.close();
      try {
        Object.assign(state.settings, await api.analytics.answer(on), pending);
      } catch { state.settings.analytics = on; }
      setSwitch('analytics', on);
      toast(on ? 'send' : 'minus', on ? 'Спасибо! Статистика будет отправляться' : 'Статистика не отправляется', on ? 'good' : '');
      then?.();
    }
  }

  function showLauncherUpdate(info) {
    const el = $('#updateBanner');
    if (!el) return;
    if (!info?.version) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    $('#updateText').textContent = info.pre ? `Бета Vanilla++ ${info.version}` : `Доступна Vanilla++ ${info.version}`;
    $('#updateGo').textContent = 'Обновить';
  }

  // ------------------------------------------------------------------ disk cleanup

  const cleanupRun = $('#cleanupRun');
  const cleanupLabel = $('#cleanupLabel');
  const cleanupSub = $('#cleanupSub');
  let cleanupBusy = false;
  let cleanupSeq = 0;

  function renderCleanup(scan) {
    if (!cleanupRun || !cleanupLabel || !cleanupSub) return;
    const nonEmpty = (scan?.items || []).filter(item => item.bytes > 0);
    if (!scan || !scan.totalBytes) {
      cleanupSub.textContent = 'Ненужных временных файлов не найдено';
      cleanupLabel.textContent = 'Чисто';
      cleanupRun.disabled = true;
      return;
    }
    cleanupSub.textContent = nonEmpty.map(item => `${item.label}:\u00a0${fmtBytes(item.bytes)}`).join(' · ');
    cleanupLabel.textContent = `Очистить · ${fmtBytes(scan.totalBytes)}`;
    cleanupRun.disabled = phase !== 'idle';
  }

  async function refreshCleanup() {
    if (!cleanupRun || cleanupBusy) return;
    const seq = ++cleanupSeq;
    cleanupRun.disabled = true;
    cleanupLabel.textContent = 'Проверяем…';
    try {
      const scan = await api.cleanup.scan();
      if (seq !== cleanupSeq || cleanupBusy) return;
      renderCleanup(scan);
    } catch {
      if (seq !== cleanupSeq || cleanupBusy) return;
      cleanupSub.textContent = 'Не удалось проверить размер кэша';
      cleanupLabel.textContent = 'Очистить';
      cleanupRun.disabled = true;
    }
  }

  cleanupRun?.addEventListener('click', async () => {
    if (cleanupBusy || cleanupRun.disabled) return;
    cleanupBusy = true;
    cleanupRun.disabled = true;
    cleanupLabel.textContent = 'Очищаем…';
    try {
      const res = await api.cleanup.run();
      renderCleanup(res.scan);
      if (res.freedBytes > 0) status('settings', 'check', `Освобождено ${fmtBytes(res.freedBytes)}`, 'good');
      else if (res.scan?.totalBytes > 0) status('settings', 'warn', 'Файлы заняты другой программой — очистить не удалось', 'warn');
      else status('settings', 'check', 'Нечего очищать', 'good');
    } catch (e) {
      status('settings', 'warn', e.message, 'warn');
      cleanupBusy = false;
      refreshCleanup();
      return;
    }
    cleanupBusy = false;
  });

  let packSeq = 0;
  function refreshPackStatus() {
    const seq = ++packSeq;
    return api.pack.status().then(pack => {
      if (seq !== packSeq) return;
      boot.pack = pack;
      showPack(pack);
    }).catch(() => {});
  }

  function packChangelog(pack) {
    if (!pack?.enabled) return null;
    if (state.settings.packAutoUpdate === false) {
      const text = pack.local?.changelog || '';
      return text ? { version: pack.local?.versionNumber || '', text } : null;
    }
    if (!pack.upToDate && pack.remote?.changelog) {
      return { version: pack.remote.versionNumber || '', text: pack.remote.changelog };
    }
    const text = pack.local?.changelog || pack.remote?.changelog || '';
    if (!text) return null;
    return { version: pack.local?.versionNumber || pack.remote?.versionNumber || '', text };
  }

  const packNotesDialog = $('#packNotesDialog');
  $('#packNotesBtn')?.addEventListener('click', () => {
    const notes = packChangelog(boot?.pack);
    if (!notes || !packNotesDialog) return;
    $('#packNotesTitle').textContent = notes.version ? `Изменения сборки ${notes.version}` : 'Изменения сборки';
    $('#packNotesBody').textContent = notes.text;
    packNotesDialog.showModal();
  });
  $('#packNotesClose')?.addEventListener('click', () => packNotesDialog?.close());
  packNotesDialog?.addEventListener('click', e => {
    const r = packNotesDialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      packNotesDialog.close();
    }
  });

  function showPack(pack) {
    const line = $('#packLine');
    const notesBtn = $('#packNotesBtn');
    if (notesBtn) notesBtn.hidden = !packChangelog(pack);
    if (!line) return;
    if (!pack?.enabled) {
      line.hidden = true;
      line.textContent = '';
      return;
    }
    line.hidden = false;
    if (state.settings.packAutoUpdate === false) {
      line.textContent = pack.local?.versionNumber
        ? ` · сборка ${pack.local.versionNumber} (автообновление выкл.)`
        : ' · автообновление сборки выкл.';
      return;
    }
    const ver = pack.local?.versionNumber || pack.remote?.versionNumber || '';
    if (pack.offline) {
      line.textContent = ` · сборка ${ver} (Modrinth недоступен)`;
      return;
    }
    if (pack.error) {
      line.textContent = pack.local?.versionNumber
        ? ` · сборка ${pack.local.versionNumber} (${pack.error})`
        : ` · сборка: ${pack.error}`;
      return;
    }
    if (pack.upToDate && ver) line.textContent = ` · сборка ${ver}`;
    else if (ver && pack.remote && !pack.upToDate) line.textContent = ` · сборка ${pack.local?.versionNumber || '—'} → ${pack.remote.versionNumber}`;
    else if (ver) line.textContent = ` · сборка ${ver}`;
    else line.textContent = ' · сборка Modrinth';
  }

  function showBuild() {
    const mc = boot.config.minecraft;
    renderSide();
    $$('[data-stack]').forEach(el => el.textContent = `Minecraft ${mc} · Fabric ${boot.config.fabricLoader}`);
    showPack(boot.pack);
  }

  const importDialog = $('#importDialog');
  const importFiles = $('#importFiles');
  const importSummary = $('#importSummary');
  const importCopy = $('#importCopy');
  const importPick = $('#importPick');
  const importLabels = { mods: 'Моды', resourcepacks: 'Ресурспаки', shaderpacks: 'Шейдеры', config: 'Настройки' };
  const importBrands = {
    prism: ['Prism Launcher', 'prism.png'],
    legacy: ['Legacy Launcher', 'legacy.png'],
    multi: ['MultiMC', 'multi.svg'],
    poly: ['PolyMC', 'poly.svg'],
    minecraft: ['Minecraft Launcher', 'minecraft.png'],
    folder: ['Своя папка'],
  };
  let importSources = [];
  let importSource = null;
  let importRows = new Map();
  let importLoading = false;
  let importCopying = false;
  let importSeq = 0;

  function updateImportButtons() {
    const busy = importLoading || importCopying;
    importPick.disabled = busy;
    $('#importClose').disabled = importCopying;
    $$('#importSources button').forEach(button => { button.disabled = busy; });
    const count = $$('input:checked:not(:disabled)', importFiles).length;
    importCopy.disabled = busy || !count;
    importCopy.textContent = importCopying ? 'Копируем…' : count ? `Импортировать (${count})` : 'Импортировать';
  }

  function drawImportSources() {
    const sourceList = $('#importSources');
    sourceList.replaceChildren();
    for (const source of importSources) {
      const [brand, image] = importBrands[source.launcher] || importBrands.folder;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'import-source';
      button.setAttribute('aria-pressed', String(source.id === importSource?.id));
      const logo = document.createElement('span');
      logo.className = 'import-source-icon';
      if (image) {
        const img = document.createElement('img');
        img.src = `assets/launchers/${image}`;
        img.alt = '';
        logo.append(img);
      } else {
        logo.innerHTML = icon('folder');
      }
      const label = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = brand;
      const profile = document.createElement('small');
      profile.textContent = source.name;
      label.append(name, profile);
      button.append(logo, label);
      button.addEventListener('click', () => selectImportSource(source));
      sourceList.append(button);
    }
    updateImportButtons();
  }

  function drawImportFiles(items) {
    importRows = new Map();
    importFiles.replaceChildren();
    for (const [kind, title] of Object.entries(importLabels)) {
      const group = items.filter(item => item.kind === kind);
      if (!group.length) continue;
      const heading = document.createElement('h3');
      heading.textContent = `${title} · ${group.length}`;
      importFiles.append(heading);
      for (const item of group) {
        const row = document.createElement('label');
        row.className = 'import-file';
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.value = item.rel;
        check.disabled = !!item.blocked;
        const copy = document.createElement('span');
        copy.className = 'import-file-text';
        const name = document.createElement('strong');
        name.textContent = item.title;
        const detail = document.createElement('small');
        detail.textContent = [item.version, item.blocked || (item.inactive ? 'Будет отключён' : '')].filter(Boolean).join(' · ');
        copy.append(name, detail);
        row.append(check, copy);
        importFiles.append(row);
        importRows.set(item.rel, { check, detail });
      }
    }
    if (!items.length) importFiles.textContent = 'В этом профиле нет файлов для импорта.';
    updateImportButtons();
  }

  async function selectImportSource(source) {
    const seq = ++importSeq;
    importSource = source;
    importLoading = true;
    importFiles.textContent = 'Читаем файлы профиля…';
    importSummary.textContent = '';
    drawImportSources();
    try {
      const items = await api.imports.preview(source.id);
      if (seq !== importSeq || !importDialog.open) return;
      drawImportFiles(items);
    } catch (e) {
      if (seq !== importSeq || !importDialog.open) return;
      importFiles.textContent = e.message;
    } finally {
      if (seq === importSeq) {
        importLoading = false;
        updateImportButtons();
      }
    }
  }

  async function openImport(prefetchedSources = null) {
    if (importDialog.open || importCopying) return;
    const seq = ++importSeq;
    importSources = Array.isArray(prefetchedSources) ? prefetchedSources : [];
    importSource = null;
    importFiles.textContent = Array.isArray(prefetchedSources) ? '' : 'Ищем профили Minecraft…';
    importSummary.textContent = '';
    importLoading = !Array.isArray(prefetchedSources);
    drawImportSources();
    importDialog.showModal();
    try {
      const sources = Array.isArray(prefetchedSources) ? prefetchedSources : await api.imports.discover();
      if (seq !== importSeq || !importDialog.open) return;
      importSources = sources;
      if (importSources.length) await selectImportSource(importSources[0]);
      else importFiles.textContent = 'Профили не найдены. Выберите папку игры вручную.';
    } catch (e) {
      if (seq !== importSeq || !importDialog.open) return;
      importFiles.textContent = e.message;
    } finally {
      if (seq === importSeq) {
        importLoading = false;
        updateImportButtons();
      }
    }
  }

  async function showWelcome() {
    const el = $('#welcome');
    const found = $('#welcomeSources');
    const sources = await api.imports.discover().catch(() => []);
    if (importDialog.open || state.settings.importOfferDismissed) return;
    const launchers = [...new Set(sources.map(source => source.launcher))].filter(id => importBrands[id]?.[1]);
    found.replaceChildren(...launchers.map(id => {
      const [name, image] = importBrands[id];
      const chip = document.createElement('span');
      chip.className = 'welcome-source';
      const img = document.createElement('img');
      img.src = `assets/launchers/${image}`;
      img.alt = '';
      chip.append(img, name);
      return chip;
    }));
    found.hidden = !launchers.length;
    if (launchers.length) {
      $('#welcomeText').textContent = 'Нашли Minecraft в других лаунчерах. Моды, ресурспаки, шейдеры и настройки можно перенести сюда за пару кликов, старые файлы останутся на месте.';
    }
    const close = () => {
      el.close();
      if (state.page === 'home') play.focus();
      save({ importOfferDismissed: true }, true);
    };
    $('#welcomeLater').onclick = close;
    $('#welcomeImport').onclick = () => { close(); openImport(sources); };
    el.oncancel = e => { e.preventDefault(); close(); };
    el.showModal();
  }

  $$('[data-import-open]').forEach(button => button.addEventListener('click', () => openImport()));
  $('#importClose').addEventListener('click', () => importDialog.close());
  importDialog.addEventListener('close', () => {
    importSeq++;
    importLoading = false;
    updateImportButtons();
  });
  importDialog.addEventListener('cancel', e => { if (importCopying) e.preventDefault(); });
  importFiles.addEventListener('change', updateImportButtons);
  importPick.addEventListener('click', async () => {
    importLoading = true;
    updateImportButtons();
    try {
      const source = await api.imports.pick();
      if (source && importDialog.open) {
        importSources.push(source);
        await selectImportSource(source);
      }
    } catch (e) {
      importSummary.textContent = e.message;
    } finally {
      importLoading = false;
      updateImportButtons();
    }
  });
  importCopy.addEventListener('click', async () => {
    const selected = $$('input:checked:not(:disabled)', importFiles).map(input => input.value);
    importCopying = true;
    importFiles.inert = true;
    importSummary.textContent = '';
    updateImportButtons();
    try {
      const results = await api.imports.copy(importSource.id, selected);
      let copied = 0, skipped = 0, failed = 0;
      for (const result of results) {
        const row = importRows.get(result.rel);
        if (result.imported) copied++;
        if (result.skipped) skipped++;
        if (result.error) failed++;
        row.detail.textContent = result.error || result.skipped || 'Скопировано';
        row.check.disabled = !result.error;
        row.check.checked = !!result.error;
      }
      importSummary.textContent = `Скопировано: ${copied} · Пропущено: ${skipped} · Ошибок: ${failed}`;
      if (copied) {
        await Promise.allSettled([refreshMods(), loadShelf('packs'), loadShelf('shaders')]);
      }
    } catch (e) {
      importSummary.textContent = e.message;
    } finally {
      importCopying = false;
      importFiles.inert = false;
      updateImportButtons();
    }
  });

  // ------------------------------------------------------------------ start

  async function start() {
    boot = await api.init();
    state.settings = boot.settings;
    Object.assign(sys, boot.memory);
    $('#appVersion').textContent = `Vanilla++ ${boot.version}`;
    $('#gameDir').value = boot.gameRoot;

    state.accounts = (boot.settings.accounts || []).map(a => ({ ...a }));
    const current = state.accounts.some(a => a.id === boot.settings.current) ? boot.settings.current : (state.accounts[0]?.id || '');
    setCurrent(current, { pop: false });
    checkNick();
    setAccKind('offline');

    layoutRam();
    const ram = boot.settings.ram ?? Math.min(recHi, Math.max(recLo, 4));
    setRam(ram, false, true);
    if (boot.settings.ram == null) save({ ram: state.ram });
    if (!boot.memory.exact) readMemory();

    setSwitch('bundledJava', boot.settings.javaMode !== 'custom');
    setSwitch('particles', boot.settings.particles !== false);
    setSwitch('festive', boot.settings.festive !== false);
    setSwitch('fullscreen', !!boot.settings.fullscreen);
    setSwitch('beta', !!boot.settings.beta);
    const packAutoUpdateRow = $('#packAutoUpdateRow');
    if (packAutoUpdateRow) packAutoUpdateRow.hidden = !boot.pack?.enabled;
    setSwitch('packAutoUpdate', boot.settings.packAutoUpdate !== false);
    setSwitch('autoAccent', !!boot.settings.autoAccent);
    applyThemeMode(boot.settings.themeMode || 'dark', true);
    $('#javaPath').value = boot.settings.javaPath || '';
    $('#jvmArgs').value = boot.settings.jvmArgs || '';
    $('#resW').value = boot.settings.width || 1280;
    $('#resH').value = boot.settings.height || 720;
    setSeg($('#afterLaunch'), boot.settings.afterLaunch || 'hide');
    applyFont(boot.settings.font || 'noto');
    if (Array.isArray(boot.settings.accent) && boot.settings.accent.length === 3) pickCustom(boot.settings.accent, true);
    else pickTheme(boot.settings.theme || 0, true);

    customBg = boot.background;
    pickBackground(boot.settings.background || 'winter', false, false);

    renderNews();
    renderServers();
    pingServers();
    showBuild();
    setSwitch('analytics', !!state.settings.analytics);
    setSwitch('discreteGpu', state.settings.discreteGpu !== false);
    const welcome = !(state.settings.importOfferDismissed || state.settings.lastLaunch);
    if (boot.analyticsAsk) askAnalytics(welcome ? showWelcome : null);
    else if (welcome) showWelcome();
    const updateBanner = $('#updateBanner');
    if (updateBanner) {
      updateBanner.addEventListener('click', async () => {
        if (updateBanner.disabled) return;
        updateBanner.disabled = true;
        $('#updateGo').textContent = 'Скачиваем…';
        try {
          const res = await api.update.install();
          if (res?.restart) {
            $('#updateText').textContent = 'Перезапуск…';
          } else {
            updateBanner.disabled = false;
            $('#updateGo').textContent = 'Обновить';
            toast('download', res?.file ? `Обновление скачано: ${res.file}` : 'Обновление скачано', 'good');
          }
        } catch (e) {
          updateBanner.disabled = false;
          $('#updateGo').textContent = 'Обновить';
          toast('warn', e.message, 'bad');
        }
      });
    }
    api.update.onProgress(p => {
      if (!updateBanner || updateBanner.hidden) return;
      if (p.stage === 'download' && p.total) {
        const pct = Math.min(100, Math.round(100 * (p.done || 0) / p.total));
        $('#updateGo').textContent = `${pct}%`;
      } else if (p.stage === 'apply') {
        $('#updateGo').textContent = 'Установка…';
      }
    });
    api.update.check().then(info => {
      boot.update = info;
      showLauncherUpdate(info);
    }).catch(() => {});
    api.pack.onStatus(pack => {
      packSeq += 1;
      boot.pack = pack;
      if (pack.minecraft) boot.config.minecraft = pack.minecraft;
      if (pack.fabricLoader) boot.config.fabricLoader = pack.fabricLoader;
      showBuild();
      if (pack.updated || pack.swept?.length) refreshMods().catch(() => {});
      if (pack.swept?.length) {
        toast('warn', `Сборка отключила моды: ${pack.swept.slice(0, 3).join(', ')}${pack.swept.length > 3 ? '…' : ''}`, 'warn');
      } else if (pack.versionChanged && pack.local?.versionNumber) {
        toast('download', `Сборка обновлена до ${pack.local.versionNumber}`, 'good');
      }
    });
    if (boot.pack?.enabled && boot.settings.packAutoUpdate !== false) {
      refreshPackStatus();
    }

    if (boot.state.phase === 'running') running({ ...boot.state, attached: true });
    else if (boot.state.phase === 'busy') busy();
    else if (phase === 'idle') idleLine();

    const first = location.hash.slice(1);
    if (first === 'profile') show('accounts');
    else if (['mods', 'packs', 'shaders', 'screenshots', 'accounts', 'settings', 'logs'].includes(first)) show(first);
    document.fonts?.ready.then(() => { placeWash(); $$('.segmented').forEach(placeSeg); });
    placeWash();

    await loadMods();
    modsSignature = signature();
    renderMods();
    await loadShelf('packs');
    await loadShelf('shaders');
  }

  start().catch(e => {
    console.error(e);
    toast('warn', 'Лоадер не смог прочитать настройки: ' + e.message, 'bad');
  });
})();
