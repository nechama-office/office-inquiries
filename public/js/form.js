import { $, api, submitForm } from './common.js';

submitForm($('form'), async (data) => {
  const { reference, mail_sent } = await api('POST', '/inquiries', data);
  $('ref').textContent = reference;
  $('mail-note').textContent = mail_sent
    ? 'שלחנו אישור לכתובת המייל שמסרת.'
    : 'הפנייה נשמרה, אבל לא נשלח אישור במייל. כדאי לשמור את מספר הפנייה.';
  $('form').hidden = true;
  $('done').hidden = false;
  $('done').focus();
});
