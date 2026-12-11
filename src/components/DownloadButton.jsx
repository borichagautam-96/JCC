import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// A download button whose file visibly leaves for the downloads tray.
//
// The button keeps whatever look the caller gives it. On click its icon becomes a spinning ring
// while the file is fetched; once the file has been handed to the browser the ring turns into a
// green tick and a small page lifts out of the button, flips, and curves up to the top-right corner,
// which is where Chrome and Edge show downloads. Nothing flies if the download fails.
//
// Either pass `onDownload` (async; return false when it failed and has told the user why) or, when
// the file is already in hand, `href` and `fileName`. `tag` is the line printed on the page, normally
// the claim number. The page is drawn in <body>, so no dialog or table can clip it.
// Styles: styles/download.css.

const MIN_RING_MS = 320;   // long enough to be seen when the file is instant
const FLIGHT_MS = 1150;
const GHOSTS = 2;          // fading copies trailing the page
const DONE_MS = 1700;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const saveFile = (href, fileName) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = fileName || '';
    document.body.appendChild(link);
    link.click();
    link.remove();
};

const fileKind = (fileName) => {
    const ext = /\.([a-z0-9]+)$/i.exec(fileName || '')?.[1]?.toLowerCase();
    if (!ext || ext === 'pdf') return 'PDF';
    if (['png', 'jpg', 'jpeg'].includes(ext)) return 'IMG';
    return 'FILE';
};

// Rise and flip out of the button, hang for a beat, then accelerate along a curve to the corner.
const flightPath = (from, to) => {
    const lift = { x: from.x, y: Math.max(46, from.y - 78) };
    const bend = { x: lift.x + (to.x - lift.x) * 0.2, y: Math.max(8, Math.min(lift.y, to.y) - 60) };
    const frame = (offset, p, turn, tilt, scale, opacity) => ({
        offset,
        opacity,
        transform: `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%) perspective(600px) rotateY(${turn}deg) rotate(${tilt}deg) scale(${scale})`,
    });
    const frames = [
        frame(0, from, -140, 0, 0.2, 0),
        frame(0.2, lift, 0, -10, 1.18, 1),
        frame(0.34, { x: lift.x, y: lift.y - 6 }, 0, -5, 1.05, 1),
    ];
    for (let i = 1; i <= 10; i += 1) {
        const u = i / 10;
        const t = u * u;
        const at = (a, b, c) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
        frames.push(frame(0.34 + 0.66 * u, { x: at(lift.x, bend.x, to.x), y: at(lift.y, bend.y, to.y) },
            0, -5 + 32 * t, 1.05 - 0.77 * t, u > 0.85 ? Math.max(0, (1 - u) / 0.15) : 1));
    }
    return frames;
};

const Flight = ({ from, tag, kind }) => {
    const rootRef = useRef(null);
    const to = { x: window.innerWidth - 92, y: 18 };

    useLayoutEffect(() => {
        const frames = flightPath(from, to);
        const pages = rootRef.current.querySelectorAll('.dl-page');
        const running = [...pages].map((page, i) => page.animate?.(frames, {
            duration: FLIGHT_MS, delay: (pages.length - 1 - i) * 60, fill: 'both',
        }));
        return () => running.forEach((a) => a?.cancel());
        // The path is fixed for the life of one flight.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return createPortal(
        <div className="dl-flight" ref={rootRef} aria-hidden="true">
            {/* Ghosts first, so the real page (last) is drawn on top and leaves first. */}
            {Array.from({ length: GHOSTS + 1 }, (_, i) => (
                <div key={i} className={`dl-page${i < GHOSTS ? ` is-ghost is-ghost-${GHOSTS - i}` : ''}`}>
                    <div className="dl-sheet">
                        <i className="dl-fold" />
                        <span className={`dl-kind is-${kind.toLowerCase()}`}>{kind}</span>
                        <i className="dl-line" />
                        <i className="dl-line" />
                        <i className="dl-line is-short" />
                        {tag && <span className="dl-tag">{tag}</span>}
                    </div>
                </div>
            ))}
            <i className="dl-landing" style={{ left: to.x, top: to.y, animationDelay: `${FLIGHT_MS - 140}ms` }} />
        </div>,
        document.body,
    );
};

const DownloadButton = ({
    onDownload,
    href,
    fileName,
    tag,
    className = '',
    children,
    disabled = false,
    ...rest
}) => {
    const [phase, setPhase] = useState('idle');     // idle | preparing | done
    const [mark, setMark] = useState(null);         // where the ring and tick sit inside the button
    const [from, setFrom] = useState(null);         // set while a page is in the air
    const btnRef = useRef(null);
    const timerRef = useRef(null);
    const aliveRef = useRef(true);
    const busyRef = useRef(false);

    // Re-armed on mount: StrictMode runs mount, cleanup, mount.
    useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; clearTimeout(timerRef.current); };
    }, []);

    const handleClick = async () => {
        if (busyRef.current || disabled) return;
        busyRef.current = true;

        // The ring replaces the icon where there is one, and sits in the middle of a text-only button.
        const button = btnRef.current;
        const box = button.getBoundingClientRect();
        const icon = button.querySelector(':scope > svg:not(.dl-mark)')?.getBoundingClientRect();
        const size = icon ? Math.max(16, icon.width) : 16;
        const centre = icon
            ? { x: icon.left - box.left + icon.width / 2, y: icon.top - box.top + icon.height / 2 }
            : { x: box.width / 2, y: box.height / 2 };
        setMark({ onIcon: !!icon, style: { left: centre.x - size / 2 - button.clientLeft, top: centre.y - size / 2 - button.clientTop, width: size, height: size } });
        setPhase('preparing');

        const work = Promise.resolve()
            .then(() => (href ? saveFile(href, fileName) : onDownload?.()))
            .catch((error) => { console.error('Download failed:', error); return false; });
        const [ok] = await Promise.all([work, wait(MIN_RING_MS)]);
        if (!aliveRef.current) return;

        if (ok === false) { setPhase('idle'); busyRef.current = false; return; }
        setPhase('done');
        if (!reducedMotion()) {
            const now = btnRef.current.getBoundingClientRect();
            setFrom({ x: now.left + now.width / 2, y: now.top + now.height / 2 });
        }
        timerRef.current = setTimeout(() => {
            if (!aliveRef.current) return;
            setPhase('idle');
            setFrom(null);
            busyRef.current = false;
        }, DONE_MS);
    };

    return (
        <>
            <button
                {...rest}
                ref={btnRef}
                type="button"
                onClick={handleClick}
                disabled={disabled}
                aria-busy={phase === 'preparing'}
                data-state={phase === 'idle' ? undefined : phase}
                data-mark={phase === 'idle' ? undefined : (mark?.onIcon ? 'icon' : 'centre')}
                className={`dl-btn ${className}`}
            >
                {children}
                {phase !== 'idle' && (
                    <svg className="dl-mark" viewBox="0 0 20 20" style={mark?.style} aria-hidden="true">
                        {phase === 'preparing' ? (
                            <>
                                <circle className="dl-ring-track" cx="10" cy="10" r="8" />
                                <circle className="dl-ring" cx="10" cy="10" r="8" />
                            </>
                        ) : (
                            <>
                                <circle className="dl-disc" cx="10" cy="10" r="10" />
                                <path className="dl-tick" d="M5.5 10.4l3 3 6-6.4" />
                            </>
                        )}
                    </svg>
                )}
            </button>
            <span className="dx-sr-only" role="status">{phase === 'done' ? `${fileName || tag || 'File'} downloaded` : ''}</span>
            {from && <Flight from={from} tag={tag} kind={fileKind(fileName)} />}
        </>
    );
};

export default DownloadButton;
