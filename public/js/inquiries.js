import { $, api, CATEGORY, date, el, PRIORITY, showError, STATUS, staffPage } from './common.js';

const CLASSIFIED = { ai: 'AI', rules: 'כללים קבועים', pending: 'טרם מוינה' };
const MAIL = { sent: 'נשלח', failed: 'השליחה נכשלה', off: 'לא נשלח', pending: 'לא נשלח' };

const user = await staffPage();
const users = user.role === 'manager' ? await api('GET', '/users') : [];
let inquiries = [];

const options = (map, selected) => Object.entries(map).map(([value, text]) => new Option(text, value, false, value === selected));
$('f-status').append(...options(STATUS));
$('f-category').append(...options(CATEGORY));
$('f-status').onchange = $('f-category').onchange = render;

const tag = (text, kind = '') => el('span', { className: `tag ${kind}` }, text);

function render() {
  const [status, category] = [$('f-status').value, $('f-category').value];
  const rows = inquiries.filter((i) => (!status || i.status === status) && (!category || i.category === category));
  $('count').textContent = rows.length ? `מספר הפניות: ${rows.length}` : 'אין פניות להצגה';
  $('rows').replaceChildren(...rows.map((i) => {
    const open = el('button', { type: 'button', className: 'link', textContent: i.subject });
    open.onclick = () => show(i.id);
    return el('tr', {}, ...[open, i.client_name, CATEGORY[i.category],
      tag(PRIORITY[i.priority], i.priority), tag(STATUS[i.status], i.status), i.assigned_name ?? 'ללא שיוך', date(i.created_at),
    ].map((cell) => el('td', {}, cell)));
  }));
}

async function load() {
  try { inquiries = await api('GET', '/inquiries'); render(); } catch (error) { showError('page-error', error); }
}

async function show(id) {
  let i;
  try { i = await api('GET', `/inquiries/${id}`); } catch (error) { return showError('page-error', error); }
  const dialog = $('detail');
  const facts = [
    ['לקוח', i.client.name], ['מייל', i.client.email], ['טלפון', i.client.phone || 'לא נמסר'],
    ['קטגוריה', CATEGORY[i.category]], ['דחיפות', PRIORITY[i.priority]], ['מוינה לפי', CLASSIFIED[i.classified_by]],
    ['מייל אישור', MAIL[i.mail_status]], ['התקבלה', date(i.created_at)],
  ].flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]);
  const select = (id, label, opts) => el('div', { className: 'field' }, el('label', { htmlFor: id }, label), el('select', { id }, ...opts));
  const error = el('div', { id: 'd-error', className: 'alert', hidden: true });
  error.setAttribute('role', 'alert');

  const act = async (work) => {
    try { await work(); dialog.close(); await load(); } catch (e) { showError('d-error', e); }
  };
  const save = el('button', { type: 'button', textContent: 'שמירת השינויים' });
  save.onclick = () => act(() => api('PATCH', `/inquiries/${i.id}`, {
    status: $('d-status').value, ...($('d-user')?.value && { assigned_to: $('d-user').value }),
  }));
  const close = el('button', { type: 'button', className: 'plain', textContent: 'סגירה' });
  close.onclick = () => dialog.close();
  const remove = el('button', { type: 'button', className: 'danger', textContent: 'מחיקת הפנייה' });
  remove.onclick = () => confirm('למחוק את הפנייה? אי אפשר לשחזר אותה.') && act(() => api('DELETE', `/inquiries/${i.id}`));

  dialog.replaceChildren(
    el('h2', { id: 'd-title' }, i.subject), error,
    ...(i.summary ? [el('p', {}, el('strong', {}, 'סיכום: '), i.summary)] : []),
    el('p', { className: 'message' }, i.message), el('dl', { className: 'facts' }, ...facts),
    select('d-status', 'סטטוס', options(STATUS, i.status)),
    ...(user.role === 'manager' ? [select('d-user', 'מטפלת', users.map((u) => new Option(u.name, u.id, false, u.id === i.assigned_to)))] : []),
    el('div', { className: 'actions' }, save, close, ...(user.role === 'manager' && !i.is_demo ? [remove] : [])),
  );
  dialog.showModal();
}

await load();
