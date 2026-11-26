'use client';

import React from 'react';
import { ErpErrorBoundary } from '@/components/erp/ErpErrorBoundary';
import { ErpProvider, useErp } from '@/components/erp/ErpProvider';
import { AuthPortal } from '@/components/erp/AuthPortal';
import { AppShell } from '@/components/erp/AppShell';

function ErpWorkspaceRoot() {
  const { mode, authReady, loadingData, organizations } = useErp();

  if (!authReady && mode === 'unauthenticated') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-slate-950">
        <div className="text-center">
          <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-blue-700" />
          <p className="mt-3 text-xs font-medium text-slate-500">
            Initializing Enterprise ERP Workspace...
          </p>
        </div>
      </div>
    );
  }

  if (mode === 'unauthenticated') {
    return <AuthPortal />;
  }

  if (mode === 'firebase' && loadingData) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-slate-950">
        <div className="text-center">
          <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-blue-700" />
          <p className="mt-3 text-xs font-medium text-slate-500">
            Loading tenant data from Cloud Firestore...
          </p>
        </div>
      </div>
    );
  }

  if (mode === 'firebase' && organizations.length === 0) {
    return <AuthPortal />;
  }

  return <AppShell />;
}

export default function HomePage() {
  return (
    <ErpErrorBoundary>
      <ErpProvider>
        <ErpWorkspaceRoot />
      </ErpProvider>
    </ErpErrorBoundary>
  );
}
