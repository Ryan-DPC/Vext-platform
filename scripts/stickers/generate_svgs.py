"""Generates the SVG sources of the built-in Vext sticker pack into the current directory."""
import json
# Each sticker: die-cut look (white border + soft shadow), original Vext artwork.
FONT = "font-family='Arial Black, Arial, Helvetica, sans-serif' font-weight='900'"

def wrap(inner, rot=0):
    return f"""<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256' width='256' height='256'>
<defs><filter id='s' x='-20%' y='-20%' width='140%' height='140%'><feDropShadow dx='0' dy='4' stdDeviation='4' flood-color='#000' flood-opacity='0.35'/></filter></defs>
<g filter='url(#s)' transform='rotate({rot} 128 128)'>{inner}</g></svg>"""

def badge(text, fill, fill2, size=78, rot=-6, sub=None, txt='#fff'):
    sub_svg = f"<text x='128' y='176' text-anchor='middle' {FONT} font-size='22' fill='{txt}' opacity='0.9'>{sub}</text>" if sub else ''
    ty = 140 if not sub else 132
    return wrap(f"""<linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='{fill}'/><stop offset='1' stop-color='{fill2}'/></linearGradient>
<rect x='22' y='58' width='212' height='140' rx='36' fill='#fff'/>
<rect x='32' y='68' width='192' height='120' rx='28' fill='url(#g)'/>
<text x='128' y='{ty}' text-anchor='middle' dominant-baseline='middle' {FONT} font-size='{size}' fill='{txt}' stroke='rgba(0,0,0,0.18)' stroke-width='2'>{text}</text>{sub_svg}""", rot)

def face(fill, eyes, mouth, extra='', rot=0):
    return wrap(f"""<circle cx='128' cy='128' r='104' fill='#fff'/><circle cx='128' cy='128' r='94' fill='{fill}'/>{eyes}{mouth}{extra}""", rot)

S = {}
S['gg'] = badge('GG', '#D63A85', '#8B3FD9', size=96, rot=-8)
S['glhf'] = badge('GL HF', '#2EC4F1', '#3A5BD9', size=58, rot=5)
S['noob'] = badge('NOOB', '#8BC34A', '#2E9E5B', size=54, rot=-5)
S['clutch'] = badge('CLUTCH', '#FF8A00', '#E5452B', size=38, rot=6, sub='1 vs 5')
S['afk'] = badge('AFK', '#6B7280', '#374151', size=80, rot=-4, sub='brb ☕')
S['lol'] = badge('LOL', '#FFD23F', '#FF9F1C', size=84, rot=7, txt='#3B1F00')

# Victory: crown
S['victory'] = wrap("""<path d='M40 190 L52 82 L96 124 L128 62 L160 124 L204 82 L216 190 Z' fill='#fff' stroke='#fff' stroke-width='22' stroke-linejoin='round'/>
<path d='M40 190 L52 82 L96 124 L128 62 L160 124 L204 82 L216 190 Z' fill='#FFC83D' stroke='#E59A00' stroke-width='5' stroke-linejoin='round'/>
<rect x='40' y='180' width='176' height='26' rx='8' fill='#E59A00'/>
<circle cx='128' cy='150' r='14' fill='#D63A85'/><circle cx='84' cy='158' r='9' fill='#2EC4F1'/><circle cx='172' cy='158' r='9' fill='#2EC4F1'/>""", -6)

# Rage: red angry face with steam
S['rage'] = face('#E5452B',
  "<path d='M70 92 L112 110' stroke='#3B0A00' stroke-width='12' stroke-linecap='round'/><path d='M186 92 L144 110' stroke='#3B0A00' stroke-width='12' stroke-linecap='round'/><circle cx='98' cy='124' r='10' fill='#3B0A00'/><circle cx='158' cy='124' r='10' fill='#3B0A00'/>",
  "<path d='M88 182 Q128 150 168 182' stroke='#3B0A00' stroke-width='12' fill='none' stroke-linecap='round'/>",
  "<path d='M40 40 q10 -14 0 -28 M62 30 q10 -14 0 -28' stroke='#fff' stroke-width='8' fill='none' stroke-linecap='round' transform='translate(0 18)'/><path d='M194 40 q10 -14 0 -28 M216 30 q10 -14 0 -28' stroke='#fff' stroke-width='8' fill='none' stroke-linecap='round' transform='translate(0 18)'/>", rot=4)

# Lag: wifi bars with snail-ish "LAG"
S['lag'] = wrap("""<rect x='26' y='34' width='204' height='188' rx='40' fill='#fff'/><rect x='36' y='44' width='184' height='168' rx='32' fill='#1F2937'/>
<rect x='62' y='154' width='24' height='30' rx='6' fill='#E5452B'/><rect x='96' y='136' width='24' height='48' rx='6' fill='#4B5563'/><rect x='130' y='120' width='24' height='64' rx='6' fill='#4B5563'/><rect x='164' y='104' width='24' height='80' rx='6' fill='#4B5563'/>
<text x='128' y='84' text-anchor='middle' %s font-size='30' fill='#FF5C7A'>999 ms</text>""" % FONT, -5)

# Love: heart controller
S['love'] = wrap("""<path d='M128 222 C40 160 20 120 20 88 C20 50 50 26 82 26 C104 26 120 38 128 54 C136 38 152 26 174 26 C206 26 236 50 236 88 C236 120 216 160 128 222 Z' fill='#fff'/>
<path d='M128 206 C52 152 34 118 34 90 C34 58 58 40 84 40 C104 40 120 52 128 70 C136 52 152 40 172 40 C198 40 222 58 222 90 C222 118 204 152 128 206 Z' fill='#FF4F8B'/>
<path d='M92 112 h24 M104 100 v24' stroke='#fff' stroke-width='9' stroke-linecap='round'/><circle cx='152' cy='104' r='7' fill='#fff'/><circle cx='166' cy='120' r='7' fill='#fff'/>""", 6)

# Thumbs up
S['thumbs-up'] = wrap("""<circle cx='128' cy='128' r='104' fill='#fff'/><circle cx='128' cy='128' r='94' fill='#2EC4F1'/>
<path d='M78 122 h26 v72 h-26 z' fill='#fff' stroke='#0E5A8A' stroke-width='6' stroke-linejoin='round'/>
<path d='M110 124 L138 70 C146 58 164 64 160 80 L152 110 H186 C198 110 204 122 200 132 L188 182 C185 192 178 196 168 196 H110 Z' fill='#FFD8A8' stroke='#0E5A8A' stroke-width='6' stroke-linejoin='round'/>""", -4)

# RIP: tombstone
S['rip'] = wrap("""<path d='M54 220 V108 C54 62 88 32 128 32 C168 32 202 62 202 108 V220 Z' fill='#fff' stroke='#fff' stroke-width='18' stroke-linejoin='round'/>
<path d='M64 214 V110 C64 70 92 42 128 42 C164 42 192 70 192 110 V214 Z' fill='#9CA3AF'/>
<text x='128' y='130' text-anchor='middle' %s font-size='52' fill='#374151'>RIP</text>
<path d='M94 162 h68' stroke='#6B7280' stroke-width='8' stroke-linecap='round'/><path d='M104 184 h48' stroke='#6B7280' stroke-width='8' stroke-linecap='round'/>
<rect x='34' y='206' width='188' height='18' rx='9' fill='#4CAF50'/>""" % FONT, 4)

ids = ['gg','glhf','victory','rage','lag','noob','clutch','afk','lol','love','thumbs-up','rip']
assert set(ids)==set(S)
for k,v in S.items():
    open(f'{k}.svg','w').write(v)
json.dump(ids, open('ids.json','w'))
