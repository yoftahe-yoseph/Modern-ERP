export type LocaleCode = 'en' | 'am' | 'om';
export type CalendarMode = 'gregorian' | 'ethiopian';
export type CurrencyCode = 'ETB' | 'USD' | 'EUR' | 'GBP';
export type CountryCode = 'ET' | 'US' | 'DE' | 'GB' | 'KE';

export type ModuleId =
  | 'dashboard'
  | 'organization'
  | 'iam'
  | 'roles'
  | 'workflows'
  | 'audit'
  | 'finance'
  | 'procurement'
  | 'inventory'
  | 'sales'
  | 'hr'
  | 'payroll'
  | 'projects'
  | 'assets'
  | 'documents'
  | 'reports'
  | 'notifications'
  | 'system';

export type ImplementationPhase = 'phase1' | 'phase2' | 'phase3' | 'phase4';

export type AuthorizationScopeType =
  | 'organization'
  | 'legal_entity'
  | 'branch'
  | 'department'
  | 'warehouse'
  | 'project'
  | 'assigned';

export type WorkflowStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'returned'
  | 'cancelled'
  | 'completed';

export type AuditOutcome = 'success' | 'denied' | 'failure';

export interface PermissionDefinition {
  key: string;
  module: Exclude<ModuleId, 'dashboard'>;
  action:
    | 'view'
    | 'create'
    | 'edit'
    | 'delete'
    | 'submit'
    | 'approve'
    | 'reject'
    | 'post'
    | 'reverse'
    | 'export'
    | 'import'
    | 'configure'
    | 'manage';
  label: string;
  description: string;
  sensitive?: boolean;
}

export interface Organization {
  id: string;
  name: string;
  legalName: string;
  tinNumber: string;
  vatNumber: string;
  countryCode: CountryCode;
  currencyCode: CurrencyCode;
  calendarMode: CalendarMode;
  fiscalYearStartMonth: number; // 7 for Ethiopian Fiscal Year (Hamle 1 / July 8)
  brandingName: string;
  brandingMonogram: string;
  ownerId: string;
  status: 'active' | 'suspended';
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Branch {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  region: string;
  city: string;
  phone: string;
  isHeadquarters: boolean;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Department {
  id: string;
  organizationId: string;
  branchId: string;
  code: string;
  name: string;
  costCenterCode: string;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoleDefinition {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  isSystem: boolean;
  isPlatformLevel: boolean;
  status: 'active' | 'inactive';
  permissions: string[];
  maxApprovalLimitMinor: number; // Integer minor units (e.g., santim)
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMembership {
  id: string; // Deterministic: {organizationId}_{userId}
  organizationId: string;
  userId: string;
  displayName: string;
  emailMasked?: string; // Display only; raw PII isolated in /users/{uid}/private
  roleId: string;
  roleName: string;
  isOrgAdmin: boolean;
  isHrAuthorized: boolean;
  scopeType: AuthorizationScopeType;
  scopeId?: string;
  approvalLimitMinor: number;
  status: 'active' | 'invited' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDefinition {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  module: 'finance' | 'procurement' | 'inventory' | 'sales' | 'hr' | 'payroll' | 'projects' | 'assets';
  version: number;
  steps: {
    stepNumber: number;
    name: string;
    requiredPermission: string;
    approvalMode: 'sequential' | 'parallel';
    slaHours: number;
  }[];
  requireSeparationOfDuties: boolean;
  thresholdMinor: number;
  status: 'active' | 'archived';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowActionRecord {
  id: string;
  actorId: string;
  actorName: string;
  action: 'submit' | 'review' | 'approve' | 'reject' | 'return' | 'cancel' | 'complete';
  fromStatus: WorkflowStatus;
  toStatus: WorkflowStatus;
  reason?: string;
  timestamp: string;
}

export interface WorkflowInstance {
  id: string;
  organizationId: string;
  workflowDefinitionId: string;
  module: string;
  resourceType: string;
  resourceId: string;
  title: string;
  requesterId: string;
  requesterName: string;
  branchId?: string;
  departmentId?: string;
  amountMinor: number;
  currencyCode: CurrencyCode;
  status: WorkflowStatus;
  currentStep: number;
  decisionBy?: string;
  decisionReason?: string;
  history: WorkflowActionRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: string;
  organizationId: string;
  actorId: string;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: AuditOutcome;
  correlationId: string;
  summary: string;
  changeSummary?: Record<string, { before: unknown; after: unknown }>;
  createdAt: string;
}

export interface AccountDefinition {
  code: string;
  name: string;
  category: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
  normalBalance: 'debit' | 'credit';
  balanceMinor: number;
  status: 'active' | 'inactive';
}

export interface FiscalPeriod {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  startDate: string; // ISO YYYY-MM-DD
  endDate: string; // ISO YYYY-MM-DD
  status: 'open' | 'closed' | 'locked';
}

export interface JournalLine {
  accountCode: string;
  accountName: string;
  costCenterCode?: string;
  debitMinor: number;
  creditMinor: number;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  organizationId: string;
  fiscalPeriodId: string;
  entryNumber: string;
  description: string;
  currencyCode: CurrencyCode;
  exchangeRate: number;
  lines: JournalLine[];
  totalDebitMinor: number;
  totalCreditMinor: number;
  status: 'draft' | 'submitted' | 'posted' | 'reversed';
  sourceDocRef: string;
  idempotencyKey?: string;
  reversedByEntryId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccessReviewRecord {
  id: string;
  organizationId: string;
  targetUserId: string;
  targetUserName: string;
  targetRoleName: string;
  reviewerName: string;
  decision: 'confirmed' | 'revoked' | 'scope_reduced';
  notes: string;
  reviewedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  organizationId: string;
  title: string;
  message: string;
  category: 'approval' | 'security' | 'finance' | 'system';
  read: boolean;
  createdAt: string;
}

export interface PayrollTaxRuleVersion {
  versionId: string;
  jurisdiction: 'ET' | 'US' | 'DE';
  effectiveFrom: string;
  effectiveTo?: string;
  requiresProfessionalValidation: boolean;
  validationNotice: string;
  employeePensionRateBps: number; // Basis points (e.g., 700 = 7.00%)
  employerPensionRateBps: number; // Basis points (e.g., 1100 = 11.00%)
  brackets: {
    minMinor: number;
    maxMinor: number | null;
    rateBps: number; // Basis points (e.g., 1000 = 10%)
    deductionMinor: number;
  }[];
}

export interface ModuleMetadata {
  id: ModuleId;
  group: 'workspace' | 'governance' | 'commerce' | 'operations' | 'intelligence';
  titleKey: string;
  defaultTitle: string;
  phase: ImplementationPhase;
  requiredPermission?: string;
  statusLabel: 'Active' | 'Prototype' | 'Blueprint';
  description: string;
  relationships: string[];
}

// ============================================================================
// Procurement-to-Pay (P2P) & Inventory Domain Types
// ============================================================================

export interface Supplier {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  tinNumber: string;
  vatRegistered: boolean;
  email: string;
  phone: string;
  city: string;
  paymentTermsDays: number;
  bankName: string;
  bankAccountMasked: string;
  status: 'active' | 'on_hold' | 'inactive';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseLineItem {
  lineId: string;
  skuCode: string;
  description: string;
  unitOfMeasure: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  receivedQty: number;
  invoicedQty: number;
}

export type PurchaseRequisitionStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'converted'
  | 'cancelled';

export interface PurchaseRequisition {
  id: string;
  organizationId: string;
  requisitionNumber: string;
  title: string;
  justification: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  departmentId: string;
  costCenterCode: string;
  currencyCode: CurrencyCode;
  lines: PurchaseLineItem[];
  subtotalMinor: number;
  vatRateBps: number; // e.g., 1500 = 15.00%
  vatMinor: number;
  totalMinor: number;
  requesterId: string;
  requesterName: string;
  status: PurchaseRequisitionStatus;
  workflowInstanceId?: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  decisionReason?: string;
  convertedPoId?: string;
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export type PurchaseOrderStatus =
  | 'issued'
  | 'partially_received'
  | 'received'
  | 'closed'
  | 'cancelled';

export interface PurchaseOrder {
  id: string;
  organizationId: string;
  poNumber: string;
  requisitionId: string;
  requisitionNumber: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  departmentId: string;
  costCenterCode: string;
  currencyCode: CurrencyCode;
  lines: PurchaseLineItem[];
  subtotalMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  status: PurchaseOrderStatus;
  issuedBy: string;
  issuedByName: string;
  issuedAt: string;
  expectedDeliveryDate: string;
  grnIds: string[];
  invoiceIds: string[];
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface GoodsReceiptLine {
  lineId: string;
  skuCode: string;
  description: string;
  unitOfMeasure: string;
  orderedQty: number;
  previouslyReceivedQty: number;
  receivedQty: number;
  unitCostMinor: number;
  lineValueMinor: number;
}

export interface GoodsReceipt {
  id: string;
  organizationId: string;
  grnNumber: string;
  purchaseOrderId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  warehouseName: string;
  deliveryNoteRef: string;
  lines: GoodsReceiptLine[];
  totalReceivedMinor: number;
  status: 'posted';
  stockMovementIds: string[];
  journalEntryId: string;
  journalEntryNumber: string;
  receivedBy: string;
  receivedByName: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockItem {
  id: string;
  organizationId: string;
  skuCode: string;
  name: string;
  category: string;
  unitOfMeasure: string;
  branchId: string;
  warehouseName: string;
  onHandQty: number;
  reservedQty: number;
  reorderPointQty: number;
  weightedAvgCostMinor: number;
  totalValueMinor: number;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  organizationId: string;
  movementNumber: string;
  skuId: string;
  skuCode: string;
  itemName: string;
  branchId: string;
  warehouseName: string;
  movementType: 'receipt' | 'issue' | 'transfer_in' | 'transfer_out' | 'adjustment';
  quantityDelta: number;
  unitCostMinor: number;
  totalValueMinor: number;
  balanceAfterQty: number;
  sourceDocType: 'GoodsReceipt' | 'PurchaseOrder' | 'Transfer' | 'Adjustment';
  sourceDocId: string;
  sourceDocNumber: string;
  accountingJournalRef: string;
  actorId: string;
  actorName: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface ThreeWayMatchLineDiagnostic {
  lineId: string;
  skuCode: string;
  description: string;
  poOrderedQty: number;
  grnReceivedQty: number;
  invoicedQty: number;
  poUnitPriceMinor: number;
  invoicedUnitPriceMinor: number;
  qtyVariance: number;
  priceVarianceMinor: number;
  priceVarianceBps: number;
  status: 'matched' | 'qty_variance' | 'price_variance' | 'unreceived';
}

export interface ThreeWayMatchResult {
  matched: boolean;
  status: 'matched' | 'variance_hold';
  poSubtotalMinor: number;
  grnReceivedValueMinor: number;
  invoiceSubtotalMinor: number;
  totalVarianceMinor: number;
  toleranceBps: number;
  reasons: string[];
  lineDiagnostics: ThreeWayMatchLineDiagnostic[];
}

export type SupplierInvoiceStatus =
  | 'draft'
  | 'matched'
  | 'variance_hold'
  | 'approved'
  | 'posted'
  | 'paid'
  | 'rejected';

export interface SupplierInvoiceLine {
  lineId: string;
  skuCode: string;
  description: string;
  billedQty: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface SupplierInvoice {
  id: string;
  organizationId: string;
  invoiceNumber: string;
  supplierInvoiceRef: string;
  purchaseOrderId: string;
  poNumber: string;
  grnIds: string[];
  supplierId: string;
  supplierName: string;
  branchId: string;
  currencyCode: CurrencyCode;
  fiscalPeriodId: string;
  lines: SupplierInvoiceLine[];
  subtotalMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  paidMinor: number;
  status: SupplierInvoiceStatus;
  threeWayMatch: ThreeWayMatchResult;
  createdBy: string;
  createdByName: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  postedBy?: string;
  postedAt?: string;
  journalEntryId?: string;
  journalEntryNumber?: string;
  paymentIds: string[];
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPayment {
  id: string;
  organizationId: string;
  paymentNumber: string;
  supplierInvoiceId: string;
  invoiceNumber: string;
  purchaseOrderId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  currencyCode: CurrencyCode;
  fiscalPeriodId: string;
  amountMinor: number;
  paymentMethod: 'bank_transfer_rtgs' | 'cheque' | 'letter_of_credit';
  bankAccountCode: string;
  paymentReference: string;
  status: 'posted';
  journalEntryId: string;
  journalEntryNumber: string;
  paidBy: string;
  paidByName: string;
  idempotencyKey: string;
  createdAt: string;
}

export type P2PActionType =
  | 'create_supplier'
  | 'create_requisition'
  | 'submit_requisition'
  | 'approve_requisition'
  | 'reject_requisition'
  | 'issue_purchase_order'
  | 'post_goods_receipt'
  | 'create_supplier_invoice'
  | 'update_supplier_invoice_lines'
  | 'approve_supplier_invoice'
  | 'post_supplier_invoice'
  | 'post_supplier_payment';

// ============================================================================
// Sales Order-to-Cash (O2C) Domain Types
// ============================================================================

export interface Customer {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  tinNumber: string;
  vatRegistered: boolean;
  email: string;
  phone: string;
  city: string;
  creditLimitMinor: number;
  paymentTermsDays: number;
  status: 'active' | 'on_hold' | 'inactive';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type SalesOrderStatus =
  | 'draft'
  | 'confirmed'
  | 'partially_delivered'
  | 'delivered'
  | 'invoiced'
  | 'closed'
  | 'cancelled';

export interface SalesOrderLine {
  lineId: string;
  stockItemId: string;
  skuCode: string;
  description: string;
  unitOfMeasure: string;
  orderedQty: number;
  reservedQty: number;
  deliveredQty: number;
  invoicedQty: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface SalesOrder {
  id: string;
  organizationId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  branchId: string;
  warehouseId: string;
  currencyCode: CurrencyCode;
  lines: SalesOrderLine[];
  subtotalMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  status: SalesOrderStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesDeliveryLine {
  lineId: string;
  stockItemId: string;
  skuCode: string;
  deliveredQty: number;
  unitCostMinor: number;
  cogsTotalMinor: number;
}

export interface SalesDelivery {
  id: string;
  organizationId: string;
  deliveryNumber: string;
  salesOrderId: string;
  customerId: string;
  warehouseId: string;
  lines: SalesDeliveryLine[];
  totalCogsMinor: number;
  status: 'posted';
  stockMovementIds: string[];
  cogsJournalEntryId: string;
  dispatchedBy: string;
  idempotencyKey: string;
  createdAt: string;
}

export type SalesInvoiceStatus = 'draft' | 'posted' | 'partially_paid' | 'paid' | 'voided';

export interface SalesInvoice {
  id: string;
  organizationId: string;
  invoiceNumber: string;
  salesOrderId: string;
  customerId: string;
  branchId: string;
  fiscalPeriodId: string;
  currencyCode: CurrencyCode;
  subtotalMinor: number;
  vatRateBps: number;
  vatMinor: number;
  totalMinor: number;
  collectedMinor: number;
  status: SalesInvoiceStatus;
  journalEntryId?: string;
  createdBy: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerPayment {
  id: string;
  organizationId: string;
  receiptNumber: string;
  salesInvoiceId: string;
  salesOrderId: string;
  customerId: string;
  fiscalPeriodId: string;
  currencyCode: CurrencyCode;
  amountMinor: number;
  paymentMethod: 'bank_transfer_rtgs' | 'cheque' | 'cash' | 'mobile_money';
  bankAccountCode: string;
  paymentReference: string;
  status: 'posted';
  journalEntryId: string;
  receivedBy: string;
  idempotencyKey: string;
  createdAt: string;
}


