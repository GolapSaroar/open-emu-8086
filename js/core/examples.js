(() => {
  'use strict';

  window.Open8086 = window.Open8086 || {};

  const EXAMPLES = {
    hello: `; Example 1: Hello World using DOS INT 21h (AH=09h)
.MODEL SMALL
.STACK 100h

.DATA
    MSG DB 'Hello from Open8086 Emulator!', 0Dh, 0Ah
        DB 'No 14-day limit. Step through to watch AX, DX & Flags!$'

.CODE
MAIN PROC
    MOV AX, @DATA
    MOV DS, AX          ; Initialize Data Segment

    LEA DX, MSG         ; Load address of MSG into DX
    MOV AH, 09h         ; DOS print string function
    INT 21h             ; Call DOS interrupt

    MOV AH, 4Ch         ; Exit program
    INT 21h
MAIN ENDP
END MAIN`,

    sum: `; Example 2: Sum of 1 to 10 using LOOP instruction
.MODEL SMALL
.STACK 100h

.DATA
    RESULT DW 0

.CODE
MAIN PROC
    MOV AX, @DATA
    MOV DS, AX

    MOV CX, 10          ; Loop counter = 10
    MOV AX, 0           ; Accumulator = 0
    MOV BX, 1           ; Current number = 1

SUM_LOOP:
    ADD AX, BX          ; AX = AX + BX
    INC BX              ; Next number
    LOOP SUM_LOOP       ; Decrement CX and jump if CX != 0

    MOV RESULT, AX      ; Store final sum (55 = 0037h) in memory

    ; Print confirmation
    MOV DL, 'O'
    MOV AH, 02h
    INT 21h
    MOV DL, 'K'
    INT 21h

    MOV AH, 4Ch
    INT 21h
MAIN ENDP
END MAIN`,

    input: `; Example 3: Interactive Keyboard Input & Uppercase Converter
.MODEL SMALL
.STACK 100h

.DATA
    PROMPT DB 'Enter a lowercase letter (a-z): $'
    OUTMSG DB 0Dh, 0Ah, 'Uppercase is: $'

.CODE
MAIN PROC
    MOV AX, @DATA
    MOV DS, AX

    ; Print prompt
    LEA DX, PROMPT
    MOV AH, 09h
    INT 21h

    ; Read 1 character from keyboard (stored in AL)
    MOV AH, 01h
    INT 21h

    ; Convert lowercase to uppercase (subtract 20h)
    MOV BL, AL
    SUB BL, 20h

    ; Print result message
    LEA DX, OUTMSG
    MOV AH, 09h
    INT 21h

    ; Print converted character
    MOV DL, BL
    MOV AH, 02h
    INT 21h

    MOV AH, 4Ch
    INT 21h
MAIN ENDP
END MAIN`,

    stack: `; Example 4: Stack (PUSH/POP) & Procedure (CALL/RET)
.MODEL SMALL
.STACK 100h

.CODE
MAIN PROC
    MOV AX, 1234h
    MOV BX, 5678h

    ; Swap AX and BX using the Stack
    PUSH AX
    PUSH BX
    POP AX              ; AX becomes 5678h
    POP BX              ; BX becomes 1234h

    ; Call custom subroutine to add AX + BX -> CX
    CALL ADD_NUMS

    MOV AH, 4Ch
    INT 21h
MAIN ENDP

ADD_NUMS PROC
    MOV CX, AX
    ADD CX, BX
    RET
ADD_NUMS ENDP

END MAIN`,

    array: `; Example 5: Find Maximum Value in a Byte Array
.MODEL SMALL
.STACK 100h

.DATA
    NUMS DB 14, 87, 32, 99, 45, 61
    COUNT DW 6
    MAX_VAL DB 0

.CODE
MAIN PROC
    MOV AX, @DATA
    MOV DS, AX

    LEA SI, NUMS        ; SI points to first element
    MOV CX, COUNT       ; Number of elements
    MOV AL, [SI]        ; Assume first element is max
    INC SI
    DEC CX

FIND_MAX:
    MOV BL, [SI]
    CMP BL, AL          ; Compare current element with max
    JBE NOT_GREATER     ; If BL <= AL, skip update
    MOV AL, BL          ; New max found! (99 = 63h)
NOT_GREATER:
    INC SI
    LOOP FIND_MAX

    MOV MAX_VAL, AL     ; Save max value to memory

    MOV AH, 4Ch
    INT 21h
MAIN ENDP
END MAIN`,

    flags: `; Example 6: Watch All CPU Flags Change (CF, ZF, SF, OF, PF, AF)
.MODEL SMALL
.CODE
MAIN PROC
    ; 1. Trigger Zero Flag (ZF=1) & Parity Flag (PF=1)
    MOV AL, 05h
    SUB AL, 05h

    ; 2. Trigger Carry Flag (CF=1) & Auxiliary Flag (AF=1)
    MOV AL, 0FFh
    ADD AL, 01h

    ; 3. Trigger Sign Flag (SF=1) & Overflow Flag (OF=1)
    MOV AL, 7Fh         ; +127 (max signed 8-bit)
    ADD AL, 01h         ; Becomes 80h (-128) -> Signed Overflow!

    ; 4. Manual Flag Controls
    STD                 ; Set Direction Flag (DF=1)
    CLD                 ; Clear Direction Flag (DF=0)
    STC                 ; Set Carry Flag (CF=1)
    CLC                 ; Clear Carry Flag (CF=0)

    HLT
MAIN ENDP
END MAIN`
  };

  window.Open8086.EXAMPLES = EXAMPLES;
})();
