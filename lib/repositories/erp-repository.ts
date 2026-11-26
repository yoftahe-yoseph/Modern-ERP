'use client';

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  getFirebaseDb,
  handleFirestoreError,
  OperationType,
} from '../firebase/client';
import { buildDefaultRoles } from '../erp/permissions';
import type {
  AuditEvent,
  Branch,
  Department,
  GoodsReceipt,
  JournalEntry,
  Organization,
  OrganizationMembership,
  PurchaseOrder,
  PurchaseRequisition,
  RoleDefinition,
  StockItem,
  StockMovement,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
  WorkflowDefinition,
  WorkflowInstance,
} from '../erp/types';
import type { P2PActionExecutionResult } from '../erp/procurement';
import type { TenantWorkspaceDataset } from '../erp/demo-data';

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export interface ErpRepository {
  listUserMemberships(userId: string): Promise<OrganizationMembership[]>;
  loadTenantDataset(
    orgId: string,
    currentUserId?: string,
    isPlatformAdmin?: boolean
  ): Promise<TenantWorkspaceDataset | null>;
  bootstrapOrganization(input: {
    userId: string;
    displayName: string;
    email: string;
    org: Omit<Organization, 'createdAt' | 'updatedAt'>;
  }): Promise<void>;
  updateOrganization(
    orgId: string,
    patch: Partial<
      Pick<
        Organization,
        'name' | 'legalName' | 'tinNumber' | 'vatNumber' | 'currencyCode' | 'calendarMode' | 'fiscalYearStartMonth' | 'brandingName' | 'brandingMonogram'
      >
    >
  ): Promise<void>;
  upsertMembership(orgId: string, membership: Omit<OrganizationMembership, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void>;
  markNotificationRead(notificationId: string): Promise<void>;
  createBranch(orgId: string, branch: Omit<Branch, 'createdAt' | 'updatedAt'>): Promise<void>;
  createDepartment(orgId: string, dept: Omit<Department, 'createdAt' | 'updatedAt'>): Promise<void>;
  createRole(orgId: string, role: Omit<RoleDefinition, 'createdAt' | 'updatedAt'>): Promise<void>;
  updateRole(orgId: string, roleId: string, patch: Partial<Pick<RoleDefinition, 'name' | 'description' | 'status' | 'permissions' | 'maxApprovalLimitMinor'>>): Promise<void>;
  recordAuditEvent(orgId: string, event: Omit<AuditEvent, 'createdAt'>): Promise<void>;
  updateWorkflowInstance(
    orgId: string,
    instanceId: string,
    patch: Pick<WorkflowInstance, 'status' | 'currentStep' | 'decisionBy' | 'decisionReason'>
  ): Promise<void>;
  createWorkflowInstance(orgId: string, instance: Omit<WorkflowInstance, 'createdAt' | 'updatedAt' | 'history'>): Promise<void>;
  createJournalEntryDraft(orgId: string, entry: Omit<JournalEntry, 'createdAt' | 'updatedAt' | 'lines' | 'exchangeRate'>): Promise<void>;
  commitP2PTransaction(
    orgId: string,
    result: P2PActionExecutionResult,
    opts?: { existingStockItemIds?: Set<string> }
  ): Promise<void>;
  ensureUserProfile(user: { uid: string; displayName: string; email: string }): Promise<void>;
}

/**
 * Cloud Firestore implementation of ErpRepository.
 * All client Firestore traffic is centralized here behind explicit schema constraints and error handling.
 */
export class FirestoreErpRepository implements ErpRepository {
  async ensureUserProfile(user: { uid: string; displayName: string; email: string }): Promise<void> {
    const db = getFirebaseDb();
    const publicPath = `users/${user.uid}`;
    const privatePath = `users/${user.uid}/private/info`;
    try {
      const pubRef = doc(db, 'users', user.uid);
      const snap = await getDoc(pubRef);
      if (!snap.exists()) {
        const batch = writeBatch(db);
        batch.set(pubRef, {
          uid: user.uid,
          displayName: user.displayName.slice(0, 120) || 'ERP User',
          status: 'active',
          preferredLocale: 'en',
          preferredCalendar: 'gregorian',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'users', user.uid, 'private', 'info'), {
          uid: user.uid,
          email: user.email.slice(0, 254),
          phone: '',
          address: '',
          tinNumber: '',
          mfaEnrolled: false,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${publicPath} | ${privatePath}`);
    }
  }

  async listUserMemberships(userId: string): Promise<OrganizationMembership[]> {
    const db = getFirebaseDb();
    const path = 'organizationMemberships';
    try {
      const q = query(collection(db, path), where('userId', '==', userId));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const raw = d.data();
        return {
          id: raw.id,
          organizationId: raw.organizationId,
          userId: raw.userId,
          displayName: raw.displayName,
          roleId: raw.roleId,
          roleName: raw.roleName,
          isOrgAdmin: Boolean(raw.isOrgAdmin),
          isHrAuthorized: Boolean(raw.isHrAuthorized),
          scopeType: raw.scopeType,
          scopeId: raw.scopeId,
          approvalLimitMinor: Number(raw.approvalLimitMinor ?? 0),
          status: raw.status,
          createdAt: tsToIso(raw.createdAt),
          updatedAt: tsToIso(raw.updatedAt),
        } as OrganizationMembership;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  async loadTenantDataset(
    orgId: string,
    currentUserId?: string,
    isPlatformAdmin = false
  ): Promise<TenantWorkspaceDataset | null> {
    const db = getFirebaseDb();
    try {
      const orgSnap = await getDoc(doc(db, 'organizations', orgId));
      if (!orgSnap.exists()) return null;
      const o = orgSnap.data();

      // Determine caller's own membership and role permissions BEFORE listing restricted subcollections
      let ownMembership: OrganizationMembership | null = null;
      let ownRole: RoleDefinition | null = null;
      let perms = new Set<string>();

      if (currentUserId) {
        const memSnap = await getDoc(doc(db, 'organizationMemberships', `${orgId}_${currentUserId}`));
        if (memSnap.exists()) {
          const m = memSnap.data();
          ownMembership = {
            ...m,
            createdAt: tsToIso(m.createdAt),
            updatedAt: tsToIso(m.updatedAt),
          } as unknown as OrganizationMembership;

          if (ownMembership.roleId) {
            const roleSnap = await getDoc(doc(db, 'organizations', orgId, 'roles', ownMembership.roleId));
            if (roleSnap.exists()) {
              const r = roleSnap.data();
              ownRole = {
                ...r,
                createdAt: tsToIso(r.createdAt),
                updatedAt: tsToIso(r.updatedAt),
              } as unknown as RoleDefinition;
              if (ownMembership.status === 'active' && ownRole.status === 'active') {
                perms = new Set(ownRole.permissions);
              }
            }
          }
        }
      }

      const can = (perm: string) => isPlatformAdmin || perms.has(perm);

      const canViewProcurement =
        can('procurement.purchase.view') || can('inventory.stock.view') || can('finance.invoice.view');
      const canViewInventory = can('inventory.stock.view') || can('procurement.purchase.view');
      const canViewInvoices = can('finance.invoice.view') || can('procurement.purchase.view');

      const [
        branchesSnap,
        deptsSnap,
        rolesSnap,
        membersSnap,
        wfDefSnap,
        wfInstSnap,
        auditSnap,
        jeSnap,
        suppliersSnap,
        reqsSnap,
        posSnap,
        grnsSnap,
        stockItemsSnap,
        stockMovementsSnap,
        invoicesSnap,
        paymentsSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'organizations', orgId, 'branches'), where('organizationId', '==', orgId))),
        getDocs(query(collection(db, 'organizations', orgId, 'departments'), where('organizationId', '==', orgId))),
        can('security.roles.view')
          ? getDocs(query(collection(db, 'organizations', orgId, 'roles'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        can('security.users.view')
          ? getDocs(query(collection(db, 'organizations', orgId, 'members'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        can('workflow.request.view')
          ? getDocs(query(collection(db, 'organizations', orgId, 'workflowDefinitions'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        can('workflow.request.view')
          ? getDocs(query(collection(db, 'organizations', orgId, 'workflowInstances'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        can('audit.events.view')
          ? getDocs(query(collection(db, 'organizations', orgId, 'auditEvents'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        can('finance.invoice.view')
          ? getDocs(query(collection(db, 'organizations', orgId, 'journalEntries'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewProcurement
          ? getDocs(query(collection(db, 'organizations', orgId, 'suppliers'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewProcurement
          ? getDocs(query(collection(db, 'organizations', orgId, 'purchaseRequisitions'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewProcurement
          ? getDocs(query(collection(db, 'organizations', orgId, 'purchaseOrders'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewProcurement
          ? getDocs(query(collection(db, 'organizations', orgId, 'goodsReceipts'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewInventory
          ? getDocs(query(collection(db, 'organizations', orgId, 'stockItems'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewInventory
          ? getDocs(query(collection(db, 'organizations', orgId, 'stockMovements'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewInvoices
          ? getDocs(query(collection(db, 'organizations', orgId, 'supplierInvoices'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
        canViewInvoices
          ? getDocs(query(collection(db, 'organizations', orgId, 'supplierPayments'), where('organizationId', '==', orgId)))
          : Promise.resolve(null),
      ]);

      const organization: Organization = {
        id: o.id,
        name: o.name,
        legalName: o.legalName,
        tinNumber: o.tinNumber ?? '',
        vatNumber: o.vatNumber ?? '',
        countryCode: o.countryCode,
        currencyCode: o.currencyCode,
        calendarMode: o.calendarMode,
        fiscalYearStartMonth: Number(o.fiscalYearStartMonth ?? 7),
        brandingName: o.brandingName,
        brandingMonogram: o.brandingMonogram,
        ownerId: o.ownerId,
        status: o.status,
        createdAt: tsToIso(o.createdAt),
        updatedAt: tsToIso(o.updatedAt),
      };

      const roles: RoleDefinition[] = rolesSnap
        ? rolesSnap.docs.map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as RoleDefinition;
          })
        : ownRole
        ? [ownRole]
        : [];

      const memberships: OrganizationMembership[] = membersSnap
        ? membersSnap.docs.map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as OrganizationMembership;
          })
        : ownMembership
        ? [ownMembership]
        : [];

      return {
        organization,
        branches: branchesSnap.docs.map((d) => {
          const r = d.data();
          return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as Branch;
        }),
        departments: deptsSnap.docs.map((d) => {
          const r = d.data();
          return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as Department;
        }),
        roles,
        memberships,
        workflowDefinitions: (wfDefSnap?.docs ?? []).map((d) => {
          const r = d.data();
          return {
            ...r,
            steps: [
              {
                stepNumber: 1,
                name: 'Authorized Approval Step',
                requiredPermission: 'workflow.request.approve',
                approvalMode: 'sequential' as const,
                slaHours: 24,
              },
            ],
            createdAt: tsToIso(r.createdAt),
            updatedAt: tsToIso(r.updatedAt),
          } as unknown as WorkflowDefinition;
        }),
        workflowInstances: (wfInstSnap?.docs ?? []).map((d) => {
          const r = d.data();
          return {
            ...r,
            history: [],
            createdAt: tsToIso(r.createdAt),
            updatedAt: tsToIso(r.updatedAt),
          } as unknown as WorkflowInstance;
        }),
        auditEvents: (auditSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt) } as unknown as AuditEvent;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        accounts: [
          { code: '1010', name: 'Cash on Hand — ETB', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '1020', name: 'Operating Bank Account — ETB', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '1150', name: 'VAT Input Receivable (15%)', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '1210', name: 'Inventory — Raw Materials & Packaging', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '2010', name: 'Accounts Payable — Trade Suppliers', category: 'Liability', normalBalance: 'credit', balanceMinor: 0, status: 'active' },
          { code: '2020', name: 'Goods Received Not Invoiced (GRNI Clearing)', category: 'Liability', normalBalance: 'credit', balanceMinor: 0, status: 'active' },
          { code: '4010', name: 'Operating Revenue', category: 'Revenue', normalBalance: 'credit', balanceMinor: 0, status: 'active' },
          { code: '5010', name: 'Operating Expenses', category: 'Expense', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
        ],
        fiscalPeriods: [
          { id: 'fp-open-current', organizationId: orgId, code: 'FY2019-M05', name: 'Hidar 2019 / Nov 2026 (Open)', startDate: '2026-11-10', endDate: '2026-12-09', status: 'open' },
          { id: 'fp-closed-prev', organizationId: orgId, code: 'FY2019-M04', name: 'Tikimt 2019 / Oct 2026 (Closed)', startDate: '2026-10-11', endDate: '2026-11-09', status: 'closed' },
        ],
        journalEntries: (jeSnap?.docs ?? []).map((d) => {
          const r = d.data();
          return {
            ...r,
            exchangeRate: 1,
            lines: [],
            createdAt: tsToIso(r.createdAt),
            updatedAt: tsToIso(r.updatedAt),
          } as unknown as JournalEntry;
        }),
        accessReviews: [],
        notifications: [],
        suppliers: (suppliersSnap?.docs ?? []).map((d) => {
          const r = d.data();
          return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as unknown as Supplier;
        }),
        purchaseRequisitions: (reqsSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as unknown as PurchaseRequisition;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        purchaseOrders: (posSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as unknown as PurchaseOrder;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        goodsReceipts: (grnsSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as unknown as GoodsReceipt;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        stockItems: (stockItemsSnap?.docs ?? []).map((d) => {
          const r = d.data();
          return { ...r, updatedAt: tsToIso(r.updatedAt) } as unknown as StockItem;
        }),
        stockMovements: (stockMovementsSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt) } as unknown as StockMovement;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        supplierInvoices: (invoicesSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt), updatedAt: tsToIso(r.updatedAt) } as unknown as SupplierInvoice;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        supplierPayments: (paymentsSnap?.docs ?? [])
          .map((d) => {
            const r = d.data();
            return { ...r, createdAt: tsToIso(r.createdAt) } as unknown as SupplierPayment;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        idempotencyKeys: [],
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `organizations/${orgId}`);
    }
  }

  async bootstrapOrganization(input: {
    userId: string;
    displayName: string;
    email: string;
    org: Omit<Organization, 'createdAt' | 'updatedAt'>;
  }): Promise<void> {
    const db = getFirebaseDb();
    const orgId = input.org.id;
    const membershipId = `${orgId}_${input.userId}`;
    try {
      // Batch 1: Atomically create organization + authoritative owner membership (satisfies existsAfter invariant)
      const batch1 = writeBatch(db);
      batch1.set(doc(db, 'organizations', orgId), {
        id: orgId,
        name: input.org.name.slice(0, 140),
        legalName: input.org.legalName.slice(0, 180),
        tinNumber: input.org.tinNumber.slice(0, 32),
        vatNumber: input.org.vatNumber.slice(0, 32),
        countryCode: input.org.countryCode,
        currencyCode: input.org.currencyCode,
        calendarMode: input.org.calendarMode,
        fiscalYearStartMonth: input.org.fiscalYearStartMonth,
        brandingName: input.org.brandingName.slice(0, 80),
        brandingMonogram: input.org.brandingMonogram.slice(0, 4),
        ownerId: input.userId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const membershipPayload = {
        id: membershipId,
        organizationId: orgId,
        userId: input.userId,
        displayName: input.displayName.slice(0, 120) || 'Company Owner',
        roleId: 'role-company-owner',
        roleName: 'Company Owner',
        isOrgAdmin: true,
        isHrAuthorized: true,
        scopeType: 'organization',
        approvalLimitMinor: 50_000_000_00,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      batch1.set(doc(db, 'organizationMemberships', membershipId), membershipPayload);
      await batch1.commit();

      // Batch 2: Seed org-scoped member mirror, default HQ branch, default roles, workflow definition, and initial audit event
      const batch2 = writeBatch(db);
      batch2.set(doc(db, 'organizations', orgId, 'members', input.userId), {
        ...membershipPayload,
        id: input.userId,
      });

      const hqId = 'br-hq-01';
      batch2.set(doc(db, 'organizations', orgId, 'branches', hqId), {
        id: hqId,
        organizationId: orgId,
        code: 'HQ-01',
        name: 'Addis Ababa Head Office',
        region: 'Addis Ababa',
        city: 'Addis Ababa',
        phone: '+251110000000',
        isHeadquarters: true,
        status: 'active',
        createdBy: input.userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const defaultRoles = buildDefaultRoles(orgId, input.userId, new Date().toISOString()).filter(
        (r) => !r.isPlatformLevel
      );
      for (const role of defaultRoles) {
        batch2.set(doc(db, 'organizations', orgId, 'roles', role.id), {
          id: role.id,
          organizationId: orgId,
          name: role.name.slice(0, 100),
          description: role.description.slice(0, 400),
          isSystem: role.isSystem,
          isPlatformLevel: false,
          status: role.status,
          permissions: role.permissions.slice(0, 80),
          maxApprovalLimitMinor: role.maxApprovalLimitMinor,
          createdBy: input.userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch2.set(doc(db, 'organizations', orgId, 'workflowDefinitions', 'wfd-pr-default'), {
        id: 'wfd-pr-default',
        organizationId: orgId,
        code: 'WF-PR-STD',
        name: 'Standard Purchase Approval Workflow',
        module: 'procurement',
        version: 1,
        requireSeparationOfDuties: true,
        thresholdMinor: 100_000_00,
        status: 'active',
        createdBy: input.userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const evtId = `evt-init-${Date.now()}`;
      batch2.set(doc(db, 'organizations', orgId, 'auditEvents', evtId), {
        id: evtId,
        organizationId: orgId,
        actorId: input.userId,
        actorName: input.displayName.slice(0, 120) || 'Company Owner',
        action: 'organization.created',
        resourceType: 'Organization',
        resourceId: orgId,
        outcome: 'success',
        correlationId: `corr-${Date.now().toString(36)}`,
        summary: `Provisioned organization '${input.org.name}' in Cloud Firestore with default RBAC roles.`,
        createdAt: serverTimestamp(),
      });

      await batch2.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `organizations/${orgId}`);
    }
  }

  async updateOrganization(
    orgId: string,
    patch: Partial<
      Pick<
        Organization,
        'name' | 'legalName' | 'tinNumber' | 'vatNumber' | 'currencyCode' | 'calendarMode' | 'fiscalYearStartMonth' | 'brandingName' | 'brandingMonogram'
      >
    >
  ): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}`;
    try {
      await updateDoc(doc(db, 'organizations', orgId), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async upsertMembership(
    orgId: string,
    membership: Omit<OrganizationMembership, 'createdAt' | 'updatedAt'>,
    isNew: boolean
  ): Promise<void> {
    const db = getFirebaseDb();
    const membershipId = `${orgId}_${membership.userId}`;
    const path = `organizationMemberships/${membershipId}`;
    try {
      const batch = writeBatch(db);
      const authRef = doc(db, 'organizationMemberships', membershipId);
      const mirrorRef = doc(db, 'organizations', orgId, 'members', membership.userId);

      if (isNew) {
        const base = {
          organizationId: orgId,
          userId: membership.userId,
          displayName: membership.displayName.slice(0, 120),
          roleId: membership.roleId,
          roleName: membership.roleName.slice(0, 120),
          isOrgAdmin: membership.isOrgAdmin,
          isHrAuthorized: membership.isHrAuthorized,
          scopeType: membership.scopeType,
          ...(membership.scopeId ? { scopeId: membership.scopeId.slice(0, 128) } : {}),
          approvalLimitMinor: membership.approvalLimitMinor,
          status: membership.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(authRef, { id: membershipId, ...base });
        batch.set(mirrorRef, { id: membership.userId, ...base });
      } else {
        const patch = {
          roleId: membership.roleId,
          roleName: membership.roleName.slice(0, 120),
          isOrgAdmin: membership.isOrgAdmin,
          isHrAuthorized: membership.isHrAuthorized,
          scopeType: membership.scopeType,
          ...(membership.scopeId !== undefined ? { scopeId: membership.scopeId.slice(0, 128) } : {}),
          approvalLimitMinor: membership.approvalLimitMinor,
          status: membership.status,
          updatedAt: serverTimestamp(),
        };
        batch.update(authRef, patch);
        batch.update(mirrorRef, patch);
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
    }
  }

  async markNotificationRead(notificationId: string): Promise<void> {
    const db = getFirebaseDb();
    const path = `notifications/${notificationId}`;
    try {
      await updateDoc(doc(db, 'notifications', notificationId), { read: true });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async createBranch(orgId: string, branch: Omit<Branch, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/branches/${branch.id}`;
    try {
      await setDoc(doc(db, 'organizations', orgId, 'branches', branch.id), {
        id: branch.id,
        organizationId: orgId,
        code: branch.code.slice(0, 24),
        name: branch.name.slice(0, 120),
        region: branch.region.slice(0, 80),
        city: branch.city.slice(0, 80),
        phone: branch.phone.slice(0, 32),
        isHeadquarters: branch.isHeadquarters,
        status: branch.status,
        createdBy: branch.createdBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async createDepartment(orgId: string, dept: Omit<Department, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/departments/${dept.id}`;
    try {
      await setDoc(doc(db, 'organizations', orgId, 'departments', dept.id), {
        id: dept.id,
        organizationId: orgId,
        branchId: dept.branchId,
        code: dept.code.slice(0, 24),
        name: dept.name.slice(0, 120),
        costCenterCode: dept.costCenterCode.slice(0, 32),
        status: dept.status,
        createdBy: dept.createdBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async createRole(orgId: string, role: Omit<RoleDefinition, 'createdAt' | 'updatedAt'>): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/roles/${role.id}`;
    try {
      await setDoc(doc(db, 'organizations', orgId, 'roles', role.id), {
        id: role.id,
        organizationId: orgId,
        name: role.name.slice(0, 100),
        description: role.description.slice(0, 400),
        isSystem: role.isSystem,
        isPlatformLevel: false,
        status: role.status,
        permissions: role.permissions.slice(0, 80),
        maxApprovalLimitMinor: role.maxApprovalLimitMinor,
        createdBy: role.createdBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async updateRole(
    orgId: string,
    roleId: string,
    patch: Partial<Pick<RoleDefinition, 'name' | 'description' | 'status' | 'permissions' | 'maxApprovalLimitMinor'>>
  ): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/roles/${roleId}`;
    try {
      await updateDoc(doc(db, 'organizations', orgId, 'roles', roleId), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async recordAuditEvent(orgId: string, event: Omit<AuditEvent, 'createdAt'>): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/auditEvents/${event.id}`;
    try {
      await setDoc(doc(db, 'organizations', orgId, 'auditEvents', event.id), {
        id: event.id,
        organizationId: orgId,
        actorId: event.actorId,
        actorName: event.actorName.slice(0, 120),
        action: event.action.slice(0, 80),
        resourceType: event.resourceType.slice(0, 64),
        resourceId: event.resourceId.slice(0, 128),
        outcome: event.outcome,
        correlationId: event.correlationId.slice(0, 64),
        summary: event.summary.slice(0, 500),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async createWorkflowInstance(
    orgId: string,
    instance: Omit<WorkflowInstance, 'createdAt' | 'updatedAt' | 'history'>
  ): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/workflowInstances/${instance.id}`;
    try {
      await setDoc(doc(db, 'organizations', orgId, 'workflowInstances', instance.id), {
        id: instance.id,
        organizationId: orgId,
        workflowDefinitionId: instance.workflowDefinitionId,
        module: instance.module.slice(0, 40),
        resourceType: instance.resourceType.slice(0, 64),
        resourceId: instance.resourceId.slice(0, 128),
        title: instance.title.slice(0, 180),
        requesterId: instance.requesterId,
        requesterName: instance.requesterName.slice(0, 120),
        branchId: instance.branchId ?? '',
        departmentId: instance.departmentId ?? '',
        amountMinor: instance.amountMinor,
        currencyCode: instance.currencyCode,
        status: instance.status,
        currentStep: instance.currentStep,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async updateWorkflowInstance(
    orgId: string,
    instanceId: string,
    patch: Pick<WorkflowInstance, 'status' | 'currentStep' | 'decisionBy' | 'decisionReason'>
  ): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/workflowInstances/${instanceId}`;
    try {
      await updateDoc(doc(db, 'organizations', orgId, 'workflowInstances', instanceId), {
        status: patch.status,
        currentStep: patch.currentStep,
        decisionBy: patch.decisionBy ?? '',
        decisionReason: (patch.decisionReason ?? '').slice(0, 500),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async createJournalEntryDraft(
    orgId: string,
    entry: Omit<JournalEntry, 'createdAt' | 'updatedAt' | 'lines' | 'exchangeRate'>
  ): Promise<void> {
    const db = getFirebaseDb();
    const path = `organizations/${orgId}/journalEntries/${entry.id}`;
    try {
      await setDoc(doc(db, 'organizations', orgId, 'journalEntries', entry.id), {
        id: entry.id,
        organizationId: orgId,
        fiscalPeriodId: entry.fiscalPeriodId,
        entryNumber: entry.entryNumber.slice(0, 40),
        description: entry.description.slice(0, 300),
        currencyCode: entry.currencyCode,
        totalDebitMinor: entry.totalDebitMinor,
        totalCreditMinor: entry.totalCreditMinor,
        status: 'draft',
        sourceDocRef: entry.sourceDocRef.slice(0, 80),
        createdBy: entry.createdBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  /**
   * Atomically persists a validated P2P workflow state transition, its idempotency lock,
   * linked inventory/accounting records, and immutable audit event in a single Firestore writeBatch.
   * If any document fails security rules or network commit, zero documents are written.
   */
  async commitP2PTransaction(
    orgId: string,
    result: P2PActionExecutionResult,
    opts?: { existingStockItemIds?: Set<string> }
  ): Promise<void> {
    const db = getFirebaseDb();
    const sanitizedKeyId = result.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
    const batchPath = `organizations/${orgId}/p2p_batch/${result.action}/${sanitizedKeyId}`;
    try {
      const batch = writeBatch(db);

      // 1. Idempotency create-once lock
      batch.set(doc(db, 'organizations', orgId, 'idempotencyKeys', sanitizedKeyId), {
        id: sanitizedKeyId,
        organizationId: orgId,
        action: result.action.slice(0, 64),
        actorId: result.auditEvent.actorId,
        resourceId: result.auditEvent.resourceId.slice(0, 128),
        createdAt: serverTimestamp(),
      });

      // 2. Immutable audit event
      batch.set(doc(db, 'organizations', orgId, 'auditEvents', result.auditEvent.id), {
        id: result.auditEvent.id,
        organizationId: orgId,
        actorId: result.auditEvent.actorId,
        actorName: result.auditEvent.actorName.slice(0, 120),
        action: result.auditEvent.action.slice(0, 80),
        resourceType: result.auditEvent.resourceType.slice(0, 64),
        resourceId: result.auditEvent.resourceId.slice(0, 128),
        outcome: result.auditEvent.outcome,
        correlationId: result.auditEvent.correlationId.slice(0, 64),
        summary: result.auditEvent.summary.slice(0, 500),
        createdAt: serverTimestamp(),
      });

      // 3. Supplier Master
      if (result.createdSupplier) {
        const s = result.createdSupplier;
        batch.set(doc(db, 'organizations', orgId, 'suppliers', s.id), {
          id: s.id,
          organizationId: orgId,
          code: s.code.slice(0, 24),
          name: s.name.slice(0, 160),
          tinNumber: s.tinNumber.slice(0, 32),
          vatRegistered: s.vatRegistered,
          email: s.email.slice(0, 254),
          phone: s.phone.slice(0, 32),
          city: s.city.slice(0, 80),
          paymentTermsDays: s.paymentTermsDays,
          bankName: s.bankName.slice(0, 100),
          bankAccountMasked: s.bankAccountMasked.slice(0, 40),
          status: s.status,
          createdBy: s.createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // 4. Purchase Requisition
      if (result.requisition) {
        const r = result.requisition;
        const reqRef = doc(db, 'organizations', orgId, 'purchaseRequisitions', r.id);
        if (result.action === 'create_requisition') {
          batch.set(reqRef, {
            id: r.id,
            organizationId: orgId,
            requisitionNumber: r.requisitionNumber.slice(0, 40),
            title: r.title.slice(0, 180),
            justification: r.justification.slice(0, 400),
            supplierId: r.supplierId,
            supplierName: r.supplierName.slice(0, 160),
            branchId: r.branchId,
            departmentId: r.departmentId,
            costCenterCode: r.costCenterCode.slice(0, 32),
            currencyCode: r.currencyCode,
            lines: r.lines,
            subtotalMinor: r.subtotalMinor,
            vatRateBps: r.vatRateBps,
            vatMinor: r.vatMinor,
            totalMinor: r.totalMinor,
            requesterId: r.requesterId,
            requesterName: r.requesterName.slice(0, 120),
            status: r.status,
            ...(r.workflowInstanceId ? { workflowInstanceId: r.workflowInstanceId } : {}),
            ...(r.idempotencyKey ? { idempotencyKey: r.idempotencyKey.slice(0, 96) } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const patch: Record<string, unknown> = {
            status: r.status,
            updatedAt: serverTimestamp(),
          };
          if (r.workflowInstanceId !== undefined) patch.workflowInstanceId = r.workflowInstanceId;
          if (r.approvedBy !== undefined) patch.approvedBy = r.approvedBy;
          if (r.approvedByName !== undefined) patch.approvedByName = r.approvedByName.slice(0, 120);
          if (r.approvedAt !== undefined) patch.approvedAt = r.approvedAt;
          if (r.decisionReason !== undefined) patch.decisionReason = r.decisionReason.slice(0, 500);
          if (r.convertedPoId !== undefined) patch.convertedPoId = r.convertedPoId;
          batch.update(reqRef, patch);
        }
      }

      // 5. Synchronized Workflow Instance
      if (result.workflowInstance) {
        const wf = result.workflowInstance;
        const wfRef = doc(db, 'organizations', orgId, 'workflowInstances', wf.id);
        if (result.action === 'create_requisition' || result.action === 'submit_requisition') {
          batch.set(wfRef, {
            id: wf.id,
            organizationId: orgId,
            workflowDefinitionId: wf.workflowDefinitionId,
            module: wf.module.slice(0, 40),
            resourceType: wf.resourceType.slice(0, 64),
            resourceId: wf.resourceId.slice(0, 128),
            title: wf.title.slice(0, 180),
            requesterId: wf.requesterId,
            requesterName: wf.requesterName.slice(0, 120),
            branchId: wf.branchId ?? '',
            departmentId: wf.departmentId ?? '',
            amountMinor: wf.amountMinor,
            currencyCode: wf.currencyCode,
            status: wf.status,
            currentStep: wf.currentStep,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(wfRef, {
            status: wf.status,
            currentStep: wf.currentStep,
            decisionBy: wf.decisionBy ?? '',
            decisionReason: (wf.decisionReason ?? '').slice(0, 500),
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 6. Purchase Order
      if (result.purchaseOrder) {
        const po = result.purchaseOrder;
        const poRef = doc(db, 'organizations', orgId, 'purchaseOrders', po.id);
        if (result.action === 'issue_purchase_order') {
          batch.set(poRef, {
            id: po.id,
            organizationId: orgId,
            poNumber: po.poNumber.slice(0, 40),
            requisitionId: po.requisitionId,
            requisitionNumber: po.requisitionNumber.slice(0, 40),
            supplierId: po.supplierId,
            supplierName: po.supplierName.slice(0, 160),
            branchId: po.branchId,
            departmentId: po.departmentId,
            costCenterCode: po.costCenterCode.slice(0, 32),
            currencyCode: po.currencyCode,
            lines: po.lines,
            subtotalMinor: po.subtotalMinor,
            vatRateBps: po.vatRateBps,
            vatMinor: po.vatMinor,
            totalMinor: po.totalMinor,
            status: po.status,
            issuedBy: po.issuedBy,
            issuedByName: po.issuedByName.slice(0, 120),
            issuedAt: po.issuedAt,
            expectedDeliveryDate: po.expectedDeliveryDate.slice(0, 32),
            grnIds: po.grnIds,
            invoiceIds: po.invoiceIds,
            idempotencyKey: po.idempotencyKey.slice(0, 96),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(poRef, {
            lines: po.lines,
            status: po.status,
            grnIds: po.grnIds,
            invoiceIds: po.invoiceIds,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 7. Goods Receipt Note (append-only)
      if (result.goodsReceipt) {
        const g = result.goodsReceipt;
        batch.set(doc(db, 'organizations', orgId, 'goodsReceipts', g.id), {
          id: g.id,
          organizationId: orgId,
          grnNumber: g.grnNumber.slice(0, 40),
          purchaseOrderId: g.purchaseOrderId,
          poNumber: g.poNumber.slice(0, 40),
          supplierId: g.supplierId,
          supplierName: g.supplierName.slice(0, 160),
          branchId: g.branchId,
          warehouseName: g.warehouseName.slice(0, 120),
          deliveryNoteRef: g.deliveryNoteRef.slice(0, 80),
          lines: g.lines,
          totalReceivedMinor: g.totalReceivedMinor,
          status: g.status,
          stockMovementIds: g.stockMovementIds,
          journalEntryId: g.journalEntryId,
          journalEntryNumber: g.journalEntryNumber.slice(0, 40),
          receivedBy: g.receivedBy,
          receivedByName: g.receivedByName.slice(0, 120),
          idempotencyKey: g.idempotencyKey.slice(0, 96),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // 8. Stock Balances
      if (result.updatedStockItems && result.updatedStockItems.length > 0) {
        for (const item of result.updatedStockItems) {
          const itemRef = doc(db, 'organizations', orgId, 'stockItems', item.id);
          if (opts?.existingStockItemIds?.has(item.id)) {
            batch.update(itemRef, {
              onHandQty: item.onHandQty,
              reservedQty: item.reservedQty,
              weightedAvgCostMinor: item.weightedAvgCostMinor,
              totalValueMinor: item.totalValueMinor,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(itemRef, {
              id: item.id,
              organizationId: orgId,
              skuCode: item.skuCode.slice(0, 40),
              name: item.name.slice(0, 180),
              category: item.category.slice(0, 80),
              unitOfMeasure: item.unitOfMeasure.slice(0, 24),
              branchId: item.branchId,
              warehouseName: item.warehouseName.slice(0, 120),
              onHandQty: item.onHandQty,
              reservedQty: item.reservedQty,
              reorderPointQty: item.reorderPointQty,
              weightedAvgCostMinor: item.weightedAvgCostMinor,
              totalValueMinor: item.totalValueMinor,
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      // 9. Stock Movements (append-only)
      if (result.createdStockMovements && result.createdStockMovements.length > 0) {
        for (const mov of result.createdStockMovements) {
          batch.set(doc(db, 'organizations', orgId, 'stockMovements', mov.id), {
            id: mov.id,
            organizationId: orgId,
            movementNumber: mov.movementNumber.slice(0, 48),
            skuId: mov.skuId,
            skuCode: mov.skuCode.slice(0, 40),
            itemName: mov.itemName.slice(0, 180),
            branchId: mov.branchId,
            warehouseName: mov.warehouseName.slice(0, 120),
            movementType: mov.movementType,
            quantityDelta: mov.quantityDelta,
            unitCostMinor: mov.unitCostMinor,
            totalValueMinor: mov.totalValueMinor,
            balanceAfterQty: mov.balanceAfterQty,
            sourceDocType: mov.sourceDocType,
            sourceDocId: mov.sourceDocId,
            sourceDocNumber: mov.sourceDocNumber.slice(0, 48),
            accountingJournalRef: mov.accountingJournalRef.slice(0, 48),
            actorId: mov.actorId,
            actorName: mov.actorName.slice(0, 120),
            idempotencyKey: mov.idempotencyKey.slice(0, 96),
            createdAt: serverTimestamp(),
          });
        }
      }

      // 10. Supplier Invoice (includes top-level threeWayMatchMatched for rule checks)
      if (result.supplierInvoice) {
        const inv = result.supplierInvoice;
        const invRef = doc(db, 'organizations', orgId, 'supplierInvoices', inv.id);
        if (result.action === 'create_supplier_invoice') {
          batch.set(invRef, {
            id: inv.id,
            organizationId: orgId,
            invoiceNumber: inv.invoiceNumber.slice(0, 40),
            supplierInvoiceRef: inv.supplierInvoiceRef.slice(0, 80),
            purchaseOrderId: inv.purchaseOrderId,
            poNumber: inv.poNumber.slice(0, 40),
            grnIds: inv.grnIds,
            supplierId: inv.supplierId,
            supplierName: inv.supplierName.slice(0, 160),
            branchId: inv.branchId,
            currencyCode: inv.currencyCode,
            fiscalPeriodId: inv.fiscalPeriodId.slice(0, 64),
            lines: inv.lines,
            subtotalMinor: inv.subtotalMinor,
            vatRateBps: inv.vatRateBps,
            vatMinor: inv.vatMinor,
            totalMinor: inv.totalMinor,
            paidMinor: inv.paidMinor,
            status: inv.status,
            threeWayMatch: inv.threeWayMatch,
            threeWayMatchMatched: inv.threeWayMatch.matched,
            createdBy: inv.createdBy,
            createdByName: inv.createdByName.slice(0, 120),
            paymentIds: inv.paymentIds,
            idempotencyKey: inv.idempotencyKey.slice(0, 96),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const patch: Record<string, unknown> = {
            lines: inv.lines,
            grnIds: inv.grnIds,
            subtotalMinor: inv.subtotalMinor,
            vatMinor: inv.vatMinor,
            totalMinor: inv.totalMinor,
            paidMinor: inv.paidMinor,
            status: inv.status,
            threeWayMatch: inv.threeWayMatch,
            threeWayMatchMatched: inv.threeWayMatch.matched,
            paymentIds: inv.paymentIds,
            updatedAt: serverTimestamp(),
          };
          if (inv.approvedBy !== undefined) patch.approvedBy = inv.approvedBy;
          if (inv.approvedByName !== undefined) patch.approvedByName = inv.approvedByName.slice(0, 120);
          if (inv.approvedAt !== undefined) patch.approvedAt = inv.approvedAt;
          if (inv.postedBy !== undefined) patch.postedBy = inv.postedBy;
          if (inv.postedAt !== undefined) patch.postedAt = inv.postedAt;
          if (inv.journalEntryId !== undefined) patch.journalEntryId = inv.journalEntryId;
          if (inv.journalEntryNumber !== undefined) patch.journalEntryNumber = inv.journalEntryNumber.slice(0, 40);
          batch.update(invRef, patch);
        }
      }

      // 11. Supplier Payment (append-only)
      if (result.supplierPayment) {
        const pay = result.supplierPayment;
        batch.set(doc(db, 'organizations', orgId, 'supplierPayments', pay.id), {
          id: pay.id,
          organizationId: orgId,
          paymentNumber: pay.paymentNumber.slice(0, 40),
          supplierInvoiceId: pay.supplierInvoiceId,
          invoiceNumber: pay.invoiceNumber.slice(0, 40),
          purchaseOrderId: pay.purchaseOrderId,
          poNumber: pay.poNumber.slice(0, 40),
          supplierId: pay.supplierId,
          supplierName: pay.supplierName.slice(0, 160),
          currencyCode: pay.currencyCode,
          fiscalPeriodId: pay.fiscalPeriodId.slice(0, 64),
          amountMinor: pay.amountMinor,
          paymentMethod: pay.paymentMethod,
          bankAccountCode: pay.bankAccountCode.slice(0, 24),
          paymentReference: pay.paymentReference.slice(0, 80),
          status: pay.status,
          journalEntryId: pay.journalEntryId,
          journalEntryNumber: pay.journalEntryNumber.slice(0, 40),
          paidBy: pay.paidBy,
          paidByName: pay.paidByName.slice(0, 120),
          idempotencyKey: pay.idempotencyKey.slice(0, 96),
          createdAt: serverTimestamp(),
        });
      }

      // 12. Balanced Accounting Journal Entry (strict 13-key schema matching isValidJournalEntry)
      if (result.journalEntry) {
        const je = result.journalEntry;
        batch.set(doc(db, 'organizations', orgId, 'journalEntries', je.id), {
          id: je.id,
          organizationId: orgId,
          fiscalPeriodId: je.fiscalPeriodId.slice(0, 64),
          entryNumber: je.entryNumber.slice(0, 40),
          description: je.description.slice(0, 300),
          currencyCode: je.currencyCode,
          totalDebitMinor: je.totalDebitMinor,
          totalCreditMinor: je.totalCreditMinor,
          status: je.status,
          sourceDocRef: je.sourceDocRef.slice(0, 80),
          createdBy: je.createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, batchPath);
    }
  }
}

export const firestoreErpRepository = new FirestoreErpRepository();
