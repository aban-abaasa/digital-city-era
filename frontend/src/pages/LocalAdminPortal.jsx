import React, { useCallback, useEffect, useState } from 'react';
import { FiActivity, FiBox, FiLogOut, FiPackage, FiRefreshCw, FiServer, FiShoppingCart, FiUsers } from 'react-icons/fi';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { supabaseConfig } from '../services/supabase';
import { getLocalStaffSession } from '../services/localBusinessStaffService';
import { getLocalCashSales } from '../services/localCashSaleService';
import { listInventory } from '../services/localInventoryService';
import './BusinessLocalServerSetup.css';

const money = (value) => Number(value || 0).toLocaleString('en-UG', {
  style: 'currency',
  currency: 'UGX',
  maximumFractionDigits: 0,
});

const Tile = ({ to, icon: Icon, title, text }) => (
  <Link to={to} className="bls-tile">
    <span className="bls-tile-icon"><Icon /></span>
    <span className="bls-tile-text"><b>{title}</b><small>{text}</small></span>
    <span className="bls-tile-go" aria-hidden="true">›</span>
  </Link>
);

export default function LocalAdminPortal() {
  const { user: authUser, logout } = useAuth();
  const navigate = useNavigate();
  const user = authUser || getLocalStaffSession()?.user || null;
  const [inventory, setInventory] = useState([]);
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    const failures = [];
    const [inventoryResult, salesResult] = await Promise.all([
      listInventory().catch((requestError) => { failures.push(requestError); return []; }),
      getLocalCashSales().catch((requestError) => { failures.push(requestError); return []; }),
    ]);
    setInventory(inventoryResult);
    setSales(salesResult);
    if (failures.length) setError('Some local data could not be read. The dashboard is still available; check that the local database service is running.');
    setLoading(false);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  if (!supabaseConfig.localBusinessServer) return <Navigate to="/admin-portal" replace />;
  if (!user) return <Navigate to="/local-staff-login" replace />;
  if (!['owner', 'admin'].includes(user.localRole)) return <Navigate to="/local-home" replace />;

  const lowStock = inventory.filter((item) => Number(item.current_stock) > 0 && Number(item.current_stock) <= Math.max(Number(item.minimum_stock) || 0, Number(item.reorder_point) || 0)).length;
  const outOfStock = inventory.filter((item) => Number(item.current_stock) <= 0).length;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todaySales = sales.filter((sale) => new Date(sale.created_at) >= today).reduce((sum, sale) => sum + Number(sale.total_amount || 0), 0);
  const signOut = async () => { await logout(); navigate('/local-staff-login', { replace: true }); };

  return (
    <main className="bls-page">
      <div className="bls is-wide">
        <header className="bls-hero">
          <p className="bls-eyebrow">Local Admin</p>
          <h1>Business dashboard</h1>
          <p className="bls-lead">This dashboard reads the local server. It stays open and usable when the internet or cloud Supabase is unavailable.</p>
          <div className="bls-stats">
            <span title={supabaseConfig.nodeId || undefined}><FiServer style={{ verticalAlign: '-2px' }} /> {window.location.host} · ID ···{supabaseConfig.nodeId?.slice(-8) || 'unavailable'}</span>
            <span>{inventory.length} products</span>
            <span>{sales.filter((sale) => new Date(sale.created_at) >= today).length} cash sales today</span>
          </div>
        </header>

        <section className="bls-card">
          <div className="bls-card-head">
            <div><h2>Today on this server</h2><p>Local totals; cloud sync status does not block these screens.</p></div>
            <button type="button" className="bls-btn is-ghost is-small" onClick={refresh} disabled={loading}><FiRefreshCw className={loading ? 'animate-spin' : ''} /> Refresh</button>
          </div>
          <div className="bls-body">
            {error && <p className="bls-err" role="status">{error}</p>}
            <div className="bls-stats bls-local-stats">
              <span><FiShoppingCart /> {money(todaySales)}</span>
              <span><FiPackage /> {inventory.length} products</span>
              <span><FiActivity /> {lowStock} low stock</span>
              <span><FiBox /> {outOfStock} out of stock</span>
            </div>
          </div>
        </section>

        <section className="bls-card">
          <div className="bls-card-head"><div><h2>Admin tools</h2><p>All links below use this business server while you are here.</p></div></div>
          <div className="bls-body"><div className="bls-tiles">
            <Tile to="/local-inventory" icon={FiPackage} title="Products & inventory" text="Search the complete local catalog, edit products, and adjust stock." />
            <Tile to="/reports" icon={FiActivity} title="Local reports" text="Review cash sales, products sold, and stock from this server." />
            <Tile to="/local-staff" icon={FiUsers} title="Manage local staff" text="Create or disable local Admin and Cashier accounts." />
            <Tile to="/business-local-server" icon={FiServer} title="Server settings" text="Check pairing, LAN access, and safe server updates." />
            <Tile to="/cashier-portal" icon={FiShoppingCart} title="Cashier station" text="Open the local cash-sale screen." />
          </div></div>
        </section>

        <button type="button" className="bls-btn is-ghost is-small" onClick={signOut}><FiLogOut /> Sign out</button>
      </div>
    </main>
  );
}
