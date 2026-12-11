import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ThemeProvider } from './contexts/ThemeContext';
import { initLiquidGlass } from './utils/liquidGlass';
import { initDepthFx } from './utils/depthFx';
// Self-hosted (no Google Fonts round-trip) — only the weights the pilot uses.
import '@fontsource/ibm-plex-sans-condensed/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './index.css';
// After index.css on purpose: same-specificity rules here must win.
import './styles/depth.css';
import './styles/charts.css';
import './styles/claims.css';
import './styles/journey.css';
import './styles/celebrate.css';
import './styles/pobudget.css';
import './styles/myactions.css';
import './styles/dashextras.css';
import './styles/vhistory.css';
import './styles/claimform.css';
import './styles/vendors.css';
import './styles/usermgmt.css';
import './styles/dialogs.css';
import './styles/claimdrawer.css';
import './styles/hub.css';
import './styles/approvals.css';
import './styles/printing.css';
import './styles/inbox.css';
import './styles/invoicedialog.css';
import './styles/logistics2.css';
import './styles/feedback.css';
import './styles/motion.css';
import './styles/datepicker.css';
import './styles/select.css';
import './styles/toast.css';
import './styles/formflow.css';
import './styles/modals.css';
import './styles/tables.css';
import './styles/download.css';
import './styles/invoicereader.css';
import './styles/invoicepane.css';
import './styles/teammodal.css';
// The app shell chrome (navbar, sidebar, theme switch) — also after depth.css.
import './styles/shell.css';
import './styles/navextras.css';
import './styles/dock.css';
// Sign-in screen + the hand-overs in and out of the app.
import './styles/login.css';
import './styles/loginscene.css';

// Safety: clear any stranded logout fade class. That class sets #root to
// opacity 0, so if it ever survived a navigation the app would look blank.
document.documentElement.classList.remove('is-logging-out');

// Layer 6 — cursor-tracked reflection across glass surfaces.
initLiquidGlass();

// Tilt, glare, springs, pointer orb and click effects for the Hub + Logistics pilot.
initDepthFx();

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <ThemeProvider>
            <BrowserRouter>
                <App />
            </BrowserRouter>
        </ThemeProvider>
    </React.StrictMode>
);
