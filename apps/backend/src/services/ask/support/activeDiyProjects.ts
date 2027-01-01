// What "My DIY projects" holds: the guided projects, and the tracked ones the household is doing itself (FRD v1.697). The list and every count of it read
// from here, so a menu never says something other than the screen it opens.
import { type Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { diyService } from '../../diy.service';

const ownWhere = (propertyId: string): Prisma.ProjectRecordWhereInput => ({ propertyId, fulfillmentMode: 'DIY', status: { notIn: ['COMPLETED', 'CANCELLED'] } });

export const countOwnDiyProjects = (propertyId: string): Promise<number> => prisma.projectRecord.count({ where: ownWhere(propertyId) });
export const listOwnDiyProjects = (propertyId: string, take: number) =>
  prisma.projectRecord.findMany({ where: ownWhere(propertyId), orderBy: { createdAt: 'desc' }, take, select: { id: true, name: true, status: true } });

export async function countActiveDiyProjects(propertyId: string): Promise<number> {
  const [guided, own] = await Promise.all([diyService.countActiveProjects(propertyId), countOwnDiyProjects(propertyId)]);
  return guided + own;
}
