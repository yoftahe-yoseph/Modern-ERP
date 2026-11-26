'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirebaseAuth,
  googleAuthProvider,
  testFirestoreConnection,
} from '@/lib/firebase/client';
import { firestoreErpRepository } from '@/lib/repositories/erp-repository';
import {
  buildDemoSeedData,
  DEMO_PERSONAS,
  type DemoPersona,
  type TenantWorkspaceDataset,
} from '@/lib/erp/demo-data';
import {
  evaluateAuthorization,
  evaluateRoleAssignmentGuard,
  type AuthActorContext,
  type AuthorizationDecision,
} from '@/lib/erp/authorization';
import { buildDefaultRoles } from '@/lib/erp/permissions';
import {
  applyJournalEntryToAccounts,
  type P2PActionExecutionResult,
} from '@/lib/erp/procurement';
import type {
  AccessReviewRecord,
  AuditEvent,
  Branch,
  CalendarMode,
  CurrencyCode,
  Department,
  JournalEntry,
  LocaleCode,
  ModuleId,
  Organization,
  OrganizationMembership,
  P2PActionType,
  RoleDefinition,
  WorkflowActionRecord,
  WorkflowInstance,
} from '@/lib/erp/types';

export type WorkspaceMode = 'unauthenticated' | 'demo' | 'firebase';

export interface ActiveBanner {
  id: string;
  tone: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

interface ErpContextValue {
  mode: WorkspaceMode;
  authReady: boolean;
  loadingData: boolean;
  firebaseUser: FirebaseUser | null;
  firestoreHealth: 'checking' | 'connected' | 'offline' | 'unauthenticated';
  banner: ActiveBanner | null;
  clearBanner: () => void;
  notify: (tone: ActiveBanner['tone'], message: string) => void;

  // Navigation & preferences
  activeModule: ModuleId;
  setActiveModule: (moduleId: ModuleId) => void;
  locale: LocaleCode;
  setLocale: (locale: LocaleCode) => void;
  calendarMode: CalendarMode;
  setCalendarMode: (mode: CalendarMode) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;

  // Multi-tenant state
  organizations: Organization[];
  activeOrgId: string;
  setActiveOrgId: (orgId: string) => void;
  activeDataset: TenantWorkspaceDataset | null;
  selectedBranchId: string; // 'all' or branchId
  setSelectedBranchId: (branchId: string) => void;

  // Active identity & RBAC
  activeUser: {
    uid: string;
    displayName: string;
    email: string;
    emailVerified: boolean;
    isPlatformAdmin: boolean;
  } | null;
  activeMembership: OrganizationMembership | null;
  activeRole: RoleDefinition | null;
  activePermissions: string[];
  demoPersonas: DemoPersona[];
  switchDemoPersona: (userId: string) => void;
  checkPermission: (
    permission: string,
    opts?: {
      organizationId?: string;
      amountMinor?: number;
      requesterId?: string;
      requireSeparationOfDuties?: boolean;
      targetScopeType?: OrganizationMembership['scopeType'];
      targetScopeId?: string;
    }
  ) => AuthorizationDecision;

  // Auth actions
  enterDemoWorkspace: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutWorkspace: () => Promise<void>;

  // Domain mutations
  createOrganization: (input: {
    name: string;
    legalName: string;
    tinNumber: string;
    vatNumber: string;
    countryCode: Organization['countryCode'];
    currencyCode: CurrencyCode;
    calendarMode: CalendarMode;
    fiscalYearStartMonth: number;
    brandingName: string;
    brandingMonogram: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateOrganizationSettings: (
    patch: Partial<
      Pick<
        Organization,
        'name' | 'legalName' | 'tinNumber' | 'vatNumber' | 'currencyCode' | 'calendarMode' | 'fiscalYearStartMonth' | 'brandingName' | 'brandingMonogram'
      >
    >
  ) => Promise<{ ok: boolean; error?: string }>;
  addBranch: (input: {
    code: string;
    name: string;
    region: string;
    city: string;
    phone: string;
    isHeadquarters: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  addDepartment: (input: {
    branchId: string;
    code: string;
    name: string;
    costCenterCode: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  createRole: (input: {
    name: string;
    description: string;
    permissions: string[];
    maxApprovalLimitMinor: number;
    isPlatformLevel?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateRole: (
    roleId: string,
    patch: Partial<Pick<RoleDefinition, 'name' | 'description' | 'status' | 'permissions' | 'maxApprovalLimitMinor'>>
  ) => Promise<{ ok: boolean; error?: string }>;
  inviteMember: (input: {
    displayName: string;
    email: string;
    roleId: string;
    scopeType: OrganizationMembership['scopeType'];
    scopeId?: string;
    approvalLimitMinor: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateMemberAssignment: (
    membershipId: string,
    patch: {
      roleId?: string;
      status?: OrganizationMembership['status'];
      scopeType?: OrganizationMembership['scopeType'];
      scopeId?: string;
      approvalLimitMinor?: number;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  recordAccessReview: (input: {
    targetUserId: string;
    targetUserName: string;
    targetRoleName: string;
    decision: AccessReviewRecord['decision'];
    notes: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  createWorkflowRequest: (input: {
    workflowDefinitionId: string;
    title: string;
    module: string;
    resourceType: string;
    resourceId: string;
    amountMinor: number;
    currencyCode: CurrencyCode;
  }) => Promise<{ ok: boolean; error?: string }>;
  transitionWorkflow: (
    instanceId: string,
    action: WorkflowActionRecord['action'],
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  submitJournalDraft: (
    entry: Omit<JournalEntry, 'id' | 'organizationId' | 'createdBy' | 'createdAt' | 'updatedAt' | 'status'>
  ) => Promise<{ ok: boolean; error?: string; errors?: string[] }>;
  executeP2PWorkflowAction: (
    action: P2PActionType,
    payload: Record<string, unknown>,
    idempotencyKey?: string
  ) => Promise<
    | P2PActionExecutionResult
    | { ok: false; error: string; code?: string; status?: number }
  >;
  markNotificationRead: (notificationId: string) => void;
  exportDatasetCsv: (datasetName: string, rows: Record<string, unknown>[]) => Promise<{ ok: boolean; error?: string }>;
}

const ErpContext = createContext<ErpContextValue | null>(null);

function makeCorrelationId(): string {
  return `corr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function ErpProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<WorkspaceMode>('unauthenticated');
  const [authReady, setAuthReady] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firestoreHealth, setFirestoreHealth] = useState<'checking' | 'connected' | 'offline' | 'unauthenticated'>('checking');
  const [banner, setBanner] = useState<ActiveBanner | null>(null);

  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [locale, setLocale] = useState<LocaleCode>('en');
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('gregorian');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const [datasets, setDatasets] = useState<Record<string, TenantWorkspaceDataset>>(() => buildDemoSeedData());
  const [activeOrgId, setActiveOrgId] = useState<string>('org-abyssinia-demo');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [demoPersonaId, setDemoPersonaId] = useState<string>(DEMO_PERSONAS[0].userId);
  const [processedIdempotencyKeys, setProcessedIdempotencyKeys] = useState<string[]>([]);

  const notify = useCallback((tone: ActiveBanner['tone'], message: string) => {
    setBanner({ id: `bnr-${Date.now()}`, tone, message });
  }, []);

  const clearBanner = useCallback(() => setBanner(null), []);

  // Theme class sync on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  // Startup Firestore connectivity probe + ?autostart=1 support + Firebase Auth listener
  useEffect(() => {
    let active = true;
    const shouldAutostart = new URLSearchParams(window.location.search).get('autostart') === '1';

    testFirestoreConnection().then((status) => {
      if (active) setFirestoreHealth(status);
    });

    const auth = getFirebaseAuth();
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setFirebaseUser(user);
      if (user) {
        setMode('firebase');
        setLoadingData(true);
        try {
          await firestoreErpRepository.ensureUserProfile({
            uid: user.uid,
            displayName: user.displayName || user.email?.split('@')[0] || 'ERP User',
            email: user.email || '',
          });
          const isPlatformAdmin = user.emailVerified && user.email === 'yoftaheyoseph5@gmail.com';
          const memberships = await firestoreErpRepository.listUserMemberships(user.uid);
          const loaded: Record<string, TenantWorkspaceDataset> = {};
          for (const m of memberships) {
            if (m.status === 'active') {
              const ds = await firestoreErpRepository.loadTenantDataset(
                m.organizationId,
                user.uid,
                isPlatformAdmin
              );
              if (ds) {
                loaded[m.organizationId] = ds;
              }
            }
          }
          if (active) {
            setDatasets(loaded);
            const firstOrgId = Object.keys(loaded)[0] ?? '';
            setActiveOrgId(firstOrgId);
            if (firstOrgId && loaded[firstOrgId]) {
              setCalendarMode(loaded[firstOrgId].organization.calendarMode);
            }
          }
        } catch (err) {
          if (active) {
            notify('error', err instanceof Error ? err.message : 'Unable to load organization workspace from Firestore.');
          }
        } finally {
          if (active) setLoadingData(false);
        }
      } else if (shouldAutostart) {
        setDatasets(buildDemoSeedData());
        setActiveOrgId('org-abyssinia-demo');
        setMode('demo');
      }
      if (active) setAuthReady(true);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [notify]);

  const activeUser = useMemo(() => {
    if (mode === 'firebase' && firebaseUser) {
      const email = firebaseUser.email ?? '';
      return {
        uid: firebaseUser.uid,
        displayName: firebaseUser.displayName || email.split('@')[0] || 'ERP User',
        email,
        emailVerified: firebaseUser.emailVerified,
        isPlatformAdmin: firebaseUser.emailVerified && email === 'yoftaheyoseph5@gmail.com',
      };
    }
    if (mode === 'demo') {
      const persona = DEMO_PERSONAS.find((p) => p.userId === demoPersonaId) ?? DEMO_PERSONAS[0];
      return {
        uid: persona.userId,
        displayName: persona.displayName,
        email: persona.email,
        emailVerified: true,
        isPlatformAdmin: persona.isPlatformAdmin,
      };
    }
    return null;
  }, [mode, firebaseUser, demoPersonaId]);

  const organizations = useMemo(
    () => Object.values(datasets).map((d) => d.organization),
    [datasets]
  );

  const activeDataset = useMemo(
    () => (activeOrgId ? datasets[activeOrgId] ?? null : null),
    [datasets, activeOrgId]
  );

  const actorContext = useMemo<AuthActorContext | null>(() => {
    if (!activeUser) return null;
    const memberships = Object.values(datasets).flatMap((d) =>
      d.memberships.filter((m) => m.userId === activeUser.uid)
    );
    const rolesByOrg = Object.fromEntries(
      Object.entries(datasets).map(([orgId, d]) => [orgId, d.roles])
    );
    return {
      userId: activeUser.uid,
      emailVerified: activeUser.emailVerified,
      isPlatformAdmin: activeUser.isPlatformAdmin,
      memberships,
      rolesByOrg,
    };
  }, [activeUser, datasets]);

  const activeMembership = useMemo(() => {
    if (!activeDataset || !activeUser) return null;
    return activeDataset.memberships.find((m) => m.userId === activeUser.uid) ?? null;
  }, [activeDataset, activeUser]);

  const activeRole = useMemo(() => {
    if (!activeDataset || !activeMembership) return null;
    return activeDataset.roles.find((r) => r.id === activeMembership.roleId) ?? null;
  }, [activeDataset, activeMembership]);

  const activePermissions = useMemo(() => {
    if (!activeRole || activeRole.status !== 'active' || activeMembership?.status !== 'active') {
      return [];
    }
    return activeRole.permissions;
  }, [activeRole, activeMembership]);

  const checkPermission = useCallback(
    (
      permission: string,
      opts?: {
        organizationId?: string;
        amountMinor?: number;
        requesterId?: string;
        requireSeparationOfDuties?: boolean;
        targetScopeType?: OrganizationMembership['scopeType'];
        targetScopeId?: string;
      }
    ): AuthorizationDecision => {
      return evaluateAuthorization(actorContext, {
        organizationId: opts?.organizationId ?? activeOrgId,
        permission,
        amountMinor: opts?.amountMinor,
        requesterId: opts?.requesterId,
        requireSeparationOfDuties: opts?.requireSeparationOfDuties,
        targetScopeType: opts?.targetScopeType,
        targetScopeId: opts?.targetScopeId,
      });
    },
    [actorContext, activeOrgId]
  );

  const appendAudit = useCallback(
    async (
      orgId: string,
      eventInput: Omit<AuditEvent, 'id' | 'organizationId' | 'actorId' | 'actorName' | 'correlationId' | 'createdAt'>
    ) => {
      if (!activeUser) return;
      const nowIso = new Date().toISOString();
      const event: AuditEvent = {
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        organizationId: orgId,
        actorId: activeUser.uid,
        actorName: activeUser.displayName,
        correlationId: makeCorrelationId(),
        createdAt: nowIso,
        ...eventInput,
      };
      setDatasets((prev) => {
        const target = prev[orgId];
        if (!target) return prev;
        return {
          ...prev,
          [orgId]: {
            ...target,
            auditEvents: [event, ...target.auditEvents],
          },
        };
      });
      if (mode === 'firebase') {
        try {
          await firestoreErpRepository.recordAuditEvent(orgId, event);
        } catch (err) {
          console.error('[ERP Audit Persistence Failure]', err);
        }
      }
    },
    [activeUser, mode]
  );

  const enterDemoWorkspace = useCallback(() => {
    const seed = buildDemoSeedData();
    setDatasets(seed);
    setActiveOrgId('org-abyssinia-demo');
    setSelectedBranchId('all');
    setDemoPersonaId(DEMO_PERSONAS[0].userId);
    setCalendarMode('gregorian');
    setActiveModule('dashboard');
    setMode('demo');
    notify('info', 'Entered Demonstration Workspace using synthetic Ethiopian enterprise data.');
  }, [notify]);

  const signInWithGoogle = useCallback(async () => {
    try {
      const auth = getFirebaseAuth();
      await signInWithPopup(auth, googleAuthProvider);
      notify('success', 'Signed in via Firebase Authentication.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Google sign-in failed.';
      notify('error', `Authentication error: ${message}`);
    }
  }, [notify]);

  const signOutWorkspace = useCallback(async () => {
    if (activeOrgId && activeUser) {
      await appendAudit(activeOrgId, {
        action: 'auth.sign_out',
        resourceType: 'Session',
        resourceId: activeUser.uid,
        outcome: 'success',
        summary: `${activeUser.displayName} signed out of workspace.`,
      });
    }
    if (mode === 'firebase') {
      await firebaseSignOut(getFirebaseAuth());
    }
    setMode('unauthenticated');
    setActiveModule('dashboard');
    notify('info', 'Signed out cleanly.');
  }, [activeOrgId, activeUser, appendAudit, mode, notify]);

  const switchDemoPersona = useCallback(
    (userId: string) => {
      if (mode !== 'demo') return;
      setDemoPersonaId(userId);
      const persona = DEMO_PERSONAS.find((p) => p.userId === userId);
      // If user does not belong to current org, switch them to an org they belong to
      const targetDs = datasets[activeOrgId];
      const hasMembershipHere = targetDs?.memberships.some((m) => m.userId === userId);
      if (!hasMembershipHere) {
        const firstAllowed = Object.values(datasets).find((d) =>
          d.memberships.some((m) => m.userId === userId)
        );
        if (firstAllowed) setActiveOrgId(firstAllowed.organization.id);
      }
      if (persona) {
        notify('info', `Active demonstration identity switched to ${persona.displayName} (${persona.title}).`);
      }
    },
    [mode, datasets, activeOrgId, notify]
  );

  const handleSetActiveOrgId = useCallback(
    (nextOrgId: string) => {
      if (!datasets[nextOrgId]) return;
      // Enforce tenant isolation when switching organizations
      if (activeUser && !activeUser.isPlatformAdmin) {
        const hasMem = datasets[nextOrgId].memberships.some(
          (m) => m.userId === activeUser.uid && m.status === 'active'
        );
        if (!hasMem) {
          notify(
            'error',
            `Tenant isolation enforced: ${activeUser.displayName} is not an active member of ${datasets[nextOrgId].organization.name}.`
          );
          void appendAudit(activeOrgId, {
            action: 'tenant.switch.attempted',
            resourceType: 'Organization',
            resourceId: nextOrgId,
            outcome: 'denied',
            summary: `Blocked unauthorized cross-organization switch attempt to '${nextOrgId}'.`,
          });
          return;
        }
      }
      setActiveOrgId(nextOrgId);
      setSelectedBranchId('all');
      setCalendarMode(datasets[nextOrgId].organization.calendarMode);
    },
    [datasets, activeUser, notify, appendAudit, activeOrgId]
  );

  const createOrganization: ErpContextValue['createOrganization'] = useCallback(
    async (input) => {
      if (!activeUser) return { ok: false, error: 'Authentication required.' };
      const nowIso = new Date().toISOString();
      const orgId = `org-${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${Date.now().toString(36).slice(-4)}${mode === 'demo' ? '-demo' : ''}`;

      const newOrg: Organization = {
        id: orgId,
        ...input,
        ownerId: activeUser.uid,
        status: 'active',
        isDemo: mode === 'demo',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'firebase') {
        await firestoreErpRepository.bootstrapOrganization({
          userId: activeUser.uid,
          displayName: activeUser.displayName,
          email: activeUser.email,
          org: newOrg,
        });
        const ds = await firestoreErpRepository.loadTenantDataset(
          orgId,
          activeUser.uid,
          activeUser.isPlatformAdmin
        );
        if (ds) {
          setDatasets((prev) => ({ ...prev, [orgId]: ds }));
          setActiveOrgId(orgId);
          setCalendarMode(newOrg.calendarMode);
        }
        notify('success', `Organization '${newOrg.name}' provisioned in Cloud Firestore.`);
        return { ok: true };
      }

      // Demo mode tenant creation
      const defaultRoles = buildDefaultRoles(orgId, activeUser.uid, nowIso);
      const ownerMembership: OrganizationMembership = {
        id: `${orgId}_${activeUser.uid}`,
        organizationId: orgId,
        userId: activeUser.uid,
        displayName: activeUser.displayName,
        emailMasked: activeUser.email,
        roleId: 'role-company-owner',
        roleName: 'Company Owner',
        isOrgAdmin: true,
        isHrAuthorized: true,
        scopeType: 'organization',
        approvalLimitMinor: 50_000_000_00,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const hqBranch: Branch = {
        id: `br-hq-${Date.now().toString(36)}`,
        organizationId: orgId,
        code: 'HQ-01',
        name: `${input.name} Head Office`,
        region: input.countryCode === 'ET' ? 'Addis Ababa' : 'Headquarters',
        city: input.countryCode === 'ET' ? 'Addis Ababa' : 'Primary City',
        phone: input.countryCode === 'ET' ? '+251110000000' : '',
        isHeadquarters: true,
        status: 'active',
        createdBy: activeUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const newDataset: TenantWorkspaceDataset = {
        organization: newOrg,
        branches: [hqBranch],
        departments: [],
        roles: defaultRoles,
        memberships: [ownerMembership],
        workflowDefinitions: [
          {
            id: `wfd-pr-${Date.now().toString(36)}`,
            organizationId: orgId,
            code: 'WF-PR-STD',
            name: 'Standard Purchase Approval Workflow',
            module: 'procurement',
            version: 1,
            steps: [
              {
                stepNumber: 1,
                name: 'Authorized Approval',
                requiredPermission: 'workflow.request.approve',
                approvalMode: 'sequential',
                slaHours: 24,
              },
            ],
            requireSeparationOfDuties: true,
            thresholdMinor: 100_000_00,
            status: 'active',
            createdBy: activeUser.uid,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ],
        workflowInstances: [],
        auditEvents: [
          {
            id: `evt-org-${Date.now()}`,
            organizationId: orgId,
            actorId: activeUser.uid,
            actorName: activeUser.displayName,
            action: 'organization.created',
            resourceType: 'Organization',
            resourceId: orgId,
            outcome: 'success',
            correlationId: makeCorrelationId(),
            summary: `Provisioned isolated organization tenant '${newOrg.name}'.`,
            createdAt: nowIso,
          },
        ],
        accounts: [
          { code: '1010', name: 'Cash on Hand', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '1020', name: 'Operating Bank Account', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '1150', name: 'VAT Input Receivable (15%)', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '1210', name: 'Inventory — Raw Materials & Packaging', category: 'Asset', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
          { code: '2010', name: 'Accounts Payable — Trade Suppliers', category: 'Liability', normalBalance: 'credit', balanceMinor: 0, status: 'active' },
          { code: '2020', name: 'Goods Received Not Invoiced (GRNI Clearing)', category: 'Liability', normalBalance: 'credit', balanceMinor: 0, status: 'active' },
          { code: '4010', name: 'Operating Revenue', category: 'Revenue', normalBalance: 'credit', balanceMinor: 0, status: 'active' },
          { code: '5010', name: 'Operating Expenses', category: 'Expense', normalBalance: 'debit', balanceMinor: 0, status: 'active' },
        ],
        fiscalPeriods: [
          {
            id: `fp-${Date.now().toString(36)}`,
            organizationId: orgId,
            code: 'FY2019-M05',
            name: 'Hidar 2019 / Nov 2026',
            startDate: '2026-11-10',
            endDate: '2026-12-09',
            status: 'open',
          },
        ],
        journalEntries: [],
        accessReviews: [],
        notifications: [],
        suppliers: [],
        purchaseRequisitions: [],
        purchaseOrders: [],
        goodsReceipts: [],
        stockItems: [],
        stockMovements: [],
        supplierInvoices: [],
        supplierPayments: [],
        idempotencyKeys: [],
      };

      setDatasets((prev) => ({ ...prev, [orgId]: newDataset }));
      setActiveOrgId(orgId);
      setSelectedBranchId('all');
      setCalendarMode(newOrg.calendarMode);
      notify('success', `Provisioned isolated tenant '${newOrg.name}'.`);
      return { ok: true };
    },
    [activeUser, mode, notify]
  );

  const updateOrganizationSettings: ErpContextValue['updateOrganizationSettings'] = useCallback(
    async (patch) => {
      const authz = checkPermission('organization.settings.configure');
      if (!authz.allowed) {
        await appendAudit(activeOrgId, {
          action: 'organization.settings.update',
          resourceType: 'Organization',
          resourceId: activeOrgId,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }

      const nowIso = new Date().toISOString();
      if (mode === 'firebase') {
        await firestoreErpRepository.updateOrganization(activeOrgId, patch);
      }
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            organization: { ...target.organization, ...patch, updatedAt: nowIso },
          },
        };
      });
      if (patch.calendarMode) setCalendarMode(patch.calendarMode);
      await appendAudit(activeOrgId, {
        action: 'organization.settings.updated',
        resourceType: 'Organization',
        resourceId: activeOrgId,
        outcome: 'success',
        summary: `Updated organization configuration (${Object.keys(patch).join(', ')}).`,
      });
      notify('success', 'Organization configuration updated and logged to audit trail.');
      return { ok: true };
    },
    [checkPermission, appendAudit, activeOrgId, mode, notify]
  );

  const addBranch: ErpContextValue['addBranch'] = useCallback(
    async (input) => {
      const authz = checkPermission('organization.settings.configure');
      if (!authz.allowed || !activeUser) {
        const reason = authz.reason;
        await appendAudit(activeOrgId, {
          action: 'branch.create',
          resourceType: 'Branch',
          resourceId: input.code,
          outcome: 'denied',
          summary: reason,
        });
        notify('error', reason);
        return { ok: false, error: reason };
      }
      const nowIso = new Date().toISOString();
      const branch: Branch = {
        id: `br-${input.code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`,
        organizationId: activeOrgId,
        ...input,
        status: 'active',
        createdBy: activeUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (mode === 'firebase') {
        await firestoreErpRepository.createBranch(activeOrgId, branch);
      }
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: { ...target, branches: [...target.branches, branch] },
        };
      });
      await appendAudit(activeOrgId, {
        action: 'branch.created',
        resourceType: 'Branch',
        resourceId: branch.id,
        outcome: 'success',
        summary: `Added operational branch '${branch.name}' (${branch.code}) in ${branch.city}, ${branch.region}.`,
      });
      notify('success', `Branch '${branch.name}' added.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeOrgId, mode, appendAudit, notify]
  );

  const addDepartment: ErpContextValue['addDepartment'] = useCallback(
    async (input) => {
      const authz = checkPermission('organization.settings.configure');
      if (!authz.allowed || !activeUser) {
        await appendAudit(activeOrgId, {
          action: 'department.create',
          resourceType: 'Department',
          resourceId: input.code,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      const nowIso = new Date().toISOString();
      const dept: Department = {
        id: `dept-${input.code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`,
        organizationId: activeOrgId,
        ...input,
        status: 'active',
        createdBy: activeUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (mode === 'firebase') {
        await firestoreErpRepository.createDepartment(activeOrgId, dept);
      }
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: { ...target, departments: [...target.departments, dept] },
        };
      });
      await appendAudit(activeOrgId, {
        action: 'department.created',
        resourceType: 'Department',
        resourceId: dept.id,
        outcome: 'success',
        summary: `Added department '${dept.name}' (Cost Center ${dept.costCenterCode}).`,
      });
      notify('success', `Department '${dept.name}' created.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeOrgId, mode, appendAudit, notify]
  );

  const createRole: ErpContextValue['createRole'] = useCallback(
    async (input) => {
      const authz = checkPermission('security.roles.manage');
      if (!authz.allowed || !activeUser) {
        await appendAudit(activeOrgId, {
          action: 'security.role.create',
          resourceType: 'Role',
          resourceId: input.name,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      if (input.isPlatformLevel && !activeUser.isPlatformAdmin) {
        const err = 'Escalation blocked: organization administrators cannot create platform-level roles.';
        await appendAudit(activeOrgId, {
          action: 'security.role.create',
          resourceType: 'Role',
          resourceId: input.name,
          outcome: 'denied',
          summary: err,
        });
        notify('error', err);
        return { ok: false, error: err };
      }
      if (!activeUser.isPlatformAdmin) {
        const actorPermSet = new Set(activePermissions);
        const disallowed = input.permissions.filter((p) => !actorPermSet.has(p));
        if (disallowed.length > 0) {
          const err = `Privilege escalation blocked: cannot grant permissions you do not hold (${disallowed.slice(0, 3).join(', ')}).`;
          await appendAudit(activeOrgId, {
            action: 'security.role.create',
            resourceType: 'Role',
            resourceId: input.name,
            outcome: 'denied',
            summary: err,
          });
          notify('error', err);
          return { ok: false, error: err };
        }
        if (activeRole && input.maxApprovalLimitMinor > activeRole.maxApprovalLimitMinor) {
          const err = 'Privilege escalation blocked: role approval limit cannot exceed your own role cap.';
          await appendAudit(activeOrgId, {
            action: 'security.role.create',
            resourceType: 'Role',
            resourceId: input.name,
            outcome: 'denied',
            summary: err,
          });
          notify('error', err);
          return { ok: false, error: err };
        }
      }
      const nowIso = new Date().toISOString();
      const role: RoleDefinition = {
        id: `role-${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${Date.now().toString(36).slice(-4)}`,
        organizationId: activeOrgId,
        name: input.name,
        description: input.description,
        isSystem: false,
        isPlatformLevel: Boolean(input.isPlatformLevel && activeUser.isPlatformAdmin),
        status: 'active',
        permissions: input.permissions,
        maxApprovalLimitMinor: input.maxApprovalLimitMinor,
        createdBy: activeUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (mode === 'firebase') {
        await firestoreErpRepository.createRole(activeOrgId, role);
      }
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: { ...target, roles: [role, ...target.roles] },
        };
      });
      await appendAudit(activeOrgId, {
        action: 'security.role.created',
        resourceType: 'Role',
        resourceId: role.id,
        outcome: 'success',
        summary: `Created custom role '${role.name}' with ${role.permissions.length} permissions and ETB ${(role.maxApprovalLimitMinor / 100).toLocaleString()} approval cap.`,
      });
      notify('success', `Custom role '${role.name}' created.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activePermissions, activeRole, activeOrgId, mode, appendAudit, notify]
  );

  const updateRole: ErpContextValue['updateRole'] = useCallback(
    async (roleId, patch) => {
      const authz = checkPermission('security.roles.manage');
      if (!authz.allowed || !activeUser || !activeDataset) {
        await appendAudit(activeOrgId, {
          action: 'security.role.update',
          resourceType: 'Role',
          resourceId: roleId,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      const existing = activeDataset.roles.find((r) => r.id === roleId);
      if (!existing) return { ok: false, error: 'Role not found.' };
      if (existing.isPlatformLevel && !activeUser.isPlatformAdmin) {
        const err = 'Organization administrators cannot modify platform-level roles.';
        await appendAudit(activeOrgId, {
          action: 'security.role.update',
          resourceType: 'Role',
          resourceId: roleId,
          outcome: 'denied',
          summary: err,
        });
        notify('error', err);
        return { ok: false, error: err };
      }
      if (!activeUser.isPlatformAdmin) {
        if (patch.permissions) {
          const actorPermSet = new Set(activePermissions);
          const disallowed = patch.permissions.filter((p) => !actorPermSet.has(p));
          if (disallowed.length > 0) {
            const err = `Privilege escalation blocked: cannot grant permissions you do not hold (${disallowed.slice(0, 3).join(', ')}).`;
            await appendAudit(activeOrgId, {
              action: 'security.role.update',
              resourceType: 'Role',
              resourceId: roleId,
              outcome: 'denied',
              summary: err,
            });
            notify('error', err);
            return { ok: false, error: err };
          }
        }
        if (
          patch.maxApprovalLimitMinor !== undefined &&
          activeRole &&
          patch.maxApprovalLimitMinor > activeRole.maxApprovalLimitMinor
        ) {
          const err = 'Privilege escalation blocked: role approval limit cannot exceed your own role cap.';
          await appendAudit(activeOrgId, {
            action: 'security.role.update',
            resourceType: 'Role',
            resourceId: roleId,
            outcome: 'denied',
            summary: err,
          });
          notify('error', err);
          return { ok: false, error: err };
        }
      }
      if (mode === 'firebase') {
        await firestoreErpRepository.updateRole(activeOrgId, roleId, patch);
      }
      const nowIso = new Date().toISOString();
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            roles: target.roles.map((r) => (r.id === roleId ? { ...r, ...patch, updatedAt: nowIso } : r)),
          },
        };
      });
      await appendAudit(activeOrgId, {
        action: 'security.role.updated',
        resourceType: 'Role',
        resourceId: roleId,
        outcome: 'success',
        summary: `Updated role '${existing.name}' (${Object.keys(patch).join(', ')}).`,
        changeSummary: patch.status
          ? { status: { before: existing.status, after: patch.status } }
          : undefined,
      });
      notify('success', `Role '${existing.name}' updated.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeDataset, activePermissions, activeRole, activeOrgId, mode, appendAudit, notify]
  );

  const inviteMember: ErpContextValue['inviteMember'] = useCallback(
    async (input) => {
      const authz = checkPermission('security.users.manage');
      if (!authz.allowed || !activeUser || !activeDataset) {
        await appendAudit(activeOrgId, {
          action: 'security.member.invite',
          resourceType: 'OrganizationMembership',
          resourceId: input.displayName,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      const targetRole = activeDataset.roles.find((r) => r.id === input.roleId);
      if (!targetRole) return { ok: false, error: 'Selected role not found.' };

      const newUserId = `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const guard = evaluateRoleAssignmentGuard({
        actorIsPlatformAdmin: activeUser.isPlatformAdmin,
        actorUserId: activeUser.uid,
        targetUserId: newUserId,
        targetRole,
        actorPermissions: activePermissions,
        requestedApprovalLimitMinor: input.approvalLimitMinor,
      });

      if (!guard.allowed) {
        await appendAudit(activeOrgId, {
          action: 'security.member.invite',
          resourceType: 'OrganizationMembership',
          resourceId: newUserId,
          outcome: 'denied',
          summary: guard.reason,
        });
        notify('error', guard.reason);
        return { ok: false, error: guard.reason };
      }

      const nowIso = new Date().toISOString();
      const [localPart, domain = 'company.et'] = input.email.split('@');
      const masked = `${localPart.slice(0, 1)}***@${domain}`;
      const newMembership: OrganizationMembership = {
        id: `${activeOrgId}_${newUserId}`,
        organizationId: activeOrgId,
        userId: newUserId,
        displayName: input.displayName,
        emailMasked: masked,
        roleId: targetRole.id,
        roleName: targetRole.name,
        isOrgAdmin: targetRole.permissions.includes('security.roles.manage'),
        isHrAuthorized: targetRole.permissions.includes('hr.confidential.view'),
        scopeType: input.scopeType,
        scopeId: input.scopeId || undefined,
        approvalLimitMinor: input.approvalLimitMinor,
        status: 'invited',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'firebase') {
        await firestoreErpRepository.upsertMembership(activeOrgId, newMembership, true);
      }

      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            memberships: [newMembership, ...target.memberships],
          },
        };
      });

      await appendAudit(activeOrgId, {
        action: 'security.member.invited',
        resourceType: 'OrganizationMembership',
        resourceId: newMembership.id,
        outcome: 'success',
        summary: `Invited ${input.displayName} as '${targetRole.name}' (${input.scopeType} scope).`,
      });
      notify('success', `Invitation recorded for ${input.displayName} (${targetRole.name}).`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeDataset, activePermissions, activeOrgId, mode, appendAudit, notify]
  );

  const updateMemberAssignment: ErpContextValue['updateMemberAssignment'] = useCallback(
    async (membershipId, patch) => {
      const authz = checkPermission('security.users.manage');
      if (!authz.allowed || !activeUser || !activeDataset) {
        await appendAudit(activeOrgId, {
          action: 'security.member.update',
          resourceType: 'OrganizationMembership',
          resourceId: membershipId,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      const targetMem = activeDataset.memberships.find((m) => m.id === membershipId);
      if (!targetMem) return { ok: false, error: 'Membership not found.' };

      const targetRole = activeDataset.roles.find((r) => r.id === (patch.roleId ?? targetMem.roleId));
      if (!targetRole) return { ok: false, error: 'Target role not found.' };

      const guard = evaluateRoleAssignmentGuard({
        actorIsPlatformAdmin: activeUser.isPlatformAdmin,
        actorUserId: activeUser.uid,
        targetUserId: targetMem.userId,
        targetRole,
        actorPermissions: activePermissions,
        requestedApprovalLimitMinor: patch.approvalLimitMinor ?? targetMem.approvalLimitMinor,
      });

      if (!guard.allowed) {
        await appendAudit(activeOrgId, {
          action: 'security.member.update',
          resourceType: 'OrganizationMembership',
          resourceId: membershipId,
          outcome: 'denied',
          summary: guard.reason,
        });
        notify('error', guard.reason);
        return { ok: false, error: guard.reason };
      }

      const nowIso = new Date().toISOString();
      const updatedMembership: OrganizationMembership = {
        ...targetMem,
        roleId: targetRole.id,
        roleName: targetRole.name,
        isOrgAdmin: targetRole.permissions.includes('security.roles.manage'),
        isHrAuthorized: targetRole.permissions.includes('hr.confidential.view'),
        status: patch.status ?? targetMem.status,
        scopeType: patch.scopeType ?? targetMem.scopeType,
        scopeId: patch.scopeId !== undefined ? patch.scopeId : targetMem.scopeId,
        approvalLimitMinor: patch.approvalLimitMinor ?? targetMem.approvalLimitMinor,
        updatedAt: nowIso,
      };

      if (mode === 'firebase') {
        await firestoreErpRepository.upsertMembership(activeOrgId, updatedMembership, false);
      }

      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            memberships: target.memberships.map((m) => (m.id === membershipId ? updatedMembership : m)),
          },
        };
      });

      await appendAudit(activeOrgId, {
        action: patch.status === 'revoked' ? 'security.member.revoked' : 'security.member.updated',
        resourceType: 'OrganizationMembership',
        resourceId: membershipId,
        outcome: 'success',
        summary: `Updated membership for ${targetMem.displayName}: role=${targetRole.name}, status=${patch.status ?? targetMem.status}.`,
        changeSummary: {
          status: { before: targetMem.status, after: patch.status ?? targetMem.status },
          roleName: { before: targetMem.roleName, after: targetRole.name },
        },
      });
      notify('success', `Updated access assignment for ${targetMem.displayName}.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeDataset, activePermissions, activeOrgId, mode, appendAudit, notify]
  );

  const recordAccessReview: ErpContextValue['recordAccessReview'] = useCallback(
    async (input) => {
      const authz = checkPermission('security.access_review.manage');
      if (!authz.allowed || !activeUser) {
        await appendAudit(activeOrgId, {
          action: 'security.access_review.record',
          resourceType: 'AccessReview',
          resourceId: input.targetUserId,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      const review: AccessReviewRecord = {
        id: `ar-${Date.now().toString(36)}`,
        organizationId: activeOrgId,
        targetUserId: input.targetUserId,
        targetUserName: input.targetUserName,
        targetRoleName: input.targetRoleName,
        reviewerName: activeUser.displayName,
        decision: input.decision,
        notes: input.notes,
        reviewedAt: new Date().toISOString(),
      };
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            accessReviews: [review, ...target.accessReviews],
          },
        };
      });
      await appendAudit(activeOrgId, {
        action: 'security.access_review.recorded',
        resourceType: 'AccessReview',
        resourceId: review.id,
        outcome: 'success',
        summary: `Recorded access review (${input.decision}) for ${input.targetUserName} (${input.targetRoleName}).`,
      });
      notify('success', `Access review recorded for ${input.targetUserName}.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeOrgId, appendAudit, notify]
  );

  const createWorkflowRequest: ErpContextValue['createWorkflowRequest'] = useCallback(
    async (input) => {
      const authz = checkPermission('workflow.request.submit');
      if (!authz.allowed || !activeUser) {
        await appendAudit(activeOrgId, {
          action: 'workflow.submit',
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }
      const nowIso = new Date().toISOString();
      const instance: WorkflowInstance = {
        id: `wfi-${Date.now().toString(36)}`,
        organizationId: activeOrgId,
        workflowDefinitionId: input.workflowDefinitionId,
        module: input.module,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        title: input.title,
        requesterId: activeUser.uid,
        requesterName: activeUser.displayName,
        branchId: selectedBranchId === 'all' ? undefined : selectedBranchId,
        amountMinor: input.amountMinor,
        currencyCode: input.currencyCode,
        status: 'submitted',
        currentStep: 1,
        history: [
          {
            id: `act-${Date.now().toString(36)}`,
            actorId: activeUser.uid,
            actorName: activeUser.displayName,
            action: 'submit',
            fromStatus: 'draft',
            toStatus: 'submitted',
            timestamp: nowIso,
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'firebase') {
        await firestoreErpRepository.createWorkflowInstance(activeOrgId, instance);
      }

      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            workflowInstances: [instance, ...target.workflowInstances],
          },
        };
      });

      await appendAudit(activeOrgId, {
        action: 'workflow.submit',
        resourceType: instance.resourceType,
        resourceId: instance.resourceId,
        outcome: 'success',
        summary: `Submitted approval request '${instance.title}' (${instance.resourceId}).`,
      });
      notify('success', `Workflow request '${instance.resourceId}' submitted for approval.`);
      return { ok: true };
    },
    [checkPermission, activeUser, activeOrgId, selectedBranchId, mode, appendAudit, notify]
  );

  const transitionWorkflow: ErpContextValue['transitionWorkflow'] = useCallback(
    async (instanceId, action, reason) => {
      if (!activeDataset || !activeUser || !activeMembership || !activeRole) {
        return { ok: false, error: 'Active organization membership is required.' };
      }
      const instance = activeDataset.workflowInstances.find((w) => w.id === instanceId);
      if (!instance) return { ok: false, error: 'Workflow instance not found.' };

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mode === 'demo') {
        headers['x-erp-workspace-mode'] = 'demo';
      } else if (firebaseUser) {
        headers.authorization = `Bearer ${await firebaseUser.getIdToken()}`;
      }

      // Security invariant: never pass client-claimed permissions, approval limits, or actorId;
      // the server resolves all authority from verified Firebase tokens or allowlisted demo personas.
      const response = await fetch('/api/erp/workflows/transition', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId: activeOrgId,
          instanceId,
          action,
          reason,
          demoPersonaId: mode === 'demo' ? activeUser.uid : undefined,
          instanceSnapshot:
            mode === 'demo'
              ? {
                  id: instance.id,
                  organizationId: instance.organizationId,
                  workflowDefinitionId: instance.workflowDefinitionId,
                  module: instance.module,
                  resourceType: instance.resourceType,
                  resourceId: instance.resourceId,
                  title: instance.title,
                  requesterId: instance.requesterId,
                  requesterName: instance.requesterName,
                  amountMinor: instance.amountMinor,
                  currencyCode: instance.currencyCode,
                  status: instance.status,
                  currentStep: instance.currentStep,
                  createdAt: instance.createdAt,
                  updatedAt: instance.updatedAt,
                }
              : undefined,
        }),
      });

      const result = await response.json();
      if (!response.ok || !result.ok) {
        const errMsg = result.error || 'Workflow transition denied by server policy.';
        await appendAudit(activeOrgId, {
          action: `workflow.${action}`,
          resourceType: instance.resourceType,
          resourceId: instance.resourceId,
          outcome: 'denied',
          summary: errMsg,
        });
        notify('error', errMsg);
        return { ok: false, error: errMsg };
      }

      const updated: WorkflowInstance = {
        ...instance,
        status: result.updatedInstance.status,
        currentStep: result.updatedInstance.currentStep,
        decisionBy: result.updatedInstance.decisionBy,
        decisionReason: result.updatedInstance.decisionReason,
        updatedAt: result.updatedInstance.updatedAt,
        history: [...instance.history, ...result.updatedInstance.history],
      };

      if (mode === 'firebase') {
        await firestoreErpRepository.updateWorkflowInstance(activeOrgId, instanceId, {
          status: updated.status,
          currentStep: updated.currentStep,
          decisionBy: updated.decisionBy,
          decisionReason: updated.decisionReason,
        });
      }

      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            workflowInstances: target.workflowInstances.map((w) => (w.id === instanceId ? updated : w)),
          },
        };
      });

      await appendAudit(activeOrgId, {
        action: `workflow.${action}`,
        resourceType: instance.resourceType,
        resourceId: instance.resourceId,
        outcome: 'success',
        summary: result.auditEvent?.summary || `Transitioned ${instance.resourceId} to ${updated.status}.`,
        changeSummary: { status: { before: instance.status, after: updated.status } },
      });

      notify('success', `${instance.resourceId} transitioned to ${updated.status.replace('_', ' ')}.`);
      return { ok: true };
    },
    [
      activeDataset,
      activeUser,
      activeMembership,
      activeRole,
      mode,
      firebaseUser,
      activeOrgId,
      appendAudit,
      notify,
    ]
  );

  const submitJournalDraft: ErpContextValue['submitJournalDraft'] = useCallback(
    async (entryInput) => {
      const authz = checkPermission('finance.invoice.create');
      if (!authz.allowed || !activeUser || !activeDataset) {
        await appendAudit(activeOrgId, {
          action: 'finance.journal.draft_create',
          resourceType: 'JournalEntry',
          resourceId: entryInput.entryNumber,
          outcome: 'denied',
          summary: authz.reason,
        });
        notify('error', authz.reason);
        return { ok: false, error: authz.reason };
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mode === 'demo') {
        headers['x-erp-workspace-mode'] = 'demo';
      } else if (firebaseUser) {
        headers.authorization = `Bearer ${await firebaseUser.getIdToken()}`;
      }

      const response = await fetch('/api/erp/finance/validate-journal', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId: activeOrgId,
          demoPersonaId: mode === 'demo' ? activeUser.uid : undefined,
          ...entryInput,
          periods: activeDataset.fiscalPeriods,
          processedIdempotencyKeys,
        }),
      });

      const result = await response.json();
      if (!response.ok || !result.valid) {
        const errs: string[] = result.errors || ['Journal validation failed.'];
        await appendAudit(activeOrgId, {
          action: 'finance.journal.validate',
          resourceType: 'JournalEntry',
          resourceId: entryInput.entryNumber,
          outcome: 'denied',
          summary: `Rejected journal draft ${entryInput.entryNumber}: ${errs[0]}`,
        });
        notify('error', errs[0]);
        return { ok: false, error: errs[0], errors: errs };
      }

      const nowIso = new Date().toISOString();
      const savedEntry: JournalEntry = {
        id: `je-${Date.now().toString(36)}`,
        organizationId: activeOrgId,
        ...entryInput,
        totalDebitMinor: result.totalDebitMinor,
        totalCreditMinor: result.totalCreditMinor,
        status: 'draft',
        createdBy: activeUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (mode === 'firebase') {
        await firestoreErpRepository.createJournalEntryDraft(activeOrgId, savedEntry);
      }

      if (entryInput.idempotencyKey) {
        setProcessedIdempotencyKeys((prev) => [...prev, entryInput.idempotencyKey!]);
      }

      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            journalEntries: [savedEntry, ...target.journalEntries],
          },
        };
      });

      await appendAudit(activeOrgId, {
        action: 'finance.journal.draft_created',
        resourceType: 'JournalEntry',
        resourceId: savedEntry.entryNumber,
        outcome: 'success',
        summary: `Validated balanced journal draft ${savedEntry.entryNumber} (${(savedEntry.totalDebitMinor / 100).toFixed(2)} ${savedEntry.currencyCode}).`,
      });
      notify('success', `Balanced journal draft ${savedEntry.entryNumber} validated and saved.`);
      return { ok: true };
    },
    [
      checkPermission,
      activeUser,
      activeDataset,
      mode,
      firebaseUser,
      activeOrgId,
      processedIdempotencyKeys,
      appendAudit,
      notify,
    ]
  );

  /**
   * Executes a Procurement-to-Pay workflow transition through the authoritative server API
   * and (in Firebase mode) an atomic Firestore writeBatch.
   *
   * ZERO-FALSE-COMPLETION INVARIANT:
   * Local workspace state is NEVER mutated optimistically. If the server rejects the transition
   * OR Firestore rejects the atomic batch commit, the transaction stays unchanged and only the
   * denial/failure audit event and error banner are surfaced.
   */
  const executeP2PWorkflowAction: ErpContextValue['executeP2PWorkflowAction'] = useCallback(
    async (action, payload, providedIdempotencyKey) => {
      if (!activeDataset || !activeUser) {
        const err = 'An authenticated organization workspace is required.';
        notify('error', err);
        return { ok: false, error: err, code: 'UNAUTHENTICATED', status: 401 };
      }

      const idempotencyKey =
        providedIdempotencyKey ??
        `p2p-${action.replace(/\./g, '-')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mode === 'demo') {
        headers['x-erp-workspace-mode'] = 'demo';
      } else if (firebaseUser) {
        headers.authorization = `Bearer ${await firebaseUser.getIdToken()}`;
      }

      let response: Response;
      try {
        response = await fetch('/api/erp/procurement/action', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            organizationId: activeOrgId,
            action,
            idempotencyKey,
            demoPersonaId: mode === 'demo' ? activeUser.uid : undefined,
            payload,
            stateSnapshot: {
              branches: activeDataset.branches,
              departments: activeDataset.departments,
              fiscalPeriods: activeDataset.fiscalPeriods,
              suppliers: activeDataset.suppliers,
              purchaseRequisitions: activeDataset.purchaseRequisitions,
              purchaseOrders: activeDataset.purchaseOrders,
              goodsReceipts: activeDataset.goodsReceipts,
              stockItems: activeDataset.stockItems,
              stockMovements: activeDataset.stockMovements,
              supplierInvoices: activeDataset.supplierInvoices,
              supplierPayments: activeDataset.supplierPayments,
              workflowInstances: activeDataset.workflowInstances,
              idempotencyKeys: activeDataset.idempotencyKeys,
            },
          }),
        });
      } catch (networkErr) {
        const errMsg =
          networkErr instanceof Error
            ? `Backend unreachable: ${networkErr.message}. Transaction was NOT completed.`
            : 'Backend request failed. Transaction was NOT completed.';
        await appendAudit(activeOrgId, {
          action: `p2p.${action}`,
          resourceType: 'ProcurementTransaction',
          resourceId: idempotencyKey,
          outcome: 'failure',
          summary: errMsg,
        });
        notify('error', errMsg);
        return { ok: false, error: errMsg, code: 'NETWORK_FAILURE', status: 503 };
      }

      const body = await response.json().catch(() => null);
      if (!response.ok || !body || !body.ok) {
        const errMsg = body?.error || `Server rejected '${action}' (HTTP ${response.status}).`;
        const auditFromServer = body?.auditEvent as AuditEvent | undefined;
        await appendAudit(activeOrgId, {
          action: auditFromServer?.action ?? `p2p.${action}`,
          resourceType: auditFromServer?.resourceType ?? 'ProcurementTransaction',
          resourceId: auditFromServer?.resourceId ?? idempotencyKey,
          outcome: auditFromServer?.outcome ?? 'denied',
          summary: auditFromServer?.summary ?? errMsg,
        });
        notify('error', errMsg);
        return {
          ok: false,
          error: errMsg,
          code: body?.code ?? 'SERVER_REJECTED',
          status: response.status,
        };
      }

      const result = body as P2PActionExecutionResult;

      // In live Firebase mode, persist the entire batch atomically BEFORE mutating React state.
      if (mode === 'firebase') {
        try {
          const existingStockItemIds = new Set(activeDataset.stockItems.map((s) => s.id));
          await firestoreErpRepository.commitP2PTransaction(activeOrgId, result, {
            existingStockItemIds,
          });
        } catch (persistErr) {
          const errMsg =
            persistErr instanceof Error
              ? `Firestore atomic commit failed (${persistErr.message}). Transaction was NOT marked complete.`
              : 'Firestore atomic commit failed. Transaction was NOT marked complete.';
          notify('error', errMsg);
          await appendAudit(activeOrgId, {
            action: `p2p.${action}`,
            resourceType: result.auditEvent.resourceType,
            resourceId: result.auditEvent.resourceId,
            outcome: 'failure',
            summary: errMsg,
          });
          return { ok: false, error: errMsg, code: 'FIRESTORE_COMMIT_FAILED', status: 500 };
        }
      }

      // Both server authorization/validation AND persistence succeeded: atomically synchronize workspace state.
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;

        const nextSuppliers = result.createdSupplier
          ? [result.createdSupplier, ...target.suppliers.filter((s) => s.id !== result.createdSupplier!.id)]
          : target.suppliers;

        const nextRequisitions = result.requisition
          ? target.purchaseRequisitions.some((r) => r.id === result.requisition!.id)
            ? target.purchaseRequisitions.map((r) =>
                r.id === result.requisition!.id ? result.requisition! : r
              )
            : [result.requisition, ...target.purchaseRequisitions]
          : target.purchaseRequisitions;

        const nextWorkflows = result.workflowInstance
          ? target.workflowInstances.some((w) => w.id === result.workflowInstance!.id)
            ? target.workflowInstances.map((w) =>
                w.id === result.workflowInstance!.id ? result.workflowInstance! : w
              )
            : [result.workflowInstance, ...target.workflowInstances]
          : target.workflowInstances;

        const nextOrders = result.purchaseOrder
          ? target.purchaseOrders.some((p) => p.id === result.purchaseOrder!.id)
            ? target.purchaseOrders.map((p) =>
                p.id === result.purchaseOrder!.id ? result.purchaseOrder! : p
              )
            : [result.purchaseOrder, ...target.purchaseOrders]
          : target.purchaseOrders;

        const nextGrns = result.goodsReceipt
          ? [result.goodsReceipt, ...target.goodsReceipts.filter((g) => g.id !== result.goodsReceipt!.id)]
          : target.goodsReceipts;

        let nextStockItems = target.stockItems;
        if (result.updatedStockItems && result.updatedStockItems.length > 0) {
          const byId = new Map(target.stockItems.map((item) => [item.id, item]));
          for (const updated of result.updatedStockItems) {
            byId.set(updated.id, updated);
          }
          nextStockItems = Array.from(byId.values());
        }

        const nextStockMovements =
          result.createdStockMovements && result.createdStockMovements.length > 0
            ? [...result.createdStockMovements, ...target.stockMovements]
            : target.stockMovements;

        const nextInvoices = result.supplierInvoice
          ? target.supplierInvoices.some((inv) => inv.id === result.supplierInvoice!.id)
            ? target.supplierInvoices.map((inv) =>
                inv.id === result.supplierInvoice!.id ? result.supplierInvoice! : inv
              )
            : [result.supplierInvoice, ...target.supplierInvoices]
          : target.supplierInvoices;

        const nextPayments = result.supplierPayment
          ? [result.supplierPayment, ...target.supplierPayments.filter((p) => p.id !== result.supplierPayment!.id)]
          : target.supplierPayments;

        const nextJournals = result.journalEntry
          ? [result.journalEntry, ...target.journalEntries.filter((j) => j.id !== result.journalEntry!.id)]
          : target.journalEntries;

        const nextAccounts = result.journalEntry
          ? applyJournalEntryToAccounts(target.accounts, result.journalEntry)
          : target.accounts;

        const nextIdempotencyKeys = target.idempotencyKeys.includes(result.idempotencyKey)
          ? target.idempotencyKeys
          : [...target.idempotencyKeys, result.idempotencyKey];

        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            suppliers: nextSuppliers,
            purchaseRequisitions: nextRequisitions,
            workflowInstances: nextWorkflows,
            purchaseOrders: nextOrders,
            goodsReceipts: nextGrns,
            stockItems: nextStockItems,
            stockMovements: nextStockMovements,
            supplierInvoices: nextInvoices,
            supplierPayments: nextPayments,
            journalEntries: nextJournals,
            accounts: nextAccounts,
            idempotencyKeys: nextIdempotencyKeys,
            auditEvents: [result.auditEvent, ...target.auditEvents],
          },
        };
      });

      const bannerTone =
        result.supplierInvoice?.status === 'variance_hold' ? 'warning' : 'success';
      notify(bannerTone, result.auditEvent.summary);
      return result;
    },
    [activeDataset, activeUser, activeOrgId, mode, firebaseUser, appendAudit, notify]
  );

  const markNotificationRead = useCallback(
    (notificationId: string) => {
      if (mode === 'firebase') {
        void firestoreErpRepository.markNotificationRead(notificationId).catch((err) => {
          console.error('[ERP Notification Persistence Failure]', err);
        });
      }
      setDatasets((prev) => {
        const target = prev[activeOrgId];
        if (!target) return prev;
        return {
          ...prev,
          [activeOrgId]: {
            ...target,
            notifications: target.notifications.map((n) =>
              n.id === notificationId ? { ...n, read: true } : n
            ),
          },
        };
      });
    },
    [activeOrgId, mode]
  );

  const exportDatasetCsv = useCallback(
    async (datasetName: string, rows: Record<string, unknown>[]) => {
      const canExport =
        checkPermission('reports.export').allowed ||
        checkPermission('audit.events.export').allowed;
      if (!canExport) {
        const err = 'Export denied: your active role lacks export permission.';
        await appendAudit(activeOrgId, {
          action: 'reports.export',
          resourceType: 'Dataset',
          resourceId: datasetName,
          outcome: 'denied',
          summary: err,
        });
        notify('error', err);
        return { ok: false, error: err };
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mode === 'demo') {
        headers['x-erp-workspace-mode'] = 'demo';
      } else if (firebaseUser) {
        headers.authorization = `Bearer ${await firebaseUser.getIdToken()}`;
      }

      // Security invariant: never pass client-claimed `grantedPermissions`;
      // server resolves effective permissions and strips confidential fields authoritatively.
      const res = await fetch('/api/erp/export', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId: activeOrgId,
          datasetName,
          demoPersonaId: mode === 'demo' ? activeUser?.uid : undefined,
          rows,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: 'Export failed.' }));
        const errMsg = body.error || 'Export denied by server.';
        await appendAudit(activeOrgId, {
          action: 'reports.export',
          resourceType: 'Dataset',
          resourceId: datasetName,
          outcome: 'denied',
          summary: errMsg,
        });
        notify('error', errMsg);
        return { ok: false, error: errMsg };
      }

      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${datasetName}-${activeOrgId}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      await appendAudit(activeOrgId, {
        action: 'reports.exported',
        resourceType: 'Dataset',
        resourceId: datasetName,
        outcome: 'success',
        summary: `Exported ${rows.length} authorized records from '${datasetName}' (confidential fields server-filtered).`,
      });
      notify('success', `Exported ${rows.length} rows to CSV.`);
      return { ok: true };
    },
    [checkPermission, appendAudit, activeOrgId, activeUser, notify, mode, firebaseUser]
  );

  const value: ErpContextValue = {
    mode,
    authReady,
    loadingData,
    firebaseUser,
    firestoreHealth,
    banner,
    clearBanner,
    notify,
    activeModule,
    setActiveModule,
    locale,
    setLocale,
    calendarMode,
    setCalendarMode,
    theme,
    toggleTheme,
    organizations,
    activeOrgId,
    setActiveOrgId: handleSetActiveOrgId,
    activeDataset,
    selectedBranchId,
    setSelectedBranchId,
    activeUser,
    activeMembership,
    activeRole,
    activePermissions,
    demoPersonas: DEMO_PERSONAS,
    switchDemoPersona,
    checkPermission,
    enterDemoWorkspace,
    signInWithGoogle,
    signOutWorkspace,
    createOrganization,
    updateOrganizationSettings,
    addBranch,
    addDepartment,
    createRole,
    updateRole,
    inviteMember,
    updateMemberAssignment,
    recordAccessReview,
    createWorkflowRequest,
    transitionWorkflow,
    submitJournalDraft,
    executeP2PWorkflowAction,
    markNotificationRead,
    exportDatasetCsv,
  };

  return <ErpContext.Provider value={value}>{children}</ErpContext.Provider>;
}

export function useErp() {
  const ctx = useContext(ErpContext);
  if (!ctx) {
    throw new Error('useErp must be used within ErpProvider');
  }
  return ctx;
}
