import type { SessionContext } from "@/lib/auth/service";
import type { Actor } from "@/server/domain/common";

export const actorFromSession = (s: SessionContext): Actor => ({ userId: s.userId, email: s.email, organizationId: s.organizationId, role: s.role });
