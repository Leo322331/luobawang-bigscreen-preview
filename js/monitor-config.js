/* ==========================================================================
   车间监控 · 通道配置（蓝底版）
   --------------------------------------------------------------------------
   页面只认这里的流名（CH01…CH04，对应现场 NVR 实际通道）；摄像头 IP / 账号 / 密码只写在 网关\go2rtc.yaml。
   列表显示顺序在 CSS 里按 data-ch 排成原图样式：CAN-04 → CAN-02 → CAN-01 → CAN-03。
   默认 start=2 → CH03「包装车间A线」，与原图高亮行一致。
   ========================================================================== */
window.MONITOR_CONFIG = {
  enabled: true,
  gateway: 'http://127.0.0.1:1984',
  mode: 'auto',                 // auto | webrtc | mjpeg
  remote: 'http://127.0.0.1:8091',
  rotateSeconds: 0,             // 0 = 只由控制屏切换；无人值守可设 30
  /* 柳江入夜 · 屏保：控制屏（含大屏本身命令）无人操作超过 idleSeconds 秒后自动进屏保；
     游客来了在控制屏上点一下（/touch 或 /wake）立即回到大数据页面。
     地址参数：?saver=off 关自动屏保；?saver=30 临时改秒数；?saver=on 直接预览屏保 */
  screensaver: { enabled: false, idleSeconds: 300 },   // 2026-12-29 停用「柳江入夜」待机屏保（不再自动进屏保；控制屏的柳江入夜入口已去掉）
  mjpegIntervalMs: 420,
  start: 2,                     // CH03 包装车间A线

  channels: [
    { ch: 1, code: 'CAN-01', src: 'CH01', main: 'CH01M', label: '米粉生产车间' },
    { ch: 2, code: 'CAN-02', src: 'CH02', main: 'CH02M', label: '配料搅拌车间' },
    { ch: 3, code: 'CAN-03', src: 'CH03', main: 'CH03M', label: '包装车间A线' },
    { ch: 4, code: 'CAN-04', src: 'CH04', main: 'CH04M', label: '熬汤车间' }
  ]
};
