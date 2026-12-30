export const STATUS = { new: 'חדשה', in_progress: 'בטיפול', done: 'טופלה' };
export const CATEGORY = { quote: 'הצעת מחיר', support: 'שירות ותמיכה', billing: 'תשלומים וחשבוניות', meeting: 'תיאום פגישה', other: 'אחר' };
export const PRIORITY = { urgent: 'דחופה', normal: 'רגילה', low: 'נמוכה' };

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export async function api(method, path, body) {
  let res, data;
  try {
    res = await fetch('/api' + path, {
      method, body: body && JSON.stringify(body), headers: body ? { 'Content-Type': 'application/json' } : {},
    });
    data = await res.json();
  } catch {
    throw Object.assign(new Error('אין כרגע חיבור לשרת. אפשר לנסות שוב בעוד רגע.'), { fields: {} });
  }
  if (!res.ok) throw Object.assign(new Error(data.error), { fields: data.fields ?? {}, status: res.status });
  return data;
}

export function showError(id, error) {
  $(id).textContent = error.message;
  $(id).hidden = false;
}

export function submitForm(form, send) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    const inputs = [...form.querySelectorAll('[name]')];
    $('form-error').hidden = true;
    for (const i of inputs) { i.removeAttribute('aria-invalid'); $(i.name + '-error').textContent = ''; }
    button.disabled = true;
    try {
      await send(Object.fromEntries(inputs.map((i) => [i.name, i.value.trim()])));
    } catch (error) {
      showError('form-error', error);
      const bad = inputs.filter((i) => error.fields?.[i.name]);
      for (const i of bad) { i.setAttribute('aria-invalid', 'true'); $(i.name + '-error').textContent = error.fields[i.name]; }
      bad[0]?.focus();
    } finally {
      button.disabled = false;
    }
  });
}

// מסכי הצוות. ההרשאות נבדקות בשרת, וכאן רק נבנה התפריט
export async function staffPage() {
  let user;
  try { user = await api('GET', '/me'); } catch (error) {
    if (error.status === 401) location.replace('/login');
    else showError('page-error', error);
    return new Promise(() => {});
  }
  const link = (href, text) => {
    const a = el('a', { href, textContent: text });
    if (location.pathname.startsWith(href)) a.setAttribute('aria-current', 'page');
    return a;
  };
  const out = el('button', { type: 'button', className: 'link', textContent: 'יציאה' });
  out.onclick = async () => {
    try { await api('POST', '/logout'); location.href = '/login'; } catch (error) { showError('page-error', error); }
  };
  $('nav').replaceChildren(link('/inquiries', 'פניות'), ...(user.role === 'manager' ? [link('/dashboard', 'לוח בקרה')] : []), el('span', {}, user.name), out);
  return user;
}

export const date = (iso) => new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
