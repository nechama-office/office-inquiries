import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../lib/app.js';
import { fileStore } from '../lib/store.js';
import { hashPassword } from '../lib/auth.js';
import { MockLanguageModelV4 } from 'ai/test';
import { aiClassifier, classifyByRules, redact } from '../lib/ai.js';

const AI = { category: 'billing', priority: 'normal', summary: 'סיכום' };
const FORM = { name: 'לקוח בדיקה', email: 'a@test.example', phone: '', subject: 'נושא', message: 'הודעה לבדיקה' };

async function start(t, options = {}) {
  const store = options.store ?? fileStore();
  const pw = hashPassword('pw');
  const manager = await store.addUser({ name: 'מ', email: 'm@test.example', role: 'manager', categories: [], password_hash: pw });
  const sales = await store.addUser({ name: 'א', email: 's@test.example', role: 'worker', categories: ['quote'], password_hash: pw });
  const service = await store.addUser({ name: 'ב', email: 'v@test.example', role: 'worker', categories: ['billing'], password_hash: pw });
  const mails = [];
  const server = http.createServer(createApp({
    store, secret: 'x'.repeat(32), alertEmail: 'alert@test.example',
    classify: async () => AI, sendMail: async (m) => { mails.push(m); }, ...options,
  }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = async (method, path, { body, cookie, headers } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, body: body && (typeof body === 'string' ? body : JSON.stringify(body)),
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { cookie }), ...headers },
    });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
  const login = async (email, password = 'pw') => (await call('POST', '/login', { body: { email, password } })).cookie?.split(';')[0];
  return { store, mails, call, login, manager, sales, service };
}

test('פנייה נשמרת, מסווגת, משויכת לעובדת הנכונה ונשלח מייל', async (t) => {
  const { store, mails, call, service } = await start(t);
  const res = await call('POST', '/inquiries', { body: FORM });
  assert.equal(res.status, 201);
  assert.equal(res.body.mail_sent, true);
  const [row] = await store.listInquiries();
  assert.equal(row.assigned_to, service.id);
  assert.equal(row.classified_by, 'ai');
  assert.equal(row.client.email, FORM.email);
  assert.equal(mails[0].to, FORM.email);
  assert.ok(!mails[0].text.includes(FORM.message));
});

test('שתי פניות מאותו מייל מקושרות ללקוח אחד', async (t) => {
  const { store, call } = await start(t);
  await call('POST', '/inquiries', { body: FORM });
  await call('POST', '/inquiries', { body: { ...FORM, email: 'A@test.example' } });
  const rows = await store.listInquiries();
  assert.equal(rows[0].client_id, rows[1].client_id);
});

test('כשל ב-AI: מיון לפי כללים, רישום ביומן והתראה', async (t) => {
  const { store, mails, call } = await start(t, { classify: async () => { throw new Error('ai down'); } });
  assert.equal((await call('POST', '/inquiries', { body: { ...FORM, message: 'כמה עולה השירות?' } })).status, 201);
  const [row] = await store.listInquiries();
  assert.deepEqual([row.classified_by, row.category], ['rules', 'quote']);
  assert.ok((await store.listLogs(10)).some((l) => l.action === 'ai_failed' && l.level === 'error'));
  assert.ok(mails.some((m) => m.to === 'alert@test.example'));
});

test('כשל במייל: הפנייה נשמרת והפונה מקבל תשובה נכונה', async (t) => {
  const { store, call } = await start(t, { sendMail: async () => { throw new Error('smtp down'); } });
  const res = await call('POST', '/inquiries', { body: FORM });
  assert.deepEqual([res.status, res.body.mail_sent], [201, false]);
  assert.equal((await store.listInquiries())[0].mail_status, 'failed');
});

test('כשל במסד הנתונים: תשובה כללית בלי פרטים טכניים', async (t) => {
  const store = fileStore();
  store.findOrCreateClient = async () => { throw new Error('secret db detail'); };
  const { call } = await start(t, { store });
  const res = await call('POST', '/inquiries', { body: FORM });
  assert.equal(res.status, 500);
  assert.ok(!JSON.stringify(res.body).includes('secret'));
});

test('קלט: שדות שגויים, שדות זרים, גוף גדול וסוג תוכן', async (t) => {
  const { call } = await start(t);
  const bad = await call('POST', '/inquiries', { body: { ...FORM, email: 'לא מייל' } });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.fields.email);
  assert.equal((await call('POST', '/inquiries', { body: { ...FORM, status: 'done' } })).status, 400);
  assert.equal((await call('POST', '/inquiries', { body: { ...FORM, message: 'א'.repeat(30_000) } })).status, 413);
  assert.equal((await call('POST', '/inquiries', { body: '{oops' })).status, 400);
  assert.equal((await call('POST', '/inquiries', { body: FORM, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await call('POST', '/inquiries', { body: FORM, headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('בלי התחברות אין גישה', async (t) => {
  const { call } = await start(t);
  for (const p of ['/inquiries', '/dashboard', '/logs', '/users', '/me']) assert.equal((await call('GET', p)).status, 401, p);
});

test('עובדת רואה ומעדכנת רק פניות שלה, בלי פעולות מנהלת', async (t) => {
  const { store, call, login, sales } = await start(t);
  await call('POST', '/inquiries', { body: FORM });
  const [{ id }] = await store.listInquiries();
  const other = await login('s@test.example');
  const owner = await login('v@test.example');
  assert.equal((await call('GET', '/inquiries', { cookie: other })).body.length, 0);
  assert.equal((await call('GET', `/inquiries/${id}`, { cookie: other })).status, 404);
  assert.equal((await call('PATCH', `/inquiries/${id}`, { cookie: other, body: { status: 'done' } })).status, 404);
  assert.equal((await call('PATCH', `/inquiries/${id}`, { cookie: owner, body: { status: 'done' } })).status, 200);
  assert.equal((await store.getInquiry(id)).status, 'done');
  assert.equal((await call('PATCH', `/inquiries/${id}`, { cookie: owner, body: { assigned_to: sales.id } })).status, 403);
  assert.equal((await call('PATCH', `/inquiries/${id}`, { cookie: owner, body: { is_demo: true } })).status, 400);
  for (const p of ['/dashboard', '/logs', '/users']) assert.equal((await call('GET', p, { cookie: owner })).status, 403, p);
  assert.equal((await call('DELETE', `/inquiries/${id}`, { cookie: owner })).status, 403);
});

test('מנהלת: דשבורד, שיוך ומחיקה', async (t) => {
  const { store, call, login, sales } = await start(t);
  await call('POST', '/inquiries', { body: FORM });
  const [{ id }] = await store.listInquiries();
  const cookie = await login('m@test.example');
  const { body } = await call('GET', '/dashboard', { cookie });
  assert.deepEqual([body.total, body.open, body.by_category], [1, 1, { billing: 1 }]);
  assert.equal((await call('PATCH', `/inquiries/${id}`, { cookie, body: { assigned_to: sales.id } })).status, 200);
  assert.equal((await store.getInquiry(id)).assigned_to, sales.id);
  assert.equal((await call('DELETE', `/inquiries/${id}`, { cookie })).status, 200);
  assert.equal((await store.listInquiries()).length, 0);
  assert.ok(!JSON.stringify((await call('GET', '/logs', { cookie })).body).includes(FORM.email));
});

test('התחברות: הודעה אחידה, הגבלת ניסיונות, זיוף עוגייה והתנתקות', async (t) => {
  const { call, login } = await start(t);
  const cookie = await login('m@test.example');
  assert.equal((await call('GET', '/me', { cookie: cookie.slice(0, -3) + 'abc' })).status, 401);
  await call('POST', '/logout', { cookie });
  assert.equal((await call('GET', '/me', { cookie })).status, 401);
  const wrong = await call('POST', '/login', { body: { email: 'm@test.example', password: 'no' } });
  const missing = await call('POST', '/login', { body: { email: 'zz@test.example', password: 'no' } });
  assert.deepEqual(wrong.body, missing.body);
  for (let i = 0; i < 4; i++) await call('POST', '/login', { body: { email: 'm@test.example', password: 'no' } });
  assert.equal((await call('POST', '/login', { body: { email: 'm@test.example', password: 'pw' } })).status, 429);
});

test('הגבלת קצב בטופס הציבורי', async (t) => {
  const { call } = await start(t);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/inquiries', { body: FORM })).status, 201);
  assert.equal((await call('POST', '/inquiries', { body: FORM })).status, 429);
});

test('AI: פלט מובנה מאומת ופרטי קשר מוסתרים', async () => {
  const fake = (text, unified = 'stop') => new MockLanguageModelV4({ doGenerate: async () => ({
    content: [{ type: 'text', text }], finishReason: { unified, raw: unified }, warnings: [],
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
  }) });
  const input = { subject: 'נושא', message: 'חזרו אליי 050-123-4567 או x@y.example' };
  const model = fake(JSON.stringify(AI));
  assert.deepEqual(await aiClassifier(model)(input), AI);
  const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
  assert.ok(sent.includes('את ממיינת פניות') && sent.includes('[מספר]') && !/050|x@y/.test(sent));
  await assert.rejects(aiClassifier(fake('{"category":"hack"}'))(input));
  await assert.rejects(aiClassifier(fake('', 'content-filter'))(input));
  assert.equal(redact('יש 12 פריטים'), 'יש 12 פריטים');
  assert.equal(classifyByRules({ subject: 'חשבונית', message: '' }).category, 'billing');
});
