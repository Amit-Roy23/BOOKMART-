import { col, nextId, type Doc } from '../db';
import { env } from '../env';
import {
  checkPassword,
  consumeOtp,
  createOtp,
  hashPassword,
  issueTokens,
  revokeRefreshToken,
  rotateRefreshToken,
  sendOtpEmail,
  validatePassword,
} from '../auth';
import { ApiError, badRequest, json, notFound, oneOf, trimmed, type Ctx } from '../http';
import { authUserOut, profileOut } from '../serialize';
import type { Route } from '../router';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanEmail(value: unknown, field = 'email'): string {
  const email = trimmed(value).toLowerCase();
  if (!email) throw badRequest({ [field]: 'This field is required.' });
  if (!EMAIL_RE.test(email)) throw badRequest({ [field]: 'Enter a valid email address.' });
  return email;
}

async function findUserByEmail(email: string) {
  return (await col('users')).findOne({ email });
}

export async function createUser(data: {
  email: string;
  full_name: string;
  password_hash: string | null;
  provider: string;
  provider_id?: string | null;
  email_verified: boolean;
}): Promise<Doc> {
  const user = {
    _id: await nextId('users'),
    ...data,
    provider_id: data.provider_id ?? null,
    is_active: true,
    profile: { personalization_fields: {} },
    created_at: new Date(),
    updated_at: new Date(),
  };
  await (await col('users')).insertOne(user as never);
  return user;
}

async function loginResponse(ctx: Ctx, user: Doc) {
  return {
    user: authUserOut(ctx, user, await profileOut(ctx, user)),
    tokens: await issueTokens(user._id),
  };
}

async function register(ctx: Ctx) {
  const { fields } = await ctx.body();
  const email = cleanEmail(fields.email);
  const fullName = trimmed(fields.full_name);
  const password = String(fields.password ?? '');
  if (!fullName) throw badRequest({ full_name: 'This field is required.' });
  validatePassword(password);

  const users = await col('users');
  const existing = await findUserByEmail(email);
  let user: Doc;
  if (existing) {
    // An unverified email sign-up can try again (e.g. the code expired).
    if (existing.email_verified || existing.provider !== 'EMAIL') {
      throw badRequest({ email: 'A user with this email already exists.' });
    }
    await users.updateOne(
      { _id: existing._id },
      {
        $set: {
          full_name: fullName,
          password_hash: await hashPassword(password),
          updated_at: new Date(),
        },
      }
    );
    user = { ...existing, full_name: fullName };
  } else {
    user = await createUser({
      email,
      full_name: fullName,
      password_hash: await hashPassword(password),
      provider: 'EMAIL',
      email_verified: !env.emailEnabled,
    });
  }

  if (!env.emailEnabled) {
    // No email service configured: the account is ready to use straight away.
    if (!user.email_verified) {
      await users.updateOne({ _id: user._id }, { $set: { email_verified: true } });
      user.email_verified = true;
    }
    return json(
      {
        detail: 'Account created.',
        verification_required: false,
        ...(await loginResponse(ctx, user)),
      },
      201
    );
  }
  await sendOtpEmail(user, await createOtp(user._id, 'ACTIVATION'), 'ACTIVATION');
  return json(
    {
      detail: 'User registered successfully. 4-digit OTP code sent to your email.',
      verification_required: true,
    },
    201
  );
}

const SUSPENDED_MESSAGE =
  'This account has been suspended. Contact Bookmart support if you think this is a mistake.';

async function login(ctx: Ctx) {
  const { fields } = await ctx.body();
  const email = cleanEmail(fields.email);
  const password = String(fields.password ?? '');
  if (!password) throw badRequest({ password: 'This field is required.' });
  const user = await findUserByEmail(email);
  if (!user || !(await checkPassword(password, user.password_hash))) {
    throw new ApiError(401, 'Invalid credentials.');
  }
  if (user.is_active === false) throw new ApiError(403, SUSPENDED_MESSAGE);
  if (!user.email_verified) {
    if (env.emailEnabled) {
      throw new ApiError(403, 'Please verify your email address before logging in.');
    }
    await (await col('users')).updateOne({ _id: user._id }, { $set: { email_verified: true } });
    user.email_verified = true;
  }
  return json(await loginResponse(ctx, user));
}

async function logout(ctx: Ctx) {
  await ctx.user();
  const { fields } = await ctx.body();
  const refresh = trimmed(fields.refresh);
  if (!refresh || !(await revokeRefreshToken(refresh))) {
    throw badRequest('Invalid or missing refresh token.');
  }
  return json(null, 204);
}

async function refresh(ctx: Ctx) {
  const { fields } = await ctx.body();
  const token = trimmed(fields.refresh);
  if (!token) throw badRequest({ refresh: 'This field is required.' });
  return json(await rotateRefreshToken(token));
}

async function forgotPassword(ctx: Ctx) {
  const { fields } = await ctx.body();
  const email = cleanEmail(fields.email);
  if (!env.emailEnabled) {
    throw new ApiError(
      503,
      'Password reset by email is not set up on this server yet. Please contact support.'
    );
  }
  const user = await findUserByEmail(email);
  if (!user) throw badRequest({ email: 'No account found with this email address.' });
  await sendOtpEmail(user, await createOtp(user._id, 'PASSWORD_RESET'), 'PASSWORD_RESET');
  return json({ detail: 'A password reset 4-digit OTP has been sent to your email.' });
}

async function verifyRegisterOtp(ctx: Ctx) {
  const { fields } = await ctx.body();
  const email = cleanEmail(fields.email);
  const otp = trimmed(fields.otp);
  if (!otp) throw badRequest({ otp: 'This field is required.' });
  const user = await findUserByEmail(email);
  if (!user) throw notFound('User not found.');
  if (!(await consumeOtp(user._id, 'ACTIVATION', otp))) {
    throw badRequest('Invalid or expired OTP token.');
  }
  await (
    await col('users')
  ).updateOne({ _id: user._id }, { $set: { email_verified: true, is_active: true } });
  return json({ detail: 'Email verified successfully.', tokens: await issueTokens(user._id) });
}

async function verifyResetOtp(ctx: Ctx) {
  const { fields } = await ctx.body();
  const email = cleanEmail(fields.email);
  const otp = trimmed(fields.otp);
  const newPassword = String(fields.new_password ?? '');
  if (!otp) throw badRequest({ otp: 'This field is required.' });
  validatePassword(newPassword, 'new_password');
  const user = await findUserByEmail(email);
  if (!user) throw notFound('User not found.');
  if (!(await consumeOtp(user._id, 'PASSWORD_RESET', otp))) {
    throw badRequest('Invalid or expired OTP token.');
  }
  await (
    await col('users')
  ).updateOne(
    { _id: user._id },
    {
      $set: {
        password_hash: await hashPassword(newPassword),
        email_verified: true,
        is_active: true,
        updated_at: new Date(),
      },
    }
  );
  return json({
    detail: 'Password has been reset successfully.',
    tokens: await issueTokens(user._id),
  });
}

async function resendOtp(ctx: Ctx) {
  const { fields } = await ctx.body();
  const email = cleanEmail(fields.email);
  const user = await findUserByEmail(email);
  if (!user) throw notFound('User not found.');
  if (user.email_verified) throw badRequest('Email is already verified. Please sign in.');
  await sendOtpEmail(user, await createOtp(user._id, 'ACTIVATION'), 'ACTIVATION');
  return json({ detail: 'A new 4-digit verification code has been sent.' });
}

// ── Social login ───────────────────────────────────────────

interface SocialIdentity {
  provider_id: string;
  email: string;
  full_name: string;
}

async function fetchJson(url: string): Promise<Doc> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? data?.error_description ?? 'rejected');
    return data;
  } catch {
    throw badRequest('Could not verify the sign-in token with the provider.');
  }
}

async function verifyGoogle(token: string): Promise<SocialIdentity> {
  if (!env.googleClientIds.length)
    throw badRequest('Google sign-in is not configured on the server.');
  const info = await fetchJson(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`
  );
  if (!env.googleClientIds.includes(info.aud))
    throw badRequest('This Google token was not issued for Bookmart.');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(info.iss)) {
    throw badRequest('Invalid Google token issuer.');
  }
  if (!info.email || String(info.email_verified) !== 'true') {
    throw badRequest('Your Google email address is not verified.');
  }
  return { provider_id: info.sub, email: info.email, full_name: info.name ?? '' };
}

async function verifyFacebook(token: string): Promise<SocialIdentity> {
  if (!env.facebookAppId || !env.facebookAppSecret) {
    throw badRequest('Facebook sign-in is not configured on the server.');
  }
  const appToken = `${env.facebookAppId}|${env.facebookAppSecret}`;
  const debug = await fetchJson(
    `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(appToken)}`
  );
  const data = debug.data ?? {};
  if (!data.is_valid || String(data.app_id) !== env.facebookAppId) {
    throw badRequest('This Facebook token was not issued for Bookmart.');
  }
  const me = await fetchJson(
    `https://graph.facebook.com/me?fields=id,name,email&access_token=${encodeURIComponent(token)}`
  );
  if (!me.email) throw badRequest('Your Facebook account has no email address to sign in with.');
  return { provider_id: String(me.id), email: me.email, full_name: me.name ?? '' };
}

async function socialLogin(ctx: Ctx) {
  const { fields } = await ctx.body();
  const provider = oneOf(fields.provider, ['GOOGLE', 'FACEBOOK'] as const, 'provider');
  const token = trimmed(fields.token);
  let identity: SocialIdentity;
  if (token) {
    identity = provider === 'GOOGLE' ? await verifyGoogle(token) : await verifyFacebook(token);
  } else if (env.socialLoginDevBypass && trimmed(fields.provider_id) && trimmed(fields.email)) {
    identity = {
      provider_id: trimmed(fields.provider_id),
      email: trimmed(fields.email),
      full_name: trimmed(fields.full_name),
    };
  } else {
    throw badRequest({ token: 'A sign-in token from the provider is required.' });
  }

  const email = identity.email.toLowerCase();
  const users = await col('users');
  const found = await findUserByEmail(email);
  if (found?.is_active === false) throw new ApiError(403, SUSPENDED_MESSAGE);
  let user: Doc;
  if (found) {
    user = found;
    if (user.provider === 'EMAIL') {
      await users.updateOne(
        { _id: user._id },
        { $set: { provider, provider_id: identity.provider_id, email_verified: true } }
      );
      user = { ...user, provider, provider_id: identity.provider_id, email_verified: true };
    } else if (user.provider !== provider) {
      throw badRequest(`This email is registered with ${user.provider} sign-in.`);
    } else if (user.provider_id && user.provider_id !== identity.provider_id) {
      throw badRequest('This email is linked to a different account.');
    }
  } else {
    user = await createUser({
      email,
      full_name: identity.full_name || email.split('@')[0],
      password_hash: null,
      provider,
      provider_id: identity.provider_id,
      email_verified: true,
    });
  }
  return json(await loginResponse(ctx, user));
}

async function me(ctx: Ctx) {
  const user = await ctx.user();
  if (ctx.method === 'PATCH') {
    const { fields } = await ctx.body();
    const fullName = trimmed(fields.full_name);
    if (fullName) {
      await (await col('users')).updateOne({ _id: user._id }, { $set: { full_name: fullName } });
      user.full_name = fullName;
    }
  }
  return json(authUserOut(ctx, user, await profileOut(ctx, user)));
}

async function registerDevice(ctx: Ctx) {
  const user = await ctx.user();
  const { fields } = await ctx.body();
  const token = trimmed(fields.expo_push_token);
  if (!token) throw badRequest({ expo_push_token: 'This field is required.' });
  const res = await (
    await col('devices')
  ).updateOne(
    { _id: token as never },
    { $set: { user_id: user._id }, $setOnInsert: { created_at: new Date() } },
    { upsert: true }
  );
  return res.upsertedCount
    ? json({ detail: 'Device registered.' }, 201)
    : json({ detail: 'Device already registered.' });
}

export const authRoutes: Route[] = [
  ['POST', '/auth/register', register],
  ['POST', '/auth/login', login],
  ['POST', '/auth/logout', logout],
  ['POST', '/auth/refresh', refresh],
  ['POST', '/auth/forgot-password', forgotPassword],
  ['POST', '/auth/social-login', socialLogin],
  ['POST', '/otp/verify-register-otp', verifyRegisterOtp],
  ['POST', '/otp/resend-otp', resendOtp],
  ['POST', '/otp/verify-reset-otp', verifyResetOtp],
  ['GET', '/user/me', me],
  ['PATCH', '/user/me', me],
  ['POST', '/notifications/devices', registerDevice],
];
