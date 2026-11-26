# Security Specification & Negative Verification — Enterprise ERP

## 1. Core Data & Authorization Invariants

1. **Default-Deny Boundary**: Every unspecified Firestore path rejects all read and write operations (`allow read, write: if false;`).
2. **Verified Identity Requirement**: All write operations and backend API calls require a cryptographically verified RS256 Firebase ID token (`alg == RS256`, valid `kid`, `iss`, `aud`, `iat`, `auth_time`, `exp`, safe `sub`) with `email_verified == true`.
3. **Strict Demo Sandbox Allowlist**: Demo mode is strictly restricted to an explicit server-side allowlist (`org-abyssinia-demo`, `org-riftvalley-demo`) and valid seeded demo personas; arbitrary `*-demo` tenant identifiers require a verified Firebase Bearer token.
4. **Server-Authoritative RBAC (Zero Client Trust)**: Backend API routes (`/api/erp/authorize`, `/api/erp/workflows/transition`, `/api/erp/finance/validate-journal`, `/api/erp/export`) never trust client-supplied `grantedPermissions`, `hasApprovePermission`, `actorApprovalLimitMinor`, `requireSeparationOfDuties`, or `actorId`. Authority is always derived on the server from the verified identity and authoritative tenant membership/role documents.
5. **Strict Multi-Tenant Isolation**: Access to `/organizations/{orgId}/**` requires an active membership document at `/organizationMemberships/{orgId}_{uid}` with `status == 'active'`, or verified Platform Administrator status. Cross-tenant fiscal period injection, cross-tenant workflow snapshots, and cross-tenant notification targeting are explicitly blocked.
6. **PII Split-Collection Isolation**: Email, phone, address, and TIN live under `/users/{uid}/private/info` and are strictly readable/writable only by `uid == request.auth.uid` or Platform Admin.
7. **Anti-Escalation for Roles & Memberships**:
   - Every permission key in a role document must exist in the 47-key `validPermissionKeys()` allowlist (`toSet().hasOnly(...)`).
   - Non-platform Org Admins cannot create or update roles with permissions they do not personally hold (`difference(...).size() == 0`) or with a `maxApprovalLimitMinor` exceeding their own active role cap.
   - Membership assignments verify the target role exists, is `active`, is non-platform (`isPlatformLevel == false`), `approvalLimitMinor <= role.maxApprovalLimitMinor`, and `isOrgAdmin`/`isHrAuthorized` booleans strictly match the assigned role's actual permissions.
   - Self-modification of memberships is blocked (`existing().userId != request.auth.uid`), and owner bootstrap fallback is strictly gated on `!exists(.../roles/role-company-owner)`.
8. **Granular Subcollection RBAC**:
   - `auditEvents` reads require `hasOrgPermission(orgId, 'audit.events.view')` and writes are strictly append-only (`allow update, delete: if false;`).
   - `journalEntries` reads require `finance.invoice.view`, creates require `finance.invoice.create` with balanced positive amounts, and `posted`/`reversed` entries are unconditionally immutable.
   - `members` and `roles` list operations require `security.users.view` and `security.roles.view` respectively, while any authenticated user can always `get` their own membership and active role.
   - `hrConfidential` denies general members and requires `isHrAuthorized == true` or Platform Admin.
9. **Unconditional Separation of Duties & Terminal State Lock**: In `/organizations/{orgId}/workflowInstances/{instanceId}`, requesters cannot approve or reject their own submissions (`existing().requesterId != request.auth.uid`) and terminal states (`approved`, `rejected`, `cancelled`, `completed`) cannot be mutated—even by Platform Administrators. Approvals check both `membership.approvalLimitMinor` and `role.maxApprovalLimitMinor`.
10. **Confined Document Metadata & Storage Paths**: `/organizations/{orgId}/documents/{documentId}` enforces `documents.view`/`documents.manage` RBAC, gates `isConfidential == true` behind `isHrAuthorized`, blocks hard deletes, and confines `storagePath` to `^orgs/<orgId>/<folder>/<file>.<ext>` with zero path traversal or script schemes.
11. **Safe Exports & Cross-Org Notification Guard**: CSV exports sanitize `Content-Disposition` headers on both empty and populated responses, neutralize formula payloads (including leading-whitespace `=`, `+`, `-`, `@`, `\t`, `\r`), strip confidential HR fields unless `hr.confidential.view` is verified server-side, and set `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Notifications verify the target recipient holds an active membership in the target organization.
12. **Path Variable, Volumetric & Temporal Guards**: Document IDs match `^[a-zA-Z0-9_-]{1,128}$`, strings and arrays enforce strict size bounds, `keys().hasOnly(...)` blocks shadow fields, and `createdAt == request.time` is immutable after creation.

## 2. Adversarial Negative Scenarios (Must All Be Denied)

1. **Algorithm Downgrade & Forged JWTs**: `alg: "none"`, `HS256`, invalid RSA signatures, expired `exp`, future `iat`, oversized TTL, wrong `aud`/`iss`, path-traversal `sub`, and unverified emails are rejected.
2. **Demo Suffix Auth Bypass**: Sending `x-erp-workspace-mode: demo` against a non-allowlisted org such as `attacker-company-demo` returns `401`.
3. **Client-Spoofed Export Permissions**: Warehouse Officer sending `grantedPermissions: ["reports.export", "hr.confidential.view"]` to `/api/erp/export` returns `403`; Finance Manager without `hr.confidential.view` has salary/TIN stripped and formula cells neutralized.
4. **Client-Spoofed Workflow Authority**: Sending `hasApprovePermission: true`, `actorApprovalLimitMinor: 9999999999`, `requireSeparationOfDuties: false` to `/api/erp/workflows/transition` is ignored and rejected (`403`) on self-approval, missing permission, or exceeded limit.
5. **Cross-Tenant Reads, Authorizations & Period Injection**: Rift Valley member probing Abyssinia via `/api/erp/authorize` or injecting cross-tenant fiscal periods on `/api/erp/finance/validate-journal` returns `403 TENANT_ISOLATION_DENIED`.
6. **Role & Membership Privilege Escalation**: Org Admin granting permissions they do not hold, raising approval limits above their role cap, forging `isOrgAdmin: true` / `isHrAuthorized: true` for a low-privilege role, or self-modifying their own membership is blocked in Firestore rules and client guards.
7. **Unconditional Workflow SoD & Terminal Lock Bypass**: Even Platform Admin cannot self-approve a workflow or mutate a `posted`/`approved` record.
8. **Unauthorized Audit Log / Finance Enumeration**: Low-privilege members without `audit.events.view` or `finance.invoice.view` cannot list `auditEvents` or `journalEntries`.
9. **Cross-Organization Notification Injection**: Member of Org A attempting to inject notifications targeting users outside Org A is denied in Firestore rules.
10. **Document Path Traversal & Confidential Leakage**: `../` traversal, cross-org prefixes (`orgs/other-org/...`), `javascript:`/`data:` URIs, or non-HR reads of `isConfidential: true` document records are denied.
