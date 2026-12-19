import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Calculator,
  IndianRupee,
  Calendar,
  CheckCircle2,
  FileText,
  Search,
  Clock,
  TrendingDown,
  AlertCircle,
  RefreshCw,
  History,
  Wallet,
  BadgePercent,
  X,
  MessageCircle,
} from 'lucide-react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { useLanguage } from '../../context/LanguageContext';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const cn = (...inputs) => twMerge(clsx(inputs));

// ── Toast Notification ────────────────────────────────────────────────────────
function Toast({ message, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 3500);
    return () => clearTimeout(t);
  }, [onClose]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 50, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 20, scale: 0.95 }}
      className={cn(
        'fixed bottom-6 right-6 z-50 flex items-center gap-3 px-5 py-4 rounded-2xl shadow-2xl max-w-sm',
        type === 'success'
          ? 'bg-emerald-600 text-white'
          : 'bg-red-600 text-white'
      )}
    >
      {type === 'success' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
      <p className="text-sm font-medium">{message}</p>
      <button onClick={onClose} className="ml-2 opacity-70 hover:opacity-100">
        <X size={16} />
      </button>
    </motion.div>
  );
}

// ── Stat Card ─────────────────────────────────────────────────────────────────
function StatCard({ label, value, icon: Icon, color }) {
  return (
    <div className={cn('glass-card p-4 flex items-center gap-4 border-l-4', color)}>
      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800 shadow-sm">
        <Icon size={20} className="text-slate-600 dark:text-slate-300" />
      </div>
      <div>
        <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
        <p className="font-bold text-slate-900 dark:text-white text-lg leading-tight">{value}</p>
      </div>
    </div>
  );
}

export function Collections() {
  const { t } = useLanguage();
  const [loans, setLoans] = useState([]);
  const [recentPayments, setRecentPayments] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [toast, setToast] = useState(null);

  // Form state
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentType, setPaymentType] = useState('Interest Only');
  const getLocalDatetime = () => {
    const now = new Date();
    const tzOffset = now.getTimezoneOffset() * 60000;
    return new Date(Date.now() - tzOffset).toISOString().slice(0, 16);
  };
  const [paymentDate, setPaymentDate] = useState(getLocalDatetime());
  const [selectedDueDates, setSelectedDueDates] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('All');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [successReceipt, setSuccessReceipt] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
  };

  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    setFetchError('');
    try {
      const [loansRes, paymentsRes] = await Promise.all([
        fetch(`${API_URL}/loans`),
        fetch(`${API_URL}/payments`),
      ]);
      if (!loansRes.ok) throw new Error('Failed to fetch loans');
      if (!paymentsRes.ok) throw new Error('Failed to fetch payments');

      const loansData = await loansRes.json();
      const paymentsData = await paymentsRes.json();

      const mappedLoans = loansData.map((loan) => ({
        id: loan.id,
        customerId: loan.customerId,
        customerName: loan.customer?.name || 'Unknown',
        customerPhone: loan.customer?.phone || '',
        principalAmount: loan.principalAmount,
        interestType: loan.interestType || 'Monthly',
        interestRate: Number(loan.interestRate) || 0,
        remainingPrincipal: loan.remainingPrincipal,
        interestDue: Number(loan.interestDue) || 0,
        holdAmount: Number(loan.holdAmount) || 0,
        nextDueDate: loan.nextDueDate,
        repaymentType: loan.repaymentType,
        loanGivenDate: loan.loanGivenDate,
        status: loan.status,
        payments: loan.payments || [],
      }));

      setLoans(mappedLoans);
      setRecentPayments(paymentsData);
    } catch (err) {
      setFetchError(err.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const selectedLoan = loans.find((loan) => loan.id === selectedLoanId) || null;

  // ── Helper to advance periods ───────────────────────────────────────────────
  const addPeriods = (baseDate, count, repaymentType) => {
    if (!baseDate) return new Date();
    const d = new Date(baseDate);
    const n = Number(count) || 0;
    if (repaymentType === 'Weekly') d.setDate(d.getDate() + (n * 7));
    else if (repaymentType === '10 Days') d.setDate(d.getDate() + (n * 10));
    else if (repaymentType === 'Daily') d.setDate(d.getDate() + n);
    else d.setMonth(d.getMonth() + n);
    return d;
  };

  // ── Pending Payment Calculation based on nextDueDate ─────────────────────────
  const calculatePending = (loan) => {
    if (!loan?.loanGivenDate) return { count: 0, label: loan?.status || 'Active', isPending: false };
    if (loan.status === 'Completed' || loan.status === 'Closed') return { count: 0, label: loan.status, isPending: false };

    let periodLabel = 'Month(s)';
    let periodDays = 30;
    if (loan.repaymentType === 'Daily') { periodLabel = 'Day(s)'; periodDays = 1; }
    else if (loan.repaymentType === 'Weekly') { periodLabel = 'Week(s)'; periodDays = 7; }
    else if (loan.repaymentType === '10 Days') { periodLabel = 'Period(s)'; periodDays = 10; }

    const dueDate = loan.nextDueDate ? new Date(loan.nextDueDate) : addPeriods(loan.loanGivenDate, 1, loan.repaymentType);
    const now = new Date();
    const dueDateMidnight = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());
    const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const diffTime = nowMidnight.getTime() - dueDateMidnight.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      return { count: 0, label: 'Due Today', isPending: false, isDueToday: true, nextDueDate: dueDate };
    } else if (diffDays > 0) {
      const pendingCount = Math.floor((diffDays - 1) / periodDays) + 1;
      return { count: pendingCount, label: `${pendingCount} ${periodLabel} Pending`, isPending: true, isDueToday: false, nextDueDate: dueDate };
    } else {
      const advanceDays = Math.abs(diffDays);
      const advanceCount = Math.max(0, Math.floor(advanceDays / periodDays) - 1);
      if (advanceCount >= 1) {
        return { count: advanceCount, label: `${advanceCount} ${periodLabel} Advance`, isPending: false, isAdvance: true, nextDueDate: dueDate };
      }
      return { count: 0, label: 'On Track', isPending: false, isAdvance: false, nextDueDate: dueDate };
    }
  };

  // ── 10% Rule (100 Days for Daily / 10 Weeks for Weekly) & Hold Auto-Calc ─────
  const numPaymentAmount = parseFloat(paymentAmount) || 0;
  const effectiveCycleRate = selectedLoan?.repaymentType === 'Daily'
    ? 1
    : selectedLoan?.repaymentType === 'Weekly'
      ? 10
      : (selectedLoan?.interestRate || 10);
  const periodicInterest = selectedLoan
    ? (selectedLoan.repaymentType === 'Weekly'
        ? Math.round(selectedLoan.principalAmount / 10)
        : selectedLoan.repaymentType === 'Daily'
          ? (Math.round(selectedLoan.principalAmount / 100) || 50)
          : Math.round((selectedLoan.remainingPrincipal * effectiveCycleRate) / 100))
    : 0;
  const installmentUnit = selectedLoan
    ? (selectedLoan.repaymentType === 'Weekly'
        ? (Math.round(selectedLoan.principalAmount / 10) || 500)
        : selectedLoan.repaymentType === 'Daily'
          ? (Math.round(selectedLoan.principalAmount / 100) || 50)
          : (Math.round((selectedLoan.principalAmount * effectiveCycleRate) / 100) || 500))
    : 500;
  const existingHold = selectedLoan ? (Number(selectedLoan.holdAmount) || 0) : 0;

  let calculatedInterest = 0;
  let calculatedPrincipal = 0;
  let newRemainingPrincipal = selectedLoan?.remainingPrincipal || 0;
  let totalAmountReceived = numPaymentAmount;
  let cyclesCovered = 0;
  let newHoldAmount = existingHold;

  const currentDueDate = selectedLoan?.nextDueDate 
    ? new Date(selectedLoan.nextDueDate) 
    : (selectedLoan ? addPeriods(selectedLoan.loanGivenDate, 1, selectedLoan.repaymentType) : new Date());
  let projectedNextDueDate = new Date(currentDueDate);

  if (selectedLoan) {
    if (paymentType === 'Interest Only') {
      const totalPool = numPaymentAmount + existingHold;
      const cycleUnit = periodicInterest > 0 ? periodicInterest : installmentUnit;
      cyclesCovered = cycleUnit > 0 ? Math.floor(totalPool / cycleUnit) : 0;
      newHoldAmount = cycleUnit > 0 ? (totalPool % cycleUnit) : totalPool;
      calculatedInterest = numPaymentAmount >= cycleUnit ? numPaymentAmount : 0;
      calculatedPrincipal = 0;
      if (cyclesCovered > 0) {
        projectedNextDueDate = addPeriods(currentDueDate, cyclesCovered, selectedLoan.repaymentType);
      }
    } else {
      // Principal Only: clears queue cycles in order exactly like regular installments
      const totalPool = numPaymentAmount + existingHold;
      cyclesCovered = installmentUnit > 0 ? Math.floor(totalPool / installmentUnit) : 0;
      newHoldAmount = installmentUnit > 0 ? (totalPool % installmentUnit) : totalPool;
      calculatedInterest = 0;
      calculatedPrincipal = numPaymentAmount;
      newRemainingPrincipal = Math.max(0, selectedLoan.remainingPrincipal - calculatedPrincipal);
      if (cyclesCovered > 0) {
        projectedNextDueDate = addPeriods(currentDueDate, cyclesCovered, selectedLoan.repaymentType);
      }
    }
  }

  // ── Submit Payment ───────────────────────────────────────────────────────────
  const handleConfirmPayment = async () => {
    if (!selectedLoan || totalAmountReceived <= 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const response = await fetch(`${API_URL}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loanId: selectedLoan.id,
          customerId: selectedLoan.customerId,
          amount: totalAmountReceived,
          principalPaid: calculatedPrincipal,
          interestPaid: calculatedInterest,
          paymentType,
          paymentDate,
        }),
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Payment failed');
      }

      const result = await response.json();

      // Refresh all data from server
      await fetchAll();
      
      setSuccessReceipt({
        customerName: selectedLoan.customerName,
        customerPhone: selectedLoan.customerPhone,
        amount: totalAmountReceived,
        principalPaid: calculatedPrincipal,
        interestPaid: calculatedInterest,
        remainingPrincipal: result.updatedLoan?.remainingPrincipal ?? newRemainingPrincipal,
        date: paymentDate,
        type: paymentType,
        cyclesCovered: result.cyclesCovered !== undefined ? result.cyclesCovered : cyclesCovered,
        periodicInterest: result.installmentUnit || (paymentType === 'Principal Only' ? installmentUnit : periodicInterest),
        repaymentType: selectedLoan.repaymentType,
        newHoldAmount: result.holdAmount !== undefined ? result.holdAmount : newHoldAmount,
        nextDueDate: result.nextDueDate || projectedNextDueDate
      });
      
      setPaymentAmount('');
      setSelectedDueDates([]);
      showToast(`₹${totalAmountReceived.toLocaleString()} payment confirmed for ${selectedLoan.customerName}!`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const pendingStatus = selectedLoan ? calculatePending(selectedLoan) : null;

  // List all pending / due-today dates so user can choose which pending date(s) to pay for
  const pendingDueDatesList = (() => {
    if (!selectedLoan || !selectedLoan.loanGivenDate) return [];
    if (selectedLoan.status === 'Completed' || selectedLoan.status === 'Closed') return [];
    const now = new Date();
    const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startDue = selectedLoan.nextDueDate
      ? new Date(selectedLoan.nextDueDate)
      : addPeriods(selectedLoan.loanGivenDate, 1, selectedLoan.repaymentType);

    const list = [];
    for (let i = 0; i < 24; i++) {
      const d = addPeriods(startDue, i, selectedLoan.repaymentType);
      const dMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      if (dMidnight.getTime() > nowMidnight.getTime()) break;
      const isDueToday = dMidnight.getTime() === nowMidnight.getTime();
      list.push({
        index: i,
        date: d,
        dateKey: dMidnight.toISOString().slice(0, 10),
        label: d.toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }),
        isDueToday,
      });
    }
    return list;
  })();

  const togglePendingDueDate = (item) => {
    const unit = paymentType === 'Principal Only' ? installmentUnit : (periodicInterest > 0 ? periodicInterest : installmentUnit);
    const exists = selectedDueDates.includes(item.dateKey);
    let nextSelected;
    if (exists) {
      nextSelected = selectedDueDates.filter((k) => k !== item.dateKey);
    } else {
      nextSelected = [...selectedDueDates, item.dateKey];
    }
    setSelectedDueDates(nextSelected);
    if (nextSelected.length > 0 && unit > 0) {
      const needed = Math.max(0, nextSelected.length * unit - existingHold);
      setPaymentAmount(String(needed));
    }
  };
  const recoveryPct = selectedLoan
    ? Math.round(((selectedLoan.principalAmount - selectedLoan.remainingPrincipal) / selectedLoan.principalAmount) * 100)
    : 0;

  const filteredLoans = loans.filter(
    (loan) =>
      (filterType === 'All' || loan.repaymentType === filterType) &&
      (loan.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        loan.id.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  // ── Loan's own payment history ───────────────────────────────────────────────
  const loanPayments = recentPayments.filter((p) => p.loanId === selectedLoanId);

  const sendWhatsApp = (receipt, language = 'en') => {
    let text = '';
    const dateStr = new Date(receipt.date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
    const nextDueStr = receipt.nextDueDate 
      ? new Date(receipt.nextDueDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
      : 'N/A';
    const periodLabel = receipt.repaymentType === 'Weekly' ? 'Week(s)' : receipt.repaymentType === '10 Days' ? 'Period(s)' : 'Month(s)';
    
    if (language === 'ta') {
      text = `*கட்டண ரசீது*\n\n`;
      text += `வணக்கம் ${receipt.customerName},\n`;
      text += `தாங்கள் ${dateStr} அன்று செலுத்திய *₹${receipt.amount.toLocaleString()}* தொகை கிடைக்கப்பெற்றது.\n\n`;
      text += `*கட்டண விவரம்:*\n`;
      if (receipt.cyclesCovered > 0) {
        text += `- ${receipt.type === 'Principal Only' ? 'அசல் தவணை' : '10% வட்டி தவணை'}: ₹${receipt.periodicInterest.toLocaleString()} × ${receipt.cyclesCovered} = ₹${(receipt.periodicInterest * receipt.cyclesCovered).toLocaleString()} (${receipt.cyclesCovered} தவணை)\n`;
      } else if (!receipt.principalPaid || receipt.principalPaid === 0) {
        text += `- ஹோல்ட் இருப்பு வைப்பு: ₹${receipt.amount.toLocaleString()} (அடுத்த தவணைக்காக வைக்கப்பட்டுள்ளது)\n`;
      }
      if (receipt.principalPaid > 0 && receipt.type !== 'Principal Only') text += `- அசல் வரவு: ₹${receipt.principalPaid.toLocaleString()}\n`;
      else if (receipt.principalPaid > 0 && receipt.cyclesCovered === 0) text += `- அசல் வரவு: ₹${receipt.principalPaid.toLocaleString()}\n`;
      if (receipt.newHoldAmount > 0) text += `- ஹோல்ட் / நிலுவை இருப்பு: ₹${receipt.newHoldAmount.toLocaleString()}\n`;
      text += `\n*மீதமுள்ள அசல்:* ₹${receipt.remainingPrincipal.toLocaleString()}\n`;
      text += `*அடுத்த தவணை நாள் (Next Arrival):* ${nextDueStr}\n\n`;
      text += `நன்றி!`;
    } else if (language === 'tanglish') {
      text = `*Payment Receipt*\n\n`;
      text += `Vanakkam ${receipt.customerName},\n`;
      text += `Neenga ${dateStr} anaikku pay panna *₹${receipt.amount.toLocaleString()}* receive aaiduchu.\n\n`;
      text += `*Payment Breakdown:*\n`;
      if (receipt.cyclesCovered > 0) {
        text += `- ${receipt.type === 'Principal Only' ? 'Principal Installment' : '10% Interest Split'}: ₹${receipt.periodicInterest.toLocaleString()} × ${receipt.cyclesCovered} = ₹${(receipt.periodicInterest * receipt.cyclesCovered).toLocaleString()} (${receipt.cyclesCovered} ${periodLabel})\n`;
      } else if (!receipt.principalPaid || receipt.principalPaid === 0) {
        text += `- Hold Area Deposit: ₹${receipt.amount.toLocaleString()} (Saved toward upcoming cycle)\n`;
      }
      if (receipt.principalPaid > 0 && receipt.type !== 'Principal Only') text += `- Principal: ₹${receipt.principalPaid.toLocaleString()}\n`;
      else if (receipt.principalPaid > 0 && receipt.cyclesCovered === 0) text += `- Principal: ₹${receipt.principalPaid.toLocaleString()}\n`;
      if (receipt.newHoldAmount > 0) text += `- Hold Area Balance: ₹${receipt.newHoldAmount.toLocaleString()}\n`;
      text += `\n*Balance Principal:* ₹${receipt.remainingPrincipal.toLocaleString()}\n`;
      text += `*Next Arrival Date:* ${nextDueStr}\n\n`;
      text += `Nandri!`;
    } else {
      text = `*Payment Receipt*\n\n`;
      text += `Hello ${receipt.customerName},\n`;
      text += `We have received your payment of *₹${receipt.amount.toLocaleString()}* on ${dateStr}.\n\n`;
      text += `*Payment Breakdown:*\n`;
      if (receipt.cyclesCovered > 0) {
        text += `- ${receipt.type === 'Principal Only' ? 'Principal Installment' : '10% Interest'}: ₹${receipt.periodicInterest.toLocaleString()} × ${receipt.cyclesCovered} = ₹${(receipt.periodicInterest * receipt.cyclesCovered).toLocaleString()} (${receipt.cyclesCovered} ${periodLabel})\n`;
      } else if (!receipt.principalPaid || receipt.principalPaid === 0) {
        text += `- Hold Area Deposit: ₹${receipt.amount.toLocaleString()} (Saved toward upcoming cycle)\n`;
      }
      if (receipt.principalPaid > 0 && receipt.type !== 'Principal Only') text += `- Principal: ₹${receipt.principalPaid.toLocaleString()}\n`;
      else if (receipt.principalPaid > 0 && receipt.cyclesCovered === 0) text += `- Principal: ₹${receipt.principalPaid.toLocaleString()}\n`;
      if (receipt.newHoldAmount > 0) text += `- Hold Area Balance: ₹${receipt.newHoldAmount.toLocaleString()}\n`;
      text += `\n*Remaining Balance:* ₹${receipt.remainingPrincipal.toLocaleString()}\n`;
      text += `*Next Arrival Date:* ${nextDueStr}\n\n`;
      text += `Thank you!`;
    }

    const encodedText = encodeURIComponent(text);
    let phone = receipt.customerPhone || '';
    phone = phone.replace(/\D/g,'');
    if (phone.length === 10) phone = '91' + phone;

    const url = phone ? `https://api.whatsapp.com/send?phone=${phone}&text=${encodedText}` : `https://wa.me/?text=${encodedText}`;
    window.open(url, '_blank');
  };

  return (
    <>
      <AnimatePresence>
        {toast && (
          <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
        )}
      </AnimatePresence>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-6xl mx-auto space-y-6"
      >
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{t('daily_collections')}</h1>
            <p className="text-slate-500 dark:text-slate-400">{t('daily_collections_desc')}</p>
          </div>
          <button
            onClick={fetchAll}
            disabled={isLoading}
            className="flex items-center gap-2 px-4 py-2 text-sm text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>

        {/* Error Banner */}
        {fetchError && (
          <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
            <AlertCircle size={16} />
            {fetchError}
          </div>
        )}

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400 gap-3">
            <RefreshCw size={32} className="animate-spin" />
            <p>{t('loading')}</p>
          </div>
        ) : (
          <>
            {/* Top Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <StatCard label={t('loans')} value={loans.length} icon={Wallet} color="border-blue-500" />
              <StatCard
                label={t('active_loans_count')}
                value={loans.filter((l) => l.status === 'Active').length}
                icon={TrendingDown}
                color="border-emerald-500"
              />
              <StatCard
                label={t('overdue')}
                value={loans.filter((l) => calculatePending(l).isPending).length}
                icon={AlertCircle}
                color="border-red-500"
              />
              <StatCard
                label={t('collected_today')}
                value={recentPayments.filter(
                  (p) => new Date(p.paymentDate).toDateString() === new Date().toDateString()
                ).length}
                icon={CheckCircle2}
                color="border-violet-500"
              />
            </div>

            {/* Main Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">

              {/* ── Left: Collection Form (3 cols) ── */}
              <div className="lg:col-span-3 space-y-5">
                <div className="glass-card p-6 space-y-5">
                  <h2 className="font-semibold text-slate-800 dark:text-white flex items-center gap-2">
                    <IndianRupee size={18} className="text-blue-500" />
                    {t('record_payment')}
                  </h2>

                  {/* Loan Search + Filter */}
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      {t('customer')}
                    </label>

                    <div className="flex flex-wrap gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg w-full sm:w-fit">
                      {['All', 'Daily', 'Weekly', 'Monthly'].map((type) => (
                        <button
                          key={type}
                          onClick={() => { setFilterType(type); setIsDropdownOpen(true); }}
                          className={cn(
                            'px-3 py-1 text-xs font-medium rounded-md transition-all',
                            filterType === type
                              ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm'
                              : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                          )}
                        >
                          {type === 'All' ? t('all') : type === 'Daily' ? t('daily') : type === 'Weekly' ? t('weekly') : type === 'Monthly' ? t('monthly') : type}
                        </button>
                      ))}
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Search by name or loan ID…"
                        value={searchQuery}
                        onChange={(e) => { setSearchQuery(e.target.value); setIsDropdownOpen(true); }}
                        onFocus={() => setIsDropdownOpen(true)}
                        onBlur={() => setTimeout(() => setIsDropdownOpen(false), 200)}
                        className="w-full p-3 pl-10 text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-800/50 dark:border-slate-700 dark:text-white transition-all"
                      />
                      <Search className="absolute left-3 top-3.5 text-slate-400" size={18} />

                      {isDropdownOpen && (
                        <div className="absolute z-50 w-full mt-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl max-h-64 overflow-y-auto">
                          {filteredLoans.length === 0 ? (
                            <div className="p-4 text-center text-sm text-slate-500">No loans found.</div>
                          ) : (
                            filteredLoans.map((loan) => {
                              const ps = calculatePending(loan);
                              return (
                                <div
                                  key={loan.id}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setSelectedLoanId(loan.id);
                                    setSearchQuery(`${loan.customerName}`);
                                    setIsDropdownOpen(false);
                                  }}
                                  className="p-3 hover:bg-slate-50 dark:hover:bg-slate-700/50 cursor-pointer border-b border-slate-100 dark:border-slate-700/50 last:border-0 transition-colors"
                                >
                                  <div className="flex justify-between items-center">
                                    <span className="font-semibold text-slate-900 dark:text-white">{loan.customerName}</span>
                                    <span className={cn(
                                      'text-xs font-medium px-2 py-0.5 rounded-full',
                                      ps.isPending
                                        ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                    )}>
                                      {ps.label}
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400 flex justify-between mt-1">
                                    <span>{loan.repaymentType} · ₹{loan.remainingPrincipal.toLocaleString()} due</span>
                                    <span className="font-mono text-slate-400">{loan.id.slice(0, 8)}…</span>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {selectedLoan && (
                    <>
                      {/* Pending Alert */}
                      {pendingStatus?.isPending && (
                        <div className="flex items-center gap-3 p-3 rounded-xl border border-orange-200 bg-orange-50 dark:bg-orange-900/10 dark:border-orange-900/30 text-orange-700 dark:text-orange-400 text-sm">
                          <Clock size={16} className="flex-shrink-0" />
                          <span><strong>{pendingStatus.label}</strong> — consider clearing arrears first.</span>
                        </div>
                      )}

                      {/* Payment Type */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300">{t('payment_type')}</label>
                        <div className="grid grid-cols-2 gap-2">
                          {['Interest Only', 'Principal Only'].map((type) => (
                            <button
                              key={type}
                              type="button"
                              onClick={() => setPaymentType(type)}
                              className={cn(
                                'py-2.5 px-3 text-xs font-semibold rounded-xl border transition-all text-center flex items-center justify-center gap-1.5',
                                paymentType === type
                                  ? 'bg-blue-50 border-blue-500 text-blue-700 dark:bg-blue-600/30 dark:text-blue-400 dark:border-blue-500 shadow-sm'
                                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 dark:bg-slate-800/50 dark:border-slate-700 dark:text-slate-400'
                              )}
                            >
                              {type === 'Interest Only' ? t('interest_only') : t('principal_only')}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Amount */}
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                          {paymentType === 'Interest Only' ? `${t('interest_only')} (₹)` : `${t('principal_only')} (₹)`}
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            min="0"
                            value={paymentAmount}
                            onChange={(e) => setPaymentAmount(e.target.value)}
                            placeholder={paymentType === 'Interest Only' ? t('interest_only') : t('principal_only')}
                            className="w-full p-3 pl-10 text-2xl font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-800/50 dark:border-slate-700 dark:text-white transition-all"
                          />
                          <IndianRupee className="absolute left-3 top-4 text-slate-400" size={20} />
                        </div>

                        {/* Quick-fill buttons */}
                        <div className="flex flex-col sm:flex-row gap-2 flex-wrap mt-2">
                          <span className="text-xs text-slate-400 self-center">Quick fill:</span>
                          {periodicInterest > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentType('Interest Only');
                                  setPaymentAmount(String(periodicInterest));
                                }}
                                className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400 border border-blue-200 dark:border-blue-900/30 hover:bg-blue-100 transition-colors"
                              >
                                1 Cycle (₹{periodicInterest.toLocaleString()})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentType('Interest Only');
                                  setPaymentAmount(String(periodicInterest * 2));
                                }}
                                className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400 border border-blue-200 dark:border-blue-900/30 hover:bg-blue-100 transition-colors"
                              >
                                2 Cycles (₹{(periodicInterest * 2).toLocaleString()})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentType('Interest Only');
                                  setPaymentAmount(String(periodicInterest * 3));
                                }}
                                className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400 border border-blue-200 dark:border-blue-900/30 hover:bg-blue-100 transition-colors"
                              >
                                3 Cycles (₹{(periodicInterest * 3).toLocaleString()})
                              </button>
                            </>
                          )}
                          {selectedLoan.remainingPrincipal > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentType('Principal Only');
                                setPaymentAmount(String(selectedLoan.remainingPrincipal));
                              }}
                              className="text-xs px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/30 hover:bg-emerald-100 transition-colors"
                            >
                              {t('principal_only')} ₹{selectedLoan.remainingPrincipal.toLocaleString()}
                            </button>
                          )}
                        </div>
                      </div>

                      {pendingDueDatesList.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                              Select Pending Due Date(s)
                            </label>
                            {selectedDueDates.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setSelectedDueDates([])}
                                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                              >
                                Clear selection
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {pendingDueDatesList.map((item) => {
                              const isSelected = selectedDueDates.includes(item.dateKey);
                              return (
                                <button
                                  key={item.dateKey}
                                  type="button"
                                  onClick={() => togglePendingDueDate(item)}
                                  className={cn(
                                    'text-xs px-2.5 py-1.5 rounded-lg border font-medium transition-all flex items-center gap-1.5',
                                    isSelected
                                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                      : item.isDueToday
                                        ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800'
                                        : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-300 dark:border-red-800'
                                  )}
                                >
                                  <Calendar size={12} />
                                  <span>{item.label}</span>
                                  <span className="opacity-75 text-[10px]">
                                    ({item.isDueToday ? 'Due Today' : 'Pending'})
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="space-y-2">
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
                          {t('date')} (Payment Received)
                        </label>
                        <div className="relative">
                          <input
                            type="datetime-local"
                            value={paymentDate}
                            onChange={(e) => setPaymentDate(e.target.value)}
                            className="w-full p-3 pl-10 text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-800/50 dark:border-slate-700 dark:text-white appearance-none transition-all"
                          />
                          <Calendar className="absolute left-3 top-3.5 text-slate-400" size={18} />
                        </div>
                      </div>

                      {/* Confirm Button */}
                      <button
                        onClick={handleConfirmPayment}
                        disabled={totalAmountReceived <= 0 || isSubmitting}
                        className="w-full btn-primary py-3.5 text-base flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isSubmitting ? (
                          <RefreshCw size={20} className="animate-spin" />
                        ) : (
                          <CheckCircle2 size={20} />
                        )}
                        {isSubmitting ? t('loading') : t('submit_payment')}
                      </button>
                    </>
                  )}

                  {!selectedLoan && (
                    <div className="flex flex-col items-center justify-center py-10 text-slate-400 gap-2">
                      <Search size={32} className="text-slate-300 dark:text-slate-600" />
                      <p className="text-sm">Search for a customer above to record a payment.</p>
                    </div>
                  )}
                </div>

                {/* Payment History for Selected Loan */}
                {selectedLoan && (
                  <div className="glass-card p-6">
                    <h3 className="font-semibold text-slate-800 dark:text-white flex items-center gap-2 mb-4">
                      <History size={16} className="text-slate-500" />
                      Payment History
                      <span className="ml-auto text-xs font-normal text-slate-400">{loanPayments.length} record(s)</span>
                    </h3>

                    {loanPayments.length === 0 ? (
                      <p className="text-sm text-center text-slate-400 py-6">No payments recorded yet.</p>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {loanPayments.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-700"
                          >
                            <div>
                              <p className="text-sm font-medium text-slate-800 dark:text-white">
                                ₹{Number(p.amount).toLocaleString()}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {new Date(p.paymentDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}
                                {' · '}{p.paymentType}
                              </p>
                            </div>
                            <div className="text-right text-xs text-slate-500 dark:text-slate-400">
                              <p>₹{Number(p.principalPaid).toLocaleString()} principal</p>
                              <p>₹{Number(p.interestPaid).toLocaleString()} interest</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ── Right: Loan Details + Calculation (2 cols) ── */}
              <div className="lg:col-span-2 space-y-5">
                {selectedLoan ? (
                  <>
                    {/* Loan Status Card */}
                    <div className="glass-card p-6 bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-800 dark:to-slate-900/50">
                      <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <FileText size={14} /> Loan Status
                      </h3>

                      <div className="space-y-3">
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Customer</span>
                          <span className="font-semibold text-slate-900 dark:text-white text-sm">{selectedLoan.customerName}</span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Original Loan</span>
                          <span className="font-semibold text-slate-900 dark:text-white">₹{selectedLoan.principalAmount.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Remaining</span>
                          <span className="font-semibold text-red-600 dark:text-red-400">₹{selectedLoan.remainingPrincipal.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">
                            {selectedLoan.repaymentType === 'Weekly'
                              ? 'Weekly Installment (10 Weeks)'
                              : selectedLoan.repaymentType === 'Daily'
                                ? 'Daily Installment (100 Days)'
                                : '10% Cycle Interest'}
                          </span>
                          <span className="font-semibold text-blue-600 dark:text-blue-400">₹{periodicInterest.toLocaleString()} / {selectedLoan.repaymentType}</span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-purple-700 dark:text-purple-400 font-medium">Hold Area Balance</span>
                          <span className="font-bold text-purple-700 dark:text-purple-400 bg-purple-100 dark:bg-purple-900/30 px-2 py-0.5 rounded-md text-sm">
                            ₹{existingHold.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Next Arrival Date</span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                            <Calendar size={13} /> {selectedLoan.nextDueDate ? new Date(selectedLoan.nextDueDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }) : 'N/A'}
                          </span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Interest Rate</span>
                          <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1">
                            <BadgePercent size={14} /> {selectedLoan.interestRate}% {selectedLoan.interestType}
                          </span>
                        </div>
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Schedule</span>
                          <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1">
                            <Calendar size={13} /> {selectedLoan.repaymentType}
                          </span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-sm text-slate-600 dark:text-slate-400">Payment Status</span>
                          <span className={cn(
                            'text-xs font-medium px-2.5 py-1 rounded-full border',
                            pendingStatus?.isPending
                              ? 'bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-800'
                              : pendingStatus?.isDueToday
                                ? 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800'
                                : 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800'
                          )}>
                            {pendingStatus?.label}
                          </span>
                        </div>
                      </div>

                      {/* Recovery Progress */}
                      <div className="mt-4">
                        <div className="flex justify-between text-xs text-slate-500 mb-1">
                          <span>Recovery Progress</span>
                          <span className="font-semibold text-emerald-600">{recoveryPct}%</span>
                        </div>
                        <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${recoveryPct}%` }}
                            transition={{ duration: 0.8, ease: 'easeOut' }}
                            className="h-full bg-gradient-to-r from-blue-500 to-emerald-500 rounded-full"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Live Calculation Preview */}
                    <motion.div
                      key={paymentAmount + paymentType}
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="glass-card p-6 border-blue-200 dark:border-blue-700/50 relative overflow-hidden"
                    >
                      <div className="absolute -right-6 -top-6 text-blue-50 dark:text-blue-600/20 pointer-events-none">
                        <Calculator size={100} />
                      </div>
                      <h3 className="text-sm font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider mb-4 relative z-10 flex items-center gap-2">
                        <Calculator size={14} /> Live Preview
                      </h3>

                      <div className="space-y-3 relative z-10">
                        <div className="flex justify-between items-center bg-white dark:bg-slate-800 p-3 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
                          <span className="text-sm text-slate-500">Total Received Today</span>
                          <span className="font-bold text-blue-600 dark:text-blue-400 text-lg">
                            {totalAmountReceived > 0 ? `₹${totalAmountReceived.toLocaleString()}` : '—'}
                          </span>
                        </div>

                        {paymentType === 'Interest Only' ? (
                          <>
                            {existingHold > 0 && (
                              <div className="bg-purple-50 dark:bg-purple-900/10 p-2.5 rounded-xl border border-purple-100 dark:border-purple-900/30 text-xs text-purple-700 dark:text-purple-300 flex justify-between items-center">
                                <span>+ Hold Area Applied:</span>
                                <span className="font-bold">₹{existingHold.toLocaleString()}</span>
                              </div>
                            )}

                            {cyclesCovered > 0 ? (
                              <div className="bg-blue-50 dark:bg-blue-900/10 p-3 rounded-xl border border-blue-100 dark:border-blue-900/30 space-y-1.5">
                                <div className="flex justify-between items-center text-xs text-blue-600 dark:text-blue-400">
                                  <span>10% Interest Split:</span>
                                  <span className="font-bold font-mono">
                                    {Array(cyclesCovered).fill(`₹${periodicInterest}`).join(' + ')}
                                  </span>
                                </div>
                                <div className="flex justify-between items-center text-sm font-bold text-blue-800 dark:text-blue-200 pt-1 border-t border-blue-200/50">
                                  <span>{cyclesCovered} {selectedLoan.repaymentType === 'Weekly' ? 'Week(s)' : selectedLoan.repaymentType === '10 Days' ? 'Period(s)' : 'Month(s)'} Covered:</span>
                                  <span>₹{(cyclesCovered * periodicInterest).toLocaleString()}</span>
                                </div>
                              </div>
                            ) : totalAmountReceived > 0 ? (
                              <div className="bg-amber-50 dark:bg-amber-900/10 p-3 rounded-xl border border-amber-200 dark:border-amber-900/30 text-xs text-amber-800 dark:text-amber-300">
                                ⚠️ Paid amount (₹{totalAmountReceived}) is less than 1 full cycle (₹{periodicInterest}). It will be placed into the <strong>Hold Area</strong>.
                              </div>
                            ) : null}

                            <div className="grid grid-cols-2 gap-3">
                              <div className="bg-purple-50 dark:bg-purple-900/10 p-3 rounded-xl border border-purple-100 dark:border-purple-900/30">
                                <p className="text-xs text-purple-600 dark:text-purple-400 mb-1">Advance / Hold Balance</p>
                                <p className="font-bold text-purple-700 dark:text-purple-300">
                                  ₹{newHoldAmount.toLocaleString()}
                                </p>
                              </div>
                              <div className="bg-emerald-50 dark:bg-emerald-900/10 p-3 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
                                <p className="text-xs text-emerald-600 dark:text-emerald-400 mb-1">Next Arrival Date</p>
                                <p className="font-bold text-emerald-700 dark:text-emerald-300 text-xs">
                                  {projectedNextDueDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}
                                </p>
                              </div>
                            </div>
                          </>
                        ) : (
                          <>
                            {existingHold > 0 && (
                              <div className="bg-purple-50 dark:bg-purple-900/10 p-2.5 rounded-xl border border-purple-100 dark:border-purple-900/30 text-xs text-purple-700 dark:text-purple-300 flex justify-between items-center">
                                <span>+ Existing Advance / Hold Applied:</span>
                                <span className="font-bold">₹{existingHold.toLocaleString()}</span>
                              </div>
                            )}
                            {cyclesCovered > 0 && (
                              <div className="bg-emerald-50 dark:bg-emerald-900/10 p-3 rounded-xl border border-emerald-100 dark:border-emerald-900/30 flex justify-between items-center text-sm font-bold text-emerald-800 dark:text-emerald-200">
                                <span>{cyclesCovered} {selectedLoan.repaymentType === 'Weekly' ? 'Week(s)' : selectedLoan.repaymentType === '10 Days' ? 'Period(s)' : 'Month(s)'} Covered:</span>
                                <span>₹{calculatedPrincipal.toLocaleString()}</span>
                              </div>
                            )}
                            <div className="grid grid-cols-3 gap-3">
                              <div className="bg-emerald-50 dark:bg-emerald-900/10 p-3 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
                                <p className="text-xs text-emerald-600 dark:text-emerald-400 mb-1">→ Principal Paid</p>
                                <p className="font-bold text-emerald-700 dark:text-emerald-300">
                                  ₹{calculatedPrincipal.toLocaleString()}
                                </p>
                              </div>
                              <div className="bg-purple-50 dark:bg-purple-900/10 p-3 rounded-xl border border-purple-100 dark:border-purple-900/30">
                                <p className="text-xs text-purple-600 dark:text-purple-400 mb-1">Advance / Hold</p>
                                <p className="font-bold text-purple-700 dark:text-purple-300">
                                  ₹{newHoldAmount.toLocaleString()}
                                </p>
                              </div>
                              <div className="bg-emerald-50 dark:bg-emerald-900/10 p-3 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
                                <p className="text-xs text-emerald-600 dark:text-emerald-400 mb-1">Next Arrival Date</p>
                                <p className="font-bold text-emerald-700 dark:text-emerald-300 text-xs">
                                  {projectedNextDueDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}
                                </p>
                              </div>
                            </div>
                          </>
                        )}

                        <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-700">
                          <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Remaining Loan Balance</span>
                          <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                            ₹{newRemainingPrincipal.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  </>
                ) : (
                  <div className="glass-card h-full flex flex-col items-center justify-center p-10 text-center text-slate-400 min-h-64">
                    <Calculator size={48} className="mb-4 text-slate-300 dark:text-slate-600" />
                    <p className="text-sm">Select a customer to view loan details and calculate payments.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Recent Payments Table */}
            <div className="glass-card p-6">
              <h2 className="font-semibold text-slate-800 dark:text-white flex items-center gap-2 mb-4">
                <History size={18} className="text-slate-500" />
                Recent Payments
                <span className="text-xs font-normal text-slate-400 ml-auto">Last {recentPayments.length} records</span>
              </h2>

              {recentPayments.length === 0 ? (
                <p className="text-center text-sm text-slate-400 py-8">No payment records found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm whitespace-nowrap">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-700">
                        {['Customer', 'Date', 'Amount', 'Interest', 'Principal', 'Type', 'Status'].map((h) => (
                          <th key={h} className="text-left py-2 px-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                      {recentPayments.slice(0, 10).map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">{p.customer?.name || '—'}</td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                            {new Date(p.paymentDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-blue-600 dark:text-blue-400">₹{Number(p.amount).toLocaleString()}</td>
                          <td className="py-2.5 px-3 text-orange-600 dark:text-orange-400">₹{Number(p.interestPaid).toLocaleString()}</td>
                          <td className="py-2.5 px-3 text-emerald-600 dark:text-emerald-400">₹{Number(p.principalPaid).toLocaleString()}</td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">{p.paymentType}</td>
                          <td className="py-2.5 px-3">
                            <span className={cn(
                              'text-xs font-medium px-2 py-0.5 rounded-full',
                              p.status === 'Completed'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            )}>
                              {p.status || 'Completed'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </motion.div>

      {/* Success / WhatsApp Receipt Modal */}
      <AnimatePresence>
        {successReceipt && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }} 
              animate={{ opacity: 1 }} 
              exit={{ opacity: 0 }} 
              className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
              onClick={() => setSuccessReceipt(null)}
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="relative w-full max-w-sm bg-white dark:bg-slate-800 rounded-2xl shadow-xl overflow-hidden"
            >
              <div className="p-6 text-center">
                <div className="mx-auto w-16 h-16 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mb-4">
                  <CheckCircle2 size={32} />
                </div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-1">Payment Confirmed!</h2>
                <p className="text-slate-500 dark:text-slate-400 text-sm mb-3">
                  ₹{successReceipt.amount.toLocaleString()} received from {successReceipt.customerName}.
                </p>

                {/* Split & Next Arrival Summary Box */}
                <div className="bg-slate-50 dark:bg-slate-700/50 rounded-xl p-3 text-xs text-left mb-4 border border-slate-100 dark:border-slate-600 space-y-1.5">
                  {successReceipt.cyclesCovered > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">10% Interest Split:</span>
                      <span className="font-semibold text-blue-600 dark:text-blue-300">
                        ₹{successReceipt.periodicInterest?.toLocaleString()} × {successReceipt.cyclesCovered} ({successReceipt.cyclesCovered} {successReceipt.repaymentType === 'Weekly' ? 'Week(s)' : successReceipt.repaymentType === '10 Days' ? 'Period(s)' : 'Month(s)'})
                      </span>
                    </div>
                  )}
                  {successReceipt.newHoldAmount > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Hold Area Balance:</span>
                      <span className="font-bold text-purple-600 dark:text-purple-300">₹{successReceipt.newHoldAmount.toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-600">
                    <span className="text-slate-500 dark:text-slate-400">Next Arrival Date:</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      {successReceipt.nextDueDate ? new Date(successReceipt.nextDueDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }) : 'N/A'}
                    </span>
                  </div>
                </div>
                
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <button 
                      onClick={() => sendWhatsApp(successReceipt, 'en')}
                      className="flex-1 flex flex-col items-center justify-center gap-1 py-2.5 bg-[#25D366] hover:bg-[#20bd5a] text-white rounded-xl font-medium transition-colors"
                    >
                      <MessageCircle size={16} />
                      <span className="text-xs">English</span>
                    </button>
                    <button 
                      onClick={() => sendWhatsApp(successReceipt, 'ta')}
                      className="flex-1 flex flex-col items-center justify-center gap-1 py-2.5 bg-[#25D366] hover:bg-[#20bd5a] text-white rounded-xl font-medium transition-colors"
                    >
                      <MessageCircle size={16} />
                      <span className="text-xs">தமிழ்</span>
                    </button>
                    <button 
                      onClick={() => sendWhatsApp(successReceipt, 'tanglish')}
                      className="flex-1 flex flex-col items-center justify-center gap-1 py-2.5 bg-[#25D366] hover:bg-[#20bd5a] text-white rounded-xl font-medium transition-colors"
                    >
                      <MessageCircle size={16} />
                      <span className="text-xs">Tanglish</span>
                    </button>
                  </div>
                  <button 
                    onClick={() => setSuccessReceipt(null)}
                    className="w-full py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-medium transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
