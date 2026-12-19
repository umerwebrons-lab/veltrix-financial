import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import type { Actor } from "./common";

const mine = (a: Actor) => and(eq(notifications.userId, a.userId), eq(notifications.organizationId, a.organizationId));

/** Marks one notification read and returns where it points. Someone else's id does nothing. */
export async function openNotification(actor: Actor, id: string): Promise<string | null> {
  const [n] = await db.select({ href: notifications.href, readAt: notifications.readAt }).from(notifications).where(and(mine(actor), eq(notifications.id, id)));
  if (!n) return null;
  if (!n.readAt) await db.update(notifications).set({ readAt: new Date() }).where(and(mine(actor), eq(notifications.id, id)));
  // Only links inside the app are ever stored, but never redirect anywhere else.
  return n.href && /^\/(?![/\\])/.test(n.href) ? n.href : "/notifications";
}

export async function markAllRead(actor: Actor): Promise<void> {
  await db.update(notifications).set({ readAt: new Date() }).where(and(mine(actor), isNull(notifications.readAt)));
}
