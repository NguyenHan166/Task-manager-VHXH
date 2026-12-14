import 'dotenv/config';
import { hash } from 'bcryptjs';
import { PrismaClient, UserRole, UserStatus } from '@prisma/client';

async function main() {
  const appEnv = process.env.APP_ENV ?? '';
  if (!['local', 'staging', 'production'].includes(appEnv)) {
    throw new Error('APP_ENV must be local, staging, or production');
  }

  const email =
    process.env.SYSTEM_ADMIN_EMAIL?.trim().toLowerCase() ||
    (appEnv === 'local' ? 'admin@example.com' : '');
  const password =
    process.env.SYSTEM_ADMIN_PASSWORD || (appEnv === 'local' ? 'admin' : '');

  if (!email || (appEnv !== 'local' && password.length < 16)) {
    throw new Error(
      'Set SYSTEM_ADMIN_EMAIL and a SYSTEM_ADMIN_PASSWORD of at least 16 characters outside local',
    );
  }

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.role !== UserRole.SYSTEM_ADMIN) {
        throw new Error(
          'SYSTEM_ADMIN_EMAIL already belongs to a non-administrator account; no changes were made',
        );
      }
      console.info('System administrator already exists: ' + email);
      return;
    }

    const existingSystemAdmin = await prisma.user.findFirst({
      where: { role: UserRole.SYSTEM_ADMIN },
      select: { email: true },
    });
    if (existingSystemAdmin) {
      throw new Error(
        `A system administrator already exists at ${existingSystemAdmin.email}; no changes were made`,
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          displayName: 'Quản trị hệ thống',
          jobTitle: 'Quản trị hệ thống',
          department: 'Quản trị hệ thống',
          role: UserRole.SYSTEM_ADMIN,
          status: UserStatus.ACTIVE,
          passwordHash: await hash(password, 12),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'SYSTEM_ADMIN_BOOTSTRAPPED',
          entity: 'User',
          entityId: user.id,
          after: { role: UserRole.SYSTEM_ADMIN },
        },
      });
      return user;
    });

    console.info('Created system administrator: ' + created.email);
    if (appEnv === 'local' && !process.env.SYSTEM_ADMIN_PASSWORD) {
      console.info('Local sign-in: admin / admin');
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : 'System administrator bootstrap failed',
  );
  process.exitCode = 1;
});
