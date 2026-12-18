(() => {
  'use strict';

  window.Open8086 = window.Open8086 || {};

  /* =====================================================================
     8086 TWO-PASS ASSEMBLER ENGINE
     ===================================================================== */
  class Assembler8086 {
    constructor() {
      this.dataSegmentBase = 0x0700;
      this.codeSegmentBase = 0x0710;
      this.stackSegmentBase = 0x0800;
    }

    // Strip comments outside quotes
    stripComment(line) {
      let inSingle = false, inDouble = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "'" && !inDouble) inSingle = !inSingle;
        else if (ch === '"' && !inSingle) inDouble = !inDouble;
        else if (ch === ';' && !inSingle && !inDouble) return line.slice(0, i);
      }
      return line;
    }

    // Split comma-separated operands respecting quotes and brackets
    splitArgs(str) {
      const args = [];
      let cur = '', inSingle = false, inDouble = false, depth = 0;
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch === "'" && !inDouble) inSingle = !inSingle;
        else if (ch === '"' && !inSingle) inDouble = !inDouble;
        else if (!inSingle && !inDouble) {
          if (ch === '(' || ch === '[') depth++;
          else if (ch === ')' || ch === ']') depth--;
          else if (ch === ',' && depth === 0) {
            args.push(cur.trim());
            cur = '';
            continue;
          }
        }
        cur += ch;
      }
      if (cur.trim() !== '') args.push(cur.trim());
      return args;
    }

    // Parse integer literal (hex, bin, oct, dec, char)
    parseNumber(token) {
      if (token === null || token === undefined) return null;
      let t = token.trim();
      if (!t) return null;

      // Character literal 'A' or 2-char 'AB'
      if ((t.length === 3 || t.length === 4) && ((t[0] === "'" && t[t.length - 1] === "'") || (t[0] === '"' && t[t.length - 1] === '"'))) {
        if (t.length === 3) return t.charCodeAt(1);
        return ((t.charCodeAt(1) & 0xFF) << 8) | (t.charCodeAt(2) & 0xFF);
      }

      let sign = 1;
      if (t.startsWith('-')) { sign = -1; t = t.slice(1).trim(); }
      else if (t.startsWith('+')) { t = t.slice(1).trim(); }

      if (/^0x[0-9a-f]+$/i.test(t)) return sign * parseInt(t.slice(2), 16);
      if (/^[0-9][0-9a-f]*h$/i.test(t)) return sign * parseInt(t.slice(0, -1), 16);
      if (/^[01]+b$/i.test(t)) return sign * parseInt(t.slice(0, -1), 2);
      if (/^[0-7]+[oq]$/i.test(t)) return sign * parseInt(t.slice(0, -1), 8);
      if (/^[0-9]+d?$/i.test(t)) return sign * parseInt(t.replace(/d$/i, ''), 10);
      return null;
    }

    // Expand data definition values (DB / DW with strings, ?, DUP)
    parseDataItems(rawArgs, sizeBytes, lineNum) {
      const bytes = [];
      const items = this.splitArgs(rawArgs);

      const pushVal = (val) => {
        if (sizeBytes === 1) {
          bytes.push(val & 0xFF);
        } else {
          bytes.push(val & 0xFF);
          bytes.push((val >> 8) & 0xFF);
        }
      };

      for (const item of items) {
        // Check DUP syntax: e.g., 5 DUP(0) or 10 DUP('A')
        const dupMatch = item.match(/^(.+?)\s+DUP\s*\((.+)\)$/i);
        if (dupMatch) {
          const count = this.parseNumber(dupMatch[1]);
          if (count === null || count < 0 || count > 4096) {
            throw new Error(`Line ${lineNum}: Invalid DUP count '${dupMatch[1]}'`);
          }
          const innerBytes = this.parseDataItems(dupMatch[2], sizeBytes, lineNum);
          for (let c = 0; c < count; c++) {
            bytes.push(...innerBytes);
          }
          continue;
        }

        if (item === '?') {
          pushVal(0);
          continue;
        }

        // String literal
        if ((item.startsWith("'") && item.endsWith("'")) || (item.startsWith('"') && item.endsWith('"'))) {
          const str = item.slice(1, -1);
          if (sizeBytes === 1) {
            for (let i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xFF);
          } else {
            if (str.length === 1) pushVal(str.charCodeAt(0));
            else {
              for (let i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xFF);
              if (str.length % 2 !== 0) bytes.push(0);
            }
          }
          continue;
        }

        const num = this.parseNumber(item);
        if (num === null) {
          throw new Error(`Line ${lineNum}: Invalid data value '${item}'`);
        }
        pushVal(num);
      }
      return bytes;
    }

    assemble(sourceCode) {
      const rawLines = sourceCode.split(/\r?\n/);
      const instructions = [];
      const labels = {};        // labelName -> instruction index
      const variables = {};     // varName -> { name, offset, size, length, type, line }
      const constants = {};     // EQU constants
      const dataBytes = [];     // Raw bytes placed at DS:0000
      const errors = [];

      let section = 'CODE';     // Default to CODE if no .DATA/.CODE directives used
      let entryLabel = null;
      let lastVar = null;

      // PASS 1: Parse directives, data definitions, labels, and instructions
      for (let i = 0; i < rawLines.length; i++) {
        const lineNum = i + 1;
        const clean = this.stripComment(rawLines[i]).trim();
        if (!clean) continue;

        try {
          const upper = clean.toUpperCase();

          // Segment / Model Directives
          if (/^\.MODEL\b/.test(upper) || /^\.STACK\b/.test(upper) || /^\.8086\b/.test(upper) || /^ORG\b/.test(upper)) {
            continue;
          }
          if (/^\.DATA\b/.test(upper) || /^DATA\s+SEGMENT\b/.test(upper)) {
            section = 'DATA';
            lastVar = null;
            continue;
          }
          if (/^\.CODE\b/.test(upper) || /^CODE\s+SEGMENT\b/.test(upper)) {
            section = 'CODE';
            lastVar = null;
            continue;
          }
          if (/^END\b/.test(upper)) {
            const parts = clean.split(/\s+/);
            if (parts.length > 1) entryLabel = parts[1].toUpperCase();
            continue;
          }
          if (/^\w+\s+ENDS\b/.test(upper) || /^ASSUME\b/.test(upper)) {
            continue;
          }

          // EQU constant
          const equMatch = clean.match(/^([A-Za-z_@.$?][\w@.$?]*)\s+EQU\s+(.+)$/i);
          if (equMatch) {
            const val = this.parseNumber(equMatch[2]);
            if (val === null) throw new Error(`Line ${lineNum}: Invalid EQU value '${equMatch[2]}'`);
            constants[equMatch[1].toUpperCase()] = val;
            continue;
          }

          // PROC / ENDP
          const procMatch = clean.match(/^([A-Za-z_][\w]*)\s+PROC\b/i);
          if (procMatch) {
            const pName = procMatch[1].toUpperCase();
            labels[pName] = instructions.length;
            if (!entryLabel && pName === 'MAIN') entryLabel = 'MAIN';
            continue;
          }
          if (/^[A-Za-z_][\w]*\s+ENDP\b/i.test(clean)) {
            continue;
          }

          // DATA SECTION or inline DB/DW
          const varDefMatch = clean.match(/^([A-Za-z_][\w]*)\s+(DB|DW)\s+(.+)$/i);
          const contDataMatch = clean.match(/^(DB|DW)\s+(.+)$/i);

          if (varDefMatch) {
            const name = varDefMatch[1].toUpperCase();
            const type = varDefMatch[2].toUpperCase();
            const sizeBytes = type === 'DW' ? 2 : 1;
            const offset = dataBytes.length;
            const bytes = this.parseDataItems(varDefMatch[3], sizeBytes, lineNum);
            dataBytes.push(...bytes);
            variables[name] = { name, offset, size: sizeBytes, length: bytes.length, type, line: lineNum };
            lastVar = variables[name];
            continue;
          } else if (contDataMatch && (section === 'DATA' || lastVar)) {
            const type = contDataMatch[1].toUpperCase();
            const sizeBytes = type === 'DW' ? 2 : 1;
            const bytes = this.parseDataItems(contDataMatch[2], sizeBytes, lineNum);
            dataBytes.push(...bytes);
            if (lastVar) lastVar.length += bytes.length;
            continue;
          }

          // CODE SECTION: Handle Labels (e.g., "LOOP1:" or "LOOP1: INC AX")
          let rest = clean;
          while (true) {
            const lblMatch = rest.match(/^([A-Za-z_][\w]*):(.*)$/);
            if (lblMatch) {
              labels[lblMatch[1].toUpperCase()] = instructions.length;
              rest = lblMatch[2].trim();
            } else {
              break;
            }
          }
          if (!rest) continue;

          // Parse optional REP prefix
          let prefix = null;
          const repMatch = rest.match(/^(REP|REPE|REPZ|REPNE|REPNZ)\s+(.+)$/i);
          if (repMatch) {
            prefix = repMatch[1].toUpperCase();
            rest = repMatch[2].trim();
          }

          // Parse Mnemonic & Operands
          const parts = rest.match(/^([A-Za-z_][\w]*)(?:\s+(.*))?$/);
          if (!parts) {
            throw new Error(`Line ${lineNum}: Syntax error near '${rest}'`);
          }

          const mnemonic = parts[1].toUpperCase();
          const argStr = (parts[2] || '').trim();
          const operands = argStr ? this.splitArgs(argStr) : [];

          instructions.push({
            index: instructions.length,
            ip: instructions.length * 4, // Virtual 4-byte aligned IP for clean display
            line: lineNum,
            raw: rawLines[i],
            prefix,
            mnemonic,
            operands,
          });
        } catch (err) {
          errors.push(err.message);
        }
      }

      if (errors.length > 0) {
        return { ok: false, errors };
      }

      // Determine starting instruction index
      let startIndex = 0;
      if (entryLabel && labels[entryLabel] !== undefined) {
        startIndex = labels[entryLabel];
      }

      return {
        ok: true,
        instructions,
        labels,
        variables,
        constants,
        dataBytes,
        startIndex,
        dataSegment: this.dataSegmentBase,
        codeSegment: this.codeSegmentBase,
        stackSegment: this.stackSegmentBase,
      };
    }
  }

  window.Open8086.Assembler8086 = Assembler8086;
})();
