(() => {
  'use strict';

  window.Open8086 = window.Open8086 || {};
  const {
    REG16, REG8, FLAG_DEFS,
    hex2, toSigned8, toSigned16, evenParity,
    Assembler8086
  } = window.Open8086;

  /* =====================================================================
     8086 CPU & 1MB MEMORY EMULATOR ENGINE
     ===================================================================== */
  class CPU8086 {
    constructor() {
      this.memory = new Uint8Array(1048576); // Full 1 MB RAM
      this.assembler = new Assembler8086();
      this.program = null;
      this.breakpoints = new Set(); // Line numbers
      this.history = [];            // Undo stack for Step Back
      this.maxHistory = 300;
      this.resetState();
    }

    resetState() {
      this.regs = {
        AX: 0, BX: 0, CX: 0, DX: 0,
        CS: 0x0710, DS: 0x0700, SS: 0x0800, ES: 0x0700,
        IP: 0, SP: 0xFFFE, BP: 0, SI: 0, DI: 0
      };
      this.flags = {
        CF: 0, PF: 0, AF: 0, ZF: 0, SF: 0, TF: 0, IF: 1, DF: 0, OF: 0
      };
      this.prevRegs = { ...this.regs };
      this.prevFlags = { ...this.flags };
      this.changedRegs = new Set();
      this.changedFlags = new Set();
      this.changedMemAddrs = new Set();
      this.pc = 0;           // Current instruction index
      this.steps = 0;
      this.halted = false;
      this.waitingInput = null; // null | { mode: 'char'|'char_noecho'|'line', dx: number }
      this.consoleText = '';
      this.traceLog = [];
      this.history = [];
      this.memWriteLog = []; // Track writes in current step for fast undo
    }

    loadProgram(program) {
      this.program = program;
      this.memory.fill(0);
      this.resetState();

      this.regs.DS = program.dataSegment;
      this.regs.ES = program.dataSegment;
      this.regs.CS = program.codeSegment;
      this.regs.SS = program.stackSegment;
      this.pc = program.startIndex;
      this.regs.IP = program.instructions[this.pc] ? program.instructions[this.pc].ip : 0;

      // Load .DATA bytes into DS:0000
      const baseAddr = this.physAddr(this.regs.DS, 0);
      for (let i = 0; i < program.dataBytes.length; i++) {
        this.memory[(baseAddr + i) & 0xFFFFF] = program.dataBytes[i];
      }

      this.prevRegs = { ...this.regs };
      this.prevFlags = { ...this.flags };
    }

    physAddr(seg, off) {
      return (((seg & 0xFFFF) << 4) + (off & 0xFFFF)) & 0xFFFFF;
    }

    read8(seg, off) {
      return this.memory[this.physAddr(seg, off)];
    }

    write8(seg, off, val) {
      const addr = this.physAddr(seg, off);
      const oldVal = this.memory[addr];
      const newVal = val & 0xFF;
      if (oldVal !== newVal) {
        this.memWriteLog.push({ addr, oldVal });
        this.changedMemAddrs.add(addr);
        this.memory[addr] = newVal;
      }
    }

    read16(seg, off) {
      const lo = this.read8(seg, off);
      const hi = this.read8(seg, (off + 1) & 0xFFFF);
      return (hi << 8) | lo;
    }

    write16(seg, off, val) {
      this.write8(seg, off, val & 0xFF);
      this.write8(seg, (off + 1) & 0xFFFF, (val >> 8) & 0xFF);
    }

    // Register Getters & Setters (16-bit & 8-bit)
    getReg(name) {
      const r = name.toUpperCase();
      if (this.regs[r] !== undefined) return this.regs[r] & 0xFFFF;
      switch (r) {
        case 'AL': return this.regs.AX & 0xFF;
        case 'AH': return (this.regs.AX >> 8) & 0xFF;
        case 'BL': return this.regs.BX & 0xFF;
        case 'BH': return (this.regs.BX >> 8) & 0xFF;
        case 'CL': return this.regs.CX & 0xFF;
        case 'CH': return (this.regs.CX >> 8) & 0xFF;
        case 'DL': return this.regs.DX & 0xFF;
        case 'DH': return (this.regs.DX >> 8) & 0xFF;
        default: throw new Error(`Unknown register '${name}'`);
      }
    }

    setReg(name, val) {
      const r = name.toUpperCase();
      if (this.regs[r] !== undefined) {
        this.regs[r] = val & 0xFFFF;
        return;
      }
      const b = val & 0xFF;
      switch (r) {
        case 'AL': this.regs.AX = (this.regs.AX & 0xFF00) | b; break;
        case 'AH': this.regs.AX = (this.regs.AX & 0x00FF) | (b << 8); break;
        case 'BL': this.regs.BX = (this.regs.BX & 0xFF00) | b; break;
        case 'BH': this.regs.BX = (this.regs.BX & 0x00FF) | (b << 8); break;
        case 'CL': this.regs.CX = (this.regs.CX & 0xFF00) | b; break;
        case 'CH': this.regs.CX = (this.regs.CX & 0x00FF) | (b << 8); break;
        case 'DL': this.regs.DX = (this.regs.DX & 0xFF00) | b; break;
        case 'DH': this.regs.DX = (this.regs.DX & 0x00FF) | (b << 8); break;
        default: throw new Error(`Unknown register '${name}'`);
      }
    }

    getFlagsWord() {
      let word = 0;
      for (const f of FLAG_DEFS) {
        if (this.flags[f.key]) word |= (1 << f.bit);
      }
      return word;
    }

    setFlagsWord(word) {
      for (const f of FLAG_DEFS) {
        this.flags[f.key] = (word & (1 << f.bit)) ? 1 : 0;
      }
    }

    push16(val) {
      this.regs.SP = (this.regs.SP - 2) & 0xFFFF;
      this.write16(this.regs.SS, this.regs.SP, val);
    }

    pop16() {
      const val = this.read16(this.regs.SS, this.regs.SP);
      this.regs.SP = (this.regs.SP + 2) & 0xFFFF;
      return val;
    }

    // Update standard arithmetic/logic flags
    updateSZP(result, bits) {
      const mask = bits === 8 ? 0xFF : 0xFFFF;
      const signBit = bits === 8 ? 0x80 : 0x8000;
      const res = result & mask;
      this.flags.ZF = res === 0 ? 1 : 0;
      this.flags.SF = (res & signBit) ? 1 : 0;
      this.flags.PF = evenParity(res);
    }

    updateAddFlags(a, b, carryIn, bits) {
      const mask = bits === 8 ? 0xFF : 0xFFFF;
      const signBit = bits === 8 ? 0x80 : 0x8000;
      const ua = a & mask, ub = b & mask;
      const full = ua + ub + carryIn;
      const res = full & mask;

      this.flags.CF = full > mask ? 1 : 0;
      this.flags.AF = ((ua & 0x0F) + (ub & 0x0F) + carryIn) > 0x0F ? 1 : 0;
      this.flags.OF = ((~(ua ^ ub) & (ua ^ res)) & signBit) ? 1 : 0;
      this.updateSZP(res, bits);
      return res;
    }

    updateSubFlags(a, b, borrowIn, bits) {
      const mask = bits === 8 ? 0xFF : 0xFFFF;
      const signBit = bits === 8 ? 0x80 : 0x8000;
      const ua = a & mask, ub = b & mask;
      const full = ua - ub - borrowIn;
      const res = full & mask;

      this.flags.CF = full < 0 ? 1 : 0;
      this.flags.AF = ((ua & 0x0F) - (ub & 0x0F) - borrowIn) < 0 ? 1 : 0;
      this.flags.OF = (((ua ^ ub) & (ua ^ res)) & signBit) ? 1 : 0;
      this.updateSZP(res, bits);
      return res;
    }

    // Resolve an operand into { type, size, reg?, seg?, off?, value? }
    resolveOperand(rawOp, hintBits = null) {
      let op = rawOp.trim();
      let explicitBits = null;

      // BYTE PTR / WORD PTR overrides
      const ptrMatch = op.match(/^(BYTE|WORD)\s+PTR\s+(.+)$/i);
      if (ptrMatch) {
        explicitBits = ptrMatch[1].toUpperCase() === 'BYTE' ? 8 : 16;
        op = ptrMatch[2].trim();
      }

      const up = op.toUpperCase();

      // @DATA special symbol
      if (up === '@DATA') {
        return { type: 'imm', size: 16, value: this.program.dataSegment };
      }

      // OFFSET varName
      const offMatch = op.match(/^OFFSET\s+([A-Za-z_][\w]*)$/i);
      if (offMatch) {
        const vName = offMatch[1].toUpperCase();
        if (this.program.variables[vName]) {
          return { type: 'imm', size: 16, value: this.program.variables[vName].offset };
        }
        if (this.program.labels[vName] !== undefined) {
          const idx = this.program.labels[vName];
          return { type: 'imm', size: 16, value: this.program.instructions[idx]?.ip || 0 };
        }
        throw new Error(`Undefined symbol '${offMatch[1]}'`);
      }

      // Registers
      if (REG16.includes(up)) return { type: 'reg', size: 16, reg: up };
      if (REG8.includes(up)) return { type: 'reg', size: 8, reg: up };

      // Direct EQU constant
      if (this.program.constants[up] !== undefined) {
        return { type: 'imm', size: hintBits || 16, value: this.program.constants[up] };
      }

      // Direct Variable Name (memory access)
      if (this.program.variables[up]) {
        const v = this.program.variables[up];
        return { type: 'mem', size: explicitBits || (v.size * 8), seg: this.regs.DS, off: v.offset };
      }

      // Memory bracket expressions: e.g., [BX+SI+2], ES:[DI], ARR[SI], [1000h]
      if (op.includes('[')) {
        let seg = null;
        let expr = op;

        // Optional segment override: ES:[DI]
        const segMatch = expr.match(/^(CS|DS|SS|ES):(.*)$/i);
        if (segMatch) {
          seg = this.regs[segMatch[1].toUpperCase()];
          expr = segMatch[2].trim();
        }

        // Handle VAR[SI] style -> [VAR+SI]
        const arrMatch = expr.match(/^([A-Za-z_][\w]*)\s*\[(.+)\]$/);
        let varSize = null;
        if (arrMatch) {
          const v = this.program.variables[arrMatch[1].toUpperCase()];
          if (v) varSize = v.size * 8;
          expr = `${arrMatch[1]}+${arrMatch[2]}`;
        } else {
          expr = expr.replace(/\]\s*\[/g, '+').replace(/^\[|\]$/g, '');
        }

        // Evaluate sum/difference of registers, variables, and numbers
        let total = 0;
        let usesBP = false;
        const tokens = expr.replace(/-/g, '+-').split('+').map(s => s.trim()).filter(Boolean);
        for (const tok of tokens) {
          let sign = 1, t = tok;
          if (t.startsWith('-')) { sign = -1; t = t.slice(1).trim(); }
          const tu = t.toUpperCase();

          if (REG16.includes(tu)) {
            if (tu === 'BP') usesBP = true;
            total += sign * this.getReg(tu);
          } else if (this.program.variables[tu]) {
            const v = this.program.variables[tu];
            if (!varSize) varSize = v.size * 8;
            total += sign * v.offset;
          } else if (this.program.constants[tu] !== undefined) {
            total += sign * this.program.constants[tu];
          } else {
            const n = this.assembler.parseNumber(t);
            if (n === null) throw new Error(`Invalid memory expression '${op}'`);
            total += sign * n;
          }
        }

        if (seg === null) seg = usesBP ? this.regs.SS : this.regs.DS;
        return {
          type: 'mem',
          size: explicitBits || varSize || hintBits || 16,
          seg,
          off: total & 0xFFFF
        };
      }

      // Numeric Immediate
      const num = this.assembler.parseNumber(op);
      if (num !== null) {
        return { type: 'imm', size: explicitBits || hintBits || 16, value: num };
      }

      // Label (for JMP / CALL)
      if (this.program.labels[up] !== undefined) {
        return { type: 'label', size: 16, targetIndex: this.program.labels[up], name: up };
      }

      throw new Error(`Unknown operand '${rawOp}'`);
    }

    readOp(opObj, bits) {
      const b = bits || opObj.size;
      if (opObj.type === 'reg') return this.getReg(opObj.reg);
      if (opObj.type === 'imm') return opObj.value & (b === 8 ? 0xFF : 0xFFFF);
      if (opObj.type === 'mem') return b === 8 ? this.read8(opObj.seg, opObj.off) : this.read16(opObj.seg, opObj.off);
      throw new Error('Cannot read from operand');
    }

    writeOp(opObj, val, bits) {
      const b = bits || opObj.size;
      if (opObj.type === 'reg') this.setReg(opObj.reg, val);
      else if (opObj.type === 'mem') {
        if (b === 8) this.write8(opObj.seg, opObj.off, val);
        else this.write16(opObj.seg, opObj.off, val);
      } else {
        throw new Error('Cannot write to immediate/label operand');
      }
    }

    // Snapshot before executing a step (enables Step Back!)
    saveSnapshot() {
      const snap = {
        regs: { ...this.regs },
        flags: { ...this.flags },
        pc: this.pc,
        steps: this.steps,
        halted: this.halted,
        consoleText: this.consoleText,
        memUndo: [],
      };
      this.history.push(snap);
      if (this.history.length > this.maxHistory) this.history.shift();
      return snap;
    }

    stepBack() {
      if (this.history.length === 0) return false;
      const snap = this.history.pop();
      // Restore memory bytes in reverse order
      for (let i = snap.memUndo.length - 1; i >= 0; i--) {
        const { addr, oldVal } = snap.memUndo[i];
        this.memory[addr] = oldVal;
      }
      this.regs = { ...snap.regs };
      this.flags = { ...snap.flags };
      this.prevRegs = { ...this.regs };
      this.prevFlags = { ...this.flags };
      this.changedRegs.clear();
      this.changedFlags.clear();
      this.changedMemAddrs.clear();
      this.pc = snap.pc;
      this.steps = snap.steps;
      this.halted = snap.halted;
      this.waitingInput = null;
      this.consoleText = snap.consoleText;
      if (this.traceLog.length > 0) this.traceLog.pop();
      return true;
    }

    // Supply keyboard input when paused on INT 21h
    provideInput(text) {
      if (!this.waitingInput) return;
      const mode = this.waitingInput.mode;

      if (mode === 'char' || mode === 'char_noecho') {
        const ch = text.length > 0 ? text.charCodeAt(0) : 13; // Enter = CR
        this.setReg('AL', ch);
        if (mode === 'char') {
          this.consoleText += (ch === 13 ? '\n' : String.fromCharCode(ch));
        }
      } else if (mode === 'line') {
        const dx = this.waitingInput.dx;
        const maxLen = this.read8(this.regs.DS, dx);
        const clipped = text.slice(0, Math.max(0, maxLen - 1));
        this.write8(this.regs.DS, (dx + 1) & 0xFFFF, clipped.length);
        for (let i = 0; i < clipped.length; i++) {
          this.write8(this.regs.DS, (dx + 2 + i) & 0xFFFF, clipped.charCodeAt(i));
        }
        this.write8(this.regs.DS, (dx + 2 + clipped.length) & 0xFFFF, 0x0D);
        this.consoleText += clipped + '\n';
      }

      this.waitingInput = null;
      this.computeDiffs();
    }

    computeDiffs() {
      this.changedRegs.clear();
      for (const r of REG16) {
        if (this.regs[r] !== this.prevRegs[r]) this.changedRegs.add(r);
      }
      this.changedFlags.clear();
      for (const f of FLAG_DEFS) {
        if (this.flags[f.key] !== this.prevFlags[f.key]) this.changedFlags.add(f.key);
      }
    }

    // Execute a SINGLE 8086 instruction
    step() {
      if (!this.program || this.halted || this.waitingInput) return false;
      if (this.pc < 0 || this.pc >= this.program.instructions.length) {
        this.halted = true;
        return false;
      }

      const snap = this.saveSnapshot();
      this.prevRegs = { ...this.regs };
      this.prevFlags = { ...this.flags };
      this.changedMemAddrs.clear();
      this.memWriteLog = [];

      const inst = this.program.instructions[this.pc];
      let nextPC = this.pc + 1;

      try {
        const m = inst.mnemonic;
        const ops = inst.operands;

        // Helper to resolve binary op (dst, src) with proper bit width inference
        const resolvePair = () => {
          if (ops.length !== 2) throw new Error(`${m} requires 2 operands`);
          let dst = this.resolveOperand(ops[0]);
          let src = this.resolveOperand(ops[1], dst.size);
          if (dst.type === 'mem' && src.type === 'reg') dst = this.resolveOperand(ops[0], src.size);
          const bits = (dst.type === 'reg') ? dst.size : (src.type === 'reg' ? src.size : dst.size);
          return { dst, src, bits };
        };

        const jumpTo = (targetOp) => {
          const t = this.resolveOperand(targetOp);
          if (t.type !== 'label') throw new Error(`Jump target '${targetOp}' must be a label`);
          nextPC = t.targetIndex;
        };

        // Handle REP prefix for string instructions
        if (inst.prefix) {
          if (this.regs.CX === 0) {
            // Skip string op completely if CX == 0
            this.pc = nextPC;
            this.regs.IP = this.program.instructions[this.pc]?.ip ?? (inst.ip + 4);
            this.steps++;
            snap.memUndo = this.memWriteLog;
            this.computeDiffs();
            return true;
          }
        }

        switch (m) {
          /* ---- DATA TRANSFER ---- */
          case 'MOV': {
            const { dst, src, bits } = resolvePair();
            this.writeOp(dst, this.readOp(src, bits), bits);
            break;
          }
          case 'XCHG': {
            const { dst, src, bits } = resolvePair();
            const a = this.readOp(dst, bits);
            const b = this.readOp(src, bits);
            this.writeOp(dst, b, bits);
            this.writeOp(src, a, bits);
            break;
          }
          case 'LEA': {
            const dst = this.resolveOperand(ops[0]);
            const src = this.resolveOperand(ops[1]);
            if (src.type !== 'mem') throw new Error(`LEA source must be a memory operand`);
            this.writeOp(dst, src.off, 16);
            break;
          }
          case 'PUSH': {
            const src = this.resolveOperand(ops[0], 16);
            this.push16(this.readOp(src, 16));
            break;
          }
          case 'POP': {
            const dst = this.resolveOperand(ops[0], 16);
            this.writeOp(dst, this.pop16(), 16);
            break;
          }
          case 'PUSHF': this.push16(this.getFlagsWord()); break;
          case 'POPF':  this.setFlagsWord(this.pop16()); break;
          case 'CBW': {
            const al = this.getReg('AL');
            this.setReg('AH', (al & 0x80) ? 0xFF : 0x00);
            break;
          }
          case 'CWD': {
            this.regs.DX = (this.regs.AX & 0x8000) ? 0xFFFF : 0x0000;
            break;
          }

          /* ---- ARITHMETIC ---- */
          case 'ADD': {
            const { dst, src, bits } = resolvePair();
            const res = this.updateAddFlags(this.readOp(dst, bits), this.readOp(src, bits), 0, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'ADC': {
            const { dst, src, bits } = resolvePair();
            const res = this.updateAddFlags(this.readOp(dst, bits), this.readOp(src, bits), this.flags.CF, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'SUB': {
            const { dst, src, bits } = resolvePair();
            const res = this.updateSubFlags(this.readOp(dst, bits), this.readOp(src, bits), 0, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'SBB': {
            const { dst, src, bits } = resolvePair();
            const res = this.updateSubFlags(this.readOp(dst, bits), this.readOp(src, bits), this.flags.CF, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'CMP': {
            const { dst, src, bits } = resolvePair();
            this.updateSubFlags(this.readOp(dst, bits), this.readOp(src, bits), 0, bits);
            break;
          }
          case 'INC': {
            const dst = this.resolveOperand(ops[0]);
            const savedCF = this.flags.CF; // INC does NOT affect CF
            const res = this.updateAddFlags(this.readOp(dst, dst.size), 1, 0, dst.size);
            this.flags.CF = savedCF;
            this.writeOp(dst, res, dst.size);
            break;
          }
          case 'DEC': {
            const dst = this.resolveOperand(ops[0]);
            const savedCF = this.flags.CF; // DEC does NOT affect CF
            const res = this.updateSubFlags(this.readOp(dst, dst.size), 1, 0, dst.size);
            this.flags.CF = savedCF;
            this.writeOp(dst, res, dst.size);
            break;
          }
          case 'NEG': {
            const dst = this.resolveOperand(ops[0]);
            const val = this.readOp(dst, dst.size);
            const res = this.updateSubFlags(0, val, 0, dst.size);
            this.flags.CF = val !== 0 ? 1 : 0;
            this.writeOp(dst, res, dst.size);
            break;
          }
          case 'MUL': {
            const src = this.resolveOperand(ops[0]);
            if (src.size === 8) {
              const res = this.getReg('AL') * this.readOp(src, 8);
              this.regs.AX = res & 0xFFFF;
              const hi = (res >> 8) & 0xFF;
              this.flags.CF = this.flags.OF = hi !== 0 ? 1 : 0;
            } else {
              const res = this.regs.AX * this.readOp(src, 16);
              this.regs.AX = res & 0xFFFF;
              this.regs.DX = (res >>> 16) & 0xFFFF;
              this.flags.CF = this.flags.OF = this.regs.DX !== 0 ? 1 : 0;
            }
            break;
          }
          case 'IMUL': {
            const src = this.resolveOperand(ops[0]);
            if (src.size === 8) {
              const res = toSigned8(this.getReg('AL')) * toSigned8(this.readOp(src, 8));
              this.regs.AX = res & 0xFFFF;
              const overflow = res < -128 || res > 127;
              this.flags.CF = this.flags.OF = overflow ? 1 : 0;
            } else {
              const res = toSigned16(this.regs.AX) * toSigned16(this.readOp(src, 16));
              this.regs.AX = res & 0xFFFF;
              this.regs.DX = (res >> 16) & 0xFFFF;
              const overflow = res < -32768 || res > 32767;
              this.flags.CF = this.flags.OF = overflow ? 1 : 0;
            }
            break;
          }
          case 'DIV': {
            const src = this.resolveOperand(ops[0]);
            if (src.size === 8) {
              const divisor = this.readOp(src, 8);
              if (divisor === 0) throw new Error('Division by zero (INT 0)');
              const q = Math.floor(this.regs.AX / divisor);
              const r = this.regs.AX % divisor;
              if (q > 0xFF) throw new Error('Division overflow');
              this.setReg('AL', q);
              this.setReg('AH', r);
            } else {
              const divisor = this.readOp(src, 16);
              if (divisor === 0) throw new Error('Division by zero (INT 0)');
              const dividend = ((this.regs.DX << 16) >>> 0) + this.regs.AX;
              const q = Math.floor(dividend / divisor);
              const r = dividend % divisor;
              if (q > 0xFFFF) throw new Error('Division overflow');
              this.regs.AX = q & 0xFFFF;
              this.regs.DX = r & 0xFFFF;
            }
            break;
          }
          case 'IDIV': {
            const src = this.resolveOperand(ops[0]);
            if (src.size === 8) {
              const divisor = toSigned8(this.readOp(src, 8));
              if (divisor === 0) throw new Error('Division by zero (INT 0)');
              const dividend = toSigned16(this.regs.AX);
              const q = Math.trunc(dividend / divisor);
              const r = dividend % divisor;
              if (q < -128 || q > 127) throw new Error('Signed division overflow');
              this.setReg('AL', q & 0xFF);
              this.setReg('AH', r & 0xFF);
            } else {
              const divisor = toSigned16(this.readOp(src, 16));
              if (divisor === 0) throw new Error('Division by zero (INT 0)');
              const dividend = (toSigned16(this.regs.DX) * 65536) + this.regs.AX;
              const q = Math.trunc(dividend / divisor);
              const r = dividend % divisor;
              if (q < -32768 || q > 32767) throw new Error('Signed division overflow');
              this.regs.AX = q & 0xFFFF;
              this.regs.DX = r & 0xFFFF;
            }
            break;
          }

          /* ---- BITWISE & LOGIC ---- */
          case 'AND': {
            const { dst, src, bits } = resolvePair();
            const res = this.readOp(dst, bits) & this.readOp(src, bits);
            this.flags.CF = this.flags.OF = 0;
            this.updateSZP(res, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'OR': {
            const { dst, src, bits } = resolvePair();
            const res = this.readOp(dst, bits) | this.readOp(src, bits);
            this.flags.CF = this.flags.OF = 0;
            this.updateSZP(res, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'XOR': {
            const { dst, src, bits } = resolvePair();
            const res = this.readOp(dst, bits) ^ this.readOp(src, bits);
            this.flags.CF = this.flags.OF = 0;
            this.updateSZP(res, bits);
            this.writeOp(dst, res, bits);
            break;
          }
          case 'TEST': {
            const { dst, src, bits } = resolvePair();
            const res = this.readOp(dst, bits) & this.readOp(src, bits);
            this.flags.CF = this.flags.OF = 0;
            this.updateSZP(res, bits);
            break;
          }
          case 'NOT': {
            const dst = this.resolveOperand(ops[0]);
            const mask = dst.size === 8 ? 0xFF : 0xFFFF;
            this.writeOp(dst, (~this.readOp(dst, dst.size)) & mask, dst.size);
            break;
          }

          /* ---- SHIFT & ROTATE ---- */
          case 'SHL': case 'SAL': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const mask = bits === 8 ? 0xFF : 0xFFFF;
            const msb = bits === 8 ? 0x80 : 0x8000;
            for (let c = 0; c < count; c++) {
              this.flags.CF = (val & msb) ? 1 : 0;
              val = (val << 1) & mask;
            }
            if (count > 0) {
              this.updateSZP(val, bits);
              if (count === 1) this.flags.OF = (((val & msb) ? 1 : 0) ^ this.flags.CF);
            }
            this.writeOp(dst, val, bits);
            break;
          }
          case 'SHR': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const origMSB = (val & (bits === 8 ? 0x80 : 0x8000)) ? 1 : 0;
            for (let c = 0; c < count; c++) {
              this.flags.CF = val & 1;
              val >>>= 1;
            }
            if (count > 0) {
              this.updateSZP(val, bits);
              if (count === 1) this.flags.OF = origMSB;
            }
            this.writeOp(dst, val, bits);
            break;
          }
          case 'SAR': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const msb = bits === 8 ? 0x80 : 0x8000;
            const sign = val & msb;
            for (let c = 0; c < count; c++) {
              this.flags.CF = val & 1;
              val = (val >>> 1) | sign;
            }
            if (count > 0) {
              this.updateSZP(val, bits);
              if (count === 1) this.flags.OF = 0;
            }
            this.writeOp(dst, val, bits);
            break;
          }
          case 'ROL': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const mask = bits === 8 ? 0xFF : 0xFFFF;
            const msb = bits === 8 ? 0x80 : 0x8000;
            for (let c = 0; c < count; c++) {
              const bit = (val & msb) ? 1 : 0;
              val = ((val << 1) | bit) & mask;
              this.flags.CF = bit;
            }
            if (count === 1) this.flags.OF = (((val & msb) ? 1 : 0) ^ this.flags.CF);
            this.writeOp(dst, val, bits);
            break;
          }
          case 'ROR': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const msb = bits === 8 ? 0x80 : 0x8000;
            const secMsb = bits === 8 ? 0x40 : 0x4000;
            for (let c = 0; c < count; c++) {
              const bit = val & 1;
              val = (val >>> 1) | (bit ? msb : 0);
              this.flags.CF = bit;
            }
            if (count === 1) this.flags.OF = (((val & msb) ? 1 : 0) ^ ((val & secMsb) ? 1 : 0));
            this.writeOp(dst, val, bits);
            break;
          }
          case 'RCL': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const mask = bits === 8 ? 0xFF : 0xFFFF;
            const msb = bits === 8 ? 0x80 : 0x8000;
            for (let c = 0; c < count; c++) {
              const oldCF = this.flags.CF;
              this.flags.CF = (val & msb) ? 1 : 0;
              val = ((val << 1) | oldCF) & mask;
            }
            if (count === 1) this.flags.OF = (((val & msb) ? 1 : 0) ^ this.flags.CF);
            this.writeOp(dst, val, bits);
            break;
          }
          case 'RCR': {
            const { dst, src, bits } = resolvePair();
            const count = this.readOp(src, 8) & 0x1F;
            let val = this.readOp(dst, bits);
            const msb = bits === 8 ? 0x80 : 0x8000;
            const secMsb = bits === 8 ? 0x40 : 0x4000;
            for (let c = 0; c < count; c++) {
              const oldCF = this.flags.CF;
              this.flags.CF = val & 1;
              val = (val >>> 1) | (oldCF ? msb : 0);
            }
            if (count === 1) this.flags.OF = (((val & msb) ? 1 : 0) ^ ((val & secMsb) ? 1 : 0));
            this.writeOp(dst, val, bits);
            break;
          }

          /* ---- JUMPS & BRANCHES ---- */
          case 'JMP': jumpTo(ops[0]); break;
          case 'JE': case 'JZ':     if (this.flags.ZF === 1) jumpTo(ops[0]); break;
          case 'JNE': case 'JNZ':   if (this.flags.ZF === 0) jumpTo(ops[0]); break;
          case 'JC': case 'JB': case 'JNAE': if (this.flags.CF === 1) jumpTo(ops[0]); break;
          case 'JNC': case 'JAE': case 'JNB': if (this.flags.CF === 0) jumpTo(ops[0]); break;
          case 'JBE': case 'JNA':   if (this.flags.CF === 1 || this.flags.ZF === 1) jumpTo(ops[0]); break;
          case 'JA': case 'JNBE':   if (this.flags.CF === 0 && this.flags.ZF === 0) jumpTo(ops[0]); break;
          case 'JL': case 'JNGE':   if (this.flags.SF !== this.flags.OF) jumpTo(ops[0]); break;
          case 'JGE': case 'JNL':   if (this.flags.SF === this.flags.OF) jumpTo(ops[0]); break;
          case 'JLE': case 'JNG':   if (this.flags.ZF === 1 || this.flags.SF !== this.flags.OF) jumpTo(ops[0]); break;
          case 'JG': case 'JNLE':   if (this.flags.ZF === 0 && this.flags.SF === this.flags.OF) jumpTo(ops[0]); break;
          case 'JS':  if (this.flags.SF === 1) jumpTo(ops[0]); break;
          case 'JNS': if (this.flags.SF === 0) jumpTo(ops[0]); break;
          case 'JO':  if (this.flags.OF === 1) jumpTo(ops[0]); break;
          case 'JNO': if (this.flags.OF === 0) jumpTo(ops[0]); break;
          case 'JP': case 'JPE': if (this.flags.PF === 1) jumpTo(ops[0]); break;
          case 'JNP': case 'JPO': if (this.flags.PF === 0) jumpTo(ops[0]); break;
          case 'JCXZ': if (this.regs.CX === 0) jumpTo(ops[0]); break;

          /* ---- LOOPS & PROCEDURES ---- */
          case 'LOOP': {
            this.regs.CX = (this.regs.CX - 1) & 0xFFFF;
            if (this.regs.CX !== 0) jumpTo(ops[0]);
            break;
          }
          case 'LOOPE': case 'LOOPZ': {
            this.regs.CX = (this.regs.CX - 1) & 0xFFFF;
            if (this.regs.CX !== 0 && this.flags.ZF === 1) jumpTo(ops[0]);
            break;
          }
          case 'LOOPNE': case 'LOOPNZ': {
            this.regs.CX = (this.regs.CX - 1) & 0xFFFF;
            if (this.regs.CX !== 0 && this.flags.ZF === 0) jumpTo(ops[0]);
            break;
          }
          case 'CALL': {
            this.push16(nextPC); // Store return instruction index on stack
            jumpTo(ops[0]);
            break;
          }
          case 'RET': {
            nextPC = this.pop16();
            break;
          }

          /* ---- FLAG CONTROLS ---- */
          case 'CLC': this.flags.CF = 0; break;
          case 'STC': this.flags.CF = 1; break;
          case 'CMC': this.flags.CF = this.flags.CF ? 0 : 1; break;
          case 'CLD': this.flags.DF = 0; break;
          case 'STD': this.flags.DF = 1; break;
          case 'CLI': this.flags.IF = 0; break;
          case 'STI': this.flags.IF = 1; break;

          /* ---- STRING INSTRUCTIONS ---- */
          case 'MOVSB': {
            const val = this.read8(this.regs.DS, this.regs.SI);
            this.write8(this.regs.ES, this.regs.DI, val);
            const d = this.flags.DF ? -1 : 1;
            this.regs.SI = (this.regs.SI + d) & 0xFFFF;
            this.regs.DI = (this.regs.DI + d) & 0xFFFF;
            break;
          }
          case 'MOVSW': {
            const val = this.read16(this.regs.DS, this.regs.SI);
            this.write16(this.regs.ES, this.regs.DI, val);
            const d = this.flags.DF ? -2 : 2;
            this.regs.SI = (this.regs.SI + d) & 0xFFFF;
            this.regs.DI = (this.regs.DI + d) & 0xFFFF;
            break;
          }
          case 'STOSB': {
            this.write8(this.regs.ES, this.regs.DI, this.getReg('AL'));
            this.regs.DI = (this.regs.DI + (this.flags.DF ? -1 : 1)) & 0xFFFF;
            break;
          }
          case 'LODSB': {
            this.setReg('AL', this.read8(this.regs.DS, this.regs.SI));
            this.regs.SI = (this.regs.SI + (this.flags.DF ? -1 : 1)) & 0xFFFF;
            break;
          }

          /* ---- INTERRUPTS & SYSTEM ---- */
          case 'INT': {
            const intNum = this.assembler.parseNumber(ops[0]);
            this.handleInterrupt(intNum);
            break;
          }
          case 'NOP': break;
          case 'HLT': this.halted = true; break;

          default:
            throw new Error(`Unsupported instruction '${m}'`);
        }

        // If REP prefix active, decrement CX and repeat current instruction if CX != 0
        if (inst.prefix) {
          this.regs.CX = (this.regs.CX - 1) & 0xFFFF;
          if (this.regs.CX !== 0) nextPC = this.pc;
        }

        this.pc = nextPC;
        this.regs.IP = this.program.instructions[this.pc]?.ip ?? (inst.ip + 4);
        this.steps++;
        snap.memUndo = this.memWriteLog;
        this.computeDiffs();

        this.traceLog.push(`#${this.steps} [L${inst.line}] ${inst.raw.trim()}`);
        if (this.traceLog.length > 200) this.traceLog.shift();
        return true;

      } catch (err) {
        // Rollback snapshot on runtime error
        this.stepBack();
        this.halted = true;
        throw new Error(`Runtime Error at Line ${inst.line}: ${err.message}`);
      }
    }

    handleInterrupt(intNum) {
      if (intNum === 0x20) {
        this.halted = true;
        return;
      }
      if (intNum === 0x10) {
        const ah = this.getReg('AH');
        if (ah === 0x00) {
          this.consoleText = '';
        } else if (ah === 0x0E) {
          const ch = this.getReg('AL');
          this.consoleText += (ch === 13 ? '\n' : ch === 10 ? '' : String.fromCharCode(ch));
        }
        return;
      }
      if (intNum === 0x21) {
        const ah = this.getReg('AH');
        switch (ah) {
          case 0x01: // Read char with echo
            this.waitingInput = { mode: 'char' };
            break;
          case 0x07: case 0x08: // Read char without echo
            this.waitingInput = { mode: 'char_noecho' };
            break;
          case 0x02: { // Print char in DL
            const dl = this.getReg('DL');
            if (dl === 13) this.consoleText += '\n';
            else if (dl !== 10) this.consoleText += String.fromCharCode(dl);
            this.setReg('AL', dl);
            break;
          }
          case 0x09: { // Print '$'-terminated string at DS:DX
            let off = this.regs.DX;
            let guard = 0;
            while (guard < 4096) {
              const b = this.read8(this.regs.DS, off);
              if (b === 0x24) break; // '$'
              if (b === 0x0D) this.consoleText += '\n';
              else if (b !== 0x0A) this.consoleText += String.fromCharCode(b);
              off = (off + 1) & 0xFFFF;
              guard++;
            }
            break;
          }
          case 0x0A: // Buffered string input at DS:DX
            this.waitingInput = { mode: 'line', dx: this.regs.DX };
            break;
          case 0x4C: // Exit program
            this.halted = true;
            break;
          default:
            this.traceLog.push(`(INT 21h AH=${hex2(ah)}h ignored)`);
        }
      }
    }
  }

  window.Open8086.CPU8086 = CPU8086;
})();
