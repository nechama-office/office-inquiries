import { $, api, submitForm } from './common.js';

submitForm($('form'), async (data) => {
  const user = await api('POST', '/login', data);
  location.href = user.role === 'manager' ? '/dashboard' : '/inquiries';
});
