(() => {
  'use strict';

  const {
    FLAG_DEFS,
    EXAMPLES,
    hex2,
    hex4,
    bin8,
    bin16,
    toSigned16,
    escapeHtml,
    CPU8086,
    highlight8086Line,
    initCodeEditor,
  } = window.Open8086;

  /* =====================================================================
     UI CONTROLLER, FILE SYSTEM & INTERACTIVE RENDERING
     ===================================================================== */
  const AUTOSAVE_KEY = 'open8086_autosave_v1';

  function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    const colors = {
      info: 'bg-slate-800 border-slate-700 text-slate-100',
      success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200',
      error: 'bg-rose-950/95 border-rose-500/50 text-rose-200',
      warn: 'bg-amber-950/95 border-amber-500/50 text-amber-200',
    };
    const el = document.createElement('div');
    el.className = `pointer-events-auto px-3.5 py-2 rounded-xl border text-xs font-medium shadow-xl transition-all duration-300 ${colors[type] || colors.info}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.classList.add('opacity-0', 'translate-y-2');
      setTimeout(() => el.remove(), 300);
    }, 2800);
  }

  const cpu = new CPU8086();
  let isEmulateMode = false;
  let isRunning = false;
  let runTimer = null;
  let displayRadix = 'hex'; // 'hex' | 'dec' | 'bin'

  // File System & Auto-Save State
  let currentFileHandle = null; // FileSystemFileHandle (Chromium browsers)
  let isDirty = false;
  let autoSaveTimer = null;
  let pendingDiscardAction = null;

  // DOM References
  const els = {
    codeEditor: document.getElementById('codeEditor'),
    lineNumbers: document.getElementById('lineNumbers'),
    codeHighlight: document.getElementById('codeHighlight'),
    activeLineHighlight: document.getElementById('activeLineHighlight'),
    btnFontDec: document.getElementById('btnFontDec'),
    btnFontInc: document.getElementById('btnFontInc'),
    fontSizeLabel: document.getElementById('fontSizeLabel'),
    cursorPos: document.getElementById('cursorPos'),
    saveStateLabel: document.getElementById('saveStateLabel'),
    dirtyDot: document.getElementById('dirtyDot'),
    editorContainer: document.getElementById('editorContainer'),
    debuggerContainer: document.getElementById('debuggerContainer'),
    editorPanelTitle: document.getElementById('editorPanelTitle'),
    editorHint: document.getElementById('editorHint'),
    btnBackToEdit: document.getElementById('btnBackToEdit'),
    errorBanner: document.getElementById('errorBanner'),
    fileNameInput: document.getElementById('fileNameInput'),
    fileOpenInput: document.getElementById('fileOpenInput'),
    exampleSelect: document.getElementById('exampleSelect'),
    btnNew: document.getElementById('btnNew'),
    btnOpen: document.getElementById('btnOpen'),
    btnSave: document.getElementById('btnSave'),
    btnSaveAs: document.getElementById('btnSaveAs'),
    btnEmulate: document.getElementById('btnEmulate'),
    btnEmulateLabel: document.getElementById('btnEmulateLabel'),
    btnRun: document.getElementById('btnRun'),
    btnRunLabel: document.getElementById('btnRunLabel'),
    btnStep: document.getElementById('btnStep'),
    btnStepBack: document.getElementById('btnStepBack'),
    btnReset: document.getElementById('btnReset'),
    speedSelect: document.getElementById('speedSelect'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    stepCounter: document.getElementById('stepCounter'),
    gpRegistersGrid: document.getElementById('gpRegistersGrid'),
    segPtrRegistersGrid: document.getElementById('segPtrRegistersGrid'),
    flagsGrid: document.getElementById('flagsGrid'),
    flagsHexBadge: document.getElementById('flagsHexBadge'),
    consoleOutput: document.getElementById('consoleOutput'),
    consoleInputBar: document.getElementById('consoleInputBar'),
    consoleInputField: document.getElementById('consoleInputField'),
    consoleInputPrompt: document.getElementById('consoleInputPrompt'),
    btnSendInput: document.getElementById('btnSendInput'),
    btnClearConsole: document.getElementById('btnClearConsole'),
    varsList: document.getElementById('varsList'),
    memSegInput: document.getElementById('memSegInput'),
    memOffInput: document.getElementById('memOffInput'),
    btnMemGo: document.getElementById('btnMemGo'),
    btnMemDS: document.getElementById('btnMemDS'),
    btnMemSS: document.getElementById('btnMemSS'),
    memoryDump: document.getElementById('memoryDump'),
    stackList: document.getElementById('stackList'),
    tabLog: document.getElementById('tab-log'),
    confirmModal: document.getElementById('confirmModal'),
    btnModalCancel: document.getElementById('btnModalCancel'),
    btnModalConfirm: document.getElementById('btnModalConfirm'),
    aboutModal: document.getElementById('aboutModal'),
    btnOpenAbout: document.getElementById('btnOpenAbout'),
    btnAuthorBadge: document.getElementById('btnAuthorBadge'),
    btnAuthorNameLink: document.getElementById('btnAuthorNameLink'),
    btnCloseAbout: document.getElementById('btnCloseAbout'),
    btnCopyEmail: document.getElementById('btnCopyEmail'),
  };

  // Initialize Syntax Highlighted & Auto-Indented Editor
  const { updateLineNumbers } = initCodeEditor(els);

  /* =====================================================================
     FILE SAVE / SAVE AS / OPEN / AUTO-SAVE HELPERS
     ===================================================================== */
  function setDirtyState(dirty) {
    isDirty = dirty;
    if (dirty) {
      els.dirtyDot.className = 'w-2 h-2 rounded-full bg-amber-400 shrink-0';
      els.dirtyDot.title = 'Unsaved changes';
      els.saveStateLabel.textContent = currentFileHandle ? 'Modified (Ctrl+S to save)' : 'Unsaved';
      els.saveStateLabel.className = 'text-amber-400';
    } else {
      els.dirtyDot.className = 'w-2 h-2 rounded-full bg-emerald-400 shrink-0';
      els.dirtyDot.title = 'Saved to disk';
      els.saveStateLabel.textContent = currentFileHandle ? 'Saved to disk' : 'Saved';
      els.saveStateLabel.className = 'text-emerald-400';
    }
  }

  function scheduleAutoSave() {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
          code: els.codeEditor.value,
          fileName: els.fileNameInput.value.trim() || 'program.asm',
          updatedAt: Date.now(),
        }));
      } catch (_) {
        // Ignore storage quota errors in private mode
      }
    }, 350);
  }

  function getNormalizedFileName() {
    let fname = els.fileNameInput.value.trim() || 'program.asm';
    if (!fname.includes('.')) fname += '.asm';
    els.fileNameInput.value = fname;
    return fname;
  }

  function fallbackDownloadFile(fname) {
    const blob = new Blob([els.codeEditor.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setDirtyState(false);
    scheduleAutoSave();
    showToast(`Downloaded '${fname}'.`, 'success');
  }

  async function saveToFileHandle(handle) {
    const writable = await handle.createWritable();
    await writable.write(els.codeEditor.value);
    await writable.close();
    currentFileHandle = handle;
    els.fileNameInput.value = handle.name;
    setDirtyState(false);
    scheduleAutoSave();
    showToast(`Saved to '${handle.name}'.`, 'success');
  }

  async function handleSave(forceSaveAs = false) {
    const fname = getNormalizedFileName();

    // 1. Direct overwrite if we already have an open/saved file handle
    if (!forceSaveAs && currentFileHandle) {
      try {
        await saveToFileHandle(currentFileHandle);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        currentFileHandle = null; // Handle expired or permission revoked; fall through to Save As
      }
    }

    // 2. Native Folder Picker (Chrome, Edge, Brave, Opera)
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fname,
          types: [
            {
              description: '8086 Assembly Source File',
              accept: { 'text/plain': ['.asm', '.s', '.txt'] },
            },
          ],
        });
        await saveToFileHandle(handle);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // User clicked Cancel
        // SecurityError (e.g. restricted iframe) -> fall back to download
      }
    }

    // 3. Fallback for Firefox / Safari
    fallbackDownloadFile(fname);
  }

  async function handleOpenFile() {
    if (typeof window.showOpenFilePicker === 'function') {
      try {
        const [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: '8086 Assembly Source File',
              accept: { 'text/plain': ['.asm', '.s', '.txt'] },
            },
          ],
        });
        const file = await handle.getFile();
        const text = await file.text();
        enterEditMode();
        els.codeEditor.value = text;
        els.fileNameInput.value = file.name;
        currentFileHandle = handle;
        updateLineNumbers();
        setDirtyState(false);
        scheduleAutoSave();
        showToast(`Opened '${file.name}'.`, 'success');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        // Fall through to <input type="file">
      }
    }
    els.fileOpenInput.click();
  }

  function confirmIfDirty(actionFn) {
    if (!isDirty) {
      actionFn();
      return;
    }
    pendingDiscardAction = actionFn;
    els.confirmModal.classList.remove('hidden');
  }

  els.btnModalCancel.addEventListener('click', () => {
    pendingDiscardAction = null;
    els.confirmModal.classList.add('hidden');
  });

  els.btnModalConfirm.addEventListener('click', () => {
    els.confirmModal.classList.add('hidden');
    if (pendingDiscardAction) {
      const fn = pendingDiscardAction;
      pendingDiscardAction = null;
      fn();
    }
  });

  // Developer & About Modal Controls
  function openAboutModal() {
    if (els.aboutModal) els.aboutModal.classList.remove('hidden');
  }
  function closeAboutModal() {
    if (els.aboutModal) els.aboutModal.classList.add('hidden');
  }
  if (els.btnOpenAbout) els.btnOpenAbout.addEventListener('click', openAboutModal);
  if (els.btnAuthorBadge) els.btnAuthorBadge.addEventListener('click', openAboutModal);
  if (els.btnAuthorNameLink) els.btnAuthorNameLink.addEventListener('click', openAboutModal);
  if (els.btnCloseAbout) els.btnCloseAbout.addEventListener('click', closeAboutModal);
  if (els.aboutModal) {
    els.aboutModal.addEventListener('click', (e) => {
      if (e.target === els.aboutModal) closeAboutModal();
    });
  }
  if (els.btnCopyEmail) {
    els.btnCopyEmail.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText('golapsaroar6@gmail.com');
        showToast('Copied golapsaroar6@gmail.com to clipboard!', 'success');
      } catch (_) {
        showToast('Email: golapsaroar6@gmail.com', 'info');
      }
    });
  }

  // Track edits in editor for dirty state & auto-save
  els.codeEditor.addEventListener('input', () => {
    setDirtyState(true);
    scheduleAutoSave();
  });

  els.fileNameInput.addEventListener('input', () => {
    scheduleAutoSave();
  });

  // Format register value by selected radix
  function fmtVal(val, bits) {
    if (displayRadix === 'dec') return (val >>> 0).toString(10);
    if (displayRadix === 'bin') return bits === 8 ? bin8(val) : bin16(val);
    return bits === 8 ? hex2(val) : hex4(val);
  }

  // Render All Registers & Flags
  function renderRegistersAndFlags() {
    // 1. General Purpose Registers (AX, BX, CX, DX with H / L split)
    const gpNames = ['AX', 'BX', 'CX', 'DX'];
    els.gpRegistersGrid.innerHTML = gpNames.map((name) => {
      const val = cpu.regs[name];
      const hi = (val >> 8) & 0xFF;
      const lo = val & 0xFF;
      const changed = cpu.changedRegs.has(name);
      const hiLabel = name[0] + 'H';
      const loLabel = name[0] + 'L';

      return `
        <div class="rounded-xl border p-2 transition-colors ${changed ? 'reg-changed border-amber-500/70' : 'bg-slate-950/80 border-slate-800'}">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="font-mono font-bold text-xs text-indigo-400 w-6">${name}</span>
              <div class="flex items-center gap-1">
                <div class="bg-slate-900 border border-slate-700/80 rounded-md px-1.5 py-0.5 text-center" title="${hiLabel} = ${hi} dec">
                  <span class="text-[9px] text-slate-500 block leading-none">${hiLabel}</span>
                  <span class="font-mono text-xs font-semibold ${changed ? 'text-amber-300' : 'text-slate-100'}">${fmtVal(hi, 8)}</span>
                </div>
                <div class="bg-slate-900 border border-slate-700/80 rounded-md px-1.5 py-0.5 text-center" title="${loLabel} = ${lo} dec">
                  <span class="text-[9px] text-slate-500 block leading-none">${loLabel}</span>
                  <span class="font-mono text-xs font-semibold ${changed ? 'text-amber-300' : 'text-slate-100'}">${fmtVal(lo, 8)}</span>
                </div>
              </div>
            </div>
            <div class="text-right font-mono">
              <div class="text-[11px] font-semibold ${changed ? 'text-amber-300' : 'text-cyan-300'}">${hex4(val)}h</div>
              <div class="text-[10px] text-slate-500">${val} (${toSigned16(val)})</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // 2. Segment, Pointer & Index Registers
    const spNames = ['CS', 'DS', 'SS', 'ES', 'IP', 'SP', 'BP', 'SI', 'DI'];
    els.segPtrRegistersGrid.innerHTML = spNames.map((name) => {
      const val = cpu.regs[name];
      const changed = cpu.changedRegs.has(name);
      const isSeg = ['CS', 'DS', 'SS', 'ES'].includes(name);
      return `
        <div class="rounded-xl border px-2.5 py-1.5 transition-colors ${changed ? 'reg-changed border-amber-500/70' : 'bg-slate-950/80 border-slate-800'}" title="${name} = ${val} (dec)">
          <div class="flex items-center justify-between">
            <span class="font-mono text-[11px] font-bold ${isSeg ? 'text-emerald-400' : 'text-cyan-400'}">${name}</span>
            <span class="font-mono text-xs font-semibold ${changed ? 'text-amber-300' : 'text-slate-100'}">${displayRadix === 'dec' ? val : hex4(val)}</span>
          </div>
        </div>
      `;
    }).join('');

    // 3. All 9 Flags
    els.flagsHexBadge.textContent = hex4(cpu.getFlagsWord()) + 'h';
    els.flagsGrid.innerHTML = FLAG_DEFS.map((f) => {
      const val = cpu.flags[f.key];
      const changed = cpu.changedFlags.has(f.key);
      const activeClass = val === 1
        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
        : 'bg-slate-950/80 border-slate-800 text-slate-400';
      return `
        <div title="${f.name} (Bit ${f.bit})"
          class="rounded-xl border px-2.5 py-1.5 flex items-center justify-between font-mono text-xs transition-colors ${changed ? 'reg-changed border-amber-500/80' : activeClass}">
          <span class="font-bold">${f.key}</span>
          <span class="font-bold ${val === 1 ? 'text-emerald-300' : 'text-slate-500'}">${val}</span>
        </div>
      `;
    }).join('');
  }

  // Render Interactive Debugger View (Syntax Highlighted + Active IP + Breakpoints)
  function renderDebuggerView() {
    if (!isEmulateMode || !cpu.program) return;
    const lines = els.codeEditor.value.split('\n');
    const instByLine = new Map();
    for (const inst of cpu.program.instructions) {
      instByLine.set(inst.line, inst);
    }
    const activeInst = (!cpu.halted && cpu.pc < cpu.program.instructions.length)
      ? cpu.program.instructions[cpu.pc]
      : null;

    els.debuggerContainer.innerHTML = lines.map((text, idx) => {
      const lineNum = idx + 1;
      const inst = instByLine.get(lineNum);
      const isActive = activeInst && activeInst.line === lineNum;
      const hasBP = cpu.breakpoints.has(lineNum);
      const highlightedText = highlight8086Line(text);

      return `
        <div data-line="${lineNum}" class="debug-line flex items-center px-2 py-0.5 leading-6 cursor-pointer hover:bg-slate-900/80 ${isActive ? 'bg-amber-500/20 border-l-4 border-amber-400' : 'border-l-4 border-transparent'}">
          <span class="w-5 shrink-0 flex items-center justify-center" title="Click to toggle breakpoint">
            ${hasBP ? '<span class="w-2.5 h-2.5 rounded-full bg-rose-500 shadow shadow-rose-500/60"></span>' : (isActive ? '<span class="text-amber-400 text-xs font-bold">▶</span>' : '')}
          </span>
          <span class="w-8 shrink-0 text-right pr-2 text-slate-600 select-none">${lineNum}</span>
          <span class="w-14 shrink-0 text-[11px] text-cyan-500/80 select-none">${inst ? hex4(inst.ip) + 'h' : ''}</span>
          <span class="flex-1 whitespace-pre ${isActive ? 'font-semibold' : ''}">${highlightedText || ' '}</span>
        </div>
      `;
    }).join('');

    // Scroll active line into view
    if (activeInst) {
      const activeEl = els.debuggerContainer.querySelector(`[data-line="${activeInst.line}"]`);
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  // Click on debugger line toggles breakpoint
  els.debuggerContainer.addEventListener('click', (e) => {
    const row = e.target.closest('.debug-line');
    if (!row) return;
    const lineNum = parseInt(row.dataset.line, 10);
    if (cpu.breakpoints.has(lineNum)) cpu.breakpoints.delete(lineNum);
    else cpu.breakpoints.add(lineNum);
    renderDebuggerView();
  });

  // Render Virtual Console
  function renderConsole() {
    const escaped = escapeHtml(cpu.consoleText);
    els.consoleOutput.innerHTML = escaped + (isEmulateMode && !cpu.halted ? '<span class="console-cursor"></span>' : '');
    els.consoleOutput.scrollTop = els.consoleOutput.scrollHeight;

    if (cpu.waitingInput) {
      els.consoleInputBar.classList.remove('hidden');
      els.consoleInputPrompt.textContent = cpu.waitingInput.mode === 'line' ? 'STRING >' : 'KEY >';
      els.consoleInputField.focus();
    } else {
      els.consoleInputBar.classList.add('hidden');
    }
  }

  // Render Variables Inspector
  function renderVariables() {
    if (!cpu.program || Object.keys(cpu.program.variables).length === 0) {
      els.varsList.innerHTML = '<div class="text-slate-500">No .DATA variables defined in this program.</div>';
      return;
    }
    const rows = Object.values(cpu.program.variables).map((v) => {
      const bytes = [];
      let ascii = '';
      const showLen = Math.min(v.length, 32);
      for (let i = 0; i < showLen; i++) {
        const b = cpu.read8(cpu.regs.DS, (v.offset + i) & 0xFFFF);
        bytes.push(hex2(b));
        ascii += (b >= 32 && b <= 126) ? String.fromCharCode(b) : '.';
      }
      const valPreview = v.type === 'DW' && v.length === 2
        ? `${hex4(cpu.read16(cpu.regs.DS, v.offset))}h (${cpu.read16(cpu.regs.DS, v.offset)})`
        : (v.type === 'DB' && v.length === 1
          ? `${hex2(cpu.read8(cpu.regs.DS, v.offset))}h (${cpu.read8(cpu.regs.DS, v.offset)})`
          : bytes.join(' ') + (v.length > 32 ? ' ...' : ''));
      const safeAscii = escapeHtml(ascii);

      return `
        <div class="p-2 rounded-xl bg-slate-950 border border-slate-800 mb-2">
          <div class="flex items-center justify-between mb-1">
            <span class="font-bold text-indigo-400">${escapeHtml(v.name)} <span class="text-[10px] text-slate-500">(${v.type}, ${v.length}B)</span></span>
            <span class="text-[11px] text-cyan-400">${hex4(cpu.regs.DS)}:${hex4(v.offset)}</span>
          </div>
          <div class="text-emerald-300 break-all">${valPreview}</div>
          ${v.length > 2 ? `<div class="text-[11px] text-slate-400 mt-1 truncate" title="${safeAscii}">"${safeAscii}"</div>` : ''}
        </div>
      `;
    }).join('');
    els.varsList.innerHTML = rows;
  }

  // Render 1MB Memory Hex Dump (128 bytes window)
  function renderMemoryDump() {
    const seg = parseInt(els.memSegInput.value, 16) || 0;
    const off = parseInt(els.memOffInput.value, 16) || 0;
    let html = '';

    for (let row = 0; row < 16; row++) {
      const rowOff = (off + row * 8) & 0xFFFF;
      let hexCols = '';
      let asciiCol = '';
      for (let col = 0; col < 8; col++) {
        const curOff = (rowOff + col) & 0xFFFF;
        const addr = cpu.physAddr(seg, curOff);
        const b = cpu.memory[addr];
        const changed = cpu.changedMemAddrs.has(addr);
        hexCols += `<span class="${changed ? 'bg-amber-500/30 text-amber-200 rounded px-0.5' : (b !== 0 ? 'text-slate-100' : 'text-slate-600')}">${hex2(b)}</span> `;
        asciiCol += (b >= 32 && b <= 126) ? escapeHtml(String.fromCharCode(b)) : '.';
      }
      html += `<div class="flex items-center justify-between gap-2 whitespace-pre"><span class="text-cyan-500">${hex4(seg)}:${hex4(rowOff)}</span><span>${hexCols}</span><span class="text-emerald-400/80">${asciiCol}</span></div>`;
    }
    els.memoryDump.innerHTML = html;
  }

  // Render Stack Viewer (SS:SP)
  function renderStack() {
    const sp = cpu.regs.SP;
    if (sp === 0xFFFE) {
      els.stackList.innerHTML = '<div class="text-slate-500">Stack is empty (SS:SP = ' + hex4(cpu.regs.SS) + ':FFFE).</div>';
      return;
    }
    let html = '';
    let cur = sp;
    let shown = 0;
    while (cur < 0xFFFE && shown < 24) {
      const val = cpu.read16(cpu.regs.SS, cur);
      const isTop = cur === sp;
      html += `
        <div class="flex items-center justify-between px-2.5 py-1.5 rounded-lg border ${isTop ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-200' : 'bg-slate-950 border-slate-800 text-slate-300'}">
          <span>${hex4(cpu.regs.SS)}:${hex4(cur)} ${isTop ? '<span class="text-[10px] text-amber-400 font-bold ml-1">← SP</span>' : ''}</span>
          <span class="font-bold text-cyan-300">${hex4(val)}h <span class="text-slate-500 font-normal">(${val})</span></span>
        </div>
      `;
      cur = (cur + 2) & 0xFFFF;
      shown++;
    }
    els.stackList.innerHTML = html || '<div class="text-slate-500">Stack empty.</div>';
  }

  // Render Execution Trace Log
  function renderTraceLog() {
    if (cpu.traceLog.length === 0) {
      els.tabLog.innerHTML = '<div class="text-slate-500">Execution trace will appear here...</div>';
      return;
    }
    els.tabLog.innerHTML = cpu.traceLog.slice(-60).map((line) =>
      `<div class="text-slate-300 border-b border-slate-900 pb-0.5">${escapeHtml(line)}</div>`
    ).join('');
    els.tabLog.scrollTop = els.tabLog.scrollHeight;
  }

  // Update Status Indicator & Toolbar Buttons
  function updateStatusUI() {
    els.stepCounter.textContent = cpu.steps;
    els.btnRun.disabled = !isEmulateMode || cpu.halted;
    els.btnStep.disabled = !isEmulateMode || cpu.halted || isRunning || !!cpu.waitingInput;
    els.btnStepBack.disabled = !isEmulateMode || cpu.history.length === 0 || isRunning;
    els.btnReset.disabled = !isEmulateMode;
    els.btnRunLabel.textContent = isRunning ? 'Pause' : 'Run';

    if (!isEmulateMode) {
      els.statusDot.className = 'w-2 h-2 rounded-full bg-slate-500';
      els.statusText.textContent = 'EDIT MODE';
    } else if (cpu.waitingInput) {
      els.statusDot.className = 'w-2 h-2 rounded-full bg-amber-400 animate-pulse';
      els.statusText.textContent = 'WAITING INPUT';
    } else if (cpu.halted) {
      els.statusDot.className = 'w-2 h-2 rounded-full bg-rose-500';
      els.statusText.textContent = 'HALTED';
    } else if (isRunning) {
      els.statusDot.className = 'w-2 h-2 rounded-full bg-emerald-400 animate-ping';
      els.statusText.textContent = 'RUNNING';
    } else {
      els.statusDot.className = 'w-2 h-2 rounded-full bg-cyan-400';
      els.statusText.textContent = 'READY (STEP)';
    }
  }

  function refreshAllUI() {
    renderRegistersAndFlags();
    renderDebuggerView();
    renderConsole();
    renderVariables();
    renderMemoryDump();
    renderStack();
    renderTraceLog();
    updateStatusUI();
  }

  /* =====================================================================
     EXECUTION CONTROLS (EMULATE / RUN / STEP / STEP BACK / RESET)
     ===================================================================== */
  function stopRunning() {
    isRunning = false;
    if (runTimer) {
      clearTimeout(runTimer);
      runTimer = null;
    }
    updateStatusUI();
  }

  function enterEditMode() {
    stopRunning();
    isEmulateMode = false;
    els.editorContainer.classList.remove('hidden');
    els.debuggerContainer.classList.add('hidden');
    els.btnBackToEdit.classList.add('hidden');
    els.editorPanelTitle.textContent = 'Assembly Editor';
    els.editorHint.textContent = 'Click Emulate to assemble & step';
    els.btnEmulateLabel.textContent = 'Emulate';
    els.errorBanner.classList.add('hidden');
    updateLineNumbers();
    updateStatusUI();
  }

  function assembleAndEmulate() {
    stopRunning();
    const code = els.codeEditor.value;
    const result = cpu.assembler.assemble(code);

    if (!result.ok) {
      els.errorBanner.innerHTML = '<strong>Assembler Error(s):</strong><br>' + result.errors.map(escapeHtml).join('<br>');
      els.errorBanner.classList.remove('hidden');
      showToast('Assembly failed! Check errors below editor.', 'error');
      return;
    }

    els.errorBanner.classList.add('hidden');
    cpu.loadProgram(result);
    isEmulateMode = true;

    // Point memory viewer to DS:0000 by default
    els.memSegInput.value = hex4(cpu.regs.DS);
    els.memOffInput.value = '0000';

    els.editorContainer.classList.add('hidden');
    els.debuggerContainer.classList.remove('hidden');
    els.btnBackToEdit.classList.remove('hidden');
    els.editorPanelTitle.textContent = 'Debugger (Click line for Breakpoint)';
    els.editorHint.textContent = `${result.instructions.length} instructions assembled`;
    els.btnEmulateLabel.textContent = 'Re-Emulate';

    refreshAllUI();
    showToast(`Assembled ${result.instructions.length} instructions! Ready to Run or Single Step.`, 'success');
  }

  function doSingleStep() {
    if (!isEmulateMode || cpu.halted || cpu.waitingInput) return;
    try {
      cpu.step();
      refreshAllUI();
      if (cpu.halted) showToast('Program execution finished (HALTED).', 'info');
    } catch (err) {
      stopRunning();
      els.errorBanner.textContent = err.message;
      els.errorBanner.classList.remove('hidden');
      refreshAllUI();
      showToast(err.message, 'error');
    }
  }

  function runLoop() {
    if (!isRunning || cpu.halted || cpu.waitingInput) {
      stopRunning();
      refreshAllUI();
      return;
    }

    const speed = parseInt(els.speedSelect.value, 10);

    try {
      if (speed === 0) {
        // Instant mode: execute up to 500 instructions per frame for responsiveness
        let batch = 0;
        while (batch < 500 && !cpu.halted && !cpu.waitingInput) {
          cpu.step();
          batch++;
          const nextInst = cpu.program.instructions[cpu.pc];
          if (nextInst && cpu.breakpoints.has(nextInst.line)) {
            stopRunning();
            showToast(`Paused at Breakpoint (Line ${nextInst.line})`, 'warn');
            break;
          }
        }
        refreshAllUI();
        if (isRunning && !cpu.halted && !cpu.waitingInput) {
          runTimer = setTimeout(runLoop, 10);
        } else {
          if (cpu.halted) showToast('Program execution finished.', 'success');
          stopRunning();
          refreshAllUI();
        }
      } else {
        // Animated step-by-step run
        cpu.step();
        refreshAllUI();
        if (cpu.halted) {
          stopRunning();
          showToast('Program execution finished.', 'success');
          return;
        }
        if (cpu.waitingInput) {
          stopRunning();
          return;
        }
        const nextInst = cpu.program.instructions[cpu.pc];
        if (nextInst && cpu.breakpoints.has(nextInst.line)) {
          stopRunning();
          showToast(`Paused at Breakpoint (Line ${nextInst.line})`, 'warn');
          return;
        }
        runTimer = setTimeout(runLoop, speed);
      }
    } catch (err) {
      stopRunning();
      els.errorBanner.textContent = err.message;
      els.errorBanner.classList.remove('hidden');
      refreshAllUI();
      showToast(err.message, 'error');
    }
  }

  /* =====================================================================
     EVENT LISTENERS (BUTTONS, FILE SAVE/OPEN, TABS, INPUT)
     ===================================================================== */
  els.btnEmulate.addEventListener('click', assembleAndEmulate);
  els.btnBackToEdit.addEventListener('click', enterEditMode);
  els.btnStep.addEventListener('click', doSingleStep);

  els.btnRun.addEventListener('click', () => {
    if (isRunning) {
      stopRunning();
    } else {
      if (cpu.waitingInput) {
        els.consoleInputField.focus();
        showToast('Program is waiting for keyboard input in Virtual Screen.', 'warn');
        return;
      }
      isRunning = true;
      updateStatusUI();
      runLoop();
    }
  });

  els.btnStepBack.addEventListener('click', () => {
    stopRunning();
    if (cpu.stepBack()) {
      els.errorBanner.classList.add('hidden');
      refreshAllUI();
    }
  });

  els.btnReset.addEventListener('click', () => {
    stopRunning();
    if (cpu.program) {
      cpu.loadProgram(cpu.program);
      els.errorBanner.classList.add('hidden');
      refreshAllUI();
      showToast('CPU & Memory reset to program start.', 'info');
    }
  });

  // Console keyboard input submission
  function submitConsoleInput() {
    if (!cpu.waitingInput) return;
    const val = els.consoleInputField.value;
    els.consoleInputField.value = '';
    cpu.provideInput(val);
    refreshAllUI();
  }
  els.btnSendInput.addEventListener('click', submitConsoleInput);
  els.consoleInputField.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitConsoleInput();
    }
  });
  els.btnClearConsole.addEventListener('click', () => {
    cpu.consoleText = '';
    renderConsole();
  });

  // Radix toggle (HEX / DEC / BIN)
  document.querySelectorAll('.radix-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      displayRadix = btn.dataset.radix;
      document.querySelectorAll('.radix-btn').forEach((b) => {
        b.className = 'radix-btn px-2 py-0.5 rounded-md text-slate-400 hover:text-white cursor-pointer';
      });
      btn.className = 'radix-btn px-2 py-0.5 rounded-md bg-indigo-600 text-white cursor-pointer';
      renderRegistersAndFlags();
    });
  });

  // Inspector Tabs
  document.querySelectorAll('.inspector-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.inspector-tab').forEach((t) => {
        t.className = 'inspector-tab flex-1 py-2.5 text-center border-b-2 border-transparent text-slate-400 hover:text-slate-200 cursor-pointer';
      });
      tab.className = 'inspector-tab flex-1 py-2.5 text-center border-b-2 border-indigo-500 text-indigo-400 bg-slate-800/40 cursor-pointer';
      document.querySelectorAll('.inspector-pane').forEach((p) => p.classList.add('hidden'));
      document.getElementById('tab-' + target).classList.remove('hidden');
    });
  });

  // Memory Viewer Jump Controls
  els.btnMemGo.addEventListener('click', renderMemoryDump);
  els.btnMemDS.addEventListener('click', () => {
    els.memSegInput.value = hex4(cpu.regs.DS);
    els.memOffInput.value = '0000';
    renderMemoryDump();
  });
  els.btnMemSS.addEventListener('click', () => {
    els.memSegInput.value = hex4(cpu.regs.SS);
    els.memOffInput.value = hex4(cpu.regs.SP);
    renderMemoryDump();
  });

  // File Operations: NEW, OPEN (.asm), SAVE, SAVE AS
  els.btnNew.addEventListener('click', () => {
    confirmIfDirty(() => {
      enterEditMode();
      currentFileHandle = null;
      els.codeEditor.value = `; New 8086 Assembly Program\n.MODEL SMALL\n.STACK 100h\n\n.DATA\n\n.CODE\nMAIN PROC\n    MOV AX, @DATA\n    MOV DS, AX\n\n    ; Write your code here\n\n    MOV AH, 4Ch\n    INT 21h\nMAIN ENDP\nEND MAIN\n`;
      els.fileNameInput.value = 'untitled.asm';
      updateLineNumbers();
      setDirtyState(false);
      scheduleAutoSave();
      showToast('Created new 8086 template.', 'info');
    });
  });

  els.btnOpen.addEventListener('click', () => {
    confirmIfDirty(() => {
      handleOpenFile();
    });
  });

  els.btnSave.addEventListener('click', () => handleSave(false));
  els.btnSaveAs.addEventListener('click', () => handleSave(true));

  els.fileOpenInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      enterEditMode();
      currentFileHandle = null;
      els.codeEditor.value = ev.target.result;
      els.fileNameInput.value = file.name;
      updateLineNumbers();
      setDirtyState(false);
      scheduleAutoSave();
      showToast(`Opened '${file.name}'.`, 'success');
    };
    reader.readAsText(file);
    e.target.value = ''; // Allow re-opening same file
  });

  // Load Built-in Example
  els.exampleSelect.addEventListener('change', (e) => {
    const key = e.target.value;
    e.target.value = '';
    if (!key || !EXAMPLES[key]) return;
    confirmIfDirty(() => {
      enterEditMode();
      currentFileHandle = null;
      els.codeEditor.value = EXAMPLES[key];
      els.fileNameInput.value = `${key}.asm`;
      updateLineNumbers();
      setDirtyState(false);
      scheduleAutoSave();
      showToast(`Loaded example: ${key}.asm`, 'info');
    });
  });

  // Global Keyboard Shortcuts (Esc, Ctrl+S, Ctrl+Shift+S, F5, F8)
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAboutModal();
      els.confirmModal.classList.add('hidden');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleSave(e.shiftKey);
      return;
    }
    if (e.key === 'F5') {
      e.preventDefault();
      assembleAndEmulate();
    } else if (e.key === 'F8' && isEmulateMode) {
      e.preventDefault();
      doSingleStep();
    }
  });

  // Warn before closing tab if there are unsaved changes
  window.addEventListener('beforeunload', (e) => {
    if (isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  /* =====================================================================
     INITIALIZE APP ON LOAD (RESTORE AUTOSAVE IF AVAILABLE)
     ===================================================================== */
  let restored = false;
  try {
    const rawSaved = localStorage.getItem(AUTOSAVE_KEY);
    if (rawSaved) {
      const parsed = JSON.parse(rawSaved);
      if (parsed && typeof parsed.code === 'string' && parsed.code.trim().length > 0) {
        els.codeEditor.value = parsed.code;
        els.fileNameInput.value = parsed.fileName || 'program.asm';
        restored = true;
      }
    }
  } catch (_) {
    // Fallback to default example
  }

  if (!restored) {
    els.codeEditor.value = EXAMPLES.sum;
    els.fileNameInput.value = 'sum_1_to_10.asm';
  }

  setDirtyState(false);
  updateLineNumbers();
  refreshAllUI();
})();
