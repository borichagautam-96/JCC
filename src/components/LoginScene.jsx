import React from 'react';
import ApprovedSeal from './ApprovedSeal';

// The sign-in screen's 3D scene: a claim travelling the JCC approval route.
//
// Four raised slabs sit in a row on a tilted floor — Submitted, Manager, Final, Approved. A small
// document hovers over the first, hops from slab to slab (each one lights up and stays lit, like
// the approval rail on Track Claims) and, when it reaches the last, a green "Approved" seal stands
// up out of it. Then the scene resets and plays again, about every 12 seconds.
//
// It is a picture, not a screen: nothing in it carries text or a number (there is no real data
// before someone signs in), so tilting it is safe — only containers are in 3D. The pointer tilts the
// whole floor a few degrees through --lt-px / --lt-py, which the sign-in page already writes on the
// shell. On a successful sign-in the page sets data-phase="success" and every slab lights at once
// and the seal lands. With reduced motion the scene is simply the finished picture.
// All the drawing and motion is in styles/loginscene.css.

const STEP = 104;                       // plane units between slab centres
const FIRST = 58;                       // x of the first slab
const ROW_Y = 210;                      // every slab sits on this line
const x = (k) => FIRST + k * STEP;

// What each slab shows on its top face: a sheet, a person, a shield, a ring with a tick.
const GLYPHS = [
    <g key="doc"><path d="M11 7h10l5 5v17H11z" /><path d="M21 7v5h5" /><path d="M15 18h7M15 23h7" /></g>,
    <g key="person"><circle cx="18" cy="13" r="5" /><path d="M8 29c0-5.5 4.5-9 10-9s10 3.5 10 9" /></g>,
    <g key="shield"><path d="M18 6l10 4v8c0 6-4.2 9.6-10 12-5.8-2.4-10-6-10-12v-8z" /><path d="M13 18l4 4 7-8" /></g>,
    <g key="ring"><circle cx="18" cy="18" r="11" /><path d="M12.5 18.5l4 4 7.5-8.5" /></g>,
];

const LoginScene = () => (
    <div className="lt-scene" aria-hidden="true">
        <div className="ls-world">
            <div className="ls-floor" />

            {/* The lit trail between one slab and the next. */}
            {[0, 1, 2].map((k) => (
                <div key={k} className="ls-conn" style={{ '--x': x(k) + 35, '--y': ROW_Y }}>
                    <i className={`ls-conn-fill ls-on-${k + 1}`} />
                </div>
            ))}

            {GLYPHS.map((glyph, k) => (
                <div key={k} className="ls-slab" style={{ '--x': x(k), '--y': ROW_Y }}>
                    <div className={`ls-lift ls-up-${k}`}>
                        {[0, 1, 2, 3, 4].map((z) => <i key={z} className="ls-layer" style={{ '--z': `${z * 2}px` }} />)}
                        <div className="ls-top">
                            <i className={`ls-glow ls-on-${k}`} />
                            <svg viewBox="0 0 36 36" width="34" height="34">{glyph}</svg>
                        </div>
                    </div>
                </div>
            ))}

            <i className="ls-docshadow" />
            <div className="ls-doc">
                <b /><i /><i /><i />
            </div>

            {/* Stands up facing the viewer: the page tilts the floor, this undoes the tilt. */}
            <div className="ls-seal" style={{ '--x': x(3), '--y': ROW_Y }}>
                <div className="ls-seal-in"><ApprovedSeal size={86} /></div>
            </div>
        </div>
    </div>
);

export default LoginScene;
