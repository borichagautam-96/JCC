import React from 'react';
import { Link } from 'react-router-dom';

// "Nothing here" with a little character: a drawn icon that settles in, a title, an optional
// hint and an optional action. Replaces the grey "No data" text. It works anywhere a block can
// go; inside a table, wrap it in <tr><td colSpan={n}>.
//
//   <EmptyState icon="search" title="No jobs match your search." hint="Try a different word." />
//   <EmptyState title="No items yet." action={{ label: 'Add an item', to: '/logistics/items' }} />
//
// icon: 'inbox' (default, nothing yet) | 'search' (filters matched nothing) | 'doc' | 'box' | 'check'
const ICONS = {
    inbox: <><path d="M4 13l2.2-6.6A2 2 0 0 1 8.1 5h7.8a2 2 0 0 1 1.9 1.4L20 13" /><path d="M4 13v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4h-4.5a2.5 2.5 0 0 1-5 0H4z" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /><path d="M8.2 10.5h4.6" /></>,
    doc: <><path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v4h4M9 12h6M9 16h4" /></>,
    box: <><path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z" /><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9" /></>,
    check: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.8 2.8L16 9.5" /></>,
};

const EmptyState = ({ icon = 'inbox', title, hint, action, compact = false }) => (
    <div className={`dx-empty${compact ? ' is-compact' : ''}`}>
        <span className="dx-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                {ICONS[icon] || ICONS.inbox}
            </svg>
        </span>
        <p className="dx-empty-title">{title}</p>
        {hint && <p className="dx-empty-hint">{hint}</p>}
        {action && (action.to
            ? <Link className="btn btn-sm btn-primary dx-empty-action" to={action.to}>{action.label}</Link>
            : <button type="button" className="btn btn-sm btn-primary dx-empty-action" onClick={action.onClick}>{action.label}</button>)}
    </div>
);

export default EmptyState;
