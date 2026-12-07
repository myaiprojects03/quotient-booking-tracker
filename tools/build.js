// Bundles src/*.js into dist/Code.gs: one file to paste into the Apps Script editor.
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'src');
const files = fs.readdirSync(src).filter((f) => f.endsWith('.js')).sort();
const body = files.map((f) => `// ---- ${f} ----\n` + fs.readFileSync(path.join(src, f), 'utf8').trim()).join('\n\n');
const header = '// Booking tracker for Quotient + Google Sheets. Built from src/ by tools/build.js; edit src/, not this file.\n\n';
fs.mkdirSync(path.join(__dirname, '..', 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'dist', 'Code.gs'), header + body + '\n');
console.log(`dist/Code.gs written from ${files.length} files`);
