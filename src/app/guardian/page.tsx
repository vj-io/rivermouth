import type { Metadata } from 'next';
import { Desk } from '@/components/desk';
import { GuardianLogin } from '@/components/guardian-login';
import { readBodies, readDesk } from '@/server/read';
import { deskStatus, guardianHere, siteStatus } from '@/server/status';

export const metadata: Metadata = { title: 'Guardian desk', robots: { index: false } };

export default async function Guardian() {
  if (!(await guardianHere())) return <GuardianLogin />;
  const desk = await readDesk(), names = Object.fromEntries((await readBodies()).map((b) => [b.slug, b.name]));
  return <Desk {...desk} names={names} site={await siteStatus()} status={await deskStatus()} />;
}
