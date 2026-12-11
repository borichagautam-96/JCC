import React, { useEffect, useState } from 'react';
import { Building2, Check, Copy, Mail, Package, X, Zap } from 'lucide-react';

// `photo` names the files in public/team, already cropped to the face and made at the sizes they
// are shown at (scripts/make-team-photos.mjs). Do not resize or zoom them with CSS: stretching a
// picture after the browser has drawn it small is what makes it blurry.
const DEFAULT_TEAM = [
    {
        id: 'team-slot-gautam',
        name: 'Gautam Boricha',
        email: 'gautam.boricha@larsentoubro.com',
        photo: '/team/gautam',
    },
    {
        id: 'team-slot-priti',
        name: 'Priti Gusaine',
        email: 'priti.gusaine@larsentoubro.com',
        photo: '/team/priti',
    },
];

// The widths made by scripts/make-team-photos.mjs: one for each usual screen scaling level.
const PHOTO_SIZES = [128, 160, 192, 224, 256, 384];

const FACTS = [
    { label: 'Platform', value: 'InFloAI', Icon: Zap },
    { label: 'Organisation', value: 'TLS Digital', Icon: Building2 },
    { label: 'Release', value: 'v2.4 — May 2026', Icon: Package },
    { label: 'Status', value: 'Live', live: true },
];

const getInitials = (name) =>
    String(name || '')
        .split(' ')
        .filter(Boolean)
        .map((part) => part[0])
        .slice(0, 2)
        .join('')
        .toUpperCase();

// The app is often opened over plain http on the office network, where the newer clipboard
// call is not available.
const copyText = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch { /* refused: try the older way below */ }
    }
    const box = document.createElement('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
};

// The photo leans towards the pointer (the styles apply it only where motion is welcome).
const lean = (e) => {
    if (e.pointerType !== 'mouse') return;
    const card = e.currentTarget;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--lean-x', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    card.style.setProperty('--lean-y', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
};
const settle = (e) => {
    e.currentTarget.style.removeProperty('--lean-x');
    e.currentTarget.style.removeProperty('--lean-y');
};

const Member = ({ member, index }) => {
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) return undefined;
        const timer = window.setTimeout(() => setCopied(false), 1600);
        return () => window.clearTimeout(timer);
    }, [copied]);

    return (
        <article className="tt-member" style={{ '--i': index }} onPointerMove={lean} onPointerLeave={settle}>
            <div className="tt-photo">
                <span className="tt-ring" aria-hidden="true" />
                <span className="tt-face">
                    {member.photo ? (
                        <img
                            sizes="(max-width: 620px) 64px, 128px"
                            srcSet={PHOTO_SIZES.map((w) => `${member.photo}-${w}.jpg ${w}w`).join(', ')}
                            src={`${member.photo}-256.jpg`}
                            width="128"
                            height="128"
                            alt={member.name}
                        />
                    ) : <span className="tt-initials">{getInitials(member.name)}</span>}
                </span>
            </div>
            <div className="tt-who">
                <h5 className="tt-name">{member.name}</h5>
                {member.role && <p className="tt-role">{member.role}</p>}
                {member.email && (
                    <>
                        <p className="tt-email">{member.email}</p>
                        <div className="tt-actions">
                            <a className="tt-btn" href={`mailto:${member.email}`}><Mail size={14} aria-hidden="true" /> Email</a>
                            <button
                                type="button"
                                className={`tt-btn${copied ? ' is-done' : ''}`}
                                onClick={() => copyText(member.email).then((ok) => ok && setCopied(true)).catch(() => {})}
                            >
                                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                                <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
                            </button>
                        </div>
                    </>
                )}
            </div>
        </article>
    );
};

// Scroll lock, focus and Escape come from utils/useModalBehaviour, as for every window. This one
// used to lock scrolling itself as well, and the two together left the page locked after closing.
const TeamModal = ({ isOpen, onClose, team = DEFAULT_TEAM }) => {
    if (!isOpen) return null;

    return (
        <div
            className="team-modal-overlay"
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <section className="tt-card" role="dialog" aria-modal="true" aria-labelledby="team-modal-title">
                <header className="tt-hero">
                    <span className="tt-glow tt-glow-a" aria-hidden="true" />
                    <span className="tt-glow tt-glow-b" aria-hidden="true" />
                    <button type="button" className="tt-close" onClick={onClose} aria-label="Close">
                        <X size={18} aria-hidden="true" />
                    </button>
                    <img className="tt-mark" src="/infloai-mark.svg" alt="" />
                    <h3 id="team-modal-title" className="tt-title">D&amp;T Team</h3>
                    <p className="tt-sub">Built by the TLS Digital Team</p>
                    <p className="tt-unit">InFloAI Delivery Unit · Development Team (D&amp;T)</p>
                </header>

                <div className="tt-members">
                    {team.map((member, index) => <Member key={member.id || member.name} member={member} index={index} />)}
                </div>

                <dl className="tt-facts">
                    {FACTS.map(({ label, value, Icon, live }, i) => (
                        <div key={label} className="tt-fact" style={{ '--i': i }}>
                            <span className="tt-fact-icon" aria-hidden="true">
                                {live ? <span className="tt-live" /> : <Icon size={16} />}
                            </span>
                            <dt>{label}</dt>
                            <dd className={live ? 'is-live' : undefined}>{value}</dd>
                        </div>
                    ))}
                </dl>

                <footer className="tt-foot">
                    <span>InFloAI - JCC Automation System</span>
                    <span>TLS Digital</span>
                </footer>
            </section>
        </div>
    );
};

export default TeamModal;
