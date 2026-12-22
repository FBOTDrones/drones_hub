"""Tira as imagens estáticas do palco 3D (aparecem na hora, antes do 3D, e onde não há WebGL).

Rode quando o CAD ou o layout mudar bastante, com o site aberto em localhost:8000:
    pip install playwright pillow && playwright install chromium
    python scripts/gerar_posters.py [http://localhost:8000]
"""
import base64
import io
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
IMG = Path(__file__).resolve().parents[1] / "frontend" / "img"
JS = """async id => {
  const v = await import('/static/js/vitrine.js');
  const el = Object.assign(document.createElement('div'), {style: 'position:fixed;inset:0;width:1400px;height:1000px'});
  document.body.replaceChildren(el);
  const p = v.abrirPalco(el);
  await new Promise(r => setTimeout(r, 200));
  await p.trocar(await (await fetch('/api/drones/' + id)).json());
  return new Promise(r => requestAnimationFrame(() => { p.deslocar(0, 0); requestAnimationFrame(() => r(p.canvas.toDataURL('image/png'))); }));
}"""

with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    pg = b.new_page(viewport={"width": 1400, "height": 1000}, reduced_motion="reduce")
    pg.goto(URL + "/static/img/LEIA-ME.md"); ids = [d["id"] for d in pg.evaluate("fetch('/api/drones').then(r => r.json())")]
    pg.goto(URL + "/#/missoes"); pg.wait_for_selector(".linhas")
    (IMG / "palco").mkdir(parents=True, exist_ok=True)
    for i, d in enumerate(ids):
        im = Image.open(io.BytesIO(base64.b64decode(pg.evaluate(JS, d).split(",")[1]))).convert("RGBA")
        im.save(IMG / "palco" / f"{d}.webp", quality=86, method=6)
        if i == 0:                                      # cartão que aparece ao mandar o link no WhatsApp
            og = Image.new("RGB", (1200, 630), "#e3e4e4")
            m = im.resize((1120, 800)); og.paste(m, (330, -85), m)
            logo = Image.open(IMG / "logo-fbot-escuro.png").convert("RGBA"); logo.thumbnail((330, 150)); og.paste(logo, (70, 240), logo)
            og.save(IMG / "og.jpg", quality=88)
        print(d, im.size)
    b.close()
