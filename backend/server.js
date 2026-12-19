import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import prisma from './postgresql.js';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

process.env.TZ = 'Asia/Kolkata';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

let customerColumnsPromise = null;
function ensureCustomerColumns() {
  if (!customerColumnsPromise) {
    customerColumnsPromise = (async () => {
      await prisma.$executeRawUnsafe(`ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "photoUrl" TEXT;`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "aadharPhotoUrl" TEXT;`);
    })().catch((err) => {
      customerColumnsPromise = null;
      console.error('Error ensuring Customer photo columns:', err);
    });
  }
  return customerColumnsPromise;
}
ensureCustomerColumns();

// Helper function to resolve accurate display date (fallback to createdAt time if paymentDate is UTC midnight)
function getEffectiveDate(dateValue, fallbackCreatedAt) {
  if (!dateValue && !fallbackCreatedAt) return new Date();
  const d = dateValue ? new Date(dateValue) : new Date(fallbackCreatedAt);
  if (fallbackCreatedAt && d.toISOString().endsWith('T00:00:00.000Z')) {
    return new Date(fallbackCreatedAt);
  }
  return d;
}

// Helper function to format date/time in Indian Standard Time (IST)
function formatIndianDateTime(dateValue, options = {}) {
  if (!dateValue) return '';
  const d = new Date(dateValue);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    ...options
  });
}

function formatIndianDate(dateValue) {
  if (!dateValue) return '';
  const d = new Date(dateValue);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

// Helper function to parse user-provided loan/payment dates preserving Indian Standard Time (IST)
function parseLoanOrPaymentDate(inputDate) {
  if (!inputDate) return new Date();
  if (typeof inputDate === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(inputDate)) {
      const now = new Date();
      const istToday = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      if (inputDate === istToday) {
        return new Date(); // exact current time
      }
      return new Date(`${inputDate}T12:00:00+05:30`);
    }
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(inputDate)) {
      return new Date(`${inputDate}+05:30`);
    }
  }
  return new Date(inputDate);
}

// Helper function to add periods according to loan repayment schedule
function addLoanPeriods(baseDate, count, repaymentType) {
  if (!baseDate) return new Date();
  const d = new Date(baseDate);
  const n = Number(count) || 0;
  if (repaymentType === 'Weekly') {
    d.setDate(d.getDate() + (n * 7));
  } else if (repaymentType === '10 Days') {
    d.setDate(d.getDate() + (n * 10));
  } else if (repaymentType === 'Daily') {
    d.setDate(d.getDate() + n);
  } else {
    // Monthly (default)
    d.setMonth(d.getMonth() + n);
  }
  return d;
}

// Basic health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Backend is running' });
});

// --- DASHBOARD API ---
app.get('/api/dashboard/summary', async (req, res) => {
  try {
    const [
      totalInvestmentAgg,
      remainingPrincipalAgg,
      totalInterestAgg,
      activeCustomersCount,
      recentCollections,
      paymentsRaw,
      allLoansRaw
    ] = await Promise.all([
      prisma.loan.aggregate({ _sum: { principalAmount: true } }),
      prisma.loan.aggregate({ _sum: { remainingPrincipal: true } }),
      prisma.payment.aggregate({ _sum: { interestPaid: true } }),
      prisma.customer.count({ where: { status: 'Active' } }),
      prisma.payment.findMany({
        take: 6,
        orderBy: { paymentDate: 'desc' },
        include: { customer: { select: { id: true, name: true } } }
      }),
      prisma.payment.findMany({ select: { paymentDate: true, amount: true, principalPaid: true, interestPaid: true } }),
      prisma.loan.findMany({
        select: {
          id: true,
          principalAmount: true,
          remainingPrincipal: true,
          loanGivenDate: true,
          repaymentType: true,
          status: true,
          customer: { select: { id: true, name: true, phone: true } },
          payments: { select: { id: true, paymentDate: true, amount: true, paymentType: true } }
        }
      })
    ]);

    const loansRaw = allLoansRaw.map(l => ({ loanGivenDate: l.loanGivenDate, principalAmount: l.principalAmount }));

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    // Previous month reference
    const prevMonthDate = new Date(currentYear, currentMonth - 1, 1);
    const prevYear = prevMonthDate.getFullYear();
    const prevMonth = prevMonthDate.getMonth();

    // 1. Total Investment (Disbursed) this month vs last month
    const thisMonthLoans = loansRaw.filter(l => {
      const d = new Date(l.loanGivenDate);
      return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
    });
    const lastMonthLoans = loansRaw.filter(l => {
      const d = new Date(l.loanGivenDate);
      return d.getFullYear() === prevYear && d.getMonth() === prevMonth;
    });
    const thisMonthInvestment = thisMonthLoans.reduce((sum, l) => sum + (l.principalAmount || 0), 0);
    const lastMonthInvestment = lastMonthLoans.reduce((sum, l) => sum + (l.principalAmount || 0), 0);

    let investmentTrend = 'up';
    let investmentTrendValue = '0.0%';
    if (lastMonthInvestment > 0) {
      const pct = ((thisMonthInvestment - lastMonthInvestment) / lastMonthInvestment) * 100;
      investmentTrend = pct >= 0 ? 'up' : 'down';
      investmentTrendValue = `${Math.abs(pct).toFixed(1)}%`;
    } else if (thisMonthInvestment > 0) {
      investmentTrend = 'up';
      investmentTrendValue = '100.0%';
    }

    // 2. Remaining Principal (Principal repayments / reductions this month vs last month)
    const thisMonthPayments = paymentsRaw.filter(p => {
      const d = new Date(p.paymentDate);
      return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
    });
    const lastMonthPayments = paymentsRaw.filter(p => {
      const d = new Date(p.paymentDate);
      return d.getFullYear() === prevYear && d.getMonth() === prevMonth;
    });

    const thisMonthPrincipalPaid = thisMonthPayments.reduce((sum, p) => sum + (p.principalPaid || 0), 0);
    const lastMonthPrincipalPaid = lastMonthPayments.reduce((sum, p) => sum + (p.principalPaid || 0), 0);

    let remainingTrend = 'down';
    let remainingTrendValue = '0.0%';
    if (lastMonthPrincipalPaid > 0) {
      const pct = ((thisMonthPrincipalPaid - lastMonthPrincipalPaid) / lastMonthPrincipalPaid) * 100;
      remainingTrend = pct >= 0 ? 'down' : 'up';
      remainingTrendValue = `${Math.abs(pct).toFixed(1)}%`;
    } else if (thisMonthPrincipalPaid > 0) {
      remainingTrend = 'down';
      remainingTrendValue = '100.0%';
    }

    // 3. Total Interest Earned this month vs last month
    const thisMonthInterest = thisMonthPayments.reduce((sum, p) => sum + (p.interestPaid || 0), 0);
    const lastMonthInterest = lastMonthPayments.reduce((sum, p) => sum + (p.interestPaid || 0), 0);

    let interestTrend = 'up';
    let interestTrendValue = '0.0%';
    if (lastMonthInterest > 0) {
      const pct = ((thisMonthInterest - lastMonthInterest) / lastMonthInterest) * 100;
      interestTrend = pct >= 0 ? 'up' : 'down';
      interestTrendValue = `${Math.abs(pct).toFixed(1)}%`;
    } else if (thisMonthInterest > 0) {
      interestTrend = 'up';
      interestTrendValue = '100.0%';
    }

    // 4. Active / New Customers this month vs last month
    const [thisMonthCustCount, lastMonthCustCount] = await Promise.all([
      prisma.customer.count({
        where: {
          createdAt: {
            gte: new Date(currentYear, currentMonth, 1),
            lt: new Date(currentYear, currentMonth + 1, 1)
          }
        }
      }),
      prisma.customer.count({
        where: {
          createdAt: {
            gte: new Date(prevYear, prevMonth, 1),
            lt: new Date(currentYear, currentMonth, 1)
          }
        }
      })
    ]);

    let customerTrend = 'up';
    let customerTrendValue = '0.0%';
    if (lastMonthCustCount > 0) {
      const pct = ((thisMonthCustCount - lastMonthCustCount) / lastMonthCustCount) * 100;
      customerTrend = pct >= 0 ? 'up' : 'down';
      customerTrendValue = `${Math.abs(pct).toFixed(1)}%`;
    } else if (thisMonthCustCount > 0) {
      customerTrend = 'up';
      customerTrendValue = '100.0%';
    }

    // Format Monthly Data (Last 7 months)
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const currentDate = new Date();
    const monthlyData = [];

    for (let i = 6; i >= 0; i--) {
      const d = new Date(currentDate.getFullYear(), currentDate.getMonth() - i, 1);
      const monthName = months[d.getMonth()];
      const year = d.getFullYear();

      const income = paymentsRaw
        .filter(p => new Date(p.paymentDate).getMonth() === d.getMonth() && new Date(p.paymentDate).getFullYear() === year)
        .reduce((sum, p) => sum + p.amount, 0);

      const expenses = loansRaw
        .filter(l => new Date(l.loanGivenDate).getMonth() === d.getMonth() && new Date(l.loanGivenDate).getFullYear() === year)
        .reduce((sum, l) => sum + l.principalAmount, 0);

      monthlyData.push({ name: monthName, income, expenses });
    }

    // Format Daily Collected Amount (Last 14 days, collected amount only)
    const toLocalDateKey = (dateVal) => {
      const dt = new Date(dateVal);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };

    const dailyCollections = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate() - i);
      const key = toLocalDateKey(d);
      const collected = paymentsRaw
        .filter((p) => toLocalDateKey(p.paymentDate) === key)
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      dailyCollections.push({
        label: `${d.getDate()} ${months[d.getMonth()]}`,
        fullDate: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
        collected,
      });
    }

    // Format Weekly Collected Amount (Last 8 weeks, 7-day windows ending today, collected amount only)
    const weeklyCollections = [];
    for (let w = 7; w >= 0; w--) {
      const weekEnd = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate() - (w * 7));
      const weekStart = new Date(weekEnd.getFullYear(), weekEnd.getMonth(), weekEnd.getDate() - 6);
      const startMs = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate()).getTime();
      const endMs = new Date(weekEnd.getFullYear(), weekEnd.getMonth(), weekEnd.getDate(), 23, 59, 59, 999).getTime();

      const collected = paymentsRaw
        .filter((p) => {
          const t = new Date(p.paymentDate).getTime();
          return t >= startMs && t <= endMs;
        })
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

      const startLbl = `${weekStart.getDate()} ${months[weekStart.getMonth()]}`;
      const endLbl = `${weekEnd.getDate()} ${months[weekEnd.getMonth()]}`;
      weeklyCollections.push({
        label: `${startLbl}–${endLbl}`,
        collected,
      });
    }

    // Calculate Overdue Loans dynamically based on nextDueDate
    const nowMidnight = new Date(currentYear, currentMonth, now.getDate());
    const overdueLoansList = [];

    for (const l of allLoansRaw) {
      if (!l.loanGivenDate) continue;
      if (l.remainingPrincipal <= 0 || l.status === 'Completed' || l.status === 'Closed') continue;

      let periodLabel = 'Month(s)';
      let periodDays = 30;
      if (l.repaymentType === 'Daily') { periodLabel = 'Day(s)'; periodDays = 1; }
      else if (l.repaymentType === 'Weekly') { periodLabel = 'Week(s)'; periodDays = 7; }
      else if (l.repaymentType === '10 Days') { periodLabel = 'Period(s)'; periodDays = 10; }

      const dueDate = l.nextDueDate ? new Date(l.nextDueDate) : addLoanPeriods(l.loanGivenDate, 1, l.repaymentType);
      const dueDateMidnight = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());

      if (nowMidnight.getTime() >= dueDateMidnight.getTime()) {
        const diffMs = nowMidnight.getTime() - dueDateMidnight.getTime();
        const daysOverdue = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
        const isDueToday = daysOverdue === 0;
        const pendingCount = isDueToday ? 0 : Math.floor((daysOverdue - 1) / periodDays) + 1;
        overdueLoansList.push({
          id: l.id,
          customerId: l.customer?.id,
          name: l.customer?.name || 'Unknown',
          phone: l.customer?.phone || '',
          daysOverdue,
          isDueToday,
          pendingPeriods: pendingCount,
          periodLabel: isDueToday ? 'Due Today' : `${pendingCount} ${periodLabel} Pending`,
          amount: l.remainingPrincipal,
          repaymentType: l.repaymentType,
          nextDueDate: l.nextDueDate
        });
      }
    }

    overdueLoansList.sort((a, b) => b.daysOverdue - a.daysOverdue);

    // Format Loan Distribution
    const overdueLoanIds = new Set(overdueLoansList.filter(l => !l.isDueToday).map(l => l.id));
    let activeCount = 0;
    let overdueCount = 0;
    let completedCount = 0;

    for (const l of allLoansRaw) {
      if (l.remainingPrincipal <= 0 || l.status === 'Completed' || l.status === 'Closed') {
        completedCount++;
      } else if (overdueLoanIds.has(l.id)) {
        overdueCount++;
      } else {
        activeCount++;
      }
    }

    const colorMap = { 'Active': '#10B981', 'Overdue': '#EF4444', 'Completed': '#3B82F6' };
    const loanDistribution = [
      { name: 'Active', value: activeCount, color: colorMap['Active'] },
      { name: 'Overdue', value: overdueCount, color: colorMap['Overdue'] },
      { name: 'Completed', value: completedCount, color: colorMap['Completed'] }
    ].filter(item => item.value > 0);

    const totalLoansCount = loanDistribution.reduce((acc, curr) => acc + curr.value, 0);

    // Format Recent Collections
    const formattedCollections = recentCollections.map(p => ({
      id: p.id,
      customerId: p.customer?.id,
      name: p.customer?.name || 'Unknown',
      amount: p.amount,
      type: p.paymentType,
      status: p.status,
      date: formatIndianDateTime(getEffectiveDate(p.paymentDate, p.createdAt), { year: undefined, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
    }));

    // Format Overdue Loans
    const formattedOverdue = overdueLoansList.slice(0, 10).map(l => ({
      id: l.id,
      customerId: l.customerId,
      name: l.name,
      phone: l.phone,
      daysOverdue: l.daysOverdue,
      pendingPeriods: l.pendingPeriods,
      periodLabel: l.periodLabel,
      amount: l.amount,
      repaymentType: l.repaymentType,
      nextDueDate: l.nextDueDate
    }));

    res.json({
      topStats: {
        totalInvestment: totalInvestmentAgg._sum.principalAmount || 0,
        totalInvestmentTrend: investmentTrend,
        totalInvestmentTrendValue: investmentTrendValue,
        remainingPrincipal: remainingPrincipalAgg._sum.remainingPrincipal || 0,
        remainingPrincipalTrend: remainingTrend,
        remainingPrincipalTrendValue: remainingTrendValue,
        totalInterestEarned: totalInterestAgg._sum.interestPaid || 0,
        totalInterestEarnedTrend: interestTrend,
        totalInterestEarnedTrendValue: interestTrendValue,
        activeCustomers: activeCustomersCount || 0,
        activeCustomersTrend: customerTrend,
        activeCustomersTrendValue: customerTrendValue
      },
      charts: {
        monthlyData,
        dailyCollections,
        weeklyCollections,
        loanDistribution,
        totalLoansCount
      },
      lists: {
        recentCollections: formattedCollections,
        overdueLoans: formattedOverdue
      }
    });

  } catch (error) {
    console.error('Failed to fetch dashboard summary:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard summary' });
  }
});

// --- REPORTS API ---
app.get('/api/reports', async (req, res) => {
  try {
    const [payments, loans] = await Promise.all([
      prisma.payment.findMany({
        include: { customer: { select: { name: true } } },
      }),
      prisma.loan.findMany({
        include: { customer: { select: { name: true } } },
      })
    ]);

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    // Filter current month data
    const currentMonthPayments = payments.filter(p => {
      const pd = new Date(p.paymentDate);
      return pd.getFullYear() === currentYear && pd.getMonth() === currentMonth;
    });

    const currentMonthLoans = loans.filter(l => {
      const ld = new Date(l.loanGivenDate);
      return ld.getFullYear() === currentYear && ld.getMonth() === currentMonth;
    });

    const totalDisbursed = currentMonthLoans.reduce((sum, l) => sum + (l.principalAmount || 0), 0);
    const totalCollected = currentMonthPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const totalInterest = currentMonthPayments.reduce((sum, p) => sum + (p.interestPaid || 0), 0);

    // --- WEEKLY BREAKDOWN FOR CURRENT MONTH (Week 1: 1-7, Week 2: 8-14, Week 3: 15-21, Week 4: 22-end) ---
    const weeks = [
      { name: 'Week 1', startDay: 1, endDay: 7 },
      { name: 'Week 2', startDay: 8, endDay: 14 },
      { name: 'Week 3', startDay: 15, endDay: 21 },
      { name: 'Week 4', startDay: 22, endDay: 31 }
    ];

    const weeklyData = weeks.map(w => {
      const disbursed = currentMonthLoans
        .filter(l => {
          const d = new Date(l.loanGivenDate).getDate();
          return d >= w.startDay && d <= w.endDay;
        })
        .reduce((sum, l) => sum + (l.principalAmount || 0), 0);

      const collected = currentMonthPayments
        .filter(p => {
          const d = new Date(p.paymentDate).getDate();
          return d >= w.startDay && d <= w.endDay;
        })
        .reduce((sum, p) => sum + (p.amount || 0), 0);

      const interest = currentMonthPayments
        .filter(p => {
          const d = new Date(p.paymentDate).getDate();
          return d >= w.startDay && d <= w.endDay;
        })
        .reduce((sum, p) => sum + (p.interestPaid || 0), 0);

      return { name: w.name, disbursed, collected, interest };
    });

    // --- MONTHLY DATA (Last 6 Months) ---
    const monthlyData = [];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(currentYear, currentMonth - i, 1);
      const monthName = months[d.getMonth()];
      const year = d.getFullYear();
      const monthIndex = d.getMonth();

      const collected = payments
        .filter(p => {
          const pd = new Date(p.paymentDate);
          return pd.getMonth() === monthIndex && pd.getFullYear() === year;
        })
        .reduce((sum, p) => sum + (p.amount || 0), 0);

      const disbursed = loans
        .filter(l => {
          const ld = new Date(l.loanGivenDate);
          return ld.getMonth() === monthIndex && ld.getFullYear() === year;
        })
        .reduce((sum, l) => sum + (l.principalAmount || 0), 0);

      const interest = payments
        .filter(p => {
          const pd = new Date(p.paymentDate);
          return pd.getMonth() === monthIndex && pd.getFullYear() === year;
        })
        .reduce((sum, p) => sum + (p.interestPaid || 0), 0);

      monthlyData.push({ name: monthName, disbursed, collected, interest });
    }

    // --- RECENT TRANSACTIONS ---
    const formattedPayments = payments.map(p => ({
      id: `PAY-${p.id.substring(0, 6).toUpperCase()}`,
      type: 'Collected',
      customer: p.customer?.name || 'Unknown',
      amount: p.amount,
      rawDate: getEffectiveDate(p.paymentDate, p.createdAt)
    }));

    const formattedLoans = loans.map(l => ({
      id: `LOAN-${l.id.substring(0, 6).toUpperCase()}`,
      type: 'Disbursed',
      customer: l.customer?.name || 'Unknown',
      amount: l.principalAmount,
      rawDate: getEffectiveDate(l.loanGivenDate, l.createdAt)
    }));

    const recentTransactions = [...formattedPayments, ...formattedLoans]
      .sort((a, b) => b.rawDate - a.rawDate)
      .slice(0, 50)
      .map(t => ({
        id: t.id,
        type: t.type,
        customer: t.customer,
        amount: t.amount,
        date: formatIndianDateTime(t.rawDate, { year: undefined, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
      }));

    res.json({
      summary: {
        totalDisbursed,
        totalCollected,
        totalInterest
      },
      weeklyData,
      monthlyData,
      recentTransactions
    });

  } catch (error) {
    console.error('Failed to fetch reports:', error);
    res.status(500).json({ error: 'Failed to fetch reports' });
  }
});

// --- NOTIFICATIONS API (Pending Payments Engine) ---
app.get('/api/notifications/pending', async (req, res) => {
  try {
    const activeLoans = await prisma.loan.findMany({
      where: { status: 'Active' },
      include: {
        customer: true,
        payments: true
      },
      orderBy: { loanGivenDate: 'asc' }
    });

    const now = new Date();
    const nowMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const pendingNotifications = [];

    for (const loan of activeLoans) {
      if (!loan.loanGivenDate) continue;
      if (loan.remainingPrincipal <= 0 || loan.status === 'Completed' || loan.status === 'Closed') continue;
      
      let periodLabel = 'Month(s)';
      let periodDays = 30;
      if (loan.repaymentType === 'Daily') { periodLabel = 'Day(s)'; periodDays = 1; }
      else if (loan.repaymentType === 'Weekly') { periodLabel = 'Week(s)'; periodDays = 7; }
      else if (loan.repaymentType === '10 Days') { periodLabel = 'Period(s)'; periodDays = 10; }

      const dueDate = loan.nextDueDate ? new Date(loan.nextDueDate) : addLoanPeriods(loan.loanGivenDate, 1, loan.repaymentType);
      const dueDateMidnight = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());

      if (nowMidnight.getTime() >= dueDateMidnight.getTime()) {
        const diffMs = nowMidnight.getTime() - dueDateMidnight.getTime();
        const diffDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
        const isDueToday = diffDays === 0;
        const pendingCount = isDueToday ? 0 : Math.floor((diffDays - 1) / periodDays) + 1;

        const dueDateFormatted = dueDate.toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          weekday: 'long',
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        });

        let pendingDaysText = '';
        if (pendingCount > 1) {
          const maxShow = Math.min(pendingCount, 7);
          const list = [];
          for (let i = 0; i < maxShow; i++) {
            const d = addLoanPeriods(dueDate, i, loan.repaymentType);
            const weekday = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long' });
            if (loan.repaymentType === 'Daily') {
              list.push(weekday);
            } else {
              const shortDate = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
              list.push(`${weekday} (${shortDate})`);
            }
          }
          pendingDaysText = list.join(', ') + (pendingCount > maxShow ? ` +${pendingCount - maxShow} more` : '');
        }

        pendingNotifications.push({
          id: loan.customer.id,
          loanId: loan.id,
          name: loan.customer.name,
          phone: loan.customer.phone,
          photoUrl: loan.customer.photoUrl || '',
          pendingDetails: isDueToday ? 'Due Today' : `${pendingCount} ${periodLabel} Pending`,
          isDueToday,
          pendingCount,
          dueDateFormatted,
          pendingDaysText,
          remainingBalance: loan.remainingPrincipal,
          loanAmount: loan.principalAmount,
          repaymentType: loan.repaymentType,
          loanGivenDate: loan.loanGivenDate,
          nextDueDate: loan.nextDueDate
        });
      }
    }

    res.json({
      count: pendingNotifications.length,
      notifications: pendingNotifications
    });
  } catch (error) {
    console.error('Failed to fetch pending notifications:', error);
    res.status(500).json({ error: 'Failed to fetch pending notifications' });
  }
});

// --- CUSTOMERS API ---
app.get('/api/customers', async (req, res) => {
  try {
    await ensureCustomerColumns();
    const customers = await prisma.customer.findMany({
      include: {
        loans: {
          orderBy: { loanGivenDate: 'desc' },
          take: 1,
          include: { _count: { select: { payments: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(customers.map((customer) => {
      const loan = customer.loans[0];
      return {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        location: customer.location || 'N/A',
        aadharNumber: customer.aadharNumber || '',
        photoUrl: customer.photoUrl || '',
        aadharPhotoUrl: customer.aadharPhotoUrl || '',
        status: customer.status,
        loanStatus: loan?.status ?? customer.status,
        loanAmount: loan?.principalAmount ?? 0,
        remainingBalance: loan?.remainingPrincipal ?? 0,
        repaymentType: loan?.repaymentType ?? 'N/A',
        interestRate: loan?.interestRate ?? 0,
        interestType: loan?.interestType ?? 'Monthly',
        loanGivenDate: loan?.loanGivenDate ?? null,
        nextDueDate: loan?.nextDueDate ?? null,
        holdAmount: Number(loan?.holdAmount) || 0,
        paymentsCount: loan?._count.payments ?? 0,
      };
    }));
  } catch (error) {
    console.error('Failed to fetch customers:', error);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

app.post('/api/customers', async (req, res) => {
  try {
    const { name, phone, location, aadharNumber, photoUrl, aadharPhotoUrl, loanAmount, repaymentType, loanGivenDate, interestRate, interestType } = req.body;
    const parsedLoanAmount = Number(loanAmount) || 0;
    const numInterestRate = Number(interestRate);
    const parsedInterestRate = (interestRate !== undefined && interestRate !== null && String(interestRate).trim() !== '' && !isNaN(numInterestRate))
      ? numInterestRate
      : 10;

    if (!name?.trim()) {
      return res.status(400).json({ error: 'Customer name is required' });
    }
    if (!phone?.trim()) {
      return res.status(400).json({ error: 'Contact number is required' });
    }
    if (!location?.trim()) {
      return res.status(400).json({ error: 'Place / Location is required' });
    }
    if (!loanAmount || parsedLoanAmount <= 0) {
      return res.status(400).json({ error: 'Initial loan amount is required and must be greater than 0' });
    }
    if (!repaymentType?.trim()) {
      return res.status(400).json({ error: 'Repayment schedule is required' });
    }
    if (!loanGivenDate) {
      return res.status(400).json({ error: 'Loan given date is required' });
    }

    const customer = await prisma.customer.create({
      data: {
        name: name.trim(),
        phone: phone?.trim() || 'N/A',
        location: location?.trim() || null,
        aadharNumber: aadharNumber?.trim() || null,
        photoUrl: photoUrl?.trim() || null,
        aadharPhotoUrl: aadharPhotoUrl?.trim() || null,
      },
    });

    if (parsedLoanAmount > 0) {
      const initialInterest = (parsedLoanAmount * parsedInterestRate) / 100;
      const loanDate = parseLoanOrPaymentDate(loanGivenDate);
      const initialDue = addLoanPeriods(loanDate, 1, repaymentType || 'Monthly');

      const loan = await prisma.loan.create({
        data: {
          customerId: customer.id,
          principalAmount: parsedLoanAmount,
          remainingPrincipal: parsedLoanAmount,
          interestRate: parsedInterestRate,
          interestType: interestType || 'Monthly',
          repaymentType: repaymentType || 'Monthly',
          loanGivenDate: loanDate,
          nextDueDate: initialDue,
          holdAmount: 0
        },
      });

      // Crucial Logic: Create the First Payment Record (Type: First Auto Interest, Date: Loan Given Date, Principal Paid: 0, Total Paid: Calculated Interest)
      if (initialInterest > 0) {
        await prisma.payment.create({
          data: {
            loanId: loan.id,
            customerId: customer.id,
            amount: initialInterest,
            principalPaid: 0,
            interestPaid: initialInterest,
            paymentType: 'First Auto Interest',
            paymentDate: loanDate,
            status: 'Completed'
          }
        });
      }
    }

    const newCustomer = await prisma.customer.findUnique({
      where: { id: customer.id },
      include: { loans: { include: { _count: { select: { payments: true } } } } },
    });

    const loan = newCustomer.loans[0];
    res.status(201).json({
      id: newCustomer.id,
      name: newCustomer.name,
      phone: newCustomer.phone,
      location: newCustomer.location || 'N/A',
      aadharNumber: newCustomer.aadharNumber || '',
      photoUrl: newCustomer.photoUrl || '',
      aadharPhotoUrl: newCustomer.aadharPhotoUrl || '',
      status: newCustomer.status,
      loanAmount: loan?.principalAmount ?? 0,
      remainingBalance: loan?.remainingPrincipal ?? 0,
      repaymentType: loan?.repaymentType ?? 'N/A',
      interestRate: loan?.interestRate ?? 0,
      interestType: loan?.interestType ?? 'Monthly',
      loanGivenDate: loan?.loanGivenDate ?? null,
      nextDueDate: loan?.nextDueDate ?? null,
      holdAmount: Number(loan?.holdAmount) || 0,
      paymentsCount: loan?._count.payments ?? 0,
    });
  } catch (error) {
    console.error('Failed to create customer:', error);
    res.status(500).json({ error: 'Failed to create customer' });
  }
});

app.delete('/api/customers/:id', async (req, res) => {
  try {
    await prisma.payment.deleteMany({ where: { customerId: req.params.id } });
    await prisma.loan.deleteMany({ where: { customerId: req.params.id } });
    await prisma.customer.delete({ where: { id: req.params.id } });
    res.status(204).end();
  } catch (error) {
    console.error('Failed to delete customer:', error);
    res.status(500).json({ error: 'Failed to delete customer' });
  }
});

app.put('/api/customers/:id', async (req, res) => {
  try {
    const { 
      name, 
      phone, 
      location, 
      aadharNumber, 
      photoUrl,
      aadharPhotoUrl,
      loanAmount, 
      interestRate, 
      interestType, 
      repaymentType, 
      loanGivenDate 
    } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ error: 'Customer name is required' });
    }
    if (!phone?.trim()) {
      return res.status(400).json({ error: 'Contact number is required' });
    }
    if (!location?.trim()) {
      return res.status(400).json({ error: 'Place / Location is required' });
    }

    const parsedLoanAmount = loanAmount !== undefined && loanAmount !== '' ? (Number(loanAmount) || 0) : undefined;
    const parsedInterestRate = interestRate !== undefined && interestRate !== '' ? (Number(interestRate) || 0) : undefined;

    if (parsedLoanAmount !== undefined && parsedLoanAmount <= 0) {
      return res.status(400).json({ error: 'Initial loan amount is required and must be greater than 0' });
    }
    if (repaymentType !== undefined && !repaymentType?.trim()) {
      return res.status(400).json({ error: 'Repayment schedule is required' });
    }
    if (loanGivenDate !== undefined && !loanGivenDate) {
      return res.status(400).json({ error: 'Loan given date is required' });
    }

    await prisma.customer.update({
      where: { id: req.params.id },
      data: {
        name: name.trim(),
        phone: phone?.trim() || 'N/A',
        location: location?.trim() || null,
        aadharNumber: aadharNumber?.trim() || null,
        photoUrl: photoUrl?.trim() || null,
        aadharPhotoUrl: aadharPhotoUrl?.trim() || null,
      },
    });

    // Check if customer already has a loan
    const existingLoan = await prisma.loan.findFirst({
      where: { customerId: req.params.id },
      orderBy: { loanGivenDate: 'desc' },
      include: { payments: true }
    });

    if (existingLoan) {
      const loanDate = loanGivenDate ? parseLoanOrPaymentDate(loanGivenDate) : existingLoan.loanGivenDate;
      const newPrincipal = parsedLoanAmount !== undefined ? parsedLoanAmount : existingLoan.principalAmount;
      const totalPrincipalPaid = existingLoan.payments.reduce((sum, p) => sum + (Number(p.principalPaid) || 0), 0);
      const newRemainingPrincipal = Math.max(0, newPrincipal - totalPrincipalPaid);
      const newStatus = newRemainingPrincipal === 0 ? 'Completed' : (existingLoan.status === 'Completed' ? 'Active' : existingLoan.status);

      await prisma.loan.update({
        where: { id: existingLoan.id },
        data: {
          principalAmount: newPrincipal,
          remainingPrincipal: newRemainingPrincipal,
          status: newStatus,
          interestRate: parsedInterestRate !== undefined ? parsedInterestRate : existingLoan.interestRate,
          interestType: interestType || existingLoan.interestType,
          repaymentType: repaymentType || existingLoan.repaymentType,
          loanGivenDate: loanDate,
        }
      });

      await recalculateLoanSchedule(existingLoan.id);
    } else if (parsedLoanAmount !== undefined && parsedLoanAmount > 0) {
      const loanDate = parseLoanOrPaymentDate(loanGivenDate);
      const initialInterest = (parsedLoanAmount * (parsedInterestRate || 0)) / 100;
      const loan = await prisma.loan.create({
        data: {
          customerId: req.params.id,
          principalAmount: parsedLoanAmount,
          remainingPrincipal: parsedLoanAmount,
          interestRate: parsedInterestRate || 0,
          interestType: interestType || 'Monthly',
          repaymentType: repaymentType || 'Monthly',
          loanGivenDate: loanDate,
          nextDueDate: addLoanPeriods(loanDate, 1, repaymentType || 'Monthly'),
          holdAmount: 0,
        }
      });

      if (initialInterest > 0) {
        await prisma.payment.create({
          data: {
            loanId: loan.id,
            customerId: req.params.id,
            amount: initialInterest,
            principalPaid: 0,
            interestPaid: initialInterest,
            paymentType: 'First Auto Interest',
            paymentDate: loanDate,
            status: 'Completed'
          }
        });
      }
    }

    const updatedCustomer = await prisma.customer.findUnique({
      where: { id: req.params.id },
      include: {
        loans: {
          orderBy: { loanGivenDate: 'desc' },
          take: 1,
          include: { _count: { select: { payments: true } } },
        },
      }
    });

    const loan = updatedCustomer.loans[0];
    res.json({
      id: updatedCustomer.id,
      name: updatedCustomer.name,
      phone: updatedCustomer.phone,
      location: updatedCustomer.location || 'N/A',
      aadharNumber: updatedCustomer.aadharNumber || '',
      photoUrl: updatedCustomer.photoUrl || '',
      aadharPhotoUrl: updatedCustomer.aadharPhotoUrl || '',
      status: updatedCustomer.status,
      loanAmount: loan?.principalAmount ?? 0,
      remainingBalance: loan?.remainingPrincipal ?? 0,
      repaymentType: loan?.repaymentType ?? 'N/A',
      interestRate: loan?.interestRate ?? 0,
      interestType: loan?.interestType ?? 'Monthly',
      loanGivenDate: loan?.loanGivenDate ?? null,
      nextDueDate: loan?.nextDueDate ?? null,
      holdAmount: Number(loan?.holdAmount) || 0,
      paymentsCount: loan?._count.payments ?? 0,
    });
  } catch (error) {
    console.error('Failed to update customer:', error);
    res.status(500).json({ error: 'Failed to update customer' });
  }
});

app.get('/api/customers/:id', async (req, res) => {
  try {
    const customer = await prisma.customer.findUnique({
      where: { id: req.params.id },
      include: {
        loans: {
          orderBy: { loanGivenDate: 'desc' },
          take: 1, // Get the most recent loan
          include: {
            payments: {
              orderBy: { paymentDate: 'desc' }
            }
          }
        }
      }
    });

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    const loan = customer.loans[0];

    let formattedLoan = null;
    let paymentHistory = [];

    if (loan) {
      formattedLoan = {
        loanId: loan.id,
        principalAmount: loan.principalAmount,
        interestType: loan.interestType,
        interestRate: loan.interestRate,
        remainingPrincipal: loan.remainingPrincipal,
        repaymentType: loan.repaymentType,
        startDate: formatIndianDate(loan.loanGivenDate),
        nextDueDate: loan.nextDueDate ? formatIndianDate(loan.nextDueDate) : 'N/A',
        rawNextDueDate: loan.nextDueDate,
        holdAmount: Number(loan.holdAmount) || 0,
        status: loan.status
      };

      paymentHistory = loan.payments.map(p => ({
        id: p.id,
        date: formatIndianDateTime(getEffectiveDate(p.paymentDate, p.createdAt)),
        rawDate: p.paymentDate,
        totalPaid: p.amount,
        interestPart: p.interestPaid,
        principalPart: p.principalPaid,
        mode: p.paymentType,
        status: p.status
      }));
    }

    res.json({
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      altPhone: 'N/A',
      location: customer.location || 'N/A',
      address: customer.location || 'N/A',
      occupation: 'Not Provided',
      aadharNumber: customer.aadharNumber || 'Not Provided',
      photoUrl: customer.photoUrl || '',
      aadharPhotoUrl: customer.aadharPhotoUrl || '',
      panNumber: 'Not Provided',
      status: customer.status,
      joinedDate: formatIndianDate(customer.createdAt),
      loan: formattedLoan,
      paymentHistory: paymentHistory
    });
  } catch (error) {
    console.error('Failed to fetch customer profile:', error);
    res.status(500).json({ error: 'Failed to fetch customer profile' });
  }
});

// --- LOANS API ---
app.get('/api/loans', async (req, res) => {
  try {
    const loans = await prisma.loan.findMany({
      include: {
        customer: true,
        payments: true
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(loans);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch loans' });
  }
});

app.post('/api/loans', async (req, res) => {
  try {
    const { customerId, principalAmount, interestRate, interestType, repaymentType, loanGivenDate } = req.body;
    const parsedPrincipal = Number(principalAmount) || 0;
    const numInterestRate = Number(interestRate);
    const parsedRate = (interestRate !== undefined && interestRate !== null && String(interestRate).trim() !== '' && !isNaN(numInterestRate))
      ? numInterestRate
      : 10;
    const loanDate = parseLoanOrPaymentDate(loanGivenDate);
    const initialDue = addLoanPeriods(loanDate, 1, repaymentType || 'Monthly');

    const newLoan = await prisma.loan.create({
      data: {
        customerId,
        principalAmount: parsedPrincipal,
        remainingPrincipal: parsedPrincipal,
        interestRate: parsedRate,
        interestType: interestType || 'Monthly',
        repaymentType: repaymentType || 'Monthly',
        loanGivenDate: loanDate,
        nextDueDate: initialDue,
        status: 'Active',
        holdAmount: 0
      }
    });

    await prisma.customer.update({
      where: { id: customerId },
      data: { status: 'Active' }
    });

    const initialInterest = (parsedPrincipal * parsedRate) / 100;
    if (initialInterest > 0) {
      await prisma.payment.create({
        data: {
          loanId: newLoan.id,
          customerId,
          amount: initialInterest,
          principalPaid: 0,
          interestPaid: initialInterest,
          paymentType: 'First Auto Interest',
          paymentDate: loanDate,
          status: 'Completed'
        }
      });
    }

    res.status(201).json(newLoan);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create loan' });
  }
});

// --- PAYMENTS API ---
app.get('/api/payments', async (req, res) => {
  try {
    const payments = await prisma.payment.findMany({
      orderBy: { paymentDate: 'desc' },
      take: 50,
      include: {
        customer: { select: { name: true } },
        loan: { select: { principalAmount: true, remainingPrincipal: true, repaymentType: true, holdAmount: true, nextDueDate: true } }
      }
    });
    res.json(payments);
  } catch (error) {
    console.error('Failed to fetch payments:', error);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

app.post('/api/payments', async (req, res) => {
  try {
    const { loanId, customerId, amount, principalPaid, interestPaid, paymentType, paymentDate } = req.body;

    const parsedAmount = Number(amount) || 0;
    const pDate = parseLoanOrPaymentDate(paymentDate);

    // 1. Fetch current loan
    const loan = await prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan) throw new Error('Loan not found');

    let createdPayments = [];
    let updatedLoan;

    // Cycle installment size (1% daily for Daily loans, otherwise loan interestRate / 10% standard rule)
    const installmentUnit = getCycleInstallmentUnit(loan);
    const periodicInterest = getCyclePeriodicInterest(loan);
    const currentHold = Number(loan.holdAmount) || 0;

    let cyclesCount = 0;

    if (paymentType === 'Principal Only') {
      const parsedPrincipal = Number(principalPaid || parsedAmount) || 0;
      const totalAvailable = parsedPrincipal + currentHold;
      cyclesCount = installmentUnit > 0 ? Math.floor(totalAvailable / installmentUnit) : 0;

      const payment = await prisma.payment.create({
        data: {
          loanId,
          customerId,
          amount: parsedPrincipal,
          principalPaid: parsedPrincipal,
          interestPaid: 0,
          paymentType: 'Principal Only',
          paymentDate: pDate,
          status: 'Completed'
        }
      });
      createdPayments.push(payment);
    } else {
      // Only full cycle payments (>= cycleUnit) advance the schedule; partial payments go to Hold without auto-consuming previous Hold
      const cycleUnit = periodicInterest > 0 ? periodicInterest : 500;
      cyclesCount = Math.floor(parsedAmount / cycleUnit);

      if (cyclesCount > 0) {
        const p = await prisma.payment.create({
          data: {
            loanId,
            customerId,
            amount: parsedAmount,
            principalPaid: 0,
            interestPaid: parsedAmount,
            paymentType: cyclesCount > 1 ? `Interest (${cyclesCount} Cycles)` : 'Interest Only',
            paymentDate: pDate,
            status: 'Completed'
          }
        });
        createdPayments.push(p);
      } else {
        // Cash paid is less than 1 full cycle; total amount goes to Hold Area
        const p = await prisma.payment.create({
          data: {
            loanId,
            customerId,
            amount: parsedAmount,
            principalPaid: 0,
            interestPaid: 0,
            paymentType: 'Hold Balance Deposit',
            paymentDate: pDate,
            status: 'Completed'
          }
        });
        createdPayments.push(p);
      }
    }

    // Single source of truth: recalculate loan schedule and queue status from database
    updatedLoan = await recalculateLoanSchedule(loanId);

    res.status(201).json({
      payment: createdPayments[0],
      payments: createdPayments,
      updatedLoan,
      cyclesCovered: cyclesCount,
      installmentUnit: paymentType === 'Principal Only' ? installmentUnit : periodicInterest,
      holdAmount: updatedLoan.holdAmount,
      nextDueDate: updatedLoan.nextDueDate
    });
  } catch (error) {
    console.error('Failed to process payment:', error);
    res.status(500).json({ error: 'Failed to process payment' });
  }
});

function getCycleInstallmentUnit(loan) {
  if (loan.repaymentType === 'Weekly') {
    return (Number(loan.principalAmount) / 10) || 500;
  }
  if (loan.repaymentType === 'Daily') {
    return (Number(loan.principalAmount) / 100) || 50;
  }
  const rate = Number(loan.interestRate) || 10;
  return (Number(loan.principalAmount) * rate) / 100 || 500;
}

function getCyclePeriodicInterest(loan) {
  if (loan.repaymentType === 'Weekly') {
    return (Number(loan.principalAmount) / 10) || 500;
  }
  if (loan.repaymentType === 'Daily') {
    return (Number(loan.principalAmount) / 100) || 50;
  }
  const rate = Number(loan.interestRate) || 10;
  return (Number(loan.remainingPrincipal) * rate) / 100;
}

// Helper function to recalculate loan schedule, remaining balance, status, hold amount, and queue-based nextDueDate
async function recalculateLoanSchedule(loanId) {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    include: { payments: { orderBy: { paymentDate: 'asc' } } }
  });
  if (!loan) return null;

  // 1. Calculate remaining principal and status
  const totalPrincipalPaid = loan.payments.reduce((sum, p) => sum + (Number(p.principalPaid) || 0), 0);
  const newRemainingPrincipal = Math.max(0, loan.principalAmount - totalPrincipalPaid);
  const newStatus = newRemainingPrincipal === 0 ? 'Completed' : (loan.status === 'Completed' ? 'Active' : loan.status);

  // 2. Calculate cycle installment size (1% daily for Daily loans, otherwise loan interestRate)
  const installmentUnit = getCycleInstallmentUnit(loan);

  // 3. Regular payments that count toward cycles (excluding First Auto Interest and Hold Balance Deposits)
  const regularPayments = loan.payments.filter(p => p.paymentType !== 'First Auto Interest');
  let cyclesCovered = 0;
  let newHoldAmount = 0;

  for (const p of regularPayments) {
    const amt = Number(p.amount) || 0;
    if (p.paymentType === 'Hold Balance Deposit') {
      newHoldAmount += amt;
    } else {
      cyclesCovered += Math.floor(amt / installmentUnit);
      newHoldAmount += (amt % installmentUnit);
    }

    // Roll accumulated hold/advance balance into full cycles once it reaches installmentUnit
    if (installmentUnit > 0 && newHoldAmount >= installmentUnit) {
      cyclesCovered += Math.floor(newHoldAmount / installmentUnit);
      newHoldAmount = newHoldAmount % installmentUnit;
    }
  }

  // 4. Queue advancement from the very first scheduled due date
  const initialDueDate = addLoanPeriods(loan.loanGivenDate, 1, loan.repaymentType);
  const newNextDueDate = addLoanPeriods(initialDueDate, cyclesCovered, loan.repaymentType);

  return await prisma.loan.update({
    where: { id: loanId },
    data: {
      remainingPrincipal: newRemainingPrincipal,
      status: newStatus,
      holdAmount: newHoldAmount,
      nextDueDate: newNextDueDate
    }
  });
}

const recalculateLoanBalance = recalculateLoanSchedule;

app.put('/api/payments/:id', async (req, res) => {
  try {
    const { amount, principalPaid, interestPaid, paymentType, paymentDate } = req.body;

    const existingPayment = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!existingPayment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    const loan = await prisma.loan.findUnique({ where: { id: existingPayment.loanId } });
    let parsedPrincipal = principalPaid !== undefined ? Number(principalPaid) : existingPayment.principalPaid;
    let parsedInterest = interestPaid !== undefined ? Number(interestPaid) : existingPayment.interestPaid;
    const parsedAmount = amount !== undefined ? Number(amount) : (parsedPrincipal + parsedInterest);
    const pDate = paymentDate ? parseLoanOrPaymentDate(paymentDate) : existingPayment.paymentDate;
    let pType = paymentType || existingPayment.paymentType;

    // Automatically reclassify between Hold Balance Deposit and Interest Only when edited
    if (loan && pType !== 'First Auto Interest' && pType !== 'Principal Only') {
      const cycleUnit = getCyclePeriodicInterest(loan) || getCycleInstallmentUnit(loan);
      const cyclesCount = cycleUnit > 0 ? Math.floor(parsedAmount / cycleUnit) : 0;
      if (cyclesCount > 0) {
        pType = cyclesCount > 1 ? `Interest (${cyclesCount} Cycles)` : 'Interest Only';
        parsedInterest = parsedAmount;
        parsedPrincipal = 0;
      } else {
        pType = 'Hold Balance Deposit';
        parsedInterest = 0;
        parsedPrincipal = 0;
      }
    }

    const updatedPayment = await prisma.payment.update({
      where: { id: req.params.id },
      data: {
        amount: parsedAmount,
        principalPaid: parsedPrincipal,
        interestPaid: parsedInterest,
        paymentType: pType,
        paymentDate: pDate
      }
    });

    const updatedLoan = await recalculateLoanSchedule(existingPayment.loanId);

    res.json({
      message: 'Payment updated successfully',
      payment: updatedPayment,
      loan: updatedLoan
    });
  } catch (error) {
    console.error('Failed to update payment:', error);
    res.status(500).json({ error: 'Failed to update payment' });
  }
});

app.delete('/api/payments/:id', async (req, res) => {
  try {
    const payment = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    await prisma.payment.delete({ where: { id: req.params.id } });
    const updatedLoan = await recalculateLoanSchedule(payment.loanId);

    res.json({
      message: 'Payment deleted successfully',
      loan: updatedLoan
    });
  } catch (error) {
    console.error('Failed to delete payment:', error);
    res.status(500).json({ error: 'Failed to delete payment' });
  }
});

// --- SETTINGS & AUTH API ---
const ensureSettingsTable = async () => {
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "SystemSetting" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
        "businessName" TEXT NOT NULL DEFAULT 'AK Finance',
        "adminName" TEXT NOT NULL DEFAULT 'Admin User',
        "email" TEXT NOT NULL DEFAULT 'admin@akfinance.com',
        "phone" TEXT NOT NULL DEFAULT '+91 9876543210',
        "address" TEXT NOT NULL DEFAULT 'Madurai, Tamil Nadu',
        "defaultInterestRate" DOUBLE PRECISION NOT NULL DEFAULT 10,
        "language" TEXT NOT NULL DEFAULT 'en',
        "adminPassword" TEXT NOT NULL DEFAULT 'admin2026',
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await prisma.$executeRawUnsafe(`
      INSERT INTO "SystemSetting" ("id", "businessName", "adminName", "email", "phone", "address", "defaultInterestRate", "language", "adminPassword")
      VALUES ('default', 'AK Finance', 'Admin User', 'admin@akfinance.com', '+91 9876543210', 'Madurai, Tamil Nadu', 10, 'en', 'admin2026')
      ON CONFLICT ("id") DO NOTHING;
    `);
  } catch (err) {
    console.error('Error ensuring SystemSetting table:', err);
  }
};

ensureSettingsTable();

app.get('/api/settings', async (req, res) => {
  try {
    await ensureSettingsTable();
    const rows = await prisma.$queryRawUnsafe(`
      SELECT "id", "businessName", "adminName", "email", "phone", "address", "defaultInterestRate", "language", "updatedAt"
      FROM "SystemSetting"
      WHERE "id" = 'default'
      LIMIT 1
    `);
    if (!rows || rows.length === 0) {
      return res.json({
        businessName: 'AK Finance',
        adminName: 'Admin User',
        email: 'admin@akfinance.com',
        phone: '+91 9876543210',
        address: 'Madurai, Tamil Nadu',
        defaultInterestRate: 10,
        language: 'en'
      });
    }
    res.json(rows[0]);
  } catch (error) {
    console.error('Failed to get settings:', error);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

app.put('/api/settings', async (req, res) => {
  try {
    await ensureSettingsTable();
    const { businessName, adminName, email, phone, address, defaultInterestRate, language } = req.body;
    
    await prisma.$executeRawUnsafe(`
      UPDATE "SystemSetting"
      SET 
        "businessName" = COALESCE($1, "businessName"),
        "adminName" = COALESCE($2, "adminName"),
        "email" = COALESCE($3, "email"),
        "phone" = COALESCE($4, "phone"),
        "address" = COALESCE($5, "address"),
        "defaultInterestRate" = COALESCE($6, "defaultInterestRate"),
        "language" = COALESCE($7, "language"),
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = 'default'
    `, 
      businessName ?? null, 
      adminName ?? null, 
      email ?? null, 
      phone ?? null, 
      address ?? null, 
      defaultInterestRate !== undefined ? Number(defaultInterestRate) : null, 
      language ?? null
    );

    const rows = await prisma.$queryRawUnsafe(`
      SELECT "id", "businessName", "adminName", "email", "phone", "address", "defaultInterestRate", "language", "updatedAt"
      FROM "SystemSetting"
      WHERE "id" = 'default'
      LIMIT 1
    `);
    res.json({ message: 'Settings updated successfully', settings: rows[0] });
  } catch (error) {
    console.error('Failed to update settings:', error);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

app.put('/api/settings/password', async (req, res) => {
  try {
    await ensureSettingsTable();
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }

    const rows = await prisma.$queryRawUnsafe(`SELECT "adminPassword" FROM "SystemSetting" WHERE "id" = 'default' LIMIT 1`);
    const savedPassword = rows[0]?.adminPassword || 'admin2026';

    if (currentPassword !== savedPassword) {
      return res.status(400).json({ error: 'Current password does not match.' });
    }

    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters.' });
    }

    await prisma.$executeRawUnsafe(`
      UPDATE "SystemSetting"
      SET "adminPassword" = $1, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = 'default'
    `, newPassword);

    res.json({ message: 'Password updated successfully' });
  } catch (error) {
    console.error('Failed to update password:', error);
    res.status(500).json({ error: 'Failed to update password' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    await ensureSettingsTable();
    const { username, password } = req.body;

    const rows = await prisma.$queryRawUnsafe(`SELECT "adminName", "email", "adminPassword" FROM "SystemSetting" WHERE "id" = 'default' LIMIT 1`);
    const setting = rows[0] || { adminName: 'Admin User', email: 'admin@akfinance.com', adminPassword: 'admin2026' };

    const isValidUser = (username === 'admin' || username === setting.email || username === setting.adminName);
    const isValidPass = (password === setting.adminPassword);

    if (isValidUser && isValidPass) {
      return res.json({ success: true, username: setting.adminName || 'Admin' });
    }

    res.status(401).json({ error: 'Invalid username or password' });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Serve frontend static build and handle SPA fallback for non-API routes (if dist folder exists)
const distPath = path.join(__dirname, '../dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));

  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      return res.sendFile(path.join(distPath, 'index.html'));
    }
    next();
  });
}

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});


