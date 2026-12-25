(() => {
  'use strict';

  const TOTAL_MS = 24000;
  const SCENES = {
    mobile: 0,
    tablet: 6500,
    desktop: 12500,
    tv: 18500
  };

  // DOM
  const deviceShell = document.getElementById('deviceShell');
  const sceneBadge = document.getElementById('sceneBadge');
  const sceneCaption = document.getElementById('sceneCaption');
  const buildPills = document.querySelectorAll('.build-pill');
  const sceneTabs = document.querySelectorAll('.scene-tab');

  const simPowerBtn = document.getElementById('simPowerBtn');
  const simPulseWave = document.getElementById('simPulseWave');
  const simMeta = document.getElementById('simMeta');
  const simStatusText = document.getElementById('simStatusText');
  const simModeBadge = document.getElementById('simModeBadge');
  const simModeLabel = document.getElementById('simModeLabel');
  const simSessionInfo = document.getElementById('simSessionInfo');
  const simTimer = document.getElementById('simTimer');
  const simSpeedDown = document.getElementById('simSpeedDown');
  const simSpeedUp = document.getElementById('simSpeedUp');
  const simChartCard = document.getElementById('simChartCard');
  const simChartPeak = document.getElementById('simChartPeak');
  const simChartArea = document.getElementById('simChartArea');
  const simChartLine = document.getElementById('simChartLine');

  const simEmptyState = document.getElementById('simEmptyState');
  const simServerGroup = document.getElementById('simServerGroup');
  const simPasteBtn = document.getElementById('simPasteBtn');
  const simPingBtn = document.getElementById('simPingBtn');
  const simPasteBanner = document.getElementById('simPasteBanner');
  const simToast = document.getElementById('simToast');
  const serverRows = Array.from(document.querySelectorAll('.server-row'));

  const demoCursor = document.getElementById('demoCursor');
  const demoCursorRipple = document.getElementById('demoCursorRipple');

  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnReplay = document.getElementById('btnReplay');
  const timelineSlider = document.getElementById('timelineSlider');
  const timeCurrent = document.getElementById('timeCurrent');
  const btnSpeed = document.getElementById('btnSpeed');
  const btnMute = document.getElementById('btnMute');

  // Web Audio Synthesizer (no external files)
  const sound = {
    ctx: null,
    muted: true,
    unlocked: false,
    ensure() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
    },
    tap() {
      if (this.muted || !this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(220, t + 0.055);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.065);
    },
    swoosh() {
      if (this.muted || !this.ctx) return;
      const t = this.ctx.currentTime;
      const bufferSize = Math.floor(this.ctx.sampleRate * 0.22);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i += 1) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(320, t);
      filter.frequency.exponentialRampToValueAtTime(1400, t + 0.2);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.05, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(t);
    },
    connectChime() {
      if (this.muted || !this.ctx) return;
      const t = this.ctx.currentTime;
      [523.25, 783.99].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t + idx * 0.07);
        gain.gain.setValueAtTime(0.07, t + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.07 + 0.22);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t + idx * 0.07);
        osc.stop(t + idx * 0.07 + 0.24);
      });
    }
  };

  function unlockAudioOnFirstGesture() {
    if (!sound.unlocked) {
      sound.ensure();
    }
  }
  window.addEventListener('pointerdown', unlockAudioOnFirstGesture, { once: true });
  window.addEventListener('keydown', unlockAudioOnFirstGesture, { once: true });

  // Playback state
  let currentMs = 0;
  let playing = true;
  let speedMult = 1;
  let lastFrameTs = null;
  let lastEventKey = '';

  function triggerCue(key, fn) {
    if (lastEventKey === key) return;
    lastEventKey = key;
    fn();
  }

  function triggerRipple(pressed = true) {
    if (pressed) {
      demoCursor.classList.add('is-pressed');
      setTimeout(() => demoCursor.classList.remove('is-pressed'), 160);
    }
    demoCursorRipple.classList.remove('animate');
    void demoCursorRipple.offsetWidth;
    demoCursorRipple.classList.add('animate');
  }

  function getTargetCoords(el) {
    if (!el) return { x: 174, y: 300 };
    const shellRect = deviceShell.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    return {
      x: elRect.left - shellRect.left + elRect.width * 0.5,
      y: elRect.top - shellRect.top + elRect.height * 0.5
    };
  }

  function formatMmSs(ms) {
    const sec = Math.floor(ms / 1000);
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function formatTimer(sec) {
    const h = String(Math.floor(sec / 3600)).padStart(2, '0');
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  function renderChart(ms) {
    const points = [];
    const n = 20;
    const phase = ms / 450;
    for (let i = 0; i <= n; i += 1) {
      const x = (i / n) * 240;
      const wave = Math.sin(i * 0.55 + phase) * 8 + Math.cos(i * 0.32 - phase * 0.6) * 5;
      const y = Math.max(8, Math.min(48, 28 - wave));
      points.push([x.toFixed(1), y.toFixed(1)]);
    }
    const lineD = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(' ');
    const areaD = `${lineD} L240,54 L0,54 Z`;
    simChartLine.setAttribute('d', lineD);
    simChartArea.setAttribute('d', areaD);
  }

  let prevFormMode = 'mobile';
  let prevConnState = 'disconnected';
  let prevSelectedSrv = 'fi';
  let prevTvFocus = '';

  function renderAtTime(ms) {
    const t = Math.max(0, Math.min(TOTAL_MS, ms));
    timelineSlider.value = String(Math.round(t));
    timeCurrent.textContent = formatMmSs(t);

    // 1. Determine Form Factor & 3D Transform
    let formMode = 'mobile';
    let badgeText = 'Mobile APK';
    let activeBuild = 'android';
    let caption = 'Запуск на смартфоне и добавление конфигурации VLESS';
    let transformCss = 'rotateY(0deg) rotateX(0deg)';

    if (t >= 6500 && t < 12500) {
      formMode = 'tablet';
      badgeText = 'Tablet 3D View';
      activeBuild = 'android';
      caption = 'Плавная адаптация под планшет и объемный обзор интерфейса';
      if (t < 8800) {
        transformCss = 'rotateY(-14deg) rotateX(6deg)';
      } else if (t < 11000) {
        transformCss = 'rotateY(13deg) rotateX(-4deg)';
      } else {
        transformCss = 'rotateY(0deg) rotateX(0deg)';
      }
    } else if (t >= 12500 && t < 18500) {
      formMode = 'desktop';
      badgeText = 'Windows Desktop';
      activeBuild = 'desktop';
      caption = 'Десктопная версия Windows (.exe и Lite .exe) в режиме TUN + Proxy';
    } else if (t >= 18500) {
      formMode = 'tv';
      badgeText = 'Android TV';
      activeBuild = 'tv';
      caption = 'Адаптация под Android TV и навигация с пульта';
    }

    if (formMode !== prevFormMode) {
      deviceShell.className = `device-shell mode-${formMode}`;
      sound.swoosh();
      prevFormMode = formMode;
    }
    deviceShell.style.transform = transformCss;
    sceneBadge.textContent = badgeText;
    sceneCaption.textContent = caption;

    sceneTabs.forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.scene === formMode);
    });

    buildPills.forEach((pill) => {
      const b = pill.dataset.build;
      const on =
        (formMode === 'mobile' && b === 'android') ||
        (formMode === 'tablet' && b === 'android') ||
        (formMode === 'desktop' && (b === 'desktop' || b === 'lite')) ||
        (formMode === 'tv' && b === 'tv');
      pill.classList.toggle('is-active', on);
    });

    // 2. Server List Visibility & Paste Banner
    const hasServers = t >= 2200;
    simEmptyState.hidden = hasServers;
    simServerGroup.hidden = !hasServers;
    simPasteBanner.hidden = !(t >= 1100 && t < 2300);
    simToast.hidden = !(t >= 2300 && t < 3800);

    // 3. Connection State
    let connState = 'disconnected';
    if (t >= 3700 && t < 5100) {
      connState = 'connecting';
    } else if (t >= 5100) {
      connState = 'connected';
    }

    if (connState !== prevConnState) {
      if (connState === 'connected') {
        simPulseWave.classList.remove('animate');
        void simPulseWave.offsetWidth;
        simPulseWave.classList.add('animate');
        sound.connectChime();
      }
      prevConnState = connState;
    }

    simPowerBtn.dataset.state = connState;
    simMeta.classList.toggle('is-connected', connState === 'connected');
    if (connState === 'disconnected') {
      simStatusText.textContent = 'ОТКЛЮЧЕНО';
      simModeBadge.hidden = false;
      simSessionInfo.hidden = true;
    } else if (connState === 'connecting') {
      simStatusText.textContent = 'ЗАПУСК СЛУЖБ';
      simModeBadge.hidden = false;
      simSessionInfo.hidden = true;
    } else {
      simStatusText.textContent = 'ПОДКЛЮЧЕНО';
      simModeBadge.hidden = formMode === 'mobile';
      simSessionInfo.hidden = false;
    }

    if (formMode === 'desktop') {
      simModeLabel.textContent = 'Режим TUN + Proxy';
    } else {
      simModeLabel.textContent = 'Режим TUN';
    }

    // 4. Selected Server & Pings
    const selectedId = t >= 14500 ? 'de' : 'fi';
    if (selectedId !== prevSelectedSrv) {
      prevSelectedSrv = selectedId;
    }

    serverRows.forEach((row) => {
      const isSel = row.dataset.srv === selectedId;
      row.classList.toggle('is-selected', isSel);
      row.classList.toggle('is-connected-bar', isSel && connState === 'connected');
      const basePing = Number(row.dataset.ping) || 50;
      const jitter = connState === 'connected' ? Math.round(Math.sin(t / 700 + basePing) * 4) : 0;
      row.querySelector('.server-ping').textContent = `${basePing + jitter} мс`;
    });

    // 5. Speed Counters & Chart
    if (connState === 'connected') {
      const connectedSec = Math.max(0, Math.floor((t - 5100) / 1000));
      simTimer.textContent = formatTimer(connectedSec);
      const downMb = (34.2 + Math.sin(t / 520) * 14.2 + Math.cos(t / 290) * 4.1).toFixed(1).replace('.', ',');
      const upMb = (9.6 + Math.cos(t / 610) * 3.4).toFixed(1).replace('.', ',');
      simSpeedDown.textContent = `↓ ${downMb} МБ/с`;
      simSpeedUp.textContent = `↑ ${upMb} МБ/с`;
      simChartPeak.textContent = `${downMb} МБ/с`;
      simChartCard.hidden = formMode === 'mobile';
      renderChart(t);
    } else {
      simChartCard.hidden = true;
    }

    // 6. Android TV D-pad Focus
    let tvFocus = '';
    if (formMode === 'tv') {
      if (t < 20000) tvFocus = 'fi';
      else if (t < 21400) tvFocus = 'de';
      else if (t < 22600) tvFocus = 'nl';
      else tvFocus = 'power';
    }
    if (tvFocus !== prevTvFocus) {
      if (tvFocus) sound.tap();
      prevTvFocus = tvFocus;
    }
    serverRows.forEach((row) => {
      row.classList.toggle('is-tv-focus', tvFocus === row.dataset.srv);
    });
    simPowerBtn.classList.toggle('is-tv-focus', tvFocus === 'power');

    // 7. Touch / Cursor Indicator Position & Click Ripples
    let showCursor = true;
    let targetEl = simPasteBtn;

    if (t < 1200) {
      targetEl = simPasteBtn;
    } else if (t < 3900) {
      targetEl = simPowerBtn;
      if (t >= 1100 && t < 1300) {
        triggerCue('paste-tap', () => {
          triggerRipple(true);
          sound.tap();
        });
      }
    } else if (t < 6500) {
      targetEl = simPowerBtn;
      if (t >= 3700 && t < 3900) {
        triggerCue('connect-tap', () => {
          triggerRipple(true);
          sound.tap();
        });
      }
    } else if (t < 12500) {
      showCursor = false;
    } else if (t < 15800) {
      targetEl = serverRows[1]; // Germany
      if (t >= 14500 && t < 14700) {
        triggerCue('srv-switch-tap', () => {
          triggerRipple(true);
          sound.tap();
        });
      }
    } else if (t < 18500) {
      targetEl = simPingBtn;
      if (t >= 16200 && t < 16400) {
        triggerCue('ping-tap', () => {
          triggerRipple(true);
          sound.tap();
        });
      }
    } else {
      showCursor = false;
    }

    demoCursor.classList.toggle('is-visible', showCursor);
    if (showCursor && targetEl) {
      const pos = getTargetCoords(targetEl);
      demoCursor.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`;
    }
  }

  function tick(ts) {
    if (lastFrameTs === null) lastFrameTs = ts;
    const dt = ts - lastFrameTs;
    lastFrameTs = ts;

    if (playing) {
      currentMs += dt * speedMult;
      if (currentMs >= TOTAL_MS) {
        currentMs = 0;
        lastEventKey = '';
      }
      renderAtTime(currentMs);
    }
    requestAnimationFrame(tick);
  }

  // Controls
  btnPlayPause.addEventListener('click', () => {
    playing = !playing;
    btnPlayPause.textContent = playing ? 'Пауза' : 'Старт';
    sound.tap();
  });

  btnReplay.addEventListener('click', () => {
    currentMs = 0;
    lastEventKey = '';
    playing = true;
    btnPlayPause.textContent = 'Пауза';
    renderAtTime(0);
    sound.tap();
  });

  timelineSlider.addEventListener('input', () => {
    currentMs = Number(timelineSlider.value) || 0;
    lastEventKey = '';
    renderAtTime(currentMs);
  });

  btnSpeed.addEventListener('click', () => {
    speedMult = speedMult === 1 ? 1.5 : 1;
    btnSpeed.textContent = `${speedMult}x`;
    sound.tap();
  });

  btnMute.addEventListener('click', () => {
    sound.ensure();
    sound.muted = !sound.muted;
    btnMute.textContent = sound.muted ? 'Звук: Выкл' : 'Звук: Вкл';
    if (!sound.muted) sound.tap();
  });

  sceneTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.scene;
      if (SCENES[target] !== undefined) {
        currentMs = SCENES[target];
        lastEventKey = '';
        renderAtTime(currentMs);
        sound.tap();
      }
    });
  });

  renderAtTime(0);
  requestAnimationFrame(tick);
})();
