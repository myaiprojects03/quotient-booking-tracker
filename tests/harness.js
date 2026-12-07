// Loads the Apps Script files into one sandbox (as Apps Script does) with in-memory fakes
// of the Google services they use.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class FakeRange {
  constructor(sheet, row, col, rows, cols) {
    Object.assign(this, { sheet, row, col, rows, cols });
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.rows; r++) {
      const line = this.sheet.data[this.row - 1 + r] || [];
      const vals = [];
      for (let c = 0; c < this.cols; c++) {
        const v = line[this.col - 1 + c];
        vals.push(v === undefined ? '' : v);
      }
      out.push(vals);
    }
    return out;
  }
  setValues(values) {
    if (values.length !== this.rows || values.some((v) => v.length !== this.cols)) {
      throw new Error(`setValues size mismatch on ${this.sheet.name}`);
    }
    this.sheet.calls++;
    values.forEach((line, r) => {
      const target = (this.sheet.data[this.row - 1 + r] = this.sheet.data[this.row - 1 + r] || []);
      line.forEach((v, c) => { target[this.col - 1 + c] = v; });
    });
    return this;
  }
  clearContent() {
    for (let r = 0; r < this.rows; r++) {
      const line = this.sheet.data[this.row - 1 + r];
      if (!line) continue;
      for (let c = 0; c < this.cols; c++) line[this.col - 1 + c] = '';
    }
    return this;
  }
  setFontWeight() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.data = []; this.calls = 0; }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) {
      if ((this.data[i] || []).some((v) => v !== '' && v !== undefined && v !== null)) return i + 1;
    }
    return 0;
  }
  getLastColumn() {
    return this.data.reduce((m, line) => {
      let last = 0;
      (line || []).forEach((v, i) => { if (v !== '' && v !== undefined && v !== null) last = i + 1; });
      return Math.max(m, last);
    }, 0);
  }
  getRange(row, col, rows = 1, cols = 1) { return new FakeRange(this, row, col, rows, cols); }
  appendRow(values) { this.data[this.getLastRow()] = values.slice(); this.calls++; }
  setFrozenRows() {}
  // test helpers
  objects() {
    const [head, ...rest] = this.data.slice(0, this.getLastRow());
    return rest.filter((r) => r && r.some((v) => v !== '' && v != null))
      .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
  }
}

class FakeSpreadsheet {
  constructor() { this.sheets = {}; this.toasts = []; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { return (this.sheets[n] = new FakeSheet(n)); }
  toast(m) { this.toasts.push(m); }
  getSpreadsheetTimeZone() { return ''; }
}

function load({ bundle = false } = {}) {
  const ss = new FakeSpreadsheet();
  let locked = false;
  const sandbox = {
    console,
    SpreadsheetApp: { getActive: () => ss, getUi: () => ({ alert() {}, createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => (locked ? false : (locked = true)), releaseLock: () => { locked = false; } }) },
    Utilities: { getUuid: () => '1234abcd-0000-4000-8000-feedfacecafe' },
    ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
  };
  vm.createContext(sandbox);
  if (bundle) {
    const file = path.join(__dirname, '..', 'dist', 'Code.gs');
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: 'Code.gs' });
  } else {
    const dir = path.join(__dirname, '..', 'src');
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
      vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f });
    }
  }
  sandbox.setupSheets(ss);
  return { g: sandbox, ss, setLocked: (v) => { locked = v; } };
}

module.exports = { load, FakeSheet };
