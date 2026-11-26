'use client';

import React, { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useErp } from '../ErpProvider';
import { DataTable, type TableColumn } from '../DataTable';
import { formatErpDate } from '@/lib/erp/localization';
import type { AuditEvent } from '@/lib/erp/types';

export function AuditView() {
  const { activeDataset, calendarMode, locale, checkPermission, exportDatasetCsv } = useErp();
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'success' | 'denied'>('all');
  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);

  const events = useMemo(() => {
    const all = activeDataset?.auditEvents ?? [];
    if (outcomeFilter === 'all') return all;
    return all.filter((e) => e.outcome === outcomeFilter);
  }, [activeDataset, outcomeFilter]);

  if (!activeDataset) return null;

  const canExportAudit =
    checkPermission('audit.events.export').allowed ||
    checkPermission('reports.export').allowed;

  const columns: TableColumn<AuditEvent>[] = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      sortable: true,
      sortValue: (e) => e.createdAt,
      exportValue: (e) => e.createdAt,
      render: (e) => (
        <span className="font-mono text-[11px] whitespace-nowrap">
          {formatErpDate(e.createdAt, calendarMode, locale)}
        </span>
      ),
    },
    {
      key: 'actorName',
      header: 'Actor',
      sortable: true,
      sortValue: (e) => e.actorName,
      exportValue: (e) => e.actorName,
      render: (e) => <span className="font-medium text-slate-900 dark:text-slate-100">{e.actorName}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      sortable: true,
      sortValue: (e) => e.action,
      exportValue: (e) => e.action,
      render: (e) => <span className="font-mono text-[11px]">{e.action}</span>,
    },
    {
      key: 'resource',
      header: 'Resource',
      exportValue: (e) => `${e.resourceType}:${e.resourceId}`,
      render: (e) => (
        <span>
          {e.resourceType} <span className="font-mono text-[11px] text-slate-500">({e.resourceId})</span>
        </span>
      ),
    },
    {
      key: 'outcome',
      header: 'Outcome',
      sortable: true,
      sortValue: (e) => e.outcome,
      exportValue: (e) => e.outcome,
      render: (e) => (
        <span
          className={
            e.outcome === 'denied'
              ? 'font-semibold text-red-700 dark:text-red-400'
              : e.outcome === 'failure'
              ? 'font-semibold text-amber-700 dark:text-amber-400'
              : 'font-medium text-emerald-700 dark:text-emerald-400'
          }
        >
          {e.outcome === 'denied' ? 'Denied' : e.outcome === 'failure' ? 'Failure' : 'Success'}
        </span>
      ),
    },
    {
      key: 'summary',
      header: 'Summary',
      exportValue: (e) => e.summary,
      render: (e) => (
        <button
          type="button"
          onClick={() => setSelectedEvent(e)}
          className="max-w-xs truncate text-left text-xs text-slate-700 hover:text-blue-700 hover:underline dark:text-slate-300 dark:hover:text-blue-400"
        >
          {e.summary}
        </button>
      ),
    },
    {
      key: 'correlationId',
      header: 'Correlation ID',
      defaultVisible: false,
      exportValue: (e) => e.correlationId,
      render: (e) => <span className="font-mono text-[11px]">{e.correlationId}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Audit Trail & Compliance History
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Append-only activity history capturing governance changes, approvals, exports, and denied access attempts. Modification and deletion are prohibited in Firestore rules.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
          {(
            [
              ['all', `All (${activeDataset.auditEvents.length})`],
              ['success', 'Success'],
              ['denied', 'Denied / Security'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setOutcomeFilter(key)}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                outcomeFilter === key
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <DataTable
        title="Immutable Organization Audit Events"
        data={events}
        columns={columns}
        rowKey={(e) => e.id}
        searchPlaceholder="Search by actor, action, resource, or correlation ID..."
        searchFilter={(e, q) =>
          `${e.actorName} ${e.action} ${e.resourceType} ${e.resourceId} ${e.summary} ${e.correlationId}`
            .toLowerCase()
            .includes(q)
        }
        canExport={canExportAudit}
        onExport={(rows) => void exportDatasetCsv('audit-events', rows)}
      />

      {selectedEvent && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <span>Audit Event Inspector — {selectedEvent.id}</span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Close
            </button>
          </div>
          <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-slate-500">Organization ID</dt>
              <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">{selectedEvent.organizationId}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Actor ID / Name</dt>
              <dd className="mt-0.5 text-slate-900 dark:text-slate-100">
                {selectedEvent.actorName} (<span className="font-mono">{selectedEvent.actorId}</span>)
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Correlation ID</dt>
              <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">{selectedEvent.correlationId}</dd>
            </div>
            <div>
              <dt className="text-slate-500">UTC / Ethiopian Date</dt>
              <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                {formatErpDate(selectedEvent.createdAt, 'gregorian', 'en')} ·{' '}
                {formatErpDate(selectedEvent.createdAt, 'ethiopian', locale)}
              </dd>
            </div>
          </dl>
          <p className="mt-4 text-xs text-slate-700 dark:text-slate-300">{selectedEvent.summary}</p>
          {selectedEvent.changeSummary && (
            <pre className="mt-3 overflow-x-auto rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {JSON.stringify(selectedEvent.changeSummary, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
