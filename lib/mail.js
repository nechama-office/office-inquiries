import nodemailer from 'nodemailer';
import { CATEGORIES, RESPONSE_TIME } from './labels.js';

export function smtpMailer(env = process.env) {
  if (!env.SMTP_USER || !env.SMTP_PASS) return null;
  const port = Number(env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST, port, secure: port === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 10_000, socketTimeout: 15_000,
  });
  return (mail) => transport.sendMail({ from: { name: 'שולחן הפניות', address: env.SMTP_USER }, ...mail });
}

// התוכן שכתב הפונה לא חוזר במייל, כדי שאי אפשר יהיה לנצל את הטופס לשליחת הודעות לאחרים
export const confirmationMail = ({ client, inquiry }) => ({
  to: client.email,
  subject: 'הפנייה שלך התקבלה',
  text: [
    'שלום רב,', '',
    `הפנייה שלך התקבלה, ומספרה ${reference(inquiry)}.`,
    `נושא הטיפול: ${CATEGORIES[inquiry.category]}.`,
    `נחזור אליך ${RESPONSE_TIME[inquiry.priority]}.`, '',
    'אם לא פנית אלינו, אפשר להתעלם מההודעה.',
  ].join('\n'),
});

export const urgentMail = ({ to, inquiry }) => ({
  to, subject: `פנייה דחופה ${reference(inquiry)}`,
  text: `התקבלה פנייה דחופה בנושא ${CATEGORIES[inquiry.category]}. הפרטים במערכת.`,
});

export const failureMail = ({ to, action, detail }) => ({
  to, subject: 'תקלה במערכת הפניות', text: `פעולה: ${action}\nפירוט: ${detail}\nהפירוט המלא ביומן שבלוח הבקרה.`,
});

export const reference = (inquiry) => inquiry.id.slice(0, 8).toUpperCase();
