import { eq } from "drizzle-orm";
import { pgDb } from "./index.js";
import { locationReports, users } from "./schema.js";

export async function getOrCreateUser(uid: string, email: string) {
  if (!pgDb) return null;
  try {
    const result = await pgDb
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();
    return result[0] ?? null;
  } catch (error) {
    console.error("Database user upsert failed:", error);
    throw new Error("Database query failed. Please try again later.", {
      cause: error,
    });
  }
}

export async function getReportsForUserUid(uid: string) {
  if (!pgDb) return [];
  try {
    return await pgDb
      .select({
        id: locationReports.id,
        locationId: locationReports.locationId,
        category: locationReports.category,
        reportedBand: locationReports.reportedBand,
        description: locationReports.description,
        status: locationReports.status,
        createdAt: locationReports.createdAt,
      })
      .from(locationReports)
      .innerJoin(users, eq(locationReports.userUid, users.uid))
      .where(eq(users.uid, uid));
  } catch (error) {
    console.error("Database query failed:", error);
    throw new Error("Database query failed. Please try again later.", {
      cause: error,
    });
  }
}
