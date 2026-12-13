import { col, icontains, nextId, type Doc } from '../db';
import {
  badRequest,
  forbidden,
  int,
  json,
  notFound,
  num,
  pageParams,
  paginated,
  str,
  trimmed,
  type Ctx,
} from '../http';
import { deleteImage, saveImage } from '../media';
import { collegeOut, profileOut, publicProfileOut } from '../serialize';
import type { Route } from '../router';

const PHONE_RE = /^\+?[1-9]\d{7,14}$/;
const USER_ROLES = ['STUDENT', 'TEACHER', 'PROFESSIONAL', 'BOOK_LOVER', 'OTHERS'];
const BOOK_PREFERENCES = [
  'ACADEMIC',
  'COMPETETIVE',
  'FICTION',
  'SELF_HELP',
  'BUSINESS',
  'COMIC',
  'NON_FICTION',
  'TECHNOLOGY',
  'OTHER',
];
const LEGACY_ALIASES: Record<string, string> = {
  LOVER: 'BOOK_LOVER',
  COMPETITIVE: 'COMPETETIVE',
  COMICS: 'COMIC',
};

async function health() {
  const db = await col('users');
  await db.estimatedDocumentCount();
  return json({ status: 'ok', database: 'mongodb' });
}

// ── Colleges ───────────────────────────────────────────────

async function listColleges(ctx: Ctx) {
  await ctx.user();
  const filter: Doc = {};
  const search = trimmed(ctx.query.get('search'));
  if (search) {
    const rx = icontains(search);
    filter.$or = [{ name: rx }, { district: rx }, { state: rx }];
  }
  const ordering = ctx.query.get('ordering') ?? '';
  const sortField = ordering.replace(/^-/, '');
  const sort: Doc = ['name', 'district', 'state'].includes(sortField)
    ? { [sortField]: ordering.startsWith('-') ? -1 : 1 }
    : { name: 1 };
  const colleges = await col('colleges');
  const { page, size, skip } = pageParams(ctx);
  const [items, count] = await Promise.all([
    colleges.find(filter).sort(sort).skip(skip).limit(size).toArray(),
    colleges.countDocuments(filter),
  ]);
  return json(paginated(ctx, items.map(collegeOut), count, page, size));
}

async function createCollege(ctx: Ctx) {
  await ctx.user();
  const { fields } = await ctx.body();
  const name = trimmed(fields.name);
  const district = trimmed(fields.district);
  const state = trimmed(fields.state);
  const missing: Record<string, string> = {};
  if (!name) missing.name = 'This field is required.';
  if (!district) missing.district = 'This field is required.';
  if (!state) missing.state = 'This field is required.';
  if (Object.keys(missing).length) throw badRequest(missing);

  const key = [name, district, state].map((s) => s.toLowerCase()).join('|');
  const colleges = await col('colleges');
  const existing = await colleges.findOne({ key });
  if (existing) return json(collegeOut(existing)); // same college already added
  const doc = { _id: await nextId('colleges'), name, district, state, key, created_at: new Date() };
  await colleges.insertOne(doc as never);
  return json(collegeOut(doc), 201);
}

async function getCollege(ctx: Ctx) {
  await ctx.user();
  const college = await (await col('colleges')).findOne({ _id: Number(ctx.params.id) as never });
  if (!college) throw notFound();
  return json(collegeOut(college));
}

// ── Profiles ───────────────────────────────────────────────

async function findUser(id: number) {
  return (await col('users')).findOne({ _id: id as never });
}

async function updateProfile(ctx: Ctx, user: Doc) {
  const { fields, files } = await ctx.body();
  const set: Doc = {};

  if ('full_name' in fields) {
    const fullName = trimmed(fields.full_name);
    if (!fullName) throw badRequest({ full_name: 'This field may not be blank.' });
    set.full_name = fullName;
  }
  if ('phone_number' in fields) {
    const phone = trimmed(fields.phone_number).replace(/[\s-]/g, '');
    if (phone && !PHONE_RE.test(phone))
      throw badRequest({ phone_number: 'Enter a valid phone number.' });
    set['profile.phone_number'] = phone || null;
  }
  if ('date_of_birth' in fields) {
    const dob = trimmed(fields.date_of_birth);
    if (dob) {
      const parsed = new Date(`${dob}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(parsed.getTime())) {
        throw badRequest({ date_of_birth: 'Date has wrong format. Use YYYY-MM-DD.' });
      }
      if (parsed > new Date())
        throw badRequest({ date_of_birth: 'Date of birth cannot be in the future.' });
    }
    set['profile.date_of_birth'] = dob || null;
  }
  if ('bio' in fields) {
    const bio = trimmed(fields.bio);
    if (bio.length > 500)
      throw badRequest({ bio: 'Ensure this field has no more than 500 characters.' });
    set['profile.bio'] = bio;
  }
  if ('city_location' in fields)
    set['profile.city_location'] = trimmed(fields.city_location) || null;
  for (const field of ['latitude', 'longitude'] as const) {
    if (field in fields) set[`profile.${field}`] = num(fields[field], field) ?? null;
  }
  const collegeField =
    'college_id' in fields ? 'college_id' : 'college' in fields ? 'college' : null;
  if (collegeField) {
    const collegeId = int(fields[collegeField], collegeField);
    if (collegeId !== undefined) {
      const exists = await (await col('colleges')).findOne({ _id: collegeId as never });
      if (!exists)
        throw badRequest({ [collegeField]: `Invalid pk "${collegeId}" - object does not exist.` });
    }
    set['profile.college_id'] = collegeId ?? null;
  }
  if (files.image) {
    set['profile.image'] = await saveImage(files.image, 'image');
    await deleteImage(user.profile?.image);
  } else if ('image' in fields && !str(fields.image)) {
    set['profile.image'] = null;
    await deleteImage(user.profile?.image);
  }

  if (Object.keys(set).length) {
    set.updated_at = new Date();
    await (await col('users')).updateOne({ _id: user._id }, { $set: set });
  }
  return (await findUser(user._id))!;
}

async function myProfile(ctx: Ctx) {
  let user = await ctx.user();
  if (ctx.method === 'PATCH' || ctx.method === 'PUT') user = await updateProfile(ctx, user);
  return json(await profileOut(ctx, user));
}

async function profileById(ctx: Ctx) {
  const me = await ctx.user();
  const id = Number(ctx.params.id);
  if (ctx.method === 'GET') {
    const user = await findUser(id);
    if (!user) throw notFound('No Profile matches the given query.');
    return json(
      user._id === me._id ? await profileOut(ctx, user) : await publicProfileOut(ctx, user)
    );
  }
  if (id !== me._id) throw forbidden('You can only edit your own profile.');
  return json(await profileOut(ctx, await updateProfile(ctx, me)));
}

async function profileByUser(ctx: Ctx) {
  const me = await ctx.user();
  const user = await findUser(Number(ctx.params.userId));
  if (!user) throw notFound('No Profile matches the given query.');
  return json(
    user._id === me._id ? await profileOut(ctx, user) : await publicProfileOut(ctx, user)
  );
}

async function onboarding(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const pick = (value: unknown, allowed: string[], field: string) => {
    const raw = trimmed(value).toUpperCase();
    const v = LEGACY_ALIASES[raw] ?? raw;
    if (!allowed.includes(v))
      throw badRequest({ [field]: `"${trimmed(value)}" is not a valid choice.` });
    return v;
  };
  const set: Doc = { updated_at: new Date() };
  if ('user_role' in fields)
    set['profile.personalization_fields.user_role'] = pick(
      fields.user_role,
      USER_ROLES,
      'user_role'
    );
  if ('book_preferences' in fields) {
    set['profile.personalization_fields.book_preferences'] = pick(
      fields.book_preferences,
      BOOK_PREFERENCES,
      'book_preferences'
    );
  }
  if ('college_id' in fields) {
    const collegeId = int(fields.college_id, 'college_id');
    if (
      collegeId !== undefined &&
      !(await (await col('colleges')).findOne({ _id: collegeId as never }))
    ) {
      throw badRequest({ college_id: `Invalid pk "${collegeId}" - object does not exist.` });
    }
    set['profile.college_id'] = collegeId ?? null;
  }
  await (await col('users')).updateOne({ _id: user._id }, { $set: set });
  return json({ profile: await profileOut(ctx, (await findUser(user._id))!) }, 201);
}

export const coreRoutes: Route[] = [
  ['GET', '/core/health', health],
  ['GET', '/health', health],
  ['GET', '/core/colleges', listColleges],
  ['POST', '/core/colleges', createCollege],
  ['GET', '/core/colleges/:id', getCollege],
  ['GET', '/core/profile/me', myProfile],
  ['PATCH', '/core/profile/me', myProfile],
  ['PUT', '/core/profile/me', myProfile],
  ['GET', '/core/profile/user/:userId', profileByUser],
  ['GET', '/core/profile/:id', profileById],
  ['PATCH', '/core/profile/:id', profileById],
  ['PUT', '/core/profile/:id', profileById],
  ['POST', '/core/profile/onboarding', onboarding],
];
