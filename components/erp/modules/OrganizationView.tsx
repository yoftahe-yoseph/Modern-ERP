'use client';

import React, { useState } from 'react';
import { Building2, Plus, Save, Landmark } from 'lucide-react';
import { useErp } from '../ErpProvider';
import { DataTable, type TableColumn } from '../DataTable';
import { CreateBranchSchema, CreateDepartmentSchema, CreateOrganizationSchema } from '@/lib/erp/schemas';
import type { Branch, Department } from '@/lib/erp/types';
import { formatErpDate } from '@/lib/erp/localization';

export function OrganizationView() {
  const {
    activeDataset,
    calendarMode,
    locale,
    checkPermission,
    updateOrganizationSettings,
    createOrganization,
    addBranch,
    addDepartment,
    exportDatasetCsv,
  } = useErp();

  const org = activeDataset?.organization;
  const canConfigure = checkPermission('organization.settings.configure').allowed;
  const canExport = checkPermission('reports.export').allowed;

  const [tab, setTab] = useState<'profile' | 'branches' | 'departments' | 'new-org'>('branches');

  // Profile form state
  const [brandingName, setBrandingName] = useState(org?.brandingName ?? 'Enterprise ERP');
  const [brandingMonogram, setBrandingMonogram] = useState(org?.brandingMonogram ?? 'EE');
  const [legalName, setLegalName] = useState(org?.legalName ?? '');
  const [tinNumber, setTinNumber] = useState(org?.tinNumber ?? '');
  const [vatNumber, setVatNumber] = useState(org?.vatNumber ?? '');
  const [currencyCode, setCurrencyCode] = useState(org?.currencyCode ?? 'ETB');
  const [orgCalMode, setOrgCalMode] = useState(org?.calendarMode ?? 'gregorian');

  // New Branch form state
  const [brCode, setBrCode] = useState('');
  const [brName, setBrName] = useState('');
  const [brRegion, setBrRegion] = useState('Sidama');
  const [brCity, setBrCity] = useState('');
  const [brPhone, setBrPhone] = useState('+251462200000');
  const [brError, setBrError] = useState<string | null>(null);

  // New Department form state
  const [deptBranchId, setDeptBranchId] = useState(activeDataset?.branches[0]?.id ?? '');
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptCostCenter, setDeptCostCenter] = useState('');
  const [deptError, setDeptError] = useState<string | null>(null);

  // New Organization tenant form state
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgLegal, setNewOrgLegal] = useState('');
  const [newOrgTin, setNewOrgTin] = useState('');
  const [newOrgCountry, setNewOrgCountry] = useState<'ET' | 'US' | 'DE' | 'GB' | 'KE'>('ET');
  const [newOrgCurrency, setNewOrgCurrency] = useState<'ETB' | 'USD' | 'EUR' | 'GBP'>('ETB');
  const [newOrgError, setNewOrgError] = useState<string | null>(null);

  if (!activeDataset || !org) return null;

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrError(null);
    const parsed = CreateBranchSchema.safeParse({
      code: brCode,
      name: brName,
      region: brRegion,
      city: brCity,
      phone: brPhone,
      isHeadquarters: false,
    });
    if (!parsed.success) {
      setBrError(parsed.error.issues[0]?.message ?? 'Invalid branch details.');
      return;
    }
    const res = await addBranch(parsed.data);
    if (res.ok) {
      setBrCode('');
      setBrName('');
      setBrCity('');
    } else if (res.error) {
      setBrError(res.error);
    }
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptError(null);
    const parsed = CreateDepartmentSchema.safeParse({
      branchId: deptBranchId || activeDataset.branches[0]?.id || '',
      code: deptCode,
      name: deptName,
      costCenterCode: deptCostCenter,
    });
    if (!parsed.success) {
      setDeptError(parsed.error.issues[0]?.message ?? 'Invalid department details.');
      return;
    }
    const res = await addDepartment(parsed.data);
    if (res.ok) {
      setDeptCode('');
      setDeptName('');
      setDeptCostCenter('');
    } else if (res.error) {
      setDeptError(res.error);
    }
  };

  const handleCreateNewOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewOrgError(null);
    const parsed = CreateOrganizationSchema.safeParse({
      name: newOrgName,
      legalName: newOrgLegal,
      tinNumber: newOrgTin,
      vatNumber: '',
      countryCode: newOrgCountry,
      currencyCode: newOrgCurrency,
      calendarMode: newOrgCountry === 'ET' ? 'ethiopian' : 'gregorian',
      fiscalYearStartMonth: newOrgCountry === 'ET' ? 7 : 1,
      brandingName: newOrgName,
      brandingMonogram: newOrgName
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'CO',
    });
    if (!parsed.success) {
      setNewOrgError(parsed.error.issues[0]?.message ?? 'Invalid organization fields.');
      return;
    }
    const res = await createOrganization(parsed.data);
    if (res.ok) {
      setNewOrgName('');
      setNewOrgLegal('');
      setNewOrgTin('');
      setTab('branches');
    } else if (res.error) {
      setNewOrgError(res.error);
    }
  };

  const branchColumns: TableColumn<Branch>[] = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      sortValue: (b) => b.code,
      exportValue: (b) => b.code,
      render: (b) => <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{b.code}</span>,
    },
    {
      key: 'name',
      header: 'Branch / Location Name',
      sortable: true,
      sortValue: (b) => b.name,
      exportValue: (b) => b.name,
      render: (b) => (
        <div>
          <span className="font-medium text-slate-900 dark:text-slate-100">{b.name}</span>
          {b.isHeadquarters && (
            <span className="ml-2 text-[11px] font-medium text-blue-700 dark:text-blue-400">
              Headquarters
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'region',
      header: 'Region & City',
      sortable: true,
      sortValue: (b) => `${b.region} ${b.city}`,
      exportValue: (b) => `${b.city}, ${b.region}`,
      render: (b) => `${b.city}, ${b.region}`,
    },
    {
      key: 'phone',
      header: 'Telephone',
      exportValue: (b) => b.phone,
      render: (b) => <span className="font-mono">{b.phone || '—'}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      exportValue: (b) => b.status,
      render: (b) => (
        <span className={b.status === 'active' ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}>
          {b.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created',
      defaultVisible: false,
      exportValue: (b) => b.createdAt,
      render: (b) => formatErpDate(b.createdAt, calendarMode, locale),
    },
  ];

  const deptColumns: TableColumn<Department>[] = [
    {
      key: 'code',
      header: 'Dept Code',
      sortable: true,
      sortValue: (d) => d.code,
      exportValue: (d) => d.code,
      render: (d) => <span className="font-mono font-medium">{d.code}</span>,
    },
    {
      key: 'name',
      header: 'Department Name',
      sortable: true,
      sortValue: (d) => d.name,
      exportValue: (d) => d.name,
      render: (d) => <span className="font-medium text-slate-900 dark:text-slate-100">{d.name}</span>,
    },
    {
      key: 'costCenterCode',
      header: 'Cost Center',
      sortable: true,
      sortValue: (d) => d.costCenterCode,
      exportValue: (d) => d.costCenterCode,
      render: (d) => <span className="font-mono">{d.costCenterCode}</span>,
    },
    {
      key: 'branchId',
      header: 'Assigned Branch',
      exportValue: (d) => activeDataset.branches.find((b) => b.id === d.branchId)?.name ?? d.branchId,
      render: (d) => activeDataset.branches.find((b) => b.id === d.branchId)?.name ?? d.branchId,
    },
    {
      key: 'status',
      header: 'Status',
      exportValue: (d) => d.status,
      render: (d) => (
        <span className="font-medium text-emerald-700 capitalize dark:text-emerald-400">{d.status}</span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Organization Setup & Multi-Company Isolation
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configure legal entities, Ethiopian tax registration, operational branches, cost centers, and white-label branding.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
          {(
            [
              ['branches', 'Branches'],
              ['departments', 'Departments'],
              ['profile', 'Identity & Tax'],
              ['new-org', 'New Company Tenant'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'branches' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <DataTable
              title={`Operational Branches (${activeDataset.branches.length})`}
              data={activeDataset.branches}
              columns={branchColumns}
              rowKey={(b) => b.id}
              searchPlaceholder="Search branches by code, name, or city..."
              searchFilter={(b, q) =>
                `${b.code} ${b.name} ${b.region} ${b.city}`.toLowerCase().includes(q)
              }
              canExport={canExport}
              onExport={(rows) => void exportDatasetCsv('branches', rows)}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Building2 className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <h2>Add Operational Branch</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Branches act as authorization scopes and warehouse/cost-center anchors.
            </p>
            <form onSubmit={handleAddBranch} className="mt-4 space-y-3">
              <div>
                <label htmlFor="br-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Branch Code
                </label>
                <input
                  id="br-code"
                  type="text"
                  required
                  placeholder="e.g. HWS-HUB"
                  value={brCode}
                  onChange={(e) => setBrCode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="br-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Branch Name
                </label>
                <input
                  id="br-name"
                  type="text"
                  required
                  placeholder="e.g. Hawassa Distribution Hub"
                  value={brName}
                  onChange={(e) => setBrName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="br-region" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Region
                  </label>
                  <input
                    id="br-region"
                    type="text"
                    required
                    value={brRegion}
                    onChange={(e) => setBrRegion(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="br-city" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    City
                  </label>
                  <input
                    id="br-city"
                    type="text"
                    required
                    placeholder="e.g. Hawassa"
                    value={brCity}
                    onChange={(e) => setBrCity(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="br-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ethiopian / International Phone
                </label>
                <input
                  id="br-phone"
                  type="text"
                  value={brPhone}
                  onChange={(e) => setBrPhone(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              {brError && (
                <p className="text-xs text-red-600 dark:text-red-400">{brError}</p>
              )}
              <button
                type="submit"
                disabled={!canConfigure}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" />
                {canConfigure ? 'Add Branch' : 'Requires organization.settings.configure'}
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'departments' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <DataTable
              title={`Departments & Cost Centers (${activeDataset.departments.length})`}
              data={activeDataset.departments}
              columns={deptColumns}
              rowKey={(d) => d.id}
              searchPlaceholder="Search departments or cost centers..."
              searchFilter={(d, q) =>
                `${d.code} ${d.name} ${d.costCenterCode}`.toLowerCase().includes(q)
              }
              canExport={canExport}
              onExport={(rows) => void exportDatasetCsv('departments', rows)}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Add Department & Cost Center
            </h2>
            <form onSubmit={handleAddDepartment} className="mt-4 space-y-3">
              <div>
                <label htmlFor="dept-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Parent Branch
                </label>
                <select
                  id="dept-branch"
                  value={deptBranchId || activeDataset.branches[0]?.id || ''}
                  onChange={(e) => setDeptBranchId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {activeDataset.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dept-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Code
                  </label>
                  <input
                    id="dept-code"
                    type="text"
                    required
                    placeholder="OPS"
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="dept-cc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Cost Center
                  </label>
                  <input
                    id="dept-cc"
                    type="text"
                    required
                    placeholder="CC-410"
                    value={deptCostCenter}
                    onChange={(e) => setDeptCostCenter(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="dept-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Department Name
                </label>
                <input
                  id="dept-name"
                  type="text"
                  required
                  placeholder="Quality Assurance & Compliance"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              {deptError && <p className="text-xs text-red-600 dark:text-red-400">{deptError}</p>}
              <button
                type="submit"
                disabled={!canConfigure}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Department
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <div className="max-w-3xl rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Legal Identity, Ethiopian Tax Registration & White-Label Branding
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await updateOrganizationSettings({
                brandingName,
                brandingMonogram,
                legalName,
                tinNumber,
                vatNumber,
                currencyCode,
                calendarMode: orgCalMode,
              });
            }}
            className="mt-4 grid gap-4 sm:grid-cols-2"
          >
            <div>
              <label htmlFor="org-brand" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Configurable Product / Brand Title
              </label>
              <input
                id="org-brand"
                type="text"
                value={brandingName}
                onChange={(e) => setBrandingName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="org-mono" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Logo Monogram (1–4 chars)
              </label>
              <input
                id="org-mono"
                type="text"
                maxLength={4}
                value={brandingMonogram}
                onChange={(e) => setBrandingMonogram(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="org-legal" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Legal Entity Name
              </label>
              <input
                id="org-legal"
                type="text"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="org-tin" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tax Identification Number (TIN)
              </label>
              <input
                id="org-tin"
                type="text"
                value={tinNumber}
                onChange={(e) => setTinNumber(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="org-vat" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                VAT Registration Number
              </label>
              <input
                id="org-vat"
                type="text"
                value={vatNumber}
                onChange={(e) => setVatNumber(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="org-curr" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Functional Currency
              </label>
              <select
                id="org-curr"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value as 'ETB' | 'USD' | 'EUR' | 'GBP')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="ETB">ETB — Ethiopian Birr</option>
                <option value="USD">USD — US Dollar</option>
                <option value="EUR">EUR — Euro</option>
                <option value="GBP">GBP — British Pound</option>
              </select>
            </div>
            <div>
              <label htmlFor="org-cal" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Default Calendar Display
              </label>
              <select
                id="org-cal"
                value={orgCalMode}
                onChange={(e) => setOrgCalMode(e.target.value as 'gregorian' | 'ethiopian')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="gregorian">Gregorian (ISO Stored)</option>
                <option value="ethiopian">Ethiopian Calendar (E.C. / ዓ.ም)</option>
              </select>
            </div>

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled={!canConfigure}
                className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45"
              >
                <Save className="h-3.5 w-3.5" />
                Save Organization Configuration
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'new-org' && (
        <div className="max-w-2xl rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Landmark className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <h2>Provision New Isolated Company Tenant</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Creates a completely isolated tenant with independent branches, roles, memberships, workflows, and audit trail.
          </p>
          <form onSubmit={handleCreateNewOrg} className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="new-org-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Short Company Name
              </label>
              <input
                id="new-org-name"
                type="text"
                required
                placeholder="e.g. Blue Nile Agro Processing"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="new-org-tin" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Ethiopian TIN (10 digits, optional for non-ET)
              </label>
              <input
                id="new-org-tin"
                type="text"
                placeholder="0098123456"
                value={newOrgTin}
                onChange={(e) => setNewOrgTin(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="new-org-legal" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Registered Legal Entity Name
              </label>
              <input
                id="new-org-legal"
                type="text"
                required
                placeholder="e.g. Blue Nile Agro Processing PLC"
                value={newOrgLegal}
                onChange={(e) => setNewOrgLegal(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="new-org-country" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Primary Jurisdiction
              </label>
              <select
                id="new-org-country"
                value={newOrgCountry}
                onChange={(e) => setNewOrgCountry(e.target.value as 'ET' | 'US' | 'DE' | 'GB' | 'KE')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="ET">Ethiopia (ET)</option>
                <option value="US">United States (US)</option>
                <option value="DE">Germany / EU (DE)</option>
                <option value="GB">United Kingdom (GB)</option>
                <option value="KE">Kenya (KE)</option>
              </select>
            </div>
            <div>
              <label htmlFor="new-org-curr" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Functional Currency
              </label>
              <select
                id="new-org-curr"
                value={newOrgCurrency}
                onChange={(e) => setNewOrgCurrency(e.target.value as 'ETB' | 'USD' | 'EUR' | 'GBP')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="ETB">ETB — Ethiopian Birr</option>
                <option value="USD">USD — US Dollar</option>
                <option value="EUR">EUR — Euro</option>
                <option value="GBP">GBP — British Pound</option>
              </select>
            </div>
            {newOrgError && (
              <p className="sm:col-span-2 text-xs text-red-600 dark:text-red-400">{newOrgError}</p>
            )}
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Provision Isolated Organization
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
