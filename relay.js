// Connects pages that share a table code. Messages go through two free public MQTT relays at once, over an ordinary secure web connection,
// so it also works where phones cannot reach each other directly (mobile data, office networks). Whichever relay delivers first wins.
// The relays only see encrypted bytes: the key and the channel name both come from the table code.
// shortcut: public relays without any promise of service; move to one of our own if both prove unreliable
const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

/** hello() gives this page's current state; it is sent on connecting and to every newcomer.
 *  hear(from, data): a message from another page, or null when that page says goodbye. status(): called when the connection comes or goes. */
function relay(app, code, { hello, hear, status = () => {} }) {
  const me = Math.random().toString(36).slice(2, 12), seen = new Map(), text = new TextEncoder(), links = [];
  let n = 0, closed = false, ticked = Date.now(), topic = '', out = Promise.resolve(), inn = Promise.resolve();
  const str = s => { const b = text.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const packet = (type, head, body = new Uint8Array(0)) => {
    let left = head.length + body.length; const size = []; do { size.push(left % 128 | (left > 127 ? 128 : 0)); left = left >> 7; } while (left);
    const p = new Uint8Array(1 + size.length + head.length + body.length); p.set([type, ...size, ...head]); p.set(body, 1 + size.length + head.length); return p;
  };
  const key = (async () => {
    const base = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(app), iterations: 200000 }, base, 512));
    topic = app + '/' + [...bits.slice(32, 48)].map(b => b.toString(16).padStart(2, '0')).join('');
    return crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  })();
  const up = () => links.some(l => l.up);

  function post(data, flag = '') {
    const no = ++n;
    return out = out.then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12)), sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key, text.encode(JSON.stringify([me, no, flag, data]))));
      const body = new Uint8Array(12 + sealed.length); body.set(iv); body.set(sealed, 12);
      const p = packet(0x30, str(topic), body); for (const l of links) if (l.up && l.ws.readyState === 1) l.ws.send(p);
    }).catch(e => console.error(e));
  }
  async function take(body) {
    let m; try { m = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: body.slice(0, 12) }, await key, body.slice(12)))); } catch { return; }
    if (closed || !Array.isArray(m)) return; const [from, no, flag, data] = m;
    if (typeof from !== 'string' || from === me || no <= (seen.get(from) || 0)) return; // our own, or the second relay's copy
    seen.set(from, no); hear(from, flag === 'bye' ? null : data); if (flag === 'hi') post(hello());
  }
  function connect(l) {
    if (l.ws) { l.ws.onopen = l.ws.onmessage = l.ws.onclose = null; try { l.ws.close(); } catch {} }
    const was = up(); l.up = false; l.heard = Date.now(); let buf = new Uint8Array(0); if (was !== up()) status();
    const ws = l.ws = new WebSocket(l.url, 'mqtt'); ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, 60, ...str(me + links.indexOf(l))]));
    ws.onclose = () => { const was = up(); l.up = false; l.heard = 0; if (was !== up()) status(); }; // the next tick reconnects
    ws.onmessage = e => {
      l.heard = Date.now(); const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length); all.set(buf); all.set(add, buf.length); buf = all;
      for (;;) { // a frame may hold several packets, or part of one
        let size = 0, k = 1, shift = 0; do { if (k >= buf.length) return; size += (buf[k] & 127) << shift; shift += 7; } while (buf[k++] & 128);
        if (buf.length < k + size) return; const type = buf[0] >> 4, p = buf.slice(k, k + size); buf = buf.slice(k + size);
        if (type === 2) { if (p[1]) ws.close(); else ws.send(packet(0x82, [0, 1, ...str(topic), 0])); }
        else if (type === 9) { l.up = true; status(); post(hello(), 'hi'); }
        else if (type === 3) { const b = p.slice(2 + (p[0] << 8 | p[1])); inn = inn.then(() => take(b)); }
      }
    };
  }
  function tick() {
    const now = Date.now(), slept = now - ticked > 15000; ticked = now; // a phone that slept has dead connections that still look open
    for (const l of links) if (slept || now - l.heard > 20000) connect(l); else if (l.up) l.ws.send(packet(0xC0, []));
  }
  let hidden = 0; const wake = () => { if (document.hidden) hidden = Date.now(); else if (hidden && Date.now() - hidden > 5000) { ticked = 0; tick(); } }, bye = () => post(null, 'bye');
  const timer = setInterval(tick, 5000);
  if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', wake); addEventListener('pagehide', bye); addEventListener('online', tick); }
  key.then(() => { if (!closed) for (const url of RELAYS) { const l = { url, up: false }; links.push(l); connect(l); } });
  return {
    send: data => post(data), up,
    close() {
      if (closed) return; bye().then(() => setTimeout(() => links.forEach(l => { l.ws.onclose = null; l.ws.close(); }), 300)); closed = true; clearInterval(timer);
      if (typeof document !== 'undefined') { document.removeEventListener('visibilitychange', wake); removeEventListener('pagehide', bye); removeEventListener('online', tick); }
    }
  };
}
if (typeof module !== 'undefined') module.exports = { relay, RELAYS };
