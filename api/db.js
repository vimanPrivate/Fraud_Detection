// Tiny JSON-file database.
// The whole database lives in data/db.json. It is loaded into memory once and
// written back atomically (temp file + rename) after every change.
const fs = require('fs');
const path = require('path');

const DB_FILE = process.env.FFDS_DB || path.join(__dirname, 'data', 'db.json');

let state = null;

function load() {
  if (!fs.existsSync(DB_FILE)) {
    throw new Error(`Database file not found at ${DB_FILE}. Run "npm run seed" first.`);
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
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DB_FILE);
}


module.exports = { db, save, load, DB_FILE };
