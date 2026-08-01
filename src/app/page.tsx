/// <reference types="next" />
/// <reference types="next/image-types/global" />

'use client';

import type { NextPage } from 'next';
import { useState, FormEvent, useEffect, useCallback } from 'react';
import { SPECIAL_ISSUES } from '@/lib/types';

// ---------- Types ----------
interface Submission {
  id: string;
  invoice_number: string | null;
  bd_membership_no: string | null;
  date: string | null;
  customer_name: string | null;
  phone: string | null;
  address: string | null;
  payment_mode: string | null;
  order_status: string | null;
  deleted: boolean | null;
  discount_percent: number | null;
  selected_books: any[];
  search_vector: string | null;
  created_at: string;
}

// ----------Constants (matching invoice items) ----------
const BOOK_ITEMS = [
  { label: 'Mahabharata (32 vols)', volumes: 32 },
  { label: 'Srimad Valmiki Ramayana (11 vols)', volumes: 11 },
  { label: 'Srimad Bhagavatam (9 vols)', volumes: 9 },
  { label: 'Harivamsa (6 vols)', volumes: 6 },
  { label: 'Markandeya Purana (4 vols)', volumes: 4 },
  { label: 'Vishnu Purana (2 vols)', volumes: 2 },
  { label: 'Bharatha Darshana Monthly Magazine (Annual) — Special Subscription', volumes: 1 },
  { label: 'Special Volumes', volumes: 1 },
];

// ---------- Search function (server action style, using fetch to self) ----------
async function searchSubmissions(query: string): Promise<Submission[]> {
  // Fetch all records and filter client-side (PostgREST search doesn't work reliably on non-indexed columns)
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  
  const res = await fetch(`${url}/rest/v1/invoice_submissions?select=*&order=created_at.desc&limit=1000`, {
    headers: {
      'apikey': key,
      'Authorization': `Bearer ${key}`,
      'Prefer': 'return=representation',
    },
  });
  if (!res.ok) return [];
  const all: Submission[] = await res.json();
  
  // Filter out deleted records
  const active = all.filter(r => !r.deleted);
  
  if (!query.trim()) return active;
  const q = query.toLowerCase();
  return active.filter(r =>
    (r.customer_name || '').toLowerCase().includes(q) ||
    (r.phone || '').toLowerCase().includes(q) ||
    (r.search_vector || '').toLowerCase().includes(q) ||
    (r.invoice_number || '').toLowerCase().includes(q) ||
    (r.date || '').toLowerCase().includes(q) ||
    (JSON.stringify(r.selected_books) || '').toLowerCase().includes(q)
  );
}

async function getSubmissions(includeDeleted = false): Promise<Submission[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  
  const res = await fetch(`${url}/rest/v1/invoice_submissions?select=*&order=created_at.desc&limit=1000`, {
    headers: {
      'apikey': key,
      'Authorization': `Bearer ${key}`,
      'Prefer': 'return=representation',
    },
  });
  if (!res.ok) return [];
  const all = await res.json();
  return includeDeleted ? all : all.filter((r: Submission) => !r.deleted);
}

async function submitForm(data: SubmitPayload): Promise<{ success: boolean; error?: string; id?: string | null }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { success: false, error: 'Missing Supabase config' };
  
  const res = await fetch(`${url}/rest/v1/invoice_submissions`, {
    method: 'POST',
    headers: {
      'apikey': key,
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation',
    },
    body: JSON.stringify(data),
  });
  
  if (res.ok) {
    const body = await res.json().catch(() => null);
    return { success: true, id: body?.[0]?.id ?? null };
  }
  const err = await res.text().catch(() => 'Unknown error');
  return { success: false, error: err };
}

interface SubmitPayload {
  invoice_number?: string;
  bd_membership_no?: string;
  date?: string;
  customer_name: string;
  phone?: string;
  address?: string;
  payment_mode?: string;
  order_status?: string;
  discount_percent?: number;
  selected_books: { book: string; volumes: number[]; cost?: number }[];
}

// ---------- Toast system ----------
interface Toast {
  id: number;
  message: string;
}

const App: NextPage = () => {
  const [activeTab, setActiveTab] = useState<'form' | 'search' | 'records' | 'analytics' | 'reports'>('form');
  const [invoiceCounter, setInvoiceCounter] = useState(0);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [showLogin, setShowLogin] = useState(true);
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [loginError, setLoginError] = useState('');
  
  // Form state
  const [form, setForm] = useState({
    invoiceNumber: '',
    bdMembershipNo: '',
    date: new Date().toISOString().split('T')[0],
    customerName: '',
    phone: '',
    address: '',
    paymentMode: 'UPI' as 'UPI' | 'NEFT' | 'CASH' | 'Cheque' | 'DD' | 'M.O',
  });
  const [discountPercent, setDiscountPercent] = useState(10);
  const [selectedItems, setSelectedItems] = useState<Record<string, number[]>>({});
  const [selectedSpecialIssues, setSelectedSpecialIssues] = useState<Record<string, number>>({});
  const [formCosts, setFormCosts] = useState<Record<string, string>>({});
  const [setCounts, setSetCounts] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lastSubmittedId, setLastSubmittedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  
  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Submission[]>([]);
  const [allRecords, setAllRecords] = useState<Submission[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsFilter, setRecordsFilter] = useState<'all' | 'cancelled'>('all');

  // Analytics state
  const [period, setPeriod] = useState<'last_week' | 'last_month' | 'last_3m' | 'all' | 'custom'>('last_week');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  function getMonthKey(ts: string): string { return ts.slice(0, 7); }
  function formatMonth(key: string): string {
    const [y, m] = key.split('-');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${months[parseInt(m, 10) - 1]} ${y}`;
  }
  function fmtDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function formatDateLabel(s: string): string {
    if (!s) return '—';
    const [y, m, d] = s.split('-');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${parseInt(d, 10)} ${months[parseInt(m, 10) - 1]} ${y}`;
  }

  const filtered = (() => {
    if (allRecords.length === 0) return [];
    if (period === 'custom') {
      let from = customFrom ? new Date(`${customFrom}T00:00:00`) : null;
      let to = customTo ? new Date(`${customTo}T23:59:59.999`) : null;
      if (from && to && from > to) { const t = from; from = to; to = t; }
      return allRecords.filter(r => !r.deleted && (!from || new Date(r.created_at) >= from) && (!to || new Date(r.created_at) <= to));
    }
    const now = new Date();
    let cutoff: Date;
    if (period === 'last_week') cutoff = new Date(Date.now() - 7 * 86400000);
    else if (period === 'last_month') cutoff = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    else if (period === 'last_3m') cutoff = new Date(now.getFullYear(), now.getMonth() - 3, 1);
    else cutoff = new Date(0);
    return allRecords.filter(r => !r.deleted && new Date(r.created_at) >= cutoff);
  })();

  const recordsActive = allRecords.filter(r => !r.deleted);
  const recordsCancelled = allRecords.filter(r => r.deleted || r.order_status === 'cancelled');
  const visibleRecords = recordsFilter === 'all' ? recordsActive : recordsCancelled;

  const rangeLabel = period === 'last_week' ? 'Last 7 days' : period === 'last_month' ? 'This month' : period === 'last_3m' ? 'Last 3 months' : period === 'all' ? 'All time' : `${formatDateLabel(customFrom)} → ${formatDateLabel(customTo)}`;

  const aggregated = (() => {
    const acc: Record<string, { book: string; volCount: number; sets: number; buyers: Set<string>; revenue: number; setsByMonth: Record<string, number> }> = {};
    filtered.forEach(r => {
      if (!r.selected_books?.length) return;
      const discountFactor = 1 - (r.discount_percent ?? 10) / 100;
      (r.selected_books as any[]).forEach(b => {
        if (!b.book) return;
        const vc = b.volumes?.length || 1;
        const key = `${b.book}|${vc}`;
        if (!acc[key]) acc[key] = { book: b.book, volCount: vc, sets: 0, buyers: new Set(), revenue: 0, setsByMonth: {} };
        acc[key].sets += 1;
        acc[key].buyers.add(r.id);
        acc[key].revenue += (b.cost || 200) * vc * discountFactor;
        acc[key].setsByMonth[getMonthKey(r.created_at)] = (acc[key].setsByMonth[getMonthKey(r.created_at)] || 0) + 1;
      });
    });
    return Object.values(acc).map(e => ({ ...e, buyers: e.buyers.size })).sort((a, b) => b.sets - a.sets);
  })();

  const totalRevenue = filtered.reduce((s, r) => {
    const discountFactor = 1 - (r.discount_percent ?? 10) / 100;
    return s + ((r.selected_books as any[] || []).reduce(
      (sub, b) => sub + ((b.cost || 200) * (b.volumes?.length || 1)), 0
    ) * discountFactor);
  }, 0);

  // Toast helper
  const addToast = useCallback((message: string) => {
    const id = Date.now();
    setToasts(prev => [...prev, { id, message }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3000);
  }, []);

  // Load invoice counter on mount
  useEffect(() => {
    (async () => {
      try {
        const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        if (!url || !key) return;
        const res = await fetch(`${url}/rest/v1/invoice_submissions?select=invoice_number&order=created_at.desc&limit=1`, {
          headers: {
            'apikey': key,
            'Authorization': `Bearer ${key}`,
            'Prefer': 'return=representation',
          },
        });
        if (!res.ok) return;
        const rows: any[] = await res.json();
        const last = rows[0]?.invoice_number;
        setInvoiceCounter(last ? parseInt(last.replace('BD-', '')) || 0 : 0);
      } catch { /* ignore */ }
    })();
  }, []);

  // Re-read auth cookie after hydration
  useEffect(() => {
    if (typeof document !== 'undefined') {
      const authed = document.cookie.includes('bd_auth=1');
      setIsLoggedIn(authed);
      setShowLogin(!authed);
    }
  }, []);

  // Volume selection
  const toggleVolume = (bookLabel: string, volNum: number) => {
    setSelectedItems(prev => {
      const current = prev[bookLabel] || [];
      const exists = current.includes(volNum);
      const newVols = exists ? current.filter(v => v !== volNum) : [...current, volNum].sort((a, b) => a - b);
      if (newVols.length === 0) {
        const copy = { ...prev };
        delete copy[bookLabel];
        return copy;
      }
      return { ...prev, [bookLabel]: newVols };
    });
  };

  const selectAll = (bookLabel: string, total: number) => {
    setSelectedItems(prev => {
      const current = prev[bookLabel] || [];
      const allSelected = current.length === total;
      if (allSelected) {
        const copy = { ...prev };
        delete copy[bookLabel];
        return copy;
      }
      return { ...prev, [bookLabel]: Array.from({ length: total }, (_, i) => i + 1) };
    });
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) {
      // Show all if no query
      const all = await getSubmissions();
      setAllRecords(all);
      setSearchResults(all);
      return;
    }
    const results = await searchSubmissions(searchQuery);
    setSearchResults(results);
  };

  const handleLoadAll = async () => {
    if (!isLoggedIn) return;
    setRecordsLoading(true);
    try {
      const all = await getSubmissions(true);
      setAllRecords(all);
    } finally {
      setRecordsLoading(false);
    }
  };

  const handleUpdateStatus = async (id: string, status: string) => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    try {
      const res = await fetch(`${url}/rest/v1/invoice_submissions?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'apikey': key,
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=minimal',
        },
        body: JSON.stringify({ order_status: status }),
      });
      if (res.ok) {
        setAllRecords(prev => prev.map(r => r.id === id ? { ...r, order_status: status } : r));
        addToast(`✓ Marked as ${status}`);
      } else {
        addToast(`✗ Update failed: ${res.status}`);
      }
    } catch(e) {
      addToast('✗ Update failed');
    }
  };

  const handleEdit = (rec: Submission) => {
    setEditingId(rec.id);
    setForm({
      invoiceNumber: rec.invoice_number || '',
      bdMembershipNo: rec.bd_membership_no || '',
      date: rec.date || new Date().toISOString().split('T')[0],
      customerName: rec.customer_name || '',
      phone: rec.phone || '',
      address: rec.address || '',
      paymentMode: (rec.payment_mode as any) || 'UPI',
    });
    setDiscountPercent(rec.discount_percent ?? 10);
    // Restore selected items + costs + set counts from selected_books
    const items: Record<string, number[]> = {};
    const costs: Record<string, string> = {};
    const counts: Record<string, number> = {};
    const specialItems: Record<string, number> = {};
    (rec.selected_books as any[] || []).forEach((b: any) => {
      // Check if this is a special issue (single volume, has cost, not a multi-volume set)
      const isSpecialIssue = b.volumes?.length === 1 && SPECIAL_ISSUES.some(s => s.name === b.book);
      if (isSpecialIssue) {
        specialItems[b.book] = (specialItems[b.book] || 0) + 1;
        if (b.cost) costs[b.book] = String(b.cost);
        return;
      }
      if (!items[b.book]) {
        items[b.book] = [...(b.volumes || [])];
        counts[b.book] = 0;
        if (b.cost) costs[b.book] = String(b.cost);
      }
      counts[b.book] = (counts[b.book] || 0) + 1;
    });
    setSelectedItems(items);
    setSelectedSpecialIssues(specialItems);
    setFormCosts(costs);
    setSetCounts(counts);
    setActiveTab('form');
    addToast('✏️ Editing record — click Update to save');
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Cancel this invoice? It will be marked as cancelled but retained in the database.')) return;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    try {
      const res = await fetch(`${url}/rest/v1/invoice_submissions?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'apikey': key,
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=representation',
        },
        body: JSON.stringify({ deleted: true, order_status: 'cancelled' }),
      });
      if (res.ok) {
        setAllRecords(prev => prev.map(r => r.id === id ? { ...r, deleted: true, order_status: 'cancelled' } : r));
        addToast('🗑️ Invoice cancelled (retained in database)');
      } else {
        const err = await res.text().catch(() => 'Unknown error');
        addToast(`✗ Cancel failed: ${res.status}`);
      }
    } catch(e) {
      addToast('✗ Cancel failed');
    }
  };

  const handleRestore = async (id: string) => {
    if (!confirm('Restore this cancelled invoice? It will reappear in Records as paid.')) return;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    try {
      const res = await fetch(`${url}/rest/v1/invoice_submissions?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'apikey': key,
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=representation',
        },
        body: JSON.stringify({ deleted: false, order_status: 'paid' }),
      });
      if (res.ok) {
        setAllRecords(prev => prev.map(r => r.id === id ? { ...r, deleted: false, order_status: 'paid' } : r));
        addToast('↩️ Invoice restored');
      } else {
        const err = await res.text().catch(() => 'Unknown error');
        addToast(`✗ Restore failed: ${res.status}`);
      }
    } catch(e) {
      addToast('✗ Restore failed');
    }
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setForm({ invoiceNumber: '', bdMembershipNo: '', date: new Date().toISOString().split('T')[0], customerName: '', phone: '', address: '', paymentMode: 'UPI' });
    setDiscountPercent(10);
    setSelectedItems({});
    setSelectedSpecialIssues({});
    setFormCosts({});
    setSetCounts({});
    addToast('✕ Edit cancelled');
  };

  const handleLogin = () => {
    if (loginForm.username === 'yoga' && loginForm.password === 'yoga123bd') {
      setIsLoggedIn(true);
      setShowLogin(false);
      setLoginError('');
      document.cookie = 'bd_auth=1; path=/; max-age=86400';
      addToast('✓ Signed in');
    } else {
      setLoginError('Invalid username or password');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    if (!isLoggedIn) return;
    e.preventDefault();
    setSubmitting(true);
    
    // Expand sets: if user wants 2 sets of Mahabharata, duplicate the entry
    const books = Object.entries(selectedItems).flatMap(([book, volumes]) => {
      const count = setCounts[book] || 1;
      const cost = formCosts[book] ? parseFloat(formCosts[book]) : undefined;
      return Array.from({ length: count }, () => ({ book, volumes, cost }));
    });
    
    // Add selected special issues
    const specialBooks = Object.entries(selectedSpecialIssues)
      .filter(([_, count]) => count > 0)
      .flatMap(([name, count]) => {
        const issue = SPECIAL_ISSUES.find(s => s.name === name);
        const cost = issue?.price ?? 200;
        return Array.from({ length: count }, () => ({ book: name, volumes: [1], cost }));
      });
    
    const allBooks = [...books, ...specialBooks];
    
    const payload: SubmitPayload = {
      invoice_number: editingId ? form.invoiceNumber : `BD-${invoiceCounter + 1}`,
      bd_membership_no: form.bdMembershipNo || undefined,
      date: form.date || undefined,
      customer_name: form.customerName,
      phone: form.phone || undefined,
      address: form.address || undefined,
      payment_mode: form.paymentMode,
      order_status: 'paid',
      discount_percent: discountPercent,
      selected_books: allBooks,
    };
    
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    
    let result: { success: boolean; error?: string; id?: string | null };
    
    if (editingId && url && key) {
      // Update existing record
      const res = await fetch(`${url}/rest/v1/invoice_submissions?id=eq.${encodeURIComponent(editingId)}`, {
        method: 'PATCH',
        headers: {
          'apikey': key,
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=representation',
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        result = { success: true, id: editingId };
        // Force refresh records list
        await handleLoadAll();
      } else {
        const errText = await res.text().catch(() => 'Unknown error');
        result = { success: false, error: `${res.status}: ${errText}` };
      }
    } else {
      result = await submitForm(payload);
    }

    if (result.success) {
      if (editingId) {
        addToast('✓ Record updated successfully');
        setEditingId(null);
      } else {
        addToast('✓ Order saved successfully');
        setInvoiceCounter(prev => prev + 1);
      }
      setForm({ ...form, customerName: '', phone: '', address: '', invoiceNumber: '', bdMembershipNo: '' });
      setSelectedItems({});
      setSelectedSpecialIssues({});
      setDiscountPercent(10);
      setFormCosts({});
      setSetCounts({});
      setLastSubmittedId(result.id ?? null);
    } else {
      addToast(`✗ Error: ${result.error}`);
    }
    setSubmitting(false);
  };

  return (
    <div style={{ maxWidth: 700, margin: '0 auto', fontFamily: '-apple-system, sans-serif', padding: '20px 16px', position: 'relative' }}>
      <style>{`@keyframes bdLoad { 0% { transform: translateX(-100%); } 100% { transform: translateX(350%); } }`}</style>
      {/* Toast container */}
      <div style={{ position: 'fixed', top: 16, right: 16, zIndex: 9999, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {toasts.map(t => (
          <div key={t.id} style={{
            background: t.message.includes('✗') ? '#e74c3c' : '#27ae60',
            color: '#fff', padding: '10px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)', animation: 'fadeIn 0.2s ease',
          }}>
            {t.message}
          </div>
        ))}
      </div>

      {/* Login Modal */}
      {showLogin && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.4)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <div style={{
            background: '#fff', padding: 32, borderRadius: 12, width: 320,
            boxShadow: '0 20px 60px rgba(0,0,0,0.2)',
          }}>
            <h2 style={{ margin: '0 0 20px', color: '#5c3d2e', fontSize: 20, textAlign: 'center' }}>
              Bharatha Darshana
            </h2>
            <div style={{ marginBottom: 14 }}>
              <label style={labelStyle}>Username</label>
              <input
                type="text"
                value={loginForm.username}
                onChange={e => setLoginForm({ ...loginForm, username: e.target.value })}
                placeholder="Enter username"
                onKeyDown={e => e.key === 'Enter' && handleLogin()}
                style={loginInputStyle}
              />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={labelStyle}>Password</label>
              <input
                type="password"
                value={loginForm.password}
                onChange={e => setLoginForm({ ...loginForm, password: e.target.value })}
                placeholder="Enter password"
                onKeyDown={e => e.key === 'Enter' && handleLogin()}
                style={loginInputStyle}
              />
            </div>
            {loginError && <p style={{ color: '#e74c3c', fontSize: 13, textAlign: 'center', margin: '0 0 12px' }}>{loginError}</p>}
            <button
              onClick={handleLogin}
              style={{
                width: '100%', padding: 10, border: 'none', borderRadius: 6,
                background: '#5c3d2e', color: '#fff', fontSize: 14, fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Sign In
            </button>
          </div>
        </div>
      )}

      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: 24, borderBottom: '2px solid #d4a574', paddingBottom: 16 }}>
        <h1 style={{ fontSize: 26, margin: 0, color: '#5c3d2e' }}>Bharatha Darshana</h1>
        <p style={{ margin: '4px 0 0', color: '#7a6555', fontSize: 14 }}>Order Form &amp; Search</p>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {(['form', 'search', 'records', 'analytics', 'reports'] as const).map(key => (
          <button
            key={key}
            onClick={() => { setActiveTab(key); if (key === 'analytics' && period === 'custom') setPeriod('last_week'); if (key !== 'form') handleLoadAll(); }}
            style={{
              flex: 1, padding: '10px 8px', border: 'none', borderRadius: 6,
              cursor: 'pointer', fontWeight: 600, fontSize: 12,
              background: activeTab === key ? '#d4a574' : '#f0e6d8',
              color: activeTab === key ? '#fff' : '#5c3d2e',
            }}
          >
            {key === 'form' ? '📝 Order' : key === 'search' ? '🔍 Search' : key === 'records' ? '📋 Records' : key === 'analytics' ? '📊 Analytics' : '📈 Reports'}
          </button>
        ))}
      </div>

      {/* ─── FORM TAB ─── */}
      {activeTab === 'form' && (
        <form onSubmit={handleSubmit} style={{ background: '#faf6f1', padding: 20, borderRadius: 10, border: '1px solid #e0d5c5' }}>
          {/* Meta fields */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <Input label="BD Membership No. (Optional)" value={form.bdMembershipNo} onChange={v => setForm({ ...form, bdMembershipNo: v })} placeholder="Membership" />
            <Input label="Date" type="date" value={form.date} onChange={v => setForm({ ...form, date: v })} />
            <Input label="Phone" value={form.phone} onChange={v => setForm({ ...form, phone: v })} placeholder="+91..." />
          </div>

          {/* Customer name */}
          <Input
            label="Srimati / Sri (Customer Name)" style={{ width: '100%', marginBottom: 16 }}
            value={form.customerName} onChange={v => setForm({ ...form, customerName: v })}
            placeholder="Enter customer name" required
          />

          {/* Address */}
          <div style={{ width: '100%', marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#7a6555', display: 'block', marginBottom: 4 }}>Address</label>
            <textarea
              value={form.address}
              onChange={e => setForm({ ...form, address: e.target.value })}
              placeholder="Enter customer address"
              rows={2}
              style={{
                width: '100%', padding: '8px 10px', border: '1px solid #ccc', borderRadius: 6,
                fontSize: 14, boxSizing: 'border-box', background: '#fff', resize: 'vertical', fontFamily: 'inherit',
              }}
            />
          </div>

          {/* Payment mode */}
          <div style={{ width: '100%', marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#7a6555', display: 'block', marginBottom: 4 }}>Payment Mode</label>
            <select
              value={form.paymentMode}
              onChange={e => setForm({ ...form, paymentMode: e.target.value as typeof form.paymentMode })}
              style={{
                width: '100%', padding: '8px 10px', border: '1px solid #ccc', borderRadius: 6,
                fontSize: 14, boxSizing: 'border-box', background: '#fff', cursor: 'pointer',
              }}
            >
              {['UPI', 'NEFT', 'CASH', 'Cheque', 'DD', 'M.O'].map(mode => (
                <option key={mode} value={mode}>{mode}</option>
              ))}
            </select>
          </div>

          {/* Discount */}
          <div style={{ width: '100%', marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#7a6555', display: 'block', marginBottom: 4 }}>Discount (%)</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="number"
                min="0"
                max="100"
                value={discountPercent}
                onChange={e => setDiscountPercent(Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
                style={{
                  width: 80, padding: '8px 10px', border: '1px solid #ccc', borderRadius: 6,
                  fontSize: 14, boxSizing: 'border-box', background: '#fff', textAlign: 'right',
                }}
              />
              <span style={{ fontSize: 14, color: '#7a6555' }}>%</span>
              {discountPercent > 0 && (
                <span style={{ fontSize: 12, color: '#b8860b', fontWeight: 600 }}>
                  (₹{discountPercent} off per ₹100)
                </span>
              )}
            </div>
          </div>

          {/* Book items */}
          <h3 style={{ margin: '0 0 8px', color: '#5c3d2e', fontSize: 16 }}>Select Volumes</h3>
          {BOOK_ITEMS.map((item, idx) => (
            <div key={idx} style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <p style={{ margin: 0, fontWeight: 600, color: '#3e3530', fontSize: 14 }}>{item.label}</p>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="number"
                      placeholder="₹ Cost"
                      min="0"
                      style={{ width: 90, padding: '5px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: 13, textAlign: 'right' }}
                      value={formCosts[item.label] || 200}
                      onChange={e => setFormCosts({ ...formCosts, [item.label]: e.target.value })}
                    />
                    <span style={{ fontSize: 11, color: '#999', whiteSpace: 'nowrap' }}>₹/vol</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <label style={{ fontSize: 11, color: '#7a6555', whiteSpace: 'nowrap' }}>Sets:</label>
                    <input
                      type="number"
                      min="1"
                      value={setCounts[item.label] || 1}
                      onChange={e => setSetCounts({ ...setCounts, [item.label]: Math.max(1, parseInt(e.target.value) || 1) })}
                      style={{ width: 40, padding: '4px 6px', border: '1px solid #ccc', borderRadius: 4, fontSize: 13, textAlign: 'center' }}
                    />
                    <button
                      type="button"
                      onClick={() => selectAll(item.label, item.volumes)}
                      style={{ fontSize: 11, padding: '4px 8px', border: '1px solid #b8860b', borderRadius: 4, background: '#f5e6c8', color: '#b8860b', cursor: 'pointer', fontWeight: 600 }}
                    >
                      Select All
                    </button>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, maxWidth: 650 }}>
                {Array.from({ length: item.volumes }, (_, i) => i + 1).map(vol => {
                  const selected = (selectedItems[item.label] || []).includes(vol);
                  return (
                    <button
                      key={vol}
                      type="button"
                      onClick={() => toggleVolume(item.label, vol)}
                      style={{
                        width: 36, height: 32, border: selected ? '2px solid #b8860b' : '1px solid #ccc',
                        borderRadius: 5, cursor: 'pointer', fontSize: 13, fontWeight: selected ? 700 : 400,
                        background: selected ? '#f5e6c8' : '#fff',
                        color: selected ? '#b8860b' : '#333',
                      }}
                    >
                      {vol}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Special Issues (from brochure) */}
          <h3 style={{ margin: '20px 0 8px', color: '#5c3d2e', fontSize: 16 }}>Special Issues (Other Books)</h3>
          <p style={{ fontSize: 12, color: '#7a6555', margin: '0 0 12px' }}>From brochure back page — add quantity for each title ordered</p>
          {SPECIAL_ISSUES.map((issue, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, padding: '6px 10px', background: '#fff', borderRadius: 6, border: '1px solid #eee' }}>
              <span style={{ fontSize: 13, fontWeight: 500, flex: 1 }}>{issue.name}</span>
              <span style={{ fontSize: 12, color: '#7a6555', marginRight: 8 }}>₹{issue.price}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  onClick={() => setSelectedSpecialIssues(prev => {
                    const cur = prev[issue.name] || 0;
                    if (cur <= 1) {
                      const copy = { ...prev };
                      delete copy[issue.name];
                      return copy;
                    }
                    return { ...prev, [issue.name]: cur - 1 };
                  })}
                  disabled={!(selectedSpecialIssues[issue.name] || 0)}
                  style={{
                    width: 28, height: 28, border: '1px solid #ccc', borderRadius: 4,
                    background: '#f5f5f5', cursor: 'pointer', fontSize: 14, fontWeight: 600,
                    color: (selectedSpecialIssues[issue.name] || 0) ? '#333' : '#ccc',
                  }}
                >−</button>
                <span style={{ width: 24, textAlign: 'center', fontSize: 14, fontWeight: 600 }}>
                  {selectedSpecialIssues[issue.name] || 0}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedSpecialIssues(prev => ({
                    ...prev, [issue.name]: (prev[issue.name] || 0) + 1
                  }))}
                  style={{
                    width: 28, height: 28, border: '1px solid #27ae60', borderRadius: 4,
                    background: '#eafaf1', cursor: 'pointer', fontSize: 14, fontWeight: 600,
                    color: '#27ae60',
                  }}
                >+</button>
              </div>
            </div>
          ))}

          {/* Submit / Update / Cancel */}
          {editingId && (
            <button
              type="button"
              onClick={handleCancelEdit}
              style={{
                width: '100%', padding: 12, marginTop: 8, border: '1px solid #ccc', borderRadius: 8,
                background: '#fff', color: '#5c3d2e', fontSize: 14, fontWeight: 600, cursor: 'pointer',
              }}
            >
              ✕ Cancel Edit
            </button>
          )}
          <button
            type="submit"
            disabled={submitting || (Object.keys(selectedItems).length === 0 && Object.keys(selectedSpecialIssues).length === 0)}
            style={{
              width: '100%', padding: 14, marginTop: 12, border: 'none', borderRadius: 8,
              background: submitting || Object.keys(selectedItems).length === 0 ? '#ccc' : editingId ? '#27ae60' : '#d4a574',
              color: '#fff', fontSize: 16, fontWeight: 700, cursor: submitting || Object.keys(selectedItems).length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            {submitting ? 'Saving...' : editingId ? 'Update Order' : 'Save Order'}
          </button>
          
          {lastSubmittedId && (
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <a
                href={`/invoice/${lastSubmittedId}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-block',
                  padding: '8px 20px',
                  background: '#5c3d2e',
                  color: '#fff',
                  borderRadius: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  textDecoration: 'none',
                  cursor: 'pointer',
                }}
              >
                🖨️ Print Invoice
              </a>
            </div>
          )}

          {/* Summary */}
          {(Object.keys(selectedItems).length > 0 || Object.keys(selectedSpecialIssues).length > 0) && (
            <div style={{ marginTop: 16, padding: 12, background: '#fff', borderRadius: 6, fontSize: 13 }}>
              <strong>Order Summary:</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
                {Object.entries(selectedItems).map(([book, vols]) => {
                  const cost = formCosts[book] ? parseFloat(formCosts[book]) : 200;
                  return (
                    <li key={book} style={{ marginBottom: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{book}: {vols.join(', ')} {vols.length > 1 ? 'vols' : 'vol'}</span>
                        <span style={{ fontWeight: 600, color: '#b8860b' }}>₹{cost.toLocaleString('en-IN')} × {vols.length} = ₹{(cost * vols.length).toLocaleString('en-IN')}</span>
                      </div>
                    </li>
                  );
                })}
                {Object.entries(selectedSpecialIssues).filter(([_, qty]) => qty > 0).map(([name, qty]) => {
                  const issue = SPECIAL_ISSUES.find(s => s.name === name);
                  const price = issue?.price ?? 0;
                  return (
                    <li key={name} style={{ marginBottom: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{name} × {qty}</span>
                        <span style={{ fontWeight: 600, color: '#b8860b' }}>₹{price.toLocaleString('en-IN')} × {qty} = ₹{(price * qty).toLocaleString('en-IN')}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {(() => {
                const regular = Object.entries(selectedItems).reduce((sum, [book, vols]) => {
                  const cost = formCosts[book] ? parseFloat(formCosts[book]) : 200;
                  return sum + cost * vols.length;
                }, 0);
                const special = Object.entries(selectedSpecialIssues).reduce((sum, [name, qty]) => {
                  const issue = SPECIAL_ISSUES.find(s => s.name === name);
                  return sum + (issue?.price ?? 0) * qty;
                }, 0);
                const subtotal = regular + special;
                const discount = subtotal * (discountPercent / 100);
                const total = subtotal - discount;
                return (
                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #e0d5c5' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <span style={{ color: '#7a6555' }}>Subtotal</span>
                      <span style={{ fontWeight: 600 }}>₹{subtotal.toLocaleString('en-IN')}</span>
                    </div>
                    {discountPercent > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span style={{ color: '#e74c3c' }}>Discount ({discountPercent}%)</span>
                        <span style={{ fontWeight: 600, color: '#e74c3c' }}>−₹{discount.toLocaleString('en-IN')}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 700, color: '#5c3d2e' }}>Total</span>
                      <span style={{ fontWeight: 700, color: '#27ae60', fontSize: 15 }}>
                        ₹{total.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </form>
      )}

      {/* ─── SEARCH TAB ─── */}
      {activeTab === 'search' && (
        <div style={{ background: '#faf6f1', padding: 20, borderRadius: 10, border: '1px solid #e0d5c5' }}>
          <h3 style={{ margin: '0 0 12px', color: '#5c3d2e' }}>🔍 Search Orders</h3>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
              placeholder="Customer name, phone, book title..."
              style={{ flex: 1, padding: 10, border: '1px solid #ccc', borderRadius: 6, fontSize: 14 }}
            />
            <button onClick={handleSearch} style={{ padding: '10px 20px', background: '#d4a574', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}>
              Search
            </button>
          </div>
          
          {searchResults.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <p style={{ fontSize: 13, color: '#7a6555' }}>{searchResults.length} result{searchResults.length !== 1 ? 's' : ''} found</p>
              {searchResults.map(rec => (
                <div key={rec.id} style={{ background: '#fff', border: '1px solid #e0d5c5', borderRadius: 8, padding: 12, marginBottom: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#7a6555', marginBottom: 4 }}>
                    <span style={{ cursor: 'pointer' }}>{rec.invoice_number?.startsWith('BD-') ? rec.invoice_number : rec.invoice_number ? `BD-${rec.invoice_number}` : `#BD-${rec.id.slice(0, 8)}`}</span>
                    <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span>{rec.date || '—'}</span>
                      <a
                        href={`/invoice/${rec.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#d4a574', textDecoration: 'none', fontWeight: 600, fontSize: 12 }}
                      >
                        🖨️ Print
                      </a>
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{rec.customer_name || '—'}</div>
                  {rec.phone && <div style={{ fontSize: 13, color: '#7a6555' }}>📞 {rec.phone}</div>}
                  <div style={{ marginTop: 6, fontSize: 13 }}>
                    {(rec.selected_books as any[] || []).map((item: any, i: number) => (
                      <span key={i} style={{ background: '#f0e6d8', padding: '2px 8px', borderRadius: 4, marginRight: 4, display: 'inline-block', marginBottom: 2 }}>
                        {item.book}{item.cost && <span style={{ color: '#b8860b', fontWeight: 600 }}>₹{item.cost}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {searchResults.length === 0 && searchQuery && (
            <p style={{ textAlign: 'center', color: '#999', marginTop: 20 }}>No matching records found.</p>
          )}
        </div>
      )}

      {/* ─── RECORDS TAB ─── */}
      {activeTab === 'records' && (
        <div style={{ background: '#faf6f1', padding: 20, borderRadius: 10, border: '1px solid #e0d5c5' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, color: '#5c3d2e' }}>
              📋 {recordsFilter === 'all' ? `All Records (${recordsLoading ? '...' : recordsActive.length})` : `Cancelled (${recordsLoading ? '...' : recordsCancelled.length})`}
            </h3>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['all', 'cancelled'] as const).map(f => (
                  <button key={f} onClick={() => setRecordsFilter(f)} style={{
                    padding: '5px 12px', borderRadius: 6, border: '1px solid #d4a574',
                    background: recordsFilter === f ? '#5c3d2e' : '#fff',
                    color: recordsFilter === f ? '#fff' : '#5c3d2e',
                    cursor: 'pointer', fontSize: 12, fontWeight: 600,
                  }}>
                    {f === 'all' ? 'All' : 'Cancelled'}
                  </button>
                ))}
              </div>
              <button onClick={handleLoadAll} disabled={recordsLoading} style={{ padding: '6px 14px', background: recordsLoading ? '#ccc' : '#5c3d2e', color: '#fff', border: 'none', borderRadius: 6, cursor: recordsLoading ? 'not-allowed' : 'pointer', fontSize: 13 }}>
                {recordsLoading ? 'Loading...' : 'Refresh'}
              </button>
            </div>
          </div>
          
          {/* Loading bar */}
          {recordsLoading && (
            <div style={{ width: '100%', height: 3, background: '#e0d5c5', borderRadius: 2, marginBottom: 16, overflow: 'hidden' }}>
              <div style={{ width: '40%', height: '100%', background: '#d4a574', borderRadius: 2, animation: 'bdLoad 1s ease-in-out infinite' }} />
            </div>
          )}
          
          {/* Skeleton loaders */}
          {recordsLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} style={{ background: '#fff', border: '1px solid #e0d5c5', borderRadius: 8, padding: 12, marginBottom: 8 }}>
                <div style={{ height: 12, background: '#eee', borderRadius: 4, width: '30%', marginBottom: 8 }} />
                <div style={{ height: 15, background: '#eee', borderRadius: 4, width: '50%', marginBottom: 6 }} />
                <div style={{ height: 12, background: '#eee', borderRadius: 4, width: '40%', marginBottom: 8 }} />
                <div style={{ display: 'flex', gap: 4 }}>
                  <div style={{ height: 16, background: '#eee', borderRadius: 4, width: 60 }} />
                  <div style={{ height: 16, background: '#eee', borderRadius: 4, width: 50 }} />
                </div>
              </div>
            ))
          ) : visibleRecords.length === 0 ? (
            <p style={{ textAlign: 'center', color: '#999', padding: 40 }}>
              {recordsFilter === 'cancelled' ? 'No cancelled invoices.' : 'No records yet. Fill out the Order Form first.'}
            </p>
          ) : (
            visibleRecords.map(rec => (
              <div key={rec.id} style={{ background: '#fff', border: '1px solid #e0d5c5', borderRadius: 8, padding: 12, marginBottom: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#999', marginBottom: 4 }}>
                  <span>{rec.created_at ? new Date(rec.created_at).toLocaleString() : '—'}</span>
                  <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span style={{ cursor: 'pointer' }}>{rec.invoice_number?.startsWith('BD-') ? rec.invoice_number : rec.invoice_number ? `BD-${rec.invoice_number}` : `#BD-${rec.id.slice(0, 8)}`}</span>
                    <a
                      href={`/invoice/${rec.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#d4a574', textDecoration: 'none', fontWeight: 600, fontSize: 12 }}
                    >
                      🖨️ Print
                    </a>
                    {recordsFilter === 'cancelled' ? (
                      <button
                        onClick={() => handleRestore(rec.id)}
                        style={{ color: '#27ae60', textDecoration: 'none', fontWeight: 600, fontSize: 12, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                      >
                        ↩️ Restore
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => handleEdit(rec)}
                          style={{ color: '#3498db', textDecoration: 'none', fontWeight: 600, fontSize: 12, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                        >
                          ✏️ Edit
                        </button>
                        <button
                          onClick={() => handleDelete(rec.id)}
                          style={{ color: '#e74c3c', textDecoration: 'none', fontWeight: 600, fontSize: 12, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                        >
                          🗑️ Cancel
                        </button>
                      </>
                    )}
                  </span>
                </div>
                <div style={{ fontWeight: 600 }}>{rec.customer_name || '—'}</div>
                {rec.phone && <div style={{ fontSize: 13, color: '#7a6555' }}>📞 {rec.phone}</div>}
                {rec.address && <div style={{ fontSize: 13, color: '#7a6555', marginTop: 2 }}>📍 {rec.address}</div>}
                <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  {rec.payment_mode && (
                    <span style={{ fontSize: 11, background: '#e8e0d0', padding: '2px 8px', borderRadius: 4, color: '#5c3d2e', fontWeight: 600 }}>
                      {rec.payment_mode}
                    </span>
                  )}
                  <span style={{
                    fontSize: 11, padding: '2px 8px', borderRadius: 4, fontWeight: 600,
                    background: rec.order_status === 'delivered' ? '#d4edda' : rec.order_status === 'cancelled' ? '#f8d7da' : '#fff3cd',
                    color: rec.order_status === 'delivered' ? '#155724' : rec.order_status === 'cancelled' ? '#721c24' : '#856404',
                  }}>
                    {rec.order_status === 'delivered' ? '✓ Delivered' : rec.order_status === 'cancelled' ? '✕ Cancelled' : rec.order_status || 'paid'}
                  </span>
                  {recordsFilter === 'all' && rec.order_status !== 'delivered' && (
                    <button
                      onClick={() => handleUpdateStatus(rec.id, 'delivered')}
                      style={{
                        fontSize: 11, padding: '2px 8px', border: '1px solid #27ae60', borderRadius: 4,
                        background: '#fff', color: '#27ae60', cursor: 'pointer', fontWeight: 600,
                      }}
                    >
                      Mark Delivered
                    </button>
                  )}
                </div>
                <div style={{ marginTop: 6, fontSize: 13 }}>
                  {(rec.selected_books as any[] || []).map((item: any, i: number) => (
                    <span key={i} style={{ background: '#f0e6d8', padding: '2px 8px', borderRadius: 4, marginRight: 4, marginBottom: 2, display: 'inline-block' }}>
                      {item.book} {item.cost && <span style={{ color: '#b8860b', fontWeight: 600 }}>₹{item.cost}</span>}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ─── ANALYTICS TAB ─── */}
      {activeTab === 'analytics' && (
        <div style={{ background: '#faf6f1', padding: 20, borderRadius: 10, border: '1px solid #e0d5c5' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, color: '#5c3d2e' }}>📊 Sales Analytics</h3>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['last_week', 'last_month', 'last_3m', 'all'] as const).map(p => (
                <button key={p} onClick={() => setPeriod(p)} style={{
                  padding: '5px 12px', borderRadius: 6, border: '1px solid #d4a574',
                  background: period === p ? '#5c3d2e' : '#fff',
                  color: period === p ? '#fff' : '#5c3d2e',
                  cursor: 'pointer', fontSize: 12, fontWeight: 600,
                }}>
                  {p === 'last_week' ? 'Last Week' : p === 'last_month' ? 'Last Month' : p === 'last_3m' ? 'Last 3 Months' : 'All Time'}
                </button>
              ))}
            </div>
          </div>
          {/* Summary cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 20 }}>
            <div style={{ background: '#5c3d2e', color: '#fff', padding: 12, borderRadius: 8 }}>
              <div style={{ fontSize: 11, opacity: 0.8 }}>Invoices</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{filtered.length}</div>
            </div>
            <div style={{ background: '#d4a574', color: '#5c3d2e', padding: 12, borderRadius: 8 }}>
              <div style={{ fontSize: 11, opacity: 0.8 }}>Revenue</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>₹{totalRevenue.toLocaleString('en-IN')}</div>
            </div>
            <div style={{ background: '#fff', color: '#5c3d2e', padding: 12, borderRadius: 8, border: '1px solid #e0d5c5' }}>
              <div style={{ fontSize: 11, color: '#999' }}>Books</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{aggregated.length}</div>
            </div>
            <div style={{ background: '#fff', color: '#5c3d2e', padding: 12, borderRadius: 8, border: '1px solid #e0d5c5' }}>
              <div style={{ fontSize: 11, color: '#999' }}>Sets Sold</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{aggregated.reduce((s, e) => s + e.sets, 0)}</div>
            </div>
          </div>
          {aggregated.length === 0 ? (
            <p style={{ textAlign: 'center', color: '#999', padding: 24 }}>No data for this period.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid #5c3d2e' }}>
                    <th style={{ textAlign: 'left', padding: '8px 6px', color: '#5c3d2e' }}>Set</th>
                    <th style={{ textAlign: 'right', padding: '8px 6px', color: '#5c3d2e' }}>Buyers</th>
                    <th style={{ textAlign: 'right', padding: '8px 6px', color: '#5c3d2e' }}>Sets</th>
                    <th style={{ textAlign: 'right', padding: '8px 6px', color: '#5c3d2e' }}>Revenue</th>
                    <th style={{ padding: '8px 6px', color: '#5c3d2e', textAlign: 'center' }}>Monthly</th>
                  </tr>
                </thead>
                <tbody>
                  {aggregated.map(e => {
                    const rev = e.revenue;
                    return (
                      <tr key={`${e.book}|${e.volCount}`} style={{ borderBottom: '1px solid #e0d5c5' }}>
                        <td style={{ padding: '8px 6px', fontWeight: 500 }}>{e.book} ({e.volCount} vols)</td>
                        <td style={{ padding: '8px 6px', textAlign: 'right' }}>{e.buyers}</td>
                        <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 600 }}>{e.sets}</td>
                        <td style={{ padding: '8px 6px', textAlign: 'right', color: '#b8860b', fontWeight: 600 }}>₹{rev.toLocaleString('en-IN')}</td>
                        <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                          <span style={{ fontSize: 11, color: '#7a6555' }}>
                            {Object.entries(e.setsByMonth).map(([k, v]) => `${formatMonth(k)} ${v}`).join(' • ')}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ─── REPORTS TAB ─── */}
      {activeTab === 'reports' && (
        <div style={{ background: '#faf6f1', padding: 20, borderRadius: 10, border: '1px solid #e0d5c5' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, color: '#5c3d2e' }}>📈 Reports</h3>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['weekly', 'monthly', 'custom'] as const).map(p => (
                <button key={p} onClick={() => {
                  if (p === 'custom') {
                    const now = new Date();
                    setCustomFrom(fmtDate(new Date(now.getFullYear(), now.getMonth(), 1)));
                    setCustomTo(fmtDate(now));
                    setPeriod('custom');
                  } else {
                    setPeriod(p === 'weekly' ? 'last_week' : 'last_month');
                  }
                }} style={{
                  padding: '5px 12px', borderRadius: 6, border: '1px solid #d4a574',
                  background: (period === 'last_week' && p === 'weekly') || (period === 'last_month' && p === 'monthly') || (period === 'custom' && p === 'custom') ? '#5c3d2e' : '#fff',
                  color: (period === 'last_week' && p === 'weekly') || (period === 'last_month' && p === 'monthly') || (period === 'custom' && p === 'custom') ? '#fff' : '#5c3d2e',
                  cursor: 'pointer', fontSize: 12, fontWeight: 600,
                }}>
                  {p === 'weekly' ? 'This Week' : p === 'monthly' ? 'This Month' : 'Custom'}
                </button>
              ))}
            </div>
          </div>

          {/* Range indicator + custom date pickers */}
          <p style={{ fontSize: 12, color: '#7a6555', margin: '0 0 16px' }}>Showing: {rangeLabel}</p>
          {period === 'custom' && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#7a6555' }}>From</label>
              <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} style={{ padding: '6px 10px', border: '1px solid #ccc', borderRadius: 6, fontSize: 13 }} />
              <label style={{ fontSize: 12, fontWeight: 600, color: '#7a6555' }}>To</label>
              <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} style={{ padding: '6px 10px', border: '1px solid #ccc', borderRadius: 6, fontSize: 13 }} />
            </div>
          )}

          {/* Summary cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 20 }}>
            <div style={{ background: '#5c3d2e', color: '#fff', padding: 12, borderRadius: 8 }}>
              <div style={{ fontSize: 11, opacity: 0.8 }}>Total Invoices</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{filtered.length}</div>
            </div>
            <div style={{ background: '#d4a574', color: '#5c3d2e', padding: 12, borderRadius: 8 }}>
              <div style={{ fontSize: 11, opacity: 0.8 }}>Total Revenue</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>₹{totalRevenue.toLocaleString('en-IN')}</div>
            </div>
            <div style={{ background: '#fff', color: '#5c3d2e', padding: 12, borderRadius: 8, border: '1px solid #e0d5c5' }}>
              <div style={{ fontSize: 11, color: '#999' }}>Avg. Order</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>
                ₹{filtered.length > 0 ? Math.round(totalRevenue / filtered.length).toLocaleString('en-IN') : '—'}
              </div>
            </div>
            <div style={{ background: '#fff', color: '#5c3d2e', padding: 12, borderRadius: 8, border: '1px solid #e0d5c5' }}>
              <div style={{ fontSize: 11, color: '#999' }}>Cancelled</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>
                {allRecords.filter(r => r.deleted || r.order_status === 'cancelled').length}
              </div>
            </div>
          </div>

          {/* Detailed report table */}
          {filtered.length === 0 ? (
            <p style={{ textAlign: 'center', color: '#999', padding: 24 }}>No data for this period.</p>
          ) : (
            <>
              <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h4 style={{ margin: 0, color: '#5c3d2e', fontSize: 14 }}>Invoice Details</h4>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    onClick={() => {
                      const rows = [
                        ['Invoice #', 'Date', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount', 'Total', 'Status', 'Payment'],
                        ...filtered.map(r => {
                          const total = (r.selected_books as any[] || []).reduce((s: number, b: any) => s + ((b.cost || 200) * (b.volumes?.length || 1)), 0);
                          const discountPct = r.discount_percent ?? 10;
                          const discountAmt = total * (discountPct / 100);
                          const finalTotal = total - discountAmt;
                          return [
                            r.invoice_number || '—',
                            r.date || '—',
                            r.customer_name || '—',
                            r.phone || '—',
                            (r.selected_books as any[] || []).map((b: any) => `${b.book}(${b.volumes?.length || 1})`).join(', '),
                            `₹${total.toLocaleString('en-IN')}`,
                            discountPct > 0 ? `−₹${Math.round(discountAmt).toLocaleString('en-IN')} (${discountPct}%)` : '—',
                            `₹${Math.round(finalTotal).toLocaleString('en-IN')}`,
                            r.order_status || 'paid',
                            r.payment_mode || '—',
                          ];
                        })
                      ];
                      const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
                      const blob = new Blob([csv], { type: 'text/csv' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `bharatha-darshana-report-${new Date().toISOString().slice(0, 10)}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    style={{
                      padding: '6px 14px', border: '1px solid #27ae60', borderRadius: 6,
                      background: '#fff', color: '#27ae60', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                    }}
                  >
                    📥 Export CSV
                  </button>
                  <button
                    onClick={() => window.print()}
                    style={{
                      padding: '6px 14px', border: '1px solid #3498db', borderRadius: 6,
                      background: '#fff', color: '#3498db', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                    }}
                  >
                    🖨️ Print
                  </button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #5c3d2e' }}>
                      <th style={{ textAlign: 'left', padding: '6px 6px', color: '#5c3d2e', fontSize: 11 }}>Inv #</th>
                      <th style={{ textAlign: 'left', padding: '6px 6px', color: '#5c3d2e', fontSize: 11 }}>Date</th>
                      <th style={{ textAlign: 'left', padding: '6px 6px', color: '#5c3d2e', fontSize: 11 }}>Customer</th>
                      <th style={{ textAlign: 'left', padding: '6px 6px', color: '#5c3d2e', fontSize: 11 }}>Items</th>
                      <th style={{ textAlign: 'right', padding: '6px 6px', color: '#5c3d2e', fontSize: 11 }}>Total</th>
                      <th style={{ textAlign: 'center', padding: '6px 6px', color: '#5c3d2e', fontSize: 11 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r, idx) => {
                      const total = (r.selected_books as any[] || []).reduce((s: number, b: any) => s + ((b.cost || 200) * (b.volumes?.length || 1)), 0);
                      const discountPct = r.discount_percent ?? 10;
                      const finalTotal = total * (1 - discountPct / 100);
                      return (
                        <tr key={r.id} style={{ borderBottom: '1px solid #e0d5c5', background: idx % 2 === 0 ? '#fff' : '#fdfaf6' }}>
                          <td style={{ padding: '6px 6px', fontWeight: 600, fontSize: 11 }}>
                            <a href={`/invoice/${r.id}`} target="_blank" rel="noopener noreferrer" style={{ color: '#d4a574', textDecoration: 'none' }}>
                              {r.invoice_number || `#${r.id.slice(0, 8)}`}
                            </a>
                          </td>
                          <td style={{ padding: '6px 6px', fontSize: 11, color: '#7a6555' }}>{r.date || '—'}</td>
                          <td style={{ padding: '6px 6px', fontWeight: 500, fontSize: 12 }}>{r.customer_name || '—'}</td>
                          <td style={{ padding: '6px 6px', fontSize: 11, color: '#7a6555' }}>
                            {(r.selected_books as any[] || []).map((b: any, i: number) => (
                              <span key={i} style={{ display: 'inline-block', marginRight: 4, marginBottom: 2 }}>
                                {b.book} ({b.volumes?.length || 1})
                              </span>
                            ))}
                          </td>
                          <td style={{ padding: '6px 6px', textAlign: 'right', fontWeight: 600, fontSize: 12, color: '#b8860b' }}>
                            ₹{Math.round(finalTotal).toLocaleString('en-IN')}
                          </td>
                          <td style={{ padding: '6px 6px', textAlign: 'center' }}>
                            <span style={{
                              fontSize: 10, padding: '2px 6px', borderRadius: 4, fontWeight: 600,
                              background: r.order_status === 'delivered' ? '#d4edda' : r.order_status === 'cancelled' ? '#f8d7da' : '#fff3cd',
                              color: r.order_status === 'delivered' ? '#155724' : r.order_status === 'cancelled' ? '#721c24' : '#856404',
                            }}>
                              {r.order_status === 'delivered' ? 'Delivered' : r.order_status === 'cancelled' ? 'Cancelled' : 'Paid'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

// Style helpers
const labelStyle: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: '#7a6555', display: 'block', marginBottom: 4 };
const loginInputStyle: React.CSSProperties = {
  width: '100%', padding: '10px 12px', border: '1px solid #ccc', borderRadius: 6,
  fontSize: 14, boxSizing: 'border-box', background: '#fff',
};

// Reusable input component
function Input({ label, style, type = 'text', ...rest }: {
  label: string;
  type?: string;
  style?: React.CSSProperties;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div style={style}>
      <label style={{ fontSize: 12, fontWeight: 600, color: '#7a6555', display: 'block', marginBottom: 4 }}>{label}</label>
      <input
        type={type}
        {...(rest as any)}
        placeholder={rest.placeholder}
        value={rest.value}
        onChange={e => rest.onChange(e.target.value)}
        required={rest.required}
        style={{
          width: '100%', padding: '8px 10px', border: '1px solid #ccc', borderRadius: 6,
          fontSize: 14, boxSizing: 'border-box', background: '#fff',
        }}
      />
    </div>
  );
}

export default App;
