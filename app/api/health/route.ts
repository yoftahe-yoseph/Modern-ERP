import { NextResponse } from 'next/server';
import firebaseConfig from '../../../firebase-applet-config.json';

export async function GET() {
  return NextResponse.json(
    {
      status: 'healthy',
      service: 'enterprise-erp-web',
      storageDriver: process.env.ERP_STORAGE_DRIVER || 'firebase',
      firebaseProjectConfigured: Boolean(firebaseConfig.projectId && firebaseConfig.firestoreDatabaseId),
      postgresMigrationReady: Boolean(process.env.DATABASE_URL),
      timestampUtc: new Date().toISOString(),
    },
    { status: 200 }
  );
}
