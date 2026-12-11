import React from 'react';
import { createPortal } from 'react-dom';

// The one tooltip every chart uses: a rounded glass panel with a hairline border that
// follows the pointer on a short ease, fades in and out, and flips to the other side of
// the pointer near the screen edge. A portal with position: fixed, so it can never be
// clipped by a card's overflow or offset by a tilted ancestor's transform.
//
// `tip` is the object from useTooltip(). It stays mounted once shown so moving between
// marks glides instead of popping.
const FLIP_AT = 240;

const ChartTooltip = ({ tip }) => {
    if (typeof document === 'undefined') return null;
    if (!tip.content && !tip.visible) return null;
    const flip = tip.x > window.innerWidth - FLIP_AT;
    const dx = flip ? 'calc(-100% - 14px)' : '14px';
    return createPortal(
        <div
            className="ch-tip"
            data-visible={tip.visible ? '1' : '0'}
            data-fresh={tip.fresh ? '1' : '0'}
            role="presentation"
            style={{ transform: `translate3d(${tip.x}px, ${tip.y}px, 0) translate(${dx}, -50%)` }}
        >
            {tip.content}
        </div>,
        document.body,
    );
};

export default ChartTooltip;
