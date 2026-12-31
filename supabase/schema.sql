-- להריץ פעם אחת ב-SQL Editor של Supabase
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role text not null check (role in ('manager', 'worker')),
  categories text[] not null default '{}',
  password_hash text not null,
  session_version int not null default 1
);

create table clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique,
  phone text,
  created_at timestamptz not null default now()
);

create table inquiries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  assigned_to uuid references users(id),
  subject text not null,
  message text not null,
  status text not null default 'new' check (status in ('new', 'in_progress', 'done')),
  category text not null default 'other' check (category in ('quote', 'support', 'billing', 'meeting', 'other')),
  priority text not null default 'normal' check (priority in ('urgent', 'normal', 'low')),
  summary text,
  classified_by text not null default 'pending' check (classified_by in ('pending', 'ai', 'rules')),
  mail_status text not null default 'pending' check (mail_status in ('pending', 'sent', 'failed', 'off')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table logs (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  level text not null check (level in ('info', 'error')),
  action text not null,
  actor text,
  entity_id text,
  key text,
  detail text
);

create index on inquiries (assigned_to);
create index on inquiries (client_id);
create index on logs (action, key, at);

-- הגישה רק דרך השרת: RLS פעיל בלי אף policy
alter table users enable row level security;
alter table clients enable row level security;
alter table inquiries enable row level security;
alter table logs enable row level security;

-- הרשאה לשרת בלבד (המפתח הסודי). לגישה ציבורית אין הרשאות בכלל
grant select, insert, update, delete on users, clients, inquiries, logs to service_role;
revoke all on users, clients, inquiries, logs from anon, authenticated;
