// What to tell the claimant after an invoice PDF has been read (components/InvoiceReader.jsx).
//
// Each row is one thing the claim needs:
//   filled   read from the invoice and put in the form
//   check    put in the form, but estimated or doubtful, so look at it
//   kept     the form keeps what the person had already entered
//   missing  nothing usable; they have to enter it
//
// Each summary describes what its page actually does with the response. On the claim form
// (summariseReading) a PO the person chose is never replaced, and a PO read off the invoice is only
// used if the vendor has it. On Upload Invoice (summariseUpload) whatever is read goes in.

const has = (v) => String(v ?? '').trim() !== '';
const same = (a, b) => String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
const money = (v) => {
    const n = Number(String(v).replace(/[₹,\s]/g, ''));
    return Number.isFinite(n) ? `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : String(v);
};
const day = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

// Nothing at all usually means a scan the reader could not make out. Never reported as a success.
const unreadable = (data) => {
    const captured = [data.vendorName, data.invoiceNumber, data.date, data.amount, data.poNumber].filter(has);
    if (captured.length || (data.lineItems || []).length) return null;
    const textLength = String(data.rawText || '').replace(/!\[.*?\]\(.*?\)/g, '').trim().length;
    return {
        readable: false,
        message: textLength < 20
            ? 'This looks like a scanned or photographed copy we could not read. Enter the details in the form yourself.'
            : 'We could not pick out the invoice details with any confidence. Enter them in the form yourself.',
    };
};

const linesIn = (data) => (data.lineItems || []).filter((item) => !item.isSummary).length;
const keptOrMissing = (before) => (field) => (has(before[field]) ? { status: 'kept', value: before[field], note: 'Not on the invoice, your entry is kept' } : { status: 'missing' });
const row = (field, label, result) => ({ field, label, ...result });
const finished = (data, rows) => ({
    readable: true,
    rows,
    lineCount: linesIn(data),
    found: rows.filter((r) => r.status === 'filled' || r.status === 'check').length,
    total: rows.length,
});
const isIsoDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export const summariseReading = (data, { before = {}, poKnown = false, minDate = '', maxDate = '' } = {}) => {
    const failure = unreadable(data);
    if (failure) return failure;

    const absent = keptOrMissing(before);
    const rows = [];

    rows.push(row('supplier', 'Vendor', has(data.vendorName) ? { status: 'filled', value: data.vendorName } : absent('supplier')));
    rows.push(row('invoiceNumber', 'Invoice no.', has(data.invoiceNumber) ? { status: 'filled', value: data.invoiceNumber } : absent('invoiceNumber')));

    if (!has(data.date)) rows.push(row('invoiceDate', 'Invoice date', absent('invoiceDate')));
    else if (!isIsoDate(data.date)) rows.push(row('invoiceDate', 'Invoice date', { status: 'missing', note: `The invoice says “${data.date}”, pick the date` }));
    else if ((minDate && data.date < minDate) || (maxDate && data.date > maxDate)) rows.push(row('invoiceDate', 'Invoice date', { status: 'check', value: day(data.date), note: 'Outside the dates you can claim' }));
    else rows.push(row('invoiceDate', 'Invoice date', { status: 'filled', value: day(data.date) }));

    rows.push(row('basicAmount', 'Basic amount', !has(data.basicAmount) ? absent('basicAmount')
        : data.estimated?.basicAmount ? { status: 'check', value: money(data.basicAmount), note: 'Added up from the line items' }
            : { status: 'filled', value: money(data.basicAmount) }));
    rows.push(row('grossAmount', 'Gross amount', !has(data.amount) ? absent('grossAmount')
        : data.estimated?.amount ? { status: 'check', value: money(data.amount), note: 'Estimated as basic + 18% GST' }
            : { status: 'filled', value: money(data.amount) }));

    if (has(before.poNumber)) {
        rows.push(row('poNumber', 'PO number', {
            status: 'kept', value: before.poNumber,
            note: has(data.poNumber) && !same(data.poNumber, before.poNumber) ? `Invoice shows ${data.poNumber}, your choice is kept` : 'Your choice is kept',
        }));
    } else if (has(data.poNumber) && poKnown) rows.push(row('poNumber', 'PO number', { status: 'filled', value: data.poNumber }));
    else if (has(data.poNumber)) rows.push(row('poNumber', 'PO number', { status: 'missing', note: `Invoice shows ${data.poNumber}, choose the PO yourself` }));
    else rows.push(row('poNumber', 'PO number', { status: 'missing' }));

    return finished(data, rows);
};

export const summariseUpload = (data, { before = {}, vendorOptions = [] } = {}) => {
    const failure = unreadable(data);
    if (failure) return failure;

    const absent = keptOrMissing(before);
    const rows = [];

    // The vendor box only shows names from its list; any other name leaves it looking empty.
    if (!has(data.vendorName)) rows.push(row('vendorName', 'Vendor', absent('vendorName')));
    else if (!vendorOptions.includes(data.vendorName)) rows.push(row('vendorName', 'Vendor', { status: 'check', value: data.vendorName, note: 'Not in your vendor list, choose the vendor' }));
    else rows.push(row('vendorName', 'Vendor', { status: 'filled', value: data.vendorName }));

    rows.push(row('invoiceNumber', 'Invoice no.', has(data.invoiceNumber) ? { status: 'filled', value: data.invoiceNumber } : absent('invoiceNumber')));

    if (!has(data.date)) rows.push(row('date', 'Invoice date', absent('date')));
    else if (!isIsoDate(data.date)) {
        rows.push(row('date', 'Invoice date', has(before.date)
            ? { status: 'kept', value: day(before.date), note: `The invoice says “${data.date}”, your date is kept` }
            : { status: 'missing', note: `The invoice says “${data.date}”, pick the date` }));
    } else rows.push(row('date', 'Invoice date', { status: 'filled', value: day(data.date) }));

    rows.push(row('amount', 'Final amount', has(data.amount) ? { status: 'filled', value: money(data.amount) } : absent('amount')));
    rows.push(row('poNumber', 'PO number', has(data.poNumber) ? { status: 'filled', value: data.poNumber } : absent('poNumber')));

    return finished(data, rows);
};
