import { Buffer } from 'node:buffer';
import { PrismaClient } from '@prisma/client';

// Run after migrate deploy. Use only pre-hashed passwords, never demo fixtures.
if (process.env.APP_ENV !== 'production') {
  throw new Error('Production initialization requires APP_ENV=production');
}
const db = new PrismaClient();
function decode(name) {
  const encoded = process.env[name];
  if (!encoded) throw new Error('Missing ' + name);
  return Buffer.from(encoded, 'base64').toString('utf8');
}
function passwordHash(role) {
  const value = decode('BOOTSTRAP_' + role + '_HASH_B64');
  if (!/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/.test(value)) {
    throw new Error('Invalid bcrypt bootstrap hash');
  }
  return value;
}

try {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
    const existing = await tx.appSettings.findUnique({ where: { id: 1 } });
    if (existing) return;
    if (await tx.user.count())
      throw new Error('Refusing to initialize a populated database');
    const profile = JSON.parse(decode('BOOTSTRAP_MANAGER_PROFILE_B64'));
    const admin = process.env.SYSTEM_ADMIN_EMAIL?.trim().toLowerCase();
    if (
      !admin ||
      !profile.email ||
      !profile.displayName ||
      admin === profile.email
    ) {
      throw new Error('Two distinct accounts are required');
    }
    await tx.appSettings.create({ data: { id: 1, workspaceName: 'HanTask' } });
    await tx.user.createMany({
      data: [
        {
          role: 'SYSTEM_ADMIN',
          email: admin,
          displayName: 'Quản trị hệ thống',
          jobTitle: 'Quản trị hệ thống',
          passwordHash: passwordHash('ADMIN'),
        },
        {
          role: 'MANAGER',
          email: profile.email.trim().toLowerCase(),
          displayName: profile.displayName,
          jobTitle: profile.jobTitle || 'Trưởng phòng',
          department: profile.department,
          passwordHash: passwordHash('MANAGER'),
        },
      ],
    });
    if (
      (await tx.user.count()) !== 2 ||
      (await tx.task.count()) ||
      (await tx.project.count())
    ) {
      throw new Error('Unexpected initial workspace contents');
    }
    console.log('Initialized two accounts, zero tasks and zero projects');
  });
} finally {
  await db.$disconnect();
}
