export async function onRequestGet() {
  return new Response(JSON.stringify({ ver: 2, ts: Date.now() }), {
    headers: { 'Content-Type': 'application/json' },
  });
}
