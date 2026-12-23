// Plays the narrated tour over the page. Without this script the links simply open the video.
const open = (e) => {
  e.preventDefault();
  const link = e.currentTarget; const d = document.createElement('dialog'); d.className = 'tour'; d.setAttribute('aria-label', 'Narrated tour of this demo');
  d.innerHTML = '<button type="button" class="tourclose">Close</button><video controls autoplay playsinline width="1920" height="1080" ></video>';
  Object.assign(d.querySelector('video'), { src: link.href, poster: link.href.replace(/\.mp4.*$/, '.jpg') });
  d.querySelector('button').addEventListener('click', () => d.close());
  d.addEventListener('click', (x) => { if (x.target === d) d.close(); });
  d.addEventListener('close', () => { d.remove(); link.focus(); });
  document.body.append(d); d.showModal();
};
for (const a of document.querySelectorAll('.tourlink, .tourplay')) a.addEventListener('click', open);
// On demos with tabs, the large panel shows on the first one only, so it isn't in the way while someone tries the rest.
const panel = document.querySelector('.tourband'); const first = document.querySelector('nav [data-tab]')?.hash;
if (panel && first) { const show = () => { panel.hidden = location.hash.length > 1 && location.hash !== first; }; show(); addEventListener('hashchange', show); }
