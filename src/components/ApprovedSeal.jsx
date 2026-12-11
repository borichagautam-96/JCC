import React, { useId } from 'react';

// The "approved" seal: a scalloped rosette with a check, stamped onto the page.
//
// It drops in tilted, lands with a small squash, a ring ripples out from the impact and the
// check draws itself. The seal is a picture with no words in it, so the tilt it settles at never
// touches text. Motion is transform / opacity / stroke-dashoffset only, under
// prefers-reduced-motion: no-preference; otherwise you simply get the finished seal.
//
//   size   pixel size of the square (default 104)
const LOBES = 18;
const rosette = (cx, cy, r, amp) => {
    const pts = [];
    for (let i = 0; i < 360; i += 1) {
        const t = (i / 360) * Math.PI * 2;
        const rr = r + amp * Math.cos(t * LOBES);
        pts.push(`${(cx + rr * Math.cos(t)).toFixed(2)},${(cy + rr * Math.sin(t)).toFixed(2)}`);
    }
    return `M${pts.join('L')}Z`;
};
const PATH = rosette(60, 56, 46, 3.2);

const ApprovedSeal = ({ size = 104 }) => {
    const gid = useId().replace(/:/g, '');
    return (
        <div className="seal" style={{ width: size, height: size }} aria-hidden="true">
            <svg className="seal-art" viewBox="0 0 120 120" width={size} height={size}>
                <defs>
                    <linearGradient id={`sg-${gid}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor="#4ADE80" />
                        <stop offset="1" stopColor="#15803D" />
                    </linearGradient>
                    <radialGradient id={`sh-${gid}`} cx="0.35" cy="0.28" r="0.8">
                        <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
                        <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
                    </radialGradient>
                </defs>
                <ellipse className="seal-shadow" cx="60" cy="112" rx="34" ry="5" />
                <circle className="seal-wave" cx="60" cy="56" r="46" />
                <path d={PATH} fill={`url(#sg-${gid})`} />
                <path d={PATH} fill={`url(#sh-${gid})`} />
                <circle cx="60" cy="56" r="35" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.6" />
                <path className="seal-check" d="M42 57 L55 70 L79 43" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" pathLength="1" strokeDasharray="1" />
            </svg>
        </div>
    );
};

export default ApprovedSeal;
