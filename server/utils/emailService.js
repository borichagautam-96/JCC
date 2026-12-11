import nodemailer from 'nodemailer';
import db from '../database.js';
import { formatStoredDateLong } from './datetime.js';
import { renderEmail, html, dear, portalUrl, withLogo } from './emailLayout.js';

// ─── SMTP Configuration (On-prem Exchange relay, no auth) ─────────────────────
const EMAIL_CONFIG = {
    host: process.env.SMTP_HOST || '172.16.128.51',
    port: Number(process.env.SMTP_PORT) || 25,
    secure: false,
    tls: { rejectUnauthorized: false },
    // No auth — open relay via on-prem Exchange
};

const SENDER_ADDRESS = process.env.SMTP_SENDER || 'PESDT@larsentoubro.com';

const createTransporter = () => {
    try {
        return nodemailer.createTransport(EMAIL_CONFIG);
    } catch (error) {
        console.error('[Email] Error creating transporter:', error);
        return null;
    }
};

// ─── Email Validation ─────────────────────────────────────────────────────────
const isValidEmail = (email) => {
    if (!email || typeof email !== 'string') return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
};

// ─── Email Event Logging ──────────────────────────────────────────────────────
const logEmailEvent = ({ recipient, subject, templateName, entityType, entityId, status, errorMessage, messageId }) => {
    try {
        db.prepare(`
            INSERT INTO email_event_logs (recipient, subject, template_name, entity_type, entity_id, status, error_message, message_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            recipient || null,
            subject || null,
            templateName || null,
            entityType || null,
            entityId || null,
            status,
            errorMessage || null,
            messageId || null
        );
    } catch (err) {
        console.error('[Email] Failed to log email event:', err.message);
    }
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Format date as "Thursday, October 16, 2025"
const formatInvoiceDate = (dateStr) => formatStoredDateLong(dateStr, dateStr || '-');

const JCC = 'JCC Automation';
const PRINTING = 'Printing Portal';

// The details table shown in every JCC email.
const jccRows = (voucher) => [
    ['JCC No.', voucher.voucherRequestId || '-'],
    ['Claimed By', `${voucher.claimedBy || '-'}${voucher.creatorPsNumber ? ` (${voucher.creatorPsNumber})` : ''}`],
    ['Location', voucher.expenseBookingLocation || '-'],
    ['Supplier', voucher.supplier || '-'],
    ['Basic Amount (INR)', voucher.basicAmount || '-'],
    ['Gross Amount (INR)', voucher.grossAmount || '-'],
    ['Invoice No.', voucher.invoiceNumber || '-'],
    ['Invoice Date', formatInvoiceDate(voucher.invoiceDate)],
    ['Nature of Expense', voucher.natureOfExpenses || '-'],
];

const getJccLink = (voucher) => {
    const baseUrl = (process.env.APP_BASE_URL || '').trim().replace(/\/$/, '');
    const explicitLink = (voucher?.jccLink || '').trim();
    if (explicitLink) return explicitLink;
    if (baseUrl && voucher?.voucherId) return `${baseUrl}/api/jcc/download-jcc-pdf/${voucher.voucherId}`;
    return '#';
};

const getJccDisplayId = (voucher) => {
    const raw = String(voucher?.voucherRequestId || '').trim();
    if (!raw) return 'JCC001';
    const digits = (raw.match(/\d+/g) || []).join('');
    if (!digits) return raw;
    return `JCC${String(Number.parseInt(digits, 10)).padStart(3, '0')}`;
};

// "Open InFloAI" link into the portal (only when APP_BASE_URL is configured).
const portalLinks = () => {
    const href = portalUrl('/hub');
    return href ? [{ label: 'Open InFloAI', href }] : [];
};
const jccViewButton = (voucher) => {
    const href = getJccLink(voucher);
    return href && href !== '#' ? { label: 'View JCC', href } : null;
};

// ─── Printing-module helpers ──────────────────────────────────────────────────
const printRows = (pj) => [
    ['Job No.', pj.jobNumber],
    ['Request ID', pj.requestId],
    ['Requestor', pj.requestorName],
    ['Project', pj.projectName],
    ['Debit Code', pj.debitCode],
    ['Documents', pj.documentCount],
    pj.operatorName ? ['Operator', pj.operatorName] : null,
].filter(Boolean).map(([k, v]) => [k, v ?? '-']);

const printCta = () => {
    const href = portalUrl('/hub');
    return href ? { label: 'Open Printing Portal', href } : null;
};

const reworkRows = (pj) => [
    ['Pages', pj.modifiedPages || '-'],
    ['Additional pages', pj.additionalPages ? `+${pj.additionalPages}` : 'None'],
    ['Insert position', pj.insertPosition || '—'],
];

// ─── Email Templates ──────────────────────────────────────────────────────────
// Each template returns { subject, html }. The subject lines are part of the workflow (people
// filter on them) — change the look in emailLayout.js, not the wording here.

export const emailTemplates = {

    // Sent to Creator on JCC submission
    jccCreatedCreator: (voucher, creator) => ({
        subject: `JCC ${voucher.voucherRequestId} Submitted Successfully`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'info', label: 'Submitted — Pending Approval' },
            greeting: dear(creator.name),
            intro: [html`<strong>${voucher.voucherRequestId}</strong> has been submitted successfully and is pending for approval.`, 'Its details are as follows:'],
            rows: jccRows(voucher),
            after: 'You will be notified once the JCC is reviewed by the approvers.',
            links: portalLinks(),
        }),
    }),

    // Sent to Manager (Approver 1) on JCC submission
    jccCreatedApprover1: (voucher, creator) => ({
        subject: `${voucher.voucherRequestId} has been submitted by ${voucher.claimedBy || creator.name} for approval`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'warning', label: 'Approval Required' },
            intro: html`${voucher.voucherRequestId} has been submitted by <strong>${voucher.claimedBy || creator.name}</strong> for your review and approval. Please find the details below for your reference:`,
            tableTitle: 'JCC Submission Details',
            rows: jccRows(voucher),
            cta: voucher.approveLink ? { label: '✓ Approve this JCC', href: voucher.approveLink, kind: 'success', hint: '(opens a confirmation page)' } : null,
            after: 'To view the invoice and to approve, open the portal:',
            links: portalLinks(),
        }),
    }),

    // Sent to Final Approver on JCC submission (FYI — Level 1 not yet done)
    jccCreatedFinalApprover: (voucher, creator) => ({
        subject: `${voucher.voucherRequestId} submitted — Your Final Approval will be required`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'info', label: 'For Your Information — Final Approval Will Follow' },
            intro: [
                html`${voucher.voucherRequestId} has been submitted by <strong>${voucher.claimedBy || creator.name}</strong> for your review and approval. Please find the details below for your reference:`,
                html`After Level 1 Manager approval, this JCC will require <strong>your Final Approval</strong>.`,
            ],
            tableTitle: 'JCC Submission Details',
            rows: jccRows(voucher),
            after: 'To view the invoice and to approve, open the portal:',
            links: portalLinks(),
        }),
    }),

    // Sent to Final Approver after Level 1 is approved — their turn now
    jccPendingFinalApproval: (voucher, creator) => ({
        subject: `${voucher.voucherRequestId} — Action Required: Final Approval Pending`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'warning', label: 'Final Approval Required' },
            intro: [
                html`<strong>JCC No.: ${voucher.voucherRequestId}</strong> has been submitted by <strong>${voucher.claimedBy || creator.name}</strong> for approval. It has been <strong>approved at Level 1</strong> and is now pending <strong>your Final Approval</strong>. Kindly review the same.`,
                'Its details are as follows:',
            ],
            rows: jccRows(voucher),
            cta: voucher.approveLink ? { label: '✓ Approve this JCC', href: voucher.approveLink, kind: 'success', hint: '(opens a confirmation page)' } : null,
            links: portalLinks(),
        }),
    }),

    // Sent to Creator on approval (level 1 or final)
    jccApprovedCreator: (voucher, approver, level) => {
        const isFinal = level === 'Final Approver';
        const view = isFinal ? jccViewButton(voucher) : null;
        return {
            subject: `${voucher.voucherRequestId} has been ${isFinal ? 'successfully approved' : 'approved at Level 1'}`,
            html: renderEmail({
                module: JCC,
                status: isFinal ? { kind: 'success', label: 'Request Approved' } : { kind: 'success', label: 'Approved at Level 1' },
                intro: [
                    isFinal
                        ? html`<strong>${voucher.voucherRequestId}</strong> has been <strong>successfully approved</strong>.`
                        : html`<strong>${voucher.voucherRequestId}</strong> has been <strong>approved at Level 1 by the Manager</strong>. It is now pending <strong>Final Approval</strong>.`,
                    'Its details are as follows:',
                ],
                rows: jccRows(voucher),
                callout: isFinal ? { kind: 'warning', body: 'Please submit the print received along with Original Invoice to SCM for further process.' } : null,
                cta: view,
            }),
        };
    },

    // Sent to Initiator and Manager after final approval
    jccFinalApprovedNotice: (voucher, finalApprover) => {
        const who = finalApprover?.name || voucher.approver2Name || 'Final Approver';
        return {
            subject: `${voucher.voucherRequestId} has been successfully approved by ${who}`,
            html: renderEmail({
                module: JCC,
                status: { kind: 'success', label: 'Request Approved' },
                intro: [
                    html`<strong>${voucher.voucherRequestId}</strong> has been successfully approved by <strong>${who}</strong>.`,
                    'Its details are as follows:',
                ],
                rows: jccRows(voucher),
                cta: jccViewButton(voucher) ? { label: `View ${getJccDisplayId(voucher)}`, href: getJccLink(voucher) } : null,
            }),
        };
    },

    // Sent to Approver as confirmation of their action
    jccApprovedApprover: (voucher, approver, level) => ({
        subject: `Confirmation: You have approved ${voucher.voucherRequestId}`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'success', label: 'Approval Confirmed' },
            greeting: dear(approver.name),
            intro: [
                html`This is a confirmation that <strong>${voucher.voucherRequestId}</strong> has been <strong>approved by you</strong> as <strong>${level}</strong>.`,
                'Its details are as follows:',
            ],
            rows: jccRows(voucher),
        }),
    }),

    // Sent to Creator on rejection (level 1 or final)
    jccRejectedCreator: (voucher, rejector, level, remarks) => ({
        subject: `${voucher.voucherRequestId} has been Rejected`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'danger', label: 'Request Rejected' },
            intro: [
                html`<strong>${voucher.voucherRequestId}</strong> submitted by <strong>${voucher.claimedBy || '-'}</strong> has been <strong>rejected</strong> at <strong>${level}</strong> by <strong>${rejector.name}</strong>.`,
                'Its details are as follows:',
            ],
            rows: jccRows(voucher),
            callout: remarks ? { kind: 'danger', title: 'Rejection Remarks:', body: remarks } : null,
            after: 'Please review the remarks and resubmit the JCC after making the necessary corrections.',
            links: portalLinks(),
        }),
    }),

    // Legacy aliases
    voucherCreated: (voucher, creator) => emailTemplates.jccCreatedApprover1(voucher, creator),
    voucherApproved: (voucher, approver, level) => emailTemplates.jccApprovedCreator(voucher, approver, level),
    voucherRejected: (voucher, rejector, level, remarks) => emailTemplates.jccRejectedCreator(voucher, rejector, level, remarks),

    jccApprovalReminder: (voucher, recipient, levelLabel) => ({
        subject: `[Reminder] ${voucher.voucherRequestId} is pending ${levelLabel} approval`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'warning', label: 'Reminder — Approval Pending' },
            greeting: dear(recipient.name, 'Approver'),
            intro: [
                html`This is a reminder that <strong>${voucher.voucherRequestId}</strong> is still pending <strong>${levelLabel}</strong> approval.`,
                'Its details are as follows:',
            ],
            rows: jccRows(voucher),
            after: 'Kindly review and take action at the earliest.',
            links: portalLinks(),
        }),
    }),

    // ─── Printing Module ──────────────────────────────────────────────────────
    printJobSubmitted: (pj) => ({
        subject: `New Printing Job ${pj.jobNumber} awaiting verification`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'warning', label: 'Verification Required' },
            intro: 'A new printing job has been submitted and is awaiting your verification.',
            rows: printRows(pj),
            after: 'Please review it in the Printing Coordinator screen.',
            cta: printCta(),
        }),
    }),
    printJobAccepted: (pj) => ({
        subject: `Printing Job ${pj.jobNumber} accepted`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Job Accepted' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: html`<strong>${pj.jobNumber}</strong> has been <strong>accepted</strong> and added to the print queue.`,
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    printJobReturned: (pj) => ({
        subject: `Printing Job ${pj.jobNumber} returned for correction`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'warning', label: 'Returned for Correction' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: html`<strong>${pj.jobNumber}</strong> has been <strong>returned</strong> for correction.`,
            callout: { kind: 'warning', title: 'Reason:', body: pj.reason || '-' },
            rows: printRows(pj),
            after: 'Please edit and resubmit it — it keeps the same job number.',
            cta: printCta(),
        }),
    }),
    printJobRejected: (pj) => ({
        subject: `Printing Job ${pj.jobNumber} rejected`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'danger', label: 'Job Rejected' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: html`<strong>${pj.jobNumber}</strong> has been <strong>rejected</strong>.`,
            callout: { kind: 'danger', title: 'Reason:', body: pj.reason || '-' },
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    printJobAssignedOperator: (pj) => ({
        subject: `Print Job ${pj.jobNumber} assigned to you`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'info', label: 'Assigned to You' },
            greeting: dear(pj.operatorName, 'Operator'),
            intro: html`<strong>${pj.jobNumber}</strong> has been assigned to you for printing.`,
            rows: printRows(pj),
            after: 'Open the Operator screen to start printing.',
            cta: printCta(),
        }),
    }),
    printJobReady: (pj) => ({
        subject: `Printing Job ${pj.jobNumber} is ready for collection`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Ready for Collection' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: html`<strong>${pj.jobNumber}</strong> is <strong>ready for collection</strong>.`,
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    printProofReleased: (pj) => ({
        subject: `Proof copy ready for review — ${pj.jobNumber}${pj.versionNo ? ` V${pj.versionNo}` : ''}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'warning', label: 'Proof Copy Ready for Review' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: [
                html`A proof copy of <strong>${pj.jobNumber}</strong>${pj.versionNo ? ` (version ${pj.versionNo})` : ''} is ready for you to review.`,
                html`Check the printed pages, and if anything needs correcting send the printing coordinator a <strong>complete revised PDF</strong> along with the page numbers you changed and how many pages you added. The coordinator records the rework — you do not need to edit anything in the portal.`,
            ],
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    // Printing finished. The requestor has been waiting on this and the coordinator has
    // to arrange finishing and handover, so both are told rather than left to notice a
    // status change on a page they may not have open.
    printPrintingCompleted: (pj) => ({
        subject: `Printing completed — ${pj.jobNumber}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Printing Completed' },
            greeting: dear(pj.recipientName),
            intro: [
                html`Printing of <strong>${pj.jobNumber}</strong> is complete${pj.operatorName ? ` (printed by ${pj.operatorName})` : ''}.`,
                pj.sampleApproved
                    ? 'The sample set was approved before the remainder was run.'
                    : 'The job is now being prepared for collection.',
            ],
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    // The sample step HOLDS a press. Every other stage of this workflow emails the
    // requestor, and this is the one where waiting costs machine time — an in-app
    // notification alone assumes they happen to be logged in and looking at the bell.
    printSampleReady: (pj) => ({
        subject: `Action needed: approve the sample set — ${pj.jobNumber}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'warning', label: 'Action Needed — Approve the Sample' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: html`The printing team has run <strong>${pj.sampleSize || 1} set(s)</strong> of <strong>${pj.jobNumber}</strong> and is holding the rest of the job until you have checked it.`,
            callout: {
                kind: 'warning',
                title: pj.remaining != null ? `${pj.remaining} set(s) are still to print.` : 'The remainder is on hold.',
                body: 'Collect the sample from the printing department, check the paper, colour and binding, then approve it in the portal so the run can finish.',
            },
            rows: printRows(pj),
            after: html`If something is wrong, choose <strong>Report corrections</strong> instead and say what needs changing — nothing further will be printed.`,
            cta: printCta(),
        }),
    }),
    // The operator has been waiting on this — they cannot finish the job without it.
    printSampleApproved: (pj) => ({
        subject: `Sample approved — print the remaining ${pj.remaining != null ? pj.remaining : ''} set(s) of ${pj.jobNumber}`.replace(/\s+/g, ' '),
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Sample Approved' },
            greeting: dear(pj.operatorName, 'Operator'),
            intro: html`<strong>${pj.approvedByName || 'The requestor'}</strong> has approved the sample set for <strong>${pj.jobNumber}</strong>.`,
            callout: { kind: 'success', title: pj.remaining != null ? `Print the remaining ${pj.remaining} set(s).` : 'Print the remainder of the job.' },
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    // Stopping the press is the point: the operator must not print the remainder.
    printSampleRejected: (pj) => ({
        subject: `Sample rejected — hold ${pj.jobNumber}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'danger', label: 'Sample Rejected — Hold the Job' },
            greeting: dear(pj.operatorName, 'Operator'),
            intro: html`<strong>${pj.approvedByName || 'The requestor'}</strong> has reported corrections on the sample set for <strong>${pj.jobNumber}</strong>.`,
            callout: { kind: 'danger', title: 'Do not print the remainder.', body: pj.sampleNotes || '' },
            rows: printRows(pj),
            after: 'The requestor will send a revised document through the rework process.',
            cta: printCta(),
        }),
    }),
    printReworkAssigned: (pj) => ({
        subject: `Rework ${pj.reworkId} assigned — ${pj.jobNumber} V${pj.versionNo}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'info', label: 'Rework Assigned to You' },
            greeting: dear(pj.operatorName, 'Operator'),
            intro: html`<strong>${pj.reworkId}</strong> has been assigned to you for <strong>${pj.jobNumber}</strong> (version ${pj.versionNo}).`,
            rows: [['Pages to reprint', pj.modifiedPages || '-'], ...reworkRows(pj).slice(1)],
            after: [
                pj.changeDescription ? html`<em>${pj.changeDescription}</em>` : null,
                html`Print from the <strong>V${pj.versionNo}</strong> PDF in the portal — earlier versions are superseded.`,
            ],
            cta: printCta(),
        }),
    }),
    printReworkRequested: (pj) => ({
        subject: 'Rework requested — ' + pj.jobNumber + ' V' + pj.versionNo,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'warning', label: 'Rework Requested — Assign an Operator' },
            intro: html`<strong>${pj.requestorName || 'The requestor'}</strong> has sent a revised PDF for <strong>${pj.jobNumber}</strong>, logged as <strong>${pj.reworkId}</strong> (version ${pj.versionNo}).`,
            rows: [['Pages changed', pj.modifiedPages || '-'], ...reworkRows(pj).slice(1)],
            after: [
                pj.changeDescription ? html`<em>${pj.changeDescription}</em>` : null,
                html`It is waiting for you to <strong>assign a printer operator</strong> in Proof &amp; Rework.`,
            ],
            cta: printCta(),
        }),
    }),
    printReworkCompleted: (pj) => ({
        subject: `Rework ${pj.reworkId} completed — ${pj.jobNumber} V${pj.versionNo}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Rework Completed' },
            intro: [
                html`<strong>${pj.reworkId}</strong> on <strong>${pj.jobNumber}</strong> has been printed by ${pj.operatorName || 'the operator'}.`,
                'Release the new proof copy to the requestor for review.',
            ],
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    printJobAwaitingReceipt: (pj) => ({
        subject: `Please confirm you received Printing Job ${pj.jobNumber}`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'warning', label: 'Please Confirm Receipt' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: [
                html`<strong>${pj.handedOverBy || 'The printing coordinator'}</strong> has handed over <strong>${pj.jobNumber}</strong> for collection.`,
                html`Please open the portal and click <strong>Confirm receipt</strong> once you have the materials in hand. The job stays open until you do — if you have not received it, leave it unconfirmed and contact the coordinator.`,
            ],
            rows: printRows(pj),
            cta: printCta(),
        }),
    }),
    printJobCompleted: (pj) => ({
        subject: `Printing Job ${pj.jobNumber} completed`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Job Completed' },
            greeting: dear(pj.requestorName, 'Requestor'),
            intro: html`<strong>${pj.jobNumber}</strong> has been collected and closed. Thank you.`,
            rows: printRows(pj),
        }),
    }),
    printJobReceiptConfirmed: (pj) => ({
        subject: `Printing Job ${pj.jobNumber} — receipt confirmed`,
        html: renderEmail({
            module: PRINTING,
            status: { kind: 'success', label: 'Receipt Confirmed' },
            intro: html`<strong>${pj.receivedBy || 'The requestor'}</strong> has confirmed receipt of <strong>${pj.jobNumber}</strong>. The job is now closed.`,
            rows: printRows(pj),
        }),
    }),

    // ─── JCC: supplier, buyer and claimant follow-ups (payload objects built in routes/jcc.js) ───
    jccSupplierDispatch: (payload) => ({
        subject: `Action Required: ${payload.voucherRef} JCC PDF Acknowledgement`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'warning', label: 'Acknowledgement Required' },
            heading: 'JCC PDF Shared for Supplier Acknowledgement',
            greeting: dear(payload.supplierName, 'Supplier'),
            intro: 'Please review the JCC PDF and submit your acknowledgement.',
            rows: [
                ['JCC Number', payload.voucherRef],
                ['Supplier', payload.supplierName || '-'],
                ['Invoice Number', payload.invoiceNumber || '-'],
                ['Amount', `INR ${payload.amount || '-'}`],
            ],
            cta: [
                { label: 'Download JCC PDF', href: payload.pdfUrl },
                { label: 'Acknowledge JCC', href: payload.ackUrl, kind: 'success' },
            ],
            after: html`<span style="font-size:12px;color:#6B7280;">This secure link expires on ${payload.expiryLabel} IST.</span>`,
        }),
    }),
    jccSupplierAckReceipt: (payload) => ({
        subject: `Confirmation: ${payload.voucherRef} marked as ${payload.actionLabel}`,
        html: renderEmail({
            module: JCC,
            status: payload.actionLabel === 'Acknowledged'
                ? { kind: 'success', label: 'Response Recorded \u2014 Acknowledged' }
                : { kind: 'danger', label: 'Response Recorded \u2014 Rejected' },
            greeting: dear(payload.supplierName, 'Supplier'),
            intro: html`We have recorded your response for <strong>${payload.voucherRef}</strong> as <strong>${payload.actionLabel}</strong>.`,
            callout: payload.remarks ? { kind: 'info', title: 'Remarks:', body: payload.remarks } : null,
            after: 'Thank you.',
        }),
    }),
    jccSupplierAckInternal: (payload) => ({
        subject: `${payload.voucherRef} supplier response: ${payload.actionLabel}`,
        html: renderEmail({
            module: JCC,
            status: payload.actionLabel === 'Acknowledged'
                ? { kind: 'success', label: 'Supplier Acknowledged' }
                : { kind: 'danger', label: 'Supplier Rejected' },
            greeting: dear(payload.recipientName, 'Team'),
            intro: html`Supplier response has been captured for <strong>${payload.voucherRef}</strong>.`,
            rows: [
                ['Action', payload.actionLabel],
                ['Supplier', payload.supplierName || '-'],
                ['Supplier Email', payload.supplierEmail || '-'],
                payload.remarks ? ['Remarks', payload.remarks] : null,
            ].filter(Boolean),
        }),
    }),
    jccBuyerApproved: (payload) => ({
        subject: `${payload.jccId} approved for PO ${payload.poNumber}`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'success', label: 'JCC Approved' },
            greeting: dear(payload.buyerName, 'Buyer'),
            intro: html`<strong>${payload.jccId}</strong> has been approved against PO <strong>${payload.poNumber}</strong>.`,
            rows: [
                ['Supplier', payload.supplier],
                ['Invoice Number', payload.invoiceNumber],
                ['Amount', `INR ${payload.amount}`],
            ],
            after: payload.hasInvoice
                ? 'The JCC PDF and the supplier invoice it was raised against are attached for your reference.'
                : 'JCC PDF is attached for your reference.',
            cta: payload.pdfLink ? { label: `Download ${payload.jccId} PDF`, href: payload.pdfLink } : null,
        }),
    }),
    jccInfoRequested: (payload) => ({
        subject: `${payload.jccId} \u2014 More information needed before approval`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'warning', label: 'More Information Needed' },
            intro: html`<strong>${payload.requesterName}</strong> has requested more information on <strong>${payload.jccId}</strong> before approving it:`,
            callout: { kind: 'warning', body: payload.note },
            after: 'Please open the portal, update the claim if needed, and resend it \u2014 your claim is preserved and goes straight back to the same approver.',
            links: portalLinks(),
        }),
    }),
    jccManualReminder: (payload) => ({
        subject: `Reminder: ${payload.jccId} is still pending your approval`,
        html: renderEmail({
            module: JCC,
            status: { kind: 'warning', label: 'Reminder \u2014 Approval Pending' },
            intro: html`<strong>${payload.requesterName}</strong> is waiting on <strong>${payload.jccId}</strong>, which is still pending your ${payload.level === 2 ? 'final ' : ''}approval.`,
            rows: [
                ['Supplier', payload.supplier || '-'],
                ['Amount', `\u20B9${Number(payload.amount || 0).toLocaleString('en-IN')}`],
            ],
            after: 'Please review it in the portal when you get a moment.',
            links: portalLinks(),
        }),
    }),

    // ─── Other modules ────────────────────────────────────────────────────────
    feedbackSubmitted: (payload) => {
        const link = portalUrl('/admin-feedback');
        return {
            subject: `[Feedback] #${payload.submissionId} ${payload.feedbackTypeLabel} submitted`,
            html: renderEmail({
                module: 'Feedback',
                status: { kind: 'info', label: 'New Feedback Submitted' },
                greeting: dear(payload.recipientName, 'Team'),
                intro: 'A new feedback item has been submitted and is ready for triage.',
                rows: [
                    ['ID', `#${payload.submissionId}`],
                    ['Submitted By', payload.submittedByName],
                    ['Type', payload.feedbackTypeLabel],
                    ['Title', payload.title],
                    payload.modulePath ? ['Module', payload.modulePath] : null,
                ].filter(Boolean),
                cta: link ? { label: 'Open Feedback Inbox', href: link } : null,
            }),
        };
    },
    assetReturnReminder: (payload) => {
        const link = portalUrl('/return-tracker');
        return {
            subject: `${payload.isOverdue ? '[Overdue]' : '[Reminder]'} Asset ${payload.assetUid} return ${payload.isOverdue ? 'overdue' : 'due soon'}`,
            html: renderEmail({
                module: 'Asset Tracker',
                status: payload.isOverdue
                    ? { kind: 'danger', label: 'Asset Return Overdue' }
                    : { kind: 'warning', label: 'Asset Return Due Soon' },
                greeting: 'Hello Team,',
                intro: payload.message,
                rows: [
                    ['Vendor', payload.vendorName || '-'],
                    ['Assigned To', payload.assignedToName || '-'],
                    ['Taken Date', payload.startDate || '-'],
                    ['Expected Return', payload.expectedReturnDate || '-'],
                ],
                cta: link ? { label: 'Open Return Tracker', href: link } : null,
            }),
        };
    },
};

// ─── Send Email ───────────────────────────────────────────────────────────────

export const sendEmail = async (to, templateFn, templateArgs, meta = {}) => {
    // Validate recipient email
    if (!isValidEmail(to)) {
        console.warn(`[Email] Invalid recipient email address: "${to}" — skipping`);
        logEmailEvent({
            recipient: to,
            subject: null,
            templateName: meta.templateName || null,
            entityType: meta.entityType || 'jcc',
            entityId: meta.entityId || null,
            status: 'failed',
            errorMessage: 'Invalid email address',
        });
        return { success: false, message: 'Invalid email address' };
    }

    const transporter = createTransporter();

    if (!transporter) {
        console.log('[Email] Transporter not configured. Skipping email send.');
        logEmailEvent({
            recipient: to,
            templateName: meta.templateName || null,
            entityType: meta.entityType || 'jcc',
            entityId: meta.entityId || null,
            status: 'failed',
            errorMessage: 'Transporter not configured',
        });
        return { success: false, message: 'Email not configured' };
    }

    try {
        const emailContent = templateFn(...templateArgs);

        const mailOptions = {
            from: `"InFloAI System" <${SENDER_ADDRESS}>`,
            to,
            subject: emailContent.subject,
            html: emailContent.html,
            attachments: withLogo(emailContent.html, meta.attachments)
        };

        const info = await transporter.sendMail(mailOptions);
        console.log(`[Email] Sent to ${to}: ${info.messageId}`);

        logEmailEvent({
            recipient: to,
            subject: emailContent.subject,
            templateName: meta.templateName || null,
            entityType: meta.entityType || 'jcc',
            entityId: meta.entityId || null,
            status: 'sent',
            messageId: info.messageId,
        });

        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error(`[Email] Error sending to ${to}:`, error.message);

        logEmailEvent({
            recipient: to,
            subject: null,
            templateName: meta.templateName || null,
            entityType: meta.entityType || 'jcc',
            entityId: meta.entityId || null,
            status: 'failed',
            errorMessage: error.message,
        });

        return { success: false, error: error.message };
    }
};

// Plain send for callers that manage their own retries (the Logistics outbox). Unlike
// sendEmail it THROWS on failure, so the caller can record the error and try again later.
export const sendMailRaw = async ({ to, cc, subject, html, text, from }) => {
    const transporter = createTransporter();
    if (!transporter) throw new Error('Email transporter not configured');
    const recipients = [].concat(to || []);
    const info = await transporter.sendMail({
        from: `"InFloAI Logistics" <${isValidEmail(from) ? from : SENDER_ADDRESS}>`,
        to: recipients,
        cc: cc && cc.length ? cc : undefined,
        subject,
        html,
        text,
        attachments: withLogo(html),
    });
    logEmailEvent({ recipient: recipients.join(', '), subject, templateName: 'logistics', entityType: 'logistics', status: 'sent', messageId: info.messageId });
    return info;
};

// ─── Notification Functions ───────────────────────────────────────────────────

export const notifyVoucherCreated = async (voucher, creator, approver1, approver2) => {
    console.log(`[Email] JCC Created notifications for ${voucher.voucherRequestId}`);
    const meta = { entityType: 'jcc', entityId: voucher.voucherRequestId };
    const results = [];

    if (creator?.email) {
        results.push(await sendEmail(creator.email, emailTemplates.jccCreatedCreator, [voucher, creator], { ...meta, templateName: 'jccCreatedCreator' }));
    }
    if (approver1?.email) {
        results.push(await sendEmail(approver1.email, emailTemplates.jccCreatedApprover1, [voucher, creator], { ...meta, templateName: 'jccCreatedApprover1' }));
    }

    return results;
};

export const notifyVoucherApproved = async (voucher, approver, creator, level, manager = null) => {
    console.log(`[Email] JCC Approval (${level}) notifications for ${voucher.voucherRequestId}`);
    const meta = { entityType: 'jcc', entityId: voucher.voucherRequestId };
    const results = [];

    if (level === 'Final Approver') {
        if (creator?.email) {
            results.push(await sendEmail(creator.email, emailTemplates.jccFinalApprovedNotice, [voucher, approver], { ...meta, templateName: 'jccFinalApprovedNotice' }));
        }
        if (manager?.email && manager.email !== creator?.email) {
            results.push(await sendEmail(manager.email, emailTemplates.jccFinalApprovedNotice, [voucher, approver], { ...meta, templateName: 'jccFinalApprovedNotice' }));
        }
    } else if (creator?.email) {
        results.push(await sendEmail(creator.email, emailTemplates.jccApprovedCreator, [voucher, approver, level], { ...meta, templateName: 'jccApprovedCreator' }));
    }

    if (approver?.email) {
        results.push(await sendEmail(approver.email, emailTemplates.jccApprovedApprover, [voucher, approver, level], { ...meta, templateName: 'jccApprovedApprover' }));
    }

    return results;
};

export const notifyNextApprover = async (voucher, creator, nextApprover) => {
    console.log(`[Email] Pending Final Approval notification for ${voucher.voucherRequestId}`);
    if (nextApprover?.email) {
        return await sendEmail(nextApprover.email, emailTemplates.jccPendingFinalApproval, [voucher, creator], {
            entityType: 'jcc', entityId: voucher.voucherRequestId, templateName: 'jccPendingFinalApproval'
        });
    }
    return null;
};

export const notifyVoucherRejected = async (voucher, rejector, creator, level, remarks) => {
    console.log(`[Email] JCC Rejected (${level}) notification for ${voucher.voucherRequestId}`);
    if (!creator?.email) {
        console.log('[Email] Creator email not available, skipping rejection email');
        return { success: false, message: 'No creator email' };
    }
    return await sendEmail(creator.email, emailTemplates.jccRejectedCreator, [voucher, rejector, level, remarks], {
        entityType: 'jcc', entityId: voucher.voucherRequestId, templateName: 'jccRejectedCreator'
    });
};

export const notifyJccApprovalReminder = async (voucher, recipients, levelLabel) => {
    const uniqueRecipients = Array.isArray(recipients)
        ? recipients.filter((recipient, index, arr) => {
            if (!recipient?.email) return false;
            return arr.findIndex((item) => item?.email === recipient.email) === index;
        })
        : [];

    const results = [];
    for (const recipient of uniqueRecipients) {
        results.push(await sendEmail(recipient.email, emailTemplates.jccApprovalReminder, [voucher, recipient, levelLabel], {
            entityType: 'jcc', entityId: voucher.voucherRequestId, templateName: 'jccApprovalReminder'
        }));
    }
    return results;
};

// ─── Printing Module notifications ────────────────────────────────────────────
// Each returns a promise; callers may fire-and-forget. `to` may be a single email
// or an array; invalid/empty recipients are skipped by sendEmail.
const sendToMany = async (recipients, templateFn, pj, templateName) => {
    const list = (Array.isArray(recipients) ? recipients : [recipients]).filter(Boolean);
    const seen = new Set();
    const results = [];
    for (const email of list) {
        const key = String(email).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(await sendEmail(email, templateFn, [pj], { entityType: 'print_job', entityId: pj.jobNumber, templateName }));
    }
    return results;
};

export const notifyPrintJobSubmitted = (pj, coordinatorEmails) => sendToMany(coordinatorEmails, emailTemplates.printJobSubmitted, pj, 'printJobSubmitted');
export const notifyPrintJobAccepted = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printJobAccepted, pj, 'printJobAccepted');
export const notifyPrintJobReturned = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printJobReturned, pj, 'printJobReturned');
export const notifyPrintJobRejected = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printJobRejected, pj, 'printJobRejected');
export const notifyPrintJobAssigned = (pj, operatorEmail) => sendToMany(operatorEmail, emailTemplates.printJobAssignedOperator, pj, 'printJobAssignedOperator');
export const notifyPrintJobReady = (pj, recipients) => sendToMany(recipients, emailTemplates.printJobReady, pj, 'printJobReady');
export const notifyPrintJobCompleted = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printJobCompleted, pj, 'printJobCompleted');
export const notifyPrintJobAwaitingReceipt = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printJobAwaitingReceipt, pj, 'printJobAwaitingReceipt');

export const notifyPrintJobReceiptConfirmed = (pj, recipients) => sendToMany(recipients, emailTemplates.printJobReceiptConfirmed, pj, 'printJobReceiptConfirmed');
export const notifyPrintProofReleased = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printProofReleased, pj, 'printProofReleased');
export const notifyPrintPrintingCompleted = (pj, recipients) => sendToMany(recipients, emailTemplates.printPrintingCompleted, pj, 'printPrintingCompleted');
export const notifyPrintSampleReady = (pj, requestorEmail) => sendToMany(requestorEmail, emailTemplates.printSampleReady, pj, 'printSampleReady');
export const notifyPrintSampleApproved = (pj, operatorEmail) => sendToMany(operatorEmail, emailTemplates.printSampleApproved, pj, 'printSampleApproved');
export const notifyPrintSampleRejected = (pj, recipients) => sendToMany(recipients, emailTemplates.printSampleRejected, pj, 'printSampleRejected');
export const notifyPrintReworkAssigned = (pj, operatorEmail) => sendToMany(operatorEmail, emailTemplates.printReworkAssigned, pj, 'printReworkAssigned');
export const notifyPrintReworkCompleted = (pj, recipients) => sendToMany(recipients, emailTemplates.printReworkCompleted, pj, 'printReworkCompleted');
export const notifyPrintReworkRequested = (pj, recipients) => sendToMany(recipients, emailTemplates.printReworkRequested, pj, 'printReworkRequested');

export default {
    sendEmail,
    isValidEmail,
    notifyVoucherCreated,
    notifyVoucherApproved,
    notifyNextApprover,
    notifyVoucherRejected,
    notifyJccApprovalReminder,
    notifyPrintJobSubmitted,
    notifyPrintJobAccepted,
    notifyPrintJobReturned,
    notifyPrintJobRejected,
    notifyPrintJobAssigned,
    notifyPrintJobReady,
    notifyPrintJobCompleted,
    notifyPrintJobAwaitingReceipt,
    notifyPrintJobReceiptConfirmed,
    notifyPrintProofReleased,
    notifyPrintReworkAssigned,
    notifyPrintReworkCompleted,
    notifyPrintReworkRequested,
    emailTemplates
};
