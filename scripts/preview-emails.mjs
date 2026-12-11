#!/usr/bin/env node
// Writes self-contained preview pages of every email in the JCC and Printing journeys, built
// from the REAL templates (server/utils/emailService.js), so what you see is what is sent.
//
//   npm run preview:emails   →   docs/email-previews/jcc-journey.html
//                                docs/email-previews/printing-journey.html
//
// Uses a throwaway database (the service imports the app database module), sample data only,
// and nothing is sent.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmpDb = path.join(os.tmpdir(), `infloai-email-preview-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.APP_BASE_URL = 'https://infloai.example.invalid';

const { emailTemplates: T } = await import(pathToFileURL(path.join(root, 'server/utils/emailService.js')).href);
const { htmlFor } = await import(pathToFileURL(path.join(root, 'server/logistics/notify.js')).href);

const logo = `data:image/png;base64,${fs.readFileSync(path.join(root, 'server/assets/email/lt-logo-white.png')).toString('base64')}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ─── Sample people and data ───────────────────────────────────────────────────
const claimant = { name: 'Rahul Sharma' };
const manager = { name: 'Meera Joshi' };
const finalApprover = { name: 'Arun Kulkarni' };
const voucher = {
  voucherId: 142, voucherRequestId: 'JCC-2026-0142', claimedBy: claimant.name, creatorPsNumber: '20012345',
  expenseBookingLocation: 'Powai', supplier: 'Sai Printers Pvt Ltd', basicAmount: '42,500.00', grossAmount: '50,150.00',
  invoiceNumber: 'INV/26/1180', invoiceDate: '2026-11-18', natureOfExpenses: 'Printing & Stationery',
  approveLink: 'https://infloai.example.invalid/approve/9f3c1a', jccLink: 'https://infloai.example.invalid/api/jcc/download-jcc-pdf/142',
};
const pj = {
  jobNumber: 'PJ-2026-0087', requestId: 'REQ-311', requestorName: 'Anita Desai', projectName: 'Metro Line 4', debitCode: 'DC-4471',
  documentCount: 3, operatorName: 'Vikas Patil', recipientName: 'Anita Desai', approvedByName: 'Anita Desai', handedOverBy: 'Printing Coordinator',
  receivedBy: 'Anita Desai', sampleSize: 1, remaining: 49, reworkId: 'RW-12', versionNo: 2, modifiedPages: '12, 14-16',
  additionalPages: 2, insertPosition: 'After page 20', changeDescription: 'Updated tariff table.',
};

// ─── The journeys: step → who is emailed → the email they receive ─────────────
const jccJourney = [
  { title: '1 · The claimant submits the JCC', when: 'Claimant clicks Submit on a new JCC.', mails: [
    ['Claimant', T.jccCreatedCreator(voucher, claimant)],
    ['Manager (Level 1 approver)', T.jccCreatedApprover1(voucher, claimant)],
  ] },
  { title: '2 · The manager approves at Level 1', when: 'Manager clicks Approve (in the portal or from the email button).', mails: [
    ['Claimant', T.jccApprovedCreator(voucher, manager, 'Level 1 Manager')],
    ['Manager (confirmation of their own action)', T.jccApprovedApprover(voucher, manager, 'Level 1 Manager')],
    ['Final approver', T.jccPendingFinalApproval(voucher, claimant)],
  ] },
  { title: '3 · The final approver approves', when: 'Final approver clicks Approve. The JCC is now fully approved.', mails: [
    ['Claimant and Manager', T.jccFinalApprovedNotice(voucher, finalApprover)],
    ['Final approver (confirmation of their own action)', T.jccApprovedApprover(voucher, finalApprover, 'Final Approver')],
    ['Buyer (only when the JCC is against a PO) — PDF attached', T.jccBuyerApproved({ buyerName: 'Sneha Rao', poNumber: 'PO-4500123', supplier: voucher.supplier, amount: voucher.basicAmount, invoiceNumber: voucher.invoiceNumber, jccId: 'JCC142', pdfLink: voucher.jccLink, hasInvoice: true })],
  ] },
  { title: '4 · The JCC is shared with the supplier (optional)', when: 'Someone sends the approved JCC PDF to the supplier for acknowledgement.', mails: [
    ['Supplier', T.jccSupplierDispatch({ voucherRef: 'JCC142', supplierName: voucher.supplier, invoiceNumber: voucher.invoiceNumber, amount: voucher.basicAmount, ackUrl: 'https://infloai.example.invalid/supplier-ack/abc', pdfUrl: voucher.jccLink, expiryLabel: '17/12/2026, 5:30:00 pm' })],
    ['Supplier (after they respond)', T.jccSupplierAckReceipt({ voucherRef: 'JCC142', supplierName: voucher.supplier, actionLabel: 'Acknowledged', remarks: 'Received, thank you.' })],
    ['Claimant, Manager and Final approver (after the supplier responds)', T.jccSupplierAckInternal({ recipientName: claimant.name, voucherRef: 'JCC142', actionLabel: 'Acknowledged', supplierName: voucher.supplier, supplierEmail: 'accounts@saiprinters.example.invalid', remarks: 'Received, thank you.' })],
  ] },
  { title: 'Other paths · the JCC is rejected, questioned or chased', when: 'These replace or interrupt the steps above.', mails: [
    ['Claimant — rejected at Level 1 or at Final approval', T.jccRejectedCreator(voucher, manager, 'Level 1 Manager', 'Invoice date does not match the PO. Please correct and resubmit.')],
    ['Claimant — an approver asks for more information', T.jccInfoRequested({ jccId: 'JCC-2026-0142', requesterName: manager.name, note: 'Please attach the delivery challan.' })],
    ['Approver — automatic reminder when approval is overdue', T.jccApprovalReminder(voucher, manager, 'Level 1')],
    ['Approver — the claimant nudges them from the portal', T.jccManualReminder({ jccId: 'JCC-2026-0142', requesterName: claimant.name, level: 2, supplier: voucher.supplier, amount: 42500 })],
  ] },
];

const printingJourney = [
  { title: '1 · A print job is submitted', when: 'Requestor submits a printing job.', mails: [['Printing coordinator(s)', T.printJobSubmitted(pj)]] },
  { title: '2 · The coordinator reviews it', when: 'One of the three outcomes below.', mails: [
    ['Requestor — accepted', T.printJobAccepted(pj)],
    ['Requestor — returned for correction', T.printJobReturned({ ...pj, reason: 'Page 12 is missing the stamp.' })],
    ['Requestor — rejected', T.printJobRejected({ ...pj, reason: 'Duplicate of PJ-2026-0071.' })],
  ] },
  { title: '3 · An operator is assigned', when: 'Coordinator assigns the job to a printer operator.', mails: [['Operator', T.printJobAssignedOperator(pj)]] },
  { title: '4 · The sample set is checked', when: 'Operator runs a sample; the rest of the job is held until the requestor decides.', mails: [
    ['Requestor and coordinator(s)', T.printSampleReady(pj)],
    ['Operator — sample approved', T.printSampleApproved(pj)],
    ['Operator and coordinator(s) — sample rejected', T.printSampleRejected({ ...pj, sampleNotes: 'Colour too dark on page 3.' })],
  ] },
  { title: '5 · Printing finishes and the job is handed over', when: 'Operator completes the run; coordinator hands the job over.', mails: [
    ['Requestor and coordinator(s)', T.printPrintingCompleted(pj)],
    ['Requestor and coordinator(s) — ready for collection', T.printJobReady(pj)],
    ['Requestor — please confirm receipt', T.printJobAwaitingReceipt(pj)],
    ['Coordinator(s) — requestor confirmed receipt', T.printJobReceiptConfirmed(pj)],
  ] },
  { title: 'Other path · proof copy and rework', when: 'The requestor wants changes after seeing the proof.', mails: [
    ['Requestor — proof copy ready', T.printProofReleased(pj)],
    ['Coordinator(s) — requestor sent a revised PDF', T.printReworkRequested(pj)],
    ['Operator — rework assigned', T.printReworkAssigned(pj)],
    ['Coordinator(s) — rework printed', T.printReworkCompleted(pj)],
  ] },
];

const logisticsJourney = [
  { title: 'Logistics notifications', when: 'Sent from the Logistics outbox when the event happens (each can be switched off per event).', mails: [
    ['Approvers — a material request needs approval', { subject: 'New material request RQ-000012', html: htmlFor('New material request RQ-000012', 'Site Office – Pune requested 500 pcs of Pen.', [['Request', 'RQ-000012'], ['From', 'Site Office – Pune'], ['Items', 'Pen × 500 pcs']], 'request_created') }],
    ['Requester — dispatched, in transit', { subject: 'Dispatch TR-000123 is on its way', html: htmlFor('Dispatch TR-000123 is on its way', '500 pcs of Pen were dispatched from Main Store to Site Office – Pune.', [['Transfer', 'TR-000123'], ['From', 'Main Store'], ['To', 'Site Office – Pune']], 'dispatch_created') }],
    ['Manager — shortage or damage reported on receipt', { subject: 'Shortage reported on TR-000123', html: htmlFor('Shortage reported on TR-000123', 'Site Office – Pune received 480 of 500 pcs of Pen. 20 pcs reported missing.', [['Transfer', 'TR-000123'], ['Missing', '20 pcs']], 'receipt_discrepancy') }],
    ['Sender — received in full', { subject: 'TR-000123 received', html: htmlFor('TR-000123 received', 'Site Office – Pune confirmed receipt of 500 pcs of Pen.', [['Transfer', 'TR-000123'], ['Received', '500 pcs']], 'receipt_confirmed') }],
  ] },
];

const otherJourney = [
  { title: 'Feedback', when: 'Someone submits feedback; the admins who triage it are emailed.', mails: [
    ['Admins — new feedback submitted', T.feedbackSubmitted({ recipientName: 'Admin', submissionId: 24, submittedByName: 'Rahul Sharma', feedbackTypeLabel: 'Bug report', title: 'Export button does nothing on Track Claims', modulePath: 'Track Claims' })],
  ] },
  { title: 'Asset return tracking', when: 'Sent by the daily scheduler for assets that are due back or late.', mails: [
    ['Return-tracker contacts — due soon', T.assetReturnReminder({ assetUid: 'AST-0042', isOverdue: false, message: 'Asset AST-0042 is due back in 2 days.', vendorName: 'Sai Printers Pvt Ltd', assignedToName: 'Rahul Sharma', startDate: '2026-11-20', expectedReturnDate: '2026-12-12' })],
    ['Return-tracker contacts — overdue', T.assetReturnReminder({ assetUid: 'AST-0042', isOverdue: true, message: 'Asset AST-0042 is 3 days overdue.', vendorName: 'Sai Printers Pvt Ltd', assignedToName: 'Rahul Sharma', startDate: '2026-11-20', expectedReturnDate: '2026-12-12' })],
  ] },
];

// ─── Page ─────────────────────────────────────────────────────────────────────
const card = ([who, mail], n) => `
  <article class="mail">
    <div class="to"><span class="chip">To</span> ${esc(who)}</div>
    <div class="subj"><b>Subject:</b> ${esc(mail.subject)}</div>
    <iframe title="${esc(mail.subject)}" srcdoc="${esc(mail.html.replace(/cid:infloai-lt-logo/g, logo))}" scrolling="no"></iframe>
  </article>`;

const page = (title, intro, steps, nav = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
  :root{color-scheme:light}
  body{margin:0;background:#D8DEE9;font:15px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#1F2937}
  header,.step{max-width:820px;margin:0 auto;padding:0 16px}
  header{padding-top:28px}
  h1{margin:0 0 4px;font-size:26px;color:#1B2A5E} header p{margin:0 0 8px;color:#475569}
  .group h1{margin:36px 0 0;padding-bottom:6px;border-bottom:2px solid #1B2A5E}
  nav{margin:10px 0 0;display:flex;gap:8px;flex-wrap:wrap} nav a{background:#1B2A5E;color:#fff;text-decoration:none;border-radius:6px;padding:6px 12px;font-size:14px}
  .step{margin-top:32px} .step h2{margin:0;font-size:19px;color:#1B2A5E}
  .when{margin:2px 0 12px;color:#475569;font-size:14px}
  .mail{background:#fff;border-radius:10px;margin:0 0 18px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,.12)}
  .to{padding:10px 16px 0;font-size:14px;font-weight:600} .chip{background:#E9F1FC;color:#1B4F9C;border-radius:4px;padding:1px 7px;font-size:12px;margin-right:4px}
  .subj{padding:4px 16px 10px;font-size:14px;border-bottom:1px solid #E5E7EB}
  iframe{display:block;width:100%;height:700px;border:0;background:#EEF1F6}
  footer{max-width:820px;margin:28px auto 40px;padding:0 16px;color:#64748B;font-size:13px}
</style></head><body>
<header><h1>${esc(title)}</h1><p>${intro}</p>${nav}</header>
${steps.map((s) => s.group ? `<div class="step group" id="${esc(s.id)}"><h1>${esc(s.group)}</h1></div>` : `<section class="step"><h2>${esc(s.title)}</h2><p class="when">${esc(s.when)}</p>${s.mails.map(card).join('')}</section>`).join('')}
<footer>Rendered from the real templates with sample data. Nothing here was sent.</footer>
<script>
  // Size each preview to its content once it has loaded.
  document.querySelectorAll('iframe').forEach(function (f) {
    var fit = function () { try { f.style.height = '40px'; f.style.height = (Math.ceil(f.contentDocument.body.getBoundingClientRect().height) + 24) + 'px'; } catch (e) {} };
    f.addEventListener('load', fit); setTimeout(fit, 150);
  });
</script></body></html>`;

const outDir = path.join(root, 'docs/email-previews');
fs.mkdirSync(outDir, { recursive: true });
const files = {
  'jcc-journey.html': page('JCC emails, from submission to approval', 'Every email a JCC can trigger, in the order it happens, and who receives each one.', jccJourney),
  'printing-journey.html': page('Printing emails, from request to receipt', 'Every email a print job can trigger, in the order it happens, and who receives each one.', printingJourney),
  'all-emails.html': page('All InFloAI emails', 'Every email the system sends, grouped by module. Rendered from the real templates with sample data.', [
    { group: 'JCC', id: 'jcc' }, ...jccJourney,
    { group: 'Printing', id: 'printing' }, ...printingJourney,
    { group: 'Logistics', id: 'logistics' }, ...logisticsJourney,
    { group: 'Feedback and asset tracking', id: 'other' }, ...otherJourney,
  ], '<nav><a href="#jcc">JCC</a><a href="#printing">Printing</a><a href="#logistics">Logistics</a><a href="#other">Feedback &amp; assets</a></nav>'),
  'logistics-notifications.html': page('Logistics notification emails', 'The emails the Logistics module sends.', logisticsJourney),
};
for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(outDir, name), body);
for (const suffix of ['', '-wal', '-shm']) { try { fs.rmSync(`${tmpDb}${suffix}`, { force: true }); } catch { /* ignore */ } }
console.log(`Wrote ${Object.keys(files).length} pages to ${path.relative(root, outDir)}/`);
process.exit(0);
