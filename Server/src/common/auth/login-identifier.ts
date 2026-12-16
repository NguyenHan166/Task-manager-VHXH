import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// Keep this in sync with the partial unique index on users.phone_number.
const phonePattern = /^0(?:[35789][0-9]{8}|2[0-9]{9})$/;

export function loginPhone(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length > 40) return null;
  const number = value.trim().replace(/[ .-]/g, '').replace(/^\+84/, '0');
  return phonePattern.test(number) ? number : null;
}

export function normalizeLogin(value: string): string {
  return loginPhone(value) ?? value.trim().toLowerCase();
}

export function normalizeContactPhone({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  return loginPhone(value) ?? (value.trim() || null);
}

export function rethrowUserConflict(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    const phone = String(error.meta?.target).includes('phone_number');
    throw new ConflictException({
      code: 'CONFLICT',
      message: phone
        ? 'Số điện thoại này đã được sử dụng cho tài khoản khác.'
        : 'Email này đã được sử dụng cho tài khoản khác.',
    });
  }
  throw error;
}
