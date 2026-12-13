'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Chip, Input, Modal } from '@/components/ui/primitives';
import { getErrorMessage } from '@/lib/api';
import { type Address, type AddressInput, fieldErrors, STORE_KEYS, storeApi } from '@/lib/store';

const EMPTY: AddressInput = {
  full_name: '',
  phone: '',
  line1: '',
  line2: '',
  landmark: '',
  city: '',
  state: '',
  pincode: '',
  address_type: 'HOME',
  is_default: false,
};

/** Same rules as the server, so mistakes show before saving. */
function validate(a: AddressInput): Record<string, string> {
  const e: Record<string, string> = {};
  const phone = a.phone.replace(/[\s-]/g, '').replace(/^(\+91|91)(?=\d{10}$)/, '');
  if (!a.full_name.trim()) e.full_name = 'Enter the full name.';
  if (!/^[6-9]\d{9}$/.test(phone)) e.phone = 'Enter a valid 10-digit mobile number.';
  if (!a.line1.trim()) e.line1 = 'Enter house number and street.';
  if (!a.city.trim()) e.city = 'Enter the city.';
  if (!a.state.trim()) e.state = 'Enter the state.';
  if (!/^[1-9]\d{5}$/.test(a.pincode.trim())) e.pincode = 'Enter a valid 6-digit PIN code.';
  return e;
}

export function AddressFormModal({
  open,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  initial?: Address | null;
  onClose: () => void;
  onSaved: (a: Address) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<AddressInput>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastOpen, setLastOpen] = useState(false);

  // Reset the form each time the modal opens.
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setForm(initial ? { ...EMPTY, ...initial } : EMPTY);
      setErrors({});
      setFormError('');
    }
  }

  const set = (k: keyof AddressInput) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: '' }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setFormError('');
    try {
      const saved = initial
        ? await storeApi.updateAddress(initial.id, form)
        : await storeApi.createAddress(form);
      await qc.invalidateQueries({ queryKey: STORE_KEYS.addresses });
      onSaved(saved);
    } catch (err) {
      const fields = fieldErrors(err);
      setErrors(fields);
      if (!Object.keys(fields).length) setFormError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? 'Edit address' : 'Add delivery address'}
      className="sm:max-w-lg"
    >
      <form onSubmit={save} className="space-y-3" noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Full name"
            required
            value={form.full_name}
            onChange={set('full_name')}
            error={errors.full_name}
            autoComplete="name"
          />
          <Input
            label="Mobile number"
            required
            value={form.phone}
            onChange={set('phone')}
            error={errors.phone}
            inputMode="tel"
            autoComplete="tel"
            placeholder="10-digit number"
          />
        </div>
        <Input
          label="House no., building, street"
          required
          value={form.line1}
          onChange={set('line1')}
          error={errors.line1}
          autoComplete="address-line1"
        />
        <Input
          label="Area, colony (optional)"
          value={form.line2}
          onChange={set('line2')}
          autoComplete="address-line2"
        />
        <Input label="Landmark (optional)" value={form.landmark} onChange={set('landmark')} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Input
            label="City"
            required
            value={form.city}
            onChange={set('city')}
            error={errors.city}
            autoComplete="address-level2"
          />
          <Input
            label="State"
            required
            value={form.state}
            onChange={set('state')}
            error={errors.state}
            autoComplete="address-level1"
          />
          <Input
            label="PIN code"
            required
            value={form.pincode}
            onChange={(e) => {
              const pincode = e.target.value.replace(/\D/g, '').slice(0, 6);
              setForm((f) => ({ ...f, pincode }));
              if (errors.pincode) setErrors((x) => ({ ...x, pincode: '' }));
            }}
            error={errors.pincode}
            inputMode="numeric"
            autoComplete="postal-code"
          />
        </div>
        <div>
          <p className="font-heading mb-1.5 text-sm font-semibold text-muted">Address type</p>
          <div className="flex gap-2">
            {(['HOME', 'WORK', 'OTHER'] as const).map((t) => (
              <Chip
                key={t}
                active={form.address_type === t}
                onClick={() => setForm((f) => ({ ...f, address_type: t }))}
              >
                {t.charAt(0) + t.slice(1).toLowerCase()}
              </Chip>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium text-text">
          <input
            type="checkbox"
            checked={!!form.is_default}
            onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))}
            className="h-4 w-4 accent-primary"
          />
          Make this my default address
        </label>
        {formError && <p className="text-sm font-semibold text-app-red">{formError}</p>}
        <div className="flex gap-3 pt-2">
          <Button type="button" variant="outline" size="md" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="md" className="flex-1" loading={saving}>
            Save address
          </Button>
        </div>
      </form>
    </Modal>
  );
}
