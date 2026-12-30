import { pool } from "./db";

/** An email, or part of one, that was not taken in. `note` says why. */
export type SkippedEmail = { id: string; sender: string; subject: string | null; note: string; created_at: string };

/** The ones nobody has dealt with yet, newest first. */
export const openEmails = async () =>
  (await pool().query<SkippedEmail>("select id, sender, subject, note, created_at from inbound_log where handled_at is null order by created_at desc limit 50")).rows;

/** Takes an email off the dashboard for everyone, or puts it back. Returns whether there is such an email. */
export async function markEmail(id: string, handled: boolean): Promise<boolean> {
  if (!/^\d{1,18}$/.test(id)) return false;
  const { rowCount } = await pool().query("update inbound_log set handled_at = case when $2 then coalesce(handled_at, now()) end where id = $1", [id, handled]);
  return rowCount === 1;
}
