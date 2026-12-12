// Tiny JSON-file database.
// The whole database lives in data/db.json. It is loaded into memory once and
// written back atomically (temp file + rename) after every change.
const fs = require('fs');
const path = require('path');

const DB_FILE = process.env.FFDS_DB || path.join(__dirname, 'data', 'db.json');

let state = null;

function load() {
  if (!fs.existsSync(DB_FILE)) {
    console.log(`No database at ${DB_FILE}; creating it with demo data...`);
    require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'seed.js')], { stdio: 'inherit', env: process.env });
  }
  state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  // Older databases: make sure every collection exists.
  for (const k of ['receipts', 'supplierInvoices', 'payments', 'quotations', 'stockReturns', 'refunds', 'cashUps']) state[k] ??= [];
  return state;
}

function db() {
  return state || load();
}

function save() {
  const json = JSON.stringify(state, null, 2);
  const tmp = DB_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, json);
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    // On Windows, antivirus, OneDrive or an editor holding db.json open can make
    // the rename fail (EPERM / EBUSY / EACCES). Fall back to writing in place.
    if (!['EPERM', 'EBUSY', 'EACCES', 'EXDEV'].includes(err.code)) throw err;
    fs.writeFileSync(DB_FILE, json);
    try { fs.unlinkSync(tmp); } catch {}
  }
}


module.exports = { db, save, load, DB_FILE };
