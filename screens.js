/**
 * Yozh VPN — Nested Screens & Reusable iOS UI Primitives
 * Full RU / EN i18n, Light / Dark theme, zero on-screen keyboard.
 */

window.YozhScreens = (() => {
  const ICON_BACK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>`;
  const ICON_CHECK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>`;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function createHeader(title, { onBack, rightAction = null, backLabel = 'Back' }) {
    const header = document.createElement('header');
    header.className = 'nav-header';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'icon-btn';
    backBtn.setAttribute('aria-label', backLabel);
    backBtn.innerHTML = ICON_BACK;
    backBtn.addEventListener('click', onBack);

    const hTitle = document.createElement('span');
    hTitle.className = 'nav-title';
    hTitle.textContent = title;

    header.appendChild(backBtn);
    header.appendChild(hTitle);

    if (rightAction) {
      const rBtn = document.createElement('button');
      rBtn.type = 'button';
      rBtn.className = rightAction.className || 'nav-action-btn';
      if (rightAction.html) {
        rBtn.innerHTML = rightAction.html;
      } else {
        rBtn.textContent = rightAction.label;
      }
      if (rightAction.ariaLabel) rBtn.setAttribute('aria-label', rightAction.ariaLabel);
      rBtn.addEventListener('click', rightAction.onClick);
      header.appendChild(rBtn);
    } else {
      const spacer = document.createElement('div');
      spacer.className = 'nav-spacer';
      header.appendChild(spacer);
    }

    return header;
  }

  function createSection(labelText) {
    const sec = document.createElement('section');
    sec.className = 'ui-section';
    if (labelText) {
      const lbl = document.createElement('h3');
      lbl.className = 'ui-section-label';
      lbl.textContent = labelText;
      sec.appendChild(lbl);
    }
    const card = document.createElement('div');
    card.className = 'ui-card';
    sec.appendChild(card);
    return { sec, card };
  }

  function createNavRow({ title, subtitle = '', value = '', badge = '', onClick }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-row';

    const textWrap = document.createElement('span');
    textWrap.className = 'ui-row-text';
    textWrap.innerHTML = `<span class="ui-row-title">${escapeHtml(title)}</span>` +
      (subtitle ? `<span class="ui-row-sub">${escapeHtml(subtitle)}</span>` : '');

    const right = document.createElement('span');
    right.className = 'ui-row-right';
    if (badge) {
      right.innerHTML += `<span class="ui-badge-pill">${escapeHtml(badge)}</span>`;
    }
    if (value) {
      right.innerHTML += `<span class="ui-row-value">${escapeHtml(value)}</span>`;
    }
    if (onClick) {
      right.innerHTML += `<img src="assets/icon-chevron-right.svg" alt="" width="14" height="14" />`;
      btn.addEventListener('click', onClick);
    }

    btn.appendChild(textWrap);
    btn.appendChild(right);
    return btn;
  }

  function createStaticRow({ title, subtitle = '', value = '', rightEl = null }) {
    const row = document.createElement('div');
    row.className = 'ui-row';

    const textWrap = document.createElement('div');
    textWrap.className = 'ui-row-text';
    textWrap.innerHTML = `<span class="ui-row-title">${escapeHtml(title)}</span>` +
      (subtitle ? `<span class="ui-row-sub">${escapeHtml(subtitle)}</span>` : '');

    row.appendChild(textWrap);

    if (rightEl) {
      row.appendChild(rightEl);
    } else if (value) {
      const right = document.createElement('div');
      right.className = 'ui-row-right';
      right.innerHTML = `<span class="ui-row-value">${escapeHtml(value)}</span>`;
      row.appendChild(right);
    }

    return row;
  }

  function createSwitchRow({ title, subtitle = '', checked = false, onChange }) {
    const row = document.createElement('div');
    row.className = 'ui-row';

    const textWrap = document.createElement('div');
    textWrap.className = 'ui-row-text';
    textWrap.innerHTML = `<span class="ui-row-title">${escapeHtml(title)}</span>` +
      (subtitle ? `<span class="ui-row-sub">${escapeHtml(subtitle)}</span>` : '');

    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'ios-switch';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(Boolean(checked)));
    sw.setAttribute('aria-label', title);

    sw.addEventListener('click', () => {
      const next = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(next));
      onChange?.(next);
    });

    row.appendChild(textWrap);
    row.appendChild(sw);
    return row;
  }

  function createSelectRow({ title, subtitle = '', options = [], value = '', onChange }) {
    const getOptVal = (o) => (o && typeof o === 'object' ? String(o.value ?? '') : String(o));
    const getOptLbl = (o) => (o && typeof o === 'object' ? String(o.label ?? o.value ?? '') : String(o));

    const wrap = document.createElement('div');
    wrap.className = 'ios-select';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ios-select-trigger';

    const textWrap = document.createElement('span');
    textWrap.className = 'ui-row-text';
    textWrap.innerHTML = `<span class="ui-row-title">${escapeHtml(title)}</span>` +
      (subtitle ? `<span class="ui-row-sub">${escapeHtml(subtitle)}</span>` : '');

    let currentVal = String(value ?? '');
    const findLabel = (val) => {
      const matched = options.find((o) => getOptVal(o) === val);
      return matched !== undefined ? getOptLbl(matched) : val;
    };

    const right = document.createElement('span');
    right.className = 'ui-row-right';
    const valSpan = document.createElement('span');
    valSpan.className = 'ui-row-value';
    valSpan.textContent = findLabel(currentVal);
    const chev = document.createElement('img');
    chev.src = 'assets/icon-chevron-down.svg';
    chev.alt = '';
    chev.className = 'ios-select-chevron';
    chev.width = 14;
    chev.height = 14;
    right.appendChild(valSpan);
    right.appendChild(chev);

    trigger.appendChild(textWrap);
    trigger.appendChild(right);

    const dropdown = document.createElement('div');
    dropdown.className = 'ios-select-dropdown';
    const list = document.createElement('div');
    list.className = 'ios-select-list';

    const renderOptions = () => {
      list.innerHTML = '';
      options.forEach((opt) => {
        const optVal = getOptVal(opt);
        const optLbl = getOptLbl(opt);
        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = 'ios-select-option' + (optVal === currentVal ? ' selected' : '');
        optBtn.innerHTML = `<span>${escapeHtml(optLbl)}</span>` + (optVal === currentVal ? `<span class="ios-select-dot" aria-hidden="true"></span>` : '');
        optBtn.addEventListener('click', () => {
          currentVal = optVal;
          valSpan.textContent = optLbl;
          wrap.classList.remove('open');
          renderOptions();
          onChange?.(optVal);
        });
        list.appendChild(optBtn);
      });
    };
    renderOptions();

    trigger.addEventListener('click', () => {
      wrap.classList.toggle('open');
    });

    dropdown.appendChild(list);
    wrap.appendChild(trigger);
    wrap.appendChild(dropdown);
    return wrap;
  }

  function createInputField({ label, value = '', placeholder = '', mono = false, multiline = false, editor = false, type = 'text', onInput }) {
    const wrap = document.createElement('div');
    wrap.className = 'ui-field';

    if (label) {
      const lbl = document.createElement('label');
      lbl.className = 'ui-field-label';
      lbl.textContent = label;
      wrap.appendChild(lbl);
    }

    const input = document.createElement(multiline ? 'textarea' : 'input');
    if (!multiline) input.type = type;
    input.className = (multiline ? 'ui-textarea' : 'ui-input') +
      (mono ? ' is-mono' : '') +
      (editor ? ' is-editor' : '');
    input.value = value;
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.autocomplete = 'off';

    input.addEventListener('input', () => onInput?.(input.value));
    wrap.appendChild(input);
    return { wrap, input };
  }

  function buildScreenShell(title, opts, buildBodyFn) {
    const screen = document.createElement('div');
    screen.className = 'nav-screen';
    if (opts.screenId) screen.dataset.screenId = opts.screenId;
    const header = createHeader(title, opts);
    const body = document.createElement('div');
    body.className = 'nav-body';
    buildBodyFn(body, screen);
    screen.appendChild(header);
    screen.appendChild(body);
    return screen;
  }

  // =========================================================================
  // 1. QR Scanner Screen (Native Android Camera/Torch + PC/Browser Gallery jsQR + Android TV Fallback)
  // =========================================================================
  function createQrScannerScreen(ctx, options = {}) {
    const t = ctx.t;
    const screen = document.createElement('div');
    screen.className = 'nav-screen qr-screen';

    const isNativeCapacitor = Boolean(window.Capacitor?.isNativePlatform?.());
    const isTauri = Boolean(window.__TAURI__ || window.__TAURI_INTERNALS__);
    const isTvUA = /Android\s*TV|SmartTV|SMART-TV|GoogleTV|BRAVIA|AFTB|AFTT|Shield|Leanback/i.test(navigator.userAgent);
    const BarcodeScanner = window.Capacitor?.Plugins?.BarcodeScanner || null;

    let torchOn = false;
    let mediaStream = null;
    let scanRafId = null;
    let isDisposed = false;
    let pairBusy = false;
    let unlistenPair = null;

    const topbar = document.createElement('div');
    topbar.className = 'qr-topbar';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.setAttribute('aria-label', t('qrClose'));
    closeBtn.innerHTML = `<span style="font-size:18px;font-weight:600;line-height:1;">✕</span>`;

    const title = document.createElement('span');
    title.className = 'nav-title';
    title.textContent = t('qrTitle');
    const spacer = document.createElement('div');
    spacer.className = 'nav-spacer';

    topbar.appendChild(closeBtn);
    topbar.appendChild(title);
    topbar.appendChild(spacer);

    const stage = document.createElement('div');
    stage.className = 'qr-stage';
    stage.innerHTML = `
      <div class="qr-frame">
        <span class="qr-corner tl"></span>
        <span class="qr-corner tr"></span>
        <span class="qr-corner bl"></span>
        <span class="qr-corner br"></span>
      </div>
      <p class="qr-hint">${t('qrHint')}</p>
      <div class="qr-tv-actions" hidden></div>
    `;

    const videoEl = document.createElement('video');
    videoEl.className = 'qr-video';
    videoEl.setAttribute('playsinline', '');
    videoEl.muted = true;
    screen.appendChild(videoEl);

    const hintEl = stage.querySelector('.qr-hint');
    const tvActionsEl = stage.querySelector('.qr-tv-actions');

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.setAttribute('accept', 'image/*');
    fileInput.className = 'qr-file-input';

    const controls = document.createElement('div');
    controls.className = 'qr-controls';

    const torchBtn = document.createElement('button');
    torchBtn.type = 'button';
    torchBtn.className = 'qr-ctrl-btn';
    torchBtn.textContent = t('qrTorch');
    torchBtn.hidden = true;

    const galleryBtn = document.createElement('button');
    galleryBtn.type = 'button';
    galleryBtn.className = 'qr-ctrl-btn';
    galleryBtn.textContent = t('qrGallery');

    controls.appendChild(torchBtn);
    controls.appendChild(galleryBtn);

    function stopScanner() {
      isDisposed = true;
      if (unlistenPair) {
        try { unlistenPair(); } catch (_) {}
        unlistenPair = null;
      }
      ctx.stopQrPairingReceiver?.();
      if (scanRafId) {
        cancelAnimationFrame(scanRafId);
        scanRafId = null;
      }
      if (mediaStream) {
        mediaStream.getTracks().forEach((tr) => tr.stop());
        mediaStream = null;
      }
      if (torchOn && BarcodeScanner?.disableTorch) {
        BarcodeScanner.disableTorch().catch(() => {});
        torchOn = false;
      }
    }

    screen._cleanup = stopScanner;
    closeBtn.addEventListener('click', () => {
      stopScanner();
      ctx.popScreen();
    });

    async function handleDecodedQr(rawText) {
      if (!rawText || isDisposed || pairBusy) return;
      const trimmed = String(rawText).trim();
      if (/^shadowpair:\/\/https?:\/\//i.test(trimmed)) {
        pairBusy = true;
        try {
          const ok = await ctx.sendQrPairingData?.(trimmed, options);
          if (ok) {
            ctx.haptic('success');
            stopScanner();
            ctx.popScreen();
          }
        } finally {
          pairBusy = false;
        }
        return;
      }
      const ok = ctx.importScannedLink(trimmed);
      if (ok) {
        ctx.haptic('success');
        stopScanner();
        ctx.popScreen();
      }
    }

    function showTvFallbackMode() {
      videoEl.classList.remove('active');
      torchBtn.hidden = true;
      hintEl.textContent = t('qrTvHint');
      tvActionsEl.hidden = false;
      tvActionsEl.innerHTML = '';

      const clipBtn = document.createElement('button');
      clipBtn.type = 'button';
      clipBtn.className = 'qr-ctrl-btn';
      clipBtn.textContent = t('qrUseClipboard');
      clipBtn.addEventListener('click', () => {
        stopScanner();
        ctx.popScreen();
        ctx.pasteFromClipboard();
      });

      const manBtn = document.createElement('button');
      manBtn.type = 'button';
      manBtn.className = 'qr-ctrl-btn';
      manBtn.textContent = t('qrUseManual');
      manBtn.addEventListener('click', () => {
        stopScanner();
        ctx.popScreen();
        ctx.pushScreen(createProfileEditorScreen(ctx));
      });

      tvActionsEl.appendChild(clipBtn);
      tvActionsEl.appendChild(manBtn);
    }

    // Gallery image decoding via jsQR (works on Android, PC/Tauri, and Browser)
    galleryBtn.addEventListener('click', () => {
      ctx.haptic('light');
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          if (typeof window.jsQR !== 'function') {
            ctx.showToast(t('qrNotFound'));
            return;
          }
          const canvas = document.createElement('canvas');
          const maxDim = 1024;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const c2d = canvas.getContext('2d', { willReadFrequently: true });
          c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
          const imageData = c2d.getImageData(0, 0, canvas.width, canvas.height);
          const code = window.jsQR(imageData.data, imageData.width, imageData.height);
          if (code?.data) {
            handleDecodedQr(code.data);
          } else {
            ctx.showToast(t('qrNotFound'));
          }
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });

    // Torch toggle for native Android devices with flash
    torchBtn.addEventListener('click', async () => {
      ctx.haptic('light');
      if (!BarcodeScanner) return;
      try {
        if (torchOn) {
          await BarcodeScanner.disableTorch?.();
          torchOn = false;
        } else {
          await BarcodeScanner.enableTorch?.();
          torchOn = true;
        }
        torchBtn.classList.toggle('is-on', torchOn);
        ctx.showToast(torchOn ? t('toastTorchOn') : t('toastTorchOff'));
      } catch (_) {
        torchBtn.hidden = true;
      }
    });

    function renderShareQrOnStage(shareText) {
      const frameEl = stage.querySelector('.qr-frame');
      if (!frameEl || typeof window.qrcode !== 'function' || !shareText) return false;
      try {
        const qr = window.qrcode(0, 'M');
        qr.addData(shareText, 'Byte');
        qr.make();
        const count = qr.getModuleCount();
        const quiet = 4;
        const size = 360;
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
        const card = document.createElement('div');
        card.className = 'qr-share-card';
        card.appendChild(canvas);
        frameEl.replaceWith(card);
        return true;
      } catch (_) {
        return false;
      }
    }

    // Initialize camera/UI per platform
    (async () => {
      if (isTvUA || !isNativeCapacitor || isTauri) {
        // Windows PC, Android TV & Web Browser: start pairing receiver + show white high-contrast pairing QR + keep Gallery import
        videoEl.classList.remove('active');
        torchBtn.hidden = true;
        unlistenPair = ctx.onQrPairReceived?.((payloadJson) => {
          if (isDisposed) return;
          ctx.handleIncomingQrPairPayload?.(payloadJson);
          stopScanner();
          ctx.popScreen();
        }) || null;

        let pairUrl = '';
        try {
          pairUrl = await ctx.startQrPairingReceiver?.();
        } catch (_) {}
        if (isDisposed) return;

        const fallbackText = !pairUrl ? (ctx.getActiveQrShareData?.()?.text || '') : '';
        const qrText = pairUrl || fallbackText;
        const rendered = qrText ? renderShareQrOnStage(qrText) : false;
        if (rendered) {
          hintEl.textContent = t('qrShareCameraHint');
        } else if (isTvUA) {
          showTvFallbackMode();
        } else {
          hintEl.textContent = t('qrDesktopHint');
        }
        return;
      }

      // Native Capacitor Android (Phone / Tablet)
      try {
        if (BarcodeScanner?.requestPermissions) {
          const perm = await BarcodeScanner.requestPermissions();
          if (perm?.camera === 'denied') {
            hintEl.textContent = t('qrPermDenied');
            return;
          }
        }

        const devices = await navigator.mediaDevices?.enumerateDevices?.();
        const hasCam = !devices || devices.some((d) => d.kind === 'videoinput');
        if (!hasCam || !navigator.mediaDevices?.getUserMedia) {
          showTvFallbackMode();
          return;
        }

        if (BarcodeScanner?.isTorchAvailable) {
          const torchInfo = await BarcodeScanner.isTorchAvailable().catch(() => ({ available: false }));
          torchBtn.hidden = !torchInfo?.available;
        }

        mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
        if (isDisposed) {
          stopScanner();
          return;
        }

        videoEl.srcObject = mediaStream;
        await videoEl.play();
        videoEl.classList.add('active');

        const scanCanvas = document.createElement('canvas');
        const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

        const tickScan = () => {
          if (isDisposed) return;
          if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA && typeof window.jsQR === 'function') {
            scanCanvas.width = videoEl.videoWidth || 320;
            scanCanvas.height = videoEl.videoHeight || 320;
            scanCtx.drawImage(videoEl, 0, 0, scanCanvas.width, scanCanvas.height);
            const imgData = scanCtx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
            const code = window.jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data) {
              handleDecodedQr(code.data);
              return;
            }
          }
          scanRafId = requestAnimationFrame(tickScan);
        };
        scanRafId = requestAnimationFrame(tickScan);
      } catch (_) {
        showTvFallbackMode();
      }
    })();

    screen.appendChild(topbar);
    screen.appendChild(stage);
    screen.appendChild(fileInput);
    screen.appendChild(controls);
    return screen;
  }

  // =========================================================================
  // 2. Add Subscription Screen
  // =========================================================================
  function createAddSubscriptionScreen(ctx) {
    const t = ctx.t;
    let subName = '';
    let subUrl = '';

    return buildScreenShell(t('addSubTitle'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back'),
      rightAction: {
        html: ICON_CHECK,
        className: 'icon-btn',
        ariaLabel: t('saveIconLabel'),
        onClick: () => {
          const cleanedUrl = subUrl.replace(/[\u200B-\u200D\uFEFF\r\n]/g, '').trim();
          if (!cleanedUrl) {
            ctx.showToast(t('toastEnterSubUrl'));
            return;
          }
          ctx.haptic('success');
          ctx.addSubscription({
            name: subName.trim() || t('subDefaultName'),
            url: cleanedUrl
          });
          ctx.popScreen();
        }
      }
    }, (body) => {
      const s = createSection(t('subParamsSection'));
      s.card.appendChild(createInputField({
        label: t('subNameLabel'),
        value: subName,
        placeholder: t('subNamePlaceholder'),
        onInput: (v) => { subName = v; }
      }).wrap);
      s.card.appendChild(createInputField({
        label: t('subUrlLabel'),
        value: subUrl,
        placeholder: t('subUrlPlaceholder'),
        mono: true,
        onInput: (v) => { subUrl = v; }
      }).wrap);
      body.appendChild(s.sec);
    });
  }

  // =========================================================================
  // 3. Profile Editor Screen
  // =========================================================================
  function createProfileEditorScreen(ctx, existingServer = null, groupId = null) {
    const t = ctx.t;
    const cfg = existingServer?.config || {};
    const draft = {
      protocol: cfg.protocol || 'VLESS',
      name: cfg.name ?? existingServer?.name ?? '',
      address: cfg.address || '',
      port: cfg.port || '443',
      uuid: cfg.uuid || '',
      flow: cfg.flow || 'none',
      security: cfg.security || '',
      network: cfg.network || 'tcp',
      headerType: cfg.headerType || 'none',
      finalMask: cfg.finalMask || '',
      tls: cfg.tls || 'none'
    };

    const noneLabel = t('noneOption');
    const flowMap = { none: noneLabel, 'xtls-rprx-vision': 'xtls-rprx-vision', 'xtls-rprx-vision-udp443': 'xtls-rprx-vision-udp443' };
    const headerMap = { none: noneLabel, http: 'http' };
    const tlsMap = { none: noneLabel, tls: 'tls', reality: 'reality' };

    return buildScreenShell(existingServer ? t('profileTitleEdit') : t('profileTitleNew'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back'),
      rightAction: {
        html: ICON_CHECK,
        className: 'icon-btn',
        ariaLabel: t('saveIconLabel'),
        onClick: () => {
          ctx.haptic('success');
          const cleanName = draft.name.trim() || `${draft.protocol} ${t('serverSuffix')}`;
          const tlsPart = draft.tls === 'none' || draft.tls === 'Не выбрано' || draft.tls === 'None' ? 'NONE' : draft.tls.toUpperCase();
          const protoLabel = `${draft.protocol}/${draft.network.toUpperCase()}/${tlsPart}`;
          if (existingServer && groupId) {
            ctx.updateServer(groupId, existingServer.id, {
              name: cleanName,
              proto: protoLabel,
              config: { ...draft, name: cleanName }
            });
          } else {
            ctx.addCustomServer({
              name: cleanName,
              proto: protoLabel,
              config: { ...draft, name: cleanName }
            });
          }
          ctx.popScreen();
        }
      }
    }, (body) => {
      if (existingServer) {
        const shareWrap = document.createElement('div');
        shareWrap.className = 'profile-share-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'profile-share-btn';
        copyBtn.textContent = t('ctxCopy');
        copyBtn.addEventListener('click', () => {
          ctx.haptic('light');
          ctx.copyServerLink?.(existingServer);
        });

        const qrBtn = document.createElement('button');
        qrBtn.type = 'button';
        qrBtn.className = 'profile-share-btn';
        qrBtn.textContent = t('ctxShareQr');
        qrBtn.addEventListener('click', () => {
          ctx.haptic('light');
          ctx.shareServerQr?.(existingServer);
        });

        shareWrap.appendChild(copyBtn);
        shareWrap.appendChild(qrBtn);

        const isTvUA = /Android\s*TV|SmartTV|SMART-TV|GoogleTV|BRAVIA|AFTB|AFTT|Shield|Leanback/i.test(navigator.userAgent);
        if (ctx.isAndroid?.() && !isTvUA) {
          const pairBtn = document.createElement('button');
          pairBtn.type = 'button';
          pairBtn.className = 'profile-share-btn profile-share-btn-wide';
          pairBtn.textContent = t('profilePairScanBtn');
          pairBtn.addEventListener('click', () => {
            ctx.haptic('light');
            ctx.pushScreen(createQrScannerScreen(ctx, {
              pairMode: 'single',
              pairServer: existingServer,
              pairGroupId: groupId
            }));
          });
          shareWrap.appendChild(pairBtn);
        }

        body.appendChild(shareWrap);
      }

      const sProto = createSection(t('connTypeSection'));
      sProto.card.appendChild(createSelectRow({
        title: t('protocolLabel'),
        options: ['VMess', 'Custom', 'ShadowSocks', 'Socks', 'VLESS', 'Trojan', 'WireGuard', 'Hysteria'],
        value: draft.protocol,
        onChange: (v) => { draft.protocol = v; }
      }));
      body.appendChild(sProto.sec);

      const sMain = createSection(t('protoSettingsSection'));
      sMain.card.appendChild(createInputField({
        label: t('nameLabel'),
        value: draft.name,
        placeholder: t('namePlaceholder'),
        onInput: (v) => { draft.name = v; }
      }).wrap);
      sMain.card.appendChild(createInputField({
        label: t('addressLabel'),
        value: draft.address,
        placeholder: t('addressPlaceholder'),
        mono: true,
        onInput: (v) => { draft.address = v; }
      }).wrap);
      sMain.card.appendChild(createInputField({
        label: t('portLabel'),
        value: draft.port,
        placeholder: '443',
        mono: true,
        onInput: (v) => { draft.port = v; }
      }).wrap);
      sMain.card.appendChild(createInputField({
        label: t('uuidLabel'),
        value: draft.uuid,
        placeholder: '00000000-0000-0000-0000-000000000000',
        mono: true,
        onInput: (v) => { draft.uuid = v; }
      }).wrap);
      sMain.card.appendChild(createSelectRow({
        title: t('flowLabel'),
        options: [noneLabel, 'xtls-rprx-vision', 'xtls-rprx-vision-udp443'],
        value: flowMap[draft.flow] || draft.flow,
        onChange: (v) => { draft.flow = v === noneLabel ? 'none' : v; }
      }));
      sMain.card.appendChild(createInputField({
        label: t('securityLabel'),
        value: draft.security,
        placeholder: t('securityPlaceholder'),
        mono: true,
        onInput: (v) => { draft.security = v; }
      }).wrap);
      body.appendChild(sMain.sec);

      const sOther = createSection(t('otherParamsSection'));
      sOther.card.appendChild(createSelectRow({
        title: t('networkLabel'),
        options: ['tcp', 'kcp', 'ws', 'httpupgrade', 'xhttp', 'grpc'],
        value: draft.network,
        onChange: (v) => { draft.network = v; }
      }));
      sOther.card.appendChild(createSelectRow({
        title: t('headerTypeLabel'),
        options: [noneLabel, 'http'],
        value: headerMap[draft.headerType] || draft.headerType,
        onChange: (v) => { draft.headerType = v === noneLabel ? 'none' : v; }
      }));
      sOther.card.appendChild(createInputField({
        label: t('finalMaskLabel'),
        value: draft.finalMask,
        placeholder: '{ }',
        mono: true,
        multiline: true,
        onInput: (v) => { draft.finalMask = v; }
      }).wrap);
      body.appendChild(sOther.sec);

      const sTls = createSection(t('tlsSettingsSection'));
      sTls.card.appendChild(createSelectRow({
        title: t('tlsLabel'),
        options: [noneLabel, 'tls', 'reality'],
        value: tlsMap[draft.tls] || draft.tls,
        onChange: (v) => { draft.tls = v === noneLabel ? 'none' : v; }
      }));
      body.appendChild(sTls.sec);

      if (existingServer && groupId) {
        const delSrvBtn = document.createElement('button');
        delSrvBtn.type = 'button';
        delSrvBtn.className = 'ui-danger-btn';
        delSrvBtn.textContent = t('deleteServerBtn');
        delSrvBtn.addEventListener('click', () => {
          ctx.haptic('medium');
          ctx.deleteServer(groupId, existingServer.id);
          ctx.popScreen();
        });
        body.appendChild(delSrvBtn);
      }
    });
  }

  // =========================================================================
  // 4. Settings Root Screen (4 Sections)
  // =========================================================================
  function createSettingsScreen(ctx) {
    const t = ctx.t;
    const st = ctx.settings;

    return buildScreenShell(t('settingsTitle'), {
      screenId: 'settings',
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      // --- Секция А: Настройки интерфейса ---
      const sA = createSection(t('secInterface'));
      const currentLangLabel = st.language === 'en' ? 'English' : st.language === 'ru' ? 'Русский' : t('langAuto');
      sA.card.appendChild(createSelectRow({
        title: t('languageLabel'),
        options: [t('langAuto'), 'Русский', 'English'],
        value: currentLangLabel,
        onChange: (v) => {
          const nextLang = v === 'English' ? 'en' : v === 'Русский' ? 'ru' : 'auto';
          if (st.language !== nextLang) {
            ctx.setLanguage(nextLang);
          }
        }
      }));
      sA.card.appendChild(createSelectRow({
        title: t('themeLabel'),
        options: [t('themeDark'), t('themeLight')],
        value: st.theme === 'light' ? t('themeLight') : t('themeDark'),
        onChange: (v) => {
          const nextTheme = v === t('themeLight') ? 'light' : 'dark';
          ctx.setTheme(nextTheme);
        }
      }));
      sA.card.appendChild(createNavRow({
        title: t('interfaceSettingsNav'),
        onClick: () => ctx.pushScreen(createInterfaceSettingsScreen(ctx))
      }));
      body.appendChild(sA.sec);

      // --- Секция Б: Настройки туннеля ---
      const sB = createSection(t('secTunnel'));
      const notifyTunnel = () => {
        ctx.haptic('light');
        ctx.save();
        ctx.showTopBanner(t('tunnelRestartBanner'));
      };

      const isAndroid = Boolean(ctx.isAndroid ? ctx.isAndroid() : window.Capacitor?.isNativePlatform?.());

      if (!isAndroid) {
        const workModeOptions = [
          { value: 'auto', label: t('workModeAuto') },
          { value: 'mixed', label: t('workModeMixed') },
          { value: 'tun', label: t('workModeTun') },
          { value: 'proxy', label: t('workModeProxy') }
        ];
        sB.card.appendChild(createSelectRow({
          title: t('workModeLabel'),
          options: workModeOptions,
          value: st.tunnel.workMode || 'auto',
          onChange: (v) => {
            ctx.syncCoreMode(v);
            notifyTunnel();
          }
        }));
      }
      sB.card.appendChild(createNavRow({
        title: t('routingNav'),
        value: st.routing.activeProfile || t('notSelected'),
        onClick: () => ctx.pushScreen(createRoutingProfilesScreen(ctx))
      }));
      if (isAndroid) {
        const modeValMap = {
          off: t('modeOff'),
          on: t('modeOn'),
          bypass: t('modeBypass'),
          'Выключено': t('modeOff'),
          'Включено': t('modeOn'),
          'Обход': t('modeBypass')
        };
        sB.card.appendChild(createNavRow({
          title: t('perAppProxyNav'),
          value: modeValMap[st.perAppProxy.mode] || t('modeOff'),
          onClick: () => ctx.pushScreen(createPerAppProxyScreen(ctx))
        }));
      }
      sB.card.appendChild(createSwitchRow({
        title: t('fragmentationLabel'),
        checked: st.tunnel.fragmentation,
        onChange: (v) => { st.tunnel.fragmentation = v; notifyTunnel(); }
      }));
      sB.card.appendChild(createSwitchRow({
        title: t('muxLabel'),
        checked: st.tunnel.mux,
        onChange: (v) => { st.tunnel.mux = v; notifyTunnel(); }
      }));
      sB.card.appendChild(createSelectRow({
        title: t('ipTypeLabel'),
        options: ['IPv4', 'IPv6', 'Auto'],
        value: st.tunnel.ipType,
        onChange: (v) => { st.tunnel.ipType = v; notifyTunnel(); }
      }));
      sB.card.appendChild(createNavRow({
        title: t('inboundsNav'),
        onClick: () => ctx.pushScreen(createInboundsScreen(ctx))
      }));
      body.appendChild(sB.sec);

      // --- Секция В: Расширенные настройки ---
      const sC = createSection(t('secAdvanced'));
      sC.card.appendChild(createNavRow({
        title: t('vpnSettingsNav'),
        onClick: () => ctx.pushScreen(createVpnSettingsScreen(ctx))
      }));
      sC.card.appendChild(createNavRow({
        title: t('subscriptionsNav'),
        onClick: () => ctx.pushScreen(createSubscriptionsScreen(ctx))
      }));
      sC.card.appendChild(createNavRow({
        title: t('pingNav'),
        value: st.pingMethod,
        onClick: () => ctx.pushScreen(createPingSettingsScreen(ctx))
      }));
      sC.card.appendChild(createSwitchRow({
        title: t('allowLanLabel'),
        checked: st.advanced.allowLan,
        onChange: (v) => { st.advanced.allowLan = v; ctx.save(); ctx.haptic('light'); }
      }));
      sC.card.appendChild(createSwitchRow({
        title: t('autoStartLabel'),
        checked: st.advanced.autoStart,
        onChange: (v) => { st.advanced.autoStart = v; ctx.save(); ctx.haptic('light'); }
      }));
      body.appendChild(sC.sec);

      // --- Секция Г: Другие настройки ---
      const sD = createSection(t('secOther'));
      sD.card.appendChild(createSwitchRow({
        title: t('betaLabel'),
        checked: st.other.beta,
        onChange: (v) => { st.other.beta = v; ctx.save(); ctx.haptic('light'); }
      }));
      sD.card.appendChild(createNavRow({
        title: t('checkUpdateNav'),
        onClick: () => {
          ctx.haptic('light');
          ctx.showTopBanner(t('noUpdatesBanner'));
        }
      }));
      sD.card.appendChild(createNavRow({
        title: t('statsNav'),
        onClick: () => ctx.pushScreen(createStatsScreen(ctx))
      }));
      sD.card.appendChild(createNavRow({
        title: t('logsNav'),
        onClick: () => ctx.pushScreen(createLogsScreen(ctx))
      }));
      body.appendChild(sD.sec);

      // Reset Button
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ui-danger-btn';
      resetBtn.textContent = t('resetBtn');
      let confirmResetPending = false;
      let resetTimer = null;
      resetBtn.addEventListener('click', () => {
        ctx.haptic('medium');
        if (!confirmResetPending) {
          confirmResetPending = true;
          resetBtn.textContent = t('resetConfirmBtn');
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => {
            confirmResetPending = false;
            resetBtn.textContent = t('resetBtn');
          }, 3200);
          return;
        }
        clearTimeout(resetTimer);
        ctx.resetAll();
      });
      body.appendChild(resetBtn);

      // --- Информация ---
      const sInfo = createSection(t('secInfo'));
      sInfo.card.appendChild(createNavRow({
        title: t('faqNav'),
        onClick: () => ctx.pushScreen(createFaqScreen(ctx))
      }));
      sInfo.card.appendChild(createNavRow({
        title: t('urlSchemesNav'),
        onClick: () => ctx.pushScreen(createUrlSchemesScreen(ctx))
      }));
      sInfo.card.appendChild(createNavRow({
        title: t('infoNav'),
        onClick: () => ctx.pushScreen(createAboutInfoScreen(ctx))
      }));
      body.appendChild(sInfo.sec);
    });
  }

  // =========================================================================
  // 5. Sub-screen: Настройки интерфейса (Language, Theme, Speed, Font Size)
  // =========================================================================
  function createInterfaceSettingsScreen(ctx) {
    const t = ctx.t;
    const st = ctx.settings;
    const isLarge = st.fontSize === 'large' || st.fontSize === 'Большой';

    return buildScreenShell(t('interfaceSettingsNav'), {
      screenId: 'interfaceSettings',
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const s = createSection(t('notifAndTextSection'));
      s.card.appendChild(createSwitchRow({
        title: t('showSpeedLabel'),
        subtitle: t('showSpeedSub'),
        checked: st.showSpeedInNotif,
        onChange: (v) => { st.showSpeedInNotif = v; ctx.save(); ctx.haptic('light'); }
      }));
      s.card.appendChild(createSelectRow({
        title: t('fontSizeLabel'),
        options: [t('fontNormal'), t('fontLarge')],
        value: isLarge ? t('fontLarge') : t('fontNormal'),
        onChange: (v) => {
          const nextSize = v === t('fontLarge') ? 'large' : 'normal';
          st.fontSize = nextSize;
          ctx.applyFontSize(nextSize);
          ctx.save();
          ctx.haptic('light');
        }
      }));
      body.appendChild(s.sec);
    });
  }

  // =========================================================================
  // 6. Sub-screens: Маршрутизация -> Правила -> Редактор
  // =========================================================================
  function createRoutingProfilesScreen(ctx) {
    const t = ctx.t;
    const rt = ctx.settings.routing;
    return buildScreenShell(t('routingNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sUA = createSection(t('paramsSection'));
      sUA.card.appendChild(createSelectRow({
        title: 'User-Agent',
        options: ['chrome-android', 'safari-ios', 'firefox-desktop', 'happ-client'],
        value: rt.userAgent,
        onChange: (v) => {
          rt.userAgent = v;
          ctx.save();
          ctx.showTopBanner(t('tunnelRestartBanner'));
        }
      }));
      body.appendChild(sUA.sec);

      const info = document.createElement('div');
      info.className = 'ui-info-box';
      info.innerHTML = `
        <div class="ui-info-title">${t('routingRulesInfoTitle')}</div>
        <div class="ui-info-desc">${t('routingRulesInfoHtml')}</div>
      `;
      body.appendChild(info);

      const sProf = createSection(t('profilesListSection'));
      const renderProfiles = () => {
        sProf.card.innerHTML = '';
        if (!rt.profiles || rt.profiles.length === 0) {
          sProf.card.appendChild(createStaticRow({
            title: t('noProfilesTitle'),
            subtitle: t('noProfilesSub')
          }));
        } else {
          rt.profiles.forEach((prof) => {
            sProf.card.appendChild(createNavRow({
              title: prof.name,
              value: prof.name === rt.activeProfile ? t('activeBadge') : '',
              onClick: () => ctx.pushScreen(createRoutingRulesScreen(ctx, prof, renderProfiles))
            }));
          });
        }
      };
      renderProfiles();
      body.appendChild(sProf.sec);

      const addProfBtn = document.createElement('button');
      addProfBtn.type = 'button';
      addProfBtn.className = 'ui-action-btn';
      addProfBtn.textContent = t('createProfileBtn');
      addProfBtn.addEventListener('click', () => {
        ctx.haptic('light');
        const newProf = {
          id: `prof-${Date.now()}`,
          name: `${t('profileDefaultPrefix')} ${rt.profiles.length + 1}`,
          geositeUpdated: '',
          globalProxy: false,
          order: 'block → direct → proxy',
          fakeDns: false,
          domainStrategy: 'Prefer IPv4',
          remoteDnsType: 'UDP',
          remoteDnsDomain: '',
          remoteDnsIp: '1.1.1.1',
          localDnsType: 'UDP',
          localDnsDomain: 'dns.yandex.ru',
          localDnsIp: '77.88.8.8',
          rules: { proxy: '', direct: '', block: '' }
        };
        rt.profiles.push(newProf);
        rt.activeProfile = newProf.name;
        ctx.save();
        renderProfiles();
        ctx.pushScreen(createRoutingRulesScreen(ctx, newProf, renderProfiles));
      });
      body.appendChild(addProfBtn);
    });
  }

  function createRoutingRulesScreen(ctx, prof, onListChange) {
    const t = ctx.t;
    const rt = ctx.settings.routing;
    const notifyTunnel = () => {
      ctx.haptic('light');
      ctx.save();
      ctx.showTopBanner(t('tunnelRestartBanner'));
    };

    return buildScreenShell(t('routingRulesTitle'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sHead = createSection(t('profileSection'));
      sHead.card.appendChild(createInputField({
        label: t('headerInputLabel'),
        value: prof.name,
        placeholder: t('headerInputPlaceholder'),
        onInput: (v) => {
          const wasActive = rt.activeProfile === prof.name;
          prof.name = v;
          if (wasActive) rt.activeProfile = v || t('profileDefaultPrefix');
          ctx.save();
          onListChange?.();
        }
      }).wrap);
      sHead.card.appendChild(createSwitchRow({
        title: t('activeProfileToggleLabel'),
        checked: rt.activeProfile === prof.name,
        onChange: (v) => {
          rt.activeProfile = v ? prof.name : '';
          onListChange?.();
          ctx.haptic('light');
          ctx.save();
          if (ctx.isConnected()) {
            ctx.restartTunnelIfConnected?.();
          } else {
            ctx.showTopBanner(t('tunnelRestartBanner'));
          }
        }
      }));
      body.appendChild(sHead.sec);

      const sGeo = createSection(t('geoFilesSection'));
      sGeo.card.appendChild(createStaticRow({
        title: 'sing-box',
        subtitle: 'Встроенные правила доменов (.ru / .рф / .su) • без .dat',
        value: 'Активно'
      }));
      body.appendChild(sGeo.sec);

      const sManual = createSection(t('manualRulesSection'));
      sManual.card.appendChild(createSwitchRow({
        title: t('globalProxyLabel'),
        checked: prof.globalProxy,
        onChange: (v) => { prof.globalProxy = v; notifyTunnel(); }
      }));
      sManual.card.appendChild(createNavRow({
        title: t('ruleProxy'),
        onClick: () => ctx.pushScreen(createRuleEditorScreen(ctx, prof, t('ruleProxy'), 'proxy'))
      }));
      sManual.card.appendChild(createNavRow({
        title: t('ruleDirect'),
        onClick: () => ctx.pushScreen(createRuleEditorScreen(ctx, prof, t('ruleDirect'), 'direct'))
      }));
      sManual.card.appendChild(createNavRow({
        title: t('ruleBlock'),
        onClick: () => ctx.pushScreen(createRuleEditorScreen(ctx, prof, t('ruleBlock'), 'block'))
      }));
      sManual.card.appendChild(createSelectRow({
        title: t('routingOrderLabel'),
        options: [
          'block → direct → proxy',
          'direct → block → proxy',
          'proxy → direct → block'
        ],
        value: prof.order,
        onChange: (v) => { prof.order = v; notifyTunnel(); }
      }));
      body.appendChild(sManual.sec);

      const sDom = createSection(t('domainSettingsSection'));
      sDom.card.appendChild(createSwitchRow({
        title: t('fakeDnsLabel'),
        checked: prof.fakeDns,
        onChange: (v) => { prof.fakeDns = v; notifyTunnel(); }
      }));
      const normalizeStrategy = (s) => {
        if (s === 'IPOnDemand' || s === 'IPv4 Only') return 'IPv4 Only';
        if (s === 'Prefer IPv6') return 'Prefer IPv6';
        return 'Prefer IPv4';
      };
      sDom.card.appendChild(createSelectRow({
        title: t('domainStrategyLabel'),
        options: ['Prefer IPv4', 'IPv4 Only', 'Prefer IPv6'],
        value: normalizeStrategy(prof.domainStrategy),
        onChange: (v) => { prof.domainStrategy = v; notifyTunnel(); }
      }));
      body.appendChild(sDom.sec);

      const normalizeDnsType = (dt) => (dt === 'DoH' ? 'DoH' : 'UDP');
      const sRemDns = createSection(t('remoteDnsSection'));
      sRemDns.card.appendChild(createSelectRow({
        title: t('dnsTypeLabel'),
        options: ['UDP', 'DoH'],
        value: normalizeDnsType(prof.remoteDnsType),
        onChange: (v) => { prof.remoteDnsType = v; notifyTunnel(); }
      }));
      sRemDns.card.appendChild(createInputField({
        label: t('remoteDomainLabel'),
        value: prof.remoteDnsDomain,
        placeholder: 'dns.google',
        mono: true,
        onInput: (v) => { prof.remoteDnsDomain = v; ctx.save(); }
      }).wrap);
      sRemDns.card.appendChild(createInputField({
        label: t('remoteIpLabel'),
        value: prof.remoteDnsIp,
        placeholder: '8.8.8.8',
        mono: true,
        onInput: (v) => { prof.remoteDnsIp = v; ctx.save(); }
      }).wrap);
      body.appendChild(sRemDns.sec);

      const sLocDns = createSection(t('localDnsSection'));
      sLocDns.card.appendChild(createSelectRow({
        title: t('dnsTypeLabel'),
        options: ['UDP', 'DoH'],
        value: normalizeDnsType(prof.localDnsType),
        onChange: (v) => { prof.localDnsType = v; notifyTunnel(); }
      }));
      sLocDns.card.appendChild(createInputField({
        label: t('localDomainLabel'),
        value: prof.localDnsDomain,
        placeholder: 'dns.yandex.ru',
        mono: true,
        onInput: (v) => { prof.localDnsDomain = v; ctx.save(); }
      }).wrap);
      sLocDns.card.appendChild(createInputField({
        label: t('localIpLabel'),
        value: prof.localDnsIp,
        placeholder: '77.88.8.8',
        mono: true,
        onInput: (v) => { prof.localDnsIp = v; ctx.save(); }
      }).wrap);
      body.appendChild(sLocDns.sec);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ui-danger-btn';
      delBtn.textContent = t('deleteProfileBtn');
      delBtn.addEventListener('click', () => {
        ctx.haptic('medium');
        rt.profiles = rt.profiles.filter((p) => p.id !== prof.id);
        rt.activeProfile = rt.profiles[0]?.name || '';
        ctx.save();
        onListChange?.();
        ctx.showToast(t('toastProfileDeleted'));
        ctx.popScreen();
      });
      body.appendChild(delBtn);
    });
  }

  function createRuleEditorScreen(ctx, prof, title, key) {
    const t = ctx.t;
    let draftText = prof.rules[key] || '';

    return buildScreenShell(title, {
      onBack: () => ctx.popScreen(),
      backLabel: t('back'),
      rightAction: {
        label: t('save'),
        className: 'nav-action-btn is-primary',
        onClick: () => {
          prof.rules[key] = draftText;
          ctx.save();
          ctx.haptic('success');
          ctx.showTopBanner(t('tunnelRestartBanner'));
          ctx.popScreen();
        }
      }
    }, (body) => {
      const sEdit = createSection(t('domainsCidrSection'));
      sEdit.card.appendChild(createInputField({
        label: t('rulesPerLineLabel'),
        value: draftText,
        placeholder: 'domain:example.com\ngeosite:category-ads',
        mono: true,
        multiline: true,
        editor: true,
        onInput: (v) => { draftText = v; }
      }).wrap);
      body.appendChild(sEdit.sec);

      const sTags = createSection(t('tagsHelpSection'));
      sTags.card.appendChild(createNavRow({
        title: t('showGeositeTags'),
        onClick: () => ctx.showToast(t('toastGeositeTags'))
      }));
      sTags.card.appendChild(createNavRow({
        title: t('showGeoipTags'),
        onClick: () => ctx.showToast(t('toastGeoipTags'))
      }));
      body.appendChild(sTags.sec);
    });
  }

  // =========================================================================
  // 7. Sub-screen: Прокси для выбранных приложений
  // =========================================================================
  function createPerAppProxyScreen(ctx) {
    const t = ctx.t;
    const appCfg = ctx.settings.perAppProxy;
    let searchQuery = '';

    const normalizeMode = (m) => {
      if (m === 'on' || m === 'Включено') return 'on';
      if (m === 'bypass' || m === 'Обход') return 'bypass';
      return 'off';
    };

    const modeLabels = { off: t('modeOff'), on: t('modeOn'), bypass: t('modeBypass') };
    const modeDescMap = { off: t('modeDescOff'), on: t('modeDescOn'), bypass: t('modeDescBypass') };

    return buildScreenShell(t('perAppTitle'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sMode = createSection(t('workModeSection'));
      const curKey = normalizeMode(appCfg.mode);

      const descBox = document.createElement('div');
      descBox.className = 'ui-info-box';
      descBox.innerHTML = `<div class="ui-info-desc">${modeDescMap[curKey]}</div>`;

      sMode.card.appendChild(createSelectRow({
        title: t('proxyModeLabel'),
        options: [t('modeOff'), t('modeOn'), t('modeBypass')],
        value: modeLabels[curKey],
        onChange: (v) => {
          const nextKey = v === t('modeOn') ? 'on' : v === t('modeBypass') ? 'bypass' : 'off';
          appCfg.mode = nextKey;
          ctx.save();
          ctx.savePerAppProxy?.(appCfg);
          descBox.querySelector('.ui-info-desc').textContent = modeDescMap[nextKey];
          if (ctx.isConnected()) {
            ctx.restartTunnelIfConnected?.();
          } else {
            ctx.showTopBanner(t('tunnelRestartBanner'));
          }
        }
      }));
      body.appendChild(sMode.sec);
      body.appendChild(descBox);

      const sList = createSection(t('appsSection'));
      const listContainer = document.createElement('div');
      let isLoadingApps = false;

      if (!Array.isArray(appCfg.selectedPackages)) {
        appCfg.selectedPackages = (appCfg.apps || []).filter((a) => a.enabled).map((a) => a.pkg);
      }
      const selectedSet = new Set(appCfg.selectedPackages);

      const renderApps = () => {
        listContainer.innerHTML = '';
        if (isLoadingApps) {
          listContainer.appendChild(createStaticRow({
            title: t('loadingAppsTitle'),
            subtitle: ''
          }));
          return;
        }
        const q = searchQuery.trim().toLowerCase();
        const filtered = (appCfg.apps || []).filter(
          (a) => !q || a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q)
        );
        if (filtered.length === 0) {
          listContainer.appendChild(createStaticRow({
            title: appCfg.apps?.length ? t('nothingFound') : t('noAppsTitle'),
            subtitle: appCfg.apps?.length ? t('changeSearchSub') : t('noAppsSub')
          }));
          return;
        }
        filtered.forEach((app) => {
          const isChecked = selectedSet.has(app.pkg);
          const row = createSwitchRow({
            title: app.name,
            subtitle: app.pkg,
            checked: isChecked,
            onChange: (v) => {
              app.enabled = v;
              if (v) selectedSet.add(app.pkg);
              else selectedSet.delete(app.pkg);
              appCfg.selectedPackages = Array.from(selectedSet);
              ctx.save();
              ctx.savePerAppProxy?.(appCfg);
              if (ctx.isConnected()) {
                ctx.restartTunnelIfConnected?.();
              } else {
                ctx.showTopBanner(t('tunnelRestartBanner'));
              }
            }
          });
          const badge = document.createElement('div');
          badge.className = 'app-icon-badge';
          if (app.icon && app.icon.startsWith('data:image/')) {
            const img = document.createElement('img');
            img.src = app.icon;
            img.alt = '';
            img.className = 'app-icon-img';
            img.width = 32;
            img.height = 32;
            badge.appendChild(img);
          } else {
            badge.textContent = (app.name || '?').slice(0, 1).toUpperCase();
          }
          row.insertBefore(badge, row.firstChild);
          listContainer.appendChild(row);
        });
      };

      sList.card.appendChild(createInputField({
        label: t('searchLabel'),
        placeholder: t('searchPlaceholder'),
        onInput: (v) => {
          searchQuery = v;
          renderApps();
        }
      }).wrap);
      sList.card.appendChild(listContainer);
      renderApps();
      body.appendChild(sList.sec);

      if (ctx.isAndroid() && ctx.getInstalledApps) {
        isLoadingApps = true;
        renderApps();
        ctx.getInstalledApps()
          .then((apps) => {
            isLoadingApps = false;
            if (Array.isArray(apps) && apps.length > 0) {
              appCfg.apps = apps.map((a) => ({
                name: a.name,
                pkg: a.pkg,
                icon: a.icon || '',
                enabled: selectedSet.has(a.pkg)
              }));
              ctx.save();
            }
            renderApps();
          })
          .catch(() => {
            isLoadingApps = false;
            renderApps();
          });
      }
    });
  }

  // =========================================================================
  // 8. Sub-screen: Inbounds
  // =========================================================================
  function createInboundsScreen(ctx) {
    const t = ctx.t;
    const inb = ctx.settings.inbounds;
    const notifyTunnel = () => {
      ctx.haptic('light');
      ctx.save();
      ctx.showTopBanner(t('tunnelRestartBanner'));
    };

    const authLabels = {
      auto: t('authAuto'),
      manual: t('authManual'),
      json: t('authJson'),
      disable: t('authDisable'),
      'Авто': t('authAuto'),
      'Вручную': t('authManual'),
      'Из JSON': t('authJson'),
      'Отключить': t('authDisable')
    };

    return buildScreenShell(t('inboundsNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sSocks = createSection('Socks');
      sSocks.card.appendChild(createInputField({
        label: t('socksPortLabel'),
        value: inb.socksPort,
        mono: true,
        onInput: (v) => { inb.socksPort = v; notifyTunnel(); }
      }).wrap);
      sSocks.card.appendChild(createSelectRow({
        title: t('authModeLabel'),
        options: [t('authAuto'), t('authManual'), t('authJson'), t('authDisable')],
        value: authLabels[inb.authMode] || t('authDisable'),
        onChange: (v) => {
          inb.authMode = v === t('authAuto') ? 'auto' : v === t('authManual') ? 'manual' : v === t('authJson') ? 'json' : 'disable';
          notifyTunnel();
        }
      }));
      sSocks.card.appendChild(createInputField({
        label: t('userLabel'),
        value: inb.user,
        placeholder: 'username',
        onInput: (v) => { inb.user = v; ctx.save(); }
      }).wrap);
      sSocks.card.appendChild(createInputField({
        label: t('passwordLabel'),
        value: inb.password,
        placeholder: '••••••••',
        type: 'password',
        onInput: (v) => { inb.password = v; ctx.save(); }
      }).wrap);
      body.appendChild(sSocks.sec);

      const sHttp = createSection('Http');
      sHttp.card.appendChild(createSwitchRow({
        title: t('enableHttpLabel'),
        checked: inb.httpEnabled,
        onChange: (v) => { inb.httpEnabled = v; notifyTunnel(); }
      }));
      body.appendChild(sHttp.sec);
    });
  }

  // =========================================================================
  // 9. Sub-screens: Настройки VPN, Подписки, Пинг
  // =========================================================================
  function createVpnSettingsScreen(ctx) {
    const t = ctx.t;
    const vpn = ctx.settings.vpn;
    const countRoutes = () => {
      const lines = (vpn.excludedRoutes || '').split('\n').map((l) => l.trim()).filter(Boolean);
      return t('recordsCount', { n: lines.length });
    };
    const saveVpn = () => {
      ctx.save();
      ctx.haptic('light');
    };

    return buildScreenShell(t('vpnSettingsNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sMain = createSection(t('mainParamsSection'));
      sMain.card.appendChild(createSwitchRow({
        title: t('useLocalDnsLabel'),
        checked: vpn.localDns,
        onChange: (v) => { vpn.localDns = v; saveVpn(); }
      }));
      sMain.card.appendChild(createInputField({
        label: t('localDnsPortLabel'),
        value: vpn.localDnsPort,
        mono: true,
        onInput: (v) => { vpn.localDnsPort = v; ctx.save(); }
      }).wrap);
      sMain.card.appendChild(createSwitchRow({
        title: t('dnsFromJsonLabel'),
        checked: vpn.dnsFromJson,
        onChange: (v) => { vpn.dnsFromJson = v; saveVpn(); }
      }));
      sMain.card.appendChild(createSwitchRow({
        title: t('sniffingLabel'),
        checked: vpn.sniffing,
        onChange: (v) => { vpn.sniffing = v; saveVpn(); }
      }));
      sMain.card.appendChild(createSelectRow({
        title: t('vpnModeLabel'),
        options: ['VPN', 'Proxy Only'],
        value: vpn.mode,
        onChange: (v) => { vpn.mode = v; saveVpn(); }
      }));
      sMain.card.appendChild(createSwitchRow({
        title: t('resolveServerLabel'),
        checked: vpn.resolveServer,
        onChange: (v) => { vpn.resolveServer = v; saveVpn(); }
      }));

      const exclRow = createNavRow({
        title: t('excludedRoutesNav'),
        value: countRoutes(),
        onClick: () => ctx.pushScreen(createExcludedRoutesScreen(ctx, () => {
          const valEl = exclRow.querySelector('.ui-row-value');
          if (valEl) valEl.textContent = countRoutes();
        }))
      });
      sMain.card.appendChild(exclRow);
      body.appendChild(sMain.sec);

      const sBg = createSection(t('bgSettingsSection'));
      sBg.card.appendChild(createNavRow({
        title: t('bgActivityNav'),
        value: t('unrestricted'),
        onClick: () => ctx.showToast(t('toastBgAllowed'))
      }));
      body.appendChild(sBg.sec);
    });
  }

  function createExcludedRoutesScreen(ctx, onUpdated) {
    const t = ctx.t;
    const vpn = ctx.settings.vpn;
    let routes = vpn.excludedRoutes || '';
    return buildScreenShell(t('excludedRoutesNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back'),
      rightAction: {
        label: t('save'),
        className: 'nav-action-btn is-primary',
        onClick: () => {
          vpn.excludedRoutes = routes;
          ctx.save();
          onUpdated?.();
          ctx.haptic('success');
          ctx.showToast(t('toastRoutesSaved'));
          ctx.popScreen();
        }
      }
    }, (body) => {
      const s = createSection(t('cidrSubnetsSection'));
      s.card.appendChild(createInputField({
        label: t('subnetsListLabel'),
        value: routes,
        placeholder: '10.0.0.0/8\n192.168.0.0/16',
        mono: true,
        multiline: true,
        editor: true,
        onInput: (v) => { routes = v; }
      }).wrap);
      body.appendChild(s.sec);
    });
  }

  function createSubscriptionsScreen(ctx) {
    const t = ctx.t;
    const subs = ctx.settings.subscriptions;
    return buildScreenShell(t('subscriptionsNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const s = createSection(t('updateSection'));
      s.card.appendChild(createSwitchRow({
        title: t('noDuplicatesLabel'),
        checked: subs.noDuplicates,
        onChange: (v) => { subs.noDuplicates = v; ctx.save(); ctx.haptic('light'); }
      }));
      s.card.appendChild(createSwitchRow({
        title: t('okHttpLegacyLabel'),
        checked: subs.okHttpLegacy,
        onChange: (v) => { subs.okHttpLegacy = v; ctx.save(); ctx.haptic('light'); }
      }));
      body.appendChild(s.sec);

      const info = document.createElement('div');
      info.className = 'ui-info-box';
      info.innerHTML = `
        <div class="ui-info-title">${t('settingsMovedTitle')}</div>
        <div class="ui-info-desc">${t('settingsMovedDesc')}</div>
      `;
      body.appendChild(info);
    });
  }

  function createPingSettingsScreen(ctx) {
    const t = ctx.t;
    return buildScreenShell(t('pingNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const s = createSection(t('pingMethodSection'));
      s.card.appendChild(createSelectRow({
        title: t('pingMethodLabel'),
        options: ['TCPing', 'ICMP', 'URL-Test (204)'],
        value: ctx.settings.pingMethod,
        onChange: (v) => { ctx.settings.pingMethod = v; ctx.save(); ctx.haptic('light'); }
      }));
      body.appendChild(s.sec);
    });
  }

  // =========================================================================
  // 10. Sub-screens: Статистика и Логи
  // =========================================================================
  function createStatsScreen(ctx) {
    const t = ctx.t;
    const stats = ctx.getLiveStats();
    return buildScreenShell(t('statsTitle'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sSrv = createSection(t('statsServerSec'));
      sSrv.card.appendChild(createStaticRow({ title: t('statsStartTime'), value: stats.startTime }));
      sSrv.card.appendChild(createStaticRow({ title: t('statsDuration'), value: stats.duration }));
      body.appendChild(sSrv.sec);

      const sSpd = createSection(t('statsSpeedSec'));
      sSpd.card.appendChild(createStaticRow({ title: t('statsIncoming'), value: stats.speedDown }));
      sSpd.card.appendChild(createStaticRow({ title: t('statsOutgoing'), value: stats.speedUp }));
      body.appendChild(sSpd.sec);

      const sPrx = createSection(t('statsProxyTrafficSec'));
      sPrx.card.appendChild(createStaticRow({ title: t('statsIncoming'), value: stats.proxyIn }));
      sPrx.card.appendChild(createStaticRow({ title: t('statsOutgoing'), value: stats.proxyOut }));
      body.appendChild(sPrx.sec);

      const sDir = createSection(t('statsDirectTrafficSec'));
      sDir.card.appendChild(createStaticRow({ title: t('statsIncoming'), value: stats.directIn }));
      sDir.card.appendChild(createStaticRow({ title: t('statsOutgoing'), value: stats.directOut }));
      body.appendChild(sDir.sec);
    });
  }

  function createLogsScreen(ctx) {
    const t = ctx.t;
    const logs = ctx.settings.logs;
    const sessionLogs = ctx.getSessionLogs();
    return buildScreenShell(t('logsNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sCore = createSection(t('coreSection'));
      sCore.card.appendChild(createSelectRow({
        title: t('coreLogsLabel'),
        options: ['auto', 'debug', 'info', 'warning', 'error', 'none'],
        value: logs.coreLevel,
        onChange: (v) => { logs.coreLevel = v; ctx.save(); ctx.haptic('light'); }
      }));
      sCore.card.appendChild(createNavRow({
        title: t('viewLogsNav'),
        value: sessionLogs.length ? t('recordsShort', { n: sessionLogs.length }) : '',
        onClick: () => ctx.pushScreen(createLogViewerScreen(ctx, t('coreLogsLabel'), sessionLogs.join('\n')))
      }));
      body.appendChild(sCore.sec);

      const sFiles = createSection(t('logFilesSection'));
      if (sessionLogs.length === 0) {
        sFiles.card.appendChild(createStaticRow({
          title: t('noLogsTitle'),
          subtitle: t('noLogsSub')
        }));
      } else {
        sFiles.card.appendChild(createNavRow({
          title: 'session_log.txt',
          subtitle: t('eventsCount', { n: sessionLogs.length }),
          onClick: () => ctx.pushScreen(createLogViewerScreen(ctx, 'session_log.txt', sessionLogs.join('\n')))
        }));
      }
      body.appendChild(sFiles.sec);

      const sXray = createSection(t('xrayFilesSection'));
      const servers = ctx.getAllServers();
      if (servers.length === 0 || sessionLogs.length === 0) {
        sXray.card.appendChild(createStaticRow({
          title: t('noLogsTitle'),
          subtitle: t('noLogsXraySub')
        }));
      } else {
        servers.forEach((srv) => {
          const row = createNavRow({
            title: `${srv.name} · xray.log`,
            subtitle: `${srv.proto}`,
            onClick: () => ctx.pushScreen(createLogViewerScreen(ctx, `${srv.name} · xray.log`, sessionLogs.join('\n')))
          });
          const flag = document.createElement('img');
          flag.src = srv.flag;
          flag.alt = '';
          flag.className = 'server-flag';
          flag.width = 26;
          flag.height = 17;
          row.insertBefore(flag, row.firstChild);
          sXray.card.appendChild(row);
        });
      }
      body.appendChild(sXray.sec);
    });
  }

  function createLogViewerScreen(ctx, fileTitle, content = '') {
    const t = ctx.t;
    return buildScreenShell(fileTitle, {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const s = createSection(t('logContentSection'));
      s.card.appendChild(createInputField({
        label: t('eventLogLabel'),
        value: content,
        placeholder: t('noLogsTitle'),
        mono: true,
        multiline: true,
        editor: true
      }).wrap);
      body.appendChild(s.sec);
    });
  }

  // =========================================================================
  // 11. Sub-screens: FAQ, Схемы URL-адресов, Информация
  // =========================================================================
  function createFaqScreen(ctx) {
    const t = ctx.t;
    return buildScreenShell(t('faqNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const items = ctx.tRaw('faqItems') || [];
      items.forEach((it) => {
        const box = document.createElement('div');
        box.className = 'ui-info-box';
        box.innerHTML = `<div class="ui-info-title">${it.q}</div><div class="ui-info-desc">${it.a}</div>`;
        body.appendChild(box);
      });
    });
  }

  function createUrlSchemesScreen(ctx) {
    const t = ctx.t;
    return buildScreenShell(t('urlSchemesTitle'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const schemes = [
        { title: t('schemeConnect'), code: 'yozh://connect' },
        { title: t('schemeDisconnect'), code: 'yozh://disconnect' },
        { title: t('schemeToggle'), code: 'yozh://toggle' },
        { title: t('schemeAdd'), code: 'yozh://add/<url>' },
        { title: t('schemeRouting'), code: 'yozh://routing/add/<json>' }
      ];
      const s = createSection(t('availableCmdsSection'));
      schemes.forEach((sc) => {
        const row = createNavRow({
          title: sc.title,
          subtitle: sc.code,
          onClick: () => {
            ctx.haptic('light');
            ctx.showToast(t('toastCopied', { code: sc.code }));
          }
        });
        s.card.appendChild(row);
      });
      body.appendChild(s.sec);
    });
  }

  function createLegalTextScreen(ctx, title, text) {
    const t = ctx.t;
    return buildScreenShell(title, {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const box = document.createElement('div');
      box.className = 'ui-info-box';
      box.innerHTML = `<div class="ui-info-desc" style="color:var(--text-primary);font-size:calc(13px * var(--font-scale));line-height:1.55;">${text}</div>`;
      body.appendChild(box);
    });
  }

  function createAboutInfoScreen(ctx) {
    const t = ctx.t;
    return buildScreenShell(t('infoNav'), {
      onBack: () => ctx.popScreen(),
      backLabel: t('back')
    }, (body) => {
      const sApp = createSection(t('aboutAppSection'));
      sApp.card.appendChild(createStaticRow({ title: t('xrayVersionLabel'), value: '0.0.0' }));
      sApp.card.appendChild(createStaticRow({ title: t('wgVersionLabel'), value: '0.0.0' }));
      sApp.card.appendChild(createStaticRow({ title: t('appVersionLabel'), value: '0.0.0' }));
      body.appendChild(sApp.sec);

      const sLinks = createSection(t('linksSection'));
      sLinks.card.appendChild(createNavRow({
        title: t('termsTitle'),
        onClick: () => ctx.pushScreen(createLegalTextScreen(ctx, t('termsTitle'), t('termsText')))
      }));
      sLinks.card.appendChild(createNavRow({
        title: t('privacyTitle'),
        onClick: () => ctx.pushScreen(createLegalTextScreen(ctx, t('privacyTitle'), t('privacyText')))
      }));
      sLinks.card.appendChild(createNavRow({
        title: 'Third-Party Libraries',
        onClick: () => { ctx.haptic('light'); ctx.showToast(`Third-Party Libraries ${t('demoSuffix')}`); }
      }));
      ['Email', 'Telegram'].forEach((linkTitle) => {
        const label = linkTitle === 'Telegram' && ctx.getEffectiveLanguage() !== 'en' ? 'Телеграм' : linkTitle;
        const disabledRow = createStaticRow({
          title: label,
          value: t('soonLabel')
        });
        disabledRow.classList.add('is-disabled');
        sLinks.card.appendChild(disabledRow);
      });
      body.appendChild(sLinks.sec);

      const sDev = createSection(t('deviceSection'));
      sDev.card.appendChild(createStaticRow({ title: t('androidVersionLabel'), value: t('autoDetected') }));
      sDev.card.appendChild(createStaticRow({ title: t('deviceModelLabel'), value: t('autoDetected') }));
      sDev.card.appendChild(createStaticRow({ title: 'HWID', value: t('generatedInApp') }));
      body.appendChild(sDev.sec);
    });
  }

  return {
    createQrScannerScreen,
    createAddSubscriptionScreen,
    createProfileEditorScreen,
    createSettingsScreen,
    createInterfaceSettingsScreen,
    createRoutingProfilesScreen
  };
})();
