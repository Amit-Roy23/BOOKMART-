'use client';

import { useState } from 'react';
import { IoNotificationsOutline } from 'react-icons/io5';
import { Button, Input, Select, Textarea } from '@/components/ui/primitives';
import { useAdmin } from '@/components/admin/admin-shell';
import {
  PageHeader,
  Panel,
  adminApi,
  useAdminAction,
  useConfirm,
} from '@/components/admin/admin-ui';

export default function AdminAnnounce() {
  const me = useAdmin();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [audience, setAudience] = useState<'all' | 'sellers'>('all');
  const confirm = useConfirm();
  const send = useAdminAction(
    async () =>
      (
        await adminApi.post<{ recipients: number; devices: number }>('/admin/broadcast/', {
          title,
          message,
          audience,
        })
      ).data,
    'Announcement sent'
  );
  const [result, setResult] = useState<{ recipients: number; devices: number } | null>(null);

  if (!me.is_owner)
    return (
      <Panel className="p-10 text-center text-sm text-muted">
        Only the company owner can send announcements.
      </Panel>
    );

  const ok = title.trim().length >= 3 && message.trim().length >= 5;
  return (
    <>
      <PageHeader
        title="Announcements"
        subtitle="Send a message to everyone's notifications in the app, with a push notification to their phone."
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <Panel className="space-y-4 p-5">
          <Select
            label="Send to"
            value={audience}
            onChange={(e) => setAudience(e.target.value as 'all' | 'sellers')}
          >
            <option value="all">Every active user</option>
            <option value="sellers">Store sellers only</option>
          </Select>
          <Input
            label="Title"
            value={title}
            maxLength={65}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Diwali sale is live"
            hint={`${title.length}/65`}
          />
          <Textarea
            label="Message"
            rows={4}
            value={message}
            maxLength={240}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. Up to 40% off on bestsellers until Sunday."
            hint={`${message.length}/240`}
          />
          <div className="flex justify-end">
            <Button
              size="md"
              disabled={!ok}
              onClick={() =>
                confirm.ask({
                  title: 'Send this announcement?',
                  message: `It goes to ${audience === 'all' ? 'every active user' : 'all active store sellers'} right away and cannot be taken back.`,
                  confirmLabel: 'Send now',
                  onConfirm: async () => {
                    setResult(await send.mutateAsync(undefined));
                    setTitle('');
                    setMessage('');
                  },
                })
              }
            >
              Send announcement
            </Button>
          </div>
          {result && (
            <p className="rounded-xl bg-brand-light p-3 text-sm text-brand-dark">
              Delivered to {result.recipients.toLocaleString('en-IN')} people&apos;s notifications
              and {result.devices.toLocaleString('en-IN')} phones.
            </p>
          )}
        </Panel>
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Preview</p>
          <div className="rounded-3xl bg-ink p-4">
            <div className="flex gap-3 rounded-2xl bg-white/95 p-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white">
                <IoNotificationsOutline />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-muted">Bookmart · now</p>
                <p className="line-clamp-1 text-sm font-bold text-ink">{title || 'Your title'}</p>
                <p className="line-clamp-3 text-sm text-text">
                  {message || 'Your message shows here.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
      {confirm.dialog}
    </>
  );
}
