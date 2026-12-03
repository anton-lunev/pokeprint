/** Reads a JSON response (tolerating an empty or non-JSON body) and throws the server's error on failure. */
export async function jsonOrThrow(res: Response, failure: string) {
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `${failure} (${res.status})`);
  return data;
}
