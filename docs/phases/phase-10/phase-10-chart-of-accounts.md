# Phase 10 — Chart of Accounts (شجرة الحسابات)

| الكود | الاسم العربي | الاسم الإنجليزي | النوع | الرصيد الطبيعي |
|---|---|---|---|---|
| `1010` | النقدية بالصندوق | Cash on Hand | `ASSET` | `DEBIT` |
| `1020` | الحساب البنكي للمنصة | Bank Asset | `ASSET` | `DEBIT` |
| `1030` | المحفظة الإلكترونية للمنصة | E-Wallet Asset | `ASSET` | `DEBIT` |
| `1100` | مديونية العملاء | Customer Receivables | `ASSET` | `DEBIT` |
| `1200` | مستحقات المنصة لدى الكباتن | Captain Receivables | `ASSET` | `DEBIT` |
| `1300` | تسوية النقدية المحصلة بواسطة الكابتن | Cash Clearing | `ASSET` | `DEBIT` |
| `1310` | تسوية التحويلات البنكية | Bank Clearing | `ASSET` | `DEBIT` |
| `1320` | تسوية المحافظ الإلكترونية | E-Wallet Clearing | `ASSET` | `DEBIT` |
| `2100` | مستحقات الكباتن المحتفظ بها لدى المنصة | Captain Payables Held by Platform | `LIABILITY` | `CREDIT` |
| `2200` | حساب مراقبة الاستحقاق الاقتصادي للكباتن | Captain Economic Entitlements Control | `LIABILITY` | `CREDIT` |
| `4100` | إيرادات عمولات المنصة | Platform Commission Revenue | `REVENUE` | `CREDIT` |
| `4200` | إيرادات رسوم الإلغاء | Platform Cancellation Revenue | `REVENUE` | `CREDIT` |
| `5100` | حساب التسويات والفروقات المالية | Financial Adjustments Control | `EXPENSE` | `DEBIT` |
