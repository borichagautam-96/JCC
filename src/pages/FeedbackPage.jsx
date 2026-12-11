import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth, getDeviceId } from '../contexts/AuthContext';
import { useDialog } from '../components/DialogProvider';
import { formatDateTime } from '../utils/datetime';
import Select from '../components/Select';
import FileDrop from '../components/FileDrop';
import Collapse from '../components/Collapse';
import { pageTitleMap } from '../components/AppShell';
import { ChevronDown } from 'lucide-react';

const FEEDBACK_TYPES = [
  { value: 'bug', label: 'Bug' },
  { value: 'feature_request', label: 'Feature Request' },
  { value: 'improvement', label: 'Improvement' },
  { value: 'ui_ux', label: 'UI/UX' },
  { value: 'performance', label: 'Performance' },
  { value: 'other', label: 'Other' },
];

const STATUS_LABELS = {
  new: 'New',
  triaged: 'Triaged',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

// What each kind of feedback needs from you. The form shows only these questions, so a bug asks how to reproduce
// it, an idea asks what it would solve, and nobody fills in fields that do not apply.
//   descLabel / descPlaceholder  the main text box
//   extras  [field, label, placeholder, rows] shown under it (field = steps | expected | actual)
const TYPE_CONFIG = {
  bug: {
    descLabel: 'What went wrong?',
    descPlaceholder: 'What were you trying to do, and what happened instead?',
    extras: [
      ['stepsToReproduce', 'Steps to reproduce', 'Step 1, Step 2, Step 3', 3],
      ['expectedResult', 'What should have happened', 'What you expected', 2],
      ['actualResult', 'What actually happened', 'What you saw', 2],
    ],
  },
  feature_request: {
    descLabel: 'What would you like to be able to do?',
    descPlaceholder: 'Describe the feature or the change you have in mind',
    extras: [['expectedResult', 'What problem would this solve?', 'Who needs it, how often, and what it costs you today', 3]],
  },
  improvement: {
    descLabel: 'What could be better?',
    descPlaceholder: 'What is it now, and how should it work?',
    extras: [['expectedResult', 'What problem would this solve?', 'What gets easier or faster once this changes', 3]],
  },
  ui_ux: {
    descLabel: 'What looks or feels wrong?',
    descPlaceholder: 'Which part is confusing, hard to read or awkward to use?',
    extras: [['expectedResult', 'What would work better?', 'How you would expect it to look or behave', 3]],
  },
  performance: {
    descLabel: 'What is slow?',
    descPlaceholder: 'Which screen or action feels slow?',
    extras: [
      ['stepsToReproduce', 'What were you doing?', 'The steps leading up to it', 3],
      ['actualResult', 'How long did it take?', 'e.g. about 15 seconds to open the list', 2],
    ],
  },
  other: {
    descLabel: 'Your feedback',
    descPlaceholder: 'Tell us anything — what happened, what can be improved, or what you need',
    extras: [],
  },
};

const TITLE_MAX = 150;
const DESC_MAX = 2000;
const GENERAL = '__general__';

const refOf = (id) => `FB-${String(id).padStart(4, '0')}`;

const getDefaultForm = (sourcePath = '/') => ({
  feedbackType: 'improvement',
  title: '',
  description: '',
  modulePath: sourcePath || '/',
  stepsToReproduce: '',
  expectedResult: '',
  actualResult: '',
  contactAllowed: true,
});

const pageName = (path) => {
  if (!path) return 'General (not about a page)';
  if (pageTitleMap[path]) return pageTitleMap[path];
  const hit = Object.keys(pageTitleMap).filter((k) => k !== '/' && path.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
  return hit ? pageTitleMap[hit] : path;
};

const extFor = (type) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type] || 'png');

const FeedbackPage = () => {
  const { getToken } = useAuth();
  const dialog = useDialog();
  const location = useLocation();

  const sourcePath = useMemo(() => {
    const fromState = String(location.state?.sourcePath || '').trim();
    return fromState || '/';
  }, [location.state]);

  const [form, setForm] = useState(() => getDefaultForm(sourcePath));
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [changingPage, setChangingPage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(null);                 // { id } once submitted
  const [loadingMine, setLoadingMine] = useState(true);
  const [mineRows, setMineRows] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [shots, setShots] = useState({});                 // feedback id -> object URL of its screenshot
  const shotsRef = useRef({});

  const authHeaders = useMemo(() => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${getToken()}`,
    'X-Device-ID': getDeviceId(),
  }), [getToken]);

  useEffect(() => {
    setForm((prev) => ({ ...prev, modulePath: sourcePath }));
  }, [sourcePath]);

  // A thumbnail of the chosen screenshot (released when it changes or the page closes).
  useEffect(() => {
    if (!file) { setPreviewUrl(''); return undefined; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => () => Object.values(shotsRef.current).forEach((u) => URL.revokeObjectURL(u)), []);

  const fetchMyFeedback = async () => {
    setLoadingMine(true);
    try {
      const response = await fetch('/api/feedback/mine?limit=20', { headers: authHeaders });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load your feedback');
      }
      setMineRows(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error(error);
      await dialog.alert(error.message || 'Could not load your feedback history');
    } finally {
      setLoadingMine(false);
    }
  };

  useEffect(() => {
    fetchMyFeedback();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateField = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  // Paste a screenshot straight into the form (Ctrl+V / Cmd+V), as an alternative to browsing for it.
  const handlePaste = (event) => {
    const item = [...(event.clipboardData?.items || [])].find((i) => i.kind === 'file' && /^image\/(png|jpeg|webp)$/.test(i.type));
    if (!item) return;
    const blob = item.getAsFile();
    if (!blob) return;
    event.preventDefault();
    setFile(new File([blob], `pasted-screenshot.${extFor(blob.type)}`, { type: blob.type }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const payload = {
      feedbackType: String(form.feedbackType || '').trim(),
      title: String(form.title || '').trim(),
      description: String(form.description || '').trim(),
      modulePath: form.modulePath === GENERAL ? '' : String(form.modulePath || '').trim(),
      stepsToReproduce: String(form.stepsToReproduce || '').trim(),
      expectedResult: String(form.expectedResult || '').trim(),
      actualResult: String(form.actualResult || '').trim(),
      contactAllowed: Boolean(form.contactAllowed),
    };

    if (!payload.title) {
      await dialog.alert('Give your feedback a short title, so it is easy to find in the list.', { title: 'Title needed', variant: 'warning' });
      return;
    }
    if (!payload.description) {
      await dialog.alert('Please describe your feedback.', { title: 'Description needed', variant: 'warning' });
      return;
    }

    setSubmitting(true);
    try {
      // The screenshot goes first; the feedback then refers to it by the private name the server gave it.
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        const up = await fetch('/api/feedback/attachment', {
          method: 'POST',
          headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() },
          body: fd,
        });
        const upData = await up.json().catch(() => ({}));
        if (!up.ok) throw new Error(upData.error || 'Could not upload the screenshot');
        payload.attachmentPath = upData.attachmentPath;
      }

      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to submit feedback');
      }

      setSent({ id: data.id });
      setForm(getDefaultForm(sourcePath));
      setFile(null);
      setChangingPage(false);
      fetchMyFeedback();
    } catch (error) {
      console.error(error);
      await dialog.alert(error.message || 'Could not submit feedback', { title: 'Not sent', variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  // Opening an item shows the full report; its screenshot is fetched only then (it sits behind sign-in).
  const toggleItem = async (row) => {
    const opening = openId !== row.id;
    setOpenId(opening ? row.id : null);
    if (opening && row.has_attachment && !shotsRef.current[row.id]) {
      try {
        const res = await fetch(`/api/feedback/${row.id}/attachment`, { headers: { Authorization: `Bearer ${getToken()}`, 'X-Device-ID': getDeviceId() } });
        if (!res.ok) return;
        const url = URL.createObjectURL(await res.blob());
        shotsRef.current[row.id] = url;
        setShots((prev) => ({ ...prev, [row.id]: url }));
      } catch { /* the report is still readable without the picture */ }
    }
  };

  const config = TYPE_CONFIG[form.feedbackType] || TYPE_CONFIG.other;
  const pageOptions = useMemo(() => {
    const seen = new Set();
    return Object.entries(pageTitleMap)
      .filter(([, label]) => (seen.has(label) ? false : seen.add(label)))
      .map(([path, label]) => ({ path, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, []);

  let historyContent = null;
  if (loadingMine) {
    historyContent = <p style={{ margin: 0, color: 'var(--text-muted)' }}>Loading...</p>;
  } else if (mineRows.length === 0) {
    historyContent = <p style={{ margin: 0, color: 'var(--text-muted)' }}>No feedback submitted yet.</p>;
  } else {
    historyContent = (
      <div style={{ display: 'grid', gap: '0.7rem' }}>
        {mineRows.map((row) => {
          const open = openId === row.id;
          const title = row.title || String(row.description || '').slice(0, 60);
          return (
            <div key={row.id} className={`fb-item${open ? ' is-open' : ''}`}>
              <button type="button" className="fb-item-head" aria-expanded={open} onClick={() => toggleItem(row)}>
                <div className="fb-item-top">
                  <span className="fb-item-title">{title}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                    <span className={`fb-pill s-${row.status}`}>{STATUS_LABELS[row.status] || row.status}</span>
                    <ChevronDown size={16} className="fb-chev" aria-hidden="true" />
                  </span>
                </div>
                <div className="fb-item-meta">
                  <span className="dx-mono">{refOf(row.id)}</span>
                  <span style={{ textTransform: 'capitalize' }}>{String(row.feedback_type || 'other').replace('_', ' ')}</span>
                  {row.module_path ? <span>{pageName(row.module_path)}</span> : null}
                  <span>{formatDateTime(row.created_at)}</span>
                </div>
                {row.admin_note && !open ? <div className="fb-item-meta" style={{ color: 'var(--primary, #2563eb)' }}>Reply from admin — open to read</div> : null}
              </button>
              <Collapse open={open}>
                <div className="fb-item-body">
                  <dl style={{ margin: 0 }}>
                    <dt>Description</dt><dd>{row.description}</dd>
                    {row.steps_to_reproduce ? <><dt>Steps</dt><dd>{row.steps_to_reproduce}</dd></> : null}
                    {row.expected_result ? <><dt>Expected / wanted</dt><dd>{row.expected_result}</dd></> : null}
                    {row.actual_result ? <><dt>Actual</dt><dd>{row.actual_result}</dd></> : null}
                    {row.has_attachment ? <><dt>Screenshot</dt><dd>{shots[row.id] ? <img className="fb-item-img" src={shots[row.id]} alt="Your screenshot" /> : 'Loading…'}</dd></> : null}
                    <dt>Last update</dt><dd>{formatDateTime(row.updated_at || row.created_at)}{row.resolved_at ? ` · resolved ${formatDateTime(row.resolved_at)}` : ''}</dd>
                  </dl>
                  {row.admin_note ? (
                    <div className="fb-note"><strong>Reply from admin:</strong> {row.admin_note}</div>
                  ) : null}
                </div>
              </Collapse>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="container page-shell fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">Feedback</h1>
          <p className="page-subtitle">Share bugs, ideas, and improvements. Admin can review and track every submission.</p>
        </div>
      </div>

      <div className="fb-grid">
        {sent ? (
          <div className="glass-card fb-done" role="status">
            <svg className="fb-check" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28" /><path d="M20 33l8 8 17-18" /></svg>
            <h3>Feedback sent — thank you</h3>
            <div className="fb-ref">{refOf(sent.id)}</div>
            <ol className="fb-next">
              <li>An admin reviews it and may ask you a question if you allowed contact.</li>
              <li>Its status moves from New to Triaged, In Progress and Resolved.</li>
              <li>You can follow it, and read any reply, under <b>My Recent Feedback</b>.</li>
            </ol>
            <button type="button" className="btn btn-primary" onClick={() => setSent(null)}>Send more feedback</button>
          </div>
        ) : (
          <form className="glass-card" onSubmit={handleSubmit} onPaste={handlePaste}>
            <h3 style={{ marginTop: 0, marginBottom: '1rem' }}>Submit Feedback</h3>

            <div className="fb-about">
              <span>About: <b>{pageName(form.modulePath === GENERAL ? '' : form.modulePath)}</b></span>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setChangingPage((v) => !v)}>{changingPage ? 'Done' : 'Change'}</button>
            </div>
            <Collapse open={changingPage}>
              <div className="input-group">
                <label className="input-label" htmlFor="feedback-page">Which page is this about?</label>
                <Select id="feedback-page" className="input-field" value={form.modulePath === '' || form.modulePath === GENERAL ? GENERAL : form.modulePath}
                  onChange={(event) => updateField('modulePath', event.target.value === GENERAL ? '' : event.target.value)}>
                  <option value={GENERAL}>General (not about a page)</option>
                  {pageOptions.map((o) => <option key={o.path} value={o.path}>{o.label}</option>)}
                </Select>
              </div>
            </Collapse>

            <div className="input-group">
              <label className="input-label" htmlFor="feedback-type">Type</label>
              <Select
                id="feedback-type"
                className="input-field"
                value={form.feedbackType}
                onChange={(event) => updateField('feedbackType', event.target.value)}
              >
                {FEEDBACK_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </Select>
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="feedback-title">Short title <span style={{ color: 'var(--stat-red)' }}>*</span></label>
              <input
                id="feedback-title"
                className="input-field"
                value={form.title}
                maxLength={TITLE_MAX}
                onChange={(event) => updateField('title', event.target.value)}
                placeholder="One line, e.g. “Remove row button not visible”"
                required
              />
              <div className="fb-count">{form.title.length}/{TITLE_MAX}</div>
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="feedback-description">{config.descLabel} <span style={{ color: 'var(--stat-red)' }}>*</span></label>
              <textarea
                id="feedback-description"
                className="input-field"
                rows={4}
                value={form.description}
                maxLength={DESC_MAX}
                onChange={(event) => updateField('description', event.target.value)}
                placeholder={config.descPlaceholder}
                required
              />
              <div className="fb-count">{form.description.length}/{DESC_MAX}</div>
            </div>

            {config.extras.map(([field, label, placeholder, rows]) => (
              <div className="input-group" key={field}>
                <label className="input-label" htmlFor={`feedback-${field}`}>{label}</label>
                <textarea
                  id={`feedback-${field}`}
                  className="input-field"
                  rows={rows}
                  value={form[field]}
                  onChange={(event) => updateField(field, event.target.value)}
                  placeholder={placeholder}
                />
              </div>
            ))}

            <div className="input-group">
              <label className="input-label">Screenshot <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span></label>
              {file ? (
                <div className="fb-shot">
                  {previewUrl ? <img src={previewUrl} alt="Screenshot preview" /> : null}
                  <span className="name" title={file.name}>{file.name} · {(file.size / 1024).toFixed(0)} KB</span>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setFile(null)}>Remove</button>
                </div>
              ) : (
                <FileDrop name="screenshot" file={null} onFile={setFile} accept=".png,.jpg,.jpeg,.webp" hint="PNG, JPG or WEBP up to 5 MB" />
              )}
              <p className="fb-hint">Tip: copy a screenshot and press Ctrl+V anywhere in this form to attach it.</p>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', color: 'var(--text-body)' }}>
              <input
                type="checkbox"
                checked={form.contactAllowed}
                onChange={(event) => updateField('contactAllowed', event.target.checked)}
              />
              <span>You can contact me for clarification</span>
            </label>

            <button type="submit" className={`btn btn-primary${submitting ? ' is-loading' : ''}`} disabled={submitting}>
              Submit Feedback
            </button>
          </form>
        )}

        <div className="glass-card" style={{ maxHeight: '680px', overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem' }}>
            <h3 style={{ margin: 0 }}>My Recent Feedback</h3>
            <button className="btn btn-outline" type="button" onClick={fetchMyFeedback} disabled={loadingMine}>
              {loadingMine ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {historyContent}
        </div>
      </div>
    </div>
  );
};

export default FeedbackPage;
