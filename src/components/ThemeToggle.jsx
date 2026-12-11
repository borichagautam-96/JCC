import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from '../contexts/ThemeContext';
import { switchThemeWithReveal } from '../utils/themeReveal';

// The Eclipse theme switch: a small sky in a pill. Light = a glowing sun in a bright sky with a
// couple of clouds; dark = a silver moon in a navy sky with stars.
//
// Changing theme plays a short eclipse: the moon travels across the sun (going dark, with a
// corona flaring round it), and as it passes the night spreads out from the sun's position and
// the stars come in one by one (or, going back, the moon leaves and the sun rises out of it).
//
// It owns NO theme state. It reads `isDark` from ThemeContext and, on click, hands the change
// to the same path the rest of the app uses:
//   - utils/themeReveal.js swaps the palette in one transition-free frame and reveals it as a
//     circle growing out of this switch,
//   - ThemeContext.setTheme updates React state and persists the choice (localStorage), and the
//     boot script in index.html applies the saved theme before first paint (no wrong-theme flash).
//
// All of the motion is CSS (styles/shell.css, "Eclipse theme switch"), transform/opacity driven
// and inside prefers-reduced-motion: no-preference; without it the change is instant.
// It is mounted in the navbar and, floating, on the sign-in screen.
const FLIP_MS = 1100;
const STARS = 8;

const ThemeToggle = ({ className = '' }) => {
    const { isDark, setTheme } = useTheme();
    const buttonRef = useRef(null);
    const flipTimer = useRef(0);

    useEffect(() => () => window.clearTimeout(flipTimer.current), []);

    // React rewrites className whenever isDark changes, which would wipe a class added by hand, so
    // the flip class is added AFTER the new theme has rendered (inside the reveal's swap). The
    // keyframes start from the old state, so nothing visibly jumps.
    const playFlip = (next) => {
        const button = buttonRef.current;
        if (!button) return;
        button.style.setProperty('--ts-ring', next === 'dark' ? 'rgba(150, 170, 255, 0.8)' : 'rgba(255, 190, 60, 0.85)');
        button.classList.remove('is-flip-dark', 'is-flip-light');
        void button.offsetWidth; // eslint-disable-line no-void
        button.classList.add(next === 'dark' ? 'is-flip-dark' : 'is-flip-light');
        window.clearTimeout(flipTimer.current);
        flipTimer.current = window.setTimeout(() => button.classList.remove('is-flip-dark', 'is-flip-light'), FLIP_MS);
    };

    const handleClick = () => {
        const next = isDark ? 'light' : 'dark';
        switchThemeWithReveal(next, buttonRef.current, () => {
            const root = document.documentElement;
            root.setAttribute('data-theme', next);
            root.style.colorScheme = next;
            flushSync(() => setTheme(next));
            playFlip(next);
        });
    };

    return (
        <button
            ref={buttonRef}
            type="button"
            role="switch"
            aria-checked={isDark}
            aria-label="Dark mode"
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={handleClick}
            className={`theme-switch${isDark ? ' is-dark' : ''} ${className}`.trim()}
        >
            <span className="ec-track" aria-hidden="true">
                <span className="ec-day">
                    <span className="ec-cloud ec-cloud-a" />
                    <span className="ec-cloud ec-cloud-b" />
                </span>
                <span className="ec-night">
                    {Array.from({ length: STARS }, (_, i) => (
                        <span key={i} className={`ec-star ec-star-${i + 1}`} />
                    ))}
                </span>
                <span className="ec-corona" />
                <span className="ec-sun" />
                <span className="ec-moon" />
            </span>
        </button>
    );
};

export default ThemeToggle;
