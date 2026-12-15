import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'dentmis.sqlite');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DATABASE_URL = process.env.DATABASE_URL || '';
const usePg = !!DATABASE_URL;
let db = null;
let pgPool = null;

function convertSql(sql) {
  if (!usePg) return sql;
  let i = 0;
  return sql.replace(/\?/g, () => '$' + (++i));
}
async function q(sql, ...params) {
  if (globalThis.__tx?.q) return globalThis.__tx.q(sql, ...params);
  if (usePg) { const r = await pgPool.query(convertSql(sql), params); return r.rows; }
  return db.prepare(sql).all(...params);
}
async function get(sql, ...params) {
  if (globalThis.__tx?.get) return globalThis.__tx.get(sql, ...params);
  if (usePg) { const r = await pgPool.query(convertSql(sql), params); return r.rows[0]; }
  return db.prepare(sql).get(...params);
}
async function run(sql, ...params) {
  if (globalThis.__tx?.run) return globalThis.__tx.run(sql, ...params);
  if (usePg) { const r = await pgPool.query(convertSql(sql), params); return r; }
  return db.prepare(sql).run(...params);
}
async function execSql(sql) {
  if (usePg) { await pgPool.query(sql); return; }
  db.exec(sql);
}
async function tx(fn) {
  if (usePg) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      globalThis.__tx = {
        q: async (sql, ...params) => (await client.query(convertSql(sql), params)).rows,
        get: async (sql, ...params) => (await client.query(convertSql(sql), params)).rows[0],
        run: async (sql, ...params) => client.query(convertSql(sql), params),
      };
      const r = await fn();
      await client.query('COMMIT');
      return r;
    } catch (e) { await client.query('ROLLBACK'); throw e; }
    finally { globalThis.__tx = null; client.release(); }
  }
  db.exec('BEGIN');
  try { const r = await fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
async function initDbConnection() {
  if (usePg) {
    const ssl = process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false };
    pgPool = new pg.Pool({ connectionString: DATABASE_URL, ssl });
  } else {
    db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  }
}

function nowIso() { return new Date().toISOString(); }
function todayStr() { return new Date().toISOString().slice(0, 10); }
function monthsAgoIso(months, from = new Date()) {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}
function fmtDateRu(iso) {
  if (!iso) return '—';
  const m = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso);
}
function uid() { return crypto.randomBytes(12).toString('hex'); }
function hashPass(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPass(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64).toString('hex');
  try { return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex')); }
  catch { return false; }
}

async function initDb() {
  await execSql(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      login TEXT NOT NULL UNIQUE,
      pass TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','admin','doctor')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      last TEXT NOT NULL DEFAULT '',
      first TEXT NOT NULL DEFAULT '',
      middle TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      birth TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      source_id TEXT REFERENCES sources(id) ON DELETE SET NULL,
      note TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id TEXT NOT NULL REFERENCES users(id),
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      duration INTEGER NOT NULL DEFAULT 30,
      service TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'wait' CHECK(status IN ('wait','progress','done','cancel')),
      note TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      appt_id TEXT REFERENCES appointments(id) ON DELETE SET NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id TEXT NOT NULL REFERENCES users(id),
      date TEXT NOT NULL,
      complaints TEXT NOT NULL DEFAULT '',
      diagnosis TEXT NOT NULL DEFAULT '',
      treatment TEXT NOT NULL DEFAULT '',
      recommendations TEXT NOT NULL DEFAULT '',
      total REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS visit_services (
      id TEXT PRIMARY KEY,
      visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      tooth TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      qty REAL NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS treatment_plans (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','done','cancel')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS treatment_plan_items (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL REFERENCES treatment_plans(id) ON DELETE CASCADE,
      tooth TEXT NOT NULL DEFAULT '',
      service TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      qty REAL NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','done','cancel')),
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      visit_id TEXT REFERENCES visits(id) ON DELETE SET NULL,
      filename TEXT NOT NULL,
      original TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT '',
      size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      visit_id TEXT REFERENCES visits(id) ON DELETE SET NULL,
      date TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      method TEXT NOT NULL DEFAULT 'cash',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS materials (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'шт',
      stock REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS material_moves (
      id TEXT PRIMARY KEY,
      material_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('in','out')),
      qty REAL NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payrolls (
      id TEXT PRIMARY KEY,
      doctor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period TEXT NOT NULL,
      amount_base REAL NOT NULL DEFAULT 0,
      percent REAL NOT NULL DEFAULT 30,
      bonus REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lab_orders (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      lab_name TEXT NOT NULL DEFAULT '',
      item TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','inwork','ready','fitted','cancel')),
      sent_date TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      patient_id TEXT REFERENCES patients(id) ON DELETE SET NULL,
      assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','cancel')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);
}

async function migrateDb() {
  if (usePg) {
    await execSql(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT ''`);
    await execSql(`CREATE TABLE IF NOT EXISTS tooth_notes (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      tooth TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      UNIQUE(patient_id, tooth)
    )`);
    await execSql(`ALTER TABLE tooth_notes ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT ''`);
    return;
  }
  const cols = db.prepare("PRAGMA table_info(tasks)").all().map(c => c.name);
  if (!cols.includes('kind')) db.prepare("ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT ''").run();
  db.exec(`CREATE TABLE IF NOT EXISTS tooth_notes (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    tooth TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(patient_id, tooth)
  )`);
  const tcols = db.prepare("PRAGMA table_info(tooth_notes)").all().map(c => c.name);
  if (!tcols.includes('color')) db.prepare("ALTER TABLE tooth_notes ADD COLUMN color TEXT NOT NULL DEFAULT ''").run();
}

async function ensureRecallTasks() {
  const cutoff = monthsAgoIso(6);
  const today = todayStr();
  const rows = await q(`
    SELECT p.id as patient_id,
           TRIM(p.last || ' ' || p.first || ' ' || COALESCE(p.middle,'')) as patient_name,
           p.phone,
           MAX(v.date) as last_visit
    FROM patients p
    JOIN visits v ON v.patient_id = p.id
    GROUP BY p.id
  `);
  await tx(async () => {
    for (const r of rows) {
      const last = String(r.last_visit || '').slice(0, 10);
      if (!last || last.length < 10) continue;
      const needsRecall = last <= cutoff;
      const existingOpen = await get("SELECT id, note FROM tasks WHERE patient_id=? AND kind='recall_6m' AND status='open' LIMIT 1", r.patient_id);
      if (needsRecall) {
        const title = 'Напоминание: пациент не был на приеме 6 месяцев';
        const note = `Последний визит: ${fmtDateRu(last)}. Телефон: ${r.phone || '—'}. Рекомендуется связаться с пациентом и предложить профилактический осмотр.`;
        if (!existingOpen) {
          await run(`INSERT INTO tasks (id,patient_id,assignee_id,title,due_date,status,note,created_at,kind)
               VALUES (?,?,?,?,?,'open',?,?, 'recall_6m')`,
            uid(), r.patient_id, null, title, today, note, nowIso());
        } else {
          await run(`UPDATE tasks SET title=?, note=? WHERE id=?`, title, note, existingOpen.id);
        }
      } else if (existingOpen) {
        await run(`UPDATE tasks SET status='done', note=? WHERE id=?`,
          String(existingOpen.note || '') + ' (Автоматически закрыто: пациент был на приеме.)', existingOpen.id);
      }
    }
  });
}

async function seed() {
  const userCount = (await get('SELECT COUNT(*) as c FROM users')).c;
  if (userCount > 0) return;
  await tx(async () => {
  const now = nowIso();
  const ownerId = uid();
  const adminId = uid();
  const doc1Id = uid();
  const doc2Id = uid();
  await run('INSERT INTO users (id,name,login,pass,role,active,created_at) VALUES (?,?,?,?,?,?,?)', ownerId,'Владелец Клиники','owner',hashPass('owner123'),'owner',1,now);
  await run('INSERT INTO users (id,name,login,pass,role,active,created_at) VALUES (?,?,?,?,?,?,?)', adminId,'Администратор Анна','admin',hashPass('admin123'),'admin',1,now);
  await run('INSERT INTO users (id,name,login,pass,role,active,created_at) VALUES (?,?,?,?,?,?,?)', doc1Id,'Иванова А.С. (терапевт)','doctor1',hashPass('doctor123'),'doctor',1,now);
  await run('INSERT INTO users (id,name,login,pass,role,active,created_at) VALUES (?,?,?,?,?,?,?)', doc2Id,'Петров Д.В. (хирург)','doctor2',hashPass('doctor123'),'doctor',1,now);

  const s1 = uid(), s2 = uid(), s3 = uid(), s4 = uid();
  await run('INSERT INTO sources (id,name) VALUES (?,?)', s1,'Сайт');
  await run('INSERT INTO sources (id,name) VALUES (?,?)', s2,'2ГИС');
  await run('INSERT INTO sources (id,name) VALUES (?,?)', s3,'Рекомендация');
  await run('INSERT INTO sources (id,name) VALUES (?,?)', s4,'Instagram');

  const p1=uid(), p2=uid(), p3=uid(), p4=uid();
  await run(`INSERT INTO patients (id,last,first,middle,phone,birth,gender,source_id,note,address,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, p1,'Алексеева','Мария','Игоревна','+7 (921) 555-12-34','1988-04-12','Ж',s1,'Аллергия на лидокаин','',now);
  await run(`INSERT INTO patients (id,last,first,middle,phone,birth,gender,source_id,note,address,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, p2,'Борисов','Игорь','Петрович','+7 (911) 234-56-78','1975-09-30','М',s2,'','',now);
  await run(`INSERT INTO patients (id,last,first,middle,phone,birth,gender,source_id,note,address,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, p3,'Волкова','Елена','Сергеевна','+7 (903) 777-88-99','1995-01-25','Ж',s3,'Беременность — рентген по показаниям','',now);
  await run(`INSERT INTO patients (id,last,first,middle,phone,birth,gender,source_id,note,address,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, p4,'Громов','Алексей','Николаевич','+7 (999) 111-22-33','1982-07-08','М',s4,'Сахарный диабет 2 типа','',now);

  const today = new Date().toISOString().slice(0,10);
  const yday = new Date(Date.now()-86400000).toISOString().slice(0,10);
  const a1=uid(), a2=uid(), a3=uid(), a4=uid();
  await run(`INSERT INTO appointments (id,patient_id,doctor_id,date,time,duration,service,status,note,amount,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, a1,p1,doc1Id,today,'09:00',30,'Лечение кариеса 3.6','done','',4500,now);
  await run(`INSERT INTO appointments (id,patient_id,doctor_id,date,time,duration,service,status,note,amount,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, a2,p2,doc1Id,today,'10:00',30,'Профгигиена','wait','',3500,now);
  await run(`INSERT INTO appointments (id,patient_id,doctor_id,date,time,duration,service,status,note,amount,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, a3,p3,doc2Id,today,'11:00',60,'Консультация по имплантации','wait','',2000,now);
  await run(`INSERT INTO appointments (id,patient_id,doctor_id,date,time,duration,service,status,note,amount,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, a4,p4,doc2Id,yday,'15:00',30,'Удаление 3.8','done','',5000,now);

  const v1=uid(), v2=uid();
  await run(`INSERT INTO visits (id,appt_id,patient_id,doctor_id,date,complaints,diagnosis,treatment,recommendations,total,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, v1,a1,p1,doc1Id,today,'Боль в зубе слева снизу','Кариес 3.6','Препарирование, пломба композит','Контроль через 6 мес',4500,now);
  await run(`INSERT INTO visits (id,appt_id,patient_id,doctor_id,date,complaints,diagnosis,treatment,recommendations,total,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`, v2,a4,p4,doc2Id,yday,'Боль в области зуба мудрости','Перикоронит 3.8','Удаление 3.8','Холод, антисептик, контроль через 3 дня',5000,now);
  const vs1=uid(), vs2=uid();
  await run('INSERT INTO visit_services (id,visit_id,name,tooth,price,qty) VALUES (?,?,?,?,?,?)', vs1,v1,'Лечение кариеса','36',4500,1);
  await run('INSERT INTO visit_services (id,visit_id,name,tooth,price,qty) VALUES (?,?,?,?,?,?)', vs2,v2,'Удаление зуба','38',5000,1);

  const plan1=uid();
  await run('INSERT INTO treatment_plans (id,patient_id,doctor_id,title,status,created_at) VALUES (?,?,?,?,?,?)', plan1,p3,doc1Id,'План санации полости рта','active',now);
  await run('INSERT INTO treatment_plan_items (id,plan_id,tooth,service,price,qty,status,note) VALUES (?,?,?,?,?,?,?,?)', uid(),plan1,'16','Лечение кариеса',4500,1,'planned','');
  await run('INSERT INTO treatment_plan_items (id,plan_id,tooth,service,price,qty,status,note) VALUES (?,?,?,?,?,?,?,?)', uid(),plan1,'26','Лечение кариеса',4500,1,'planned','');
  await run('INSERT INTO treatment_plan_items (id,plan_id,tooth,service,price,qty,status,note) VALUES (?,?,?,?,?,?,?,?)', uid(),plan1,'','Профгигиена',3500,1,'planned','');

  await run('INSERT INTO payments (id,patient_id,visit_id,date,amount,method,note,created_at) VALUES (?,?,?,?,?,?,?,?)', uid(),p1,v1,today,4500,'card','Оплата лечения',now);
  await run('INSERT INTO payments (id,patient_id,visit_id,date,amount,method,note,created_at) VALUES (?,?,?,?,?,?,?,?)', uid(),p4,v2,yday,3000,'cash','Частичная оплата',now);

  const m1=uid(), m2=uid();
  await run('INSERT INTO materials (id,name,unit,stock,min_stock,price) VALUES (?,?,?,?,?,?)', m1,'Композит A2','шт',10,3,1200);
  await run('INSERT INTO materials (id,name,unit,stock,min_stock,price) VALUES (?,?,?,?,?,?)', m2,'Анестезин карпула','шт',50,10,80);
  await run('INSERT INTO material_moves (id,material_id,date,kind,qty,cost,note,created_at) VALUES (?,?,?,?,?,?,?,?)', uid(),m1,today,'in',10,12000,'Поставка',now);
  await run('INSERT INTO material_moves (id,material_id,date,kind,qty,cost,note,created_at) VALUES (?,?,?,?,?,?,?,?)', uid(),m2,today,'in',50,4000,'Поставка',now);

  await run('INSERT INTO payrolls (id,doctor_id,period,amount_base,percent,bonus,total,note,created_at) VALUES (?,?,?,?,?,?,?,?,?)', uid(),doc1Id,today.slice(0,7),4500,30,0,1350,'Авторасчет (пример)',now);

  await run('INSERT INTO lab_orders (id,patient_id,doctor_id,lab_name,item,status,sent_date,due_date,price,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    uid(),p3,doc2Id,'ДенталЛаб','Коронка циркониевая 26','inwork',yday,today,12000,'',now);

  await run('INSERT INTO tasks (id,patient_id,assignee_id,title,due_date,status,note,created_at) VALUES (?,?,?,?,?,?,?,?)',
    uid(),p2,adminId,'Позвонить пациенту для подтверждения визита',today,'open','',now);
  await run('INSERT INTO tasks (id,patient_id,assignee_id,title,due_date,status,note,created_at) VALUES (?,?,?,?,?,?,?,?)',
    uid(),p4,adminId,'Напомнить о доплате за удаление',today,'open','Долг 2000 ₽',now);
  });
}
// startup moved to start()

/* ---------- helpers ---------- */
function json(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
}
function notFound(res) { json(res, 404, { error: 'Not found' }); }
function bad(res, msg = 'Bad request') { json(res, 400, { error: msg }); }
function unauthorized(res) { json(res, 401, { error: 'Unauthorized' }); }
function forbidden(res) { json(res, 403, { error: 'Forbidden' }); }

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach(p => { const i = p.indexOf('='); if (i > -1) out[p.slice(0,i).trim()] = decodeURIComponent(p.slice(i+1).trim()); });
  return out;
}

async function readBody(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new Error('Invalid JSON'); }
}

async function getUserFromReq(req) {
  const cookies = parseCookies(req);
  const token = cookies.sid;
  if (!token) return null;
  const row = await get(`SELECT s.token, u.id, u.name, u.login, u.role, u.active
                   FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`, token);
  if (!row || !row.active) return null;
  return row;
}
async function requireAuth(req, res, roles = null) {
  const user = await getUserFromReq(req);
  if (!user) { unauthorized(res); return null; }
  if (roles && !roles.includes(user.role)) { forbidden(res); return null; }
  return user;
}

function safeName(name) { return String(name || 'file').replace(/[^\w.\-А-Яа-яЁё ]+/g, '_').slice(0, 120) || 'file'; }
function contentTypeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8',
    '.mjs':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png',
    '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp', '.svg':'image/svg+xml',
    '.pdf':'application/pdf', '.txt':'text/plain; charset=utf-8',
    '.webmanifest':'application/manifest+json; charset=utf-8', '.ico':'image/x-icon'
  })[ext] || 'application/octet-stream';
}
function serveStatic(req, res, urlPath) {
  let p = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.join(PUBLIC_DIR, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC_DIR)) return notFound(res);
  fs.readFile(file, (err, data) => {
    if (err) return notFound(res);
    res.writeHead(200, { 'Content-Type': contentTypeFor(file), 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function parseMultipart(req, bodyBuf) {
  // minimal multipart parser for single file + fields
  const ct = req.headers['content-type'] || '';
  const m = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!m) throw new Error('No boundary');
  const boundary = Buffer.from('--' + (m[1] || m[2]));
  const end = Buffer.from('--' + (m[1] || m[2]) + '--');
  const parts = [];
  let start = 0;
  // find parts between boundaries
  let pos = bodyBuf.indexOf(boundary);
  while (pos !== -1) {
    pos += boundary.length;
    if (bodyBuf.slice(pos, pos+2).toString() === '--') break;
    if (bodyBuf.slice(pos, pos+2).toString() === '\r\n') pos += 2;
    const next = bodyBuf.indexOf(boundary, pos);
    if (next === -1) break;
    let chunk = bodyBuf.slice(pos, next);
    // trim trailing CRLF
    if (chunk.slice(-2).toString() === '\r\n') chunk = chunk.slice(0, -2);
    parts.push(chunk);
    pos = next;
  }
  const fields = {};
  let file = null;
  for (const part of parts) {
    const sep = part.indexOf(Buffer.from('\r\n\r\n'));
    if (sep === -1) continue;
    const headerStr = part.slice(0, sep).toString('utf8');
    const content = part.slice(sep + 4);
    const nameM = headerStr.match(/name="([^"]+)"/);
    const filenameM = headerStr.match(/filename="([^"]*)"/);
    const typeM = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);
    const name = nameM ? nameM[1] : '';
    if (filenameM && filenameM[1]) {
      file = { field: name, filename: filenameM[1], mime: typeM ? typeM[1].trim() : 'application/octet-stream', content };
    } else {
      fields[name] = content.toString('utf8');
    }
  }
  return { fields, file };
}

function mapPatient(p) { return p; }
async function patientStats(patientId) {
  const total = (await get(`SELECT COALESCE(SUM(total),0) as s FROM visits WHERE patient_id=?`, patientId)).s;
  const paid = (await get(`SELECT COALESCE(SUM(amount),0) as s FROM payments WHERE patient_id=?`, patientId)).s;
  const last = await get(`SELECT MAX(date) as d, COUNT(*) as c FROM visits WHERE patient_id=?`, patientId);
  return { total, paid, debt: Number((total - paid).toFixed(2)), last_visit: last?.d || '', visits_count: Number(last?.c || 0) };
}

/* ---------- API ---------- */
async function handleApi(req, res, url) {
  const method = req.method;
  const p = url.pathname;

  // AUTH
  if (p === '/api/auth/login' && method === 'POST') {
    const body = await readJson(req);
    const login = String(body.login || '').trim();
    const pass = String(body.password || '');
    const user = await get('SELECT * FROM users WHERE login=? AND active=1', login);
    if (!user || !verifyPass(pass, user.pass)) return bad(res, 'Неверный логин или пароль');
    const token = crypto.randomBytes(24).toString('hex');
    await run('INSERT INTO sessions (token,user_id,created_at) VALUES (?,?,?)', token, user.id, nowIso());
    res.setHeader('Set-Cookie', `sid=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60*60*24*30}`);
    return json(res, 200, { ok: true, user: { id:user.id, name:user.name, login:user.login, role:user.role } });
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    const cookies = parseCookies(req);
    if (cookies.sid) await run('DELETE FROM sessions WHERE token=?', cookies.sid);
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/auth/me' && method === 'GET') {
    const user = await getUserFromReq(req);
    if (!user) return json(res, 200, { user: null });
    return json(res, 200, { user: { id:user.id, name:user.name, login:user.login, role:user.role } });
  }

  // all routes below require auth
  const user = await getUserFromReq(req);
  if (!user) return unauthorized(res);
  const role = user.role;
  const isManager = role === 'owner' || role === 'admin';

  // TEMP: cleanup seeded demo data (owner only)
  if (p === '/api/admin/cleanup-seeded' && method === 'POST') {
    if (role !== 'owner') return forbidden(res);
    const deleted = { doctors: [], patients: [] };
    const doctorLogins = ['doctor1','doctor2'];
    for (const login of doctorLogins) {
      const d = await get("SELECT id,name,login FROM users WHERE login=? AND role='doctor'", login);
      if (d) {
        await tx(async () => {
          await run('DELETE FROM material_moves WHERE created_by=?', d.id).catch(()=>{});
          await run('DELETE FROM appointments WHERE doctor_id=?', d.id);
          await run('DELETE FROM visits WHERE doctor_id=?', d.id);
          await run('DELETE FROM treatment_plans WHERE doctor_id=?', d.id);
          await run('DELETE FROM lab_orders WHERE doctor_id=?', d.id);
          await run('DELETE FROM payrolls WHERE doctor_id=?', d.id);
          await run('UPDATE tasks SET assignee_id=NULL WHERE assignee_id=?', d.id);
          await run('DELETE FROM users WHERE id=?', d.id);
        });
        deleted.doctors.push({id:d.id,name:d.name,login:d.login});
      }
    }
    // seeded demo patients (by known seeded names/phones)
    const pats = await q("SELECT id,last,first,phone FROM patients WHERE (last='Волкова' AND first='Елена') OR (last='Алексеева' AND first='Мария') OR (last='Борисов' AND first='Игорь') OR (last='Громов' AND first='Павел')");
    for (const pat of pats) {
      await run('DELETE FROM patients WHERE id=?', pat.id);
      deleted.patients.push({id:pat.id,name:pat.last+' '+pat.first,phone:pat.phone});
    }
    return json(res, 200, { ok:true, deleted });
  }

  // USERS (owner/admin manage; doctor can list doctors for schedule)
  if (p === '/api/users' && method === 'GET') {
    const rows = isManager
      ? await q('SELECT id,name,login,role,active,created_at FROM users ORDER BY role,name')
      : await q("SELECT id,name,login,role,active,created_at FROM users WHERE active=1 AND role='doctor' ORDER BY name");
    return json(res, 200, { items: rows });
  }
  if (p === '/api/users' && method === 'POST') {
    if (!isManager) return forbidden(res);
    const b = await readJson(req);
    const name = String(b.name||'').trim();
    const login = String(b.login||'').trim();
    const pass = String(b.password||'');
    const r = String(b.role||'doctor');
    if (!name || !login || pass.length < 4) return bad(res, 'Имя, логин и пароль (мин. 4 символа) обязательны');
    if (!['owner','admin','doctor'].includes(r)) return bad(res, 'Неверная роль');
    try {
      const id = uid();
      await run('INSERT INTO users (id,name,login,pass,role,active,created_at) VALUES (?,?,?,?,?,?,?)', id,name,login,hashPass(pass),r,1,nowIso());
      return json(res, 200, { id });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return bad(res, 'Логин уже занят');
      throw e;
    }
  }
  if (p.startsWith('/api/users/') && method === 'PUT') {
    if (!isManager) return forbidden(res);
    const id = p.split('/')[3];
    const b = await readJson(req);
    const cur = await get('SELECT * FROM users WHERE id=?', id);
    if (!cur) return notFound(res);
    const name = String(b.name ?? cur.name).trim();
    const login = String(b.login ?? cur.login).trim();
    const r = String(b.role ?? cur.role);
    const active = b.active === undefined ? cur.active : (b.active ? 1 : 0);
    if (!name || !login) return bad(res, 'Имя и логин обязательны');
    if (!['owner','admin','doctor'].includes(r)) return bad(res, 'Неверная роль');
    try {
      await run('UPDATE users SET name=?,login=?,role=?,active=? WHERE id=?', name,login,r,active,id);
      if (b.password) await run('UPDATE users SET pass=? WHERE id=?', hashPass(String(b.password)), id);
      return json(res, 200, { ok: true });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return bad(res, 'Логин уже занят');
      throw e;
    }
  }

  // SOURCES
  if (p === '/api/sources' && method === 'GET') return json(res, 200, { items: await q('SELECT * FROM sources ORDER BY name') });
  if (p === '/api/sources' && method === 'POST') {
    const b = await readJson(req); const name = String(b.name||'').trim();
    if (!name) return bad(res, 'Название обязательно');
    const id = uid(); try { await run('INSERT INTO sources (id,name) VALUES (?,?)', id,name); } catch { return bad(res,'Уже существует'); }
    return json(res, 200, { id });
  }
  if (p.startsWith('/api/sources/') && method === 'DELETE') {
    if (!isManager) return forbidden(res);
    await run('DELETE FROM sources WHERE id=?', p.split('/')[3]);
    return json(res, 200, { ok:true });
  }

  // PATIENTS
  if (p === '/api/patients' && method === 'GET') {
    const qstr = String(url.searchParams.get('q')||'').toLowerCase().trim();
    let rows = await q(`SELECT p.*, s.name as source_name FROM patients p LEFT JOIN sources s ON s.id=p.source_id ORDER BY p.created_at DESC LIMIT 500`);
    if (qstr) rows = rows.filter(pat => (`${pat.last} ${pat.first} ${pat.middle} ${pat.phone}`).toLowerCase().includes(qstr));
    const items = rows.map(pat => ({...pat, ...patientStats(pat.id)}));
    return json(res, 200, { items });
  }
  if (p === '/api/patients' && method === 'POST') {
    const b = await readJson(req);
    const id = uid();
    await run(`INSERT INTO patients (id,last,first,middle,phone,birth,gender,source_id,note,address,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, String(b.last||'').trim(), String(b.first||'').trim(), String(b.middle||'').trim(),
      String(b.phone||'').trim(), String(b.birth||''), String(b.gender||''), b.source_id||null,
      String(b.note||''), String(b.address||''), nowIso());
    return json(res, 200, { id });
  }
  const toothNotesMatch = p.match(/^\/api\/patients\/([^/]+)\/tooth-notes$/);
  if (toothNotesMatch && method === 'GET') {
    const patientId = toothNotesMatch[1];
    const items = await q(`SELECT tn.*, u.name as updated_by_name FROM tooth_notes tn LEFT JOIN users u ON u.id=tn.updated_by WHERE tn.patient_id=? ORDER BY tn.tooth`, patientId);
    return json(res, 200, { items });
  }
  const toothNoteMatch = p.match(/^\/api\/patients\/([^/]+)\/tooth-notes\/([^/]+)$/);
  if (toothNoteMatch && method === 'PUT') {
    const patientId = toothNoteMatch[1];
    const tooth = decodeURIComponent(toothNoteMatch[2]).trim();
    if (!/^[1-4][1-8]$/.test(tooth)) return bad(res, 'Некорректный номер зуба');
    const b = await readJson(req);
    const note = String(b.note || '').trim();
    const color = String(b.color || '').trim().slice(0, 20);
    const existing = await get('SELECT id FROM tooth_notes WHERE patient_id=? AND tooth=?', patientId, tooth);
    if (!note && !color) {
      if (existing) await run('DELETE FROM tooth_notes WHERE id=?', existing.id);
      return json(res, 200, { ok:true, deleted:true });
    }
    if (existing) {
      await run('UPDATE tooth_notes SET note=?, color=?, updated_at=?, updated_by=? WHERE id=?', note, color, nowIso(), user.id, existing.id);
    } else {
      await run('INSERT INTO tooth_notes (id,patient_id,tooth,note,color,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)', uid(), patientId, tooth, note, color, nowIso(), user.id);
    }
    return json(res, 200, { ok:true });
  }
  if (toothNoteMatch && method === 'DELETE') {
    const patientId = toothNoteMatch[1];
    const tooth = decodeURIComponent(toothNoteMatch[2]).trim();
    await run('DELETE FROM tooth_notes WHERE patient_id=? AND tooth=?', patientId, tooth);
    return json(res, 200, { ok:true });
  }

  const patMatch = p.match(/^\/api\/patients\/([^/]+)$/);
  if (patMatch && method === 'GET') {
    const pat = await get('SELECT p.*, s.name as source_name FROM patients p LEFT JOIN sources s ON s.id=p.source_id WHERE p.id=?', patMatch[1]);
    if (!pat) return notFound(res);
    return json(res, 200, { item: { ...pat, ...patientStats(pat.id) } });
  }
  if (patMatch && method === 'PUT') {
    const id = patMatch[1]; const cur = await get('SELECT * FROM patients WHERE id=?', id); if (!cur) return notFound(res);
    const b = await readJson(req);
    await run(`UPDATE patients SET last=?,first=?,middle=?,phone=?,birth=?,gender=?,source_id=?,note=?,address=? WHERE id=?`,
      String(b.last??cur.last).trim(), String(b.first??cur.first).trim(), String(b.middle??cur.middle).trim(),
      String(b.phone??cur.phone).trim(), String(b.birth??cur.birth), String(b.gender??cur.gender),
      b.source_id===undefined?cur.source_id:(b.source_id||null), String(b.note??cur.note), String(b.address??cur.address), id);
    return json(res, 200, { ok:true });
  }
  if (patMatch && method === 'DELETE') {
    if (!isManager) return forbidden(res);
    await run('DELETE FROM patients WHERE id=?', patMatch[1]);
    return json(res, 200, { ok:true });
  }

  // APPOINTMENTS
  if (p === '/api/appointments' && method === 'GET') {
    const from = String(url.searchParams.get('from')||'').slice(0,10);
    const to = String(url.searchParams.get('to')||'').slice(0,10);
    const doctorId = String(url.searchParams.get('doctor_id')||'');
    const patientId = String(url.searchParams.get('patient_id')||'');
    let sql = `SELECT a.*, p.last||' '||p.first||' '||p.middle as patient_name, p.phone as patient_phone, u.name as doctor_name
               FROM appointments a
               JOIN patients p ON p.id=a.patient_id
               JOIN users u ON u.id=a.doctor_id WHERE 1=1`;
    const params = [];
    if (from) { sql += ' AND a.date>=?'; params.push(from); }
    if (to) { sql += ' AND a.date<=?'; params.push(to); }
    if (doctorId) { sql += ' AND a.doctor_id=?'; params.push(doctorId); }
    if (patientId) { sql += ' AND a.patient_id=?'; params.push(patientId); }
    // doctor sees own by default unless manager and asked otherwise? keep simple: doctor sees all for schedule view but can filter
    if (role === 'doctor' && !doctorId && !patientId) { /* allow full view */ }
    sql += ' ORDER BY a.date, a.time';
    return json(res, 200, { items: await q(sql, ...params) });
  }
  if (p === '/api/appointments' && method === 'POST') {
    const b = await readJson(req);
    if (!b.patient_id || !b.doctor_id || !b.date || !b.time) return bad(res, 'Пациент, врач, дата и время обязательны');
    const id = uid();
    await run(`INSERT INTO appointments (id,patient_id,doctor_id,date,time,duration,service,status,note,amount,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, b.patient_id, b.doctor_id, String(b.date).slice(0,10), String(b.time).slice(0,5),
      Number(b.duration||30), String(b.service||''), String(b.status||'wait'), String(b.note||''), Number(b.amount||0), nowIso());
    return json(res, 200, { id });
  }
  const apptMatch = p.match(/^\/api\/appointments\/([^/]+)$/);
  if (apptMatch && method === 'PUT') {
    const id = apptMatch[1]; const cur = await get('SELECT * FROM appointments WHERE id=?', id); if (!cur) return notFound(res);
    const b = await readJson(req);
    await run(`UPDATE appointments SET patient_id=?,doctor_id=?,date=?,time=?,duration=?,service=?,status=?,note=?,amount=? WHERE id=?`,
      b.patient_id||cur.patient_id, b.doctor_id||cur.doctor_id, String(b.date||cur.date).slice(0,10), String(b.time||cur.time).slice(0,5),
      Number(b.duration??cur.duration), String(b.service??cur.service), String(b.status??cur.status), String(b.note??cur.note), Number(b.amount??cur.amount), id);
    return json(res, 200, { ok:true });
  }
  if (apptMatch && method === 'DELETE') {
    await run('DELETE FROM appointments WHERE id=?', apptMatch[1]);
    return json(res, 200, { ok:true });
  }

  // VISITS
  if (p === '/api/visits' && method === 'GET') {
    const patientId = String(url.searchParams.get('patient_id')||'');
    let sql = `SELECT v.*, p.last||' '||p.first as patient_name, u.name as doctor_name
               FROM visits v JOIN patients p ON p.id=v.patient_id JOIN users u ON u.id=v.doctor_id WHERE 1=1`;
    const params = [];
    if (patientId) { sql += ' AND v.patient_id=?'; params.push(patientId); }
    if (role === 'doctor') { /* allow seeing own? show all for now but UI filters */ }
    sql += ' ORDER BY v.date DESC, v.created_at DESC LIMIT 500';
    const rowsV = await q(sql, ...params);
    const items = [];
    for (const v of rowsV) items.push({ ...v, services: await q('SELECT * FROM visit_services WHERE visit_id=?', v.id) });
    return json(res, 200, { items });
  }
  if (p === '/api/visits' && method === 'POST') {
    const b = await readJson(req);
    if (!b.patient_id || !b.doctor_id || !b.date) return bad(res, 'Пациент, врач и дата обязательны');
    const id = uid();
    const services = Array.isArray(b.services) ? b.services : [];
    const total = services.reduce((s,x)=>s + (Number(x.price||0)*Number(x.qty||1)), 0);
    await tx(async () => {
      await run(`INSERT INTO visits (id,appt_id,patient_id,doctor_id,date,complaints,diagnosis,treatment,recommendations,total,created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        id, b.appt_id||null, b.patient_id, b.doctor_id, String(b.date).slice(0,10),
        String(b.complaints||''), String(b.diagnosis||''), String(b.treatment||''), String(b.recommendations||''), total, nowIso());
      for (const s of services) {
        await run('INSERT INTO visit_services (id,visit_id,name,tooth,price,qty) VALUES (?,?,?,?,?,?)',
          uid(), id, String(s.name||''), String(s.tooth||''), Number(s.price||0), Number(s.qty||1));
      }
      if (b.appt_id) await run("UPDATE appointments SET status='done', amount=? WHERE id=?", total, b.appt_id);
    });
    try { await ensureRecallTasks(); } catch {}
    return json(res, 200, { id, total });
  }
  const visitMatch = p.match(/^\/api\/visits\/([^/]+)$/);
  if (visitMatch && method === 'GET') {
    const v = await get('SELECT * FROM visits WHERE id=?', visitMatch[1]);
    if (!v) return notFound(res);
    v.services = await q('SELECT * FROM visit_services WHERE visit_id=?', v.id);
    return json(res, 200, { item: v });
  }
  if (visitMatch && method === 'PUT') {
    const id = visitMatch[1]; const cur = await get('SELECT * FROM visits WHERE id=?', id); if (!cur) return notFound(res);
    const b = await readJson(req);
    const services = Array.isArray(b.services) ? b.services : null;
    await tx(async () => {
      const total = services ? services.reduce((s,x)=>s + (Number(x.price||0)*Number(x.qty||1)), 0) : Number(b.total ?? cur.total);
      await run(`UPDATE visits SET date=?,doctor_id=?,complaints=?,diagnosis=?,treatment=?,recommendations=?,total=? WHERE id=?`,
        String(b.date||cur.date).slice(0,10), b.doctor_id||cur.doctor_id, String(b.complaints??cur.complaints),
        String(b.diagnosis??cur.diagnosis), String(b.treatment??cur.treatment), String(b.recommendations??cur.recommendations), total, id);
      if (services) {
        await run('DELETE FROM visit_services WHERE visit_id=?', id);
        for (const s of services) await run('INSERT INTO visit_services (id,visit_id,name,tooth,price,qty) VALUES (?,?,?,?,?,?)', uid(), id, String(s.name||''), String(s.tooth||''), Number(s.price||0), Number(s.qty||1));
      }
      if (cur.appt_id) await run('UPDATE appointments SET amount=? WHERE id=?', total, cur.appt_id);
    });
    try { await ensureRecallTasks(); } catch {}
    return json(res, 200, { ok:true });
  }
  if (visitMatch && method === 'DELETE') {
    await run('DELETE FROM visits WHERE id=?', visitMatch[1]);
    try { await ensureRecallTasks(); } catch {}
    return json(res, 200, { ok:true });
  }

  // TREATMENT PLANS
  if (p === '/api/plans' && method === 'GET') {
    const patientId = String(url.searchParams.get('patient_id')||'');
    let sql = `SELECT tp.*, u.name as doctor_name, p.last||' '||p.first as patient_name
               FROM treatment_plans tp LEFT JOIN users u ON u.id=tp.doctor_id JOIN patients p ON p.id=tp.patient_id WHERE 1=1`;
    const params = [];
    if (patientId) { sql += ' AND tp.patient_id=?'; params.push(patientId); }
    sql += ' ORDER BY tp.created_at DESC';
    const rowsP = await q(sql, ...params);
    const items = [];
    for (const pl of rowsP) items.push({ ...pl, items: await q('SELECT * FROM treatment_plan_items WHERE plan_id=? ORDER BY rowid', pl.id) });
    return json(res, 200, { items });
  }
  if (p === '/api/plans' && method === 'POST') {
    const b = await readJson(req);
    if (!b.patient_id) return bad(res, 'patient_id обязателен');
    const id = uid();
    await tx(async () => {
      await run('INSERT INTO treatment_plans (id,patient_id,doctor_id,title,status,created_at) VALUES (?,?,?,?,?,?)',
        id, b.patient_id, b.doctor_id||null, String(b.title||'План лечения'), String(b.status||'active'), nowIso());
      for (const it of (b.items||[])) {
        await run('INSERT INTO treatment_plan_items (id,plan_id,tooth,service,price,qty,status,note) VALUES (?,?,?,?,?,?,?,?)',
          uid(), id, String(it.tooth||''), String(it.service||''), Number(it.price||0), Number(it.qty||1), String(it.status||'planned'), String(it.note||''));
      }
    });
    return json(res, 200, { id });
  }
  const planMatch = p.match(/^\/api\/plans\/([^/]+)$/);
  if (planMatch && method === 'PUT') {
    const id = planMatch[1]; const cur = await get('SELECT * FROM treatment_plans WHERE id=?', id); if (!cur) return notFound(res);
    const b = await readJson(req);
    await tx(async () => {
      await run('UPDATE treatment_plans SET title=?,status=?,doctor_id=? WHERE id=?', String(b.title??cur.title), String(b.status??cur.status), b.doctor_id??cur.doctor_id, id);
      if (Array.isArray(b.items)) {
        await run('DELETE FROM treatment_plan_items WHERE plan_id=?', id);
        for (const it of b.items) await run('INSERT INTO treatment_plan_items (id,plan_id,tooth,service,price,qty,status,note) VALUES (?,?,?,?,?,?,?,?)',
          uid(), id, String(it.tooth||''), String(it.service||''), Number(it.price||0), Number(it.qty||1), String(it.status||'planned'), String(it.note||''));
      }
    });
    return json(res, 200, { ok:true });
  }
  if (planMatch && method === 'DELETE') { await run('DELETE FROM treatment_plans WHERE id=?', planMatch[1]); return json(res,200,{ok:true}); }

  // FILES (photo protocol / docs)
  if (p === '/api/files' && method === 'GET') {
    const patientId = String(url.searchParams.get('patient_id')||'');
    if (!patientId) return bad(res, 'patient_id обязателен');
    return json(res, 200, { items: await q('SELECT * FROM files WHERE patient_id=? ORDER BY created_at DESC', patientId) });
  }
  if (p === '/api/files/upload' && method === 'POST') {
    const body = await readBody(req, 15 * 1024 * 1024);
    const { fields, file } = parseMultipart(req, body);
    if (!file || !file.content || !file.content.length) return bad(res, 'Файл не получен');
    const patientId = String(fields.patient_id||'');
    if (!patientId) return bad(res, 'patient_id обязателен');
    const id = uid();
    const ext = path.extname(file.filename || '').slice(0, 20) || '.bin';
    const filename = id + ext.toLowerCase();
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), file.content);
    await run('INSERT INTO files (id,patient_id,visit_id,filename,original,mime,size,created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, patientId, fields.visit_id||null, filename, safeName(file.filename||'file'), file.mime||'application/octet-stream', file.content.length, nowIso());
    return json(res, 200, { id, filename });
  }
  const fileMatch = p.match(/^\/api\/files\/([^/]+)$/);
  if (fileMatch && method === 'DELETE') {
    const f = await get('SELECT * FROM files WHERE id=?', fileMatch[1]);
    if (f) { try { fs.unlinkSync(path.join(UPLOAD_DIR, f.filename)); } catch {} await run('DELETE FROM files WHERE id=?', f.id); }
    return json(res, 200, { ok:true });
  }

  // PAYMENTS
  if (p === '/api/payments' && method === 'GET') {
    const patientId = String(url.searchParams.get('patient_id')||'');
    let sql = `SELECT pay.*, p.last||' '||p.first as patient_name FROM payments pay JOIN patients p ON p.id=pay.patient_id WHERE 1=1`;
    const params = [];
    if (patientId) { sql += ' AND pay.patient_id=?'; params.push(patientId); }
    sql += ' ORDER BY pay.date DESC, pay.created_at DESC LIMIT 500';
    return json(res, 200, { items: await q(sql, ...params) });
  }
  if (p === '/api/payments' && method === 'POST') {
    const b = await readJson(req);
    if (!b.patient_id || !b.amount) return bad(res, 'Пациент и сумма обязательны');
    const id = uid();
    await run('INSERT INTO payments (id,patient_id,visit_id,date,amount,method,note,created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, b.patient_id, b.visit_id||null, String(b.date||new Date().toISOString().slice(0,10)).slice(0,10), Number(b.amount), String(b.method||'cash'), String(b.note||''), nowIso());
    return json(res, 200, { id });
  }
  const payMatch = p.match(/^\/api\/payments\/([^/]+)$/);
  if (payMatch && method === 'DELETE') { await run('DELETE FROM payments WHERE id=?', payMatch[1]); return json(res,200,{ok:true}); }

  // MATERIALS
  if (p === '/api/materials' && method === 'GET') {
    const items = await q('SELECT * FROM materials ORDER BY name');
    return json(res, 200, { items });
  }
  if (p === '/api/materials' && method === 'POST') {
    if (!isManager) return forbidden(res);
    const b = await readJson(req); if (!String(b.name||'').trim()) return bad(res,'Название обязательно');
    const id = uid();
    await run('INSERT INTO materials (id,name,unit,stock,min_stock,price) VALUES (?,?,?,?,?,?)', id, String(b.name).trim(), String(b.unit||'шт'), Number(b.stock||0), Number(b.min_stock||0), Number(b.price||0));
    return json(res, 200, { id });
  }
  const matMatch = p.match(/^\/api\/materials\/([^/]+)$/);
  if (matMatch && method === 'PUT') {
    if (!isManager) return forbidden(res);
    const id = matMatch[1]; const cur = await get('SELECT * FROM materials WHERE id=?', id); if (!cur) return notFound(res);
    const b = await readJson(req);
    await run('UPDATE materials SET name=?,unit=?,stock=?,min_stock=?,price=? WHERE id=?',
      String(b.name??cur.name).trim(), String(b.unit??cur.unit), Number(b.stock??cur.stock), Number(b.min_stock??cur.min_stock), Number(b.price??cur.price), id);
    return json(res, 200, { ok:true });
  }
  if (matMatch && method === 'DELETE') { if(!isManager) return forbidden(res); await run('DELETE FROM materials WHERE id=?', matMatch[1]); return json(res,200,{ok:true}); }

  // MATERIAL MOVES
  if (p === '/api/material-moves' && method === 'GET') {
    const materialId = String(url.searchParams.get('material_id')||'');
    let sql = `SELECT mm.*, m.name as material_name, m.unit FROM material_moves mm JOIN materials m ON m.id=mm.material_id WHERE 1=1`;
    const params = [];
    if (materialId) { sql += ' AND mm.material_id=?'; params.push(materialId); }
    sql += ' ORDER BY mm.date DESC, mm.created_at DESC LIMIT 500';
    return json(res, 200, { items: await q(sql, ...params) });
  }
  if (p === '/api/material-moves' && method === 'POST') {
    if (!isManager) return forbidden(res);
    const b = await readJson(req);
    const mat = await get('SELECT * FROM materials WHERE id=?', b.material_id); if (!mat) return bad(res,'Материал не найден');
    const kind = b.kind === 'out' ? 'out' : 'in';
    const qty = Number(b.qty||0); if (qty <= 0) return bad(res,'Количество должно быть > 0');
    const id = uid();
    await tx(async () => {
      await run('INSERT INTO material_moves (id,material_id,date,kind,qty,cost,note,created_at) VALUES (?,?,?,?,?,?,?,?)',
        id, mat.id, String(b.date||new Date().toISOString().slice(0,10)).slice(0,10), kind, qty, Number(b.cost||0), String(b.note||''), nowIso());
      const newStock = kind === 'in' ? Number(mat.stock) + qty : Number(mat.stock) - qty;
      await run('UPDATE materials SET stock=? WHERE id=?', newStock, mat.id);
    });
    return json(res, 200, { id });
  }

  // PAYROLL
  if (p === '/api/payrolls' && method === 'GET') {
    if (!isManager) return forbidden(res);
    const items = await q(`SELECT pr.*, u.name as doctor_name FROM payrolls pr JOIN users u ON u.id=pr.doctor_id ORDER BY pr.period DESC, pr.created_at DESC`);
    return json(res, 200, { items });
  }
  if (p === '/api/payrolls/calc' && method === 'GET') {
    if (!isManager) return forbidden(res);
    const period = String(url.searchParams.get('period')||new Date().toISOString().slice(0,7)); // YYYY-MM
    const from = period + '-01';
    const to = period + '-31';
    const rows = await q(`SELECT u.id as doctor_id, u.name as doctor_name, COALESCE(SUM(v.total),0) as amount_base
                    FROM users u LEFT JOIN visits v ON v.doctor_id=u.id AND v.date>=? AND v.date<=?
                    WHERE u.role='doctor' AND u.active=1
                    GROUP BY u.id, u.name ORDER BY u.name`, from, to);
    return json(res, 200, { period, items: rows.map(r => ({...r, percent:30, bonus:0, total: +(r.amount_base * 0.3).toFixed(2)})) });
  }
  if (p === '/api/payrolls' && method === 'POST') {
    if (!isManager) return forbidden(res);
    const b = await readJson(req);
    if (!b.doctor_id || !b.period) return bad(res,'doctor_id и period обязательны');
    const id = uid();
    const base = Number(b.amount_base||0), percent = Number(b.percent||0), bonus = Number(b.bonus||0);
    const total = +(base * percent / 100 + bonus).toFixed(2);
    await run('INSERT INTO payrolls (id,doctor_id,period,amount_base,percent,bonus,total,note,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, b.doctor_id, String(b.period), base, percent, bonus, total, String(b.note||''), nowIso());
    return json(res, 200, { id, total });
  }
  const prMatch = p.match(/^\/api\/payrolls\/([^/]+)$/);
  if (prMatch && method === 'DELETE') { if(!isManager) return forbidden(res); await run('DELETE FROM payrolls WHERE id=?', prMatch[1]); return json(res,200,{ok:true}); }

  // LAB ORDERS
  if (p === '/api/lab-orders' && method === 'GET') {
    const items = await q(`SELECT lo.*, p.last||' '||p.first as patient_name, u.name as doctor_name
                     FROM lab_orders lo JOIN patients p ON p.id=lo.patient_id LEFT JOIN users u ON u.id=lo.doctor_id
                     ORDER BY lo.created_at DESC LIMIT 500`);
    return json(res, 200, { items });
  }
  if (p === '/api/lab-orders' && method === 'POST') {
    const b = await readJson(req); if(!b.patient_id) return bad(res,'patient_id обязателен');
    const id = uid();
    await run(`INSERT INTO lab_orders (id,patient_id,doctor_id,lab_name,item,status,sent_date,due_date,price,note,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, b.patient_id, b.doctor_id||null, String(b.lab_name||''), String(b.item||''), String(b.status||'sent'),
      String(b.sent_date||''), String(b.due_date||''), Number(b.price||0), String(b.note||''), nowIso());
    return json(res, 200, { id });
  }
  const labMatch = p.match(/^\/api\/lab-orders\/([^/]+)$/);
  if (labMatch && method === 'PUT') {
    const id = labMatch[1]; const cur = await get('SELECT * FROM lab_orders WHERE id=?', id); if(!cur) return notFound(res);
    const b = await readJson(req);
    await run(`UPDATE lab_orders SET lab_name=?,item=?,status=?,sent_date=?,due_date=?,price=?,note=?,doctor_id=? WHERE id=?`,
      String(b.lab_name??cur.lab_name), String(b.item??cur.item), String(b.status??cur.status), String(b.sent_date??cur.sent_date),
      String(b.due_date??cur.due_date), Number(b.price??cur.price), String(b.note??cur.note), b.doctor_id??cur.doctor_id, id);
    return json(res, 200, { ok:true });
  }
  if (labMatch && method === 'DELETE') { await run('DELETE FROM lab_orders WHERE id=?', labMatch[1]); return json(res,200,{ok:true}); }

  // RECALLS (patients with last visit >= 6 months ago)
  if (p === '/api/recalls' && method === 'GET') {
    try { await ensureRecallTasks(); } catch {}
    const cutoff = monthsAgoIso(6);
    const rows = await q(`
      SELECT p.id, TRIM(p.last||' '||p.first||' '||COALESCE(p.middle,'')) as name, p.phone,
             MAX(v.date) as last_visit
      FROM patients p
      JOIN visits v ON v.patient_id=p.id
      GROUP BY p.id
      HAVING MAX(v.date) <= ?
      ORDER BY MAX(v.date) ASC
      LIMIT 200
    `, cutoff);
    const today = new Date();
    const items = rows.map(r => {
      const d = new Date(String(r.last_visit).slice(0,10) + 'T00:00:00Z');
      const days_since = isNaN(d) ? null : Math.floor((today - d) / 86400000);
      return { ...r, days_since };
    });
    return json(res, 200, { cutoff, months: 6, items });
  }

  // TASKS (CRM)
  if (p === '/api/tasks' && method === 'GET') {
    try { await ensureRecallTasks(); } catch (e) { console.error('recall check:', e.message); }
    const status = String(url.searchParams.get('status')||'');
    let sql = `SELECT t.*, p.last||' '||p.first as patient_name, u.name as assignee_name
               FROM tasks t LEFT JOIN patients p ON p.id=t.patient_id LEFT JOIN users u ON u.id=t.assignee_id WHERE 1=1`;
    const params = [];
    if (status) { sql += ' AND t.status=?'; params.push(status); }
    if (url.searchParams.get('kind')) { sql += ' AND t.kind=?'; params.push(String(url.searchParams.get('kind'))); }
    sql += " ORDER BY (t.status='open') DESC, t.due_date ASC, t.created_at DESC LIMIT 500";
    return json(res, 200, { items: await q(sql, ...params) });
  }
  if (p === '/api/tasks' && method === 'POST') {
    const b = await readJson(req); if(!String(b.title||'').trim()) return bad(res,'Заголовок обязателен');
    const id = uid();
    await run('INSERT INTO tasks (id,patient_id,assignee_id,title,due_date,status,note,created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, b.patient_id||null, b.assignee_id||null, String(b.title).trim(), String(b.due_date||''), String(b.status||'open'), String(b.note||''), nowIso());
    return json(res, 200, { id });
  }
  const taskMatch = p.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && method === 'PUT') {
    const id = taskMatch[1]; const cur = await get('SELECT * FROM tasks WHERE id=?', id); if(!cur) return notFound(res);
    const b = await readJson(req);
    await run('UPDATE tasks SET patient_id=?,assignee_id=?,title=?,due_date=?,status=?,note=? WHERE id=?',
      b.patient_id===undefined?cur.patient_id:(b.patient_id||null), b.assignee_id===undefined?cur.assignee_id:(b.assignee_id||null),
      String(b.title??cur.title), String(b.due_date??cur.due_date), String(b.status??cur.status), String(b.note??cur.note), id);
    return json(res, 200, { ok:true });
  }
  if (taskMatch && method === 'DELETE') { await run('DELETE FROM tasks WHERE id=?', taskMatch[1]); return json(res,200,{ok:true}); }

  // REPORTS
  if (p === '/api/reports/summary' && method === 'GET') {
    const from = String(url.searchParams.get('from')||new Date().toISOString().slice(0,8)+'01').slice(0,10);
    const to = String(url.searchParams.get('to')||new Date().toISOString().slice(0,10)).slice(0,10);
    const doctorId = String(url.searchParams.get('doctor_id')||'');
    const params = [from,to]; const params2=[from,to];
    let where = 'WHERE v.date>=? AND v.date<=?';
    let whereA = 'WHERE a.date>=? AND a.date<=?';
    if (doctorId) { where += ' AND v.doctor_id=?'; params.push(doctorId); whereA += ' AND a.doctor_id=?'; params2.push(doctorId); }
    const revenue = await get(`SELECT COALESCE(SUM(total),0) as total, COUNT(*) as count FROM visits v ${where}`, ...params);
    const payments = await get(`SELECT COALESCE(SUM(amount),0) as total, COUNT(*) as count FROM payments WHERE date>=? AND date<=?`, from, to);
    const appts = await get(`SELECT COUNT(*) as total,
      SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) as done,
      SUM(CASE WHEN status='cancel' THEN 1 ELSE 0 END) as canceled,
      SUM(CASE WHEN status='wait' THEN 1 ELSE 0 END) as waiting
      FROM appointments a ${whereA}`, ...params2);

    const byDoctor = await q(`SELECT u.id as doctor_id, u.name as doctor_name,
        COALESCE(SUM(v.total),0) as revenue, COUNT(v.id) as visits
      FROM users u LEFT JOIN visits v ON v.doctor_id=u.id AND v.date>=? AND v.date<=?
      WHERE u.role='doctor' AND u.active=1
      ${doctorId ? 'AND u.id=?' : ''}
      GROUP BY u.id, u.name ORDER BY revenue DESC`, ...(doctorId ? [from,to,doctorId] : [from,to]));

    const byDay = await q(`SELECT v.date as date, COALESCE(SUM(v.total),0) as revenue, COUNT(*) as visits
      FROM visits v ${where} GROUP BY v.date ORDER BY v.date`, ...params);

    const debts = await q(`SELECT p.id, p.last||' '||p.first||' '||p.middle as name, p.phone,
        COALESCE((SELECT SUM(total) FROM visits v WHERE v.patient_id=p.id),0) as total,
        COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.patient_id=p.id),0) as paid
      FROM patients p
      WHERE COALESCE((SELECT SUM(total) FROM visits v WHERE v.patient_id=p.id),0) > COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.patient_id=p.id),0)
      ORDER BY (COALESCE((SELECT SUM(total) FROM visits v WHERE v.patient_id=p.id),0) - COALESCE((SELECT SUM(amount) FROM payments pay WHERE pay.patient_id=p.id),0)) DESC
      LIMIT 100`);

    const sources = await q(`SELECT COALESCE(s.name,'Не указан') as name, COUNT(p.id) as count
      FROM patients p LEFT JOIN sources s ON s.id=p.source_id GROUP BY COALESCE(s.name,'Не указан') ORDER BY count DESC`);

    return json(res, 200, { from, to, revenue, payments, appts, byDoctor, byDay, debts: debts.map(d=>({...d, debt: +(d.total-d.paid).toFixed(2)})), sources });
  }

  return notFound(res);
}

/* ---------- static & server ---------- */
function serveUpload(req, res, urlPath) {
  const name = path.basename(urlPath);
  const file = path.join(UPLOAD_DIR, name);
  fs.readFile(file, (err, data) => {
    if (err) return notFound(res);
    res.writeHead(200, { 'Content-Type': contentTypeFor(file), 'Content-Length': data.length });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    if (url.pathname.startsWith('/uploads/')) {
      return serveUpload(req, res, url.pathname);
    }
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: e.message || 'Server error' });
  }
});

function getLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) urls.push(`http://${net.address}:${port}`);
    }
  }
  return urls;
}

async function start() {
  await initDbConnection();
  await initDb();
  await migrateDb();
  await seed();
  try { await ensureRecallTasks(); } catch (e) { console.error('recall check failed:', e.message); }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`DentMIS запущен.`);
    console.log(`На этом компьютере: http://localhost:${PORT}`);
    try {
      const urls = getLanUrls(PORT);
      if (urls.length) {
        console.log(`С iPhone/другого устройства в той же Wi‑Fi сети откройте:`);
        urls.forEach(u => console.log(`  ${u}`));
      } else {
        console.log(`Для доступа с iPhone подключите устройства к одной Wi‑Fi сети и откройте http://IP-АДРЕС-КОМПЬЮТЕРА:${PORT}`);
      }
    } catch {
      console.log(`Для доступа с iPhone откройте http://IP-АДРЕС-КОМПЬЮТЕРА:${PORT}`);
    }
    console.log('Демо-входы: owner/owner123, admin/admin123, doctor1/doctor123, doctor2/doctor123');
  });
}

start().catch(e => { console.error('Failed to start:', e); process.exit(1); });
