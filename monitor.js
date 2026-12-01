// Monitor de páginas para GitHub Actions.
// Revisa las webs de sitios.json y avisa por Discord solo cuando una se cae o vuelve.
// El estado se guarda en estado.json (lo actualiza el workflow).

const fs = require('fs');

const WEBHOOK = process.env.DISCORD_WEBHOOK || '';
const TIMEOUT_SEG = 15;
const SITIOS = JSON.parse(fs.readFileSync('sitios.json', 'utf8'));
const ARCHIVO_ESTADO = 'estado.json';

let estado = {};
try {
  estado = JSON.parse(fs.readFileSync(ARCHIVO_ESTADO, 'utf8'));
} catch {}
const sitiosEstado = estado.sitios || {};

async function revisar(sitio) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_SEG * 1000);
  const inicio = Date.now();
  try {
    const res = await fetch(sitio.url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (monitor)' },
    });
    const ms = Date.now() - inicio;
    if (!res.ok) return { ok: false, motivo: `HTTP ${res.status}`, ms };
    if (sitio.texto) {
      const html = await res.text();
      if (!html.includes(sitio.texto)) return { ok: false, motivo: `no aparece "${sitio.texto}"`, ms };
    }
    return { ok: true, ms };
  } catch (e) {
    const motivo = e.name === 'AbortError' ? `no respondió en ${TIMEOUT_SEG}s` : e.cause?.code || e.message;
    return { ok: false, motivo, ms: Date.now() - inicio };
  } finally {
    clearTimeout(t);
  }
}

// Reintenta una vez antes de dar por caída, para evitar falsas alarmas.
async function revisarConReintento(sitio) {
  const r = await revisar(sitio);
  if (r.ok) return r;
  await new Promise((s) => setTimeout(s, 10000));
  return revisar(sitio);
}

async function avisar(msg) {
  console.log('AVISO:', msg);
  if (!WEBHOOK.startsWith('http')) return console.log('(Sin webhook configurado)');
  const res = await fetch(WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: msg }),
  });
  if (!res.ok) console.log('Discord respondió', res.status);
}

(async () => {
  const resultados = await Promise.all(SITIOS.map(revisarConReintento));
  const nuevo = {};

  for (let i = 0; i < SITIOS.length; i++) {
    const s = SITIOS[i];
    const r = resultados[i];
    const antes = sitiosEstado[s.url];

    if (antes !== false && !r.ok) await avisar(`🔴 **${s.nombre}** está caída (${r.motivo})\n${s.url}`);
    if (antes === false && r.ok) await avisar(`🟢 **${s.nombre}** volvió a funcionar (${r.ms} ms)`);

    nuevo[s.url] = r.ok;
    console.log(`${r.ok ? 'OK ' : 'MAL'} ${s.nombre} ${r.ok ? r.ms + ' ms' : r.motivo}`);
  }

  // "mes" cambia una vez por mes y genera un commit: así GitHub no apaga
  // el workflow por inactividad (lo hace a los 60 días sin commits).
  const mes = new Date().toISOString().slice(0, 7);
  fs.writeFileSync(ARCHIVO_ESTADO, JSON.stringify({ mes, sitios: nuevo }, null, 2) + '\n');
})();
