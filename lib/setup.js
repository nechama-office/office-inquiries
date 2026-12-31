import { createApp } from './app.js';
import { aiClassifier } from './ai.js';
import { smtpMailer } from './mail.js';
import { storeFromEnv } from './store.js';

export const appFromEnv = (env = process.env) => createApp({
  store: storeFromEnv(env),
  classify: env.VERCEL || env.AI_GATEWAY_API_KEY ? aiClassifier() : null,
  sendMail: smtpMailer(env),
  secret: env.SESSION_SECRET,
  alertEmail: env.ALERT_EMAIL,
  secure: Boolean(env.VERCEL),
});
