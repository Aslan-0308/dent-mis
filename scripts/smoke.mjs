// Smoke test: renders every page of the app in jsdom against the running server.
// Usage: node scripts/smoke.mjs   (server must be running on localhost:3000)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://localhost:3000';
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

const dom = new JSDOM(html, { url: BASE + '/' });
const { window } = dom;

globalThis.window = window;
globalThis.document = window.document;
try { globalThis.localStorage = window.localStorage; } catch {}
globalThis.confirm = () => true;
globalThis.alert = () => {};
window.confirm = globalThis.confirm;
window.alert = globalThis.alert;
window.scrollTo = () => {};

let cookie = '';
const nodeFetch = globalThis.fetch;
async function wrappedFetch(input, opts = {}) {
  const url = typeof input === 'string' ? (input.startsWith('http') ? input : BASE + input) : input;
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  const res = await nodeFetch(url, { ...opts, headers, redirect: 'manual' });
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (setCookies.length) cookie = setCookies.map(x => x.split(';')[0]).join('; ');
  return res;
}
globalThis.fetch = wrappedFetch;
window.fetch = wrappedFetch;

const sleep = ms => new Promise(r => setTimeout(r, ms));

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
vm.runInThisContext(src, { filename: 'app.js' });
await sleep(700);

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

check('login form shown without session', document.getElementById('loginView').style.display === 'flex');

document.getElementById('loginInput').value = 'owner';
document.getElementById('passwordInput').value = 'owner123';
await globalThis.onLogin({ preventDefault() {} });
await sleep(900);

check('app shown after login', document.getElementById('appView').style.display === 'flex');
check('user name rendered', (document.getElementById('userName').textContent || '').length > 0);

const pages = ['dashboard', 'schedule', 'patients', 'payments', 'reports', 'materials', 'lab', 'payroll', 'tasks', 'marketing', 'users'];
for (const page of pages) {
  globalThis.setPage(page);
  await sleep(650);
  const html = document.getElementById('content').innerHTML || '';
  const bad = html.includes('Ошибка:') || html.trim().length === 0;
  check(`page ${page}`, !bad, bad ? html.replace(/<[^>]+>/g, ' ').slice(0, 200) : `html ${html.length}b`);
}

// Patient tabs (uses the same global context as app.js)
for (const tab of ['visits', 'plan', 'files', 'payments']) {
  try {
    vm.runInThisContext(`state.patientTab='${tab}'; setPage('patients')`);
    await sleep(600);
    const html = document.getElementById('content').innerHTML || '';
    check(`patient tab ${tab}`, !html.includes('Ошибка:') && html.trim().length > 0);
    if (tab === 'files') check('camera button present', html.includes('Снять фото'));
  } catch (e) {
    check(`patient tab ${tab}`, false, e.message);
  }
}
vm.runInThisContext(`state.patientTab='card'; render()`);
await sleep(300);

// Modals
const modalCases = [
  ['appointment modal', () => globalThis.openApptModal({ date: '2026-12-15' })],
  ['patient modal', () => globalThis.openPatientModal()],
  ['visit modal', () => globalThis.openVisitModal({})],
  ['plan modal', () => globalThis.openPlanModal({})],
  ['payment modal', () => globalThis.openPaymentModal({})],
  ['material modal', () => globalThis.openMaterialModal()],
  ['lab modal', () => globalThis.openLabModal()],
  ['task modal', () => globalThis.openTaskModal()],
  ['user modal', () => globalThis.openUserModal()],
];
for (const [name, open] of modalCases) {
  try {
    await open();
    await sleep(250);
    const root = document.getElementById('modalRoot').innerHTML || '';
    check(name, root.includes('modal'), root ? '' : 'empty modal root');
  } catch (e) {
    check(name, false, e.message);
  }
  globalThis.closeModal();
}

console.log(failures ? `\n${failures} failure(s)` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
