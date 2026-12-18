(() => {
  'use strict';

  window.Open8086 = window.Open8086 || {};

  const REG16 = ['AX', 'BX', 'CX', 'DX', 'CS', 'DS', 'SS', 'ES', 'IP', 'SP', 'BP', 'SI', 'DI'];
  const REG8  = ['AL', 'AH', 'BL', 'BH', 'CL', 'CH', 'DL', 'DH'];
  const ALL_REGS = [...REG16, ...REG8];

  const FLAG_DEFS = [
    { key: 'CF', bit: 0,  name: 'Carry Flag' },
    { key: 'PF', bit: 2,  name: 'Parity Flag' },
    { key: 'AF', bit: 4,  name: 'Auxiliary Carry' },
    { key: 'ZF', bit: 6,  name: 'Zero Flag' },
    { key: 'SF', bit: 7,  name: 'Sign Flag' },
    { key: 'TF', bit: 8,  name: 'Trap Flag' },
    { key: 'IF', bit: 9,  name: 'Interrupt Enable' },
    { key: 'DF', bit: 10, name: 'Direction Flag' },
    { key: 'OF', bit: 11, name: 'Overflow Flag' },
  ];

  const ASM_DIRECTIVES = new Set([
    '.MODEL', '.STACK', '.DATA', '.CODE', '.8086', 'PROC', 'ENDP', 'END',
    'DB', 'DW', 'DD', 'EQU', 'DUP', 'OFFSET', 'BYTE', 'WORD', 'PTR',
    'SEGMENT', 'ENDS', 'ASSUME', 'ORG', '@DATA', 'SMALL', 'TINY', 'MEDIUM', 'LARGE'
  ]);

  const ASM_MNEMONICS = new Set([
    'MOV', 'XCHG', 'LEA', 'PUSH', 'POP', 'PUSHF', 'POPF', 'CBW', 'CWD',
    'ADD', 'ADC', 'SUB', 'SBB', 'CMP', 'INC', 'DEC', 'NEG', 'MUL', 'IMUL', 'DIV', 'IDIV',
    'AND', 'OR', 'XOR', 'TEST', 'NOT', 'SHL', 'SAL', 'SHR', 'SAR', 'ROL', 'ROR', 'RCL', 'RCR',
    'JMP', 'JE', 'JZ', 'JNE', 'JNZ', 'JC', 'JB', 'JNAE', 'JNC', 'JAE', 'JNB',
    'JBE', 'JNA', 'JA', 'JNBE', 'JL', 'JNGE', 'JGE', 'JNL', 'JLE', 'JNG', 'JG', 'JNLE',
    'JS', 'JNS', 'JO', 'JNO', 'JP', 'JPE', 'JNP', 'JPO', 'JCXZ',
    'LOOP', 'LOOPE', 'LOOPZ', 'LOOPNE', 'LOOPNZ', 'CALL', 'RET',
    'CLC', 'STC', 'CMC', 'CLD', 'STD', 'CLI', 'STI',
    'REP', 'REPE', 'REPZ', 'REPNE', 'REPNZ', 'MOVSB', 'MOVSW', 'STOSB', 'LODSB',
    'INT', 'NOP', 'HLT'
  ]);

  const ASM_REGISTERS = new Set(ALL_REGS);

  /* Utility Helpers */
  const hex2 = (n) => ((n & 0xFF) >>> 0).toString(16).toUpperCase().padStart(2, '0');
  const hex4 = (n) => ((n & 0xFFFF) >>> 0).toString(16).toUpperCase().padStart(4, '0');
  const bin8 = (n) => ((n & 0xFF) >>> 0).toString(2).padStart(8, '0');
  const bin16 = (n) => ((n & 0xFFFF) >>> 0).toString(2).padStart(16, '0');
  const toSigned8 = (n) => ((n & 0xFF) << 24) >> 24;
  const toSigned16 = (n) => ((n & 0xFFFF) << 16) >> 16;

  function evenParity(byte) {
    let v = byte & 0xFF;
    let ones = 0;
    while (v) { ones += v & 1; v >>= 1; }
    return (ones % 2 === 0) ? 1 : 0;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  Object.assign(window.Open8086, {
    REG16,
    REG8,
    ALL_REGS,
    FLAG_DEFS,
    ASM_DIRECTIVES,
    ASM_MNEMONICS,
    ASM_REGISTERS,
    hex2,
    hex4,
    bin8,
    bin16,
    toSigned8,
    toSigned16,
    evenParity,
    escapeHtml,
  });
})();
