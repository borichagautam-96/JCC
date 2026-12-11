import db from '../database.js';
import { q3, inTransitQty } from './core.js';

// Per-item, per-location stock picture used by the overview, the dashboard and the reports.
//   usable      physically there and fit to use
//   quarantined physically there but damaged / rejected / on hold — never usable
//   reserved    earmarked for an approved request (a claim on usable stock, not physical)
//   available   usable − reserved: what can still be promised or sent
//   on_hand     usable + quarantined (everything physically at the location)
export const computeStock = ({ locationId = null } = {}) => {
  const items = db.prepare('SELECT * FROM logistics_items WHERE active = 1 ORDER BY name COLLATE NOCASE').all();
  const rows = db.prepare(`
    SELECT m.item_id, m.location_id, l.name AS location_name,
           SUM(CASE WHEN m.bucket = 'usable' THEN m.qty_delta ELSE 0 END) AS usable,
           SUM(CASE WHEN m.bucket = 'quarantine' THEN m.qty_delta ELSE 0 END) AS quarantined,
           SUM(CASE WHEN m.bucket = 'reserved' THEN m.qty_delta ELSE 0 END) AS reserved
    FROM logistics_movements m JOIN locations l ON l.id = m.location_id
    ${locationId ? 'WHERE m.location_id = ?' : ''}
    GROUP BY m.item_id, m.location_id
    HAVING usable != 0 OR quarantined != 0 OR reserved != 0
    ORDER BY l.name`).all(...(locationId ? [locationId] : []));
  const transit = db.prepare(`
    SELECT ln.item_id, SUM(ln.qty_sent - COALESCE(ln.qty_received, 0) - ln.qty_damaged - ln.qty_rejected - ln.qty_incorrect - ln.qty_missing) AS qty
    FROM logistics_dispatch_lines ln JOIN logistics_dispatches d ON d.id = ln.dispatch_id
    WHERE d.status = 'in_transit' ${locationId ? 'AND d.to_location_id = ?' : ''} GROUP BY ln.item_id`).all(...(locationId ? [locationId] : []));
  const transitBy = new Map(transit.map((t) => [t.item_id, q3(t.qty)]));
  const byItem = new Map();
  for (const r of rows) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    byItem.get(r.item_id).push({
      location_id: r.location_id, location_name: r.location_name,
      usable: q3(r.usable), quarantined: q3(r.quarantined), reserved: q3(r.reserved),
      available: q3(r.usable - r.reserved), qty: q3(r.usable),
    });
  }
  return items.map((item) => {
    const locations = byItem.get(item.id) || [];
    const sum = (k) => q3(locations.reduce((s, l) => s + l[k], 0));
    const usable = sum('usable');
    const in_transit = transitBy.get(item.id) || 0;
    const level = Math.max(item.reorder_level || 0, item.min_stock_level || 0);
    return {
      item_id: item.id, name: item.name, sku: item.sku, item_code: item.item_code, category: item.category, unit: item.unit,
      qty_decimals: item.qty_decimals, reorder_level: item.reorder_level, min_stock_level: item.min_stock_level,
      usable, quarantined: sum('quarantined'), reserved: sum('reserved'), available: q3(usable - sum('reserved')),
      on_hand: q3(usable + sum('quarantined')), in_transit,
      low: level > 0 && usable + in_transit <= level,
      locations,
    };
  });
};

export const lowStockItems = () => computeStock().filter((i) => i.low);
export { inTransitQty };
