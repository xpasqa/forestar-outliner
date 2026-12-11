"""Render the Open Graph image (public/og.png, 1200x630) with headless Chrome.

Uses the tree from public/logo.svg and the app font, so link previews match the app.
Usage: python3 scripts/generate-og.py
"""
import pathlib, re, subprocess, tempfile

root = pathlib.Path(__file__).resolve().parent.parent
logo = (root / "public/logo.svg").read_text()
tree = re.search(r"(<g fill=.*?</g>)", logo, re.S).group(1)  # the tree, without the background tile
font = root / "node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2"

def tree_svg(fill, size, opacity=1.0):
    g = re.sub(r'fill="#[0-9a-f]+"', f'fill="{fill}"', tree, count=1)
    return f'<svg viewBox="0 0 512 512" width="{size}" height="{size}" style="opacity:{opacity}">{g}</svg>'

# A distant forest along the bottom: the same tree at different sizes, faint.
forest = "".join(
    f'<div style="position:absolute;left:{x}px;bottom:{b}px">{tree_svg("#f4f1ea", s, o)}</div>'
    for x, s, o, b in [
        (-40, 150, .05, -20), (70, 110, .07, -14), (160, 170, .05, -26), (300, 120, .06, -16),
        (720, 130, .06, -18), (820, 180, .05, -28), (960, 115, .07, -14), (1060, 160, .05, -22),
    ]
)

html = f"""<!doctype html><html><head><meta charset="utf-8"><style>
@font-face {{ font-family: Jakarta; src: url("{font.as_uri()}") format("woff2"); font-weight: 200 800; }}
html, body {{ margin: 0; width: 1200px; height: 630px; overflow: hidden; }}
body {{
  font-family: Jakarta, sans-serif; color: #f4f1ea; position: relative;
  background: radial-gradient(900px 520px at 30% 35%, #23211d 0%, #151413 60%, #100f0e 100%);
}}
.wrap {{ position: absolute; inset: 0; display: flex; align-items: center; gap: 56px; padding: 0 110px; }}
.mark {{ flex: none; width: 260px; height: 260px; border-radius: 60px; background: #1d1c19;
  box-shadow: 0 0 0 1px rgba(244,241,234,.08), 0 30px 80px rgba(0,0,0,.45);
  display: grid; place-items: center; }}
h1 {{ margin: 0; font-size: 118px; font-weight: 800; letter-spacing: -0.045em; line-height: 1; }}
p {{ margin: 22px 0 0; font-size: 44px; font-weight: 500; letter-spacing: -0.015em; color: #c9c2b4; }}
.meta {{ margin-top: 34px; font-size: 22px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: #8b8477; }}
</style></head><body>
{forest}
<div class="wrap">
  <div class="mark">{tree_svg("#f4f1ea", 230)}</div>
  <div>
    <h1>Forestar</h1>
    <p>Grow your forest of knowledge</p>
    <div class="meta">Outline · Todos · AI</div>
  </div>
</div>
</body></html>"""

chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
with tempfile.TemporaryDirectory() as tmp:
    page = pathlib.Path(tmp) / "og.html"
    page.write_text(html)
    out = root / "public/og.png"
    subprocess.run([chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                    "--window-size=1200,630", "--virtual-time-budget=2000", f"--screenshot={out}", page.as_uri()],
                   check=True, capture_output=True)
    print("wrote", out)
