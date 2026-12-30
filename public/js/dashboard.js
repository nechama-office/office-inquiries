import { $, api, CATEGORY, date, el, showError, staffPage, STATUS } from './common.js';

const ACTIONS = {
  inquiry_created: 'פנייה חדשה', inquiry_updated: 'עדכון פנייה', inquiry_deleted: 'מחיקת פנייה',
  login: 'כניסה', logout: 'יציאה', login_failed: 'ניסיון כניסה שנכשל',
  ai_failed: 'תקלה במיון ה-AI', mail_failed: 'תקלה בשליחת מייל', processing_failed: 'תקלה בעיבוד פנייה', server_error: 'תקלת שרת',
};
const FIELDS = { status: 'סטטוס', assigned_to: 'שיוך' };

const user = await staffPage();
if (user.role !== 'manager') location.replace('/inquiries');

function bars(id, entries, total) {
  $(id).replaceChildren(...entries.map(([label, value]) => {
    const bar = el('progress', { max: total || 1, value });
    bar.setAttribute('aria-hidden', 'true');
    return el('li', {}, el('span', {}, label), bar, el('strong', {}, String(value)));
  }));
}

try {
  const [d, logs] = await Promise.all([api('GET', '/dashboard'), api('GET', '/logs')]);
  $('tiles').replaceChildren(...[
    ['פניות פתוחות', d.open], ['מתוכן דחופות', d.urgent_open], ['התקבלו בשבוע האחרון', d.last_week], ['סך הכול', d.total],
  ].map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, String(v)))));
  const named = (map, counts) => Object.entries(map).map(([k, label]) => [label, counts[k] ?? 0]);
  bars('by-status', named(STATUS, d.by_status), d.total);
  bars('by-category', named(CATEGORY, d.by_category), d.total);
  bars('by-user', Object.entries(d.open_by_user), d.open);
  $('logs').replaceChildren(...logs.map((l) => el('tr', {}, ...[
    date(l.at),
    l.level === 'error' ? el('span', { className: 'tag urgent' }, ACTIONS[l.action] ?? l.action) : ACTIONS[l.action] ?? l.action,
    l.actor ?? '', l.reference ?? '',
    l.action === 'inquiry_updated' ? l.detail.split(', ').map((f) => FIELDS[f] ?? f).join(', ') : l.detail ?? '',
  ].map((c) => el('td', {}, c)))));
} catch (error) {
  showError('page-error', error);
}
