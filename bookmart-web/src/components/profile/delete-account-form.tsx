'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Input } from '@/components/ui/primitives';
import { api, getErrorMessage, tokenStorage } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

interface Check {
  can_delete: boolean;
  blockers: string[];
  needs_password: boolean;
  is_seller: boolean;
}

/** Web half of account deletion (Google Play requires a web option as well as the in-app one). */
export function DeleteAccountForm() {
  const { status, profile } = useAuth();
  const [check, setCheck] = useState<Check | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (status !== 'authenticated') return;
    api
      .get<Check>('/auth/delete-account/')
      .then((r) => setCheck(r.data))
      .catch((e) => setError(getErrorMessage(e)));
  }, [status]);

  if (done)
    return (
      <section className="rounded-2xl bg-white p-5 text-sm shadow-card">
        <p className="font-semibold text-ink">Your account has been deleted.</p>
        <p className="mt-1 text-muted">Thank you for using Bookmart.</p>
      </section>
    );

  if (status !== 'authenticated')
    return (
      <section className="rounded-2xl bg-white p-5 text-sm shadow-card">
        <p className="text-text">Sign in to delete your account here.</p>
        <Link
          href="/login?next=/delete-account"
          className="mt-3 inline-block font-semibold text-primary"
        >
          Sign in
        </Link>
      </section>
    );

  const submit = async () => {
    setError('');
    if (confirm.trim().toUpperCase() !== 'DELETE') return setError('Type DELETE to confirm.');
    if (check?.needs_password && !password) return setError('Enter your password.');
    setBusy(true);
    try {
      await api.post('/auth/delete-account/', { confirm: 'DELETE', password });
      tokenStorage.clear();
      setDone(true);
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-app-red/30 bg-white p-5 text-sm shadow-card">
      <p className="font-semibold text-ink">
        Delete my account{profile ? ` (${profile.email})` : ''}
      </p>
      {!check ? (
        <p className="text-muted">{error || 'Checking your account…'}</p>
      ) : !check.can_delete ? (
        <div className="space-y-1 text-app-red">
          {check.blockers.map((b) => (
            <p key={b}>{b}</p>
          ))}
        </div>
      ) : (
        <>
          <p className="text-text">
            This permanently deletes your profile, listings and saved data
            {check.is_seller ? ', and closes your store' : ''}. It cannot be undone.
          </p>
          {check.needs_password && (
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          )}
          <Input
            label="Type DELETE to confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="off"
          />
          {error && <p className="text-xs text-app-red">{error}</p>}
          <Button variant="danger" size="md" loading={busy} onClick={submit}>
            Delete my account
          </Button>
        </>
      )}
    </section>
  );
}
