/* ==========================================================================
   螺霸王 · 车间实时监控接入层（10 路 · 单路显示 · 控制屏切换）
   --------------------------------------------------------------------------
   页面只认 go2rtc 里的流名（CH01…CH10），不碰摄像头账号密码。
   优先 WebRTC；失败退 MJPEG 抓图；再失败显示黑屏（不再显示模拟参考画面）。
   调试参数：
     ?monitor=off            关闭实时画面，只留黑屏
     ?monitor=CH05           锁定 5 号通道
     ?monitorMode=webrtc|mjpeg
     ?remote=off             不连 8091 控制服务
     ?remoteHost=http://ip:8091
     ?rotate=30              无控制屏时自动轮巡（秒）
     ?saver=off              关闭「柳江入夜」自动屏保
     ?saver=30               临时把无人操作进入屏保的秒数改成 30
     ?saver=on               直接预览屏保（不连控制屏也能看）
   ========================================================================== */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const CFG = Object.assign({
    enabled: true,
    gateway: 'http://127.0.0.1:1984',
    mode: 'auto',
    remote: 'http://127.0.0.1:8091',
    rotateSeconds: 0,
    mjpegIntervalMs: 420,
    start: 0,
    channels: []
  }, window.MONITOR_CONFIG || {});

  if (params.get('monitor') === 'off') CFG.enabled = false;
  if (params.get('monitorMode')) CFG.mode = params.get('monitorMode');
  if (params.get('gateway')) CFG.gateway = params.get('gateway');
  if (params.get('rotate')) {
    const r = Number(params.get('rotate'));
    if (Number.isFinite(r) && r >= 5) CFG.rotateSeconds = r;
  }

  /* 柳江入夜 · 屏保：控制屏（含大屏本身）无人操作超过 screensaver.idleSeconds 秒后自动进入；
     游客来了在控制屏上点一下（服务端 /touch 或 /wake）立即退出，回到大数据页面。
     ?saver=off 关闭自动屏保；?saver=30 临时改秒数；?saver=on 直接预览 */
  const SAVER = Object.assign({ enabled: true, idleSeconds: 300 }, CFG.screensaver || {});
  const saverParam = params.get('saver');
  if (saverParam === 'off') SAVER.enabled = false;
  else if (saverParam && saverParam !== 'on') {
    const sec = Number(saverParam);
    if (Number.isFinite(sec) && sec >= 5) SAVER.idleSeconds = sec;
  }
  const SAVER_PREVIEW = saverParam === 'on';
  SAVER.enabled = false;   // 2026-12-29 停用「柳江入夜」待机屏保（写死关闭，避免旧配置缓存又触发）

  const GW = String(CFG.gateway || '').replace(/\/+$/, '');
  const REMOTE = String(params.get('remoteHost') || CFG.remote || '').replace(/\/+$/, '');
  const pad = (n) => String(n).padStart(2, '0');

  const channels = (CFG.channels || []).map((c, i) => {
    const ch = Number(c.ch) || (i + 1);
    const src = c.src || ('CH' + pad(ch));
    return {
      ch,
      src,
      main: c.main || (src + 'M'),
      label: c.label || ('通道 ' + ch)
    };
  });
  if (!channels.length) return;

  let active = Math.min(Math.max(Number(CFG.start) || 0, 0), channels.length - 1);
  const lock = params.get('monitor');
  if (lock && lock !== 'off' && lock !== 'on' && lock !== 'auto') {
    const key = lock.toUpperCase().startsWith('CH') ? lock.toUpperCase() : 'CH' + pad(lock);
    const i = channels.findIndex((c) => c.src.toUpperCase() === key);
    if (i >= 0) active = i;
  }

  let online = false;
  let state = 'idle';          // idle | connecting | live | failed
  let runId = 0;
  let cleanup = null;
  let rotateTimer = 0;
  let retryTimer = 0;

  const $ = (id) => document.getElementById(id);
  let panel = null;
  let host = null;
  let video = null;
  let img = null;
  let promoEl = null;
  let promoVideo = null;
  let promoOn = false;
  let saverOn = false;          // 柳江入夜屏保显示中
  let saverManual = false;      // true=控制屏手动放的屏保；false=无人操作自动进入
  let saverPrevPaused = false;
  let controlIdle = null;       // 控制屏距上次触摸的秒数（来自 /poll）
  let lastDesiredKey;           // 上一轮 poll 看到的 desired（判断是否有"新指令"）
  let lastLocalNote = 0;
  let localIdleBase = Date.now();  // 大屏端本地无人操作计时兜底（控制服务离线 / 预览时用）
  function noteBigActivity() { localIdleBase = Date.now(); }
  let pushState = () => {};

  /* ---------------- UI ---------------- */

  function buildChannels() {
    const box = $('camChannels');
    if (!box) return;
    box.innerHTML = '';
    channels.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'cam-ch';
      row.dataset.i = String(i);
      row.dataset.ch = String(c.ch);
      row.innerHTML = '<i></i><b>' + (c.code || ('CAN-' + pad(c.ch))) + '</b><span></span><em></em>';
      row.querySelector('span').textContent = c.label;
      box.appendChild(row);
    });
  }

  function stateText() {
    if (state === 'live') return '直播';
    if (state === 'connecting') return '连接中';
    if (state === 'failed') return '离线';
    return '离线';
  }

  function paint() {
    if (!panel) return;
    const c = channels[active] || channels[0];
    panel.classList.toggle('is-live', state === 'live');
    panel.classList.toggle('is-connecting', state === 'connecting');
    panel.classList.toggle('is-offline', state === 'failed');

    if (host) {
      host.classList.toggle('is-live', state === 'live');
      if (state !== 'live') host.classList.remove('img-mode');
    }

    const st = $('camState');
    if (st) st.textContent = stateText();
    const lb = $('camLabel');
    if (lb) lb.textContent = (c.code ? c.code.replace('CAN-', 'CAM-') : ('CAM-' + pad(c.ch))) + ' · ' + c.label;
    const tag = $('camTag');
    if (tag) tag.textContent = state === 'live' ? 'LIVE' : '暂无画面';
    const off = $('camOff');
    if (off) off.textContent = state === 'connecting' ? '正在连接…' : '离线 · 暂无画面';

    const intro = $('camIntroLabel');
    if (intro) intro.textContent = c.code ? (c.code + ' · ' + c.label) : (c.ch + '号 · ' + c.label);

    document.querySelectorAll('.cam-ch').forEach((row, i) => {
      const on = i === active;
      row.classList.toggle('active', on);
      row.classList.toggle('is-offline', on && state === 'failed');
      const em = row.querySelector('em');
      if (em) {
        em.textContent = on
          ? (state === 'live' ? '播放中...' : state === 'connecting' ? '连接中...' : '离线')
          : '等待中...';
      }
    });
  }

  function setState(kind) {
    state = kind;
    online = kind === 'live';
    clearTimeout(retryTimer);
    retryTimer = 0;
    if (kind === 'failed' && CFG.enabled) {
      retryTimer = setTimeout(() => {
        if (state === 'failed' && CFG.enabled) attach(active);
      }, 12000);
    }
    paint();
  }

  /* ---------------- 播放器 ---------------- */

  function waitFor(fn, ms) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const tick = () => {
        let ok = false;
        try { ok = !!fn(); } catch (e) { ok = false; }
        if (ok) return resolve(true);
        if (Date.now() - t0 > ms) return reject(new Error('等待视频超时'));
        setTimeout(tick, 120);
      };
      tick();
    });
  }

  function stopTransport() {
    if (cleanup) {
      try { cleanup(); } catch (e) {}
      cleanup = null;
    }
    if (video) video.srcObject = null;
    if (img) { img.onload = null; img.onerror = null; img.removeAttribute('src'); }
    if (host) host.classList.remove('is-live', 'img-mode');
  }

  function startWebrtc(src, my) {
    return new Promise((resolve, reject) => {
      const pc = new RTCPeerConnection({ iceServers: [] });
      let closed = false;
      cleanup = () => {
        closed = true;
        try { pc.close(); } catch (e) {}
        if (video) video.srcObject = null;
      };

      const media = new MediaStream();
      pc.ontrack = (ev) => {
        if (closed || my !== runId) return;
        try {
          if (ev.streams && ev.streams[0]) ev.streams[0].getTracks().forEach((t) => media.addTrack(t));
          else if (ev.track) media.addTrack(ev.track);
          video.srcObject = media;
          const p = video.play();
          if (p && p.catch) p.catch(() => {});
        } catch (e) {}
      };
      pc.addTransceiver('video', { direction: 'recvonly' });

      (async () => {
        await pc.setLocalDescription(await pc.createOffer());
        await new Promise((done) => {
          if (pc.iceGatheringState === 'complete') return done();
          const timer = setTimeout(done, 1600);
          pc.addEventListener('icegatheringstatechange', () => {
            if (pc.iceGatheringState === 'complete') { clearTimeout(timer); done(); }
          });
        });
        if (closed || my !== runId) return reject(new Error('已取消'));

        const res = await fetch(GW + '/api/webrtc?src=' + encodeURIComponent(src), {
          method: 'POST',
          body: pc.localDescription.sdp
        });
        if (!res.ok) throw new Error('网关 HTTP ' + res.status);
        const answer = await res.text();
        if (!answer || answer.indexOf('v=') !== 0) throw new Error('网关未返回有效 SDP');
        await pc.setRemoteDescription({ type: 'answer', sdp: answer });
        await waitFor(() => video.readyState >= 2 && video.videoWidth > 0, 8000);
        if (closed || my !== runId) return reject(new Error('已取消'));
        host.classList.add('is-live');
        resolve(true);
      })().catch((e) => {
        if (closed || my !== runId) return reject(e);
        reject(e);
      });
    });
  }

  function startMjpeg(src, my) {
    let stopped = false;
    let first = true;
    let iv = 0;
    let to = 0;

    const fail = (detail) => {
      if (stopped) return;
      stopped = true;
      clearInterval(iv);
      clearTimeout(to);
      cleanup = null;
      if (my === runId) setState('failed');
    };

    cleanup = () => {
      stopped = true;
      clearInterval(iv);
      clearTimeout(to);
      img.onload = null;
      img.onerror = null;
      img.removeAttribute('src');
    };

    const load = () => {
      if (stopped || my !== runId) return;
      img.src = GW + '/api/frame.jpeg?src=' + encodeURIComponent(src) + '&t=' + Date.now();
    };

    img.onload = () => {
      if (stopped || my !== runId) return;
      first = false;
      host.classList.add('is-live', 'img-mode');
      setState('live');
    };
    img.onerror = () => {
      if (stopped || my !== runId) return;
      if (first) fail('抓图无响应');
    };

    iv = setInterval(load, Math.max(250, Number(CFG.mjpegIntervalMs) || 420));
    to = setTimeout(() => { if (!stopped && first) fail('抓图超时'); }, 5000);
    load();
  }

  function attach(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= channels.length) return false;

    active = i;
    clearTimeout(retryTimer);
    retryTimer = 0;
    stopTransport();
    const my = ++runId;
    const c = channels[i];
    armRotate();
    setState('connecting');

    if (!CFG.enabled) { setState('idle'); return true; }
    if (!GW) { setState('failed'); return true; }

    if (CFG.mode === 'mjpeg') { startMjpeg(c.src, my); return true; }

    startWebrtc(c.src, my)
      .then(() => { if (my === runId) setState('live'); })
      .catch((err) => {
        if (my !== runId) return;
        try { if (cleanup) cleanup(); } catch (e) {}
        cleanup = null;
        if (CFG.mode === 'webrtc') { setState('failed'); return; }
        startMjpeg(c.src, my);
      });
    return true;
  }

  function switchTo(index) {
    const i = Number(index);
    if (i === active && state === 'live') return true;
    return attach(i);
  }

  function armRotate() {
    clearInterval(rotateTimer);
    rotateTimer = 0;
    const sec = Number(CFG.rotateSeconds) || 0;
    if (sec >= 5 && channels.length > 1) {
      rotateTimer = setInterval(() => {
        attach((active + 1) % channels.length);
      }, sec * 1000);
    }
  }

  /* ---------------- 宣传片全屏层 ---------------- */

  function hidePromo() {
    if (!promoOn) return;
    promoOn = false;
    if (promoEl) {
      promoEl.classList.remove('show');
      promoEl.setAttribute('aria-hidden', 'true');
    }
    if (promoVideo) {
      try { promoVideo.pause(); } catch (e) {}
      promoVideo.muted = true;
    }
  }

  function fitPromo() {
    if (!promoEl || !promoVideo) return;
    var w = promoVideo.videoWidth || 0;
    var h = promoVideo.videoHeight || 0;
    if (!w || !h) return;
    var ratio = w / h;
    // 宽屏素材铺满大屏；16:9 素材仍用原来的居中画框 + 两侧品牌字
    var wide = ratio > 2.05;
    promoEl.classList.toggle('promo-wide', wide);
    var screen = promoEl.querySelector('.promo-screen');
    if (screen) {
      screen.style.aspectRatio = wide ? '' : (w + ' / ' + h);
    }
  }

  function showPromo() {
    if (!promoEl || !promoVideo || promoOn) return;
    if (!promoVideo.getAttribute('src')) promoVideo.src = 'assets/promo.mp4';
    promoOn = true;
    promoEl.classList.add('show');
    promoEl.removeAttribute('aria-hidden');
    fitPromo();

    // 宣传片期间停掉监控流，省带宽/GPU；返回时再重连
    runId += 1;
    stopTransport();
    clearInterval(rotateTimer);
    rotateTimer = 0;
    setState('idle');

    // 宣传片自带音轨：先尝试带声音播放（部分浏览器会拦自动播放），失败退回静音
    try {
      promoVideo.currentTime = 0;
      promoVideo.muted = false;
      promoVideo.volume = 1;
      const p = promoVideo.play();
      if (p && p.catch) p.catch(() => {
        promoVideo.muted = true;
        const q = promoVideo.play();
        if (q && q.catch) q.catch(() => {});
      });
    } catch (e) {
      try {
        promoVideo.muted = true;
        const q = promoVideo.play();
        if (q && q.catch) q.catch(() => {});
      } catch (e2) {}
    }
  }

  function setPromo(on) {
    if (on) { showPromo(); return; }
    if (!promoOn) return;
    hidePromo();
    attach(active);
  }

  /* ---------------- 柳江入夜 屏保 ---------------- */

  function enterSaver(manual) {
    if (saverOn) { if (manual) saverManual = true; return; }
    if (promoOn) hidePromo();
    runId += 1;
    stopTransport();
    clearInterval(rotateTimer);
    rotateTimer = 0;
    setState('idle');
    saverOn = true;
    saverManual = !!manual;
    // 暂停底下的看板动画，省 GPU；退出时恢复
    saverPrevPaused = document.body.classList.contains('paused');
    try { document.body.classList.add('paused'); } catch (e) {}
    if (window.LBWScreenSaver) window.LBWScreenSaver.show();
    pushState();
  }

  function leaveSaver(resumeAttach) {
    if (!saverOn) return;
    saverOn = false;
    saverManual = false;
    if (window.LBWScreenSaver) window.LBWScreenSaver.hide();
    try { if (!saverPrevPaused) document.body.classList.remove('paused'); } catch (e) {}
    if (resumeAttach !== false) attach(active);
    pushState();
  }

  /* 大屏端直接唤醒：屏保时在大屏电脑上点一下鼠标 / 触摸 / 按任意键 / 明显移动鼠标 → 回到大数据页面，
     同时通知控制服务（/wake）复位无人操作计时，手动屏保也不会马上又被切回去。 */
  let lastBigWake = 0;
  function wakeFromBigScreen(e) {
    if (!saverOn) {
      const n0 = Date.now();
      if (n0 - lastLocalNote > 1500) { lastLocalNote = n0; noteBigActivity(); }
      return false;
    }
    try { if (e) { e.preventDefault(); e.stopPropagation(); } } catch (err) {}
    const n = Date.now();
    if (n - lastBigWake < 800) return true;
    lastBigWake = n;
    noteBigActivity();
    leaveSaver(true);
    if (REMOTE) {
      fetch(REMOTE + '/wake', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: '{}'
      }).catch(() => {});
    }
    return true;
  }
  window.addEventListener('pointerdown', wakeFromBigScreen, { passive: false, capture: true });
  window.addEventListener('touchstart', wakeFromBigScreen, { passive: false, capture: true });
  window.addEventListener('keydown', wakeFromBigScreen, { capture: true });
  window.addEventListener('wheel', wakeFromBigScreen, { passive: true, capture: true });
  let bigMoveX = null, bigMoveY = null;
  window.addEventListener('pointermove', (e) => {
    if (!saverOn) {
      bigMoveX = null;
      const n = Date.now();
      if (n - lastLocalNote > 5000) { lastLocalNote = n; noteBigActivity(); }
      return;
    }
    if (bigMoveX === null) { bigMoveX = e.clientX; bigMoveY = e.clientY; return; }
    if (Math.abs(e.clientX - bigMoveX) + Math.abs(e.clientY - bigMoveY) > 36) {
      bigMoveX = null;
      wakeFromBigScreen(e);
    }
  }, { passive: true, capture: true });

  /* ---------------- 控制屏 8091 ---------------- */

  function setControlState(on) {
    const el = $('camCtrl');
    if (!el) return;
    el.classList.toggle('is-offline', on === false);
    el.classList.toggle('is-unknown', on === null);
    const s = el.querySelector('span');
    if (s) s.textContent = on === null ? '控制屏 检测中' : (on ? '控制屏 在线' : '控制屏 离线');
  }

  function startRemote() {
    if (params.get('remote') === 'off' || !REMOTE) { setControlState(false); return; }
    let since = 0;
    let booted = false;
    let alive = false;
    let fails = 0;

    pushState = () => {
      const c = channels[active] || channels[0];
      fetch(REMOTE + '/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chapter: saverOn ? 'liujiang' : promoOn ? 'promo' : 'workshop',
          cam: active,
          camName: c.label,
          online: online ? 1 : 0,
          mode: saverOn ? 'screensaver' : (promoOn ? 'video' : 'workshop'),
          saver: saverOn ? (saverManual ? 'manual' : 'auto') : ''
        })
      }).catch(() => {});
    };

    const handle = (cmd) => {
      if (!cmd || !cmd.a) return;
      if (cmd.a === 'cam') {
        const i = Number(cmd.v);
        if (Number.isInteger(i) && i !== active) switchTo(i);
      }
    };

    const poll = async () => {
      let delay = 700;
      try {
        const res = await fetch(REMOTE + '/poll?since=' + since, { cache: 'no-store' });
        const data = await res.json();
        if (!alive) { alive = true; console.info('[Monitor] 控制服务已连接'); }
        fails = 0;
        since = data.id || since;
        if (typeof data.controlOnline === 'boolean') setControlState(data.controlOnline);
        controlIdle = (data.controlIdle == null) ? null : Number(data.controlIdle);
        if (controlIdle != null) localIdleBase = Date.now() - controlIdle * 1000;   // 离线时本地计时接着服务端的空闲时长走
        const desired = data.desired;
        const wantSaver = SAVER.enabled && desired === 'screensaver';   // 屏保停用后忽略 screensaver 指令
        const wantVideo = desired === 'video';
        const camD = (desired != null && !wantSaver && !wantVideo) ? Number(desired) : null;
        const camValid = camD != null && Number.isInteger(camD);
        const desiredKey = desired == null ? '' : String(desired);
        const desiredChanged = desiredKey !== lastDesiredKey;
        lastDesiredKey = desiredKey;

        if (wantSaver) {
          // 控制屏手动放的屏保
          if (!saverOn) enterSaver(true);
          else if (!saverManual) saverManual = true;
        } else if (wantVideo) {
          if (saverOn) leaveSaver(false);
          if (!promoOn) showPromo();
        } else {
          if (camValid) {
            const d = camD;
            if (saverOn) {
              // 屏保中只有"新的机位指令"（含控制屏 /wake 把 desired 从 screensaver 改回机位）才退出并切台；
              // 自动屏保时 desired 还是原来的机位数字，不会因为每一轮轮询都退出（靠下面的 controlIdle 复位退出）
              if (desiredChanged) {
                leaveSaver(false);
                if (promoOn) hidePromo();
                attach(d);
              }
            } else if (promoOn) {     // 收回宣传片，回到指定机位（重连一次）
              hidePromo();
              attach(d);
            } else if (d !== active) {
              switchTo(d);
            }
          }
          // 无人操作自动进屏保 / 有人碰了控制屏自动退出
          // 控制服务在线时用服务端的 controlIdle（真实触摸计时）；服务离线 / 预览时用大屏端本地计时兜底
          const idleSec = (controlIdle != null) ? controlIdle : (Date.now() - localIdleBase) / 1000;
          if (!saverOn && !promoOn && SAVER.enabled && idleSec >= SAVER.idleSeconds) {
            enterSaver(false);
          } else if (saverOn && !saverManual && controlIdle != null && controlIdle < Math.min(SAVER.idleSeconds, 5)) {
            leaveSaver(true);
          }
        }
        if (!booted) booted = true;
        else (data.cmds || []).forEach((cmd) => {
          // 有 desired 时以最新目标为准，忽略旧的 cam 指令，避免快速连点造成闪切
          if (data.desired != null && cmd && cmd.a === 'cam') return;
          handle(cmd);
        });
      } catch (e) {
        fails += 1;
        controlIdle = null;
        if (alive && fails === 3) console.info('[Monitor] 控制服务未连接，静默重试');
        if (fails >= 3) setControlState(false);
        alive = false;
        delay = Math.min(5000, 700 * Math.max(1, fails));
      }
      setTimeout(poll, delay);
    };

    setTimeout(poll, 1200);
    pushState();
    setInterval(pushState, 2000);
  }

  /* ---------------- 启动 ---------------- */

  function boot() {
    panel = $('camMain');
    host = $('camLiveHost');
    if (!panel || !host) return;

    host.innerHTML = '<video muted autoplay playsinline preload="auto"></video><img alt="">';
    video = host.querySelector('video');
    img = host.querySelector('img');
    promoEl = $('promo');
    promoVideo = $('promoVideo');
    if (promoVideo) {
      promoVideo.addEventListener('loadedmetadata', fitPromo);
      promoVideo.addEventListener('loadeddata', fitPromo);
    }

    buildChannels();
    paint();
    attach(active);
    startRemote();
    if (SAVER_PREVIEW && SAVER.enabled) enterSaver(true);
    // 本地兜底：控制服务不可用（离线预览 / 服务没开）时，按大屏端本地无人操作计时自动进屏保
    function localAutoCheck() {
      if (saverOn || promoOn || !SAVER.enabled) return;
      if (controlIdle != null) return;              // 服务在线时由 /poll 的 controlIdle 决定
      if ((Date.now() - localIdleBase) / 1000 >= SAVER.idleSeconds) enterSaver(false);
    }
    window.setInterval(localAutoCheck, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.MonitorBridge = {
    channels: channels.map((c) => ({ src: c.src, name: c.label, ch: c.ch, main: c.main })),
    active: () => active,
    online: () => online,
    switchTo,
    reload: () => attach(active),
    stopAll: () => { hidePromo(); runId += 1; stopTransport(); setState('idle'); },
    promo: () => promoOn,
    showPromo,
    hidePromo,
    saver: () => saverOn,
    showSaver: () => enterSaver(true),
    hideSaver: () => leaveSaver(true),
    names: () => channels.map((c) => c.label)
  };
  window.LiveMonitor = window.MonitorBridge;
})();
