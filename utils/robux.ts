/** Your Robux: where it came from and where it went. */
import { api, get, type Page } from './roblox';

export const TRANSACTION_TYPES = [
  { id: 'Purchase', label: 'Purchases' },
  { id: 'Sale', label: 'Sales' },
  { id: 'CurrencyPurchase', label: 'Robux bought' },
  { id: 'PremiumStipend', label: 'Premium' },
  { id: 'TradeRobux', label: 'Trades' },
  { id: 'GroupPayout', label: 'Community payouts' },
  { id: 'AffiliateSale', label: 'Commissions' },
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number]['id'];

export interface Transaction {
  id: string;
  created: string;
  pending: boolean;
  amount: number;
  /** Who it was with: a user, a community, or Roblox. */
  agent: { id: number; type: string; name: string } | null;
  /** What it was for, when Roblox says. */
  details: { id: number; name: string; type: string } | null;
}

export async function getTransactions(
  userId: number,
  type: TransactionType,
  cursor?: string | null,
): Promise<Page<Transaction>> {
  const res = await get<{
    data: {
      id?: number | string;
      idHash?: string;
      created: string;
      isPending?: boolean;
      agent?: { id: number; type: string; name: string };
      details?: { id: number; name: string; type: string };
      currency?: { amount: number };
    }[];
    nextPageCursor: string | null;
  }>(
    api(
      'economy',
      `/v2/users/${userId}/transactions?transactionType=${type}&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),
  );
  return {
    items: res.data.map((t, i) => ({
      id: String(t.idHash ?? t.id ?? `${t.created}-${i}`),
      created: t.created,
      pending: !!t.isPending,
      amount: t.currency?.amount ?? 0,
      agent: t.agent ?? null,
      details: t.details?.name ? t.details : null,
    })),
    next: res.nextPageCursor,
  };
}

export type TimeFrame = 'Day' | 'Week' | 'Month' | 'Year';

export interface Totals {
  incoming: number;
  outgoing: number;
  pending: number;
  lines: { label: string; amount: number }[];
}

const TOTAL_LABELS: [key: string, label: string][] = [
  ['salesTotal', 'Sales'],
  ['affiliateSalesTotal', 'Commissions'],
  ['groupPayoutsTotal', 'Community payouts'],
  ['currencyPurchasesTotal', 'Robux bought'],
  ['premiumStipendsTotal', 'Premium stipends'],
  ['premiumPayoutsTotal', 'Premium payouts'],
  ['tradeSystemEarningsTotal', 'Trades in'],
  ['purchasesTotal', 'Purchases'],
  ['tradeSystemCostsTotal', 'Trades out'],
  ['adSpendTotal', 'Ads'],
  ['developerExchangeTotal', 'DevEx'],
];

export async function getTotals(userId: number, timeFrame: TimeFrame): Promise<Totals> {
  const res = await get<Record<string, number>>(
    api('economy', `/v2/users/${userId}/transaction-totals?timeFrame=${timeFrame}&transactionType=summary`),
  );
  return {
    incoming: res.incomingRobuxTotal ?? 0,
    outgoing: res.outgoingRobuxTotal ?? 0,
    pending: res.pendingRobuxTotal ?? 0,
    lines: TOTAL_LABELS.map(([k, label]) => ({ label, amount: res[k] ?? 0 })).filter((l) => l.amount !== 0),
  };
}
