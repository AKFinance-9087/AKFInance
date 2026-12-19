import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Phone,
  MapPin,
  IndianRupee,
  CheckCircle2,
  FileText,
  Download,
  Eye,
  Loader2,
  RefreshCw,
  X
} from 'lucide-react';
import { pdf } from '@react-pdf/renderer';
import { CustomerStatementPDF } from './CustomerStatementPDF';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const isLoanCompleted = (customer) =>
  customer.loanStatus === 'Completed' ||
  customer.loanStatus === 'Closed' ||
  (Number(customer.loanAmount) > 0 && Number(customer.remainingBalance) <= 0);

export function CompletedCustomers() {
  const navigate = useNavigate();
  const [customers, setCustomers] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [reloanCustomer, setReloanCustomer] = useState(null);
  const [isSubmittingReloan, setIsSubmittingReloan] = useState(false);
  const [reloanForm, setReloanForm] = useState({
    principalAmount: '',
    interestRate: '10',
    interestType: 'Monthly',
    repaymentType: 'Monthly',
    loanGivenDate: '',
  });

  const getLocalDatetime = () => {
    const now = new Date();
    const tzOffset = now.getTimezoneOffset() * 60000;
    return new Date(Date.now() - tzOffset).toISOString().slice(0, 16);
  };

  const openReloanModal = (customer) => {
    setError('');
    setReloanCustomer(customer);
    setReloanForm({
      principalAmount: String(customer.loanAmount || ''),
      interestRate: String(customer.interestRate ?? 10),
      interestType: customer.interestType || 'Monthly',
      repaymentType: customer.repaymentType && customer.repaymentType !== 'N/A' ? customer.repaymentType : 'Monthly',
      loanGivenDate: getLocalDatetime(),
    });
  };

  const handleReloanSubmit = async (e) => {
    e.preventDefault();
    if (!reloanCustomer || isSubmittingReloan) return;
    setError('');
    setIsSubmittingReloan(true);
    try {
      const response = await fetch(`${API_URL}/loans`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: reloanCustomer.id,
          principalAmount: Number(reloanForm.principalAmount) || 0,
          interestRate: Number(reloanForm.interestRate),
          interestType: reloanForm.interestType,
          repaymentType: reloanForm.repaymentType,
          loanGivenDate: reloanForm.loanGivenDate,
        }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to activate new loan');
      }
      const activatedName = reloanCustomer.name;
      setCustomers((prev) => prev.filter((c) => c.id !== reloanCustomer.id));
      setReloanCustomer(null);
      setSuccessMsg(`${activatedName} moved to Current / Active Loans with the new loan details!`);
    } catch (err) {
      setError(err.message || 'Failed to update loan');
    } finally {
      setIsSubmittingReloan(false);
    }
  };

  useEffect(() => {
    const loadCustomers = async () => {
      try {
        const response = await fetch(`${API_URL}/customers`);
        if (!response.ok) throw new Error('Unable to load completed customers');
        const data = await response.json();
        setCustomers(data.filter(isLoanCompleted));
      } catch (err) {
        setError(err.message);
      } finally {
        setIsLoading(false);
      }
    };
    loadCustomers();
  }, []);

  const handleDownloadReport = async (customer) => {
    setDownloadingId(customer.id);
    try {
      const response = await fetch(`${API_URL}/customers/${customer.id}`);
      if (!response.ok) throw new Error('Unable to load customer statement');
      const profile = await response.json();
      const blob = await pdf(<CustomerStatementPDF customer={profile} />).toBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${customer.name.replace(/\s+/g, '_')}_Statement.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || 'Failed to download customer report');
    } finally {
      setDownloadingId(null);
    }
  };

  const filtered = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.phone.includes(searchTerm)
  );

  const getLoanDateLabel = (customer) =>
    customer.loanGivenDate
      ? `Given on ${new Date(customer.loanGivenDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`
      : 'Closed';

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
              Completed Loans
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
              {customers.length} Closed
            </span>
          </div>
          <p className="text-slate-500 dark:text-slate-400 mt-1 text-sm">
            Customers whose loans are fully settled, with full payment history &amp; PDF reports.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3.5 top-2.5 text-slate-400" size={18} />
          <input
            type="text"
            placeholder="Search completed customers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none shadow-sm"
          />
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} />
            <span>{successMsg}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => navigate('/customers')}
              className="text-xs font-semibold underline hover:no-underline"
            >
              View in Customers
            </button>
            <button onClick={() => setSuccessMsg('')} className="opacity-70 hover:opacity-100">
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Desktop Table */}
      <div className="glass-card overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-700/50 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/50 dark:bg-slate-800/30">
                <th className="px-6 py-4">Customer</th>
                <th className="px-6 py-4">Location / Contact</th>
                <th className="px-6 py-4">Loan Amount (₹)</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4 text-right">Customer Report</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan="5" className="px-6 py-12 text-center text-slate-500">
                    Loading completed customers...
                  </td>
                </tr>
              ) : filtered.map((customer) => (
                <tr
                  key={customer.id}
                  className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-emerald-100 to-emerald-200 dark:from-emerald-600/40 dark:to-emerald-700/40 flex items-center justify-center text-emerald-700 dark:text-emerald-300 font-bold shadow-inner shrink-0">
                        {customer.photoUrl ? (
                          <img src={customer.photoUrl} alt={customer.name} className="w-full h-full object-cover" />
                        ) : (
                          customer.name.charAt(0).toUpperCase()
                        )}
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{customer.name}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{customer.id}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Phone size={13} className="text-slate-400" /> {customer.phone}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                      <MapPin size={13} className="text-slate-400" /> {customer.location}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center">
                      <IndianRupee size={14} className="mr-0.5 text-slate-400" />
                      {Number(customer.loanAmount).toLocaleString('en-IN')}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {customer.repaymentType} • {getLoanDateLabel(customer)}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                      <CheckCircle2 size={13} />
                      Completed (₹0 Bal)
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => openReloanModal(customer)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-900/30 dark:text-amber-300 dark:hover:bg-amber-900/50 transition-colors"
                      >
                        <RefreshCw size={14} /> New Loan / Update
                      </button>
                      <button
                        onClick={() => navigate(`/customers/${customer.id}`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 dark:hover:bg-blue-900/50 transition-colors"
                      >
                        <Eye size={14} /> View Report
                      </button>
                      <button
                        onClick={() => handleDownloadReport(customer)}
                        disabled={downloadingId === customer.id}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-300 dark:hover:bg-emerald-900/50 transition-colors disabled:opacity-60"
                      >
                        {downloadingId === customer.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Download size={14} />
                        )}
                        PDF
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!isLoading && filtered.length === 0 && (
                <tr>
                  <td colSpan="5" className="px-6 py-12 text-center text-slate-500">
                    <FileText size={32} className="mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                    No completed loans found yet. When a customer&apos;s remaining balance reaches ₹0, they will move here automatically.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="block md:hidden divide-y divide-slate-100 dark:divide-slate-700/50">
          {isLoading ? (
            <div className="p-8 text-center text-slate-500">Loading completed customers...</div>
          ) : filtered.map((customer) => (
            <div key={customer.id} className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-emerald-100 to-emerald-200 dark:from-emerald-600/40 dark:to-emerald-700/40 flex items-center justify-center text-emerald-700 dark:text-emerald-300 font-bold shrink-0">
                    {customer.photoUrl ? (
                      <img src={customer.photoUrl} alt={customer.name} className="w-full h-full object-cover" />
                    ) : (
                      customer.name.charAt(0).toUpperCase()
                    )}
                  </div>
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">{customer.name}</div>
                    <div className="text-xs text-slate-500">{customer.phone} • {customer.location}</div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                  <CheckCircle2 size={11} /> Completed
                </span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-500">Loan: ₹{Number(customer.loanAmount).toLocaleString('en-IN')} ({customer.repaymentType})</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => openReloanModal(customer)}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                  >
                    New Loan
                  </button>
                  <button
                    onClick={() => navigate(`/customers/${customer.id}`)}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300"
                  >
                    Report
                  </button>
                  <button
                    onClick={() => handleDownloadReport(customer)}
                    disabled={downloadingId === customer.id}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                  >
                    {downloadingId === customer.id ? '...' : 'PDF'}
                  </button>
                </div>
              </div>
            </div>
          ))}
          {!isLoading && filtered.length === 0 && (
            <div className="p-8 text-center text-slate-500 text-sm">
              No completed loans found yet.
            </div>
          )}
        </div>
      </div>

      {/* Re-Loan / Update Modal */}
      {reloanCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  New Loan / Update Customer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {reloanCustomer.name} • {reloanCustomer.phone}
                </p>
              </div>
              <button
                onClick={() => setReloanCustomer(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleReloanSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  New Loan Amount (₹) *
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  value={reloanForm.principalAmount}
                  onChange={(e) => setReloanForm({ ...reloanForm, principalAmount: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Interest Rate (%) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.1"
                    value={reloanForm.interestRate}
                    onChange={(e) => setReloanForm({ ...reloanForm, interestRate: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Interest Type
                  </label>
                  <select
                    value={reloanForm.interestType}
                    onChange={(e) => setReloanForm({ ...reloanForm, interestType: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  >
                    <option value="Monthly">Monthly</option>
                    <option value="Weekly">Weekly</option>
                    <option value="Daily">Daily</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Repayment Schedule
                  </label>
                  <select
                    value={reloanForm.repaymentType}
                    onChange={(e) => setReloanForm({ ...reloanForm, repaymentType: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  >
                    <option value="Monthly">Monthly</option>
                    <option value="Weekly">Weekly</option>
                    <option value="Daily">Daily</option>
                    <option value="10 Days">10 Days</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Loan Given Date
                  </label>
                  <input
                    type="datetime-local"
                    value={reloanForm.loanGivenDate}
                    onChange={(e) => setReloanForm({ ...reloanForm, loanGivenDate: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-xs focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setReloanCustomer(null)}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReloan}
                  className="px-5 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50 flex items-center gap-2"
                >
                  {isSubmittingReloan && <Loader2 size={15} className="animate-spin" />}
                  Activate Loan
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
}
