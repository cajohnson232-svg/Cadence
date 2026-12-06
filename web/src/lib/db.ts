import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { ReadOnlyError, requestState } from "./request-state";

const g = globalThis as unknown as { prismaBase?: PrismaClient };

/** The plain client, with no support checks. Only for the support log itself and for scripts. */
export const baseDb: PrismaClient =
  g.prismaBase ?? new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
if (process.env.NODE_ENV !== "production") g.prismaBase = baseDb;

const WRITES = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert",
  "delete", "deleteMany", "$executeRaw", "$executeRawUnsafe"]);

/** What a support write touched, short enough to keep: which table, what kind of change, which rows. */
function describe(model: string | undefined, operation: string, args: unknown) {
  const a = (args ?? {}) as { where?: unknown; data?: unknown };
  const cut = (v: unknown) => { try { const t = JSON.stringify(v); return t && t.length > 600 ? t.slice(0, 600) + "…" : t; } catch { return undefined; } };
  return { model: model ?? "raw", operation, where: cut(a.where), data: cut(a.data) };
}

/** The client the app uses. Inside a request it:
 *   - refuses every write while a company administrator is viewing a customer's group with Edit off;
 *   - with Edit on, marks their audit-log entries as support work and records every write in SupportLog. */
export const db = baseDb.$extends({
  query: {
    async $allOperations({ model, operation, args, query }) {
      if (!WRITES.has(operation)) return query(args);
      const st = await requestState();
      if (st.readOnly) throw new ReadOnlyError();
      if (!st.supportEdit) return query(args);
      if (model === "AuditLog" && operation === "create") (args as { data: Record<string, unknown> }).data.support = true;
      const result = await query(args);
      if (model !== "SupportLog")
        await baseDb.supportLog.create({ data: { userId: st.supportEdit.userId, programId: st.supportEdit.programId, action: "write", detail: describe(model, operation, args) } })
          .catch(() => undefined);
      return result;
    },
  },
});

/** The client inside db.$transaction(async (tx) => ...). */
export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
