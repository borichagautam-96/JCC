import { useEffect, useState } from 'react';

// Turns the attached invoice into pictures of its pages, in the browser, for the panel beside the
// claim form. Nothing is uploaded. Pictures are used (not the browser's own PDF viewer) because
// that viewer does not show inside a page on most phones.
export const MAX_PAGES = 8;
const PAGE_WIDTH = 1500; // pixels: still sharp at twice the panel's width

const isPdfFile = (file) => String(file?.type || '').toLowerCase() === 'application/pdf'
    || String(file?.name || '').toLowerCase().endsWith('.pdf');

// pdf.js is large, so it is only fetched once there is a PDF to show.
const loadPdfJs = async () => {
    const [mod, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.js?url'),
    ]);
    const lib = mod.getDocument ? mod : mod.default;
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
};

const toPicture = (canvas) => new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject(new Error('no picture'))), 'image/png');
});

const EMPTY = { status: 'idle', pages: [], text: [], ratios: [], total: 0, url: '' };

// The words on a page and where they sit, as fractions of the page. Photos and scans give none.
const wordsOn = async (lib, page, viewport) => {
    const content = await page.getTextContent().catch(() => ({ items: [] }));
    return content.items.filter((item) => item.str?.trim()).map((item) => {
        const t = lib.Util.transform(viewport.transform, item.transform);
        if (Math.abs(t[1]) > Math.abs(t[0]) * 0.2) return null; // sideways text
        const size = Math.hypot(t[2], t[3]);
        return {
            str: item.str,
            x: t[4] / viewport.width,
            y: (t[5] - size * 0.85) / viewport.height,
            w: (item.width * viewport.scale) / viewport.width,
            h: (size * 1.1) / viewport.height,
        };
    }).filter(Boolean);
};

// -> { status: 'idle' | 'loading' | 'ready' | 'error', pages: [url], total, url: the file itself }
export const useInvoicePages = (file) => {
    const [state, setState] = useState({ ...EMPTY, file: null });

    useEffect(() => {
        if (!file) { setState({ ...EMPTY, file: null }); return undefined; }
        let gone = false;
        let task = null;
        const made = [];
        const url = URL.createObjectURL(file);
        made.push(url);

        if (!isPdfFile(file)) {
            setState({ ...EMPTY, file, status: 'ready', pages: [url], total: 1, url });
        } else {
            setState({ ...EMPTY, file, status: 'loading', url });
            (async () => {
                const lib = await loadPdfJs();
                const data = new Uint8Array(await file.arrayBuffer());
                if (gone) return;
                // isEvalSupported: false — an invoice is someone else's file, and with it on, this
                // version of pdf.js can be made to run script by a crafted font (CVE-2024-4367).
                task = lib.getDocument({ data, isEvalSupported: false });
                const pdf = await task.promise;
                const count = Math.min(pdf.numPages, MAX_PAGES);
                const pages = [];
                const text = [];
                const ratios = [];
                for (let n = 1; n <= count && !gone; n += 1) {
                    const page = await pdf.getPage(n);
                    const base = page.getViewport({ scale: 1 });
                    const viewport = page.getViewport({ scale: PAGE_WIDTH / base.width });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(viewport.width);
                    canvas.height = Math.round(viewport.height);
                    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
                    const picture = await toPicture(canvas);
                    canvas.width = 0; // let go of the pixels straight away
                    if (gone) { URL.revokeObjectURL(picture); return; }
                    made.push(picture);
                    const words = await wordsOn(lib, page, viewport);
                    if (gone) return;
                    pages.push(picture);
                    text.push(words);
                    ratios.push(viewport.width / viewport.height);
                    // Show each page as soon as it is drawn.
                    setState({ file, status: 'ready', pages: [...pages], text: [...text], ratios: [...ratios], total: pdf.numPages, url });
                }
            })().catch(() => {
                if (!gone) setState((s) => (s.pages.length ? s : { ...EMPTY, file, status: 'error', url }));
            });
        }

        return () => {
            gone = true;
            task?.destroy?.();
            made.forEach((u) => URL.revokeObjectURL(u));
        };
    }, [file]);

    // For one render after the file changes, the state still describes the old one.
    if (state.file !== file) return file ? { ...EMPTY, status: 'loading' } : EMPTY;
    return state;
};
