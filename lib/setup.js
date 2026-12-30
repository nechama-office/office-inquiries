import { createApp } from './app.js';
import { claudeClassifier } from './ai.js';
import { smtpMailer } from './mail.js';
import { storeFromEnv } from './store.js';

export const appFromEnv = (env = process.env) => createApp({
  store: storeFromEnv(env),
  classify: env.ANTHROPIC_API_KEY ? claudeClassifier() : null,
  sendMail: smtpMailer(env),
  secret: env.SESSION_SECRET,
  alertEmail: env.ALERT_EMAIL,
  secure: Boolean(env.VERCEL),
});
