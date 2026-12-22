// Sends the demo's narrated tour. Cloudflare sends whole files only, but iPhones play video only when they can ask for part of one.
export async function tourVideo(request, assets) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  const file = await assets.fetch(new Request(request.url));
  if (file.status !== 200) return file;
  const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600', ETag: file.headers.get('ETag') || '' };
  if (!range || (!range[1] && !range[2])) return new Response(request.method === 'HEAD' ? null : file.body, { headers });
  const data = await file.arrayBuffer(); const size = data.byteLength;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(request.method === 'HEAD' ? null : data.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` } });
}
