# Open8086 — Free 8086 Microprocessor Emulator & IDE

**Developed by Golap Saroar • Dept. of CSE, RUET (CSE '24 Series)**  
*A Free EMU8086 Alternative for Classmates & Future Juniors*

🌐 Live Demo – Try Open8086: https://golapsaroar.github.io/open-emu-8086/

---

## About the Project
Open8086 is a modern, browser-based Intel 8086 Assembly Language IDE, Two-Pass Assembler, and Step-by-Step Debugger built as a zero-cost, installation-free alternative to paid EMU8086 for students of **Department of Computer Science & Engineering, Rajshahi University of Engineering & Technology (RUET)**.

## Folder Structure
```text
open8086/
├── index.html                 # Main IDE layout, custom 8086 IC branding & Developer showcase
├── README.md                  # Documentation, credits & keyboard shortcuts
├── css/
│   └── styles.css             # Custom scrollbars, animations & 8086 syntax colors
└── js/
    ├── core/
    │   ├── constants.js       # Registers, flags, keywords & formatting helpers
    │   └── examples.js        # Built-in 8086 sample programs
    ├── engine/
    │   ├── assembler.js       # Two-pass 8086 assembler (.MODEL, .DATA, .CODE, labels)
    │   └── cpu.js             # 8086 CPU execution engine, 1MB memory & INT 21h/10h
    └── ui/
        ├── editor.js          # Syntax highlighter, auto-indent, comments & font controls
        └── app.js             # File System save/open, auto-save & debugger panels
```

## Keyboard Shortcuts
- **`Ctrl + S`** — Save directly to the currently open `.asm` file on disk
- **`Ctrl + Shift + S`** — Save As (choose folder & filename)
- **`Ctrl + /`** — Toggle line/block comment (`;`)
- **`Ctrl + D`** — Duplicate current line or selection
- **`Tab` / `Shift + Tab`** — Indent / Unindent selected lines
- **`Ctrl + +` / `Ctrl + -`** — Increase / Decrease editor font size
- **`F5`** — Assemble & Enter Emulate Mode
- **`F8`** — Single Step in Debugger Mode

## Developer & Contact
- **Name:** Golap Saroar
- **Affiliation:** CSE '24 Series, Dept. of CSE, RUET
- **LinkedIn:** [linkedin.com/in/golap-saroar-a52031355](https://www.linkedin.com/in/golap-saroar-a52031355)
- **Facebook:** [facebook.com/golap.saroar.9](https://www.facebook.com/golap.saroar.9)
- **Email:** golapsaroar6@gmail.com
