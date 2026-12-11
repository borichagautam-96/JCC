import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// SQLite stores UTC with no zone marker; show the people reading the paper their own time.
const fmt = (value) => {
  if (!value) return '';
  const s = String(value);
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime())
    ? s
    : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

// A printable challan to travel with the goods: who sent what, to where, by which vehicle,
// with a blank "received" column and signature boxes for the people on the road.
// `dispatch` is the shape returned by loadDispatch (header + lines).
export const buildChallanPdf = (dispatch, qrPng = null) => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);

  const L = 40;
  const W = 515;
  const isReturn = dispatch.dispatch_type === 'return';
  const title = isReturn ? 'RETURN CHALLAN' : 'DELIVERY CHALLAN';

  const drawHeader = () => {
    const logoPath = path.join(__dirname, '../../src/assets/lt-logo.png');
    if (fs.existsSync(logoPath)) doc.image(logoPath, L, 24, { width: 30, height: 30 });
    doc.fillColor('black').font('Helvetica-Bold').fontSize(12).text('L&T Precision Engineering and Systems', L + 40, 26);
    doc.font('Helvetica-Oblique').fontSize(8).text('A Brand of Larsen & Toubro Limited', L + 40, 41);
    doc.font('Helvetica-Bold').fontSize(14).text(title, L + 280, 28, { width: W - 280, align: 'right' });
    doc.moveTo(L, 64).lineTo(L + W, 64).lineWidth(1).stroke('#1E3A5F');
  };
  drawHeader();
  doc.on('pageAdded', drawHeader);

  // ── Details block ──
  let y = 78;
  const field = (label, value, x, width) => {
    doc.font('Helvetica').fontSize(8).fillColor('#555555').text(label.toUpperCase(), x, y, { width });
    doc.font('Helvetica-Bold').fontSize(10).fillColor('black').text(value || '—', x, y + 11, { width });
  };
  field('Challan no.', dispatch.challan_no || dispatch.dispatch_no, L, 170);
  field('Transfer ID', dispatch.transfer_no || dispatch.dispatch_no, L + 180, 170);
  field('Status', String(dispatch.status).replace('_', ' ').toUpperCase(), L + 360, 100);
  y += 38;
  field('Dispatch no.', dispatch.dispatch_no, L, 170);
  field('Date', fmt(dispatch.dispatched_at), L + 180, 170);
  field('Expected delivery', dispatch.expected_delivery_date, L + 360, 100);
  y += 38;
  const toLine = [dispatch.to_location_name, dispatch.dest_org, dispatch.dest_address].filter(Boolean).join(' — ');
  field('From', dispatch.from_location_name, L, 250);
  field('To', toLine, L + 270, 245);
  y += 38;
  if (dispatch.dest_contact || dispatch.dest_phone) {
    field('Receiver / contact', [dispatch.dest_contact, dispatch.dest_phone].filter(Boolean).join(' · '), L, 250);
    y += 38;
  }
  if (qrPng) doc.image(qrPng, L + W - 62, 70, { width: 62 });
  field('Vehicle no.', dispatch.vehicle_no, L, 170);
  field('Driver', dispatch.driver_name, L + 180, 170);
  field('Transporter / ref', [dispatch.transporter, dispatch.transport_ref].filter(Boolean).join(' · '), L + 360, 155);
  y += 38;
  if (isReturn && dispatch.return_of_dispatch_no) {
    field('Return against', dispatch.return_of_dispatch_no, L, 250);
    y += 38;
  }

  // ── Items table ──
  const cols = [
    { label: '#', x: L, w: 30, align: 'left' },
    { label: 'Item', x: L + 30, w: 245, align: 'left' },
    { label: 'Unit', x: L + 275, w: 50, align: 'left' },
    { label: 'Qty sent', x: L + 325, w: 80, align: 'right' },
    { label: 'Qty received', x: L + 415, w: 100, align: 'right' },
  ];
  const drawTableHeader = () => {
    doc.rect(L, y, W, 20).fill('#1E3A5F');
    doc.fillColor('white').font('Helvetica-Bold').fontSize(9);
    for (const c of cols) doc.text(c.label, c.x + 6, y + 6, { width: c.w - 12, align: c.align });
    y += 20;
  };
  drawTableHeader();

  const received = dispatch.status === 'received';
  dispatch.lines.forEach((line, idx) => {
    if (y > 700) { doc.addPage(); y = 78; drawTableHeader(); }
    const rowH = 24;
    if (idx % 2 === 1) doc.rect(L, y, W, rowH).fill('#F1F5F9');
    doc.fillColor('black').font('Helvetica').fontSize(10);
    doc.text(String(idx + 1), cols[0].x + 6, y + 7, { width: cols[0].w - 12 });
    doc.text(line.item_name, cols[1].x + 6, y + 7, { width: cols[1].w - 12, ellipsis: true, lineBreak: false });
    doc.text(line.unit || '', cols[2].x + 6, y + 7, { width: cols[2].w - 12 });
    doc.font('Helvetica-Bold').text(String(line.qty_sent), cols[3].x + 6, y + 7, { width: cols[3].w - 12, align: 'right' });
    if (received) {
      doc.text(String(line.qty_received ?? 0), cols[4].x + 6, y + 7, { width: cols[4].w - 12, align: 'right' });
    } else {
      // Left blank on purpose: the receiver writes the count in by hand.
      doc.lineWidth(0.5).rect(cols[4].x + 20, y + 4, cols[4].w - 26, rowH - 8).stroke('#94A3B8');
    }
    doc.lineWidth(0.5).moveTo(L, y + rowH).lineTo(L + W, y + rowH).stroke('#E2E8F0');
    y += rowH;
  });

  const totalSent = dispatch.lines.reduce((s, l) => s + l.qty_sent, 0);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('black')
    .text(`Total quantity: ${totalSent}   |   Items: ${dispatch.lines.length}`, L, y + 10, { width: W, align: 'right' });
  y += 34;

  if (dispatch.remarks) {
    doc.font('Helvetica-Bold').fontSize(9).text('Remarks', L, y);
    doc.font('Helvetica').fontSize(9).text(dispatch.remarks, L, y + 12, { width: W });
    y += 12 + doc.heightOfString(dispatch.remarks, { width: W }) + 12;
  }

  // ── Signatures ── keep them together at the foot of whichever page we are on.
  if (y > 660) { doc.addPage(); y = 78; }
  const sigY = Math.max(y + 40, 690);
  const sigW = 150;
  const sigs = [
    ['Dispatched by', dispatch.created_by_name],
    ['Driver / transporter', dispatch.driver_name],
    ['Received by', received ? dispatch.received_by_name : ''],
  ];
  sigs.forEach(([label, name], i) => {
    const x = L + i * ((W - sigW) / 2);
    doc.lineWidth(0.8).moveTo(x, sigY).lineTo(x + sigW, sigY).stroke('#334155');
    doc.font('Helvetica-Bold').fontSize(9).fillColor('black').text(label, x, sigY + 4, { width: sigW });
    if (name) doc.font('Helvetica').fontSize(9).fillColor('#334155').text(name, x, sigY + 16, { width: sigW });
    doc.font('Helvetica').fontSize(8).fillColor('#64748B').text('Name / signature / date', x, sigY + (name ? 29 : 16), { width: sigW });
  });

  doc.font('Helvetica-Oblique').fontSize(7).fillColor('#94A3B8')
    .text(`System-generated on ${fmt(new Date().toISOString())}`, L, 780, { width: W, align: 'center', lineBreak: false });

  doc.end();
});
