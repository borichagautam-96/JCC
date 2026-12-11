import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEmail, html, esc, dear, portalUrl, withLogo, LOGO_CID } from '../utils/emailLayout.js';
import emailService from '../utils/emailService.js';
import { htmlFor } from '../logistics/notify.js';

const T = emailService.emailTemplates;

// Templates that take one prepared payload object (built in routes/jcc.js).
const payloads = {
  jccSupplierDispatch: { voucherRef: 'JCC142', supplierName: 'Sai', invoiceNumber: 'INV/1', amount: '42,500.00', ackUrl: 'https://x.invalid/ack', pdfUrl: 'https://x.invalid/pdf', expiryLabel: '17/12/2026' },
  jccSupplierAckReceipt: { voucherRef: 'JCC142', supplierName: 'Sai', actionLabel: 'Acknowledged', remarks: 'ok' },
  jccSupplierAckInternal: { recipientName: 'Rahul', voucherRef: 'JCC142', actionLabel: 'Rejected', supplierName: 'Sai', supplierEmail: 's@x.invalid', remarks: 'no' },
  jccBuyerApproved: { buyerName: 'Sneha', poNumber: 'PO-1', supplier: 'Sai', amount: '1', invoiceNumber: 'I', jccId: 'JCC142', pdfLink: 'https://x.invalid/pdf', hasInvoice: true },
  jccInfoRequested: { jccId: 'JCC-2026-0142', requesterName: 'Meera', note: 'Attach the challan' },
  feedbackSubmitted: { recipientName: 'Admin', submissionId: 24, submittedByName: 'Rahul', feedbackTypeLabel: 'Bug report', title: 'T', modulePath: 'Track Claims' },
  assetReturnReminder: { assetUid: 'AST-1', isOverdue: true, message: 'late', vendorName: 'V', assignedToName: 'A', startDate: '2026-11-01', expectedReturnDate: '2026-12-01' },
  jccManualReminder: { jccId: 'JCC-2026-0142', requesterName: 'Rahul', level: 2, supplier: 'Sai', amount: 42500 },
};

const voucher = {
  voucherId: 7, voucherRequestId: 'JCC-2026-0142', claimedBy: 'Rahul Sharma', creatorPsNumber: '20012345',
  expenseBookingLocation: 'Powai', supplier: 'Sai Printers', basicAmount: '42,500.00', grossAmount: '50,150.00',
  invoiceNumber: 'INV/1', invoiceDate: '2026-11-18', natureOfExpenses: 'Printing', approveLink: 'https://x.invalid/approve/abc',
};
const pj = {
  jobNumber: 'PJ-1', requestId: 'R-1', requestorName: 'Anita', projectName: 'Metro', debitCode: 'DC', documentCount: 3,
  operatorName: 'Vikas', reason: 'why', sampleSize: 1, remaining: 4, reworkId: 'RW-1', versionNo: 2,
  modifiedPages: '1-2', additionalPages: 0, insertPosition: 'p3', changeDescription: 'x', sampleNotes: 'n',
};

// The wording of every subject is part of the workflow (people filter and search on it).
test('every email keeps its original subject line', () => {
  const expected = [
    [T.jccCreatedCreator(voucher, { name: 'A' }), 'JCC JCC-2026-0142 Submitted Successfully'],
    [T.jccCreatedApprover1(voucher, { name: 'A' }), 'JCC-2026-0142 has been submitted by Rahul Sharma for approval'],
    [T.jccCreatedFinalApprover(voucher, { name: 'A' }), 'JCC-2026-0142 submitted — Your Final Approval will be required'],
    [T.jccPendingFinalApproval(voucher, { name: 'A' }), 'JCC-2026-0142 — Action Required: Final Approval Pending'],
    [T.jccApprovedCreator(voucher, { name: 'A' }, 'Final Approver'), 'JCC-2026-0142 has been successfully approved'],
    [T.jccApprovedCreator(voucher, { name: 'A' }, 'Manager'), 'JCC-2026-0142 has been approved at Level 1'],
    [T.jccFinalApprovedNotice(voucher, { name: 'Boss' }), 'JCC-2026-0142 has been successfully approved by Boss'],
    [T.jccApprovedApprover(voucher, { name: 'A' }, 'Manager'), 'Confirmation: You have approved JCC-2026-0142'],
    [T.jccRejectedCreator(voucher, { name: 'R' }, 'Level 1', 'no'), 'JCC-2026-0142 has been Rejected'],
    [T.jccApprovalReminder(voucher, { name: 'A' }, 'Level 1'), '[Reminder] JCC-2026-0142 is pending Level 1 approval'],
    [T.printJobSubmitted(pj), 'New Printing Job PJ-1 awaiting verification'],
    [T.printJobAccepted(pj), 'Printing Job PJ-1 accepted'],
    [T.printJobReturned(pj), 'Printing Job PJ-1 returned for correction'],
    [T.printJobRejected(pj), 'Printing Job PJ-1 rejected'],
    [T.printJobAssignedOperator(pj), 'Print Job PJ-1 assigned to you'],
    [T.printJobReady(pj), 'Printing Job PJ-1 is ready for collection'],
    [T.printProofReleased(pj), 'Proof copy ready for review — PJ-1 V2'],
    [T.printPrintingCompleted(pj), 'Printing completed — PJ-1'],
    [T.printSampleReady(pj), 'Action needed: approve the sample set — PJ-1'],
    [T.printSampleApproved(pj), 'Sample approved — print the remaining 4 set(s) of PJ-1'],
    [T.printSampleRejected(pj), 'Sample rejected — hold PJ-1'],
    [T.printReworkAssigned(pj), 'Rework RW-1 assigned — PJ-1 V2'],
    [T.printReworkRequested(pj), 'Rework requested — PJ-1 V2'],
    [T.printReworkCompleted(pj), 'Rework RW-1 completed — PJ-1 V2'],
    [T.printJobAwaitingReceipt(pj), 'Please confirm you received Printing Job PJ-1'],
    [T.printJobCompleted(pj), 'Printing Job PJ-1 completed'],
    [T.printJobReceiptConfirmed(pj), 'Printing Job PJ-1 — receipt confirmed'],
  ];
  for (const [mail, subject] of expected) assert.equal(mail.subject, subject);

  assert.equal(T.jccSupplierDispatch(payloads.jccSupplierDispatch).subject, 'Action Required: JCC142 JCC PDF Acknowledgement');
  assert.equal(T.jccSupplierAckReceipt(payloads.jccSupplierAckReceipt).subject, 'Confirmation: JCC142 marked as Acknowledged');
  assert.equal(T.jccSupplierAckInternal(payloads.jccSupplierAckInternal).subject, 'JCC142 supplier response: Rejected');
  assert.equal(T.jccBuyerApproved(payloads.jccBuyerApproved).subject, 'JCC142 approved for PO PO-1');
  assert.equal(T.jccInfoRequested(payloads.jccInfoRequested).subject, 'JCC-2026-0142 — More information needed before approval');
  assert.equal(T.feedbackSubmitted(payloads.feedbackSubmitted).subject, '[Feedback] #24 Bug report submitted');
  assert.equal(T.assetReturnReminder(payloads.assetReturnReminder).subject, '[Overdue] Asset AST-1 return overdue');
  assert.equal(T.assetReturnReminder({ ...payloads.assetReturnReminder, isOverdue: false }).subject, '[Reminder] Asset AST-1 return due soon');
  assert.equal(T.jccManualReminder(payloads.jccManualReminder).subject, 'Reminder: JCC-2026-0142 is still pending your approval');
});

test('every template renders the shared layout with no leftover placeholders', () => {
  const all = Object.entries(T).map(([name, fn]) => {
    const mail = payloads[name] ? fn(payloads[name])
      : /^print/.test(name) ? fn(pj)
      : name === 'jccApprovedCreator' || name === 'jccApprovedApprover' ? fn(voucher, { name: 'A' }, 'Final Approver')
      : name === 'jccRejectedCreator' || name === 'voucherRejected' ? fn(voucher, { name: 'R' }, 'Level 1', 'reason')
      : name === 'jccApprovalReminder' ? fn(voucher, { name: 'A' }, 'Level 1')
      : fn(voucher, { name: 'A' });
    return [name, mail];
  });
  assert.ok(all.length >= 33);
  for (const [name, mail] of all) {
    assert.ok(mail.html.includes('InFloAI &middot;'), `${name}: uses the shared header`);
    assert.ok(mail.html.includes(`cid:${LOGO_CID}`), `${name}: carries the logo`);
    assert.ok(mail.html.includes('system-generated message'), `${name}: has the footer`);
    assert.ok(!/undefined|\[object|NaN/.test(mail.html), `${name}: no undefined/[object]/NaN in the output`);
  }
});

test('the logo travels as an inline attachment, alongside any attachments already requested', () => {
  const out = withLogo(`<img src="cid:${LOGO_CID}">`, [{ filename: 'a.pdf', content: 'x' }]);
  assert.equal(out.length, 2);
  const logo = out.find((a) => a.cid === LOGO_CID);
  assert.ok(logo && logo.content.length > 1000 && logo.contentType === 'image/png');
  assert.equal(withLogo('<p>no logo here</p>', undefined), undefined);
});

test('user-supplied text is escaped, never injected as markup', () => {
  const evil = '<img src=x onerror=alert(1)> & "quoted"';
  const out = renderEmail({
    module: 'JCC Automation', status: { kind: 'info', label: evil }, greeting: dear(evil), intro: evil,
    callout: { kind: 'danger', title: evil, body: evil }, rows: [[evil, evil]], after: evil,
    cta: { label: evil, href: 'https://x.invalid/?a=1&b="2"' },
  });
  assert.ok(!out.includes('<img src=x'), 'raw tag must not survive');
  assert.ok(out.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quoted&quot;'));
  assert.ok(out.includes('href="https://x.invalid/?a=1&amp;b=&quot;2&quot;"'), 'attribute values are escaped');
  assert.equal(String(html`<b>${evil}</b>`), `<b>${esc(evil)}</b>`);
  // The Logistics email takes free text too.
  assert.ok(!htmlFor('<script>x</script>', '<b>t</b>', [['<i>k</i>', '<u>v</u>']], 'low_stock').includes('<script>'));
});

test('the status bar follows the meaning of the email', () => {
  assert.match(T.jccRejectedCreator(voucher, { name: 'R' }, 'Level 1', '').html, /Request Rejected/);
  assert.match(T.jccApprovedCreator(voucher, { name: 'A' }, 'Final Approver').html, /Request Approved/);
  assert.match(T.printSampleRejected(pj).html, /Sample Rejected/);
  assert.match(htmlFor('t', 'x', [], 'delivery_overdue'), /Delivery Overdue/);
  assert.match(htmlFor('t', 'x', [], 'something_new'), /Notification/);
});

test('approve links and portal links are preserved, and no dead "#" links remain', () => {
  const approver = T.jccCreatedApprover1(voucher, { name: 'A' }).html;
  assert.ok(approver.includes('href="https://x.invalid/approve/abc"'), 'the one-click approve link is intact');
  for (const mail of [approver, T.jccPendingFinalApproval(voucher, { name: 'A' }).html, T.jccApprovedCreator(voucher, { name: 'A' }, 'Final Approver').html]) {
    assert.ok(!/href="#"/.test(mail), 'no placeholder links');
  }
  const prev = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = 'https://infloai.invalid/';
  try {
    assert.equal(portalUrl('/hub'), 'https://infloai.invalid/hub');
    assert.ok(T.printJobAccepted(pj).html.includes('href="https://infloai.invalid/hub"'));
  } finally {
    if (prev === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = prev;
  }
  delete process.env.APP_BASE_URL;
  assert.equal(portalUrl('/hub'), '', 'without APP_BASE_URL no portal button is emitted');
  assert.ok(!T.printJobAccepted(pj).html.includes('Open Printing Portal'));
});
