/**
 * Row-level security refuses an update or delete by matching no rows, not by
 * raising an error. Ask for the rows back (`.select("id")`) and pass the
 * result here: it returns why the write didn't happen, or null if it did.
 */
export function writeFailure(
  res: { data: unknown[] | null; error: { message: string } | null },
  refused = "You don't have permission to change this, or it no longer exists.",
): string | null {
  if (res.error) return res.error.message;
  if (!res.data?.length) return refused;
  return null;
}
