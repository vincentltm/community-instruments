/* MultiTouch Bootloader UI for Synthux Community Projects.
   Fetches prebuilt MultiTouch binaries, spoken clips, catalog.json, and multitouch_boot.bin
   from MULTITOUCH_BASE (which can be pointed to a Synthux-owned MultiTouch Pages deploy). */
(() => {
  'use strict';

  const MULTITOUCH_BASE = (
    window.MULTITOUCH_BASE ||
    new URLSearchParams(location.search).get('multitouch') ||
    'https://vincentltm.github.io/MultiTouch/'
  ).replace(/\/?$/, '/');

  const BANKS = [
    { idx: 0, letter: 'A', label: 'Bank A · Official (Up)' },
    { idx: 1, letter: 'B', label: 'Bank B · Residency 2026 (Center)' },
    { idx: 2, letter: 'C', label: 'Bank C · Community (Down)' },
  ];

  // Fill middle row (P03..P07) -> bottom row (P08..P09) -> top row (P00, P01, P02)
  const PAD_FILL_ORDER = [3, 4, 5, 6, 7, 8, 9, 0, 1, 2];

  const COLLECTIONS = [
    { id: 'official',  title: 'Official Synthux' },
    { id: 'residency', title: 'Residency 2026' },
    { id: 'community', title: 'Community' },
  ];

  const q = (root, sel) => root.querySelector(sel);
  const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const assetUrl = (rel) => (/^https?:\/\//i.test(rel) ? rel : `${MULTITOUCH_BASE}${String(rel).replace(/^\/+/, '')}`);

  const fetchBuf = async (rel) => {
    const url = assetUrl(rel);
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${url} (${r.status})`);
    return r.arrayBuffer();
  };

  function mountUi(mount) {
    mount.innerHTML = `
      <div class="collection-head mt-head">
        <div>
          <h2 id="multitouch-heading">MultiTouch Bootloader</h2>
          <p class="lead">Switch instruments directly on Touch 2 across Left Switch banks. <a href="https://github.com/vincentltm/MultiTouch" target="_blank" rel="noopener noreferrer">MultiTouch on GitHub ↗</a></p>
        </div>
        <div class="mt-controls">
          <button type="button" class="btn-outline" id="mtBtnConnect">Connect</button>
          <button type="button" class="btn-outline" id="mtBtnDownload">Download Pack</button>
          <button type="button" class="btn-outline" id="mtBtnBoot">Install Bootloader</button>
          <button type="button" class="btn-solid" id="mtBtnFlash">Install Firmwares</button>
        </div>
      </div>

      <div class="mt-manual" aria-label="Controls">
        <div class="mt-step">
          <h3>Setup</h3>
          <p>Click <strong>Install Bootloader</strong> (using <strong>BOOT + RESET</strong>), then click <strong>Install Firmwares</strong>. After that, normal power-ups boot your last instrument.</p>
        </div>
        <div class="mt-step">
          <h3>Controls</h3>
          <p>Hold <strong>P10 + P11</strong> on <strong>RESET</strong> (or within 1s while the LED pulses) for the voice menu. Use the <strong>Left Switch</strong> for Bank A/B/C, tap <strong>P00–P09</strong> to hear names, and tap <strong>P11</strong> to boot.</p>
        </div>
        <div class="mt-step">
          <h3>Updates</h3>
          <p>Plug in USB while in the voice menu and click <strong>Connect</strong> to check installed versions, or <strong>Install Firmwares</strong> to upload changes.</p>
        </div>
      </div>

      <div class="mt-device-bar" id="mtDeviceBar" hidden>
        <span class="status" id="mtDeviceStatus"></span>
        <progress id="mtProgInline" max="1" value="0" hidden></progress>
      </div>

      <div class="mt-banks">
        <div class="tabs" id="mtBankTabs" role="group" aria-label="Left Switch Banks"></div>
        <div class="mt-pad-actions">
          <span class="mt-meta" id="mtSummary">Loading catalog…</span>
          <button type="button" class="btn-outline" id="mtBtnDefaults">Load Defaults</button>
          <button type="button" class="btn-outline" id="mtBtnClearAll">Clear All</button>
        </div>
      </div>

      <div class="mt-pads" id="mtPads"></div>
      <div class="mt-foot"><span>Click any pad to assign or clear it.</span></div>
    `;

    const flashDlg = document.createElement('dialog');
    flashDlg.className = 'flash';
    flashDlg.innerHTML = `
      <div class="modal">
        <div class="mhead">
          <span>MultiTouch Bootloader Setup</span>
          <button type="button" id="mtDlgClose">Close</button>
        </div>
        <div class="notice">
          <p><strong>Step 1 (first time / bootloader update) · Install MultiTouch Bootloader</strong> <span id="mtBootVer"></span></p>
          <ol>
            <li>Hold <strong>BOOT</strong> on Daisy Seed, tap <strong>RESET</strong>, then release <strong>BOOT</strong>.</li>
            <li>Click <strong>Install MultiTouch Bootloader</strong> and pick the DFU device. It will reboot straight into Update Mode.</li>
          </ol>
          <div class="flashgo">
            <button type="button" id="mtBtnFlashBoot">Install MultiTouch Bootloader</button>
            <progress id="mtProgBoot" max="1" value="0" hidden></progress>
            <span class="status" id="mtStatusBoot"></span>
          </div>
        </div>
        <div class="notice">
          <p><strong>Step 2 · Install Firmwares (<span id="mtDlgPackSize">0 MB</span>)</strong></p>
          <ol>
            <li>After Step 1 completes (or anytime in the voice menu via <strong>P10 + P11</strong> on <strong>RESET</strong>), click <strong>Install Firmwares</strong> and select <em>MultiTouch Bootloader</em>.</li>
          </ol>
          <div class="flashgo">
            <button type="button" class="primary" id="mtBtnFlashPack">Install Firmwares</button>
            <progress id="mtProgPack" max="1" value="0" hidden></progress>
            <span class="status" id="mtStatusPack"></span>
          </div>
        </div>
      </div>
    `;

    const padDlg = document.createElement('dialog');
    padDlg.className = 'flash';
    padDlg.innerHTML = `
      <div class="modal">
        <div class="mhead">
          <span id="mtPadDlgTitle">Choose instrument</span>
          <button type="button" id="mtPadDlgClose">Close</button>
        </div>
        <div class="pad-picker-actions">
          <button type="button" id="mtBtnPadClear">No firmware (empty)</button>
          <label class="btn-outline">
            Load custom .bin
            <input type="file" id="mtInputCustom" accept=".bin,application/octet-stream" hidden>
          </label>
          <span class="status" id="mtPadDlgStatus"></span>
        </div>
        <div id="mtPadPickerList"></div>
      </div>
    `;

    document.body.append(flashDlg, padDlg);
    return { mount, flashDlg, padDlg };
  }

  window.initMultiTouchSection = async function initMultiTouchSection(mount) {
    if (!mount || mount.dataset.mtReady) return;
    mount.dataset.mtReady = '1';

    const { flashDlg, padDlg } = mountUi(mount);
    const state = {
      catalog: null,
      currentBank: 0,
      defaultSlot: 3,
      slots: Array(TMLPacker.NUM_SLOTS).fill(null),
      assetCache: new Map(),
      promptMenuPcm: null,
      promptDfuPcm: null,
      promptBanksPcm: [null, null, null],
      bootloaderBytes: null,
      pickerSlot: 3,
      deviceSlots: Array(TMLPacker.NUM_SLOTS).fill(null),
    };

    const gSlot = (b, p) => b * TMLPacker.PADS_PER_BANK + p;

    async function loadAssets(inst) {
      if (state.assetCache.has(inst.id)) return state.assetCache.get(inst.id);
      const [fwBytes, voicePcm] = await Promise.all([
        fetchBuf(inst.firmware_bin),
        inst.voice_pcm ? fetchBuf(inst.voice_pcm) : Promise.resolve(null),
      ]);
      const info = TMLPacker.classifyFirmware(fwBytes);
      const cached = { fwBytes, voicePcm, info };
      state.assetCache.set(inst.id, cached);
      return cached;
    }

    async function assignToSlot(slotIdx, inst) {
      if (!inst.firmware_ready) return;
      const { fwBytes, voicePcm, info } = await loadAssets(inst);
      state.slots[slotIdx] = {
        id: inst.id,
        name: inst.name,
        mode: info.kind,
        region: info.region,
        fwBytes,
        fwSize: fwBytes.byteLength,
        voicePcm,
      };
    }

    function packSummary() {
      let fw = 0, audio = (state.promptMenuPcm?.byteLength || 0) + (state.promptDfuPcm?.byteLength || 0), count = 0;
      for (const bp of state.promptBanksPcm) audio += (bp?.byteLength || 0);
      for (const s of state.slots) {
        if (!s) continue;
        count++;
        fw += s.fwSize;
        audio += s.voicePcm?.byteLength || 0;
      }
      const total = count ? (TMLPacker.HEADER_SIZE + fw + audio) : 0;
      return { count, totalKb: Math.round(total / 1024) };
    }

    function render() {
      const { count, totalKb } = packSummary();
      const sizeText = `${(totalKb / 1024).toFixed(1)} MB`;
      q(mount, '#mtSummary').textContent = state.catalog ? `${count} instruments · ${sizeText}` : 'Loading…';
      q(flashDlg, '#mtDlgPackSize').textContent = sizeText;
      q(mount, '#mtBtnDownload').disabled = count === 0;
      q(mount, '#mtBtnFlash').disabled = count === 0;
      q(flashDlg, '#mtBtnFlashPack').disabled = count === 0;

      const bankWrap = q(mount, '#mtBankTabs');
      bankWrap.replaceChildren(...BANKS.map((b) => {
        const n = state.slots.slice(b.idx * 10, b.idx * 10 + 10).filter(Boolean).length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tab';
        btn.setAttribute('aria-pressed', String(state.currentBank === b.idx));
        btn.textContent = `${b.label} (${n}/10)`;
        btn.onclick = () => {
          state.currentBank = b.idx;
          render();
        };
        return btn;
      }));

      const makePadEl = (pad) => {
        const idx = gSlot(state.currentBank, pad);
        const s = state.slots[idx];
        const devS = state.deviceSlots[idx];
        const instMeta = s && state.catalog ? state.catalog.instruments.find((i) => i.id === s.id) : null;
        const latestCrc = instMeta?.crc32 ? (parseInt(instMeta.crc32, 16) >>> 0) : null;
        const hasUpdate = !!(devS && latestCrc != null && devS.fwCrc32 !== latestCrc);
        const div = document.createElement('div');
        div.className = `mt-pad${s ? '' : ' empty'}`;
        div.tabIndex = 0;
        div.setAttribute('role', 'button');
        div.innerHTML = `
          <div class="mt-pad-top">
            <span>P0${pad}${state.defaultSlot === idx && s ? ' · DEF' : ''}${hasUpdate ? ' · UPD' : ''}</span>
            ${s ? `<button type="button" class="mt-pad-clear" title="Clear pad (no firmware)">×</button>` : ''}
          </div>
          <div class="mt-pad-name">${s ? esc(s.name) : 'Empty'}</div>
        `;
        div.onclick = (e) => {
          if (e.target.closest('.mt-pad-clear')) {
            e.stopPropagation();
            state.slots[idx] = null;
            render();
            return;
          }
          openPadDialog(state.currentBank, pad);
        };
        return div;
      };

      const rowTop = document.createElement('div');
      rowTop.className = 'mt-row-top';
      [0, 1, 2].forEach((p) => rowTop.append(makePadEl(p)));

      const rowMid = document.createElement('div');
      rowMid.className = 'mt-row-mid';
      [3, 4, 5, 6, 7].forEach((p) => rowMid.append(makePadEl(p)));

      const rowBot = document.createElement('div');
      rowBot.className = 'mt-row-bot';
      [8, 9].forEach((p) => rowBot.append(makePadEl(p)));

      q(mount, '#mtPads').replaceChildren(rowTop, rowMid, rowBot);
    }

    async function loadDefaultBanks() {
      if (!state.catalog) return;
      state.slots.fill(null);
      const byCol = [
        state.catalog.instruments.filter((i) => i.firmware_ready && i.collection === 'official'),
        state.catalog.instruments.filter((i) => i.firmware_ready && i.collection === 'residency'),
        state.catalog.instruments.filter((i) => i.firmware_ready && i.collection === 'community'),
      ];
      const jobs = [];
      byCol.forEach((list, bankIdx) => {
        list.slice(0, 10).forEach((inst, offset) => {
          jobs.push(assignToSlot(bankIdx * 10 + PAD_FILL_ORDER[offset], inst));
        });
      });
      await Promise.all(jobs);
      state.currentBank = 0;
      state.defaultSlot = PAD_FILL_ORDER[0];
      render();
    }

    function openPadDialog(bankIdx, pad) {
      if (!state.catalog) return;
      state.pickerSlot = gSlot(bankIdx, pad);
      const current = state.slots[state.pickerSlot];
      q(padDlg, '#mtPadDlgTitle').textContent = `Bank ${BANKS[bankIdx].letter} · P0${pad}`;
      q(padDlg, '#mtPadDlgStatus').textContent = '';

      const wrap = q(padDlg, '#mtPadPickerList');
      wrap.replaceChildren();
      for (const col of COLLECTIONS) {
        const items = state.catalog.instruments.filter((i) => i.firmware_ready && i.collection === col.id);
        if (!items.length) continue;
        const group = document.createElement('div');
        group.className = 'pad-picker-group';
        group.innerHTML = `<h4>${esc(col.title)}</h4><div class="pad-picker-grid"></div>`;
        const grid = group.querySelector('.pad-picker-grid');
        for (const inst of items) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `pad-choice${current?.id === inst.id ? ' active' : ''}`;
          btn.textContent = inst.name;
          btn.onclick = async () => {
            btn.disabled = true;
            await assignToSlot(state.pickerSlot, inst);
            render();
            padDlg.close();
          };
          grid.append(btn);
        }
        wrap.append(group);
      }
      padDlg.showModal();
    }

    function buildPack() {
      const missing = state.slots.find((s) => s && !s.fwBytes);
      if (missing) {
        throw new Error(`"${missing.name}" came from the device. Pick a firmware or custom .bin before flashing.`);
      }
      if (!state.slots[state.defaultSlot]) {
        const first = state.slots.findIndex(Boolean);
        if (first >= 0) state.defaultSlot = first;
      }
      return TMLPacker.buildPackBinary({
        slots: state.slots,
        defaultSlot: state.defaultSlot,
        promptMenuPcm: state.promptMenuPcm,
        promptDfuPcm: state.promptDfuPcm,
        promptBanksPcm: state.promptBanksPcm,
      });
    }

    async function flashPackUi(st, bar, container = null) {
      if (container) {
        container.hidden = false;
        container.className = 'mt-device-bar';
      }
      st.className = 'status';
      try {
        const packed = buildPack();
        bar.hidden = false;
        bar.value = 0;
        await TMLPacker.flashDfuTarget({
          bytes: packed.bytes,
          targetAddress: TMLPacker.ADDR_PACK_QSPI,
          expectQspi: true,
          onStep: (t) => { st.textContent = t; },
          onProgress: (d, tot) => { if (tot) bar.value = d / tot; },
        });
        if (container) container.className = 'mt-device-bar ok';
        st.className = 'status ok';
        st.textContent = 'Firmwares installed. Device is rebooting.';
      } catch (err) {
        if (err?.name === 'NotFoundError') {
          if (container) container.hidden = true;
        } else {
          if (container) container.className = 'mt-device-bar err';
          st.className = 'status err';
          st.textContent = err.message;
        }
      } finally {
        bar.hidden = true;
      }
    }

    q(mount, '#mtBtnClearAll').onclick = () => {
      state.slots.fill(null);
      render();
    };
    q(mount, '#mtBtnDefaults').onclick = () => loadDefaultBanks();
    q(mount, '#mtBtnDownload').onclick = () => {
      const res = buildPack();
      const url = URL.createObjectURL(new Blob([res.bytes], { type: 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'multitouch_pack.bin';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };

    q(mount, '#mtBtnConnect').onclick = async () => {
      const barWrap = q(mount, '#mtDeviceBar');
      const st = q(mount, '#mtDeviceStatus');
      barWrap.hidden = false;
      barWrap.className = 'mt-device-bar';
      st.className = 'status';
      st.textContent = 'Connecting…';
      try {
        const info = await TMLPacker.readDeviceInfo({ onStep: (t) => { st.textContent = t; } });
        if (!info.isMultiTouch) {
          state.deviceSlots.fill(null);
          barWrap.className = 'mt-device-bar warn';
          st.textContent = 'Daisy Seed ROM Bootloader detected — click Install Bootloader to set up.';
          return;
        }
        const latestBoot = state.catalog?.bootloader?.version || '2.2';
        state.deviceSlots.fill(null);
        const bootOk = info.bootloaderVersion === latestBoot;
        const bootMsg = bootOk
          ? `MultiTouch Bootloader v${info.bootloaderVersion} (up to date)`
          : `MultiTouch Bootloader v${info.bootloaderVersion} (update available → v${latestBoot})`;

        if (!info.hasPack) {
          barWrap.className = 'mt-device-bar warn';
          st.textContent = `${bootMsg} · No instrument pack installed yet.`;
          return;
        }

        state.slots.fill(null);
        state.defaultSlot = info.pack.defaultSlot;
        let updates = 0;
        let customCount = 0;
        const loadJobs = [];
        for (const ds of info.pack.slots) {
          state.deviceSlots[ds.slot] = ds;
          const inst = state.catalog?.instruments.find((i) => i.id === ds.id);
          if (inst && inst.firmware_ready) {
            const catCrc = inst.crc32 ? (parseInt(inst.crc32, 16) >>> 0) : null;
            if (catCrc != null && catCrc !== ds.fwCrc32) updates++;
            loadJobs.push(assignToSlot(ds.slot, inst));
          } else {
            customCount++;
            state.slots[ds.slot] = {
              id: ds.id,
              name: `${ds.name} (custom)`,
              mode: ds.isQspiXip ? 'qspi' : 'sram',
              fwBytes: null,
              fwSize: ds.fwSize,
              voicePcm: null,
            };
          }
        }
        await Promise.all(loadJobs);
        render();

        const parts = [bootMsg, `${info.pack.slots.length} instruments on device`];
        if (updates > 0) parts.push(`${updates} firmware update${updates > 1 ? 's' : ''} available`);
        else parts.push('all catalog firmwares up to date');
        if (customCount > 0) parts.push(`${customCount} custom .bin (re-select before flashing)`);
        barWrap.className = `mt-device-bar ${bootOk && updates === 0 ? 'ok' : 'warn'}`;
        st.textContent = parts.join(' · ');
      } catch (err) {
        if (err?.name === 'NotFoundError') {
          barWrap.hidden = true;
        } else {
          barWrap.className = 'mt-device-bar err';
          st.textContent = err.message || 'Could not read device.';
        }
      }
    };

    q(mount, '#mtBtnBoot').onclick = () => {
      const bootVer = state.catalog?.bootloader?.version ? `(v${state.catalog.bootloader.version})` : '';
      q(flashDlg, '#mtBootVer').textContent = bootVer;
      q(flashDlg, '#mtStatusBoot').textContent = '';
      q(flashDlg, '#mtStatusPack').textContent = '';
      flashDlg.showModal();
    };
    q(mount, '#mtBtnFlash').onclick = () => flashPackUi(q(mount, '#mtDeviceStatus'), q(mount, '#mtProgInline'), q(mount, '#mtDeviceBar'));
    q(flashDlg, '#mtDlgClose').onclick = () => flashDlg.close();
    q(flashDlg, '#mtBtnFlashPack').onclick = () => flashPackUi(q(flashDlg, '#mtStatusPack'), q(flashDlg, '#mtProgPack'));
    q(flashDlg, '#mtBtnFlashBoot').onclick = async () => {
      const st = q(flashDlg, '#mtStatusBoot');
      const bar = q(flashDlg, '#mtProgBoot');
      st.className = 'status';
      try {
        if (!state.bootloaderBytes) state.bootloaderBytes = await fetchBuf('multitouch_boot.bin');
        bar.hidden = false;
        bar.value = 0;
        await TMLPacker.flashDfuTarget({
          bytes: state.bootloaderBytes,
          targetAddress: TMLPacker.ADDR_INTERNAL,
          expectQspi: false,
          onStep: (t) => { st.textContent = t; },
          onProgress: (d, tot) => { if (tot) bar.value = d / tot; },
        });
        st.className = 'status ok';
        st.textContent = 'MultiTouch Bootloader installed. Wait a moment for Update Mode, then click Install Firmwares below.';
      } catch (err) {
        if (err?.name !== 'NotFoundError') {
          st.className = 'status err';
          st.textContent = err.message;
        }
      } finally {
        bar.hidden = true;
      }
    };

    q(padDlg, '#mtPadDlgClose').onclick = () => padDlg.close();
    q(padDlg, '#mtBtnPadClear').onclick = () => {
      state.slots[state.pickerSlot] = null;
      render();
      padDlg.close();
    };
    q(padDlg, '#mtInputCustom').onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      const buf = await f.arrayBuffer();
      const info = TMLPacker.classifyFirmware(buf);
      if (info.kind !== 'sram' && info.kind !== 'qspi') {
        q(padDlg, '#mtPadDlgStatus').textContent = `${f.name} is not a valid Touch 2 firmware.`;
        return;
      }
      const name = f.name.replace(/\.bin$/i, '').slice(0, 31);
      state.slots[state.pickerSlot] = {
        id: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 23) || `slot${state.pickerSlot}`,
        name,
        mode: info.kind,
        region: info.region,
        fwBytes: buf,
        fwSize: buf.byteLength,
        voicePcm: null,
      };
      render();
      padDlg.close();
    };

    render();
    try {
      const r = await fetch(assetUrl('catalog/catalog.json'), { cache: 'no-store' });
      if (!r.ok) throw new Error(`catalog (${r.status})`);
      state.catalog = await r.json();
      const pr = state.catalog.prompts || {};
      [state.promptMenuPcm, state.promptDfuPcm, state.promptBanksPcm[0], state.promptBanksPcm[1], state.promptBanksPcm[2]] =
        await Promise.all([
          pr.menu?.pcm ? fetchBuf(pr.menu.pcm).catch(() => null) : null,
          pr.dfu?.pcm ? fetchBuf(pr.dfu.pcm).catch(() => null) : null,
          pr.bank1?.pcm ? fetchBuf(pr.bank1.pcm).catch(() => null) : null,
          pr.bank2?.pcm ? fetchBuf(pr.bank2.pcm).catch(() => null) : null,
          pr.bank3?.pcm ? fetchBuf(pr.bank3.pcm).catch(() => null) : null,
        ]);
      await loadDefaultBanks();
    } catch (err) {
      q(mount, '#mtSummary').textContent = `Could not load MultiTouch catalog (${err.message})`;
    }
  };
})();
