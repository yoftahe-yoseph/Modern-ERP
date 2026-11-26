import type { ModuleMetadata, PermissionDefinition, RoleDefinition } from './types';

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  // Organization & Platform
  { key: 'organization.settings.view', module: 'organization', action: 'view', label: 'View Organization Settings', description: 'View company legal entities, branches, departments, and localization settings.' },
  { key: 'organization.settings.configure', module: 'organization', action: 'configure', label: 'Configure Organization', description: 'Modify company branding, TIN/VAT, branches, departments, and fiscal settings.', sensitive: true },
  { key: 'organization.create', module: 'organization', action: 'create', label: 'Create Organization', description: 'Provision a new isolated company tenant.' },

  // IAM & Security / RBAC
  { key: 'security.users.view', module: 'iam', action: 'view', label: 'View Users & Memberships', description: 'View organization members, invitations, and account statuses.' },
  { key: 'security.users.manage', module: 'iam', action: 'manage', label: 'Manage Users & Invitations', description: 'Invite users, activate/deactivate accounts, assign scopes, and revoke memberships.', sensitive: true },
  { key: 'security.roles.view', module: 'roles', action: 'view', label: 'View Roles & Permissions', description: 'Inspect custom roles, permission matrices, and approval limits.' },
  { key: 'security.roles.manage', module: 'roles', action: 'manage', label: 'Manage Roles & Permissions', description: 'Create, rename, deactivate roles, update permission matrices, and configure approval limits.', sensitive: true },
  { key: 'security.access_review.manage', module: 'roles', action: 'approve', label: 'Conduct Access Reviews', description: 'Review and certify or revoke active role assignments.' },

  // Workflow & Approvals
  { key: 'workflow.request.view', module: 'workflows', action: 'view', label: 'View Workflows', description: 'View workflow definitions and active approval queues.' },
  { key: 'workflow.request.submit', module: 'workflows', action: 'submit', label: 'Submit Workflow Requests', description: 'Create and submit requests into approval workflows.' },
  { key: 'workflow.request.approve', module: 'workflows', action: 'approve', label: 'Approve Workflow Requests', description: 'Approve, reject, or return workflow requests within configured limits.', sensitive: true },
  { key: 'workflow.definition.configure', module: 'workflows', action: 'configure', label: 'Configure Workflow Rules', description: 'Define workflow steps, thresholds, and separation-of-duties policies.', sensitive: true },

  // Audit & Compliance
  { key: 'audit.events.view', module: 'audit', action: 'view', label: 'View Audit Trail', description: 'Inspect immutable audit history, security events, and actor correlation logs.' },
  { key: 'audit.events.export', module: 'audit', action: 'export', label: 'Export Audit Trail', description: 'Export filtered audit records for external or internal audit.', sensitive: true },

  // Finance & Accounting
  { key: 'finance.invoice.view', module: 'finance', action: 'view', label: 'View Finance & Invoices', description: 'View chart of accounts, fiscal periods, journal entries, and invoices.' },
  { key: 'finance.invoice.create', module: 'finance', action: 'create', label: 'Create Invoices & Drafts', description: 'Create customer/supplier invoice drafts and journal entry drafts.' },
  { key: 'finance.invoice.edit', module: 'finance', action: 'edit', label: 'Edit Draft Invoices', description: 'Edit unposted invoices and draft accounting vouchers.' },
  { key: 'finance.invoice.submit', module: 'finance', action: 'submit', label: 'Submit Finance Vouchers', description: 'Submit balanced vouchers and invoices for approval.' },
  { key: 'finance.invoice.approve', module: 'finance', action: 'approve', label: 'Approve Invoices', description: 'Approve customer or supplier invoices within approval limit.', sensitive: true },
  { key: 'finance.journal.post', module: 'finance', action: 'post', label: 'Post Journal Entries', description: 'Post balanced double-entry journals to the general ledger.', sensitive: true },
  { key: 'finance.journal.reverse', module: 'finance', action: 'reverse', label: 'Reverse Posted Journals', description: 'Issue controlled reversing journal entries.', sensitive: true },
  { key: 'finance.period.close', module: 'finance', action: 'configure', label: 'Close Accounting Periods', description: 'Close or lock fiscal periods to prevent backdated posting.', sensitive: true },

  // Procurement
  { key: 'procurement.purchase.view', module: 'procurement', action: 'view', label: 'View Procurement', description: 'View supplier directory, purchase requests, quotations, and purchase orders.' },
  { key: 'procurement.purchase.create', module: 'procurement', action: 'create', label: 'Create Purchase Requests/POs', description: 'Create purchase requisitions, supplier quotations, and purchase orders.' },
  { key: 'procurement.purchase.approve', module: 'procurement', action: 'approve', label: 'Approve Purchases', description: 'Approve purchase requests and purchase orders up to spending limit.', sensitive: true },

  // Inventory & Warehouse
  { key: 'inventory.stock.view', module: 'inventory', action: 'view', label: 'View Inventory & Warehouses', description: 'View product catalog, stock balances, warehouses, and movement history.' },
  { key: 'inventory.stock.transfer', module: 'inventory', action: 'create', label: 'Transfer Stock', description: 'Execute inter-warehouse stock transfer requests and goods receipts.' },
  { key: 'inventory.stock.adjust', module: 'inventory', action: 'edit', label: 'Adjust Stock Balances', description: 'Record controlled inventory adjustments and stock counts.', sensitive: true },

  // Sales & CRM
  { key: 'sales.order.view', module: 'sales', action: 'view', label: 'View Sales & CRM', description: 'View customers, leads, opportunities, quotations, and sales orders.' },
  { key: 'sales.order.create', module: 'sales', action: 'create', label: 'Create Quotes & Sales Orders', description: 'Create customer quotations, orders, and delivery records.' },
  { key: 'sales.order.approve', module: 'sales', action: 'approve', label: 'Approve Sales Discounts/Orders', description: 'Approve commercial terms and credit limits.' },

  // Human Resources
  { key: 'hr.employee.view', module: 'hr', action: 'view', label: 'View Employee Directory', description: 'View non-confidential employee profiles, positions, and department assignments.' },
  { key: 'hr.employee.edit', module: 'hr', action: 'edit', label: 'Edit Employee Records', description: 'Manage contracts, leave balances, transfers, and HR records.', sensitive: true },
  { key: 'hr.confidential.view', module: 'hr', action: 'view', label: 'View Confidential HR/PII', description: 'Access restricted personal identification, TIN, and salary details.', sensitive: true },

  // Payroll
  { key: 'payroll.view', module: 'payroll', action: 'view', label: 'View Payroll Configuration', description: 'View effective-dated Ethiopian tax/pension rule tables and payroll periods.', sensitive: true },
  { key: 'payroll.run', module: 'payroll', action: 'create', label: 'Execute Payroll Run', description: 'Calculate gross-to-net payroll and generate draft payslips.', sensitive: true },
  { key: 'payroll.approve', module: 'payroll', action: 'approve', label: 'Approve Payroll', description: 'Approve payroll batches for disbursement and accounting posting.', sensitive: true },

  // Projects, Fixed Assets, Documents
  { key: 'projects.view', module: 'projects', action: 'view', label: 'View Projects & Operations', description: 'View projects, milestones, work orders, and profitability.' },
  { key: 'projects.manage', module: 'projects', action: 'manage', label: 'Manage Projects & Work Orders', description: 'Create projects, assign resources, and approve timesheets.' },
  { key: 'assets.view', module: 'assets', action: 'view', label: 'View Fixed Assets', description: 'View asset register, custodians, depreciation, and maintenance schedules.' },
  { key: 'assets.manage', module: 'assets', action: 'manage', label: 'Manage Fixed Assets', description: 'Register, transfer, depreciate, and dispose fixed assets.' },
  { key: 'documents.view', module: 'documents', action: 'view', label: 'View Authorized Documents', description: 'Access document metadata and attachments tied to authorized records.' },
  { key: 'documents.manage', module: 'documents', action: 'manage', label: 'Upload & Retain Documents', description: 'Upload versioned files and configure document retention rules.' },

  // Reporting & System
  { key: 'reports.view', module: 'reports', action: 'view', label: 'View Role-Scoped Reports', description: 'View executive and departmental dashboards permitted by role.' },
  { key: 'reports.export', module: 'reports', action: 'export', label: 'Export CSV / Spreadsheets', description: 'Export authorized data tables and reports to CSV.', sensitive: true },
  { key: 'notifications.view', module: 'notifications', action: 'view', label: 'View Notifications', description: 'Receive and manage workflow and security notifications.' },
  { key: 'system.configuration.manage', module: 'system', action: 'configure', label: 'Manage System Administration', description: 'Configure global branding, security policies, localization, and deployment readiness.', sensitive: true },
];

export const ALL_PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key);

export const MODULE_REGISTRY: ModuleMetadata[] = [
  {
    id: 'dashboard',
    group: 'workspace',
    titleKey: 'nav.dashboard',
    defaultTitle: 'Executive Dashboard',
    phase: 'phase1',
    statusLabel: 'Active',
    description: 'Role-scoped operational overview, financial posture, pending approvals, and security telemetry.',
    relationships: ['finance', 'procurement', 'workflows', 'audit', 'hr'],
  },
  {
    id: 'notifications',
    group: 'workspace',
    titleKey: 'nav.notifications',
    defaultTitle: 'Notifications',
    phase: 'phase1',
    requiredPermission: 'notifications.view',
    statusLabel: 'Active',
    description: 'User-scoped approval alerts, security notifications, and integration webhooks.',
    relationships: ['workflows', 'audit', 'iam'],
  },
  {
    id: 'organization',
    group: 'governance',
    titleKey: 'nav.organization',
    defaultTitle: 'Organization Setup',
    phase: 'phase1',
    requiredPermission: 'organization.settings.view',
    statusLabel: 'Active',
    description: 'Multi-company legal entities, Ethiopian branches, departments, cost centers, and localization defaults.',
    relationships: ['iam', 'roles', 'finance', 'inventory'],
  },
  {
    id: 'iam',
    group: 'governance',
    titleKey: 'nav.iam',
    defaultTitle: 'Identity & Access',
    phase: 'phase1',
    requiredPermission: 'security.users.view',
    statusLabel: 'Active',
    description: 'User directory, multi-organization memberships, invitations, account status, and scope bindings.',
    relationships: ['organization', 'roles', 'audit'],
  },
  {
    id: 'roles',
    group: 'governance',
    titleKey: 'nav.roles',
    defaultTitle: 'Roles & Permissions',
    phase: 'phase1',
    requiredPermission: 'security.roles.view',
    statusLabel: 'Active',
    description: 'Configurable RBAC roles, granular permission matrices, approval limits, and periodic access reviews.',
    relationships: ['iam', 'workflows', 'audit'],
  },
  {
    id: 'workflows',
    group: 'governance',
    titleKey: 'nav.workflows',
    defaultTitle: 'Workflow & Approvals',
    phase: 'phase1',
    requiredPermission: 'workflow.request.view',
    statusLabel: 'Active',
    description: 'Reusable approval engine enforcing sequential/parallel steps, spending thresholds, and separation of duties.',
    relationships: ['procurement', 'finance', 'hr', 'audit'],
  },
  {
    id: 'audit',
    group: 'governance',
    titleKey: 'nav.audit',
    defaultTitle: 'Audit & Compliance',
    phase: 'phase1',
    requiredPermission: 'audit.events.view',
    statusLabel: 'Active',
    description: 'Immutable append-only activity trail with actor, resource, outcome, correlation ID, and change summaries.',
    relationships: ['iam', 'roles', 'workflows', 'finance'],
  },
  {
    id: 'finance',
    group: 'commerce',
    titleKey: 'nav.finance',
    defaultTitle: 'Finance & Accounting',
    phase: 'phase2',
    requiredPermission: 'finance.invoice.view',
    statusLabel: 'Prototype',
    description: 'Chart of accounts, fiscal periods, balanced double-entry journal drafts, and PostgreSQL ledger migration design.',
    relationships: ['procurement', 'sales', 'payroll', 'assets', 'workflows'],
  },
  {
    id: 'procurement',
    group: 'commerce',
    titleKey: 'nav.procurement',
    defaultTitle: 'Procurement & Suppliers',
    phase: 'phase3',
    requiredPermission: 'procurement.purchase.view',
    statusLabel: 'Active',
    description: 'End-to-end procurement-to-pay lifecycle: suppliers, requisitions, approvals, purchase orders, goods receipts, 3-way invoice matching, and supplier payments.',
    relationships: ['workflows', 'inventory', 'finance', 'audit'],
  },
  {
    id: 'inventory',
    group: 'commerce',
    titleKey: 'nav.inventory',
    defaultTitle: 'Inventory & Warehouse',
    phase: 'phase3',
    requiredPermission: 'inventory.stock.view',
    statusLabel: 'Active',
    description: 'Multi-warehouse catalog, SKU balances, goods receipts against purchase orders, weighted average valuation, and immutable stock movement ledger.',
    relationships: ['procurement', 'sales', 'organization', 'finance'],
  },
  {
    id: 'sales',
    group: 'commerce',
    titleKey: 'nav.sales',
    defaultTitle: 'Sales & CRM',
    phase: 'phase3',
    requiredPermission: 'sales.order.view',
    statusLabel: 'Blueprint',
    description: 'Customer accounts, leads, opportunities, quotations, sales orders, deliveries, and receivable linkage.',
    relationships: ['inventory', 'finance', 'documents'],
  },
  {
    id: 'hr',
    group: 'operations',
    titleKey: 'nav.hr',
    defaultTitle: 'Human Resources',
    phase: 'phase4',
    requiredPermission: 'hr.employee.view',
    statusLabel: 'Blueprint',
    description: 'Employee profiles, contracts, leave requests, and strictly PII-isolated confidential HR records.',
    relationships: ['organization', 'payroll', 'iam', 'documents'],
  },
  {
    id: 'payroll',
    group: 'operations',
    titleKey: 'nav.payroll',
    defaultTitle: 'Payroll',
    phase: 'phase4',
    requiredPermission: 'payroll.view',
    statusLabel: 'Prototype',
    description: 'Effective-dated configurable Ethiopian income tax & pension calculator (requires professional compliance sign-off).',
    relationships: ['hr', 'finance', 'workflows', 'audit'],
  },
  {
    id: 'projects',
    group: 'operations',
    titleKey: 'nav.projects',
    defaultTitle: 'Projects & Operations',
    phase: 'phase4',
    requiredPermission: 'projects.view',
    statusLabel: 'Blueprint',
    description: 'Project budgets, milestones, timesheets, work orders, and cost-center profitability.',
    relationships: ['finance', 'hr', 'procurement'],
  },
  {
    id: 'assets',
    group: 'operations',
    titleKey: 'nav.assets',
    defaultTitle: 'Fixed Assets & Maintenance',
    phase: 'phase4',
    requiredPermission: 'assets.view',
    statusLabel: 'Blueprint',
    description: 'Asset register, branch custodians, depreciation schedules, transfers, and preventive maintenance.',
    relationships: ['finance', 'organization', 'projects'],
  },
  {
    id: 'documents',
    group: 'operations',
    titleKey: 'nav.documents',
    defaultTitle: 'Document Management',
    phase: 'phase4',
    requiredPermission: 'documents.view',
    statusLabel: 'Blueprint',
    description: 'Object-storage attachments, versioned records, retention policies, and record-inherited authorization.',
    relationships: ['finance', 'procurement', 'hr', 'audit'],
  },
  {
    id: 'reports',
    group: 'intelligence',
    titleKey: 'nav.reports',
    defaultTitle: 'Reporting & Analytics',
    phase: 'phase1',
    requiredPermission: 'reports.view',
    statusLabel: 'Active',
    description: 'Role-scoped operational metrics and permission-enforced CSV exports with PII redaction.',
    relationships: ['finance', 'procurement', 'inventory', 'hr', 'audit'],
  },
  {
    id: 'system',
    group: 'intelligence',
    titleKey: 'nav.system',
    defaultTitle: 'System Administration',
    phase: 'phase1',
    requiredPermission: 'system.configuration.manage',
    statusLabel: 'Active',
    description: 'White-label branding, Ethiopian localization, phased roadmap, PostgreSQL migration plan, and self-hosted readiness.',
    relationships: ['organization', 'iam', 'audit'],
  },
];

export function buildDefaultRoles(organizationId: string, createdBy: string, nowIso: string): RoleDefinition[] {
  const mk = (
    id: string,
    name: string,
    description: string,
    permissions: string[],
    maxApprovalLimitMinor: number,
    isPlatformLevel = false
  ): RoleDefinition => ({
    id,
    organizationId,
    name,
    description,
    isSystem: true,
    isPlatformLevel,
    status: 'active',
    permissions,
    maxApprovalLimitMinor,
    createdBy,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  return [
    mk('role-platform-admin', 'Platform Administrator', 'Global platform governance across tenant infrastructure and security rules.', ALL_PERMISSION_KEYS, 100_000_000_00, true),
    mk('role-company-owner', 'Company Owner', 'Full organization-level administration, configuration, finance, and governance.', ALL_PERMISSION_KEYS, 50_000_000_00),
    mk('role-ceo', 'CEO / Managing Director', 'Executive oversight, strategic approvals, and cross-functional reporting.', ALL_PERMISSION_KEYS.filter((k) => !k.startsWith('system.')), 25_000_000_00),
    mk('role-finance-mgr', 'Finance Manager', 'Manages general ledger, approvals, journal posting, period closing, and financial exports.', [
      'organization.settings.view', 'workflow.request.view', 'workflow.request.submit', 'workflow.request.approve',
      'audit.events.view', 'finance.invoice.view', 'finance.invoice.create', 'finance.invoice.edit', 'finance.invoice.submit',
      'finance.invoice.approve', 'finance.journal.post', 'finance.journal.reverse', 'finance.period.close',
      'procurement.purchase.view', 'procurement.purchase.approve', 'sales.order.view', 'payroll.view', 'payroll.approve',
      'assets.view', 'assets.manage', 'documents.view', 'reports.view', 'reports.export', 'notifications.view',
    ], 5_000_000_00),
    mk('role-accountant', 'Accountant', 'Prepares invoices, balanced journal drafts, and reconciliations.', [
      'organization.settings.view', 'workflow.request.view', 'workflow.request.submit',
      'finance.invoice.view', 'finance.invoice.create', 'finance.invoice.edit', 'finance.invoice.submit',
      'procurement.purchase.view', 'sales.order.view', 'assets.view', 'documents.view', 'reports.view', 'notifications.view',
    ], 150_000_00),
    mk('role-procurement-mgr', 'Procurement Manager', 'Oversees supplier onboarding, RFQ comparisons, and purchase order approvals.', [
      'organization.settings.view', 'workflow.request.view', 'workflow.request.submit', 'workflow.request.approve',
      'procurement.purchase.view', 'procurement.purchase.create', 'procurement.purchase.approve',
      'inventory.stock.view', 'documents.view', 'documents.manage', 'reports.view', 'reports.export', 'notifications.view',
    ], 2_000_000_00),
    mk('role-procurement-officer', 'Procurement Officer', 'Creates purchase requests, records supplier quotations, and tracks PO deliveries.', [
      'workflow.request.view', 'workflow.request.submit', 'procurement.purchase.view', 'procurement.purchase.create',
      'inventory.stock.view', 'documents.view', 'notifications.view',
    ], 50_000_00),
    mk('role-warehouse-mgr', 'Warehouse Manager', 'Controls stock transfers, goods receipts, and inventory adjustments.', [
      'organization.settings.view', 'workflow.request.view', 'workflow.request.submit', 'workflow.request.approve',
      'procurement.purchase.view', 'inventory.stock.view', 'inventory.stock.transfer', 'inventory.stock.adjust',
      'documents.view', 'reports.view', 'notifications.view',
    ], 500_000_00),
    mk('role-warehouse-officer', 'Warehouse Officer', 'Records goods receipts and stock movements within assigned warehouse scope.', [
      'workflow.request.view', 'procurement.purchase.view', 'inventory.stock.view', 'inventory.stock.transfer', 'notifications.view',
    ], 0),
    mk('role-sales-mgr', 'Sales Manager', 'Manages sales pipeline, commercial approvals, and customer credit limits.', [
      'workflow.request.view', 'workflow.request.submit', 'workflow.request.approve',
      'sales.order.view', 'sales.order.create', 'sales.order.approve', 'inventory.stock.view',
      'finance.invoice.view', 'reports.view', 'reports.export', 'notifications.view',
    ], 1_500_000_00),
    mk('role-sales-rep', 'Sales Representative', 'Creates customer quotations, leads, and sales orders within assigned territory.', [
      'workflow.request.view', 'workflow.request.submit', 'sales.order.view', 'sales.order.create', 'inventory.stock.view', 'notifications.view',
    ], 0),
    mk('role-hr-mgr', 'HR Manager', 'Administers employee lifecycle, contracts, confidential HR records, and leave approvals.', [
      'organization.settings.view', 'security.users.view', 'workflow.request.view', 'workflow.request.approve',
      'hr.employee.view', 'hr.employee.edit', 'hr.confidential.view', 'payroll.view', 'documents.view', 'documents.manage',
      'reports.view', 'notifications.view',
    ], 300_000_00),
    mk('role-hr-officer', 'HR Officer', 'Maintains attendance, recruitment, training, and non-payroll employee profiles.', [
      'workflow.request.view', 'workflow.request.submit', 'hr.employee.view', 'hr.employee.edit', 'documents.view', 'notifications.view',
    ], 0),
    mk('role-payroll-spec', 'Payroll Specialist', 'Executes monthly payroll calculations and generates draft payslips under approval controls.', [
      'workflow.request.view', 'workflow.request.submit', 'hr.employee.view', 'hr.confidential.view',
      'payroll.view', 'payroll.run', 'documents.view', 'notifications.view',
    ], 0),
    mk('role-dept-mgr', 'Department Manager', 'Reviews and approves departmental requisitions, leave, and cost-center budgets.', [
      'workflow.request.view', 'workflow.request.submit', 'workflow.request.approve',
      'procurement.purchase.view', 'procurement.purchase.create', 'hr.employee.view', 'projects.view', 'reports.view', 'notifications.view',
    ], 500_000_00),
    mk('role-project-mgr', 'Project Manager', 'Manages project milestones, resource allocations, work orders, and project expenses.', [
      'workflow.request.view', 'workflow.request.submit', 'workflow.request.approve',
      'projects.view', 'projects.manage', 'procurement.purchase.view', 'procurement.purchase.create', 'assets.view', 'reports.view', 'notifications.view',
    ], 750_000_00),
    mk('role-internal-auditor', 'Internal Auditor', 'Read-only access to audit trails, role assignments, workflows, and financial statements.', [
      'organization.settings.view', 'security.users.view', 'security.roles.view', 'workflow.request.view',
      'audit.events.view', 'audit.events.export', 'finance.invoice.view', 'procurement.purchase.view',
      'inventory.stock.view', 'sales.order.view', 'hr.employee.view', 'projects.view', 'assets.view', 'documents.view', 'reports.view', 'notifications.view',
    ], 0),
    mk('role-readonly', 'Read-Only User', 'Minimal read-only workspace visibility excluding confidential HR, payroll, and exports.', [
      'organization.settings.view', 'workflow.request.view', 'reports.view', 'notifications.view',
    ], 0),
  ];
}
