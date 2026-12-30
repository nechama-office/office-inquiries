import { z } from 'zod';
import { checkPassword, clearCookie, sessionCookie, sign, userFromRequest } from './auth.js';
import { classifyByRules } from './ai.js';
import { confirmationMail, failureMail, reference, urgentMail } from './mail.js';

const LIMITS = { inquiriesPerHour: 5, inquiriesPerDay: 100, loginFailures: 5, alertsPerHour: 3 };
const MAX_BODY = 20_000;

const phone = z.string().trim().max(20).regex(/^[\d+\-\s]*$/, 'מספר הטלפון יכול לכלול ספרות, רווחים ומקפים בלבד');
const InquiryInput = z.strictObject({
  name: z.string().trim().min(2, 'נא למלא שם').max(80),
  email: z.email('כתובת המייל אינה תקינה').trim().max(120).toLowerCase(),
  phone: phone.optional().default(''),
  subject: z.string().trim().min(2, 'נא למלא נושא').max(120),
  message: z.string().trim().min(5, 'נא לפרט במה מדובר').max(3000, 'ההודעה ארוכה מדי'),
});
const LoginInput = z.strictObject({ email: z.string().trim().toLowerCase().max(120), password: z.string().max(200) });
const UpdateInput = z.strictObject({
  status: z.enum(['new', 'in_progress', 'done']).optional(),
  assigned_to: z.uuid().optional(),
});

class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}

export function createApp({ store, classify, sendMail, secret, alertEmail, secure = false }) {
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');

  const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();
  const hashKey = (value) => sign(`key:${value}`, secret).slice(0, 22);

  // תקלה: נרשמת ביומן ושולחת התראה למנהלת, עד 3 התראות בשעה
  async function reportFailure(action, error, entityId) {
    const detail = String(error?.message ?? error).slice(0, 300);
    console.error(action, detail);
    try {
      const recent = await store.countLogs({ action, since: ago(1) });
      await store.addLog({ level: 'error', action, entity_id: entityId, detail });
      if (sendMail && alertEmail && recent < LIMITS.alertsPerHour) {
        await sendMail(failureMail({ to: alertEmail, action, detail }));
      }
    } catch (e) {
      console.error('report_failure', e.message);
    }
  }

  async function createInquiry(req) {
    const input = parse(InquiryInput, await readJson(req));
    const key = hashKey(clientIp(req));
    if (await store.countLogs({ action: 'inquiry_created', key, since: ago(1) }) >= LIMITS.inquiriesPerHour
      || await store.countLogs({ action: 'inquiry_created', since: ago(24) }) >= LIMITS.inquiriesPerDay) {
      throw new HttpError(429, 'נשלחו יותר מדי פניות. אפשר לנסות שוב מאוחר יותר.');
    }

    const { subject, message, ...contact } = input;
    const client = await store.findOrCreateClient(contact);
    const inquiry = await store.createInquiry({ client_id: client.id, subject, message });
    await store.addLog({ level: 'info', action: 'inquiry_created', key, entity_id: inquiry.id });

    // מכאן הפנייה כבר שמורה. כשל ב-AI או במייל לא מפיל אותה
    try {
      Object.assign(inquiry, await route(inquiry));
      inquiry.mail_status = await notify(inquiry, client);
      await store.updateInquiry(inquiry.id, { mail_status: inquiry.mail_status });
    } catch (e) {
      await reportFailure('processing_failed', e, inquiry.id);
    }
    return { status: 201, body: { reference: reference(inquiry), mail_sent: inquiry.mail_status === 'sent' } };
  }

  async function route(inquiry) {
    let result, classified_by = 'ai';
    try {
      if (!classify) throw new Error('ANTHROPIC_API_KEY is not set');
      result = await classify(inquiry);
    } catch (e) {
      await reportFailure('ai_failed', e, inquiry.id);
      result = classifyByRules(inquiry);
      classified_by = 'rules';
    }
    const users = await store.listUsers();
    const owner = users.find((u) => u.role === 'worker' && u.categories.includes(result.category))
      ?? users.find((u) => u.role === 'manager');
    const changes = { ...result, classified_by, assigned_to: owner?.id ?? null };
    await store.updateInquiry(inquiry.id, changes);
    return changes;
  }

  async function notify(inquiry, client) {
    if (!sendMail) return 'off';
    if (inquiry.priority === 'urgent' && alertEmail) {
      try { await sendMail(urgentMail({ to: alertEmail, inquiry })); }
      catch (e) { await reportFailure('mail_failed', e, inquiry.id); }
    }
    try {
      await sendMail(confirmationMail({ client, inquiry }));
      return 'sent';
    } catch (e) {
      await reportFailure('mail_failed', e, inquiry.id);
      return 'failed';
    }
  }

  async function login(req) {
    const { email, password } = parse(LoginInput, await readJson(req));
    // הספירה לפי כתובת רשת וחשבון יחד, כדי שזר לא יוכל לנעול משתמשת אחרת
    const key = hashKey(`${clientIp(req)}|${email}`);
    if (await store.countLogs({ action: 'login_failed', key, since: ago(0.25) }) >= LIMITS.loginFailures) {
      throw new HttpError(429, 'יותר מדי ניסיונות כניסה. אפשר לנסות שוב בעוד רבע שעה.');
    }
    const user = await store.getUserByEmail(email);
    if (!checkPassword(password, user?.password_hash)) {
      await store.addLog({ level: 'info', action: 'login_failed', key });
      throw new HttpError(401, 'המייל או הסיסמה אינם נכונים');
    }
    await store.addLog({ level: 'info', action: 'login', actor: user.id });
    return { body: publicUser(user), cookie: sessionCookie(user, { secret, secure }) };
  }

  async function logout(req, user) {
    await store.bumpSession(user.id);
    await store.addLog({ level: 'info', action: 'logout', actor: user.id });
    return { body: {}, cookie: clearCookie({ secure }) };
  }

  // עובדת מקבלת 404 על פנייה של מישהי אחרת, כאילו אינה קיימת
  async function ownInquiry(id, user) {
    const inquiry = z.uuid().safeParse(id).success ? await store.getInquiry(id) : null;
    if (!inquiry || (user.role !== 'manager' && inquiry.assigned_to !== user.id)) {
      throw new HttpError(404, 'הפנייה לא נמצאה');
    }
    return inquiry;
  }

  async function listInquiries(req, user) {
    const names = await userNames();
    const rows = await store.listInquiries(user.role === 'manager' ? {} : { assignedTo: user.id });
    return { body: rows.map((i) => ({
      id: i.id, reference: reference(i), subject: i.subject, client_name: i.client.name, status: i.status,
      category: i.category, priority: i.priority, assigned_name: names[i.assigned_to] ?? null, created_at: i.created_at,
    })) };
  }

  async function getInquiry(req, user, id) {
    const i = await ownInquiry(id, user);
    const names = await userNames();
    return { body: {
      id: i.id, reference: reference(i), subject: i.subject, message: i.message, status: i.status, category: i.category,
      priority: i.priority, summary: i.summary, classified_by: i.classified_by, mail_status: i.mail_status,
      assigned_to: i.assigned_to, assigned_name: names[i.assigned_to] ?? null, is_demo: i.is_demo, created_at: i.created_at,
      client: { name: i.client.name, email: i.client.email, phone: i.client.phone },
    } };
  }

  async function updateInquiry(req, user, id) {
    const inquiry = await ownInquiry(id, user);
    const changes = parse(UpdateInput, await readJson(req));
    if (changes.assigned_to) {
      if (user.role !== 'manager') throw new HttpError(403, 'רק מנהלת יכולה לשייך פנייה');
      if (!await store.getUser(changes.assigned_to)) throw new HttpError(400, 'העובדת לא נמצאה');
    }
    await store.updateInquiry(inquiry.id, changes);
    await store.addLog({ level: 'info', action: 'inquiry_updated', actor: user.id, entity_id: inquiry.id, detail: Object.keys(changes).join(', ') });
    return { body: {} };
  }

  async function deleteInquiry(req, user, id) {
    const inquiry = await ownInquiry(id, user);
    if (inquiry.is_demo) throw new HttpError(403, 'פנייה לדוגמה אינה ניתנת למחיקה');
    await store.deleteInquiry(inquiry.id);
    await store.addLog({ level: 'info', action: 'inquiry_deleted', actor: user.id, entity_id: inquiry.id });
    return { body: {} };
  }

  async function dashboard() {
    const [rows, names] = [await store.listInquiries(), await userNames()];
    const count = (field) => rows.reduce((acc, r) => ({ ...acc, [r[field]]: (acc[r[field]] ?? 0) + 1 }), {});
    const open = rows.filter((r) => r.status !== 'done');
    const load = {};
    for (const r of open) load[names[r.assigned_to] ?? 'ללא שיוך'] = (load[names[r.assigned_to] ?? 'ללא שיוך'] ?? 0) + 1;
    return { body: {
      total: rows.length, open: open.length, urgent_open: open.filter((r) => r.priority === 'urgent').length,
      last_week: rows.filter((r) => r.created_at >= ago(24 * 7)).length,
      by_status: count('status'), by_category: count('category'), open_by_user: load,
    } };
  }

  async function logs() {
    const names = await userNames();
    return { body: (await store.listLogs(50)).map(({ at, level, action, actor, entity_id, detail }) => ({
      at, level, action, actor: names[actor] ?? null, reference: entity_id?.slice(0, 8).toUpperCase() ?? null, detail,
    })) };
  }

  const userNames = async () => Object.fromEntries((await store.listUsers()).map((u) => [u.id, u.name]));

  // כל נתיב סגור כברירת מחדל: בלי 'public' חייבים להתחבר, ו-'manager' מגביל לתפקיד
  const routes = [
    ['POST', /^\/api\/inquiries$/, 'public', createInquiry],
    ['POST', /^\/api\/login$/, 'public', login],
    ['POST', /^\/api\/logout$/, 'user', logout],
    ['GET', /^\/api\/me$/, 'user', async (req, user) => ({ body: publicUser(user) })],
    ['GET', /^\/api\/inquiries$/, 'user', listInquiries],
    ['GET', /^\/api\/inquiries\/([^/]+)$/, 'user', getInquiry],
    ['PATCH', /^\/api\/inquiries\/([^/]+)$/, 'user', updateInquiry],
    ['DELETE', /^\/api\/inquiries\/([^/]+)$/, 'manager', deleteInquiry],
    ['GET', /^\/api\/users$/, 'manager', async () => ({ body: (await store.listUsers()).map(({ id, name }) => ({ id, name })) })],
    ['GET', /^\/api\/dashboard$/, 'manager', dashboard],
    ['GET', /^\/api\/logs$/, 'manager', logs],
  ];

  return async function handle(req, res) {
    const send = (status, body, cookie) => {
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
      if (cookie) headers['Set-Cookie'] = cookie;
      res.writeHead(status, headers).end(JSON.stringify(body));
    };
    try {
      const { pathname } = new URL(req.url, 'http://x');
      for (const [method, pattern, access, run] of routes) {
        const match = req.method === method && pattern.exec(pathname);
        if (!match) continue;
        if (method !== 'GET') checkOrigin(req);
        const user = access === 'public' ? null : await userFromRequest(req, { store, secret });
        if (access !== 'public' && !user) throw new HttpError(401, 'צריך להתחבר');
        if (access === 'manager' && user.role !== 'manager') throw new HttpError(403, 'אין הרשאה');
        const { status = 200, body, cookie } = await run(req, user, match[1]);
        return send(status, body, cookie);
      }
      throw new HttpError(404, 'הכתובת לא נמצאה');
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message, fields: e.fields });
      await reportFailure('server_error', e);
      send(500, { error: 'אירעה תקלה. הצוות קיבל על כך הודעה, ואפשר לנסות שוב בעוד כמה דקות.' });
    }
  };
}

const publicUser = ({ id, name, role }) => ({ id, name, role });

// ב-Vercel הכותרת נקבעת על ידי הפלטפורמה. בהרצה מקומית לא סומכים עליה
const clientIp = (req) => (process.env.VERCEL && req.headers['x-real-ip']) || req.socket?.remoteAddress || 'unknown';

function checkOrigin(req) {
  const { origin, host } = req.headers;
  if (origin && URL.parse(origin)?.host !== host) throw new HttpError(403, 'הבקשה נחסמה');
}

function parse(schema, data) {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) fields[issue.path[0] ?? '_'] ??= issue.message;
  throw new HttpError(400, 'יש לתקן את השדות המסומנים', fields);
}

async function readJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'סוג התוכן אינו נתמך');
  if (Number(req.headers['content-length']) > MAX_BODY) throw new HttpError(413, 'הבקשה גדולה מדי');
  if (process.env.VERCEL) {
    try { return req.body; } catch { throw new HttpError(400, 'הבקשה אינה תקינה'); }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'הבקשה גדולה מדי');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'הבקשה אינה תקינה'); }
}
