'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderArchive,
  GitPullRequest,
  Globe,
  HelpCircle,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Package,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  Sun,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useErp } from './ErpProvider';
import { MODULE_REGISTRY } from '@/lib/erp/permissions';
import { formatErpDate, formatMinorCurrency, t } from '@/lib/erp/localization';
import type { CalendarMode, LocaleCode, ModuleId } from '@/lib/erp/types';
import { DashboardView } from './modules/DashboardView';
import { OrganizationView } from './modules/OrganizationView';
import { IamView } from './modules/IamView';
import { RolesView } from './modules/RolesView';
import { WorkflowView } from './modules/WorkflowView';
import { AuditView } from './modules/AuditView';
import { FinanceView, PayrollView } from './modules/FinancePayrollView';
import { ProcurementView } from './modules/ProcurementView';
import { InventoryView } from './modules/InventoryView';
import {
  ModuleBlueprintView,
  NotificationsView,
  ReportsView,
  SystemAdminView,
} from './modules/ModuleBlueprintView';

const MODULE_ICONS: Record<ModuleId, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  notifications: Bell,
  organization: Building2,
  iam: Users,
  roles: KeyRound,
  workflows: GitPullRequest,
  audit: ScrollText,
  finance: Landmark,
  procurement: ShoppingCart,
  inventory: Package,
  sales: TrendingUp,
  hr: UserCog,
  payroll: Wallet,
  projects: Briefcase,
  assets: FileText,
  documents: FolderArchive,
  reports: BarChart3,
  system: Settings,
};

const GROUP_LABELS: Record<
  'workspace' | 'governance' | 'commerce' | 'operations' | 'intelligence',
  string
> = {
  workspace: 'Workspace',
  governance: 'Governance & Security',
  commerce: 'Finance & Commerce',
  operations: 'People & Operations',
  intelligence: 'Reporting & System',
};

const GROUP_ORDER: Array<'workspace' | 'governance' | 'commerce' | 'operations' | 'intelligence'> = [
  'workspace',
  'governance',
  'commerce',
  'operations',
  'intelligence',
];

export function AppShell() {
  const {
    mode,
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
    setActiveOrgId,
    activeDataset,
    selectedBranchId,
    setSelectedBranchId,
    activeUser,
    activeMembership,
    activeRole,
    demoPersonas,
    switchDemoPersona,
    checkPermission,
    signOutWorkspace,
    banner,
    clearBanner,
    markNotificationRead,
    firestoreHealth,
  } = useErp();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Keyboard shortcut Ctrl+K / Cmd+K for Global Search & Escape to close overlays
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
        setHelpOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const unreadCount = useMemo(
    () => (activeDataset?.notifications.filter((n) => !n.read).length ?? 0),
    [activeDataset]
  );

  const activeMeta = useMemo(
    () => MODULE_REGISTRY.find((m) => m.id === activeModule) ?? MODULE_REGISTRY[0],
    [activeModule]
  );

  const moduleAccess = useMemo(() => {
    if (!activeMeta.requiredPermission) return { allowed: true, reason: '' };
    return checkPermission(activeMeta.requiredPermission);
  }, [activeMeta, checkPermission]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !activeDataset) return [];
    const results: Array<{
      id: string;
      category: string;
      title: string;
      subtitle: string;
      targetModule: ModuleId;
    }> = [];

    for (const m of MODULE_REGISTRY) {
      if (m.requiredPermission && !checkPermission(m.requiredPermission).allowed) {
        continue;
      }
      const label = t(locale, m.titleKey, m.defaultTitle);
      if (label.toLowerCase().includes(q) || m.description.toLowerCase().includes(q)) {
        results.push({
          id: `mod-${m.id}`,
          category: 'Module',
          title: label,
          subtitle: `${m.statusLabel} · ${m.phase.toUpperCase()}`,
          targetModule: m.id,
        });
      }
    }

    if (checkPermission('organization.settings.view').allowed) {
      for (const b of activeDataset.branches) {
        if (
          b.name.toLowerCase().includes(q) ||
          b.code.toLowerCase().includes(q) ||
          b.city.toLowerCase().includes(q)
        ) {
          results.push({
            id: `br-${b.id}`,
            category: 'Branch',
            title: `${b.code} — ${b.name}`,
            subtitle: `${b.city}, ${b.region}`,
            targetModule: 'organization',
          });
        }
      }
    }

    if (checkPermission('security.roles.view').allowed) {
      for (const r of activeDataset.roles) {
        if (r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) {
          results.push({
            id: `role-${r.id}`,
            category: 'Role',
            title: r.name,
            subtitle: `${r.permissions.length} permissions`,
            targetModule: 'roles',
          });
        }
      }
    }

    if (checkPermission('workflow.request.view').allowed) {
      for (const wf of activeDataset.workflowInstances) {
        if (
          wf.title.toLowerCase().includes(q) ||
          wf.resourceId.toLowerCase().includes(q) ||
          wf.requesterName.toLowerCase().includes(q)
        ) {
          results.push({
            id: `wf-${wf.id}`,
            category: 'Workflow',
            title: `${wf.resourceId} — ${wf.title}`,
            subtitle: `${wf.status.toUpperCase()} · ${wf.requesterName}`,
            targetModule: 'workflows',
          });
        }
      }
    }

    if (checkPermission('security.users.view').allowed) {
      for (const mem of activeDataset.memberships) {
        if (mem.displayName.toLowerCase().includes(q) || mem.roleName.toLowerCase().includes(q)) {
          results.push({
            id: `mem-${mem.id}`,
            category: 'Member',
            title: mem.displayName,
            subtitle: `${mem.roleName} · ${mem.status}`,
            targetModule: 'iam',
          });
        }
      }
    }

    if (checkPermission('procurement.purchase.view').allowed) {
      for (const s of activeDataset.suppliers) {
        if (s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q) || s.tinNumber.includes(q)) {
          results.push({
            id: `sup-${s.id}`,
            category: 'Supplier',
            title: `${s.code} — ${s.name}`,
            subtitle: `TIN ${s.tinNumber} · ${s.city}`,
            targetModule: 'procurement',
          });
        }
      }
      for (const pr of activeDataset.purchaseRequisitions) {
        if (pr.requisitionNumber.toLowerCase().includes(q) || pr.title.toLowerCase().includes(q)) {
          results.push({
            id: `pr-${pr.id}`,
            category: 'Requisition',
            title: `${pr.requisitionNumber} — ${pr.title}`,
            subtitle: `${pr.status.toUpperCase()} · ${pr.supplierName}`,
            targetModule: 'procurement',
          });
        }
      }
      for (const po of activeDataset.purchaseOrders) {
        if (po.poNumber.toLowerCase().includes(q) || po.supplierName.toLowerCase().includes(q)) {
          results.push({
            id: `po-${po.id}`,
            category: 'Purchase Order',
            title: `${po.poNumber} — ${po.supplierName}`,
            subtitle: `${po.status.toUpperCase()} · From ${po.requisitionNumber}`,
            targetModule: 'procurement',
          });
        }
      }
      for (const inv of activeDataset.supplierInvoices) {
        if (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.supplierInvoiceRef.toLowerCase().includes(q) ||
          inv.poNumber.toLowerCase().includes(q)
        ) {
          results.push({
            id: `inv-${inv.id}`,
            category: 'Supplier Invoice',
            title: `${inv.invoiceNumber} (${inv.supplierInvoiceRef})`,
            subtitle: `${inv.status.toUpperCase()} · ${inv.supplierName}`,
            targetModule: 'procurement',
          });
        }
      }
    }

    if (checkPermission('inventory.stock.view').allowed) {
      for (const sku of activeDataset.stockItems) {
        if (sku.skuCode.toLowerCase().includes(q) || sku.name.toLowerCase().includes(q)) {
          results.push({
            id: `sku-${sku.id}`,
            category: 'Inventory SKU',
            title: `${sku.skuCode} — ${sku.name}`,
            subtitle: `On-hand: ${sku.onHandQty} ${sku.unitOfMeasure} · ${sku.warehouseName}`,
            targetModule: 'inventory',
          });
        }
      }
    }

    return results.slice(0, 14);
  }, [searchQuery, activeDataset, locale, checkPermission]);

  if (!activeDataset || !activeUser) {
    return null;
  }

  const navigateTo = (moduleId: ModuleId) => {
    setActiveModule(moduleId);
    setMobileNavOpen(false);
    setSearchOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
  };

  const renderActiveModule = () => {
    if (!moduleAccess.allowed) {
      return (
        <div className="mx-auto max-w-xl rounded-lg border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-400">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t(locale, 'common.access_denied', 'Access Denied')}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {moduleAccess.reason}
          </p>
          <p className="mt-3 font-mono text-[11px] text-slate-500">
            Required permission: {activeMeta.requiredPermission} · Active role:{' '}
            {activeRole?.name ?? 'None'}
          </p>
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="mt-5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
          >
            Return to Executive Dashboard
          </button>
        </div>
      );
    }

    switch (activeModule) {
      case 'dashboard':
        return <DashboardView />;
      case 'organization':
        return <OrganizationView />;
      case 'iam':
        return <IamView />;
      case 'roles':
        return <RolesView />;
      case 'workflows':
        return <WorkflowView />;
      case 'audit':
        return <AuditView />;
      case 'finance':
        return <FinanceView />;
      case 'procurement':
        return <ProcurementView />;
      case 'inventory':
        return <InventoryView />;
      case 'payroll':
        return <PayrollView />;
      case 'system':
        return <SystemAdminView />;
      case 'notifications':
        return <NotificationsView />;
      case 'reports':
        return <ReportsView />;
      default:
        return <ModuleBlueprintView moduleId={activeModule} />;
    }
  };

  const renderSidebarNav = (collapsed: boolean) => (
    <div className="flex h-full flex-col bg-[#0F1E3A] text-slate-200">
      {/* Brand Header */}
      <div className="flex h-14 items-center justify-between border-b border-white/10 px-3.5">
        <button
          type="button"
          onClick={() => navigateTo('dashboard')}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-600 font-display text-xs font-bold tracking-tight text-white">
            {activeDataset.organization.brandingMonogram || 'ER'}
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-semibold text-white">
                {activeDataset.organization.brandingName || 'Enterprise ERP'}
              </p>
              <p className="truncate text-[10px] text-slate-400">
                {activeDataset.organization.countryCode} · {activeDataset.organization.currencyCode}
              </p>
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white lg:inline-flex"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation Groups */}
      <nav aria-label="ERP Modules" className="flex-1 overflow-y-auto px-2.5 py-3">
        {GROUP_ORDER.map((groupKey) => {
          const items = MODULE_REGISTRY.filter((m) => m.group === groupKey);
          return (
            <div key={groupKey} className="mb-4 last:mb-0">
              {!collapsed && (
                <p className="mb-1.5 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {GROUP_LABELS[groupKey]}
                </p>
              )}
              <ul className="space-y-0.5">
                {items.map((mod) => {
                  const Icon = MODULE_ICONS[mod.id];
                  const isActive = activeModule === mod.id;
                  const permitted = mod.requiredPermission
                    ? checkPermission(mod.requiredPermission).allowed
                    : true;
                  const label = t(locale, mod.titleKey, mod.defaultTitle);

                  return (
                    <li key={mod.id}>
                      <button
                        type="button"
                        onClick={() => navigateTo(mod.id)}
                        title={collapsed ? label : undefined}
                        className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-blue-600 text-white'
                            : permitted
                            ? 'text-slate-300 hover:bg-white/8 hover:text-white'
                            : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {!collapsed && (
                          <>
                            <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                            {!permitted ? (
                              <Lock className="h-3 w-3 shrink-0 text-slate-500" />
                            ) : mod.id === 'notifications' && unreadCount > 0 ? (
                              <span className="rounded bg-blue-500/30 px-1.5 py-0.5 font-mono text-[10px] text-blue-100 tabular-nums">
                                {unreadCount}
                              </span>
                            ) : mod.statusLabel !== 'Active' && mod.phase !== 'phase1' ? (
                              <span className="font-mono text-[9px] text-slate-400">
                                {mod.phase === 'phase2' ? 'P2' : mod.phase === 'phase3' ? 'P3' : 'P4'}
                              </span>
                            ) : null}
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Sidebar Footer */}
      <div className="border-t border-white/10 p-3">
        {!collapsed ? (
          <div className="space-y-1 text-[11px] text-slate-400">
            <div className="flex items-center justify-between">
              <span className="truncate font-medium text-slate-200">
                {activeRole?.name ?? 'Unassigned'}
              </span>
              <span className="font-mono text-[10px] text-slate-400 uppercase">
                {activeMembership?.scopeType ?? 'none'}
              </span>
            </div>
            <p className="truncate text-[10px] text-slate-400">
              {mode === 'demo' ? 'Demonstration Mode (Synthetic)' : `Cloud Firestore (${firestoreHealth})`}
            </p>
          </div>
        ) : (
          <div className="flex justify-center">
            <Shield className="h-4 w-4 text-slate-400" />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-slate-200 transition-[width] duration-150 lg:block dark:border-slate-800 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderSidebarNav(sidebarCollapsed)}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      <AnimatePresence>
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onClick={() => setMobileNavOpen(false)}
              className="fixed inset-0 bg-slate-950/60"
            />
            <motion.aside
              initial={{ x: -272 }}
              animate={{ x: 0 }}
              exit={{ x: -272 }}
              transition={{ duration: 0.18 }}
              className="relative z-10 h-full w-64 shadow-xl"
            >
              {renderSidebarNav(false)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-5">
            {/* Left: Mobile Menu + Tenant / Branch Switchers */}
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Menu className="h-4 w-4" />
              </button>

              {/* Company Switcher */}
              <div className="flex min-w-0 items-center gap-1.5">
                <Building2 className="hidden h-4 w-4 shrink-0 text-slate-400 sm:block" />
                <label htmlFor="erp-org-switcher" className="sr-only">
                  Active Organization
                </label>
                <select
                  id="erp-org-switcher"
                  value={activeOrgId}
                  onChange={(e) => setActiveOrgId(e.target.value)}
                  className="max-w-[132px] truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none sm:max-w-[230px] sm:px-2.5 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Branch Switcher */}
              <div className="hidden items-center gap-1.5 md:flex">
                <label htmlFor="erp-branch-switcher" className="sr-only">
                  Active Branch Scope
                </label>
                <select
                  id="erp-branch-switcher"
                  value={selectedBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="max-w-[180px] truncate rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="all">All Branches ({activeDataset.branches.length})</option>
                  {activeDataset.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.city}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Right: Search, Localization, Notifications, Help, Theme, User */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Global Search"
                className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400 dark:hover:text-slate-200"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Search ERP...</span>
                <kbd className="hidden rounded border border-slate-200 bg-white px-1 font-mono text-[10px] text-slate-400 xl:inline dark:border-slate-700 dark:bg-slate-900">
                  Ctrl K
                </kbd>
              </button>

              {/* Language Switcher */}
              <div className="hidden items-center sm:flex">
                <label htmlFor="erp-locale-select" className="sr-only">
                  Language
                </label>
                <div className="relative flex items-center">
                  <Globe className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
                  <select
                    id="erp-locale-select"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value as LocaleCode)}
                    className="rounded-md border border-slate-200 bg-white py-1.5 pr-2 pl-7 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  >
                    <option value="en">EN</option>
                    <option value="am">አማርኛ</option>
                    <option value="om">Oromoo</option>
                  </select>
                </div>
              </div>

              {/* Calendar Switcher */}
              <button
                type="button"
                onClick={() =>
                  setCalendarMode((calendarMode === 'gregorian' ? 'ethiopian' : 'gregorian') as CalendarMode)
                }
                title="Toggle Gregorian / Ethiopian Calendar"
                className="hidden items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-50 sm:inline-flex dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                {calendarMode === 'ethiopian' ? 'E.C.' : 'G.C.'}
              </button>

              {/* Notifications Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((v) => !v);
                    setProfileOpen(false);
                  }}
                  aria-label="Notifications"
                  className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1 right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-700 px-1 font-mono text-[9px] font-semibold text-white">
                      {unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Notifications ({unreadCount} unread)
                      </span>
                      <button
                        type="button"
                        onClick={() => navigateTo('notifications')}
                        className="text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-400"
                      >
                        View all
                      </button>
                    </div>
                    <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                      {activeDataset.notifications.length === 0 ? (
                        <li className="px-4 py-6 text-center text-xs text-slate-500">
                          No notifications.
                        </li>
                      ) : (
                        activeDataset.notifications.slice(0, 5).map((n) => (
                          <li key={n.id} className="px-4 py-3 text-xs">
                            <p className="font-medium text-slate-900 dark:text-slate-100">{n.title}</p>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {n.message}
                            </p>
                            <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                              <span>{formatErpDate(n.createdAt, calendarMode, locale)}</span>
                              {!n.read && (
                                <button
                                  type="button"
                                  onClick={() => markNotificationRead(n.id)}
                                  className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                                >
                                  Mark read
                                </button>
                              )}
                            </div>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                )}
              </div>

              {/* Help Drawer */}
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                aria-label="Architecture Help & Documentation"
                className="hidden rounded-md p-2 text-slate-600 hover:bg-slate-100 sm:inline-flex dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <HelpCircle className="h-4 w-4" />
              </button>

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle Light or Dark Theme"
                className="rounded-md p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </button>

              {/* User Profile & Demo Persona Switcher */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((v) => !v);
                    setNotifOpen(false);
                  }}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:hover:bg-slate-800"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded bg-[#0F1E3A] font-display text-[10px] font-semibold text-white">
                    {activeUser.displayName.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="hidden max-w-[115px] truncate font-medium text-slate-800 md:inline dark:text-slate-200">
                    {activeUser.displayName}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>

                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {activeUser.displayName}
                      </p>
                      <p className="truncate font-mono text-[11px] text-slate-500">
                        {activeUser.email}
                      </p>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                        <span>Role: {activeRole?.name ?? 'None'}</span>
                        <span className="font-mono">
                          Cap:{' '}
                          {formatMinorCurrency(
                            activeMembership?.approvalLimitMinor ?? 0,
                            activeDataset.organization.currencyCode,
                            locale
                          )}
                        </span>
                      </div>
                    </div>

                    {mode === 'demo' && (
                      <div className="border-b border-slate-100 py-3 dark:border-slate-800">
                        <p className="mb-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                          Switch Demonstration Persona (RBAC Test)
                        </p>
                        <div className="space-y-1">
                          {demoPersonas.map((p) => {
                            const selected = p.userId === activeUser.uid;
                            return (
                              <button
                                key={p.userId}
                                type="button"
                                onClick={() => {
                                  switchDemoPersona(p.userId);
                                  setProfileOpen(false);
                                }}
                                className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs ${
                                  selected
                                    ? 'bg-blue-50 font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                    : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span className="min-w-0 truncate">
                                  {p.displayName}
                                  <span className="block text-[10px] font-normal text-slate-500">
                                    {p.title}
                                  </span>
                                </span>
                                {selected && (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Mobile-visible locale/calendar helpers inside profile dropdown */}
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 py-2.5 sm:hidden dark:border-slate-800">
                      <select
                        aria-label="Language"
                        value={locale}
                        onChange={(e) => setLocale(e.target.value as LocaleCode)}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="en">EN</option>
                        <option value="am">አማርኛ</option>
                        <option value="om">Oromoo</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setCalendarMode(calendarMode === 'gregorian' ? 'ethiopian' : 'gregorian')
                        }
                        className="rounded border border-slate-200 px-2 py-1 font-mono text-xs dark:border-slate-700"
                      >
                        {calendarMode === 'ethiopian' ? 'Calendar: E.C.' : 'Calendar: G.C.'}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => void signOutWorkspace()}
                      className="mt-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {t(locale, 'common.sign_out', 'Sign Out')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Slim Mode Context Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600 sm:px-5 dark:border-slate-800/80 dark:bg-slate-950 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {mode === 'demo'
                  ? 'Demonstration Workspace (Synthetic Ethiopian Sample Data)'
                  : 'Connected Live Workspace (Firebase Auth + Cloud Firestore)'}
              </span>
              <span className="hidden text-slate-400 sm:inline">·</span>
              <span className="hidden sm:inline">
                Tenant: <strong className="font-mono text-slate-700 dark:text-slate-300">{activeDataset.organization.id}</strong>
              </span>
            </div>
            <span className="font-mono text-[11px] tabular-nums">
              {formatErpDate(new Date().toISOString(), calendarMode, locale)}
            </span>
          </div>
        </header>

        {/* Action Feedback Banner */}
        {banner && (
          <div
            role={banner.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-3 border-b px-4 py-2.5 text-xs sm:px-6 ${
              banner.tone === 'error'
                ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-200'
                : banner.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-200'
                : banner.tone === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200'
                : 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-200'
            }`}
          >
            <span>{banner.message}</span>
            <button
              type="button"
              onClick={clearBanner}
              aria-label="Dismiss notification"
              className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Active Module Content Canvas */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeOrgId}-${activeModule}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
            >
              {renderActiveModule()}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Global Search Modal (Ctrl+K) */}
      <AnimatePresence>
        {searchOpen && (
          <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-16 sm:pt-24">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSearchOpen(false)}
              className="fixed inset-0 bg-slate-950/50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              className="relative z-10 w-full max-w-xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <Search className="h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search modules, branches, roles, members, or workflow requests..."
                  className="w-full bg-transparent text-sm text-slate-900 placeholder-slate-400 focus:outline-none dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="rounded p-1 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-80 overflow-y-auto p-2">
                {searchQuery.trim() === '' ? (
                  <p className="px-3 py-6 text-center text-xs text-slate-500">
                    Type to search across {activeDataset.organization.name} (modules, branches,
                    roles, approval queue, and directory).
                  </p>
                ) : searchResults.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-slate-500">
                    No matching records found for &ldquo;{searchQuery}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {searchResults.map((res) => (
                      <li key={res.id}>
                        <button
                          type="button"
                          onClick={() => navigateTo(res.targetModule)}
                          className="flex w-full items-center justify-between gap-3 rounded px-3 py-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60"
                        >
                          <div>
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {res.title}
                            </p>
                            <p className="text-[11px] text-slate-500">{res.subtitle}</p>
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 uppercase">
                            {res.category}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Help / Architecture Drawer */}
      <AnimatePresence>
        {helpOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setHelpOpen(false)}
              className="fixed inset-0 bg-slate-950/50"
            />
            <motion.div
              initial={{ x: 384 }}
              animate={{ x: 0 }}
              exit={{ x: 384 }}
              transition={{ duration: 0.16 }}
              className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  ERP Architecture & Verification Guide
                </h2>
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  aria-label="Close help drawer"
                  className="rounded p-1 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 flex-1 space-y-4 overflow-y-auto text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                    1. Multi-Tenant & RBAC Enforcement
                  </h3>
                  <p className="mt-1">
                    Every record is scoped by <span className="font-mono">organizationId</span>.
                    Switch between personas in the top-right user menu to verify deny-by-default
                    module access, HR confidentiality restrictions, and cross-organization blocks.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                    2. Separation of Duties & Approval Caps
                  </h3>
                  <p className="mt-1">
                    In Workflow & Approvals, self-approval is enforced both in server APIs and
                    Firestore Security Rules. Try approving your own request to verify the blocked
                    transition and audit log entry.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                    3. Ethiopian Localization & Financial Honesty
                  </h3>
                  <p className="mt-1">
                    Switch between Gregorian (G.C.) and Ethiopian Calendar (E.C. / ዓ.ም) and between
                    English, Amharic, and Afaan Oromo. Authoritative general ledger posting requires
                    the Phase 2 PostgreSQL adapter documented in System Administration.
                  </p>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
