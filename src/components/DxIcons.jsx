import React from 'react';

// Small animated SVG icons for buttons. The animation lives in styles/depth.css and keys
// off the PARENT button (`.dx-fx`), so the label next to an icon never moves. Each icon:
//   - reacts on hover (bob, tilt, rotate, redraw)
//   - plays its click animation when the button has `.is-fx` (set by `data-fx-click`)
//
//   <button className="btn btn-outline dx-fx dx-fx-download" data-fx-click>
//     <IconDownload /> Export Excel
//   </button>
//
// Decorative: aria-hidden, so the button's text is its accessible name.

const Svg = ({ className = '', children }) => (
    <svg className={`dx-ico ${className}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {children}
    </svg>
);

// Arrow drops into a tray, then a tick draws itself.
export const IconDownload = () => (
    <Svg className="dx-ico-download">
        <g className="dx-i-main">
            <path className="dx-i-tray" d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            <g className="dx-i-arrow"><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /></g>
        </g>
        <path className="dx-i-tick" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
    </Svg>
);

// Disk label slides as if writing, then a tick draws itself.
export const IconSave = () => (
    <Svg className="dx-ico-save">
        <g className="dx-i-main">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
            <path d="M7 21v-8h10v8" />
            <path className="dx-i-label" d="M7 3v5h8" />
        </g>
        <path className="dx-i-tick" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
    </Svg>
);

// Paper plane noses up-right on hover; on click it flies off the corner and re-enters.
export const IconSend = () => (
    <Svg className="dx-ico-send">
        <g className="dx-i-plane"><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></g>
    </Svg>
);

// Rotates a quarter turn on hover.
export const IconPlus = () => (
    <Svg className="dx-ico-plus">
        <g className="dx-i-plus"><path d="M12 5v14" /><path d="M5 12h14" /></g>
    </Svg>
);

// Tilts back on hover; spins one full turn on click (the caller delays the action).
export const IconReset = () => (
    <Svg className="dx-ico-reset">
        <g className="dx-i-spin"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></g>
    </Svg>
);

// The tick redraws itself on hover.
export const IconCheck = () => (
    <Svg className="dx-ico-check">
        <path className="dx-i-draw" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
    </Svg>
);

// Text lines draw themselves, one after another, on hover.
export const IconDoc = () => (
    <Svg className="dx-ico-doc">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
        <path d="M14 3v5h5" />
        <path className="dx-i-line dx-i-line-1" pathLength="1" d="M9 13h6" />
        <path className="dx-i-line dx-i-line-2" pathLength="1" d="M9 17h4" />
    </Svg>
);
