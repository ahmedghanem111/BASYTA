-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');

-- CreateEnum
CREATE TYPE "NormalBalance" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "FinancialTransactionType" AS ENUM ('RIDE_COMMISSION', 'DELIVERY_COMMISSION', 'CANCELLATION_FEE_ASSESSED', 'CANCELLATION_FEE_COLLECTED', 'CAPTAIN_PAYMENT_CONFIRMED', 'SETTLEMENT_ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "FinancialTransactionStatus" AS ENUM ('POSTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "CancellationFeeStatus" AS ENUM ('ASSESSED', 'COLLECTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "CaptainPaymentMethod" AS ENUM ('CASH_HANDOVER', 'BANK_TRANSFER', 'E_WALLET_TRANSFER');

-- CreateEnum
CREATE TYPE "CaptainPaymentStatus" AS ENUM ('PENDING', 'UNDER_REVIEW', 'CONFIRMED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('GENERATED', 'UNDER_REVIEW', 'APPROVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SettlementItemType" AS ENUM ('RIDE_ORDER', 'DELIVERY_ORDER', 'CANCELLATION_FEE', 'CAPTAIN_PAYMENT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "SettlementObjectionStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED');

-- CreateTable
CREATE TABLE "chart_of_accounts" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "account_type" "AccountType" NOT NULL,
    "normal_balance" "NormalBalance" NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chart_of_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_transactions" (
    "id" UUID NOT NULL,
    "transaction_number" TEXT NOT NULL,
    "transaction_type" "FinancialTransactionType" NOT NULL,
    "status" "FinancialTransactionStatus" NOT NULL DEFAULT 'POSTED',
    "source_type" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "total_amount" DECIMAL(12,2) NOT NULL,
    "description" TEXT NOT NULL,
    "reason" TEXT,
    "created_by_user_id" UUID,
    "reversed_transaction_id" UUID,
    "posted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "entry_number" TEXT NOT NULL,
    "transaction_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "reverses_entry_id" UUID,
    "posted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "debit_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "credit_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "captain_id" UUID,
    "customer_id" UUID,
    "order_type" "OrderType",
    "order_id" UUID,
    "memo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_snapshots" (
    "id" UUID NOT NULL,
    "order_type" "OrderType" NOT NULL,
    "ride_order_id" UUID,
    "delivery_order_id" UUID,
    "captain_id" UUID NOT NULL,
    "base_amount" DECIMAL(12,2) NOT NULL,
    "commission_rate" DECIMAL(5,2) NOT NULL,
    "commission_amount" DECIMAL(12,2) NOT NULL,
    "captain_net_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "financial_transaction_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cancellation_fee_records" (
    "id" UUID NOT NULL,
    "cancellation_id" UUID NOT NULL,
    "order_type" "OrderType" NOT NULL,
    "order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "captain_id" UUID,
    "fee_amount" DECIMAL(12,2) NOT NULL,
    "captain_share_percent" DECIMAL(5,2) NOT NULL,
    "platform_share_percent" DECIMAL(5,2) NOT NULL,
    "captain_amount" DECIMAL(12,2) NOT NULL,
    "platform_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "status" "CancellationFeeStatus" NOT NULL DEFAULT 'ASSESSED',
    "assessed_tx_id" UUID NOT NULL,
    "collected_tx_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cancellation_fee_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "captain_wallet_projections" (
    "captain_id" UUID NOT NULL,
    "economic_entitlements" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "direct_cash_collected" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "held_by_platform" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "platform_debt" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "net_balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_confirmed_payments" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "financial_restricted" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "captain_wallet_projections_pkey" PRIMARY KEY ("captain_id")
);

-- CreateTable
CREATE TABLE "customer_financial_projections" (
    "customer_id" UUID NOT NULL,
    "outstanding_debt" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_assessed_fees" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_collected_fees" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_financial_projections_pkey" PRIMARY KEY ("customer_id")
);

-- CreateTable
CREATE TABLE "captain_payments" (
    "id" UUID NOT NULL,
    "payment_number" TEXT NOT NULL,
    "captain_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "allocated_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "method" "CaptainPaymentMethod" NOT NULL,
    "reference" TEXT,
    "proof_storage_key" TEXT,
    "status" "CaptainPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "submitted_by_user_id" UUID NOT NULL,
    "reviewed_by_user_id" UUID,
    "rejection_reason" TEXT,
    "financial_transaction_id" UUID,
    "idempotency_key" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "captain_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "target_transaction_id" UUID NOT NULL,
    "allocated_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_periods" (
    "id" UUID NOT NULL,
    "period_key" TEXT NOT NULL,
    "captain_id" UUID NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "review_deadline_at" TIMESTAMP(3) NOT NULL,
    "opening_balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "completed_rides_count" INTEGER NOT NULL DEFAULT 0,
    "completed_deliveries_count" INTEGER NOT NULL DEFAULT 0,
    "total_ride_fares" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_delivery_fees" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_commissions" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_cancellation_allocations" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_confirmed_payments" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_adjustments" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "outstanding_debt" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "closing_balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "carry_forward_balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "status" "SettlementStatus" NOT NULL DEFAULT 'GENERATED',
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "approval_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlement_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_items" (
    "id" UUID NOT NULL,
    "settlement_period_id" UUID NOT NULL,
    "item_type" "SettlementItemType" NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "gross_amount" DECIMAL(12,2) NOT NULL,
    "commission_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "net_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlement_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_objections" (
    "id" UUID NOT NULL,
    "settlement_period_id" UUID NOT NULL,
    "settlement_item_id" UUID,
    "captain_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence_storage_key" TEXT,
    "status" "SettlementObjectionStatus" NOT NULL DEFAULT 'SUBMITTED',
    "reviewed_by_user_id" UUID,
    "decision_reason" TEXT,
    "adjustment_transaction_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlement_objections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_outbox_processed" (
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_outbox_processed_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "chart_of_accounts_code_key" ON "chart_of_accounts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "financial_transactions_transaction_number_key" ON "financial_transactions"("transaction_number");

-- CreateIndex
CREATE UNIQUE INDEX "financial_transactions_idempotency_key_key" ON "financial_transactions"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "financial_transactions_reversed_transaction_id_key" ON "financial_transactions"("reversed_transaction_id");

-- CreateIndex
CREATE INDEX "financial_transactions_source_type_source_id_idx" ON "financial_transactions"("source_type", "source_id");

-- CreateIndex
CREATE INDEX "financial_transactions_transaction_type_posted_at_idx" ON "financial_transactions"("transaction_type", "posted_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_entry_number_key" ON "journal_entries"("entry_number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reverses_entry_id_key" ON "journal_entries"("reverses_entry_id");

-- CreateIndex
CREATE INDEX "journal_entries_transaction_id_idx" ON "journal_entries"("transaction_id");

-- CreateIndex
CREATE INDEX "journal_lines_account_id_created_at_idx" ON "journal_lines"("account_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "journal_lines_captain_id_created_at_idx" ON "journal_lines"("captain_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "journal_lines_customer_id_created_at_idx" ON "journal_lines"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "commission_snapshots_ride_order_id_key" ON "commission_snapshots"("ride_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_snapshots_delivery_order_id_key" ON "commission_snapshots"("delivery_order_id");

-- CreateIndex
CREATE INDEX "commission_snapshots_captain_id_created_at_idx" ON "commission_snapshots"("captain_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cancellation_fee_records_cancellation_id_key" ON "cancellation_fee_records"("cancellation_id");

-- CreateIndex
CREATE INDEX "cancellation_fee_records_customer_id_status_idx" ON "cancellation_fee_records"("customer_id", "status");

-- CreateIndex
CREATE INDEX "cancellation_fee_records_captain_id_status_idx" ON "cancellation_fee_records"("captain_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "captain_payments_payment_number_key" ON "captain_payments"("payment_number");

-- CreateIndex
CREATE UNIQUE INDEX "captain_payments_idempotency_key_key" ON "captain_payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "captain_payments_captain_id_status_submitted_at_idx" ON "captain_payments"("captain_id", "status", "submitted_at" DESC);

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_target_transaction_id_idx" ON "payment_allocations"("target_transaction_id");

-- CreateIndex
CREATE INDEX "settlement_periods_status_period_end_idx" ON "settlement_periods"("status", "period_end" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "settlement_periods_captain_id_period_key_key" ON "settlement_periods"("captain_id", "period_key");

-- CreateIndex
CREATE INDEX "settlement_items_settlement_period_id_idx" ON "settlement_items"("settlement_period_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_items_source_type_source_id_key" ON "settlement_items"("source_type", "source_id");

-- CreateIndex
CREATE INDEX "settlement_objections_settlement_period_id_status_idx" ON "settlement_objections"("settlement_period_id", "status");

-- CreateIndex
CREATE INDEX "settlement_objections_captain_id_created_at_idx" ON "settlement_objections"("captain_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_reversed_transaction_id_fkey" FOREIGN KEY ("reversed_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "financial_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_entry_id_fkey" FOREIGN KEY ("reverses_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_snapshots" ADD CONSTRAINT "commission_snapshots_financial_transaction_id_fkey" FOREIGN KEY ("financial_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "captain_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_target_transaction_id_fkey" FOREIGN KEY ("target_transaction_id") REFERENCES "financial_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_settlement_period_id_fkey" FOREIGN KEY ("settlement_period_id") REFERENCES "settlement_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_objections" ADD CONSTRAINT "settlement_objections_settlement_period_id_fkey" FOREIGN KEY ("settlement_period_id") REFERENCES "settlement_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_objections" ADD CONSTRAINT "settlement_objections_settlement_item_id_fkey" FOREIGN KEY ("settlement_item_id") REFERENCES "settlement_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Financial Integrity Check Constraints
ALTER TABLE "journal_lines"
  ADD CONSTRAINT "journal_lines_non_negative_chk" CHECK ("debit_amount" >= 0 AND "credit_amount" >= 0),
  ADD CONSTRAINT "journal_lines_single_side_chk" CHECK (("debit_amount" > 0 AND "credit_amount" = 0) OR ("credit_amount" > 0 AND "debit_amount" = 0));

ALTER TABLE "captain_payments"
  ADD CONSTRAINT "captain_payments_amount_chk" CHECK ("amount" > 0 AND "allocated_amount" >= 0 AND "allocated_amount" <= "amount");

ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_amount_chk" CHECK ("allocated_amount" > 0);

ALTER TABLE "commission_snapshots"
  ADD CONSTRAINT "commission_snapshots_non_negative_chk" CHECK ("base_amount" >= 0 AND "commission_rate" >= 0 AND "commission_amount" >= 0 AND "captain_net_amount" >= 0);
