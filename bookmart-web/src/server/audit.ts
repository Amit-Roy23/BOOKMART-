import { col, nextId, type Doc } from './db';

/** Records an admin action so the owners can see who changed what (Admin → Activity log). */
export async function audit(
  admin: Doc,
  action: string,
  target: { type: string; id?: number | string | null; label?: string },
  details: Doc = {}
): Promise<void> {
  await (
    await col('admin_audit')
  ).insertOne({
    _id: await nextId('admin_audit'),
    admin_id: admin._id,
    admin_email: admin.email,
    action,
    target_type: target.type,
    target_id: target.id ?? null,
    target_label: target.label ?? '',
    details,
    created_at: new Date(),
  } as never);
}
