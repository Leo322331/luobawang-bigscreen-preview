/* ==========================================================================
   ⑨ 全球销售网络 · 实景地球（WebGL2 球面投影 + Canvas2D 航线/HUD 叠加）
   - 球面：真实经纬度投影的 3D 地球（自转 72s/圈），日照昼夜（白天卫星底图 / 夜晚城市灯光）、
     云层、海洋高光、大气边缘辉光、淡经纬网格、星空闪烁背景
   - 中国：底图上叠加金色领土高亮 + 国界描边（含台湾、海南、南海诸岛与九段线，数据来自
     阿里云 DataV 全国省级边界 GeoJSON）；世界海岸线淡青色描边
   - HUD：柳州（全球销售原点）→ 9 个海外区域大圆航线，带流动光点；两条 3D 轨道环 + 卫星
   - 资源加载/WebGL 失败时保持旧 CSS 自转球体回退（.globe-tilt），不黑屏
   - body.paused 时冻结动画；prefers-reduced-motion 时只画静态一帧
   ========================================================================== */
(function () {
  'use strict';

  var map = document.querySelector('.globe-map');
  if (!map) return;
  var glCanvas = map.querySelector('.globe-gl');
  var fxCanvas = map.querySelector('.globe-fx');
  if (!glCanvas || !fxCanvas) return;

  var gl = null;
  try {
    gl = glCanvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: false
    });
  } catch (e) { gl = null; }
  if (!gl) return;

  var DEG = Math.PI / 180;
  var HEMI = map.getAttribute('data-hemi') === '1'; // 半球模式（旧原型，保留兼容）
  var LIMB = map.getAttribute('data-limb') === '1'; // 巨星球「地平线」模式：只有巨大的球顶弧面，铺满整块面板（对标参考图）
  var SPIN0 = (LIMB ? 257 : -105) * DEG;            // t=0 时正对镜头的位置（巨星球：东经 107° 附近面向相机，柳州在画面中上）
  var SPIN_W = Math.PI * 2 / 72;      // 72s 自转一圈（非巨星球模式）
  var AX = (LIMB ? -14 : (HEMI ? 10 : 15)) * DEG;   // 俯仰（巨星球：从太空斜俯视北半球）
  var ROLL = (LIMB ? 7 : -10) * DEG;                // 球体整体侧倾
  var ORIGIN = { lon: 109.41, lat: 24.33 }; // 柳州
  var DESTS = [
    { lon: 100.52, lat: 13.75 },   // 曼谷
    { lon: 106.85, lat: -6.21 },   // 雅加达
    { lon: 55.27, lat: 25.20 },    // 迪拜
    { lon: 4.48, lat: 51.92 },     // 鹿特丹
    { lon: -74.00, lat: 40.71 },   // 纽约
    { lon: -118.24, lat: 34.05 },  // 洛杉矶
    { lon: -46.63, lat: -23.55 },  // 圣保罗
    { lon: 28.05, lat: -26.20 },   // 约翰内斯堡
    { lon: 151.21, lat: -33.87 },  // 悉尼
    { lon: 126.98, lat: 37.57 },   // 首尔
    { lon: 139.69, lat: 35.68 },   // 东京
    { lon: 37.62, lat: 55.75 }     // 莫斯科
  ];

  /* ---------------- 3D 旋转工具（与 shader 中一致） ---------------- */
  function rotY(v, a) { var c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; }
  function rotX(v, a) { var c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; }
  function rotZ(v, a) { var c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; }
  function dirOf(lon, lat) {
    var lo = lon * DEG, la = lat * DEG, cl = Math.cos(la);
    return [cl * Math.sin(lo), Math.sin(la), cl * Math.cos(lo)];
  }
  function slerp(a, b, t) {
    var d = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    var om = Math.acos(d);
    if (om < 1e-5) return a.slice();
    var s = Math.sin(om), k0 = Math.sin((1 - t) * om) / s, k1 = Math.sin(t * om) / s;
    return [a[0] * k0 + b[0] * k1, a[1] * k0 + b[1] * k1, a[2] * k0 + b[2] * k1];
  }

  /* ---------------- WebGL shader ---------------- */
  var VERT = [
    '#version 300 es',
    'void main(){',
    '  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));',
    '  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAG = [
    '#version 300 es',
    'precision highp float;',
    'uniform vec2 uRes;',
    'uniform vec2 uCenter;',
    'uniform float uRadius;',
    'uniform float uTime;',
    'uniform float uSpin;',
    'uniform float uAx;',
    'uniform float uRoll;',
    'uniform float uMood;',
    'uniform float uHem;',
    'uniform float uLimb;',
    'uniform sampler2D uDay;',
    'uniform sampler2D uNight;',
    'uniform sampler2D uClouds;',
    'uniform sampler2D uMask;',
    'uniform sampler2D uWater;',
    'out vec4 outColor;',
    'vec3 rotY(vec3 v, float a){ float c=cos(a), s=sin(a); return vec3(v.x*c + v.z*s, v.y, -v.x*s + v.z*c); }',
    'vec3 rotX(vec3 v, float a){ float c=cos(a), s=sin(a); return vec3(v.x, v.y*c - v.z*s, v.y*s + v.z*c); }',
    'vec3 rotZ(vec3 v, float a){ float c=cos(a), s=sin(a); return vec3(v.x*c - v.y*s, v.x*s + v.y*c, v.z); }',
    'float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'float vnoise(vec2 p){',
    '  vec2 i = floor(p); vec2 f = fract(p);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));',
    '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);',
    '}',
    'float fbm(vec2 p){',
    '  float s = 0.0, amp = 0.5;',
    '  for (int i = 0; i < 5; i++) { s += amp * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); amp *= 0.52; }',
    '  return s;',
    '}',
    'vec3 starField(vec2 fc, float cell, float t, float seed, float density, float spikeAmt){',
    '  vec2 p = fc / cell; vec2 id = floor(p); vec2 f = fract(p) - 0.5;',
    '  float h = hash(id + seed); float h2 = hash(id + seed + 17.3); float h3 = hash(id + seed + 41.7);',
    '  if (h < density) return vec3(0.0);',
    '  vec2 off = (vec2(h2, h3) - 0.5) * 0.74;',
    '  vec2 dd = f - off;',
    '  float d = length(dd);',
    '  float k = (h - density) / max(1.0 - density, 1e-3);',
    '  float tw = 0.5 + 0.5 * sin(t * (0.45 + h2 * 2.1) + h * 61.0);',
    '  float sz = mix(0.038, 0.072, k);',
    '  float core = smoothstep(sz, 0.0, d);',
    '  float glow = exp(-d * d / (sz * sz * 7.0)) * 0.24;',
    '  float spikes = 0.0;',
    '  if (k > 0.7) {',
    '    float sx = smoothstep(sz * 0.6, 0.0, abs(dd.y)) * smoothstep(sz * 5.0, 0.0, abs(dd.x));',
    '    float sy = smoothstep(sz * 0.6, 0.0, abs(dd.x)) * smoothstep(sz * 5.0, 0.0, abs(dd.y));',
    '    spikes = (sx + sy) * spikeAmt;',
    '  }',
    '  vec3 tint = mix(vec3(0.70, 0.83, 1.0), vec3(1.0, 0.88, 0.72), step(0.56, h3));',
    '  if (h2 > 0.84) tint = vec3(0.86, 0.76, 1.0);',
    '  return tint * (core + glow + spikes) * (0.30 + 0.70 * k) * (0.55 + 0.45 * tw);',
    '}',
    'void main(){',
    '  vec2 fc = gl_FragCoord.xy;',
    '  vec2 px = fc - uCenter;',
    '  float r = length(px) / uRadius;',
    '  float z0 = sqrt(max(0.0, 1.0 - r * r));',
    '  vec3 n0 = vec3(px / uRadius, z0);',
    '  vec3 loc0 = rotY(rotX(rotZ(n0, -uRoll), -uAx), -uSpin);',
    '  float hemMask = uHem < 0.5 ? 1.0 : smoothstep(-0.010, 0.010, loc0.y);',
    '  /* 背景：深空底色 + 彩色星云 + 斜向银河带 + 多层星点 */',
    '  vec2 uvB = fc / uRes;',
    '  float asp = uRes.x / uRes.y;',
    '  vec2 bp = vec2(uvB.x * asp, uvB.y);',
    '  vec3 bg = mix(vec3(0.004, 0.012, 0.028), vec3(0.010, 0.036, 0.072), smoothstep(0.0, 1.0, uvB.y));',
    '  float n1 = fbm(bp * 2.3 + vec2(3.7, 1.3));',
    '  float n2 = fbm(bp * 5.2 + vec2(9.1, 4.2));',
    '  float n3 = fbm(bp * 1.15 + vec2(1.7, 8.4));',
    '  /* 星云色团：左上紫、右下青、左下暖 */',
    '  bg += vec3(0.075, 0.032, 0.150) * exp(-distance(bp, vec2(0.30, 0.82)) * 2.4) * (0.55 + 0.75 * n1);',
    '  bg += vec3(0.020, 0.085, 0.125) * exp(-distance(bp, vec2(asp - 0.18, 0.14)) * 2.2) * (0.50 + 0.75 * n2);',
    '  bg += vec3(0.085, 0.052, 0.026) * exp(-distance(bp, vec2(0.16, 0.10)) * 3.0) * (0.45 + 0.60 * n3);',
    '  /* 斜向银河带 */',
    '  float dband = (bp.y - 0.52) + (bp.x - asp * 0.5) * 0.30;',
    '  float band = exp(-dband * dband * 14.0);',
    '  float dust = fbm(bp * vec2(3.4, 6.0) + vec2(11.0, 2.0));',
    '  float fine = fbm(bp * 8.0 + vec2(4.0, 7.0));',
    '  float neb = band * (0.34 * n1 * n2 + 0.42 * smoothstep(0.42, 0.85, dust) * (0.45 + 0.55 * n3));',
    '  vec3 nebCol = mix(vec3(0.08, 0.14, 0.34), vec3(0.24, 0.13, 0.34), n2);',
    '  nebCol = mix(nebCol, vec3(0.06, 0.24, 0.30), smoothstep(0.5, 0.85, n3) * 0.5);',
    '  bg += nebCol * neb * 0.88;',
    '  bg += vec3(0.30, 0.42, 0.80) * band * smoothstep(0.62, 0.86, fine) * 0.09;',
    '  /* 地球背后多层柔光 */',
    '  bg += vec3(0.020, 0.075, 0.155) * exp(-r * 0.85) * 0.60 * hemMask;',
    '  bg += vec3(0.030, 0.090, 0.180) * exp(-r * 0.42) * 0.35 * hemMask;',
    '  /* 星点 4 层（带十字衍射亮星 + 冷/暖/紫配色 + 闪烁），密度克制，避免抢地球主体 */',
    '  bg += starField(fc, 34.0, uTime * 0.8, 5.3, 0.63, 0.0) * 0.78;',
    '  bg += starField(fc, 21.0, uTime * 1.05, 23.7, 0.70, 0.0) * 0.58;',
    '  bg += starField(fc, 12.0, uTime * 1.35, 57.1, 0.80, 0.0) * 0.40;',
    '  bg += starField(fc, 54.0, uTime * 0.65, 91.4, 0.845, 0.62) * 1.0;',
    '  vec3 col = bg;',
    '  float cov = 0.0;',
    '  if (r < 1.0 + 4.0 / uRadius) {',
    '    /* 大气外晕（球体轮廓外一圈蓝光） */',
    '    float halo = exp(-max(r - 1.0, 0.0) * mix(20.0, 11.0, uLimb)) * 0.62 * hemMask * (1.0 + 0.50 * uLimb);',
    '    float rimLine = smoothstep(0.016, 0.0, abs(r - 1.004)) * hemMask * (1.0 + 0.30 * uLimb);',
    '    col += vec3(0.22, 0.52, 0.95) * halo * (0.55 + 0.55 * uMood);',
    '    col += vec3(0.45, 0.78, 1.0) * rimLine * (0.28 + 0.40 * uMood);',
    '    float aa = 1.6 / uRadius;',
    '    cov = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, r)) * hemMask;',
    '    if (cov > 0.0) {',
    '      float z = z0;',
    '      vec3 n = n0;',
    '      /* 视空间法线 → 球体本地坐标（逆旋转） */',
    '      vec3 local = loc0;',
    '      float lat = asin(clamp(local.y, -1.0, 1.0));',
    '      float lon = atan(local.x, local.z);',
    '      vec2 uv = vec2(lon / 6.2831853 + 0.5, 0.5 - lat / 3.14159265);',
    '      vec3 day = texture(uDay, uv).rgb;',
    '      vec3 mk = texture(uMask, uv).rgb;',
    '      float water = texture(uWater, uv).r;',
    '      float lights = texture(uNight, uv).r;',
    '      /* 云层：比地表略快一点自转，产生飘动感 */',
    '      vec3 localC = rotY(local, -uTime * 0.006);',
    '      float latC = asin(clamp(localC.y, -1.0, 1.0));',
    '      float lonC = atan(localC.x, localC.z);',
    '      vec2 uvC = vec2(lonC / 6.2831853 + 0.5 + uTime * 0.0009, 0.5 - latC / 3.14159265);',
    '      float cloud = texture(uClouds, uvC).r;',
    '      /* 日照 */',
    '      vec3 sun = normalize(vec3(-0.62, 0.34, 0.58));',
    '      float ndl = dot(n, sun);',
    '      float light = smoothstep(-0.16, 0.30, ndl) * (1.0 - 0.80 * uMood);',
    '      float dayAmt = max(ndl, 0.0);',
    '      vec3 c = day * (0.07 + 0.95 * light) * vec3(0.80, 0.88, 1.00) * (1.0 - 0.30 * uMood);',
    '      c *= mix(vec3(1.0), vec3(0.50, 0.70, 1.15), uLimb);',
    '      c += vec3(0.08, 0.12, 0.20) * dayAmt * 0.18;',
    '      /* 夜晚城市灯光 */',
    '      c += mix(vec3(1.0, 0.74, 0.38), vec3(1.0, 0.85, 0.60), uLimb) * pow(lights, 1.1) * (1.0 - light) * (2.3 + 1.2 * uMood);',
    '      /* 海洋高光 */',
    '      vec3 ref = reflect(-sun, n);',
    '      float spec = pow(max(dot(ref, vec3(0.0, 0.0, 1.0)), 0.0), 30.0);',
    '      c += vec3(0.62, 0.78, 1.0) * spec * water * 0.50 * light;',
    '      /* 云层叠加（白，夜侧变暗） */',
    '      c = mix(c, vec3(1.0, 1.0, 1.0) * (0.16 + 0.78 * light), cloud * (0.40 - 0.22 * uMood));',
    '      /* 世界海岸线：淡青色描边 */',
    '      c += vec3(0.30, 0.70, 1.0) * mk.b * (0.16 + 0.42 * light);',
    '      /* 中国领土：暖金色高亮 + 金色国界/九段线（含台湾、海南、南海诸岛） */',
    '      vec3 warm = c * vec3(1.10, 0.82, 0.50) + vec3(0.060, 0.032, 0.006);',
    '      c = mix(c, warm, mk.r * mix(0.72, 0.10, uLimb));',
    '      float pulse = 0.84 + 0.16 * sin(uTime * 1.7);',
    '      c += mix(vec3(1.0, 0.64, 0.20), vec3(0.50, 0.78, 1.0), uLimb) * mk.g * (0.75 + 0.55 * light) * pulse * (1.0 - 0.55 * uLimb);',
    '      /* 经纬网格（每 30°，极淡） */',
    '      float la30 = 0.52359878;',
    '      float cosl = max(cos(lat), 0.15);',
    '      float dLat = abs(fract(lat / la30 + 0.5) - 0.5) * la30;',
    '      float dLon = abs(fract(lon / la30 + 0.5) - 0.5) * la30 * cosl;',
    '      float gLat = 1.0 - smoothstep(0.0, fwidth(lat) * 1.05 + 1e-5, dLat);',
    '      float gLon = 1.0 - smoothstep(0.0, fwidth(lon) * cosl * 1.05 + 1e-5, dLon);',
    '      float grid = max(gLat, gLon);',
    '      c += vec3(0.30, 0.62, 0.92) * grid * (0.05 + 0.07 * light) * (1.0 - mk.r * 0.7);',
    '      /* 大气边缘 fresnel */',
    '      float fres = pow(1.0 - z, 2.6);',
    '      c += vec3(0.24, 0.56, 1.0) * fres * (0.22 + 0.82 * light) * 0.85;',
    '      /* 半球模式：赤道切面亮边 */',
    '      float eqLine = (1.0 - smoothstep(0.0, 0.028 + fwidth(local.y) * 1.6, abs(local.y))) * clamp(uHem, 0.0, 1.0);',
    '      c += vec3(0.60, 0.88, 1.0) * eqLine * (0.55 + 0.35 * uMood);',
    '      col = mix(bg, c, cov);',
    '    }',
    '  }',
    '  outColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  function compile(type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      if (window.console) console.warn('[globe-live] shader', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh); return null;
    }
    return sh;
  }
  var vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return;
  var prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { if (window.console) console.warn('[globe-live] link', gl.getProgramInfoLog(prog)); return; }
  gl.useProgram(prog);
  var U = {};
  ['uRes', 'uCenter', 'uRadius', 'uTime', 'uSpin', 'uAx', 'uRoll', 'uMood', 'uHem', 'uLimb', 'uDay', 'uNight', 'uClouds', 'uMask', 'uWater'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
  var vao = gl.createVertexArray(); gl.bindVertexArray(vao);

  /* ---------------- 程序化贴图（纯代码生成，不依赖任何图片文件） ----------------
     由 js/globe-vectors.js 的海岸线 / 中国疆域 / 国界矢量数据在 Canvas 上实时绘制：
     ① 昼夜底图 day：程序化陆海底色（纬度生物群系 + 分形噪声地形）
     ② 夜间灯光 night：陆地上的暖色城市灯点（按人口密集区加权分布）
     ③ 云层 clouds：可横向无缝衔接的分形噪声云
     ④ 遮罩 mask：R=中国填充（含台湾/海南/南海诸岛） G=国界+九段线 B=世界海岸线
     ⑤ 海陆 water：海=白 陆=黑（海洋高光用） */
  function hash2(ix, iy) {
    var h = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }
  function vnoise(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  function fbm(x, y, oct) {
    var s = 0, amp = 0.5, n = oct || 4;
    for (var i = 0; i < n; i++) { s += amp * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.3; amp *= 0.5; }
    return s;
  }
  function makeCanvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function tracePath(ctx, polys, sx, sy) {
    ctx.beginPath();
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i];
      for (var j = 0; j < p.length; j++) {
        var x = p[j][0] * sx, y = p[j][1] * sy;
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
  }
  function buildProceduralTextures() {
    var V = window.GLOBE_VECTORS;
    if (!V) return null;
    var W = 1024, H = 512;
    var out = {};

    /* --- 陆地蒙版（1024×512） --- */
    var lc = makeCanvas(W, H), lx = lc.getContext('2d');
    lx.fillStyle = '#fff'; tracePath(lx, V.land, 1, 1); lx.fill('evenodd');
    var ldata = lx.getImageData(0, 0, W, H).data;

    /* --- ① day 昼夜底图 --- */
    var dc = makeCanvas(W, H), dx = dc.getContext('2d'), dimg = dx.createImageData(W, H), dd = dimg.data;
    for (var y = 0; y < H; y++) {
      var lat = (0.5 - (y + 0.5) / H) * 180, alat = Math.abs(lat);
      for (var x = 0; x < W; x++) {
        var o = (y * W + x) * 4;
        var r, g, b;
        var n0 = fbm(x * 0.011, y * 0.014, 3);
        var n1 = fbm(x * 0.03 + 5.2, y * 0.042 + 1.7, 4);
        var n2 = fbm(x * 0.11 + 2.3, y * 0.15 + 7.1, 3);
        if (ldata[o + 3] > 127) {
          // 陆地：热带深绿 / 温带黄绿 / 副热带荒漠带 / 高纬苔原 / 极地冰盖
          var arid = Math.exp(-Math.pow((alat - 24) / 9, 2)) * (0.55 + 0.75 * n0);
          var trop = Math.exp(-Math.pow(alat / 14, 2));
          var cold = Math.max(0, Math.min(1, (alat - 48) / 18));
          // 基础植被色（草木绿 → 温带黄绿 → 高纬苔原）
          r = 96 + trop * (58 - 96) + cold * 60; g = 134 + trop * (150 - 134) + cold * 12; b = 70 + trop * (64 - 70) + cold * 26;
          // 高原 / 山地偏灰绿
          var high = Math.max(0, Math.min(1, (n1 - 0.56) * 3.2));
          r = r + (150 - r) * high * 0.55; g = g + (132 - g) * high * 0.45; b = b + (104 - b) * high * 0.45;
          // 荒漠
          var ds = Math.max(0, Math.min(1, arid * 1.35 - 0.16 + high * 0.25));
          r += (222 - r) * ds; g += (188 - g) * ds; b += (132 - b) * ds;
          // 冰盖
          var ice = Math.max(0, Math.min(1, (alat - 62 - n0 * 9) / 9));
          r += (240 - r) * ice; g += (244 - g) * ice; b += (250 - b) * ice;
          // 地形明暗起伏
          var shade = 0.86 + 0.30 * n1 + 0.18 * (n2 - 0.5);
          r *= shade; g *= shade; b *= shade;
        } else {
          // 海洋：深处藏蓝，近岸与赤道略亮，带洋流纹理
          var deep = 0.55 + 0.45 * fbm(x * 0.018 + 11.3, y * 0.03 + 4.1, 3);
          var swirl = fbm(x * 0.05 + 3.7, y * 0.07 + 9.2, 3);
          var eq = Math.exp(-Math.pow(lat / 28, 2));
          r = 14 + 14 * deep + 10 * swirl;
          g = 62 + 34 * deep + 26 * swirl + 14 * eq;
          b = 132 + 40 * deep + 34 * swirl;
          // 高纬海冰
          var seaice = Math.max(0, Math.min(1, (alat - 74 - n0 * 6) / 6));
          r += (196 - r) * seaice; g += (212 - g) * seaice; b += (224 - b) * seaice;
        }
        dd[o] = Math.max(0, Math.min(255, r)); dd[o + 1] = Math.max(0, Math.min(255, g));
        dd[o + 2] = Math.max(0, Math.min(255, b)); dd[o + 3] = 255;
      }
    }
    dx.putImageData(dimg, 0, 0);
    out.day = dc;

    /* --- ② night 城市灯光（灰度存于 R 通道） --- */
    var nc = makeCanvas(W, H), nx = nc.getContext('2d');
    nx.fillStyle = '#000'; nx.fillRect(0, 0, W, H);
    nx.globalCompositeOperation = 'lighter';
    // 人口密集区中心（经度, 纬度, 权重强度）
    var HUBS = [[114, 32, 1], [117, 24, .7], [121, 31, .9], [108, 30, .6], [113, 23, .8], [103, 30, .5],
      [10, 50, 1], [2, 48, .85], [-1, 52, .8], [12, 42, .7], [24, 46, .55], [37, 55, .6],
      [-82, 38, .95], [-95, 34, .7], [-120, 36, .75], [-99, 20, .55], [-47, -22, .6], [-60, -34, .4],
      [78, 22, .9], [88, 23, .6], [139, 36, .95], [127, 37, .7], [105, 12, .45], [31, 30, .7], [30, -26, .45],
      [151, -33, .45], [55, 25, .45], [3, 7, .4]];
    for (var i = 0; i < 26000; i++) {
      var px = Math.random() * W, py = Math.random() * H;
      if (ldata[((py | 0) * W + (px | 0)) * 4 + 3] < 128) continue;
      var lon = (px / W) * 360 - 180, la = (0.5 - py / H) * 180;
      var w = 0;
      for (var k = 0; k < HUBS.length; k++) {
        var hb = HUBS[k], dlo = (lon - hb[0]) * Math.cos(la * DEG), dla = la - hb[1];
        var ww = hb[2] * Math.exp(-(dlo * dlo + dla * dla) / 150);
        if (ww > w) w = ww;
      }
      if (Math.random() > w * 0.95) continue;
      var v = 90 + Math.random() * 150;
      var rr = 0.5 + Math.random() * 1.0;
      nx.fillStyle = 'rgb(' + (v | 0) + ',' + (v | 0) + ',' + (v | 0) + ')';
      nx.beginPath(); nx.arc(px, py, rr, 0, 6.2832); nx.fill();
      if (Math.random() < 0.12) { // 大城市周边光晕
        var gr = nx.createRadialGradient(px, py, 0, px, py, 5);
        gr.addColorStop(0, 'rgba(150,150,150,.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        nx.fillStyle = gr; nx.beginPath(); nx.arc(px, py, 5, 0, 6.2832); nx.fill();
      }
    }
    out.night = nc;

    /* --- ③ clouds 无缝云层（512×256） --- */
    var CW = 512, CH = 256, cc = makeCanvas(CW, CH), cx2 = cc.getContext('2d'), cimg = cx2.createImageData(CW, CH), cd = cimg.data;
    function cloudAt(x, y) {
      var a = fbm(x, y, 4), b = fbm(x - CW, y, 4);
      return a * (1 - x / CW) + b * (x / CW);
    }
    for (var cy = 0; cy < CH; cy++) {
      var clat = (0.5 - (cy + 0.5) / CH);
      var band = 0.72 + 0.28 * Math.cos(clat * Math.PI * 5.0) * Math.cos(clat * Math.PI * 1.2);
      for (var cx3 = 0; cx3 < CW; cx3++) {
        var n = cloudAt((cx3 / CW) * 14, (cy / CH) * 9);
        var n2 = cloudAt((cx3 / CW) * 46 + 7.3, (cy / CH) * 26 + 3.1);
        var v = Math.max(0, Math.min(1, ((n * 0.72 + n2 * 0.28) * band - 0.43) / 0.27));
        v = v * v * (3 - 2 * v) * 255;
        var co = (cy * CW + cx3) * 4;
        cd[co] = cd[co + 1] = cd[co + 2] = v; cd[co + 3] = 255;
      }
    }
    cx2.putImageData(cimg, 0, 0);
    out.clouds = cc;

    /* --- ④ mask 旗帜/疆域/海岸线（2048×1024，R/G/B 三通道叠加） --- */
    var mc = makeCanvas(2048, 1024), mx = mc.getContext('2d');
    mx.fillStyle = '#000'; mx.fillRect(0, 0, 2048, 1024);
    mx.save(); mx.scale(2, 2); mx.globalCompositeOperation = 'lighter';
    mx.fillStyle = '#ff0000'; tracePath(mx, V.china, 1, 1); mx.fill('evenodd');
    mx.lineJoin = 'round'; mx.lineCap = 'round';
    mx.strokeStyle = '#00d000'; mx.lineWidth = 0.62; tracePath(mx, V.lines, 1, 1); mx.stroke();
    mx.strokeStyle = '#0000ff'; mx.lineWidth = 0.55; tracePath(mx, V.land, 1, 1); mx.stroke();
    mx.restore();
    out.mask = mc;

    /* --- ⑤ water 海陆（白=海） --- */
    var wc = makeCanvas(W, H), wx = wc.getContext('2d');
    wx.fillStyle = '#fff'; wx.fillRect(0, 0, W, H);
    wx.fillStyle = '#000'; tracePath(wx, V.land, 1, 1); wx.fill('evenodd');
    out.water = wc;
    return out;
  }

  function uploadTex(source, unit, wrapRepeat) {
    var tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapRepeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /* ---------------- 状态与尺寸 ---------------- */
  var cssW = 460, cssH = 206, ratio = 2, cx = 230, cy = 103, R = 99;
  var fx = fxCanvas.getContext('2d');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var time = 0;
  var mood = map.getAttribute('data-mood') === 'night' ? 1 : 0;
  var started = false;

  function resize() {
    var cw = map.clientWidth || 460, ch = map.clientHeight || 206;
    ratio = Math.min(2.5, Math.max(2, window.devicePixelRatio || 1));
    var W = Math.max(2, Math.round(cw * ratio)), H = Math.max(2, Math.round(ch * ratio));
    if (glCanvas.width !== W || glCanvas.height !== H) { glCanvas.width = W; glCanvas.height = H; }
    if (fxCanvas.width !== W || fxCanvas.height !== H) { fxCanvas.width = W; fxCanvas.height = H; }
    cssW = cw; cssH = ch;
    // 新版布局：容器铺满整块面板 body 作星空背景，地球圆心/半径由 data-cx/cy/r 指定（CSS px）
    var dcx = parseFloat(map.getAttribute('data-cx')), dcy = parseFloat(map.getAttribute('data-cy')), dr = parseFloat(map.getAttribute('data-r'));
    if (isFinite(dcx) && isFinite(dcy) && isFinite(dr)) {
      cx = dcx; cy = dcy; R = dr;
    } else {
      cx = cw * 0.5; cy = ch * 0.5 + 1;
      R = Math.min(ch * 0.5 - 2.5, cw * 0.245);
    }
    gl.viewport(0, 0, W, H);
    gl.uniform2f(U.uRes, W, H);
    gl.uniform2f(U.uCenter, cx * ratio, (cssH - cy) * ratio);
    gl.uniform1f(U.uRadius, R * ratio);
    gl.uniform1f(U.uAx, AX);
    gl.uniform1f(U.uRoll, ROLL);
    if (U.uMood) gl.uniform1f(U.uMood, mood);
    if (U.uHem) gl.uniform1f(U.uHem, HEMI ? 1 : 0);
    if (U.uLimb) gl.uniform1f(U.uLimb, LIMB ? 1 : 0);
    gl.uniform1i(U.uDay, 0); gl.uniform1i(U.uNight, 1); gl.uniform1i(U.uClouds, 2);
    gl.uniform1i(U.uMask, 3); gl.uniform1i(U.uWater, 4);
    _eqFront = null; // 尺寸/位置变化后重算赤道前沿弧
  }

  function spinAt(t) {
    if (LIMB) return SPIN0 + 2.2 * DEG * Math.sin(t * Math.PI * 2 / 42); // 巨星球模式：极缓左右呼吸 ±2.2°，保持中国居中构图
    return SPIN0 + SPIN_W * t;
  }

  /* 把本地球面向量转到视空间并投影到屏幕（返回 css 像素坐标） */
  function toView(local, spin) {
    var v = rotY(local, spin);
    v = rotX(v, AX);
    v = rotZ(v, ROLL);
    return v;
  }
  function projVec(v) { return { x: cx + v[0] * R, y: cy - v[1] * R, z: v[2], r: Math.hypot(v[0], v[1]) }; }

  /* 预计算航线采样点（本地坐标） */
  var oDir = dirOf(ORIGIN.lon, ORIGIN.lat);
  var ROUTES = DESTS.map(function (d, idx) {
    var b = dirOf(d.lon, d.lat), pts = [], N = LIMB ? 64 : 46;
    for (var i = 0; i <= N; i++) {
      var t = i / N;
      var p = slerp(oDir, b, t);
      var elev = 1 + (LIMB ? 0.205 : 0.085) * Math.sin(Math.PI * t);
      pts.push([p[0] * elev, p[1] * elev, p[2] * elev]);
    }
    return { dir: b, pts: pts, off: (idx * 0.137 + 0.05) % 1, sp: 0.085 + (idx % 3) * 0.012 };
  });

  function ringBasis(tiltX, tiltZ) {
    var U0 = [1, 0, 0], V0 = [0, 0, 1];
    U0 = rotZ(rotX(U0, tiltX), tiltZ); V0 = rotZ(rotX(V0, tiltX), tiltZ);
    return [U0, V0];
  }
  var RINGS = [
    { radius: 1.17, basis: ringBasis(21 * DEG, -15 * DEG), color: '120,220,255', alpha: 0.30, w: 1.0, speed: 0.42, phase: 0.6, dot: '190,240,255', dotR: 2.1 },
    { radius: 1.275, basis: ringBasis(29 * DEG, 17 * DEG), color: '255,196,120', alpha: 0.20, w: 0.9, speed: -0.27, phase: 2.4, dot: '255,225,170', dotR: 1.7 }
  ];

  function glowDot(ctx, x, y, r, rgb, a) {
    var g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
    g.addColorStop(0.35, 'rgba(' + rgb + ',' + (a * 0.45) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
  }

  /* ---------------- 半球模式：赤道（地平线）投影 + 底座 ---------------- */
  var _eqFront = null;
  function eqProj(a, k) {
    var v = rotZ(rotX([Math.cos(a) * k, 0, Math.sin(a) * k], AX), ROLL);
    return { x: cx + v[0] * R, y: cy - v[1] * R };
  }
  function eqEllipse(k, N) {
    var pts = [], n = N || 120;
    for (var i = 0; i <= n; i++) pts.push(eqProj(i / n * Math.PI * 2, k));
    return pts;
  }
  // 赤道前沿弧（屏幕下方那半圈），从左到右排序；半球模式下作为“地平线”
  function equatorFront() {
    if (_eqFront) return _eqFront;
    var N = 72, pts = [], i, j;
    for (i = 0; i < N; i++) pts.push(eqProj(i / N * Math.PI * 2, 1));
    var iL = 0, iR = 0;
    for (i = 1; i < N; i++) { if (pts[i].x < pts[iL].x) iL = i; if (pts[i].x > pts[iR].x) iR = i; }
    var f = [], b = [];
    for (j = iL; ; j = (j + 1) % N) { f.push(pts[j]); if (j === iR) break; }
    for (j = iL; ; j = (j - 1 + N) % N) { b.push(pts[j]); if (j === iR) break; }
    var avg = function (arr) { var s = 0; arr.forEach(function (p) { s += p.y; }); return s / arr.length; };
    var front = avg(f) >= avg(b) ? f : b;
    if (front[0].x > front[front.length - 1].x) front.reverse();
    _eqFront = front;
    return front;
  }
  function strokePts(pts, close) {
    fx.beginPath();
    fx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) fx.lineTo(pts[i].x, pts[i].y);
    if (close) fx.closePath();
    fx.stroke();
  }
  function drawHemiBase(t) {
    var rim = eqEllipse(1), fr = equatorFront(), i;
    /* 1) 底座下方冷光晕（椭圆） */
    fx.save();
    fx.translate(cx, cy + R * 0.03); fx.scale(1, 0.32);
    var g = fx.createRadialGradient(0, 0, R * 0.5, 0, 0, R * 1.36);
    g.addColorStop(0, 'rgba(36,104,255,0)');
    g.addColorStop(0.58, 'rgba(56,132,255,.26)');
    g.addColorStop(0.8, 'rgba(92,170,255,.13)');
    g.addColorStop(1, 'rgba(56,132,255,0)');
    fx.fillStyle = g; fx.beginPath(); fx.arc(0, 0, R * 1.36, 0, 6.2832); fx.fill();
    fx.restore();
    /* 2) 外圈刻度环（虚线慢转）+ 细线外环 */
    fx.lineWidth = 1;
    fx.strokeStyle = 'rgba(96,176,255,.36)';
    fx.setLineDash([3, 6]); fx.lineDashOffset = -t * 7;
    strokePts(eqEllipse(1.14), true);
    fx.setLineDash([]);
    fx.strokeStyle = 'rgba(96,176,255,.16)';
    strokePts(eqEllipse(1.26), true);
    /* 3) 赤道基线：全圈淡线 + 前半圈亮光 */
    fx.strokeStyle = 'rgba(110,190,255,.30)'; fx.lineWidth = 1.2;
    strokePts(rim, true);
    fx.save();
    fx.lineCap = 'round'; fx.lineJoin = 'round';
    fx.shadowColor = 'rgba(90,180,255,.95)'; fx.shadowBlur = 12;
    fx.strokeStyle = 'rgba(150,224,255,.82)'; fx.lineWidth = 2.4;
    strokePts(fr, false);
    fx.restore();
    /* 4) 前沿中段白金光芯（中间最亮，两端淡出） */
    var M = fr.length, segs = 6;
    for (i = 0; i < segs; i++) {
      var a0 = Math.floor(M * (0.22 + 0.10 * i)), a1 = Math.min(M - 1, Math.floor(M * (0.22 + 0.10 * (i + 1))));
      var inten = 1 - Math.abs((i + 0.5) / segs - 0.5) * 2;
      fx.strokeStyle = 'rgba(255,246,226,' + (0.25 + 0.6 * inten).toFixed(3) + ')';
      fx.lineWidth = 1.1;
      strokePts(fr.slice(a0, a1 + 1), false);
    }
    /* 5) 沿前沿缓行的两颗光点（金 / 青，带拖尾） */
    var dots = [[0.20, '255,214,140', '255,246,225'], [0.70, '130,220,255', '235,250,255']];
    dots.forEach(function (d) {
      var ph = ((t * 0.055 + d[0]) % 1 + 1) % 1;
      for (var k = 0; k < 7; k++) {
        var q = ph - k * 0.008;
        if (q < 0) break;
        var idx = Math.max(0, Math.min(M - 1, Math.round(q * (M - 1))));
        var p = fr[idx], fade = 1 - k / 7;
        if (k === 0) {
          glowDot(fx, p.x, p.y, 9, d[1], 0.7);
          fx.fillStyle = 'rgba(' + d[2] + ',0.98)';
          fx.beginPath(); fx.arc(p.x, p.y, 2.1, 0, 6.2832); fx.fill();
        } else {
          glowDot(fx, p.x, p.y, 3.2, d[1], 0.34 * fade);
        }
      }
    });
  }

  function drawOverlay(t, spin) {
    fx.setTransform(ratio, 0, 0, ratio, 0, 0);
    fx.clearRect(0, 0, cssW, cssH);
    fx.globalCompositeOperation = 'source-over';

    // 半球模式：轨道环 / 航线 / 原点标记只画在“地平线（赤道前沿弧）以上”，以下交给底座
    if (HEMI) {
      var _fr = equatorFront(), _i;
      fx.save();
      fx.beginPath();
      fx.moveTo(_fr[0].x, _fr[0].y);
      for (_i = 1; _i < _fr.length; _i++) fx.lineTo(_fr[_i].x, _fr[_i].y);
      fx.lineTo(_fr[_fr.length - 1].x, -20);
      fx.lineTo(_fr[0].x, -20);
      fx.closePath();
      fx.clip();
    }

    /* ---- 背景细节：外圈刻度环 + 缓慢旋转弧 + 漂浮星尘 + 偶发流星 ---- */
    // 外圈 HUD 刻度环（缓缓旋转，上下超出画布自然裁切，只在左右背景露出）
    var tickRot = t * 0.032;
    for (var ti = 0; ti < 72; ti++) {
      var ang = ti * (Math.PI * 2 / 72) + tickRot;
      var major = ti % 6 === 0;
      var r1t = R * 1.225, r2t = R * (major ? 1.272 : 1.247);
      var cA = Math.cos(ang), sA = Math.sin(ang);
      fx.strokeStyle = 'rgba(110,200,245,' + (major ? 0.26 : 0.13) + ')';
      fx.lineWidth = major ? 0.9 : 0.7;
      fx.beginPath(); fx.moveTo(cx + cA * r1t, cy + sA * r1t); fx.lineTo(cx + cA * r2t, cy + sA * r2t); fx.stroke();
    }
    // 左右两段慢转 HUD 弧
    [[0, '110,210,255', 0.22, 1.0], [Math.PI, '255,200,130', 0.15, 0.9]].forEach(function (aa) {
      var c0 = aa[0] + t * 0.045;
      fx.strokeStyle = 'rgba(' + aa[1] + ',' + aa[2] + ')';
      fx.lineWidth = aa[3];
      fx.beginPath(); fx.arc(cx, cy, R * 1.325, c0 - 0.36, c0 + 0.36); fx.stroke();
    });

    // 漂浮星尘（只在球体外围，缓慢上浮 + 闪烁）
    function pr(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
    for (var pi = 0; pi < 26; pi++) {
      var pxs = pr(pi + 1.3) * cssW, baseY = pr(pi + 37.7) * cssH;
      var spd = 3 + pr(pi + 71.1) * 7;
      var py = ((baseY - t * spd) % cssH + cssH) % cssH;
      var px = pxs + Math.sin(t * 0.35 + pr(pi + 91.3) * 6.28) * 4;
      if (Math.hypot(px - cx, py - cy) < R * 1.07) continue;
      var twk = Math.max(0, Math.sin(t * (0.6 + pr(pi + 55.5) * 1.5) + pi * 2.3));
      if (twk < 0.12) continue;
      glowDot(fx, px, py, 4 + pr(pi + 23.9) * 3, '150,205,255', 0.18 * twk);
      fx.fillStyle = 'rgba(205,235,255,' + (0.45 * twk).toFixed(3) + ')';
      fx.beginPath(); fx.arc(px, py, 0.6 + pr(pi + 13.3) * 0.7, 0, 6.2832); fx.fill();
    }

    // 偶发流星：左右两侧背景交替划过（路径避开球体）
    var mcycle = 6.4, ml = ((t + 2.1) % mcycle + mcycle) % mcycle;
    var mn = Math.floor((t + 2.1) / mcycle);
    if (ml < 0.85) {
      var mp = ml / 0.85;
      var mr1 = pr(mn * 3.1 + 0.7), mr2 = pr(mn * 5.7 + 1.9), mr3 = pr(mn * 7.3 + 4.2);
      var mleft = (mn % 2) === 0;
      var msx = mleft ? 6 + mr1 * 34 : cssW - 6 - mr1 * 34;
      var msy = 6 + mr2 * 44;
      var mdx = mleft ? 1 : -1, mdy = 0.55 + mr3 * 0.25;
      var mlen = Math.hypot(mdx, mdy); mdx /= mlen; mdy /= mlen;
      var mtravel = 12 + mp * 56;
      var mhx = msx + mdx * mtravel, mhy = msy + mdy * mtravel;
      var mtail = 26 + mr2 * 16;
      var mtx = mhx - mdx * mtail, mty = mhy - mdy * mtail;
      var mfade = Math.sin(Math.PI * Math.min(1, mp * 1.1));
      var mg = fx.createLinearGradient(mtx, mty, mhx, mhy);
      mg.addColorStop(0, 'rgba(160,215,255,0)');
      mg.addColorStop(0.72, 'rgba(190,230,255,' + (0.55 * mfade).toFixed(3) + ')');
      mg.addColorStop(1, 'rgba(255,255,255,' + (0.88 * mfade).toFixed(3) + ')');
      fx.strokeStyle = mg; fx.lineWidth = 1.3; fx.lineCap = 'round';
      fx.beginPath(); fx.moveTo(mtx, mty); fx.lineTo(mhx, mhy); fx.stroke();
      glowDot(fx, mhx, mhy, 5.5, '200,230,255', 0.55 * mfade);
    }

    /* ---- 轨道环 ---- */
    RINGS.forEach(function (rg) {
      var U0 = rg.basis[0], V0 = rg.basis[1];
      var prev = null;
      var N = 150;
      fx.lineWidth = rg.w;
      for (var i = 0; i <= N; i++) {
        var ph = i / N * Math.PI * 2;
        var v = [rg.radius * (Math.cos(ph) * U0[0] + Math.sin(ph) * V0[0]),
                 rg.radius * (Math.cos(ph) * U0[1] + Math.sin(ph) * V0[1]),
                 rg.radius * (Math.cos(ph) * U0[2] + Math.sin(ph) * V0[2])];
        var vis = !(v[2] < 0 && Math.hypot(v[0], v[1]) < 1.0);
        var s = projVec(v);
        if (prev && prev.vis && vis) {
          var col = Math.cos(ph) > 0 ? rg.alpha : rg.alpha * 0.55;
          fx.strokeStyle = 'rgba(' + rg.color + ',' + col.toFixed(3) + ')';
          fx.beginPath(); fx.moveTo(prev.x, prev.y); fx.lineTo(s.x, s.y); fx.stroke();
        }
        prev = { x: s.x, y: s.y, vis: vis };
      }
      // 环上移动的卫星光点
      var phs = rg.phase + t * rg.speed;
      var trials = [phs, phs - 0.06, phs - 0.12, phs - 0.19];
      for (var k = 0; k < trials.length; k++) {
        var a = trials[k];
        var vv = [rg.radius * (Math.cos(a) * U0[0] + Math.sin(a) * V0[0]),
                  rg.radius * (Math.cos(a) * U0[1] + Math.sin(a) * V0[1]),
                  rg.radius * (Math.cos(a) * U0[2] + Math.sin(a) * V0[2])];
        if (vv[2] < 0 && Math.hypot(vv[0], vv[1]) < 1.0) continue;
        var ps = projVec(vv);
        var fade = k === 0 ? 1 : (1 - k / trials.length) * 0.55;
        if (k === 0) {
          glowDot(fx, ps.x, ps.y, rg.dotR * 4.2, rg.dot, 0.55);
          fx.fillStyle = 'rgba(' + rg.dot + ',0.98)';
          fx.beginPath(); fx.arc(ps.x, ps.y, rg.dotR, 0, 6.2832); fx.fill();
        } else {
          glowDot(fx, ps.x, ps.y, rg.dotR * 1.9, rg.dot, 0.30 * fade);
        }
      }
    });

    /* ---- 航线 + 流动光点 ---- */
    fx.lineCap = 'round';
    ROUTES.forEach(function (rt) {
      var N = rt.pts.length - 1;
      var scr = [], visA = [];
      for (var i = 0; i <= N; i++) {
        var v = toView(rt.pts[i], spin);
        var s = projVec(v);
        scr.push(s);
        visA.push(!(v[2] < 0 && Math.hypot(v[0], v[1]) < 1.0));
      }
      // 基础线
      fx.lineWidth = LIMB ? 1.25 : 0.95;
      fx.strokeStyle = LIMB ? 'rgba(150,214,255,0.50)' : 'rgba(255,204,140,0.32)';
      fx.beginPath();
      var pen = false;
      for (var i2 = 0; i2 <= N; i2++) {
        if (!visA[i2]) { pen = false; continue; }
        if (!pen) { fx.moveTo(scr[i2].x, scr[i2].y); pen = true; }
        else fx.lineTo(scr[i2].x, scr[i2].y);
      }
      fx.stroke();
      if (LIMB) {
        // 巨星球模式：航线再叠一层低透明宽描边，做出柔和辉光
        fx.lineWidth = 3.4; fx.strokeStyle = 'rgba(110,196,255,0.13)';
        fx.beginPath(); pen = false;
        for (var i3 = 0; i3 <= N; i3++) {
          if (!visA[i3]) { pen = false; continue; }
          if (!pen) { fx.moveTo(scr[i3].x, scr[i3].y); pen = true; }
          else fx.lineTo(scr[i3].x, scr[i3].y);
        }
        fx.stroke();
      }
      // 流动光点（头部亮点 + 拖尾）
      var tp = (t * rt.sp + rt.off) % 1;
      for (var k = 0; k < 9; k++) {
        var tt = tp - k * 0.015;
        if (tt < 0) break;
        var f = tt * N, i0 = Math.floor(f), fr = f - i0;
        var i1 = Math.min(N, i0 + 1);
        if (!visA[i0] && !visA[i1]) continue;
        var x = scr[i0].x + (scr[i1].x - scr[i0].x) * fr;
        var y = scr[i0].y + (scr[i1].y - scr[i0].y) * fr;
        var a = 1 - k / 9;
        if (k === 0) {
          if (LIMB) {
            glowDot(fx, x, y, 8.5, '190,236,255', 0.75);
            fx.fillStyle = 'rgba(244,251,255,0.98)';
            fx.beginPath(); fx.arc(x, y, 1.9, 0, 6.2832); fx.fill();
          } else {
            glowDot(fx, x, y, 7.5, '255,226,170', 0.65);
            fx.fillStyle = 'rgba(255,246,225,0.98)';
            fx.beginPath(); fx.arc(x, y, 1.75, 0, 6.2832); fx.fill();
          }
        } else {
          if (LIMB) glowDot(fx, x, y, 2.8, '160,222,255', 0.36 * a);
          else glowDot(fx, x, y, 2.6, '255,214,150', 0.32 * a);
        }
      }
      // 目的地节点
      var dv = toView(rt.dir, spin);
      if (dv[2] > (LIMB ? -0.04 : 0.02)) {
        var ds = projVec(dv);
        if (LIMB) {
          // 珊瑚红空心圆点 + 外圈呼吸环（对标参考图）
          glowDot(fx, ds.x, ds.y, 9, '255,116,120', 0.45);
          fx.strokeStyle = 'rgba(255,122,124,0.95)'; fx.lineWidth = 1.5;
          fx.beginPath(); fx.arc(ds.x, ds.y, 3.8, 0, 6.2832); fx.stroke();
          fx.fillStyle = 'rgba(255,182,178,0.95)';
          fx.beginPath(); fx.arc(ds.x, ds.y, 1.5, 0, 6.2832); fx.fill();
          for (var q = 0; q < 2; q++) {
            var ph = (t * 0.36 + q * 0.5 + rt.off * 3) % 1;
            var rad = 4.5 + ph * 7.5;
            fx.strokeStyle = 'rgba(255,130,130,' + ((1 - ph) * 0.5).toFixed(3) + ')';
            fx.lineWidth = 0.8;
            fx.beginPath(); fx.arc(ds.x, ds.y, rad, 0, 6.2832); fx.stroke();
          }
        } else {
          glowDot(fx, ds.x, ds.y, 6.5, '255,200,120', 0.42);
          fx.fillStyle = 'rgba(255,228,180,0.96)';
          fx.beginPath(); fx.arc(ds.x, ds.y, 1.35, 0, 6.2832); fx.fill();
          // 呼吸圈
          for (var q = 0; q < 2; q++) {
            var ph = (t * 0.42 + q * 0.5 + rt.off * 3) % 1;
            var rad = 1.8 + ph * 6.5;
            fx.strokeStyle = 'rgba(255,205,140,' + ((1 - ph) * 0.55).toFixed(3) + ')';
            fx.lineWidth = 0.8;
            fx.beginPath(); fx.arc(ds.x, ds.y, rad, 0, 6.2832); fx.stroke();
          }
        }
      }
    });

    /* ---- 柳州原点标记 ---- */
    var ov = toView(oDir, spin);
    if (ov[2] > 0.02) {
      var os = projVec(ov);
      if (LIMB) {
        // 青白亮点 + 扩散脉冲环（对标参考图中心亮点）
        glowDot(fx, os.x, os.y, 20, '150,224,255', 0.75);
        glowDot(fx, os.x, os.y, 8, '255,255,255', 0.85);
        for (var q2 = 0; q2 < 3; q2++) {
          var ph2 = (t * 0.30 + q2 / 3) % 1;
          var rad2 = 5 + ph2 * 15;
          fx.strokeStyle = 'rgba(150,225,255,' + ((1 - ph2) * 0.7).toFixed(3) + ')';
          fx.lineWidth = 1.0;
          fx.beginPath(); fx.arc(os.x, os.y, rad2, 0, 6.2832); fx.stroke();
        }
        fx.fillStyle = 'rgba(255,255,255,1)';
        fx.beginPath(); fx.arc(os.x, os.y, 3.6, 0, 6.2832); fx.fill();
        fx.fillStyle = 'rgba(150,228,255,1)';
        fx.beginPath(); fx.arc(os.x, os.y, 1.8, 0, 6.2832); fx.fill();
      } else {
        glowDot(fx, os.x, os.y, 13, '255,206,130', 0.62);
        for (var q2 = 0; q2 < 3; q2++) {
          var ph2 = (t * 0.36 + q2 / 3) % 1;
          var rad2 = 2.6 + ph2 * 10.5;
          fx.strokeStyle = 'rgba(255,214,150,' + ((1 - ph2) * 0.75).toFixed(3) + ')';
          fx.lineWidth = 1.0;
          fx.beginPath(); fx.arc(os.x, os.y, rad2, 0, 6.2832); fx.stroke();
        }
        fx.fillStyle = 'rgba(255,255,250,1)';
        fx.beginPath(); fx.arc(os.x, os.y, 2.35, 0, 6.2832); fx.fill();
        fx.fillStyle = 'rgba(255,196,104,1)';
        fx.beginPath(); fx.arc(os.x, os.y, 1.25, 0, 6.2832); fx.fill();
      }
    }

    /* ---- 半球底座（仅半球模式）：地平线椭圆 + 刻度环 + 流光 ---- */
    if (HEMI) { fx.restore(); drawHemiBase(t); }
  }

  function render() {
    var spin = spinAt(time);
    gl.uniform1f(U.uTime, time);
    gl.uniform1f(U.uSpin, spin);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    drawOverlay(time, spin);
  }

  var last = 0;
  function frame(now) {
    if (!last) last = now;
    var dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!document.body.classList.contains('paused')) time += dt;
    render();
    window.requestAnimationFrame(frame);
  }

  function start() {
    resize();
    map.classList.add('globe-live');
    render();
    window.addEventListener('resize', resize);
    if (window.ResizeObserver) { try { new ResizeObserver(resize).observe(map); } catch (e) {} }
    if (!reduced) window.requestAnimationFrame(frame);
  }

  try {
    var PT = buildProceduralTextures();
    if (!PT) throw new Error('no vectors');
    uploadTex(PT.day, 0, true);
    uploadTex(PT.night, 1, true);
    uploadTex(PT.clouds, 2, true);
    uploadTex(PT.mask, 3, false);
    uploadTex(PT.water, 4, true);
    start();
  } catch (e) {
    if (window.console) console.warn('[globe-live] fallback', e);
    try { gl.getExtension('WEBGL_lose_context') && gl.getExtension('WEBGL_lose_context').loseContext(); } catch (err) {}
  }
})();
