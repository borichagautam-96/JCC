// Makes the round photos for the "D&T Team" window: each one cropped to a square around the face and
// saved at the exact number of pixels it covers at the usual screen scaling levels (100% to 200%,
// and 3x phones), so the browser never has to resize it. Run again after changing a source picture:
//
//   node scripts/make-team-photos.mjs
import fs from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';

// The round photo is 128px wide on screen (styles/teammodal.css), which is a whole number of screen
// pixels at 100%, 125%, 150%, 175%, 200% and 300%. Keep the list in components/TeamModal.jsx the same.
const SIZES = [128, 160, 192, 224, 256, 384];

// x, y, side: the square to keep, in pixels of the source picture.
const PEOPLE = [
    { name: 'gautam', source: 'public/Gemini_Generated_Image_3em1k03em1k03em1 (1).png', x: 540, y: 70, side: 1320 },
    // This picture has black bars down both sides; the square stays inside them.
    { name: 'priti', source: 'public/IMG-20260202-WA0020.jpg', x: 190, y: 55, side: 950 },
];

// The canvas's own resizing leaves photos soft, so the pixels are resized here: a Lanczos filter,
// then a light sharpening to bring back edges (hair, glasses) that any shrinking dulls.
const lanczos = (x) => {
    if (x === 0) return 1;
    if (Math.abs(x) >= 3) return 0;
    const p = Math.PI * x;
    return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
};

// One direction at a time: `data` is rows of `from` pixels (4 channels), the result rows of `to`.
const shrinkRows = (data, rows, from, to) => {
    const out = new Float32Array(rows * to * 4);
    const step = from / to;
    for (let x = 0; x < to; x += 1) {
        const centre = (x + 0.5) * step - 0.5;
        const first = Math.ceil(centre - 3 * step);
        const last = Math.floor(centre + 3 * step);
        const weights = [];
        let total = 0;
        for (let i = first; i <= last; i += 1) {
            const w = lanczos((i - centre) / step);
            weights.push(w);
            total += w;
        }
        for (let y = 0; y < rows; y += 1) {
            for (let c = 0; c < 4; c += 1) {
                let sum = 0;
                for (let i = first; i <= last; i += 1) sum += data[(y * from + Math.min(from - 1, Math.max(0, i))) * 4 + c] * weights[i - first];
                out[(y * to + x) * 4 + c] = sum / total;
            }
        }
    }
    return out;
};

const turn = (data, width, height) => {
    const out = new Float32Array(data.length);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) out.set(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (x * height + y) * 4);
    }
    return out;
};

const sharpen = (data, size, amount) => {
    const out = Float32Array.from(data);
    for (let y = 1; y < size - 1; y += 1) {
        for (let x = 1; x < size - 1; x += 1) {
            for (let c = 0; c < 3; c += 1) {
                const at = (dx, dy) => data[((y + dy) * size + x + dx) * 4 + c];
                const blur = (4 * at(0, 0) + 2 * (at(-1, 0) + at(1, 0) + at(0, -1) + at(0, 1)) + at(-1, -1) + at(1, -1) + at(-1, 1) + at(1, 1)) / 16;
                out[(y * size + x) * 4 + c] = at(0, 0) + amount * (at(0, 0) - blur);
            }
        }
    }
    return out;
};

const resized = (image, { x, y, side }, size) => {
    const source = createCanvas(side, side);
    source.getContext('2d').drawImage(image, x, y, side, side, 0, 0, side, side);
    const pixels = source.getContext('2d').getImageData(0, 0, side, side).data;
    const narrow = shrinkRows(pixels, side, side, size);
    const small = turn(shrinkRows(turn(narrow, size, side), size, side, size), size, size);
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    const result = ctx.createImageData(size, size);
    result.data.set(Uint8ClampedArray.from(sharpen(small, size, 0.6)));
    ctx.putImageData(result, 0, 0);
    return canvas;
};

fs.mkdirSync('public/team', { recursive: true });
for (const person of PEOPLE) {
    const image = await loadImage(person.source);
    for (const size of SIZES) {
        const out = resized(image, person, size);
        const file = `public/team/${person.name}-${size}.jpg`;
        fs.writeFileSync(file, await out.encode('jpeg', 94));
        console.log(file, `${size}px`, `${Math.round(fs.statSync(file).size / 1024)} KB`);
    }
}
