import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";

const mine = (org: string, userId: string) => and(eq(notifications.organizationId, org), eq(notifications.userId, userId));

export const listNotifications = (org: string, userId: string) =>
  db.select({ id: notifications.id, type: notifications.type, title: notifications.title, body: notifications.body, href: notifications.href, readAt: notifications.readAt, createdAt: notifications.createdAt })
    .from(notifications).where(mine(org, userId)).orderBy(desc(notifications.createdAt)).limit(200);

export async function countUnread(org: string, userId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(notifications).where(and(mine(org, userId), isNull(notifications.readAt)));
  return r?.n ?? 0;
}
