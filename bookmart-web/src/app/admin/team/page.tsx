'use client';

import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/primitives';
import { useAdmin } from '@/components/admin/admin-shell';
import {
  PageHeader,
  Panel,
  SearchBox,
  shortDate,
  useAdminQuery,
  type Page,
} from '@/components/admin/admin-ui';
import { RoleBadge, useUserActions, type UserRow } from '@/components/admin/user-actions';

export default function AdminTeam() {
  const me = useAdmin();
  const actions = useUserActions();
  const [search, setSearch] = useState('');
  const team = useAdminQuery<{ admins: UserRow[]; owners_without_account: string[] }>(
    '/admin/team/'
  );
  const found = useAdminQuery<Page<UserRow>>(
    '/admin/users/',
    { search, status: 'active' },
    search.trim().length >= 2
  );

  return (
    <>
      <PageHeader
        title="Admin team"
        subtitle="Owners control everything. Admins run day-to-day work but cannot change the team or send announcements."
      />
      <Panel className="mb-6 p-4 text-sm text-text">
        <b className="text-ink">Owners</b> are set by the{' '}
        <code className="rounded bg-gray-100 px-1">STORE_ADMIN_EMAILS</code> setting on the server
        (Vercel → Settings → Environment Variables). Add an email there and redeploy to make someone
        an owner. Admins are added and removed here.
      </Panel>

      {team.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <Panel className="divide-y divide-[#f1f5f5]">
          {team.data?.admins.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-ink">{u.full_name || 'No name'}</span>
                  <RoleBadge role={u.role} />
                  {u.id === me.id && <span className="text-xs text-muted">(you)</span>}
                </div>
                <p className="text-xs text-muted">
                  {u.email} · joined {shortDate(u.created_at)}
                </p>
              </div>
              {me.is_owner && u.role === 'ADMIN' && (
                <Button size="sm" variant="outline" onClick={() => actions.setRole(u, 'USER')}>
                  Remove admin
                </Button>
              )}
            </div>
          ))}
          {team.data?.owners_without_account.map((e) => (
            <div key={e} className="flex items-center gap-3 p-4">
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-ink">{e}</span>
                  <RoleBadge role="OWNER" />
                </div>
                <p className="text-xs text-muted">Has not created a Bookmart account yet.</p>
              </div>
            </div>
          ))}
        </Panel>
      )}

      {me.is_owner && (
        <>
          <h2 className="mb-3 mt-8 text-sm font-bold uppercase tracking-wide text-muted">
            Add an admin
          </h2>
          <Panel className="p-4">
            <p className="mb-3 text-sm text-text">
              The person must already have a Bookmart account. Find them by name or email.
            </p>
            <SearchBox value={search} onChange={setSearch} placeholder="Search name or email" />
            {search.trim().length >= 2 && (
              <div className="mt-3 divide-y divide-[#f1f5f5]">
                {found.isLoading ? (
                  <Spinner />
                ) : !found.data?.results.length ? (
                  <p className="py-3 text-sm text-muted">No active user matches.</p>
                ) : (
                  found.data.results.slice(0, 8).map((u) => (
                    <div key={u.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{u.full_name || 'No name'}</p>
                        <p className="text-xs text-muted">{u.email}</p>
                      </div>
                      {u.role === 'USER' ? (
                        <Button size="sm" onClick={() => actions.setRole(u, 'ADMIN')}>
                          Make admin
                        </Button>
                      ) : (
                        <RoleBadge role={u.role} />
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </Panel>
        </>
      )}
      {actions.dialog}
    </>
  );
}
