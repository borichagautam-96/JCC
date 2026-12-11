import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// One shared layout for every email InFloAI sends (JCC, Printing, Logistics, Feedback, reminders).
// Templates only describe WHAT to say (status, sentences, details, a button); this file decides
// how it looks. Nothing here decides who gets an email, when, or with which subject.
//
// Built for Outlook (Word rendering engine): nested tables, inline styles, bgcolor attributes,
// no flex/grid/shadows/web fonts. Rounded corners are a bonus where supported.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_FILE = path.resolve(__dirname, '../assets/email/lt-logo-white.png');
export const LOGO_CID = 'infloai-lt-logo';

let logoBuffer = null;
try { logoBuffer = fs.readFileSync(LOGO_FILE); } catch { logoBuffer = null; }

export const BRAND_NAME = () => (process.env.EMAIL_BRAND_NAME || 'L&T Precision Engineering & Systems').trim();

const NAVY = '#1B2A5E';
const STATUS = {
    success: { bg: '#E8F6EC', line: '#9AD5AB', text: '#1E7B34', dot: '#2E8B47', glyph: '&#10003;' },
    danger:  { bg: '#FDECEC', line: '#F0A8A8', text: '#B42318', dot: '#D92D20', glyph: '&#10005;' },
    warning: { bg: '#FFF4DC', line: '#F2CD7A', text: '#8A5A00', dot: '#D98E04', glyph: '!' },
    info:    { bg: '#E9F1FC', line: '#A9C6EE', text: '#1B4F9C', dot: '#2F6FD0', glyph: 'i' },
};
const BUTTON = { primary: NAVY, success: '#1E7B34', danger: '#B42318' };

// ─── Safe HTML building ───────────────────────────────────────────────────────
// Everything interpolated is escaped unless it was built with html`` / raw().
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const val = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v));
export const html = (strings, ...vals) => new Raw(strings.reduce((out, s, i) => out + s + (i < vals.length ? val(vals[i]) : ''), ''));
export const dear = (name, fallback = 'there') => html`Dear <strong>${name || fallback}</strong>,`;

export const portalUrl = (route = '/hub') => {
    const base = (process.env.APP_BASE_URL || '').trim().replace(/\/$/, '');
    return base ? `${base}${route}` : '';
};

// Attachments that must travel with the HTML. The logo is embedded (cid:) rather than linked so
// Outlook shows it without the "download pictures" prompt and it works for people off the network.
export const withLogo = (htmlBody, attachments) => {
    const list = Array.isArray(attachments) ? [...attachments] : [];
    if (logoBuffer && String(htmlBody || '').includes(`cid:${LOGO_CID}`)) {
        list.push({ filename: 'lt-logo.png', content: logoBuffer, contentType: 'image/png', cid: LOGO_CID, contentDisposition: 'inline' });
    }
    return list.length ? list : undefined;
};

// ─── Pieces ───────────────────────────────────────────────────────────────────
const FONT = "font-family:Arial,Helvetica,sans-serif;";
const para = (content) => `<p style="margin:0 0 12px;${FONT}font-size:14px;line-height:1.6;color:#1F2937;">${val(content)}</p>`;
const paras = (v) => (v == null ? '' : (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '').map(para).join(''));

const bannerHtml = () => `
    <tr><td bgcolor="${NAVY}" style="background:${NAVY};padding:14px 20px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            ${logoBuffer ? `<td valign="middle" style="padding-right:16px;"><img src="cid:${LOGO_CID}" width="52" height="52" alt="L&amp;T" style="display:block;border:0;width:52px;height:52px;"></td>
            <td valign="middle" width="1" style="width:1px;background:#6F7FB0;font-size:0;line-height:0;">&nbsp;</td>
            <td width="16" style="width:16px;font-size:0;">&nbsp;</td>` : ''}
            <td valign="middle" style="${FONT}font-size:20px;font-style:italic;font-weight:600;color:#FFFFFF;line-height:1.3;">${esc(BRAND_NAME())}</td>
        </tr></table>
    </td></tr>`;

const statusBar = (status) => {
    const c = STATUS[status.kind] || STATUS.info;
    return `
    <tr><td style="padding:0 24px 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.bg}" style="background:${c.bg};border:1px solid ${c.line};border-radius:6px;">
            <tr>
                <td width="34" valign="middle" style="padding:10px 0 10px 14px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                        <td width="26" height="26" align="center" valign="middle" bgcolor="${c.dot}" style="background:${c.dot};border-radius:13px;width:26px;height:26px;${FONT}font-size:15px;font-weight:700;color:#FFFFFF;line-height:26px;">${c.glyph}</td>
                    </tr></table>
                </td>
                <td valign="middle" style="padding:10px 14px 10px 10px;${FONT}font-size:17px;font-weight:700;color:${c.text};">${esc(status.label)}</td>
            </tr>
        </table>
    </td></tr>`;
};

const calloutHtml = (c) => {
    if (!c) return '';
    const k = STATUS[c.kind] || STATUS.info;
    return `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;"><tr>
            <td width="4" bgcolor="${k.dot}" style="width:4px;background:${k.dot};font-size:0;">&nbsp;</td>
            <td bgcolor="${k.bg}" style="background:${k.bg};padding:10px 14px;${FONT}font-size:14px;line-height:1.55;color:${k.text};">
                ${c.title ? `<strong>${val(c.title)}</strong>${c.body ? '<br>' : ''}` : ''}${c.body ? val(c.body) : ''}
            </td>
        </tr></table>`;
};

const rowsHtml = (rows, tableTitle) => {
    const list = (rows || []).filter(Boolean);
    if (!list.length) return '';
    const body = list.map(([label, value]) => `
            <tr>
                <td valign="top" width="34%" bgcolor="#EAF1FB" style="width:34%;background:#EAF1FB;padding:8px 12px;border:1px solid #C9D3E3;${FONT}font-size:14px;font-weight:700;color:${NAVY};">${esc(label)}</td>
                <td valign="top" style="padding:8px 12px;border:1px solid #C9D3E3;${FONT}font-size:14px;color:#1F2937;">${val(value === '' || value == null ? '-' : value)}</td>
            </tr>`).join('');
    return `
        ${tableTitle ? `<p style="margin:0 0 6px;${FONT}font-size:14px;font-weight:700;color:${NAVY};">${esc(tableTitle)}</p>` : ''}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0 0 16px;">${body}
        </table>`;
};

// One button, or several side by side (e.g. "Download PDF" + "Acknowledge").
const buttonHtml = (cta) => {
    const list = (Array.isArray(cta) ? cta : [cta]).filter((b) => b && b.href);
    if (!list.length) return '';
    return `
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 14px;"><tr>
            ${list.map((b, i) => {
        const colour = BUTTON[b.kind] || BUTTON.primary;
        return `${i ? '<td width="10" style="width:10px;font-size:0;">&nbsp;</td>' : ''}<td bgcolor="${colour}" align="center" style="background:${colour};border-radius:6px;padding:12px 30px;">
                <a href="${esc(b.href)}" target="_blank" style="${FONT}font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;display:inline-block;">${esc(b.label)}</a>
            </td>${b.hint ? `<td style="padding-left:12px;${FONT}font-size:12px;color:#6B7280;">${esc(b.hint)}</td>` : ''}`;
    }).join('')}
        </tr></table>`;
};

const linksHtml = (links) => {
    const list = (links || []).filter((l) => l && l.href);
    if (!list.length) return '';
    return `<p style="margin:0 0 14px;${FONT}font-size:14px;color:#1F2937;">${list.map((l) =>
        `<a href="${esc(l.href)}" target="_blank" style="color:#1F57D6;font-weight:700;text-decoration:none;">${esc(l.label)}</a>`).join('&nbsp;&nbsp;|&nbsp;&nbsp;')}</p>`;
};

// ─── The email ────────────────────────────────────────────────────────────────
//   module     "JCC Automation" | "Printing Portal" | "Logistics" …  → "InFloAI · <module>"
//   status     { kind: 'success'|'danger'|'warning'|'info', label }  → the coloured bar
//   greeting   html/text line, e.g. dear(name)
//   heading    optional bold headline under the bar
//   intro      paragraph or array of paragraphs (text is escaped; use html`` for bold etc.)
//   callout    { kind, title, body }  → a tinted note (reason, remarks, "do not print…")
//   rows       [[label, value], …]    → the details table, tableTitle optional
//   after      paragraph(s) after the table
//   cta        { label, href, kind, hint }   links  [{label, href}]
export const renderEmail = ({
    module: moduleName, status, greeting, heading, intro, callout, rows, tableTitle, after, cta, links, regards = true, preheader,
}) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>InFloAI</title></head>
<body style="margin:0;padding:0;background:#EEF1F6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#EEF1F6;">${esc(preheader || status?.label || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EEF1F6" style="background:#EEF1F6;"><tr><td align="center" style="padding:16px 8px;">
<table role="presentation" width="650" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:650px;background:#FFFFFF;border:1px solid #D5DCE8;">
    ${bannerHtml()}
    <tr><td style="padding:16px 24px 10px;${FONT}font-size:21px;font-weight:700;color:${NAVY};">InFloAI &middot; ${esc(moduleName || 'Portal')}</td></tr>
    ${status ? statusBar(status) : ''}
    <tr><td style="padding:2px 24px 6px;">
        ${greeting ? para(greeting) : ''}
        ${heading ? `<p style="margin:0 0 10px;${FONT}font-size:17px;font-weight:700;color:#111827;">${val(heading)}</p>` : ''}
        ${paras(intro)}
        ${calloutHtml(callout)}
        ${rowsHtml(rows, tableTitle)}
        ${paras(after)}
        ${buttonHtml(cta)}
        ${linksHtml(links)}
        ${regards ? `<p style="margin:6px 0 0;${FONT}font-size:14px;line-height:1.5;color:#1F2937;">Regards,<br><strong>InFloAI Team</strong></p>` : ''}
    </td></tr>
    <tr><td style="padding:16px 24px 20px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${NAVY};padding-top:10px;${FONT}font-size:12px;font-style:italic;color:#6B7280;line-height:1.5;">
            This is a system-generated message from InFloAI. Please do not reply to this email.<br>
            &copy; ${new Date().getFullYear()} L&amp;T &mdash; InFloAI
        </td></tr></table>
    </td></tr>
</table>
</td></tr></table>
</body></html>`;
