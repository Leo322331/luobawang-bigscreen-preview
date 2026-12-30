/* ==========================================================================
   螺霸王智能工厂大数据中心 · 蓝底版   4080×600
   纯原生 JS / Canvas / SVG，无外部依赖；天气接口失败自动回退到原图示例值
   ========================================================================== */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var params = new URLSearchParams(location.search);
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var tourVid = $('.tour-map-vid');   // 文旅融合动态导览视频（2026-12-25）

  /* ---------------- 舞台等比缩放（4080×600） ---------------- */
  function fitStage() {
    var s = Math.min(window.innerWidth / 4080, window.innerHeight / 600);
    document.documentElement.style.setProperty('--s', s);
  }
  window.addEventListener('resize', fitStage);
  fitStage();

  /* ---------------- 时钟 ---------------- */
  function p2(n) { return n < 10 ? '0' + n : '' + n; }
  function tickClock() {
    var d = new Date();
    var Y = d.getFullYear(), M = p2(d.getMonth() + 1), D = p2(d.getDate());
    var hh = p2(d.getHours()), mm = p2(d.getMinutes()), ss = p2(d.getSeconds());
    var hdDate = $('#hdDate'), hdTime = $('#hdTime'), cam = $('#camTime'), pv = $('#pvDate');
    if (hdDate) hdDate.textContent = Y + '/' + M + '/' + D;
    if (hdTime) hdTime.textContent = hh + ':' + mm + ':' + ss;
    if (cam) cam.textContent = Y + '-' + M + '-' + D + ' ' + hh + ':' + mm + ':' + ss;
    if (pv) pv.textContent = Y + '/' + M + '/' + D + ' ' + hh + ':' + mm;
  }
  tickClock();
  setInterval(tickClock, 1000);

  /* ---------------- 面板四角托架 ---------------- */
  $$('.panel').forEach(function (p) {
    ['tl', 'tr', 'bl', 'br'].forEach(function (k) {
      var i = document.createElement('i');
      i.className = 'cnr ' + k;
      p.appendChild(i);
    });
  });

  /* ---------------- 数字滚动（仅一次） ---------------- */
  function animateCount(el) {
    var to = parseFloat(el.getAttribute('data-count')) || 0;
    var dec = parseInt(el.getAttribute('data-dec') || '0', 10);
    if (reduced) { el.textContent = to.toFixed(dec); return; }
    var dur = 1600, t0 = 0;
    function step(now) {
      if (!t0) t0 = now;
      var p = Math.min(1, (now - t0) / dur);
      p = 1 - Math.pow(1 - p, 3);
      el.textContent = (to * p).toFixed(dec);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  $$('[data-count]').forEach(animateCount);

  /* ---------------- 进度条 / 排行条 入场 ---------------- */
  function playBars() {
    $$('.qp-fill, .cons-bar i').forEach(function (b) {
      b.style.width = b.getAttribute('data-w') || '0%';
    });
  }
  setTimeout(playBars, 220);

  /* ---------------- SVG 小工具 ---------------- */
  function mkSvg(host, W, H) {
    host.innerHTML = '';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.display = 'block';
    host.appendChild(svg);
    return svg;
  }
  function el(name, attrs) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) n.setAttribute(k, attrs[k]);
    return n;
  }
  function txt(svg, x, y, str, o) {
    o = o || {};
    var t = el('text', {
      x: x, y: y, 'text-anchor': o.anchor || 'start',
      'font-size': o.size || 22, 'font-weight': o.weight || 500,
      fill: o.fill || '#cdd9f2', 'font-family': o.font || "var(--font)"
    });
    t.textContent = str;
    svg.appendChild(t);
    return t;
  }
  /* Catmull-Rom → 三次贝塞尔（经过所有点） */
  function smoothPath(pts, k) {
    k = k == null ? 1 : k;
    if (pts.length < 2) return '';
    var d = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      var c1x = p1[0] + (p2[0] - p0[0]) / 6 * k, c1y = p1[1] + (p2[1] - p0[1]) / 6 * k;
      var c2x = p2[0] - (p3[0] - p1[0]) / 6 * k, c2y = p2[1] - (p3[1] - p1[1]) / 6 * k;
      d += ' C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
    }
    return d;
  }

  /* ==========================================================================
     ② 出厂检测合格率曲线（2026-12-30 按用户要求改为「直线」）
       近 15 天（12/16–12/30）逐日合格率 100% 全线呈现：
       纵轴 0–100%（75/50/25 虚线网格 + 0 基线），100% 处一条水平青绿主线
       （渐变描边 + 辉光 + 下方面积渐变），15 颗逐日光点 + 流动光珠 + 末端呼吸光点
     ========================================================================== */
  var qpCurveEl = null, qpPathLen = 0;
  function drawQpChart() {
    var host = $('#qpChart');
    if (!host) return;
    var W = 1305, H = 330;
    var svg = mkSvg(host, W, H);
    var defs = el('defs', {});
    defs.innerHTML =
      '<linearGradient id="qpArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3fe0b2" stop-opacity=".30"/><stop offset=".6" stop-color="#2bce9f" stop-opacity=".10"/><stop offset="1" stop-color="#2bce9f" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="qpLine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#57ecc4"/><stop offset=".55" stop-color="#39dbb0"/><stop offset="1" stop-color="#69f7cf"/></linearGradient>' +
      '<filter id="qpGlow" x="-10%" y="-40%" width="120%" height="180%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<radialGradient id="qpDotHalo"><stop offset="0" stop-color="#9dffdf" stop-opacity=".75"/><stop offset=".45" stop-color="#39dbb0" stop-opacity=".28"/><stop offset="1" stop-color="#39dbb0" stop-opacity="0"/></radialGradient>';
    svg.appendChild(defs);

    var x0 = 443, x1 = 1262, yb = 266, yt = 88;        // x 轴起止、0% 基线 y、100% 主线 y
    function Y(v) { return yb - (yb - yt) * v / 100; }
    // 横向网格：75 / 50 / 25 虚线 + 0 基线
    [75, 50, 25].forEach(function (v) {
      svg.appendChild(el('line', { x1: x0, y1: Y(v), x2: x1, y2: Y(v), stroke: 'rgba(86,126,220,.5)', 'stroke-width': 1.4, 'stroke-dasharray': '7 7' }));
    });
    svg.appendChild(el('line', { x1: x0, y1: Y(0), x2: x1, y2: Y(0), stroke: 'rgba(86,126,220,.6)', 'stroke-width': 1.4 }));
    // 纵轴刻度 100 / 75 / 50 / 25 / 0（100 用青绿高亮）
    [100, 75, 50, 25, 0].forEach(function (v) {
      txt(svg, 430, Y(v) + 8, String(v), { anchor: 'end', size: 22, weight: v === 100 ? 700 : 500, fill: v === 100 ? '#8fffe0' : '#c9d6f0' });
    });

    // 直线：15 天逐日合格率全部 100%
    var n = 15;
    var xAt = function (i) { return x0 + (x1 - x0) * i / (n - 1); };
    var dLine = 'M' + x0 + ',' + yt + ' H' + x1;
    var dArea = dLine + ' V' + yb + ' H' + x0 + ' Z';
    svg.appendChild(el('path', { d: dArea, fill: 'url(#qpArea)', class: 'qp-area' }));
    qpCurveEl = el('path', { d: dLine, fill: 'none', stroke: 'url(#qpLine)', 'stroke-width': 3.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', filter: 'url(#qpGlow)', class: 'qp-line' });
    svg.appendChild(qpCurveEl);
    try { qpPathLen = qpCurveEl.getTotalLength(); } catch (e) { qpPathLen = 0; }

    // 流动光珠（沿直线从左到右 6.5s 循环）
    var bead = el('circle', { r: 6.2, fill: '#f4fffb', class: 'qp-bead', style: 'filter:drop-shadow(0 0 9px #7effd6)' });
    bead.setAttribute('opacity', '0');
    svg.appendChild(bead);
    qpBead = bead;

    // 15 颗逐日光点（12/16–12/30，每天一个 100% 光点）
    for (var k = 0; k < n; k++) {
      var xx = xAt(k);
      svg.appendChild(el('circle', { cx: xx, cy: yt, r: 12, fill: 'url(#qpDotHalo)', opacity: '.55' }));
      svg.appendChild(el('circle', { cx: xx, cy: yt, r: 4.6, fill: '#eafff8', style: 'filter:drop-shadow(0 0 6px #6effd4)' }));
    }

    // 末端光点（12/30）
    var ex = x1, ey = yt;
    svg.appendChild(el('circle', { cx: ex, cy: ey, r: 30, fill: 'url(#qpDotHalo)' }));
    svg.appendChild(el('circle', { cx: ex, cy: ey, r: 15, fill: 'none', stroke: 'rgba(140,255,220,.7)', 'stroke-width': 1.6, class: 'qp-pulse', style: 'transform-origin:' + ex + 'px ' + ey + 'px' }));
    svg.appendChild(el('circle', { cx: ex, cy: ey, r: 8.5, fill: '#eafff8', style: 'filter:drop-shadow(0 0 8px #6effd4)' }));

    // 横轴日期：12/16、12/18 … 12/30（每两天一个标签）
    for (k = 0; k < n; k += 2) {
      var xx2 = xAt(k);
      var anchor = k === 0 ? 'start' : (k === n - 1 ? 'end' : 'middle');
      txt(svg, xx2, 310, '12/' + (16 + k), { anchor: anchor, size: 22, weight: 500, fill: '#cdd9f2' });
    }
  }
  var qpBead = null, qpBeadPhase = 0;

  /* ==========================================================================
     ③ 光伏：天气 + 当日出力曲线（原图样式：金青相间渐变线 + 13:00 高亮光点）
     ========================================================================== */
  var PV_FALLBACK = {
    temp: 12.1, cond: '降雨', cloud: 100, rain: 0.5, wind: 4.2, pct: 17.2, total: 428.74, hours: 1.2,
    // 与参考图一致的逐时曲线（07:00 – 19:00，值为图内纵坐标 px，越小越高）
    series: [60.5, 60, 61, 64.5, 72.5, 74, 74, 74, 74.5, 75, 71, 51, 18]
  };
  var pvData = JSON.parse(JSON.stringify(PV_FALLBACK));
  var pvState = { source: 'fallback', sunrise: '07:05', sunset: '17:54' };
  var pvCurveEl = null, pvBead = null, pvPathLen = 0, pvBeadPhase = 0;

  // 天气文案 → 图标变体（css/motion-20261225.css 按 .pv-wx-ico[data-wx] 显示并播放对应动效）
  var WX_ICON = { '晴': 'sun', '多云': 'partly', '阴': 'overcast', '雾': 'fog', '雷雨': 'thunder', '降雪': 'snow', '降雨': 'rain' };
  // ?wx=sun|partly|overcast|fog|thunder|snow|rain 预览指定天气图标（不请求网络）；?wx=off 保持示例值（降雨）
  var WX_PREVIEW = { sun: '晴', partly: '多云', overcast: '阴', fog: '雾', thunder: '雷雨', snow: '降雪', rain: '降雨' };
  function applyPvText() {
    var set = function (id, v) { var e = $(id); if (e) e.textContent = v; };
    var wxEl = $('.pv-wx-ico');
    if (wxEl) wxEl.setAttribute('data-wx', WX_ICON[pvData.cond] || 'rain');
    set('#pvTemp', Number(pvData.temp).toFixed(1));
    set('#pvCond', pvData.cond);
    set('#pvCloud', pvData.cloud);
    set('#pvRain', pvData.rain);
    set('#pvWind', Number(pvData.wind).toFixed(1));
    set('#pvPct', Number(pvData.pct).toFixed(1));
    set('#pvTotal', Number(pvData.total).toFixed(2));
    set('#pvHours', pvData.hours);
    var net = $('#pvNet');
    if (net) net.textContent = '已联网';
  }

  function drawPvChart() {
    var host = $('#pvChart');
    if (!host) return;
    var W = 875, H = 180;
    var svg = mkSvg(host, W, H);
    var defs = el('defs', {});
    defs.innerHTML =
      '<linearGradient id="pvLineG" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0" stop-color="#ffc47a"/><stop offset=".06" stop-color="#8fd4ff"/><stop offset=".12" stop-color="#ffc47a"/>' +
      '<stop offset=".25" stop-color="#ffc47a"/><stop offset=".31" stop-color="#8fd4ff"/><stop offset=".36" stop-color="#ffc47a"/>' +
      '<stop offset=".43" stop-color="#8fd4ff"/><stop offset=".49" stop-color="#ffc47a"/><stop offset=".55" stop-color="#8fd4ff"/>' +
      '<stop offset=".62" stop-color="#ffc47a"/><stop offset=".68" stop-color="#8fd4ff"/><stop offset=".74" stop-color="#ffc47a"/>' +
      '<stop offset=".82" stop-color="#8fd4ff"/><stop offset=".9" stop-color="#ffc47a"/><stop offset="1" stop-color="#ffc47a"/></linearGradient>' +
      '<filter id="pvGlow" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<radialGradient id="pvDotHalo"><stop offset="0" stop-color="#ffd98f" stop-opacity=".7"/><stop offset=".5" stop-color="#ffb24e" stop-opacity=".25"/><stop offset="1" stop-color="#ffb24e" stop-opacity="0"/></radialGradient>';
    svg.appendChild(defs);

    var hours = ['07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'];
    var hx = function (i) { return 28 + i * 64.17; };
    var vals = pvData.series || PV_FALLBACK.series;
    var pts = vals.map(function (v, i) { return [hx(i), Math.max(6, Math.min(78, v))]; });
    // 19:00 之后略向上延伸（原图线尾）
    pts.push([hx(12) + 16, pts[12][1] - 9]);
    var dLine = smoothPath(pts, 1);
    var pvLine = el('path', { d: dLine, fill: 'none', stroke: 'url(#pvLineG)', 'stroke-width': 3.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', filter: 'url(#pvGlow)', class: 'pv-line' });
    svg.appendChild(pvLine);
    // 2026-12-25：沿出力曲线流动的光珠（金白光点 + 外圈柔光）
    pvCurveEl = pvLine;
    try { pvPathLen = pvLine.getTotalLength(); } catch (e) { pvPathLen = 0; }
    pvBeadPhase = 0;
    pvBead = el('g', { class: 'pv-bead-g', opacity: '0' });
    pvBead.appendChild(el('circle', { r: 20, fill: 'url(#pvDotHalo)' }));
    pvBead.appendChild(el('circle', { r: 6.4, fill: '#fff7e4', style: 'filter:drop-shadow(0 0 8px #ffd489)' }));
    svg.appendChild(pvBead);

    // 13:00 当前位置
    var cx = hx(6), cy = pts[6][1];
    svg.appendChild(el('line', { x1: cx, y1: 0, x2: cx, y2: cy - 12, stroke: '#8fd4ff', 'stroke-width': 2, 'stroke-dasharray': '7 7', class: 'pv-dash' }));
    svg.appendChild(el('circle', { cx: cx, cy: cy, r: 26, fill: 'url(#pvDotHalo)' }));
    svg.appendChild(el('circle', { cx: cx, cy: cy, r: 16, fill: 'none', stroke: 'rgba(255,205,130,.65)', 'stroke-width': 1.6, class: 'pv-pulse', style: 'transform-origin:' + cx + 'px ' + cy + 'px' }));
    svg.appendChild(el('circle', { cx: cx, cy: cy, r: 6.8, fill: '#ffd07a', style: 'filter:drop-shadow(0 0 6px #ffc266)' }));

    // 小时标签
    hours.forEach(function (h, i) {
      txt(svg, hx(i), 112, h, { anchor: 'middle', size: 19.5, weight: 500, fill: i === 6 ? '#ffd27a' : '#cdd9f2' });
    });
    // 底部文案
    txt(svg, 16, 152, '日出时间: ' + pvState.sunrise, { size: 23, weight: 500, fill: '#e8f1ff' });
    txt(svg, 224, 152, '日落时间: ' + pvState.sunset, { size: 23, weight: 500, fill: '#e8f1ff' });
    var net = txt(svg, 868, 152, '已联网', { anchor: 'end', size: 23, weight: 600, fill: '#eef4ff' });
    net.setAttribute('id', 'pvNet');
  }

  function loadWeather() {
    var wxp = (params.get('wx') || '').toLowerCase();
    if (WX_PREVIEW[wxp]) { pvData.cond = WX_PREVIEW[wxp]; applyPvText(); return; }
    if (wxp === 'off') return;
    if (!window.fetch) return;
    var ctrl = window.AbortController ? new AbortController() : null;
    var to = setTimeout(function () { if (ctrl) ctrl.abort(); }, 4500);
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=24.33&longitude=109.41&current=temperature_2m,precipitation,cloud_cover,wind_speed_10m,weather_code&hourly=shortwave_radiation&daily=sunrise,sunset&timezone=Asia%2FShanghai&forecast_days=1';
    fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (r) { return r.json(); }).then(function (j) {
      clearTimeout(to);
      if (!j || !j.current) return;
      var c = j.current;
      pvData.temp = c.temperature_2m != null ? c.temperature_2m : pvData.temp;
      pvData.cloud = c.cloud_cover != null ? Math.round(c.cloud_cover) : pvData.cloud;
      pvData.rain = c.precipitation != null ? c.precipitation : pvData.rain;
      pvData.wind = c.wind_speed_10m != null ? c.wind_speed_10m : pvData.wind;
      var wc = Number(c.weather_code);
      pvData.cond = wc === 0 ? '晴' : (wc <= 2 ? '多云' : (wc === 3 ? '阴' : (wc === 45 || wc === 48 ? '雾' : (wc >= 95 ? '雷雨' : (wc >= 71 && wc <= 77 ? '降雪' : '降雨')))));
      if (j.daily && j.daily.sunrise && j.daily.sunrise[0]) pvState.sunrise = j.daily.sunrise[0].slice(11, 16);
      if (j.daily && j.daily.sunset && j.daily.sunset[0]) pvState.sunset = j.daily.sunset[0].slice(11, 16);
      if (j.hourly && j.hourly.shortwave_radiation) {
        var rad = j.hourly.shortwave_radiation;
        var nowH = new Date().getHours();
        var s = [];
        for (var i = 0; i < 13; i++) {
          var hv = rad[nowH - 6 + i];
          var pctRad = hv == null ? 0 : Math.max(0, Math.min(100, hv / 9));
          s.push(76 - pctRad / 100 * 62);
        }
        // 当天累计（近似）：各整点辐射求和 × 系数
        var sum = 0, durH = 0;
        for (var d = 0; d < 24; d++) {
          var rv = rad[d];
          if (rv != null && rv > 20) { sum += rv; durH += 1; }
        }
        pvData.pct = Math.max(0, Math.min(100, +(sum / 9 / 100).toFixed(1)));
        pvData.hours = +(durH * 0.1).toFixed(1);
        pvData.series = s;
        pvState.source = 'live';
      }
      applyPvText();
      drawPvChart();
    }).catch(function () { clearTimeout(to); /* 保持示例值 */ });
  }

  /* ==========================================================================
     中区主视觉：常驻动效层（Canvas 叠加，不改原图 hero-blue.png）
       ① 沿碗沿流动的金色光弧 ×2（反向 20s / 28s）
       ② 碗心升起的淡热气（8–14s 缓慢上升消散）
       ③ 金尘：带景深，绕碗缓慢旋升（38 颗）
       ④ 碗面斜向高光扫过（每 9s 一次，只扫碗内）
       ⑤ 碗底暖光呼吸（7s）
     颜色跟主视觉一致（金橙为主，少量冷青与蓝色螺呼应）；空格暂停 / 减少动态效果时冻结
     ========================================================================== */
  var hfx = $('#heroFx'), hctx = null, hParts = [], hSteam = [];
  var HERO = { cx: 557, cy: 287, rx: 384, ry: 171, rot: -4 * Math.PI / 180 };
  function hrnd(a, b) { return a + Math.random() * (b - a); }
  function newWisp(first) {
    var life = hrnd(8.5, 13.5);
    return {
      x: hrnd(300, 810), y: hrnd(212, 252), life: life, age: first ? hrnd(0, life) : 0,
      rise: hrnd(70, 112), sway: hrnd(10, 24), swayT: hrnd(4.5, 7.5), ph: hrnd(0, 6.28), r: hrnd(32, 60)
    };
  }
  function initHeroFx() {
    if (!hfx) return;
    var W = 1160, H = 490;
    hfx.width = W; hfx.height = H;
    hctx = hfx.getContext('2d');
    hParts = []; hSteam = [];
    for (var i = 0; i < 38; i++) {
      var z = hrnd(0.4, 1);
      hParts.push({
        a: hrnd(0, 6.2832), orbR: hrnd(0.84, 1.3), va: hrnd(0.03, 0.075) * (Math.random() < 0.5 ? 1 : -1),
        py: hrnd(-235, 245), rise: hrnd(7, 20) * (0.55 + z * 0.55), z: z, r: 0.55 + z * 1.9,
        ph: hrnd(0, 6.28), tw: hrnd(0.6, 1.6),
        col: Math.random() < 0.1 ? '150,222,255' : (Math.random() < 0.5 ? '255,218,142' : '255,178,92')
      });
    }
    for (var k = 0; k < 16; k++) hSteam.push(newWisp(true));
    if (reduced) drawHeroFx(1.5, 0);
  }
  // 椭圆轨道上的彗尾光弧：head 为最亮端，向后拖出渐隐尾巴
  function heroArc(c, aHead, span, lw, rgb, alpha, kx, ky) {
    var N = 46, rx = HERO.rx * kx, ry = HERO.ry * ky;
    c.save();
    c.translate(HERO.cx, HERO.cy); c.rotate(HERO.rot);
    c.lineCap = 'round';
    for (var pass = 0; pass < 2; pass++) {
      var wide = pass === 0;
      for (var i = 0; i < N; i++) {
        var t0 = i / N, t1 = (i + 1) / N;
        var a0 = aHead - span * (1 - t0), a1 = aHead - span * (1 - t1);
        var al = Math.pow(t0, 2.0) * alpha * (wide ? 0.22 : 1);
        c.strokeStyle = 'rgba(' + rgb + ',' + al.toFixed(3) + ')';
        c.lineWidth = lw * (0.3 + 0.7 * t0) * (wide ? 3.4 : 1);
        c.beginPath(); c.ellipse(0, 0, rx, ry, 0, a0, a1); c.stroke();
      }
    }
    // 光头柔光
    var hx = rx * Math.cos(aHead), hy = ry * Math.sin(aHead);
    var g = c.createRadialGradient(hx, hy, 0, hx, hy, lw * 5.5);
    g.addColorStop(0, 'rgba(' + rgb + ',' + (alpha * 1.15).toFixed(3) + ')');
    g.addColorStop(0.4, 'rgba(' + rgb + ',' + (alpha * 0.45).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(hx, hy, lw * 5.5, 0, 6.2832); c.fill();
    c.restore();
  }
  function drawHeroFx(t, dt) {
    if (!hctx) return;
    var W = hfx.width, H = hfx.height;
    hctx.clearRect(0, 0, W, H);
    hctx.globalCompositeOperation = 'lighter';
    var C = HERO, i;

    /* ⑤ 碗底暖光呼吸 */
    var breath = 0.5 + 0.5 * Math.sin(t * 6.2832 / 7 - 1.2);
    hctx.save();
    hctx.translate(C.cx, C.cy + 34); hctx.scale(1.45, 0.6);
    var bg = hctx.createRadialGradient(0, 0, 30, 0, 0, 430);
    bg.addColorStop(0, 'rgba(255,168,84,' + (0.055 + 0.045 * breath).toFixed(3) + ')');
    bg.addColorStop(0.55, 'rgba(255,140,60,' + (0.02 + 0.02 * breath).toFixed(3) + ')');
    bg.addColorStop(1, 'rgba(255,120,50,0)');
    hctx.fillStyle = bg;
    hctx.beginPath(); hctx.arc(0, 0, 430, 0, 6.2832); hctx.fill();
    hctx.restore();

    /* ② 热气 */
    for (i = 0; i < hSteam.length; i++) {
      var s = hSteam[i];
      if (dt > 0) {
        s.age += dt;
        if (s.age >= s.life) { hSteam[i] = newWisp(false); s = hSteam[i]; }
      }
      var sp = s.age / s.life;
      var sa = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, sp))), 1.25) * 0.1;
      if (sa <= 0.001) continue;
      var sx = s.x + Math.sin(s.age * 6.2832 / s.swayT + s.ph) * s.sway * (0.3 + sp);
      var sy = s.y - sp * s.rise;
      var sr = s.r * (0.55 + 1.25 * sp);
      var sg = hctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
      sg.addColorStop(0, 'rgba(255,230,200,' + sa.toFixed(3) + ')');
      sg.addColorStop(0.45, 'rgba(255,214,170,' + (sa * 0.45).toFixed(3) + ')');
      sg.addColorStop(1, 'rgba(255,200,150,0)');
      hctx.fillStyle = sg;
      hctx.beginPath(); hctx.arc(sx, sy, sr, 0, 6.2832); hctx.fill();
    }

    /* ① 光弧 ×2（反向） */
    var a1 = t * 6.2832 / 20 + 2.2;
    var a2 = -t * 6.2832 / 28 + 0.4;
    heroArc(hctx, a1, 1.3, 4.0, '255,204,120', 0.8, 1.21, 1.25);
    heroArc(hctx, a2, 1.0, 2.8, '255,240,212', 0.5, 0.97, 0.99);

    /* ④ 碗面斜向高光（9s 周期，前 2.8s 扫过） */
    var per = (t % 9), dur = 2.8;
    if (per < dur) {
      var k = per / dur;
      var ease = k * k * (3 - 2 * k);
      var bx = -C.rx * 1.15 + C.rx * 2.3 * ease;
      hctx.save();
      hctx.translate(C.cx, C.cy); hctx.rotate(C.rot);
      hctx.beginPath(); hctx.ellipse(0, 0, C.rx * 0.97, C.ry * 0.97, 0, 0, 6.2832); hctx.clip();
      hctx.rotate(-0.52);
      var lg = hctx.createLinearGradient(bx - 95, 0, bx + 95, 0);
      lg.addColorStop(0, 'rgba(255,236,200,0)');
      lg.addColorStop(0.5, 'rgba(255,236,200,0.11)');
      lg.addColorStop(1, 'rgba(255,236,200,0)');
      hctx.fillStyle = lg;
      hctx.fillRect(bx - 95, -C.ry * 2.2, 190, C.ry * 4.4);
      hctx.restore();
    }

    /* ③ 金尘（景深 + 绕碗旋升） */
    var cr = Math.cos(C.rot), sr2 = Math.sin(C.rot);
    for (i = 0; i < hParts.length; i++) {
      var p = hParts[i];
      if (dt > 0) {
        p.a += p.va * dt;
        p.py -= p.rise * dt;
        if (p.py < -235) { p.py = hrnd(150, 245); p.a = hrnd(0, 6.2832); }
      }
      var ex = C.rx * p.orbR * Math.cos(p.a), ey = C.ry * p.orbR * Math.sin(p.a);
      var px = C.cx + ex * cr - (ey + p.py) * sr2;
      var py = C.cy + ex * sr2 + (ey + p.py) * cr;
      if (px < -20 || px > W + 20 || py < -20 || py > H + 20) continue;
      var depth = 0.45 + 0.55 * p.z;
      var a = (0.24 + 0.52 * (0.5 + 0.5 * Math.sin(t * p.tw + p.ph))) * depth;
      var gr = p.r * (2.8 + 1.3 * p.z);
      var g = hctx.createRadialGradient(px, py, 0, px, py, gr);
      g.addColorStop(0, 'rgba(' + p.col + ',' + (a * 0.95).toFixed(3) + ')');
      g.addColorStop(0.35, 'rgba(' + p.col + ',' + (a * 0.4).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + p.col + ',0)');
      hctx.fillStyle = g;
      hctx.beginPath(); hctx.arc(px, py, gr, 0, 6.2832); hctx.fill();
      hctx.fillStyle = 'rgba(255,250,235,' + (a * 0.85).toFixed(3) + ')';
      hctx.beginPath(); hctx.arc(px, py, p.r * 0.55, 0, 6.2832); hctx.fill();
    }
    hctx.globalCompositeOperation = 'source-over';
  }

  /* ==========================================================================
     中区主视觉 · 品牌主画面 ↔ 螺蛳粉插画 每 60 秒交替（2026-12-30 客户要求）
       - 插画态：assets/hero-blue.png + #heroFx 常驻动效（以上不变）
       - 品牌态：.hero-brand 层（深蓝底 + 金色螺霸王 + 口号 + 三荣誉章 + 底部章节条）
       - 每态 60s 循环：插画（02 一碗粉）→ 品牌主画面（01 品牌）→ 插画…
       - ?heroSec=N 改秒数（测试用）；?hero=brand 从品牌态开始；?hero=bowl 默认插画开始；?hero=off 关闭交替
       - 空格暂停（body.paused）时计时冻结，恢复后接着走；品牌态下 #hbFx 画缓慢上升的金尘
     ========================================================================== */
  var heroEl = $('.hero'), hbEl = $('#heroBrand'), hbBar = $('#hbBar'), hbTabs = $$('.hb-tab');
  var hbfx = $('#hbFx'), hbctx = null, hbParts = [];
  var HERO_DUR = Math.max(3, parseFloat(params.get('heroSec')) || 60) * 1000;
  var heroMode = (params.get('hero') || '').toLowerCase();
  var HERO_ON = heroMode !== 'off';
  var heroIdx = heroMode === 'brand' ? 1 : 0;   // 0 = 螺蛳粉插画  1 = 品牌主画面
  var heroElapsed = 0, heroPrevNow = 0;          // 用真实时间计时（掉帧不拖慢 60s 节奏）

  function hbRnd(a, b) { return a + Math.random() * (b - a); }
  function initHbFx() {
    if (!hbfx) return;
    var W = 1160, H = 490;
    hbfx.width = W; hbfx.height = H;
    hbctx = hbfx.getContext('2d');
    hbParts = [];
    for (var i = 0; i < 40; i++) {
      var z = hbRnd(0.35, 1);
      hbParts.push({
        x: hbRnd(60, W - 60), y: hbRnd(0, H),
        vy: hbRnd(5, 13) * (0.5 + z * 0.6),
        sway: hbRnd(10, 30), swf: hbRnd(0.25, 0.6), ph: hbRnd(0, 6.28),
        r: 0.6 + z * 1.9, tw: hbRnd(0.5, 1.4), ph2: hbRnd(0, 6.28),
        col: Math.random() < 0.18 ? '150,222,255' : (Math.random() < 0.5 ? '255,218,142' : '255,178,92')
      });
    }
    if (reduced) drawHbFx(1.5, 0);
  }
  function drawHbFx(t, dt) {
    if (!hbctx) return;
    var W = hbfx.width, H = hbfx.height, i;
    hbctx.clearRect(0, 0, W, H);
    hbctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < hbParts.length; i++) {
      var p = hbParts[i];
      if (dt > 0) {
        p.y -= p.vy * dt;
        if (p.y < -14) { p.y = H + 14; p.x = hbRnd(60, W - 60); }
      }
      var px = p.x + Math.sin(t * p.swf * 6.2832 + p.ph) * p.sway;
      var py = p.y;
      // 上下边缘渐隐，避免颗粒突然出现/消失
      var edge = Math.min(1, Math.min(py + 14, H + 14 - py) / 60);
      var a = (0.16 + 0.42 * (0.5 + 0.5 * Math.sin(t * p.tw + p.ph2))) * edge * (0.45 + 0.55 * p.r);
      var gr = p.r * 3.4;
      var g = hbctx.createRadialGradient(px, py, 0, px, py, gr);
      g.addColorStop(0, 'rgba(' + p.col + ',' + (a * 0.95).toFixed(3) + ')');
      g.addColorStop(0.38, 'rgba(' + p.col + ',' + (a * 0.38).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + p.col + ',0)');
      hbctx.fillStyle = g;
      hbctx.beginPath(); hbctx.arc(px, py, gr, 0, 6.2832); hbctx.fill();
      hbctx.fillStyle = 'rgba(255,250,235,' + (a * 0.8).toFixed(3) + ')';
      hbctx.beginPath(); hbctx.arc(px, py, p.r * 0.5, 0, 6.2832); hbctx.fill();
    }
    hbctx.globalCompositeOperation = 'source-over';
  }
  function applyHeroState() {
    if (!heroEl || !hbEl) return;
    var brand = heroIdx === 1;
    heroEl.classList.toggle('brand-on', brand);
    for (var k = 0; k < hbTabs.length; k++) hbTabs[k].classList.toggle('is-active', k === (brand ? 0 : 1));
  }

  /* ---------------- 主循环 ---------------- */
  var last = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (!last) last = now;
    var dt = Math.min(0.08, (now - last) / 1000);
    if (now - last < 30) return;
    last = now;
    var paused = document.body.classList.contains('paused');
    var t = now / 1000;
    if (!heroPrevNow) heroPrevNow = now;
    if (!paused) {
      /* 中区主视觉：插画 ↔ 品牌主画面 每 HERO_DUR 切换一次；进度条同步 */
      if (HERO_ON && heroEl && hbEl) {
        heroElapsed += Math.min(5000, Math.max(0, now - heroPrevNow));
        if (heroElapsed >= HERO_DUR) {
          heroElapsed %= HERO_DUR;
          heroIdx = (heroIdx + 1) % 2;
          applyHeroState();
        }
        if (hbBar) hbBar.style.transform = 'scaleX(' + Math.min(1, heroElapsed / HERO_DUR).toFixed(4) + ')';
      }
      if (heroIdx === 1) drawHbFx(t, dt);
      drawHeroFx(t, dt);
      if (qpBead && qpCurveEl && qpPathLen) {
        qpBeadPhase = (qpBeadPhase + dt / 6.5) % 1;
        try {
          var pt = qpCurveEl.getPointAtLength(qpBeadPhase * qpPathLen);
          qpBead.setAttribute('cx', pt.x.toFixed(1));
          qpBead.setAttribute('cy', pt.y.toFixed(1));
          qpBead.setAttribute('opacity', (0.35 + 0.65 * Math.sin(Math.PI * qpBeadPhase)).toFixed(2));
        } catch (e) {}
      }
      if (pvBead && pvCurveEl && pvPathLen) {
        pvBeadPhase = (pvBeadPhase + dt / 9) % 1;
        try {
          var pp = pvCurveEl.getPointAtLength(pvBeadPhase * pvPathLen);
          pvBead.setAttribute('transform', 'translate(' + pp.x.toFixed(1) + ' ' + pp.y.toFixed(1) + ')');
          pvBead.setAttribute('opacity', Math.min(1, 1.7 * Math.sin(Math.PI * pvBeadPhase)).toFixed(2));
        } catch (e) {}
      }
    }
    heroPrevNow = now;   // 暂停时也刷新，恢复后不会补跳
  }

  /* ---------------- 工业旅游：三条连接线上叠加流动光段（CSS .ind-flow 负责动画） ---------------- */
  function initIndFlow() {
    $$('.ind-lines svg path').forEach(function (p, i) {
      var c = p.cloneNode(false);
      c.setAttribute('class', 'ind-flow');
      c.setAttribute('stroke', '#d8f4ff');
      c.setAttribute('stroke-width', '3.2');
      c.style.animationDelay = (-(i * 2.2)) + 's';
      p.parentNode.appendChild(c);
    });
  }

  /* ---------------- 文旅导览视频：自动播放 / 跟随空格暂停 / 被拦截时重试 ---------------- */
  /* 2026-12-29 工业旅游 4 张体验卡视频：从左到右逐个播放，播完一张换下一张，第 4 张播完回到第 1 张 */
  var indVids = $$('.ind-photo video');
  var indCur = 0;
  function indPlayCurrent() {
    if (!indVids.length || reduced) return;
    if (document.body.classList.contains('paused')) {
      indVids.forEach(function (v) { try { v.pause(); } catch (e) {} });
      return;
    }
    var cur = indVids[indCur] || indVids[0];
    indVids.forEach(function (o) { if (o !== cur && !o.paused) { try { o.pause(); } catch (e) {} } });
    if (cur.paused) {
      if (cur.ended) { try { cur.currentTime = 0; } catch (e) {} }
      var pi = cur.play(); if (pi && pi.catch) pi.catch(function () {});
    }
  }
  function indNext() {
    if (!indVids.length) return;
    indCur = (indCur + 1) % indVids.length;
    try { indVids[indCur].currentTime = 0; } catch (e) {}
    indPlayCurrent();
  }
  // 2026-12-30 未播放时显示原四张照片封面：视频真正开始播放才给 .ind-photo 加 .is-playing（封面淡出），
  // 暂停 / 播完 / 出错 / 清空时去掉（封面淡入回来）。只认当前张，避免旧视频迟到的 playing 事件误显示。
  function indCover(v, on) {
    var ph = v && v.parentNode;
    if (ph && ph.classList && ph.classList.contains('ind-photo')) ph.classList.toggle('is-playing', !!on);
  }
  indVids.forEach(function (v, i) {
    try { v.loop = false; v.autoplay = false; } catch (e) {}
    v.addEventListener('playing', function () { indCover(v, i === indCur && !v.paused && !v.ended); });
    v.addEventListener('pause', function () { indCover(v, false); });
    v.addEventListener('emptied', function () { indCover(v, false); });
    v.addEventListener('ended', function () { indCover(v, false); if (i === indCur) indNext(); });
    v.addEventListener('error', function () { indCover(v, false); if (i === indCur) setTimeout(function () { if (i === indCur) indNext(); }, 800); });
  });

  function syncTourVid() {
    if (reduced) return;
    indPlayCurrent();
    if (!tourVid) return;
    var isPaused = document.body.classList.contains('paused');
    if (isPaused) { try { tourVid.pause(); } catch (e) {} }
    else if (tourVid.paused) { var pr = tourVid.play(); if (pr && pr.catch) pr.catch(function () {}); }
  }
  function initTourVid() {
    if (!tourVid) {
      if (!reduced) { syncTourVid(); setInterval(syncTourVid, 4000); document.addEventListener('pointerdown', syncTourVid, { passive: true }); }
      return;
    }
    tourVid.muted = true;
    if (reduced) { try { tourVid.pause(); } catch (e) {} return; }
    syncTourVid();
    tourVid.addEventListener('loadeddata', syncTourVid);
    document.addEventListener('pointerdown', syncTourVid, { passive: true });
    setInterval(syncTourVid, 4000);
  }

  /* ---------------- 快捷键：空格暂停 / F 全屏 ---------------- */
  document.addEventListener('keydown', function (e) {
    if (e.code === 'Space') {
      e.preventDefault();
      document.body.classList.toggle('paused');
      syncTourVid();
    } else if (e.key === 'f' || e.key === 'F') {
      if (!document.fullscreenElement) {
        (document.documentElement.requestFullscreen || function () {}).call(document.documentElement);
      } else if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  });

  /* ---------------- 启动 ---------------- */
  function boot() {
    drawQpChart();
    drawPvChart();
    applyPvText();
    loadWeather();
    setInterval(loadWeather, 10 * 60 * 1000);
    initIndFlow();
    initTourVid();
    initHeroFx();
    initHbFx();
    if (!HERO_ON) heroIdx = 0;   // ?hero=off：固定插画，不交替
    applyHeroState();
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
