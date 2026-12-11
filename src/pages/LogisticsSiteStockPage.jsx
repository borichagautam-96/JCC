import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useDialog } from '../components/DialogProvider';
import PageSkeleton from '../components/PageSkeleton';
import { useAuth } from '../contexts/AuthContext';
import { useLogisticsApi, useLocationsApi } from '../utils/useLogisticsApi';
import { getLogisticsAccess } from '../utils/logisticsAccess';
import EmptyState from '../components/EmptyState';
import PageHero from '../components/PageHero';
import { Warehouse } from 'lucide-react';

// What THIS person's location holds right now. For site receivers, who cannot see the
// organisation-wide overview.
const LogisticsSiteStockPage = () => {
    const api = useLogisticsApi();
    const getLocations = useLocationsApi();
    const dialog = useDialog();
    const { user } = useAuth();
    const access = getLogisticsAccess(user);

    const [rows, setRows] = useState([]);
    const [siteName, setSiteName] = useState('');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        (async () => {
            try {
                if (!access.homeLocationId) throw new Error('Your account has no location set. Ask an admin to assign one.');
                const [stock, locs] = await Promise.all([api(`/location-stock/${access.homeLocationId}`), getLocations()]);
                setRows(stock);
                setSiteName(locs.find((l) => String(l.id) === access.homeLocationId)?.name || '');
            } catch (e) {
                await dialog.alert(e.message, { title: 'Error', variant: 'error' });
            } finally {
                setLoading(false);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (loading) {
        return <PageSkeleton layout="list" />;
    }

    return (
        <div className="container page-shell">
            <div className="fade-in">
                <PageHero icon={Warehouse} title={`Stock at ${siteName || 'your site'}`} sub="What is on hand here right now.">
                    <Link to="/logistics/return/new" className="btn btn-outline">Return Goods</Link>
                </PageHero>

                <div className="glass-card">
                    <div className="table-container">
                        <table className="table">
                            <thead><tr><th>Item</th><th>Category</th><th>On hand</th></tr></thead>
                            <tbody>
                                {rows.length === 0 ? (
                                    <tr><td colSpan="3" style={{ padding: 0 }}><EmptyState icon="inbox" title="No stock at this location." compact /></td></tr>
                                ) : rows.map((r) => (
                                    <tr key={r.item_id}>
                                        <td style={{ fontWeight: 600 }}>{r.name}</td>
                                        <td>{r.category || '—'}</td>
                                        <td style={{ fontWeight: 700 }}>{r.qty} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>{r.unit}</span></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LogisticsSiteStockPage;
