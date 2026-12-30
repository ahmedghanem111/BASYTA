import { getDirection, translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LoadingView } from '../components/LoadingView';
import { captainApiFetch } from '../lib/apiClient';
import { useCaptainStore } from '../store/useAppStore';
import { captainFont, captainTheme } from '../theme/theme';

type SectionTab = 'wallet' | 'history' | 'payments' | 'settlements';
type PaymentMethod = 'CASH_HANDOVER' | 'BANK_TRANSFER' | 'E_WALLET_TRANSFER';

interface WalletResponse {
  currency: string;
  economicEntitlements: string;
  directCashCollected: string;
  heldByPlatform: string;
  platformDebt: string;
  netBalance: string;
  totalConfirmedPayments: string;
  financialRestricted: boolean;
  debtThreshold: { configured: boolean; amount: string | null };
}

interface PaginatedItems<T> {
  items: T[];
  total: number;
}

export const CaptainFinanceScreen: React.FC = () => {
  const { locale } = useCaptainStore();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<SectionTab>('wallet');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [objSettlementId, setObjSettlementId] = useState('');
  const [objReason, setObjReason] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const walletQuery = useQuery({
    queryKey: ['captain-wallet'],
    queryFn: () => captainApiFetch<WalletResponse>('/captain/wallet'),
  });

  const historyQuery = useQuery({
    queryKey: ['captain-wallet-history'],
    queryFn: () => captainApiFetch<PaginatedItems<Record<string, unknown>>>('/captain/wallet/transactions?page=1&limit=20'),
    enabled: tab === 'history',
  });

  const paymentsQuery = useQuery({
    queryKey: ['captain-payments'],
    queryFn: () => captainApiFetch<PaginatedItems<Record<string, unknown>>>('/captain/payments?page=1&limit=20'),
    enabled: tab === 'payments',
  });

  const settlementsQuery = useQuery({
    queryKey: ['captain-settlements'],
    queryFn: () => captainApiFetch<PaginatedItems<Record<string, unknown>>>('/captain/settlements?page=1&limit=20'),
    enabled: tab === 'settlements',
  });

  const objectionsQuery = useQuery({
    queryKey: ['captain-objections'],
    queryFn: () => captainApiFetch<PaginatedItems<Record<string, unknown>>>('/captain/settlement-objections?page=1&limit=20'),
    enabled: tab === 'settlements',
  });

  const submitPaymentMutation = useMutation({
    mutationFn: () =>
      captainApiFetch('/captain/payments', {
        method: 'POST',
        body: JSON.stringify({
          amount: payAmount,
          method: payMethod,
          reference: payRef || undefined,
          idempotencyKey: `cap-pay-${Date.now()}`,
        }),
      }),
    onSuccess: () => {
      setPayAmount('');
      setPayRef('');
      setStatusMessage(translate(locale, 'financial.submitPayment'));
      void queryClient.invalidateQueries({ queryKey: ['captain-payments'] });
    },
    onError: (err: Error) => setStatusMessage(err.message),
  });

  const submitObjectionMutation = useMutation({
    mutationFn: () =>
      captainApiFetch(`/captain/settlements/${objSettlementId}/objections`, {
        method: 'POST',
        body: JSON.stringify({ reason: objReason }),
      }),
    onSuccess: () => {
      setObjReason('');
      setStatusMessage(translate(locale, 'financial.submitObjection'));
      void queryClient.invalidateQueries({ queryKey: ['captain-objections'] });
    },
    onError: (err: Error) => setStatusMessage(err.message),
  });

  if (walletQuery.isLoading) {
    return <LoadingView />;
  }

  const wallet = walletQuery.data;
  const currency = translate(locale, 'financial.currency');

  return (
    <ScrollView style={[styles.container, { direction: getDirection(locale) }]}>
      <Text style={styles.header}>{translate(locale, 'financial.walletTitle')}</Text>

      {wallet?.financialRestricted && (
        <View style={styles.restrictionCard}>
          <Text style={styles.restrictionTitle}>
            {translate(locale, 'financial.financialRestrictionTitle')}
          </Text>
          <Text style={styles.restrictionBody}>
            {translate(locale, 'financial.platformDebt')}: {wallet.platformDebt} {currency} / {wallet.debtThreshold.amount ?? '-'} {currency}
          </Text>
          <Text style={styles.restrictionBody}>
            {translate(locale, 'financial.financialRestrictionNote')}
          </Text>
          <Pressable style={styles.payNowButton} onPress={() => setTab('payments')}>
            <Text style={styles.payNowText}>{translate(locale, 'financial.submitPayment')}</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.tabRow}>
        {(['wallet', 'history', 'payments', 'settlements'] as SectionTab[]).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={[styles.tabBtn, tab === t && styles.tabBtnActive]}
          >
            <Text style={styles.tabText}>
              {t === 'wallet'
                ? translate(locale, 'financial.overviewTitle')
                : t === 'history'
                  ? translate(locale, 'financial.ledger')
                  : t === 'payments'
                    ? translate(locale, 'financial.payments')
                    : translate(locale, 'financial.settlements')}
            </Text>
          </Pressable>
        ))}
      </View>

      {statusMessage && <Text style={styles.statusText}>{statusMessage}</Text>}

      {tab === 'wallet' && wallet && (
        <View style={styles.card}>
          <WalletRow label={translate(locale, 'financial.economicEntitlements')} value={`${wallet.economicEntitlements} ${currency}`} />
          <WalletRow label={translate(locale, 'financial.directCashCollected')} value={`${wallet.directCashCollected} ${currency}`} />
          <WalletRow label={translate(locale, 'financial.heldByPlatform')} value={`${wallet.heldByPlatform} ${currency}`} />
          <WalletRow label={translate(locale, 'financial.platformDebt')} value={`${wallet.platformDebt} ${currency}`} />
          <WalletRow label={translate(locale, 'financial.netBalance')} value={`${wallet.netBalance} ${currency}`} />
          <WalletRow label={translate(locale, 'financial.confirmedPayments')} value={`${wallet.totalConfirmedPayments} ${currency}`} />
        </View>
      )}

      {tab === 'history' && (
        <View style={styles.card}>
          {(historyQuery.data?.items ?? []).length === 0 ? (
            <Text style={styles.muted}>{translate(locale, 'financial.noRecords')}</Text>
          ) : (
            (historyQuery.data?.items ?? []).map((item) => (
              <View key={String(item.id)} style={styles.listRow}>
                <Text style={styles.rowTitle}>{String(item.transactionType)} — {String(item.accountCode)}</Text>
                <Text style={styles.muted}>DR {String(item.debitAmount)} / CR {String(item.creditAmount)} {currency}</Text>
              </View>
            ))
          )}
        </View>
      )}

      {tab === 'payments' && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{translate(locale, 'financial.submitPayment')}</Text>
          <View style={styles.tabRow}>
            {(['BANK_TRANSFER', 'E_WALLET_TRANSFER', 'CASH_HANDOVER'] as PaymentMethod[]).map((m) => (
              <Pressable key={m} onPress={() => setPayMethod(m)} style={[styles.tabBtn, payMethod === m && styles.tabBtnActive]}>
                <Text style={styles.tabText}>
                  {m === 'BANK_TRANSFER'
                    ? translate(locale, 'financial.bankTransfer')
                    : m === 'E_WALLET_TRANSFER'
                      ? translate(locale, 'financial.eWalletTransfer')
                      : translate(locale, 'financial.cashHandover')}
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            style={styles.input}
            placeholder="100.00"
            value={payAmount}
            onChangeText={setPayAmount}
            keyboardType="decimal-pad"
          />
          <TextInput
            style={styles.input}
            placeholder={translate(locale, 'financial.paymentReference')}
            value={payRef}
            onChangeText={setPayRef}
          />
          <Pressable
            style={styles.primaryButton}
            onPress={() => submitPaymentMutation.mutate()}
            disabled={submitPaymentMutation.isPending}
          >
            <Text style={styles.primaryButtonText}>{translate(locale, 'financial.submitPayment')}</Text>
          </Pressable>

          {(paymentsQuery.data?.items ?? []).map((p) => (
            <View key={String(p.id)} style={styles.listRow}>
              <Text style={styles.rowTitle}>{String(p.paymentNumber)} — {String(p.amount)} {currency}</Text>
              <Text style={styles.muted}>{String(p.method)} | {String(p.status)}</Text>
            </View>
          ))}
        </View>
      )}

      {tab === 'settlements' && (
        <View style={styles.card}>
          {(settlementsQuery.data?.items ?? []).map((s) => (
            <Pressable key={String(s.id)} style={styles.listRow} onPress={() => setObjSettlementId(String(s.id))}>
              <Text style={styles.rowTitle}>{String(s.periodKey)} — {String(s.status)}</Text>
              <Text style={styles.muted}>
                {translate(locale, 'financial.platformDebt')}: {String(s.outstandingDebt)} {currency}
              </Text>
            </Pressable>
          ))}

          <Text style={styles.sectionTitle}>{translate(locale, 'financial.submitObjection')}</Text>
          <TextInput
            style={styles.input}
            placeholder="Settlement ID"
            value={objSettlementId}
            onChangeText={setObjSettlementId}
          />
          <TextInput
            style={styles.input}
            placeholder={translate(locale, 'financial.objectionReason')}
            value={objReason}
            onChangeText={setObjReason}
          />
          <Pressable
            style={styles.primaryButton}
            onPress={() => submitObjectionMutation.mutate()}
            disabled={submitObjectionMutation.isPending}
          >
            <Text style={styles.primaryButtonText}>{translate(locale, 'financial.submitObjection')}</Text>
          </Pressable>

          {(objectionsQuery.data?.items ?? []).map((o) => (
            <View key={String(o.id)} style={styles.listRow}>
              <Text style={styles.rowTitle}>{String(o.reason)}</Text>
              <Text style={styles.muted}>{String(o.status)} {o.decisionReason ? `— ${String(o.decisionReason)}` : ''}</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
};

const WalletRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.walletRow}>
    <Text style={styles.muted}>{label}</Text>
    <Text style={styles.rowTitle}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: captainTheme.colors.background, padding: captainTheme.spacing.lg },
  header: { fontSize: captainTheme.typography.sizes.heading, ...captainFont('bold'), color: captainTheme.colors.navy, marginBottom: captainTheme.spacing.md },
  restrictionCard: { backgroundColor: captainTheme.colors.coral, borderRadius: captainTheme.radii.md, padding: captainTheme.spacing.md, marginBottom: captainTheme.spacing.md },
  restrictionTitle: { color: captainTheme.colors.surface, ...captainFont('bold'), marginBottom: 4 },
  restrictionBody: { color: captainTheme.colors.surface, fontSize: 12, ...captainFont('regular'), marginBottom: 4 },
  payNowButton: { marginTop: 8, backgroundColor: captainTheme.colors.surface, padding: 8, borderRadius: 6, alignItems: 'center' },
  payNowText: { color: captainTheme.colors.navy, ...captainFont('bold') },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: captainTheme.spacing.md },
  tabBtn: { backgroundColor: captainTheme.colors.surface, paddingHorizontal: 10, paddingVertical: 8, borderRadius: captainTheme.radii.sm },
  tabBtnActive: { backgroundColor: captainTheme.colors.turquoise },
  tabText: { color: captainTheme.colors.navy, ...captainFont('semiBold'), fontSize: 12 },
  card: { backgroundColor: captainTheme.colors.surface, borderRadius: captainTheme.radii.lg, padding: captainTheme.spacing.md, marginBottom: captainTheme.spacing.lg },
  walletRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: captainTheme.colors.background },
  listRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: captainTheme.colors.background },
  rowTitle: { color: captainTheme.colors.navy, ...captainFont('bold'), fontSize: 13 },
  sectionTitle: { color: captainTheme.colors.navy, ...captainFont('bold'), marginTop: 12, marginBottom: 8 },
  muted: { color: captainTheme.colors.textSecondary, fontSize: 12, ...captainFont('regular') },
  input: { borderWidth: 1, borderColor: captainTheme.colors.textSecondary, borderRadius: 8, padding: 10, marginBottom: 8, color: captainTheme.colors.textPrimary, ...captainFont('regular') },
  primaryButton: { minHeight: captainTheme.spacing.minTouchTarget, backgroundColor: captainTheme.colors.turquoise, borderRadius: captainTheme.radii.md, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  primaryButtonText: { color: captainTheme.colors.navy, ...captainFont('bold') },
  statusText: { color: captainTheme.colors.green, ...captainFont('semiBold'), marginBottom: 8 },
});
