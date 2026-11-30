import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { FiArrowLeft, FiServer } from 'react-icons/fi';
import SupplierStoreInventory from '../components/SupplierStoreInventory';
import { supabaseConfig } from '../services/supabase';
import './BusinessLocalServerSetup.css';

const LocalSupplierInventory = () => {
  if (!supabaseConfig.localBusinessServer || !supabaseConfig.supplierCompanyId) {
    return <Navigate to="/local-home" replace />;
  }

  return (
    <main className="bls-page">
      <div className="bls is-wide">
        <Link to="/local-home" className="bls-back"><FiArrowLeft /> Local server home</Link>
        <header className="bls-hero">
          <p className="bls-eyebrow"><FiServer style={{ verticalAlign: '-2px', marginRight: 6 }} /> Supplier Admin</p>
          <h1>Store stock and sales</h1>
          <p className="bls-lead">Review the latest approved inventory view saved on this server. Store sharing settings and supplier product assignments still apply.</p>
        </header>
        <SupplierStoreInventory />
      </div>
    </main>
  );
};

export default LocalSupplierInventory;
