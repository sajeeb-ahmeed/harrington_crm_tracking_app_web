import { connectDatabase } from "@/db/mysql";

export async function ensureDatabaseRuntime(): Promise<void> { await connectDatabase(); }
export const ensureDatabase = ensureDatabaseRuntime;
