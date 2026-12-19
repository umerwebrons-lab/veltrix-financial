/** Outgoing e-mail through any SMTP server (nodemailer, free). Optional: without SMTP_URL, Veltrix only notifies in the app. */
import nodemailer from "nodemailer";

export type Mail = { to: string; subject: string; text: string; html: string };
export interface Mailer { send(mail: Mail): Promise<void> }

let override: Mailer | null | undefined;
let cached: { url: string; mailer: Mailer } | null = null;

export function getMailer(): Mailer | null {
  if (override !== undefined) return override;
  const url = process.env["SMTP_URL"];
  if (!url) return null;
  if (cached?.url === url) return cached.mailer;
  const transport = nodemailer.createTransport(url, { from: process.env["EMAIL_FROM"] || "Veltrix <no-reply@localhost>" });
  const mailer: Mailer = { async send(m) { await transport.sendMail(m); } };
  cached = { url, mailer };
  return mailer;
}

/** Tests only: a fake mailer, null for "not configured", undefined to go back to the environment. */
export function setMailer(m: Mailer | null | undefined): void { override = m; }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Where links in e-mails point. Only from the settings, never from a request: a forged Host header must not end up in a link. */
const base = () => (process.env["APP_URL"] ?? "http://localhost:3000").replace(/\/$/, "");

function compose(m: { to: string; title: string; body: string | null; button: string; path: string; footer: string }): Mail {
  const url = `${base()}${m.path}`;
  // Mail clients don't show SVG, so the logo is a hosted PNG, and the name beside it is text in case images are off.
  const mark = base().startsWith("https://") ? `<img src="${esc(base())}/brand/icon-192.png" width="32" height="32" alt="" style="vertical-align:middle;margin-right:10px;border:0">` : "";
  return {
    to: m.to, subject: m.title.replace(/[\r\n]+/g, " "),
    text: [m.title, m.body, `${m.button}: ${url}`, m.footer].filter(Boolean).join("\n\n"),
    html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;color:#0F172A">
<p style="font-size:22px;font-weight:800;letter-spacing:-.04em;margin:24px 0">${mark}<span style="vertical-align:middle">veltrix<span style="color:#4F46E5">.</span></span></p>
<p style="font-size:17px;font-weight:700;margin:0 0 8px">${esc(m.title)}</p>
${m.body ? `<p style="font-size:14px;line-height:1.5;color:#334155;margin:0 0 20px">${esc(m.body)}</p>` : ""}
<p><a href="${esc(url)}" style="display:inline-block;background:#4F46E5;color:#fff;text-decoration:none;font-size:14px;padding:10px 16px;border-radius:6px">${esc(m.button)}</a></p>
<p style="font-size:12px;color:#64748B;margin-top:28px">${esc(m.footer)}</p></div>`,
  };
}

export const notificationMail = (n: { to: string; title: string; body: string | null; href: string | null; organization: string }): Mail =>
  compose({ to: n.to, title: n.title, body: n.body, button: "Open in Veltrix", path: n.href ?? "", footer: `Sent by Veltrix for ${n.organization}.` });

export const invitationMail = (i: { to: string; organization: string; role: string; token: string }): Mail =>
  compose({ to: i.to, title: `You're invited to ${i.organization} on Veltrix`, body: `Your access level: ${i.role}. The link works once and expires in 7 days.`, button: "Accept invitation", path: `/invite/${i.token}`, footer: "If you weren't expecting this, you can ignore it." });

export const resetMail = (r: { to: string; token: string }): Mail =>
  compose({ to: r.to, title: "Choose a new Veltrix password", body: "The link works once and expires in one hour. You'll still need your verification code to sign in.", button: "Choose a new password", path: `/reset-password/${r.token}`, footer: "If you didn't ask for this, you can ignore it. Your password stays as it is." });
