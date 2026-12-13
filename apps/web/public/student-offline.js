const ownerKey = 'sl-offline-student';
const fields = ['summary', 'workCompleted', 'challenges', 'nextSteps'];
const element = (id) => document.getElementById(id);
const status = (id, message) => { element(id).textContent = message; };
function notifyVisitChange() {
  try { localStorage.setItem('sl-offline-visit-change', crypto.randomUUID()); } catch { /* Focus also refreshes the queue. */ }
}
const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};
const context = read(ownerKey);
const draftForm = element('draft');
const visitForm = element('visit');
const weekPicker = element('week');
const draftButton = element('sync-draft');
let database;

try {
  const savedTheme = localStorage.getItem('theme');
  document.documentElement.dataset.theme = savedTheme === 'dark' || (savedTheme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
} catch { /* Use the default theme when storage is unavailable. */ }

function blocked(message) {
  element('workspace').hidden = true;
  element('blocked').hidden = false;
  status('blocked', message);
}

function updateConnection() {
  status('connection', navigator.onLine ? 'When connected, you can send saved work from this page.' : 'Offline · Work saved here stays on this device.');
}

function ensureOwner() {
  if (read(ownerKey)?.owner !== context.owner) throw new Error('Offline access changed. Open the workspace again from your student account.');
}

async function request(path, options = {}) {
  ensureOwner();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.method === 'POST' ? 90_000 : 10_000);
  let response;
  let body;
  try {
    response = await fetch(new URL(path, context.api), { credentials: 'include', cache: 'no-store', signal: controller.signal, ...options });
    // Keep the timeout active until the body is read so a stalled body cannot hang the page.
    body = await response.json().catch((error) => {
      if (controller.signal.aborted) throw error;
      return null;
    });
  } catch {
    throw new Error('Could not reach Service Learning. Your work is still here. Reconnect and retry.');
  } finally {
    window.clearTimeout(timeout);
  }
  if (!response.ok) {
    const error = new Error(response.status === 401 ? 'Sign in again to access your saved work.' : body?.error || 'Service Learning could not save this item. Try again.');
    error.status = response.status;
    throw error;
  }
  if (!body) throw new Error('The server did not confirm the save. Your work is still here.');
  return body;
}

async function authenticate() {
  const me = await request('/api/me');
  if (me.user?.id !== context.owner || me.user?.role !== 'STUDENT') {
    if (read(ownerKey)?.owner === context.owner) localStorage.removeItem(ownerKey);
    blocked('This offline workspace belongs to a different account. Return to the dashboard to switch accounts.');
    throw new Error('Sign in with the account that prepared this workspace.');
  }
  if (me.user.teamId !== context.teamId) throw new Error('Your team assignment changed. Review this work with your coordinator before sending it.');
  return me.csrfToken;
}

function post(path, payload, token) {
  const headers = { 'X-CSRF-Token': token };
  const multipart = payload instanceof FormData;
  if (!multipart) headers['Content-Type'] = 'application/json';
  return request(path, { method: 'POST', headers, body: multipart ? payload : JSON.stringify(payload) });
}

function selectedWeek() {
  return context.weeks.find((week) => String(week.weekNumber) === weekPicker.value);
}

const draftKey = (week) => `weekly-draft:${context.owner}:${context.teamId}:${week.weekNumber}`;

function localDraft(week) {
  const cached = read(draftKey(week));
  return cached?.weekStart === week.start ? cached : null;
}

function loadDraft() {
  const week = selectedWeek();
  const cached = localDraft(week);
  for (const name of fields) draftForm.elements[name].value = cached?.fields?.[name] ?? week.fields[name];
  status('draft-status', cached ? 'Saved on this device.' : 'Changes are saved on this device as you type.');
}

function saveLocalDraft() {
  ensureOwner();
  const week = selectedWeek();
  const previous = localDraft(week);
  const record = {
    version: previous ? previous.version : week.version,
    weekStart: week.start,
    fields: Object.fromEntries(fields.map((name) => [name, draftForm.elements[name].value])),
  };
  localStorage.setItem(draftKey(week), JSON.stringify(record));
  return { record, week };
}

async function syncDraft(event) {
  event.preventDefault();
  draftButton.disabled = true;
  weekPicker.disabled = true;
  try {
    const { record, week } = saveLocalDraft();
    const token = await authenticate();
    const { update } = await post('/api/weekly-updates', {
      ...record.fields, teamId: context.teamId, weekNumber: week.weekNumber, action: 'DRAFT',
      expectedUpdatedAt: record.version, expectedWeekStart: record.weekStart,
    }, token);
    if (!update?.updatedAt) throw new Error('The server did not confirm the draft. Your work is still here.');
    ensureOwner();
    week.version = update.updatedAt;
    week.fields = record.fields;
    const current = localDraft(week);
    if (current && JSON.stringify(current.fields) === JSON.stringify(record.fields)) {
      localStorage.removeItem(draftKey(week));
      status('draft-status', 'Team draft saved. Open Weekly progress when you are ready to submit it.');
    } else {
      if (current) localStorage.setItem(draftKey(week), JSON.stringify({ ...current, version: week.version }));
      status('draft-status', 'Earlier edits were saved to the team. Your newer changes are saved on this device.');
    }
    const prepared = read(ownerKey);
    const savedWeek = prepared?.weeks.find((entry) => entry.start === week.start && entry.weekNumber === week.weekNumber);
    if (prepared?.teamId === context.teamId && savedWeek) {
      Object.assign(savedWeek, { version: week.version, fields: week.fields });
      localStorage.setItem(ownerKey, JSON.stringify(prepared));
    }
  } catch (err) {
    status('draft-status', err.status === 409
      ? 'The team report changed. Your draft is still here. Review the current report online before sending these edits.'
      : err.message);
  } finally {
    weekPicker.disabled = false;
    draftButton.disabled = false;
  }
}

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open('sl-offline-work', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('visits', { keyPath: 'id' }).createIndex('owner', 'owner');
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  return database;
}

async function visitStore(mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('visits', mode);
    const request = operation(tx.objectStore('visits'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
  });
}

async function showVisits() {
  ensureOwner();
  const visits = await visitStore('readonly', (store) => store.index('owner').getAll(context.owner));
  element('pending').replaceChildren(...visits.map((visit) => {
    const entry = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = visit.title;
    const detail = document.createElement('p');
    const count = visit.photos.length;
    detail.textContent = `${count} pending ${count === 1 ? 'photo' : 'photos'} · Saved on this device`;
    const notes = document.createElement('details');
    const disclosure = document.createElement('summary');
    disclosure.textContent = 'View saved notes';
    const purpose = document.createElement('p');
    purpose.textContent = visit.purpose;
    notes.append(disclosure, purpose);
    if (visit.outcome) {
      const outcome = document.createElement('p');
      outcome.textContent = visit.outcome;
      notes.append(outcome);
    }
    if (count) {
      const photos = document.createElement('p');
      photos.textContent = visit.photos.map(({ file }) => file.name).join(', ');
      notes.append(photos);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Sync visit';
    button.setAttribute('aria-label', `Sync visit: ${visit.title}`);
    button.addEventListener('click', () => syncVisit(visit, button));
    entry.append(title, detail, notes, button);
    return entry;
  }));
  if (!visits.length) status('queue-status', 'No pending visits.');
}

async function saveVisit(event) {
  event.preventDefault();
  const submit = visitForm.querySelector('button');
  submit.disabled = true;
  try {
    ensureOwner();
    const form = new FormData(visitForm);
    const title = String(form.get('title')).trim();
    const purpose = String(form.get('purpose')).trim();
    const photos = Array.from(visitForm.elements.photos.files);
    if (!title || !purpose) throw new Error('Enter a visit title and purpose.');
    if (photos.length > 5 || photos.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)) {
      throw new Error('Choose up to five non-empty JPEG, PNG or WebP photos of 5 MB or less each.');
    }
    await visitStore('readwrite', (store) => store.add({
      id: crypto.randomUUID(), owner: context.owner, projectId: context.projectId, title, purpose,
      outcome: String(form.get('outcome')).trim(), visitedAt: new Date().toISOString(),
      photos: photos.map((file) => ({ id: crypto.randomUUID(), file })),
    }));
    notifyVisitChange();
    visitForm.reset();
    status('visit-status', 'Visit saved on this device.');
    await showVisits();
  } catch (err) {
    status('visit-status', err.name === 'QuotaExceededError' ? 'This device is out of space. Free some storage before saving your visit.' : err.message);
  } finally {
    submit.disabled = false;
  }
}

async function syncVisit(visit, button) {
  button.disabled = true;
  status('queue-status', 'Sending visit and photos…');
  try {
    const token = await authenticate();
    const result = await post(`/api/projects/${visit.projectId}/field-visits`, {
      clientId: visit.id, title: visit.title, purpose: visit.purpose, outcome: visit.outcome, visitedAt: visit.visitedAt,
    }, token);
    if (result.visit?.id !== visit.id) throw new Error('The server did not confirm the visit. Your work is still here.');
    while (visit.photos.length) {
      const photo = visit.photos[0];
      const form = new FormData();
      form.set('file', photo.file);
      form.set('clientId', photo.id);
      const { evidence } = await post(`/api/field-visits/${visit.id}/evidence`, form, token);
      if (evidence?.id !== photo.id) throw new Error('The server did not confirm the photo. Retry from this list.');
      await visitStore('readwrite', (store) => {
        const latest = store.get(visit.id);
        latest.onsuccess = () => {
          const saved = latest.result;
          if (saved) store.put({ ...saved, photos: saved.photos.filter(({ id }) => id !== photo.id) });
        };
        return latest;
      });
      visit.photos = visit.photos.slice(1);
      notifyVisitChange();
    }
    await visitStore('readwrite', (store) => store.delete(visit.id));
    notifyVisitChange();
    await showVisits();
    status('queue-status', `Synced ${visit.title}.`);
    element('queue-status').tabIndex = -1;
    element('queue-status').focus();
  } catch (err) {
    status('queue-status', err.message);
    button.disabled = false;
  }
}

async function openWorkspace() {
  if (!context) {
    blocked('Open the offline workspace from Weekly progress or Field visits while connected to prepare this device.');
    return;
  }
  if (navigator.onLine) {
    status('connection', 'Checking your student session…');
    try { await authenticate(); }
    catch (err) {
      if (!element('blocked').hidden) return;
      if (err.status === 401) {
        blocked(err.message);
        return;
      }
    }
  }
  element('workspace').hidden = false;
  updateConnection();
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  window.addEventListener('storage', (event) => {
    if (event.key === ownerKey && read(ownerKey)?.owner !== context.owner) blocked('Offline access ended. Prepare the workspace again from your account.');
  });
  const editable = context.weeks.filter((week) => !['SUBMITTED', 'REVIEWED'].includes(week.status));
  for (const week of editable) {
    const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(week.end));
    weekPicker.add(new Option(`Week ${week.weekNumber} · Due ${day}`, String(week.weekNumber)));
  }
  const priority = [...editable].reverse().find((week) => week.status === 'NEEDS_REVISION') ?? editable.at(-1);
  if (priority) {
    weekPicker.value = String(priority.weekNumber);
    draftForm.hidden = false;
    loadDraft();
    weekPicker.addEventListener('change', loadDraft);
    draftForm.addEventListener('input', (event) => {
      if (event.target === weekPicker) return;
      try { saveLocalDraft(); status('draft-status', 'Saved on this device.'); }
      catch { status('draft-status', 'This device could not save your changes. Keep this page open and reconnect.'); }
    });
    draftForm.addEventListener('submit', syncDraft);
  } else {
    element('no-weeks').hidden = false;
  }
  visitForm.hidden = !context.canVisit;
  element('no-visits').hidden = context.canVisit;
  visitForm.addEventListener('submit', saveVisit);
  void showVisits().catch(() => status('queue-status', 'Could not read saved visits on this device.'));
  if (window.location.hash === '#pending-heading') element('pending-heading').focus();
}

void openWorkspace();
