/**
 * Yozh VPN — Interactive Prototype Controller, localStorage Persistence, i18n & Theme
 */

(() => {
  const STORAGE_KEY = 'yozh_vpn_state_v1';

  if (window.__TAURI__ || window.__TAURI_INTERNALS__) {
    document.documentElement.dataset.platform = 'pc';
  }

  // =========================================================================
  // Haptic Feedback Hooks (Android / iOS Native Bridge Ready)
  // =========================================================================
  let lastConnectHapticTs = 0;
  function triggerHaptic(type = 'light') {
    if (type === 'success') {
      const now = Date.now();
      if (now - lastConnectHapticTs < 1500) return;
      lastConnectHapticTs = now;
      if (window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.ShadowVpn?.hapticConnect) {
        window.Capacitor.Plugins.ShadowVpn.hapticConnect().catch(() => {});
        return;
      }
      if (navigator.vibrate) navigator.vibrate(18);
      return;
    }
    if (navigator.vibrate) {
      if (type === 'medium') navigator.vibrate(14);
      else navigator.vibrate(8);
    }
  }

  // =========================================================================
  // Clean First-Launch Default State (Zero Mock Data)
  // =========================================================================
  function createDefaultBypassRuProfile() {
    return {
      id: 'prof-bypass-ru',
      name: 'Обход русайтов',
      geositeUpdated: '',
      globalProxy: false,
      order: 'block → direct → proxy',
      fakeDns: false,
      domainStrategy: 'Asis',
      remoteDnsType: 'DoU',
      remoteDnsDomain: '',
      remoteDnsIp: '',
      localDnsType: 'UDP',
      localDnsDomain: 'dns.yandex.ru',
      localDnsIp: '77.88.8.8',
      rules: {
        proxy: '',
        direct: 'domain_suffix:.ru\ndomain_suffix:.xn--p1ai\ndomain_suffix:.su',
        block: ''
      }
    };
  }

  function createDefaultSettings() {
    return {
      language: 'auto', // 'auto' | 'ru' | 'en'
      theme: 'dark',    // 'dark' | 'light'
      showSpeedInNotif: true,
      fontSize: 'normal', // 'normal' | 'large'
      pingMethod: 'TCPing',
      tunnel: {
        fragmentation: false,
        mux: false,
        ipType: 'Auto',
        workMode: 'auto',
        xrayTun: true
      },
      routing: {
        activeProfile: '',
        userAgent: 'chrome-android',
        profiles: [createDefaultBypassRuProfile()]
      },
      perAppProxy: {
        mode: 'off',
        selectedPackages: [],
        apps: []
      },
      inbounds: {
        socksPort: '10808',
        authMode: 'disable',
        user: '',
        password: '',
        httpEnabled: true
      },
      vpn: {
        localDns: true,
        localDnsPort: '10853',
        dnsFromJson: false,
        sniffing: true,
        mode: 'VPN',
        resolveServer: true,
        excludedRoutes: ''
      },
      subscriptions: {
        noDuplicates: true,
        okHttpLegacy: false
      },
      advanced: {
        allowLan: false,
        autoStart: false
      },
      other: {
        beta: false
      },
      logs: {
        coreLevel: 'auto'
      }
    };
  }

  const state = {
    connection: 'disconnected', // 'disconnected' | 'connecting' | 'connected'
    selectedServerId: null,
    activeGroupId: null,
    sessionSeconds: 0,
    connectedAtStr: '—',
    traffic: {
      speedDownMB: 0,
      speedUpMB: 0,
      proxyInBytes: 0,
      proxyOutBytes: 0,
      directInBytes: 0,
      directOutBytes: 0
    },
    sessionLogs: [],
    connectTimeoutId: null,
    connectAttemptId: 0,
    timerIntervalId: null,
    trafficIntervalId: null,
    toastTimeoutId: null,
    bannerTimeoutId: null,
    activeSheet: null,
    testingIds: new Set(),
    spinningGroupIds: new Set(),
    navStack: [],
    serverGroups: [],
    settings: createDefaultSettings()
  };

  function resolveEffectiveLanguage(langSetting) {
    if (langSetting === 'ru') return 'ru';
    if (langSetting === 'en') return 'en';
    const sys = (navigator.languages?.[0] || navigator.language || 'en').toLowerCase();
    return sys.startsWith('ru') ? 'ru' : 'en';
  }

  function tRaw(key) {
    const lang = resolveEffectiveLanguage(state.settings.language);
    const dict = window.YOZH_I18N?.[lang] || window.YOZH_I18N?.ru || {};
    return dict[key];
  }

  function t(key, vars = {}) {
    let str = tRaw(key);
    if (typeof str !== 'string') return key;
    Object.entries(vars).forEach(([k, v]) => {
      str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
    return str;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function addSessionLog(message) {
    const ts = new Date().toTimeString().slice(0, 8);
    state.sessionLogs.push(`[${ts}] [${state.settings.logs.coreLevel}] ${message}`);
    if (state.sessionLogs.length > 200) state.sessionLogs.shift();
  }

  function saveState() {
    try {
      const payload = {
        serverGroups: state.serverGroups,
        selectedServerId: state.selectedServerId,
        settings: state.settings
      };
      const raw = JSON.stringify(payload);
      if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.saveSecureState) {
        window.Capacitor.Plugins.ShadowVpn.saveSecureState({ stateJson: raw }).catch(() => {});
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch (_) {}
        return;
      }
      localStorage.setItem(STORAGE_KEY, raw);
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function applyParsedState(raw) {
    try {
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.serverGroups)) {
        state.serverGroups = parsed.serverGroups;
      }
      if (parsed.selectedServerId) {
        state.selectedServerId = parsed.selectedServerId;
      }
      if (parsed.settings && typeof parsed.settings === 'object') {
        const def = createDefaultSettings();
        state.settings = {
          ...def,
          ...parsed.settings,
          tunnel: { ...def.tunnel, ...(parsed.settings.tunnel || {}) },
          routing: { ...def.routing, ...(parsed.settings.routing || {}) },
          perAppProxy: { ...def.perAppProxy, ...(parsed.settings.perAppProxy || {}) },
          inbounds: { ...def.inbounds, ...(parsed.settings.inbounds || {}) },
          vpn: { ...def.vpn, ...(parsed.settings.vpn || {}) },
          subscriptions: { ...def.subscriptions, ...(parsed.settings.subscriptions || {}) },
          advanced: { ...def.advanced, ...(parsed.settings.advanced || {}) },
          other: { ...def.other, ...(parsed.settings.other || {}) },
          logs: { ...def.logs, ...(parsed.settings.logs || {}) }
        };
        // Normalize legacy Russian values if stored earlier
        if (state.settings.theme === 'Светлая' || state.settings.theme === 'light') state.settings.theme = 'light';
        else state.settings.theme = 'dark';
        if (state.settings.fontSize === 'Большой' || state.settings.fontSize === 'large') state.settings.fontSize = 'large';
        else state.settings.fontSize = 'normal';
        if (state.settings.language !== 'en' && state.settings.language !== 'ru') state.settings.language = 'auto';
        if (!['auto', 'mixed', 'tun', 'proxy'].includes(state.settings.tunnel.workMode)) {
          state.settings.tunnel.workMode = 'auto';
        }
        // Migrate routing: remove legacy bypassRu flag and rename Профиль 1 -> Обход русайтов
        if (state.settings.routing) {
          delete state.settings.routing.bypassRu;
          if (!Array.isArray(state.settings.routing.profiles)) {
            state.settings.routing.profiles = [];
          }
          state.settings.routing.profiles.forEach((p) => {
            if (!p) return;
            const isLegacyFirst = p.name === 'Профиль 1' || p.name === 'Profile 1';
            const directText = String(p.rules?.direct || '');
            const hasRuRule = /(^|[\s:,.])(ru|xn--p1ai)($|[\s,;])/i.test(directText);
            if (isLegacyFirst && (hasRuRule || !directText.trim())) {
              const oldName = p.name;
              p.name = 'Обход русайтов';
              if (!directText.trim()) {
                p.rules = { ...(p.rules || {}), direct: 'domain_suffix:.ru\ndomain_suffix:.xn--p1ai\ndomain_suffix:.su' };
              }
              if (!p.localDnsIp) p.localDnsIp = '77.88.8.8';
              if (!p.localDnsDomain) p.localDnsDomain = 'dns.yandex.ru';
              if (state.settings.routing.activeProfile === oldName) {
                state.settings.routing.activeProfile = 'Обход русайтов';
              }
            } else if (p.name === 'Обход русайтов') {
              if (!directText.includes('.su')) {
                p.rules = { ...(p.rules || {}), direct: (directText ? directText.trim() + '\n' : '') + 'domain_suffix:.su' };
              }
              if (!p.localDnsIp) p.localDnsIp = '77.88.8.8';
            }
          });
          if (state.settings.routing.profiles.length === 0) {
            state.settings.routing.profiles.push(createDefaultBypassRuProfile());
          }
        }
      }
      const allServers = state.serverGroups.flatMap((g) => g.servers);
      if (allServers.length > 0) {
        if (!allServers.some((s) => s.id === state.selectedServerId)) {
          state.selectedServerId = allServers[0].id;
        }
        allServers.forEach((s) => {
          s.ping = null;
        });
      }
      return true;
    } catch (_) {
      // Fallback to clean defaults
      return false;
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) applyParsedState(raw);
    } catch (_) {}
  }

  // =========================================================================
  // DOM References
  // =========================================================================
  const appFrame = document.getElementById('appFrame');
  const mainScreen = document.getElementById('mainScreen');
  const navStackEl = document.getElementById('navStack');
  const topBanner = document.getElementById('topBanner');
  const topBannerText = document.getElementById('topBannerText');

  const btnPower = document.getElementById('btnPower');
  const powerPulseWave = document.getElementById('powerPulseWave');
  const connectionMeta = document.getElementById('connectionMeta');
  const statusText = document.getElementById('statusText');
  const btnMode = document.getElementById('btnMode');
  const modeLabel = document.getElementById('modeLabel');
  const sessionInfo = document.getElementById('sessionInfo');
  const sessionTimer = document.getElementById('sessionTimer');
  const speedDown = document.getElementById('speedDown');
  const speedUp = document.getElementById('speedUp');

  const serverManagementEl = document.querySelector('.server-management');
  const serverActionsRow = document.querySelector('.server-actions');
  const btnTestPingAll = document.getElementById('btnTestPingAll');
  const btnCollapseAll = document.getElementById('btnCollapseAll');
  const collapseAllLabel = document.getElementById('collapseAllLabel');
  const serverGroupsContainer = document.getElementById('serverGroupsContainer');

  const btnSettings = document.getElementById('btnSettings');
  const btnAddServer = document.getElementById('btnAddServer');

  const sheetBackdrop = document.getElementById('sheetBackdrop');
  const sheetAddServer = document.getElementById('sheetAddServer');
  const sheetGroupMenu = document.getElementById('sheetGroupMenu');
  const sheetGroupTitle = document.getElementById('sheetGroupTitle');
  const pinGroupLabel = document.getElementById('pinGroupLabel');
  const toastEl = document.getElementById('toast');

  // =========================================================================
  // 1. Reusable 3D Golden Ring, Theme, Font Scale & Live i18n
  // =========================================================================
  const powerRing = new window.SonicRing3D('#powerRing', { periodMs: 1700 });
  let hasPlayedInitialEntrance = false;

  function applyFontSize(fontSize) {
    const isLarge = fontSize === 'large' || fontSize === 'Большой';
    appFrame.dataset.fontSize = isLarge ? 'Большой' : 'Нормальный';
  }

  function applyTheme(theme) {
    if (theme === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  function getModeLabelText(m) {
    if (m === 'mixed') return t('modeMixed');
    if (m === 'proxy') return t('modeProxy');
    return t('modeTun');
  }

  function syncModeFromSettings() {
    if (isAndroidNative()) {
      btnMode.hidden = true;
      btnMode.style.display = 'none';
      return;
    }
    btnMode.style.display = '';
    const wm = state.settings.tunnel?.workMode || 'auto';
    let displayMode = wm === 'proxy'
      ? 'proxy'
      : (wm === 'tun'
        ? 'tun'
        : (wm === 'mixed'
          ? (state.resolvedMixedMode || 'mixed')
          : (state.resolvedAutoMode || 'tun')));
    if (state.connection === 'connected' && ['tun', 'proxy', 'mixed'].includes(state.activeMode)) {
      displayMode = state.activeMode;
    }
    modeLabel.textContent = getModeLabelText(displayMode);

    if ((wm === 'auto' || wm === 'mixed') && state.connection === 'disconnected' && isTauriEnv()) {
      tauriInvoke('vpn_resolve_mode', { workMode: wm })
        .then((resolved) => {
          if (['tun', 'proxy', 'mixed'].includes(resolved)) {
            if (wm === 'auto') state.resolvedAutoMode = resolved;
            if (wm === 'mixed') state.resolvedMixedMode = resolved;
            if ((state.settings.tunnel?.workMode || 'auto') === wm && state.connection === 'disconnected') {
              modeLabel.textContent = getModeLabelText(resolved);
            }
          }
        })
        .catch(() => {});
    }
  }

  function applyMainTranslations() {
    document.documentElement.lang = resolveEffectiveLanguage(state.settings.language);
    btnSettings.setAttribute('aria-label', t('ariaSettings'));
    btnAddServer.setAttribute('aria-label', t('ariaAddServer'));

    const pingSpan = btnTestPingAll.querySelector('span');
    if (pingSpan) pingSpan.textContent = t('testPing');

    if (state.connection === 'disconnected') {
      statusText.textContent = t('statusDisconnected');
      btnPower.setAttribute('aria-label', t('ariaConnect'));
    } else if (state.connection === 'connecting') {
      statusText.textContent = t('statusConnecting');
      btnPower.setAttribute('aria-label', t('ariaCancel'));
    } else {
      statusText.textContent = t('statusConnected');
      btnPower.setAttribute('aria-label', t('ariaDisconnect'));
      speedDown.textContent = `↓ ${formatBytesPerSec(state.traffic.speedDownMB * 1024 * 1024)}`;
      speedUp.textContent = `↑ ${formatBytesPerSec(state.traffic.speedUpMB * 1024 * 1024)}`;
    }

    syncModeFromSettings();

    // Translate Add Server Sheet
    document.getElementById('sheetAddTitle').textContent = t('sheetAddTitle');
    const addMap = {
      'add-url': t('sheetAddSub'),
      'paste-clipboard': t('sheetPasteClipboard'),
      'scan-qr': t('sheetScanQr'),
      'manual-config': t('sheetManualInput')
    };
    sheetAddServer.querySelectorAll('.sheet-option').forEach((btn) => {
      const lbl = btn.querySelector('.option-label');
      if (lbl && addMap[btn.dataset.action]) lbl.textContent = addMap[btn.dataset.action];
    });

    // Translate Group Menu Sheet
    const grpMap = {
      'group-settings': t('sheetGroupSettings'),
      'group-routing': t('sheetGroupRouting'),
      'group-ping': t('sheetGroupPing'),
      'group-scan-qr': t('sheetGroupScanQr'),
      'group-delete': t('sheetGroupDelete')
    };
    sheetGroupMenu.querySelectorAll('.sheet-option').forEach((btn) => {
      const lbl = btn.querySelector('.option-label');
      if (lbl && grpMap[btn.dataset.action]) lbl.textContent = grpMap[btn.dataset.action];
    });
    const activeGrp = state.serverGroups.find((g) => g.id === state.activeGroupId);
    sheetGroupTitle.textContent = activeGrp ? activeGrp.title : t('sheetGroupDefault');
    pinGroupLabel.textContent = activeGrp?.pinned ? t('sheetGroupUnpin') : t('sheetGroupPin');

    renderServerGroups();
    syncDesktopTray();
  }

  function rebuildNavStackForLanguage() {
    if (state.navStack.length === 0) return;
    const ids = state.navStack.map((el) => el.dataset.screenId).filter(Boolean);
    popAllScreens();

    if (ids.includes('settings')) {
      const s = window.YozhScreens.createSettingsScreen(screenCtx);
      navStackEl.appendChild(s);
      state.navStack.push(s);
    }
    if (ids.includes('interfaceSettings')) {
      const prev = state.navStack[state.navStack.length - 1];
      if (prev) prev.classList.add('is-under');
      else mainScreen.classList.add('nav-under');
      const iface = window.YozhScreens.createInterfaceSettingsScreen(screenCtx);
      iface.classList.add('is-active');
      navStackEl.appendChild(iface);
      state.navStack.push(iface);
    } else if (state.navStack.length > 0) {
      mainScreen.classList.add('nav-under');
      state.navStack[state.navStack.length - 1].classList.add('is-active');
    }
  }

  // =========================================================================
  // 2. Toast & Top Banner Helpers
  // =========================================================================
  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    clearTimeout(state.toastTimeoutId);
    state.toastTimeoutId = setTimeout(() => {
      toastEl.classList.remove('visible');
    }, 2200);
  }

  function showTopBanner(message) {
    topBannerText.textContent = message;
    topBanner.classList.add('visible');
    clearTimeout(state.bannerTimeoutId);
    state.bannerTimeoutId = setTimeout(() => {
      topBanner.classList.remove('visible');
    }, 3200);
  }

  // =========================================================================
  // 3. iOS UINavigationController Push / Pop Stack + Left-Edge Swipe
  // =========================================================================
  function pushScreen(screenEl) {
    triggerHaptic('light');
    const prevTop = state.navStack[state.navStack.length - 1];
    navStackEl.appendChild(screenEl);
    void screenEl.offsetWidth;

    if (prevTop) {
      prevTop.classList.remove('is-active');
      prevTop.classList.add('is-under');
      prevTop.inert = true;
    } else {
      mainScreen.classList.add('nav-under');
      mainScreen.inert = true;
    }

    screenEl.inert = false;
    screenEl.classList.add('is-active');
    state.navStack.push(screenEl);
  }

  function popScreen() {
    if (state.navStack.length === 0) return;
    triggerHaptic('light');

    const top = state.navStack.pop();
    const prev = state.navStack[state.navStack.length - 1];

    top.classList.remove('is-active');
    top.classList.add('is-popping');
    top.inert = true;
    if (typeof top._cleanup === 'function') {
      try { top._cleanup(); } catch (_) {}
    }

    if (prev) {
      prev.classList.remove('is-under');
      prev.classList.add('is-active');
      prev.inert = false;
    } else {
      mainScreen.classList.remove('nav-under');
      mainScreen.inert = false;
    }

    setTimeout(() => {
      top.remove();
    }, 380);
  }

  function popAllScreens() {
    while (state.navStack.length > 0) {
      const s = state.navStack.pop();
      s.remove();
    }
    mainScreen.classList.remove('nav-under');
    mainScreen.inert = false;
  }

  let edgeSwipeStart = null;
  appFrame.addEventListener('pointerdown', (e) => {
    if (state.navStack.length === 0 || state.activeSheet) return;
    const rect = appFrame.getBoundingClientRect();
    if (e.clientX - rect.left <= 28) {
      edgeSwipeStart = { x: e.clientX, y: e.clientY };
    }
  });

  appFrame.addEventListener('pointermove', (e) => {
    if (!edgeSwipeStart) return;
    const dx = e.clientX - edgeSwipeStart.x;
    const dy = Math.abs(e.clientY - edgeSwipeStart.y);
    if (dx > 64 && dy < 48) {
      edgeSwipeStart = null;
      popScreen();
    }
  });

  appFrame.addEventListener('pointerup', () => { edgeSwipeStart = null; });
  appFrame.addEventListener('pointercancel', () => { edgeSwipeStart = null; });

  // =========================================================================
  // 4. VPN Link Parser & Validation
  // =========================================================================
  function parseVpnLink(rawText) {
    const text = (rawText || '').trim();
    if (!text) return { error: t('toastInvalidLink') };

    if (/^https?:\/\//i.test(text)) {
      try {
        const u = new URL(text);
        if (!u.hostname) return { error: t('toastInvalidLink') };
        return { kind: 'subscription', url: text, name: u.hostname };
      } catch (_) {
        return { error: t('toastInvalidLink') };
      }
    }

    if (/^vmess:\/\//i.test(text)) {
      try {
        const b64 = text.slice(8).trim();
        const jsonStr = decodeURIComponent(escape(atob(b64)));
        const obj = JSON.parse(jsonStr);
        if (!obj.add) return { error: t('toastInvalidLink') };
        const net = (obj.net || 'tcp').toLowerCase();
        const tls = (obj.tls || 'none').toLowerCase();
        return {
          kind: 'server',
          name: obj.ps || obj.add,
          proto: `VMess/${net.toUpperCase()}/${tls === 'tls' ? 'TLS' : 'NONE'}`,
          config: {
            protocol: 'VMess',
            name: obj.ps || obj.add,
            address: obj.add,
            port: String(obj.port || '443'),
            uuid: obj.id || '',
            flow: 'none',
            security: obj.scy || 'auto',
            network: net,
            headerType: obj.type === 'http' ? 'http' : 'none',
            finalMask: '',
            tls: tls === 'tls' ? 'tls' : 'none',
            sni: obj.sni || obj.host || '',
            path: obj.path || '/',
            host: obj.host || '',
            fp: obj.fp || '',
            allowInsecure: false
          }
        };
      } catch (_) {
        return { error: t('toastInvalidLink') };
      }
    }

    const match = text.match(/^(vless|trojan|ss|hy2|hysteria2):\/\/([^#\s]+)(?:#(.*))?$/i);
    if (!match) {
      return { error: t('toastInvalidLink') };
    }

    const scheme = match[1].toLowerCase();
    const body = match[2];
    let fragmentName = '';
    try {
      fragmentName = match[3] ? decodeURIComponent(match[3].trim()) : '';
    } catch (_) {
      fragmentName = match[3] || '';
    }

    const atIdx = body.lastIndexOf('@');
    if (atIdx === -1) return { error: t('toastInvalidLink') };

    const userPart = body.slice(0, atIdx);
    const hostAndQuery = body.slice(atIdx + 1);
    const qIdx = hostAndQuery.indexOf('?');
    const hostPort = qIdx === -1 ? hostAndQuery : hostAndQuery.slice(0, qIdx);
    const queryStr = qIdx === -1 ? '' : hostAndQuery.slice(qIdx + 1);

    const hpMatch = hostPort.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
    if (!hpMatch) return { error: t('toastInvalidLink') };

    const address = hpMatch[1];
    const port = hpMatch[2];
    const params = new URLSearchParams(queryStr);

    const protoMap = {
      vless: 'VLESS',
      trojan: 'Trojan',
      ss: 'ShadowSocks',
      hy2: 'Hysteria',
      hysteria2: 'Hysteria'
    };
    const protocol = protoMap[scheme] || 'VLESS';
    const network = (params.get('type') || params.get('net') || 'tcp').toLowerCase();
    const sec = (params.get('security') || (scheme === 'trojan' || scheme === 'hy2' || scheme === 'hysteria2' ? 'tls' : 'none')).toLowerCase();
    const tls = sec === 'reality' ? 'reality' : sec === 'tls' ? 'tls' : 'none';
    const flow = params.get('flow') || 'none';
    const headerType = params.get('headerType') === 'http' ? 'http' : 'none';
    const name = fragmentName || address;

    return {
      kind: 'server',
      name,
      proto: `${protocol}/${network.toUpperCase()}/${tls === 'none' ? 'NONE' : tls.toUpperCase()}`,
      config: {
        protocol,
        name,
        address,
        port,
        uuid: userPart,
        flow,
        security: sec,
        network,
        headerType,
        finalMask: '',
        tls,
        sni: params.get('sni') || params.get('peer') || '',
        pbk: params.get('pbk') || '',
        sid: params.get('sid') || '',
        fp: params.get('fp') || '',
        path: params.get('path') || '/',
        host: params.get('host') || '',
        serviceName: params.get('serviceName') || '',
        allowInsecure: params.get('allowInsecure') === '1'
      }
    };
  }

  // =========================================================================
  // 5. Server & Subscription Adding / Editing / Deleting Helpers
  // =========================================================================
  function ensureMyServersGroup() {
    let group = state.serverGroups.find((g) => g.id === 'my-servers');
    if (!group) {
      group = {
        id: 'my-servers',
        title: t('myServersDefault'),
        expanded: true,
        pinned: false,
        servers: []
      };
      state.serverGroups.unshift(group);
    }
    return group;
  }

  function detectFlagAsset(name, address = '') {
    const src = `${name || ''} ${address || ''}`.toLowerCase();
    if (/(^|[^a-z])(fi|fin|finland|helsinki|финлянд)/i.test(src) || src.includes('🇫🇮')) return 'assets/flag-fi.svg';
    if (/(^|[^a-z])(de|ger|germany|frankfurt|berlin|герман|франкфурт)/i.test(src) || src.includes('🇩🇪')) return 'assets/flag-de.svg';
    if (/(^|[^a-z])(nl|nld|netherlands|amsterdam|нидерланд|амстердам)/i.test(src) || src.includes('🇳🇱')) return 'assets/flag-nl.svg';
    if (/(^|[^a-z])(se|swe|sweden|stockholm|швец|стокгольм)/i.test(src) || src.includes('🇸🇪')) return 'assets/flag-se.svg';
    return 'assets/flag-fi.svg';
  }

  function addCustomServer({ name, proto, config = null }) {
    const group = ensureMyServersGroup();
    const newSrv = {
      id: `srv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name,
      proto,
      flag: detectFlagAsset(name, config?.address),
      ping: null,
      basePing: 48,
      config: config || {
        protocol: 'VLESS',
        name,
        address: '',
        port: '443',
        uuid: '',
        flow: 'none',
        security: '',
        network: 'tcp',
        headerType: 'none',
        finalMask: '',
        tls: 'none'
      }
    };
    group.expanded = true;
    group.servers.push(newSrv);
    state.selectedServerId = newSrv.id;
    addSessionLog(`Added server: ${name} (${proto})`);
    saveState();
    renderServerGroups();
    showToast(t('toastServerAdded', { name }));
  }

  function updateServer(groupId, serverId, updates) {
    const group = state.serverGroups.find((g) => g.id === groupId);
    const srv = group?.servers.find((s) => s.id === serverId);
    if (!srv) return;
    srv.name = updates.name;
    srv.proto = updates.proto;
    srv.config = updates.config;
    addSessionLog(`Updated server: ${srv.name}`);
    saveState();
    renderServerGroups();
    showToast(t('toastServerSaved', { name: srv.name }));
  }

  function deleteServer(groupId, serverId) {
    const group = state.serverGroups.find((g) => g.id === groupId);
    if (!group) return;
    const target = group.servers.find((s) => s.id === serverId);
    group.servers = group.servers.filter((s) => s.id !== serverId);
    if (group.servers.length === 0) {
      state.serverGroups = state.serverGroups.filter((g) => g.id !== groupId);
    }
    const remaining = state.serverGroups.flatMap((g) => g.servers);
    if (state.selectedServerId === serverId) {
      state.selectedServerId = remaining[0]?.id || null;
      if (state.connection !== 'disconnected' && !state.selectedServerId) {
        setConnectionState('disconnected');
      }
    }
    if (target) addSessionLog(`Deleted server: ${target.name}`);
    saveState();
    renderServerGroups();
    showToast(t('toastServerDeleted'));
  }

  function parseSubscriptionUserinfo(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const out = { upload: 0, download: 0, total: 0, expire: 0 };
    let matched = false;
    raw.split(/[;,\s]+/).forEach((part) => {
      const idx = part.indexOf('=');
      if (idx <= 0) return;
      const k = part.slice(0, idx).trim().toLowerCase();
      const v = Number(part.slice(idx + 1).trim());
      if (!Number.isFinite(v) || v < 0) return;
      if (k === 'upload' || k === 'download' || k === 'total' || k === 'expire') {
        out[k] = v;
        matched = true;
      }
    });
    if (!matched) return null;
    return {
      usedBytes: out.upload + out.download,
      totalBytes: out.total,
      expire: out.expire
    };
  }

  function decodeBase64Utf8(str) {
    const clean = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean.length % 4 === 0 ? clean : clean + '='.repeat(4 - (clean.length % 4));
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  function parseSubscriptionTitle(headers, fallbackName) {
    const rawTitle = headers?.['profile-title'] || headers?.['Profile-Title'] || '';
    if (rawTitle) {
      const tStr = String(rawTitle).trim();
      if (tStr.toLowerCase().startsWith('base64:')) {
        try {
          const decoded = decodeBase64Utf8(tStr.slice(7)).trim();
          if (decoded) return decoded;
        } catch (_) {}
      }
      if (tStr) return tStr;
    }
    const disp = headers?.['content-disposition'] || headers?.['Content-Disposition'] || '';
    const m = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i.exec(disp);
    if (m && m[1]) {
      try {
        return decodeURIComponent(m[1].replace(/["']/g, '').trim()) || fallbackName;
      } catch (_) {
        return m[1].replace(/["']/g, '').trim() || fallbackName;
      }
    }
    return fallbackName;
  }

  function formatSubBytes(bytes) {
    const units = t('subUnits');
    const list = Array.isArray(units) && units.length === 5 ? units : ['B', 'KB', 'MB', 'GB', 'TB'];
    let val = Math.max(0, Number(bytes) || 0);
    let idx = 0;
    while (val >= 1024 && idx < list.length - 1) {
      val /= 1024;
      idx += 1;
    }
    const rounded = val >= 100 || idx === 0 ? Math.round(val) : Number(val.toFixed(1));
    return `${rounded} ${list[idx]}`;
  }

  function formatSubExpire(expireRaw) {
    const num = Number(expireRaw) || 0;
    if (num <= 0) return '';
    const ms = num < 1e12 ? num * 1000 : num;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}.${mm}.${yyyy}`;
  }

  function buildSubMetaText(subInfo) {
    if (!subInfo) return null;
    const parts = [];
    const hasTraffic = Number(subInfo.usedBytes) > 0 || Number(subInfo.totalBytes) > 0;
    if (hasTraffic) {
      const usedStr = formatSubBytes(subInfo.usedBytes || 0);
      const totalStr = Number(subInfo.totalBytes) > 0 ? formatSubBytes(subInfo.totalBytes) : '∞';
      parts.push(`${usedStr} / ${totalStr}`);
    }
    const expStr = formatSubExpire(subInfo.expire);
    if (expStr) {
      parts.push(t('subExpires', { date: expStr }));
    }
    return parts.length > 0 ? parts : null;
  }

  function parseSingBoxOutboundsToServers(outbounds, stamp) {
    const servers = [];
    if (!Array.isArray(outbounds)) return servers;
    const supported = new Set(['vless', 'vmess', 'trojan', 'shadowsocks', 'hysteria2', 'tuic']);
    for (const ob of outbounds) {
      if (!ob || typeof ob !== 'object') continue;
      const type = String(ob.type || '').toLowerCase();
      if (!supported.has(type) || !ob.server || !ob.server_port) continue;
      const protoUpper = type === 'shadowsocks' ? 'Shadowsocks'
        : type === 'hysteria2' ? 'Hysteria2'
          : type === 'vmess' ? 'VMess'
            : type.toUpperCase();
      const net = String(ob.transport?.type || 'tcp').toLowerCase();
      const tlsType = ob.tls?.reality?.enabled ? 'reality' : (ob.tls?.enabled ? 'tls' : 'none');
      const name = String(ob.tag || `${ob.server}:${ob.server_port}`).trim();
      servers.push({
        id: `srv-${stamp}-${servers.length + 1}`,
        name,
        proto: `${protoUpper}/${net.toUpperCase()}/${tlsType.toUpperCase()}`,
        flag: detectFlagAsset(name, ob.server),
        ping: null,
        basePing: 55,
        rawLink: '',
        config: {
          protocol: protoUpper,
          name,
          address: String(ob.server),
          port: String(ob.server_port),
          uuid: String(ob.uuid || ob.password || ''),
          flow: String(ob.flow || 'none'),
          security: String(ob.security || ob.method || ''),
          network: net,
          headerType: 'none',
          wsPath: String(ob.transport?.path || ''),
          wsHost: String(ob.transport?.headers?.Host || ''),
          grpcServiceName: String(ob.transport?.service_name || ''),
          sni: String(ob.tls?.server_name || ''),
          fp: String(ob.tls?.utls?.fingerprint || 'chrome'),
          pbk: String(ob.tls?.reality?.public_key || ''),
          sid: String(ob.tls?.reality?.short_id || ''),
          alpn: Array.isArray(ob.tls?.alpn) ? ob.tls.alpn.join(',') : '',
          allowInsecure: Boolean(ob.tls?.insecure),
          tls: tlsType
        }
      });
    }
    return servers;
  }

  async function fetchAndParseSubscription(rawUrl) {
    const url = sanitizeClipboardLink(rawUrl);
    let payload = null;
    if (isTauriEnv()) {
      payload = await tauriInvoke('fetch_subscription', { url });
    } else if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.fetchSubscription) {
      payload = await window.Capacitor.Plugins.ShadowVpn.fetchSubscription({ url });
    } else {
      const res = await fetch(url, { headers: { Accept: '*/*' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const headers = {};
      ['subscription-userinfo', 'profile-title', 'content-disposition'].forEach((h) => {
        const v = res.headers.get(h);
        if (v) headers[h] = v;
      });
      payload = { headers, body: await res.text() };
    }

    let body = String(payload?.body || '').trim();
    if (!body) throw new Error('Empty response body');

    const servers = [];
    const stamp = Date.now();
    const uriPattern = /^(vless|vmess|trojan|ss|hy2|hysteria2|tuic):\/\//im;

    if (!uriPattern.test(body)) {
      if (body.startsWith('{') || body.startsWith('[')) {
        try {
          const json = JSON.parse(body);
          if (Array.isArray(json)) {
            const joined = json.filter((x) => typeof x === 'string').join('\n');
            if (joined) body = joined;
          } else if (json && Array.isArray(json.outbounds)) {
            servers.push(...parseSingBoxOutboundsToServers(json.outbounds, stamp));
          }
        } catch (_) {}
      }
      if (servers.length === 0 && !uriPattern.test(body)) {
        try {
          const decoded = decodeBase64Utf8(body.replace(/\s+/g, ''));
          if (uriPattern.test(decoded)) {
            body = decoded;
          }
        } catch (_) {}
      }
    }

    if (servers.length === 0) {
      if (/^\s*<(?:!doctype\s+html|html)\b/i.test(body)) {
        throw new Error('Server returned HTML page instead of subscription');
      }
      const lines = body.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = sanitizeClipboardLink(lines[i]);
        if (!line || line.startsWith('#') || line.startsWith('//')) continue;
        if (!/^(vless|vmess|trojan|ss|hy2|hysteria2|tuic):\/\//i.test(line)) continue;
        const parsed = parseVpnLink(line);
        if (parsed.error || parsed.kind !== 'server') continue;
        servers.push({
          id: `srv-${stamp}-${servers.length + 1}`,
          name: parsed.name,
          proto: parsed.proto,
          flag: detectFlagAsset(parsed.name, parsed.config.address),
          ping: null,
          basePing: 55,
          rawLink: line,
          config: parsed.config
        });
      }
    }

    const subInfo = parseSubscriptionUserinfo(
      payload?.headers?.['subscription-userinfo'] || payload?.headers?.['Subscription-Userinfo'] || ''
    );
    const headerTitle = parseSubscriptionTitle(payload?.headers || {}, '');
    return { servers, subInfo, headerTitle };
  }

  async function addSubscriptionGroup({ name, url }) {
    const cleanUrl = sanitizeClipboardLink(url);
    if (!/^https?:\/\//i.test(cleanUrl)) {
      showToast(t('subFetchError'));
      return;
    }

    showToast(t('subRefreshing'));
    try {
      const { servers, subInfo, headerTitle } = await fetchAndParseSubscription(cleanUrl);
      if (servers.length === 0) {
        showToast(t('subEmptyError'));
        return;
      }

      const fallbackHost = (() => {
        try { return new URL(cleanUrl).hostname; } catch (_) { return t('subDefaultName'); }
      })();
      const resolvedTitle = (name && name !== t('subDefaultName') && name !== fallbackHost)
        ? name
        : (headerTitle || name || fallbackHost);

      const existing = state.serverGroups.find((g) => g.url && g.url === cleanUrl);
      if (existing) {
        const prevSelected = existing.servers.find((s) => s.id === state.selectedServerId);
        existing.servers = servers;
        existing.subInfo = subInfo || existing.subInfo || null;
        if (!existing.title || existing.title === fallbackHost) existing.title = resolvedTitle;
        if (prevSelected) {
          const match = servers.find((s) => (s.rawLink && s.rawLink === prevSelected.rawLink) || (s.config?.address === prevSelected.config?.address && s.config?.port === prevSelected.config?.port));
          state.selectedServerId = match ? match.id : servers[0].id;
        }
        addSessionLog(`Updated subscription: ${existing.title} (${servers.length})`);
        saveState();
        renderServerGroups();
        showToast(t('subUpdated', { name: existing.title, count: servers.length }));
        return;
      }

      const subGroup = {
        id: `sub-${Date.now()}`,
        title: resolvedTitle,
        url: cleanUrl,
        isSubscription: true,
        subInfo: subInfo || null,
        expanded: true,
        pinned: false,
        servers
      };
      state.serverGroups.push(subGroup);
      state.selectedServerId = servers[0].id;
      addSessionLog(`Added subscription: ${resolvedTitle} (${servers.length})`);
      saveState();
      renderServerGroups();
      showToast(t('subUpdated', { name: resolvedTitle, count: servers.length }));
    } catch (err) {
      const reason = String(err?.message || err || '').trim();
      addSessionLog(`Subscription fetch error: ${reason}`);
      showToast(reason ? `${t('subFetchError')}: ${reason}` : t('subFetchError'));
    }
  }

  async function refreshSubscriptionGroup(groupId) {
    const group = state.serverGroups.find((g) => g.id === groupId);
    if (!group || !group.url) return;
    showToast(t('subRefreshing'));
    try {
      const { servers, subInfo } = await fetchAndParseSubscription(group.url);
      if (servers.length === 0) {
        showToast(t('subEmptyError'));
        return;
      }
      const prevSelected = group.servers.find((s) => s.id === state.selectedServerId);
      group.servers = servers;
      if (subInfo) group.subInfo = subInfo;
      if (prevSelected) {
        const match = servers.find((s) => (s.rawLink && s.rawLink === prevSelected.rawLink) || (s.config?.address === prevSelected.config?.address && s.config?.port === prevSelected.config?.port));
        state.selectedServerId = match ? match.id : servers[0].id;
      }
      addSessionLog(`Updated subscription: ${group.title} (${servers.length})`);
      saveState();
      renderServerGroups();
      showToast(t('subUpdated', { name: group.title, count: servers.length }));
    } catch (err) {
      const reason = String(err?.message || err || '').trim();
      addSessionLog(`Subscription refresh error: ${reason}`);
      showToast(reason ? `${t('subFetchError')}: ${reason}` : t('subFetchError'));
    }
  }

  function sanitizeClipboardLink(raw) {
    return String(raw || '')
      .replace(/^\uFEFF/, '')
      .replace(/[\u200B-\u200D\r\n]/g, '')
      .replace(/&amp;/gi, '&')
      .trim();
  }

  async function handlePasteFromClipboard() {
    let text = '';
    try {
      if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.readClipboard) {
        const res = await window.Capacitor.Plugins.ShadowVpn.readClipboard();
        text = res?.text || '';
      }
    } catch (_) {}

    if (!text) {
      try {
        if (navigator.clipboard?.readText) {
          text = await navigator.clipboard.readText();
        }
      } catch (_) {
        // Clipboard API may be blocked
      }
    }

    text = sanitizeClipboardLink(text);
    const parsed = parseVpnLink(text);
    if (parsed.error) {
      showToast(parsed.error);
      return;
    }

    if (parsed.kind === 'subscription') {
      addSubscriptionGroup({ name: parsed.name, url: parsed.url });
      return;
    }

    addCustomServer({
      name: parsed.name,
      proto: parsed.proto,
      config: parsed.config,
      rawLink: text
    });
  }

  function resetAllData() {
    localStorage.removeItem(STORAGE_KEY);
    setConnectionState('disconnected');
    state.serverGroups = [];
    state.selectedServerId = null;
    state.activeGroupId = null;
    state.sessionLogs = [];
    state.settings = createDefaultSettings();
    applyTheme(state.settings.theme);
    applyFontSize(state.settings.fontSize);
    popAllScreens();
    applyMainTranslations();
    showToast(t('toastAllReset'));
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx += 1;
    }
    return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
  }

  const screenCtx = {
    get settings() { return state.settings; },
    t,
    tRaw,
    haptic: triggerHaptic,
    save: saveState,
    pushScreen,
    popScreen,
    showToast,
    showTopBanner,
    applyFontSize,
    getEffectiveLanguage: () => resolveEffectiveLanguage(state.settings.language),
    setLanguage: (lang) => {
      state.settings.language = (lang === 'en' || lang === 'ru') ? lang : 'auto';
      saveState();
      applyMainTranslations();
      rebuildNavStackForLanguage();
      triggerHaptic('light');
    },
    setTheme: (theme) => {
      state.settings.theme = theme === 'light' ? 'light' : 'dark';
      applyTheme(state.settings.theme);
      saveState();
      triggerHaptic('light');
    },
    syncCoreMode: (workMode) => {
      if (typeof workMode === 'string') {
        state.settings.tunnel.workMode = workMode;
        state.settings.tunnel.xrayTun = workMode !== 'proxy';
      } else {
        state.settings.tunnel.xrayTun = Boolean(workMode);
        state.settings.tunnel.workMode = workMode ? 'tun' : 'proxy';
      }
      syncModeFromSettings();
      saveState();
    },
    isAndroid: () => isAndroidNative(),
    isConnected: () => state.connection === 'connected',
    getLiveStats: () => {
      const isConn = state.connection === 'connected';
      return {
        startTime: isConn ? state.connectedAtStr : '—',
        duration: isConn ? formatTime(state.sessionSeconds) : '00:00:00',
        speedDown: isConn ? `${state.traffic.speedDownMB.toFixed(1)} MB/s` : '0 B/s',
        speedUp: isConn ? `${state.traffic.speedUpMB.toFixed(1)} MB/s` : '0 B/s',
        proxyIn: isConn ? formatBytes(state.traffic.proxyInBytes) : '0 B',
        proxyOut: isConn ? formatBytes(state.traffic.proxyOutBytes) : '0 B',
        directIn: isConn ? formatBytes(state.traffic.directInBytes) : '0 B',
        directOut: isConn ? formatBytes(state.traffic.directOutBytes) : '0 B'
      };
    },
    getSessionLogs: () => state.sessionLogs,
    getAllServers: () => state.serverGroups.flatMap((g) => g.servers),
    addCustomServer,
    updateServer,
    deleteServer,
    copyServerLink: (srv) => copyTextToClipboard(getServerShareLink(srv)),
    shareServerQr: (srv) => showQrShareModal(srv),
    getActiveQrShareData: () => {
      const selectedSrv = getSelectedServer();
      const selectedGroup = selectedSrv
        ? state.serverGroups.find((g) => g.servers.some((s) => s.id === selectedSrv.id))
        : null;
      if (selectedGroup?.url) {
        return { text: selectedGroup.url, title: selectedGroup.title || t('subDefaultName') };
      }
      const anySubGroup = state.serverGroups.find((g) => Boolean(g.url));
      if (anySubGroup?.url) {
        return { text: anySubGroup.url, title: anySubGroup.title || t('subDefaultName') };
      }
      if (selectedSrv) {
        const link = getServerShareLink(selectedSrv);
        if (link) return { text: link, title: selectedSrv.name || 'Shadow VPN' };
      }
      return null;
    },
    startQrPairingReceiver: async () => {
      if (isTauriEnv()) {
        return await tauriInvoke('qr_pair_start');
      }
      if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.startQrPairing) {
        const res = await window.Capacitor.Plugins.ShadowVpn.startQrPairing();
        return res?.url || '';
      }
      return '';
    },
    stopQrPairingReceiver: () => {
      if (isTauriEnv()) {
        tauriInvoke('qr_pair_stop').catch(() => {});
      } else if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.stopQrPairing) {
        window.Capacitor.Plugins.ShadowVpn.stopQrPairing().catch(() => {});
      }
    },
    onQrPairReceived: (cb) => {
      if (typeof cb !== 'function') return () => {};
      if (isTauriEnv() && window.__TAURI__?.event?.listen) {
        let active = true;
        let unlistenFn = null;
        window.__TAURI__.event.listen('qr-pair-received', (ev) => {
          if (active && ev?.payload) cb(ev.payload);
        }).then((fn) => {
          if (!active) fn();
          else unlistenFn = fn;
        }).catch(() => {});
        return () => {
          active = false;
          if (unlistenFn) try { unlistenFn(); } catch (_) {}
        };
      }
      if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.addListener) {
        let active = true;
        const handle = window.Capacitor.Plugins.ShadowVpn.addListener('qrPairReceived', (ev) => {
          if (active && ev?.payloadJson) cb(ev.payloadJson);
        });
        return () => {
          active = false;
          Promise.resolve(handle).then((h) => h?.remove?.()).catch(() => {});
        };
      }
      return () => {};
    },
    handleIncomingQrPairPayload: (rawJson) => {
      try {
        const data = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
        if (!data || typeof data !== 'object') return false;

        const isSameServer = (a, b) => {
          if (!a || !b) return false;
          if (a.id && b.id && a.id === b.id) return true;
          if (a.rawLink && b.rawLink && a.rawLink === b.rawLink) return true;
          const ac = a.config || {};
          const bc = b.config || {};
          return Boolean(
            ac.address && bc.address &&
            ac.address === bc.address &&
            String(ac.port || '') === String(bc.port || '') &&
            String(ac.uuid || '') === String(bc.uuid || '')
          );
        };

        const sanitizeServer = (s) => ({
          id: String(s.id || `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          name: String(s.name || 'Server'),
          proto: String(s.proto || s.config?.protocol || 'VLESS'),
          flag: s.flag || detectFlagAsset(s.name || ''),
          ping: null,
          config: s.config && typeof s.config === 'object' ? { ...s.config } : {},
          rawLink: s.rawLink ? String(s.rawLink) : ''
        });

        let addedCount = 0;

        if (data.kind === 'pack' && Array.isArray(data.groups)) {
          data.groups.forEach((inGrp) => {
            if (!inGrp || !Array.isArray(inGrp.servers) || inGrp.servers.length === 0) return;
            const grpUrl = inGrp.url ? String(inGrp.url).trim() : '';
            let targetGrp = state.serverGroups.find((g) =>
              (grpUrl && g.url && g.url === grpUrl) || (inGrp.id && g.id === inGrp.id)
            );
            if (!targetGrp) {
              targetGrp = {
                id: String(inGrp.id || `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
                title: String(inGrp.title || t('subDefaultName')),
                url: grpUrl || undefined,
                expireAt: inGrp.expireAt || undefined,
                pinned: Boolean(inGrp.pinned),
                expanded: true,
                servers: []
              };
              state.serverGroups.push(targetGrp);
            }
            inGrp.servers.forEach((s) => {
              const allExisting = state.serverGroups.flatMap((g) => g.servers);
              if (!targetGrp.servers.some((ex) => isSameServer(ex, s)) && (grpUrl || !allExisting.some((ex) => isSameServer(ex, s)))) {
                targetGrp.servers.push(sanitizeServer(s));
                addedCount += 1;
              }
            });
          });
        } else if (data.kind === 'single' && data.server) {
          const s = data.server;
          const grpUrl = data.groupUrl ? String(data.groupUrl).trim() : '';
          const allExisting = state.serverGroups.flatMap((g) => g.servers);
          if (!allExisting.some((ex) => isSameServer(ex, s))) {
            let targetGrp = grpUrl
              ? state.serverGroups.find((g) => g.url === grpUrl)
              : state.serverGroups.find((g) => !g.url);
            if (!targetGrp) {
              targetGrp = {
                id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                title: String(data.groupTitle || (grpUrl ? t('subDefaultName') : 'Мои серверы')),
                url: grpUrl || undefined,
                pinned: false,
                expanded: true,
                servers: []
              };
              state.serverGroups.push(targetGrp);
            }
            targetGrp.servers.push(sanitizeServer(s));
            addedCount += 1;
          }
        }

        if (!state.selectedServerId) {
          const firstSrv = state.serverGroups.flatMap((g) => g.servers)[0];
          if (firstSrv) state.selectedServerId = firstSrv.id;
        }

        if (addedCount > 0) {
          saveState();
          renderServerGroups();
          showToast(t('qrPairReceived', { count: addedCount }));
        } else {
          showToast(t('qrPairAlreadyExists'));
        }
        return true;
      } catch (_) {
        return false;
      }
    },
    sendQrPairingData: async (rawPairUrl, opts = {}) => {
      const targetUrl = String(rawPairUrl || '').replace(/^shadowpair:\/\//i, '').trim();
      if (!/^https?:\/\//i.test(targetUrl)) return false;

      let payload;
      if (opts?.pairMode === 'single' && opts?.pairServer) {
        const srv = opts.pairServer;
        const parentGroup = state.serverGroups.find((g) => g.id === opts.pairGroupId || g.servers.some((s) => s.id === srv.id));
        payload = {
          kind: 'single',
          groupTitle: parentGroup?.title || '',
          groupUrl: parentGroup?.url || '',
          server: srv
        };
      } else {
        payload = {
          kind: 'pack',
          groups: state.serverGroups
        };
      }

      try {
        const payloadJson = JSON.stringify(payload);
        if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.sendQrPairing) {
          await window.Capacitor.Plugins.ShadowVpn.sendQrPairing({ targetUrl, payloadJson });
        } else {
          const res = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payloadJson
          });
          if (!res.ok) throw new Error('HTTP ' + res.status);
        }
        showToast(t('qrPairSent'));
        return true;
      } catch (err) {
        const rawMsg = String(err?.message || err || '').trim();
        let detail = rawMsg;
        if (/TIMEOUT/i.test(rawMsg)) {
          detail = 'таймаут соединения (проверьте одну сеть Wi-Fi и брандмауэр)';
        } else if (/CONNECT_FAILED/i.test(rawMsg)) {
          let hostInfo = '';
          try { hostInfo = ` (${new URL(targetUrl).host})`; } catch (_) {}
          detail = `нет связи с ПК/ТВ${hostInfo}`;
        } else if (/cleartext/i.test(rawMsg)) {
          detail = 'HTTP-запрос заблокирован политикой сети';
        }
        showToast(detail ? `${t('qrPairSendErr')}: ${detail}` : t('qrPairSendErr'));
        return false;
      }
    },
    getInstalledApps: async () => {
      if (!isAndroidNative() || !window.Capacitor?.Plugins?.ShadowVpn?.getInstalledApps) return [];
      const res = await window.Capacitor.Plugins.ShadowVpn.getInstalledApps();
      return Array.isArray(res?.apps) ? res.apps : [];
    },
    savePerAppProxy: (perAppCfg) => {
      if (!isAndroidNative() || !window.Capacitor?.Plugins?.ShadowVpn?.savePerAppProxy) return;
      const mode = perAppCfg?.mode || 'off';
      const pkgs = Array.isArray(perAppCfg?.selectedPackages)
        ? perAppCfg.selectedPackages
        : (perAppCfg?.apps || []).filter((a) => a.enabled).map((a) => a.pkg);
      window.Capacitor.Plugins.ShadowVpn.savePerAppProxy({ mode, packages: pkgs }).catch(() => {});
    },
    restartTunnelIfConnected: async () => {
      if (state.connection !== 'connected') return;
      try {
        if (isTauriEnv()) await tauriInvoke('vpn_stop');
        else if (isAndroidNative()) await window.Capacitor.Plugins.ShadowVpn.stop();
      } catch (_) {}
      setConnectionState('connecting');
    },
    addSubscription: addSubscriptionGroup,
    parseVpnLink,
    importScannedLink: (rawText) => {
      const parsed = parseVpnLink(rawText);
      if (parsed.error) {
        showToast(parsed.error);
        return false;
      }
      if (parsed.kind === 'subscription') {
        addSubscriptionGroup({ name: parsed.name, url: parsed.url });
      } else {
        addCustomServer({ name: parsed.name, proto: parsed.proto, config: parsed.config });
      }
      return true;
    },
    pasteFromClipboard: handlePasteFromClipboard,
    resetAll: resetAllData
  };

  // =========================================================================
  // 6. Connection State Machine
  // =========================================================================
  function formatTime(totalSeconds) {
    const h = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
    const m = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
    const s = String(totalSeconds % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  function formatSpeed(val) {
    const s = val.toFixed(1);
    return resolveEffectiveLanguage(state.settings.language) === 'en' ? s : s.replace('.', ',');
  }

  function formatBytesPerSec(bytesPerSec) {
    const b = Math.max(0, Number(bytesPerSec) || 0);
    if (b < 1024) {
      return `${Math.round(b)} ${t('speedUnitBytes')}`;
    }
    if (b < 1024 * 1024) {
      return `${formatSpeed(b / 1024)} ${t('speedUnitKB')}`;
    }
    return `${formatSpeed(b / (1024 * 1024))} ${t('speedUnit')}`;
  }

  function isTauriEnv() {
    return Boolean(window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.core?.invoke);
  }

  async function tauriInvoke(cmd, args) {
    if (window.__TAURI_INTERNALS__?.invoke) {
      return window.__TAURI_INTERNALS__.invoke(cmd, args);
    }
    if (window.__TAURI__?.core?.invoke) {
      return window.__TAURI__.core.invoke(cmd, args);
    }
    throw new Error('Tauri bridge unavailable');
  }

  function isAndroidNative() {
    return Boolean(window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.ShadowVpn);
  }

  function getSelectedServer() {
    const all = state.serverGroups.flatMap((g) => g.servers);
    return all.find((s) => s.id === state.selectedServerId) || all[0] || null;
  }

  let clashTrafficWs = null;
  let clashReconnectTimer = null;
  function stopTrafficMonitor() {
    clearTimeout(clashReconnectTimer);
    clashReconnectTimer = null;
    if (clashTrafficWs) {
      try { clashTrafficWs.close(); } catch (_) {}
      clashTrafficWs = null;
    }
    clearInterval(state.trafficIntervalId);
    state.trafficIntervalId = null;
  }

  function startTrafficMonitor() {
    stopTrafficMonitor();
    if (document.hidden) return;

    const applySample = (downBytes, upBytes) => {
      const d = Math.max(0, Number(downBytes) || 0);
      const u = Math.max(0, Number(upBytes) || 0);
      state.traffic.speedDownMB = d / (1024 * 1024);
      state.traffic.speedUpMB = u / (1024 * 1024);
      state.traffic.proxyInBytes += d;
      state.traffic.proxyOutBytes += u;
      speedDown.textContent = `↓ ${formatBytesPerSec(d)}`;
      speedUp.textContent = `↑ ${formatBytesPerSec(u)}`;
    };

    const connectWs = () => {
      if (state.connection !== 'connected') return;
      try {
        clashTrafficWs = new WebSocket('ws://127.0.0.1:9090/traffic');
        clashTrafficWs.onmessage = (ev) => {
          if (state.connection !== 'connected') return;
          try {
            const data = JSON.parse(ev.data);
            applySample(data.down, data.up);
          } catch (_) {}
        };
        clashTrafficWs.onclose = () => {
          clashTrafficWs = null;
          if (state.connection === 'connected') {
            clashReconnectTimer = setTimeout(connectWs, 1000);
          }
        };
        clashTrafficWs.onerror = () => {
          try { clashTrafficWs?.close(); } catch (_) {}
        };
      } catch (_) {}
    };
    if (!isAndroidNative()) {
      connectWs();
    }

    // Verify core stays alive while connected (and poll native TrafficStats on Android when visible)
    let trafficPollInFlight = false;
    state.trafficIntervalId = setInterval(async () => {
      if (state.connection !== 'connected' || document.hidden || trafficPollInFlight) return;
      trafficPollInFlight = true;
      try {
        if (isTauriEnv()) {
          const st = await tauriInvoke('vpn_status');
          if (!st || !st.connected) {
            setConnectionState('disconnected');
            showToast(t('toastConnectFailed'));
          }
        } else if (isAndroidNative()) {
          if (window.Capacitor.Plugins.ShadowVpn.getTrafficStats) {
            const tr = await window.Capacitor.Plugins.ShadowVpn.getTrafficStats();
            if (tr) applySample(tr.down, tr.up);
          }
        }
      } catch (_) {
      } finally {
        trafficPollInFlight = false;
      }
    }, isAndroidNative() ? 4000 : 1000);
  }

  function triggerConnectPulseWave() {
    powerPulseWave.classList.remove('animate');
    void powerPulseWave.offsetWidth;
    powerPulseWave.classList.add('animate');
  }

  async function setConnectionState(nextState) {
    state.connection = nextState;
    btnPower.dataset.state = nextState;
    connectionMeta.dataset.state = nextState;

    clearTimeout(state.connectTimeoutId);
    clearInterval(state.timerIntervalId);
    stopTrafficMonitor();

    if (nextState === 'disconnected') {
      powerRing.stop();
      state.hotSwitchActive = false;
      state.connectAttemptId += 1;
      connectionMeta.classList.remove('is-connected');
      statusText.textContent = t('statusDisconnected');
      state.activeMode = null;
      if (isAndroidNative()) {
        btnMode.hidden = true;
        btnMode.style.display = 'none';
      } else {
        btnMode.hidden = false;
        syncModeFromSettings();
      }
      sessionInfo.hidden = true;
      state.sessionSeconds = 0;
      state.connectedAtMs = 0;
      state.connectedAtStr = '—';
      state.traffic = { speedDownMB: 0, speedUpMB: 0, proxyInBytes: 0, proxyOutBytes: 0, directInBytes: 0, directOutBytes: 0 };
      sessionTimer.textContent = '00:00:00';
      btnPower.setAttribute('aria-label', t('ariaConnect'));
      addSessionLog('Connection disconnected');

      try {
        if (isTauriEnv()) {
          await tauriInvoke('vpn_stop');
        } else if (isAndroidNative()) {
          await window.Capacitor.Plugins.ShadowVpn.stop();
        }
      } catch (_) {}
    } else if (nextState === 'connecting') {
      const attemptId = ++state.connectAttemptId;
      connectionMeta.classList.remove('is-connected');
      statusText.textContent = t('statusConnecting');
      if (isAndroidNative()) {
        btnMode.hidden = true;
        btnMode.style.display = 'none';
      } else {
        btnMode.hidden = false;
        syncModeFromSettings();
      }
      sessionInfo.hidden = true;
      powerRing.resize();
      if (!document.hidden) powerRing.start();
      btnPower.setAttribute('aria-label', t('ariaCancel'));
      const requestedMode = isAndroidNative() ? 'tun' : (state.settings.tunnel?.workMode || 'auto');
      const configMode = requestedMode === 'proxy' ? 'proxy' : 'tun';
      addSessionLog(`Starting sing-box (${requestedMode.toUpperCase()})...`);

      const selectedServer = getSelectedServer();
      if (!selectedServer || !window.ShadowConfigBuilder) {
        showToast(t('toastAddServerFirst'));
        await setConnectionState('disconnected');
        return;
      }

      if (!isTauriEnv() && !isAndroidNative()) {
        showToast(t('toastNoCore'));
        addSessionLog('No native VPN core in browser preview');
        await setConnectionState('disconnected');
        return;
      }

      state.connectTimeoutId = setTimeout(async () => {
        if (state.connection === 'connecting' && state.connectAttemptId === attemptId) {
          addSessionLog('VPN startup timed out (15s)');
          showToast(t('toastConnectTimeout'));
          await setConnectionState('disconnected');
        }
      }, 15000);

      try {
        const allServers = state.serverGroups.flatMap((g) => g.servers);
        const configObj = window.ShadowConfigBuilder.buildSingBoxConfig(selectedServer, state.settings, {
          platform: isAndroidNative() ? 'android' : 'pc',
          mode: configMode,
          clashPort: 9090,
          allServers
        });
        const configJson = JSON.stringify(configObj, null, 2);

        if (isTauriEnv()) {
          const proxyPort = parseInt(state.settings.inbounds?.socksPort, 10) || 10808;
          const actualMode = await tauriInvoke('vpn_start', { configJson, mode: requestedMode, proxyPort });
          if (state.connectAttemptId !== attemptId || state.connection !== 'connecting') {
            return;
          }
          state.activeMode = ['tun', 'proxy', 'mixed'].includes(actualMode) ? actualMode : configMode;
          syncModeFromSettings();
        } else if (isAndroidNative()) {
          const perApp = state.settings.perAppProxy || {};
          const perAppPackages = Array.isArray(perApp.selectedPackages)
            ? perApp.selectedPackages
            : (perApp.apps || []).filter((a) => a.enabled).map((a) => a.pkg);
          state.androidStartInFlight = true;
          let startRes;
          try {
            startRes = await window.Capacitor.Plugins.ShadowVpn.start({
              configJson,
              serverId: selectedServer.id,
              serverName: selectedServer.name,
              perAppMode: perApp.mode || 'off',
              perAppPackages
            });
          } finally {
            state.androidStartInFlight = false;
          }
          if (state.connectAttemptId !== attemptId || state.connection !== 'connecting') {
            return;
          }
          state.connectedAtMs = Number(startRes?.connectedAt) || Date.now();
          state.activeMode = 'tun';
        }

        if (state.connectAttemptId === attemptId && state.connection === 'connecting') {
          await setConnectionState('connected');
          triggerConnectPulseWave();
          triggerHaptic('success');
        }
      } catch (err) {
        if (state.connectAttemptId !== attemptId || state.connection !== 'connecting') {
          return;
        }
        const rawMsg = (err && (err.message || err)) ? String(err.message || err) : '';
        if (rawMsg.startsWith('PORT_BUSY:')) {
          let busyInfo = { port: 10808, pid: 0, processPath: '', processName: '' };
          try {
            busyInfo = JSON.parse(rawMsg.slice('PORT_BUSY:'.length));
          } catch (_) {}
          addSessionLog(`Port ${busyInfo.port} busy: ${busyInfo.processPath || busyInfo.processName}`);
          await setConnectionState('disconnected');
          showPortBusyModal(busyInfo);
          return;
        }
        const msg = rawMsg === 'TUN_ADMIN_REQUIRED'
          ? t('toastTunAdmin')
          : /(ForegroundServiceDidNotStartInTimeException|RemoteServiceException|DeadObjectException|ForegroundServiceStartNotAllowedException)/i.test(rawMsg)
            ? t('toastConnectFailed')
            : (rawMsg || t('toastConnectFailed'));
        addSessionLog(`Core error: ${msg}`);
        showToast(msg);
        await setConnectionState('disconnected');
      }
    } else if (nextState === 'connected') {
      powerRing.stop();
      connectionMeta.classList.add('is-connected');
      statusText.textContent = t('statusConnected');
      btnMode.hidden = true;
      sessionInfo.hidden = false;
      btnPower.setAttribute('aria-label', t('ariaDisconnect'));

      if (!state.connectedAtMs) {
        state.connectedAtMs = Date.now();
      }
      const now = new Date(state.connectedAtMs);
      state.connectedAtStr = now.toTimeString().slice(0, 8);
      state.sessionSeconds = Math.max(0, Math.floor((Date.now() - state.connectedAtMs) / 1000));
      state.traffic = { speedDownMB: 0, speedUpMB: 0, proxyInBytes: 0, proxyOutBytes: 0, directInBytes: 0, directOutBytes: 0 };
      sessionTimer.textContent = formatTime(state.sessionSeconds);
      speedDown.textContent = `↓ ${formatBytesPerSec(0)}`;
      speedUp.textContent = `↑ ${formatBytesPerSec(0)}`;
      addSessionLog('VPN connected');

      if (!document.hidden) {
        state.timerIntervalId = setInterval(() => {
          state.sessionSeconds = Math.max(0, Math.floor((Date.now() - state.connectedAtMs) / 1000));
          sessionTimer.textContent = formatTime(state.sessionSeconds);
        }, 1000);

        startTrafficMonitor();
      }
    }

    renderServerGroups();
    syncDesktopTray();
  }

  let lastPowerClickTs = 0;
  btnPower.addEventListener('click', () => {
    const now = Date.now();
    if (now - lastPowerClickTs < 450) return;
    lastPowerClickTs = now;
    triggerHaptic('medium');
    const allServers = state.serverGroups.flatMap((g) => g.servers);
    if (state.connection === 'disconnected') {
      if (allServers.length === 0) {
        showToast(t('toastAddServerFirst'));
        return;
      }
      if (!state.selectedServerId) {
        state.selectedServerId = allServers[0].id;
        saveState();
      }
      setConnectionState('connecting');
    } else {
      const wasConnecting = state.connection === 'connecting';
      setConnectionState('disconnected');
      if (wasConnecting) {
        showToast(t('toastConnectCancelled'));
      }
    }
  });

  btnPower.addEventListener('mouseenter', () => {
    if (!isAndroidNative() && state.connection === 'connecting') {
      statusText.textContent = t('statusClickToCancel');
    }
  });
  btnPower.addEventListener('mouseleave', () => {
    if (!isAndroidNative() && state.connection === 'connecting') {
      statusText.textContent = t('statusConnecting');
    }
  });

  // =========================================================================
  // 7. Server Groups Rendering & Empty State
  // =========================================================================
  function getPingClass(ping) {
    if (ping === null || ping === undefined || ping < 0) return 'ping-muted';
    if (ping <= 500) return 'ping-good';
    if (ping <= 1000) return 'ping-warn';
    return 'ping-bad';
  }

  function updateCollapseAllControl() {
    const anyExpanded = state.serverGroups.some((g) => g.expanded);
    btnCollapseAll.setAttribute('aria-expanded', String(anyExpanded));
    collapseAllLabel.textContent = anyExpanded ? t('collapseAll') : t('expandAll');
  }

  function renderEmptyState() {
    serverManagementEl.classList.add('is-empty');
    serverActionsRow.hidden = true;
    serverGroupsContainer.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'empty-servers-card';
    card.innerHTML = `
      <div class="empty-servers-actions">
        <button type="button" class="empty-quick-btn" id="emptyPasteBtn">
          <img src="assets/icon-clipboard.svg" alt="" width="23" height="23" />
          <span>${t('emptyPaste')}</span>
        </button>
        <button type="button" class="empty-quick-btn" id="emptyQrBtn">
          <img src="assets/icon-qr.svg" alt="" width="23" height="23" />
          <span>${t('emptyQr')}</span>
        </button>
      </div>
    `;

    card.querySelector('#emptyPasteBtn').addEventListener('click', () => {
      triggerHaptic('light');
      handlePasteFromClipboard();
    });
    card.querySelector('#emptyQrBtn').addEventListener('click', () => {
      triggerHaptic('light');
      pushScreen(window.YozhScreens.createQrScannerScreen(screenCtx));
    });

    serverGroupsContainer.appendChild(card);
  }

  function renderServerGroups() {
    const totalServers = state.serverGroups.reduce((acc, g) => acc + g.servers.length, 0);
    if (state.serverGroups.length === 0 || totalServers === 0) {
      renderEmptyState();
      return;
    }

    serverManagementEl.classList.remove('is-empty');
    serverActionsRow.hidden = false;
    serverGroupsContainer.innerHTML = '';

    const orderedGroups = [...state.serverGroups].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

    orderedGroups.forEach((group, groupIdx) => {
      const card = document.createElement('div');
      card.className = 'accordion-card';
      if (!hasPlayedInitialEntrance) {
        card.classList.add('anim-card');
        card.style.setProperty('--stagger-delay', `${195 + groupIdx * 55}ms`);
      }
      card.dataset.groupId = group.id;
      card.dataset.expanded = String(group.expanded);

      const header = document.createElement('div');
      header.className = 'accordion-header';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'accordion-toggle';
      toggleBtn.setAttribute('aria-expanded', String(group.expanded));
      const safeTitle = escapeHtml(group.title);
      toggleBtn.innerHTML = `
        <img src="assets/icon-chevron-down.svg" alt="" class="accordion-chevron" width="15" height="15" />
        <span class="accordion-title">${safeTitle}</span>
        ${group.pinned ? `<img src="assets/icon-pin.svg" alt="${escapeHtml(t('sheetGroupPin'))}" class="group-pin-badge" width="13" height="13" />` : ''}
        <span class="server-count-badge">${group.servers.length}</span>
      `;
      toggleBtn.addEventListener('click', () => {
        triggerHaptic('light');
        group.expanded = !group.expanded;
        card.dataset.expanded = String(group.expanded);
        toggleBtn.setAttribute('aria-expanded', String(group.expanded));
        updateCollapseAllControl();
        saveState();
      });

      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'small-icon-btn';
      refreshBtn.setAttribute('aria-label', `${t('sheetGroupPing')}: ${group.title}`);
      const isSpinning = state.spinningGroupIds.has(group.id);
      refreshBtn.innerHTML = `<img src="assets/icon-refresh.svg" alt="" class="refresh-icon ${isSpinning ? 'is-spinning' : ''}" width="16" height="16" />`;
      refreshBtn.addEventListener('click', () => {
        pingGroupServers(group.id, true);
      });

      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'small-icon-btn';
      menuBtn.setAttribute('aria-label', `${t('sheetGroupDefault')}: ${group.title}`);
      menuBtn.innerHTML = `<img src="assets/icon-ellipsis.svg" alt="" width="16" height="16" />`;
      menuBtn.addEventListener('click', () => {
        openGroupMenu(group.id);
      });

      header.appendChild(toggleBtn);
      header.appendChild(refreshBtn);
      header.appendChild(menuBtn);

      const subMetaParts = group.url ? buildSubMetaText(group.subInfo) : null;
      let subMetaEl = null;
      if (subMetaParts) {
        subMetaEl = document.createElement('div');
        subMetaEl.className = 'sub-meta-row';
        subMetaEl.innerHTML = subMetaParts.map((p) => `<span>${escapeHtml(p)}</span>`).join('<span class="sub-meta-sep" aria-hidden="true">•</span>');
      }

      const body = document.createElement('div');
      body.className = 'accordion-body';

      const rowsWrap = document.createElement('div');
      rowsWrap.className = 'server-rows';

      group.servers.forEach((srv) => {
        const isSelected = srv.id === state.selectedServerId;
        const isActiveConnected = isSelected && state.connection === 'connected';
        const isTesting = state.testingIds.has(srv.id);

        const row = document.createElement('div');
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        row.className = 'server-row';
        if (isSelected) row.classList.add('is-selected');
        if (isActiveConnected) row.classList.add('is-active-connected');
        row.dataset.id = srv.id;

        const pingText = isTesting
          ? `... ${t('pingMs')}`
          : srv.ping === null || srv.ping === undefined
            ? ''
            : srv.ping < 0
              ? t('pingTimeout')
              : `${srv.ping}\u00A0${t('pingMs')}`;

        const safeName = escapeHtml(srv.name);
        const safeProto = escapeHtml(srv.proto);
        row.innerHTML = `
          <span class="server-active-bar" aria-hidden="true"></span>
          <img src="${srv.flag}" alt="" class="server-flag" width="26" height="17" />
          <span class="server-details">
            <span class="server-name">${safeName}</span>
            <span class="server-proto">${safeProto}</span>
          </span>
          <span class="server-latency-wrap">
            <span class="server-ping ${getPingClass(srv.ping)} ${isTesting ? 'is-testing' : ''}">${pingText}</span>
            <span class="server-chevron-btn" role="button" tabindex="0" aria-label="${escapeHtml(t('profileTitleEdit'))} ${safeName}">
              <img src="assets/icon-chevron-right.svg" alt="" width="14" height="14" />
            </span>
          </span>
        `;

        const chevronBtn = row.querySelector('.server-chevron-btn');
        chevronBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerHaptic('light');
          pushScreen(window.YozhScreens.createProfileEditorScreen(screenCtx, srv, group.id));
        });
        chevronBtn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            triggerHaptic('light');
            pushScreen(window.YozhScreens.createProfileEditorScreen(screenCtx, srv, group.id));
          }
        });

        row.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            row.click();
          }
        });

        row.addEventListener('click', async (e) => {
          if (e.target.closest('.server-chevron-btn')) return;
          triggerHaptic('light');
          const changed = state.selectedServerId !== srv.id;
          state.selectedServerId = srv.id;
          if (changed) {
            cancelActivePingSweep();
            state.serverGroups.forEach((g) => g.servers.forEach((s) => { s.ping = null; }));
          }
          saveState();
          renderServerGroups();
          if (isAndroidNative() && state.connection === 'disconnected' && window.ShadowConfigBuilder && window.Capacitor?.Plugins?.ShadowVpn?.saveLastConfig) {
            try {
              const allSrvs = state.serverGroups.flatMap((g) => g.servers);
              const cfgObj = window.ShadowConfigBuilder.buildSingBoxConfig(srv, state.settings, {
                platform: 'android',
                mode: 'tun',
                clashPort: 9090,
                allServers: allSrvs
              });
              window.Capacitor.Plugins.ShadowVpn.saveLastConfig({
                configJson: JSON.stringify(cfgObj, null, 2),
                serverId: srv.id,
                serverName: srv.name
              }).catch(() => {});
            } catch (_) {}
          }
          if (state.connection === 'connecting' && changed) {
            if (isTauriEnv() && state.hotSwitchActive) {
              const switchSeq = ++state.hotSwitchSeq;
              const attemptId = state.connectAttemptId;
              state.connectedAtMs = 0;
              state.sessionSeconds = 0;
              sessionTimer.textContent = '00:00:00';
              speedDown.textContent = `↓ ${formatBytesPerSec(0)}`;
              speedUp.textContent = `↑ ${formatBytesPerSec(0)}`;
              showToast(t('toastSwitchedTo', { name: srv.name }));
              try {
                const [res] = await Promise.all([
                  fetch('http://127.0.0.1:9090/proxies/proxy', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: srv.id })
                  }),
                  new Promise((resolve) => setTimeout(resolve, 320))
                ]);
                if (!res.ok) throw new Error('switch failed');
                if (state.connection === 'connecting' && state.connectAttemptId === attemptId && state.hotSwitchSeq === switchSeq) {
                  state.hotSwitchActive = false;
                  state.connectedAtMs = Date.now();
                  await setConnectionState('connected');
                  triggerConnectPulseWave();
                }
              } catch (_) {
                if (state.connectAttemptId === attemptId && state.hotSwitchSeq === switchSeq) {
                  state.hotSwitchActive = false;
                  setConnectionState('connecting');
                }
              }
            } else {
              state.connectAttemptId += 1;
              try {
                if (isTauriEnv()) await tauriInvoke('vpn_stop');
                else if (isAndroidNative()) await window.Capacitor.Plugins.ShadowVpn.stop();
              } catch (_) {}
              setConnectionState('connecting');
            }
          } else if (state.connection === 'connected' && changed) {
            showToast(t('toastSwitchedTo', { name: srv.name }));
            if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.switchProxy) {
              try {
                await window.Capacitor.Plugins.ShadowVpn.switchProxy({ tag: srv.id });
              } catch (_) {
                setConnectionState('connecting');
              }
            } else {
              const switchSeq = (state.hotSwitchSeq || 0) + 1;
              state.hotSwitchSeq = switchSeq;
              state.hotSwitchActive = true;
              const attemptId = state.connectAttemptId;

              clearInterval(state.timerIntervalId);
              stopTrafficMonitor();
              state.connectedAtMs = 0;
              state.sessionSeconds = 0;
              state.traffic = { speedDownMB: 0, speedUpMB: 0, proxyInBytes: 0, proxyOutBytes: 0, directInBytes: 0, directOutBytes: 0 };
              sessionTimer.textContent = '00:00:00';
              speedDown.textContent = `↓ ${formatBytesPerSec(0)}`;
              speedUp.textContent = `↑ ${formatBytesPerSec(0)}`;

              state.connection = 'connecting';
              btnPower.dataset.state = 'connecting';
              connectionMeta.dataset.state = 'connecting';
              connectionMeta.classList.remove('is-connected');
              statusText.textContent = t('statusConnecting');
              sessionInfo.hidden = true;
              powerRing.resize();
              if (!document.hidden) powerRing.start();

              try {
                const [res] = await Promise.all([
                  fetch('http://127.0.0.1:9090/proxies/proxy', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: srv.id })
                  }),
                  new Promise((resolve) => setTimeout(resolve, 320))
                ]);
                if (!res.ok) throw new Error('switch failed');
                if (state.connection === 'connecting' && state.connectAttemptId === attemptId && state.hotSwitchSeq === switchSeq) {
                  state.hotSwitchActive = false;
                  state.connectedAtMs = Date.now();
                  await setConnectionState('connected');
                  triggerConnectPulseWave();
                }
              } catch (_) {
                if (state.connectAttemptId === attemptId && state.hotSwitchSeq === switchSeq) {
                  state.hotSwitchActive = false;
                  setConnectionState('connecting');
                }
              }
            }
          }
          if (changed && !document.hidden) {
            pingServerList([srv], null, { silent: true });
          }
        });

        rowsWrap.appendChild(row);
      });

      body.appendChild(rowsWrap);
      card.appendChild(header);
      if (subMetaEl) card.appendChild(subMetaEl);
      card.appendChild(body);
      serverGroupsContainer.appendChild(card);
    });

    updateCollapseAllControl();
  }

  async function measureSingleServerPing(srv, clashPort = 9090) {
    const host = String(srv?.config?.address || '').trim();
    const port = parseInt(srv?.config?.port, 10) || 443;
    if (!host) return -1;

    // Use Clash API URL-test when connected (port 9090) or via headless probe (port 19090)
    if (state.connection === 'connected' || clashPort !== 9090) {
      if (isAndroidNative() && clashPort === 9090 && window.Capacitor?.Plugins?.ShadowVpn?.clashDelay) {
        try {
          const res = await window.Capacitor.Plugins.ShadowVpn.clashDelay({ tag: srv.id || 'proxy', host, port });
          if (res && typeof res.ms === 'number' && res.ms > 0) {
            return Math.round(res.ms);
          }
        } catch (_) {}
        return -1;
      }
      try {
        const tag = encodeURIComponent(srv.id || 'proxy');
        const res = await fetch(`http://127.0.0.1:${clashPort}/proxies/${tag}/delay?timeout=3500&url=http://www.gstatic.com/generate_204`);
        if (res.ok) {
          const data = await res.json();
          if (typeof data.delay === 'number' && data.delay > 0) {
            return Math.round(data.delay);
          }
        }
      } catch (_) {}
      return -1;
    }

    if (isTauriEnv()) {
      try {
        const ms = await tauriInvoke('vpn_ping', { host, port });
        return typeof ms === 'number' ? Math.max(1, Math.round(ms)) : -1;
      } catch (_) {
        return -1;
      }
    }

    if (isAndroidNative()) {
      try {
        const res = await window.Capacitor.Plugins.ShadowVpn.ping({ host, port });
        return res && typeof res.ms === 'number' ? Math.max(1, Math.round(res.ms)) : -1;
      } catch (_) {
        return -1;
      }
    }

    return -1;
  }

  function formatPingText(srv, isTesting) {
    if (isTesting) return `... ${t('pingMs')}`;
    if (srv.ping === null || srv.ping === undefined) return '';
    if (srv.ping < 0) return t('pingTimeout');
    return `${srv.ping}\u00A0${t('pingMs')}`;
  }

  function updateServerPingCell(srv) {
    if (!srv || !srv.id) return;
    const isTesting = state.testingIds.has(srv.id);
    const rows = serverGroupsContainer.querySelectorAll('.server-row');
    for (const row of rows) {
      if (row.dataset.id !== srv.id) continue;
      const pingEl = row.querySelector('.server-ping');
      if (!pingEl) continue;
      pingEl.className = `server-ping ${getPingClass(srv.ping)} ${isTesting ? 'is-testing' : ''}`;
      pingEl.textContent = formatPingText(srv, isTesting);
    }
  }

  let activePingSweepId = 0;

  function cancelActivePingSweep() {
    activePingSweepId += 1;
    if (state.testingIds.size > 0 || state.spinningGroupIds.size > 0) {
      state.testingIds.clear();
      state.spinningGroupIds.clear();
      renderServerGroups();
    }
  }

  async function pingServerList(servers, groupIdForSpin = null, options = {}) {
    if (document.hidden) return;
    const pending = servers.filter((s) => s && !state.testingIds.has(s.id));
    if (pending.length === 0) return;
    if (!isTauriEnv() && !isAndroidNative()) {
      if (!options.silent) showToast(t('toastNoCore'));
      return;
    }

    const sweepId = ++activePingSweepId;
    if (!options.silent) triggerHaptic('light');
    pending.forEach((s) => state.testingIds.add(s.id));
    if (groupIdForSpin) {
      state.spinningGroupIds.add(groupIdForSpin);
    }
    renderServerGroups();

    if (state.connection === 'connected') {
      await Promise.all(
        pending.map(async (srv) => {
          const ms = await measureSingleServerPing(srv, 9090);
          if (sweepId !== activePingSweepId || document.hidden) return;
          srv.ping = ms;
          state.testingIds.delete(srv.id);
          updateServerPingCell(srv);
        })
      );
    } else if (isTauriEnv() && window.ShadowConfigBuilder) {
      // Run real headless sing-box URL-test (no TUN, no proxy) so pre-connect pings match connected pings 1:1
      let probePid = null;
      try {
        const allServers = state.serverGroups.flatMap((g) => g.servers);
        const probeCfg = window.ShadowConfigBuilder.buildSingBoxConfig(pending[0], state.settings, {
          platform: 'pc',
          mode: 'proxy',
          clashPort: 19090,
          allServers
        });
        // Use a dedicated probe port (19808) so it never collides with 10808
        probeCfg.inbounds = [{ type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: 19808 }];
        probeCfg.log = { disabled: true };
        probePid = await tauriInvoke('vpn_ping_probe_start', { configJson: JSON.stringify(probeCfg) });

        await Promise.all(
          pending.map(async (srv) => {
            if (sweepId !== activePingSweepId || document.hidden) return;
            const ms = await measureSingleServerPing(srv, 19090);
            if (sweepId !== activePingSweepId || document.hidden) return;
            srv.ping = ms;
            state.testingIds.delete(srv.id);
            updateServerPingCell(srv);
          })
        );
      } catch (_) {
        // Fallback to batched TCP ping if probe fails
        const batchSize = 3;
        for (let i = 0; i < pending.length; i += batchSize) {
          if (sweepId !== activePingSweepId || document.hidden) break;
          const batch = pending.slice(i, i + batchSize);
          await Promise.all(
            batch.map(async (srv) => {
              if (sweepId !== activePingSweepId || document.hidden) return;
              const ms = await measureSingleServerPing(srv, 9090);
              if (sweepId !== activePingSweepId || document.hidden) return;
              srv.ping = ms;
              state.testingIds.delete(srv.id);
              updateServerPingCell(srv);
            })
          );
        }
      } finally {
        if (probePid) {
          tauriInvoke('vpn_ping_probe_stop', { pid: probePid }).catch(() => {});
        }
      }
    } else {
      const batchSize = 3;
      for (let i = 0; i < pending.length; i += batchSize) {
        if (sweepId !== activePingSweepId || document.hidden) break;
        const batch = pending.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (srv) => {
            if (sweepId !== activePingSweepId || document.hidden) return;
            const ms = await measureSingleServerPing(srv, 9090);
            if (sweepId !== activePingSweepId || document.hidden) return;
            srv.ping = ms;
            state.testingIds.delete(srv.id);
            updateServerPingCell(srv);
          })
        );
      }
    }

    if (sweepId === activePingSweepId) {
      pending.forEach((s) => state.testingIds.delete(s.id));
      if (groupIdForSpin) state.spinningGroupIds.delete(groupIdForSpin);
      saveState();
      renderServerGroups();
    }
  }

  function pingGroupServers(groupId, spinIcon = true) {
    const group = state.serverGroups.find((g) => g.id === groupId);
    if (!group) return;
    pingServerList(group.servers, spinIcon ? group.id : null);
  }

  btnTestPingAll.addEventListener('click', () => {
    const selected = getSelectedServer();
    if (!selected) {
      showToast(t('toastAddServerFirst'));
      return;
    }
    pingServerList([selected], null);
  });

  // =========================================================================
  // 8. Collapse / Expand All Groups
  // =========================================================================
  btnCollapseAll.addEventListener('click', () => {
    triggerHaptic('light');
    const anyExpanded = state.serverGroups.some((g) => g.expanded);
    const nextExpanded = !anyExpanded;
    state.serverGroups.forEach((g) => {
      g.expanded = nextExpanded;
    });
    saveState();
    renderServerGroups();
    syncDesktopTray();
  });

  // =========================================================================
  // 9. Bottom Sheets (Add Server & Group Menu) + Swipe-Down to Dismiss
  // =========================================================================
  function openSheet(sheetEl) {
    triggerHaptic('light');
    if (state.activeSheet && state.activeSheet !== sheetEl) {
      closeActiveSheet();
    }
    state.activeSheet = sheetEl;
    mainScreen.inert = true;
    sheetBackdrop.classList.add('open');
    sheetBackdrop.setAttribute('aria-hidden', 'false');
    sheetEl.classList.add('open');
    sheetEl.setAttribute('aria-hidden', 'false');
  }

  function openGroupMenu(groupId) {
    const group = state.serverGroups.find((g) => g.id === groupId);
    if (!group) return;
    state.activeGroupId = group.id;
    sheetGroupTitle.textContent = group.title;
    pinGroupLabel.textContent = group.pinned ? t('sheetGroupUnpin') : t('sheetGroupPin');
    const refreshSubBtn = document.getElementById('refreshSubBtn');
    const refreshSubDivider = document.getElementById('refreshSubDivider');
    const refreshSubLabel = document.getElementById('refreshSubLabel');
    const isSub = Boolean(group.url);
    if (refreshSubBtn) refreshSubBtn.hidden = !isSub;
    if (refreshSubDivider) refreshSubDivider.hidden = !isSub;
    if (refreshSubLabel) refreshSubLabel.textContent = t('subRefreshBtn');
    const isTvUA = /Android\s*TV|SmartTV|SMART-TV|GoogleTV|BRAVIA|AFTB|AFTT|Shield|Leanback/i.test(navigator.userAgent);
    const showScanQr = isAndroidNative() && !isTvUA;
    const scanQrGroupBtn = document.getElementById('scanQrGroupBtn');
    const scanQrGroupDivider = document.getElementById('scanQrGroupDivider');
    if (scanQrGroupBtn) scanQrGroupBtn.hidden = !showScanQr;
    if (scanQrGroupDivider) scanQrGroupDivider.hidden = !showScanQr;
    openSheet(sheetGroupMenu);
  }

  function closeActiveSheet() {
    if (!state.activeSheet) return;
    state.activeSheet.style.transform = '';
    state.activeSheet.classList.remove('open');
    state.activeSheet.setAttribute('aria-hidden', 'true');
    sheetBackdrop.classList.remove('open');
    sheetBackdrop.setAttribute('aria-hidden', 'true');
    if (state.navStack.length === 0) mainScreen.inert = false;
    state.activeSheet = null;
  }

  [sheetAddServer, sheetGroupMenu].forEach((sheet) => {
    let dragStartY = null;
    sheet.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      dragStartY = e.clientY;
    });
    sheet.addEventListener('pointermove', (e) => {
      if (dragStartY === null) return;
      const dy = Math.max(0, e.clientY - dragStartY);
      if (dy > 55) {
        dragStartY = null;
        closeActiveSheet();
      }
    });
    sheet.addEventListener('pointerup', () => { dragStartY = null; });
    sheet.addEventListener('pointercancel', () => { dragStartY = null; });
  });

  btnAddServer.addEventListener('click', () => openSheet(sheetAddServer));
  sheetBackdrop.addEventListener('click', closeActiveSheet);

  document.querySelectorAll('[data-sheet-close]').forEach((el) => {
    el.addEventListener('click', closeActiveSheet);
  });

  function showPortBusyModal(info) {
    document.querySelectorAll('.shadow-modal-overlay').forEach((el) => el.remove());
    const overlay = document.createElement('div');
    overlay.className = 'shadow-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const procLabel = info?.processPath || info?.processName || 'Unknown';
    const card = document.createElement('div');
    card.className = 'shadow-modal-card';
    card.innerHTML = `
      <h3 class="shadow-modal-title">${escapeHtml(t('portBusyTitle', { port: info?.port || '' }))}</h3>
      <p class="shadow-modal-body">${escapeHtml(t('portBusyBody', { proc: procLabel }))}</p>
      <div class="shadow-modal-actions">
        <button type="button" class="shadow-modal-btn is-primary" data-act="retry">${escapeHtml(t('portBusyRetry'))}</button>
        <button type="button" class="shadow-modal-btn is-danger" data-act="kill">${escapeHtml(t('portBusyKill'))}</button>
        <button type="button" class="shadow-modal-btn" data-act="cancel">${escapeHtml(t('portBusyCancel'))}</button>
      </div>
    `;
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const retryBtn = card.querySelector('[data-act="retry"]');
    const killBtn = card.querySelector('[data-act="kill"]');
    const cancelBtn = card.querySelector('[data-act="cancel"]');

    cancelBtn.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
    retryBtn.addEventListener('click', () => {
      overlay.remove();
      setConnectionState('connecting');
    });
    killBtn.addEventListener('click', async () => {
      killBtn.disabled = true;
      try {
        await tauriInvoke('vpn_kill_process', {
          pid: Number(info?.pid) || 0,
          port: Number(info?.port) || null,
          expectedPath: info?.processPath || null
        });
        overlay.remove();
        setConnectionState('connecting');
      } catch (_) {
        killBtn.disabled = false;
        const bodyEl = card.querySelector('.shadow-modal-body');
        if (bodyEl) bodyEl.textContent = t('portStillBusy');
        showToast(t('portStillBusy'));
      }
    });
    retryBtn.focus();
  }

  function getServerShareLink(srv) {
    if (!srv) return '';
    if (srv.rawLink && String(srv.rawLink).trim()) {
      return String(srv.rawLink).trim();
    }
    const cfg = srv.config || {};
    const proto = String(cfg.protocol || srv.proto || 'vless').toLowerCase();
    const addr = String(cfg.address || '').trim();
    const port = parseInt(cfg.port, 10) || 443;
    const uuid = String(cfg.uuid || cfg.password || '').trim();
    const tag = encodeURIComponent(srv.name || 'Shadow VPN');
    if (proto.includes('trojan')) {
      return `trojan://${encodeURIComponent(uuid)}@${addr}:${port}#${tag}`;
    }
    if (proto.includes('hysteria')) {
      return `hy2://${encodeURIComponent(uuid)}@${addr}:${port}#${tag}`;
    }
    if (proto.includes('shadowsocks') || proto === 'ss') {
      const cred = btoa(`${cfg.security || 'aes-256-gcm'}:${uuid}`);
      return `ss://${cred}@${addr}:${port}#${tag}`;
    }
    const params = new URLSearchParams();
    if (cfg.network) params.set('type', cfg.network);
    if (cfg.tls) params.set('security', cfg.tls);
    if (cfg.sni) params.set('sni', cfg.sni);
    if (cfg.pbk) params.set('pbk', cfg.pbk);
    if (cfg.sid) params.set('sid', cfg.sid);
    if (cfg.flow) params.set('flow', cfg.flow);
    if (cfg.fp) params.set('fp', cfg.fp);
    if (cfg.path) params.set('path', cfg.path);
    if (cfg.host) params.set('host', cfg.host);
    const qs = params.toString();
    return `vless://${encodeURIComponent(uuid)}@${addr}:${port}${qs ? '?' + qs : ''}#${tag}`;
  }

  async function copyTextToClipboard(text) {
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('no clipboard api');
      }
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (__) {}
      ta.remove();
    }
    showToast(t('toastLinkCopied'));
  }

  function saveServerLinkToFile(srv) {
    const link = getServerShareLink(srv);
    if (!link) return;
    const safeName = String(srv?.name || 'server').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'server';
    const blob = new Blob([link + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t('toastSavedFile'));
  }

  function showQrShareModal(srv) {
    document.querySelectorAll('.shadow-modal-overlay').forEach((el) => el.remove());

    const link = getServerShareLink(srv);
    const overlay = document.createElement('div');
    overlay.className = 'shadow-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const card = document.createElement('div');
    card.className = 'shadow-qr-modal-card';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'shadow-qr-close';
    closeBtn.setAttribute('aria-label', t('qrClose'));
    closeBtn.textContent = '×';

    const titleEl = document.createElement('h3');
    titleEl.className = 'shadow-qr-title';
    titleEl.textContent = srv?.name || 'Shadow VPN';

    const qrBox = document.createElement('div');
    qrBox.className = 'shadow-qr-box';

    if (typeof window.qrcode === 'function' && link) {
      try {
        const qr = window.qrcode(0, 'M');
        qr.addData(link, 'Byte');
        qr.make();
        const count = qr.getModuleCount();
        const quiet = 4;
        const size = 420;
        const scale = Math.max(2, Math.floor(size / (count + quiet * 2)));
        const canvasSize = (count + quiet * 2) * scale;
        const canvas = document.createElement('canvas');
        canvas.width = canvasSize;
        canvas.height = canvasSize;
        const ctx2d = canvas.getContext('2d');
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, canvasSize, canvasSize);
        ctx2d.fillStyle = '#000000';
        for (let r = 0; r < count; r += 1) {
          for (let c = 0; c < count; c += 1) {
            if (qr.isDark(r, c)) {
              ctx2d.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
            }
          }
        }
        qrBox.appendChild(canvas);
      } catch (_) {
        qrBox.textContent = 'QR Error';
      }
    }

    card.appendChild(closeBtn);
    card.appendChild(titleEl);
    card.appendChild(qrBox);
    if (link) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'shadow-qr-copy-btn';
      copyBtn.textContent = t('ctxCopy');
      copyBtn.addEventListener('click', () => copyTextToClipboard(link));
      card.appendChild(copyBtn);
    }
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    closeBtn.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
    closeBtn.focus();
  }

  function handleAppBack() {
    const openModal = document.querySelector('.shadow-modal-overlay:last-of-type, .ui-modal-overlay:last-of-type');
    if (openModal) {
      openModal.remove();
      return true;
    }
    if (state.activeSheet) {
      closeActiveSheet();
      return true;
    }
    if (state.navStack.length > 0) {
      popScreen();
      return true;
    }
    if (state.connection === 'connecting') {
      setConnectionState('disconnected');
      showToast(t('toastConnectCancelled'));
      return true;
    }
    return false;
  }

  function handleAppPause() {
    cancelActivePingSweep();
    powerRing.stop();
    stopTrafficMonitor();
    clearInterval(state.timerIntervalId);
  }

  function handleAppResume() {
    if (document.hidden) return;
    if (state.connection === 'connecting') {
      powerRing.start();
    } else if (state.connection === 'connected') {
      if (state.connectedAtMs) {
        state.sessionSeconds = Math.max(0, Math.floor((Date.now() - state.connectedAtMs) / 1000));
        sessionTimer.textContent = formatTime(state.sessionSeconds);
      }
      startTrafficMonitor();
      clearInterval(state.timerIntervalId);
      state.timerIntervalId = setInterval(() => {
        if (state.connectedAtMs) {
          state.sessionSeconds = Math.max(0, Math.floor((Date.now() - state.connectedAtMs) / 1000));
        } else {
          state.sessionSeconds += 1;
        }
        sessionTimer.textContent = formatTime(state.sessionSeconds);
      }, 1000);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) handleAppPause();
    else handleAppResume();
  });
  document.addEventListener('pause', handleAppPause);
  document.addEventListener('resume', handleAppResume);

  window.__shadowHandleBack = handleAppBack;

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (handleAppBack()) e.preventDefault();
    }
  });

  sheetAddServer.querySelectorAll('.sheet-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      triggerHaptic('light');
      const action = btn.dataset.action;
      closeActiveSheet();

      if (action === 'add-url') {
        pushScreen(window.YozhScreens.createAddSubscriptionScreen(screenCtx));
      } else if (action === 'paste-clipboard') {
        handlePasteFromClipboard();
      } else if (action === 'scan-qr') {
        pushScreen(window.YozhScreens.createQrScannerScreen(screenCtx));
      } else if (action === 'manual-config') {
        pushScreen(window.YozhScreens.createProfileEditorScreen(screenCtx));
      }
    });
  });

  sheetGroupMenu.querySelectorAll('.sheet-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      triggerHaptic('light');
      const action = btn.dataset.action;
      const targetGroup = state.serverGroups.find((g) => g.id === state.activeGroupId);
      closeActiveSheet();

      if (!targetGroup) return;

      if (action === 'group-refresh') {
        refreshSubscriptionGroup(targetGroup.id);
      } else if (action === 'group-ping') {
        pingGroupServers(targetGroup.id, true);
      } else if (action === 'group-scan-qr') {
        pushScreen(window.YozhScreens.createQrScannerScreen(screenCtx, { pairMode: 'pack' }));
      } else if (action === 'group-settings') {
        pushScreen(window.YozhScreens.createSettingsScreen(screenCtx));
      } else if (action === 'group-routing') {
        pushScreen(window.YozhScreens.createRoutingProfilesScreen(screenCtx));
      } else if (action === 'group-pin') {
        targetGroup.pinned = !targetGroup.pinned;
        saveState();
        renderServerGroups();
        showToast(targetGroup.pinned ? t('toastGroupPinned', { name: targetGroup.title }) : t('toastGroupUnpinned', { name: targetGroup.title }));
      } else if (action === 'group-delete') {
        state.serverGroups = state.serverGroups.filter((g) => g.id !== targetGroup.id);
        const remainingServers = state.serverGroups.flatMap((g) => g.servers);
        if (!remainingServers.some((s) => s.id === state.selectedServerId)) {
          state.selectedServerId = remainingServers[0]?.id || null;
          if (state.connection !== 'disconnected' && !state.selectedServerId) {
            setConnectionState('disconnected');
          }
        }
        addSessionLog(`Deleted group: ${targetGroup.title}`);
        saveState();
        renderServerGroups();
        showToast(t('toastGroupDeleted', { name: targetGroup.title }));
      }
    });
  });

  // =========================================================================
  // 10. Top Bar Settings Navigation
  // =========================================================================
  btnSettings.addEventListener('click', () => {
    pushScreen(window.YozhScreens.createSettingsScreen(screenCtx));
  });

  // =========================================================================
  // Init
  // =========================================================================
  loadState();
  applyTheme(state.settings.theme);
  applyFontSize(state.settings.fontSize);
  applyMainTranslations();
  hasPlayedInitialEntrance = true;

  async function applyAndroidNativeVpnState(st, checkTileLaunch = false) {
    if (!isAndroidNative() || !st) return;
    try {
      const plugin = window.Capacitor.Plugins.ShadowVpn;
      if (st.connected) {
        if (st.serverId) {
          const allServers = state.serverGroups.flatMap((g) => g.servers);
          if (allServers.some((s) => s.id === st.serverId)) {
            state.selectedServerId = st.serverId;
          }
        }
        state.connectedAtMs = Number(st.connectedAt) || state.connectedAtMs || Date.now();
        state.sessionSeconds = Math.max(0, Math.floor((Date.now() - state.connectedAtMs) / 1000));
        if (state.connection !== 'connected') {
          state.activeMode = 'tun';
          await setConnectionState('connected');
        } else {
          sessionTimer.textContent = formatTime(state.sessionSeconds);
        }
        return;
      }

      if (!st.starting && (state.connection === 'connected' || (state.connection === 'connecting' && !state.androidStartInFlight))) {
        state.connectedAtMs = 0;
        await setConnectionState('disconnected');
        return;
      }

      if (checkTileLaunch && !st.starting && state.connection === 'disconnected' && plugin?.consumeTileLaunch) {
        const launch = await plugin.consumeTileLaunch();
        if (launch?.autoStart && getSelectedServer()) {
          setConnectionState('connecting');
        }
      }
    } catch (_) {}
  }

  async function syncAndroidNativeVpnState() {
    if (!isAndroidNative()) return;
    try {
      const plugin = window.Capacitor.Plugins.ShadowVpn;
      const st = await plugin.status();
      await applyAndroidNativeVpnState(st, true);
    } catch (_) {}
  }

  function syncDesktopTray() {
    if (!isTauriEnv()) return;
    const srv = getSelectedServer();
    const serverLabel = srv ? `${srv.name}${srv.proto ? ' · ' + srv.proto : ''}` : 'Shadow VPN';
    const lang = resolveEffectiveLanguage(state.settings.language);
    tauriInvoke('tray_sync', {
      serverLabel,
      connected: state.connection === 'connected',
      lang
    }).catch(() => {});
  }

  let hasRunColdStartPing = false;
  if (!document.hidden && (isTauriEnv() || isAndroidNative())) {
    hasRunColdStartPing = true;
    setTimeout(() => {
      if (!document.hidden && state.connection !== 'connecting') {
        const selected = getSelectedServer();
        if (selected) pingServerList([selected], null, { silent: true });
      }
    }, 350);
  }

  if (isTauriEnv()) {
    syncDesktopTray();
    if (window.__TAURI__?.event?.listen) {
      window.__TAURI__.event.listen('tray-toggle-vpn', () => {
        btnPower.click();
      }).catch(() => {});
      window.__TAURI__.event.listen('window-hidden-to-tray', () => {
        handleAppPause();
      }).catch(() => {});
      window.__TAURI__.event.listen('tray-window-restored', () => {
        handleAppResume();
        syncDesktopTray();
      }).catch(() => {});
    }
  }

  if (isAndroidNative()) {
    window.Capacitor.Plugins.ShadowVpn.addListener?.('vpnStateChanged', (st) => {
      applyAndroidNativeVpnState(st, false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        syncAndroidNativeVpnState();
      }
    });
    document.addEventListener('resume', () => {
      syncAndroidNativeVpnState();
    });
    window.addEventListener('focus', () => {
      syncAndroidNativeVpnState();
    });
    window.addEventListener('online', () => {
      syncAndroidNativeVpnState();
    });
    window.Capacitor?.Plugins?.App?.addListener?.('appStateChange', ({ isActive }) => {
      if (!isActive) {
        handleAppPause();
      } else {
        handleAppResume();
        syncAndroidNativeVpnState();
      }
    });
    (async () => {
      try {
        const plugin = window.Capacitor.Plugins.ShadowVpn;
        if (plugin?.loadSecureState) {
          const res = await plugin.loadSecureState();
          if (res && res.stateJson) {
            if (applyParsedState(res.stateJson)) {
              try {
                localStorage.removeItem(STORAGE_KEY);
              } catch (_) {}
              applyTheme(state.settings.theme);
              applyFontSize(state.settings.fontSize);
              applyMainTranslations();
            }
          } else {
            let legacyRaw = null;
            try {
              legacyRaw = localStorage.getItem(STORAGE_KEY);
            } catch (_) {}
            if (legacyRaw && plugin.saveSecureState) {
              await plugin.saveSecureState({ stateJson: legacyRaw });
              try {
                localStorage.removeItem(STORAGE_KEY);
              } catch (_) {}
            }
          }
        }
      } catch (_) {}
      await syncAndroidNativeVpnState();
      if (!document.hidden && state.connection !== 'connecting') {
        const selected = getSelectedServer();
        if (selected && selected.ping == null) {
          pingServerList([selected], null, { silent: true });
        }
      }
    })();
  }

  if (isAndroidNative() && window.Capacitor?.Plugins?.ShadowVpn?.getCrashLog) {
    window.Capacitor.Plugins.ShadowVpn.getCrashLog()
      .then((res) => {
        if (res && res.log) {
          addSessionLog('Previous crash:\n' + res.log);
          showToast(res.log.split('\n')[0]);
        }
      })
      .catch(() => {});
  }
  if (isTauriEnv() && window.__TAURI__?.event?.listen) {
    window.__TAURI__.event.listen('single-instance-args', (event) => {
      const args = Array.isArray(event?.payload) ? event.payload : [];
      for (const rawArg of args) {
        const cleaned = sanitizeClipboardLink(String(rawArg || ''));
        if (!/^(vless|vmess|trojan|ss|hy2|hysteria2|tuic|https?):\/\//i.test(cleaned)) continue;
        const parsed = parseVpnLink(cleaned);
        if (parsed.error) continue;
        if (parsed.kind === 'subscription') {
          addSubscriptionGroup({ name: parsed.name, url: parsed.url });
        } else {
          addCustomServer({
            name: parsed.name,
            proto: parsed.proto,
            config: parsed.config,
            rawLink: cleaned
          });
        }
      }
    }).catch(() => {});
  }
})();
