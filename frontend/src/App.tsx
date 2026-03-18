/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Eye, EyeOff, FileText, RefreshCw, ChevronLeft, ChevronRight, Plus, Search, ChevronDown, Edit2, User, Clock, CheckCircle, ExternalLink, Send, History, DollarSign, Calendar, Briefcase, Bot, Bell, Shield, ArrowLeft, ZoomIn, ZoomOut, Download, MessageSquare, PenTool, Edit3, Info, Trash2, Pencil, XCircle, Settings, Upload, LogOut as Logout } from 'lucide-react';

type ViewState = 'login' | 'dashboard' | 'contractManagement' | 'contractModification' | 'contractDistribute' | 'employeeApproval' | 'signatoryApproval' | 'settings';

type ContractRow = {
  id: string;
  title: string;
  contract_type: string;
  start_date: string;
  end_date: string;
  salary_cents: number;
  currency: string;
  status:
    | 'active'
    | 'draft'
    | 'pending_employee'
    | 'employee_rejected'
    | 'pending_signatory'
    | 'approved'
    | 'rejected'
    | 'expired';
  current_version_number: number;
  employee_id?: string;
  employee_name: string;
  employee_email: string;
  pdf_path: string | null;
  signatory_total?: number;
  signatory_approved?: number;
};

const API_BASE_URL = (
  (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_API_BASE_URL ||
  'http://localhost:4000'
).replace(/\/$/, '');

function toApiUrl(pathname: string) {
  return API_BASE_URL ? `${API_BASE_URL}${pathname}` : pathname;
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

/** True if endDateStr (e.g. "March 10, 2026" or "2026-03-10") is today or in the future. */
function isEndDateNotExpired(endDateStr: string): boolean {
  if (!endDateStr || endDateStr === '—') return false;
  const d = new Date(endDateStr);
  if (Number.isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return d >= today;
}

/** Status to show for a contract: 'expired' is based on real-time end_date, and 'active' for current non-expired drafts. */
function getDisplayStatus(contract: ContractRow): ContractRow['status'] {
  const notExpired = isEndDateNotExpired(contract.end_date);
  if (!notExpired) {
    return 'expired';
  }
  // For non-expired contracts:
  // - Show 'active' for drafts or records incorrectly marked expired
  if (contract.status === 'draft' || contract.status === 'expired') {
    return 'active';
  }
  // Otherwise keep the meaningful workflow status (approved, pending, etc.)
  return contract.status;
}

function getStatusLabel(status: ContractRow['status']) {
  switch (status) {
    case 'active':
      return 'Active';
    case 'pending_employee':
      return 'Awaiting Employee Review';
    case 'pending_signatory':
      return 'Pending Signatory Approval';
    case 'employee_rejected':
      return 'Employee Rejected';
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'expired':
      return 'Expired';
    default:
      return 'Draft';
  }
}

function getStatusBadgeClasses(status: ContractRow['status']) {
  switch (status) {
    case 'active':
      return 'bg-emerald-100 text-emerald-700';
    case 'approved':
      return 'bg-emerald-100 text-emerald-700';
    case 'pending_employee':
    case 'pending_signatory':
      return 'bg-yellow-100 text-yellow-700';
    case 'rejected':
    case 'employee_rejected':
      return 'bg-red-100 text-red-700';
    case 'expired':
      return 'bg-red-100 text-red-600';
    default:
      return 'bg-gray-100 text-gray-600';
  }
}

function useContractsData() {
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchContracts() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch(toApiUrl('/api/contracts'), { signal: controller.signal });
        const dataOrError = (await response.json()) as ContractRow[] | { message?: string; detail?: string };
        if (!response.ok) {
          const msg =
            (dataOrError && typeof dataOrError === 'object' && 'detail' in dataOrError && dataOrError.detail) ||
            (dataOrError && typeof dataOrError === 'object' && 'message' in dataOrError && dataOrError.message) ||
            `Request failed with status ${response.status}`;
          throw new Error(msg);
        }
        const data = dataOrError as ContractRow[];
        setContracts(data);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load contracts.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void fetchContracts();
    return () => controller.abort();
  }, [refreshToken]);

  const reload = () => setRefreshToken((t) => t + 1);

  return { contracts, loading, error, reload };
}

function resolveContractPdfUrl(pdfPath: string | null) {
  if (!pdfPath) {
    return null;
  }
  if (pdfPath.startsWith('http://') || pdfPath.startsWith('https://')) {
    return pdfPath;
  }
  const normalized = pdfPath.startsWith('/') ? pdfPath : `/${pdfPath}`;
  return toApiUrl(normalized);
}

function ContractViewerModal({
  pdfPath,
  onClose,
}: {
  pdfPath: string | null;
  onClose: () => void;
}) {
  if (!pdfPath) {
    return null;
  }

  const url = resolveContractPdfUrl(pdfPath);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl w-full max-w-5xl h-[85vh] shadow-xl flex flex-col overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-800">Contract Preview</h3>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700 text-xl leading-none px-2 py-1 rounded hover:bg-gray-100"
          >
            ×
          </button>
        </div>
        <div className="flex-1 bg-gray-100">
          {url ? (
            <iframe title="Contract PDF Preview" src={url} className="w-full h-full border-0" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-sm text-gray-500">
              No PDF file available for this contract yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Navbar({ currentView, onViewChange }: { currentView: ViewState, onViewChange: (view: ViewState) => void }) {
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  return (
    <nav className="bg-white border-b border-gray-200 px-8 py-4 flex justify-between items-center">
      <div className="flex items-center space-x-2">
        <div className="flex items-end space-x-0.5 h-6">
          <div className="w-1.5 h-3 bg-[#2b88f0] rounded-t-sm"></div>
          <div className="w-1.5 h-4 bg-[#2b88f0] rounded-t-sm"></div>
          <div className="w-1.5 h-5 bg-[#2b88f0] rounded-t-sm"></div>
          <div className="w-1.5 h-6 bg-[#2b88f0] rounded-t-sm"></div>
        </div>
        <div className="text-xl font-bold text-[#1e293b]">SprintHR</div>
      </div>
      <div className="flex items-center space-x-8">
        <button 
          onClick={() => onViewChange('dashboard')}
          className={`font-semibold text-sm pb-5 -mb-5 ${currentView === 'dashboard' ? 'text-[#2b88f0] border-b-2 border-[#2b88f0]' : 'text-gray-500 hover:text-gray-700'}`}
        >
          Dashboard
        </button>
        <button 
          onClick={() => onViewChange('contractManagement')}
          className={`font-semibold text-sm pb-5 -mb-5 ${currentView === 'contractManagement' || currentView === 'contractModification' || currentView === 'contractDistribute' ? 'text-[#2b88f0] border-b-2 border-[#2b88f0]' : 'text-gray-500 hover:text-gray-700'}`}
        >
          Contract Management
        </button>
        <button 
          onClick={() => onViewChange('settings')}
          className={`font-semibold text-sm pb-5 -mb-5 ${currentView === 'settings' ? 'text-[#2b88f0] border-b-2 border-[#2b88f0]' : 'text-gray-500 hover:text-gray-700'}`}
        >
          Settings
        </button>
        
        <div className="flex items-center space-x-4 ml-4 pl-4 border-l border-gray-200">
          <button className="text-gray-400 hover:text-gray-600 bg-gray-50 hover:bg-gray-100 p-2 rounded-full transition-colors">
            <Bell size={18} />
          </button>
          <div className="relative flex items-center space-x-3">
            <div className="text-right">
              <div className="text-sm font-bold text-gray-900">Alex Rivera</div>
              <div className="text-[10px] font-medium text-gray-500">HR Administrator</div>
            </div>
            <button
              type="button"
              onClick={() => setShowProfileMenu((v) => !v)}
              className="w-9 h-9 rounded-full bg-blue-100 text-[#2b88f0] flex items-center justify-center font-bold text-sm hover:bg-blue-200 transition-colors focus:outline-none"
              title="Profile"
            >
              AR
            </button>
            {showProfileMenu && (
              <div className="absolute right-0 top-11 w-40 bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-20">
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    onViewChange('login');
                  }}
                  className="w-full flex items-center px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  <Logout size={14} className="mr-2" />
                  Logout
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}

function SettingsPage({ onViewChange }: { onViewChange: (view: ViewState) => void }) {
  const [externalApiUrl, setExternalApiUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(toApiUrl('/api/settings'));
        if (!r.ok) return;
        const data = await r.json();
        if (!cancelled) setExternalApiUrl(data.external_employees_api_url ?? '');
      } catch (_) {
        if (!cancelled) setMessage({ type: 'error', text: 'Failed to load settings.' });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const r = await fetch(toApiUrl('/api/settings'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ external_employees_api_url: externalApiUrl.trim() }),
      });
      if (r.ok) {
        setMessage({ type: 'success', text: 'Settings saved.' });
      } else {
        setMessage({ type: 'error', text: 'Failed to save settings.' });
      }
    } catch (_) {
      setMessage({ type: 'error', text: 'Failed to save settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestExternal = async () => {
    setTesting(true);
    setMessage(null);
    try {
      const r = await fetch(toApiUrl('/api/external-employees-test'));
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data || data.ok === false) {
        const text =
          (data && typeof data === 'object' && 'message' in data && data.message) ||
          'Failed to fetch employees from external system.';
        setMessage({ type: 'error', text: String(text) });
        return;
      }
      const count = typeof data.count === 'number' ? data.count : 0;
      setMessage({
        type: 'success',
        text: `Successfully fetched ${count} employee${count === 1 ? '' : 's'} from external system.`,
      });
    } catch (_) {
      setMessage({ type: 'error', text: 'Failed to call external employees test endpoint.' });
    } finally {
      setTesting(false);
    }
  };

  const handleImportExternal = async () => {
    setImporting(true);
    setMessage(null);
    try {
      const r = await fetch(toApiUrl('/api/external-employees-import'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data || data.ok === false) {
        const text =
          (data && typeof data === 'object' && 'message' in data && data.message) ||
          'Failed to import employees from external system.';
        setMessage({ type: 'error', text: String(text) });
        return;
      }
      const imported = typeof data.imported === 'number' ? data.imported : 0;
      const skipped = typeof data.skipped === 'number' ? data.skipped : 0;
      const errors = typeof data.errors === 'number' ? data.errors : 0;
      setMessage({
        type: 'success',
        text: `Imported ${imported} employee${imported === 1 ? '' : 's'} from external system (skipped ${skipped}, errors ${errors}). You can now view them in Contract Management.`,
      });
    } catch (_) {
      setMessage({ type: 'error', text: 'Failed to call external employees import endpoint.' });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
      <Navbar currentView="settings" onViewChange={onViewChange} />
      <main className="flex-1 p-8 max-w-4xl mx-auto w-full">
        <div className="flex items-center text-sm text-gray-500 mb-6">
          <button onClick={() => onViewChange('dashboard')} className="hover:text-gray-900">Dashboard</button>
          <ChevronRight size={14} className="mx-2" />
          <span className="font-semibold text-gray-900">Settings</span>
        </div>
        <h1 className="text-[32px] font-bold text-[#1e293b] tracking-tight mb-2">Settings</h1>
        <p className="text-gray-500 mb-8">
          Configure integration with other systems. These settings are stored in the database and persist across restarts.
        </p>
        {loading ? (
          <div className="text-gray-500">Loading settings…</div>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 max-w-2xl">
            <div className="flex items-center space-x-2 mb-6">
              <Settings size={20} className="text-[#2b88f0]" />
              <h2 className="text-lg font-bold text-[#1e293b]">External system integration</h2>
            </div>
            <div className="space-y-2 mb-4">
              <label className="block text-sm font-semibold text-gray-700" htmlFor="external-api-url">
                Employees list API URL
              </label>
              <input
                id="external-api-url"
                type="url"
                placeholder="https://api.other-system.com/employees"
                value={externalApiUrl}
                onChange={(e) => setExternalApiUrl(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50 focus:border-[#2b88f0] text-sm placeholder:text-gray-400"
              />
              <p className="text-xs text-gray-500">
                Paste the API endpoint from the other system that returns the employees list. This system will use it when migrating or syncing with external HR/payroll systems. Leave empty if not integrating yet.
              </p>
            </div>
            {message && (
              <p className={`text-sm mb-4 ${message.type === 'success' ? 'text-emerald-600' : 'text-red-600'}`}>
                {message.text}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="bg-[#2b88f0] hover:bg-[#1a75d9] disabled:opacity-50 text-white font-semibold py-2.5 px-5 rounded-lg transition-colors"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                onClick={handleTestExternal}
                disabled={testing}
                className="border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50 text-sm font-semibold py-2.5 px-5 rounded-lg transition-colors"
              >
                {testing ? 'Testing…' : 'Test connection'}
              </button>
              <button
                type="button"
                onClick={handleImportExternal}
                disabled={importing}
                className="border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50 text-sm font-semibold py-2.5 px-5 rounded-lg transition-colors"
              >
                {importing ? 'Importing…' : 'Import employees'}
              </button>
            </div>
          </div>
        )}
      </main>
      <footer className="border-t border-gray-200 bg-[#f8fafc] py-6 px-8 mt-auto">
        <div className="max-w-7xl mx-auto flex justify-between items-center text-xs text-gray-500">
          <span>© 2024 SprintHR. All rights reserved.</span>
        </div>
      </footer>
    </div>
  );
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [showPassword, setShowPassword] = useState(false);
  const [codeOrEmail, setCodeOrEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = codeOrEmail.trim();
    const pwd = password;

    // Simple admin login: Employee Code G001 / Password admin123
    if (code === 'G001' && pwd === 'admin123') {
      setError(null);
      onLogin();
      return;
    }

    setError('Invalid credentials. Please check your Employee Code and Password.');
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#4A78FF] via-[#8DA6FF] to-[#F0F4FF] p-4 font-sans">
      <div className="bg-white rounded-xl shadow-[0_8px_30px_rgb(0,0,0,0.08)] p-8 sm:p-10 w-full max-w-[420px]">
        
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="text-[32px] font-bold text-[#2b88f0] tracking-tight mb-1">SprintHR</h1>
          <p className="text-[10px] sm:text-xs font-bold text-gray-500 tracking-widest uppercase mb-3">
            Contract Renewal Management System
          </p>
          <p className="text-sm text-gray-500">
            Welcome back! Please login to your account.
          </p>
        </div>

        {/* Form */}
        <form className="space-y-5" onSubmit={handleSubmit}>
          
          {/* Email/Code Input */}
          <div className="space-y-1.5 text-left">
            <label className="block text-sm font-bold text-gray-700" htmlFor="email">
              Email Address / Employee Code
            </label>
            <input
              id="email"
              type="text"
              placeholder="Enter your email or code"
              value={codeOrEmail}
              onChange={(e) => setCodeOrEmail(e.target.value)}
              className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50 focus:border-[#2b88f0] transition-all text-sm placeholder:text-gray-400"
            />
          </div>

          {/* Password Input */}
          <div className="space-y-1.5 text-left">
            <label className="block text-sm font-bold text-gray-700" htmlFor="password">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50 focus:border-[#2b88f0] transition-all text-sm placeholder:text-gray-400 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {error && (
            <div className="text-xs font-semibold text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          {/* Forgot Password */}
          <div className="flex justify-end pt-1">
            <a href="#" className="text-xs font-semibold text-[#2b88f0] hover:underline">
              Forgot Password?
            </a>
          </div>

          {/* Submit Button */}
          <button
            type="submit"
            className="w-full bg-[#2b88f0] hover:bg-[#1a75d9] text-white font-semibold py-2.5 rounded-lg shadow-[0_4px_14px_0_rgba(43,136,240,0.39)] transition-all active:scale-[0.98] mt-2"
          >
            Sign In
          </button>

        </form>

        {/* Footer */}
        <div className="mt-8 text-center text-sm text-gray-500">
          Don't have an account?{' '}
          <a href="#" className="text-[#2b88f0] font-semibold hover:underline">
            Contact HR
          </a>
        </div>

      </div>
    </div>
  );
}

function Dashboard({ onViewChange }: { onViewChange: (view: ViewState) => void }) {
  const { contracts, loading, error, reload } = useContractsData();
  const [selectedPdfPath, setSelectedPdfPath] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const expiredCount = useMemo(
    () => contracts.filter((c) => !isEndDateNotExpired(c.end_date)).length,
    [contracts],
  );
  const pendingCount = useMemo(
    () =>
      contracts.filter(
        (contract) =>
          contract.status === 'pending_employee' || contract.status === 'pending_signatory',
      ).length,
    [contracts],
  );
  const totalEmployees = useMemo(() => {
    const ids = new Set(
      contracts.map((c) => ((c as any).employee_email || c.employee_name || '').toLowerCase()),
    );
    ids.delete('');
    return ids.size;
  }, [contracts]);
  const renewedCount = useMemo(
    () => contracts.filter((c) => c.status === 'approved').length,
    [contracts],
  );
  const rejectedCount = useMemo(
    () =>
      contracts.filter(
        (c) => c.status === 'rejected' || c.status === 'employee_rejected',
      ).length,
    [contracts],
  );
  const pageSize = 6;
  const sortedContracts = useMemo(() => contracts, [contracts]);
  const pagedContracts = useMemo(
    () => sortedContracts.slice(page * pageSize, page * pageSize + pageSize),
    [sortedContracts, page],
  );
  const hasPrevPage = page > 0;
  const hasNextPage = (page + 1) * pageSize < sortedContracts.length;

  useEffect(() => {
    // Reset to first page whenever the contracts list changes significantly
    setPage(0);
  }, [sortedContracts.length]);

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans">
      <Navbar currentView="dashboard" onViewChange={onViewChange} />

      {/* Main Content */}
      <main className="p-8 max-w-5xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-[28px] font-bold text-gray-900">Dashboard</h1>
        </div>
        
        {/* Top cards: total employees & expired */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
          {/* Total Employees */}
          <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-[0_2px_10px_rgb(0,0,0,0.02)]">
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-gray-500 font-semibold">Total Employees</h2>
              <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-500">
                <User size={20} />
              </div>
            </div>
            <div className="text-[32px] leading-none font-bold text-gray-900 mb-3">
              {totalEmployees}
            </div>
            <div className="text-xs font-medium text-gray-400">
              Unique employees with contracts in the system
            </div>
          </div>
          {/* Expired Contracts */}
          <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-[0_2px_10px_rgb(0,0,0,0.02)]">
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-gray-500 font-semibold">Expired Contracts</h2>
              <div className="w-10 h-10 rounded-lg bg-red-50 flex items-center justify-center text-red-500">
                <FileText size={20} />
              </div>
            </div>
            <div className="text-[32px] leading-none font-bold text-gray-900 mb-3">
              {expiredCount}
            </div>
            <div className="text-xs font-medium text-gray-400">
              Requires immediate attention
            </div>
          </div>
        </div>

        {/* Bottom cards: pending, renewed, rejected */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
          {/* Pending Contract Renewal */}
          <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-[0_2px_10px_rgb(0,0,0,0.02)]">
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-gray-500 font-semibold">Pending Contract Renewal</h2>
              <div className="w-10 h-10 rounded-lg bg-blue-50 flex items-center justify-center text-[#2b88f0]">
                <RefreshCw size={20} />
              </div>
            </div>
            <div className="text-[32px] leading-none font-bold text-gray-900 mb-3">
              {pendingCount}
            </div>
            <div className="text-xs font-medium text-gray-400">
              Contracts waiting for renewal or approval
            </div>
          </div>

          {/* Renewed Contracts */}
          <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-[0_2px_10px_rgb(0,0,0,0.02)]">
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-gray-500 font-semibold">Renewed Contracts</h2>
              <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-500">
                <CheckCircle size={20} />
              </div>
            </div>
            <div className="text-[32px] leading-none font-bold text-gray-900 mb-3">
              {renewedCount}
            </div>
            <div className="text-xs font-medium text-gray-400">
              Approved and active employment contracts
            </div>
          </div>

          {/* Rejected Contracts */}
          <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-[0_2px_10px_rgb(0,0,0,0.02)]">
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-gray-500 font-semibold">Rejected Contracts</h2>
              <div className="w-10 h-10 rounded-lg bg-red-50 flex items-center justify-center text-red-500">
                <XCircle size={20} />
              </div>
            </div>
            <div className="text-[32px] leading-none font-bold text-gray-900 mb-3">
              {rejectedCount}
            </div>
            <div className="text-xs font-medium text-gray-400">
              Contracts rejected by signatories or employees
            </div>
          </div>
        </div>

        {/* Table Section */}
        <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/3">Employee</th>
                <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/3">End Date</th>
                <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6">Status</th>
                <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6 text-center">PDF</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-10 px-6 text-center text-sm text-gray-400">
                    Loading contracts...
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={4} className="py-10 px-6 text-center text-sm text-red-500">
                    Failed to load contracts: {error}
                  </td>
                </tr>
              ) : contracts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 px-6 text-center text-sm text-gray-400">
                    No contracts found.
                  </td>
                </tr>
              ) : (
                pagedContracts.map((contract, idx) => (
                  <tr key={contract.id} className={idx !== pagedContracts.length - 1 ? "border-b border-gray-50" : ""}>
                    <td className="py-4 px-6">
                      <div className="flex items-center space-x-3">
                        <div className="w-8 h-8 rounded-full bg-blue-100 text-[#2b88f0] font-bold text-xs flex items-center justify-center">
                          {contract.employee_name
                            .split(' ')
                            .map((part) => part[0])
                            .join('')
                            .slice(0, 2)}
                        </div>
                        <span className="font-bold text-gray-700 text-sm">{contract.employee_name}</span>
                      </div>
                    </td>
                    <td className="py-4 px-6">
                      <span
                        className={`font-semibold text-sm ${
                          isEndDateNotExpired(contract.end_date) ? 'text-emerald-600' : 'text-red-500'
                        }`}
                      >
                        {formatDate(contract.end_date)}
                      </span>
                    </td>
                    <td className="py-4 px-6">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${getStatusBadgeClasses(
                          getDisplayStatus(contract),
                        )}`}
                      >
                        {getStatusLabel(getDisplayStatus(contract))}
                      </span>
                    </td>
                    <td className="py-4 px-6 text-center">
                      <button
                        onClick={() => setSelectedPdfPath(contract.pdf_path)}
                        className="text-gray-400 hover:text-gray-600 inline-flex justify-center w-full"
                      >
                        <FileText size={18} className="fill-gray-200 text-gray-400" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <div className="py-4 px-6 border-t border-gray-100 flex justify-between items-center bg-white">
            <span className="text-xs font-medium text-gray-400">
              Showing {Math.min(pageSize, Math.max(0, sortedContracts.length - page * pageSize))}
              {' '}of {sortedContracts.length} contract{sortedContracts.length === 1 ? '' : 's'}
            </span>
            <div className="flex space-x-2">
              <button
                onClick={() => hasPrevPage && setPage((p) => Math.max(0, p - 1))}
                disabled={!hasPrevPage}
                className="w-8 h-8 rounded border border-gray-200 flex items-center justify-center text-gray-400 hover:bg-gray-50 disabled:opacity-50"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                onClick={() => hasNextPage && setPage((p) => p + 1)}
                disabled={!hasNextPage}
                className="w-8 h-8 rounded border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>
      </main>
      <ContractViewerModal pdfPath={selectedPdfPath} onClose={() => setSelectedPdfPath(null)} />
    </div>
  );
}

export default function App() {
  const [currentView, setCurrentView] = useState<ViewState>('login');
  const [selectedContract, setSelectedContract] = useState<ContractRow | null>(null);
  const [linkContractId, setLinkContractId] = useState<string | null>(null);
  const [linkSignatoryEmail, setLinkSignatoryEmail] = useState<string | null>(null);
  const [distributeInitialEmailTab, setDistributeInitialEmailTab] = useState<'signatory' | 'employee' | null>(null);

  const navigateToDistributeForEmployee = (contract: ContractRow) => {
    setSelectedContract(contract);
    setDistributeInitialEmailTab('employee');
    setCurrentView('contractDistribute');
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view');
    const contract = params.get('contract');
    const email = params.get('email');
    if (contract && (view === 'signatoryApproval' || view === 'employeeApproval')) {
      setLinkContractId(contract);
      setCurrentView(view as 'signatoryApproval' | 'employeeApproval');
      setLinkSignatoryEmail(email || null);
    }
  }, []);

  if (currentView === 'dashboard') {
    return <Dashboard onViewChange={setCurrentView} />;
  }

  if (currentView === 'contractManagement') {
    return (
      <ContractManagement
        onViewChange={setCurrentView}
        onSelectContract={setSelectedContract}
        onNavigateToDistributeForEmployee={navigateToDistributeForEmployee}
      />
    );
  }

  if (currentView === 'contractModification') {
    return <ContractModification onViewChange={setCurrentView} selectedContract={selectedContract} />;
  }

  if (currentView === 'contractDistribute') {
    return (
      <ContractDistribute
        onViewChange={setCurrentView}
        selectedContract={selectedContract}
        initialEmailTab={distributeInitialEmailTab}
        onClearInitialEmailTab={() => setDistributeInitialEmailTab(null)}
      />
    );
  }

  if (currentView === 'employeeApproval') {
    return <EmployeeApproval onViewChange={setCurrentView} contractId={linkContractId} />;
  }

  if (currentView === 'signatoryApproval') {
    return (
      <SignatoryApproval
        onViewChange={setCurrentView}
        contractId={linkContractId}
        signatoryEmail={linkSignatoryEmail}
      />
    );
  }

  if (currentView === 'settings') {
    return <SettingsPage onViewChange={setCurrentView} />;
  }

  return <Login onLogin={() => setCurrentView('dashboard')} />;
}

function ContractManagement({
  onViewChange,
  onSelectContract,
  onNavigateToDistributeForEmployee,
}: {
  onViewChange: (view: ViewState) => void;
  onSelectContract: (contract: ContractRow) => void;
  onNavigateToDistributeForEmployee: (contract: ContractRow) => void;
}) {
  const { contracts, loading, error, reload } = useContractsData();
  const [selectedPdfPath, setSelectedPdfPath] = useState<string | null>(null);
  const [showNewContractModal, setShowNewContractModal] = useState(false);
  const [mainSearch, setMainSearch] = useState('');
  const [mainPage, setMainPage] = useState(0);
  const [activeStatusTab, setActiveStatusTab] = useState<'expired' | 'pending' | 'renewed' | 'rejected'>('expired');
  const expiredContracts = useMemo(
    () => contracts.filter((c) => !isEndDateNotExpired(c.end_date)),
    [contracts],
  );
  const pendingRenewals = useMemo(
    () =>
      contracts.filter(
        (contract) =>
          contract.status === 'pending_employee' || contract.status === 'pending_signatory',
      ),
    [contracts],
  );
  const renewedContracts = useMemo(
    () => contracts.filter((contract) => contract.status === 'approved'),
    [contracts],
  );
  const rejectedContracts = useMemo(
    () =>
      contracts.filter(
        (contract) => contract.status === 'rejected' || contract.status === 'employee_rejected',
      ),
    [contracts],
  );

  const mainPageSize = 6;
  const mainFilteredSortedContracts = useMemo(() => {
    const term = mainSearch.trim().toLowerCase();
    let list = contracts;
    if (term) {
      list = list.filter((c) => {
        const name = (c.employee_name || '').toLowerCase();
        const type = (c.contract_type || '').toLowerCase();
        const status = getStatusLabel(getDisplayStatus(c)).toLowerCase();
        return name.includes(term) || type.includes(term) || status.includes(term);
      });
    }
    return [...list].sort((a, b) => a.employee_name.localeCompare(b.employee_name));
  }, [contracts, mainSearch]);

  const mainPagedContracts = useMemo(
    () =>
      mainFilteredSortedContracts.slice(
        mainPage * mainPageSize,
        mainPage * mainPageSize + mainPageSize,
      ),
    [mainFilteredSortedContracts, mainPage],
  );

  const mainHasPrevPage = mainPage > 0;
  const mainHasNextPage = (mainPage + 1) * mainPageSize < mainFilteredSortedContracts.length;

  useEffect(() => {
    // Reset to first page whenever search or contracts shape changes
    setMainPage(0);
  }, [mainSearch, contracts.length]);

  const deleteEmployeeAndContracts = async (contract: ContractRow) => {
    const employeeId = (contract as any).employee_id as string | undefined;
    if (!employeeId) return;
    const confirmed = window.confirm(
      `This will delete employee "${contract.employee_name}" and ALL of their contracts. This cannot be undone. Continue?`,
    );
    if (!confirmed) return;
    try {
      const r = await fetch(toApiUrl(`/api/users/${employeeId}`), { method: 'DELETE' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) {
        alert(d.error || 'Failed to delete employee');
        return;
      }
      reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to delete employee');
    }
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans">
      <Navbar currentView="contractManagement" onViewChange={onViewChange} />

      <main className="p-8 max-w-6xl mx-auto">
        {/* Header */}
        <div className="mb-10">
          <h1 className="text-[32px] font-bold text-[#1e293b] mb-2 tracking-tight">Contract Management</h1>
          <p className="text-gray-400 font-medium">Centralized dashboard for overseeing active employment agreements and upcoming administrative renewals.</p>
        </div>

        {/* Main Contract List */}
        <div className="mb-10">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-4 gap-3">
            <h2 className="text-xl font-bold text-[#1e293b]">Main Contract List</h2>
            <div className="flex flex-1 md:flex-none items-center gap-3">
              <div className="relative flex-1 max-w-xs">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search by name, type, or status…"
                  value={mainSearch}
                  onChange={(e) => setMainSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50"
                />
              </div>
              <button
                onClick={() => setShowNewContractModal(true)}
                className="bg-[#2b88f0] hover:bg-[#1a75d9] text-white text-sm font-semibold py-2 px-4 rounded-lg flex items-center shadow-sm transition-colors"
              >
                <Plus size={16} className="mr-1.5" /> New Contract
              </button>
            </div>
          </div>
          <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/4">Employee Name</th>
                  <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6">Contract Type</th>
                  <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6">Start Date</th>
                  <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6">End Date</th>
                  <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6">Status</th>
                  <th className="py-4 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/6 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-6 text-center text-sm text-gray-400">
                      Loading contracts...
                    </td>
                  </tr>
                ) : error ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-6 text-center text-sm text-red-500">
                      Failed to load contracts: {error}
                    </td>
                  </tr>
                ) : mainFilteredSortedContracts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-6 text-center text-sm text-gray-400">
                      No contracts found.
                    </td>
                  </tr>
                ) : (
                  mainPagedContracts.map((contract) => (
                    <tr key={contract.id} className="border-b border-gray-50 last:border-b-0">
                      <td className="py-4 px-6 font-semibold text-sm text-gray-800">{contract.employee_name}</td>
                      <td className="py-4 px-6 text-sm text-gray-500">{contract.contract_type}</td>
                      <td className="py-4 px-6 text-sm text-gray-500">{contract.start_date}</td>
                      <td className="py-4 px-6 text-sm text-gray-500">{contract.end_date}</td>
                      <td className="py-4 px-6">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${getStatusBadgeClasses(getDisplayStatus(contract))}`}
                        >
                          {getStatusLabel(getDisplayStatus(contract))}
                        </span>
                      </td>
                      <td className="py-4 px-6">
                        <div className="flex justify-end space-x-1">
                          {contract.status !== 'rejected' &&
                            contract.status !== 'employee_rejected' &&
                            !(contract.status === 'approved' && isEndDateNotExpired(contract.end_date)) && (
                            <button
                              onClick={() => {
                                onSelectContract(contract);
                                onViewChange('contractModification');
                              }}
                              className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#2b88f0]/10 text-[#2b88f0] hover:bg-[#2b88f0]/20 transition-colors"
                              title="Edit contract"
                            >
                              <Edit2 size={14} />
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedPdfPath(contract.pdf_path)}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors"
                            title="View contract PDF"
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            onClick={() => deleteEmployeeAndContracts(contract)}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-red-50 text-red-600 hover:bg-red-100 transition-colors"
                            title="Delete employee & all contracts"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <div className="py-4 px-6 border-t border-gray-100 flex justify-between items-center bg-white">
              <span className="text-xs font-medium text-gray-400">
                Showing {Math.min(mainPageSize, Math.max(0, mainFilteredSortedContracts.length - mainPage * mainPageSize))}{' '}
                of {mainFilteredSortedContracts.length} contract{mainFilteredSortedContracts.length === 1 ? '' : 's'}
              </span>
              <div className="flex space-x-2">
                <button
                  onClick={() => mainHasPrevPage && setMainPage((p) => Math.max(0, p - 1))}
                  disabled={!mainHasPrevPage}
                  className="w-8 h-8 rounded border border-gray-200 flex items-center justify-center text-gray-400 hover:bg-gray-50 disabled:opacity-50"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  onClick={() => mainHasNextPage && setMainPage((p) => p + 1)}
                  disabled={!mainHasNextPage}
                  className="w-8 h-8 rounded border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {showNewContractModal && (
          <NewEmployeeContractModal
            onClose={() => setShowNewContractModal(false)}
            onCreated={() => {
              setShowNewContractModal(false);
              reload();
            }}
          />
        )}

        {/* Contracts by status: Expired, Pending Renewals, Renewed (single table with tabs) */}
        <div className="mb-10">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-xl font-bold text-[#1e293b]">Contracts by Status</h2>
            <span className="text-xs font-medium text-gray-500">
              Expired: {expiredContracts.length} · Pending: {pendingRenewals.length} · Renewed: {renewedContracts.length} · Rejected: {rejectedContracts.length}
            </span>
          </div>
          <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] overflow-hidden">
            <div className="flex border-b border-gray-100 bg-gray-50/60 px-3 pt-2">
              {[
                { id: 'expired' as const, label: 'Expired', count: expiredContracts.length, icon: <FileText size={14} className="mr-1" /> },
                { id: 'pending' as const, label: 'Pending Renewals', count: pendingRenewals.length, icon: <Clock size={14} className="mr-1" /> },
                { id: 'renewed' as const, label: 'Renewed', count: renewedContracts.length, icon: <CheckCircle size={14} className="mr-1" /> },
                { id: 'rejected' as const, label: 'Rejected', count: rejectedContracts.length, icon: <XCircle size={14} className="mr-1" /> },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveStatusTab(tab.id)}
                  className={`mr-2 mb-1 px-3 py-1.5 rounded-t-lg text-xs font-semibold flex items-center ${
                    activeStatusTab === tab.id
                      ? 'bg-white text-[#1e293b] border border-gray-200 border-b-white shadow-sm'
                      : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  {tab.icon}
                  {tab.label}
                  <span className="ml-1 text-[10px] text-gray-400">({tab.count})</span>
                </button>
              ))}
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50/80">
                  <th className="py-3.5 px-6 text-[11px] font-bold text-gray-500 uppercase tracking-wider w-1/4">Employee Name</th>
                  <th className="py-3.5 px-6 text-[11px] font-bold text-gray-500 uppercase tracking-wider w-1/6">Contract Type</th>
                  <th className="py-3.5 px-6 text-[11px] font-bold text-gray-500 uppercase tracking-wider w-1/6">End Date</th>
                  <th className="py-3.5 px-6 text-[11px] font-bold text-gray-500 uppercase tracking-wider w-1/6">Status</th>
                  <th className="py-3.5 px-6 text-[11px] font-bold text-gray-500 uppercase tracking-wider w-1/4 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-12 px-6 text-center text-sm text-gray-400">
                      Loading contracts...
                    </td>
                  </tr>
                ) : error ? (
                  <tr>
                    <td colSpan={5} className="py-12 px-6 text-center text-sm text-red-500">
                      Failed to load contracts: {error}
                    </td>
                  </tr>
                ) : (
                  <>
                    {activeStatusTab === 'expired' && (
                      <>
                        {expiredContracts.length === 0 ? (
                          <tr className="border-b border-gray-50">
                            <td colSpan={5} className="py-6 px-6 text-center text-sm text-gray-400">
                              No expired contracts.
                            </td>
                          </tr>
                        ) : (
                          expiredContracts.map((contract) => (
                            <tr key={contract.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                              <td className="py-3 px-6 font-semibold text-sm text-gray-800">{contract.employee_name}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{contract.contract_type}</td>
                              <td className="py-3 px-6 text-sm text-red-600 font-medium">{formatDate(contract.end_date)}</td>
                              <td className="py-3 px-6">
                                <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${getStatusBadgeClasses('expired')}`}>
                                  Expired
                                </span>
                              </td>
                              <td className="py-3 px-6 text-right space-x-2">
                                <button
                                  onClick={() => { onSelectContract(contract); onViewChange('contractModification'); }}
                                  className="bg-[#2b88f0] hover:bg-[#1a75d9] text-white text-xs font-semibold py-1.5 px-3 rounded-md transition-colors"
                                >
                                  <Edit2 size={12} className="inline mr-1" /> Modify
                                </button>
                                <button
                                  onClick={() => setSelectedPdfPath(contract.pdf_path)}
                                  className="bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold py-1.5 px-3 rounded-md transition-colors"
                                >
                                  View
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </>
                    )}
                    {activeStatusTab === 'pending' && (
                      <>
                        {pendingRenewals.length === 0 ? (
                          <tr className="border-b border-gray-50">
                            <td colSpan={5} className="py-6 px-6 text-center text-sm text-gray-400">
                              No pending renewals.
                            </td>
                          </tr>
                        ) : (
                          pendingRenewals.map((contract) => (
                            <tr key={contract.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                              <td className="py-3 px-6 font-semibold text-sm text-gray-800">{contract.employee_name}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{contract.contract_type}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{formatDate(contract.end_date)}</td>
                              <td className="py-3 px-6">
                                <div className="flex flex-col gap-0.5">
                                  <span className={`inline-flex items-center w-fit px-2.5 py-1 rounded-full text-[11px] font-bold ${getStatusBadgeClasses(contract.status)}`}>
                                    {contract.status === 'pending_employee' ? <User size={10} className="mr-1" /> : <Clock size={10} className="mr-1" />}
                                    {getStatusLabel(contract.status)}
                                  </span>
                                  {typeof contract.signatory_total === 'number' && contract.signatory_total > 0 && (
                                    <span className="text-[10px] text-gray-500">
                                      {contract.signatory_approved ?? 0}/{contract.signatory_total} signatories
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-6 text-right space-x-2">
                                <button
                                  onClick={() => setSelectedPdfPath(contract.pdf_path)}
                                  className="bg-blue-50 hover:bg-blue-100 text-[#2b88f0] text-xs font-semibold py-1.5 px-3 rounded-md transition-colors"
                                >
                                  View PDF
                                </button>
                                {contract.status === 'pending_signatory' && typeof contract.signatory_total === 'number' && contract.signatory_total > 0 && contract.signatory_approved === contract.signatory_total && (
                                  <button
                                    onClick={() => onNavigateToDistributeForEmployee(contract)}
                                    className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold py-1.5 px-3 rounded-md transition-colors"
                                  >
                                    Send to Employee
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </>
                    )}
                    {activeStatusTab === 'renewed' && (
                      <>
                        {renewedContracts.length === 0 ? (
                          <tr className="border-b border-gray-50 last:border-b-0">
                            <td colSpan={5} className="py-6 px-6 text-center text-sm text-gray-400">
                              No renewed contracts.
                            </td>
                          </tr>
                        ) : (
                          renewedContracts.map((contract) => (
                            <tr key={contract.id} className="border-b border-gray-50 last:border-b-0 hover:bg-gray-50/50">
                              <td className="py-3 px-6 font-semibold text-sm text-gray-800">{contract.employee_name}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{contract.contract_type}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{formatDate(contract.end_date)}</td>
                              <td className="py-3 px-6">
                                <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${getStatusBadgeClasses('approved')}`}>
                                  Approved
                                </span>
                              </td>
                              <td className="py-3 px-6 text-right">
                                <button
                                  onClick={() => setSelectedPdfPath(contract.pdf_path)}
                                  className="bg-blue-50 hover:bg-blue-100 text-[#2b88f0] text-xs font-semibold py-1.5 px-3 rounded-md transition-colors"
                                >
                                  View
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </>
                    )}
                    {activeStatusTab === 'rejected' && (
                      <>
                        {rejectedContracts.length === 0 ? (
                          <tr className="border-b border-gray-50 last:border-b-0">
                            <td colSpan={5} className="py-6 px-6 text-center text-sm text-gray-400">
                              No rejected contracts.
                            </td>
                          </tr>
                        ) : (
                          rejectedContracts.map((contract) => (
                            <tr key={contract.id} className="border-b border-gray-50 last:border-b-0 hover:bg-gray-50/50">
                              <td className="py-3 px-6 font-semibold text-sm text-gray-800">{contract.employee_name}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{contract.contract_type}</td>
                              <td className="py-3 px-6 text-sm text-gray-500">{formatDate(contract.end_date)}</td>
                              <td className="py-3 px-6">
                                <span
                                  className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${
                                    getStatusBadgeClasses(contract.status)
                                  }`}
                                >
                                  {contract.status === 'employee_rejected' ? 'Employee Rejected' : 'Signatory Rejected'}
                                </span>
                              </td>
                              <td className="py-3 px-6">
                                <div className="flex justify-end">
                                  <button
                                    onClick={() => setSelectedPdfPath(contract.pdf_path)}
                                    className="bg-blue-50 hover:bg-blue-100 text-[#2b88f0] text-xs font-semibold py-1.5 px-3 rounded-md transition-colors"
                                  >
                                    View
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </>
                    )}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>

      </main>
      <ContractViewerModal pdfPath={selectedPdfPath} onClose={() => setSelectedPdfPath(null)} />
    </div>
  );
}

type Terms = {
  salary_formatted: string;
  start_date: string;
  end_date: string;
  role: string;
  employee_name: string;
  body_text: string;
} | null;

type NewEmployeeContractPayload = {
  full_name: string;
  email: string;
  position: string;
  employee_code?: string;
  contract_type: string;
  start_date: string;
  end_date: string;
  salary_cents: number;
  currency: string;
};

function NewEmployeeContractModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [form, setForm] = useState<NewEmployeeContractPayload>({
    full_name: '',
    email: '',
    position: '',
    employee_code: '',
    contract_type: 'Full-Time',
    start_date: '',
    end_date: '',
    salary_cents: 0,
    currency: 'PHP',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleChange = (field: keyof NewEmployeeContractPayload, value: string) => {
    setForm((prev) => ({
      ...prev,
      [field]:
        field === 'salary_cents'
          ? Math.max(0, Math.round((parseFloat(value || '0') || 0) * 100))
          : value,
    }));
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(toApiUrl('/api/employees-with-contract'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || err.message || `Request failed (${res.status})`);
      }
      await res.json();
      onCreated();
    } catch (err: any) {
      setError(err.message || 'Failed to create employee and contract.');
    } finally {
      setSubmitting(false);
    }
  };

  const salaryDisplay = (form.salary_cents || 0) / 100;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">New Employee & Contract</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 transition-colors"
            disabled={submitting}
          >
            ✕
          </button>
        </div>
        <form
          id="new-employee-contract-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-6 py-4 space-y-4 flex flex-col"
        >
          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Full Name</label>
              <input
                type="text"
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={form.full_name}
                onChange={(e) => handleChange('full_name', e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Email</label>
              <input
                type="email"
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={form.email}
                onChange={(e) => handleChange('email', e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Position / Role</label>
              <input
                type="text"
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={form.position}
                onChange={(e) => handleChange('position', e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Start Date</label>
                <input
                  type="date"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={form.start_date}
                  onChange={(e) => handleChange('start_date', e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">End Date</label>
                <input
                  type="date"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={form.end_date}
                  onChange={(e) => handleChange('end_date', e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Annual Salary (PHP)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={salaryDisplay || ''}
                  onChange={(e) => handleChange('salary_cents', e.target.value)}
                  required
                />
              </div>
            </div>
          </div>
          <div className="mt-4 pt-4 border-t border-gray-100 flex justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800"
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-[#2b88f0] hover:bg-[#1a75d9] rounded-lg shadow-sm disabled:opacity-60"
              disabled={submitting}
            >
              {submitting ? 'Creating...' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const EMPTY_PLACEHOLDER_HTML = '<p>Enter contract terms and clauses here. This content will appear in the generated PDF.</p>';

function formatDateForContract(isoOrDisplay: string): string {
  if (!isoOrDisplay || isoOrDisplay === '—') return '—';
  const m = isoOrDisplay.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoOrDisplay;
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const day = parseInt(m[3], 10);
  return `${months[parseInt(m[2], 10) - 1]} ${day}, ${m[1]}`;
}

function escapeHtml(s: string): string {
  return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** True if body should be replaced with the latest professional format (legacy, wrong Position section, or older new-format). */
function isLegacyContractBody(html: string): boolean {
  const t = (html || '').trim();
  if (!t || t.length < 20) return true;
  // Old key-value format (Employee:/Position: list)
  if (/<p[^>]*>\s*Employee:\s*/.test(t) && /<p[^>]*>\s*Position:\s*/.test(t)) return true;
  // Wrong 2. Position format: "As [role], the Employee" or single-para "functions related to this role"
  if (/As\s+[^,]+,?\s+the\s+Employee\s+will\s+perform/i.test(t)) return true;
  if (/<p[^>]*>[\s\S]*?Position:\s*[^<]*As\s+[^<,]+,/.test(t)) return true;
  if (t.includes('This contract, dated')) return true;
  if (t.includes('between the Employer and the Employee')) return true;
  if (t.includes('shall be paid') && t.includes('per year')) return true;
  if (t.includes('Employment begins on') && t.includes('ends on')) return true;
  // Previous new-format: still has "Employee Contract" title or WHEREAS without bold
  if (t.includes('Employee Contract')) return true;
  if (t.includes('WHEREAS') && !t.includes('<strong>WHEREAS</strong>')) return true;
  return false;
}

function buildFullContractContent(terms: Terms | null, contractTitle: string): string {
  if (!terms) return EMPTY_PLACEHOLDER_HTML;
  const existing = (terms.body_text ?? '').trim();
  const useNewFormat = !existing || existing.length <= 30 || isLegacyContractBody(existing);
  if (!useNewFormat) return existing;
  const company = 'the Employer';
  const employee = escapeHtml(terms.employee_name || '—');
  const position = escapeHtml(terms.role || '—');
  const startFmt = formatDateForContract(terms.start_date || '');
  const endFmt = formatDateForContract(terms.end_date || '');
  const salary = escapeHtml(terms.salary_formatted || '—');
  return [
    `<p>This contract is made between the Employer and ${employee}. This document constitutes an employment agreement between these two parties.</p>`,
    '<p></p>',
    '<p><strong>WHEREAS</strong> the Employer desires to retain the services of the Employee, and the Employee desires to render such services, these terms and conditions are set forth.</p>',
    '<p></p>',
    '<p><strong>IN CONSIDERATION</strong> of this mutual understanding, the parties agree to the following terms and conditions:</p>',
    '<p></p>',
    '<p><strong>1. Employment</strong></p>',
    '<p>The Employee agrees to faithfully carry out the duties and responsibilities communicated by the Employer and comply with all company policies, rules, and procedures.</p>',
    '<p></p>',
    '<p><strong>2. Position</strong></p>',
    '<p><strong>Position:</strong> ' + position + '</p>',
    '<p>The Employee will perform all essential job functions related to the role. The Employer may assign other duties within a reasonable scope.</p>',
    '<p></p>',
    '<p><strong>3. Compensation</strong></p>',
    `<p><strong>Annual Salary:</strong> ${salary}</p>`,
    '<p>The Employee will receive compensation according to the company\'s payroll schedule and will be subject to standard employment deductions.</p>',
    '<p></p>',
    '<p><strong>4. Benefits</strong></p>',
    '<p>The Employee may participate in any benefits plans offered by the Employer, including health insurance, paid leave, and other company benefits.</p>',
    '<p></p>',
    '<p><strong>5. Term of Employment</strong></p>',
    `<p><strong>Start Date:</strong> ${startFmt === '—' ? '[Start Date]' : startFmt}</p>`,
    `<p><strong>End Date:</strong> ${endFmt === '—' ? '[End Date]' : endFmt}</p>`,
    '<p>Employment will continue for the agreed period unless terminated earlier according to company policy.</p>',
  ].join('');
}

function EditContractModalContent({
  initialContent,
  onSave,
  onClose,
  saving,
}: {
  initialContent: string;
  onSave: (html: string) => void;
  onClose: () => void;
  saving: boolean;
}) {
  const editor = useEditor({
    extensions: [StarterKit],
    content: initialContent.trim() || EMPTY_PLACEHOLDER_HTML,
    editorProps: {
      attributes: {
        class: 'min-h-[320px] px-4 py-3 text-gray-800 text-sm leading-relaxed focus:outline-none [&_p]:mb-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:mb-0.5',
      },
    },
  }, []);

  const handleSave = () => {
    if (!editor) return;
    const html = editor.getHTML();
    onSave(html === EMPTY_PLACEHOLDER_HTML ? '' : html);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-shrink-0 px-4 py-3 border-b border-gray-200 flex flex-wrap items-center gap-2 bg-gray-50">
        {editor && (
          <>
            <button type="button" onClick={() => editor.chain().focus().toggleBold().run()} className={`p-1.5 rounded border text-sm font-semibold ${editor.isActive('bold') ? 'bg-[#2b88f0] text-white border-[#2b88f0]' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'}`} title="Bold">B</button>
            <button type="button" onClick={() => editor.chain().focus().toggleItalic().run()} className={`p-1.5 rounded border text-sm italic ${editor.isActive('italic') ? 'bg-[#2b88f0] text-white border-[#2b88f0]' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'}`} title="Italic">I</button>
            <button type="button" onClick={() => editor.chain().focus().toggleBulletList().run()} className={`p-1.5 rounded border text-sm ${editor.isActive('bulletList') ? 'bg-[#2b88f0] text-white border-[#2b88f0]' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'}`} title="Bullet list">•</button>
            <button type="button" onClick={() => editor.chain().focus().toggleOrderedList().run()} className={`p-1.5 rounded border text-sm ${editor.isActive('orderedList') ? 'bg-[#2b88f0] text-white border-[#2b88f0]' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'}`} title="Numbered list">1.</button>
            <span className="w-px h-5 bg-gray-200 mx-1" />
          </>
        )}
        <button type="button" onClick={handleSave} disabled={!editor || saving} className="text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 rounded-md disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onClose} className="text-sm font-semibold text-gray-600 hover:text-gray-900 px-3 py-1.5 rounded-md hover:bg-gray-100">Cancel</button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

function ContractModification({
  onViewChange,
  selectedContract,
}: {
  onViewChange: (view: ViewState) => void;
  selectedContract: ContractRow | null;
}) {
  const [selectedPdfPath, setSelectedPdfPath] = useState<string | null>(null);
  const [terms, setTerms] = useState<Terms>(null);
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant'; content: string; suggestedChanges?: Record<string, unknown> }[]>([
    { role: 'assistant', content: 'Hello! I can help you modify this contract. What would you like to change? For example, you can say "Increase salary by 10%" or "Extend end date by 1 year".' },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [pendingChanges, setPendingChanges] = useState<Record<string, unknown> | null>(null);
  const [pdfRefreshKey, setPdfRefreshKey] = useState(() => Date.now());
  const [documentSaving, setDocumentSaving] = useState(false);
  const [documentSaveError, setDocumentSaveError] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);

  type TimelineVersion = {
    version_number: number;
    summary: string | null;
    start_date: string | null;
    end_date: string | null;
    salary_cents: number;
    changes_json: { source?: string } | null;
    created_at: string | null;
  };
  const [timeline, setTimeline] = useState<{ versions: TimelineVersion[]; reviews: unknown[]; signatoryProgress: unknown[] } | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedContract?.id) {
      setTerms(null);
      setTimeline(null);
      setTermsError(null);
      return;
    }
    setTerms(null);
    setTermsError(null);
    setPdfRefreshKey(Date.now());
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/terms`));
        if (cancelled) return;
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          const errObj = err as { message?: string; detail?: string };
          setTermsError(errObj.detail || errObj.message || `Failed to load (${r.status})`);
          return;
        }
        const data = await r.json();
        if (!cancelled) {
          setTermsError(null);
          setTerms({ salary_formatted: data.salary_formatted, start_date: data.start_date ?? '', end_date: data.end_date, role: data.role, employee_name: data.employee_name, body_text: data.body_text ?? '' });
          // One-time migration: if stored body is old key-value format, save the new professional format so preview and document match
          const existingBody = (data.body_text ?? '').trim();
          if (existingBody && isLegacyContractBody(existingBody)) {
            const contractId = selectedContract!.id;
            const termsForBuild = {
              salary_formatted: data.salary_formatted ?? '',
              start_date: data.start_date ?? '',
              end_date: data.end_date ?? '',
              role: data.role ?? '—',
              employee_name: data.employee_name ?? '',
              body_text: '',
            };
            const newBody = buildFullContractContent(termsForBuild, selectedContract?.title ?? 'Contract');
            fetch(toApiUrl(`/api/contracts/${contractId}/terms`), {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ body_text: newBody }),
            }).then((res) => {
              if (!res.ok) return;
              setPdfRefreshKey((k) => k + 1);
              fetch(toApiUrl(`/api/contracts/${contractId}/terms`))
                .then((tr) => tr.ok ? tr.json() : null)
                .then((updated) => {
                  if (updated) setTerms((prev) => prev ? { ...prev, body_text: updated.body_text ?? newBody } : null);
                });
            }).catch(() => {});
          }
        }
      } catch {
        if (!cancelled) setTermsError('Failed to load document.');
      }
    })();
    return () => { cancelled = true; };
  }, [selectedContract?.id]);

  const EMPTY_PLACEHOLDER = '<p>Enter contract terms and clauses here. This content will appear in the generated PDF.</p>';

  useEffect(() => {
    if (!selectedContract?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/timeline`));
        if (!r.ok || cancelled) return;
        const data = await r.json();
        if (!cancelled) setTimeline({ versions: data.versions || [], reviews: data.reviews || [], signatoryProgress: data.signatoryProgress || [] });
      } catch {
        if (!cancelled) setTimeline(null);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedContract?.id]);

  const handleModalSave = async (html: string) => {
    if (!selectedContract?.id) return;
    const bodyToSave = html === EMPTY_PLACEHOLDER_HTML ? '' : html;
    setDocumentSaveError(null);
    setDocumentSaving(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/terms`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body_text: bodyToSave }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        setPdfRefreshKey(Date.now());
        setEditModalOpen(false);
        const termsPayload = (data as { terms?: { salary_formatted?: string; start_date?: string; end_date?: string; role?: string; employee_name?: string; body_text?: string } }).terms;
        if (termsPayload) {
          setTerms({
            salary_formatted: termsPayload.salary_formatted ?? '',
            start_date: termsPayload.start_date ?? '',
            end_date: termsPayload.end_date ?? '',
            role: termsPayload.role ?? '—',
            employee_name: termsPayload.employee_name ?? '',
            body_text: termsPayload.body_text ?? bodyToSave,
          });
        } else {
          const tr = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/terms`));
          if (tr.ok) {
            const termsData = await tr.json();
            setTerms({
              salary_formatted: termsData.salary_formatted ?? '',
              start_date: termsData.start_date ?? '',
              end_date: termsData.end_date ?? '',
              role: termsData.role ?? termsData.employee_position ?? '—',
              employee_name: termsData.employee_name ?? '',
              body_text: termsData.body_text ?? bodyToSave,
            });
          } else {
            setTerms((prev) => prev ? { ...prev, body_text: bodyToSave } : null);
          }
        }
      } else {
        setDocumentSaveError((data as { error?: string; detail?: string }).detail || (data as { error?: string }).error || `Save failed (${r.status})`);
      }
    } catch (_e) {
      setDocumentSaveError('Save failed. Check your connection.');
    } finally {
      setDocumentSaving(false);
    }
  };

  const applyPendingChanges = async () => {
    if (!selectedContract?.id || !pendingChanges) return;
    try {
      const body: Record<string, unknown> = {};
      if (typeof pendingChanges.salary_cents === 'number') body.salary_cents = pendingChanges.salary_cents;
      if (typeof pendingChanges.end_date === 'string') body.end_date = pendingChanges.end_date;
      if (typeof pendingChanges.position === 'string') body.position = pendingChanges.position;
      if (typeof pendingChanges.body_text === 'string') body.body_text = pendingChanges.body_text;
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/terms`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (r.ok) {
        setPendingChanges(null);
        setPdfRefreshKey(Date.now());
        const tr = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/terms`));
        if (tr.ok) {
          const data = await tr.json();
          setTerms({ salary_formatted: data.salary_formatted, start_date: data.start_date ?? '', end_date: data.end_date, role: data.role, employee_name: data.employee_name, body_text: data.body_text ?? '' });
        }
        const tl = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/timeline`));
        if (tl.ok) {
          const tlData = await tl.json();
          setTimeline({ versions: tlData.versions || [], reviews: tlData.reviews || [], signatoryProgress: tlData.signatoryProgress || [] });
        }
      }
    } catch (_) {}
  };

  const sendChat = async () => {
    const msg = chatInput.trim();
    if (!msg || !selectedContract?.id || chatLoading) return;
    setChatInput('');
    setChatMessages((prev) => [...prev, { role: 'user', content: msg }]);
    setChatLoading(true);
    setPendingChanges(null);
    try {
      const history = chatMessages.slice(-10).map((m) => ({ role: m.role, content: m.content }));
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/ai-chat`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg, history }),
      });
      const data = await r.json();
      if (data.reply != null) {
        setChatMessages((prev) => [...prev, { role: 'assistant', content: data.reply, suggestedChanges: data.suggestedChanges ?? null }]);
        if (data.suggestedChanges) setPendingChanges(data.suggestedChanges);
      } else if (data.error) {
        setChatMessages((prev) => [...prev, { role: 'assistant', content: data.error }]);
      }
    } catch {
      setChatMessages((prev) => [...prev, { role: 'assistant', content: 'Failed to get AI response. Is OPENAI_API_KEY set in the server .env?' }]);
    } finally {
      setChatLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
      <Navbar currentView="contractModification" onViewChange={onViewChange} />

      <main className="flex-1 p-8 max-w-7xl mx-auto w-full grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Left Column: Document & History */}
        <div className="lg:col-span-2 space-y-8">
          
          {/* Header */}
          <div>
            <div className="flex items-center justify-between gap-4 mb-2">
              <button
                type="button"
                onClick={() => onViewChange('contractManagement')}
                className="inline-flex items-center text-sm font-semibold text-gray-600 hover:text-gray-900 hover:bg-gray-100 px-2.5 py-1.5 rounded-lg transition-colors"
                title="Back to Contract Management"
              >
                <ArrowLeft size={16} className="mr-1" />
                Back
              </button>
              <div className="flex items-center space-x-2 text-sm text-gray-500">
              <button onClick={() => onViewChange('contractManagement')} className="hover:text-[#2b88f0] transition-colors">Contract Management</button>
              <span>/</span>
              <span className="text-gray-900 font-semibold">
                {selectedContract ? selectedContract.title : 'No contract selected'}
              </span>
              </div>
            </div>
            <h1 className="text-[32px] font-bold text-[#1e293b] tracking-tight">Contract Modification</h1>
          </div>

          {/* Contract preview (exact PDF content) + Edit button */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] overflow-hidden flex flex-col min-h-[500px]">
            <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center gap-2 bg-gray-50/50">
              <div className="flex items-center space-x-2 mr-2">
                <FileText size={18} className="text-[#2b88f0]" />
                <h2 className="font-bold text-[#1e293b] text-sm">Contract preview</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditModalOpen(true)}
                disabled={!selectedContract?.id || terms == null}
                className="text-sm font-semibold text-white bg-[#2b88f0] hover:bg-[#1a75d9] px-3 py-1.5 rounded-md transition-colors flex items-center disabled:opacity-50"
                title="Edit contract content (Word-like)"
              >
                <Edit3 size={14} className="mr-1.5" /> Edit document
              </button>
              <button
                type="button"
                onClick={() => selectedContract?.id && window.open(toApiUrl(`/api/contracts/${selectedContract.id}/pdf`), '_blank')}
                disabled={!selectedContract?.id}
                className="text-sm font-semibold text-gray-600 hover:text-gray-900 px-3 py-1.5 rounded-md hover:bg-gray-100 transition-colors flex items-center disabled:opacity-50"
                title="Open PDF in new tab"
              >
                <ExternalLink size={14} className="mr-1.5" /> View as PDF
              </button>
              <button
                type="button"
                onClick={() => onViewChange('contractDistribute')}
                className="bg-[#2b88f0] hover:bg-[#1a75d9] text-white text-sm font-semibold py-1.5 px-4 rounded-md transition-colors shadow-sm"
              >
                Distribute
              </button>
            </div>
            <div className="flex-1 bg-gray-100 p-4 overflow-hidden flex items-center justify-center min-h-[420px]">
              {!selectedContract ? (
                <div className="bg-white rounded-lg border border-gray-200 p-12 text-center text-gray-500 text-sm max-w-md">
                  Select a contract from Contract Management and click Modify to see the preview.
                </div>
              ) : termsError ? (
                <div className="bg-white rounded-lg border border-gray-200 p-12 text-center text-red-600 text-sm max-w-md">{termsError}</div>
              ) : terms == null ? (
                <div className="bg-white rounded-lg border border-gray-200 p-12 text-center text-gray-500 text-sm max-w-md">Loading preview…</div>
              ) : (
                <iframe
                  key={pdfRefreshKey}
                  title="Contract PDF preview"
                  src={toApiUrl(`/api/contracts/${selectedContract.id}/pdf?t=${pdfRefreshKey}`)}
                  className="w-full max-w-4xl h-full min-h-[420px] bg-white shadow-sm border border-gray-200 rounded-lg flex-1"
                />
              )}
            </div>
          </div>

          {/* Edit document modal (Word-like editor) */}
          {editModalOpen && selectedContract && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => { setEditModalOpen(false); setDocumentSaveError(null); }}>
              <div className="bg-white rounded-xl shadow-xl flex flex-col max-w-4xl w-full h-[90vh] max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
                <div className="flex-shrink-0 px-6 py-4 border-b border-gray-200 flex items-center justify-between">
                  <h3 className="font-bold text-[#1e293b]">Edit contract content</h3>
                  <button type="button" onClick={() => { setEditModalOpen(false); setDocumentSaveError(null); }} className="p-2 rounded-lg hover:bg-gray-100 text-gray-500" aria-label="Close">
                    <XCircle size={20} />
                  </button>
                </div>
                {documentSaveError && (
                  <div className="flex-shrink-0 px-6 py-2 bg-red-50 border-b border-red-100 text-sm text-red-700">
                    {documentSaveError}
                  </div>
                )}
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <EditContractModalContent
                    initialContent={buildFullContractContent(terms, selectedContract?.title ?? '')}
                    onSave={handleModalSave}
                    onClose={() => setEditModalOpen(false)}
                    saving={documentSaving}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Version History */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] p-6 max-h-[420px] overflow-y-auto">
            <div className="flex items-center space-x-2 mb-6">
              <History size={20} className="text-gray-400" />
              <h2 className="font-bold text-[#1e293b]">Version History</h2>
            </div>
            
            <div className="space-y-6 relative before:absolute before:inset-0 before:ml-5 before:-translate-x-px md:before:mx-auto md:before:translate-x-0 before:h-full before:w-0.5 before:bg-gradient-to-b before:from-transparent before:via-gray-200 before:to-transparent">
              {timeline?.versions && timeline.versions.length > 0 ? (
                [...timeline.versions]
                  .reverse()
                  .map((v, index) => {
                    const changes = typeof v.changes_json === 'string' ? (() => { try { return JSON.parse(v.changes_json as string); } catch { return null; } })() : v.changes_json;
                    const isAi = changes && typeof changes === 'object' && (changes as { source?: string }).source === 'ai';
                    const salaryFormatted = v.salary_cents != null
                      ? `$${(Number(v.salary_cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                      : '';
                    const detail = [salaryFormatted, v.start_date, v.end_date].filter(Boolean).join(' · ');
                    return (
                      <div
                        key={`${v.version_number}-${index}`}
                        className={`relative flex items-center justify-between md:justify-normal md:odd:flex-row-reverse group ${index === 0 ? 'is-active' : ''}`}
                      >
                        <div
                          className={`flex items-center justify-center w-10 h-10 rounded-full border-4 border-white shadow shrink-0 md:order-1 md:group-odd:-translate-x-1/2 md:group-even:translate-x-1/2 z-10 ${
                            isAi ? 'bg-blue-50 text-[#2b88f0]' : 'bg-gray-100 text-gray-500'
                          }`}
                        >
                          {isAi ? <Bot size={18} /> : <User size={18} />}
                        </div>
                        <div className="w-[calc(100%-4rem)] md:w-[calc(50%-2.5rem)] p-4 rounded-xl border border-gray-100 bg-white shadow-sm">
                          <div className="flex items-center justify-between mb-1">
                            <div className="font-bold text-sm text-gray-900">
                              {isAi ? 'AI Suggested Changes' : `Version ${v.version_number}`}
                            </div>
                            <div className="text-[10px] font-semibold text-gray-400">
                              {v.created_at ?? '—'}
                            </div>
                          </div>
                          <div className="text-xs text-gray-600">
                            {v.summary || (detail ? `Salary ${salaryFormatted}, ${v.start_date} – ${v.end_date}` : 'No summary')}
                          </div>
                          {detail && !v.summary && (
                            <div className="text-[11px] text-gray-500 mt-1">{detail}</div>
                          )}
                        </div>
                      </div>
                    );
                  })
              ) : selectedContract ? (
                <div className="text-sm text-gray-500 py-4">No version history yet for this contract.</div>
              ) : (
                <div className="text-sm text-gray-500 py-4">Select a contract to see version history.</div>
              )}
            </div>
          </div>

        </div>

        {/* Right Column: AI Chat */}
        <div className="space-y-8 flex flex-col">
          {/* AI Modification Chat */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] flex flex-col h-[800px]">
            <div className="px-6 py-4 border-b border-gray-100 bg-gradient-to-r from-blue-50 to-indigo-50/50 rounded-t-xl">
              <div className="flex items-center space-x-2">
                <div className="bg-[#2b88f0] p-1.5 rounded-md text-white">
                  <Bot size={16} />
                </div>
                <div>
                  <h2 className="font-bold text-[#1e293b] text-sm">AI Assistant</h2>
                  <p className="text-[10px] text-gray-500 font-medium">Ask me to modify contract terms</p>
                </div>
              </div>
            </div>
            
            <div className="flex-1 p-6 overflow-y-auto space-y-4 bg-gray-50/30">
              {chatMessages.map((m, i) => (
                <div
                  key={i}
                  className={`flex items-start space-x-3 ${m.role === 'user' ? 'flex-row-reverse space-x-reverse' : ''}`}
                >
                  <div
                    className={`w-8 h-8 rounded-full shrink-0 mt-1 flex items-center justify-center ${
                      m.role === 'user' ? 'bg-gray-200 text-gray-600' : 'bg-blue-100 text-[#2b88f0]'
                    }`}
                  >
                    {m.role === 'user' ? <User size={16} /> : <Bot size={16} />}
                  </div>
                  <div
                    className={`max-w-[85%] p-3 rounded-2xl shadow-sm text-sm ${
                      m.role === 'user'
                        ? 'bg-[#2b88f0] text-white rounded-tr-none'
                        : 'bg-white border border-gray-100 rounded-tl-none text-gray-700'
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{m.content}</div>
                    {m.role === 'assistant' && m.suggestedChanges && (
                      <div className="mt-3 pt-3 border-t border-gray-100">
                        <p className="text-xs font-semibold text-gray-500 mb-2">Suggested changes:</p>
                        <div className="bg-gray-50 rounded-lg p-2 space-y-1 text-xs">
                          {m.suggestedChanges.salary_cents != null && (
                            <div>
                              Salary:&nbsp;
                              {((Number(m.suggestedChanges.salary_cents) / 100)).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                              })}
                            </div>
                          )}
                          {m.suggestedChanges.end_date != null && (
                            <div>End date: {String(m.suggestedChanges.end_date)}</div>
                          )}
                          {m.suggestedChanges.position != null && (
                            <div>Role: {String(m.suggestedChanges.position)}</div>
                          )}
                          {m.suggestedChanges.body_text != null && (
                            <div>Contract text: body of the contract will be updated as described above.</div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex items-start space-x-3">
                  <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-[#2b88f0] shrink-0 mt-1">
                    <Bot size={16} />
                  </div>
                  <div className="bg-white border border-gray-100 p-3 rounded-2xl rounded-tl-none shadow-sm text-sm text-gray-500">
                    Thinking…
                  </div>
                </div>
              )}
            </div>

            {pendingChanges && (
              <div className="px-6 pb-2">
                <button
                  onClick={applyPendingChanges}
                  className="w-full bg-gray-900 hover:bg-black text-white text-xs font-semibold py-2 rounded-lg transition-colors"
                >
                  Apply Changes to Document
                </button>
              </div>
            )}

            <div className="p-4 border-t border-gray-100 bg-white rounded-b-xl">
              <div className="relative">
                <input
                  type="text"
                  placeholder="Type your request here..."
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendChat()}
                  className="w-full pl-4 pr-12 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50 bg-gray-50 focus:bg-white transition-colors"
                />
                <button
                  onClick={sendChat}
                  disabled={chatLoading || !chatInput.trim() || !selectedContract}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 bg-[#2b88f0] hover:bg-[#1a75d9] disabled:opacity-50 text-white rounded-lg flex items-center justify-center transition-colors"
                >
                  <Send size={14} />
                </button>
              </div>
            </div>
          </div>

        </div>

      </main>
      <ContractViewerModal pdfPath={selectedPdfPath} onClose={() => setSelectedPdfPath(null)} />
    </div>
  );
}

const DEFAULT_SIGNATORY_SUBJECT = 'Action Required: Sign Employment Contract - SprintHR';
const DEFAULT_SIGNATORY_BODY = `Dear Signatory,

You have been designated as an authorized signatory for an employment contract. Please review the attached document and sign via the secure link below.

Once all signatories have signed, the contract will be sent to the employee for final approval.

Best regards,
SprintHR Team`;

function ContractDistribute({
  onViewChange,
  selectedContract,
  initialEmailTab,
  onClearInitialEmailTab,
}: {
  onViewChange: (view: ViewState) => void;
  selectedContract: ContractRow | null;
  initialEmailTab?: 'signatory' | 'employee' | null;
  onClearInitialEmailTab?: () => void;
}) {
  const [signatoryLink, setSignatoryLink] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [emailPreviewTab, setEmailPreviewTab] = useState<'signatory' | 'employee'>('signatory');

  useEffect(() => {
    if (initialEmailTab === 'employee' || initialEmailTab === 'signatory') {
      setEmailPreviewTab(initialEmailTab);
      onClearInitialEmailTab?.();
    }
  }, [initialEmailTab, onClearInitialEmailTab]);
  const [signatorySubject, setSignatorySubject] = useState(DEFAULT_SIGNATORY_SUBJECT);
  const [signatoryBody, setSignatoryBody] = useState(DEFAULT_SIGNATORY_BODY);
  const [sendingEmails, setSendingEmails] = useState(false);
  const [sendResult, setSendResult] = useState<{ ok: boolean; sent?: number; error?: string } | null>(null);
  const [sendingToEmployee, setSendingToEmployee] = useState(false);
  const [sendToEmployeeResult, setSendToEmployeeResult] = useState<{ ok: boolean; error?: string } | null>(null);

  type RecipientEmployee = { user_id: string; full_name: string; email: string; position?: string | null };
  type RecipientSignatory = { signatory_id: string; user_id: string; order_index: number; full_name: string; email: string; position?: string | null };
  const [recipients, setRecipients] = useState<{ employee: RecipientEmployee | null; signatories: RecipientSignatory[] } | null>(null);
  const [editRecipient, setEditRecipient] = useState<{ type: 'employee' | 'signatory'; user_id: string; signatory_id?: string; full_name: string; email: string; position?: string | null } | null>(null);
  const [addSignatory, setAddSignatory] = useState<{ full_name: string; email: string; position: string }>({
    full_name: '',
    email: '',
    position: '',
  });
  const [adding, setAdding] = useState(false);
  const [recipientError, setRecipientError] = useState<string | null>(null);

  type SignatoryDecision = { signatory_id: string; status: string; decided_at: string | null };
  const [signatoryStatus, setSignatoryStatus] = useState<{ signatories: SignatoryDecision[]; allSigned: boolean } | null>(null);
  const [signatoryStatusLoading, setSignatoryStatusLoading] = useState(false);

  const fetchRecipients = useCallback(async () => {
    if (!selectedContract?.id) {
      setRecipients(null);
      return;
    }
    setRecipientError(null);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/recipients`));
      if (r.ok) {
        const data = await r.json();
        setRecipients(data);
      } else {
        setRecipientError('Failed to load recipients. Click Refresh to try again.');
        setRecipients(null);
      }
    } catch {
      setRecipientError('Failed to load recipients. Click Refresh to try again.');
      setRecipients(null);
    }
  }, [selectedContract?.id]);

  const fetchSignatoryStatus = useCallback(async () => {
    if (!selectedContract?.id) {
      setSignatoryStatus(null);
      return;
    }
    setSignatoryStatusLoading(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/signatory-view`));
      if (r.ok) {
        const d = await r.json();
        setSignatoryStatus({
          signatories: (d.signatories as SignatoryDecision[]) ?? [],
          allSigned: Boolean(d.allSigned),
        });
      } else {
        setSignatoryStatus(null);
      }
    } catch {
      setSignatoryStatus(null);
    }
    setSignatoryStatusLoading(false);
  }, [selectedContract?.id]);

  useEffect(() => {
    fetchRecipients();
  }, [fetchRecipients]);

  useEffect(() => {
    fetchSignatoryStatus();
  }, [fetchSignatoryStatus]);

  const saveEditRecipient = async () => {
    if (!editRecipient) return;
    setRecipientError(null);
    try {
      const r = await fetch(toApiUrl(`/api/users/${editRecipient.user_id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: editRecipient.full_name,
          email: editRecipient.email,
          position: editRecipient.position,
        }),
      });
      if (r.ok) {
        setEditRecipient(null);
        fetchRecipients();
      } else {
        const d = await r.json();
        setRecipientError(d.error || 'Failed to update');
      }
    } catch (e) {
      setRecipientError(e instanceof Error ? e.message : 'Failed to update');
    }
  };

  const deleteEmployeeRecipient = async () => {
    if (!recipients?.employee) return;
    setRecipientError(null);
    try {
      const r = await fetch(toApiUrl(`/api/users/${recipients.employee.user_id}`), {
        method: 'DELETE',
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && (d.ok ?? true)) {
        // After deletion, refetch recipients so the employee row disappears
        fetchRecipients();
      } else {
        setRecipientError(d.error || 'Failed to delete employee');
      }
    } catch (e) {
      setRecipientError(e instanceof Error ? e.message : 'Failed to delete employee');
    }
  };

  const addSignatorySubmit = async () => {
    if (!selectedContract?.id || !addSignatory.email.trim()) return;
    if (recipients?.signatories && recipients.signatories.length >= 5) {
      setRecipientError('You can only add up to 5 signatories for a contract.');
      return;
    }
    setRecipientError(null);
    setAdding(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/signatories`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: addSignatory.email.trim(),
          full_name: addSignatory.full_name.trim() || 'Signatory',
          position: addSignatory.position.trim() || undefined,
        }),
      });
      const d = await r.json();
      if (d.ok) {
        setAddSignatory({ full_name: '', email: '', position: '' });
        fetchRecipients();
      } else setRecipientError(d.error || 'Failed to add');
    } catch (e) {
      setRecipientError(e instanceof Error ? e.message : 'Failed to add');
    }
    setAdding(false);
  };

  const deleteSignatory = async (signatoryId: string) => {
    if (!selectedContract?.id || !window.confirm('Remove this signatory from the list?')) return;
    setRecipientError(null);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/signatories/${signatoryId}`), { method: 'DELETE' });
      if (r.ok) fetchRecipients();
      else {
        const d = await r.json();
        setRecipientError(d.error || 'Failed to remove');
      }
    } catch (e) {
      setRecipientError(e instanceof Error ? e.message : 'Failed to remove');
    }
  };

  const sendToSignatories = async () => {
    if (!selectedContract?.id || sending) return;
    setSending(true);
    setSignatoryLink(null);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/email-signatories`), { method: 'POST' });
      const data = await r.json();
      if (data.ok && data.link) setSignatoryLink(data.link);
    } catch (_) {}
    setSending(false);
  };

  const sendSignatoryEmails = async () => {
    if (!selectedContract?.id || sendingEmails) return;
    setSendingEmails(true);
    setSendResult(null);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/send-signatory-emails`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: signatorySubject, body: signatoryBody }),
      });
      const data = await r.json();
      if (data.ok) setSendResult({ ok: true, sent: data.sent });
      else setSendResult({ ok: false, error: data.error || 'Failed to send' });
    } catch (e) {
      setSendResult({ ok: false, error: e instanceof Error ? e.message : 'Failed to send' });
    }
    setSendingEmails(false);
  };

  const sendToEmployeeEmail = async () => {
    if (!selectedContract?.id || sendingToEmployee) return;
    setSendingToEmployee(true);
    setSendToEmployeeResult(null);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${selectedContract.id}/send-to-employee`), {
        method: 'POST',
      });
      const data = await r.json();
      if (data.ok) setSendToEmployeeResult({ ok: true });
      else setSendToEmployeeResult({ ok: false, error: data.error || 'Failed to send' });
    } catch (e) {
      setSendToEmployeeResult({ ok: false, error: e instanceof Error ? e.message : 'Failed to send' });
    }
    setSendingToEmployee(false);
  };

  const canSendToEmployee = useMemo(() => {
    if (!selectedContract || !recipients?.employee || !signatoryStatus || signatoryStatusLoading) return false;
    const sigs = signatoryStatus.signatories || [];
    if (!sigs.length) return false; // not even sent to signatories
    const hasRejected = sigs.some((s) => s.status === 'rejected');
    if (hasRejected) return false; // one or more rejected
    const allApproved = sigs.every((s) => s.status === 'approved');
    if (!allApproved) return false; // waiting for approvals
    return true;
  }, [selectedContract, recipients, signatoryStatus, signatoryStatusLoading]);

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
      <Navbar currentView="contractDistribute" onViewChange={onViewChange} />

      <main className="flex-1 p-8 max-w-7xl mx-auto w-full">
        
        {/* Header */}
        <div className="mb-8">
          <button 
            onClick={() => onViewChange('contractModification')}
            className="flex items-center text-sm font-semibold text-[#2b88f0] hover:text-[#1a75d9] transition-colors mb-4"
          >
            <ArrowLeft size={16} className="mr-1" /> Back to Drafts
          </button>
          <h1 className="text-[32px] font-bold text-[#1e293b] tracking-tight mb-2">Distribute Contract</h1>
          <p className="text-gray-500">Review recipients and finalize the message before sending the employment contract for signature.</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full">
          
          {/* Left Column */}
          <div className="lg:col-span-2 space-y-8">
            
            {/* Recipient List */}
            <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] overflow-hidden">
              <div className="px-6 py-5 border-b border-gray-100 flex justify-between items-center">
                <h2 className="text-lg font-bold text-[#1e293b]">Recipient List</h2>
                <button
                  onClick={() => { sendToSignatories(); fetchRecipients(); }}
                  disabled={!selectedContract || sending}
                  className="bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-semibold py-2 px-4 rounded-lg transition-colors"
                >
                  {sending ? 'Generating…' : 'Generate signatory link'}
                </button>
              </div>
              {signatoryLink && (
                <div className="px-6 py-4 bg-emerald-50 border-b border-emerald-100">
                  <p className="text-sm font-semibold text-emerald-800 mb-2">Signatory link (included automatically when you Send in Signatory Email tab):</p>
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={signatoryLink}
                      className="flex-1 px-3 py-2 text-sm border border-emerald-200 rounded-lg bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(signatoryLink)}
                      className="text-sm font-semibold text-emerald-700 hover:text-emerald-900"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              )}
              {recipientError && (
                <div className="px-6 py-2 bg-red-50 text-red-700 text-sm">{recipientError}</div>
              )}
              <p className="px-6 py-2 text-sm text-gray-500">
                Employee and Signatory 1 & 2 name, title, and email are shown below and can be edited.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="py-3 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/4">Role</th>
                      <th className="py-3 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-1/3">Name</th>
                      <th className="py-3 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider">Email</th>
                      <th className="py-3 px-6 text-[11px] font-bold text-gray-400 uppercase tracking-wider w-24 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Employee row: always show when recipients loaded (real data or placeholder) */}
                    {recipients && (
                      <tr className="border-b border-gray-50">
                        <td className="py-4 px-6">
                          <div className="flex flex-col space-y-1">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold bg-blue-50 text-[#2b88f0]">Employee</span>
                            {recipients.employee
                              ? (editRecipient?.type === 'employee' && editRecipient.user_id === recipients.employee.user_id ? (
                                  <input
                                    placeholder="Position / Title"
                                    value={editRecipient.position ?? ''}
                                    onChange={(e) => setEditRecipient((p) => (p ? { ...p, position: e.target.value } : null))}
                                    className="w-full px-2 py-1 text-xs border border-gray-200 rounded"
                                  />
                                ) : (
                                  <span className="text-[11px] text-gray-500">
                                    {recipients.employee.position && String(recipients.employee.position).trim() ? recipients.employee.position : 'Add position'}
                                  </span>
                                ))
                              : <span className="text-[11px] text-gray-400">—</span>}
                          </div>
                        </td>
                        {recipients.employee ? (editRecipient?.type === 'employee' && editRecipient.user_id === recipients.employee.user_id ? (
                          <>
                            <td className="py-2 px-6">
                              <input
                                value={editRecipient.full_name}
                                onChange={(e) => setEditRecipient((p) => (p ? { ...p, full_name: e.target.value } : null))}
                                className="w-full px-2 py-1 text-sm border border-gray-200 rounded"
                              />
                            </td>
                            <td className="py-2 px-6">
                              <input
                                value={editRecipient.email}
                                onChange={(e) => setEditRecipient((p) => (p ? { ...p, email: e.target.value } : null))}
                                className="w-full px-2 py-1 text-sm border border-gray-200 rounded"
                              />
                            </td>
                            <td className="py-2 px-6 text-right space-x-2">
                              <button
                                type="button"
                                onClick={saveEditRecipient}
                                className="inline-flex items-center text-[#2b88f0] text-xs font-semibold"
                              >
                                <CheckCircle size={12} className="mr-1" />
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditRecipient(null)}
                                className="inline-flex items-center text-gray-500 text-xs"
                              >
                                <XCircle size={12} className="mr-1" />
                                Cancel
                              </button>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-4 px-6 font-semibold text-sm text-gray-900">{recipients.employee.full_name}</td>
                            <td className="py-4 px-6 text-sm text-gray-500">{recipients.employee.email}</td>
                            <td className="py-4 px-6 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditRecipient({
                                    type: 'employee',
                                    user_id: recipients.employee!.user_id,
                                    full_name: recipients.employee!.full_name,
                                    email: recipients.employee!.email,
                                    position: recipients.employee!.position ?? '',
                                  })
                                }
                                className="inline-flex items-center text-gray-500 hover:text-[#2b88f0] text-xs"
                                title="Edit employee"
                              >
                                <Pencil size={12} className="mr-1" />
                                Edit
                              </button>
                              {/* Employee cannot be deleted from Recipient List */}                              
                            </td>
                          </>
                        )) : (
                          <>
                            <td className="py-4 px-6 text-sm text-gray-400">—</td>
                            <td className="py-4 px-6 text-sm text-gray-400">—</td>
                            <td className="py-4 px-6 text-right">
                              <span className="text-xs text-gray-400">No employee assigned</span>
                              <button type="button" onClick={() => fetchRecipients()} className="ml-2 text-xs text-[#2b88f0] hover:underline">Refresh</button>
                            </td>
                          </>
                        )}
                      </tr>
                    )}
                    {/* Signatory 1, 2, then 3–5: always show rows 1 & 2 (real or placeholder) */}
                    {recipients && (() => {
                      const sigs = recipients.signatories ?? [];
                      const s1 = sigs.find((s) => s.order_index === 1);
                      const s2 = sigs.find((s) => s.order_index === 2);
                      const rest = sigs.filter((s) => s.order_index > 2);
                      const rows: { type: 'real'; s: RecipientSignatory } | { type: 'placeholder'; order: number }[] = [
                        s1 ? { type: 'real', s: s1 } : { type: 'placeholder', order: 1 },
                        s2 ? { type: 'real', s: s2 } : { type: 'placeholder', order: 2 },
                        ...rest.map((s) => ({ type: 'real' as const, s })),
                      ];
                      return rows.map((row) =>
                        row.type === 'placeholder' ? (
                          <tr key={`ph-${row.order}`} className="border-b border-gray-50 bg-gray-50/30">
                            <td className="py-3 px-6">
                              <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold bg-gray-100 text-gray-500">Signatory {row.order}</span>
                              <span className="block text-[11px] text-gray-400 mt-0.5">Generate signatory link to add</span>
                            </td>
                            <td className="py-3 px-6 text-sm text-gray-400">—</td>
                            <td className="py-3 px-6 text-sm text-gray-400">—</td>
                            <td className="py-3 px-6 text-right">
                              <button type="button" onClick={() => { sendToSignatories(); fetchRecipients(); }} className="text-xs text-[#2b88f0] hover:underline">Generate link</button>
                            </td>
                          </tr>
                        ) : (
                          <tr key={row.s.signatory_id} className="border-b border-gray-50">
                            <td className="py-4 px-6">
                              <div className="flex flex-col space-y-1">
                                <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold bg-gray-100 text-gray-600">
                                  Signatory {row.s.order_index}
                                </span>
                                {editRecipient?.type === 'signatory' && editRecipient.signatory_id === row.s.signatory_id ? (
                                  <input
                                    placeholder="Position / Role"
                                    value={editRecipient.position ?? ''}
                                    onChange={(e) =>
                                      setEditRecipient((p) => (p ? { ...p, position: e.target.value } : null))
                                    }
                                    className="w-full px-2 py-1 text-xs border border-gray-200 rounded"
                                  />
                                ) : (
                                  <span className="text-[11px] text-gray-500">
                                    {row.s.position && row.s.position.trim() ? row.s.position : 'Add position'}
                                  </span>
                                )}
                              </div>
                            </td>
                            {editRecipient?.type === 'signatory' && editRecipient.signatory_id === row.s.signatory_id ? (
                              <>
                                <td className="py-2 px-6">
                                  <input
                                    value={editRecipient.full_name}
                                    onChange={(e) =>
                                      setEditRecipient((p) => (p ? { ...p, full_name: e.target.value } : null))
                                    }
                                    className="w-full px-2 py-1 text-sm border border-gray-200 rounded"
                                  />
                                </td>
                                <td className="py-2 px-6">
                                  <input
                                    value={editRecipient.email}
                                    onChange={(e) =>
                                      setEditRecipient((p) => (p ? { ...p, email: e.target.value } : null))
                                    }
                                    className="w-full px-2 py-1 text-sm border border-gray-200 rounded"
                                  />
                                </td>
                                <td className="py-2 px-6 text-right">
                                  <button type="button" onClick={saveEditRecipient} className="text-[#2b88f0] text-xs font-semibold mr-2">Save</button>
                                  <button type="button" onClick={() => setEditRecipient(null)} className="text-gray-500 text-xs mr-2">Cancel</button>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="py-4 px-6 font-semibold text-sm text-gray-900">{row.s.full_name}</td>
                                <td className="py-4 px-6 text-sm text-gray-500">{row.s.email}</td>
                                <td className="py-4 px-6 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditRecipient({
                                        type: 'signatory',
                                        user_id: row.s.user_id,
                                        signatory_id: row.s.signatory_id,
                                        full_name: row.s.full_name,
                                        email: row.s.email,
                                        position: row.s.position ?? '',
                                      })
                                    }
                                    className="text-gray-500 hover:text-[#2b88f0] p-1 mr-1"
                                    title="Edit"
                                  >
                                    <Pencil size={14} />
                                  </button>
                                  {row.s.order_index !== 1 && row.s.order_index !== 2 && (
                                    <button type="button" onClick={() => deleteSignatory(row.s.signatory_id)} className="text-gray-500 hover:text-red-600 p-1" title="Delete">
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </td>
                              </>
                            )}
                          </tr>
                        )
                      );
                    })()}
                    {/* Add Signatory row */}
                    <tr className="border-b border-gray-50 bg-gray-50/50">
                      <td className="py-2 px-6">
                        <input
                          placeholder="Position / Title"
                          value={addSignatory.position}
                          onChange={(e) => setAddSignatory((p) => ({ ...p, position: e.target.value }))}
                          className="w-full px-3 py-1.5 text-sm border border-gray-200 rounded-lg"
                        />
                      </td>
                      <td className="py-2 px-6">
                        <input
                          placeholder="Name"
                          value={addSignatory.full_name}
                          onChange={(e) => setAddSignatory((p) => ({ ...p, full_name: e.target.value }))}
                          className="w-full px-3 py-1.5 text-sm border border-gray-200 rounded-lg"
                        />
                      </td>
                      <td className="py-2 px-6">
                        <input
                          placeholder="Email"
                          type="email"
                          value={addSignatory.email}
                          onChange={(e) => setAddSignatory((p) => ({ ...p, email: e.target.value }))}
                          className="w-full px-3 py-1.5 text-sm border border-gray-200 rounded-lg"
                        />
                      </td>
                      <td className="py-2 px-6 text-right">
                        <button
                          type="button"
                          onClick={addSignatorySubmit}
                          disabled={!addSignatory.email.trim() || adding}
                          className="bg-[#2b88f0] hover:bg-[#1a75d9] disabled:opacity-50 text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center ml-auto"
                        >
                          <Plus size={12} className="mr-1" /> Add Signatory
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {!recipients && selectedContract && (
                <div className="px-6 py-4 text-sm text-gray-500">
                  {recipientError ? (
                    <>
                      {recipientError}{' '}
                      <button type="button" onClick={() => fetchRecipients()} className="text-[#2b88f0] hover:underline font-medium">
                        Refresh
                      </button>
                    </>
                  ) : (
                    'Loading recipients…'
                  )}
                </div>
              )}
              {recipients && !recipients.employee && !(recipients.signatories?.length) && (
                <div className="px-6 py-3 text-sm text-gray-500">To fill the list: ensure the contract has an employee, then click <strong>Generate signatory link</strong> to add Signatory 1 & 2 (or add them manually above).</div>
              )}
            </div>

            {/* Email Message Preview */}
            <div className="bg-white rounded-xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] overflow-hidden flex flex-col">
              <div className="px-6 py-5 border-b border-gray-100">
                <h2 className="text-lg font-bold text-[#1e293b] mb-4">Email Message Preview</h2>
                <div className="flex space-x-6 border-b border-gray-100">
                  <button
                    type="button"
                    onClick={() => setEmailPreviewTab('signatory')}
                    className={`pb-3 text-sm font-semibold -mb-[1px] transition-colors ${emailPreviewTab === 'signatory' ? 'text-[#2b88f0] border-b-2 border-[#2b88f0]' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    Signatory Email
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmailPreviewTab('employee')}
                    className={`pb-3 text-sm font-semibold -mb-[1px] transition-colors ${emailPreviewTab === 'employee' ? 'text-[#2b88f0] border-b-2 border-[#2b88f0]' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    Employee Email
                  </button>
                </div>
              </div>
              
              <div className="p-6 space-y-6">
                {emailPreviewTab === 'signatory' ? (
                  <>
                    <div />
                    <div className="space-y-2">
                      <label className="block text-sm font-semibold text-gray-700">Subject Line</label>
                      <input
                        type="text"
                        value={signatorySubject}
                        onChange={(e) => setSignatorySubject(e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50 focus:border-[#2b88f0]"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-sm font-semibold text-gray-700">Message Body</label>
                      <textarea
                        rows={8}
                        value={signatoryBody}
                        onChange={(e) => setSignatoryBody(e.target.value)}
                        className="w-full px-4 py-3 border border-gray-200 rounded-lg text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#2b88f0]/50 focus:border-[#2b88f0] resize-none"
                      />
                    </div>
                    {sendResult && (
                      <div
                        className={`text-sm py-2 px-3 rounded-lg ${
                          sendResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'
                        }`}
                      >
                        {sendResult.ok
                          ? `Sent to ${sendResult.sent ?? 0} signatory/signatories.`
                          : sendResult.error}
                      </div>
                    )}
                    <div className="flex justify-end pt-2 gap-3 items-center">
                      <span className="text-xs text-gray-500">The centralized signatory preview link is automatically included in every email when you Send.</span>
                      <button
                        type="button"
                        onClick={sendSignatoryEmails}
                        disabled={!selectedContract || sendingEmails}
                        className="bg-[#2b88f0] hover:bg-[#1a75d9] disabled:opacity-50 text-white text-sm font-semibold py-2.5 px-6 rounded-lg transition-colors shadow-sm flex items-center"
                      >
                        <Send size={16} className="mr-2" />
                        {sendingEmails ? 'Sending…' : 'Send'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[10px] font-bold bg-blue-50 text-[#2b88f0] uppercase tracking-wider mb-4">
                        Recipient: {recipients?.employee ? `${recipients.employee.full_name} (${recipients.employee.email})` : 'Employee'}
                      </span>
                    </div>
                    <p className="text-sm text-gray-600 mb-4">
                      Sends the employee approval link to {recipients?.employee?.email ?? 'the contract employee'}. The link allows them to review and approve the contract.
                    </p>
                    {sendToEmployeeResult && (
                      <div
                        className={`text-sm py-2 px-3 rounded-lg mb-4 ${
                          sendToEmployeeResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'
                        }`}
                      >
                        {sendToEmployeeResult.ok ? 'Email sent to employee.' : sendToEmployeeResult.error}
                      </div>
                    )}
                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        onClick={sendToEmployeeEmail}
                        disabled={!selectedContract || sendingToEmployee || !canSendToEmployee}
                        className="bg-[#2b88f0] hover:bg-[#1a75d9] disabled:opacity-50 text-white text-sm font-semibold py-2.5 px-6 rounded-lg transition-colors shadow-sm flex items-center"
                      >
                        <Send size={16} className="mr-2" />
                        {sendingToEmployee ? 'Sending…' : 'Send to Employee'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

          </div>

          {/* Right Column */}
          <div className="space-y-6" />

        </div>

      </main>
    </div>
  );
}

function EmployeeApproval({ onViewChange, contractId }: { onViewChange: (view: ViewState) => void; contractId: string | null }) {
  const [view, setView] = useState<{
    contract: {
      title: string;
      employee_name: string;
      salary_formatted: string;
      start_date: string;
      end_date: string;
      position?: string | null;
      status: string;
      has_employee_signature?: boolean;
    };
  } | null>(null);
  const [applying, setApplying] = useState(false);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const isDrawing = React.useRef(false);
  const [pdfRefreshKey, setPdfRefreshKey] = useState(0);

  const fetchView = useCallback(async () => {
    if (!contractId) return;
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/signatory-view`));
      if (r.ok) setView(await r.json());
    } catch (_) {}
  }, [contractId]);

  useEffect(() => {
    fetchView();
  }, [fetchView]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const getPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    return { x, y };
  };

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const p = getPoint(e);
    if (!ctx || !p) return;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    isDrawing.current = true;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const p = getPoint(e);
    if (!ctx || !p) return;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const endDraw = () => {
    isDrawing.current = false;
  };

  const applySignature = async () => {
    if (!contractId || applying) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const data = canvas.toDataURL('image/png');
    if (!data || data.length < 100) return;
    setApplying(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/employee-signature`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signature_data: data }),
      });
      if (r.ok) {
        clearCanvas();
        fetchView();
        setPdfRefreshKey((k) => k + 1);
      }
    } catch (_) {}
    setApplying(false);
  };

  const approveContract = async () => {
    if (!contractId || approving) return;
    setApproving(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/employee-approve`), { method: 'PATCH' });
      if (r.ok) {
        fetchView();
        setPdfRefreshKey((k) => k + 1);
      }
    } catch (_) {}
    setApproving(false);
  };

  const rejectContract = async () => {
    if (!contractId || rejecting) return;
    setRejecting(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/employee-reject`), { method: 'PATCH' });
      if (r.ok) {
        fetchView();
        setPdfRefreshKey((k) => k + 1);
      }
    } catch (_) {}
    setRejecting(false);
  };

  if (!contractId) {
    return (
      <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
        <Navbar currentView="dashboard" onViewChange={onViewChange} />
        <main className="flex-1 p-8 max-w-7xl mx-auto w-full flex items-center justify-center text-gray-500">
          No contract specified. Open the link from your email to review and sign.
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
      <Navbar currentView="contractManagement" onViewChange={onViewChange} />

      <main className="flex-1 p-8 max-w-7xl mx-auto w-full">
        <div className="flex items-center text-sm text-gray-500 mb-6">
          <button onClick={() => onViewChange('contractManagement')} className="hover:text-gray-900">Contract Management</button>
          <ChevronRight size={14} className="mx-2" />
          <span className="font-semibold text-gray-900">Employee Approval</span>
        </div>

        <div className="flex justify-between items-start mb-8">
          <div>
            <h1 className="text-[32px] font-bold text-[#1e293b] tracking-tight mb-2">Employee Approval &amp; Finalization</h1>
            <p className="text-gray-500">
              {view ? view.contract.title : 'Loading…'}
            </p>
          </div>
          <a
            href={resolveContractPdfUrl(`/api/contracts/${contractId}/pdf`) ?? '#'}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-sm font-bold py-2.5 px-4 rounded-lg transition-colors shadow-sm flex items-center"
          >
            <Download size={16} className="mr-2" /> Download Draft
          </a>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-8">
            <div className="bg-[#eef2f6] rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col h-[800px]">
              <div className="flex-1 p-4 flex items-center justify-center">
                <iframe
                  key={pdfRefreshKey}
                  title="Contract PDF"
                  src={resolveContractPdfUrl(`/api/contracts/${contractId}/pdf?v=${pdfRefreshKey}`) ?? undefined}
                  className="w-full h-full max-w-4xl bg-white shadow-sm border border-gray-200 rounded"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-6">
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 space-y-6">
              {view?.contract?.status === 'approved' ? (
                <div className="text-center py-6">
                  <CheckCircle size={48} className="mx-auto text-emerald-500 mb-4" />
                  <p className="text-lg font-bold text-gray-900">You have approved this contract.</p>
                  <p className="text-sm text-gray-500 mt-2">
                    Your approval has been recorded and the contract appears under Renewed Contracts.
                  </p>
                </div>
              ) : view?.contract?.status === 'employee_rejected' ? (
                <div className="text-center py-6">
                  <XCircle size={48} className="mx-auto text-red-500 mb-4" />
                  <p className="text-lg font-bold text-gray-900">You have rejected this contract.</p>
                  <p className="text-sm text-gray-500 mt-2">Your rejection has been recorded.</p>
                </div>
              ) : (
                <>
                  <div className="flex items-center space-x-2 mb-4">
                    <PenTool size={20} className="text-[#2b88f0]" />
                    <h2 className="text-lg font-bold text-[#1e293b]">Digital Signature</h2>
                  </div>
                  <div
                    className="border-2 border-dashed border-gray-200 rounded-xl h-32 bg-gray-50 mb-4 relative overflow-hidden"
                    onMouseDown={startDraw}
                    onMouseMove={draw}
                    onMouseUp={endDraw}
                    onMouseLeave={endDraw}
                  >
                    <canvas
                      ref={canvasRef}
                      width={400}
                      height={120}
                      className="absolute inset-0 w-full h-full cursor-crosshair"
                      style={{ touchAction: 'none' }}
                    />
                    <span className="absolute bottom-2 left-2 text-xs text-gray-400">
                      Draw your signature with the mouse
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={clearCanvas}
                      className="flex-1 min-w-[100px] bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-sm font-bold py-2.5 rounded-lg"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={applySignature}
                      disabled={applying || !!view?.contract?.has_employee_signature}
                      className="flex-1 min-w-[100px] bg-white border border-[#2b88f0] text-[#2b88f0] hover:bg-[#eef6fd] disabled:opacity-50 text-sm font-bold py-2.5 rounded-lg flex items-center justify-center"
                    >
                      <PenTool size={16} className="mr-2" />
                      {applying ? 'Applying…' : 'Apply Signature'}
                    </button>
                    <button
                      type="button"
                      onClick={approveContract}
                      disabled={approving || !view?.contract?.has_employee_signature}
                      className="flex-1 min-w-[100px] bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-700 text-sm font-bold py-2.5 rounded-lg"
                    >
                      {approving ? 'Approving…' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      onClick={rejectContract}
                      disabled={rejecting}
                      className="flex-1 min-w-[100px] bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 text-sm font-bold py-2.5 rounded-lg"
                    >
                      {rejecting ? 'Rejecting…' : 'Reject'}
                    </button>
                  </div>
                  <div className="bg-gray-50 rounded-lg p-4 border border-gray-100 flex items-start space-x-3 mt-2">
                    <Info size={16} className="text-gray-400 shrink-0 mt-0.5" />
                    <p className="text-[11px] text-gray-500 leading-relaxed">
                      Draw your signature, click Apply Signature to paste it on the contract, then click Approve to finalize.
                      Or click Reject to decline. This action will be logged.
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

      </main>

      {/* Footer */}
      <footer className="border-t border-gray-200 bg-[#f8fafc] py-6 px-8 mt-auto">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center text-xs text-gray-500">
          <div className="mb-4 sm:mb-0">
            © 2024 SprintHR. All rights reserved.
          </div>
          <div className="flex space-x-6">
            <a href="#" className="hover:text-gray-900 transition-colors">Privacy Policy</a>
            <a href="#" className="hover:text-gray-900 transition-colors">Terms of Service</a>
            <a href="#" className="hover:text-gray-900 transition-colors">Support Center</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function SignatoryApproval({
  onViewChange,
  contractId,
  signatoryEmail,
}: {
  onViewChange: (view: ViewState) => void;
  contractId: string | null;
  signatoryEmail?: string | null;
}) {
  const [view, setView] = useState<{
    contract: { id: string; title: string; employee_name: string; salary_formatted: string; start_date: string; end_date: string };
    signatories: { signatory_id: string; signatory_name: string; signatory_email?: string | null; status: string; decided_at: string | null; signature: { signature_data: string; signed_at: string } | null }[];
    allSigned: boolean;
  } | null>(null);
  const [currentSignatoryId, setCurrentSignatoryId] = useState<string | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [applying, setApplying] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [pdfRefreshKey, setPdfRefreshKey] = useState(0);

  const fetchView = useCallback(async () => {
    if (!contractId) return;
    try {
      const query = signatoryEmail
        ? `?email=${encodeURIComponent(signatoryEmail)}`
        : '';
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/signatory-view${query}`));
      if (r.ok) setView(await r.json());
    } catch (_) {}
  }, [contractId, signatoryEmail]);

  useEffect(() => {
    fetchView();
    if (!contractId) return;
    const t = setInterval(fetchView, 3000);
    return () => clearInterval(t);
  }, [contractId, fetchView]);

  // Auto-select signatory from email in link (when they open from their email); otherwise default to first.
  useEffect(() => {
    if (!view?.signatories?.length) return;
    const emailNorm = signatoryEmail?.trim().toLowerCase();
    if (emailNorm) {
      const match = view.signatories.find(
        (s) => (s.signatory_email ?? '').toLowerCase() === emailNorm
      );
      if (match) {
        setCurrentSignatoryId(match.signatory_id);
        return;
      }
    }
    if (!currentSignatoryId) setCurrentSignatoryId(view.signatories[0].signatory_id);
  }, [view, signatoryEmail, currentSignatoryId]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const decideForCurrent = async (decision: 'approved' | 'rejected') => {
    if (!contractId || !currentSignatoryId || deciding) return;
    setDeciding(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/signatories/${currentSignatoryId}/decision`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      if (r.ok) {
        fetchView();
        // Refresh PDF so newly approved signatures become visible to other viewers.
        setPdfRefreshKey((k) => k + 1);
      }
    } catch (_) {}
    setDeciding(false);
  };

  const applySignature = async () => {
    if (!contractId || !currentSignatoryId || applying) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const data = canvas.toDataURL('image/png');
    if (!data || data.length < 100) return;
    setApplying(true);
    try {
      const r = await fetch(toApiUrl(`/api/contracts/${contractId}/signatures`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signatory_id: currentSignatoryId, signature_data: data }),
      });
      if (r.ok) {
        clearCanvas();
        fetchView();
        // Force the contract PDF to reload so the pasted signature appears immediately.
        setPdfRefreshKey((k) => k + 1);
      }
    } catch (_) {}
    setApplying(false);
  };

  const isDrawing = React.useRef(false);
  const getPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    return { x, y };
  };
  const startDraw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const p = getPoint(e);
    if (!ctx || !p) return;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    isDrawing.current = true;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const p = getPoint(e);
    if (!ctx || !p) return;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const endDraw = () => { isDrawing.current = false; };

  const currentSignatory =
    view?.signatories.find((s) => s.signatory_id === currentSignatoryId) ?? null;
  const currentHasSignature = !!currentSignatory?.signature?.signature_data;
  const currentIsFinal =
    currentSignatory && (currentSignatory.status === 'approved' || currentSignatory.status === 'rejected');

  if (!contractId) {
    return (
      <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
        <Navbar currentView="contractManagement" onViewChange={onViewChange} />
        <main className="flex-1 p-8 max-w-7xl mx-auto w-full flex items-center justify-center text-gray-500">
          No contract specified. Open the link from your email to review and sign.
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans flex flex-col">
      <Navbar currentView="contractManagement" onViewChange={onViewChange} />

      <main className="flex-1 p-8 max-w-7xl mx-auto w-full">
        <div className="flex items-center text-sm text-gray-500 mb-6">
          <button onClick={() => onViewChange('contractManagement')} className="hover:text-gray-900">Contract Management</button>
          <ChevronRight size={14} className="mx-2" />
          <span className="font-semibold text-gray-900">Signatory Approval</span>
        </div>

        <div className="flex justify-between items-start mb-8">
          <div>
            <h1 className="text-[32px] font-bold text-[#1e293b] tracking-tight mb-2">Signatory Approval & Finalization</h1>
            <p className="text-gray-500">{view ? view.contract.title : 'Loading…'}</p>
          </div>
          <a
            href={
              view
                ? resolveContractPdfUrl(
                    signatoryEmail
                      ? `/api/contracts/${contractId}/pdf?email=${encodeURIComponent(
                          signatoryEmail,
                        )}`
                      : `/api/contracts/${contractId}/pdf`,
                  ) ?? '#'
                : '#'
            }
            target="_blank"
            rel="noopener noreferrer"
            className="bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-sm font-bold py-2.5 px-4 rounded-lg transition-colors shadow-sm flex items-center"
          >
            <Download size={16} className="mr-2" /> Download Draft
          </a>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-8">
            <div className="bg-[#eef2f6] rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col h-[800px]">
              <div className="flex-1 p-4 flex items-center justify-center">
                <iframe
                  title="Contract PDF"
                  key={pdfRefreshKey}
                  src={
                    resolveContractPdfUrl(
                      signatoryEmail
                        ? `/api/contracts/${contractId}/pdf?email=${encodeURIComponent(
                            signatoryEmail,
                          )}&v=${pdfRefreshKey}`
                        : `/api/contracts/${contractId}/pdf?v=${pdfRefreshKey}`,
                    ) ?? undefined
                  }
                  className="w-full h-full max-w-4xl bg-white shadow-sm border border-gray-200 rounded"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-6">
            {view && (
              <>
                <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
                  <div className="flex items-center space-x-2 mb-6">
                    <CheckCircle size={20} className="text-[#2b88f0]" />
                    <h2 className="text-lg font-bold text-[#1e293b]">Signature Status</h2>
                  </div>
                  <div className="space-y-4">
                    {view.signatories.map((s) => {
                      const hasSignature = !!s.signature;
                      const isApproved = s.status === 'approved';
                      const isRejected = s.status === 'rejected';
                      const statusLabel = !hasSignature
                        ? s.status === 'rejected'
                          ? 'Rejected'
                          : 'Pending'
                        : isApproved
                        ? `Approved ${s.signature?.signed_at ?? ''}`.trim()
                        : isRejected
                        ? 'Rejected'
                        : 'Signed (awaiting approval)';
                      return (
                        <div key={s.signatory_id} className="flex items-start space-x-4">
                          <div
                            className={`rounded-full p-1.5 mt-0.5 ${
                              isRejected
                                ? 'bg-red-100 text-red-500'
                                : isApproved
                                ? 'bg-emerald-100 text-emerald-500'
                                : hasSignature
                                ? 'bg-yellow-100 text-yellow-500'
                                : 'bg-blue-50 text-[#2b88f0]'
                            }`}
                          >
                            {isRejected ? <XCircle size={14} /> : hasSignature ? <CheckCircle size={14} /> : <Clock size={14} />}
                          </div>
                          <div>
                            <div className="text-sm font-bold text-gray-900">{s.signatory_name}</div>
                            <div className={`text-[11px] ${isRejected ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{statusLabel}</div>
                            {s.signature?.signature_data && (
                              <img
                                src={s.signature.signature_data}
                                alt="Signature"
                                className={`mt-1 h-8 object-contain ${
                                  isRejected ? 'border border-red-400 rounded-sm' : ''
                                }`}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
                  <div className="flex items-center space-x-2 mb-4">
                    <PenTool size={20} className="text-[#2b88f0]" />
                    <h2 className="text-lg font-bold text-[#1e293b]">Digital Signature</h2>
                  </div>
                  {signatoryEmail?.trim() && view.signatories.some(
                    (s) => (s.signatory_email ?? '').toLowerCase() === signatoryEmail.trim().toLowerCase()
                  ) ? (
                    <p className="text-sm font-semibold text-gray-700 mb-4">
                      Signing as: {view.signatories.find((s) => s.signatory_id === currentSignatoryId)?.signatory_name ?? '—'}
                    </p>
                  ) : (
                    <>
                      <label className="block text-xs font-semibold text-gray-500 mb-2">Sign as</label>
                      <select
                        value={currentSignatoryId ?? ''}
                        onChange={(e) => setCurrentSignatoryId(e.target.value || null)}
                        className="w-full mb-4 px-3 py-2 border border-gray-200 rounded-lg text-sm"
                      >
                        {view.signatories.map((s) => (
                          <option key={s.signatory_id} value={s.signatory_id}>
                            {s.signatory_name} {s.signature ? '(signed)' : ''}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <div
                    className="border-2 border-dashed border-gray-200 rounded-xl h-32 bg-gray-50 mb-4 relative overflow-hidden"
                    onMouseDown={startDraw}
                    onMouseMove={draw}
                    onMouseUp={endDraw}
                    onMouseLeave={endDraw}
                  >
                    <canvas
                      ref={canvasRef}
                      width={400}
                      height={120}
                      className="absolute inset-0 w-full h-full cursor-crosshair"
                      style={{ touchAction: 'none' }}
                    />
                    <span className="absolute bottom-2 left-2 text-xs text-gray-400">Draw with mouse</span>
                  </div>
                  <div className="flex space-x-3">
                    <button
                      onClick={clearCanvas}
                      className="flex-1 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-sm font-bold py-2.5 rounded-lg"
                    >
                      Clear
                    </button>
                    <button
                      onClick={applySignature}
                      disabled={applying || !currentSignatoryId || currentIsFinal || currentHasSignature}
                      className="flex-1 bg-[#f0f7ff] hover:bg-[#e0f2fe] disabled:opacity-50 text-[#2b88f0] text-sm font-bold py-2.5 rounded-lg"
                    >
                      {applying ? 'Applying…' : 'Apply Signature'}
                    </button>
                  </div>
                  <div className="flex space-x-3 mt-3">
                    <button
                      type="button"
                      onClick={() => decideForCurrent('approved')}
                      disabled={deciding || !currentSignatoryId || currentIsFinal || !currentHasSignature}
                      className="flex-1 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-700 text-sm font-bold py-2.5 rounded-lg"
                    >
                      {deciding ? 'Saving…' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => decideForCurrent('rejected')}
                      disabled={deciding || !currentSignatoryId || currentIsFinal || !currentHasSignature}
                      className="flex-1 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 text-sm font-bold py-2.5 rounded-lg"
                    >
                      {deciding ? 'Saving…' : 'Reject'}
                    </button>
                  </div>
                  {currentIsFinal && (
                    <p className="mt-3 text-xs font-semibold text-gray-500">
                      You have {currentSignatory?.status === 'approved' ? 'approved' : 'rejected'} this
                      contract. To sign again, a new email link must be sent by HR.
                    </p>
                  )}
                </div>
              </>
            )}
            {!view && <div className="text-sm text-gray-500 py-8">Loading contract…</div>}
          </div>
        </div>
      </main>
    </div>
  );
}
