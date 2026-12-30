// טוען משתמשות ופניות לדוגמה. מוחק את כל הנתונים הקיימים, ולכן דורש --reset
import { hashPassword } from '../lib/auth.js';
import { storeFromEnv } from '../lib/store.js';

if (!process.argv.includes('--reset')) {
  console.error('הפקודה מוחקת את כל הנתונים וטוענת נתוני דמו. להרצה: npm run seed -- --reset');
  process.exit(1);
}

const store = storeFromEnv();
await store.reset();

const user = (name, email, role, password, categories = []) =>
  store.addUser({ name, email, role, categories, password_hash: hashPassword(password) });
const manager = await user('מנהלת לדוגמה', 'manager@demo.example', 'manager', 'Demo-Manager-5787');
const sales = await user('עובדת מכירות', 'sales@demo.example', 'worker', 'Demo-Sales-5787', ['quote', 'meeting']);
const service = await user('עובדת שירות', 'service@demo.example', 'worker', 'Demo-Service-5787', ['support', 'billing']);
const owners = { quote: sales, meeting: sales, support: service, billing: service, other: manager };

// [שם, נושא, הודעה, קטגוריה, דחיפות, סטטוס, לפני כמה ימים, סיכום]
const rows = [
  ['חנות הבדים', 'הצעת מחיר לניהול יומן', 'אנחנו מחפשים מי שתנהל לנו יומן פגישות, כעשר שעות בחודש.', 'quote', 'normal', 'new', 0, 'חנות מבקשת מחיר לניהול יומן בהיקף עשר שעות בחודש'],
  ['נגריית האלון', 'חשבונית חסרה', 'לא קיבלתי את החשבונית של החודש, ורואה החשבון צריך אותה מחר.', 'billing', 'urgent', 'in_progress', 1, 'חסרה חשבונית חודשית, נדרשת עד מחר'],
  ['מאפיית הכפר', 'שינוי מועד פגישה', 'אפשר להעביר את הפגישה מיום שני ליום רביעי?', 'meeting', 'normal', 'done', 2, 'בקשה להעביר פגישה מיום שני לרביעי'],
  ['סטודיו קו ישר', 'הטבלה לא נפתחת', 'טבלת הלקוחות ששלחתם לא נפתחת אצלי במחשב.', 'support', 'normal', 'in_progress', 3, 'הלקוח לא מצליח לפתוח את טבלת הלקוחות'],
  ['חנות הבדים', 'שאלה על תשלום', 'האם אפשר לשלם בשני תשלומים?', 'billing', 'normal', 'done', 5, 'שאלה על חלוקה לשני תשלומים'],
  ['גן הפעמון', 'כמה עולה מענה טלפוני', 'נשמח לדעת מה העלות של מענה טלפוני בשעות הבוקר.', 'quote', 'normal', 'done', 6, 'גן מבקש עלות של מענה טלפוני בבקרים'],
  ['מכון הדפסות', 'תודה ורעיון', 'תודה על השירות. אולי כדאי להוסיף גם מענה בערב, לא דחוף.', 'other', 'low', 'new', 9, 'הצעה להוסיף מענה בשעות הערב'],
  ['נגריית האלון', 'פגישת היכרות', 'נשמח לקבוע פגישה לתכנון השנה הבאה.', 'meeting', 'low', 'new', 12, 'בקשה לפגישת תכנון לשנה הבאה'],
];
const emails = {};
for (const [name, subject, message, category, priority, status, days, summary] of rows) {
  emails[name] ??= `client${Object.keys(emails).length + 1}@demo.example`;
  const client = await store.findOrCreateClient({ name, email: emails[name], phone: '' });
  await store.createInquiry({
    client_id: client.id, subject, message, category, priority, status, summary,
    assigned_to: owners[category].id, classified_by: 'rules', mail_status: 'off', is_demo: true,
    created_at: new Date(Date.now() - days * 86_400_000).toISOString(),
  });
}
console.log(`נטענו ${rows.length} פניות ושלוש משתמשות`);
