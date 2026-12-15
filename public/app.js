/* DentMIS frontend */
const state = {
  user: null,
  page: 'dashboard',
  scheduleDate: todayStr(),
  patients: [],
  patientQuery: '',
  selectedPatientId: null,
  patientTab: 'card',
  users: [],
  doctors: [],
  sources: [],
  appointments: [],
  report: null,
  reportFrom: monthStart(),
  reportTo: todayStr(),
  reportDoctor: '',
};

function todayStr(){ return new Date().toISOString().slice(0,10); }
function monthStart(){ const d=new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0,10); }
function addDays(iso, n){ const d=new Date(iso+'T00:00:00'); d.setDate(d.getDate()+n); return d.toISOString().slice(0,10); }
function fmtDate(iso){ if(!iso) return '—'; const d=new Date(iso+'T00:00:00'); if(isNaN(d)) return iso; return d.toLocaleDateString('ru-RU'); }
function fmtDateLong(iso){ const d=new Date(iso+'T00:00:00'); return d.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long',year:'numeric'}); }
function fmtMoney(n){ return Number(n||0).toLocaleString('ru-RU')+' ₽'; }
function esc(s){ return String(s??'').replace(/[&<>"']/g, m=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m])); }
function uid(){ return Math.random().toString(36).slice(2,10); }
function ageFromBirth(iso){ if(!iso) return ''; const b=new Date(iso+'T00:00:00'); if(isNaN(b)) return ''; const t=new Date(); let a=t.getFullYear()-b.getFullYear(); const m=t.getMonth()-b.getMonth(); if(m<0||(m===0&&t.getDate()<b.getDate())) a--; return a; }
function monthsSince(iso){
  if(!iso) return null;
  const d=new Date(iso+'T00:00:00'); if(isNaN(d)) return null;
  const t=new Date();
  return (t.getFullYear()-d.getFullYear())*12 + (t.getMonth()-d.getMonth()) - (t.getDate() < d.getDate() ? 1 : 0);
}
function monthsSinceLabel(iso){
  const m = monthsSince(iso);
  if(m===null) return '—';
  if(m < 1) return 'меньше месяца';
  const last = m % 10, last2 = m % 100;
  const word = (last2>=11&&last2<=14)?'месяцев':(last===1?'месяц':(last>=2&&last<=4?'месяца':'месяцев'));
  return `${m} ${word}`;
}
function isRecallDue(lastVisitIso){
  const m = monthsSince(lastVisitIso);
  return m !== null && m >= 6;
}
function fullName(p){ return [p.last,p.first,p.middle].filter(Boolean).join(' '); }
function initials(p){ return ((p.last||'')[0]||'')+((p.first||'')[0]||'') || 'П'; }
function statusLabel(s){ return {wait:'Ожидает',progress:'На приеме',done:'Завершен',cancel:'Отменен',active:'Активен',planned:'Запланировано',open:'Открыта',sent:'Отправлено',inwork:'В работе',ready:'Готово',fitted:'Сдано'}[s]||s; }
function badge(s){
  const m={wait:'b-wait',progress:'b-progress',done:'b-done',cancel:'b-cancel',active:'b-active',planned:'b-planned',open:'b-wait',sent:'b-progress',inwork:'b-wait',ready:'b-active',fitted:'b-done'};
  return `<span class="badge ${m[s]||'b-wait'}">${esc(statusLabel(s))}</span>`;
}
function toast(msg, err=false){
  const root=document.getElementById('toastRoot');
  const el=document.createElement('div'); el.className='toast'+(err?' err':''); el.textContent=msg;
  root.appendChild(el); setTimeout(()=>el.remove(), 3200);
}
async function api(path, opts={}){
  const res = await fetch(path, {headers:{'Content-Type':'application/json', ...(opts.headers||{})}, credentials:'same-origin', ...opts});
  const text = await res.text();
  let data = null; try{ data = text ? JSON.parse(text) : null; } catch { data = {error:text}; }
  if(!res.ok) throw new Error((data && data.error) || ('Ошибка '+res.status));
  return data;
}
async function apiForm(path, formData){
  const res = await fetch(path, {method:'POST', body:formData, credentials:'same-origin'});
  const data = await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error || 'Ошибка загрузки');
  return data;
}
function isManager(){ return state.user && (state.user.role==='owner' || state.user.role==='admin'); }
function roleLabel(r){ return {owner:'Владелец', admin:'Администратор', doctor:'Врач'}[r]||r; }

function showLogin(){ document.getElementById('loginView').style.display='flex'; document.getElementById('appView').style.display='none'; }
function showApp(){
  document.getElementById('loginView').style.display='none';
  document.getElementById('appView').style.display='flex';
  document.getElementById('userName').textContent = state.user.name;
  document.getElementById('userRole').textContent = roleLabel(state.user.role);
  document.getElementById('userAvatar').textContent = (state.user.name||'U').trim().split(/\s+/).map(x=>x[0]).slice(0,2).join('').toUpperCase();
  document.querySelectorAll('.manager-only').forEach(el=>{ el.style.display = isManager() ? '' : 'none'; });
  document.getElementById('todayPill').textContent = new Date().toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
}

function setPage(page){
  state.page = page;
  document.querySelectorAll('.nav-item[data-page]').forEach(b=>b.classList.toggle('active', b.dataset.page===page));
  render();
}

async function boot(){
  document.getElementById('loginForm').addEventListener('submit', onLogin);
  document.getElementById('logoutBtn').addEventListener('click', onLogout);
  document.querySelectorAll('.nav-item[data-page]').forEach(btn=>btn.addEventListener('click', ()=>setPage(btn.dataset.page)));
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
  } catch { state.user = null; }
  if(!state.user){ showLogin(); return; }
  await afterLogin();
}

async function onLogin(e){
  e.preventDefault();
  const err = document.getElementById('loginError'); err.textContent='';
  try{
    const login = document.getElementById('loginInput').value.trim();
    const password = document.getElementById('passwordInput').value;
    const data = await api('/api/auth/login', {method:'POST', body:JSON.stringify({login,password})});
    state.user = data.user;
    await afterLogin();
  }catch(ex){ err.textContent = ex.message; }
}
async function onLogout(){
  try{ await api('/api/auth/logout',{method:'POST'}); }catch{}
  state.user = null;
  showLogin();
}
async function afterLogin(){
  showApp();
  await loadBase();
  setPage('dashboard');
}
async function loadBase(){
  const [usersR, srcR] = await Promise.all([api('/api/users'), api('/api/sources')]);
  state.users = usersR.items || [];
  state.doctors = state.users.filter(u=>u.role==='doctor' && u.active);
  state.sources = srcR.items || [];
}
/* ---------- rendering ---------- */
function setHeader(title, sub){ document.getElementById('pageTitle').textContent=title; document.getElementById('pageSub').textContent=sub||''; }

async function render(){
  const c = document.getElementById('content');
  try{
    switch(state.page){
      case 'dashboard': return await renderDashboard(c);
      case 'schedule': return await renderSchedule(c);
      case 'patients': return await renderPatients(c);
      case 'payments': return await renderPayments(c);
      case 'reports': return await renderReports(c);
      case 'materials': return await renderMaterials(c);
      case 'lab': return await renderLab(c);
      case 'payroll': return await renderPayroll(c);
      case 'tasks': return await renderTasks(c);
      case 'marketing': return await renderMarketing(c);
      case 'users': return await renderUsers(c);
      default: c.innerHTML = '<div class="panel"><div class="empty">Раздел в разработке</div></div>';
    }
  }catch(e){
    console.error(e);
    c.innerHTML = `<div class="panel"><div class="empty" style="color:#c44">Ошибка: ${esc(e.message)}</div></div>`;
  }
}

async function renderDashboard(c){
  setHeader('Главная','Обзор клиники на сегодня');
  const today = todayStr();
  const from7 = addDays(today,-6);
  const [apptsR, sumR, tasksR, recallsR] = await Promise.all([
    api(`/api/appointments?from=${today}&to=${today}`),
    api(`/api/reports/summary?from=${from7}&to=${today}`),
    api('/api/tasks?status=open'),
    api('/api/recalls')
  ]);
  const appts = apptsR.items||[];
  const done = appts.filter(a=>a.status==='done').length;
  const waiting = appts.filter(a=>a.status==='wait'||a.status==='progress').length;
  const revenueToday = appts.filter(a=>a.status==='done').reduce((s,a)=>s+Number(a.amount||0),0);
  const tasks = (tasksR.items||[]).slice(0,6);
  const recalls = recallsR.items||[];
  const upcoming = appts.sort((a,b)=>a.time.localeCompare(b.time)).slice(0,10);
  c.innerHTML = `
    <div class="grid4">
      <div class="card stat"><div class="label">Приемов сегодня</div><div class="value">${appts.length}</div><div class="delta">${done} завершено, ${waiting} в работе</div></div>
      <div class="card stat"><div class="label">Выручка сегодня</div><div class="value">${fmtMoney(revenueToday)}</div><div class="delta">по завершенным приемам</div></div>
      <div class="card stat"><div class="label">Выручка за 7 дней</div><div class="value">${fmtMoney(sumR.revenue?.total||0)}</div><div class="delta">${sumR.revenue?.count||0} визитов</div></div>
      <div class="card stat"><div class="label">Пациентов в базе</div><div class="value">${state.patients.length}</div><div class="delta">всего записей</div></div>
    </div>

    ${recalls.length ? `
    <div class="panel" style="margin-bottom:18px;border-color:#f0d7a8;background:#fffaf0">
      <div class="panel-h"><h3 style="color:#8a5a00">Напоминания: давно не были (6+ месяцев)</h3><span class="badge b-wait">${recalls.length}</span></div>
      <div class="panel-b" style="padding:0">
        <table><thead><tr><th>Пациент</th><th>Телефон</th><th>Последний визит</th><th>Прошло</th><th></th></tr></thead>
        <tbody>${recalls.slice(0,8).map(r=>`
          <tr>
            <td><span class="link" onclick="openPatient('${r.id}')">${esc(r.name)}</span></td>
            <td>${esc(r.phone||'—')}</td>
            <td>${fmtDate(r.last_visit)}</td>
            <td style="color:#b06a00;font-weight:700">${monthsSinceLabel(r.last_visit)}</td>
            <td><button class="btn ghost small" onclick="openApptModal({patient_id:'${r.id}',date:'${todayStr()}'})">Записать</button></td>
          </tr>`).join('')}</tbody></table>
        ${recalls.length>8?`<div class="muted small" style="padding:10px 16px">И ещё ${recalls.length-8}… см. раздел «CRM / Задачи».</div>`:''}
      </div>
    </div>` : ''}

    <div class="grid2">
      <div class="panel">
        <div class="panel-h"><h3>Расписание на сегодня</h3><button class="btn small" onclick="openApptModal({date:'${today}'})">+ Запись</button></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Время</th><th>Пациент</th><th>Врач</th><th>Услуга</th><th>Статус</th></tr></thead>
          <tbody>${upcoming.length?upcoming.map(a=>`
            <tr>
              <td><b>${esc(a.time)}</b></td>
              <td><span class="link" onclick="openPatient('${a.patient_id}')">${esc(a.patient_name)}</span><div class="muted small">${esc(a.patient_phone||'')}</div></td>
              <td>${esc(a.doctor_name)}</td>
              <td>${esc(a.service||'—')}</td>
              <td>${badge(a.status)}</td>
            </tr>`).join(''):`<tr><td colspan="5" class="empty">На сегодня записей нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Задачи / CRM</h3><button class="btn ghost small" onclick="setPage('tasks')">Все</button></div>
        <div class="panel-b">
          ${tasks.length?tasks.map(t=>`
            <div style="padding:10px 0;border-bottom:1px solid var(--line)">
              <div style="font-weight:700;font-size:13px">${t.kind==='recall_6m'?'<span style="color:#b06a00">⏰ </span>':''}${esc(t.title)}</div>
              <div class="muted small" style="margin-top:4px">${t.patient_name?esc(t.patient_name)+' · ':''}${t.due_date?'до '+fmtDate(t.due_date):'без срока'} ${t.assignee_name?'· '+esc(t.assignee_name):''}</div>
            </div>`).join(''):'<div class="empty">Открытых задач нет</div>'}
        </div>
      </div>
    </div>`;
}
/* ---------- Schedule ---------- */
const TIME_SLOTS = [];
for(let h=9; h<=21; h++){ for(const m of ['00','30']){ if(h===21 && m==='30') continue; TIME_SLOTS.push(String(h).padStart(2,'0')+':'+m); } }

async function renderSchedule(c){
  setHeader('Расписание','Запись пациентов и управление приемами');
  if(!state.doctors.length) await loadBase();
  const date = state.scheduleDate;
  const apptsR = await api(`/api/appointments?from=${date}&to=${date}`);
  const appts = apptsR.items || [];
  const doctors = state.doctors.length ? state.doctors : state.users.filter(u=>u.role==='doctor');
  const cols = doctors.length ? doctors : [{id:'none', name:'Нет врачей'}];
  let grid = `<div class="sched-grid" style="grid-template-columns:80px repeat(${cols.length}, minmax(220px,1fr))">`;
  grid += `<div class="sg-head">Время</div>`;
  cols.forEach(d=> grid += `<div class="sg-head">${esc(d.name)}<div style="font-size:11px;color:var(--muted);font-weight:500;margin-top:3px">${esc(roleLabel(d.role)||'Врач')}</div></div>`);
  function slotIndex(t){ return TIME_SLOTS.indexOf(String(t||'').slice(0,5)); }
  function apptCovers(doctorId, slotIdx){
    return appts.find(x=>{
      if(x.doctor_id!==doctorId) return false;
      const start = slotIndex(x.time);
      if(start < 0) return false;
      const dur = Math.max(30, Number(x.duration||30));
      const span = Math.max(1, Math.ceil(dur/30));
      return slotIdx > start && slotIdx < start + span;
    });
  }
  TIME_SLOTS.forEach((time, idx)=>{
    const last = idx===TIME_SLOTS.length-1;
    grid += `<div class="sg-time" style="${last?'border-bottom:0':''}">${time}</div>`;
    cols.forEach((doc, di)=>{
      const a = appts.find(x=>x.doctor_id===doc.id && String(x.time).slice(0,5)===time);
      const covered = !a ? apptCovers(doc.id, idx) : null;
      const style = `${last?'border-bottom:0;':''}${di===cols.length-1?'border-right:0;':''}`;
      if(a){
        const dur = Math.max(30, Number(a.duration||30));
        const span = Math.max(1, Math.ceil(dur/30));
        const endMinutes = (parseInt(String(a.time).slice(0,2),10)*60 + parseInt(String(a.time).slice(3,5),10)) + dur;
        const endH = String(Math.floor(endMinutes/60)).padStart(2,'0');
        const endM = String(endMinutes%60).padStart(2,'0');
        const h = span * 56 - 6;
        grid += `<div class="sg-cell" style="${style}position:relative;min-height:56px;">
          <div class="appt st-${esc(a.status)}" style="position:absolute;left:6px;right:6px;top:3px;height:${h}px;z-index:2;overflow:hidden;" onclick="openApptModal({id:'${a.id}'})">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
              <div class="t" style="margin-right:4px">${esc(String(a.time).slice(0,5))}–${endH}:${endM} · ${esc(a.patient_name)}</div>
              <button onclick="event.stopPropagation();deleteAppt('${a.id}')" title="Удалить запись" style="border:none;background:transparent;color:#a55;cursor:pointer;font-size:16px;line-height:1;padding:0 2px">×</button>
            </div>
            <div class="n">${esc(a.service||'')}</div>
            <div class="s" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${badge(a.status)} <span class="muted small">${dur} мин</span></div>
          </div></div>`;
      } else if (covered) {
        grid += `<div class="sg-cell" style="${style}background:#f8fafb;"></div>`;
      } else {
        grid += `<div class="sg-cell" style="${style}"><div class="slot-empty" onclick="openApptModal({date:'${date}',time:'${time}',doctor_id:'${doc.id}'})">+ Записать</div></div>`;
      }
    });
  });
  grid += `</div>`;

  c.innerHTML = `
    <div class="panel"><div class="panel-b">
      <div class="toolbar">
        <div class="left">
          <button class="btn ghost small" onclick="state.scheduleDate=addDays(state.scheduleDate,-1);render()">←</button>
          <div class="date-pill" style="min-width:240px;text-align:center">${esc(fmtDateLong(date))}</div>
          <button class="btn ghost small" onclick="state.scheduleDate=addDays(state.scheduleDate,1);render()">→</button>
          <button class="btn ghost small" onclick="state.scheduleDate=todayStr();render()">Сегодня</button>
          <input type="date" value="${esc(date)}" onchange="state.scheduleDate=this.value;render()" />
        </div>
        <button class="btn" onclick="openApptModal({date:'${date}'})">+ Новая запись</button>
      </div>
      <div class="schedule-wrap">${grid}</div>
    </div></div>`;
}

async function openApptModal(pref={}){
  if(!state.patients.length) await loadPatients();
  if(!state.doctors.length) await loadBase();
  const doctors = state.users.filter(u=>u.role==='doctor' && u.active);
  let a = {patient_id:'',doctor_id:doctors[0]?.id||'',date:state.scheduleDate||todayStr(),time:'09:00',duration:30,service:'',status:'wait',note:'',amount:0};
  if(pref.id){
    const r = await api(`/api/appointments?from=2000-01-01&to=2999-12-31`);
    const found = (r.items||[]).find(x=>x.id===pref.id);
    if(found) a = {...a, ...found, time:String(found.time).slice(0,5)};
  } else {
    a = {...a, ...pref};
  }
  const patientOpts = state.patients.map(p=>`<option value="${p.id}" ${p.id===a.patient_id?'selected':''}>${esc(fullName(p))} (${esc(p.phone||'—')})</option>`).join('');
  const doctorOpts = doctors.map(d=>`<option value="${d.id}" ${d.id===a.doctor_id?'selected':''}>${esc(d.name)}</option>`).join('');
  const timeOpts = TIME_SLOTS.map(t=>`<option value="${t}" ${t===a.time?'selected':''}>${t}</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>${pref.id?'Запись на прием':'Новая запись'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field-row">
        <div class="field"><label>Пациент</label><select id="aPatient"><option value="">— выбрать —</option>${patientOpts}</select></div>
        <div class="field"><label>Врач</label><select id="aDoctor">${doctorOpts}</select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Дата</label><input type="date" id="aDate" value="${esc(a.date)}"></div>
        <div class="field"><label>Время</label><select id="aTime">${timeOpts}</select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Услуга / причина</label><input id="aService" value="${esc(a.service||'')}" placeholder="Осмотр, лечение..."></div>
        <div class="field"><label>Статус</label>
          <select id="aStatus">
            <option value="wait" ${a.status==='wait'?'selected':''}>Ожидает</option>
            <option value="progress" ${a.status==='progress'?'selected':''}>На приеме</option>
            <option value="done" ${a.status==='done'?'selected':''}>Завершен</option>
            <option value="cancel" ${a.status==='cancel'?'selected':''}>Отменен</option>
          </select>
        </div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Сумма (₽)</label><input id="aAmount" type="number" min="0" step="1" value="${Number(a.amount||0)}"></div>
        <div class="field"><label>Длительность (мин)</label><input id="aDuration" type="number" min="10" step="10" value="${Number(a.duration||30)}"></div>
      </div>
      <div class="field" style="margin-top:12px"><label>Комментарий</label><textarea id="aNote">${esc(a.note||'')}</textarea></div>
    </div>
    <div class="modal-f">
      ${pref.id ? `<button class="btn danger small" style="margin-right:auto" onclick="deleteAppt('${a.id}')">Удалить</button>` : ''}
      ${pref.id ? `<button class="btn ghost" onclick="openVisitFromAppt('${a.id}')">Оформить прием</button>` : ''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveAppt('${pref.id||''}')">Сохранить</button>
    </div>`);
}
async function saveAppt(id){
  const body = {
    patient_id: val('aPatient'), doctor_id: val('aDoctor'), date: val('aDate'), time: val('aTime'),
    duration: Number(val('aDuration')||30), service: val('aService'), status: val('aStatus'),
    note: val('aNote'), amount: Number(val('aAmount')||0)
  };
  if(!body.patient_id || !body.doctor_id || !body.date || !body.time){ toast('Заполните пациента, врача, дату и время', true); return; }
  try{
    if(id) await api(`/api/appointments/${id}`, {method:'PUT', body:JSON.stringify(body)});
    else await api('/api/appointments', {method:'POST', body:JSON.stringify(body)});
    closeModal(); toast('Запись сохранена'); render();
  }catch(e){ toast(e.message, true); }
}
async function deleteAppt(id){
  if(!confirm('Удалить запись?')) return;
  try{ await api(`/api/appointments/${id}`, {method:'DELETE'}); closeModal(); toast('Запись удалена'); render(); }
  catch(e){ toast(e.message,true); }
}
/* ---------- Modal helpers ---------- */
function showModal(inner, narrow=false){
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal show" id="modalOverlay"><div class="modal-box ${narrow?'narrow':''}">${inner}</div></div>`;
  root.querySelector('#modalOverlay').addEventListener('click', (e)=>{ if(e.target.id==='modalOverlay') closeModal(); });
}
function closeModal(){ document.getElementById('modalRoot').innerHTML=''; }
function val(id){ const el=document.getElementById(id); return el ? el.value : ''; }
function setVal(id,v){ const el=document.getElementById(id); if(el) el.value=v; }

async function loadPatients(){
  const r = await api('/api/patients');
  state.patients = r.items || [];
}
/* ---------- Patients ---------- */
async function renderPatients(c){
  setHeader('Пациенты','Картотека пациентов и история лечения');
  await loadPatients();
  if(!state.sources.length) await loadBase();
  const q = state.patientQuery.trim().toLowerCase();
  const list = state.patients.filter(p=>!q || fullName(p).toLowerCase().includes(q) || (p.phone||'').toLowerCase().includes(q));
  if(state.selectedPatientId && !state.patients.find(p=>p.id===state.selectedPatientId)) state.selectedPatientId = null;
  if(!state.selectedPatientId && list[0]) state.selectedPatientId = list[0].id;
  const selected = state.patients.find(p=>p.id===state.selectedPatientId);

  const listHtml = `
    <div class="panel">
      <div class="panel-h"><h3>Пациенты (${list.length})</h3><button class="btn small" onclick="openPatientModal()">+ Добавить</button></div>
      <div class="panel-b" style="padding:12px">
        <div class="search" style="width:100%;min-width:0;margin-bottom:12px">
          <span style="color:#7a8a98">⌕</span>
          <input id="patientSearch" placeholder="Поиск: ФИО или телефон" value="${esc(state.patientQuery)}" oninput="state.patientQuery=this.value;renderPatients(document.getElementById('content'))" />
        </div>
        <div class="p-list">
          ${list.length ? list.map(p=>`
            <div class="p-item ${p.id===state.selectedPatientId?'active':''}" onclick="state.selectedPatientId='${p.id}';state.patientTab='card';state.selectedTooth=null;renderPatients(document.getElementById('content'))">
              <div class="name">${esc(fullName(p)||'Без имени')}</div>
              <div class="meta">
                ${esc(p.phone||'—')}
                ${p.debt>0?` · <span style="color:#c44;font-weight:700">долг ${fmtMoney(p.debt)}</span>`:''}
                ${p.last_visit ? ` · визит: ${fmtDate(p.last_visit)}` : ' · визитов нет'}
                ${isRecallDue(p.last_visit)?` <span style="color:#b06a00;font-weight:700">· давно не был</span>`:''}
              </div>
            </div>`).join('') : `<div class="empty">Ничего не найдено</div>`}
        </div>
      </div>
    </div>`;

  let detailHtml = `<div class="panel"><div class="empty">Выберите пациента</div></div>`;
  if(selected){
    detailHtml = await renderPatientDetail(selected);
  }
  c.innerHTML = `<div class="patient-layout"><div>${listHtml}</div><div>${detailHtml}</div></div>`;
  const inp = document.getElementById('patientSearch');
  if(inp && state.patientQuery){ const v=inp.value; inp.focus(); inp.setSelectionRange(v.length,v.length); }
}

async function renderPatientDetail(p){
  const [visR, apR, plansR, filesR, payR, tnR] = await Promise.all([
    api(`/api/visits?patient_id=${p.id}`),
    api(`/api/appointments?patient_id=${p.id}&from=2000-01-01&to=2999-12-31`),
    api(`/api/plans?patient_id=${p.id}`),
    api(`/api/files?patient_id=${p.id}`),
    api(`/api/payments?patient_id=${p.id}`),
    api(`/api/patients/${p.id}/tooth-notes`)
  ]);
  const visits = visR.items||[];
  const appts = (apR.items||[]).sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time));
  const plans = plansR.items||[];
  const files = filesR.items||[];
  const pays = payR.items||[];
  const toothNotes = tnR.items||[];
  const totals = {visits:visits.length, paid:p.paid||0, debt:p.debt||0, total:p.total||0};
  const nextAppt = appts.find(a=>a.date>=todayStr() && a.status!=='cancel');
  const age = ageFromBirth(p.birth);

  const tab = state.patientTab || 'card';
  const tabBody = await renderPatientTab(tab, p, {visits, appts, plans, files, pays, toothNotes});

  return `
    <div class="panel" style="margin-bottom:18px">
      <div class="pcard">
        <div class="p-head">
          <div class="p-ident">
            <div class="p-avatar">${esc(initials(p))}</div>
            <div>
              <h3>${esc(fullName(p)||'Без имени')}</h3>
              <div class="muted">${esc(p.phone||'телефон не указан')}${p.source_name?` · источник: ${esc(p.source_name)}`:''}</div>
              <div class="p-meta">
                <div><b>Дата рождения:</b> ${fmtDate(p.birth)} ${age?`(${age} лет)`:''} ${p.gender?`· ${esc(p.gender)}`:''}</div>
                <div><b>Комментарий:</b> ${esc(p.note||'нет')}</div>
              </div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn ghost small" onclick="openPatientModal('${p.id}')">Редактировать</button>
            <button class="btn small" onclick="openApptModal({patient_id:'${p.id}',date:'${todayStr()}'})">+ Записать</button>
          </div>
        </div>
        ${isRecallDue(p.last_visit) ? `
        <div style="margin:0 0 14px;padding:12px 14px;border-radius:10px;background:#fff8e6;border:1px solid #f0d7a8;color:#8a5a00;font-size:13px">
          <b>Напоминание:</b> пациент не был на приеме ${esc(monthsSinceLabel(p.last_visit))} (последний визит: ${fmtDate(p.last_visit)}). Рекомендуется связаться и записать на профилактический осмотр.
        </div>` : ''}
        <div class="kpi-row">
          <div class="kpi"><div class="k-label">Визитов</div><div class="k-val">${totals.visits}</div><div class="k-sub">${p.last_visit?`Последний: ${fmtDate(p.last_visit)}`:'Визитов еще не было'}</div></div>
          <div class="kpi"><div class="k-label">Начислено</div><div class="k-val" style="font-size:20px">${fmtMoney(totals.total)}</div></div>
          <div class="kpi"><div class="k-label">Оплачено</div><div class="k-val" style="font-size:20px">${fmtMoney(totals.paid)}</div></div>
          <div class="kpi"><div class="k-label">Долг</div><div class="k-val" style="font-size:20px;color:${totals.debt>0?'#c44':'#2eaa68'}">${fmtMoney(totals.debt)}</div><div class="k-sub">${nextAppt?`Ближайшая запись: ${fmtDate(nextAppt.date)} ${esc(String(nextAppt.time).slice(0,5))}`:'Нет будущих записей'}</div></div>
        </div>
      </div>
    </div>
    <div class="panel">
      <div class="tabs">
        ${[['card','Карта/план'],['teeth','Зубная формула'],['visits','Приемы'],['plan','План лечения'],['files','Фото/файлы']].map(([k,label])=>
          `<button class="tab ${tab===k?'active':''}" onclick="state.patientTab='${k}';render()">${label}</button>`).join('')}
      </div>
      <div class="panel-b" id="patientTabBody">${tabBody}</div>
    </div>`;
}

async function renderPatientTab(tab, p, ctx){
  if(tab==='teeth') return renderPatientTeeth(p, ctx.toothNotes||[]);
  if(tab==='visits') return renderPatientVisits(p, ctx.visits);
  if(tab==='plan') return renderPatientPlans(p, ctx.plans);
  if(tab==='files') return renderPatientFiles(p, ctx.files);
  // card
  const last = ctx.visits[0];
  return `
    <div class="grid2e">
      <div>
        <div style="font-weight:700;margin-bottom:10px">Амбулаторная карта (сводка)</div>
        <div class="field"><label>Аллергии / важные заметки</label><textarea id="pNoteCard">${esc(p.note||'')}</textarea></div>
        <div style="margin-top:10px"><button class="btn small" onclick="savePatientNote('${p.id}')">Сохранить заметку</button></div>
        <div style="margin-top:18px;font-weight:700;margin-bottom:8px">Последний прием</div>
        ${last ? `
          <div class="note">
            <div class="nh"><span class="nt">${fmtDate(last.date)} · ${esc(last.doctor_name||'')}</span><span>${fmtMoney(last.total)}</span></div>
            <div class="small muted">Жалобы: ${esc(last.complaints||'—')}</div>
            <div class="small muted">Диагноз: ${esc(last.diagnosis||'—')}</div>
            <div class="small muted">Лечение: ${esc(last.treatment||'—')}</div>
          </div>` : '<div class="muted small">Приемов еще не было</div>'}
      </div>
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div style="font-weight:700">Ближайшие записи</div>
        </div>
        ${(ctx.appts.filter(a=>a.date>=todayStr()).slice(0,5)).map(a=>`
          <div class="note">
            <div class="nh"><span class="nt">${fmtDate(a.date)} ${esc(String(a.time).slice(0,5))}</span>${badge(a.status)}</div>
            <div class="small">${esc(a.doctor_name||'')} · ${esc(a.service||'')}</div>
          </div>`).join('') || '<div class="muted small">Нет будущих записей</div>'}
        <div style="margin-top:18px">
          <button class="btn small ghost" onclick="openVisitModal({patient_id:'${p.id}'})">+ Оформить прием</button>
        </div>
      </div>
    </div>`;
}

function renderPatientVisits(p, visits){
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;flex-wrap:wrap">
      <div class="muted small">История приемов пациента</div>
      <button class="btn small" onclick="openVisitModal({patient_id:'${p.id}'})">+ Новый прием</button>
    </div>
    ${visits.length ? visits.map(v=>`
      <div class="note">
        <div class="nh">
          <span class="nt">${fmtDate(v.date)} · ${esc(v.doctor_name||'')}</span>
          <span><b>${fmtMoney(v.total)}</b> · <span class="link" onclick="openVisitModal({id:'${v.id}',patient_id:'${p.id}'})">открыть</span></span>
        </div>
        <div class="small"><b>Жалобы:</b> ${esc(v.complaints||'—')}</div>
        <div class="small"><b>Диагноз:</b> ${esc(v.diagnosis||'—')}</div>
        <div class="small"><b>Лечение:</b> ${esc(v.treatment||'—')}</div>
        ${v.services&&v.services.length?`<div class="small" style="margin-top:6px"><b>Услуги:</b> ${esc(v.services.map(s=>`${s.name}${s.tooth?' ('+s.tooth+')':''} ×${s.qty}`).join(', '))}</div>`:''}
      </div>`).join('') : '<div class="empty">Приемов пока нет</div>'}`;
}

function renderPatientPlans(p, plans){
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;flex-wrap:wrap">
      <div class="muted small">Планы лечения</div>
      <button class="btn small" onclick="openPlanModal({patient_id:'${p.id}'})">+ План лечения</button>
    </div>
    ${plans.length ? plans.map(pl=>{
      const sum = (pl.items||[]).reduce((s,i)=>s+Number(i.price||0)*Number(i.qty||1),0);
      const done = (pl.items||[]).filter(i=>i.status==='done').length;
      return `<div class="note">
        <div class="nh"><span class="nt">${esc(pl.title||'План лечения')}</span><span>${badge(pl.status)} · <span class="link" onclick="openPlanModal({id:'${pl.id}',patient_id:'${p.id}'})">редактировать</span></span></div>
        <div class="small muted">${esc(pl.doctor_name||'')} · ${fmtDate(pl.created_at?.slice(0,10))} · ${done}/${(pl.items||[]).length} выполнено · ${fmtMoney(sum)}</div>
        ${(pl.items&&pl.items.length)?`<table style="margin-top:10px"><thead><tr><th>Зуб</th><th>Услуга</th><th>Цена</th><th>Кол-во</th><th>Статус</th></tr></thead><tbody>
          ${pl.items.map(i=>`<tr><td>${esc(i.tooth||'—')}</td><td>${esc(i.service)}</td><td>${fmtMoney(i.price)}</td><td>${esc(i.qty)}</td><td>${badge(i.status)}</td></tr>`).join('')}
        </tbody></table>`:'<div class="small muted" style="margin-top:8px">Позиции не добавлены</div>'}
      </div>`;
    }).join('') : '<div class="empty">Планов лечения нет</div>'}`;
}

function renderFileToothChart(selectedTooth, files){
  const counts = {};
  for(const f of files){ const t = f.tooth||''; if(t) counts[t] = (counts[t]||0)+1; }
  const renderRow = (teeth) => teeth.map(num => {
    const sel = selectedTooth === num;
    const cnt = counts[num]||0;
    return `<button class="tooth-btn ${sel?'selected':''}" style="min-width:42px;width:42px;padding:3px 1px" onclick="selectFileTooth('${num}')" title="Зуб ${num}${cnt?` (${cnt} фото)`:''}">
      ${toothSvg(num, '', sel)}
      <span class="tnum" style="${cnt?'color:#1a5a5a;font-weight:800':''}">${num}</span>
      ${cnt ? `<span class="tcolor-dot" style="background:#1aa6a6"></span>` : ''}
    </button>`;
  }).join('');
  return `
    <div class="tooth-chart" style="margin-bottom:8px">
      <div class="tooth-jaw-label">Верхняя челюсть</div>
      <div class="tooth-row upper">${renderRow(TOOTH_ROWS.upper[0])}<div class="tooth-gap"></div>${renderRow(TOOTH_ROWS.upper[1])}</div>
      <div class="tooth-midline"><span>правая</span><span class="midline"></span><span>левая</span></div>
      <div class="tooth-row lower">${renderRow(TOOTH_ROWS.lower[0])}<div class="tooth-gap"></div>${renderRow(TOOTH_ROWS.lower[1])}</div>
      <div class="tooth-jaw-label">Нижняя челюсть</div>
    </div>`;
}

function renderPatientFiles(p, files){
  const selectedTooth = state.selectedFileTooth || '';
  const shown = selectedTooth ? files.filter(f => (f.tooth||'') === selectedTooth) : files;
  const toothLabel = selectedTooth ? `Зуб ${selectedTooth}` : 'Все зубы';
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap">
      <div>
        <div style="font-weight:700">Фотопротокол / снимки по зубам</div>
        <div class="muted small">Выберите зуб на схеме, затем добавьте фото или файл для этого зуба.</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${selectedTooth ? `<button class="btn ghost small" onclick="selectFileTooth('')">Показать все</button>` : ''}
        <input type="file" id="fileUploadInput" style="display:none" accept="image/*,.pdf" onchange="uploadPatientFile('${p.id}', this)" />
        <input type="file" id="fileCameraInput" style="display:none" accept="image/*" capture="environment" onchange="uploadPatientFile('${p.id}', this)" />
        <button class="btn ghost small" onclick="document.getElementById('fileCameraInput').click()">📷 Снять фото${selectedTooth?` (${selectedTooth})`:''}</button>
        <button class="btn small" onclick="document.getElementById('fileUploadInput').click()">+ Файл${selectedTooth?` (${selectedTooth})`:''}</button>
      </div>
    </div>

    ${renderFileToothChart(selectedTooth, files)}

    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin:10px 0 12px;flex-wrap:wrap">
      <div class="muted small">Показано: <b style="color:#334">${esc(toothLabel)}</b> · файлов: ${shown.length}${selectedTooth?` (всего по пациенту: ${files.length})`:''}</div>
      ${selectedTooth ? `<span class="badge b-plan">Зуб ${esc(selectedTooth)}</span>` : `<span class="badge b-done">Все зубы</span>`}
    </div>

    ${shown.length ? `<div class="file-grid">${shown.map(f=>{
      const isImg = (f.mime||'').startsWith('image/');
      const url = `/uploads/${encodeURIComponent(f.filename)}`;
      const tooth = f.tooth||'';
      const caption = f.caption||'';
      return `<div class="file-card">
        <div class="file-thumb">${isImg?`<img src="${url}" alt="${esc(caption||f.original)}" loading="lazy">`:`<div style="text-align:center;color:var(--muted)"><div style="font-size:28px">📄</div><div class="small">${esc((f.original.split('.').pop()||'').toUpperCase())}</div></div>`}</div>
        <div class="file-body">
          <div class="file-name" title="${esc(f.original)}">${esc(caption || f.original)}</div>
          ${caption ? `<div class="small muted" style="margin-top:4px;white-space:pre-wrap">${esc(caption)}</div>` : `<div class="small muted" style="margin-top:4px">Без подписи</div>`}
          <div class="file-meta">${fmtDate((f.created_at||'').slice(0,10))}${tooth?` · <span class="link" onclick="selectFileTooth('${esc(tooth)}')">Зуб ${esc(tooth)}</span>`:' · Без зуба'}</div>
          <div class="file-actions">
            <a class="link small" href="${url}" target="_blank">Открыть</a>
            <span class="link small" data-cap="${esc(caption||'')}" onclick="editFileCaption('${f.id}', this.getAttribute('data-cap')||'')">Подпись</span>
            <span class="link small" style="color:#c44" onclick="deleteFile('${f.id}','${p.id}')">Удалить</span>
          </div>
        </div>
      </div>`;
    }).join('')}</div>` : `<div class="empty">${selectedTooth ? `Для зуба ${esc(selectedTooth)} файлов пока нет. Нажмите «Снять фото» или «+ Файл».` : 'Файлов пока нет'}</div>`}`;
}

function renderPatientPayments(p, pays){
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;flex-wrap:wrap">
      <div class="muted small">Оплаты пациента</div>
      <button class="btn small" onclick="openPaymentModal({patient_id:'${p.id}'})">+ Принять оплату</button>
    </div>
    ${pays.length ? `<table><thead><tr><th>Дата</th><th>Сумма</th><th>Способ</th><th>Комментарий</th><th></th></tr></thead><tbody>
      ${pays.map(pay=>`<tr>
        <td>${fmtDate(pay.date)}</td><td><b>${fmtMoney(pay.amount)}</b></td><td>${esc(pay.method==='card'?'Карта':pay.method==='cash'?'Наличные':pay.method==='transfer'?'Перевод':pay.method)}</td><td>${esc(pay.note||'—')}</td>
        <td>${isManager()?`<span class="link" style="color:#c44" onclick="deletePayment('${pay.id}')">Удалить</span>`:''}</td>
      </tr>`).join('')}
    </tbody></table>` : '<div class="empty">Оплат пока нет</div>'}`;
}
function openPatient(id){ state.selectedPatientId=id; state.patientTab='card'; state.selectedTooth=null; state.selectedFileTooth=''; setPage('patients'); }

async function savePatientNote(id){
  const note = val('pNoteCard');
  try{ await api(`/api/patients/${id}`, {method:'PUT', body:JSON.stringify({note})}); toast('Заметка сохранена'); await loadPatients(); render(); }
  catch(e){ toast(e.message,true); }
}

function openPatientModal(id){
  const p = id ? state.patients.find(x=>x.id===id) : null;
  const srcOpts = `<option value="">— не указан —</option>` + state.sources.map(s=>`<option value="${s.id}" ${p&&p.source_id===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>${p?'Карточка пациента':'Новый пациент'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field-row-3">
        <div class="field"><label>Фамилия</label><input id="pLast" value="${esc(p?.last||'')}"></div>
        <div class="field"><label>Имя</label><input id="pFirst" value="${esc(p?.first||'')}"></div>
        <div class="field"><label>Отчество</label><input id="pMiddle" value="${esc(p?.middle||'')}"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Телефон</label><input id="pPhone" value="${esc(p?.phone||'')}" placeholder="+7 ..."></div>
        <div class="field"><label>Дата рождения</label><input type="date" id="pBirth" value="${esc(p?.birth||'')}"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Пол</label><select id="pGender"><option value="">—</option><option ${p?.gender==='Ж'?'selected':''}>Ж</option><option ${p?.gender==='М'?'selected':''}>М</option></select></div>
        <div class="field"><label>Источник обращения</label><select id="pSource">${srcOpts}</select></div>
      </div>
      <div class="field" style="margin-top:12px"><label>Комментарий / аллергии</label><textarea id="pNote">${esc(p?.note||'')}</textarea></div>
    </div>
    <div class="modal-f">
      ${p && isManager()?`<button class="btn danger small" style="margin-right:auto" onclick="deletePatient('${p.id}')">Удалить</button>`:''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="savePatient('${p?.id||''}')">Сохранить</button>
    </div>`);
}
async function savePatient(id){
  const body={last:val('pLast'),first:val('pFirst'),middle:val('pMiddle'),phone:val('pPhone'),birth:val('pBirth'),gender:val('pGender'),source_id:val('pSource')||null,address:'',note:val('pNote')};
  if(!body.last && !body.first){ toast('Укажите фамилию или имя', true); return; }
  try{
    if(id) await api(`/api/patients/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else { const r=await api('/api/patients',{method:'POST',body:JSON.stringify(body)}); state.selectedPatientId=r.id; }
    closeModal(); toast('Пациент сохранен'); await loadPatients(); render();
  }catch(e){ toast(e.message,true); }
}
async function deletePatient(id){
  if(!confirm('Удалить пациента и все его данные?')) return;
  try{ await api(`/api/patients/${id}`,{method:'DELETE'}); closeModal(); state.selectedPatientId=null; toast('Пациент удален'); await loadPatients(); render(); }
  catch(e){ toast(e.message,true); }
}
/* ---------- Visits (прием) ---------- */
function openVisitFromAppt(apptId){
  closeModal();
  // find appt
  api(`/api/appointments?from=2000-01-01&to=2999-12-31`).then(r=>{
    const a=(r.items||[]).find(x=>x.id===apptId);
    if(!a){ toast('Запись не найдена',true); return; }
    openVisitModal({patient_id:a.patient_id, doctor_id:a.doctor_id, date:a.date, appt_id:a.id, service:a.service, amount:a.amount});
  }).catch(e=>toast(e.message,true));
}

async function openVisitModal(pref={}){
  if(!state.patients.length) await loadPatients();
  if(!state.doctors.length) await loadBase();
  const doctors = state.users.filter(u=>u.role==='doctor' && u.active);
  let v = {patient_id:pref.patient_id||'', doctor_id:pref.doctor_id||(doctors[0]?.id||''), date:pref.date||todayStr(), complaints:'', diagnosis:'', treatment:'', recommendations:'', services:[], appt_id:pref.appt_id||null};
  if(pref.service) v.services=[{name:pref.service,tooth:'',price:Number(pref.amount||0),qty:1}];
  if(pref.id){
    const r = await api(`/api/visits/${pref.id}`);
    v = {...v, ...r.item};
  }
  const patientOpts = state.patients.map(p=>`<option value="${p.id}" ${p.id===v.patient_id?'selected':''}>${esc(fullName(p))}</option>`).join('');
  const doctorOpts = doctors.map(d=>`<option value="${d.id}" ${d.id===v.doctor_id?'selected':''}>${esc(d.name)}</option>`).join('');
  const svcRows = (v.services && v.services.length ? v.services : [{name:'',tooth:'',price:0,qty:1}]).map((s,i)=>serviceRowHtml(i,s)).join('');
  showModal(`
    <div class="modal-h"><h3>${pref.id?'Прием / визит':'Оформление приема'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field-row">
        <div class="field"><label>Пациент</label><select id="vPatient"><option value="">— выбрать —</option>${patientOpts}</select></div>
        <div class="field"><label>Врач</label><select id="vDoctor">${doctorOpts}</select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Дата приема</label><input type="date" id="vDate" value="${esc((v.date||'').slice(0,10))}"></div>
        <div class="field"><label>Привязка к записи</label><input id="vAppt" value="${esc(v.appt_id||'')}" placeholder="ID записи (необязательно)" readonly style="background:#f7f9fb"></div>
      </div>
      <div class="field" style="margin-top:12px"><label>Жалобы</label><textarea id="vComplaints">${esc(v.complaints||'')}</textarea></div>
      <div class="field" style="margin-top:12px"><label>Диагноз</label><input id="vDiagnosis" value="${esc(v.diagnosis||'')}"></div>
      <div class="field" style="margin-top:12px"><label>Лечение / выполненная работа</label><textarea id="vTreatment">${esc(v.treatment||'')}</textarea></div>
      <div class="field" style="margin-top:12px"><label>Рекомендации / назначения</label><textarea id="vRecs">${esc(v.recommendations||'')}</textarea></div>
      <div style="margin-top:16px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center"><div style="font-weight:700">Услуги</div><button class="btn ghost small" onclick="addServiceRow()">+ Услуга</button></div>
      <div id="serviceRows">${svcRows}</div>
      <div class="total-line"><span>Итого:</span><span id="visitTotal">0 ₽</span></div>
    </div>
    <div class="modal-f">
      ${pref.id?`<button class="btn danger small" style="margin-right:auto" onclick="deleteVisit('${v.id}','${v.patient_id}')">Удалить</button>`:''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveVisit('${pref.id||''}')">Сохранить прием</button>
    </div>`);
  recalcVisitTotal();
}
function serviceRowHtml(i,s){
  return `<div class="service-row" data-row>
    <div class="field"><label>Услуга</label><input class="svc-name" value="${esc(s.name||'')}" placeholder="Лечение кариеса"></div>
    <div class="field"><label>Зуб</label><input class="svc-tooth" value="${esc(s.tooth||'')}" placeholder="36"></div>
    <div class="field"><label>Цена</label><input class="svc-price" type="number" min="0" step="1" value="${Number(s.price||0)}" oninput="recalcVisitTotal()"></div>
    <div class="field"><label>Кол-во</label><input class="svc-qty" type="number" min="1" step="1" value="${Number(s.qty||1)}" oninput="recalcVisitTotal()"></div>
    <div class="field"><label>&nbsp;</label><button class="btn ghost small" onclick="this.closest('[data-row]').remove();recalcVisitTotal()">×</button></div>
  </div>`;
}
function addServiceRow(){ document.getElementById('serviceRows').insertAdjacentHTML('beforeend', serviceRowHtml(0,{name:'',tooth:'',price:0,qty:1})); }
function collectServices(){
  return [...document.querySelectorAll('#serviceRows [data-row]')].map(r=>({
    name:r.querySelector('.svc-name').value.trim(),
    tooth:r.querySelector('.svc-tooth').value.trim(),
    price:Number(r.querySelector('.svc-price').value||0),
    qty:Number(r.querySelector('.svc-qty').value||1)
  })).filter(s=>s.name || s.price>0);
}
function recalcVisitTotal(){
  const total = collectServices().reduce((s,x)=>s+x.price*x.qty,0);
  const el=document.getElementById('visitTotal'); if(el) el.textContent=fmtMoney(total);
}
async function saveVisit(id){
  const body={ patient_id:val('vPatient'), doctor_id:val('vDoctor'), date:val('vDate'), appt_id:val('vAppt')||null,
    complaints:val('vComplaints'), diagnosis:val('vDiagnosis'), treatment:val('vTreatment'), recommendations:val('vRecs'), services:collectServices() };
  if(!body.patient_id||!body.doctor_id||!body.date){ toast('Заполните пациента, врача и дату',true); return; }
  try{
    if(id) await api(`/api/visits/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/visits',{method:'POST',body:JSON.stringify(body)});
    closeModal(); toast('Прием сохранен'); await loadPatients(); render();
  }catch(e){ toast(e.message,true); }
}
async function deleteVisit(id, patientId){
  if(!confirm('Удалить прием?')) return;
  try{ await api(`/api/visits/${id}`,{method:'DELETE'}); closeModal(); toast('Прием удален'); await loadPatients(); render(); }
  catch(e){ toast(e.message,true); }
}
/* ---------- Treatment plans ---------- */
async function openPlanModal(pref={}){
  if(!state.patients.length) await loadPatients();
  if(!state.doctors.length) await loadBase();
  const doctors = state.users.filter(u=>u.role==='doctor' && u.active);
  let plan = {patient_id:pref.patient_id||'', doctor_id:doctors[0]?.id||'', title:'План лечения', status:'active', items:[{tooth:'',service:'',price:0,qty:1,status:'planned',note:''}]};
  if(pref.id){
    const r = await api(`/api/plans?patient_id=${pref.patient_id||''}`);
    const found = (r.items||[]).find(x=>x.id===pref.id);
    if(found) plan = found;
  }
  const patientOpts = state.patients.map(p=>`<option value="${p.id}" ${p.id===plan.patient_id?'selected':''}>${esc(fullName(p))}</option>`).join('');
  const doctorOpts = `<option value="">—</option>` + doctors.map(d=>`<option value="${d.id}" ${d.id===plan.doctor_id?'selected':''}>${esc(d.name)}</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>${pref.id?'План лечения':'Новый план лечения'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field-row">
        <div class="field"><label>Пациент</label><select id="plPatient"><option value="">— выбрать —</option>${patientOpts}</select></div>
        <div class="field"><label>Врач</label><select id="plDoctor">${doctorOpts}</select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Название</label><input id="plTitle" value="${esc(plan.title||'')}"></div>
        <div class="field"><label>Статус</label><select id="plStatus"><option value="active" ${plan.status==='active'?'selected':''}>Активен</option><option value="done" ${plan.status==='done'?'selected':''}>Завершен</option><option value="cancel" ${plan.status==='cancel'?'selected':''}>Отменен</option></select></div>
      </div>
      <div style="margin-top:16px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center"><div style="font-weight:700">Позиции плана</div><button class="btn ghost small" onclick="addPlanRow()">+ Позиция</button></div>
      <div id="planRows">${(plan.items||[]).map(it=>planRowHtml(it)).join('')}</div>
      <div class="total-line"><span>Итого:</span><span id="planTotal">0 ₽</span></div>
    </div>
    <div class="modal-f">
      ${pref.id?`<button class="btn danger small" style="margin-right:auto" onclick="deletePlan('${plan.id}','${plan.patient_id}')">Удалить</button>`:''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="savePlan('${pref.id||''}')">Сохранить</button>
    </div>`);
  recalcPlanTotal();
}
function planRowHtml(it){
  return `<div class="service-row" data-row style="grid-template-columns:0.7fr 2fr 1fr 0.7fr 1fr auto">
    <div class="field"><label>Зуб</label><input class="pl-tooth" value="${esc(it.tooth||'')}"></div>
    <div class="field"><label>Услуга</label><input class="pl-service" value="${esc(it.service||'')}"></div>
    <div class="field"><label>Цена</label><input class="pl-price" type="number" min="0" step="1" value="${Number(it.price||0)}" oninput="recalcPlanTotal()"></div>
    <div class="field"><label>Кол-во</label><input class="pl-qty" type="number" min="1" step="1" value="${Number(it.qty||1)}" oninput="recalcPlanTotal()"></div>
    <div class="field"><label>Статус</label><select class="pl-status"><option value="planned" ${it.status==='planned'?'selected':''}>План</option><option value="done" ${it.status==='done'?'selected':''}>Сделано</option><option value="cancel" ${it.status==='cancel'?'selected':''}>Отмена</option></select></div>
    <div class="field"><label>&nbsp;</label><button class="btn ghost small" onclick="this.closest('[data-row]').remove();recalcPlanTotal()">×</button></div>
  </div>`;
}
function addPlanRow(){ document.getElementById('planRows').insertAdjacentHTML('beforeend', planRowHtml({tooth:'',service:'',price:0,qty:1,status:'planned'})); recalcPlanTotal(); }
function collectPlanItems(){
  return [...document.querySelectorAll('#planRows [data-row]')].map(r=>({
    tooth:r.querySelector('.pl-tooth').value.trim(), service:r.querySelector('.pl-service').value.trim(),
    price:Number(r.querySelector('.pl-price').value||0), qty:Number(r.querySelector('.pl-qty').value||1),
    status:r.querySelector('.pl-status').value, note:''
  })).filter(x=>x.service || x.price>0);
}
function recalcPlanTotal(){
  const total = collectPlanItems().reduce((s,x)=>s+x.price*x.qty,0);
  const el=document.getElementById('planTotal'); if(el) el.textContent=fmtMoney(total);
}
async function savePlan(id){
  const body={ patient_id:val('plPatient'), doctor_id:val('plDoctor')||null, title:val('plTitle'), status:val('plStatus'), items:collectPlanItems() };
  if(!body.patient_id){ toast('Выберите пациента',true); return; }
  try{
    if(id) await api(`/api/plans/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/plans',{method:'POST',body:JSON.stringify(body)});
    closeModal(); toast('План сохранен'); render();
  }catch(e){ toast(e.message,true); }
}
async function deletePlan(id, patientId){
  if(!confirm('Удалить план лечения?')) return;
  try{ await api(`/api/plans/${id}`,{method:'DELETE'}); closeModal(); toast('План удален'); render(); }
  catch(e){ toast(e.message,true); }
}
/* ---------- Files ---------- */
function selectFileTooth(tooth){
  const t = tooth || '';
  state.selectedFileTooth = (state.selectedFileTooth === t) ? '' : t;
  render();
}
async function uploadPatientFile(patientId, input){
  const file = input.files && input.files[0];
  if(!file) return;
  const fd = new FormData();
  fd.append('patient_id', patientId);
  if (state.selectedFileTooth) fd.append('tooth', state.selectedFileTooth);
  fd.append('file', file);
  try{
    await apiForm('/api/files/upload', fd);
    toast('Файл загружен');
    render();
  }catch(e){ toast(e.message,true); }
  input.value='';
}
async function editFileCaption(id, current=''){
  const caption = prompt('Подпись к фото:', current || '');
  if (caption === null) return;
  try{
    await api(`/api/files/${id}`, {method:'PUT', body: JSON.stringify({caption: caption.trim()})});
    toast('Подпись сохранена');
    render();
  }catch(e){ toast(e.message,true); }
}
async function deleteFile(id, patientId){
  if(!confirm('Удалить файл?')) return;
  try{ await api(`/api/files/${id}`,{method:'DELETE'}); toast('Файл удален'); render(); }
  catch(e){ toast(e.message,true); }
}

/* ---------- Payments ---------- */
async function renderPayments(c){
  setHeader('Оплаты и касса','Поступления оплат и долги пациентов');
  const [payR, patsR] = await Promise.all([api('/api/payments'), api('/api/patients')]);
  const pays = payR.items||[];
  const patients = patsR.items||[];
  const debts = patients.filter(p=>Number(p.debt)>0).sort((a,b)=>b.debt-a.debt);
  const totalToday = pays.filter(p=>p.date===todayStr()).reduce((s,p)=>s+Number(p.amount||0),0);
  const totalMonth = pays.filter(p=>(p.date||'').slice(0,7)===todayStr().slice(0,7)).reduce((s,p)=>s+Number(p.amount||0),0);
  c.innerHTML = `
    <div class="grid4">
      <div class="card stat"><div class="label">Оплат сегодня</div><div class="value">${fmtMoney(totalToday)}</div><div class="delta">${todayStr()}</div></div>
      <div class="card stat"><div class="label">Оплат за месяц</div><div class="value">${fmtMoney(totalMonth)}</div><div class="delta">текущий месяц</div></div>
      <div class="card stat"><div class="label">Должников</div><div class="value">${debts.length}</div><div class="delta">пациентов с долгом</div></div>
      <div class="card stat"><div class="label">Сумма долгов</div><div class="value" style="color:#c44">${fmtMoney(debts.reduce((s,p)=>s+Number(p.debt||0),0))}</div><div class="delta">к оплате</div></div>
    </div>
    <div class="grid2e">
      <div class="panel">
        <div class="panel-h"><h3>Последние оплаты</h3><button class="btn small" onclick="openPaymentModal()">+ Принять оплату</button></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Дата</th><th>Пациент</th><th>Сумма</th><th>Способ</th><th></th></tr></thead>
          <tbody>${pays.length?pays.slice(0,50).map(pay=>`
            <tr>
              <td>${fmtDate(pay.date)}</td>
              <td><span class="link" onclick="openPatient('${pay.patient_id}')">${esc(pay.patient_name||'')}</span></td>
              <td><b>${fmtMoney(pay.amount)}</b></td>
              <td>${esc(methodLabel(pay.method))}</td>
              <td>${isManager()?`<span class="link" style="color:#c44" onclick="deletePayment('${pay.id}')">×</span>`:''}</td>
            </tr>`).join(''):`<tr><td colspan="5" class="empty">Оплат пока нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Долги пациентов</h3></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Пациент</th><th>Начислено</th><th>Оплачено</th><th>Долг</th></tr></thead>
          <tbody>${debts.length?debts.map(p=>`
            <tr>
              <td><span class="link" onclick="openPatient('${p.id}')">${esc(fullName(p))}</span><div class="muted small">${esc(p.phone||'')}</div></td>
              <td>${fmtMoney(p.total)}</td>
              <td>${fmtMoney(p.paid)}</td>
              <td style="color:#c44;font-weight:700">${fmtMoney(p.debt)}</td>
            </tr>`).join(''):`<tr><td colspan="4" class="empty">Долгов нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
    </div>`;
}
function methodLabel(m){ return {cash:'Наличные',card:'Карта',transfer:'Перевод'}[m]||m||'—'; }
async function openPaymentModal(pref={}){
  if(!state.patients.length) await loadPatients();
  const patientOpts = state.patients.map(p=>`<option value="${p.id}" ${p.id===pref.patient_id?'selected':''}>${esc(fullName(p))}</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>Принять оплату</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field"><label>Пациент</label><select id="payPatient"><option value="">— выбрать —</option>${patientOpts}</select></div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Дата</label><input type="date" id="payDate" value="${todayStr()}"></div>
        <div class="field"><label>Сумма (₽)</label><input type="number" id="payAmount" min="0" step="1"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Способ оплаты</label><select id="payMethod"><option value="cash">Наличные</option><option value="card">Карта</option><option value="transfer">Перевод</option></select></div>
        <div class="field"><label>Комментарий</label><input id="payNote" placeholder="За лечение..."></div>
      </div>
    </div>
    <div class="modal-f">
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="savePayment()">Сохранить</button>
    </div>`, true);
}
async function savePayment(){
  const body={patient_id:val('payPatient'), date:val('payDate'), amount:Number(val('payAmount')||0), method:val('payMethod'), note:val('payNote')};
  if(!body.patient_id||!(body.amount>0)){ toast('Выберите пациента и укажите сумму',true); return; }
  try{ await api('/api/payments',{method:'POST',body:JSON.stringify(body)}); closeModal(); toast('Оплата сохранена'); await loadPatients(); render(); }
  catch(e){ toast(e.message,true); }
}
async function deletePayment(id){
  if(!confirm('Удалить оплату?')) return;
  try{ await api(`/api/payments/${id}`,{method:'DELETE'}); toast('Оплата удалена'); await loadPatients(); render(); }
  catch(e){ toast(e.message,true); }
}
/* ---------- Reports ---------- */
async function renderReports(c){
  setHeader('Отчеты','Выручка, загрузка врачей, долги');
  if(!state.doctors.length) await loadBase();
  const params = new URLSearchParams({from:state.reportFrom, to:state.reportTo});
  if(state.reportDoctor) params.set('doctor_id', state.reportDoctor);
  const r = await api(`/api/reports/summary?${params.toString()}`);
  state.report = r;
  const maxRev = Math.max(1, ...(r.byDoctor||[]).map(x=>Number(x.revenue||0)));
  const maxDay = Math.max(1, ...(r.byDay||[]).map(x=>Number(x.revenue||0)));

  c.innerHTML = `
    <div class="panel" style="margin-bottom:18px"><div class="panel-b">
      <div class="inline-form">
        <div class="field"><label>Период с</label><input type="date" id="rFrom" value="${esc(state.reportFrom)}"></div>
        <div class="field"><label>по</label><input type="date" id="rTo" value="${esc(state.reportTo)}"></div>
        <div class="field"><label>Врач</label><select id="rDoc"><option value="">Все врачи</option>${state.users.filter(u=>u.role==='doctor').map(d=>`<option value="${d.id}" ${state.reportDoctor===d.id?'selected':''}>${esc(d.name)}</option>`).join('')}</select></div>
        <div class="field"><label>&nbsp;</label><button class="btn" onclick="applyReportFilters()">Показать</button></div>
      </div>
      <div class="grid4" style="margin-top:16px;margin-bottom:0">
        <div class="kpi"><div class="k-label">Выручка (визиты)</div><div class="k-val">${fmtMoney(r.revenue?.total||0)}</div><div class="k-sub">${r.revenue?.count||0} визитов</div></div>
        <div class="kpi"><div class="k-label">Оплаты</div><div class="k-val">${fmtMoney(r.payments?.total||0)}</div><div class="k-sub">${r.payments?.count||0} платежей</div></div>
        <div class="kpi"><div class="k-label">Записи</div><div class="k-val">${r.appts?.total||0}</div><div class="k-sub">завершено: ${r.appts?.done||0}, отменено: ${r.appts?.canceled||0}</div></div>
        <div class="kpi"><div class="k-label">Средний чек</div><div class="k-val">${fmtMoney((r.revenue?.count? (r.revenue.total/r.revenue.count):0))}</div><div class="k-sub">за период</div></div>
      </div>
    </div></div>

    <div class="grid2e">
      <div class="panel">
        <div class="panel-h"><h3>Выручка по врачам</h3></div>
        <div class="panel-b">
          ${(r.byDoctor||[]).length ? (r.byDoctor||[]).map(x=>`
            <div class="bar-row">
              <div class="bar-label">${esc((x.doctor_name||'').split(' ').slice(0,2).join(' '))}</div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, Number(x.revenue)/maxRev*100)}%">${x.visits}</div></div>
              <div class="bar-val">${fmtMoney(x.revenue)}</div>
            </div>`).join('') : '<div class="empty">Нет данных</div>'}
          <div class="muted small" style="margin-top:8px">Число в столбце — количество визитов.</div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Выручка по дням</h3></div>
        <div class="panel-b">
          ${(r.byDay||[]).length ? (r.byDay||[]).slice(-14).map(x=>`
            <div class="bar-row">
              <div class="bar-label" style="width:80px">${esc(fmtDate(x.date).slice(0,5))}</div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, Number(x.revenue)/maxDay*100)}%"></div></div>
              <div class="bar-val">${fmtMoney(x.revenue)}</div>
            </div>`).join('') : '<div class="empty">Нет данных</div>'}
        </div>
      </div>
    </div>

    <div class="grid2e" style="margin-top:18px">
      <div class="panel">
        <div class="panel-h"><h3>Долги пациентов</h3></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Пациент</th><th>Телефон</th><th>Долг</th></tr></thead>
          <tbody>${(r.debts||[]).length ? (r.debts||[]).slice(0,15).map(d=>`
            <tr><td><span class="link" onclick="openPatient('${d.id}')">${esc(d.name)}</span></td><td>${esc(d.phone||'—')}</td><td style="color:#c44;font-weight:700">${fmtMoney(d.debt)}</td></tr>`).join('') : `<tr><td colspan="3" class="empty">Долгов нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Источники обращений</h3></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Источник</th><th>Пациентов</th></tr></thead>
          <tbody>${(r.sources||[]).length ? (r.sources||[]).map(s=>`<tr><td>${esc(s.name)}</td><td><b>${s.count}</b></td></tr>`).join('') : `<tr><td colspan="2" class="empty">Нет данных</td></tr>`}
          </tbody></table>
        </div>
      </div>
    </div>`;
}
function applyReportFilters(){
  state.reportFrom = val('rFrom') || state.reportFrom;
  state.reportTo = val('rTo') || state.reportTo;
  state.reportDoctor = val('rDoc');
  render();
}
/* ---------- Materials / Warehouse ---------- */
async function renderMaterials(c){
  setHeader('Склад / Материалы','Учет материалов и движений');
  const [mR, mvR] = await Promise.all([api('/api/materials'), api('/api/material-moves')]);
  const mats = mR.items||[];
  const moves = (mvR.items||[]).slice(0,50);
  const low = mats.filter(m=>Number(m.stock) <= Number(m.min_stock));
  c.innerHTML = `
    <div class="grid4">
      <div class="card stat"><div class="label">Позиций на складе</div><div class="value">${mats.length}</div><div class="delta">номенклатур</div></div>
      <div class="card stat"><div class="label">Низкий остаток</div><div class="value" style="color:${low.length?'#c44':'#2eaa68'}">${low.length}</div><div class="delta">требуют пополнения</div></div>
      <div class="card stat"><div class="label">Стоимость остатков</div><div class="value" style="font-size:24px">${fmtMoney(mats.reduce((s,m)=>s+Number(m.stock||0)*Number(m.price||0),0))}</div><div class="delta">по учетной цене</div></div>
      <div class="card stat"><div class="label">Движений</div><div class="value">${moves.length}</div><div class="delta">последние записи</div></div>
    </div>
    <div class="grid2e">
      <div class="panel">
        <div class="panel-h"><h3>Материалы</h3>${isManager()?`<button class="btn small" onclick="openMaterialModal()">+ Материал</button>`:''}</div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Название</th><th>Остаток</th><th>Мин.</th><th>Цена</th><th></th></tr></thead>
          <tbody>${mats.length?mats.map(m=>`
            <tr>
              <td><b>${esc(m.name)}</b><div class="muted small">${esc(m.unit||'')}</div></td>
              <td style="${Number(m.stock)<=Number(m.min_stock)?'color:#c44;font-weight:700':''}">${Number(m.stock)}</td>
              <td>${Number(m.min_stock)}</td>
              <td>${fmtMoney(m.price)}</td>
              <td>${isManager()?`<span class="link" onclick="openMaterialModal('${m.id}')">ред.</span> · <span class="link" onclick="openMoveModal('${m.id}')">движение</span>`:''}</td>
            </tr>`).join(''):`<tr><td colspan="5" class="empty">Материалов нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Движения</h3>${isManager()?`<button class="btn ghost small" onclick="openMoveModal()">+ Движение</button>`:''}</div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Дата</th><th>Материал</th><th>Тип</th><th>Кол-во</th><th>Примечание</th></tr></thead>
          <tbody>${moves.length?moves.map(mv=>`
            <tr>
              <td>${fmtDate(mv.date)}</td>
              <td>${esc(mv.material_name)}</td>
              <td>${mv.kind==='in'?'<span class="badge b-done">Приход</span>':'<span class="badge b-cancel">Расход</span>'}</td>
              <td>${Number(mv.qty)} ${esc(mv.unit||'')}</td>
              <td class="muted small">${esc(mv.note||'')}</td>
            </tr>`).join(''):`<tr><td colspan="5" class="empty">Движений нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
    </div>`;
}
async function openMaterialModal(id){
  let m={name:'',unit:'шт',stock:0,min_stock:0,price:0};
  if(id){ const r=await api('/api/materials'); m=(r.items||[]).find(x=>x.id===id)||m; m.id=id; }
  showModal(`
    <div class="modal-h"><h3>${id?'Материал':'Новый материал'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field"><label>Название</label><input id="mName" value="${esc(m.name||'')}"></div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Ед. изм.</label><input id="mUnit" value="${esc(m.unit||'шт')}"></div>
        <div class="field"><label>Цена (₽)</label><input id="mPrice" type="number" min="0" step="1" value="${Number(m.price||0)}"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Остаток</label><input id="mStock" type="number" step="1" value="${Number(m.stock||0)}"></div>
        <div class="field"><label>Мин. остаток</label><input id="mMin" type="number" min="0" step="1" value="${Number(m.min_stock||0)}"></div>
      </div>
    </div>
    <div class="modal-f">
      ${id?`<button class="btn danger small" style="margin-right:auto" onclick="deleteMaterial('${id}')">Удалить</button>`:''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveMaterial('${id||''}')">Сохранить</button>
    </div>`, true);
}
async function saveMaterial(id){
  const body={name:val('mName'),unit:val('mUnit'),price:Number(val('mPrice')||0),stock:Number(val('mStock')||0),min_stock:Number(val('mMin')||0)};
  if(!body.name){ toast('Укажите название',true); return; }
  try{
    if(id) await api(`/api/materials/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/materials',{method:'POST',body:JSON.stringify(body)});
    closeModal(); toast('Материал сохранен'); render();
  }catch(e){ toast(e.message,true); }
}
async function deleteMaterial(id){
  if(!confirm('Удалить материал?')) return;
  try{ await api(`/api/materials/${id}`,{method:'DELETE'}); closeModal(); toast('Удалено'); render(); }catch(e){ toast(e.message,true); }
}
async function openMoveModal(materialId){
  const r=await api('/api/materials'); const mats=r.items||[];
  const opts=mats.map(m=>`<option value="${m.id}" ${m.id===materialId?'selected':''}>${esc(m.name)} (остаток ${Number(m.stock)})</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>Движение материала</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field"><label>Материал</label><select id="mvMat">${opts}</select></div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Тип</label><select id="mvKind"><option value="in">Приход</option><option value="out">Расход</option></select></div>
        <div class="field"><label>Дата</label><input type="date" id="mvDate" value="${todayStr()}"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Количество</label><input id="mvQty" type="number" min="1" step="1" value="1"></div>
        <div class="field"><label>Сумма (₽)</label><input id="mvCost" type="number" min="0" step="1" value="0"></div>
      </div>
      <div class="field" style="margin-top:12px"><label>Примечание</label><input id="mvNote" placeholder="Поставка / расход на прием..."></div>
    </div>
    <div class="modal-f">
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveMove()">Сохранить</button>
    </div>`, true);
}
async function saveMove(){
  const body={material_id:val('mvMat'), kind:val('mvKind'), date:val('mvDate'), qty:Number(val('mvQty')||0), cost:Number(val('mvCost')||0), note:val('mvNote')};
  if(!body.material_id||!(body.qty>0)){ toast('Выберите материал и количество',true); return; }
  try{ await api('/api/material-moves',{method:'POST',body:JSON.stringify(body)}); closeModal(); toast('Движение сохранено'); render(); }
  catch(e){ toast(e.message,true); }
}
/* ---------- Lab orders ---------- */
async function renderLab(c){
  setHeader('Лаборатория','Заказ-наряды в зуботехническую лабораторию');
  if(!state.patients.length) await loadPatients();
  const r = await api('/api/lab-orders');
  const items = r.items||[];
  const active = items.filter(x=>['sent','inwork','ready'].includes(x.status)).length;
  c.innerHTML = `
    <div class="grid4">
      <div class="card stat"><div class="label">Всего заказов</div><div class="value">${items.length}</div><div class="delta">в базе</div></div>
      <div class="card stat"><div class="label">В работе</div><div class="value">${active}</div><div class="delta">ожидают выполнения/сдачи</div></div>
      <div class="card stat"><div class="label">Готово к сдаче</div><div class="value">${items.filter(x=>x.status==='ready').length}</div><div class="delta">нужно уведомить пациента</div></div>
      <div class="card stat"><div class="label">Сумма (активные)</div><div class="value" style="font-size:24px">${fmtMoney(items.filter(x=>x.status!=='cancel'&&x.status!=='fitted').reduce((s,x)=>s+Number(x.price||0),0))}</div><div class="delta">в работе</div></div>
    </div>
    <div class="panel">
      <div class="panel-h"><h3>Заказ-наряды</h3><button class="btn small" onclick="openLabModal()">+ Новый заказ</button></div>
      <div class="panel-b" style="padding:0">
        <table><thead><tr><th>Дата отправки</th><th>Пациент</th><th>Врач</th><th>Лаборатория</th><th>Изделие</th><th>Срок</th><th>Цена</th><th>Статус</th><th></th></tr></thead>
        <tbody>${items.length?items.map(x=>`
          <tr>
            <td>${fmtDate(x.sent_date)}</td>
            <td><span class="link" onclick="openPatient('${x.patient_id}')">${esc(x.patient_name||'')}</span></td>
            <td>${esc(x.doctor_name||'—')}</td>
            <td>${esc(x.lab_name||'—')}</td>
            <td>${esc(x.item||'—')}</td>
            <td>${fmtDate(x.due_date)}</td>
            <td>${fmtMoney(x.price)}</td>
            <td>${badge(x.status)}</td>
            <td><span class="link" onclick='openLabModal(${JSON.stringify(x).replace(/'/g,"&#39;")})'>ред.</span></td>
          </tr>`).join(''):`<tr><td colspan="9" class="empty">Заказов нет</td></tr>`}
        </tbody></table>
      </div>
    </div>`;
}
function openLabModal(item){
  const x = item && item.id ? item : {patient_id:'',doctor_id:'',lab_name:'',item:'',status:'sent',sent_date:todayStr(),due_date:'',price:0,note:''};
  const patientOpts = state.patients.map(p=>`<option value="${p.id}" ${p.id===x.patient_id?'selected':''}>${esc(fullName(p))}</option>`).join('');
  const doctorOpts = `<option value="">—</option>` + state.users.filter(u=>u.role==='doctor').map(d=>`<option value="${d.id}" ${d.id===x.doctor_id?'selected':''}>${esc(d.name)}</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>${x.id?'Заказ-наряд':'Новый заказ-наряд'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field-row">
        <div class="field"><label>Пациент</label><select id="labPatient"><option value="">— выбрать —</option>${patientOpts}</select></div>
        <div class="field"><label>Врач</label><select id="labDoctor">${doctorOpts}</select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Лаборатория</label><input id="labName" value="${esc(x.lab_name||'')}"></div>
        <div class="field"><label>Изделие / работа</label><input id="labItem" value="${esc(x.item||'')}"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Дата отправки</label><input type="date" id="labSent" value="${esc(x.sent_date||'')}"></div>
        <div class="field"><label>Срок готовности</label><input type="date" id="labDue" value="${esc(x.due_date||'')}"></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Цена (₽)</label><input type="number" id="labPrice" min="0" step="1" value="${Number(x.price||0)}"></div>
        <div class="field"><label>Статус</label><select id="labStatus">
          <option value="sent" ${x.status==='sent'?'selected':''}>Отправлено</option>
          <option value="inwork" ${x.status==='inwork'?'selected':''}>В работе</option>
          <option value="ready" ${x.status==='ready'?'selected':''}>Готово</option>
          <option value="fitted" ${x.status==='fitted'?'selected':''}>Сдано пациенту</option>
          <option value="cancel" ${x.status==='cancel'?'selected':''}>Отменено</option>
        </select></div>
      </div>
      <div class="field" style="margin-top:12px"><label>Примечание</label><textarea id="labNote">${esc(x.note||'')}</textarea></div>
    </div>
    <div class="modal-f">
      ${x.id?`<button class="btn danger small" style="margin-right:auto" onclick="deleteLab('${x.id}')">Удалить</button>`:''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveLab('${x.id||''}')">Сохранить</button>
    </div>`);
}
async function saveLab(id){
  const body={patient_id:val('labPatient'),doctor_id:val('labDoctor')||null,lab_name:val('labName'),item:val('labItem'),status:val('labStatus'),sent_date:val('labSent'),due_date:val('labDue'),price:Number(val('labPrice')||0),note:val('labNote')};
  if(!body.patient_id){ toast('Выберите пациента',true); return; }
  try{
    if(id) await api(`/api/lab-orders/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/lab-orders',{method:'POST',body:JSON.stringify(body)});
    closeModal(); toast('Заказ сохранен'); render();
  }catch(e){ toast(e.message,true); }
}
async function deleteLab(id){ if(!confirm('Удалить заказ?')) return; try{ await api(`/api/lab-orders/${id}`,{method:'DELETE'}); closeModal(); toast('Удалено'); render(); }catch(e){ toast(e.message,true);} }
/* ---------- Payroll ---------- */
async function renderPayroll(c){
  if(!isManager()){ c.innerHTML='<div class="panel"><div class="empty">Доступно только владельцу/администратору</div></div>'; return; }
  setHeader('Зарплата','Расчет зарплаты врачей по выполненным работам');
  const period = state.payrollPeriod || todayStr().slice(0,7);
  state.payrollPeriod = period;
  const [calcR, prR] = await Promise.all([api(`/api/payrolls/calc?period=${encodeURIComponent(period)}`), api('/api/payrolls')]);
  const calc = calcR.items||[];
  const payrolls = (prR.items||[]).filter(p=>p.period===period);
  c.innerHTML = `
    <div class="panel" style="margin-bottom:18px"><div class="panel-b">
      <div class="inline-form">
        <div class="field"><label>Период (месяц)</label><input type="month" id="prPeriod" value="${esc(period)}"></div>
        <div class="field"><label>&nbsp;</label><button class="btn" onclick="state.payrollPeriod=val('prPeriod');render()">Показать</button></div>
      </div>
      <div class="muted small" style="margin-top:10px">Расчет основан на сумме визитов (начислено) за выбранный месяц. Процент и бонус можно задать перед сохранением.</div>
    </div></div>
    <div class="grid2e">
      <div class="panel">
        <div class="panel-h"><h3>Расчет за ${esc(period)}</h3></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Врач</th><th>Выручка</th><th>%</th><th>Бонус</th><th>Итого</th><th></th></tr></thead>
          <tbody>${calc.length?calc.map(row=>{
            const existing = payrolls.find(p=>p.doctor_id===row.doctor_id);
            return `<tr>
              <td>${esc(row.doctor_name)}</td>
              <td>${fmtMoney(row.amount_base)}</td>
              <td><input type="number" min="0" max="100" step="1" value="${existing?existing.percent:30}" style="width:72px" id="prPct_${row.doctor_id}" oninput="recalcPrRow('${row.doctor_id}', ${Number(row.amount_base)})"></td>
              <td><input type="number" min="0" step="100" value="${existing?existing.bonus:0}" style="width:90px" id="prBonus_${row.doctor_id}" oninput="recalcPrRow('${row.doctor_id}', ${Number(row.amount_base)})"></td>
              <td><b id="prTotal_${row.doctor_id}">${fmtMoney(existing?existing.total:(row.amount_base*0.3))}</b></td>
              <td><button class="btn small ghost" onclick="savePayrollRow('${row.doctor_id}', ${Number(row.amount_base)}, '${period}')">${existing?'Обновить':'Сохранить'}</button></td>
            </tr>`;
          }).join(''):`<tr><td colspan="6" class="empty">Нет врачей</td></tr>`}
          </tbody></table>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Сохраненные начисления</h3></div>
        <div class="panel-b" style="padding:0">
          <table><thead><tr><th>Период</th><th>Врач</th><th>База</th><th>Итого</th><th></th></tr></thead>
          <tbody>${(await api('/api/payrolls')).items.slice(0,30).map(p=>`
            <tr>
              <td>${esc(p.period)}</td><td>${esc(p.doctor_name)}</td><td>${fmtMoney(p.amount_base)} × ${Number(p.percent)}% + ${fmtMoney(p.bonus)}</td>
              <td><b>${fmtMoney(p.total)}</b></td>
              <td><span class="link" style="color:#c44" onclick="deletePayroll('${p.id}')">×</span></td>
            </tr>`).join('') || `<tr><td colspan="5" class="empty">Начислений нет</td></tr>`}
          </tbody></table>
        </div>
      </div>
    </div>`;
}
function recalcPrRow(docId, base){
  const pct = Number(val('prPct_'+docId)||0);
  const bonus = Number(val('prBonus_'+docId)||0);
  const el = document.getElementById('prTotal_'+docId);
  if(el) el.textContent = fmtMoney(base*pct/100 + bonus);
}
async function savePayrollRow(doctorId, amountBase, period){
  const percent = Number(val('prPct_'+doctorId)||0);
  const bonus = Number(val('prBonus_'+doctorId)||0);
  try{
    await api('/api/payrolls',{method:'POST',body:JSON.stringify({doctor_id:doctorId, period, amount_base:amountBase, percent, bonus, note:''})});
    toast('Начисление сохранено'); render();
  }catch(e){ toast(e.message,true); }
}
async function deletePayroll(id){ if(!confirm('Удалить начисление?')) return; try{ await api(`/api/payrolls/${id}`,{method:'DELETE'}); toast('Удалено'); render(); }catch(e){ toast(e.message,true);} }

/* ---------- Tasks / CRM ---------- */
async function renderTasks(c){
  setHeader('CRM / Задачи','Задачи, напоминания и контроль обращений');
  if(!state.patients.length) await loadPatients();
  const statusFilter = state.taskStatus || 'open';
  const r = await api(`/api/tasks${statusFilter?`?status=${encodeURIComponent(statusFilter)}`:''}`);
  const items = r.items||[];
  // also get all for counts
  const allR = await api('/api/tasks');
  const all = allR.items||[];
  const open = all.filter(t=>t.status==='open').length;
  const done = all.filter(t=>t.status==='done').length;
  c.innerHTML = `
    <div class="grid4">
      <div class="card stat"><div class="label">Открытых задач</div><div class="value">${open}</div><div class="delta">требуют внимания</div></div>
      <div class="card stat"><div class="label">Выполнено</div><div class="value">${done}</div><div class="delta">всего</div></div>
      <div class="card stat"><div class="label">Всего задач</div><div class="value">${all.length}</div><div class="delta">в системе</div></div>
      <div class="card stat"><div class="label">Просрочено</div><div class="value" style="color:#c44">${all.filter(t=>t.status==='open' && t.due_date && t.due_date < todayStr()).length}</div><div class="delta">открытые с прошлым сроком</div></div>
    </div>
    <div class="panel">
      <div class="panel-h">
        <h3>Задачи</h3>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <select onchange="state.taskStatus=this.value;render()">
            <option value="open" ${statusFilter==='open'?'selected':''}>Открытые</option>
            <option value="done" ${statusFilter==='done'?'selected':''}>Выполненные</option>
            <option value="cancel" ${statusFilter==='cancel'?'selected':''}>Отмененные</option>
            <option value="" ${statusFilter===''?'selected':''}>Все</option>
          </select>
          <button class="btn small" onclick="openTaskModal()">+ Задача</button>
        </div>
      </div>
      <div class="panel-b" style="padding:0">
        <table><thead><tr><th>Срок</th><th>Задача</th><th>Пациент</th><th>Ответственный</th><th>Статус</th><th></th></tr></thead>
        <tbody>${items.length?items.map(t=>{
          const overdue = t.status==='open' && t.due_date && t.due_date < todayStr();
          return `<tr>
            <td style="${overdue?'color:#c44;font-weight:700':''}">${fmtDate(t.due_date)||'—'}${overdue?' <span class="badge b-cancel">просрочено</span>':''}</td>
            <td><b>${esc(t.title)}</b>${t.kind==='recall_6m'?` <span class="badge b-wait">авто</span>`:''}${t.note?`<div class="muted small">${esc(t.note)}</div>`:''}</td>
            <td>${t.patient_name?`<span class="link" onclick="openPatient('${t.patient_id}')">${esc(t.patient_name)}</span>`:'—'}</td>
            <td>${esc(t.assignee_name||'—')}</td>
            <td>${badge(t.status)}</td>
            <td><span class="link" onclick='openTaskModal(${JSON.stringify(t).replace(/'/g,"&#39;")})'>ред.</span>${t.status==='open'?` · <span class="link" onclick="markTaskDone('${t.id}')">готово</span>`:''}</td>
          </tr>`;
        }).join(''):`<tr><td colspan="6" class="empty">Задач нет</td></tr>`}
        </tbody></table>
      </div>
    </div>`;
}
function openTaskModal(task){
  const t = task && task.id ? task : {patient_id:'',assignee_id:state.user?.id||'',title:'',due_date:todayStr(),status:'open',note:''};
  const patientOpts = `<option value="">— не привязан —</option>` + state.patients.map(p=>`<option value="${p.id}" ${p.id===t.patient_id?'selected':''}>${esc(fullName(p))}</option>`).join('');
  const userOpts = `<option value="">— не назначен —</option>` + state.users.filter(u=>u.active).map(u=>`<option value="${u.id}" ${u.id===t.assignee_id?'selected':''}>${esc(u.name)} (${esc(roleLabel(u.role))})</option>`).join('');
  showModal(`
    <div class="modal-h"><h3>${t.id?'Задача':'Новая задача'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field"><label>Задача</label><input id="tTitle" value="${esc(t.title||'')}" placeholder="Позвонить пациенту..."></div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Срок</label><input type="date" id="tDue" value="${esc(t.due_date||'')}"></div>
        <div class="field"><label>Статус</label><select id="tStatus"><option value="open" ${t.status==='open'?'selected':''}>Открыта</option><option value="done" ${t.status==='done'?'selected':''}>Выполнена</option><option value="cancel" ${t.status==='cancel'?'selected':''}>Отменена</option></select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Пациент</label><select id="tPatient">${patientOpts}</select></div>
        <div class="field"><label>Ответственный</label><select id="tAssignee">${userOpts}</select></div>
      </div>
      <div class="field" style="margin-top:12px"><label>Примечание</label><textarea id="tNote">${esc(t.note||'')}</textarea></div>
    </div>
    <div class="modal-f">
      ${t.id?`<button class="btn danger small" style="margin-right:auto" onclick="deleteTask('${t.id}')">Удалить</button>`:''}
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveTask('${t.id||''}')">Сохранить</button>
    </div>`);
}
async function saveTask(id){
  const body={title:val('tTitle'), due_date:val('tDue'), status:val('tStatus'), patient_id:val('tPatient')||null, assignee_id:val('tAssignee')||null, note:val('tNote')};
  if(!body.title.trim()){ toast('Укажите название задачи',true); return; }
  try{
    if(id) await api(`/api/tasks/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/tasks',{method:'POST',body:JSON.stringify(body)});
    closeModal(); toast('Задача сохранена'); render();
  }catch(e){ toast(e.message,true); }
}
async function markTaskDone(id){
  try{ const r=await api('/api/tasks'); const t=(r.items||[]).find(x=>x.id===id); if(!t) return; await api(`/api/tasks/${id}`,{method:'PUT',body:JSON.stringify({...t,status:'done'})}); toast('Задача выполнена'); render(); }
  catch(e){ toast(e.message,true); }
}
async function deleteTask(id){ if(!confirm('Удалить задачу?')) return; try{ await api(`/api/tasks/${id}`,{method:'DELETE'}); closeModal(); toast('Удалено'); render(); }catch(e){ toast(e.message,true);} }
/* ---------- Marketing ---------- */
async function renderMarketing(c){
  setHeader('Маркетинг','Источники обращений и базовая аналитика');
  const [srcR, repR] = await Promise.all([api('/api/sources'), api(`/api/reports/summary?from=${monthStart()}&to=${todayStr()}`)]);
  const sources = srcR.items||[];
  const stats = repR.sources||[];
  const max = Math.max(1, ...stats.map(s=>Number(s.count||0)));
  c.innerHTML = `
    <div class="grid2e">
      <div class="panel">
        <div class="panel-h"><h3>Источники обращений</h3></div>
        <div class="panel-b">
          <div class="inline-form" style="margin-bottom:14px">
            <div class="field" style="flex:1;min-width:200px"><label>Новый источник</label><input id="srcName" placeholder="Например: Яндекс Карты"></div>
            <div class="field"><label>&nbsp;</label><button class="btn" onclick="addSource()">Добавить</button></div>
          </div>
          <table><thead><tr><th>Название</th><th></th></tr></thead>
          <tbody>${sources.length?sources.map(s=>`<tr><td>${esc(s.name)}</td><td>${isManager()?`<span class="link" style="color:#c44" onclick="deleteSource('${s.id}')">Удалить</span>`:''}</td></tr>`).join(''):`<tr><td colspan="2" class="empty">Источников нет</td></tr>`}</tbody></table>
          <div class="muted small" style="margin-top:12px">Источник указывается в карточке пациента. Это позволяет оценивать, откуда приходят пациенты.</div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-h"><h3>Пациенты по источникам</h3></div>
        <div class="panel-b">
          ${stats.length?stats.map(s=>`
            <div class="bar-row">
              <div class="bar-label">${esc(s.name)}</div>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.max(8, Number(s.count)/max*100)}%">${s.count}</div></div>
              <div class="bar-val">${s.count} чел.</div>
            </div>`).join(''):'<div class="empty">Нет данных</div>'}
        </div>
      </div>
    </div>`;
}
async function addSource(){
  const name = val('srcName').trim();
  if(!name){ toast('Введите название',true); return; }
  try{ await api('/api/sources',{method:'POST',body:JSON.stringify({name})}); toast('Источник добавлен'); await loadBase(); render(); }
  catch(e){ toast(e.message,true); }
}
async function deleteSource(id){
  if(!confirm('Удалить источник?')) return;
  try{ await api(`/api/sources/${id}`,{method:'DELETE'}); toast('Удалено'); await loadBase(); render(); }
  catch(e){ toast(e.message,true); }
}

/* ---------- Users / Staff ---------- */
async function renderUsers(c){
  if(!isManager()){ c.innerHTML='<div class="panel"><div class="empty">Доступно только владельцу/администратору</div></div>'; return; }
  setHeader('Сотрудники','Управление пользователями и ролями');
  const r = await api('/api/users');
  const users = r.items||[];
  c.innerHTML = `
    <div class="panel">
      <div class="panel-h"><h3>Сотрудники</h3><button class="btn small" onclick="openUserModal()">+ Сотрудник</button></div>
      <div class="panel-b" style="padding:0">
        <table><thead><tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Статус</th><th></th></tr></thead>
        <tbody>${users.map(u=>`
          <tr>
            <td><b>${esc(u.name)}</b></td>
            <td><code>${esc(u.login)}</code></td>
            <td>${esc(roleLabel(u.role))}</td>
            <td>${u.active?'<span class="badge b-done">Активен</span>':'<span class="badge b-cancel">Отключен</span>'}</td>
            <td><span class="link" onclick='openUserModal(${JSON.stringify(u).replace(/'/g,"&#39;")})'>редактировать</span></td>
          </tr>`).join('')}
        </tbody></table>
      </div>
    </div>
    <div class="panel" style="margin-top:18px"><div class="panel-b muted small">
      Роли: <b>Владелец</b> — полный доступ. <b>Администратор</b> — расписание, пациенты, оплаты, склад, задачи, отчеты. <b>Врач</b> — расписание, пациенты, приемы, планы, свои записи.
    </div></div>`;
}
function openUserModal(u){
  const x = u && u.id ? u : {name:'',login:'',role:'doctor',active:1};
  showModal(`
    <div class="modal-h"><h3>${x.id?'Сотрудник':'Новый сотрудник'}</h3><button class="close" onclick="closeModal()">×</button></div>
    <div class="modal-b">
      <div class="field"><label>Имя</label><input id="uName" value="${esc(x.name||'')}"></div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>Логин</label><input id="uLogin" value="${esc(x.login||'')}"></div>
        <div class="field"><label>Роль</label><select id="uRole">
          <option value="owner" ${x.role==='owner'?'selected':''}>Владелец</option>
          <option value="admin" ${x.role==='admin'?'selected':''}>Администратор</option>
          <option value="doctor" ${x.role==='doctor'?'selected':''}>Врач</option>
        </select></div>
      </div>
      <div class="field-row" style="margin-top:12px">
        <div class="field"><label>${x.id?'Новый пароль (если нужно сменить)':'Пароль'}</label><input id="uPass" type="password" placeholder="${x.id?'Оставьте пустым, чтобы не менять':''}"></div>
        <div class="field"><label>Статус</label><select id="uActive"><option value="1" ${x.active?'selected':''}>Активен</option><option value="0" ${!x.active?'selected':''}>Отключен</option></select></div>
      </div>
    </div>
    <div class="modal-f">
      <button class="btn ghost" onclick="closeModal()">Отмена</button>
      <button class="btn" onclick="saveUser('${x.id||''}')">Сохранить</button>
    </div>`, true);
}
async function saveUser(id){
  const body={name:val('uName').trim(), login:val('uLogin').trim(), role:val('uRole'), active:val('uActive')==='1', password:val('uPass')};
  if(!body.name||!body.login){ toast('Имя и логин обязательны',true); return; }
  if(!id && body.password.length < 4){ toast('Пароль минимум 4 символа',true); return; }
  if(!body.password) delete body.password;
  try{
    if(id) await api(`/api/users/${id}`,{method:'PUT',body:JSON.stringify(body)});
    else await api('/api/users',{method:'POST',body:JSON.stringify(body)});
    closeModal(); toast('Сотрудник сохранен'); await loadBase(); render();
  }catch(e){ toast(e.message,true); }
}

/* ---------- Tooth chart ---------- */
const TOOTH_ROWS = {
  upper: [['18','17','16','15','14','13','12','11'], ['21','22','23','24','25','26','27','28']],
  lower: [['48','47','46','45','44','43','42','41'], ['31','32','33','34','35','36','37','38']]
};

const TOOTH_COLORS = [
  {id:'', name:'Интактный', fill:'#FFFFFF', stroke:'#D7DDE2', root:'#F3F5F7'},
  {id:'red', name:'Удалён / отсутствует', fill:'#f28b8b', stroke:'#d85a5a', root:'#f3caca'},
  {id:'blue', name:'Пломба', fill:'#8fc5f3', stroke:'#4f9fe0', root:'#d7eaf9'},
  {id:'green', name:'Здоровый', fill:'#9fdba6', stroke:'#5fb86a', root:'#ddefdf'},
  {id:'yellow', name:'Кариес', fill:'#ffd966', stroke:'#e2b93f', root:'#f7ecc2'},
  {id:'gray', name:'Коронка', fill:'#d6dde3', stroke:'#98a7b3', root:'#e8ecef'},
  {id:'black', name:'Эндо', fill:'#6f7680', stroke:'#3f454c', root:'#b8bdc3'},
  {id:'purple', name:'Имплант', fill:'#d3a3df', stroke:'#ad6fc0', root:'#ead8ee'},
];
function toothColorMeta(id){ return TOOTH_COLORS.find(c=>c.id===id) || TOOTH_COLORS[0]; }

function toothSvg(num, colorId, selected){
  const m = toothColorMeta(colorId);
  const isUpper = ['1','2'].includes(String(num)[0]);
  const n = String(num)[1];
  const isMolar = ['6','7','8'].includes(n);
  const isPremolar = ['4','5'].includes(n);
  const isCanine = n === '3';
  const cw = isMolar ? 34 : isPremolar ? 28 : isCanine ? 24 : 22;
  const ch = isMolar ? 26 : isPremolar ? 28 : isCanine ? 30 : 30;
  const x0 = (44-cw)/2;
  const cx = 22;
  const sel = selected ? 'filter:drop-shadow(0 0 4px rgba(26,166,166,.75));' : '';

  let crownPath, rootPath, detail = '';

  if (isUpper) {
    // Upper teeth: roots UP, crown DOWN
    const crownBottom = 56;
    const crownTop = crownBottom - ch;
    crownPath = isMolar
      ? `M${x0+6},${crownTop} Q${x0+2},${crownTop} ${x0+1},${crownTop+5} L${x0},${crownBottom-10} Q${x0},${crownBottom-2} ${x0+5},${crownBottom} Q${cx},${crownBottom+2} ${x0+cw-5},${crownBottom} Q${x0+cw},${crownBottom-2} ${x0+cw},${crownBottom-10} L${x0+cw-1},${crownTop+5} Q${x0+cw-2},${crownTop} ${x0+cw-6},${crownTop} L${cx+2},${crownTop+1} L${cx-2},${crownTop+1} Z`
      : isPremolar
      ? `M${x0+7},${crownTop} Q${x0+3},${crownTop} ${x0+2},${crownTop+5} L${x0},${crownBottom-10} Q${x0},${crownBottom-2} ${x0+5},${crownBottom} Q${cx},${crownBottom+2} ${x0+cw-5},${crownBottom} Q${x0+cw},${crownBottom-2} ${x0+cw},${crownBottom-10} L${x0+cw-2},${crownTop+5} Q${x0+cw-3},${crownTop} ${x0+cw-7},${crownTop} Q${cx},${crownTop+1} ${x0+7},${crownTop} Z`
      : isCanine
      ? `M${x0+8},${crownTop} Q${x0+4},${crownTop} ${x0+2},${crownTop+5} L${x0},${crownBottom-12} Q${x0+3},${crownBottom-4} ${cx},${crownBottom+1} Q${x0+cw-3},${crownBottom-4} ${x0+cw},${crownBottom-12} L${x0+cw-2},${crownTop+5} Q${x0+cw-4},${crownTop} ${x0+cw-8},${crownTop} Q${cx},${crownTop+1} ${x0+8},${crownTop} Z`
      : `M${x0+6},${crownTop} Q${x0+2},${crownTop} ${x0+1},${crownTop+5} L${x0},${crownBottom-9} Q${x0},${crownBottom-2} ${x0+5},${crownBottom} Q${cx},${crownBottom+1} ${x0+cw-5},${crownBottom} Q${x0+cw},${crownBottom-2} ${x0+cw},${crownBottom-9} L${x0+cw-1},${crownTop+5} Q${x0+cw-2},${crownTop} ${x0+cw-6},${crownTop} Q${cx},${crownTop+1} ${x0+6},${crownTop} Z`;

    if (isMolar) {
      rootPath = `<path d="M${x0+7},${crownTop} C${x0+5},${crownTop-6} ${x0+2},${crownTop-12} ${x0+4},${crownTop-18} L${x0+8},${crownTop-18} C${x0+9},${crownTop-12} ${x0+11},${crownTop-6} ${cx-1},${crownTop} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>
      <path d="M${cx-3},${crownTop-1} C${cx-2},${crownTop-8} ${cx-1},${crownTop-14} ${cx},${crownTop-20} C${cx+1},${crownTop-14} ${cx+2},${crownTop-8} ${cx+3},${crownTop-1} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>
      <path d="M${cx+1},${crownTop} C${x0+cw-11},${crownTop-6} ${x0+cw-9},${crownTop-12} ${x0+cw-8},${crownTop-18} L${x0+cw-4},${crownTop-18} C${x0+cw-2},${crownTop-12} ${x0+cw-5},${crownTop-6} ${x0+cw-7},${crownTop} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>`;
      detail = `<path d="M${cx},${crownTop+7} L${cx},${crownBottom-6}" stroke="${m.stroke}" stroke-width="0.8" opacity=".35"/><path d="M${x0+7},${crownBottom-11} Q${cx},${crownBottom-14} ${x0+cw-7},${crownBottom-11}" stroke="${m.stroke}" stroke-width="0.8" fill="none" opacity=".35"/>`;
    } else if (isPremolar) {
      rootPath = `<path d="M${x0+7},${crownTop} C${x0+6},${crownTop-8} ${x0+5},${crownTop-14} ${cx-1},${crownTop-20} C${cx},${crownTop-15} ${cx},${crownTop-8} ${cx},${crownTop} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>
      <path d="M${cx},${crownTop} C${cx},${crownTop-8} ${cx},${crownTop-15} ${cx+1},${crownTop-20} C${x0+cw-5},${crownTop-14} ${x0+cw-6},${crownTop-8} ${x0+cw-7},${crownTop} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>`;
      detail = `<path d="M${cx},${crownTop+6} L${cx},${crownBottom-5}" stroke="${m.stroke}" stroke-width="0.8" opacity=".35"/>`;
    } else {
      rootPath = `<path d="M${x0+7},${crownTop} C${x0+6},${crownTop-8} ${x0+8},${crownTop-16} ${cx},${crownTop-22} C${x0+cw-8},${crownTop-16} ${x0+cw-6},${crownTop-8} ${x0+cw-7},${crownTop} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>`;
      detail = `<path d="M${cx},${crownTop+6} L${cx},${crownBottom-5}" stroke="${m.stroke}" stroke-width="0.7" opacity=".28"/>`;
    }
  } else {
    // Lower teeth: roots DOWN, crown UP (same root style as upper, mirrored)
    const crownTop = 4;
    const crownBottom = crownTop + ch;
    crownPath = isMolar
      ? `M${x0+6},${crownTop} Q${x0+2},${crownTop} ${x0+1},${crownTop+5} L${x0},${crownBottom-10} Q${x0},${crownBottom-2} ${x0+5},${crownBottom} Q${cx},${crownBottom+2} ${x0+cw-5},${crownBottom} Q${x0+cw},${crownBottom-2} ${x0+cw},${crownBottom-10} L${x0+cw-1},${crownTop+5} Q${x0+cw-2},${crownTop} ${x0+cw-6},${crownTop} L${cx+2},${crownTop+1} L${cx-2},${crownTop+1} Z`
      : isPremolar
      ? `M${x0+7},${crownTop} Q${x0+3},${crownTop} ${x0+2},${crownTop+5} L${x0},${crownBottom-10} Q${x0},${crownBottom-2} ${x0+5},${crownBottom} Q${cx},${crownBottom+2} ${x0+cw-5},${crownBottom} Q${x0+cw},${crownBottom-2} ${x0+cw},${crownBottom-10} L${x0+cw-2},${crownTop+5} Q${x0+cw-3},${crownTop} ${x0+cw-7},${crownTop} Q${cx},${crownTop+1} ${x0+7},${crownTop} Z`
      : isCanine
      ? `M${x0+8},${crownTop} Q${x0+4},${crownTop} ${x0+2},${crownTop+5} L${x0},${crownBottom-12} Q${x0+3},${crownBottom-4} ${cx},${crownBottom+1} Q${x0+cw-3},${crownBottom-4} ${x0+cw},${crownBottom-12} L${x0+cw-2},${crownTop+5} Q${x0+cw-4},${crownTop} ${x0+cw-8},${crownTop} Q${cx},${crownTop+1} ${x0+8},${crownTop} Z`
      : `M${x0+6},${crownTop} Q${x0+2},${crownTop} ${x0+1},${crownTop+5} L${x0},${crownBottom-9} Q${x0},${crownBottom-2} ${x0+5},${crownBottom} Q${cx},${crownBottom+1} ${x0+cw-5},${crownBottom} Q${x0+cw},${crownBottom-2} ${x0+cw},${crownBottom-9} L${x0+cw-1},${crownTop+5} Q${x0+cw-2},${crownTop} ${x0+cw-6},${crownTop} Q${cx},${crownTop+1} ${x0+6},${crownTop} Z`;

    if (isMolar) {
      rootPath = `<path d="M${x0+7},${crownBottom} C${x0+5},${crownBottom+6} ${x0+2},${crownBottom+12} ${x0+4},${crownBottom+18} L${x0+8},${crownBottom+18} C${x0+9},${crownBottom+12} ${x0+11},${crownBottom+6} ${cx-1},${crownBottom} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>
      <path d="M${cx-3},${crownBottom+1} C${cx-2},${crownBottom+8} ${cx-1},${crownBottom+14} ${cx},${crownBottom+20} C${cx+1},${crownBottom+14} ${cx+2},${crownBottom+8} ${cx+3},${crownBottom+1} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>
      <path d="M${cx+1},${crownBottom} C${x0+cw-11},${crownBottom+6} ${x0+cw-9},${crownBottom+12} ${x0+cw-8},${crownBottom+18} L${x0+cw-4},${crownBottom+18} C${x0+cw-2},${crownBottom+12} ${x0+cw-5},${crownBottom+6} ${x0+cw-7},${crownBottom} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>`;
      detail = `<path d="M${cx},${crownTop+6} L${cx},${crownBottom-6}" stroke="${m.stroke}" stroke-width="0.8" opacity=".35"/><path d="M${x0+7},${crownTop+13} Q${cx},${crownTop+16} ${x0+cw-7},${crownTop+13}" stroke="${m.stroke}" stroke-width="0.8" fill="none" opacity=".35"/>`;
    } else if (isPremolar) {
      rootPath = `<path d="M${x0+7},${crownBottom} C${x0+6},${crownBottom+8} ${x0+5},${crownBottom+14} ${cx-1},${crownBottom+20} C${cx},${crownBottom+15} ${cx},${crownBottom+8} ${cx},${crownBottom} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>
      <path d="M${cx},${crownBottom} C${cx},${crownBottom+8} ${cx},${crownBottom+15} ${cx+1},${crownBottom+20} C${x0+cw-5},${crownBottom+14} ${x0+cw-6},${crownBottom+8} ${x0+cw-7},${crownBottom} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>`;
      detail = `<path d="M${cx},${crownTop+6} L${cx},${crownBottom-5}" stroke="${m.stroke}" stroke-width="0.8" opacity=".35"/>`;
    } else {
      rootPath = `<path d="M${x0+7},${crownBottom} C${x0+6},${crownBottom+8} ${x0+8},${crownBottom+16} ${cx},${crownBottom+22} C${x0+cw-8},${crownBottom+16} ${x0+cw-6},${crownBottom+8} ${x0+cw-7},${crownBottom} Z" fill="${m.root}" stroke="${m.stroke}" stroke-width="1.1"/>`;
      detail = `<path d="M${cx},${crownTop+6} L${cx},${crownBottom-5}" stroke="${m.stroke}" stroke-width="0.7" opacity=".28"/>`;
    }
  }

  return `<svg width="44" height="64" viewBox="0 0 44 64" style="display:block;${sel}" aria-hidden="true">
    ${rootPath}
    <path d="${crownPath}" fill="${m.fill}" stroke="${m.stroke}" stroke-width="1.2"/>
    ${detail}
  </svg>`;
}

function renderPatientTeeth(p, notes){
  const byTooth = {};
  for(const n of notes) byTooth[n.tooth] = n;
  const selected = state.selectedTooth || null;
  const selectedNote = selected ? byTooth[selected] : null;
  const selectedColor = selectedNote?.color || '';

  const renderRow = (teeth, side) => teeth.map(num => {
    const n = byTooth[num];
    const has = !!(n && (n.note || n.color));
    const sel = selected === num;
    const colorId = n?.color || '';
    const meta = toothColorMeta(colorId);
    return `<button class="tooth-btn ${sel?'selected':''}" onclick="selectTooth('${esc(p.id)}','${num}')" title="Зуб ${num}${n?.note?': '+n.note:''}">
      ${toothSvg(num, colorId, sel)}
      <span class="tnum" style="${has?'color:#1a5a5a;font-weight:800':''}">${num}</span>
      ${colorId ? `<span class="tcolor-dot" style="background:${meta.stroke}"></span>` : ''}
    </button>`;
  }).join('');

  const notesList = notes.length ? notes.map(n => {
    const meta = toothColorMeta(n.color||'');
    return `
    <div class="tooth-note-item">
      <div class="tn-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <b>Зуб ${esc(n.tooth)}</b>
          ${n.color ? `<span class="badge" style="background:${meta.fill};color:#334;border:1px solid ${meta.stroke}">${esc(meta.name)}</span>` : ''}
          <span class="muted small">· ${fmtDate((n.updated_at||'').slice(0,10))}${n.updated_by_name?` · ${esc(n.updated_by_name)}`:''}</span>
        </div>
        <span class="link small" onclick="selectTooth('${esc(p.id)}','${esc(n.tooth)}')">Редактировать</span>
      </div>
      ${n.note ? `<div class="small" style="white-space:pre-wrap">${esc(n.note)}</div>` : `<div class="small muted">Без текстовой заметки</div>`}
    </div>`;
  }).join('') : '<div class="muted small">Заметок по зубам пока нет. Нажмите на зуб, чтобы добавить заметку или отметить цветом.</div>';

  const colorPicker = `
    <div class="tooth-color-picker">
      ${TOOTH_COLORS.map(c => `
        <button type="button" class="color-chip ${selectedColor===c.id?'active':''}" onclick="state.toothColor='${c.id}';document.querySelectorAll('.color-chip').forEach(x=>x.classList.remove('active'));this.classList.add('active');" title="${esc(c.name)}">
          <span class="color-swatch" style="background:${c.fill};border-color:${c.stroke}"></span>
          <span>${esc(c.name)}</span>
        </button>`).join('')}
    </div>`;

  const editor = selected ? `
    <div class="panel" style="margin-top:16px;background:#fbfefd;border:1px solid #d7ecea">
      <div class="panel-b">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap">
          <div style="font-weight:700">Зуб ${esc(selected)} ${selectedNote ? '<span class="muted small" style="font-weight:500">(сохранено)</span>' : '<span class="muted small" style="font-weight:500">(новая отметка)</span>'}</div>
          <div class="muted small">${selectedNote ? `Обновлено: ${fmtDate((selectedNote.updated_at||'').slice(0,10))}` : ''}</div>
        </div>
        <div class="field" style="margin-bottom:12px">
          <label>Цвет / состояние зуба</label>
          ${colorPicker}
        </div>
        <div class="field"><label>Заметка по зубу</label><textarea id="toothNoteText" style="min-height:110px" placeholder="Например: кариес, пломба, под коронку, отсутствует...">${esc(selectedNote?.note||'')}</textarea></div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
          <button class="btn" onclick="saveToothNote('${esc(p.id)}','${esc(selected)}')">Сохранить</button>
          ${selectedNote ? `<button class="btn ghost danger" onclick="deleteToothNote('${esc(p.id)}','${esc(selected)}')">Удалить отметку</button>` : ''}
          <button class="btn ghost" onclick="state.selectedTooth=null;render()">Закрыть</button>
        </div>
      </div>
    </div>` : `<div class="muted small" style="margin-top:14px">Выберите зуб на схеме, чтобы отметить цвет/состояние и добавить заметку.</div>`;

  // store selected color in state when opening
  if (selected) state.toothColor = selectedColor;

  return `
    <div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
        <div>
          <div style="font-weight:700">Зубная формула</div>
          <div class="muted small">Верхняя и нижняя челюсти. Нажмите на зуб, чтобы отметить состояние цветом и оставить заметку.</div>
        </div>
        <div class="muted small">Отмечено зубов: <b>${notes.length}</b></div>
      </div>
      <div class="tooth-chart">
        <div class="tooth-jaw-label">Верхняя челюсть</div>
        <div class="tooth-row upper">
          ${renderRow(TOOTH_ROWS.upper[0], 'upper')}
          <div class="tooth-gap"></div>
          ${renderRow(TOOTH_ROWS.upper[1], 'upper')}
        </div>
        <div class="tooth-midline">
          <span>правая</span>
          <span class="midline"></span>
          <span>левая</span>
        </div>
        <div class="tooth-row lower">
          ${renderRow(TOOTH_ROWS.lower[0], 'lower')}
          <div class="tooth-gap"></div>
          ${renderRow(TOOTH_ROWS.lower[1], 'lower')}
        </div>
        <div class="tooth-jaw-label">Нижняя челюсть</div>
      </div>

      ${editor}

      <div class="tooth-notes-list">
        <div style="font-weight:700;margin-bottom:10px">Отметки по зубам</div>
        ${notesList}
      </div>
    </div>`;
}

function selectTooth(patientId, tooth){
  state.selectedTooth = tooth;
  render().then(()=>{
    const el = document.getElementById('toothNoteText');
    if(el){ el.focus(); el.scrollIntoView({block:'center', behavior:'smooth'}); }
  });
}

async function saveToothNote(patientId, tooth){
  const note = val('toothNoteText').trim();
  const color = state.toothColor || '';
  try{
    await api(`/api/patients/${encodeURIComponent(patientId)}/tooth-notes/${encodeURIComponent(tooth)}`, {
      method:'PUT', body: JSON.stringify({note, color})
    });
    toast((note || color) ? 'Сохранено' : 'Отметка удалена');
    state.selectedTooth = (note || color) ? tooth : null;
    await loadPatients();
    render();
  }catch(e){ toast(e.message, true); }
}

async function deleteToothNote(patientId, tooth){
  if(!confirm('Удалить отметку по зубу '+tooth+'?')) return;
  try{
    await api(`/api/patients/${encodeURIComponent(patientId)}/tooth-notes/${encodeURIComponent(tooth)}`, {method:'DELETE'});
    toast('Отметка удалена');
    state.selectedTooth = null;
    await loadPatients();
    render();
  }catch(e){ toast(e.message, true); }
}

/* ---------- boot ---------- */
boot();
