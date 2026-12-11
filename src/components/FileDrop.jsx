import React, { useRef, useState } from 'react';
import { FileText, UploadCloud, X } from 'lucide-react';

// A drop zone for one file, in place of the browser's "Choose File" button.
//
//   <FileDrop name="attachment" file={file} onFile={setFile} accept=".pdf,.jpg,.jpeg,.png" hint="PDF, JPG or PNG">
//       {extra actions shown next to the chosen file, e.g. an "Extract from PDF" button}
//   </FileDrop>
//
// Click or press Enter/Space on the zone to browse, or drop a file on it. Nothing is uploaded here: it
// hands the File to `onFile` (and null when removed), exactly as the old <input type="file"> did, and the
// real input stays in the page (visually hidden) so the form still has it. A file of the wrong type is
// refused with a message rather than silently ignored.
const formatSize = (bytes) => {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};

const FileDrop = ({ name, file, onFile, accept = '', hint = '', children }) => {
    const inputRef = useRef(null);
    const [drag, setDrag] = useState(false);
    const [problem, setProblem] = useState('');
    const allowed = accept.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

    const accepts = (f) => allowed.length === 0 || allowed.some((a) => (a.startsWith('.') ? f.name.toLowerCase().endsWith(a) : f.type === a));

    const take = (f) => {
        if (!f) return;
        if (!accepts(f)) {
            setProblem(`“${f.name}” can't be attached. ${hint ? `Use ${hint}.` : ''}`);
            return;
        }
        setProblem('');
        onFile(f);
    };

    const remove = () => {
        setProblem('');
        if (inputRef.current) inputRef.current.value = '';
        onFile(null);
    };

    const onDrop = (e) => {
        e.preventDefault();
        setDrag(false);
        take(e.dataTransfer?.files?.[0]);
    };

    return (
        <div className="filedrop">
            <input
                ref={inputRef}
                type="file"
                name={name}
                accept={accept}
                className="filedrop-input"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => take(e.target.files?.[0])}
            />
            {!file ? (
                <button
                    type="button"
                    className={`filedrop-zone${drag ? ' is-drag' : ''}`}
                    onClick={() => inputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={onDrop}
                >
                    <span className="filedrop-icon" aria-hidden="true"><UploadCloud size={22} /></span>
                    <span className="filedrop-title">Drag and drop the invoice here</span>
                    <span className="filedrop-sub">or <u>browse your files</u>{hint ? ` · ${hint}` : ''}</span>
                </button>
            ) : (
                <div className="filedrop-file" key={`${file.name}-${file.size}`}>
                    <span className="filedrop-file-icon" aria-hidden="true"><FileText size={20} /></span>
                    <span className="filedrop-file-body">
                        <span className="filedrop-file-name" title={file.name}>{file.name}</span>
                        <span className="filedrop-file-meta">{formatSize(file.size)} · attached</span>
                    </span>
                    <span className="filedrop-file-actions">
                        {children}
                        <button type="button" className="filedrop-link" onClick={() => inputRef.current?.click()}>Replace</button>
                        <button type="button" className="filedrop-remove" onClick={remove} aria-label={`Remove ${file.name}`} title="Remove file">
                            <X size={16} aria-hidden="true" />
                        </button>
                    </span>
                </div>
            )}
            {problem && <p className="filedrop-problem" role="alert">{problem}</p>}
        </div>
    );
};

export default FileDrop;
