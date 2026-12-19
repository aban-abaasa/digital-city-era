import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiArrowLeft, FiBarChart2, FiPackage, FiRefreshCw, FiShoppingCart } from 'react-icons/fi';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { supabaseConfig } from '../services/supabase';
import { getLocalStaffSession } from '../services/localBusinessStaffService';
import { getLocalCashSales } from '../services/localCashSaleService';
import { listInventory } from '../services/localInventoryService';
import './BusinessLocalServerSetup.css';

const formatMoney = (value) => Number(value || 0).toLocaleString('en-UG', {
  style: 'currency',
  currency: 'UGX',
  maximumFractionDigits: 0,
});
const toStart = (value) => new Date(`${value}T00:00:00`).toISOString();
const toEnd = (value) => new Date(`${value}T23:59:59.999`).toISOString();
const defaultFrom = () => { const value = new Date(); value.setDate(value.getDate() - 29); return value.toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);

export default function LocalReports() {
  const { user: authUser } = useAuth();
  const user = authUser || getLocalStaffSession()?.user || null;
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(today);
  const [sales, setSales] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    const failures = [];
    const [salesResult, inventoryResult] = await Promise.all([
      getLocalCashSales({ from: toStart(from), to: toEnd(to) }).catch((requestError) => { failures.push(requestError); return []; }),
      listInventory().catch((requestError) => { failures.push(requestError); return []; }),
    ]);
    setSales(salesResult);
    setInventory(inventoryResult);
    if (failures.length) setError('Local report data is unavailable right now. The page remains available; click Refresh after the local database service is back.');
    setLoading(false);
  }, [from, to]);

  useEffect(() => { refresh(); }, [refresh]);

  const summary = useMemo(() => {
    const products = new Map();
    const days = new Map();
    let revenue = 0;
    let items = 0;
    sales.forEach((sale) => {
      revenue += Number(sale.total_amount || 0);
      items += Number(sale.items_count || 0);
      const day = String(sale.created_at || '').slice(0, 10) || 'Unknown';
      days.set(day, (days.get(day) || 0) + Number(sale.total_amount || 0));
      (Array.isArray(sale.items) ? sale.items : []).forEach((item) => {
        const key = item.product_name || item.name || item.product_id || 'Unknown product';
        const current = products.get(key) || { name: key, quantity: 0, revenue: 0 };
        current.quantity += Number(item.quantity || 0);
        current.revenue += Number(item.line_total || item.total || 0);
        products.set(key, current);
      });
    });
    return {
      revenue,
      items,
      average: sales.length ? revenue / sales.length : 0,
      topProducts: [...products.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 8),
      days: [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 10),
    };
  }, [sales]);

  if (!supabaseConfig.localBusinessServer) return <Navigate to="/reports" replace />;
  if (!user) return <Navigate to="/local-staff-login" replace />;
  if (!['owner', 'admin'].includes(user.localRole)) return <Navigate to="/local-home" replace />;

  const lowStock = inventory.filter((item) => Number(item.current_stock) <= Math.max(Number(item.minimum_stock) || 0, Number(item.reorder_point) || 0)).length;

  return (
    <main className="bls-page">
      <div className="bls is-wide">
        <Link to="/admin-portal" className="bls-back"><FiArrowLeft /> Admin dashboard</Link>
        <header className="bls-hero">
          <p className="bls-eyebrow">Local Admin</p>
          <h1>Reports</h1>
          <p className="bls-lead">These reports are calculated from cash sales and inventory stored on this server. They do not require internet access or cloud Supabase.</p>
        </header>

        <section className="bls-card">
          <div className="bls-card-head">
            <div><h2>Report period</h2><p>Only local cash sales in this date range are included.</p></div>
            <button type="button" className="bls-btn is-ghost is-small" onClick={refresh} disabled={loading}><FiRefreshCw className={loading ? 'animate-spin' : ''} /> Refresh</button>
          </div>
          <div className="bls-body">
            <div className="bls-two">
              <label className="bls-field"><span>From</span><input className="bls-input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
              <label className="bls-field"><span>To</span><input className="bls-input" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
            </div>
            {error && <p className="bls-err" role="status">{error}</p>}
            <div className="bls-stats bls-local-stats">
              <span><FiShoppingCart /> {formatMoney(summary.revenue)} sales</span>
              <span>{sales.length} receipts</span>
              <span>{summary.items} items</span>
              <span>Average {formatMoney(summary.average)}</span>
              <span><FiPackage /> {lowStock} low-stock products</span>
            </div>
          </div>
        </section>

        <section className="bls-grid2">
          <div className="bls-card"><div className="bls-card-head"><div><h2><FiBarChart2 /> Sales by day</h2></div></div><div className="bls-body">
            {summary.days.length ? <ul className="bls-stafflist">{summary.days.map(([day, amount]) => <li className="bls-staffrow" key={day}><div className="bls-staffinfo"><b>{day}</b><small>{formatMoney(amount)}</small></div></li>)}</ul> : <p className="bls-sub">No local sales in this period.</p>}
          </div></div>
          <div className="bls-card"><div className="bls-card-head"><div><h2>Top products</h2></div></div><div className="bls-body">
            {summary.topProducts.length ? <ul className="bls-stafflist">{summary.topProducts.map((product) => <li className="bls-staffrow" key={product.name}><div className="bls-staffinfo"><b>{product.name}</b><small>{product.quantity} sold · {formatMoney(product.revenue)}</small></div></li>)}</ul> : <p className="bls-sub">Product sales will appear after a local cash sale.</p>}
          </div></div>
        </section>
      </div>
    </main>
  );
}
