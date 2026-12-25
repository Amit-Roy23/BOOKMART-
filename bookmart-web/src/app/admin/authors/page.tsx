'use client';

import { useState } from 'react';
import { Button, Input, Modal, Textarea } from '@/components/ui/primitives';
import {
  Badge,
  DataTable,
  PageHeader,
  Pager,
  Panel,
  SearchBox,
  Tabs,
  Toolbar,
  adminApi,
  useAdminAction,
  useAdminQuery,
  type Page,
} from '@/components/admin/admin-ui';

interface AuthorRow {
  id: number;
  name: string;
  image_url: string;
  bio: string;
  designations: string[];
  source: 'admin' | 'wikipedia' | 'wikidata' | 'openlibrary' | null;
  source_url: string | null;
  profile_locked: boolean;
  checked_at: string | null;
  books: number;
}

const ROLES = [
  'Novelist',
  'Poet',
  'Playwright',
  'Journalist',
  'Essayist',
  'Scholar',
  'Writer',
  'Author',
];
const SOURCE_LABEL: Record<string, string> = {
  admin: 'Set by admin',
  wikipedia: 'Wikipedia',
  wikidata: 'Wikidata',
  openlibrary: 'Open Library',
};

function Avatar({ a }: { a: AuthorRow }) {
  const initials = a.name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return a.image_url ? (
    // eslint-disable-next-line @next/next/no-img-element -- external photos of any host
    <img
      src={a.image_url}
      alt={a.name}
      className="h-11 w-11 shrink-0 rounded-full bg-gray-100 object-cover object-top"
    />
  ) : (
    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
      {initials}
    </div>
  );
}

function EditAuthor({ author, onClose }: { author: AuthorRow; onClose: () => void }) {
  const [bio, setBio] = useState(author.bio);
  const [imageUrl, setImageUrl] = useState(
    author.image_url.startsWith('https://') ? author.image_url : ''
  );
  const [file, setFile] = useState<File | null>(null);
  const [roles, setRoles] = useState<string[]>(author.designations);
  const preview = file ? URL.createObjectURL(file) : imageUrl || author.image_url;

  const save = useAdminAction(async () => {
    const form = new FormData();
    if (file) form.append('image', file);
    else if (imageUrl !== author.image_url) form.append('image_url', imageUrl);
    form.append('bio', bio);
    form.append('designations', roles.join(','));
    return adminApi.patch(`/admin/authors/${author.id}/`, form);
  }, 'Author saved');
  const relookup = useAdminAction(
    () => adminApi.post<AuthorRow>(`/admin/authors/${author.id}/lookup/`),
    'Looked up again'
  );

  return (
    <Modal open onClose={onClose} title={author.name} className="sm:max-w-lg">
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- local preview or external photo
            <img
              src={preview}
              alt=""
              className="h-20 w-20 rounded-full bg-gray-100 object-cover object-top"
            />
          ) : (
            <div className="h-20 w-20 rounded-full bg-gray-100" />
          )}
          <label className="cursor-pointer text-sm font-semibold text-primary">
            Upload a photo
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>
        <Input
          label="…or photo link"
          placeholder="https://"
          value={imageUrl}
          onChange={(e) => {
            setImageUrl(e.target.value);
            setFile(null);
          }}
          hint="Use a photo you are allowed to use (your own, the publisher's, or a free licence)."
        />
        <Textarea label="Bio" value={bio} onChange={(e) => setBio(e.target.value)} rows={5} />
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">Roles (first one is the main role)</p>
          <div className="flex flex-wrap gap-2">
            {ROLES.map((r) => {
              const on = roles.includes(r);
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRoles(on ? roles.filter((x) => x !== r) : [...roles, r])}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                    on ? 'border-primary bg-primary text-white' : 'border-gray-heavy text-muted'
                  }`}
                >
                  {r}
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-xs text-muted">
          Saving locks this profile, so the automatic Wikipedia lookup will not change it.
        </p>
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="ghost"
            size="md"
            loading={relookup.isPending}
            onClick={() => relookup.mutate(undefined, { onSuccess: onClose })}
          >
            Clear and look up again
          </Button>
          <Button
            size="md"
            loading={save.isPending}
            disabled={!roles.length}
            onClick={() => save.mutate(undefined, { onSuccess: onClose })}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function AdminAuthors() {
  const [tab, setTab] = useState<'all' | 'missing'>('missing');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AuthorRow | null>(null);
  const { data, isLoading, error } = useAdminQuery<Page<AuthorRow>>('/admin/authors/', {
    missing: tab === 'missing' ? 1 : '',
    search,
    page,
  });

  return (
    <>
      <PageHeader
        title="Authors"
        subtitle="Photos and bios are found on Wikipedia automatically. Fix or fill in the ones it gets wrong or can't find."
      />
      <Panel>
        <Toolbar>
          <Tabs
            value={tab}
            onChange={(v) => {
              setTab(v);
              setPage(1);
            }}
            options={[
              { value: 'missing', label: 'Missing photo or bio' },
              { value: 'all', label: 'All authors' },
            ]}
          />
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search by name"
          />
        </Toolbar>
        <DataTable
          rows={data?.results}
          loading={isLoading}
          error={error}
          empty={tab === 'missing' ? 'Every author has a photo and bio.' : 'No authors found.'}
          onRowClick={setEditing}
          columns={[
            {
              key: 'name',
              label: 'Author',
              render: (a) => (
                <div className="flex items-center gap-3">
                  <Avatar a={a} />
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{a.name}</p>
                    <p className="line-clamp-1 max-w-md text-xs text-muted">
                      {a.bio || 'No bio yet'}
                    </p>
                  </div>
                </div>
              ),
            },
            { key: 'roles', label: 'Roles', render: (a) => a.designations.join(', ') },
            {
              key: 'source',
              label: 'Source',
              render: (a) =>
                a.source ? (
                  <Badge tone={a.source === 'admin' ? 'blue' : 'green'}>
                    {SOURCE_LABEL[a.source]}
                  </Badge>
                ) : (
                  <Badge tone="gray">{a.checked_at ? 'Not found' : 'Not looked up yet'}</Badge>
                ),
            },
            { key: 'books', label: 'Books', render: (a) => a.books },
            {
              key: 'edit',
              label: '',
              render: (a) => (
                <Button size="sm" variant="outline" onClick={() => setEditing(a)}>
                  Edit
                </Button>
              ),
            },
          ]}
        />
        <Pager page={page} setPage={setPage} data={data} />
      </Panel>
      {editing && <EditAuthor author={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
