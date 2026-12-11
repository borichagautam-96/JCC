import ExcelJS from 'exceljs';

// Workbook builders for the Logistics exports. They take plain rows (already filtered and
// scoped by the route) and know nothing about the database, so the file always matches
// what the screen showed.

// SQLite datetime('now') is UTC with no zone marker. Mark it so Excel gets the real
// instant rather than a local-time guess.
const toDate = (value) => {
  if (!value) return null;
  const s = String(value);
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

const DATE_FMT = 'dd-mmm-yyyy hh:mm';

const TYPE_LABEL = { dispatch: 'Dispatch', return: 'Return' };
const STATUS_LABEL = { requested: 'Awaiting approval', rejected: 'Rejected', in_transit: 'In transit', received: 'Received', cancelled: 'Cancelled' };
const MOVEMENT_LABEL = {
  stock_in: 'Stock in',
  dispatch_out: 'Dispatched out',
  dispatch_in: 'Received',
  dispatch_cancel: 'Dispatch cancelled',
  adjustment: 'Adjustment',
  damage: 'Damaged / lost',
  grn_in: 'Goods received (GRN)',
  reserve: 'Stock reserved',
  reserve_release: 'Reservation released',
  quarantine_in: 'Moved to quarantine',
  quarantine_out: 'Written off from quarantine',
  quarantine_release: 'Released from quarantine',
  recovered: 'Recovered',
  reversal: 'Reversal',
};
const movementLabel = (m) => {
  if (m.dispatch_type === 'return') {
    if (m.movement_type === 'dispatch_out') return 'Return sent';
    if (m.movement_type === 'dispatch_in') return 'Return received';
    if (m.movement_type === 'dispatch_cancel') return 'Return cancelled';
  }
  return MOVEMENT_LABEL[m.movement_type] || m.movement_type;
};

const newSheet = (title, columns) => {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns;
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 22;
  return { wb, ws };
};

const finish = (ws, rowCount, colCount) => {
  if (rowCount > 0) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colCount } };
  }
};

// One row per item, one column per location that holds any of it.
export const stockWorkbook = (stockRows) => {
  const locationNames = [...new Set(stockRows.flatMap((r) => r.locations.map((l) => l.location_name)))].sort();
  const { wb, ws } = newSheet('Stock', [
    { header: 'Item', key: 'name', width: 30 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Unit', key: 'unit', width: 8 },
    { header: 'On hand', key: 'on_hand', width: 11 },
    { header: 'In transit', key: 'in_transit', width: 11 },
    { header: 'Reorder level', key: 'reorder_level', width: 14 },
    { header: 'Status', key: 'status', width: 12 },
    ...locationNames.map((n) => ({ header: n, key: `loc:${n}`, width: Math.max(12, n.length + 2) })),
  ]);
  for (const r of stockRows) {
    const row = {
      name: r.name, category: r.category || '', unit: r.unit,
      on_hand: r.on_hand, in_transit: r.in_transit, reorder_level: r.reorder_level,
      status: r.low ? 'LOW' : 'OK',
    };
    for (const n of locationNames) row[`loc:${n}`] = r.locations.find((l) => l.location_name === n)?.qty || 0;
    const added = ws.addRow(row);
    if (r.low) added.getCell('status').font = { bold: true, color: { argb: 'FFDC2626' } };
  }
  finish(ws, stockRows.length, ws.columns.length);
  return wb;
};

// One row per dispatch LINE, with the header columns repeated, so it pivots cleanly.
export const dispatchesWorkbook = (dispatches) => {
  const { wb, ws } = newSheet('Dispatches', [
    { header: 'Dispatch no.', key: 'no', width: 17 },
    { header: 'Type', key: 'type', width: 10 },
    { header: 'Sent on', key: 'sent', width: 18, style: { numFmt: DATE_FMT } },
    { header: 'From', key: 'from', width: 18 },
    { header: 'To', key: 'to', width: 18 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Item', key: 'item', width: 28 },
    { header: 'Unit', key: 'unit', width: 8 },
    { header: 'Qty sent', key: 'qty_sent', width: 10 },
    { header: 'Qty received', key: 'qty_received', width: 13 },
    { header: 'Short', key: 'short', width: 8 },
    { header: 'Vehicle', key: 'vehicle', width: 14 },
    { header: 'Driver', key: 'driver', width: 16 },
    { header: 'Transporter', key: 'transporter', width: 18 },
    { header: 'Received on', key: 'received_at', width: 18, style: { numFmt: DATE_FMT } },
    { header: 'Created by', key: 'created_by', width: 18 },
    { header: 'Received by', key: 'received_by', width: 18 },
    { header: 'Remarks', key: 'remarks', width: 36 },
  ]);
  let count = 0;
  for (const d of dispatches) {
    for (const l of d.lines) {
      const isReceived = d.status === 'received';
      const short = isReceived ? l.qty_sent - (l.qty_received ?? 0) : null;
      const added = ws.addRow({
        no: d.dispatch_no, type: TYPE_LABEL[d.dispatch_type] || d.dispatch_type,
        sent: toDate(d.dispatched_at), from: d.from_location_name, to: d.to_location_name,
        status: STATUS_LABEL[d.status] || d.status,
        item: l.item_name, unit: l.unit, qty_sent: l.qty_sent,
        qty_received: isReceived ? l.qty_received : null, short,
        vehicle: d.vehicle_no || '', driver: d.driver_name || '', transporter: d.transporter || '',
        received_at: toDate(d.received_at), created_by: d.created_by_name || '', received_by: d.received_by_name || '',
        remarks: [d.remarks, d.receive_remarks].filter(Boolean).join(' | '),
      });
      if (short > 0) added.getCell('short').font = { bold: true, color: { argb: 'FFDC2626' } };
      count++;
    }
  }
  finish(ws, count, ws.columns.length);
  return wb;
};

export const ledgerWorkbook = (rows) => {
  const { wb, ws } = newSheet('Ledger', [
    { header: 'When', key: 'when', width: 18, style: { numFmt: DATE_FMT } },
    { header: 'Item', key: 'item', width: 28 },
    { header: 'Location', key: 'location', width: 18 },
    { header: 'Event', key: 'event', width: 20 },
    { header: 'Stock type', key: 'bucket', width: 12 },
    { header: 'Change', key: 'delta', width: 10 },
    { header: 'Unit', key: 'unit', width: 8 },
    { header: 'Balance after', key: 'balance', width: 13 },
    { header: 'Dispatch / reference', key: 'ref', width: 22 },
    { header: 'Note', key: 'note', width: 36 },
    { header: 'By', key: 'by', width: 18 },
  ]);
  for (const m of rows) {
    const added = ws.addRow({
      when: toDate(m.created_at), item: m.item_name, location: m.location_name,
      event: movementLabel(m), bucket: m.bucket || 'usable', delta: m.qty_delta, unit: m.unit, balance: m.new_balance ?? '',
      ref: m.dispatch_no || m.reference || '', note: m.note || '', by: m.created_by_name || '',
    });
    added.getCell('delta').font = { bold: true, color: { argb: m.qty_delta > 0 ? 'FF047857' : 'FFDC2626' } };
  }
  finish(ws, rows.length, ws.columns.length);
  return wb;
};

// Site-wise distribution: what each location has been given, net of what it sent back.
export const distributionWorkbook = (rows) => {
  const { wb, ws } = newSheet('Distribution', [
    { header: 'Location', key: 'location', width: 22 },
    { header: 'Item', key: 'item', width: 30 },
    { header: 'Unit', key: 'unit', width: 8 },
    { header: 'Delivered', key: 'delivered', width: 12 },
    { header: 'Returned', key: 'returned', width: 12 },
    { header: 'Net with site', key: 'net', width: 14 },
  ]);
  for (const r of rows) {
    ws.addRow({ location: r.location_name, item: r.item_name, unit: r.unit, delivered: r.delivered, returned: r.returned, net: r.net });
  }
  finish(ws, rows.length, ws.columns.length);
  return wb;
};

// Any tabular report: columns [{key, label}] and plain rows.
export const reportWorkbook = (title, columns, rows) => {
  const { wb, ws } = newSheet(title.slice(0, 31), columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, Math.min(40, c.label.length + 4)) })));
  for (const r of rows) {
    const out = {};
    for (const c of columns) {
      const v = r[c.key];
      out[c.key] = c.type === 'datetime' ? toDate(v) : v ?? '';
    }
    ws.addRow(out);
  }
  ws.columns.forEach((col, i) => { if (columns[i]?.type === 'datetime') col.numFmt = DATE_FMT; });
  finish(ws, rows.length, columns.length);
  return wb;
};

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
