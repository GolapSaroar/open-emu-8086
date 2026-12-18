(() => {
  'use strict';

  window.Open8086 = window.Open8086 || {};
  const {
    ASM_DIRECTIVES,
    ASM_MNEMONICS,
    ASM_REGISTERS,
    escapeHtml,
  } = window.Open8086;

  const FONT_SIZE_KEY = 'open8086_editor_font_size';

  /* =====================================================================
     8086 SYNTAX HIGHLIGHTER & SMART IDE EDITOR CONTROLLER
     ===================================================================== */
  function highlight8086Line(line) {
    if (!line) return '';

    // Split comment outside quotes
    let codePart = line, commentPart = '';
    let inS = false, inD = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "'" && !inD) inS = !inS;
      else if (ch === '"' && !inS) inD = !inD;
      else if (ch === ';' && !inS && !inD) {
        codePart = line.slice(0, i);
        commentPart = line.slice(i);
        break;
      }
    }

    // Tokenize codePart
    const tokenRe = /('[^']*'|"[^"]*"|[A-Za-z_][\w]*:|0x[0-9a-fA-F]+|\b[0-9][0-9a-fA-F]*[hH]\b|\b[01]+[bB]\b|\b[0-7]+[oOqQ]\b|\b\d+[dD]?\b|[.@]?[A-Za-z_][\w]*|[\[\],:+\-()])/g;
    let out = '';
    let lastIdx = 0;
    let match;

    while ((match = tokenRe.exec(codePart)) !== null) {
      if (match.index > lastIdx) {
        out += escapeHtml(codePart.slice(lastIdx, match.index));
      }
      const tok = match[0];
      const up = tok.toUpperCase();
      const safe = escapeHtml(tok);

      if ((tok.startsWith("'") && tok.endsWith("'")) || (tok.startsWith('"') && tok.endsWith('"'))) {
        out += `<span class="tok-string">${safe}</span>`;
      } else if (tok.endsWith(':') && tok.length > 1) {
        out += `<span class="tok-label">${safe}</span>`;
      } else if (/^(0x[0-9a-f]+|[0-9][0-9a-f]*h|[01]+b|[0-7]+[oq]|\d+d?)$/i.test(tok)) {
        out += `<span class="tok-number">${safe}</span>`;
      } else if (ASM_DIRECTIVES.has(up)) {
        out += `<span class="tok-directive">${safe}</span>`;
      } else if (ASM_MNEMONICS.has(up)) {
        out += `<span class="tok-mnemonic">${safe}</span>`;
      } else if (ASM_REGISTERS.has(up)) {
        out += `<span class="tok-register">${safe}</span>`;
      } else if (/^[\[\],:+\-()]$/.test(tok)) {
        out += `<span class="tok-punct">${safe}</span>`;
      } else {
        out += safe;
      }
      lastIdx = tokenRe.lastIndex;
    }

    if (lastIdx < codePart.length) {
      out += escapeHtml(codePart.slice(lastIdx));
    }
    if (commentPart) {
      out += `<span class="tok-comment">${escapeHtml(commentPart)}</span>`;
    }
    return out;
  }

  function initCodeEditor(els) {
    let fontSize = 13;
    let lineHeight = 24;

    function applyFontSize(newSize) {
      fontSize = Math.max(11, Math.min(20, newSize));
      lineHeight = Math.round(fontSize * 1.85);
      document.documentElement.style.setProperty('--editor-font-size', fontSize + 'px');
      document.documentElement.style.setProperty('--editor-line-height', lineHeight + 'px');
      if (els.fontSizeLabel) {
        els.fontSizeLabel.textContent = fontSize + 'px';
      }
      try {
        localStorage.setItem(FONT_SIZE_KEY, String(fontSize));
      } catch (_) {}
      updateCursorPosition();
    }

    // Restore saved font size
    try {
      const savedSize = parseInt(localStorage.getItem(FONT_SIZE_KEY), 10);
      if (!Number.isNaN(savedSize)) fontSize = savedSize;
    } catch (_) {}
    applyFontSize(fontSize);

    function updateActiveLineBar(lineIdx) {
      if (!els.activeLineHighlight) return;
      const topOffset = 12 + lineIdx * lineHeight - els.codeEditor.scrollTop;
      els.activeLineHighlight.style.height = lineHeight + 'px';
      els.activeLineHighlight.style.transform = `translateY(${topOffset}px)`;
    }

    function syncEditorScroll() {
      els.lineNumbers.scrollTop = els.codeEditor.scrollTop;
      els.codeHighlight.scrollTop = els.codeEditor.scrollTop;
      els.codeHighlight.scrollLeft = els.codeEditor.scrollLeft;
      updateCursorPosition();
    }

    function updateCursorPosition() {
      const pos = els.codeEditor.selectionStart;
      const before = els.codeEditor.value.slice(0, pos);
      const lines = before.split('\n');
      const lineIdx = lines.length - 1;
      els.cursorPos.textContent = `Ln ${lines.length}, Col ${lines[lineIdx].length + 1}`;
      updateActiveLineBar(lineIdx);
    }

    function updateLineNumbers() {
      const val = els.codeEditor.value;
      const lines = val.split('\n');
      let nums = '';
      for (let i = 1; i <= lines.length; i++) nums += i + '\n';
      els.lineNumbers.textContent = nums;

      // Trailing newline ensures scroll height matches textarea exactly
      els.codeHighlight.innerHTML = lines.map(highlight8086Line).join('\n') + '\n';
      syncEditorScroll();
    }

    // Undo-safe text insertion helper (preserves Ctrl+Z history)
    function insertTextUndoSafe(text) {
      if (!document.execCommand('insertText', false, text)) {
        const s = els.codeEditor.selectionStart;
        const e = els.codeEditor.selectionEnd;
        els.codeEditor.setRangeText(text, s, e, 'end');
      }
      updateLineNumbers();
    }

    function toggleCommentSelection() {
      const ta = els.codeEditor;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;

      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', end);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const block = val.slice(lineStart, lineEnd);
      const lines = block.split('\n');

      const nonEmpty = lines.filter((l) => l.trim().length > 0);
      const allCommented = nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*;/.test(l));

      const updated = lines.map((ln) => {
        if (ln.trim().length === 0) return ln;
        if (allCommented) {
          return ln.replace(/^(\s*); ?/, '$1');
        }
        return ln.replace(/^(\s*)/, '$1; ');
      }).join('\n');

      ta.setSelectionRange(lineStart, lineEnd);
      insertTextUndoSafe(updated);
      ta.setSelectionRange(lineStart, lineStart + updated.length);
      updateCursorPosition();
    }

    function duplicateSelectionOrLine() {
      const ta = els.codeEditor;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;

      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = val.indexOf('\n', end);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const block = val.slice(lineStart, lineEnd);

      ta.setSelectionRange(lineEnd, lineEnd);
      insertTextUndoSafe('\n' + block);
      const newStart = lineEnd + 1;
      ta.setSelectionRange(newStart, newStart + block.length);
      updateCursorPosition();
    }

    // Font Size Buttons
    if (els.btnFontDec) {
      els.btnFontDec.addEventListener('click', () => applyFontSize(fontSize - 1));
    }
    if (els.btnFontInc) {
      els.btnFontInc.addEventListener('click', () => applyFontSize(fontSize + 1));
    }

    els.codeEditor.addEventListener('input', updateLineNumbers);
    els.codeEditor.addEventListener('scroll', syncEditorScroll);
    els.codeEditor.addEventListener('click', updateCursorPosition);
    els.codeEditor.addEventListener('keyup', updateCursorPosition);

    // Keyboard Shortcuts: Ctrl+/, Ctrl+D, Ctrl+=/Ctrl+-, Tab/Shift+Tab, Enter Auto-Indent
    els.codeEditor.addEventListener('keydown', (e) => {
      const ta = els.codeEditor;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;

      // Ctrl + / -> Toggle Comment
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        toggleCommentSelection();
        return;
      }

      // Ctrl + D -> Duplicate Line / Block
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelectionOrLine();
        return;
      }

      // Ctrl + Plus / Minus -> Font Size
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        applyFontSize(fontSize + 1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        applyFontSize(fontSize - 1);
        return;
      }

      // 1. TAB & SHIFT+TAB
      if (e.key === 'Tab') {
        e.preventDefault();
        if (start === end && !e.shiftKey) {
          insertTextUndoSafe('    ');
          return;
        }

        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const lineEndIdx = val.indexOf('\n', end);
        const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
        const selectedBlock = val.slice(lineStart, lineEnd);
        const lines = selectedBlock.split('\n');

        const updated = lines.map((ln) => {
          if (e.shiftKey) {
            return ln.replace(/^( {1,4}|\t)/, '');
          }
          return '    ' + ln;
        }).join('\n');

        ta.setSelectionRange(lineStart, lineEnd);
        insertTextUndoSafe(updated);
        ta.setSelectionRange(lineStart, lineStart + updated.length);
        updateCursorPosition();
        return;
      }

      // 2. SMART AUTO-INDENT ON ENTER
      if (e.key === 'Enter') {
        e.preventDefault();
        const lineStart = val.lastIndexOf('\n', start - 1) + 1;
        const currentLineBeforeCursor = val.slice(lineStart, start);
        const indentMatch = currentLineBeforeCursor.match(/^[ \t]*/);
        let indent = indentMatch ? indentMatch[0] : '';

        // Auto-indent +4 spaces after labels, PROC, .DATA, .CODE
        const trimmed = currentLineBeforeCursor.replace(/;.*$/, '').trim().toUpperCase();
        if (
          trimmed.endsWith(':') ||
          /\bPROC\b/.test(trimmed) ||
          trimmed === '.DATA' ||
          trimmed === '.CODE'
        ) {
          indent += '    ';
        }

        insertTextUndoSafe('\n' + indent);
      }
    });

    return { updateLineNumbers };
  }

  Object.assign(window.Open8086, {
    highlight8086Line,
    initCodeEditor,
  });
})();
