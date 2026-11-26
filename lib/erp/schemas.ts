import { z } from 'zod';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export const SafeIdSchema = z
  .string()
  .min(1, 'Identifier is required.')
  .max(128, 'Identifier exceeds maximum length of 128 characters.')
  .regex(SAFE_ID_REGEX, 'Identifier may only contain letters, numbers, hyphens, and underscores.');

export const CreateOrganizationSchema = z.object({
  name: z.string().trim().min(2, 'Organization name must be at least 2 characters.').max(140),
  legalName: z.string().trim().min(2, 'Legal entity name must be at least 2 characters.').max(180),
  tinNumber: z
    .string()
    .trim()
    .max(32)
    .refine((val) => val === '' || /^\d{10}$/.test(val), 'Ethiopian TIN must be exactly 10 digits (or leave blank for non-ET entity).'),
  vatNumber: z.string().trim().max(32).optional().default(''),
  countryCode: z.enum(['ET', 'US', 'DE', 'GB', 'KE']),
  currencyCode: z.enum(['ETB', 'USD', 'EUR', 'GBP']),
  calendarMode: z.enum(['gregorian', 'ethiopian']),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  brandingName: z.string().trim().min(2).max(80),
  brandingMonogram: z.string().trim().min(1).max(4),
});

export const CreateBranchSchema = z.object({
  code: z.string().trim().min(2, 'Branch code must be at least 2 characters.').max(24),
  name: z.string().trim().min(2, 'Branch name must be at least 2 characters.').max(120),
  region: z.string().trim().min(2, 'Region is required.').max(80),
  city: z.string().trim().min(2, 'City is required.').max(80),
  phone: z.string().trim().max(32).optional().default(''),
  isHeadquarters: z.boolean().default(false),
});

export const CreateDepartmentSchema = z.object({
  branchId: SafeIdSchema,
  code: z.string().trim().min(2, 'Department code is required.').max(24),
  name: z.string().trim().min(2, 'Department name is required.').max(120),
  costCenterCode: z.string().trim().min(2, 'Cost center code is required.').max(32),
});

export const CreateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters.').max(100),
  description: z.string().trim().max(400).default(''),
  permissions: z.array(z.string().min(2).max(80)).max(80, 'Role cannot exceed 80 permissions.'),
  maxApprovalLimitMinor: z.number().int().min(0).max(100_000_000_00),
  isPlatformLevel: z.boolean().default(false),
});

export const InviteMemberSchema = z.object({
  displayName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Enter a valid work email address.').max(254),
  roleId: SafeIdSchema,
  scopeType: z.enum(['organization', 'legal_entity', 'branch', 'department', 'warehouse', 'project', 'assigned']),
  scopeId: z.string().trim().max(128).optional().default(''),
  approvalLimitMinor: z.number().int().min(0).max(100_000_000_00),
});

export const CreateWorkflowRequestSchema = z.object({
  workflowDefinitionId: SafeIdSchema,
  title: z.string().trim().min(3, 'Request title must be at least 3 characters.').max(180),
  module: z.enum(['finance', 'procurement', 'inventory', 'sales', 'hr', 'payroll', 'projects', 'assets']),
  resourceType: z.string().trim().min(2).max(64),
  resourceId: z.string().trim().min(2).max(128),
  branchId: z.string().trim().max(128).optional(),
  departmentId: z.string().trim().max(128).optional(),
  amountMinor: z.number().int().min(0).max(100_000_000_00),
  currencyCode: z.enum(['ETB', 'USD', 'EUR', 'GBP']),
});

export const WorkflowTransitionRequestSchema = z.object({
  organizationId: SafeIdSchema,
  instanceId: SafeIdSchema,
  action: z.enum(['submit', 'review', 'approve', 'reject', 'return', 'cancel', 'complete']),
  reason: z.string().trim().max(500).optional(),
});

export const JournalLineSchema = z.object({
  accountCode: z.string().trim().min(2).max(24),
  accountName: z.string().trim().min(2).max(120),
  costCenterCode: z.string().trim().max(32).optional(),
  debitMinor: z.number().int().min(0).max(100_000_000_00),
  creditMinor: z.number().int().min(0).max(100_000_000_00),
  memo: z.string().trim().max(160).optional(),
});

export const CreateJournalEntrySchema = z.object({
  organizationId: SafeIdSchema,
  fiscalPeriodId: z.string().trim().min(2).max(64),
  entryNumber: z.string().trim().min(2).max(40),
  description: z.string().trim().min(3).max(300),
  currencyCode: z.enum(['ETB', 'USD', 'EUR', 'GBP']),
  exchangeRate: z.number().positive(),
  sourceDocRef: z.string().trim().min(2).max(80),
  idempotencyKey: z.string().trim().max(64).optional(),
  lines: z.array(JournalLineSchema).min(2, 'At least two journal lines are required.').max(50),
});

// ============================================================================
// Procurement-to-Pay (P2P) Schemas
// ============================================================================

export const IdempotencyKeySchema = z
  .string()
  .trim()
  .min(6, 'Idempotency key must be at least 6 characters.')
  .max(96, 'Idempotency key exceeds maximum length.')
  .regex(/^[a-zA-Z0-9_.:-]+$/, 'Idempotency key contains unsupported characters.');

export const CreateSupplierSchema = z.object({
  code: z.string().trim().min(2).max(24),
  name: z.string().trim().min(2).max(160),
  tinNumber: z.string().trim().regex(/^\d{10}$/, 'Supplier Ethiopian TIN must be exactly 10 digits.'),
  vatRegistered: z.boolean().default(true),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(6).max(32),
  city: z.string().trim().min(2).max(80),
  paymentTermsDays: z.number().int().min(0).max(180).default(30),
  bankName: z.string().trim().min(2).max(100),
  bankAccountMasked: z.string().trim().min(4).max(40),
});

export const PurchaseLineInputSchema = z.object({
  lineId: z.string().trim().min(1).max(40).optional(),
  skuCode: z.string().trim().min(2).max(40),
  description: z.string().trim().min(2).max(180),
  unitOfMeasure: z.string().trim().min(1).max(24).default('Units'),
  quantity: z.number().int().min(1, 'Quantity must be a positive integer.').max(1_000_000),
  unitPriceMinor: z.number().int().min(1, 'Unit price must be greater than zero.').max(10_000_000_00),
});

export const CreateRequisitionInputSchema = z.object({
  title: z.string().trim().min(3).max(180),
  justification: z.string().trim().min(3).max(400),
  supplierId: SafeIdSchema,
  branchId: SafeIdSchema,
  departmentId: SafeIdSchema,
  currencyCode: z.enum(['ETB', 'USD', 'EUR', 'GBP']).default('ETB'),
  vatRateBps: z.number().int().min(0).max(3000).default(1500),
  submitImmediately: z.boolean().default(true),
  lines: z.array(PurchaseLineInputSchema).min(1, 'At least one purchase line item is required.').max(30),
});

export const GoodsReceiptLineInputSchema = z.object({
  lineId: z.string().trim().min(1).max(40),
  receivedQty: z.number().int().min(0).max(1_000_000),
});

export const PostGoodsReceiptInputSchema = z.object({
  purchaseOrderId: SafeIdSchema,
  warehouseName: z.string().trim().min(2).max(120),
  deliveryNoteRef: z.string().trim().min(2).max(80),
  fiscalPeriodId: SafeIdSchema,
  lines: z.array(GoodsReceiptLineInputSchema).min(1).max(30),
});

export const SupplierInvoiceLineInputSchema = z.object({
  lineId: z.string().trim().min(1).max(40),
  skuCode: z.string().trim().min(2).max(40),
  description: z.string().trim().min(2).max(180),
  billedQty: z.number().int().min(1).max(1_000_000),
  unitPriceMinor: z.number().int().min(1).max(10_000_000_00),
});

export const CreateSupplierInvoiceInputSchema = z.object({
  purchaseOrderId: SafeIdSchema,
  supplierInvoiceRef: z.string().trim().min(2).max(80),
  fiscalPeriodId: SafeIdSchema,
  vatRateBps: z.number().int().min(0).max(3000).default(1500),
  lines: z.array(SupplierInvoiceLineInputSchema).min(1).max(30),
});

export const UpdateSupplierInvoiceLinesInputSchema = z.object({
  invoiceId: SafeIdSchema,
  lines: z.array(SupplierInvoiceLineInputSchema).min(1).max(30),
});

export const PostSupplierPaymentInputSchema = z.object({
  invoiceId: SafeIdSchema,
  fiscalPeriodId: SafeIdSchema,
  amountMinor: z.number().int().min(1).max(100_000_000_00),
  paymentMethod: z.enum(['bank_transfer_rtgs', 'cheque', 'letter_of_credit']),
  bankAccountCode: z.string().trim().min(2).max(24).default('1020'),
  paymentReference: z.string().trim().min(3).max(80),
});

export const P2PActionRequestSchema = z.object({
  organizationId: SafeIdSchema,
  action: z.enum([
    'create_supplier',
    'create_requisition',
    'submit_requisition',
    'approve_requisition',
    'reject_requisition',
    'issue_purchase_order',
    'post_goods_receipt',
    'create_supplier_invoice',
    'update_supplier_invoice_lines',
    'approve_supplier_invoice',
    'post_supplier_invoice',
    'post_supplier_payment',
  ]),
  idempotencyKey: IdempotencyKeySchema,
  demoPersonaId: z.string().trim().max(128).optional(),
  payload: z.record(z.string(), z.unknown()),
  /**
   * Optional workspace state snapshot used for deterministic transitions in demo mode
   * or when validating chained client-staged records prior to atomic Firestore persistence.
   * Server ALWAYS verifies permissions, limits, state invariants, and fiscal periods authoritatively.
   */
  stateSnapshot: z.record(z.string(), z.unknown()).optional(),
});

