import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// שתי מימושים לאותו ממשק: Supabase באוויר, קובץ JSON בפיתוח ובבדיקות.

export function fileStore(file) {
  const empty = { users: [], clients: [], inquiries: [], logs: [] };
  const db = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : empty;
  const save = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(db, null, 1));
    fs.renameSync(file + '.tmp', file);
  };
  const add = (table, row) => {
    const full = { id: randomUUID(), ...row };
    db[table].push(full);
    save();
    return { ...full };
  };
  const now = () => new Date().toISOString();
  const withClient = (i) => ({ ...i, client: db.clients.find((c) => c.id === i.client_id) });

  return {
    async getUserByEmail(email) { return db.users.find((u) => u.email === email) ?? null; },
    async getUser(id) { return db.users.find((u) => u.id === id) ?? null; },
    async listUsers() { return db.users.map((u) => ({ ...u })); },
    async addUser(user) { return add('users', { session_version: 1, ...user }); },
    async bumpSession(id) { db.users.find((u) => u.id === id).session_version++; save(); },
    async findOrCreateClient({ name, email, phone }) {
      return db.clients.find((c) => c.email === email)
        ?? add('clients', { name, email, phone, created_at: now() });
    },
    async createInquiry(row) {
      return add('inquiries', {
        assigned_to: null, status: 'new', category: 'other', priority: 'normal', summary: null,
        classified_by: 'pending', mail_status: 'pending', is_demo: false,
        created_at: now(), updated_at: now(), ...row,
      });
    },
    async updateInquiry(id, changes) {
      const row = db.inquiries.find((i) => i.id === id);
      Object.assign(row, changes, { updated_at: now() });
      save();
    },
    async getInquiry(id) {
      const row = db.inquiries.find((i) => i.id === id);
      return row ? withClient(row) : null;
    },
    async listInquiries({ assignedTo } = {}) {
      return db.inquiries
        .filter((i) => !assignedTo || i.assigned_to === assignedTo)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(withClient);
    },
    async deleteInquiry(id) {
      const { client_id } = db.inquiries.find((i) => i.id === id);
      db.inquiries = db.inquiries.filter((i) => i.id !== id);
      if (!db.inquiries.some((i) => i.client_id === client_id)) {
        db.clients = db.clients.filter((c) => c.id !== client_id);
      }
      save();
    },
    async addLog(row) { add('logs', { at: now(), ...row }); },
    async countLogs({ action, key, since }) {
      return db.logs.filter((l) => l.action === action && (!key || l.key === key) && l.at >= since).length;
    },
    async listLogs(limit) {
      return [...db.logs].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
    },
    async reset() { Object.assign(db, structuredClone(empty), { users: [], clients: [], inquiries: [], logs: [] }); save(); },
  };
}

export function supabaseStore(url, key) {
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const run = async (query) => {
    const { data, error, count } = await query.abortSignal(AbortSignal.timeout(10_000));
    if (error) throw new Error(`database: ${error.message}`);
    return count ?? data;
  };
  const WITH_CLIENT = '*, client:clients(*)';

  return {
    getUserByEmail: (email) => run(sb.from('users').select().eq('email', email).maybeSingle()),
    getUser: (id) => run(sb.from('users').select().eq('id', id).maybeSingle()),
    listUsers: () => run(sb.from('users').select().order('name')),
    addUser: (user) => run(sb.from('users').insert(user).select().single()),
    async bumpSession(id) {
      const user = await this.getUser(id);
      await run(sb.from('users').update({ session_version: user.session_version + 1 }).eq('id', id));
    },
    async findOrCreateClient({ name, email, phone }) {
      await run(sb.from('clients').upsert({ name, email, phone }, { onConflict: 'email', ignoreDuplicates: true }));
      return run(sb.from('clients').select().eq('email', email).single());
    },
    createInquiry: (row) => run(sb.from('inquiries').insert(row).select().single()),
    updateInquiry: (id, changes) =>
      run(sb.from('inquiries').update({ ...changes, updated_at: new Date().toISOString() }).eq('id', id)),
    getInquiry: (id) => run(sb.from('inquiries').select(WITH_CLIENT).eq('id', id).maybeSingle()),
    listInquiries({ assignedTo } = {}) {
      let q = sb.from('inquiries').select(WITH_CLIENT).order('created_at', { ascending: false });
      if (assignedTo) q = q.eq('assigned_to', assignedTo);
      return run(q);
    },
    async deleteInquiry(id) {
      const { client_id } = await this.getInquiry(id);
      await run(sb.from('inquiries').delete().eq('id', id));
      const left = await run(sb.from('inquiries').select('id').eq('client_id', client_id).limit(1));
      if (!left.length) await run(sb.from('clients').delete().eq('id', client_id));
    },
    addLog: (row) => run(sb.from('logs').insert(row)),
    countLogs({ action, key, since }) {
      let q = sb.from('logs').select('id', { count: 'exact', head: true }).eq('action', action).gte('at', since);
      if (key) q = q.eq('key', key);
      return run(q);
    },
    listLogs: (limit) => run(sb.from('logs').select().order('at', { ascending: false }).limit(limit)),
    async reset() {
      for (const t of ['inquiries', 'clients', 'logs', 'users']) {
        await run(sb.from(t).delete().not('id', 'is', null));
      }
    },
  };
}

export function storeFromEnv(env = process.env) {
  if (env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) return supabaseStore(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY);
  if (env.VERCEL) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required in production');
  return fileStore('data/db.json');
}
